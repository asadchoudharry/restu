import React, { useEffect, useState } from 'react';
import {
  FileSignature,
  RefreshCw,
  Send,
  CheckCircle2,
  CreditCard,
  Plus,
  ShieldCheck,
  Calendar,
  Users,
  Receipt,
  Printer,
} from 'lucide-react';
import { printA4TableDocument } from '../utils/printDocument.ts';
import type { SystemContextPayload } from '../types/rektrs.ts';

interface ProposalLineItem {
  id: string;
  label: string;
  qty: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

interface BanquetProposal {
  id: string;
  proposalNumber: string;
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  eventTitle: string;
  eventDate: string;
  venueName: string;
  guestCount: number;
  items: ProposalLineItem[];
  subtotalPaisa: number;
  taxRatePct: number;
  taxPaisa: number;
  grandTotalPaisa: number;
  taxSuppressed: boolean;
  status: 'DRAFT' | 'SENT' | 'SIGNED' | 'CANCELLED';
  contentHash: string;
  sentAt?: string;
  signedAt?: string;
  signerName?: string;
  signerDesignation?: string;
  signatureHash?: string;
}

interface MilestoneInvoice {
  id: string;
  invoiceNumber: string;
  proposalId: string;
  proposalNumber: string;
  clientName: string;
  eventTitle: string;
  sequence: number;
  label: string;
  pct: number;
  amountPaisa: number;
  paidPaisa: number;
  balancePaisa: number;
  dueDate: string;
  status: 'PENDING' | 'ISSUED' | 'PARTIAL' | 'PAID';
  isFinalSettlement: boolean;
  paymentMethod?: string;
  paymentRef?: string;
  journalId?: string;
}

interface OverviewPayload {
  kpis: {
    totalProposals: number;
    signedProposals: number;
    pipelineValuePaisa: number;
    signedValuePaisa: number;
    collectedPaisa: number;
    outstandingPaisa: number;
    conversionRatePct: number;
    nonFilerTaxSuppressed: boolean;
  };
  proposals: BanquetProposal[];
  milestones: MilestoneInvoice[];
}

function formatPkr(paisa: number): string {
  return `PKR ${Math.round(paisa / 100).toLocaleString('en-PK')}`;
}

export const BanquetProposalsHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<'PROPOSALS' | 'MILESTONES'>('PROPOSALS');
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Create proposal form state
  const [showNewForm, setShowNewForm] = useState(false);
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState(() =>
    new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10)
  );
  const [venueName, setVenueName] = useState('Royal Marquee Hall A');
  const [guestCount, setGuestCount] = useState(120);
  const [perHeadPkr, setPerHeadPkr] = useState(2950);
  const [decorPkr, setDecorPkr] = useState(45000);

  // Inline E-Sign modal state
  const [signingProposalId, setSigningProposalId] = useState<string | null>(null);
  const [signerName, setSignerName] = useState('');
  const [signerDesignation, setSignerDesignation] = useState('Authorized Signatory');

  // Payment method selector per milestone
  const [payMethod, setPayMethod] = useState<'IBFT' | 'CASH' | 'CHEQUE' | 'CARD'>('IBFT');

  const fetchOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/banquet-proposals/overview', { credentials: 'include' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to load banquet proposals');
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load banquet proposals');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchOverview();
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const handleCreateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const items = [
        { label: `Banquet Menu (${guestCount} Guests)`, qty: guestCount, unitPricePaisa: Math.round(perHeadPkr * 100) },
      ];
      if (decorPkr > 0) {
        items.push({ label: 'Hall Setup, Stage & AV Package', qty: 1, unitPricePaisa: Math.round(decorPkr * 100) });
      }
      const res = await fetch('/api/v1/banquet-proposals/proposals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clientName,
          clientPhone,
          eventTitle,
          eventDate,
          venueName,
          guestCount,
          items,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to create proposal');
      setShowNewForm(false);
      setClientName('');
      setClientPhone('');
      setEventTitle('');
      showToast(`Proposal ${body.proposal.proposalNumber} created with 3 milestones.`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create proposal');
    }
  };

  const handleSend = async (proposalId: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/v1/banquet-proposals/proposals/${proposalId}/send`, {
        method: 'POST',
        credentials: 'include',
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to send proposal');
      showToast(`Proposal ${body.proposal.proposalNumber} marked SENT to client.`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send proposal');
    }
  };

  const handleSign = async (proposalId: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/v1/banquet-proposals/proposals/${proposalId}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ signerName, signerDesignation }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'E-signature failed');
      setSigningProposalId(null);
      setSignerName('');
      showToast(`E-Signed by ${body.proposal.signerName}. Booking Advance invoice issued.`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'E-signature failed');
    }
  };

  const handleCollect = async (ms: MilestoneInvoice) => {
    setError(null);
    try {
      const res = await fetch(`/api/v1/banquet-proposals/milestones/${ms.id}/collect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          amountPaisa: ms.balancePaisa,
          paymentMethod: payMethod,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Collection failed');
      showToast(`${ms.invoiceNumber} collected (${payMethod}) — GL ${body.journalId} posted.`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Collection failed');
    }
  };

  if (loading && !data) {
    return (
      <div className="p-6 text-sm text-slate-500 flex items-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin" /> Loading Banquet Digital Proposals & Milestone Engine...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <FileSignature className="w-5 h-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-slate-900">
              Banquet Digital Proposals, E-Signature & Milestone Invoices
            </h2>
            {data?.kpis.nonFilerTaxSuppressed && (
              <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Non-Filer 0% Tax Mode
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Tamper-evident SHA-256 client e-signatures, automatic 30/40/30 milestone invoicing & balanced GL posting.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowNewForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-700"
          >
            <Plus className="w-4 h-4" /> New Proposal
          </button>
          <button
            onClick={() => void fetchOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
          {error}
        </div>
      )}
      {toast && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 font-medium">
          {toast}
        </div>
      )}

      {/* 5-Card KPI Strip */}
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Open Pipeline</div>
            <div className="text-lg font-bold text-slate-900 mt-1">{formatPkr(data.kpis.pipelineValuePaisa)}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{data.kpis.totalProposals} total proposals</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Signed Contracts</div>
            <div className="text-lg font-bold text-indigo-700 mt-1">{formatPkr(data.kpis.signedValuePaisa)}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{data.kpis.signedProposals} e-signed</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Milestones Collected</div>
            <div className="text-lg font-bold text-emerald-700 mt-1">{formatPkr(data.kpis.collectedPaisa)}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">Posted to GL 1010</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Signed Receivable</div>
            <div className="text-lg font-bold text-amber-700 mt-1">{formatPkr(data.kpis.outstandingPaisa)}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">Upcoming milestones</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500 font-medium">Conversion Rate</div>
            <div className="text-lg font-bold text-slate-900 mt-1">{data.kpis.conversionRatePct}%</div>
            <div className="text-[11px] text-slate-400 mt-0.5">Proposal → Signed</div>
          </div>
        </div>
      )}

      {/* New Proposal Builder */}
      {showNewForm && (
        <form onSubmit={handleCreateProposal} className="bg-white border border-indigo-200 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="text-sm font-bold text-slate-900">Create Digital Banquet Proposal (Auto 30/40/30 Milestones)</div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <input
              required
              placeholder="Client / Company Name"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <input
              placeholder="Client Phone (+92...)"
              value={clientPhone}
              onChange={(e) => setClientPhone(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <input
              required
              placeholder="Event Title (e.g. Corporate Dinner)"
              value={eventTitle}
              onChange={(e) => setEventTitle(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <input
              required
              type="date"
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <select
              value={venueName || 'Grand Marquee Hall'}
              onChange={(e) => setVenueName(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white font-semibold"
            >
              <option value="Grand Marquee Hall">Grand Marquee Hall</option>
              <option value="Royal Crystal Ballroom">Royal Crystal Ballroom</option>
              <option value="Rooftop Terrace">Rooftop Terrace</option>
              <option value="Executive Boardroom">Executive Boardroom</option>
              <option value="Garden Lawn">Garden Lawn</option>
            </select>
            <input
              type="number"
              min={10}
              placeholder="Guests"
              value={guestCount}
              onChange={(e) => setGuestCount(Number(e.target.value))}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <input
              type="number"
              min={100}
              placeholder="Per Head (PKR)"
              value={perHeadPkr}
              onChange={(e) => setPerHeadPkr(Number(e.target.value))}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <input
              type="number"
              min={0}
              placeholder="Decor/AV Package (PKR)"
              value={decorPkr}
              onChange={(e) => setDecorPkr(Number(e.target.value))}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
          </div>
          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-slate-600">
              Estimated Subtotal: <strong>PKR {(guestCount * perHeadPkr + decorPkr).toLocaleString('en-PK')}</strong>
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowNewForm(false)}
                className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-700"
              >
                Save Proposal
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Sub-Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setSubTab('PROPOSALS')}
          className={`px-4 py-2 text-xs font-semibold rounded-xl ${
            subTab === 'PROPOSALS' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
          }`}
        >
          Digital Proposals & E-Sign ({data?.proposals.length ?? 0})
        </button>
        <button
          onClick={() => setSubTab('MILESTONES')}
          className={`px-4 py-2 text-xs font-semibold rounded-xl ${
            subTab === 'MILESTONES' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
          }`}
        >
          Milestone Invoices & GL ({data?.milestones.length ?? 0})
        </button>
      </div>

      {/* Tab 1: Proposals */}
      {subTab === 'PROPOSALS' && data && (
        <div className="space-y-3">
          {data.proposals.map((p) => (
            <div key={p.id} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-bold text-indigo-600">{p.proposalNumber}</span>
                    <span
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded-full ${
                        p.status === 'SIGNED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : p.status === 'SENT'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 mt-1">
                    {p.eventTitle} — {p.clientName}
                  </h3>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                    <span className="inline-flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> {p.eventDate}</span>
                    <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {p.guestCount} guests</span>
                    <span>{p.venueName}</span>
                  </div>
                </div>
                <div className="text-right space-y-1.5">
                  <button type="button" className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl bg-slate-900 text-white hover:bg-slate-800 cursor-pointer" onClick={() => printA4TableDocument({
                    title: 'Banquet Proposal', subtitle: p.proposalNumber,
                    meta: [['Client', p.clientName], ['Phone', p.clientPhone], ['Email', p.clientEmail || ''], ['Event', p.eventTitle], ['Event date', p.eventDate], ['Venue', p.venueName], ['Guests', String(p.guestCount)], ['Status', p.status]],
                    columns: [{ label: 'Item' }, { label: 'Qty', align: 'right' }, { label: 'Rate', align: 'right' }, { label: 'Amount', align: 'right' }],
                    rows: p.items.map((i) => [i.label, i.qty, formatPkr(i.unitPricePaisa), formatPkr(i.lineTotalPaisa)]),
                    totals: [['Subtotal', formatPkr(p.subtotalPaisa)], [p.taxSuppressed ? 'Tax (0%)' : `Tax (${p.taxRatePct}%)`, formatPkr(p.taxPaisa)], ['Grand Total', formatPkr(p.grandTotalPaisa)]],
                    notes: p.status === 'SIGNED' && p.signerName ? `E-signed by ${p.signerName} (${p.signerDesignation || 'Authorized Signatory'})${p.signedAt ? ` on ${String(p.signedAt).slice(0, 10)}` : ''}.` : 'Please confirm this proposal to reserve the date. Payment milestones will be issued after confirmation.',
                    emptyText: 'No line items on this proposal.',
                  })}><Printer className="w-3.5 h-3.5" /> Print A4 Proposal</button>
                  <div className="text-base font-bold text-slate-900">{formatPkr(p.grandTotalPaisa)}</div>
                  <div className="text-[11px] text-slate-400">
                    {p.taxSuppressed ? 'Tax Exempt / Non-Filer (0%)' : `Incl. ${p.taxRatePct}% Tax`}
                  </div>
                </div>
              </div>

              {p.status === 'SIGNED' && p.signatureHash && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3 py-2 text-xs text-emerald-800">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    E-Signed by <strong>{p.signerName}</strong> ({p.signerDesignation})
                  </span>
                  <span className="font-mono text-[11px] text-emerald-700">
                    SHA-256: {p.signatureHash.slice(0, 16)}…
                  </span>
                </div>
              )}

              {p.status !== 'SIGNED' && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {p.status === 'DRAFT' && (
                    <button
                      onClick={() => void handleSend(p.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100"
                    >
                      <Send className="w-3.5 h-3.5" /> Send to Client
                    </button>
                  )}
                  <button
                    onClick={() => setSigningProposalId(signingProposalId === p.id ? null : p.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Capture E-Signature
                  </button>
                </div>
              )}

              {signingProposalId === p.id && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
                  <input
                    placeholder="Client Signatory Full Name"
                    value={signerName}
                    onChange={(e) => setSignerName(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white flex-1 min-w-[180px]"
                  />
                  <select
                    value={signerDesignation}
                    onChange={(e) => setSignerDesignation(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-semibold flex-1 min-w-[160px]"
                  >
                    <option value="Authorized Signatory">Authorized Signatory</option>
                    <option value="Owner / Managing Partner">Owner / Managing Partner</option>
                    <option value="Director">Director</option>
                    <option value="Admin Manager">Admin Manager</option>
                    <option value="Procurement Head">Procurement Head</option>
                    <option value="Event Coordinator">Event Coordinator</option>
                  </select>
                  <button
                    onClick={() => void handleSign(p.id)}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    Confirm & Issue Milestone #1
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Tab 2: Milestones */}
      {subTab === 'MILESTONES' && data && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Receipt className="w-4 h-4 text-indigo-600" /> Automated 3-Stage Milestone Billing Ledger
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">Collection Mode:</span>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as 'IBFT' | 'CASH' | 'CHEQUE' | 'CARD')}
                className="px-2.5 py-1 border border-slate-200 rounded-lg text-xs font-semibold"
              >
                <option value="IBFT">IBFT</option>
                <option value="CASH">Cash</option>
                <option value="CHEQUE">Cheque</option>
                <option value="CARD">Card</option>
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Invoice</th>
                  <th className="px-4 py-3 font-semibold">Client / Event</th>
                  <th className="px-4 py-3 font-semibold">Milestone</th>
                  <th className="px-4 py-3 font-semibold">Due Date</th>
                  <th className="px-4 py-3 font-semibold text-right">Amount</th>
                  <th className="px-4 py-3 font-semibold text-right">Balance</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.milestones.map((ms) => {
                  const parentSigned = data.proposals.find((p) => p.id === ms.proposalId)?.status === 'SIGNED';
                  return (
                    <tr key={ms.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-800">{ms.invoiceNumber}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{ms.clientName}</div>
                        <div className="text-[11px] text-slate-500">{ms.eventTitle}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{ms.label}</td>
                      <td className="px-4 py-3 text-slate-600">{ms.dueDate}</td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900">{formatPkr(ms.amountPaisa)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-amber-700">{formatPkr(ms.balancePaisa)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            ms.status === 'PAID'
                              ? 'bg-emerald-50 text-emerald-700'
                              : ms.status === 'ISSUED'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {ms.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {ms.status !== 'PAID' && parentSigned ? (
                          <button
                            onClick={() => void handleCollect(ms)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                          >
                            <CreditCard className="w-3 h-3" /> Collect
                          </button>
                        ) : ms.status === 'PAID' ? (
                          <span className="text-[11px] text-emerald-700 font-medium">
                            {ms.paymentMethod} ✓
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Awaiting E-Sign</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
