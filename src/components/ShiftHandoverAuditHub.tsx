import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  MessageSquare,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type SubTab = 'BLIND_COUNT' | 'LP_ALERTS' | 'WHATSAPP_DIGEST';

interface DenominationCounts {
  n5000: number;
  n1000: number;
  n500: number;
  n100: number;
  n50: number;
  n20: number;
  n10: number;
  coinsPaisa: number;
}

interface ShiftHandoverRecord {
  id: string;
  handoverNumber: string;
  branchCode: string;
  terminalLabel: string;
  shiftLabel: 'MORNING' | 'EVENING' | 'NIGHT';
  outgoingStaffName: string;
  incomingStaffName: string;
  denominations: DenominationCounts;
  countedCashPaisa: number;
  expectedCashPaisa: number;
  variancePaisa: number;
  severity: 'EXACT' | 'MINOR_VARIANCE' | 'AUDIT_REQUIRED';
  status: 'PENDING_SIGNOFF' | 'APPROVED';
  notes?: string;
  approvedBy?: string;
  approvedAt?: string;
  journalId?: string;
  createdAt: string;
}

type LossAlertCategory =
  | 'CASH_SHORTAGE'
  | 'CASH_OVERAGE'
  | 'EXCESSIVE_VOIDS'
  | 'UNUSUAL_DISCOUNT'
  | 'NO_SALE_DRAWER_OPEN'
  | 'INVENTORY_SHRINKAGE';

type LossAlertSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

interface LossPreventionAlert {
  id: string;
  branchCode: string;
  category: LossAlertCategory;
  severity: LossAlertSeverity;
  staffName: string;
  amountAtRiskPaisa: number;
  detail: string;
  status: 'OPEN' | 'RESOLVED';
  createdAt: string;
  resolvedBy?: string;
  resolutionAction?: string;
}

interface WhatsAppDigestDispatch {
  id: string;
  recipientPhone: string;
  status: string;
  messagePreview: string;
  openAlertsIncluded: number;
  netVariancePaisa: number;
  dispatchedBy: string;
  dispatchedAt: string;
}

interface ShiftAuditOverviewPayload {
  ok: boolean;
  kpis: {
    totalHandovers: number;
    pendingSignOffs: number;
    netVariancePaisa: number;
    openAlertsCount: number;
    totalRiskPaisa: number;
    digestsSentCount: number;
  };
  handovers: ShiftHandoverRecord[];
  alerts: LossPreventionAlert[];
  digests: WhatsAppDigestDispatch[];
  digestPreview: string;
}

const ALERT_CATEGORY_LABELS: Record<LossAlertCategory, string> = {
  CASH_SHORTAGE: 'Cash Drawer Shortage',
  CASH_OVERAGE: 'Cash Drawer Overage',
  EXCESSIVE_VOIDS: 'Excessive Post-KOT Voids',
  UNUSUAL_DISCOUNT: 'Unusual Manual Discount',
  NO_SALE_DRAWER_OPEN: 'No-Sale Drawer Open Spike',
  INVENTORY_SHRINKAGE: 'High-Value Inventory Shrinkage',
};

export const ShiftHandoverAuditHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<SubTab>('BLIND_COUNT');
  const [data, setData] = useState<ShiftAuditOverviewPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Blind Count Form
  const [branchCode, setBranchCode] = useState('LHR-DHA');
  const [terminalLabel, setTerminalLabel] = useState('POS Till #1');
  const [shiftLabel, setShiftLabel] = useState<'MORNING' | 'EVENING' | 'NIGHT'>('EVENING');
  const [outgoingStaff, setOutgoingStaff] = useState('Bilal Ahmed');
  const [incomingStaff, setIncomingStaff] = useState('Usman Tariq');
  const [expectedPkr, setExpectedPkr] = useState('45000');
  const [n5000, setN5000] = useState('6');
  const [n1000, setN1000] = useState('10');
  const [n500, setN500] = useState('7');
  const [n100, setN100] = useState('5');
  const [n50, setN50] = useState('0');
  const [n20, setN20] = useState('0');
  const [n10, setN10] = useState('0');
  const [handoverNotes, setHandoverNotes] = useState('');
  const [printHandover, setPrintHandover] = useState<ShiftHandoverRecord | null>(null);
  const printRef = useRef<HTMLDivElement | null>(null);

  // Manual Loss-Prevention Alert Form
  const [alertBranch, setAlertBranch] = useState('LHR-DHA');
  const [alertCategory, setAlertCategory] = useState<LossAlertCategory>('EXCESSIVE_VOIDS');
  const [alertSeverity, setAlertSeverity] = useState<LossAlertSeverity>('HIGH');
  const [alertStaff, setAlertStaff] = useState('Cashier #2');
  const [alertRiskPkr, setAlertRiskPkr] = useState('3200');
  const [alertDetail, setAlertDetail] = useState('4 post-KOT voids in 35 minutes during dinner peak.');

  // WhatsApp Digest Dispatch Form
  const [ownerPhone, setOwnerPhone] = useState('+923001234567');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/shift-audit/overview', { credentials: 'include' });
      const json = await res.json();
      if (res.ok && json.ok) {
        setData(json);
      } else {
        notify('err', json.message || 'Failed to load shift handover audit data.');
      }
    } catch {
      notify('err', 'Network error while loading shift handover audit data.');
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const liveBlindTotalPaisa =
    ((Number(n5000) || 0) * 5000 +
      (Number(n1000) || 0) * 1000 +
      (Number(n500) || 0) * 500 +
      (Number(n100) || 0) * 100 +
      (Number(n50) || 0) * 50 +
      (Number(n20) || 0) * 20 +
      (Number(n10) || 0) * 10) *
    100;

  const handleSubmitHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/v1/shift-audit/handovers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          branchCode,
          terminalLabel,
          shiftLabel,
          outgoingStaffName: outgoingStaff,
          incomingStaffName: incomingStaff,
          expectedCashPaisa: Math.round(Number(expectedPkr) * 100),
          denominations: {
            n5000: Number(n5000) || 0,
            n1000: Number(n1000) || 0,
            n500: Number(n500) || 0,
            n100: Number(n100) || 0,
            n50: Number(n50) || 0,
            n20: Number(n20) || 0,
            n10: Number(n10) || 0,
            coinsPaisa: 0,
          },
          notes: handoverNotes.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not submit blind count.');
      } else {
        notify(
          'ok',
          json.autoAlert
            ? `${json.handover.handoverNumber} submitted — AUDIT_REQUIRED alert auto-flagged!`
            : `${json.handover.handoverNumber} submitted (${json.handover.severity}).`
        );
        setHandoverNotes('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApproveHandover = async (handoverId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/shift-audit/handovers/${encodeURIComponent(handoverId)}/approve`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ resolutionNote: 'Verified denomination count & signed off' }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Failed to approve shift handover.');
      } else {
        notify(
          'ok',
          json.journalId
            ? `${json.handover.handoverNumber} approved — Variance GL ${json.journalId} posted.`
            : `${json.handover.handoverNumber} approved (Exact match, no GL adjustment needed).`
        );
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrintHandover = (h: ShiftHandoverRecord) => {
    setPrintHandover(h);
    window.setTimeout(() => {
      if (printRef.current) {
        printElementInIsolation(printRef.current, {
          title: `Shift Handover Audit ${h.handoverNumber}`,
          pageSize: 'A4',
        });
      }
    }, 60);
  };

  const handleLogAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/v1/shift-audit/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          branchCode: alertBranch,
          category: alertCategory,
          severity: alertSeverity,
          staffName: alertStaff,
          amountAtRiskPaisa: Math.round(Number(alertRiskPkr) * 100),
          detail: alertDetail,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not log loss-prevention alert.');
      } else {
        notify('ok', `Logged ${json.alert.severity} alert for ${json.alert.branchCode}.`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResolveAlert = async (alertId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/shift-audit/alerts/${encodeURIComponent(alertId)}/resolve`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ resolutionAction: 'Investigated CCTV & POS audit log; resolved' }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not resolve alert.');
      } else {
        notify('ok', 'Loss-prevention alert marked RESOLVED.');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSendDigest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/v1/shift-audit/whatsapp-digest/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ recipientPhone: ownerPhone }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not queue WhatsApp digest.');
      } else {
        notify('ok', `WhatsApp Loss-Prevention Digest queued for ${json.dispatch.recipientPhone}.`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const kpis = data?.kpis;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-emerald-600" />
            Multi-Branch Shift Handover Audit, Blind-Count Variance &amp; WhatsApp LP Digest
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Denomination-level blind cash counts, automatic GL over/short posting (5420/4910), loss-prevention incident radar, and Sendqon WhatsApp owner digests.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {toast && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            toast.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Shifts Audited</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{kpis?.totalHandovers ?? 0}</div>
          <div className="text-[11px] text-slate-500">Blind count logs</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Pending Sign-Off</div>
          <div className={`mt-1 text-xl font-bold ${(kpis?.pendingSignOffs ?? 0) > 0 ? 'text-amber-600' : 'text-emerald-700'}`}>
            {kpis?.pendingSignOffs ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">Manager approval queue</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Net Cash Variance</div>
          <div className={`mt-1 text-xl font-bold ${(kpis?.netVariancePaisa ?? 0) < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
            {(kpis?.netVariancePaisa ?? 0) > 0 ? '+' : ''}
            {formatPKR(kpis?.netVariancePaisa ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500">Across all branches</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Open LP Alerts</div>
          <div className={`mt-1 text-xl font-bold ${(kpis?.openAlertsCount ?? 0) > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
            {kpis?.openAlertsCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">Loss-prevention flags</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total PKR At Risk</div>
          <div className="mt-1 text-xl font-bold text-rose-700">{formatPKR(kpis?.totalRiskPaisa ?? 0)}</div>
          <div className="text-[11px] text-slate-500">{kpis?.digestsSentCount ?? 0} WA digests sent</div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'BLIND_COUNT' as SubTab, label: 'Blind-Count Shift Handover', icon: ClipboardCheck },
          { id: 'LP_ALERTS' as SubTab, label: 'Loss-Prevention Incidents', icon: ShieldAlert },
          { id: 'WHATSAPP_DIGEST' as SubTab, label: 'WhatsApp Loss-Prevention Digest', icon: MessageSquare },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: BLIND COUNT */}
      {subTab === 'BLIND_COUNT' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form onSubmit={handleSubmitHandover} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Submit Blind Denomination Count</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Branch Code</label>
                <input value={branchCode} onChange={(e) => setBranchCode(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Shift</label>
                <select value={shiftLabel} onChange={(e) => setShiftLabel(e.target.value as 'MORNING' | 'EVENING' | 'NIGHT')} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                  <option value="MORNING">MORNING</option>
                  <option value="EVENING">EVENING</option>
                  <option value="NIGHT">NIGHT</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Outgoing Cashier</label>
                <input value={outgoingStaff} onChange={(e) => setOutgoingStaff(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Incoming Cashier</label>
                <input value={incomingStaff} onChange={(e) => setIncomingStaff(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">POS Terminal</label>
                <input value={terminalLabel} onChange={(e) => setTerminalLabel(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">System Expected (PKR)</label>
                <input type="number" min="0" value={expectedPkr} onChange={(e) => setExpectedPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
            </div>

            <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
              <div className="text-[11px] font-bold text-slate-700 mb-2">PKR Note Counts</div>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  ['5000', n5000, setN5000],
                  ['1000', n1000, setN1000],
                  ['500', n500, setN500],
                  ['100', n100, setN100],
                  ['50', n50, setN50],
                  ['20', n20, setN20],
                  ['10', n10, setN10],
                ].map(([label, val, setter]) => (
                  <div key={label as string}>
                    <label className="block text-[10px] font-semibold text-slate-500">Rs {label as string}</label>
                    <input
                      type="number"
                      min="0"
                      value={val as string}
                      onChange={(e) => (setter as React.Dispatch<React.SetStateAction<string>>)(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-xs"
                    />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex items-center justify-between text-xs font-bold text-slate-900 border-t border-slate-200 pt-1.5">
                <span>Blind Count Total:</span>
                <span className="text-emerald-700">{formatPKR(liveBlindTotalPaisa)}</span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Handover Notes (optional)</label>
              <input value={handoverNotes} onChange={(e) => setHandoverNotes(e.target.value)} placeholder="Petty cash vouchers, float check..." className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
            </div>

            <button type="submit" disabled={busy} className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              Submit Blind Handover Audit
            </button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Shift Handover Register</h3>
            {!data?.handovers.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No blind shift handovers logged yet. Submit a count on the left to test automatic variance detection &amp; GL posting.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.handovers.map((h) => (
                  <div key={h.id} className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                        <span>{h.handoverNumber}</span>
                        <span className="text-slate-500 font-normal">
                          {h.branchCode} · {h.shiftLabel} ({h.terminalLabel})
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            h.severity === 'AUDIT_REQUIRED'
                              ? 'bg-rose-100 text-rose-800'
                              : h.severity === 'MINOR_VARIANCE'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {h.severity}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {h.outgoingStaffName} → {h.incomingStaffName} · Counted {formatPKR(h.countedCashPaisa)} vs Expected {formatPKR(h.expectedCashPaisa)}
                      </div>
                      <div className={`text-[11px] font-semibold ${h.variancePaisa < 0 ? 'text-rose-600' : h.variancePaisa > 0 ? 'text-indigo-700' : 'text-emerald-700'}`}>
                        Variance: {h.variancePaisa > 0 ? '+' : ''}
                        {formatPKR(h.variancePaisa)}
                        {h.journalId ? ` · GL Posted: ${h.journalId}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handlePrintHandover(h)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        A4 Sheet
                      </button>
                      {h.status === 'PENDING_SIGNOFF' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApproveHandover(h.id)}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          Approve &amp; Post GL
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-bold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />
                          APPROVED
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: LOSS-PREVENTION ALERTS */}
      {subTab === 'LP_ALERTS' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form onSubmit={handleLogAlert} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Flag Loss-Prevention Incident</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Branch Code</label>
                <input value={alertBranch} onChange={(e) => setAlertBranch(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Severity</label>
                <select value={alertSeverity} onChange={(e) => setAlertSeverity(e.target.value as LossAlertSeverity)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="CRITICAL">CRITICAL</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Incident Category</label>
              <select value={alertCategory} onChange={(e) => setAlertCategory(e.target.value as LossAlertCategory)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                {(Object.keys(ALERT_CATEGORY_LABELS) as LossAlertCategory[]).map((c) => (
                  <option key={c} value={c}>
                    {ALERT_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Staff / Cashier</label>
                <input value={alertStaff} onChange={(e) => setAlertStaff(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Amount At Risk (PKR)</label>
                <input type="number" min="0" value={alertRiskPkr} onChange={(e) => setAlertRiskPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Audit Detail</label>
              <textarea rows={2} value={alertDetail} onChange={(e) => setAlertDetail(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
            </div>
            <button type="submit" disabled={busy} className="w-full rounded-lg bg-rose-600 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
              Log Loss-Prevention Alert
            </button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Loss-Prevention Incident Queue</h3>
            {!data?.alerts.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No loss-prevention alerts recorded yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.alerts.map((a) => (
                  <div key={a.id} className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                        <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                        <span>{ALERT_CATEGORY_LABELS[a.category]}</span>
                        <span className="text-slate-500 font-normal">({a.branchCode} · {a.staffName})</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${a.severity === 'CRITICAL' || a.severity === 'HIGH' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>
                          {a.severity}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">{a.detail}</div>
                      {a.resolutionAction && (
                        <div className="text-[11px] text-emerald-700 mt-0.5">Resolved by {a.resolvedBy}: {a.resolutionAction}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-xs font-bold text-rose-700 mr-1">{formatPKR(a.amountAtRiskPaisa)}</div>
                      {a.status === 'OPEN' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResolveAlert(a.id)}
                          className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                        >
                          Resolve Alert
                        </button>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-bold text-emerald-800">RESOLVED</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: WHATSAPP LOSS-PREVENTION DIGEST */}
      {subTab === 'WHATSAPP_DIGEST' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Live WhatsApp Digest Preview (Sendqon)</h3>
            <pre className="whitespace-pre-wrap rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5 font-sans text-xs text-slate-800">
              {data?.digestPreview || 'Loading digest preview...'}
            </pre>
            <form onSubmit={handleSendDigest} className="flex flex-wrap items-center gap-2 pt-1">
              <input
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                placeholder="+923001234567"
                className="flex-1 min-w-[180px] rounded-lg border border-slate-200 px-3 py-2 text-xs"
                required
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Send Digest via Sendqon
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Dispatch History</h3>
            {!data?.digests.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No WhatsApp digests dispatched yet.
              </div>
            ) : (
              <div className="space-y-2">
                {data.digests.map((d) => (
                  <div key={d.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between font-bold text-slate-900">
                      <span>{d.recipientPhone}</span>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-800">{d.status}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Sent by {d.dispatchedBy} · {new Date(d.dispatchedAt).toLocaleString()} · {d.openAlertsIncluded} open alert(s)
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Hidden A4 Printable Handover Audit Sheet */}
      <div className="hidden">
        <div ref={printRef} className="p-8 font-sans text-slate-900">
          {printHandover && (
            <div className="space-y-4">
              <div className="border-b-2 border-slate-900 pb-3 flex justify-between">
                <div>
                  <h1 className="text-xl font-bold">{ctx.branchName}</h1>
                  <p className="text-xs text-slate-600">Cash Drawer Blind-Count &amp; Shift Handover Audit Sheet</p>
                </div>
                <div className="text-right text-xs">
                  <div className="font-bold text-sm">{printHandover.handoverNumber}</div>
                  <div>{printHandover.branchCode} · {printHandover.shiftLabel}</div>
                  <div>{new Date(printHandover.createdAt).toLocaleString()}</div>
                </div>
              </div>
              <table className="w-full text-sm border border-slate-300">
                <tbody>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50 w-1/3">Outgoing / Incoming Staff</td>
                    <td className="p-2">{printHandover.outgoingStaffName} → {printHandover.incomingStaffName}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Blind Counted Cash</td>
                    <td className="p-2 font-bold">{formatPKR(printHandover.countedCashPaisa)}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">POS Expected Cash</td>
                    <td className="p-2">{formatPKR(printHandover.expectedCashPaisa)}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Variance &amp; Severity</td>
                    <td className="p-2 font-bold">
                      {printHandover.variancePaisa > 0 ? '+' : ''}
                      {formatPKR(printHandover.variancePaisa)} ({printHandover.severity})
                    </td>
                  </tr>
                  <tr>
                    <td className="p-2 font-semibold bg-slate-50">GL Journal Reference</td>
                    <td className="p-2 font-mono">{printHandover.journalId || 'None'}</td>
                  </tr>
                </tbody>
              </table>
              <div className="grid grid-cols-3 gap-6 pt-10 text-xs text-center">
                <div className="border-t border-slate-400 pt-1">Outgoing ({printHandover.outgoingStaffName})</div>
                <div className="border-t border-slate-400 pt-1">Incoming ({printHandover.incomingStaffName})</div>
                <div className="border-t border-slate-400 pt-1">Manager Sign-Off ({printHandover.approvedBy || 'Pending'})</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
