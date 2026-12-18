import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  Building2,
  Check,
  MapPin,
  Package,
  PhoneCall,
  Plus,
  ShoppingBasket,
  Trash2,
  UserCheck,
  X,
  Gift,
  FileText,
  MessageSquare,
  ScanBarcode,
} from 'lucide-react';
import { BuyerCentreView } from './BuyerCentreView.tsx';
import type { CorporateAccount, SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { DeliveryDispatchMap } from './DeliveryDispatchMap.tsx';
import { DeliveryRoutesZones } from './DeliveryRoutesZones.tsx';
import { RiderHandheldView } from './RiderHandheldView.tsx';
import { RecipeCostingCalculator } from './RecipeCostingCalculator.tsx';
import { CorporateB2BConsole } from './CorporateB2BConsole.tsx';
import { LoyaltyAndOnlineOrderingHub } from './LoyaltyAndOnlineOrderingHub.tsx';

interface DeliveryAndMandiViewProps {
  mode: 'DELIVERY' | 'INVENTORY' | 'CUSTOMERS';
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  initialInvTab?: 'STOCK' | 'MANDI' | 'MARGIN' | 'AUDIT' | 'LOGS' | 'BUYER' | 'CONTACTS';
  /** Owner menu split: stock/waste/count/logs live in Warehouse & Inventory; Mandi buying lives in Buyer Centre (Suppliers). */
  invScope?: 'WAREHOUSE' | 'BUYER' | 'CONTACTS' | 'ALL';
}

export const DeliveryAndMandiView: React.FC<DeliveryAndMandiViewProps> = ({
  mode,
  ctx,
  onRefresh,
  initialInvTab,
  invScope = 'ALL',
}) => {
  const [toast, setToast] = useState<string | null>(null);

  // Delivery Dispatch state (M-06)
  const [deliverySubTab, setDeliverySubTab] = useState<'DISPATCH' | 'ROUTES' | 'RIDER_MOBILE'>('DISPATCH');
  const [selectedRiderByOrder, setSelectedRiderByOrder] = useState<Record<string, string>>({});
  const [showAddRider, setShowAddRider] = useState(false);
  const [newRiderName, setNewRiderName] = useState('');
  const [newRiderPhone, setNewRiderPhone] = useState('');
  const [newRiderPlate, setNewRiderPlate] = useState('');
  const [newRiderZone, setNewRiderZone] = useState('');
  const [newRiderFloatPkr, setNewRiderFloatPkr] = useState('');
  const [settleCountedPkr, setSettleCountedPkr] = useState<Record<string, string>>({});
  const [settleDisposition, setSettleDisposition] = useState<Record<string, 'RETURN' | 'CARRY'>>({});
  const [callerCustId, setCallerCustId] = useState(ctx.customers[0]?.id || '');
  const [callerZoneIdx, setCallerZoneIdx] = useState(0);
  const [tenantZones, setTenantZones] = useState<Array<{ label: string; feePaisa: number }>>([]);
  useEffect(() => {
    let active = true;
    fetch('/api/v1/pipeline/delivery/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { zones?: Array<{ zoneName?: string; feePaisa?: number; isActive?: boolean }> } | null) => {
        if (!active || !Array.isArray(data?.zones)) return;
        setTenantZones(
          data.zones
            .filter((z) => z.isActive !== false && z.zoneName)
            .map((z) => ({ label: String(z.zoneName), feePaisa: Number(z.feePaisa) || 0 }))
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const [addrQuery, setAddrQuery] = useState('');
  const [addrBusy, setAddrBusy] = useState(false);
  const [addrResults, setAddrResults] = useState<
    Array<{
      label: string;
      roadDistanceKm: number;
      etaMinutes: number;
      deliveryFeePaisa: number;
      feeTier: string;
    }>
  >([]);
  const [pickedCustomZone, setPickedCustomZone] = useState<{ label: string; feePaisa: number } | null>(null);
  const [callerLines, setCallerLines] = useState<{ itemId: string; qty: number }[]>([]);
  const [callerAddItemId, setCallerAddItemId] = useState(ctx.catalog[1]?.id || ctx.catalog[0]?.id || '');

  // Quick Mandi state (M-04)
  const [mandiIngId, setMandiIngId] = useState(ctx.ingredients[2]?.id || ctx.ingredients[0]?.id || '');
  const [mandiQty, setMandiQty] = useState('');
  const [mandiRatePkr, setMandiRatePkr] = useState('');
  const [mandiSupplier, setMandiSupplier] = useState('');
  const [mandiWarehouseId, setMandiWarehouseId] = useState('');
  const [mandiWarehouses, setMandiWarehouses] = useState<Array<{ id: string; name: string }>>([]);
  const [mandiPayment, setMandiPayment] = useState<'TILL' | 'SAFE' | 'BANK' | 'CREDIT'>('TILL');
  useEffect(() => { fetch('/api/v1/warehouses').then((r) => r.ok ? r.json() : null).then((d) => { if (d?.warehouses) { setMandiWarehouses(d.warehouses); setMandiWarehouseId((prev) => prev || d.warehouses[0]?.id || ''); } }).catch(() => undefined); }, []);
  const mandiCashPkr = String(Math.round((Number(mandiQty) || 0) * (Number(mandiRatePkr) || 0)));
  const setMandiCashPkr = (_v: string) => undefined;
  const [grnScannerOpen, setGrnScannerOpen] = useState(false);
  const [newRawName, setNewRawName] = useState('');
  const [newRawUnit, setNewRawUnit] = useState<'kg' | 'ltr' | 'pcs'>('kg');
  const [newRawCategory, setNewRawCategory] = useState('');
  const [newRawRatePkr, setNewRawRatePkr] = useState('');
  const [newRawReorder, setNewRawReorder] = useState('');

  // Wastage / Staff Meal state (M-04)
  const [wasteType, setWasteType] = useState<'WASTAGE' | 'STAFF_MEAL'>('WASTAGE');
  const [wasteIngId, setWasteIngId] = useState(ctx.ingredients[0]?.id || '');
  const [wasteQty, setWasteQty] = useState('');
  const [wasteReason, setWasteReason] = useState('Burnt on Grill');
  const [wastePin, setWastePin] = useState('');

  // Udhaar Collection, New Customer & Gift Cards state
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustAddress, setNewCustAddress] = useState('');
  const [newCustLimitPkr, setNewCustLimitPkr] = useState('15000');
  const [collectCustId, setCollectCustId] = useState('');
  const [collectPkr, setCollectPkr] = useState('');
  const [collectMethod, setCollectMethod] = useState<'CASH' | 'JAZZCASH' | 'RAAST'>('CASH');
  const [gcRecipient, setGcRecipient] = useState('');
  const [gcAmountPkr, setGcAmountPkr] = useState('2000');
  const [gcMethod, setGcMethod] = useState<'CASH' | 'CARD' | 'RAAST'>('CASH');
  const [statementCorp, setStatementCorp] = useState<CorporateAccount | null>(null);
  const corpSheetRef = useRef<HTMLDivElement>(null);
  const [corpEmpDraft, setCorpEmpDraft] = useState<Record<string, { name: string; department: string; capPkr: string }>>({});

  // Mandi & Inventory Tab + Physical Stock Count + Mandi Impact state (M-04)
  const [invTab, setInvTab] = useState<'STOCK' | 'MANDI' | 'MARGIN' | 'AUDIT' | 'LOGS' | 'BUYER' | 'CONTACTS'>(
    initialInvTab || (invScope === 'WAREHOUSE' ? 'STOCK' : invScope === 'BUYER' ? 'BUYER' : invScope === 'CONTACTS' ? 'CONTACTS' : 'MARGIN')
  );
  useEffect(() => { if (initialInvTab) setInvTab(initialInvTab); }, [initialInvTab]);
  const [lastMandiImpact, setLastMandiImpact] = useState<{
    ingredientName: string;
    oldAvgCostPaisa: number;
    newAvgCostPaisa: number;
    affectedCount: number;
    topDishSummary: string;
  } | null>(null);
  const [auditCounts, setAuditCounts] = useState<Record<string, string>>({});
  const [auditPin, setAuditPin] = useState('');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  if (mode === 'DELIVERY') {
    const deliveryOrders = ctx.orders.filter((o) => o.channel === 'DELIVERY' && o.status !== 'VOIDED');
    const unassigned = deliveryOrders.filter((o) => !o.riderId);

    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900">In-House Delivery Dispatch &amp; Rider COD Settlement</h2>
              <p className="text-sm text-slate-500">
                Live Leaflet dispatch map, free OSRM road routing, Rider handheld progression, and shift COD reconciliation
              </p>
            </div>
            <div className="flex p-1 bg-slate-200/80 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => setDeliverySubTab('DISPATCH')}
                className={`px-3.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                  deliverySubTab === 'DISPATCH'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Dispatch &amp; Live Map
              </button>
              <button
                type="button"
                onClick={() => setDeliverySubTab('ROUTES')}
                className={`px-3.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                  deliverySubTab === 'ROUTES'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Delivery Routes / Zones
              </button>
              <button
                type="button"
                onClick={() => setDeliverySubTab('RIDER_MOBILE')}
                className={`px-3.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                  deliverySubTab === 'RIDER_MOBILE'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Rider Mobile View
              </button>
            </div>
          </div>

          {deliverySubTab === 'RIDER_MOBILE' ? (
            <RiderHandheldView ctx={ctx} onRefresh={onRefresh} onNotify={notify} />
          ) : deliverySubTab === 'ROUTES' ? (
            <DeliveryRoutesZones onNotify={notify} />
          ) : (
            <>
              <DeliveryDispatchMap ctx={ctx} onRefresh={onRefresh} onNotify={notify} />

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <PhoneCall className="w-5 h-5 text-emerald-700 shrink-0" />
                <div>
                  <p className="text-sm font-bold text-slate-900">Call-Center Caller-ID Intake &amp; Radius Zone Fee Calculator</p>
                  <p className="text-xs text-slate-500">Pick caller phone, calculate delivery radius fee, build items or repeat last order (auto-depletes packaging)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const lastOrd = ctx.orders.find((o) => o.customerId === callerCustId && o.items.length > 0);
                  if (lastOrd) {
                    setCallerLines(lastOrd.items.map((it) => ({ itemId: it.itemId, qty: it.qty })));
                    notify(`Loaded repeat order ${lastOrd.orderNumber} (${lastOrd.items.length} items)`);
                  } else {
                    notify('No previous order found for this caller — edit lines below');
                  }
                }}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
              >
                Repeat Caller Last Order
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <select
                value={callerCustId}
                onChange={(e) => setCallerCustId(e.target.value)}
                className="h-10 px-3 border border-slate-300 rounded-lg text-xs font-medium"
              >
                {ctx.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.phone} · {c.name} ({c.address})
                  </option>
                ))}
              </select>

              <select
                value={callerZoneIdx}
                onChange={(e) => {
                  setCallerZoneIdx(Number(e.target.value));
                  setPickedCustomZone(null);
                }}
                className="h-10 px-3 border border-slate-300 rounded-lg text-xs font-semibold"
              >
                {tenantZones.length === 0 && <option value={0}>No delivery zones configured — fee Rs 0</option>}
                {tenantZones.map((z, idx) => (
                  <option key={z.label} value={idx}>
                    {z.label} — Fee {z.feePaisa === 0 ? 'FREE' : formatPKR(z.feePaisa)}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2">
                <select
                  value={callerAddItemId}
                  onChange={(e) => setCallerAddItemId(e.target.value)}
                  className="flex-1 h-10 px-2.5 border border-slate-300 rounded-lg text-xs"
                >
                  {ctx.catalog.filter((c) => !c.soldOut86).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({formatPKR(c.pricePaisa)})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (!callerAddItemId) return;
                    setCallerLines((prev) => {
                      const ex = prev.find((p) => p.itemId === callerAddItemId);
                      if (ex) return prev.map((p) => (p.itemId === callerAddItemId ? { ...p, qty: p.qty + 1 } : p));
                      return [...prev, { itemId: callerAddItemId, qty: 1 }];
                    });
                  }}
                  className="h-10 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  + Add
                </button>
              </div>
            </div>

            {tenantZones.length === 0 && (
              <p className="text-xs text-amber-700">
                No delivery zones configured for this branch yet — delivery fee is Rs 0. Add routes in the Delivery Routes / Zones tab above.
              </p>
            )}

            {/* Zero-Quota Road Distance & Auto Delivery Fee Estimator */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
                <input
                  type="text"
                  value={addrQuery}
                  onChange={(e) => setAddrQuery(e.target.value)}
                  placeholder="Lookup customer area for an approximate distance and fee estimate..."
                  className="flex-1 min-w-[200px] h-9 px-3 bg-white border border-slate-200 rounded-md text-xs"
                />
                <button
                  type="button"
                  disabled={addrBusy}
                  onClick={async () => {
                    setAddrBusy(true);
                    try {
                      const res = await fetch(`/api/v1/open-apis/address-search?q=${encodeURIComponent(addrQuery.trim())}`);
                      if (res.ok) {
                        const env = await res.json();
                        setAddrResults(Array.isArray(env.data) ? env.data : []);
                      }
                    } finally {
                      setAddrBusy(false);
                    }
                  }}
                  className="h-9 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50"
                >
                  {addrBusy ? 'Calculating...' : 'Estimate Distance & Fee'}
                </button>
              </div>
              {pickedCustomZone && (
                <p className="text-xs font-semibold text-emerald-800 font-mono-tabular">
                  Selected Area: {pickedCustomZone.label} · Estimated Fee (verify before confirming): {pickedCustomZone.feePaisa === 0 ? 'Rs 0 (no fee estimated)' : formatPKR(pickedCustomZone.feePaisa)}
                </p>
              )}
              {addrResults.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                  {addrResults.slice(0, 3).map((r) => (
                    <button
                      key={r.label}
                      type="button"
                      onClick={() => {
                        setPickedCustomZone({
                          label: `${r.label} · ${r.roadDistanceKm} km`,
                          feePaisa: r.deliveryFeePaisa,
                        });
                        notify(`Estimate applied for ${r.label} (${r.roadDistanceKm} km approx.) — verify the fee before confirming`);
                      }}
                      className="text-left rounded-md border border-slate-200 bg-white hover:border-emerald-500 px-3 py-2 text-xs cursor-pointer"
                    >
                      <div className="font-bold text-slate-900 truncate">{r.label}</div>
                      <div className="text-[11px] text-slate-600 font-mono-tabular mt-0.5">
                        {r.roadDistanceKm} km · ETA {r.etaMinutes}m ·{' '}
                        <span className="font-bold text-emerald-700">
                          {r.roadDistanceKm > 0 ? (r.deliveryFeePaisa === 0 ? 'FREE' : formatPKR(r.deliveryFeePaisa)) : 'Fee not estimated'}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                {callerLines.map((ln) => {
                  const cat = ctx.catalog.find((c) => c.id === ln.itemId);
                  return (
                    <span
                      key={ln.itemId}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 text-slate-800 rounded-md text-xs font-medium"
                    >
                      <span>{ln.qty}× {cat?.name || ln.itemId}</span>
                      <button
                        type="button"
                        onClick={() => setCallerLines((prev) => prev.filter((p) => p.itemId !== ln.itemId))}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={async () => {
                  const z = pickedCustomZone || tenantZones[callerZoneIdx] || { label: '', feePaisa: 0 };
                  const res = await fetch('/api/v1/delivery/call-intake', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      customerId: callerCustId,
                      zoneLabel: z.label || 'Delivery area not entered',
                      feePaisa: z.feePaisa,
                      items: callerLines,
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) return notify(data.message);
                  onRefresh(data);
                  notify('Call-Center COD Delivery order fired to Kitchen (HOLD_FOR_RIDER)');
                }}
                className="h-10 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Create COD Delivery Order
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left: Unassigned Delivery Orders */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">Unassigned &amp; Active Delivery Orders</h3>
                {unassigned.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch('/api/v1/delivery/auto-assign-all', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({}),
                      });
                      const data = await res.json();
                      if (!res.ok) return notify(data.message || 'Auto-assign failed');
                      if (data.context) onRefresh(data.context);
                      notify(`⚡ Auto-assigned ${data.assignedCount} delivery order(s) to best available riders!`);
                    }}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    ⚡ Auto-Assign All ({unassigned.length})
                  </button>
                )}
              </div>
              {deliveryOrders.length === 0 ? (
                <p className="text-sm text-slate-500">No delivery orders in Shift #{ctx.shift?.shiftNumber}.</p>
              ) : (
                <div className="space-y-3">
                  {deliveryOrders.map((ord) => {
                    const assignedRider = ctx.riders.find((r) => r.id === ord.riderId);
                    const pickedRider = selectedRiderByOrder[ord.id] || ctx.riders[0]?.id || '';
                    return (
                      <div key={ord.id} className="p-4 border border-slate-200 rounded-lg space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono-tabular font-bold text-slate-900">
                            {ord.orderNumber} · {ord.customerName || 'Delivery Guest'}
                          </span>
                          <span className="text-sm font-bold font-mono-tabular text-emerald-700">
                            COD {formatPKR(ord.totalPaisa)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5" />
                          <span>{ord.deliveryZone || 'Delivery area not entered'} · Fee {formatPKR(ord.deliveryFeePaisa)}</span>
                        </p>

                        {assignedRider ? (
                          <div className="px-3 py-2 bg-blue-50 text-blue-800 text-xs font-semibold rounded-md">
                            Dispatched to {assignedRider.name} · WhatsApp Map Pin Sent ✓
                          </div>
                        ) : (
                          <div className="flex gap-2 pt-1">
                            <select
                              value={pickedRider}
                              onChange={(e) => setSelectedRiderByOrder((p) => ({ ...p, [ord.id]: e.target.value }))}
                              className="flex-1 h-10 px-2.5 border border-slate-200 rounded-lg text-xs"
                            >
                              {ctx.riders.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.name} ({r.status})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await fetch('/api/v1/delivery/assign', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ orderId: ord.id, riderId: pickedRider }),
                                });
                                if (res.ok) {
                                  onRefresh(await res.json());
                                  notify(`Dispatched ${ord.orderNumber} + sent Google Maps pin via Sendqon`);
                                }
                              }}
                              className="px-4 h-10 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                            >
                              Assign & Dispatch
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await fetch('/api/v1/delivery/auto-assign', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ orderId: ord.id }),
                                });
                                const data = await res.json();
                                if (!res.ok) return notify(data.message || 'No available rider');
                                if (data.context) onRefresh(data.context);
                                notify(`⚡ Auto-assigned ${ord.orderNumber} to ${data.assignment?.riderName} (${data.reason})`);
                              }}
                              className="px-3 h-10 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                              title="Auto-assign best available rider"
                            >
                              ⚡ Auto
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="text-xs text-slate-400">
                Pending dispatch: {unassigned.length} · Assigning releases KDS HOLD_FOR_RIDER tickets automatically.
              </p>
            </div>

            {/* Right: Active Riders Board & Cash Float Settlement */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">Active Riders &amp; Shift COD Settlement</h3>
                <button
                  type="button"
                  onClick={() => setShowAddRider((v) => !v)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Rider
                </button>
              </div>
              {showAddRider && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={newRiderName}
                      onChange={(e) => setNewRiderName(e.target.value)}
                      placeholder="Rider Full Name"
                      className="h-9 px-2.5 bg-white border border-slate-300 rounded-md"
                    />
                    <input
                      value={newRiderPhone}
                      onChange={(e) => setNewRiderPhone(e.target.value)}
                      placeholder="Phone (0300-...)"
                      className="h-9 px-2.5 bg-white border border-slate-300 rounded-md"
                    />
                    <input
                      value={newRiderPlate}
                      onChange={(e) => setNewRiderPlate(e.target.value)}
                      placeholder="Bike Plate (e.g. LHR-9921)"
                      className="h-9 px-2.5 bg-white border border-slate-300 rounded-md"
                    />
                    <input
                      value={newRiderZone}
                      onChange={(e) => setNewRiderZone(e.target.value)}
                      placeholder="Home Zone"
                      className="h-9 px-2.5 bg-white border border-slate-300 rounded-md"
                    />
                    <input
                      value={newRiderFloatPkr}
                      onChange={(e) => setNewRiderFloatPkr(e.target.value)}
                      placeholder="Opening Float (Rs, optional)"
                      inputMode="numeric"
                      className="h-9 px-2.5 bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddRider(false)}
                      className="px-3 py-1.5 text-slate-600 hover:bg-slate-200 rounded-md cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!newRiderName.trim() || !newRiderPhone.trim()) return notify('Enter rider name and phone');
                        const res = await fetch('/api/v1/delivery/riders', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            name: newRiderName.trim(),
                            phone: newRiderPhone.trim(),
                            bikePlate: newRiderPlate.trim() || undefined,
                            zone: newRiderZone.trim() || undefined,
                            openingFloatPkr: Number(newRiderFloatPkr) || 0,
                          }),
                        });
                        const data = await res.json();
                        if (!res.ok) return notify(data.message || 'Could not add rider');
                        if (data.context) onRefresh(data.context);
                        setNewRiderName('');
                        setNewRiderPhone('');
                        setNewRiderPlate('');
                        setNewRiderFloatPkr('');
                        setShowAddRider(false);
                        notify(`Added rider ${data.rider?.name}!`);
                      }}
                      className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-md cursor-pointer"
                    >
                      Save Rider
                    </button>
                  </div>
                </div>
              )}
              <div className="space-y-3">
                {ctx.riders.map((rider) => {
                  const expectedTotal = rider.openingFloatPaisa + rider.codCollectedPaisa;
                  return (
                    <div key={rider.id} className="p-4 border border-slate-200 rounded-lg space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Bike className="w-4 h-4 text-slate-600" />
                          <span className="font-semibold text-slate-900">{rider.name}</span>
                          <span className="text-xs text-slate-500">{rider.phone}</span>
                        </div>
                        <span
                          className={`text-xs font-semibold ${
                            rider.status === 'ON_DELIVERY' ? 'text-blue-700' : 'text-emerald-700'
                          }`}
                        >
                          {rider.status}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 p-2.5 rounded-md font-mono-tabular">
                        <div>
                          <span className="text-slate-500 block">Float</span>
                          <span className="font-semibold text-slate-900">{formatPKR(rider.openingFloatPaisa)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">COD Held</span>
                          <span className="font-semibold text-amber-700">{formatPKR(rider.codCollectedPaisa)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Expected Cash</span>
                          <span className="font-bold text-slate-900">{formatPKR(expectedTotal)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <select
                          value={settleDisposition[rider.id] || 'RETURN'}
                          onChange={(e) =>
                            setSettleDisposition((prev) => ({
                              ...prev,
                              [rider.id]: e.target.value as 'RETURN' | 'CARRY',
                            }))
                          }
                          className="h-9 px-2 bg-white border border-slate-300 rounded-md text-xs"
                          aria-label="Float disposition"
                        >
                          <option value="RETURN">Return float</option>
                          <option value="CARRY">Carry float</option>
                        </select>
                        <input
                          value={settleCountedPkr[rider.id] ?? ''}
                          onChange={(e) =>
                            setSettleCountedPkr((prev) => ({ ...prev, [rider.id]: e.target.value }))
                          }
                          placeholder={`Counted Rs (expected ${Math.round(
                            ((settleDisposition[rider.id] || 'RETURN') === 'RETURN'
                              ? expectedTotal
                              : rider.codCollectedPaisa) / 100
                          )})`}
                          inputMode="numeric"
                          className="h-9 w-44 px-2.5 bg-white border border-slate-300 rounded-md text-xs"
                        />
                        <button
                          type="button"
                          disabled={expectedTotal === 0 && rider.assignedOrderIds.length === 0}
                          onClick={async () => {
                            const disposition = settleDisposition[rider.id] || 'RETURN';
                            const expected =
                              disposition === 'RETURN' ? expectedTotal : rider.codCollectedPaisa;
                            const countedRaw = (settleCountedPkr[rider.id] ?? '').trim();
                            const countedPaisa =
                              countedRaw === '' ? expected : Math.round(Number(countedRaw) * 100);
                            let varianceReason: string | undefined;
                            if (countedPaisa !== expected) {
                              varianceReason =
                                window.prompt(
                                  `Counted cash differs from expected by Rs ${Math.round(
                                    Math.abs(countedPaisa - expected) / 100
                                  )}. Enter the variance reason:`
                                ) || undefined;
                              if (!varianceReason) return notify('Variance reason is required to settle');
                            }
                            const doSettle = async (forceSettle: boolean) => {
                              const res = await fetch('/api/v1/delivery/settle-rider', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  riderId: rider.id,
                                  countedCashPaisa: countedPaisa,
                                  floatDisposition: disposition,
                                  varianceReason,
                                  forceSettle,
                                }),
                              });
                              const data = await res.json().catch(() => ({}));
                              return { res, data };
                            };
                            let { res, data } = await doSettle(false);
                            if (!res.ok && data.error === 'RIDER_ORDERS_PENDING') {
                              const ok = window.confirm(
                                `${data.message}\n\nForce-settle these orders as paid?`
                              );
                              if (!ok) return notify(data.message);
                              if (!varianceReason) {
                                varianceReason =
                                  window.prompt('Enter the force-settle reason:') || undefined;
                                if (!varianceReason) return notify('Force-settle reason is required');
                              }
                              ({ res, data } = await doSettle(true));
                            }
                            if (!res.ok) return notify(data.message || 'Could not settle rider');
                            onRefresh(data);
                            setSettleCountedPkr((prev) => ({ ...prev, [rider.id]: '' }));
                            notify(`Settled Rider ${rider.name} cash to Till & Ledger`);
                          }}
                          className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          Settle Rider Cash
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
            </>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'INVENTORY') {
    const selectedMandiIng = ctx.ingredients.find((i) => i.id === mandiIngId) ?? ctx.ingredients[0];
    const parsedMandiQty = Number(mandiQty) || 0;
    const parsedMandiCashPaisa = Math.round((Number(mandiCashPkr) || 0) * 100);
    const previewSpotRatePaisa =
      parsedMandiQty > 0 && parsedMandiCashPaisa > 0 ? Math.round(parsedMandiCashPaisa / parsedMandiQty) : 0;
    const previewNextAvgPaisa =
      selectedMandiIng && parsedMandiQty > 0 && parsedMandiCashPaisa > 0
        ? Math.round(
            (selectedMandiIng.stockQty * selectedMandiIng.avgCostPaisa + parsedMandiCashPaisa) /
              (selectedMandiIng.stockQty + parsedMandiQty)
          )
        : selectedMandiIng?.avgCostPaisa ?? 0;

    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
            {toast}
          </div>
        )}
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                {invScope === 'WAREHOUSE'
                  ? 'Warehouse & Inventory'
                  : invScope === 'BUYER'
                    ? 'Buyer Centre (Suppliers)'
                    : invScope === 'CONTACTS'
                      ? 'Contacts'
                      : 'Warehouse & Inventory'}
              </h2>
              <p className="text-sm text-slate-500">
                {invScope === 'WAREHOUSE'
                  ? 'Stock, wastage, stock count and inventory movements'
                  : invScope === 'BUYER'
                    ? 'Suppliers, Mandi purchasing, purchase orders and payments'
                    : 'Customers and suppliers'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {(invScope === 'WAREHOUSE'
                ? [
                    { id: 'STOCK' as const, label: 'Stock & Wastage' },
                    { id: 'AUDIT' as const, label: 'Stock Count & Variance' },
                    { id: 'LOGS' as const, label: 'Movement Audit Log' },
                  ]
                : invScope === 'BUYER'
                  ? [
                      { id: 'BUYER' as const, label: 'Buyer Centre (Suppliers)' },
                      { id: 'MANDI' as const, label: 'Mandi Purchase' },
                    ]
                  : invScope === 'CONTACTS'
                    ? [{ id: 'CONTACTS' as const, label: 'Contacts' }]
                    : [
                        { id: 'STOCK' as const, label: 'Stock & Wastage' },
                        { id: 'AUDIT' as const, label: 'Stock Count & Variance' },
                        { id: 'LOGS' as const, label: 'Movement Audit Log' },
                          ]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInvTab(t.id)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    invTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {invTab === 'BUYER' && <BuyerCentreView ctx={ctx} mode="BUYER" notify={notify} />}
          {invTab === 'CONTACTS' && <BuyerCentreView ctx={ctx} mode="CONTACTS" notify={notify} />}
          {invTab === 'MARGIN' && (
            <RecipeCostingCalculator ctx={ctx} onRefresh={onRefresh} notify={notify} />
          )}

          {invTab === 'LOGS' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h3 className="text-sm font-bold text-slate-900">Recent Inventory, Mandi & Wastage Movements</h3>
              </div>
              <div className="divide-y divide-slate-100">
                {ctx.stockLogs.map((log) => (
                  <div key={log.id} className="px-5 py-3.5 flex items-center justify-between gap-4 text-sm">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {log.ingredientName} · <span className="text-xs text-slate-500">{log.type}</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {log.reason || '—'}{log.authorizedBy ? ` · Authorized by ${log.authorizedBy}` : ''}
                      </p>
                    </div>
                    <div className="text-right font-mono-tabular">
                      <p className={`font-bold ${(log.qtyDelta ?? (log as { qty?: number }).qty ?? 0) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                        {(log.qtyDelta ?? (log as { qty?: number }).qty ?? 0) >= 0 ? '+' : ''}{log.qtyDelta ?? (log as { qty?: number }).qty ?? '—'} {log.unit || '—'}
                      </p>
                      <p className="text-xs text-slate-500">{log.costPaisa ? formatPKR(log.costPaisa) : '—'}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {invTab === 'AUDIT' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Physical Stock Count &amp; Variance Reconciliation</h3>
                  <p className="text-xs text-slate-500">
                    Enter actual shelf counts; system computes shrinkage/surplus and posts balanced double-entry variance journals
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    placeholder="Manager PIN"
                    value={auditPin}
                    onChange={(e) => setAuditPin(e.target.value)}
                    className="w-40 h-10 px-3 border border-slate-300 rounded-lg text-xs font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const counts = ctx.ingredients.map((ing) => ({
                        ingredientId: ing.id,
                        countedQty: auditCounts[ing.id] !== undefined && auditCounts[ing.id] !== '' ? Number(auditCounts[ing.id]) : ing.stockQty,
                      }));
                      const res = await fetch('/api/v1/inventory/stock-count', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ counts, managerPin: auditPin }),
                      });
                      const data = await res.json();
                      if (!res.ok) return notify(data.message || 'Failed to post stock count');
                      onRefresh(data.context);
                      setAuditPin('');
                      setAuditCounts({});
                      notify(`Reconciled ${data.adjustedCount} variance(s); balanced journal posted`);
                    }}
                    className="px-4 h-10 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Post Physical Count
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-5 py-3 font-semibold">Ingredient</th>
                      <th className="text-right px-5 py-3 font-semibold">System Stock</th>
                      <th className="text-right px-5 py-3 font-semibold">Physical Count</th>
                      <th className="text-right px-5 py-3 font-semibold">Variance Qty</th>
                      <th className="text-right px-5 py-3 font-semibold">Variance Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {ctx.ingredients.map((ing) => {
                      const raw = auditCounts[ing.id];
                      const counted = raw !== undefined && raw !== '' ? Number(raw) : ing.stockQty;
                      const diff = Number((counted - ing.stockQty).toFixed(2));
                      const diffVal = Math.round(diff * ing.avgCostPaisa);
                      return (
                        <tr key={ing.id}>
                          <td className="px-5 py-3 font-sans font-semibold text-slate-900">{ing.name}</td>
                          <td className="px-5 py-3 text-right text-slate-600">{ing.stockQty} {ing.unit}</td>
                          <td className="px-5 py-3 text-right">
                            <input
                              type="number"
                              step="0.1"
                              value={raw !== undefined ? raw : ing.stockQty}
                              onChange={(e) => setAuditCounts((p) => ({ ...p, [ing.id]: e.target.value }))}
                              className="w-24 h-9 px-2.5 border border-slate-300 rounded-md text-right text-sm"
                            />
                          </td>
                          <td className={`px-5 py-3 text-right font-bold ${diff === 0 ? 'text-slate-400' : diff < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                            {diff > 0 ? `+${diff}` : diff} {ing.unit}
                          </td>
                          <td className={`px-5 py-3 text-right font-bold ${diffVal === 0 ? 'text-slate-400' : diffVal < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                            {diffVal === 0 ? '—' : formatPKR(diffVal)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(invTab === 'STOCK' || invTab === 'MANDI') && (
            <>
              <div className="grid grid-cols-1 gap-6">
                {invTab === 'MANDI' && (
                <>
                {/* Add Raw Item master — stock starts at 0, purchase adds stock */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Plus className="w-5 h-5 text-emerald-700" />
                <h3 className="text-base font-bold text-slate-900">Add Raw Item</h3>
              </div>
              <p className="text-xs text-slate-500">Add the raw item first. Stock starts at 0 and increases only when you record a Mandi purchase or receipt below.</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Raw Item Name</label>
                  <input value={newRawName} onChange={(e) => setNewRawName(e.target.value)} placeholder="e.g. Chicken, Beef, Tomatoes" className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Unit</label>
                  <select value={newRawUnit} onChange={(e) => setNewRawUnit(e.target.value as 'kg' | 'ltr' | 'pcs')} className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm">
                    <option value="kg">kg</option>
                    <option value="ltr">ltr</option>
                    <option value="pcs">pcs</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
                  <input value={newRawCategory} onChange={(e) => setNewRawCategory(e.target.value)} placeholder="e.g. Meat, Vegetables, Dairy" className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Rate (PKR per unit)</label>
                  <input type="number" value={newRawRatePkr} onChange={(e) => setNewRawRatePkr(e.target.value)} className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Reorder Level</label>
                  <input type="number" value={newRawReorder} onChange={(e) => setNewRawReorder(e.target.value)} className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular" />
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/inventory/ingredients', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: newRawName, unit: newRawUnit, category: newRawCategory, ratePkr: Number(newRawRatePkr || 0), reorderLevel: Number(newRawReorder || 0) }),
                  });
                  const data = await res.json();
                  if (!res.ok) return notify(data.message);
                  onRefresh(data);
                  setNewRawName(''); setNewRawCategory(''); setNewRawRatePkr(''); setNewRawReorder('');
                  notify('Raw item added with 0 stock. Record a purchase to add stock.');
                }}
                className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Add Raw Item (0 Stock)
              </button>
              {ctx.ingredients.length === 0 && (
                <p className="text-xs text-slate-500">No raw items yet. Add your first raw item above.</p>
              )}
            </div>
                {/* Screen 14A: Quick Mandi Petty-Cash Purchase */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShoppingBasket className="w-5 h-5 text-emerald-700" />
                  <h3 className="text-base font-bold text-slate-900">Mandi Purchase</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setGrnScannerOpen(true)}
                  className="h-8 px-2.5 bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ScanBarcode className="w-3.5 h-3.5" />
                  <span>Scan Lot</span>
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Raw Ingredient</label>
                  <select
                    value={mandiIngId}
                    onChange={(e) => setMandiIngId(e.target.value)}
                    className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
                  >
                    {ctx.ingredients.map((ing) => (
                      <option key={ing.id} value={ing.id}>
                        {ing.name} (Stock: {ing.stockQty} {ing.unit})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Qty Purchased</label>
                  <input
                    type="number"
                    value={mandiQty}
                    onChange={(e) => setMandiQty(e.target.value)}
                    className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Rate (PKR per unit)</label>
                  <input
                    type="number"
                    value={mandiRatePkr}
                    onChange={(e) => setMandiRatePkr(e.target.value)}
                    className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
              </div>
              {selectedMandiIng && previewSpotRatePaisa > 0 && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2 text-xs font-mono-tabular">
                  <span className="font-sans text-slate-600">
                    Spot buy rate: <strong className="font-mono-tabular text-slate-900">{formatPKR(previewSpotRatePaisa)}/{selectedMandiIng.unit}</strong>
                  </span>
                  <span className="font-sans text-slate-600">
                    New moving avg:{' '}
                    <strong
                      className={`font-mono-tabular ${
                        previewNextAvgPaisa > selectedMandiIng.avgCostPaisa
                          ? 'text-amber-700'
                          : previewNextAvgPaisa < selectedMandiIng.avgCostPaisa
                          ? 'text-emerald-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {formatPKR(previewNextAvgPaisa)}/{selectedMandiIng.unit}
                    </strong>
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div><label className="block text-xs font-medium text-slate-600 mb-1">Supplier / Shop</label><input value={mandiSupplier} onChange={(e) => setMandiSupplier(e.target.value)} placeholder="Supplier name" className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm" /></div>
                <div><label className="block text-xs font-medium text-slate-600 mb-1">Receive in Warehouse</label><select value={mandiWarehouseId} onChange={(e) => setMandiWarehouseId(e.target.value)} className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm">{mandiWarehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
                <div><label className="block text-xs font-medium text-slate-600 mb-1">Paid From</label><select value={mandiPayment} onChange={(e) => setMandiPayment(e.target.value as typeof mandiPayment)} className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"><option value="TILL">Till Cash</option><option value="SAFE">Cash in Safe</option><option value="BANK">Bank</option><option value="CREDIT">Credit (Supplier Payable)</option></select></div>
              </div>
              <p className="text-xs text-slate-600">Total: <strong>Rs {Number(mandiCashPkr || 0).toLocaleString()}</strong> — stock, warehouse balance and ledger update together.</p>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/inventory/mandi-buy', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      ingredientId: mandiIngId,
                      qty: Number(mandiQty),
                      totalCostPaisa: Math.round(Number(mandiCashPkr) * 100), supplierName: mandiSupplier, warehouseId: mandiWarehouseId, paymentSource: mandiPayment,
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) return notify(data.message);
                  onRefresh(data);
                  const imp = data.mandiImpact;
                  if (imp) {
                    const topSummary = (imp.affectedDishes || [])
                      .slice(0, 2)
                      .map((d: { itemName: string; costDeltaPaisa: number }) =>
                        `${d.itemName} (${d.costDeltaPaisa >= 0 ? '+' : '-'}${formatPKR(Math.abs(d.costDeltaPaisa))})`
                      )
                      .join(' · ');
                    setLastMandiImpact({
                      ingredientName: imp.ingredientName,
                      oldAvgCostPaisa: imp.oldAvgCostPaisa,
                      newAvgCostPaisa: imp.newAvgCostPaisa,
                      affectedCount: (imp.affectedDishes || []).length,
                      topDishSummary: topSummary,
                    });
                    notify(
                      `Mandi Buy saved: Moving avg updated & ${(imp.affectedDishes || []).length} dish recipe(s) recalculated`
                    );
                  } else {
                    notify('Mandi Purchase saved: Stock updated + Till Pay-Out + Ledger posted');
                  }
                }}
                className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Save Mandi Purchase
              </button>
              {lastMandiImpact && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-emerald-950">
                    <p className="font-semibold">
                      {lastMandiImpact.ingredientName}: {formatPKR(lastMandiImpact.oldAvgCostPaisa)} →{' '}
                      {formatPKR(lastMandiImpact.newAvgCostPaisa)}
                    </p>
                    <p className="text-emerald-800">
                      Auto-updated {lastMandiImpact.affectedCount} dish recipe(s)
                      {lastMandiImpact.topDishSummary ? ` · ${lastMandiImpact.topDishSummary}` : ''}
                    </p>
                  </div>
                  {invScope !== 'BUYER' && (
                  <button
                    type="button"
                    onClick={() => setInvTab('MARGIN')}
                    className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Inspect Costing
                  </button>
                  )}
                </div>
              )}
              <div className="border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between"><h4 className="text-sm font-bold text-slate-900">Recent Mandi Purchases</h4>
                <button type="button" onClick={() => printElementInIsolation(document.getElementById('mandi-purchase-list'), { title: 'Mandi Purchases' })} className="text-xs font-semibold text-emerald-700">Print List</button></div>
                <div id="mandi-purchase-list" className="mt-2 space-y-1 text-xs">
                  {ctx.stockLogs.filter((l) => l.type === 'MANDI_PURCHASE').slice(0, 20).map((l) => (
                    <div key={l.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-50 py-1">
                      <span>{new Date(l.createdAt).toLocaleString()} · {l.ingredientName} {l.qtyDelta}{l.unit}</span>
                      <span>{formatPKR(l.costPaisa)} · {l.reason || ''}</span>
                    </div>
                  ))}
                  {ctx.stockLogs.filter((l) => l.type === 'MANDI_PURCHASE').length === 0 && <p className="text-slate-500">No mandi purchases recorded yet.</p>}
                </div>
              </div>
            </div>
                </>
                )}
                {invTab === 'STOCK' && (
            <>
            {/* Screen 14B: Wastage & Staff Meal Log */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-amber-600" />
                <h3 className="text-base font-bold text-slate-900">Wastage & Staff Meal Log (Manager PIN)</h3>
              </div>
              <div className="flex gap-2">
                {(['WASTAGE', 'STAFF_MEAL'] as const).map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => setWasteType(tp)}
                    className={`flex-1 py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                      wasteType === tp ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {tp === 'WASTAGE' ? 'Wastage / Spoilage' : 'Staff Meal'}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={wasteIngId}
                  onChange={(e) => setWasteIngId(e.target.value)}
                  className="col-span-2 h-11 px-3 border border-slate-300 rounded-lg text-sm"
                >
                  {ctx.ingredients.map((ing) => (
                    <option key={ing.id} value={ing.id}>{ing.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  placeholder="Qty"
                  value={wasteQty}
                  onChange={(e) => setWasteQty(e.target.value)}
                  className="h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
                {grnScannerOpen && (
                  <BarcodeScannerModal
                    mode="GRN"
                    ctx={ctx}
                    onClose={() => setGrnScannerOpen(false)}
                    onScan={(code, meta) => {
                      const match = ctx.ingredients.find(
                        (ing) =>
                          ing.id === code ||
                          code.toLowerCase().includes(ing.id.toLowerCase()) ||
                          ing.name.toLowerCase().includes(code.toLowerCase())
                      );
                      if (match) {
                        setMandiIngId(match.id);
                        setMandiCashPkr(String(Math.max(100, Math.round((match.avgCostPaisa * Number(mandiQty || 10)) / 100))));
                        notify(`Scanned supplier lot → Selected ${match.name}${meta?.label ? ` (${meta.label})` : ''}`);
                      } else {
                        notify(`Scanned code "${code}" — select matching raw ingredient manually.`);
                      }
                      setGrnScannerOpen(false);
                    }}
                  />
                )}
                <input
                  type="password"
                  placeholder="Manager PIN"
                  value={wastePin}
                  onChange={(e) => setWastePin(e.target.value)}
                  className="h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
                <select
                  value={wasteReason || 'Burnt / Overcooked'}
                  onChange={(e) => setWasteReason(e.target.value)}
                  className="col-span-2 h-11 px-3 border border-slate-300 rounded-lg text-sm bg-white font-semibold"
                >
                  <option value="Burnt / Overcooked">Burnt / Overcooked</option>
                  <option value="Expired / Spoiled">Expired / Spoiled</option>
                  <option value="Damaged in Transit">Damaged in Transit</option>
                  <option value="Staff Lunch / Meal">Staff Lunch / Meal</option>
                  <option value="Kitchen Spillage">Kitchen Spillage</option>
                  <option value="Prep Trim Loss">Prep Trim Loss</option>
                </select>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/inventory/wastage', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      type: wasteType,
                      ingredientId: wasteIngId,
                      qty: Number(wasteQty),
                      reason: wasteReason,
                      managerPin: wastePin,
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) return notify(data.message);
                  onRefresh(data);
                  setWastePin('');
                  notify('Approved & posted to separate expense account (COGS preserved)');
                }}
                className="w-full min-h-[48px] bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Authorize & Post Adjustment
              </button>
            </div>
            </>
                )}
          </div>

          {invTab === 'STOCK' && (
          <>
          {/* Live Stock Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Package className="w-4 h-4 text-slate-500" />
                <span>Live Kitchen Inventory & Moving Average Cost</span>
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-5 py-3 font-semibold">Ingredient</th>
                    <th className="text-right px-5 py-3 font-semibold">On Hand</th>
                    <th className="text-right px-5 py-3 font-semibold">Reorder Level</th>
                    <th className="text-right px-5 py-3 font-semibold">Moving Avg Cost</th>
                    <th className="text-left px-5 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ctx.ingredients.map((ing) => {
                    const low = ing.stockQty <= ing.reorderLevel;
                    return (
                      <tr key={ing.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-medium text-slate-900">{ing.name}</td>
                        <td className="px-5 py-3 text-right font-mono-tabular font-semibold">
                          {ing.stockQty} {ing.unit}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-tabular text-slate-500">
                          {ing.reorderLevel} {ing.unit}
                        </td>
                        <td className="px-5 py-3 text-right font-mono-tabular text-slate-700">
                          {formatPKR(ing.avgCostPaisa)} / {ing.unit}
                        </td>
                        <td className="px-5 py-3">
                          {low ? (
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>STOCK_LOW</span>
                              </span>
                              {ctx.modules.some((m) => m.id === 'E-07' && m.active) && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await fetch('/api/v1/inventory/auto-po', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ ingredientId: ing.id }),
                                    });
                                    if (res.ok) {
                                      onRefresh(await res.json());
                                      notify(`E-07 WhatsApp PO dispatched for ${ing.name} — track rate & GRN in Enterprise Suite`);
                                    }
                                  }}
                                  className="px-2.5 py-1 bg-slate-900 text-white text-[11px] font-semibold rounded cursor-pointer"
                                >
                                  Send WhatsApp Auto-PO
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs font-semibold text-emerald-700">Nominal</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          </>
          )}
            </>
          )}
        </div>
      </div>
    );
  }

  // CUSTOMERS & CORPORATE KHATA (Core + M-07)
  const corpActive = ctx.modules.some((m) => m.id === 'M-07' && m.active);
  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-sm font-medium rounded-lg shadow-lg">
          {toast}
        </div>
      )}
      <div className="max-w-7xl mx-auto space-y-6">
        <LoyaltyAndOnlineOrderingHub ctx={ctx} />
        <CorporateB2BConsole ctx={ctx} onRefresh={onRefresh} onNotify={notify} />
        <div>
          <h2 className="text-xl font-bold text-slate-900">Customers, Udhaar Khata & Corporate Monthly Invoicing</h2>
          <p className="text-sm text-slate-500">
            Individual credit limits enforced at checkout + consolidated Corporate B2B statements
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Individual Udhaar Khata */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-700" />
              <span>Individual Customer Khata & Due Collection</span>
            </h3>

            <div className="space-y-3">
              {ctx.customers.map((c) => {
                const pct = Math.min(100, Math.round((c.currentDuePaisa / c.creditLimitPaisa) * 100));
                return (
                  <div key={c.id} className="p-3.5 border border-slate-200 rounded-lg space-y-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{c.name}</p>
                        <p className="text-xs text-slate-500">{c.phone} · Cashback Wallet: {formatPKR(c.loyaltyCashbackPaisa)}</p>
                      </div>
                      <div className="text-right font-mono-tabular">
                        <p className="text-sm font-bold text-amber-700">{formatPKR(c.currentDuePaisa)}</p>
                        <p className="text-[11px] text-slate-500">of {formatPKR(c.creditLimitPaisa)} limit</p>
                      </div>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div className={`h-full ${pct > 80 ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
              <p className="text-xs font-semibold text-slate-700">Standalone Due Collection</p>
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={collectCustId}
                  onChange={(e) => setCollectCustId(e.target.value)}
                  className="col-span-3 h-10 px-2.5 bg-white border border-slate-200 rounded-lg text-sm"
                >
                  <option value="">Choose customer...</option>
                  {ctx.customers.filter((c) => c.currentDuePaisa > 0).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Due: {formatPKR(c.currentDuePaisa)})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  placeholder="PKR Amount"
                  value={collectPkr}
                  onChange={(e) => setCollectPkr(e.target.value)}
                  className="col-span-2 h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm font-mono-tabular"
                />
                <select
                  value={collectMethod}
                  onChange={(e) => setCollectMethod(e.target.value as typeof collectMethod)}
                  className="h-10 px-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
                >
                  <option value="CASH">Cash</option>
                  <option value="JAZZCASH">JazzCash</option>
                  <option value="RAAST">Raast</option>
                </select>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/customers/collect-due', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      customerId: collectCustId,
                      amountPaisa: Math.round(Number(collectPkr) * 100),
                      method: collectMethod,
                    }),
                  });
                  if (res.ok) {
                    onRefresh(await res.json());
                    setCollectPkr('');
                    notify('Due collected & balanced ledger journal posted');
                  }
                }}
                className="w-full py-2.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Collect Due &amp; Post Receipt
              </button>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
              <p className="text-xs font-semibold text-slate-700">Register New Khata / Loyalty Customer</p>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Customer Name"
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  className="h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs"
                />
                <input
                  type="text"
                  placeholder="Phone (03xx-xxxxxxx)"
                  value={newCustPhone}
                  onChange={(e) => setNewCustPhone(e.target.value)}
                  className="h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs"
                />
                <input
                  type="text"
                  placeholder="Delivery Address"
                  value={newCustAddress}
                  onChange={(e) => setNewCustAddress(e.target.value)}
                  className="h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs"
                />
                <input
                  type="number"
                  placeholder="Credit Limit"
                  value={newCustLimitPkr}
                  onChange={(e) => setNewCustLimitPkr(e.target.value)}
                  className="h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-mono-tabular"
                />
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/customers/create', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      name: newCustName,
                      phone: newCustPhone,
                      address: newCustAddress,
                      creditLimitPaisa: Math.round(Number(newCustLimitPkr || 15000) * 100),
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) return notify(data.message || 'Customer details invalid');
                  onRefresh(data);
                  setNewCustName('');
                  setNewCustPhone('');
                  setNewCustAddress('');
                  notify('Registered new Khata & Loyalty customer');
                }}
                className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                + Add Khata Customer
              </button>
            </div>
          </div>

          {/* Screen 15: Corporate Khata & Monthly Statements (M-07) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-blue-600" />
              <span>Corporate Monthly Khata Accounts</span>
            </h3>
            {!corpActive ? (
              <p className="text-sm text-slate-500">This module is disabled. Enable it in Modules & Plugins.</p>
            ) : (
              <div className="space-y-4">
                {ctx.corporates.map((corp) => (
                  <div key={corp.id} className="p-4 border border-slate-200 rounded-xl space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-base font-bold text-slate-900">{corp.companyName}</p>
                        <p className="text-xs text-slate-500">
                          NTN: {corp.ntn} · WHT {corp.whtPercent}% · Last Billed: {corp.lastInvoiceMonth}
                        </p>
                      </div>
                      <div className="text-right font-mono-tabular">
                        <p className="text-base font-bold text-slate-900">{formatPKR(corp.unbilledBalancePaisa)}</p>
                        <p className="text-[11px] text-slate-500">Limit {formatPKR(corp.creditLimitPaisa)}</p>
                      </div>
                    </div>

                    <div className="border-t border-slate-100 pt-2.5 space-y-1">
                      <p className="text-xs font-semibold text-slate-500">Authorized Employees & Daily Meal Caps</p>
                      {corp.employees.map((emp) => (
                        <div key={emp.id} className="flex justify-between text-xs text-slate-700">
                          <span>{emp.name} ({emp.department})</span>
                          <span className="font-mono-tabular">
                            {formatPKR(emp.dailySpentPaisa || 0)} / {formatPKR(emp.dailyCapPaisa)} today
                          </span>
                        </div>
                      ))}
                      <div className="pt-2 flex flex-wrap gap-1.5">
                        <input
                          type="text"
                          placeholder="Employee Name"
                          value={corpEmpDraft[corp.id]?.name || ''}
                          onChange={(e) =>
                            setCorpEmpDraft((p) => ({
                              ...p,
                              [corp.id]: {
                                name: e.target.value,
                                department: p[corp.id]?.department || 'Engineering',
                                capPkr: p[corp.id]?.capPkr || '1500',
                              },
                            }))
                          }
                          className="flex-1 min-w-[120px] h-8 px-2 border border-slate-200 rounded text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Dept"
                          value={corpEmpDraft[corp.id]?.department ?? 'Engineering'}
                          onChange={(e) =>
                            setCorpEmpDraft((p) => ({
                              ...p,
                              [corp.id]: {
                                name: p[corp.id]?.name || '',
                                department: e.target.value,
                                capPkr: p[corp.id]?.capPkr || '1500',
                              },
                            }))
                          }
                          className="w-24 h-8 px-2 border border-slate-200 rounded text-xs"
                        />
                        <input
                          type="number"
                          placeholder="Cap"
                          value={corpEmpDraft[corp.id]?.capPkr ?? '1500'}
                          onChange={(e) =>
                            setCorpEmpDraft((p) => ({
                              ...p,
                              [corp.id]: {
                                name: p[corp.id]?.name || '',
                                department: p[corp.id]?.department || 'Engineering',
                                capPkr: e.target.value,
                              },
                            }))
                          }
                          className="w-20 h-8 px-2 border border-slate-200 rounded text-xs font-mono-tabular"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const draft = corpEmpDraft[corp.id];
                            if (!draft?.name?.trim()) return;
                            const res = await fetch('/api/v1/customers/corporate-employee', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                corporateId: corp.id,
                                name: draft.name,
                                department: draft.department,
                                dailyCapPaisa: Math.round(Number(draft.capPkr || 1500) * 100),
                              }),
                            });
                            const data = await res.json();
                            if (!res.ok) return notify(data.message || 'Could not add employee');
                            onRefresh(data);
                            setCorpEmpDraft((p) => ({ ...p, [corp.id]: { name: '', department: 'Engineering', capPkr: '1500' } }));
                            notify(`Added ${draft.name} to ${corp.companyName}`);
                          }}
                          className="px-2.5 h-8 bg-slate-900 text-white text-[11px] font-semibold rounded cursor-pointer"
                        >
                          + Employee
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setStatementCorp(corp)}
                        className="py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-900 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>WHT Statement</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch('/api/v1/customers/corporate-invoice', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ corporateId: corp.id }),
                          });
                          const data = await res.json();
                          if (res.ok) {
                            onRefresh(data.context);
                            notify(`Consolidated Monthly PDF Invoice dispatched for ${corp.companyName}`);
                          }
                        }}
                        className="py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Send Invoice</span>
                      </button>
                      <button
                        type="button"
                        disabled={corp.unbilledBalancePaisa <= 0}
                        onClick={async () => {
                          const res = await fetch('/api/v1/customers/corporate-settle', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ corporateId: corp.id }),
                          });
                          const data = await res.json();
                          if (!res.ok) return notify(data.message);
                          onRefresh(data);
                          notify(`Settled ${corp.companyName} invoice & posted WHT Tax Recoverable journal`);
                        }}
                        className="py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        Settle w/ WHT
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Gift Card Issuance & Active Balances Registry */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Gift className="w-4 h-4 text-emerald-700" />
              <span>Branded Gift Cards Issuance &amp; Liability Registry</span>
            </h3>
            <span className="text-xs text-slate-500 font-mono-tabular">
              Total Unredeemed Liability: {formatPKR(ctx.giftCards.reduce((s, g) => s + g.balancePaisa, 0))}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <p className="text-xs font-bold text-slate-700">Issue New Gift Card (Min Rs 500)</p>
              <input
                type="text"
                placeholder="Recipient Name (e.g. Tariq Mahmood)"
                value={gcRecipient}
                onChange={(e) => setGcRecipient(e.target.value)}
                className="w-full h-10 px-3 bg-white border border-slate-300 rounded-lg text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={500}
                  placeholder="PKR Amount"
                  value={gcAmountPkr}
                  onChange={(e) => setGcAmountPkr(e.target.value)}
                  className="h-10 px-3 bg-white border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
                <select
                  value={gcMethod}
                  onChange={(e) => setGcMethod(e.target.value as typeof gcMethod)}
                  className="h-10 px-2.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                >
                  <option value="CASH">Cash Paid</option>
                  <option value="CARD">Card Paid</option>
                  <option value="RAAST">Raast Paid</option>
                </select>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/gift-cards/issue', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      issuedTo: gcRecipient,
                      amountPaisa: Math.round(Number(gcAmountPkr) * 100),
                      paymentMethod: gcMethod,
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) return notify(data.message || 'Could not issue gift card');
                  onRefresh(data.context);
                  setGcRecipient('');
                  notify(`Gift card issued. Code: ${data.issuedCode} · PIN: ${data.issuedPin} — share these with the recipient now; they are shown only once.`);
                }}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Issue Gift Card &amp; Post Liability
              </button>
            </div>

            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 h-fit">
              {ctx.giftCards.map((gc) => (
                <div key={gc.code} className="p-3.5 border border-slate-200 rounded-xl flex items-center justify-between">
                  <div>
                    <p className="font-mono-tabular text-sm font-bold text-slate-900">{gc.code}</p>
                    <p className="text-xs text-slate-500">Issued to {gc.issuedTo}</p>
                  </div>
                  <div className="text-right font-mono-tabular">
                    <p className="text-sm font-bold text-emerald-700">{formatPKR(gc.balancePaisa)}</p>
                    <p className="text-[10px] text-slate-400">Available</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Corporate Monthly Statement Modal */}
      {statementCorp && (() => {
        const whtPaisa = Math.round((statementCorp.unbilledBalancePaisa * statementCorp.whtPercent) / 100);
        const netPayablePaisa = Math.max(0, statementCorp.unbilledBalancePaisa - whtPaisa);
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <p className="text-xs font-semibold text-blue-700">Consolidated Corporate Statement</p>
                  <h3 className="text-lg font-bold text-slate-900">{statementCorp.companyName}</h3>
                </div>
                <button type="button" onClick={() => setStatementCorp(null)} className="p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <div>
                  <span className="text-slate-500 block">NTN Registration</span>
                  <span className="font-mono-tabular font-bold text-slate-900">{statementCorp.ntn}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Billing Cycle</span>
                  <span className="font-semibold text-slate-900">{statementCorp.lastInvoiceMonth}</span>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-sm">
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Gross Corporate Meal Charges</span>
                  <span className="font-mono-tabular font-semibold">{formatPKR(statementCorp.unbilledBalancePaisa)}</span>
                </div>
                <div className="px-4 py-2.5 flex justify-between text-amber-800">
                  <span>Withholding Tax Deducted ({statementCorp.whtPercent}% WHT)</span>
                  <span className="font-mono-tabular font-semibold">-{formatPKR(whtPaisa)}</span>
                </div>
                <div className="px-4 py-2.5 flex justify-between font-bold text-slate-900 bg-slate-50">
                  <span>Net Payable After WHT Certificate</span>
                  <span className="font-mono-tabular text-emerald-700">{formatPKR(netPayablePaisa)}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-600">Employee Daily Cap Utilization</p>
                {statementCorp.employees.map((emp) => (
                  <div key={emp.id} className="px-3 py-2 bg-slate-50 rounded-lg flex justify-between text-xs">
                    <span className="font-medium text-slate-800">{emp.name} ({emp.department})</span>
                    <span className="font-mono-tabular text-slate-700">
                      {formatPKR(emp.dailySpentPaisa || 0)} / {formatPKR(emp.dailyCapPaisa)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="no-print flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStatementCorp(null)}
                  className="px-4 py-2 border border-slate-200 rounded-lg text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => printElementInIsolation(corpSheetRef.current, { title: `Corporate Statement - ${statementCorp.companyName}`, pageSize: 'A4' })}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Print A4 PDF</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch('/api/v1/comms/sendqon', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        recipient: statementCorp.companyName,
                        template: 'CORPORATE_INVOICE',
                        summary: `Statement Gross ${formatPKR(statementCorp.unbilledBalancePaisa)} / Net ${formatPKR(netPayablePaisa)} after ${statementCorp.whtPercent}% WHT`,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                      notify(data.message || 'Enable the Sendqon plugin to dispatch the WhatsApp statement.');
                      return;
                    }
                    if (data.context) onRefresh(data.context);
                    setStatementCorp(null);
                    notify(`Dispatched ${statementCorp.companyName} WHT Statement via Sendqon WhatsApp ✓`);
                  }}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Dispatch via Sendqon (WA)</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
