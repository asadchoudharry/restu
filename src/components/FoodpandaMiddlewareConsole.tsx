import React, { useState } from 'react';
import { CheckCircle2, Clock, PauseCircle, PlayCircle, Send, Store, XCircle } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs';

interface Props {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onContextUpdated: (next: SystemContextPayload) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const FoodpandaMiddlewareConsole: React.FC<Props> = ({ apiFetch, onContextUpdated, onNotify }) => {
  const [chainCode, setChainCode] = useState('REKTRS_PK');
  const [remoteVendorId, setRemoteVendorId] = useState('FP-PK-LHR-0412');
  const [closedMinutes, setClosedMinutes] = useState('30');
  const [callbackUrl, setCallbackUrl] = useState('');
  const [remoteOrderId, setRemoteOrderId] = useState('POS-ORD-1001');
  const [rejectionReason, setRejectionReason] = useState<'TOO_BUSY' | 'ITEM_UNAVAILABLE' | 'CLOSED'>('TOO_BUSY');
  const [busy, setBusy] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<any>(null);

  const handleAvailability = async (state: 'OPEN' | 'CLOSED_UNTIL' | 'CLOSED_TODAY') => {
    setBusy(state);
    try {
      const res = await apiFetch('/api/v1/aggregators/foodpanda/reachability', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          availabilityState: state,
          closedMinutes: Number(closedMinutes) || 30,
          chainCode,
          remoteVendorId,
          reason: state === 'OPEN' ? undefined : 'Kitchen peak load pause',
        }),
      });
      const data = await res.json();
      if (data.context) onContextUpdated(data.context);
      onNotify(data.message || `Foodpanda availability: ${state}`, res.ok ? 'success' : 'info');
    } finally {
      setBusy(null);
    }
  };

  const handleOrderCallback = async (action: 'order_accepted' | 'order_prepared' | 'order_rejected') => {
    if (!callbackUrl.trim()) {
      onNotify('Enter the Delivery Hero dispatch callbackUrl first.', 'error');
      return;
    }
    setBusy(action);
    try {
      const res = await apiFetch('/api/v1/aggregators/foodpanda/order-callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          callbackUrl: callbackUrl.trim(),
          remoteOrderId: remoteOrderId.trim(),
          rejectionReason,
        }),
      });
      const data = await res.json();
      if (data.context) onContextUpdated(data.context);
      onNotify(data.message || `Callback ${action} dispatched.`, res.ok ? 'success' : 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleRunSponsorshipAudit = async () => {
    setBusy('audit');
    try {
      const samplePayload = {
        token: 'dh-tok-9912',
        code: 'FP-8841',
        expeditionType: 'delivery',
        price: { grandTotal: '2450.00' },
        discounts: [
          {
            name: 'PRO20',
            sponsorships: [
              { sponsor: 'PLATFORM', amount: '300.00' },
              { sponsor: 'VENDOR', amount: '150.00' },
            ],
          },
        ],
      };
      const res = await apiFetch('/api/v1/aggregators/foodpanda/sponsorship-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(samplePayload),
      });
      const data = await res.json();
      if (res.ok) {
        setAuditResult(data.parsed);
        onNotify('Parsed Delivery Hero expeditionType & PLATFORM/VENDOR sponsorship split.', 'success');
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-2xl border border-rose-200 bg-white shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-200 bg-[#D70F64] px-5 py-3.5 text-white">
        <div className="flex items-center gap-3">
          <Store className="h-5 w-5" />
          <div>
            <h3 className="text-sm font-bold">
              Foodpanda / Delivery Hero POS Middleware v2 Controls (P-08)
            </h3>
            <p className="text-[11px] text-rose-100">
              Live Vendor Reachability PUT · Order Accept / Prepared / Reject Callbacks · Sponsorships Reconciliation
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-2">
        {/* Vendor Reachability / Busy Mode */}
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
          <h4 className="text-xs font-bold text-slate-900">1-Click Store Reachability (PUT /availability)</h4>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <label className="block text-[11px] font-semibold text-slate-700">
              Chain Code
              <input
                value={chainCode}
                onChange={(e) => setChainCode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </label>
            <label className="block text-[11px] font-semibold text-slate-700">
              Remote Vendor ID
              <input
                value={remoteVendorId}
                onChange={(e) => setRemoteVendorId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </label>
            <label className="block text-[11px] font-semibold text-slate-700">
              Busy Pause (Mins)
              <input
                type="number"
                value={closedMinutes}
                onChange={(e) => setClosedMinutes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleAvailability('OPEN')}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <PlayCircle className="h-3.5 w-3.5" /> Set OPEN
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleAvailability('CLOSED_UNTIL')}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-600"
            >
              <Clock className="h-3.5 w-3.5" /> Pause {closedMinutes}m
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleAvailability('CLOSED_TODAY')}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
            >
              <PauseCircle className="h-3.5 w-3.5" /> Close Today
            </button>
          </div>
        </div>

        {/* Order Callbacks & Sponsorship Split */}
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <h4 className="text-xs font-bold text-slate-900">Dispatch CallbackUrls &amp; Sponsorships Split</h4>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="block text-[11px] font-semibold text-slate-700 sm:col-span-2">
              Delivery Hero Dispatch callbackUrl
              <input
                value={callbackUrl}
                onChange={(e) => setCallbackUrl(e.target.value)}
                placeholder="https://integration-middleware.as.restaurant-partners.com/v2/order/status/..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-[11px]"
              />
            </label>
            <label className="block text-[11px] font-semibold text-slate-700">
              POS Remote Order ID
              <input
                value={remoteOrderId}
                onChange={(e) => setRemoteOrderId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block text-[11px] font-semibold text-slate-700">
              Rejection Reason
              <select
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value as any)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="TOO_BUSY">TOO_BUSY</option>
                <option value="ITEM_UNAVAILABLE">ITEM_UNAVAILABLE</option>
                <option value="CLOSED">CLOSED</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleOrderCallback('order_accepted')}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Accept
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleOrderCallback('order_prepared')}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-bold text-white"
            >
              <Send className="h-3.5 w-3.5" /> Mark Prepared
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleOrderCallback('order_rejected')}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-bold text-white"
            >
              <XCircle className="h-3.5 w-3.5" /> Reject
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleRunSponsorshipAudit()}
              className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              Test Sponsorship Split
            </button>
          </div>
          {auditResult && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px]">
              <strong>{auditResult.orderCode}</strong> ({auditResult.expeditionType}) · Gross Rs{' '}
              {(auditResult.grossTotalPaisa / 100).toFixed(2)} · Platform Sponsored Rs{' '}
              {(auditResult.platformSponsoredDiscountPaisa / 100).toFixed(2)} · Vendor Sponsored Rs{' '}
              {(auditResult.vendorSponsoredDiscountPaisa / 100).toFixed(2)} ·{' '}
              <strong className="text-emerald-700">
                Net Restaurant Receivable Rs {(auditResult.netRestaurantSubtotalPaisa / 100).toFixed(2)}
              </strong>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
