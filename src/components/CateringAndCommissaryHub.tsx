import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChefHat,
  ClipboardList,
  CreditCard,
  Factory,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Truck,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type CateringEventType = 'WEDDING' | 'CORPORATE' | 'BIRTHDAY' | 'HI_TEA' | 'IFTAR' | 'OUTDOOR_CATERING';

interface CateringMenuPackageLine {
  menuItemId: string;
  name: string;
  servingsPerGuest: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

interface CateringPaymentRecord {
  id: string;
  amountPaisa: number;
  method: 'CASH' | 'IBFT' | 'RAAST' | 'CHEQUE' | 'CARD';
  reference?: string;
  recordedBy: string;
  recordedAt: string;
}

interface CateringContractRecord {
  id: string;
  contractNumber: string;
  clientName: string;
  clientPhone: string;
  eventType: CateringEventType;
  eventDate: string;
  venue: string;
  guestCount: number;
  items: CateringMenuPackageLine[];
  subtotalPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  paidPaisa: number;
  balanceDuePaisa: number;
  status: 'DRAFT' | 'CONFIRMED' | 'PREP_READY' | 'COMPLETED' | 'CANCELLED';
  payments: CateringPaymentRecord[];
  notes?: string;
  createdAt: string;
}

interface EventPrepIngredientRequirement {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  requiredQty: number;
  stockOnHand: number;
  shortageQty: number;
  estimatedCostPaisa: number;
}

interface EventKitchenPrepSheet {
  contractNumber: string;
  eventDate: string;
  venue: string;
  guestCount: number;
  bufferPct: number;
  requirements: EventPrepIngredientRequirement[];
  totalEstimatedProcurementPaisa: number;
  shortageCount: number;
}

interface CommissaryDispatchLine {
  sku: string;
  itemName: string;
  unit: string;
  qty: number;
  unitTransferPricePaisa: number;
  lineTotalPaisa: number;
}

interface CommissaryDispatchOrder {
  id: string;
  dispatchNumber: string;
  fromCentralKitchen: string;
  toBranchName: string;
  lines: CommissaryDispatchLine[];
  subtotalPaisa: number;
  markupPct: number;
  markupPaisa: number;
  invoiceTotalPaisa: number;
  status: 'REQUESTED' | 'PRODUCED' | 'DISPATCHED' | 'RECEIVED_BILLED';
  billedInvoiceNumber?: string;
  createdBy: string;
  createdAt: string;
  billedAt?: string;
}

interface OverviewPayload {
  stats: {
    contractsCount: number;
    totalContractValuePaisa: number;
    totalCollectedPaisa: number;
    totalBalanceDuePaisa: number;
    commissaryCount: number;
    totalCommissaryBilledPaisa: number;
  };
  contracts: CateringContractRecord[];
  commissaryDispatches: CommissaryDispatchOrder[];
}

export const CateringAndCommissaryHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'CONTRACTS' | 'PREP_SHEET' | 'COMMISSARY'>('CONTRACTS');
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Contract creation state
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [eventType, setEventType] = useState<CateringEventType>('WEDDING');
  const [eventDate, setEventDate] = useState(() => new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10));
  const [venue, setVenue] = useState('');
  const [guestCount, setGuestCount] = useState('150');
  const [notes, setNotes] = useState('');
  const [packageItems, setPackageItems] = useState<Array<{ menuItemId: string; servingsPerGuest: number }>>(() => {
    const first = ctx.catalog?.[0];
    return first ? [{ menuItemId: first.id, servingsPerGuest: 1 }] : [];
  });

  // Payment recording state
  const [payingContractId, setPayingContractId] = useState<string | null>(null);
  const [payAmountPkr, setPayAmountPkr] = useState('');
  const [payMethod, setPayMethod] = useState<CateringPaymentRecord['method']>('IBFT');
  const [payRef, setPayRef] = useState('');

  // Prep Sheet state
  const [selectedPrepContractId, setSelectedPrepContractId] = useState<string>('');
  const [bufferPct, setBufferPct] = useState('5');
  const [prepSheet, setPrepSheet] = useState<EventKitchenPrepSheet | null>(null);

  // Commissary Dispatch state
  const [fromKitchen, setFromKitchen] = useState('Central Commissary Kitchen');
  const [toBranch, setToBranch] = useState('');
  const [markupPct, setMarkupPct] = useState('10');
  const [dispatchLines, setDispatchLines] = useState<
    Array<{ itemName: string; unit: string; qty: string; unitPricePkr: string }>
  >([{ itemName: 'Marinated Chicken Tikka Batch', unit: 'kg', qty: '25', unitPricePkr: '950' }]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/catering-commissary/overview', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to load catering & commissary data.');
      setOverview(data as OverviewPayload);
      if (!selectedPrepContractId && data.contracts?.[0]?.id) {
        setSelectedPrepContractId(data.contracts[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load catering & commissary hub.');
    } finally {
      setLoading(false);
    }
  }, [selectedPrepContractId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const loadPrepSheet = useCallback(
    async (contractId: string, buf: string) => {
      if (!contractId) return;
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/v1/catering-commissary/contracts/${encodeURIComponent(contractId)}/prep-sheet?bufferPct=${encodeURIComponent(buf)}`,
          { credentials: 'include' }
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || data.error || 'Failed to build prep sheet.');
        setPrepSheet(data.prepSheet as EventKitchenPrepSheet);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load prep sheet.');
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/v1/catering-commissary/contracts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientName,
          clientPhone,
          eventType,
          eventDate,
          venue,
          guestCount: Number(guestCount),
          items: packageItems,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to create catering contract.');
      setToast(`Contract ${data.contract.contractNumber} created (${formatPKR(data.contract.totalPaisa)}).`);
      setClientName('');
      setClientPhone('');
      setVenue('');
      setNotes('');
      setSelectedPrepContractId(data.contract.id);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Contract creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordPayment = async (contractId: string) => {
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const amountPaisa = Math.round(Number(payAmountPkr || 0) * 100);
      const res = await fetch(`/api/v1/catering-commissary/contracts/${encodeURIComponent(contractId)}/payments`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountPaisa,
          method: payMethod,
          reference: payRef,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to record payment.');
      setToast(`Payment recorded on ${data.contract.contractNumber}. Status: ${data.contract.status}.`);
      setPayingContractId(null);
      setPayAmountPkr('');
      setPayRef('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment recording failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const lines = dispatchLines.map((l) => ({
        itemName: l.itemName,
        unit: l.unit,
        qty: Number(l.qty || 0),
        unitTransferPricePaisa: Math.round(Number(l.unitPricePkr || 0) * 100),
      }));
      const res = await fetch('/api/v1/catering-commissary/commissary/dispatches', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromCentralKitchen: fromKitchen,
          toBranchName: toBranch,
          markupPct: Number(markupPct || 0),
          lines,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to create commissary dispatch.');
      setToast(`Commissary dispatch ${data.dispatch.dispatchNumber} created (${formatPKR(data.dispatch.invoiceTotalPaisa)}).`);
      setToBranch('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dispatch creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceDispatch = async (dispatchId: string, nextStatus: CommissaryDispatchOrder['status']) => {
    setBusy(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/catering-commissary/commissary/dispatches/${encodeURIComponent(dispatchId)}/status`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to update dispatch status.');
      const invMsg = data.dispatch.billedInvoiceNumber ? ` · Auto-Billed ${data.dispatch.billedInvoiceNumber}` : '';
      setToast(`Dispatch ${data.dispatch.dispatchNumber} moved to ${data.dispatch.status}${invMsg}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    } finally {
      setBusy(false);
    }
  };

  const stats = overview?.stats;
  const contracts = overview?.contracts || [];
  const dispatches = overview?.commissaryDispatches || [];
  const isTaxFree = ctx.enterpriseProfile?.taxMode === 'NONE';

  return (
    <div className="space-y-5">
      {/* Header + KPI Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <ChefHat className="w-5 h-5 text-emerald-600" />
            Catering Contracts, Kitchen Prep Sheets &amp; Central Commissary
          </h2>
          <p className="text-xs text-slate-500">
            End-to-end banquet contracts, installment tracking, BOM-scaled kitchen procurement sheets, and multi-branch commissary auto-billing.
            {isTaxFree && (
              <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                Non-Filer 0% Tax Mode
              </span>
            )}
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
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Active Contracts</div>
            <div className="text-xl font-black text-slate-900 mt-1">{stats.contractsCount}</div>
            <div className="text-xs text-slate-500 mt-0.5">Value: {formatPKR(stats.totalContractValuePaisa)}</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-emerald-700">Collected Advances</div>
            <div className="text-xl font-black text-emerald-900 mt-1">{formatPKR(stats.totalCollectedPaisa)}</div>
            <div className="text-xs text-emerald-700 mt-0.5">Balance Due: {formatPKR(stats.totalBalanceDuePaisa)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-bold uppercase text-slate-500">Commissary Dispatches</div>
            <div className="text-xl font-black text-slate-900 mt-1">{stats.commissaryCount}</div>
            <div className="text-xs text-slate-500 mt-0.5">Central kitchen transfers</div>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
            <div className="text-[11px] font-bold uppercase text-indigo-700">Commissary Auto-Billed</div>
            <div className="text-xl font-black text-indigo-900 mt-1">{formatPKR(stats.totalCommissaryBilledPaisa)}</div>
            <div className="text-xs text-indigo-700 mt-0.5">Settled inter-branch invoices</div>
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

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'CONTRACTS' as const, label: '1. Catering & Banquet Contracts', icon: Calendar },
          { id: 'PREP_SHEET' as const, label: '2. Event Kitchen Prep Sheet (BOM)', icon: ClipboardList },
          { id: 'COMMISSARY' as const, label: '3. Central Kitchen Commissary & Auto-Billing', icon: Factory },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id);
                if (t.id === 'PREP_SHEET' && selectedPrepContractId) {
                  void loadPrepSheet(selectedPrepContractId, bufferPct);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: CATERING CONTRACTS */}
      {subTab === 'CONTRACTS' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleCreateContract} className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">New Catering / Banquet Contract</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Client Name (e.g. Tariq Family)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                required
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="Phone (0300-XXXXXXX)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <select
                value={eventType}
                onChange={(e) => setEventType(e.target.value as CateringEventType)}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
              >
                <option value="WEDDING">Wedding / Walima</option>
                <option value="CORPORATE">Corporate Event</option>
                <option value="BIRTHDAY">Birthday</option>
                <option value="HI_TEA">Hi-Tea</option>
                <option value="IFTAR">Iftar Dinner</option>
                <option value="OUTDOOR_CATERING">Outdoor Catering</option>
              </select>
              <input
                type="date"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                type="number"
                min={10}
                max={10000}
                required
                value={guestCount}
                onChange={(e) => setGuestCount(e.target.value)}
                placeholder="Guests"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
            <input
              required
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="Venue / Marquee Address"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-slate-600">Menu Package Lines</span>
                <button
                  type="button"
                  onClick={() => {
                    const fallback = ctx.catalog?.[0]?.id || '';
                    setPackageItems((prev) => [...prev, { menuItemId: fallback, servingsPerGuest: 1 }]);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Item
                </button>
              </div>
              {packageItems.map((line, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={line.menuItemId}
                    onChange={(e) =>
                      setPackageItems((prev) =>
                        prev.map((p, i) => (i === idx ? { ...p, menuItemId: e.target.value } : p))
                      )
                    }
                    className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  >
                    {(ctx.catalog || []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({formatPKR(m.pricePaisa)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.25"
                    min="0.25"
                    max="5"
                    value={line.servingsPerGuest}
                    onChange={(e) =>
                      setPackageItems((prev) =>
                        prev.map((p, i) => (i === idx ? { ...p, servingsPerGuest: Number(e.target.value) } : p))
                      )
                    }
                    title="Servings per guest"
                    className="w-16 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  {packageItems.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setPackageItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Special catering notes (live tandoor, chafing dishes, timing)..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              Generate Digital Catering Contract
            </button>
          </form>

          <div className="xl:col-span-7 space-y-3">
            {contracts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No catering contracts yet. Create your first banquet or outdoor catering contract on the left.
              </div>
            ) : (
              contracts.map((c) => (
                <div key={c.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-black text-slate-900">{c.contractNumber}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            c.status === 'CONFIRMED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {c.status}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold">
                          {c.eventType}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">
                        {c.clientName} · {c.clientPhone}
                      </div>
                      <div className="text-xs text-slate-500">
                        {c.eventDate} · {c.venue} · <strong>{c.guestCount} guests</strong>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-black text-slate-900">{formatPKR(c.totalPaisa)}</div>
                      {c.taxPaisa > 0 && (
                        <div className="text-[11px] text-slate-500">Includes tax: {formatPKR(c.taxPaisa)}</div>
                      )}
                      <div className="text-[11px] font-semibold text-emerald-700">Paid: {formatPKR(c.paidPaisa)}</div>
                      <div className="text-[11px] font-bold text-rose-700">Due: {formatPKR(c.balanceDuePaisa)}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                    {c.items.map((it) => (
                      <span
                        key={it.menuItemId}
                        className="px-2 py-0.5 rounded bg-slate-100 text-[11px] font-medium text-slate-700"
                      >
                        {it.name} ({it.servingsPerGuest}x/guest)
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    {c.balanceDuePaisa > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayingContractId(payingContractId === c.id ? null : c.id);
                          setPayAmountPkr(String(Math.round(c.balanceDuePaisa / 200)));
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 cursor-pointer"
                      >
                        <CreditCard className="w-3.5 h-3.5" /> Record Installment
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPrepContractId(c.id);
                        setSubTab('PREP_SHEET');
                        void loadPrepSheet(c.id, bufferPct);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                    >
                      <ClipboardList className="w-3.5 h-3.5" /> Open Kitchen Prep Sheet
                    </button>
                  </div>

                  {payingContractId === c.id && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        value={payAmountPkr}
                        onChange={(e) => setPayAmountPkr(e.target.value)}
                        placeholder="Amount (PKR)"
                        className="w-32 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                      />
                      <select
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as CateringPaymentRecord['method'])}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                      >
                        <option value="IBFT">IBFT / Bank</option>
                        <option value="RAAST">Raast</option>
                        <option value="CASH">Cash</option>
                        <option value="CHEQUE">Cheque</option>
                        <option value="CARD">Card</option>
                      </select>
                      <input
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        placeholder="Reference / Slip #"
                        className="flex-1 min-w-[140px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                      />
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleRecordPayment(c.id)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                      >
                        Save Payment
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: EVENT KITCHEN PREP SHEET */}
      {subTab === 'PREP_SHEET' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Select Catering Contract</label>
              <select
                value={selectedPrepContractId}
                onChange={(e) => setSelectedPrepContractId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
              >
                <option value="">-- Choose Contract --</option>
                {contracts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.contractNumber} · {c.clientName} ({c.guestCount} guests · {c.eventDate})
                  </option>
                ))}
              </select>
            </div>
            <div className="w-32">
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Wastage Buffer %</label>
              <input
                type="number"
                min={0}
                max={30}
                value={bufferPct}
                onChange={(e) => setBufferPct(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <button
              type="button"
              disabled={busy || !selectedPrepContractId}
              onClick={() => void loadPrepSheet(selectedPrepContractId, bufferPct)}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Calculate BOM Prep Sheet
            </button>
            {prepSheet && (
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('catering-prep-sheet-print');
                  if (el) printElementInIsolation(el, { title: `Event Prep Sheet ${prepSheet.contractNumber}`, pageSize: 'A4' });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print Prep Sheet
              </button>
            )}
          </div>

          {prepSheet ? (
            <div id="catering-prep-sheet-print" className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    Event Kitchen Prep &amp; Procurement Sheet · {prepSheet.contractNumber}
                  </h3>
                  <p className="text-xs text-slate-600">
                    Date: {prepSheet.eventDate} · Venue: {prepSheet.venue} · Guests: {prepSheet.guestCount} · Buffer: +{prepSheet.bufferPct}%
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-xs font-bold text-slate-500">Est. Raw Material Cost</div>
                  <div className="text-base font-black text-slate-900">
                    {formatPKR(prepSheet.totalEstimatedProcurementPaisa)}
                  </div>
                  <div className={`text-xs font-bold ${prepSheet.shortageCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                    {prepSheet.shortageCount > 0
                      ? `${prepSheet.shortageCount} ingredient(s) short in stock`
                      : 'All ingredients covered by stock on hand'}
                  </div>
                </div>
              </div>

              {prepSheet.requirements.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center">
                  Selected menu items do not have BOM recipes mapped yet. Add recipe ingredients in Menu / Inventory to auto-scale quantities.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-3">Ingredient</th>
                        <th className="py-2 px-3">Required (+{prepSheet.bufferPct}%)</th>
                        <th className="py-2 px-3">Stock On Hand</th>
                        <th className="py-2 px-3">Shortage to Purchase</th>
                        <th className="py-2 pl-3 text-right">Est. Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {prepSheet.requirements.map((r) => (
                        <tr key={r.ingredientId}>
                          <td className="py-2 pr-3 font-bold text-slate-900">{r.ingredientName}</td>
                          <td className="py-2 px-3 font-mono">
                            {r.requiredQty} {r.unit}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600">
                            {r.stockOnHand} {r.unit}
                          </td>
                          <td className="py-2 px-3 font-mono">
                            {r.shortageQty > 0 ? (
                              <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold">
                                Buy {r.shortageQty} {r.unit}
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-semibold">Covered</span>
                            )}
                          </td>
                          <td className="py-2 pl-3 text-right font-mono font-bold">
                            {formatPKR(r.estimatedCostPaisa)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
              Select a catering contract above and click &ldquo;Calculate BOM Prep Sheet&rdquo; to generate scaled ingredient requirements.
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: CENTRAL KITCHEN COMMISSARY & AUTO-BILLING */}
      {subTab === 'COMMISSARY' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form onSubmit={handleCreateDispatch} className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">New Commissary Dispatch Order</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                required
                value={fromKitchen}
                onChange={(e) => setFromKitchen(e.target.value)}
                placeholder="From Central Kitchen"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                required
                value={toBranch}
                onChange={(e) => setToBranch(e.target.value)}
                placeholder="Destination Branch (e.g. DHA Phase 6)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Inter-Branch Transfer Markup %
              </label>
              <input
                type="number"
                min={0}
                max={50}
                value={markupPct}
                onChange={(e) => setMarkupPct(e.target.value)}
                className="w-32 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-slate-600">Commissary Batch Lines</span>
                <button
                  type="button"
                  onClick={() =>
                    setDispatchLines((prev) => [...prev, { itemName: '', unit: 'kg', qty: '10', unitPricePkr: '500' }])
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Batch
                </button>
              </div>
              {dispatchLines.map((l, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                  <input
                    required
                    value={l.itemName}
                    onChange={(e) =>
                      setDispatchLines((prev) => prev.map((x, i) => (i === idx ? { ...x, itemName: e.target.value } : x)))
                    }
                    placeholder="Prepared batch / base gravy"
                    className="col-span-5 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    type="number"
                    min="0.1"
                    step="0.1"
                    value={l.qty}
                    onChange={(e) =>
                      setDispatchLines((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))
                    }
                    placeholder="Qty"
                    className="col-span-2 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    value={l.unit}
                    onChange={(e) =>
                      setDispatchLines((prev) => prev.map((x, i) => (i === idx ? { ...x, unit: e.target.value } : x)))
                    }
                    placeholder="Unit"
                    className="col-span-2 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <input
                    required
                    type="number"
                    min="1"
                    value={l.unitPricePkr}
                    onChange={(e) =>
                      setDispatchLines((prev) => prev.map((x, i) => (i === idx ? { ...x, unitPricePkr: e.target.value } : x)))
                    }
                    placeholder="PKR"
                    className="col-span-2 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                  />
                  <div className="col-span-1 text-right">
                    {dispatchLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setDispatchLines((prev) => prev.filter((_, i) => i !== idx))}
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
              Create Commissary Dispatch Order
            </button>
          </form>

          <div className="xl:col-span-7 space-y-3">
            {dispatches.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                No commissary dispatches yet. Create a central kitchen transfer order to track production, dispatch, and auto-billing.
              </div>
            ) : (
              dispatches.map((d) => (
                <div key={d.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-black text-slate-900">{d.dispatchNumber}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            d.status === 'RECEIVED_BILLED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : d.status === 'DISPATCHED'
                              ? 'bg-indigo-100 text-indigo-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {d.status}
                        </span>
                        {d.billedInvoiceNumber && (
                          <span className="font-mono px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                            {d.billedInvoiceNumber}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-bold text-slate-800 mt-1 flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-slate-500" />
                        {d.fromCentralKitchen} → {d.toBranchName}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-black text-slate-900">{formatPKR(d.invoiceTotalPaisa)}</div>
                      <div className="text-[11px] text-slate-500">
                        Base {formatPKR(d.subtotalPaisa)} + {d.markupPct}% ({formatPKR(d.markupPaisa)})
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                    {d.lines.map((ln) => (
                      <span key={ln.sku} className="px-2 py-0.5 rounded bg-slate-100 text-[11px] text-slate-700">
                        {ln.itemName}: {ln.qty} {ln.unit} @ {formatPKR(ln.unitTransferPricePaisa)}
                      </span>
                    ))}
                  </div>

                  {d.status !== 'RECEIVED_BILLED' && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {d.status === 'REQUESTED' && (
                        <button
                          disabled={busy}
                          type="button"
                          onClick={() => void handleAdvanceDispatch(d.id, 'PRODUCED')}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold cursor-pointer"
                        >
                          Mark Produced
                        </button>
                      )}
                      {(d.status === 'REQUESTED' || d.status === 'PRODUCED') && (
                        <button
                          disabled={busy}
                          type="button"
                          onClick={() => void handleAdvanceDispatch(d.id, 'DISPATCHED')}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                        >
                          Mark Dispatched
                        </button>
                      )}
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void handleAdvanceDispatch(d.id, 'RECEIVED_BILLED')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Receive &amp; Auto-Bill Branch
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
