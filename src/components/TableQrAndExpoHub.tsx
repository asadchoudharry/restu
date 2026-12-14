import React, { useEffect, useState } from 'react';
import {
  BellRing,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  QrCode,
  RefreshCw,
  Send,
  UtensilsCrossed,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface TableQrInfo {
  id: string;
  name: string;
  seats: number;
  status: string;
  qrToken: string;
  qrOrderPath: string;
}

interface TableQrOrder {
  id: string;
  orderCode: string;
  tableId: string;
  tableName: string;
  guestName: string;
  items: Array<{ menuItemId: string; name: string; qty: number; lineTotalPaisa: number }>;
  subtotalPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  status: string;
  expoChecklist: {
    itemsVerified: boolean;
    condimentsPacked: boolean;
    tamperSealApplied: boolean;
    handoverTarget?: string;
    handoverBy?: string;
    handoverDurationSec?: number;
  };
  createdAt: string;
}

interface WaiterCall {
  id: string;
  tableId: string;
  tableName: string;
  kind: string;
  note?: string;
  status: 'OPEN' | 'RESOLVED';
  resolvedBy?: string;
  createdAt: string;
}

interface FranchiseRollup {
  branchCount: number;
  totalConsolidatedSalesPaisa: number;
  totalConsolidatedOrders: number;
  openWaiterCalls: number;
  pendingExpoOrders: number;
  branches: Array<{
    branchId: string;
    branchName: string;
    city: string;
    ordersCount: number;
    grossSalesPaisa: number;
    royaltyRatePct: number;
    status: string;
    occupiedTables: number;
    totalTables: number;
    lowStockCount: number;
  }>;
}

export const TableQrAndExpoHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'EXPO' | 'TABLE_QR' | 'FRANCHISE'>('EXPO');
  const [tables, setTables] = useState<TableQrInfo[]>([]);
  const [qrOrders, setQrOrders] = useState<TableQrOrder[]>([]);
  const [waiterCalls, setWaiterCalls] = useState<WaiterCall[]>([]);
  const [franchise, setFranchise] = useState<FranchiseRollup | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [handoverTargetByOrder, setHandoverTargetByOrder] = useState<Record<string, 'WAITER' | 'RIDER' | 'GUEST_PICKUP'>>({});

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [boardRes, frRes] = await Promise.all([
        fetch('/api/v1/table-qr-expo/expo/board', { credentials: 'include' }),
        fetch('/api/v1/table-qr-expo/franchise/summary', { credentials: 'include' }),
      ]);
      const boardJson = await boardRes.json();
      if (!boardRes.ok) throw new Error(boardJson.message || 'Failed to load Expo board');
      setTables(boardJson.tables || []);
      setQrOrders(boardJson.qrOrders || []);
      setWaiterCalls(boardJson.waiterCalls || []);

      if (frRes.ok) {
        const frJson = await frRes.json();
        setFranchise(frJson.summary || null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load Table QR & Expo hub');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function testGuestQrOrder(tableId: string) {
    setError(null);
    setNotice(null);
    const firstItem = ctx.catalog.find((m) => !m.soldOut86);
    if (!firstItem) {
      setError('No active menu item available.');
      return;
    }
    const res = await fetch(`/api/v1/table-qr-expo/public/table/${encodeURIComponent(tableId)}/order`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: 'Table QR Guest',
        items: [{ menuItemId: firstItem.id, qty: 2 }],
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.message || 'QR order failed');
      return;
    }
    setNotice(`Guest QR Order ${json.order.orderCode} received for ${json.order.tableName} (${formatPKR(json.order.totalPaisa)}).`);
    setSubTab('EXPO');
    await loadAll();
  }

  async function testWaiterCall(tableId: string, kind: 'CALL_WAITER' | 'REQUEST_BILL') {
    const res = await fetch(`/api/v1/table-qr-expo/public/table/${encodeURIComponent(tableId)}/call-waiter`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, note: kind === 'REQUEST_BILL' ? 'Ready to settle bill' : 'Need assistance at table' }),
    });
    if (res.ok) {
      setNotice(`${kind === 'REQUEST_BILL' ? 'Bill Request' : 'Waiter Call'} raised for table.`);
      await loadAll();
    }
  }

  async function handleVerifyHandover(orderId: string) {
    const target = handoverTargetByOrder[orderId] || 'WAITER';
    const res = await fetch(`/api/v1/table-qr-expo/expo/orders/${encodeURIComponent(orderId)}/verify-handover`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        itemsVerified: true,
        condimentsPacked: true,
        tamperSealApplied: target === 'RIDER',
        handoverTarget: target,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.message || 'Handover failed');
      return;
    }
    setNotice(`Order ${json.order.orderCode} verified & handed over to ${target}.`);
    await loadAll();
  }

  async function resolveCall(callId: string) {
    const res = await fetch(`/api/v1/table-qr-expo/expo/waiter-calls/${encodeURIComponent(callId)}/resolve`, {
      method: 'POST',
      credentials: 'include',
    });
    if (res.ok) {
      setNotice('Guest call marked resolved.');
      await loadAll();
    }
  }

  const openCalls = waiterCalls.filter((c) => c.status === 'OPEN');
  const pendingOrders = qrOrders.filter((o) => o.status !== 'HANDED_OVER' && o.status !== 'CANCELLED');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Table QR Self-Ordering, Expo Handover & Multi-Branch Command</h2>
          <p className="text-xs text-slate-500">
            Contactless per-table QR ordering, live guest waiter/bill calls, Expo item verification & handover SLA, and franchise rollup.
          </p>
        </div>
        <button
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-xs text-slate-500">Pending Expo Handovers</div>
          <div className="mt-1 text-xl font-bold text-indigo-700">{pendingOrders.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-xs text-slate-500">Open Guest Waiter Calls</div>
          <div className="mt-1 text-xl font-bold text-amber-600">{openCalls.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-xs text-slate-500">Active QR Tables</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{tables.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-xs text-slate-500">Consolidated Sales ({franchise?.branchCount || 1} Branches)</div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            {formatPKR(franchise?.totalConsolidatedSalesPaisa || 0)}
          </div>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">{error}</div>
      )}

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'EXPO', label: `Expo Verification Board (${pendingOrders.length})`, icon: ClipboardCheck },
          { id: 'TABLE_QR', label: `Table QR & Guest Calls (${openCalls.length})`, icon: QrCode },
          { id: 'FRANCHISE', label: 'Multi-Branch Franchise Command', icon: Building2 },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${
                active ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: EXPO VERIFICATION & HANDOVER BOARD */}
      {subTab === 'EXPO' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <UtensilsCrossed className="h-4 w-4 text-indigo-600" /> Expo Order Verification & Handover Queue
            </h3>
            {qrOrders.length === 0 ? (
              <p className="text-xs text-slate-500">
                No Table QR orders yet. Switch to "Table QR & Guest Calls" and click "Test Guest QR Order" to verify live Expo handover.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto">
                {qrOrders.map((ord) => (
                  <div key={ord.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">
                        {ord.orderCode} · {ord.tableName} ({ord.guestName})
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          ord.status === 'HANDED_OVER'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {ord.status}
                      </span>
                    </div>
                    <div className="text-slate-600">
                      {ord.items.map((i) => `${i.qty}x ${i.name}`).join(', ')} — <strong>{formatPKR(ord.totalPaisa)}</strong>{' '}
                      (Tax: {formatPKR(ord.taxPaisa)})
                    </div>
                    {ord.status === 'HANDED_OVER' ? (
                      <div className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800">
                        Verified by <strong>{ord.expoChecklist.handoverBy}</strong> → {ord.expoChecklist.handoverTarget} (
                        {ord.expoChecklist.handoverDurationSec}s)
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <select
                          className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                          value={handoverTargetByOrder[ord.id] || 'WAITER'}
                          onChange={(e) =>
                            setHandoverTargetByOrder((prev) => ({
                              ...prev,
                              [ord.id]: e.target.value as 'WAITER' | 'RIDER' | 'GUEST_PICKUP',
                            }))
                          }
                        >
                          <option value="WAITER">Hand over to Waiter</option>
                          <option value="RIDER">Hand over to Delivery Rider</option>
                          <option value="GUEST_PICKUP">Direct Guest Pickup</option>
                        </select>
                        <button
                          onClick={() => void handleVerifyHandover(ord.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Verify Items & Hand Over
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <BellRing className="h-4 w-4 text-amber-600" /> Live Guest Waiter & Bill Requests
            </h3>
            {waiterCalls.length === 0 ? (
              <p className="text-xs text-slate-500">No active guest calls from table QR scans.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {waiterCalls.map((c) => (
                  <div key={c.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">
                        {c.tableName} — {c.kind.replace('_', ' ')}
                      </div>
                      <div className="text-[11px] text-slate-500">{c.note || 'Guest requested service'}</div>
                    </div>
                    {c.status === 'OPEN' ? (
                      <button
                        onClick={() => void resolveCall(c.id)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                      >
                        Resolve
                      </button>
                    ) : (
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                        Resolved by {c.resolvedBy}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: TABLE QR GENERATOR */}
      {subTab === 'TABLE_QR' && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tables.map((t) => {
            const fullUrl =
              typeof window !== 'undefined' ? `${window.location.origin}${t.qrOrderPath}` : t.qrOrderPath;
            return (
              <div key={t.id} className="rounded-2xl border border-slate-200 bg-white p-4 text-xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-slate-900">{t.name} ({t.seats} seats)</div>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    {t.status}
                  </span>
                </div>
                <div className="truncate rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                  {fullUrl}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(fullUrl);
                      setNotice(`Copied Table QR link for ${t.name}`);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="h-3 w-3" /> Copy QR URL
                  </button>
                  <button
                    onClick={() => void testGuestQrOrder(t.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 font-semibold text-white hover:bg-indigo-700"
                  >
                    <Send className="h-3 w-3" /> Test Guest QR Order
                  </button>
                  <button
                    onClick={() => void testWaiterCall(t.id, 'REQUEST_BILL')}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 font-semibold text-white hover:bg-amber-600"
                  >
                    <BellRing className="h-3 w-3" /> Bill Call
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 3: MULTI-BRANCH FRANCHISE COMMAND */}
      {subTab === 'FRANCHISE' && franchise && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Consolidated Multi-Branch & Franchise Rollup</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2">Branch</th>
                  <th className="py-2">City</th>
                  <th className="py-2">Orders</th>
                  <th className="py-2">Gross Sales</th>
                  <th className="py-2">Tables Occupied</th>
                  <th className="py-2">Low Stock Alerts</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {franchise.branches.map((b) => (
                  <tr key={b.branchId}>
                    <td className="py-2 font-semibold text-slate-900">{b.branchName}</td>
                    <td className="py-2 text-slate-600">{b.city}</td>
                    <td className="py-2 font-mono">{b.ordersCount}</td>
                    <td className="py-2 font-bold text-emerald-700">{formatPKR(b.grossSalesPaisa)}</td>
                    <td className="py-2">{b.totalTables > 0 ? `${b.occupiedTables}/${b.totalTables}` : '—'}</td>
                    <td className="py-2">{b.lowStockCount}</td>
                    <td className="py-2">
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                        {b.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
