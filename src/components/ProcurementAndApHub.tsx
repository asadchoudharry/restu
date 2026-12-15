import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Package,
  Plus,
  Printer,
  RefreshCw,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

interface ReorderSuggestion {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  stockQty: number;
  reorderLevel: number;
  suggestedOrderQty: number;
  unitCostPaisa: number;
  estimatedTotalPaisa: number;
}

interface PurchaseOrderLine {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  orderedQty: number;
  receivedQty: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  supplierName: string;
  supplierPhone?: string;
  expectedDate: string;
  paymentTermsDays: number;
  lines: PurchaseOrderLine[];
  subtotalPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  status: 'DRAFT' | 'SENT' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED';
  notes?: string;
}

interface ThreeWayMatchRecord {
  id: string;
  grnNumber: string;
  poNumber: string;
  supplierName: string;
  vendorInvoiceNumber: string;
  poExpectedPaisa: number;
  grnReceivedPaisa: number;
  vendorInvoiceTotalPaisa: number;
  variancePaisa: number;
  variancePct: number;
  matchStatus: 'MATCHED' | 'MINOR_VARIANCE' | 'DISCREPANCY_HOLD';
  receivedBy: string;
  receivedAt: string;
}

interface VendorApBillRecord {
  id: string;
  billNumber: string;
  vendorInvoiceNumber: string;
  poNumber: string;
  grnNumber: string;
  supplierName: string;
  issueDate: string;
  dueDate: string;
  totalPaisa: number;
  paidPaisa: number;
  balanceDuePaisa: number;
  status: 'OPEN' | 'ON_HOLD' | 'PARTIALLY_PAID' | 'PAID';
}

interface ProcurementOverviewPayload {
  stats: {
    lowStockSuggestionsCount: number;
    openPoCount: number;
    totalApPayablePaisa: number;
    discrepancyHoldCount: number;
  };
  reorderSuggestions: ReorderSuggestion[];
  purchaseOrders: PurchaseOrderRecord[];
  threeWayMatches: ThreeWayMatchRecord[];
  apBills: VendorApBillRecord[];
  agingReport: {
    currentPaisa: number;
    days1to30Paisa: number;
    days31to60Paisa: number;
    days61to90Paisa: number;
    days90PlusPaisa: number;
    totalPayablePaisa: number;
  };
}

export const ProcurementAndApHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'PO' | 'MATCHING' | 'AP_AGING'>('PO');
  const [overview, setOverview] = useState<ProcurementOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const ingredients = ctx.ingredients || [];

  // PO Creation Form
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [expectedDate, setExpectedDate] = useState(() => new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10));
  const [paymentTermsDays, setPaymentTermsDays] = useState('15');
  const [poLines, setPoLines] = useState<Array<{ ingredientId: string; orderedQty: string; unitPricePkr: string }>>(() => {
    const first = ingredients[0];
    return first
      ? [{ ingredientId: first.id, orderedQty: '20', unitPricePkr: String(Math.round((first.avgCostPaisa || 25000) / 100)) }]
      : [];
  });

  // GRN & 3-Way Match inline form
  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);
  const [vendorInvNum, setVendorInvNum] = useState('');
  const [vendorInvPkr, setVendorInvPkr] = useState('');

  // AP Payment inline form
  const [payingBillId, setPayingBillId] = useState<string | null>(null);
  const [apPayPkr, setApPayPkr] = useState('');
  const [apPayMethod, setApPayMethod] = useState<'IBFT' | 'CASH' | 'CHEQUE' | 'RAAST'>('IBFT');
  const [apPayRef, setApPayRef] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/procurement-ap/overview', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to load procurement & AP data.');
      setOverview(data as ProcurementOverviewPayload);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load procurement hub.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleLoadSuggestionsIntoPo = () => {
    const sug = overview?.reorderSuggestions || [];
    if (sug.length === 0) return;
    setPoLines(
      sug.map((s) => ({
        ingredientId: s.ingredientId,
        orderedQty: String(s.suggestedOrderQty),
        unitPricePkr: String(Math.round(s.unitCostPaisa / 100)),
      }))
    );
    setToast(`Loaded ${sug.length} low-stock item(s) into PO builder.`);
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/procurement-ap/purchase-orders', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierName,
          supplierPhone,
          expectedDate,
          paymentTermsDays: Number(paymentTermsDays || 15),
          lines: poLines.map((l) => ({
            ingredientId: l.ingredientId,
            orderedQty: Number(l.orderedQty || 0),
            unitPricePaisa: Math.round(Number(l.unitPricePkr || 0) * 100),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'PO creation failed.');
      setToast(`Purchase Order ${data.po.poNumber} created (${formatPKR(data.po.totalPaisa)}).`);
      setSupplierName('');
      setSupplierPhone('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PO creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkSent = async (poId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/procurement-ap/purchase-orders/${encodeURIComponent(poId)}/status`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'SENT' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Status update failed.');
      setToast(`PO ${data.po.poNumber} marked SENT to supplier.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send PO.');
    } finally {
      setBusy(false);
    }
  };

  const handleReceiveAndMatch = async (po: PurchaseOrderRecord) => {
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/procurement-ap/purchase-orders/${encodeURIComponent(po.id)}/receive-match`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendorInvoiceNumber: vendorInvNum,
          vendorInvoiceTotalPaisa: Math.round(Number(vendorInvPkr || 0) * 100),
          receivedLines: po.lines.map((l) => ({
            ingredientId: l.ingredientId,
            receivedQty: Math.max(0, l.orderedQty - l.receivedQty),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'GRN & 3-way match failed.');
      setToast(
        `${data.match.grnNumber} recorded · 3-Way Match: ${data.match.matchStatus} · AP Bill ${data.apBill.billNumber} (${data.apBill.status}).`
      );
      setReceivingPoId(null);
      setVendorInvNum('');
      setVendorInvPkr('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GRN receipt failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApPayment = async (billId: string) => {
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/procurement-ap/ap-bills/${encodeURIComponent(billId)}/payments`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountPaisa: Math.round(Number(apPayPkr || 0) * 100),
          method: apPayMethod,
          reference: apPayRef,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Payment failed.');
      setToast(`Payment applied to ${data.bill.billNumber}. Status: ${data.bill.status}.`);
      setPayingBillId(null);
      setApPayPkr('');
      setApPayRef('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AP payment failed.');
    } finally {
      setBusy(false);
    }
  };

  const stats = overview?.stats;
  const aging = overview?.agingReport;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 text-emerald-600" />
            Supplier Purchase Orders, 3-Way Matching &amp; Vendor AP Aging
          </h2>
          <p className="text-xs text-slate-500">
            Low-stock auto-reorder suggestions, supplier PO lifecycle, GRN + 3-Way Invoice matching (auto-hold &gt;2% variance), and AP aging settlements.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-amber-700">Low-Stock Reorders</div>
            <div className="text-xl font-black text-amber-900 mt-1">{stats.lowStockSuggestionsCount}</div>
            <div className="text-xs text-amber-700 mt-0.5">Below reorder threshold</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Open Purchase Orders</div>
            <div className="text-xl font-black text-slate-900 mt-1">{stats.openPoCount}</div>
            <div className="text-xs text-slate-500 mt-0.5">Pending GRN receipt</div>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-indigo-700">Total Vendor AP Payable</div>
            <div className="text-xl font-black text-indigo-900 mt-1">{formatPKR(stats.totalApPayablePaisa)}</div>
            <div className="text-xs text-indigo-700 mt-0.5">Unpaid supplier invoices</div>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-rose-700">3-Way Discrepancy Holds</div>
            <div className="text-xl font-black text-rose-900 mt-1">{stats.discrepancyHoldCount}</div>
            <div className="text-xs text-rose-700 mt-0.5">Bills flagged &gt;2% variance</div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}
      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {toast}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'PO' as const, label: '1. Auto-Reorder & Purchase Orders', icon: Package },
          { id: 'MATCHING' as const, label: '2. 3-Way Match Audit (PO/GRN/Inv)', icon: ClipboardCheck },
          { id: 'AP_AGING' as const, label: '3. Vendor AP Aging & Settlements', icon: CreditCard },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition ${
                active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: PO & AUTO-REORDER */}
      {subTab === 'PO' && (
        <div className="space-y-4">
          {(overview?.reorderSuggestions || []).length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-extrabold uppercase text-amber-900">
                  Low-Stock Auto-Reorder Suggestions ({overview!.reorderSuggestions.length} item(s))
                </h3>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {overview!.reorderSuggestions.slice(0, 6).map((s) => (
                    <span key={s.ingredientId} className="px-2 py-0.5 rounded bg-white border border-amber-200 text-[11px] font-semibold text-amber-900">
                      {s.ingredientName}: {s.stockQty}/{s.reorderLevel} {s.unit} → Order {s.suggestedOrderQty}
                    </span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={handleLoadSuggestionsIntoPo}
                className="px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 cursor-pointer"
              >
                Load All Into PO Builder
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <form onSubmit={handleCreatePo} className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Create Supplier Purchase Order</h3>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="Supplier Name (e.g. Metro Cash)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  value={supplierPhone}
                  onChange={(e) => setSupplierPhone(e.target.value)}
                  placeholder="Supplier Phone"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Expected Delivery</label>
                  <input
                    type="date"
                    required
                    value={expectedDate}
                    onChange={(e) => setExpectedDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Payment Terms (Days)</label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={paymentTermsDays}
                    onChange={(e) => setPaymentTermsDays(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase text-slate-600">PO Ingredient Lines</span>
                  <button
                    type="button"
                    onClick={() => {
                      const fallback = ingredients[0];
                      if (!fallback) return;
                      setPoLines((prev) => [
                        ...prev,
                        { ingredientId: fallback.id, orderedQty: '10', unitPricePkr: String(Math.round((fallback.avgCostPaisa || 10000) / 100)) },
                      ]);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Add Line
                  </button>
                </div>
                {poLines.map((l, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                    <select
                      value={l.ingredientId}
                      onChange={(e) =>
                        setPoLines((prev) => prev.map((x, i) => (i === idx ? { ...x, ingredientId: e.target.value } : x)))
                      }
                      className="col-span-6 rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white"
                    >
                      {ingredients.map((ing) => (
                        <option key={ing.id} value={ing.id}>
                          {ing.name} ({ing.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      value={l.orderedQty}
                      onChange={(e) =>
                        setPoLines((prev) => prev.map((x, i) => (i === idx ? { ...x, orderedQty: e.target.value } : x)))
                      }
                      placeholder="Qty"
                      className="col-span-2 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      min="1"
                      value={l.unitPricePkr}
                      onChange={(e) =>
                        setPoLines((prev) => prev.map((x, i) => (i === idx ? { ...x, unitPricePkr: e.target.value } : x)))
                      }
                      placeholder="PKR"
                      className="col-span-3 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                    />
                    <div className="col-span-1 text-right">
                      {poLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setPoLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <button
                disabled={busy}
                type="submit"
                className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                Create Purchase Order
              </button>
            </form>

            <div className="xl:col-span-7 space-y-3">
              {(overview?.purchaseOrders || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                  No purchase orders yet. Create a supplier PO on the left.
                </div>
              ) : (
                (overview?.purchaseOrders || []).map((po) => (
                  <div key={po.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-black text-slate-900">{po.poNumber}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              po.status === 'RECEIVED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : po.status === 'SENT'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {po.status}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-slate-900 mt-0.5">{po.supplierName}</div>
                        <div className="text-xs text-slate-500">
                          Expected: {po.expectedDate} · Net {po.paymentTermsDays} days
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-sm font-black text-slate-900">{formatPKR(po.totalPaisa)}</div>
                        {po.taxPaisa > 0 && <div className="text-[11px] text-slate-500">Tax: {formatPKR(po.taxPaisa)}</div>}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                      {po.lines.map((l) => (
                        <span key={l.ingredientId} className="px-2 py-0.5 rounded bg-slate-100 text-[11px] text-slate-700">
                          {l.ingredientName}: {l.receivedQty}/{l.orderedQty} {l.unit} @ {formatPKR(l.unitPricePaisa)}
                        </span>
                      ))}
                    </div>

                    {po.status !== 'RECEIVED' && po.status !== 'CANCELLED' && (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {po.status === 'DRAFT' && (
                          <button
                            disabled={busy}
                            type="button"
                            onClick={() => void handleMarkSent(po.id)}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Mark Sent to Supplier
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setReceivingPoId(receivingPoId === po.id ? null : po.id);
                            setVendorInvPkr(String(Math.round(po.totalPaisa / 100)));
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                        >
                          Receive GRN &amp; 3-Way Match Invoice
                        </button>
                      </div>
                    )}

                    {receivingPoId === po.id && (
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center gap-2">
                        <input
                          required
                          value={vendorInvNum}
                          onChange={(e) => setVendorInvNum(e.target.value)}
                          placeholder="Vendor Invoice # (e.g. INV-8821)"
                          className="flex-1 min-w-[160px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                        />
                        <input
                          type="number"
                          min={1}
                          value={vendorInvPkr}
                          onChange={(e) => setVendorInvPkr(e.target.value)}
                          placeholder="Vendor Invoice Total (PKR)"
                          className="w-40 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                        />
                        <button
                          disabled={busy || !vendorInvNum}
                          type="button"
                          onClick={() => void handleReceiveAndMatch(po)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                        >
                          Post GRN &amp; Match
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: 3-WAY MATCH AUDIT */}
      {subTab === 'MATCHING' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-extrabold text-slate-900 mb-3">3-Way Matching Audit Log (PO vs GRN vs Vendor Invoice)</h3>
          {(overview?.threeWayMatches || []).length === 0 ? (
            <div className="text-xs text-slate-500 py-8 text-center">No GRN receipts matched yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="py-2 pr-3">GRN / PO</th>
                    <th className="py-2 px-3">Supplier &amp; Vendor Inv</th>
                    <th className="py-2 px-3 text-right">GRN Value</th>
                    <th className="py-2 px-3 text-right">Vendor Invoice</th>
                    <th className="py-2 px-3 text-right">Variance</th>
                    <th className="py-2 pl-3">Match Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.threeWayMatches || []).map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 pr-3 font-mono font-bold">
                        {m.grnNumber} <span className="text-slate-500">({m.poNumber})</span>
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-bold text-slate-900">{m.supplierName}</div>
                        <div className="text-[11px] text-slate-500">{m.vendorInvoiceNumber}</div>
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{formatPKR(m.grnReceivedPaisa)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">{formatPKR(m.vendorInvoiceTotalPaisa)}</td>
                      <td className="py-2 px-3 text-right font-mono">
                        {formatPKR(m.variancePaisa)} ({m.variancePct}%)
                      </td>
                      <td className="py-2 pl-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            m.matchStatus === 'MATCHED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : m.matchStatus === 'MINOR_VARIANCE'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {m.matchStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: VENDOR AP AGING & SETTLEMENTS */}
      {subTab === 'AP_AGING' && (
        <div id="ap-aging-statement-print" className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900">Accounts Payable (AP) Aging Buckets</h3>
            <button
              type="button"
              onClick={() => {
                const el = document.getElementById('ap-aging-statement-print');
                if (el) printElementInIsolation(el, { title: 'Vendor AP Aging Statement', pageSize: 'A4' });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print A4 AP Aging
            </button>
          </div>

          {aging && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {[
                { label: 'Current (Not Due)', val: aging.currentPaisa, tone: 'bg-emerald-50 border-emerald-200 text-emerald-900' },
                { label: '1–30 Days Overdue', val: aging.days1to30Paisa, tone: 'bg-amber-50 border-amber-200 text-amber-900' },
                { label: '31–60 Days Overdue', val: aging.days31to60Paisa, tone: 'bg-orange-50 border-orange-200 text-orange-900' },
                { label: '61–90 Days Overdue', val: aging.days61to90Paisa, tone: 'bg-rose-50 border-rose-200 text-rose-900' },
                { label: '90+ Days Overdue', val: aging.days90PlusPaisa, tone: 'bg-rose-100 border-rose-300 text-rose-950' },
              ].map((b) => (
                <div key={b.label} className={`rounded-xl border p-3 ${b.tone}`}>
                  <div className="text-[10px] font-bold uppercase opacity-80">{b.label}</div>
                  <div className="text-sm font-black mt-1">{formatPKR(b.val)}</div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2.5">
            {(overview?.apBills || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No vendor AP bills recorded yet.
              </div>
            ) : (
              (overview?.apBills || []).map((bill) => (
                <div key={bill.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-black text-slate-900">{bill.billNumber}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            bill.status === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800'
                              : bill.status === 'ON_HOLD'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {bill.status}
                        </span>
                        <span className="text-xs font-bold text-slate-800">{bill.supplierName}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Vendor Inv: {bill.vendorInvoiceNumber} · PO: {bill.poNumber} · Due: <strong>{bill.dueDate}</strong>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-black text-slate-900">Total: {formatPKR(bill.totalPaisa)}</div>
                      <div className="text-xs font-bold text-rose-700">Balance Due: {formatPKR(bill.balanceDuePaisa)}</div>
                    </div>
                  </div>

                  {bill.balanceDuePaisa > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setPayingBillId(payingBillId === bill.id ? null : bill.id);
                          setApPayPkr(String(Math.round(bill.balanceDuePaisa / 100)));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Record Supplier Payment
                      </button>
                    </div>
                  )}

                  {payingBillId === bill.id && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        value={apPayPkr}
                        onChange={(e) => setApPayPkr(e.target.value)}
                        placeholder="Amount (PKR)"
                        className="w-32 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                      />
                      <select
                        value={apPayMethod}
                        onChange={(e) => setApPayMethod(e.target.value as 'IBFT' | 'CASH' | 'CHEQUE' | 'RAAST')}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                      >
                        <option value="IBFT">IBFT / Bank</option>
                        <option value="RAAST">Raast</option>
                        <option value="CHEQUE">Cheque</option>
                        <option value="CASH">Cash</option>
                      </select>
                      <input
                        value={apPayRef}
                        onChange={(e) => setApPayRef(e.target.value)}
                        placeholder="Cheque / IBFT Ref"
                        className="flex-1 min-w-[140px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                      />
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleApPayment(bill.id)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                      >
                        Post Payment
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
