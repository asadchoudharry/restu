import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  FileCheck2,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  approveAdminSlip,
  getAdminInvoices,
  getAdminSlips,
  getAdminTenants,
  issueCustomAdminInvoice,
  markAdminInvoicePaid,
  rejectAdminSlip,
  voidAdminInvoice,
  type AdminInvoiceView,
  type AdminTenantView,
  type InvoiceStatus,
  type PaymentSlipRecord,
} from '@zb/lib/api';
import { formatDateShort, formatDateTimeShort, formatPaisa } from '@zb/lib/money';

type InvoiceFilter = 'all' | InvoiceStatus;
type ActiveTab = 'invoices' | 'slips';

export function AdminInvoicesPage() {
  const { toast, confirm } = useFeedback();
  const [tab, setTab] = useState<ActiveTab>('invoices');
  const [invoices, setInvoices] = useState<AdminInvoiceView[]>([]);
  const [slips, setSlips] = useState<PaymentSlipRecord[]>([]);
  const [tenants, setTenants] = useState<AdminTenantView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InvoiceFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Custom Invoice Modal
  const [customOpen, setCustomOpen] = useState(false);
  const [cSlug, setCSlug] = useState('');
  const [cAmountPkr, setCAmountPkr] = useState('5000');
  const [cDesc, setCDesc] = useState('Hardware / On-Site Setup Fee');
  const [cDueDays, setCDueDays] = useState('7');
  const [issuingCustom, setIssuingCustom] = useState(false);

  // Void Invoice Modal
  const [voidTarget, setVoidTarget] = useState<AdminInvoiceView | null>(null);
  const [voidReason, setVoidReason] = useState('');

  // Reject Slip Modal
  const [rejectTarget, setRejectTarget] = useState<PaymentSlipRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [invRes, slipRes, tenRes] = await Promise.all([
        getAdminInvoices(),
        getAdminSlips().catch(() => ({ slips: [], count: 0 })),
        getAdminTenants().catch(() => ({ tenants: [], count: 0 })),
      ]);
      setInvoices(invRes.invoices);
      setSlips(slipRes.slips);
      setTenants(tenRes.tenants);
      if (!cSlug && tenRes.tenants[0]) {
        setCSlug(tenRes.tenants[0].slug);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load invoices.');
    } finally {
      setLoading(false);
    }
  }, [cSlug]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleMarkPaid = async (inv: AdminInvoiceView) => {
    const ok = await confirm({
      title: `Mark invoice ${inv.id} paid?`,
      description: `Confirms receipt of ${formatPaisa(inv.amount_paisa)} for ${inv.restaurant_name} (${inv.owner_email}). Activates subscription and extends period by one month.`,
      confirmLabel: 'Mark Paid',
      variant: 'primary',
    });
    if (!ok) return;

    setBusyId(inv.id);
    try {
      const res = await markAdminInvoicePaid(inv.id);
      setInvoices((prev) => prev.map((row) => (row.id === inv.id ? { ...row, ...res.invoice } : row)));
      toast.success(`Invoice ${inv.id} marked paid.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not mark invoice paid.');
    } finally {
      setBusyId(null);
    }
  };

  const handleVoidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    if (voidReason.trim().length < 3) {
      toast.error('Please enter a brief void reason.');
      return;
    }
    setBusyId(voidTarget.id);
    try {
      await voidAdminInvoice(voidTarget.id, voidReason.trim());
      toast.success(`Invoice ${voidTarget.id} voided.`);
      setVoidTarget(null);
      setVoidReason('');
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not void invoice.');
    } finally {
      setBusyId(null);
    }
  };

  const handleIssueCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountPaisa = Math.round(Number(cAmountPkr) * 100);
    if (!cSlug || !Number.isFinite(amountPaisa) || amountPaisa < 100) {
      toast.error('Select a tenant and enter a valid PKR amount.');
      return;
    }
    setIssuingCustom(true);
    try {
      await issueCustomAdminInvoice({
        slug: cSlug,
        amount_paisa: amountPaisa,
        description: cDesc.trim() || 'Custom Service Charge',
        due_days: Number(cDueDays) || 7,
      });
      toast.success('Custom invoice issued and added to tenant billing portal.');
      setCustomOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to issue custom invoice.');
    } finally {
      setIssuingCustom(false);
    }
  };

  const handleApproveSlip = async (slip: PaymentSlipRecord) => {
    const ok = await confirm({
      title: `Approve IBFT slip ${slip.transfer_ref}?`,
      description: `Marks invoice ${slip.invoice_id} (${formatPaisa(slip.amount_paisa)}) PAID for ${slip.restaurant_name} and activates their workspace immediately.`,
      confirmLabel: 'Approve & Activate',
      variant: 'primary',
    });
    if (!ok) return;
    setBusyId(slip.id);
    try {
      await approveAdminSlip(slip.id);
      toast.success(`Approved slip ${slip.transfer_ref} — invoice paid & tenant activated.`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to approve slip.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    if (rejectReason.trim().length < 4) {
      toast.error('Enter a clear rejection reason for the restaurant owner.');
      return;
    }
    setBusyId(rejectTarget.id);
    try {
      await rejectAdminSlip(rejectTarget.id, rejectReason.trim());
      toast.info(`Rejected slip ${rejectTarget.transfer_ref}.`);
      setRejectTarget(null);
      setRejectReason('');
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reject slip.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingSlipsCount = useMemo(
    () => slips.filter((s) => s.status === 'PENDING_VERIFICATION').length,
    [slips]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (filter !== 'all' && inv.status !== filter) return false;
      if (!q) return true;
      return (
        inv.id.toLowerCase().includes(q) ||
        inv.restaurant_name.toLowerCase().includes(q) ||
        inv.slug.toLowerCase().includes(q) ||
        inv.owner_email.toLowerCase().includes(q)
      );
    });
  }, [invoices, search, filter]);

  return (
    <AdminLayout
      title="Invoices & IBFT Slips"
      subtitle="Verify IBFT/Raast transfer receipts, mark invoices paid idempotently, void mistaken charges, or issue custom invoices."
      action={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCustomOpen(true)}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Custom Invoice</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      {/* Top Tab Bar */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-[#101820]/12">
        <button
          type="button"
          onClick={() => setTab('invoices')}
          className={`min-h-[38px] inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
            tab === 'invoices' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
          }`}
        >
          <Receipt className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Invoices ({invoices.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('slips')}
          className={`min-h-[38px] inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
            tab === 'slips' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
          }`}
        >
          <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>IBFT / Raast Slip Queue ({pendingSlipsCount} pending)</span>
        </button>
      </div>

      {loading ? (
        <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 bg-[#101820]/6 rounded-lg animate-pulse" />
          ))}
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
      ) : tab === 'slips' ? (
        slips.length === 0 ? (
          <div className="rounded-xl bg-white border border-[#101820]/10 p-10 text-center space-y-2">
            <div className="text-sm font-semibold text-[#101820]">No IBFT / Raast slips uploaded yet</div>
            <p className="text-xs text-[#64748B]">
              When restaurant owners upload bank transfer proofs from their dashboard, they appear here for verification.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {slips.map((slip) => (
              <article
                key={slip.id}
                className="rounded-xl bg-white border border-[#101820]/10 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`px-2 py-0.5 rounded font-semibold ${
                        slip.status === 'APPROVED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : slip.status === 'REJECTED'
                            ? 'bg-red-50 text-red-700'
                            : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {slip.status.replace('_', ' ')}
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#101820]">{slip.invoice_id}</span>
                    <span className="text-[#64748B]">·</span>
                    <span className="font-mono-tabular text-[#475569]">{formatDateTimeShort(slip.created_at)}</span>
                  </div>
                  <div className="text-sm font-bold text-[#101820]">
                    {slip.restaurant_name}{' '}
                    <span className="font-mono-tabular text-xs font-normal text-[#64748B]">({slip.tenant_slug})</span>
                  </div>
                  <div className="text-xs text-[#475569] flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      Bank: <strong className="text-[#101820]">{slip.bank_name}</strong>
                    </span>
                    <span className="font-mono-tabular">
                      Ref: <strong className="text-[#101820]">{slip.transfer_ref}</strong>
                    </span>
                    <span className="font-mono-tabular">
                      Amount: <strong className="text-[#101820]">{formatPaisa(slip.amount_paisa)}</strong>
                    </span>
                  </div>
                  {slip.rejection_reason && (
                    <div className="text-xs text-red-600">Rejection reason: {slip.rejection_reason}</div>
                  )}
                  {slip.slip_data_url && slip.slip_data_url.startsWith('data:image/') && (
                    <img
                      src={slip.slip_data_url}
                      alt={`Transfer slip ${slip.transfer_ref}`}
                      className="mt-2 max-h-40 rounded-lg border border-[#101820]/15 object-contain"
                    />
                  )}
                </div>

                {slip.status === 'PENDING_VERIFICATION' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === slip.id}
                      onClick={() => void handleApproveSlip(slip)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Approve & Activate</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === slip.id}
                      onClick={() => {
                        setRejectTarget(slip);
                        setRejectReason('');
                      }}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reject</span>
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search invoice ID, restaurant, or email…"
                aria-label="Search invoices"
                className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-white border border-[#101820]/15 rounded-lg"
              />
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white border border-[#101820]/12">
              {(['all', 'unpaid', 'paid', 'void'] as InvoiceFilter[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                    filter === key ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-xl bg-white border border-[#101820]/10 p-10 text-center space-y-2">
              <div className="text-sm font-semibold text-[#101820]">No invoices found</div>
              <p className="text-xs text-[#64748B]">Adjust your search or status filter to inspect other invoices.</p>
            </div>
          ) : (
            <div className="rounded-xl bg-white border border-[#101820]/10 overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[860px]">
                <thead>
                  <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                    <th className="py-3 px-4">Invoice</th>
                    <th className="py-3 px-4">Restaurant</th>
                    <th className="py-3 px-4">Kind / Memo</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Due Date</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#101820]/8 text-sm">
                  {filtered.map((inv) => (
                    <tr key={inv.id} className="hover:bg-[#F7F8F3]/60">
                      <td className="py-3.5 px-4 font-mono-tabular text-xs font-semibold text-[#101820]">{inv.id}</td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#101820] text-xs">{inv.restaurant_name}</div>
                        <div className="text-[11px] text-[#64748B]">{inv.owner_email}</div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#475569]">
                        <span className="capitalize font-medium text-[#101820]">{inv.kind}</span>
                        {inv.description && <div className="text-[11px] text-[#64748B]">{inv.description}</div>}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-xs font-bold text-[#101820]">
                        {formatPaisa(inv.amount_paisa)}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-xs text-[#475569]">
                        {inv.due_date || formatDateShort(inv.period_end)}
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        <span
                          className={`font-semibold capitalize ${
                            inv.status === 'paid'
                              ? 'text-[#059669]'
                              : inv.status === 'unpaid'
                                ? 'text-amber-700'
                                : 'text-[#64748B]'
                          }`}
                        >
                          {inv.status}
                        </span>
                        {inv.paid_at && (
                          <div className="text-[11px] font-mono-tabular text-[#64748B]">
                            Paid {formatDateShort(inv.paid_at)}
                          </div>
                        )}
                        {inv.void_reason && (
                          <div className="text-[11px] text-[#64748B]">Void: {inv.void_reason}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {inv.status === 'unpaid' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => void handleMarkPaid(inv)}
                              className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Mark Paid</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId === inv.id}
                              onClick={() => {
                                setVoidTarget(inv);
                                setVoidReason('');
                              }}
                              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg border border-red-200 disabled:opacity-50 cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Void</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-[#64748B]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Custom Invoice Modal */}
      {customOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Issue custom invoice"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101820]/60"
          onClick={() => setCustomOpen(false)}
        >
          <form
            onSubmit={handleIssueCustom}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white border border-[#101820]/15 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#101820]">Issue Custom Invoice</h2>
              <button
                type="button"
                aria-label="Close custom invoice modal"
                onClick={() => setCustomOpen(false)}
                className="w-9 h-9 inline-flex items-center justify-center rounded-lg hover:bg-[#101820]/5 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#101820] mb-1">Tenant *</label>
              <select
                value={cSlug}
                onChange={(e) => setCSlug(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
              >
                {tenants.map((t) => (
                  <option key={t.slug} value={t.slug}>
                    {t.restaurant_name} ({t.slug})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Amount (PKR) *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={cAmountPkr}
                  onChange={(e) => setCAmountPkr(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Due In (Days)</label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={cDueDays}
                  onChange={(e) => setCDueDays(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#101820] mb-1">Description *</label>
              <input
                type="text"
                required
                value={cDesc}
                onChange={(e) => setCDesc(e.target.value)}
                placeholder="e.g. Thermal Printer Hardware Kit / On-Site Training"
                className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold text-[#101820] bg-white border border-[#101820]/15 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={issuingCustom}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {issuingCustom ? 'Issuing…' : 'Issue Invoice'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Void Invoice Modal */}
      {voidTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Void invoice"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101820]/60"
          onClick={() => setVoidTarget(null)}
        >
          <form
            onSubmit={handleVoidSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white border border-[#101820]/15 p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-[#101820]">Void Invoice {voidTarget.id}</h2>
            <p className="text-xs text-[#475569]">
              Voids {formatPaisa(voidTarget.amount_paisa)} for {voidTarget.restaurant_name}. This action is recorded in the immutable platform audit log.
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#101820] mb-1">Void Reason *</label>
              <input
                type="text"
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Duplicate renewal invoice / Waived during onboarding"
                className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-[#101820] bg-white border border-[#101820]/15 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === voidTarget.id}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
              >
                Confirm Void
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reject Slip Modal */}
      {rejectTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reject payment slip"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101820]/60"
          onClick={() => setRejectTarget(null)}
        >
          <form
            onSubmit={handleRejectSlip}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white border border-[#101820]/15 p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-[#101820]">Reject Slip {rejectTarget.transfer_ref}</h2>
            <p className="text-xs text-[#475569]">
              Explain why this bank transfer proof could not be verified so {rejectTarget.restaurant_name} can re-submit.
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#101820] mb-1">Rejection Reason *</label>
              <input
                type="text"
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Reference ID not found in Meezan Bank statement"
                className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-[#101820] bg-white border border-[#101820]/15 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rejectTarget.id}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
              >
                Reject Slip
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}
