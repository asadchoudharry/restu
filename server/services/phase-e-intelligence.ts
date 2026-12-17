import crypto from 'node:crypto';
import { DurableTenantStore } from './durable-module-store.ts';
import { getPhaseBState } from './phase-b-pipeline.ts';
import { getPhaseCState, submitUnifiedReview } from './phase-c-consolidation.ts';

// ============================================================================
// E1: FORECASTING, PAIRING PROPOSALS, DEMAND ROSTER, ROUTE OPTIMISATION, AI DRAFTS
// ============================================================================

export interface DailyOrderHistoryPoint {
  date: string; // YYYY-MM-DD
  ordersCount: number;
  revenuePaisa: number;
  isRamadan?: boolean;
  isEid?: boolean;
}

export interface GbpLocationConnection {
  id: string;
  branchId: string;
  googleAccountId: string;
  googleLocationId: string;
  locationTitle: string;
  encryptedRefreshToken: string; // AES-256-GCM; NEVER sent to browser
  status: 'CONNECTED' | 'DISCONNECTED' | 'TOKEN_ERROR' | 'PENDING_API_ACCESS';
  rateLimitedUntilIso?: string;
  lastSyncedAt?: string;
  createdAt: string;
}

export interface PhaseEIntelligenceState {
  schemaVersion: number;
  gbpConnections: GbpLocationConnection[];
  approvedPairingProposals: Array<{ id: string; triggerItemId: string; suggestedItemId: string; coOccurrenceCount: number; status: 'PROPOSED' | 'APPROVED' | 'DISMISSED' }>;
}

const phaseEStore = new DurableTenantStore<PhaseEIntelligenceState>('phase_e_intelligence', 500, 1);

const TOKEN_ENC_KEY = crypto
  .createHash('sha256')
  .update(process.env.GBP_TOKEN_ENCRYPTION_KEY || 'zillbill-gbp-token-vault-v1')
  .digest();

function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', TOKEN_ENC_KEY, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function getPhaseEState(tenantId: string): PhaseEIntelligenceState {
  let state = phaseEStore.get(tenantId);
  if (!state) {
    state = {
      schemaVersion: 1,
      gbpConnections: [],
      approvedPairingProposals: [],
    };
    phaseEStore.set(tenantId, state);
    state = phaseEStore.get(tenantId)!;
  }
  return state;
}

// ============================================================================
// E1: REAL-HISTORY FORECAST (DAY-OF-WEEK + RAMADAN/EID + BACKTEST MAPE)
// ============================================================================

export function computeDemandForecast(
  history: DailyOrderHistoryPoint[],
  targetDates: Array<{ date: string; isRamadan?: boolean; isEid?: boolean }>
) {
  if (history.length < 14) {
    return {
      status: 'INSUFFICIENT_HISTORY' as const,
      historyDays: history.length,
      minimumDaysRequired: 14,
      message: 'Insufficient history: at least 14 days of real daily order history are required for forecasting.',
      backtestMapePct: null,
      forecasts: [],
    };
  }

  // Compute day-of-week averages (0=Sun..6=Sat)
  const dowBuckets: Record<number, { count: number; totalOrders: number; totalRev: number }> = {};
  for (const h of history) {
    const dow = new Date(`${h.date}T00:00:00Z`).getUTCDay();
    const b = dowBuckets[dow] || { count: 0, totalOrders: 0, totalRev: 0 };
    b.count += 1;
    b.totalOrders += h.ordersCount;
    b.totalRev += h.revenuePaisa;
    dowBuckets[dow] = b;
  }

  const overallAvgOrders = history.reduce((s, h) => s + h.ordersCount, 0) / history.length;
  const overallAvgRev = history.reduce((s, h) => s + h.revenuePaisa, 0) / history.length;

  // Backtest MAPE on last 7 days
  const recent7 = history.slice(-7);
  let apeSum = 0;
  let apeCount = 0;
  for (const h of recent7) {
    if (h.ordersCount <= 0) continue;
    const dow = new Date(`${h.date}T00:00:00Z`).getUTCDay();
    const pred = dowBuckets[dow] ? dowBuckets[dow].totalOrders / dowBuckets[dow].count : overallAvgOrders;
    apeSum += Math.abs(h.ordersCount - pred) / h.ordersCount;
    apeCount += 1;
  }
  const backtestMapePct = apeCount > 0 ? Number(((apeSum / apeCount) * 100).toFixed(1)) : 0;

  const forecasts = targetDates.map((t) => {
    const dow = new Date(`${t.date}T00:00:00Z`).getUTCDay();
    const baseOrders = dowBuckets[dow] ? dowBuckets[dow].totalOrders / dowBuckets[dow].count : overallAvgOrders;
    const baseRev = dowBuckets[dow] ? dowBuckets[dow].totalRev / dowBuckets[dow].count : overallAvgRev;
    // Pakistan seasonal adjustments (Ramadan evening surge / Eid peak)
    const seasonalFactor = t.isEid ? 1.35 : t.isRamadan ? 1.15 : 1.0;
    return {
      date: t.date,
      predictedOrders: Math.round(baseOrders * seasonalFactor),
      predictedRevenuePaisa: Math.round(baseRev * seasonalFactor),
      seasonalFactor,
      calendarTag: t.isEid ? 'EID' : t.isRamadan ? 'RAMADAN' : 'REGULAR',
    };
  });

  return {
    status: 'READY' as const,
    historyDays: history.length,
    backtestMapePct,
    forecasts,
  };
}

// ============================================================================
// E1: PAIRING / ATTACH MATRIX -> OWNER-APPROVABLE UPSELL PROPOSALS
// ============================================================================

export function buildPairingUpsellProposals(tenantId: string, minCoOccurrences = 2) {
  const stateB = getPhaseBState(tenantId);
  const pairCounts = new Map<string, { itemA: string; nameA: string; itemB: string; nameB: string; count: number }>();

  for (const ord of stateB.unifiedOrders) {
    if (ord.kdsStatus === 'CANCELLED' || ord.items.length < 2) continue;
    const unique = Array.from(new Map(ord.items.map((i) => [i.menuItemId, i])).values());
    for (let i = 0; i < unique.length; i++) {
      for (let j = i + 1; j < unique.length; j++) {
        const [a, b] = unique[i].menuItemId < unique[j].menuItemId ? [unique[i], unique[j]] : [unique[j], unique[i]];
        const key = `${a.menuItemId}|${b.menuItemId}`;
        const rec = pairCounts.get(key) || { itemA: a.menuItemId, nameA: a.name, itemB: b.menuItemId, nameB: b.name, count: 0 };
        rec.count += 1;
        pairCounts.set(key, rec);
      }
    }
  }

  return Array.from(pairCounts.values())
    .filter((p) => p.count >= minCoOccurrences)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map((p) => ({
      triggerMenuItemId: p.itemA,
      triggerName: p.nameA,
      suggestedMenuItemId: p.itemB,
      suggestedName: p.nameB,
      coOccurrenceCount: p.count,
      requiresOwnerApproval: true,
    }));
}

// ============================================================================
// E1: MULTI-DROP DELIVERY ROUTE OPTIMIZATION (NEAREST NEIGHBOR + REAL PINS)
// ============================================================================

function distKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function optimizeMultiDropRoute(
  depot: { lat: number; lng: number },
  stops: Array<{ orderId: string; address: string; lat: number; lng: number }>
) {
  const remaining = [...stops];
  const ordered: Array<{ sequence: number; orderId: string; address: string; lat: number; lng: number; legKm: number }> = [];
  let cur = depot;
  let totalKm = 0;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = distKm(cur, remaining[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const next = remaining.splice(bestIdx, 1)[0];
    totalKm += bestDist;
    ordered.push({
      sequence: ordered.length + 1,
      ...next,
      legKm: Number(bestDist.toFixed(2)),
    });
    cur = next;
  }

  return {
    stopCount: ordered.length,
    totalDistanceKm: Number(totalKm.toFixed(2)),
    orderedStops: ordered,
  };
}

// ============================================================================
// E1: AI DRAFT REPLY (EN / URDU — HUMAN APPROVE ONLY, NEVER AUTO-SENT)
// ============================================================================

export function generateReviewDraftReply(input: {
  reviewerName: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  branchName: string;
  language: 'EN' | 'UR';
}): { draftText: string; requiresHumanApproval: true } {
  const name = input.reviewerName || 'Valued Guest';
  if (input.language === 'UR') {
    const draftText =
      input.rating >= 4
        ? `Assalam o Alaikum ${name} ji, ${input.branchName} par aapke qeemti feedback ka bohat shukriya! Aapko dobara khush-aamdeed kehne ka intezar rahega.`
        : `Assalam o Alaikum ${name} ji, ${input.branchName} par aapke tajurbay ke liye mazrat khwah hain. Humara branch manager foran aap se rabta karega taake is maslay ko behtar banaya ja sake.`;
    return { draftText, requiresHumanApproval: true };
  }

  const draftText =
    input.rating >= 4
      ? `Thank you so much, ${name}, for sharing your kind words about ${input.branchName}! We look forward to welcoming you again soon.`
      : `Thank you for your candid feedback, ${name}. We are sorry your visit to ${input.branchName} fell short of our standards, and our branch manager would like to connect with you directly to make this right.`;
  return { draftText, requiresHumanApproval: true };
}

// ============================================================================
// E2: GOOGLE BUSINESS PROFILE (v4.9 OAUTH business.manage, SYNC, APPROVED REPLY)
// ============================================================================

export function connectGoogleBusinessLocation(
  tenantId: string,
  input: {
    branchId: string;
    googleAccountId: string;
    googleLocationId: string;
    locationTitle: string;
    refreshToken: string;
  }
): Omit<GbpLocationConnection, 'encryptedRefreshToken'> {
  const state = getPhaseEState(tenantId);
  if (!input.refreshToken?.trim()) throw new Error('OAuth refresh token is required');
  const encryptedRefreshToken = encryptSecret(input.refreshToken.trim());

  const existingIdx = state.gbpConnections.findIndex((c) => c.branchId === input.branchId);
  const conn: GbpLocationConnection = {
    id: existingIdx >= 0 ? state.gbpConnections[existingIdx].id : `gbp-${crypto.randomUUID().slice(0, 8)}`,
    branchId: input.branchId,
    googleAccountId: input.googleAccountId,
    googleLocationId: input.googleLocationId,
    locationTitle: input.locationTitle,
    encryptedRefreshToken,
    status: 'CONNECTED',
    createdAt: new Date().toISOString(),
  };
  if (existingIdx >= 0) state.gbpConnections[existingIdx] = conn;
  else state.gbpConnections.push(conn);

  const { encryptedRefreshToken: _secret, ...safe } = conn;
  return safe;
}

export function disconnectGoogleBusinessLocation(tenantId: string, branchId: string) {
  const state = getPhaseEState(tenantId);
  const conn = state.gbpConnections.find((c) => c.branchId === branchId);
  if (!conn) throw new Error('Google Business Profile connection not found for branch');
  conn.status = 'DISCONNECTED';
  conn.encryptedRefreshToken = ''; // Revoked/cleared
  return { branchId, status: conn.status, tokenRevoked: true };
}

export function ingestSyncedGoogleReviews(
  tenantId: string,
  branchId: string,
  googleReviews: Array<{
    googleReviewId: string;
    reviewerName: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
  }>
) {
  const stateE = getPhaseEState(tenantId);
  const conn = stateE.gbpConnections.find((c) => c.branchId === branchId && c.status === 'CONNECTED');
  if (!conn) {
    throw new Error('Google Business Profile is not connected for this branch');
  }
  if (conn.rateLimitedUntilIso && new Date(conn.rateLimitedUntilIso).getTime() > Date.now()) {
    throw new Error(`GBP API rate limit backoff active until ${conn.rateLimitedUntilIso}`);
  }

  let imported = 0;
  let deduplicated = 0;
  let lowRatingAlerts = 0;

  for (const gr of googleReviews) {
    const res = submitUnifiedReview(tenantId, {
      source: 'GOOGLE',
      branchId,
      externalReviewId: gr.googleReviewId,
      reviewerName: gr.reviewerName,
      rating: gr.rating,
      comment: gr.comment,
    });
    if (res.deduplicated) deduplicated++;
    else {
      imported++;
      if (res.review.managerAlertSent) lowRatingAlerts++;
    }
  }
  conn.lastSyncedAt = new Date().toISOString();
  return { branchId, imported, deduplicated, lowRatingAlerts, lastSyncedAt: conn.lastSyncedAt };
}

export function approveAndPublishGoogleReviewReply(
  tenantId: string,
  reviewId: string,
  input: { replyText: string; approvedByManagerId: string; providerPublished?: boolean; providerError?: string }
) {
  const stateC = getPhaseCState(tenantId);
  const stateE = getPhaseEState(tenantId);
  const review = stateC.reviews.find((r) => r.id === reviewId);
  if (!review) throw new Error('Review not found in Review Centre');
  if (!input.approvedByManagerId?.trim()) {
    throw new Error('Manager approval is mandatory before publishing a public reply (auto-reply prohibited)');
  }
  const conn = stateE.gbpConnections.find((c) => c.branchId === review.branchId && c.status === 'CONNECTED');
  if (review.source === 'GOOGLE' && !conn) {
    throw new Error('Cannot publish Google reply: branch GBP connection is disconnected');
  }

  review.replyText = input.replyText.trim();
  review.repliedBy = input.approvedByManagerId;
  review.repliedAt = new Date().toISOString();

  if (input.providerError) {
    review.replyStatus = 'FAILED';
    review.replyError = input.providerError;
  } else if (input.providerPublished) {
    review.replyStatus = 'PUBLISHED';
    review.replyError = undefined;
  } else {
    // Google moderates replies asynchronously; re-read confirms PUBLISHED
    review.replyStatus = 'PENDING_GOOGLE_CHECK';
  }
  return review;
}
