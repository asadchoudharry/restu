import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  RefreshCw,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface OperationalIntelligencePanelProps {
  ctx: SystemContextPayload;
}

interface PrimeCostData {
  branchId: string;
  branchName: string | null;
  localBusinessDate: string | null;
  currency: string;
  dataStatus: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN' | 'EMPTY' | 'STALE';
  unknownReason: string | null;
  netSalesMinor: number | null;
  cogsMinor: number | null;
  labourMinor: number | null;
  primeCostMinor: number | null;
  cogsBps: number | null;
  labourBps: number | null;
  primeCostBps: number | null;
  targetPrimeCostBps: number;
  varianceVsTargetBps: number | null;
  freshnessSeconds: number | null;
  isStale: boolean;
  sourceCoverage: {
    posSales: boolean;
    recipeCogs: boolean;
    labourPayroll: boolean;
    missingSources: string[];
  };
}

interface ExceptionRow {
  branchId: string;
  branchName: string;
  localBusinessDate: string;
  orderCount: number;
  netSalesMinor: number;
  primeCostBps: number | null;
  discountRateBps: number;
  voidRateBps: number;
  compRateBps: number;
  noSalesPer100Orders: number;
  openAnomalyCount: number;
  exceptionScore: number;
  flags: string[];
}

interface MenuMatrixData {
  channel: string;
  isEmpty: boolean;
  thresholds: {
    popularityThresholdBps: number;
    weightedAvgContributionMinor: number | null;
  };
  summary: {
    totalItems: number;
    stars: number;
    plowhorses: number;
    puzzles: number;
    dogs: number;
    uncosted: number;
  };
  items: Array<{
    itemId: string;
    itemName: string;
    effectivePriceMinor: number;
    recipeCostMinor: number | null;
    unitContributionMinor: number | null;
    unitsSold: number;
    popularityShareBps: number;
    quadrant: string;
    recommendedAction: string;
  }>;
}

interface ReconData {
  isEmpty: boolean;
  totals: {
    totalItems: number;
    matchedCount: number;
    unmatchedCount: number;
    disputedCount: number;
    unmatchedNetMinor: number;
  };
  candidates: Array<{
    id: string;
    matchType: string;
    varianceMinor: number;
    confidenceBps: number;
    explanation: string;
    status: string;
  }>;
}

interface AnomalyData {
  isEmpty: boolean;
  events: Array<{
    id: string;
    branchId: string;
    eventType: string;
    severity: string;
    localBusinessDate: string;
    impactMinor: number;
    baselineBps: number;
    observedBps: number;
    explanation: string;
    status: string;
  }>;
}

function formatBps(bps: number | null): string {
  if (bps === null) return 'Unknown';
  return `${(bps / 100).toFixed(2)}%`;
}

export const OperationalIntelligencePanel: React.FC<OperationalIntelligencePanelProps> = ({
  ctx,
}) => {
  const activeBranchId = (ctx as { branchId?: string; branchName?: string }).branchId || ctx.branchName || 'main-branch';
  const [channel, setChannel] = useState<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' | 'ONLINE'>('DINE_IN');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState<Record<string, string>>({});
  const [reconReason, setReconReason] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [primeCost, setPrimeCost] = useState<PrimeCostData | null>(null);
  const [exceptions, setExceptions] = useState<ExceptionRow[]>([]);
  const [menuMatrix, setMenuMatrix] = useState<MenuMatrixData | null>(null);
  const [recon, setRecon] = useState<ReconData | null>(null);
  const [anomalies, setAnomalies] = useState<AnomalyData | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch(
        `/api/v1/ops-intel/overview?branchId=${encodeURIComponent(activeBranchId)}&channel=${encodeURIComponent(channel)}`,
        { credentials: 'include' }
      );
      if (res.status === 403) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Unable to load operational intelligence data.');
      } else {
        setPrimeCost(data.primeCost || null);
        setExceptions(data.exceptions?.rows || []);
        setMenuMatrix(data.menuEngineering || null);
        setRecon(data.reconciliation || null);
        setAnomalies(data.anomalies || null);
      }
    } catch {
      setError('Network error while loading operational intelligence.');
    } finally {
      setLoading(false);
    }
  }, [activeBranchId, channel]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleReconDecision = async (
    candidateId: string,
    decision: 'APPROVE_MATCH' | 'APPROVE_VARIANCE' | 'ESCALATE_DISPUTE'
  ) => {
    const reason = (reconReason[candidateId] || '').trim();
    if (reason.length < 3) {
      setFeedback({ kind: 'err', text: 'Please enter a brief audit reason before submitting.' });
      return;
    }
    setBusyId(candidateId);
    try {
      const res = await fetch('/api/v1/ops-intel/reconciliation/decisions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ branchId: activeBranchId, candidateId, decision, reason }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Could not record reconciliation decision.' });
      } else {
        setFeedback({ kind: 'ok', text: 'Reconciliation decision recorded to the audit log.' });
        await loadOverview();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleAnomalyReview = async (
    anomalyId: string,
    action: 'MARK_FALSE_POSITIVE' | 'CONFIRM_ISSUE' | 'DISMISS'
  ) => {
    const notes = (reviewNote[anomalyId] || '').trim();
    if (notes.length < 3) {
      setFeedback({ kind: 'err', text: 'Please enter reviewer notes before recording an action.' });
      return;
    }
    setBusyId(anomalyId);
    try {
      const res = await fetch(`/api/v1/ops-intel/anomalies/${encodeURIComponent(anomalyId)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action, notes }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Could not save review action.' });
      } else {
        setFeedback({ kind: 'ok', text: 'Human review action saved.' });
        await loadOverview();
      }
    } finally {
      setBusyId(null);
    }
  };

  if (forbidden) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        Access to Operational Intelligence is restricted for your current branch scope or role.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Operational Intelligence</h2>
          <p className="text-xs text-slate-500">
            Live Prime Cost, branch exceptions, live-priced menu engineering, 3-way cashflow reconciliation, and human-reviewed loss-prevention signals.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Pricing channel"
            value={channel}
            onChange={(e) => setChannel(e.target.value as typeof channel)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="DINE_IN">Dine-In</option>
            <option value="TAKEAWAY">Takeaway</option>
            <option value="DELIVERY">Delivery</option>
            <option value="ONLINE">Online</option>
          </select>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            feedback.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="rounded border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-500">
          Loading live operational metrics...
        </div>
      ) : (
        <>
          {/* 1. Live Prime Cost Gauge */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">Live Prime Cost Gauge</h3>
              </div>
              {primeCost && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                  <Clock className="h-3 w-3" />
                  Status: {primeCost.dataStatus}
                  {primeCost.freshnessSeconds !== null
                    ? ` · ${primeCost.freshnessSeconds}s ago`
                    : ''}
                </span>
              )}
            </div>

            {!primeCost || primeCost.dataStatus === 'EMPTY' ? (
              <p className="mt-3 text-xs text-slate-500">
                No sales, recipe COGS, or labour payroll records have been synced for this branch yet. Live Prime Cost appears automatically once verified operational data is recorded.
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-medium text-slate-500">Prime Cost %</div>
                  <div className="mt-1 text-xl font-bold text-slate-900">
                    {formatBps(primeCost.primeCostBps)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Target: {formatBps(primeCost.targetPrimeCostBps)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-medium text-slate-500">COGS %</div>
                  <div className="mt-1 text-lg font-bold text-slate-900">
                    {formatBps(primeCost.cogsBps)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {primeCost.cogsMinor !== null ? formatPKR(primeCost.cogsMinor) : 'Missing'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-medium text-slate-500">Labour %</div>
                  <div className="mt-1 text-lg font-bold text-slate-900">
                    {formatBps(primeCost.labourBps)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {primeCost.labourMinor !== null ? formatPKR(primeCost.labourMinor) : 'Missing'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-medium text-slate-500">Net Sales</div>
                  <div className="mt-1 text-lg font-bold text-slate-900">
                    {primeCost.netSalesMinor !== null
                      ? formatPKR(primeCost.netSalesMinor)
                      : 'Missing'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {primeCost.unknownReason || 'All sources covered'}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 2. Multi-Branch Exception Leaderboard */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <h3 className="text-sm font-bold text-slate-900">Multi-Branch Exception Leaderboard</h3>
            </div>
            {exceptions.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No branch exception records available for your authorized branches yet.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Branch</th>
                      <th className="px-3 py-2">Prime Cost</th>
                      <th className="px-3 py-2">Discounts</th>
                      <th className="px-3 py-2">Voids</th>
                      <th className="px-3 py-2">No-Sales / 100</th>
                      <th className="px-3 py-2">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {exceptions.map((row) => (
                      <tr key={row.branchId}>
                        <td className="px-3 py-2 font-semibold text-slate-900">{row.branchName}</td>
                        <td className="px-3 py-2">{formatBps(row.primeCostBps)}</td>
                        <td className="px-3 py-2">{formatBps(row.discountRateBps)}</td>
                        <td className="px-3 py-2">{formatBps(row.voidRateBps)}</td>
                        <td className="px-3 py-2">{row.noSalesPer100Orders}</td>
                        <td className="px-3 py-2 font-bold text-slate-900">{row.exceptionScore}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 3. Live-Priced Menu Engineering Matrix */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Live-Priced Menu Engineering ({channel})
              </h3>
            </div>
            {!menuMatrix || menuMatrix.isEmpty ? (
              <p className="mt-3 text-xs text-slate-500">
                {ctx.catalog.length === 0
                  ? 'No menu items yet. Add your menu in Menu Studio — the matrix builds from your actual dishes, prices and recipes.'
                  : 'No menu engineering evaluation has been run for this branch and channel yet.'}
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">Live Price</th>
                      <th className="px-3 py-2">Recipe Cost</th>
                      <th className="px-3 py-2">Contribution</th>
                      <th className="px-3 py-2">Units Sold</th>
                      <th className="px-3 py-2">Quadrant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {menuMatrix.items.map((item) => (
                      <tr key={item.itemId}>
                        <td className="px-3 py-2 font-semibold text-slate-900">{item.itemName}</td>
                        <td className="px-3 py-2">{formatPKR(item.effectivePriceMinor)}</td>
                        <td className="px-3 py-2">
                          {item.recipeCostMinor !== null ? formatPKR(item.recipeCostMinor) : 'Uncosted'}
                        </td>
                        <td className="px-3 py-2">
                          {item.unitContributionMinor !== null
                            ? formatPKR(item.unitContributionMinor)
                            : '—'}
                        </td>
                        <td className="px-3 py-2">{item.unitsSold}</td>
                        <td className="px-3 py-2 font-semibold text-slate-800">{item.quadrant}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 4. Three-Way Reconciliation Workbench */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-blue-600" />
              <h3 className="text-sm font-bold text-slate-900">
                3-Way Cashflow & Aggregator Reconciliation
              </h3>
            </div>
            {!recon || recon.isEmpty ? (
              <p className="mt-3 text-xs text-slate-500">
                No POS, aggregator, or bank settlement batches have been imported for this branch yet.
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                  <span>Matched: <strong>{recon.totals.matchedCount}</strong></span>
                  <span>Unmatched: <strong>{recon.totals.unmatchedCount}</strong></span>
                  <span>Disputed: <strong>{recon.totals.disputedCount}</strong></span>
                </div>
                {recon.candidates.filter((c) => c.status === 'PROPOSED').map((c) => (
                  <div
                    key={c.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2"
                  >
                    <div className="font-semibold text-slate-900">
                      {c.matchType} · Variance: {formatPKR(c.varianceMinor)}
                    </div>
                    <p className="text-slate-600">{c.explanation}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        placeholder="Audit reason (required)"
                        value={reconReason[c.id] || ''}
                        onChange={(e) =>
                          setReconReason((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => void handleReconDecision(c.id, 'APPROVE_VARIANCE')}
                        className="rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        Approve Variance
                      </button>
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => void handleReconDecision(c.id, 'ESCALATE_DISPUTE')}
                        className="rounded bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        Dispute
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 5. Loss-Prevention Anomaly Inbox */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-600" />
              <h3 className="text-sm font-bold text-slate-900">Loss-Prevention Anomaly Inbox</h3>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              All signals require human verification and review; no automatic disciplinary action or accusation is made.
            </p>
            {!anomalies || anomalies.isEmpty ? (
              <p className="mt-3 text-xs text-slate-500">
                No anomaly signals recorded for this branch.
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                {anomalies.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">
                        {ev.eventType} · {ev.severity}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200">
                        <CheckCircle2 className="h-3 w-3" />
                        {ev.status}
                      </span>
                    </div>
                    <p className="text-slate-600">{ev.explanation}</p>
                    {ev.status === 'OPEN' || ev.status === 'UNDER_REVIEW' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          placeholder="Reviewer notes (required)"
                          value={reviewNote[ev.id] || ''}
                          onChange={(e) =>
                            setReviewNote((prev) => ({ ...prev, [ev.id]: e.target.value }))
                          }
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busyId === ev.id}
                          onClick={() => void handleAnomalyReview(ev.id, 'MARK_FALSE_POSITIVE')}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          Mark False Positive
                        </button>
                        <button
                          type="button"
                          disabled={busyId === ev.id}
                          onClick={() => void handleAnomalyReview(ev.id, 'CONFIRM_ISSUE')}
                          className="rounded bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                        >
                          Confirm Issue
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
