import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  CheckCircle2,
  Coins,
  Printer,
  RefreshCw,
  Users,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type SubTab = 'SCORECARDS' | 'COMMISSIONS' | 'LABOR_RATIO';

interface StaffScorecardRecord {
  id: string;
  branchCode: string;
  periodLabel: string;
  staffName: string;
  roleLabel: string;
  ordersHandled: number;
  totalSalesPaisa: number;
  upsellSalesPaisa: number;
  avgTicketPaisa: number;
  voidCount: number;
  avgGuestRating: number;
  performanceScore: number;
  tier: 'TOP_PERFORMER' | 'MEETS_TARGET' | 'COACHING_NEEDED';
  updatedAt: string;
}

interface UpsellCommissionPayout {
  id: string;
  voucherNumber: string;
  branchCode: string;
  periodLabel: string;
  staffName: string;
  upsellSalesPaisa: number;
  commissionRatePct: number;
  commissionPaisa: number;
  bonusPaisa: number;
  totalPayoutPaisa: number;
  status: 'PENDING' | 'DISBURSED';
  journalId?: string;
  createdBy: string;
  createdAt: string;
  disbursedBy?: string;
}

interface ShiftLaborRatioEntry {
  id: string;
  branchCode: string;
  shiftDate: string;
  shiftLabel: 'MORNING' | 'EVENING' | 'NIGHT';
  staffOnDutyCount: number;
  laborCostPaisa: number;
  netSalesPaisa: number;
  targetRatioPct: number;
  laborRatioPct: number;
  variancePct: number;
  status: 'OPTIMAL' | 'ELEVATED' | 'OVERSTAFFED_ALERT';
  createdAt: string;
}

interface StaffPerfOverviewPayload {
  ok: boolean;
  kpis: {
    totalScorecards: number;
    topPerformersCount: number;
    pendingCommissionsPaisa: number;
    disbursedCommissionsPaisa: number;
    avgLaborRatioPct: number;
    overstaffedShiftsCount: number;
  };
  scorecards: StaffScorecardRecord[];
  commissions: UpsellCommissionPayout[];
  laborRatios: ShiftLaborRatioEntry[];
}

export const StaffPerformanceLaborHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<SubTab>('SCORECARDS');
  const [data, setData] = useState<StaffPerfOverviewPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Scorecard Form
  const [scBranch, setScBranch] = useState('LHR-DHA');
  const [scPeriod, setScPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [scStaff, setScStaff] = useState('Ali Raza');
  const [scRole, setScRole] = useState('Senior Waiter');
  const [scOrders, setScOrders] = useState('140');
  const [scSalesPkr, setScSalesPkr] = useState('420000');
  const [scUpsellPkr, setScUpsellPkr] = useState('95000');
  const [scVoids, setScVoids] = useState('1');
  const [scRating, setScRating] = useState('4.8');

  // Commission Form
  const [cmBranch, setCmBranch] = useState('LHR-DHA');
  const [cmPeriod, setCmPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [cmStaff, setCmStaff] = useState('Ali Raza');
  const [cmUpsellPkr, setCmUpsellPkr] = useState('95000');
  const [cmRatePct, setCmRatePct] = useState('5');
  const [cmBonusPkr, setCmBonusPkr] = useState('1500');
  const [printVoucher, setPrintVoucher] = useState<UpsellCommissionPayout | null>(null);
  const printRef = useRef<HTMLDivElement | null>(null);

  // Labor Ratio Form
  const [lbBranch, setLbBranch] = useState('LHR-DHA');
  const [lbDate, setLbDate] = useState(new Date().toISOString().slice(0, 10));
  const [lbShift, setLbShift] = useState<'MORNING' | 'EVENING' | 'NIGHT'>('EVENING');
  const [lbStaffCount, setLbStaffCount] = useState('14');
  const [lbCostPkr, setLbCostPkr] = useState('38000');
  const [lbSalesPkr, setLbSalesPkr] = useState('125000');
  const [lbTargetPct, setLbTargetPct] = useState('22');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/staff-performance/overview', { credentials: 'include' });
      const json = await res.json();
      if (res.ok && json.ok) {
        setData(json);
      } else {
        notify('err', json.message || 'Failed to load staff performance data.');
      }
    } catch {
      notify('err', 'Network error while loading staff performance overview.');
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSaveScorecard = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/v1/staff-performance/scorecards', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          branchCode: scBranch,
          periodLabel: scPeriod,
          staffName: scStaff,
          roleLabel: scRole,
          ordersHandled: Number(scOrders) || 0,
          totalSalesPaisa: Math.round(Number(scSalesPkr) * 100),
          upsellSalesPaisa: Math.round(Number(scUpsellPkr) * 100),
          voidCount: Number(scVoids) || 0,
          avgGuestRating: Number(scRating) || 4.5,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not save scorecard.');
      } else {
        notify('ok', `Saved ${json.scorecard.staffName} — Score ${json.scorecard.performanceScore}/100 (${json.scorecard.tier}).`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCommission = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/v1/staff-performance/commissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          branchCode: cmBranch,
          periodLabel: cmPeriod,
          staffName: cmStaff,
          upsellSalesPaisa: Math.round(Number(cmUpsellPkr) * 100),
          commissionRatePct: Number(cmRatePct) || 5,
          bonusPaisa: Math.round(Number(cmBonusPkr) * 100),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not create commission payout.');
      } else {
        notify('ok', `Created ${json.payout.voucherNumber} (${formatPKR(json.payout.totalPayoutPaisa)}).`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisburseCommission = async (payoutId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/staff-performance/commissions/${encodeURIComponent(payoutId)}/disburse`, {
        method: 'PATCH',
        credentials: 'include',
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not disburse commission.');
      } else {
        notify('ok', `Disbursed ${json.payout.voucherNumber} — GL ${json.journalId} posted (Dr 5210 / Cr 1000).`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrintVoucher = (p: UpsellCommissionPayout) => {
    setPrintVoucher(p);
    window.setTimeout(() => {
      if (printRef.current) {
        printElementInIsolation(printRef.current, {
          title: `Incentive Voucher ${p.voucherNumber}`,
          pageSize: 'A4',
        });
      }
    }, 60);
  };

  const handleLogLaborRatio = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch('/api/v1/staff-performance/labor-ratios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          branchCode: lbBranch,
          shiftDate: lbDate,
          shiftLabel: lbShift,
          staffOnDutyCount: Number(lbStaffCount) || 1,
          laborCostPaisa: Math.round(Number(lbCostPkr) * 100),
          netSalesPaisa: Math.round(Number(lbSalesPkr) * 100),
          targetRatioPct: Number(lbTargetPct) || 22,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        notify('err', json.message || 'Could not record shift labor ratio.');
      } else {
        notify('ok', `Logged ${json.entry.branchCode} ${json.entry.shiftLabel}: ${json.entry.laborRatioPct}% (${json.entry.status}).`);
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
            <Award className="h-5 w-5 text-emerald-600" />
            Staff Performance Scorecards, Upsell Commissions &amp; Labor Cost-to-Sales Monitor
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Track server/cashier KPI scores, disburse upsell incentives with automatic GL posting (Dr 5210 / Cr 1000), and monitor shift labor-to-sales efficiency.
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
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Staff Evaluated</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{kpis?.totalScorecards ?? 0}</div>
          <div className="text-[11px] text-emerald-700">{kpis?.topPerformersCount ?? 0} top performers</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Pending Commissions</div>
          <div className="mt-1 text-xl font-bold text-amber-600">{formatPKR(kpis?.pendingCommissionsPaisa ?? 0)}</div>
          <div className="text-[11px] text-slate-500">Awaiting payout</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Disbursed Incentives</div>
          <div className="mt-1 text-xl font-bold text-emerald-700">{formatPKR(kpis?.disbursedCommissionsPaisa ?? 0)}</div>
          <div className="text-[11px] text-slate-500">Posted Dr 5210 / Cr 1000</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Avg Labor-to-Sales</div>
          <div className="mt-1 text-xl font-bold text-indigo-700">{kpis?.avgLaborRatioPct ?? 0}%</div>
          <div className="text-[11px] text-slate-500">Target &le; 22%</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Overstaffed Alerts</div>
          <div className={`mt-1 text-xl font-bold ${(kpis?.overstaffedShiftsCount ?? 0) > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
            {kpis?.overstaffedShiftsCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">Shifts &gt; target + 5%</div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'SCORECARDS' as SubTab, label: 'Staff Performance Scorecards', icon: Users },
          { id: 'COMMISSIONS' as SubTab, label: 'Upsell Commissions & Payouts', icon: Coins },
          { id: 'LABOR_RATIO' as SubTab, label: 'Shift Labor Cost-to-Sales', icon: Activity },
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

      {/* SUB-TAB 1: SCORECARDS */}
      {subTab === 'SCORECARDS' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form onSubmit={handleSaveScorecard} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Record Staff Scorecard</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Branch Code</label>
                <input value={scBranch} onChange={(e) => setScBranch(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Period (YYYY-MM)</label>
                <input value={scPeriod} onChange={(e) => setScPeriod(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Staff Name</label>
                <input value={scStaff} onChange={(e) => setScStaff(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Role</label>
                <input value={scRole} onChange={(e) => setScRole(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Orders</label>
                <input type="number" min="1" value={scOrders} onChange={(e) => setScOrders(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Voids</label>
                <input type="number" min="0" value={scVoids} onChange={(e) => setScVoids(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Rating (1-5)</label>
                <input type="number" min="1" max="5" step="0.1" value={scRating} onChange={(e) => setScRating(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Total Sales (PKR)</label>
                <input type="number" min="0" value={scSalesPkr} onChange={(e) => setScSalesPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Upsell Sales (PKR)</label>
                <input type="number" min="0" value={scUpsellPkr} onChange={(e) => setScUpsellPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
              </div>
            </div>
            <button type="submit" disabled={busy} className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              Save &amp; Score Staff
            </button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Staff Performance Leaderboard</h3>
            {!data?.scorecards.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No staff scorecards recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Staff</th>
                      <th className="py-2 pr-3 text-right">Orders</th>
                      <th className="py-2 pr-3 text-right">Avg Ticket</th>
                      <th className="py-2 pr-3 text-right">Upsell</th>
                      <th className="py-2 pr-3 text-right">Score</th>
                      <th className="py-2 text-right">Tier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.scorecards.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-bold text-slate-900">{s.staffName}</div>
                          <div className="text-[11px] text-slate-500">
                            {s.branchCode} · {s.roleLabel} · {s.periodLabel} · ★ {s.avgGuestRating}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-right">{s.ordersHandled}</td>
                        <td className="py-2.5 pr-3 text-right">{formatPKR(s.avgTicketPaisa)}</td>
                        <td className="py-2.5 pr-3 text-right font-semibold text-emerald-700">{formatPKR(s.upsellSalesPaisa)}</td>
                        <td className="py-2.5 pr-3 text-right font-bold">{s.performanceScore}/100</td>
                        <td className="py-2.5 text-right">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              s.tier === 'TOP_PERFORMER'
                                ? 'bg-emerald-100 text-emerald-800'
                                : s.tier === 'MEETS_TARGET'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {s.tier}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: COMMISSIONS */}
      {subTab === 'COMMISSIONS' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form onSubmit={handleCreateCommission} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Calculate Upsell Commission</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Branch Code</label>
                <input value={cmBranch} onChange={(e) => setCmBranch(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Period</label>
                <input value={cmPeriod} onChange={(e) => setCmPeriod(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Staff Name</label>
              <input value={cmStaff} onChange={(e) => setCmStaff(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Upsell (PKR)</label>
                <input type="number" min="1" value={cmUpsellPkr} onChange={(e) => setCmUpsellPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Rate (%)</label>
                <input type="number" min="0.5" max="50" step="0.5" value={cmRatePct} onChange={(e) => setCmRatePct(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Bonus (PKR)</label>
                <input type="number" min="0" value={cmBonusPkr} onChange={(e) => setCmBonusPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
              </div>
            </div>
            <button type="submit" disabled={busy} className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              Create Commission Voucher
            </button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Commission Payout Register</h3>
            {!data?.commissions.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No upsell commission vouchers created yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.commissions.map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                        <span>{c.voucherNumber}</span>
                        <span>· {c.staffName}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${c.status === 'DISBURSED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                          {c.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {c.branchCode} ({c.periodLabel}) · {c.commissionRatePct}% on {formatPKR(c.upsellSalesPaisa)} + Bonus {formatPKR(c.bonusPaisa)}
                      </div>
                      {c.journalId && <div className="text-[11px] text-emerald-700">GL Posted: {c.journalId}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-sm font-bold text-slate-900 mr-1">{formatPKR(c.totalPayoutPaisa)}</div>
                      <button
                        type="button"
                        onClick={() => handlePrintVoucher(c)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Voucher
                      </button>
                      {c.status === 'PENDING' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDisburseCommission(c.id)}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          Disburse &amp; Post GL
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Paid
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

      {/* SUB-TAB 3: SHIFT LABOR COST-TO-SALES RATIO */}
      {subTab === 'LABOR_RATIO' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form onSubmit={handleLogLaborRatio} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Log Shift Labor vs Net Sales</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Branch Code</label>
                <input value={lbBranch} onChange={(e) => setLbBranch(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Shift Date</label>
                <input type="date" value={lbDate} onChange={(e) => setLbDate(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Shift</label>
                <select value={lbShift} onChange={(e) => setLbShift(e.target.value as 'MORNING' | 'EVENING' | 'NIGHT')} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                  <option value="MORNING">MORNING</option>
                  <option value="EVENING">EVENING</option>
                  <option value="NIGHT">NIGHT</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Staff On Duty</label>
                <input type="number" min="1" value={lbStaffCount} onChange={(e) => setLbStaffCount(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" required />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Labor (PKR)</label>
                <input type="number" min="1" value={lbCostPkr} onChange={(e) => setLbCostPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Sales (PKR)</label>
                <input type="number" min="0" value={lbSalesPkr} onChange={(e) => setLbSalesPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" required />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Target %</label>
                <input type="number" min="5" max="80" value={lbTargetPct} onChange={(e) => setLbTargetPct(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
              </div>
            </div>
            <button type="submit" disabled={busy} className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              Record Labor Ratio
            </button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Shift Labor Efficiency Monitor</h3>
            {(kpis?.overstaffedShiftsCount ?? 0) > 0 && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{kpis?.overstaffedShiftsCount} shift(s) exceeded target labor-to-sales ratio by more than 5%.</span>
              </div>
            )}
            {!data?.laborRatios.length ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                No shift labor ratios recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Branch / Shift</th>
                      <th className="py-2 pr-3 text-right">Staff</th>
                      <th className="py-2 pr-3 text-right">Labor Cost</th>
                      <th className="py-2 pr-3 text-right">Net Sales</th>
                      <th className="py-2 pr-3 text-right">Ratio</th>
                      <th className="py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.laborRatios.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-bold text-slate-900">{r.branchCode} · {r.shiftLabel}</div>
                          <div className="text-[11px] text-slate-500">{r.shiftDate} (Target {r.targetRatioPct}%)</div>
                        </td>
                        <td className="py-2.5 pr-3 text-right">{r.staffOnDutyCount}</td>
                        <td className="py-2.5 pr-3 text-right">{formatPKR(r.laborCostPaisa)}</td>
                        <td className="py-2.5 pr-3 text-right">{formatPKR(r.netSalesPaisa)}</td>
                        <td className="py-2.5 pr-3 text-right font-bold">{r.laborRatioPct}%</td>
                        <td className="py-2.5 text-right">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              r.status === 'OVERSTAFFED_ALERT'
                                ? 'bg-rose-100 text-rose-800'
                                : r.status === 'ELEVATED'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Hidden A4 Printable Commission Voucher */}
      <div className="hidden">
        <div ref={printRef} className="p-8 font-sans text-slate-900">
          {printVoucher && (
            <div className="space-y-4">
              <div className="border-b-2 border-slate-900 pb-3 flex justify-between">
                <div>
                  <h1 className="text-xl font-bold">{ctx.branchName}</h1>
                  <p className="text-xs text-slate-600">Staff Upsell Incentive &amp; Commission Voucher</p>
                </div>
                <div className="text-right text-xs">
                  <div className="font-bold text-sm">{printVoucher.voucherNumber}</div>
                  <div>{printVoucher.branchCode} · {printVoucher.periodLabel}</div>
                  <div>Status: {printVoucher.status}</div>
                </div>
              </div>
              <table className="w-full text-sm border border-slate-300">
                <tbody>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50 w-1/3">Staff Member</td>
                    <td className="p-2 font-bold">{printVoucher.staffName}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Qualified Upsell Sales</td>
                    <td className="p-2">{formatPKR(printVoucher.upsellSalesPaisa)}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Commission ({printVoucher.commissionRatePct}%)</td>
                    <td className="p-2">{formatPKR(printVoucher.commissionPaisa)}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Performance Bonus</td>
                    <td className="p-2">{formatPKR(printVoucher.bonusPaisa)}</td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="p-2 font-semibold bg-slate-50">Total Net Payout</td>
                    <td className="p-2 text-lg font-bold">{formatPKR(printVoucher.totalPayoutPaisa)}</td>
                  </tr>
                  <tr>
                    <td className="p-2 font-semibold bg-slate-50">GL Journal Reference</td>
                    <td className="p-2 font-mono">{printVoucher.journalId || 'Pending Disbursement'}</td>
                  </tr>
                </tbody>
              </table>
              <div className="grid grid-cols-2 gap-8 pt-10 text-xs text-center">
                <div className="border-t border-slate-400 pt-1">Staff Signature ({printVoucher.staffName})</div>
                <div className="border-t border-slate-400 pt-1">Approved By ({printVoucher.disbursedBy || 'Branch Manager'})</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
