import React, { useEffect, useRef, useState } from 'react';
import { Banknote, Download, MessageSquare, Printer, X } from 'lucide-react';
import type { Customer, KhataStatementPayload, SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

interface DueCollectionModalProps {
  ctx: SystemContextPayload;
  initialCustomerId?: string;
  open: boolean;
  onClose: () => void;
  onRefresh: (next: SystemContextPayload) => void;
  onNotify: (kind: 'ok' | 'err', msg: string) => void;
}

export const StandaloneDueCollectionModal: React.FC<DueCollectionModalProps> = ({
  ctx,
  initialCustomerId,
  open,
  onClose,
  onRefresh,
  onNotify,
}) => {
  const [customerId, setCustomerId] = useState(initialCustomerId || ctx.customers.find((c) => c.currentDuePaisa > 0)?.id || ctx.customers[0]?.id || '');
  const [mode, setMode] = useState<'FULL' | 'PARTIAL'>('FULL');
  const [partialPkr, setPartialPkr] = useState('');
  const [method, setMethod] = useState<'CASH' | 'RAAST' | 'JAZZCASH'>('CASH');
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open && initialCustomerId) {
      setCustomerId(initialCustomerId);
    }
  }, [open, initialCustomerId]);

  if (!open) return null;

  const selectedCustomer = ctx.customers.find((c) => c.id === customerId) || null;
  const collectPaisa =
    mode === 'FULL'
      ? selectedCustomer?.currentDuePaisa || 0
      : Math.min(selectedCustomer?.currentDuePaisa || 0, Math.round((Number(partialPkr) || 0) * 100));

  const handleCollect = async () => {
    if (!selectedCustomer || collectPaisa <= 0) {
      onNotify('err', 'Select a customer with outstanding Khata due and a positive amount.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/customers/collect-due', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: selectedCustomer.id,
          amountPaisa: collectPaisa,
          method,
          sendWhatsAppReceipt: sendWhatsApp,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify('err', data.message || 'Collection failed.');
        return;
      }
      onRefresh(data);
      onNotify(
        'ok',
        `Collected ${formatPKR(collectPaisa)} from ${selectedCustomer.name} via ${method}${sendWhatsApp ? ' · WhatsApp receipt queued' : ''}`
      );
      setPartialPkr('');
      onClose();
    } catch {
      onNotify('err', 'Network error while collecting Khata due.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-[#F8F9FB] flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Collect Customer Khata Due</h3>
            <p className="text-xs text-slate-500">Zero stock movement · Balanced Dr Cash/Bank / Cr AR journal</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close due collection modal"
            className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Customer Account</label>
            <select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm bg-white"
            >
              {ctx.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · Due {formatPKR(c.currentDuePaisa)} / Limit {formatPKR(c.creditLimitPaisa)}
                </option>
              ))}
            </select>
          </div>

          {selectedCustomer && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
              <div>
                <p className="text-slate-500">Current Due Balance</p>
                <p className="text-lg font-bold text-slate-900 font-mono-tabular">
                  {formatPKR(selectedCustomer.currentDuePaisa)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-slate-500">Available Headroom</p>
                <p className="text-sm font-bold text-emerald-700 font-mono-tabular">
                  {formatPKR(Math.max(0, selectedCustomer.creditLimitPaisa - selectedCustomer.currentDuePaisa))}
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('FULL')}
              className={`min-h-[44px] rounded-lg border text-xs font-semibold cursor-pointer ${
                mode === 'FULL'
                  ? 'bg-indigo-700 text-white border-indigo-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Full Balance
            </button>
            <button
              type="button"
              onClick={() => setMode('PARTIAL')}
              className={`min-h-[44px] rounded-lg border text-xs font-semibold cursor-pointer ${
                mode === 'PARTIAL'
                  ? 'bg-indigo-700 text-white border-indigo-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Partial Payment
            </button>
          </div>

          {mode === 'PARTIAL' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Partial Amount ({ctx.currency})</label>
              <input
                type="number"
                placeholder="e.g. 2000"
                value={partialPkr}
                onChange={(e) => setPartialPkr(e.target.value)}
                className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-slate-700">Collection Tender</p>
            <div className="grid grid-cols-3 gap-2">
              {(['CASH', 'RAAST', 'JAZZCASH'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`min-h-[44px] rounded-lg border text-xs font-semibold cursor-pointer ${
                    method === m
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {m === 'CASH' ? 'Cash' : m === 'RAAST' ? 'Raast' : 'JazzCash'}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={sendWhatsApp}
              onChange={(e) => setSendWhatsApp(e.target.checked)}
              className="accent-emerald-600"
            />
            <span>Queue WhatsApp Khata Receipt via Sendqon</span>
          </label>
        </div>

        <div className="px-5 py-4 border-t border-slate-200 bg-[#F8F9FB] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 min-h-[44px] border border-slate-200 bg-white rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || collectPaisa <= 0}
            onClick={() => void handleCollect()}
            className="px-5 min-h-[44px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Banknote className="w-4 h-4" />
            <span>{submitting ? 'Posting...' : `Collect ${formatPKR(collectPaisa)}`}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface CustomerKhataLedgerDrawerProps {
  customer: Customer | null;
  branchName: string;
  open: boolean;
  onClose: () => void;
  onRefresh: (next: SystemContextPayload) => void;
  onOpenCollectDue: (customerId: string) => void;
  onNotify: (kind: 'ok' | 'err', msg: string) => void;
}

export const CustomerKhataLedgerDrawer: React.FC<CustomerKhataLedgerDrawerProps> = ({
  customer,
  branchName,
  open,
  onClose,
  onRefresh,
  onOpenCollectDue,
  onNotify,
}) => {
  const [statement, setStatement] = useState<KhataStatementPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [sendingReminder, setSendingReminder] = useState(false);
  const statementSheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !customer) return;
    let cancelled = false;
    setLoading(true);
    fetch(`/api/v1/customers/${customer.id}/khata-statement`)
      .then((r) => r.json())
      .then((data: KhataStatementPayload) => {
        if (!cancelled) setStatement(data);
      })
      .catch(() => {
        if (!cancelled) onNotify('err', 'Could not load Khata statement.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, customer, onNotify]);

  if (!open || !customer) return null;

  const handleSendReminder = async () => {
    setSendingReminder(true);
    try {
      const res = await fetch(`/api/v1/customers/${customer.id}/khata-reminder`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        onNotify('err', data.message || 'Could not queue reminder.');
        return;
      }
      if (data.context) onRefresh(data.context);
      onNotify('ok', `WhatsApp Khata reminder queued for ${customer.name} (${customer.phone})`);
    } catch {
      onNotify('err', 'Network error dispatching Khata reminder.');
    } finally {
      setSendingReminder(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
      <div className="w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-[#F8F9FB] flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Khata Ledger · {customer.name}</h3>
            <p className="text-xs text-slate-500">
              {customer.phone} · {branchName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Khata ledger"
            className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="px-5 py-3.5 border-b border-slate-200 grid grid-cols-3 gap-3 bg-white text-xs">
          <div>
            <p className="text-slate-500">Credit Limit</p>
            <p className="text-sm font-bold text-slate-900 font-mono-tabular">
              {formatPKR(customer.creditLimitPaisa)}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Current Due</p>
            <p className="text-sm font-bold text-red-700 font-mono-tabular">
              {formatPKR(customer.currentDuePaisa)}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Available Khata</p>
            <p className="text-sm font-bold text-emerald-700 font-mono-tabular">
              {formatPKR(Math.max(0, customer.creditLimitPaisa - customer.currentDuePaisa))}
            </p>
          </div>
        </div>

        {/* Chronological Table */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <p className="text-xs text-slate-500 py-8 text-center">Loading chronological Khata ledger...</p>
          ) : !statement || statement.rows.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              No Khata invoices or due collections logged yet for {customer.name}.
            </p>
          ) : (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2.5 font-semibold">Date / Ref</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Entry</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Debit</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Credit</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {statement.rows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <p className="font-bold text-slate-900">{row.reference}</p>
                        <p className="text-[11px] text-slate-500">
                          {new Date(row.timestamp).toLocaleDateString()}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 font-sans text-slate-700">{row.description}</td>
                      <td className="px-3 py-2.5 text-right text-red-700">
                        {row.debitPaisa > 0 ? formatPKR(row.debitPaisa) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">
                        {row.creditPaisa > 0 ? formatPKR(row.creditPaisa) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-slate-900">
                        {formatPKR(row.runningBalancePaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer CTAs */}
        <div className="p-4 border-t border-slate-200 bg-[#F8F9FB] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => printElementInIsolation(statementSheetRef.current, { title: `Khata Statement - ${customer.name}`, pageSize: 'A4' })}
              className="px-3.5 min-h-[42px] bg-white hover:bg-slate-100 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenCollectDue(customer.id)}
              className="px-3.5 min-h-[42px] bg-white hover:bg-slate-100 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Collect Due</span>
            </button>
          </div>
          <button
            type="button"
            disabled={sendingReminder}
            onClick={() => void handleSendReminder()}
            className="px-4 min-h-[42px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>{sendingReminder ? 'Queueing...' : 'Send WhatsApp Reminder'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
