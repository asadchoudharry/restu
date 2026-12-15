import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type LoyaltyTierCode = 'BRONZE' | 'SILVER' | 'GOLD' | 'VIP_PLATINUM';
export type ChurnRiskLevel = 'ACTIVE_LOYAL' | 'AT_RISK' | 'CRITICAL_CHURN';
export type CampaignChannel = 'WHATSAPP' | 'SMS' | 'BOTH';
export type WinBackSegment = 'CRITICAL_CHURN' | 'AT_RISK' | 'VIP_LAPSED' | 'ALL_AT_RISK';

export interface LoyaltyTierRule {
  tierCode: LoyaltyTierCode;
  displayName: string;
  minLifetimeSpendPaisa: number;
  minVisits: number;
  cashbackPct: number;
  birthdayBonusPaisa: number;
  priorityWaitlist: boolean;
  updatedAt: string;
}

export interface CustomerTelemetryBaseline {
  customerId: string;
  historicalVisits: number;
  historicalSpendPaisa: number;
  daysSinceLastVisit: number;
  expectedCycleDays: number;
  favoriteCategory: string;
}

export interface CustomerChurnRadarRow {
  customerId: string;
  customerName: string;
  phone: string;
  totalVisits: number;
  lifetimeSpendPaisa: number;
  avgBasketPaisa: number;
  daysSinceLastVisit: number;
  expectedCycleDays: number;
  churnScore: number;
  riskLevel: ChurnRiskLevel;
  tierCode: LoyaltyTierCode;
  tierName: string;
  cashbackPct: number;
  loyaltyCashbackPaisa: number;
  nextTierName: string | null;
  spendToNextTierPaisa: number;
  recommendedOfferType: 'CASHBACK_CREDIT' | 'PERCENT_DISCOUNT' | 'FREE_DESSERT_VOUCHER';
  recommendedIncentivePaisa: number;
  favoriteCategory: string;
}

export interface WinBackRecipient {
  customerId: string;
  customerName: string;
  phone: string;
  tierCode: LoyaltyTierCode;
  voucherCode: string;
  messagePreview: string;
  status: 'SENT' | 'REDEEMED';
  redeemedAt?: string;
  recoveredOrderPaisa?: number;
}

export interface WinBackCampaign {
  id: string;
  campaignCode: string;
  campaignName: string;
  targetSegment: WinBackSegment;
  channel: CampaignChannel;
  incentivePaisa: number;
  expiryDate: string;
  creditCashbackNow: boolean;
  recipientsCount: number;
  redeemedCount: number;
  projectedCostPaisa: number;
  recoveredRevenuePaisa: number;
  roiPct: number;
  journalId?: string;
  recipients: WinBackRecipient[];
  createdAt: string;
}

export interface LoyaltyBonusLog {
  id: string;
  customerId: string;
  customerName: string;
  bonusPaisa: number;
  reason: string;
  journalId: string;
  createdAt: string;
}

export interface TenantCrmChurnState {
  tierRules: LoyaltyTierRule[];
  baselines: Record<string, CustomerTelemetryBaseline>;
  campaigns: WinBackCampaign[];
  bonusLogs: LoyaltyBonusLog[];
}

const tenantStates = new DurableTenantStore<TenantCrmChurnState>('crm_churn_loyalty');

function createDefaultTierRules(): LoyaltyTierRule[] {
  const now = new Date().toISOString();
  return [
    {
      tierCode: 'BRONZE',
      displayName: 'Bronze Regular',
      minLifetimeSpendPaisa: 0,
      minVisits: 0,
      cashbackPct: 2,
      birthdayBonusPaisa: 25_000, // PKR 250
      priorityWaitlist: false,
      updatedAt: now,
    },
    {
      tierCode: 'SILVER',
      displayName: 'Silver Insider',
      minLifetimeSpendPaisa: 1_500_000, // PKR 15,000
      minVisits: 4,
      cashbackPct: 4,
      birthdayBonusPaisa: 50_000, // PKR 500
      priorityWaitlist: false,
      updatedAt: now,
    },
    {
      tierCode: 'GOLD',
      displayName: 'Gold Connoisseur',
      minLifetimeSpendPaisa: 4_000_000, // PKR 40,000
      minVisits: 10,
      cashbackPct: 6,
      birthdayBonusPaisa: 100_000, // PKR 1,000
      priorityWaitlist: true,
      updatedAt: now,
    },
    {
      tierCode: 'VIP_PLATINUM',
      displayName: 'VIP Platinum Circle',
      minLifetimeSpendPaisa: 8_500_000, // PKR 85,000
      minVisits: 18,
      cashbackPct: 10,
      birthdayBonusPaisa: 200_000, // PKR 2,000
      priorityWaitlist: true,
      updatedAt: now,
    },
  ];
}

export function getTenantCrmChurnState(tenantId: string): TenantCrmChurnState {
  let state = tenantStates.get(tenantId);
  if (!state) {
    state = {
      tierRules: createDefaultTierRules(),
      baselines: {},
      campaigns: [],
      bonusLogs: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  return state;
}

function deterministicBaseline(customerId: string, index: number): CustomerTelemetryBaseline {
  // Deterministic realistic RFM profiles across seeded customers so radar immediately surfaces
  // Active Loyal, At-Risk, and Critical Churn VIP segments.
  const presets: Array<Omit<CustomerTelemetryBaseline, 'customerId'>> = [
    {
      historicalVisits: 22,
      historicalSpendPaisa: 10_400_000, // PKR 104,000 (VIP Platinum)
      daysSinceLastVisit: 52,
      expectedCycleDays: 10,
      favoriteCategory: 'BBQ & Grill',
    },
    {
      historicalVisits: 12,
      historicalSpendPaisa: 4_850_000, // PKR 48,500 (Gold)
      daysSinceLastVisit: 29,
      expectedCycleDays: 12,
      favoriteCategory: 'Karahi & Handi',
    },
    {
      historicalVisits: 6,
      historicalSpendPaisa: 2_100_000, // PKR 21,000 (Silver)
      daysSinceLastVisit: 7,
      expectedCycleDays: 14,
      favoriteCategory: 'Burgers & Steaks',
    },
    {
      historicalVisits: 19,
      historicalSpendPaisa: 9_100_000, // PKR 91,000 (VIP Platinum)
      daysSinceLastVisit: 38,
      expectedCycleDays: 11,
      favoriteCategory: 'Biryani & Rice',
    },
    {
      historicalVisits: 3,
      historicalSpendPaisa: 850_000, // PKR 8,500 (Bronze)
      daysSinceLastVisit: 49,
      expectedCycleDays: 15,
      favoriteCategory: 'Beverages & Desserts',
    },
  ];
  const preset = presets[index % presets.length]!;
  return {
    customerId,
    ...preset,
  };
}

export function evaluateCustomerTier(
  rules: LoyaltyTierRule[],
  lifetimeSpendPaisa: number,
  totalVisits: number
): {
  current: LoyaltyTierRule;
  next: LoyaltyTierRule | null;
  spendToNextTierPaisa: number;
} {
  const sorted = [...rules].sort((a, b) => a.minLifetimeSpendPaisa - b.minLifetimeSpendPaisa);
  let current = sorted[0]!;
  let currentIdx = 0;

  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]!;
    if (lifetimeSpendPaisa >= r.minLifetimeSpendPaisa && totalVisits >= r.minVisits) {
      current = r;
      currentIdx = i;
    }
  }

  const next = currentIdx + 1 < sorted.length ? sorted[currentIdx + 1]! : null;
  const spendToNextTierPaisa = next ? Math.max(0, next.minLifetimeSpendPaisa - lifetimeSpendPaisa) : 0;
  return { current, next, spendToNextTierPaisa };
}

export function buildCustomerChurnRadar(
  state: TenantCrmChurnState,
  db: RektrsDatabase,
  asOfIso?: string
): CustomerChurnRadarRow[] {
  const nowMs = asOfIso ? new Date(asOfIso).getTime() : Date.now();
  const paidOrders = db.orders.filter((o) => o.status === 'PAID' || o.status === 'SETTLED_EXTERNAL');

  const rows: CustomerChurnRadarRow[] = db.customers.map((cust, idx) => {
    const baseline =
      state.baselines[cust.id] ||
      (state.baselines[cust.id] = deterministicBaseline(cust.id, idx));

    const custOrders = paidOrders.filter((o) => o.customerId === cust.id);
    const liveSpendPaisa = custOrders.reduce((sum, o) => sum + o.totalPaisa, 0);
    const totalVisits = baseline.historicalVisits + custOrders.length;
    const lifetimeSpendPaisa = baseline.historicalSpendPaisa + liveSpendPaisa;
    const avgBasketPaisa = totalVisits > 0 ? Math.round(lifetimeSpendPaisa / totalVisits) : 0;

    let daysSinceLastVisit = baseline.daysSinceLastVisit;
    if (custOrders.length > 0) {
      const latestOrderMs = Math.max(
        ...custOrders.map((o) => new Date(o.paidAt || o.createdAt).getTime())
      );
      const liveDays = Math.max(0, Math.floor((nowMs - latestOrderMs) / (24 * 3600 * 1000)));
      daysSinceLastVisit = Math.min(daysSinceLastVisit, liveDays);
    }

    const overdueRatio = baseline.expectedCycleDays > 0 ? daysSinceLastVisit / baseline.expectedCycleDays : 0;
    const recencyComponent = Math.min(70, Math.round(overdueRatio * 18));
    const frequencyBuffer = Math.min(15, Math.round(totalVisits * 0.6));
    const vipUrgencyBoost = lifetimeSpendPaisa >= 4_000_000 && daysSinceLastVisit >= 25 ? 18 : 0;
    const churnScore = Math.max(5, Math.min(99, recencyComponent + vipUrgencyBoost - Math.floor(frequencyBuffer / 3)));

    let riskLevel: ChurnRiskLevel = 'ACTIVE_LOYAL';
    if (churnScore >= 72 || daysSinceLastVisit >= 45) {
      riskLevel = 'CRITICAL_CHURN';
    } else if (churnScore >= 42 || daysSinceLastVisit >= 21) {
      riskLevel = 'AT_RISK';
    }

    const tierEval = evaluateCustomerTier(state.tierRules, lifetimeSpendPaisa, totalVisits);

    let recommendedOfferType: CustomerChurnRadarRow['recommendedOfferType'] = 'FREE_DESSERT_VOUCHER';
    let recommendedIncentivePaisa = 30_000; // PKR 300
    if (tierEval.current.tierCode === 'VIP_PLATINUM' || tierEval.current.tierCode === 'GOLD') {
      recommendedOfferType = 'CASHBACK_CREDIT';
      recommendedIncentivePaisa = riskLevel === 'CRITICAL_CHURN' ? 100_000 : 50_000; // PKR 1,000 or 500
    } else if (riskLevel === 'CRITICAL_CHURN') {
      recommendedOfferType = 'PERCENT_DISCOUNT';
      recommendedIncentivePaisa = 50_000; // PKR 500 equivalent
    }

    return {
      customerId: cust.id,
      customerName: cust.name,
      phone: cust.phone,
      totalVisits,
      lifetimeSpendPaisa,
      avgBasketPaisa,
      daysSinceLastVisit,
      expectedCycleDays: baseline.expectedCycleDays,
      churnScore,
      riskLevel,
      tierCode: tierEval.current.tierCode,
      tierName: tierEval.current.displayName,
      cashbackPct: tierEval.current.cashbackPct,
      loyaltyCashbackPaisa: cust.loyaltyCashbackPaisa,
      nextTierName: tierEval.next ? tierEval.next.displayName : null,
      spendToNextTierPaisa: tierEval.spendToNextTierPaisa,
      recommendedOfferType,
      recommendedIncentivePaisa,
      favoriteCategory: baseline.favoriteCategory,
    };
  });

  return rows.sort((a, b) => b.churnScore - a.churnScore);
}

export function upsertLoyaltyTierRule(
  state: TenantCrmChurnState,
  input: {
    tierCode?: string;
    displayName?: string;
    minLifetimeSpendPaisa?: number;
    minVisits?: number;
    cashbackPct?: number;
    birthdayBonusPaisa?: number;
    priorityWaitlist?: boolean;
  }
): { ok: true; rule: LoyaltyTierRule; tierRules: LoyaltyTierRule[] } | { ok: false; error: string } {
  const validCodes: LoyaltyTierCode[] = ['BRONZE', 'SILVER', 'GOLD', 'VIP_PLATINUM'];
  const code = String(input.tierCode || '').toUpperCase() as LoyaltyTierCode;
  if (!validCodes.includes(code)) {
    return { ok: false, error: 'Invalid tierCode. Must be BRONZE, SILVER, GOLD, or VIP_PLATINUM.' };
  }

  const minSpend = Number(input.minLifetimeSpendPaisa);
  const minVisits = Number(input.minVisits);
  const cashbackPct = Number(input.cashbackPct);
  const birthdayBonus = Number(input.birthdayBonusPaisa ?? 0);

  if (!Number.isFinite(minSpend) || minSpend < 0) {
    return { ok: false, error: 'minLifetimeSpendPaisa must be a non-negative number.' };
  }
  if (!Number.isFinite(minVisits) || minVisits < 0) {
    return { ok: false, error: 'minVisits must be a non-negative number.' };
  }
  if (!Number.isFinite(cashbackPct) || cashbackPct < 0 || cashbackPct > 25) {
    return { ok: false, error: 'cashbackPct must be between 0 and 25.' };
  }
  if (!Number.isFinite(birthdayBonus) || birthdayBonus < 0) {
    return { ok: false, error: 'birthdayBonusPaisa must be a non-negative number.' };
  }

  const now = new Date().toISOString();
  const existing = state.tierRules.find((r) => r.tierCode === code);
  const updated: LoyaltyTierRule = {
    tierCode: code,
    displayName: String(input.displayName || existing?.displayName || code).trim(),
    minLifetimeSpendPaisa: Math.round(minSpend),
    minVisits: Math.round(minVisits),
    cashbackPct: Math.round(cashbackPct * 100) / 100,
    birthdayBonusPaisa: Math.round(birthdayBonus),
    priorityWaitlist: Boolean(input.priorityWaitlist ?? existing?.priorityWaitlist ?? false),
    updatedAt: now,
  };

  if (existing) {
    Object.assign(existing, updated);
  } else {
    state.tierRules.push(updated);
  }
  state.tierRules.sort((a, b) => a.minLifetimeSpendPaisa - b.minLifetimeSpendPaisa);

  return { ok: true, rule: updated, tierRules: state.tierRules };
}

export function launchWinBackCampaign(
  state: TenantCrmChurnState,
  db: RektrsDatabase,
  input: {
    campaignName?: string;
    targetSegment?: WinBackSegment;
    channel?: CampaignChannel;
    incentivePaisa?: number;
    expiryDays?: number;
    creditCashbackNow?: boolean;
    messageTemplate?: string;
    customerIds?: string[];
  }
): { ok: true; campaign: WinBackCampaign } | { ok: false; error: string } {
  const campaignName = String(input.campaignName || '').trim();
  if (!campaignName) {
    return { ok: false, error: 'campaignName is required.' };
  }

  const targetSegment: WinBackSegment = input.targetSegment || 'ALL_AT_RISK';
  const channel: CampaignChannel = input.channel || 'WHATSAPP';
  const incentivePaisa = Math.round(Number(input.incentivePaisa ?? 50_000));
  const expiryDays = Math.max(1, Math.min(90, Math.round(Number(input.expiryDays ?? 14))));
  const creditCashbackNow = Boolean(input.creditCashbackNow);

  if (!Number.isFinite(incentivePaisa) || incentivePaisa <= 0) {
    return { ok: false, error: 'incentivePaisa must be a positive amount.' };
  }

  const radar = buildCustomerChurnRadar(state, db);
  let targets: CustomerChurnRadarRow[];

  if (Array.isArray(input.customerIds) && input.customerIds.length > 0) {
    const idSet = new Set(input.customerIds);
    targets = radar.filter((r) => idSet.has(r.customerId));
  } else if (targetSegment === 'CRITICAL_CHURN') {
    targets = radar.filter((r) => r.riskLevel === 'CRITICAL_CHURN');
  } else if (targetSegment === 'AT_RISK') {
    targets = radar.filter((r) => r.riskLevel === 'AT_RISK');
  } else if (targetSegment === 'VIP_LAPSED') {
    targets = radar.filter(
      (r) => (r.tierCode === 'VIP_PLATINUM' || r.tierCode === 'GOLD') && r.riskLevel !== 'ACTIVE_LOYAL'
    );
  } else {
    targets = radar.filter((r) => r.riskLevel !== 'ACTIVE_LOYAL');
  }

  if (targets.length === 0) {
    return { ok: false, error: 'No eligible customers matched the selected win-back segment.' };
  }

  const now = new Date();
  const expiryDate = new Date(now.getTime() + expiryDays * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const campaignCode = `WB-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(state.campaigns.length + 1).padStart(2, '0')}`;
  const offerPkr = (incentivePaisa / 100).toLocaleString('en-PK');
  const template =
    String(input.messageTemplate || '').trim() ||
    `Assalam-o-Alaikum {{name}}! We miss you at {{branch}}. Enjoy PKR {{offer}} off on your next visit with code {{voucher}} (valid till {{expiry}}).`;

  const recipients: WinBackRecipient[] = targets.map((t, idx) => {
    const voucherCode = `${campaignCode}-${String(idx + 1).padStart(2, '0')}`;
    const messagePreview = template
      .replace(/\{\{name\}\}/g, t.customerName)
      .replace(/\{\{branch\}\}/g, db.branchName)
      .replace(/\{\{offer\}\}/g, offerPkr)
      .replace(/\{\{voucher\}\}/g, voucherCode)
      .replace(/\{\{expiry\}\}/g, expiryDate);

    if (creditCashbackNow) {
      const custRecord = db.customers.find((c) => c.id === t.customerId);
      if (custRecord) {
        custRecord.loyaltyCashbackPaisa += incentivePaisa;
      }
    }

    return {
      customerId: t.customerId,
      customerName: t.customerName,
      phone: t.phone,
      tierCode: t.tierCode,
      voucherCode,
      messagePreview,
      status: 'SENT',
    };
  });

  const projectedCostPaisa = recipients.length * incentivePaisa;
  let journalId: string | undefined;

  if (creditCashbackNow && projectedCostPaisa > 0) {
    journalId = `jrn-wb-${crypto.randomUUID().slice(0, 8)}`;
    db.journals.unshift({
      id: journalId,
      ref: campaignCode,
      sourceModule: 'CRM_WINBACK_LOYALTY',
      description: `Win-Back Campaign Cashback Accrual (${campaignName}, ${recipients.length} guests)`,
      createdAt: now.toISOString(),
      balanced: true,
      lines: [
        {
          accountCode: '6300',
          accountName: 'Marketing & Loyalty Promotion Expense',
          debitPaisa: projectedCostPaisa,
          creditPaisa: 0,
        },
        {
          accountCode: '2150',
          accountName: 'Customer Loyalty Liability',
          debitPaisa: 0,
          creditPaisa: projectedCostPaisa,
        },
      ],
    });
  }

  const campaign: WinBackCampaign = {
    id: `cmp-${crypto.randomUUID().slice(0, 8)}`,
    campaignCode,
    campaignName,
    targetSegment,
    channel,
    incentivePaisa,
    expiryDate,
    creditCashbackNow,
    recipientsCount: recipients.length,
    redeemedCount: 0,
    projectedCostPaisa,
    recoveredRevenuePaisa: 0,
    roiPct: 0,
    journalId,
    recipients,
    createdAt: now.toISOString(),
  };

  state.campaigns.unshift(campaign);
  return { ok: true, campaign };
}

export function redeemWinBackVoucher(
  state: TenantCrmChurnState,
  db: RektrsDatabase,
  campaignId: string,
  voucherCode: string,
  orderTotalPaisa: number
):
  | { ok: true; campaign: WinBackCampaign; recipient: WinBackRecipient }
  | { ok: false; code: 'NOT_FOUND' | 'ALREADY_REDEEMED' | 'INVALID_AMOUNT'; error: string } {
  const campaign = state.campaigns.find((c) => c.id === campaignId);
  if (!campaign) {
    return { ok: false, code: 'NOT_FOUND', error: 'Campaign not found.' };
  }

  const recipient = campaign.recipients.find(
    (r) => r.voucherCode.toUpperCase() === String(voucherCode || '').trim().toUpperCase()
  );
  if (!recipient) {
    return { ok: false, code: 'NOT_FOUND', error: 'Voucher code not found in this campaign.' };
  }
  if (recipient.status === 'REDEEMED') {
    return { ok: false, code: 'ALREADY_REDEEMED', error: 'Voucher has already been redeemed.' };
  }

  const orderVal = Math.round(Number(orderTotalPaisa));
  if (!Number.isFinite(orderVal) || orderVal <= 0) {
    return { ok: false, code: 'INVALID_AMOUNT', error: 'orderTotalPaisa must be a positive amount.' };
  }

  recipient.status = 'REDEEMED';
  recipient.redeemedAt = new Date().toISOString();
  recipient.recoveredOrderPaisa = orderVal;

  // Reset customer's recency baseline since they returned!
  const base = state.baselines[recipient.customerId];
  if (base) {
    base.daysSinceLastVisit = 0;
    base.historicalVisits += 1;
    base.historicalSpendPaisa += orderVal;
  }

  // If cashback was not credited upfront, credit it on redemption
  if (!campaign.creditCashbackNow) {
    const cust = db.customers.find((c) => c.id === recipient.customerId);
    if (cust) {
      cust.loyaltyCashbackPaisa += campaign.incentivePaisa;
    }
  }

  campaign.redeemedCount = campaign.recipients.filter((r) => r.status === 'REDEEMED').length;
  campaign.recoveredRevenuePaisa = campaign.recipients.reduce(
    (sum, r) => sum + (r.recoveredOrderPaisa || 0),
    0
  );
  const actualCostPaisa = campaign.creditCashbackNow
    ? campaign.projectedCostPaisa
    : campaign.redeemedCount * campaign.incentivePaisa;
  campaign.roiPct =
    actualCostPaisa > 0
      ? Math.round(((campaign.recoveredRevenuePaisa - actualCostPaisa) / actualCostPaisa) * 1000) / 10
      : 0;

  return { ok: true, campaign, recipient };
}

export function grantDirectLoyaltyBonus(
  state: TenantCrmChurnState,
  db: RektrsDatabase,
  customerId: string,
  bonusPaisa: number,
  reason?: string
): { ok: true; log: LoyaltyBonusLog; newBalancePaisa: number } | { ok: false; error: string } {
  const customer = db.customers.find((c) => c.id === customerId);
  if (!customer) {
    return { ok: false, error: 'Customer not found.' };
  }
  const amount = Math.round(Number(bonusPaisa));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'bonusPaisa must be a positive amount.' };
  }

  const now = new Date().toISOString();
  const note = String(reason || 'VIP Retention Cashback Bonus').trim();
  customer.loyaltyCashbackPaisa += amount;

  const journalId = `jrn-vip-${crypto.randomUUID().slice(0, 8)}`;
  db.journals.unshift({
    id: journalId,
    ref: `VIP-BONUS-${customer.id.slice(-4).toUpperCase()}`,
    sourceModule: 'CRM_WINBACK_LOYALTY',
    description: `VIP Retention Bonus for ${customer.name}: ${note}`,
    createdAt: now,
    balanced: true,
    lines: [
      {
        accountCode: '6300',
        accountName: 'Marketing & Loyalty Promotion Expense',
        debitPaisa: amount,
        creditPaisa: 0,
      },
      {
        accountCode: '2150',
        accountName: 'Customer Loyalty Liability',
        debitPaisa: 0,
        creditPaisa: amount,
      },
    ],
  });

  const log: LoyaltyBonusLog = {
    id: `bon-${crypto.randomUUID().slice(0, 8)}`,
    customerId: customer.id,
    customerName: customer.name,
    bonusPaisa: amount,
    reason: note,
    journalId,
    createdAt: now,
  };
  state.bonusLogs.unshift(log);

  return { ok: true, log, newBalancePaisa: customer.loyaltyCashbackPaisa };
}
