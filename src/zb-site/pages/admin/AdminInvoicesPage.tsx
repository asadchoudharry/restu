import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, Search } from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  getAdminInvoices,
  markAdminInvoicePaid,
  type AdminInvoiceView,
  type InvoiceStatus,
} from '@zb/lib/api';
import { formatDateShort, formatPaisa } from '@zb/lib/money';

type InvoiceFilter = 'all' | InvoiceStatus;

export function AdminInvoicesPage() {
  const { toast, confirm } = useFeedback();
  const [invoices, setInvoices] = useState<AdminInvoiceView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InvoiceFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminInvoices();
      setInvoices(res.invoices);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load invoices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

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
      title="Invoices"
      subtitle="Verify bank transfers and mark unpaid initial or renewal invoices paid idempotently."
      action={
        <button
          type="button"
          onClick={() => void loadInvoices()}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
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
            onClick={() => void loadInvoices()}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-white border border-[#101820]/10 p-10 text-center space-y-2">
          <div className="text-sm font-semibold text-[#101820]">No invoices found</div>
          <p className="text-xs text-[#64748B]">Adjust your search or status filter to inspect other invoices.</p>
        </div>
      ) : (
        <div className="rounded-xl bg-white border border-[#101820]/10 overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                <th className="py-3 px-4">Invoice</th>
                <th className="py-3 px-4">Restaurant</th>
                <th className="py-3 px-4">Kind</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4">Due Date</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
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
                  <td className="py-3.5 px-4 text-xs capitalize text-[#475569]">{inv.kind}</td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-xs font-bold text-[#101820]">
                    {formatPaisa(inv.amount_paisa)}
                  </td>
                  <td className="py-3.5 px-4 font-mono-tabular text-xs text-[#475569]">{inv.due_date || formatDateShort(inv.period_end)}</td>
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
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    {inv.status === 'unpaid' ? (
                      <button
                        type="button"
                        disabled={busyId === inv.id}
                        onClick={() => void handleMarkPaid(inv)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{busyId === inv.id ? 'Marking…' : 'Mark Paid'}</span>
                      </button>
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
    </AdminLayout>
  );
}
