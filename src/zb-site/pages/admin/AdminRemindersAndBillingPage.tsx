import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Eye,
  MessageCircle,
  Play,
  RefreshCw,
  Send,
} from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  dryRunAdminBillingCycle,
  getAdminBillingRuns,
  getAdminReminders,
  resendAdminReminder,
  runAdminBillingCycle,
  type AdminBillingRunResult,
  type BillingRunHistoryEntry,
  type EnrichedReminderItem,
} from '@zb/lib/api';
import { formatDateTimeShort, formatPaisa } from '@zb/lib/money';

export function AdminRemindersAndBillingPage() {
  const { toast, confirm } = useFeedback();
  const [reminders, setReminders] = useState<EnrichedReminderItem[]>([]);
  const [runs, setRuns] = useState<BillingRunHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dryPreview, setDryPreview] = useState<AdminBillingRunResult | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [remRes, runRes] = await Promise.all([getAdminReminders(), getAdminBillingRuns()]);
      setReminders(remRes.reminders);
      setRuns(runRes.runs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reminders and billing runs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleDryRun = async () => {
    setBusyAction('dry-run');
    try {
      const result = await dryRunAdminBillingCycle();
      setDryPreview(result);
      toast.info(
        `Dry-run complete: ${result.expired} trials to expire, ${result.renewal_invoices} renewal invoices, ${result.tenants_suspended} suspensions. No data was modified.`
      );
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Billing dry-run failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLiveRun = async () => {
    const ok = await confirm({
      title: 'Execute Live Billing Cycle?',
      description:
        'Generates renewal invoices, expires finished trials, suspends overdue unpaid accounts, and queues billing reminders.',
      confirmLabel: 'Run Live Cycle',
      variant: 'primary',
    });
    if (!ok) return;
    setBusyAction('live-run');
    try {
      const result = await runAdminBillingCycle();
      setDryPreview(null);
      toast.success(
        `Live cycle executed: ${result.renewal_invoices} invoices generated, ${result.reminders_queued} reminders queued, ${result.tenants_suspended} suspended.`
      );
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Live billing run failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResend = async (item: EnrichedReminderItem) => {
    setBusyAction(item.id);
    try {
      await resendAdminReminder(item.id);
      toast.success(`Reminder re-queued for ${item.restaurant_name}.`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to resend reminder.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <AdminLayout
      title="Reminders & Billing Runs"
      subtitle="Preview billing cycles safely with Dry-Run before executing live, inspect run history, and follow up on overdue tenants with 1-click WhatsApp fallback."
      action={
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleDryRun()}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{busyAction === 'dry-run' ? 'Previewing…' : 'Dry-Run Preview'}</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleLiveRun()}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{busyAction === 'live-run' ? 'Running…' : 'Execute Live Cycle'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      }
    >
      {dryPreview && (
        <section className="rounded-xl bg-[#101820] text-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[#C8F546]">Non-Mutating Dry-Run Preview</div>
              <div className="text-sm font-mono-tabular text-slate-200 mt-0.5">
                Trials to expire: {dryPreview.expired} · Renewal invoices: {dryPreview.renewal_invoices} · Reminders:{' '}
                {dryPreview.reminders_queued} · Suspensions: {dryPreview.tenants_suspended}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDryPreview(null)}
              className="text-xs text-slate-300 hover:text-white underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          {dryPreview.preview_tenants && dryPreview.preview_tenants.length > 0 ? (
            <div className="rounded-lg bg-white/5 border border-white/10 divide-y divide-white/10 text-xs">
              {dryPreview.preview_tenants.map((row, idx) => (
                <div key={`${row.slug}-${idx}`} className="px-3.5 py-2 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-semibold text-white">{row.restaurant_name}</span>{' '}
                    <span className="font-mono-tabular text-slate-400">({row.slug})</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono-tabular">
                    <span className="text-[#C8F546]">{row.action}</span>
                    {row.amount_paisa > 0 && <span>{formatPaisa(row.amount_paisa)}</span>}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-400">No tenants require immediate billing action right now.</p>
          )}
        </section>
      )}

      {loading ? (
        <div className="space-y-4">
          <div className="h-44 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
          <div className="h-44 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
        </div>
      ) : error ? (
        <div className="rounded-xl bg-white border border-red-200 p-8 text-center space-y-3">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <p className="text-sm text-[#475569]">{error}</p>
          <button
            type="button"
            onClick={() => void loadData()}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Reminders Queue */}
          <section className="rounded-xl bg-white border border-[#101820]/10 overflow-hidden">
            <div className="px-5 py-4 border-b border-[#101820]/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#101820]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[#101820]">Billing Reminders Queue ({reminders.length})</h2>
              </div>
              <span className="text-xs text-[#64748B]">Email + 1-click WhatsApp fallback</span>
            </div>

            {reminders.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#64748B]">
                No billing reminders queued yet. Run a billing cycle or dry-run to inspect upcoming renewals.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[820px]">
                  <thead>
                    <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                      <th className="py-3 px-4">Tenant</th>
                      <th className="py-3 px-4">Reminder</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Queued At</th>
                      <th className="py-3 px-4 text-right">Follow-Up</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#101820]/8 text-xs">
                    {reminders.map((rem) => (
                      <tr key={rem.id} className="hover:bg-[#F7F8F3]/60">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#101820]">{rem.restaurant_name}</div>
                          <div className="text-[11px] text-[#64748B]">{rem.owner_email}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono-tabular font-semibold text-[#101820]">{rem.kind}</div>
                          <div className="text-[11px] text-[#64748B] truncate max-w-xs">{rem.message}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular font-bold text-[#101820]">
                          {formatPaisa(rem.amount_paisa)}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded font-semibold capitalize ${
                              rem.status === 'sent'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {rem.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-[#475569]">
                          {formatDateTimeShort(rem.created_at)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyAction === rem.id}
                              onClick={() => void handleResend(rem)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#101820]/10 border border-[#101820]/15 rounded-lg cursor-pointer"
                            >
                              <Send className="w-3 h-3" aria-hidden="true" />
                              <span>Resend</span>
                            </button>
                            <a
                              href={rem.whatsapp_deep_link}
                              target="_blank"
                              rel="noreferrer"
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                            >
                              <MessageCircle className="w-3 h-3" aria-hidden="true" />
                              <span>WhatsApp</span>
                            </a>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Billing Run History */}
          <section className="rounded-xl bg-white border border-[#101820]/10 overflow-hidden">
            <div className="px-5 py-4 border-b border-[#101820]/10">
              <h2 className="text-sm font-bold text-[#101820]">Billing Cycle Execution History ({runs.length})</h2>
            </div>
            {runs.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#64748B]">
                No billing cycles executed yet. Use Dry-Run Preview above to simulate a run.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[720px]">
                  <thead>
                    <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Mode</th>
                      <th className="py-3 px-4">Triggered By</th>
                      <th className="py-3 px-4 text-right">Invoices</th>
                      <th className="py-3 px-4 text-right">Reminders</th>
                      <th className="py-3 px-4 text-right">Suspended</th>
                      <th className="py-3 px-4">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#101820]/8 text-xs">
                    {runs.map((run) => (
                      <tr key={run.id} className="hover:bg-[#F7F8F3]/60">
                        <td className="py-3 px-4 font-mono-tabular text-[#475569]">
                          {formatDateTimeShort(run.created_at)}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded font-mono-tabular font-semibold ${
                              run.run_mode === 'LIVE'
                                ? 'bg-[#101820] text-[#C8F546]'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {run.run_mode}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[#101820]">{run.triggered_by}</td>
                        <td className="py-3 px-4 text-right font-mono-tabular">{run.invoices_generated}</td>
                        <td className="py-3 px-4 text-right font-mono-tabular">{run.reminders_queued}</td>
                        <td className="py-3 px-4 text-right font-mono-tabular">{run.tenants_suspended}</td>
                        <td className="py-3 px-4 text-[#475569]">{run.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </AdminLayout>
  );
}
