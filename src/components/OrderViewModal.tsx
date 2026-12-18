import React, { useMemo } from 'react';
import {
  CheckCircle2,
  ChefHat,
  CreditCard,
  Flame,
  Minus,
  Plus,
  Receipt,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { Order, OrderItem } from '../types/rektrs.ts';
import { formatMoney } from '../utils/money.ts';

interface OrderViewModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  currency: string;
  unsentItems: OrderItem[];
  sentOrder?: Order | null;
  guestsCount?: number;
  isWithoutTax?: boolean;
  estimatedTaxPaisa?: number;
  discountPaisa?: number;
  busy?: boolean;
  onAdjustQty?: (lineId: string, delta: number) => void;
  onRemoveLine?: (lineId: string) => void;
  /** Waiter/POS bill edit: sent items quantity/remove + explicit Save. */
  onAdjustSentQty?: (lineId: string, delta: number) => void;
  onRemoveSentLine?: (lineId: string) => void;
  onSaveSentEdits?: () => void;
  sentEditDirty?: boolean;
  onFireToKitchen?: () => void;
  onProceedToPay?: () => void;
  payButtonLabel?: string;
}

export const OrderViewModal: React.FC<OrderViewModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  currency,
  unsentItems,
  sentOrder,
  guestsCount,
  isWithoutTax = false,
  estimatedTaxPaisa = 0,
  discountPaisa = 0,
  busy = false,
  onAdjustQty,
  onRemoveLine,
  onAdjustSentQty,
  onRemoveSentLine,
  onSaveSentEdits,
  sentEditDirty = false,
  onFireToKitchen,
  onProceedToPay,
  payButtonLabel = 'Pay / Checkout',
}) => {
  const sentItems = sentOrder?.items || [];

  const groupedUnsent = useMemo(() => {
    const map = new Map<number, OrderItem[]>();
    for (const item of unsentItems) {
      const c = item.courseNo || 1;
      const list = map.get(c) || [];
      list.push(item);
      map.set(c, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [unsentItems]);

  const unsentQty = useMemo(() => unsentItems.reduce((s, i) => s + i.qty, 0), [unsentItems]);
  const sentQty = useMemo(() => sentItems.reduce((s, i) => s + i.qty, 0), [sentItems]);

  const unsentSubtotal = useMemo(
    () => unsentItems.reduce((s, i) => s + Math.max(0, i.unitPricePaisa * i.qty - (i.discountPaisa || 0)), 0),
    [unsentItems]
  );
  const sentSubtotal = useMemo(
    () => sentItems.reduce((s, i) => s + Math.max(0, i.unitPricePaisa * i.qty - (i.discountPaisa || 0)), 0),
    [sentItems]
  );

  const seatSubtotals = useMemo(() => {
    const map = new Map<number, { qty: number; subtotalPaisa: number }>();
    for (const item of [...sentItems, ...unsentItems]) {
      if (!item.seatNo) continue;
      const prev = map.get(item.seatNo) || { qty: 0, subtotalPaisa: 0 };
      prev.qty += item.qty;
      prev.subtotalPaisa += Math.max(0, item.unitPricePaisa * item.qty - (item.discountPaisa || 0));
      map.set(item.seatNo, prev);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [sentItems, unsentItems]);

  const combinedSubtotal = unsentSubtotal + sentSubtotal;
  const effectiveTax = isWithoutTax ? 0 : estimatedTaxPaisa;
  const grandTotal = Math.max(0, combinedSubtotal - discountPaisa) + effectiveTax;

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        {/* Oracle Simphony / Toast Dark Header */}
        <div className="bg-slate-950 text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-300 ring-1 ring-emerald-400/30">
                <Receipt className="w-3 h-3" /> Order View
              </span>
              {sentOrder?.orderNumber && (
                <span className="font-mono text-xs font-bold text-slate-300">{sentOrder.orderNumber}</span>
              )}
              {typeof guestsCount === 'number' && guestsCount > 0 && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Users className="w-3 h-3" /> {guestsCount} Guests
                </span>
              )}
              {isWithoutTax && (
                <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                  Without-Tax (0%)
                </span>
              )}
            </div>
            <h2 className="text-lg font-extrabold tracking-tight mt-1 truncate">{title}</h2>
            {subtitle && <p className="text-xs text-slate-400 truncate">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Close Order View"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Status Summary Bar */}
        <div className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50 text-center">
          <div className="py-2.5 px-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">New / Unsent</p>
            <p className="text-sm font-black text-emerald-700 tabular-nums">{unsentQty} item{unsentQty === 1 ? '' : 's'}</p>
          </div>
          <div className="py-2.5 px-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Sent to Kitchen</p>
            <p className="text-sm font-black text-sky-700 tabular-nums">{sentQty} item{sentQty === 1 ? '' : 's'}</p>
          </div>
          <div className="py-2.5 px-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Running Total</p>
            <p className="text-sm font-black text-slate-900 font-mono tabular-nums">{formatMoney(grandTotal)}</p>
          </div>
        </div>

        {/* Toast / Oracle Simphony Split-by-Seat Summary Strip */}
        {seatSubtotals.length > 0 && (
          <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center gap-2 overflow-x-auto">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 shrink-0">
              Split by Seat:
            </span>
            {seatSubtotals.map(([seatNo, info]) => (
              <div
                key={seatNo}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs shrink-0"
              >
                <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-black">
                  S{seatNo}
                </span>
                <span className="text-[11px] text-slate-600">{info.qty}×</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {formatMoney(info.subtotalPaisa)}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Scrollable Order Lines */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 bg-[#F8FAFC]">
          {unsentItems.length === 0 && sentItems.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-slate-200/70 text-slate-400 flex items-center justify-center mx-auto">
                <Receipt className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-700">Order is empty</p>
              <p className="text-xs text-slate-500">Tap menu items to add them — they will appear here with course, seat &amp; kitchen status.</p>
            </div>
          ) : (
            <>
              {/* Section 1: NEW / UNSENT ITEMS */}
              {unsentItems.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-emerald-800">
                      <Flame className="w-3.5 h-3.5 text-emerald-600" />
                      New Items · Ready to Send ({unsentQty})
                    </span>
                    <span className="text-xs font-mono font-bold text-slate-700">
                      {formatMoney(unsentSubtotal)}
                    </span>
                  </div>

                  {groupedUnsent.map(([courseNo, lines]) => (
                    <div key={courseNo} className="rounded-2xl border border-emerald-200/80 bg-white overflow-hidden shadow-xs">
                      <div className="px-3.5 py-2 bg-emerald-50/80 border-b border-emerald-100 flex items-center justify-between text-[11px] font-bold text-emerald-900">
                        <span>
                          Course {courseNo} · {courseNo === 1 ? 'Starters / Fire Immediately' : courseNo === 2 ? 'Mains / Hold on KDS' : 'Desserts / Hold on KDS'}
                        </span>
                        <span>{lines.reduce((s, l) => s + l.qty, 0)} qty</span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {lines.map((line) => (
                          <div key={line.lineId} className="px-3.5 py-3 flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-slate-900">{line.name}</span>
                                {line.seatNo && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold">
                                    S{line.seatNo}
                                  </span>
                                )}
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                  {line.station}
                                </span>
                              </div>
                              {line.urduName && <p className="text-xs text-slate-500 mt-0.5">{line.urduName}</p>}
                              {line.modifiers && line.modifiers.length > 0 && (
                                <p className="text-[11px] text-emerald-700 font-medium mt-1">
                                  + {line.modifiers.map((m) => m.label).join(', ')}
                                </p>
                              )}
                              {line.note && (
                                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-md px-2 py-0.5 mt-1 inline-block font-medium">
                                  Note: {line.note}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-col items-end gap-1.5 shrink-0">
                              <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                                {formatMoney(line.unitPricePaisa * line.qty - (line.discountPaisa || 0))}
                              </span>
                              {onAdjustQty && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => onAdjustQty(line.lineId, -1)}
                                    className="w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                                  >
                                    <Minus className="w-3.5 h-3.5 text-slate-700" />
                                  </button>
                                  <span className="w-6 text-center font-mono text-xs font-extrabold">{line.qty}</span>
                                  <button
                                    type="button"
                                    onClick={() => onAdjustQty(line.lineId, 1)}
                                    className="w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5 text-slate-700" />
                                  </button>
                                  {onRemoveLine && (
                                    <button
                                      type="button"
                                      onClick={() => onRemoveLine(line.lineId)}
                                      className="w-7 h-7 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 flex items-center justify-center cursor-pointer ml-0.5"
                                      title="Remove item"
                                    >
                                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Section 2: ALREADY SENT TO KITCHEN */}
              {sentItems.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-sky-800">
                      <ChefHat className="w-3.5 h-3.5 text-sky-600" />
                      Already Sent to Kitchen ({sentQty})
                    </span>
                    <span className="text-xs font-mono font-bold text-slate-700">
                      {formatMoney(sentSubtotal)}
                    </span>
                  </div>
                  <div className="rounded-2xl border border-sky-200/80 bg-white divide-y divide-slate-100 overflow-hidden">
                    {sentItems.map((line) => (
                      <div key={line.lineId} className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-sky-50/20">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                            <span className="text-sm font-semibold text-slate-800 truncate">
                              {line.qty}× {line.name}
                            </span>
                            {line.seatNo && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
                                S{line.seatNo}
                              </span>
                            )}
                          </div>
                          {line.note && <p className="text-[11px] text-slate-500 pl-5 mt-0.5">Note: {line.note}</p>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {onAdjustSentQty ? (
                            <span className="flex items-center gap-1">
                              <button type="button" aria-label="Quantity kam karein" onClick={() => onAdjustSentQty(line.lineId, -1)} className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center cursor-pointer">
                                <Minus className="w-3.5 h-3.5 text-slate-700" />
                              </button>
                              <span className="w-6 text-center font-mono text-xs font-extrabold">{line.qty}</span>
                              <button type="button" aria-label="Quantity barhayein" onClick={() => onAdjustSentQty(line.lineId, 1)} className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center cursor-pointer">
                                <Plus className="w-3.5 h-3.5 text-slate-700" />
                              </button>
                              {onRemoveSentLine && (
                                <button type="button" aria-label="Item hatayein" title="Item hatayein" onClick={() => onRemoveSentLine(line.lineId)} className="w-7 h-7 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 flex items-center justify-center cursor-pointer">
                                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                </button>
                              )}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold">
                              SENT
                            </span>
                          )}
                          <span className="font-mono text-xs font-bold text-slate-800 tabular-nums">
                            {formatMoney(line.unitPricePaisa * line.qty - (line.discountPaisa || 0))}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Financial Breakdown & Action Footer */}
        <div className="border-t border-slate-200 bg-white px-5 py-4 space-y-3">
          <div className="space-y-1 text-xs text-slate-600">
            <div className="flex justify-between">
              <span>Combined Subtotal</span>
              <span className="font-mono font-semibold text-slate-900">{formatMoney(combinedSubtotal)}</span>
            </div>
            {discountPaisa > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discount</span>
                <span className="font-mono font-semibold">-{formatMoney(discountPaisa)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>{isWithoutTax ? 'Tax (Without-Tax Business Mode)' : 'Estimated Tax'}</span>
              <span className="font-mono font-semibold text-slate-900">{formatMoney(effectiveTax)}</span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-slate-100 text-sm font-extrabold text-slate-950">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums">{formatMoney(grandTotal)}</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
            >
              + Add More Items
            </button>
            {onSaveSentEdits && sentEditDirty && (
              <button
                type="button"
                disabled={busy}
                onClick={onSaveSentEdits}
                className="flex-1 py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Save Bill
              </button>
            )}
            {onFireToKitchen && unsentItems.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={onFireToKitchen}
                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Fire {unsentQty} New Item{unsentQty === 1 ? '' : 's'} to Kitchen
              </button>
            )}
            {onProceedToPay && (unsentItems.length > 0 || sentItems.length > 0) && (
              <button
                type="button"
                disabled={busy}
                onClick={onProceedToPay}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                {payButtonLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
