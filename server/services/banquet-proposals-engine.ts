import { getRequestScopeOrNull } from '../context.ts';
import { DurableTenantStore } from './durable-module-store.ts';
import { postBanquetAdvanceReliefJournal, postJournal as postNormalizedGlJournal, recordGlPostingFailure } from './accounting-gl-engine.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type ProposalStatus = 'DRAFT' | 'SENT' | 'SIGNED' | 'CANCELLED';
export type MilestoneStatus = 'PENDING' | 'ISSUED' | 'PARTIAL' | 'PAID';
export type MilestonePaymentMethod = 'IBFT' | 'CASH' | 'CHEQUE' | 'CARD';

export interface ProposalLineItem {
  id: string;
  label: string;
  qty: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

export interface BanquetProposal {
  id: string;
  proposalNumber: string;
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  eventTitle: string;
  eventDate: string; // YYYY-MM-DD
  venueName: string;
  guestCount: number;
  items: ProposalLineItem[];
  subtotalPaisa: number;
  taxRatePct: number;
  taxPaisa: number;
  grandTotalPaisa: number;
  taxSuppressed: boolean;
  status: ProposalStatus;
  contentHash: string;
  proposalToken: string;
  sentAt?: string;
  signedAt?: string;
  signerName?: string;
  signerDesignation?: string;
  signatureHash?: string;
  createdAt: string;
}

export interface MilestoneInvoice {
  id: string;
  invoiceNumber: string;
  proposalId: string;
  proposalNumber: string;
  clientName: string;
  eventTitle: string;
  sequence: number; // 1, 2, 3
  label: string;
  pct: number;
  amountPaisa: number;
  paidPaisa: number;
  balancePaisa: number;
  dueDate: string;
  status: MilestoneStatus;
  isFinalSettlement: boolean;
  paymentMethod?: MilestonePaymentMethod;
  paymentRef?: string;
  journalId?: string;
  paidAt?: string;
}

export interface TenantBanquetProposalState {
  proposals: BanquetProposal[];
  milestones: MilestoneInvoice[];
}

const tenantStates = new DurableTenantStore<TenantBanquetProposalState>('banquet_proposals');

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function isoDateOffset(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function isNonFilerMode(db: RektrsDatabase): boolean {
  return db.enterpriseProfile?.taxMode === 'NONE';
}

function splitMilestonesExactPaisa(
  grandTotalPaisa: number,
  splits: Array<{ label: string; pct: number; dueDate: string; isFinalSettlement: boolean }>
): Array<{ label: string; pct: number; amountPaisa: number; dueDate: string; isFinalSettlement: boolean }> {
  let allocated = 0;
  return splits.map((s, idx) => {
    const isLast = idx === splits.length - 1;
    const amountPaisa = isLast
      ? grandTotalPaisa - allocated
      : Math.round((grandTotalPaisa * s.pct) / 100);
    allocated += amountPaisa;
    return {
      ...s,
      amountPaisa,
    };
  });
}

const SEEDED_PROPOSAL_IDS = new Set(['bqt-prop-1', 'bqt-prop-2']);
const SEEDED_MILESTONE_IDS = new Set(['bqt-ms-1','bqt-ms-2','bqt-ms-3','bqt-ms-4','bqt-ms-5','bqt-ms-6']);

function buildSeedState(): TenantBanquetProposalState {
  // Phase A trust fix: a new tenant starts with no proposals. Invented
  // clients, signed proposals and paid milestones must never appear.
  return { proposals: [], milestones: [] };
}

export function getTenantBanquetProposalState(tenantId: string): TenantBanquetProposalState {
  const existing = tenantStates.get(tenantId);
  if (existing) {
    const proposals = existing.proposals.filter((p) => !SEEDED_PROPOSAL_IDS.has(p.id));
    const milestones = existing.milestones.filter(
      (m) => !SEEDED_MILESTONE_IDS.has(m.id) && !SEEDED_PROPOSAL_IDS.has(m.proposalId)
    );
    if (proposals.length !== existing.proposals.length || milestones.length !== existing.milestones.length) {
      existing.proposals = proposals;
      existing.milestones = milestones;
      tenantStates.set(tenantId, existing);
    }
    return existing;
  }
  const fresh = buildSeedState();
  tenantStates.set(tenantId, fresh);
  return tenantStates.get(tenantId)!;
}

export function createBanquetProposal(
  state: TenantBanquetProposalState,
  db: RektrsDatabase,
  payload: {
    clientName?: string;
    clientPhone?: string;
    clientEmail?: string;
    eventTitle?: string;
    eventDate?: string;
    venueName?: string;
    guestCount?: number;
    taxRatePct?: number;
    milestonePcts?: [number, number, number];
    items?: Array<{ label: string; qty: number; unitPricePaisa: number }>;
  }
): { ok: true; proposal: BanquetProposal; milestones: MilestoneInvoice[] } | { ok: false; status: number; code: string; error: string } {
  const clientName = String(payload.clientName || '').trim();
  const eventTitle = String(payload.eventTitle || '').trim();
  const eventDate = String(payload.eventDate || '').trim();
  const venueName = String(payload.venueName || 'Main Banquet Hall').trim();
  const guestCount = Math.max(1, Math.round(Number(payload.guestCount) || 50));

  if (!clientName) {
    return { ok: false, status: 400, code: 'CLIENT_NAME_REQUIRED', error: 'Client name is required.' };
  }
  if (!eventTitle) {
    return { ok: false, status: 400, code: 'EVENT_TITLE_REQUIRED', error: 'Event title is required.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
    return { ok: false, status: 400, code: 'INVALID_EVENT_DATE', error: 'Event date must be YYYY-MM-DD.' };
  }

  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  if (rawItems.length === 0) {
    return { ok: false, status: 400, code: 'ITEMS_REQUIRED', error: 'At least one proposal line item is required.' };
  }

  const items: ProposalLineItem[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const row = rawItems[i];
    const label = String(row.label || '').trim();
    const qty = Math.max(1, Math.round(Number(row.qty) || 0));
    const unitPricePaisa = Math.max(0, Math.round(Number(row.unitPricePaisa) || 0));
    if (!label || unitPricePaisa <= 0) {
      return { ok: false, status: 400, code: 'INVALID_LINE_ITEM', error: `Line item #${i + 1} must have a label and positive unitPricePaisa.` };
    }
    items.push({
      id: `li-${crypto.randomUUID().slice(0, 8)}`,
      label,
      qty,
      unitPricePaisa,
      lineTotalPaisa: qty * unitPricePaisa,
    });
  }

  const pcts: [number, number, number] = Array.isArray(payload.milestonePcts) && payload.milestonePcts.length === 3
    ? [Number(payload.milestonePcts[0]), Number(payload.milestonePcts[1]), Number(payload.milestonePcts[2])]
    : [30, 40, 30];
  if (pcts.some((p) => !Number.isFinite(p) || p <= 0) || pcts[0] + pcts[1] + pcts[2] !== 100) {
    return { ok: false, status: 400, code: 'INVALID_MILESTONE_SPLIT', error: 'Milestone percentages must be 3 positive numbers summing to 100.' };
  }

  const subtotalPaisa = items.reduce((s, it) => s + it.lineTotalPaisa, 0);
  const nonFiler = isNonFilerMode(db);
  const taxRatePct = nonFiler ? 0 : Math.max(0, Math.min(30, Number(payload.taxRatePct ?? 16)));
  const taxPaisa = nonFiler ? 0 : Math.round((subtotalPaisa * taxRatePct) / 100);
  const grandTotalPaisa = subtotalPaisa + taxPaisa;

  const seqNum = String(state.proposals.length + 1).padStart(3, '0');
  const proposalNumber = `BQT-2026-${seqNum}`;
  const id = `bqt-prop-${crypto.randomUUID().slice(0, 8)}`;
  const contentHash = sha256Hex(`${proposalNumber}|${grandTotalPaisa}|${clientName}|${eventDate}|${items.length}`);
  const proposalToken = `tok_${crypto.randomBytes(8).toString('hex')}`;

  const proposal: BanquetProposal = {
    id,
    proposalNumber,
    clientName,
    clientPhone: String(payload.clientPhone || '').trim(),
    clientEmail: String(payload.clientEmail || '').trim(),
    eventTitle,
    eventDate,
    venueName,
    guestCount,
    items,
    subtotalPaisa,
    taxRatePct,
    taxPaisa,
    grandTotalPaisa,
    taxSuppressed: nonFiler,
    status: 'DRAFT',
    contentHash,
    proposalToken,
    createdAt: new Date().toISOString(),
  };

  const splitDefs = splitMilestonesExactPaisa(grandTotalPaisa, [
    { label: `${pcts[0]}% Booking Advance`, pct: pcts[0], dueDate: isoDateOffset(2), isFinalSettlement: false },
    { label: `${pcts[1]}% Pre-Event Confirmation`, pct: pcts[1], dueDate: isoDateOffset(7), isFinalSettlement: false },
    { label: `${pcts[2]}% Final Settlement`, pct: pcts[2], dueDate: eventDate, isFinalSettlement: true },
  ]);

  const createdMilestones: MilestoneInvoice[] = splitDefs.map((def, idx) => ({
    id: `bqt-ms-${crypto.randomUUID().slice(0, 8)}`,
    invoiceNumber: `BQT-INV-${seqNum}-M${idx + 1}`,
    proposalId: proposal.id,
    proposalNumber: proposal.proposalNumber,
    clientName: proposal.clientName,
    eventTitle: proposal.eventTitle,
    sequence: idx + 1,
    label: def.label,
    pct: def.pct,
    amountPaisa: def.amountPaisa,
    paidPaisa: 0,
    balancePaisa: def.amountPaisa,
    dueDate: def.dueDate,
    status: 'PENDING',
    isFinalSettlement: def.isFinalSettlement,
  }));

  state.proposals.unshift(proposal);
  state.milestones.push(...createdMilestones);

  return { ok: true, proposal, milestones: createdMilestones };
}

export function sendBanquetProposal(
  state: TenantBanquetProposalState,
  proposalId: string
): { ok: true; proposal: BanquetProposal } | { ok: false; status: number; code: string; error: string } {
  const proposal = state.proposals.find((p) => p.id === proposalId);
  if (!proposal) {
    return { ok: false, status: 404, code: 'PROPOSAL_NOT_FOUND', error: 'Proposal not found.' };
  }
  if (proposal.status === 'SIGNED') {
    return { ok: false, status: 409, code: 'ALREADY_SIGNED', error: 'Proposal is already signed.' };
  }
  if (proposal.status === 'CANCELLED') {
    return { ok: false, status: 409, code: 'PROPOSAL_CANCELLED', error: 'Cancelled proposals cannot be sent.' };
  }
  proposal.status = 'SENT';
  proposal.sentAt = new Date().toISOString();
  return { ok: true, proposal };
}

export function signBanquetProposal(
  state: TenantBanquetProposalState,
  proposalId: string,
  payload: { signerName?: string; signerDesignation?: string }
): { ok: true; proposal: BanquetProposal; issuedMilestone: MilestoneInvoice | null } | { ok: false; status: number; code: string; error: string } {
  const proposal = state.proposals.find((p) => p.id === proposalId);
  if (!proposal) {
    return { ok: false, status: 404, code: 'PROPOSAL_NOT_FOUND', error: 'Proposal not found.' };
  }
  if (proposal.status === 'SIGNED') {
    return { ok: false, status: 409, code: 'ALREADY_SIGNED', error: 'Proposal has already been e-signed.' };
  }
  if (proposal.status === 'CANCELLED') {
    return { ok: false, status: 409, code: 'PROPOSAL_CANCELLED', error: 'Cancelled proposals cannot be signed.' };
  }
  const signerName = String(payload.signerName || '').trim();
  if (!signerName) {
    return { ok: false, status: 400, code: 'SIGNER_NAME_REQUIRED', error: 'Signer full name is required for e-signature.' };
  }
  const signerDesignation = String(payload.signerDesignation || 'Authorized Signatory').trim();
  const signedAt = new Date().toISOString();
  const signatureHash = sha256Hex(`${proposal.id}|${proposal.contentHash}|${signerName}|${signedAt}`);

  proposal.status = 'SIGNED';
  proposal.signedAt = signedAt;
  proposal.signerName = signerName;
  proposal.signerDesignation = signerDesignation;
  proposal.signatureHash = signatureHash;

  // Automatically issue Milestone #1 (Booking Advance)
  const firstMs = state.milestones.find((m) => m.proposalId === proposal.id && m.sequence === 1) || null;
  if (firstMs && firstMs.status === 'PENDING') {
    firstMs.status = 'ISSUED';
  }

  return { ok: true, proposal, issuedMilestone: firstMs };
}

export function collectMilestonePayment(
  state: TenantBanquetProposalState,
  db: RektrsDatabase,
  milestoneId: string,
  payload: {
    amountPaisa?: number;
    paymentMethod?: MilestonePaymentMethod;
    paymentRef?: string;
    actorName?: string;
  }
): { ok: true; milestone: MilestoneInvoice; journalId: string } | { ok: false; status: number; code: string; error: string } {
  const ms = state.milestones.find((m) => m.id === milestoneId);
  if (!ms) {
    return { ok: false, status: 404, code: 'MILESTONE_NOT_FOUND', error: 'Milestone invoice not found.' };
  }
  const proposal = state.proposals.find((p) => p.id === ms.proposalId);
  if (!proposal || proposal.status !== 'SIGNED') {
    return { ok: false, status: 409, code: 'PROPOSAL_NOT_SIGNED', error: 'Proposal must be e-signed before collecting milestone payments.' };
  }
  if (ms.status === 'PAID' || ms.balancePaisa <= 0) {
    return { ok: false, status: 409, code: 'MILESTONE_ALREADY_PAID', error: 'This milestone invoice is already fully paid.' };
  }

  const amountPaisa = Math.round(Number(payload.amountPaisa ?? ms.balancePaisa));
  if (!Number.isFinite(amountPaisa) || amountPaisa <= 0) {
    return { ok: false, status: 400, code: 'INVALID_PAYMENT_AMOUNT', error: 'Payment amount must be a positive integer in paisa.' };
  }
  if (amountPaisa > ms.balancePaisa) {
    return { ok: false, status: 400, code: 'OVERPAYMENT_BLOCKED', error: `Payment exceeds milestone balance of ${ms.balancePaisa} paisa.` };
  }

  const method: MilestonePaymentMethod =
    payload.paymentMethod === 'CASH' || payload.paymentMethod === 'CHEQUE' || payload.paymentMethod === 'CARD'
      ? payload.paymentMethod
      : 'IBFT';
  const paymentRef = String(payload.paymentRef || `${method}-${Date.now().toString().slice(-6)}`).trim();

  ms.paidPaisa += amountPaisa;
  ms.balancePaisa = Math.max(0, ms.amountPaisa - ms.paidPaisa);
  ms.status = ms.balancePaisa === 0 ? 'PAID' : 'PARTIAL';
  ms.paymentMethod = method;
  ms.paymentRef = paymentRef;
  ms.paidAt = new Date().toISOString();

  // If this milestone is now PAID, automatically issue the next PENDING milestone for this proposal
  if (ms.status === 'PAID') {
    const nextMs = state.milestones.find(
      (m) => m.proposalId === ms.proposalId && m.sequence === ms.sequence + 1 && m.status === 'PENDING'
    );
    if (nextMs) {
      nextMs.status = 'ISSUED';
    }
  }

  // Post balanced Double-Entry GL Journal
  const journalId = `jrn-bqt-${crypto.randomUUID().slice(0, 8)}`;
  const creditAccountCode = ms.isFinalSettlement ? '4010' : '2301';
  // GL-2: Post banquet milestone advance or final settlement relief into normalized Accounting GL Engine
  const glTenantId = getRequestScopeOrNull()?.tenantId || 'default';
  try {
    const debitAcct = method === 'CASH' ? '1001' : '1010';
    if (ms.isFinalSettlement) {
      const priorAdvances = state.milestones
        .filter((m) => m.proposalId === ms.proposalId && !m.isFinalSettlement)
        .reduce((sum, m) => sum + m.paidPaisa, 0);
      postBanquetAdvanceReliefJournal(glTenantId, {
        proposalId: `${ms.proposalId}:${ms.id}`,
        customerId: ms.clientName,
        advanceRelievedPaisa: priorAdvances,
        balanceReceivablePaisa: amountPaisa,
        revenuePaisa: priorAdvances + amountPaisa,
        taxPaisa: 0,
        branchId: db.branchName || 'HQ',
        actor: payload.actorName || 'BanquetManager',
      });
    } else {
      postNormalizedGlJournal(glTenantId, {
        ref: ms.invoiceNumber,
        branchId: db.branchName || 'HQ',
        sourceModule: 'BANQUET_PROPOSALS_MILESTONES',
        sourceDocId: `${ms.id}:${paymentRef}`,
        description: `${ms.proposalNumber} ${ms.label} advance via ${method} (${paymentRef}) — ${ms.clientName}`,
        createdBy: payload.actorName || 'BanquetManager',
        lines: [
          { accountCode: debitAcct, debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountCode: '2301', debitPaisa: 0, creditPaisa: amountPaisa, partyType: 'CUSTOMER', partyId: ms.clientName },
        ],
      });
    }
  } catch (glErr) {
    recordGlPostingFailure(glTenantId, {
      ref: ms.invoiceNumber,
      sourceModule: 'BANQUET_PROPOSALS_MILESTONES',
      sourceDocId: ms.id,
      errorMessage: glErr instanceof Error ? glErr.message : String(glErr),
    });
  }
  const creditAccountName = ms.isFinalSettlement ? 'Banquet & Catering Revenue' : 'Customer Banquet Advance Liability';

  db.journals.unshift({
    id: journalId,
    ref: ms.invoiceNumber,
    sourceModule: 'BANQUET_PROPOSALS_MILESTONES',
    description: `${ms.proposalNumber} ${ms.label} collected via ${method} (${paymentRef}) — ${ms.clientName}`,
    createdAt: ms.paidAt,
    lines: [
      {
        accountCode: '1010',
        accountName: 'Cash & Bank Treasury',
        debitPaisa: amountPaisa,
        creditPaisa: 0,
      },
      {
        accountCode: creditAccountCode,
        accountName: creditAccountName,
        debitPaisa: 0,
        creditPaisa: amountPaisa,
      },
    ],
    balanced: true,
  });

  ms.journalId = journalId;

  return { ok: true, milestone: ms, journalId };
}

export function buildBanquetProposalsOverview(state: TenantBanquetProposalState, db: RektrsDatabase) {
  const nonFilerTaxSuppressed = isNonFilerMode(db);
  const totalProposals = state.proposals.length;
  const signedProposals = state.proposals.filter((p) => p.status === 'SIGNED').length;
  const pipelineValuePaisa = state.proposals
    .filter((p) => p.status === 'DRAFT' || p.status === 'SENT')
    .reduce((s, p) => s + p.grandTotalPaisa, 0);
  const signedValuePaisa = state.proposals
    .filter((p) => p.status === 'SIGNED')
    .reduce((s, p) => s + p.grandTotalPaisa, 0);

  const signedIds = new Set(state.proposals.filter((p) => p.status === 'SIGNED').map((p) => p.id));
  const activeMilestones = state.milestones.filter((m) => signedIds.has(m.proposalId));
  const collectedPaisa = activeMilestones.reduce((s, m) => s + m.paidPaisa, 0);
  const outstandingPaisa = activeMilestones.reduce((s, m) => s + m.balancePaisa, 0);
  const conversionRatePct = totalProposals > 0 ? Math.round((signedProposals / totalProposals) * 100) : 0;

  return {
    kpis: {
      totalProposals,
      signedProposals,
      pipelineValuePaisa,
      signedValuePaisa,
      collectedPaisa,
      outstandingPaisa,
      conversionRatePct,
      nonFilerTaxSuppressed,
    },
    proposals: state.proposals,
    milestones: state.milestones,
  };
}
