import { DurableTenantStore } from './durable-module-store.ts';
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

function buildSeedState(): TenantBanquetProposalState {
  const nowIso = new Date().toISOString();

  // Proposal 1: SIGNED corporate banquet with 3 milestones (1 PAID, 1 ISSUED, 1 PENDING)
  const p1Items: ProposalLineItem[] = [
    { id: 'li-1', label: 'Executive Buffet Menu (Per Head)', qty: 150, unitPricePaisa: 320_000, lineTotalPaisa: 48_000_000 },
    { id: 'li-2', label: 'Grand Hall AV, Stage & Floral Setup', qty: 1, unitPricePaisa: 12_000_000, lineTotalPaisa: 12_000_000 },
  ];
  const p1Subtotal = 60_000_000; // PKR 600,000
  const p1Hash = sha256Hex(`BQT-2026-001|${p1Subtotal}|Crescent Textile Mills Ltd`);
  const p1SignedAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const p1SigHash = sha256Hex(`bqt-prop-1|${p1Hash}|Salman Qureshi|${p1SignedAt}`);

  const p1: BanquetProposal = {
    id: 'bqt-prop-1',
    proposalNumber: 'BQT-2026-001',
    clientName: 'Crescent Textile Mills Ltd',
    clientPhone: '+923001122334',
    clientEmail: 'events@crescenttextile.pk',
    eventTitle: 'Annual Distributors Gala Dinner',
    eventDate: isoDateOffset(14),
    venueName: 'Royal Marquee Hall A',
    guestCount: 150,
    items: p1Items,
    subtotalPaisa: p1Subtotal,
    taxRatePct: 0,
    taxPaisa: 0,
    grandTotalPaisa: p1Subtotal,
    taxSuppressed: true,
    status: 'SIGNED',
    contentHash: p1Hash,
    proposalToken: 'tok_bqt_2026_001',
    sentAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
    signedAt: p1SignedAt,
    signerName: 'Salman Qureshi',
    signerDesignation: 'VP Corporate Affairs',
    signatureHash: p1SigHash,
    createdAt: new Date(Date.now() - 6 * 86_400_000).toISOString(),
  };

  // Proposal 2: SENT wedding walima proposal awaiting client e-signature
  const p2Items: ProposalLineItem[] = [
    { id: 'li-3', label: 'Royal Walima 1-Dish + Live BBQ Menu', qty: 250, unitPricePaisa: 280_000, lineTotalPaisa: 70_000_000 },
    { id: 'li-4', label: 'Bridal Lounge & Valet Parking Package', qty: 1, unitPricePaisa: 5_000_000, lineTotalPaisa: 5_000_000 },
  ];
  const p2Subtotal = 75_000_000; // PKR 750,000
  const p2Hash = sha256Hex(`BQT-2026-002|${p2Subtotal}|Dr. Tariq Mehmood Family`);

  const p2: BanquetProposal = {
    id: 'bqt-prop-2',
    proposalNumber: 'BQT-2026-002',
    clientName: 'Dr. Tariq Mehmood Family',
    clientPhone: '+923214455667',
    clientEmail: 'tariq.mehmood@example.pk',
    eventTitle: 'Walima Reception — 250 Guests',
    eventDate: isoDateOffset(28),
    venueName: 'Emerald Banquet Lawn',
    guestCount: 250,
    items: p2Items,
    subtotalPaisa: p2Subtotal,
    taxRatePct: 0,
    taxPaisa: 0,
    grandTotalPaisa: p2Subtotal,
    taxSuppressed: true,
    status: 'SENT',
    contentHash: p2Hash,
    proposalToken: 'tok_bqt_2026_002',
    sentAt: new Date(Date.now() - 1 * 86_400_000).toISOString(),
    createdAt: nowIso,
  };

  const milestones: MilestoneInvoice[] = [
    {
      id: 'bqt-ms-1',
      invoiceNumber: 'BQT-INV-001-M1',
      proposalId: p1.id,
      proposalNumber: p1.proposalNumber,
      clientName: p1.clientName,
      eventTitle: p1.eventTitle,
      sequence: 1,
      label: '30% Booking Advance',
      pct: 30,
      amountPaisa: 18_000_000,
      paidPaisa: 18_000_000,
      balancePaisa: 0,
      dueDate: isoDateOffset(-2),
      status: 'PAID',
      isFinalSettlement: false,
      paymentMethod: 'IBFT',
      paymentRef: 'IBFT-HBL-994821',
      paidAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    },
    {
      id: 'bqt-ms-2',
      invoiceNumber: 'BQT-INV-001-M2',
      proposalId: p1.id,
      proposalNumber: p1.proposalNumber,
      clientName: p1.clientName,
      eventTitle: p1.eventTitle,
      sequence: 2,
      label: '40% Pre-Event Confirmation',
      pct: 40,
      amountPaisa: 24_000_000,
      paidPaisa: 0,
      balancePaisa: 24_000_000,
      dueDate: isoDateOffset(7),
      status: 'ISSUED',
      isFinalSettlement: false,
    },
    {
      id: 'bqt-ms-3',
      invoiceNumber: 'BQT-INV-001-M3',
      proposalId: p1.id,
      proposalNumber: p1.proposalNumber,
      clientName: p1.clientName,
      eventTitle: p1.eventTitle,
      sequence: 3,
      label: '30% Final Settlement',
      pct: 30,
      amountPaisa: 18_000_000,
      paidPaisa: 0,
      balancePaisa: 18_000_000,
      dueDate: p1.eventDate,
      status: 'PENDING',
      isFinalSettlement: true,
    },
    {
      id: 'bqt-ms-4',
      invoiceNumber: 'BQT-INV-002-M1',
      proposalId: p2.id,
      proposalNumber: p2.proposalNumber,
      clientName: p2.clientName,
      eventTitle: p2.eventTitle,
      sequence: 1,
      label: '30% Booking Advance',
      pct: 30,
      amountPaisa: 22_500_000,
      paidPaisa: 0,
      balancePaisa: 22_500_000,
      dueDate: isoDateOffset(3),
      status: 'PENDING',
      isFinalSettlement: false,
    },
    {
      id: 'bqt-ms-5',
      invoiceNumber: 'BQT-INV-002-M2',
      proposalId: p2.id,
      proposalNumber: p2.proposalNumber,
      clientName: p2.clientName,
      eventTitle: p2.eventTitle,
      sequence: 2,
      label: '40% Pre-Event Confirmation',
      pct: 40,
      amountPaisa: 30_000_000,
      paidPaisa: 0,
      balancePaisa: 30_000_000,
      dueDate: isoDateOffset(21),
      status: 'PENDING',
      isFinalSettlement: false,
    },
    {
      id: 'bqt-ms-6',
      invoiceNumber: 'BQT-INV-002-M3',
      proposalId: p2.id,
      proposalNumber: p2.proposalNumber,
      clientName: p2.clientName,
      eventTitle: p2.eventTitle,
      sequence: 3,
      label: '30% Final Settlement',
      pct: 30,
      amountPaisa: 22_500_000,
      paidPaisa: 0,
      balancePaisa: 22_500_000,
      dueDate: p2.eventDate,
      status: 'PENDING',
      isFinalSettlement: true,
    },
  ];

  return { proposals: [p1, p2], milestones };
}

export function getTenantBanquetProposalState(tenantId: string): TenantBanquetProposalState {
  const existing = tenantStates.get(tenantId);
  if (existing) return existing;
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
  const creditAccountCode = ms.isFinalSettlement ? '4000' : '2100';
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
