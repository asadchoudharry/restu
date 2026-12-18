import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Bike, Compass, MapPin } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface DeliveryDispatchMapProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  onNotify: (msg: string) => void;
}

/**
 * Honest dispatch map (Phase A trust fix).
 *
 * Only riders who have reported a real device location are plotted. Orders
 * have no stored coordinates yet, so no order pins, routes or ETAs are
 * invented from zone names. When a rider has never reported a location the
 * map area says so plainly instead of showing a fabricated position.
 */
export const DeliveryDispatchMap: React.FC<DeliveryDispatchMapProps> = ({ ctx }) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  const deliveryOrders = useMemo(
    () => ctx.orders.filter((o) => o.channel === 'DELIVERY' && o.status !== 'VOIDED'),
    [ctx.orders]
  );
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');

  const locatedRiders = useMemo(
    () =>
      ctx.riders.filter(
        (r) => typeof r.lat === 'number' && typeof r.lng === 'number' && r.lastLocationAt
      ),
    [ctx.riders]
  );

  const locationAgeLabel = (iso?: string): string => {
    if (!iso) return 'No location reported';
    const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (mins < 1) return 'Location just now';
    if (mins === 1) return 'Location 1 min ago';
    if (mins < 60) return `Location ${mins} min ago`;
    return `Location ${Math.round(mins / 60)} hr ago — may be stale`;
  };

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el) return;
    if (!mapRef.current) {
      // OpenStreetMap is free and open — no API key, nothing to set
      // in settings. The map ALWAYS renders (owner report 2026-12-18:
      // "map nahi aa raha" — previously the map only appeared after a
      // rider reported a location, so the screen looked broken).
      const first = locatedRiders[0];
      const map = L.map(el, {
        center: first ? [first.lat!, first.lng!] : [29.3956, 71.6836],
        zoom: first ? 13 : 12,
        zoomControl: true,
        attributionControl: true,
      });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
      window.setTimeout(() => map.invalidateSize(), 150);
    }
    const group = layerRef.current;
    if (!group) return;
    if (locatedRiders.length > 0 && mapRef.current) {
      mapRef.current.setView([locatedRiders[0].lat!, locatedRiders[0].lng!], Math.max(mapRef.current.getZoom(), 13));
    }
    group.clearLayers();
    locatedRiders.forEach((rider) => {
      const active = rider.status === 'ON_DELIVERY';
      const icon = L.divIcon({
        className: 'zillbill-rider-pin',
        html: `<div style="background:${active ? '#2563eb' : '#334155'};color:#fff;border:2px solid #fff;border-radius:8px;padding:3px 7px;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 3px 8px rgba(0,0,0,0.28);">${rider.name.split(' ')[0]}</div>`,
        iconSize: [80, 24],
        iconAnchor: [40, 12],
      });
      L.marker([rider.lat!, rider.lng!], { icon })
        .addTo(group)
        .bindPopup(
          `<strong>${rider.name}</strong> (${rider.status})<br/>Stage: ${
            rider.deliveryStage || 'Standby'
          }<br/>${locationAgeLabel(rider.lastLocationAt)}<br/>COD Held: ${formatPKR(rider.codCollectedPaisa)}`
        );
    });
  }, [locatedRiders]);

  useEffect(
    () => () => {
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
    },
    []
  );

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200">
        <div className="flex items-center gap-2.5">
          <Compass className="w-5 h-5 text-emerald-700" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">Delivery Dispatch Map</h3>
            <p className="text-xs text-slate-500">
              OpenStreetMap (free — no API key, nothing to set). Only riders who have reported a real device location appear as pins. Order
              addresses are listed as entered — no estimated pins or arrival times are shown.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-8 relative min-h-[380px] bg-slate-100">
          <div ref={mapContainerRef} className="w-full h-[400px] z-0" />
          {locatedRiders.length === 0 && (
            <div className="absolute left-3 bottom-3 z-[500] bg-white/95 border border-slate-200 rounded-lg px-3 py-2 shadow-sm max-w-xs">
              <p className="text-xs font-bold text-slate-800">No rider location reported yet</p>
              <p className="text-[11px] text-slate-500">
                Map is OpenStreetMap — free, no API key needed. Rider position appears here
                when the rider handheld reports location.
              </p>
            </div>
          )}
        </div>

        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-200 p-4 flex flex-col gap-4 bg-slate-50/50">
          <div className="space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Delivery Orders ({deliveryOrders.length})
            </p>
            {deliveryOrders.length === 0 ? (
              <p className="text-xs text-slate-500">No delivery orders yet.</p>
            ) : (
              <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1">
                {deliveryOrders.map((ord) => {
                  const selected = selectedOrderId === ord.id;
                  return (
                    <button
                      key={ord.id}
                      type="button"
                      onClick={() => setSelectedOrderId(ord.id)}
                      className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'bg-emerald-50 border-emerald-400 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span className="font-mono-tabular">{ord.orderNumber}</span>
                        <span className="font-mono-tabular text-emerald-700">
                          {formatPKR(ord.totalPaisa)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1 truncate">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {ord.deliveryZone || 'Delivery area not entered'}
                        </span>
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-200">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Riders</p>
            <div className="space-y-2">
              {ctx.riders.map((rider) => (
                <div
                  key={rider.id}
                  className="p-2.5 bg-white border border-slate-200 rounded-lg text-xs"
                >
                  <p className="font-bold text-slate-900 flex items-center gap-1.5 truncate">
                    <Bike className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="truncate">{rider.name}</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {rider.deliveryStage || rider.status} · {locationAgeLabel(rider.lastLocationAt)}
                  </p>
                </div>
              ))}
              {ctx.riders.length === 0 && (
                <p className="text-xs text-slate-500">No riders registered in this branch.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
