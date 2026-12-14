import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FileText,
  Printer,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  getAccountSlips,
  getInvoiceReceipt,
  getPackages,
  submitInvoicePaymentSlip,
  upgradeAccountPlan,
  type DashboardInvoice,
  type DashboardResponse,
  type PackagePlan,
  type PaymentSlipRecord,
  type PlanId,
} from '@zb/lib/api';
import { formatDateShort, formatMonthlyPaisa, formatPaisa } from '@zb/lib/money';
import { printElementInIsolation } from '../../../utils/printDocument';

interface BillingAndSlipsPanelProps {
  dashboard: DashboardResponse;
  onRefresh: () => Promise<void> | void;
}

export function BillingAndSlipsPanel({ dashboard, onRefresh }: BillingAndSlipsPanelProps) {
  const { toast } = useFeedback();
  const [slips, setSlips] = useState<PaymentSlipRecord[]>([]);
  const [plans, setPlans] = useState<PackagePlan[]>([]);
  const [slipModalInvoice, setSlipModalInvoice] = useState<DashboardInvoice | null>(null);
  const [receiptData, setReceiptData] = useState<Awaited<ReturnType<typeof getInvoiceReceipt>>['receipt'] | null>(null);
  const invoiceSheetRef = useRef<HTMLDivElement>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  // Slip form
  const [bankName, setBankName] = useState('Meezan Bank (Raast IBFT)');
  const [transferRef, setTransferRef] = useState('');
  const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [slipDataUrl, setSlipDataUrl] = useState<string>('');
  const [slipMime, setSlipMime] = useState<string>('');
  const [submittingSlip, setSubmittingSlip] = useState(false);
  const [upgradingPlanId, setUpgradingPlanId] = useState<PlanId | null>(null);

  const invoices = dashboard.invoices && dashboard.invoices.length > 0
    ? dashboard.invoices
    : dashboard.invoice
      ? [dashboard.invoice]
      : [];

  useEffect(() => {
    let active = true;
    void Promise.all([getAccountSlips().catch(() => ({ slips: [] })), getPackages().catch(() => ({ plans: [] }))]).then(
      ([sRes, pRes]) => {
        if (!active) return;
        setSlips(sRes.slips || []);
        setPlans(pRes.plans || []);
      }
    );
    return () => {
      active = false;
    };
  }, [dashboard.invoice?.id, dashboard.subscription?.plan_id]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Payment slip image/PDF must be under 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSlipDataUrl(reader.result);
        setSlipMime(file.type || 'image/png');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slipModalInvoice) return;
    setSubmittingSlip(true);
    try {
      const res = await submitInvoicePaymentSlip(slipModalInvoice.id, {
        bank_name: bankName.trim(),
        transfer_ref: transferRef.trim(),
        amount_paisa: slipModalInvoice.amount_paisa,
        paid_at: paidAt,
        slip_data_url: slipDataUrl || undefined,
        slip_mime: slipMime || undefined,
      });
      setSlips((prev) => [res.slip, ...prev]);
      toast.success('IBFT/Raast payment slip submitted for verification.');
      setSlipModalInvoice(null);
      setTransferRef('');
      setSlipDataUrl('');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit payment slip.');
    } finally {
      setSubmittingSlip(false);
    }
  };

  const handleOpenReceipt = async (invoiceId: string) => {
    try {
      const res = await getInvoiceReceipt(invoiceId);
      setReceiptData(res.receipt);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load printable receipt.');
    }
  };

  const handleUpgrade = async (targetPlanId: PlanId) => {
    setUpgradingPlanId(targetPlanId);
    try {
      const res = await upgradeAccountPlan(targetPlanId);
      toast.success(
        `Upgraded to ${res.plan.name}!${res.delta_paisa > 0 ? ` Prorated invoice (${formatPaisa(res.delta_paisa)}) generated.` : ''}`
      );
      setUpgradeOpen(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Plan change failed.');
    } finally {
      setUpgradingPlanId(null);
    }
  };

  const currentPlanId = dashboard.subscription?.plan_id || 'growth';

  return (
    <section aria-label="Billing, Invoices and Plan Management" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#101820]">Billing, Invoices &amp; IBFT/Raast Verification</h2>
          <p className="text-xs sm:text-sm text-[#475569]">
            Upload your IBFT/Raast bank transfer slip to activate your cycle, print A4 tax receipts, or upgrade your plan.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setUpgradeOpen(true)}
          className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg cursor-pointer"
        >
          <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          <span>Change / Upgrade Plan</span>
        </button>
      </div>

      {/* Invoices Table */}
      <div className="rounded-xl bg-white border border-[#101820]/12 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#F7F8F3] border-b border-[#101820]/10 text-[11px] uppercase tracking-wider text-[#64748B]">
                <th className="py-3 px-4 font-semibold">Invoice</th>
                <th className="py-3 px-4 font-semibold">Period</th>
                <th className="py-3 px-4 font-semibold">Amount</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101820]/8">
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 px-4 text-center text-[#64748B]">
                    No invoices generated yet.
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => {
                  const invSlip = slips.find((s) => s.invoice_id === inv.id);
                  return (
                    <tr key={inv.id} className="hover:bg-[#F7F8F3]/60">
                      <td className="py-3 px-4">
                        <div className="font-mono-tabular font-semibold text-[#101820]">{inv.id}</div>
                        <div className="text-[11px] text-[#64748B] capitalize">
                          {inv.description || `${inv.kind} billing cycle`}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-xs text-[#475569]">
                        {formatDateShort(inv.period_start)} → {formatDateShort(inv.period_end)}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular font-bold text-[#101820]">
                        {formatPaisa(inv.amount_paisa)}
                      </td>
                      <td className="py-3 px-4">
                        {inv.status === 'paid' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 text-xs font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Paid
                          </span>
                        ) : inv.status === 'void' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 text-slate-600 text-xs font-semibold">
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            Void
                          </span>
                        ) : invSlip?.status === 'PENDING_VERIFICATION' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-50 text-sky-800 text-xs font-semibold">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            Slip Pending ({invSlip.transfer_ref})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 text-xs font-semibold">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            Unpaid
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          {inv.status === 'unpaid' && (
                            <button
                              type="button"
                              onClick={() => setSlipModalInvoice(inv)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg cursor-pointer"
                            >
                              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{invSlip ? 'Resubmit Slip' : 'Upload IBFT Slip'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleOpenReceipt(inv.id)}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] border border-[#101820]/12 rounded-lg cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>A4 Receipt</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Submitted Slips History */}
      {slips.length > 0 && (
        <div className="rounded-xl bg-[#F7F8F3] border border-[#101820]/10 p-4 space-y-2">
          <div className="text-xs font-semibold text-[#101820]">Recent IBFT / Raast Payment Submissions</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {slips.slice(0, 4).map((s) => (
              <div
                key={s.id}
                className="rounded-lg bg-white border border-[#101820]/10 p-3 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#101820] truncate">
                    {s.bank_name} · <span className="font-mono-tabular">{s.transfer_ref}</span>
                  </div>
                  <div className="text-[#64748B] font-mono-tabular">
                    {formatPaisa(s.amount_paisa)} · Invoice {s.invoice_id}
                  </div>
                  {s.rejection_reason && (
                    <div className="text-red-600 mt-0.5">Rejected: {s.rejection_reason}</div>
                  )}
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded font-semibold ${
                    s.status === 'APPROVED'
                      ? 'bg-emerald-50 text-emerald-700'
                      : s.status === 'REJECTED'
                        ? 'bg-red-50 text-red-700'
                        : 'bg-sky-50 text-sky-700'
                  }`}
                >
                  {s.status.replace('_', ' ')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* IBFT / Raast Slip Upload Modal */}
      {slipModalInvoice && (
        <div className="fixed inset-0 z-50 bg-[#101820]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#101820]/15 max-w-lg w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#101820]">Submit IBFT / Raast Payment Proof</h3>
                <p className="text-xs text-[#64748B]">
                  Invoice <span className="font-mono-tabular font-semibold">{slipModalInvoice.id}</span> ·{' '}
                  {formatPaisa(slipModalInvoice.amount_paisa)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSlipModalInvoice(null)}
                aria-label="Close slip modal"
                className="p-1.5 rounded-lg hover:bg-[#F7F8F3] text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-[#F7F8F3] border border-[#101820]/10 p-3.5 text-xs text-[#101820] space-y-1">
              <div className="font-semibold">Zill Bill Settlement Account (Pakistan IBFT / Raast)</div>
              <div className="font-mono-tabular text-[#475569]">
                Meezan Bank · Account Title: Zill Bill Technologies (Pvt.) Ltd · Raast ID: 0300-1234567
              </div>
            </div>

            <form onSubmit={handleSubmitSlip} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Sender Bank / Wallet *</label>
                <input
                  type="text"
                  required
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="e.g. Meezan Bank, HBL, SadaPay, JazzCash"
                  className="w-full min-h-[42px] px-3 py-2 text-sm border border-[#101820]/20 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#101820] mb-1">IBFT / Raast Reference ID *</label>
                  <input
                    type="text"
                    required
                    value={transferRef}
                    onChange={(e) => setTransferRef(e.target.value)}
                    placeholder="e.g. RAAST-2026-99482"
                    className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular border border-[#101820]/20 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101820] mb-1">Transfer Date</label>
                  <input
                    type="date"
                    value={paidAt}
                    onChange={(e) => setPaidAt(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular border border-[#101820]/20 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">
                  Screenshot or PDF Receipt (Optional, max 2 MB)
                </label>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={handleFileChange}
                  className="w-full text-xs text-[#475569] file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-[#101820] file:text-white file:text-xs file:font-semibold"
                />
                {slipDataUrl && (
                  <p className="text-[11px] text-emerald-700 mt-1">Attachment ready for upload.</p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSlipModalInvoice(null)}
                  className="min-h-[42px] px-4 py-2 text-xs font-semibold text-[#475569] bg-[#F7F8F3] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingSlip}
                  className="min-h-[42px] px-5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  {submittingSlip ? 'Submitting…' : 'Submit Slip for Verification'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable A4 Receipt Modal */}
      {receiptData && (
        <div className="fixed inset-0 z-50 bg-[#101820]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#101820]/15 max-w-2xl w-full p-6 sm:p-8 space-y-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#101820]/10 pb-4">
              <div>
                <div className="text-xs font-mono-tabular text-[#64748B]">{receiptData.receipt_number}</div>
                <h3 className="text-xl font-bold text-[#101820] mt-0.5">{receiptData.issuer.legal_name}</h3>
                <p className="text-xs text-[#64748B]">
                  {receiptData.issuer.address} · {receiptData.issuer.ntn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptData(null)}
                aria-label="Close receipt"
                className="p-1.5 rounded-lg hover:bg-[#F7F8F3] text-[#64748B] cursor-pointer print:hidden"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-[#F7F8F3] space-y-1">
                <div className="text-[#64748B] font-semibold">Billed To</div>
                <div className="font-bold text-[#101820] text-sm">{receiptData.customer.restaurant_name}</div>
                <div className="text-[#475569]">{receiptData.customer.owner_name}</div>
                <div className="text-[#475569]">{receiptData.customer.email}</div>
                <div className="font-mono-tabular text-[#64748B]">{receiptData.customer.slug}.zillbill.com</div>
              </div>
              <div className="p-4 rounded-xl bg-[#F7F8F3] space-y-1">
                <div className="text-[#64748B] font-semibold">Invoice Details</div>
                <div className="font-mono-tabular text-[#101820] font-semibold">ID: {receiptData.invoice.id}</div>
                <div className="text-[#475569]">Plan: {receiptData.customer.plan_name}</div>
                <div className="text-[#475569]">
                  Period: {formatDateShort(receiptData.invoice.period_start)} – {formatDateShort(receiptData.invoice.period_end)}
                </div>
                <div className="font-semibold uppercase text-[#101820]">Status: {receiptData.invoice.status}</div>
              </div>
            </div>

            <div className="rounded-xl border border-[#101820]/12 p-4 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-[#101820]">
                  {receiptData.invoice.description || `Zill Bill ${receiptData.customer.plan_name} Monthly Subscription`}
                </div>
                <div className="text-xs text-[#64748B]">{receiptData.issuer.ibft_bank}</div>
              </div>
              <div className="font-mono-tabular text-xl font-bold text-[#101820]">
                {formatPaisa(receiptData.invoice.amount_paisa)}
              </div>
            </div>

            <div className="flex justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => setReceiptData(null)}
                className="min-h-[42px] px-4 py-2 text-xs font-semibold text-[#475569] bg-[#F7F8F3] rounded-lg cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => printElementInIsolation(invoiceSheetRef.current, { title: `Zill Bill Invoice ${receiptData.receipt_number}`, pageSize: 'A4' })}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg cursor-pointer"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                <span>Print A4 Tax Receipt</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Self-Serve Plan Upgrade Modal */}
      {upgradeOpen && (
        <div className="fixed inset-0 z-50 bg-[#101820]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#101820]/15 max-w-3xl w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-[#101820]">Upgrade or Change Zill Bill Plan</h3>
                <p className="text-xs text-[#64748B]">
                  Live POS &amp; Operqon modules unlock immediately; prorated balance invoices are settled via IBFT/Raast.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUpgradeOpen(false)}
                aria-label="Close plan upgrade modal"
                className="p-1.5 rounded-lg hover:bg-[#F7F8F3] text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {plans.map((p) => {
                const isCurrent = p.id === currentPlanId;
                return (
                  <div
                    key={p.id}
                    className={`rounded-xl p-5 border flex flex-col justify-between gap-4 ${
                      isCurrent ? 'bg-[#101820] text-white border-[#101820]' : 'bg-[#F7F8F3] border-[#101820]/12'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-[#059669]">
                        {isCurrent ? 'Current Plan' : p.popular ? 'Most Popular' : `${p.branches} branch(es)`}
                      </div>
                      <div className="text-lg font-bold">{p.name}</div>
                      <div className="font-mono-tabular text-xl font-bold">{formatMonthlyPaisa(p.monthly_paisa)}</div>
                      <ul className="space-y-1 pt-2 text-xs">
                        {p.features.slice(0, 4).map((f) => (
                          <li key={f} className={isCurrent ? 'text-slate-200' : 'text-[#475569]'}>
                            • {f}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <button
                      type="button"
                      disabled={isCurrent || upgradingPlanId !== null}
                      onClick={() => void handleUpgrade(p.id)}
                      className={`min-h-[42px] w-full rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-white/15 text-slate-300 cursor-not-allowed'
                          : 'bg-[#C8F546] hover:bg-[#D4FA63] text-[#101820] border border-[#101820]/15'
                      }`}
                    >
                      {isCurrent
                        ? 'Active Plan'
                        : upgradingPlanId === p.id
                          ? 'Switching…'
                          : `Switch to ${p.name}`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
