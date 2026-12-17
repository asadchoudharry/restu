import React, { useMemo, useState } from 'react';
import {
  Bike,
  CheckCircle2,
  MapPin,
  Navigation,
  PackageCheck,
  Phone,
  Smartphone,
  Wallet,
} from 'lucide-react';
import type { Rider, SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface RiderHandheldViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  onNotify: (msg: string) => void;
}

export const RiderHandheldView: React.FC<RiderHandheldViewProps> = ({
  ctx,
  onRefresh,
  onNotify,
}) => {
  const [activeRiderId, setActiveRiderId] = useState<string>(ctx.riders[0]?.id || '');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  const rider: Rider | undefined =
    ctx.riders.find((r) => r.id === activeRiderId) || ctx.riders[0];

  const allDeliveryOrders = useMemo(
    () => ctx.orders.filter((o) => o.channel === 'DELIVERY' && o.status !== 'VOIDED'),
    [ctx.orders]
  );

  const myOrders = useMemo(
    () => (rider ? allDeliveryOrders.filter((o) => o.riderId === rider.id) : []),
    [allDeliveryOrders, rider]
  );

  const pushStage = async (
    orderId: string,
    stage: 'PICKED_UP' | 'ARRIVED' | 'DELIVERED'
  ) => {
    if (!rider) return;
    setBusyOrderId(orderId);

    // Only a real device location is sent. If permission is denied or GPS
    // times out, the stage still updates with no coordinates attached.
    const getCoords = (): Promise<[number, number] | null> =>
      new Promise((resolve) => {
        if (typeof navigator !== 'undefined' && navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (pos) => resolve([pos.coords.latitude, pos.coords.longitude]),
            () => resolve(null),
            { timeout: 3000 }
          );
        } else {
          resolve(null);
        }
      });

    try {
      const coords = await getCoords();
      const res = await fetch('/api/v1/delivery/rider-progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riderId: rider.id,
          orderId,
          stage,
          ...(coords ? { lat: coords[0], lng: coords[1] } : {}),
        }),
      });
      if (res.ok) {
        onRefresh(await res.json());
        onNotify(
          stage === 'DELIVERED'
            ? `Marked Delivered & COD Wallet updated for ${rider.name}`
            : `Updated rider stage to ${stage.replace('_', ' ')}`
        );
      }
    } finally {
      setBusyOrderId(null);
    }
  };

  if (!rider) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        No riders registered in this branch.
      </div>
    );
  }

  const expectedCash = rider.openingFloatPaisa + rider.codCollectedPaisa;

  return (
    <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-3xl shadow-sm overflow-hidden">
      {/* Rider Mobile Header */}
      <div className="bg-slate-900 text-white p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-emerald-400" />
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                Rider Handheld
              </p>
              <h3 className="text-base font-extrabold">{ctx.branchName}</h3>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-md bg-emerald-500/20 text-emerald-300 text-[11px] font-bold">
            {rider.deliveryStage || rider.status}
          </span>
        </div>

        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Signed-In Rider</label>
          <select
            value={rider.id}
            onChange={(e) => setActiveRiderId(e.target.value)}
            className="w-full h-11 px-3 rounded-xl bg-slate-800 border border-slate-700 text-sm font-semibold text-white"
          >
            {ctx.riders.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {r.phone} ({r.assignedOrderIds.length} drops)
              </option>
            ))}
          </select>
        </div>

        {/* COD Wallet Strip */}
        <div className="grid grid-cols-3 gap-2 pt-1 font-mono-tabular">
          <div className="p-2.5 rounded-xl bg-slate-800/90">
            <p className="text-[10px] text-slate-400">Float</p>
            <p className="text-xs font-bold text-white mt-0.5">
              {formatPKR(rider.openingFloatPaisa)}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/30">
            <p className="text-[10px] text-amber-300">COD Wallet</p>
            <p className="text-xs font-bold text-amber-200 mt-0.5">
              {formatPKR(rider.codCollectedPaisa)}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30">
            <p className="text-[10px] text-emerald-300 flex items-center gap-1">
              <Wallet className="w-3 h-3" /> Return
            </p>
            <p className="text-xs font-bold text-emerald-200 mt-0.5">
              {formatPKR(expectedCash)}
            </p>
          </div>
        </div>
      </div>

      {/* Assigned Drops List */}
      <div className="p-4 space-y-4 bg-[#F8FAFC] min-h-[380px]">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            My Assigned Drops ({myOrders.length})
          </p>
          {rider.lat && rider.lng && (
            <span className="text-[11px] font-mono-tabular text-slate-500">
              GPS {rider.lat.toFixed(4)}, {rider.lng.toFixed(4)}
            </span>
          )}
        </div>

        {myOrders.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-2">
            <Bike className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-800">No Active Drops Assigned</p>
            <p className="text-xs text-slate-500">
              Switch to Dispatch &amp; Live Map to assign a delivery order to {rider.name}.
            </p>
          </div>
        ) : (
          myOrders.map((ord) => {
            const customer = ctx.customers.find((c) => c.id === ord.customerId);
            const addressText = customer?.address || ord.deliveryZone || '';
            const osmDirectionsUrl = addressText
              ? `https://www.openstreetmap.org/search?query=${encodeURIComponent(addressText)}`
              : '';
            const isDelivered = !rider.assignedOrderIds.includes(ord.id) && rider.deliveryStage === 'DELIVERED';
            const busy = busyOrderId === ord.id;

            return (
              <div
                key={ord.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3.5 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-extrabold text-slate-900 font-mono-tabular">
                      {ord.orderNumber}
                    </p>
                    <p className="text-sm font-semibold text-slate-700">
                      {ord.customerName || customer?.name || 'Delivery Customer'}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-bold uppercase text-amber-700 block">
                      Collect COD
                    </span>
                    <span className="text-base font-black font-mono-tabular text-emerald-700">
                      {formatPKR(ord.totalPaisa)}
                    </span>
                  </div>
                </div>

                <div className="p-2.5 bg-slate-50 rounded-xl text-xs text-slate-600 space-y-1">
                  <p className="flex items-center gap-1.5 font-medium text-slate-800">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>{addressText || 'Delivery address not entered'}</span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Bag: {ord.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}
                  </p>
                </div>

                {/* Quick Call & OpenStreetMap Directions */}
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={`tel:${customer?.phone || rider.phone}`}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 flex items-center justify-center gap-1.5"
                  >
                    <Phone className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Call Customer</span>
                  </a>
                  {osmDirectionsUrl ? (
                    <a
                      href={osmDirectionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 flex items-center justify-center gap-1.5"
                    >
                      <Navigation className="w-3.5 h-3.5 text-blue-600" />
                      <span>Open Map</span>
                    </a>
                  ) : (
                    <span className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-400 flex items-center justify-center gap-1.5">
                      <Navigation className="w-3.5 h-3.5" />
                      <span>No Address</span>
                    </span>
                  )}
                </div>

                {/* 1-Tap Progression Controls */}
                {isDelivered ? (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center justify-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Delivered &amp; COD Recorded</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void pushStage(ord.id, 'PICKED_UP')}
                      className={`min-h-[46px] px-2 rounded-xl text-[11px] font-bold cursor-pointer transition-colors ${
                        rider.deliveryStage === 'PICKED_UP'
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                      }`}
                    >
                      1. Picked Up
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void pushStage(ord.id, 'ARRIVED')}
                      className={`min-h-[46px] px-2 rounded-xl text-[11px] font-bold cursor-pointer transition-colors ${
                        rider.deliveryStage === 'ARRIVED'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                      }`}
                    >
                      2. Arrived
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void pushStage(ord.id, 'DELIVERED')}
                      className="min-h-[46px] px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <PackageCheck className="w-3.5 h-3.5" />
                      <span>3. Delivered</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
