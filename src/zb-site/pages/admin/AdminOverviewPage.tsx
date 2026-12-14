import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Eye, Play, RefreshCw } from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  dryRunAdminBillingCycle,
  getAdminStats,
  runAdminBillingCycle,
  type AdminBillingRunResult,
  type AdminStatsResponse,
} from '@zb/lib/api';
import { formatPaisa } from '@zb/lib/money';

export function AdminOverviewPage() {
  const { toast, confirm } = useFeedback();
  const [stats, setStats] = useState<AdminStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningBilling, setRunningBilling] = useState(false);
  const [runningDry, setRunningDry] = useState(false);
  const [lastRun, setLastRun] = useState<AdminBillingRunResult | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getAdminStats();
      setStats(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin KPIs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleDryRun = async () => {
    setRunningDry(true);
    try {
      const result = await dryRunAdminBillingCycle();
      setLastRun(result);
      toast.info(
        `Dry-run preview: ${result.expired} trials to expire, ${result.renewal_invoices} renewal invoices, ${result.tenants_suspended} suspensions.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Dry-run preview failed.');
    } finally {
      setRunningDry(false);
    }
  };

  const handleRunBillingCycle = async () => {
    const ok = await confirm({
      title: 'Run live billing cycle now?',
      description:
        'This evaluates expired trials, suspends overdue unpaid tenants, generates renewal invoices without duplicates, and queues billing reminders.',
      confirmLabel: 'Run Billing Cycle',
      variant: 'primary',
    });
    if (!ok) return;

    setRunningBilling(true);
    try {
      const result = await runAdminBillingCycle();
      setLastRun(result);
      toast.success(
        `Billing cycle completed: ${result.expired} expired, ${result.renewal_invoices} renewal invoices, ${result.tenants_suspended} suspended.`
      );
      await loadStats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Billing cycle run failed.');
    } finally {
      setRunningBilling(false);
    }
  };

  return (
    <AdminLayout
      title="Overview"
      subtitle="Platform-wide tenant subscriptions, cohort conversion, aging receivables, IBFT slips, and billing operations."
      action={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDryRun()}
            disabled={runningDry || runningBilling}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{runningDry ? 'Previewing…' : 'Dry-Run'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRunBillingCycle()}
            disabled={runningBilling || runningDry}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{runningBilling ? 'Running Cycle…' : 'Run Billing Cycle'}</span>
          </button>
        </div>
      }
    >
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Loading overview metrics">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl bg-white border border-red-200 p-8 text-center space-y-4">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <p className="text-sm text-[#475569]">{error}</p>
          <button
            type="button"
            onClick={() => void loadStats()}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : stats ? (
        <div className="space-y-6">
          {/* Primary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-1.5">
              <div className="text-xs font-medium text-[#64748B]">Total Tenants</div>
              <div className="font-mono-tabular text-3xl font-bold text-[#101820]">{stats.tenants_total}</div>
              <div className="text-xs text-[#475569] font-mono-tabular">
                {stats.trial} trial · {stats.active} active · {stats.expired} expired · {stats.suspended} suspended
              </div>
            </div>

            <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-1.5">
              <div className="text-xs font-medium text-[#64748B]">Expected Monthly Recurring</div>
              <div className="font-mono-tabular text-3xl font-bold text-[#101820]">
                {formatPaisa(stats.expected_monthly_paisa)}
              </div>
              <div className="text-xs text-[#475569] font-mono-tabular">
                Trial → Paid: {stats.cohorts?.trial_to_paid_rate_pct ?? 0}%
              </div>
            </div>

            <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-1.5">
              <div className="text-xs font-medium text-[#64748B]">Unpaid Receivables</div>
              <div className="font-mono-tabular text-3xl font-bold text-amber-700">
                {formatPaisa(stats.unpaid_paisa)}
              </div>
              <div className="text-xs font-mono-tabular text-[#475569]">
                {stats.unpaid_invoices} unpaid · {stats.pending_slips_count ?? 0} IBFT slip(s) pending
              </div>
            </div>

            <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-1.5">
              <div className="text-xs font-medium text-[#64748B]">Collected Revenue</div>
              <div className="font-mono-tabular text-3xl font-bold text-[#059669]">
                {formatPaisa(stats.paid_paisa)}
              </div>
              <div className="text-xs font-mono-tabular text-[#475569]">
                {stats.demo_requests_pending} demo leads · {stats.abandoned_signups_count ?? 0} abandoned signups
              </div>
            </div>
          </div>

          {/* Aging Receivables & Plan Cohort Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {stats.aging_receivables && (
              <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#101820]">Aging Receivables Breakdown</h2>
                  <span className="text-xs font-mono-tabular text-[#64748B]">
                    {stats.aging_receivables.overdue_count} overdue
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-lg bg-[#F7F8F3] p-3 border border-[#101820]/8">
                    <div className="text-[11px] font-medium text-[#64748B]">0–7 Days</div>
                    <div className="font-mono-tabular text-sm font-bold text-[#101820] mt-1">
                      {formatPaisa(stats.aging_receivables.d0_7_paisa)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-amber-50 p-3 border border-amber-200/70">
                    <div className="text-[11px] font-medium text-amber-800">8–14 Days</div>
                    <div className="font-mono-tabular text-sm font-bold text-amber-900 mt-1">
                      {formatPaisa(stats.aging_receivables.d8_14_paisa)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-red-50 p-3 border border-red-200/70">
                    <div className="text-[11px] font-medium text-red-700">15+ Days</div>
                    <div className="font-mono-tabular text-sm font-bold text-red-800 mt-1">
                      {formatPaisa(stats.aging_receivables.d15_plus_paisa)}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {stats.cohorts && (
              <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#101820]">MRR & Tenants by Plan Cohort</h2>
                  <span className="text-xs font-mono-tabular text-[#059669] font-semibold">
                    {stats.cohorts.trial_to_paid_rate_pct}% conversion
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {(['starter', 'growth', 'pro'] as const).map((tier) => (
                    <div key={tier} className="rounded-lg bg-[#F7F8F3] p-3 border border-[#101820]/8">
                      <div className="text-[11px] font-semibold capitalize text-[#64748B]">{tier}</div>
                      <div className="font-mono-tabular text-sm font-bold text-[#101820] mt-1">
                        {formatPaisa(stats.cohorts?.mrr_by_plan_paisa[tier] || 0)}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-[#475569] mt-0.5">
                        {stats.cohorts?.active_by_plan[tier] || 0} tenant(s)
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {lastRun && (
            <div className="rounded-xl bg-[#101820] text-white p-5 space-y-3">
              <div className="space-y-1">
                <div className="text-xs font-medium text-[#C8F546]">
                  {lastRun.dry_run ? 'Non-Mutating Billing Dry-Run Preview' : 'Last Billing Cycle Run Result'}
                </div>
                <div className="text-sm font-mono-tabular text-slate-200">
                  Expired: {lastRun.expired} · Renewal invoices: {lastRun.renewal_invoices} · Reminders queued:{' '}
                  {lastRun.reminders_queued} · Tenants suspended: {lastRun.tenants_suspended}
                </div>
              </div>
              {lastRun.preview_tenants && lastRun.preview_tenants.length > 0 && (
                <div className="rounded-lg bg-white/5 border border-white/10 divide-y divide-white/10 text-xs">
                  {lastRun.preview_tenants.map((pt, i) => (
                    <div key={`${pt.slug}-${i}`} className="px-3 py-2 flex items-center justify-between gap-2">
                      <span>
                        {pt.restaurant_name} <span className="text-slate-400">({pt.slug})</span>
                      </span>
                      <span className="font-mono-tabular text-[#C8F546]">{pt.action}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Quick Operations Jump Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Link
              to="/admin/tenants"
              className="rounded-xl bg-white border border-[#101820]/10 hover:border-[#101820]/30 p-5 flex items-center justify-between gap-4 transition-colors"
            >
              <div>
                <div className="text-sm font-bold text-[#101820]">Manage Tenants</div>
                <p className="text-xs text-[#64748B] mt-1">
                  Health scores, Operqon module overrides, and 15-min Read-Only Support View.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
            </Link>

            <Link
              to="/admin/invoices"
              className="rounded-xl bg-white border border-[#101820]/10 hover:border-[#101820]/30 p-5 flex items-center justify-between gap-4 transition-colors"
            >
              <div>
                <div className="text-sm font-bold text-[#101820]">Invoices & IBFT Slip Queue</div>
                <p className="text-xs text-[#64748B] mt-1">
                  {stats.pending_slips_count ?? 0} IBFT/Raast transfer slip(s) awaiting verification.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
            </Link>

            <Link
              to="/admin/health"
              className="rounded-xl bg-white border border-[#101820]/10 hover:border-[#101820]/30 p-5 flex items-center justify-between gap-4 transition-colors"
            >
              <div>
                <div className="text-sm font-bold text-[#101820]">Fleet Health & Audit Log</div>
                <p className="text-xs text-[#64748B] mt-1">
                  Fiscal queues, province banners, {stats.abandoned_signups_count ?? 0} abandoned signups, and audit trail.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}
    </AdminLayout>
  );
}
