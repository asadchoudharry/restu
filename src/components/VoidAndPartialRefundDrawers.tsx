import React, { useMemo, useState } from 'react';
import { AlertTriangle, Minus, Plus, ShieldCheck, X } from 'lucide-react';
import type { Order, SystemContextPayload } from '../types/rektrs.ts';
import { computeDualTax, computeRefundTaxReversal, formatPKR, isTenantTaxConfigured, taxRatePctLabel } from '../utils/money.ts';

const VOID_REASONS = [
  { code: 'CUSTOMER_CHANGED_MIND', label: 'Customer Changed Mind' },
  { code: 'DUPLICATE_ORDER', label: 'Duplicate Ticket Punched' },
  { code: 'KITCHEN_OUT_OF_STOCK', label: 'Kitchen Out of Stock (86)' },
  { code: 'WAIT_TIME_TOO_LONG', label: 'Prep Wait Time Exceeded' },
  { code: 'WRONG_ITEM_PUNCHED', label: 'Wrong Item Punched' },
] as const;

interface ManagerVoidModalProps {
  ctx: SystemContextPayload;
  order: Order | null;
  onClose: () => void;
  onRefresh: (next: SystemContextPayload) => void;
  onNotify: (kind: 'ok' | 'err', msg: string) => void;
}

export const ManagerVoidConfirmationModal: React.FC<ManagerVoidModalProps> = ({
  ctx,
  order,
  onClose,
  onRefresh,
  onNotify,
}) => {
  const [reasonCode, setReasonCode] = useState<string>(VOID_REASONS[0].code);
  const [managerPin, setManagerPin] = useState('');
  const [ownerConfirmed, setOwnerConfirmed] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  if (!order) return null;

  const isPrivilegedSession =
    ctx.user?.role === 'OWNER' || ctx.user?.role === 'MANAGER' || ctx.user?.role === 'PLATFORM_ADMIN';

  const handleConfirmVoid = async () => {
    if (!isPrivilegedSession && !managerPin.trim()) {
      onNotify('err', 'Enter Manager PIN to authorize this void.');
      return;
    }
    setSubmitting(true);
    try {
      const selected = VOID_REASONS.find((r) => r.code === reasonCode) || VOID_REASONS[0];
      const res = await fetch(`/api/v1/orders/${order.id}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reasonCode: selected.code,
          reason: selected.label,
          ownerSessionConfirmed: isPrivilegedSession && ownerConfirmed,
          managerPin: managerPin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify('err', data.message || 'Void authorization rejected.');
        return;
      }
      onRefresh(data);
      setManagerPin('');
      onNotify('ok', `Order ${order.orderNumber} voided & stamped to audit log`);
      onClose();
    } catch {
      onNotify('err', 'Network error voiding order.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-red-200 bg-red-50/70 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
            <div>
              <h3 className="text-base font-bold text-red-950">Void Order {order.orderNumber}</h3>
              <p className="text-xs text-red-800 font-mono-tabular">
                Value {formatPKR(order.totalPaisa)} · Emits Owner Pulse alert &amp; CCTV bookmark
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close void modal"
            className="w-8 h-8 rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">Mandatory Structured Void Reason</p>
            <div className="grid grid-cols-1 gap-1.5">
              {VOID_REASONS.map((r) => (
                <button
                  key={r.code}
                  type="button"
                  onClick={() => setReasonCode(r.code)}
                  className={`min-h-[42px] px-3 rounded-lg border text-left text-xs font-semibold cursor-pointer transition-colors ${
                    reasonCode === r.code
                      ? 'bg-red-700 text-white border-red-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {isPrivilegedSession ? (
            <label className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5 text-xs text-emerald-950 cursor-pointer">
              <input
                type="checkbox"
                checked={ownerConfirmed}
                onChange={(e) => setOwnerConfirmed(e.target.checked)}
                className="mt-0.5 accent-emerald-700"
              />
              <span>
                <strong className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                  Live {ctx.user?.role} Session Proof ({ctx.user?.name})
                </strong>
                <span className="block text-[11px] text-emerald-800 mt-0.5">
                  Authorize directly with signed-in OIDC session without sharing a PIN.
                </span>
              </span>
            </label>
          ) : (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">Manager PIN Override (Required)</label>
              <input
                type="password"
                inputMode="numeric"
                placeholder="Enter Manager PIN"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value)}
                className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
          )}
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
            disabled={submitting}
            onClick={() => void handleConfirmVoid()}
            className="px-5 min-h-[44px] bg-[#B42318] hover:bg-red-800 disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer"
          >
            {submitting ? 'Voiding...' : 'Confirm Void'}
          </button>
        </div>
      </div>
    </div>
  );
};

interface PartialLineRefundDrawerProps {
  ctx: SystemContextPayload;
  order: Order | null;
  onClose: () => void;
  onRefresh: (next: SystemContextPayload) => void;
  onNotify: (kind: 'ok' | 'err', msg: string) => void;
}

export const PartialLineItemRefundDrawer: React.FC<PartialLineRefundDrawerProps> = ({
  ctx,
  order,
  onClose,
  onRefresh,
  onNotify,
}) => {
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});
  const [refundMode, setRefundMode] = useState<'PARTIAL' | 'FULL'>('PARTIAL');
  const [reason, setReason] = useState('Customer Quality Recovery');
  const [managerPin, setManagerPin] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isPrivilegedSession =
    ctx.user?.role === 'OWNER' || ctx.user?.role === 'MANAGER' || ctx.user?.role === 'PLATFORM_ADMIN';
  const refundTaxConfigured = isTenantTaxConfigured(ctx.taxConfig, ctx.enterpriseProfile);
  const cashTaxRateLabel = refundTaxConfigured ? taxRatePctLabel(ctx.taxConfig?.cashTaxBps) : '';
  const digitalTaxRateLabel = refundTaxConfigured ? taxRatePctLabel(ctx.taxConfig?.digitalTaxBps) : '';

  const preview = useMemo(() => {
    if (!order) return null;
    const origNetBase = Math.max(0, order.subtotalPaisa - order.discountPaisa);
    const allocs =
      order.tenderTaxAllocations && order.tenderTaxAllocations.length > 0
        ? order.tenderTaxAllocations
        : computeDualTax(origNetBase, order.tenders, refundTaxConfigured && order.taxPaisa > 0, false, Boolean(order.taxExempt), ctx.taxConfig).allocations;

    if (refundMode === 'FULL') {
      const rev = computeRefundTaxReversal(allocs, origNetBase);
      return {
        basePaisa: origNetBase,
        ...rev,
        totalPaisa: Math.max(0, order.totalPaisa - (order.refundedTotalPaisa || 0)),
      };
    }

    let lineGross = 0;
    for (const item of order.items) {
      const q = selectedQty[item.lineId] || 0;
      if (q > 0) {
        const perUnit = Math.round((item.unitPricePaisa * item.qty - (item.discountPaisa || 0)) / item.qty);
        lineGross += perUnit * q;
      }
    }
    const discRatio = order.subtotalPaisa > 0 ? order.discountPaisa / order.subtotalPaisa : 0;
    const basePaisa = Math.min(origNetBase, Math.max(0, Math.round(lineGross * (1 - discRatio))));
    const rev = computeRefundTaxReversal(allocs, basePaisa);
    return {
      basePaisa,
      ...rev,
      totalPaisa: basePaisa + rev.totalTaxReversalPaisa,
    };
  }, [order, refundMode, selectedQty, ctx.taxConfig, refundTaxConfigured]);

  if (!order || !preview) return null;

  const handleSubmit = async () => {
    if (!isPrivilegedSession && !managerPin.trim()) {
      onNotify('err', 'Enter Manager PIN to approve this refund.');
      return;
    }
    const lineItems =
      refundMode === 'PARTIAL'
        ? Object.entries(selectedQty)
            .filter(([, q]) => q > 0)
            .map(([lineId, qty]) => ({ lineId, qty }))
        : undefined;

    if (refundMode === 'PARTIAL' && (!lineItems || lineItems.length === 0)) {
      onNotify('err', 'Select at least one line item quantity, or switch to Full Order Refund.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/orders/${order.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          managerPin: managerPin.trim() || undefined,
          ownerSessionConfirmed: isPrivilegedSession,
          reason,
          lineItems,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify('err', data.message || 'Refund rejected.');
        return;
      }
      onRefresh(data.context);
      setSelectedQty({});
      setManagerPin('');
      onNotify(
        'ok',
        `${data.refundSummary?.partial ? 'Partial' : 'Full'} refund ${formatPKR(
          data.refundSummary?.refundedTotalPaisa || preview.totalPaisa
        )} posted with exact dual-tax reversal`
      );
      onClose();
    } catch {
      onNotify('err', 'Network error posting refund.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 flex justify-end">
      <div className="w-full max-w-lg bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-[#F8F9FB] flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Refund Order {order.orderNumber}</h3>
            <p className="text-xs text-slate-500">
              Reverses tax at exact original tender rate ({order.taxRateLabel})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close refund drawer"
            className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setRefundMode('PARTIAL')}
              className={`min-h-[40px] rounded-md text-xs font-semibold cursor-pointer ${
                refundMode === 'PARTIAL' ? 'bg-white text-slate-900 shadow-xs border border-slate-200' : 'text-slate-600'
              }`}
            >
              Partial Line-Item Refund
            </button>
            <button
              type="button"
              onClick={() => setRefundMode('FULL')}
              className={`min-h-[40px] rounded-md text-xs font-semibold cursor-pointer ${
                refundMode === 'FULL' ? 'bg-white text-slate-900 shadow-xs border border-slate-200' : 'text-slate-600'
              }`}
            >
              Full Order Refund
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {refundMode === 'PARTIAL' && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700">Select Items &amp; Quantities to Refund</p>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {order.items.map((line) => {
                  const already = order.refundedLineQuantities?.[line.lineId] || 0;
                  const maxQty = Math.max(0, line.qty - already);
                  const cur = selectedQty[line.lineId] || 0;
                  return (
                    <div key={line.lineId} className="p-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{line.name}</p>
                        <p className="text-slate-500 font-mono-tabular">
                          {formatPKR(line.unitPricePaisa)} · Remaining {maxQty} of {line.qty}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={cur <= 0}
                          onClick={() => setSelectedQty((p) => ({ ...p, [line.lineId]: Math.max(0, (p[line.lineId] || 0) - 1) }))}
                          className="w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-8 text-center font-mono-tabular font-bold text-sm">{cur}</span>
                        <button
                          type="button"
                          disabled={cur >= maxQty}
                          onClick={() => setSelectedQty((p) => ({ ...p, [line.lineId]: Math.min(maxQty, (p[line.lineId] || 0) + 1) }))}
                          className="w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Proportional Tax Reversal Preview */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
            <p className="font-bold text-slate-900">{preview.totalTaxReversalPaisa > 0 ? 'Exact Tax Reversal Preview' : 'Refund Preview'}</p>
            <div className="flex justify-between">
              <span className="text-slate-600">Net Taxable Base Reversed</span>
              <span className="font-mono-tabular font-semibold">{formatPKR(preview.basePaisa)}</span>
            </div>
            {preview.cashTaxReversalPaisa > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-600">2210-CASH Tax Reversal{cashTaxRateLabel ? ` (${cashTaxRateLabel})` : ''}</span>
              <span className="font-mono-tabular font-semibold">{formatPKR(preview.cashTaxReversalPaisa)}</span>
            </div>
            )}
            {preview.digitalTaxReversalPaisa > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-600">2210-DIGITAL Tax Reversal{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''}</span>
              <span className="font-mono-tabular font-semibold text-emerald-700">{formatPKR(preview.digitalTaxReversalPaisa)}</span>
            </div>
            )}
            <div className="pt-2 border-t border-slate-200 flex justify-between text-sm font-bold text-slate-900">
              <span>Total Refund Posted</span>
              <span className="font-mono-tabular text-red-700">{formatPKR(preview.totalPaisa)}</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Refund Reason</label>
            <div className="flex flex-wrap gap-1.5">
              {['Customer Quality Recovery', 'Wrong Item Served', 'Item Missing in Bag', 'Order Delay Compensation'].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  className={`px-2.5 py-1.5 rounded-md border text-xs font-semibold cursor-pointer ${
                    reason === r ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {!isPrivilegedSession && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">Manager PIN (Required)</label>
              <input
                type="password"
                inputMode="numeric"
                placeholder="Manager PIN"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value)}
                className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
          )}
        </div>

        <div className="p-4 border-t border-slate-200 bg-[#F8F9FB] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 min-h-[44px] border border-slate-200 bg-white rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || preview.totalPaisa <= 0}
            onClick={() => void handleSubmit()}
            className="px-5 min-h-[44px] bg-[#B42318] hover:bg-red-800 disabled:opacity-40 text-white rounded-lg text-xs font-semibold cursor-pointer"
          >
            {submitting ? 'Posting Reversal...' : `Refund ${formatPKR(preview.totalPaisa)}`}
          </button>
        </div>
      </div>
    </div>
  );
};
