import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Bike, Compass, MapPin, Navigation, Route } from 'lucide-react';
import type { Order, Rider, SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface DeliveryDispatchMapProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  onNotify: (msg: string) => void;
}

const HUB_COORDS: [number, number] = [31.5102, 74.3441]; // Gulberg III Flagship, Lahore

export function resolveOrderCoords(order: Order, index: number): [number, number] {
  const zone = (order.deliveryZone || '').toLowerCase();
  const jitterLat = ((index % 3) - 1) * 0.0024;
  const jitterLng = (((index + 1) % 3) - 1) * 0.0028;

  if (zone.includes('gulberg')) return [31.5165 + jitterLat, 74.3515 + jitterLng];
  if (zone.includes('dha')) return [31.4697 + jitterLat, 74.4095 + jitterLng];
  if (zone.includes('model')) return [31.4835 + jitterLat, 74.3258 + jitterLng];
  if (zone.includes('johar')) return [31.4694 + jitterLat, 74.2728 + jitterLng];
  return [31.494 + jitterLat, 74.365 + jitterLng];
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const DeliveryDispatchMap: React.FC<DeliveryDispatchMapProps> = ({
  ctx,
  onRefresh,
  onNotify,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const dynamicLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);

  const deliveryOrders = useMemo(
    () => ctx.orders.filter((o) => o.channel === 'DELIVERY' && o.status !== 'VOIDED'),
    [ctx.orders]
  );

  const [selectedOrderId, setSelectedOrderId] = useState<string>(deliveryOrders[0]?.id || '');
  const [routeMeta, setRouteMeta] = useState<{
    distanceKm: number;
    etaMin: number;
    source: 'OSRM' | 'GEODESIC';
  } | null>(null);
  const [steppingRiderId, setSteppingRiderId] = useState<string | null>(null);

  const selectedOrder =
    deliveryOrders.find((o) => o.id === selectedOrderId) || deliveryOrders[0] || null;

  // Initialize Leaflet map once
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: HUB_COORDS,
      zoom: 12,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 19,
    }).addTo(map);

    // Concentric delivery radius rings (2, 4, 6, 8 km)
    [
      { meters: 2000, color: '#059669' },
      { meters: 4000, color: '#0284c7' },
      { meters: 6000, color: '#d97706' },
      { meters: 8000, color: '#64748b' },
    ].forEach((ring) => {
      L.circle(HUB_COORDS, {
        radius: ring.meters,
        color: ring.color,
        weight: 1,
        opacity: 0.35,
        fillOpacity: 0.03,
        dashArray: '4 6',
      }).addTo(map);
    });

    // Kitchen Hub Marker
    const hubIcon = L.divIcon({
      className: 'rektrs-map-hub',
      html: `<div style="background:#0f172a;color:#fff;border:2px solid #10b981;border-radius:10px;padding:4px 8px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 4px 12px rgba(15,23,42,0.35);">REKTRS HUB</div>`,
      iconSize: [96, 28],
      iconAnchor: [48, 14],
    });
    L.marker(HUB_COORDS, { icon: hubIcon })
      .addTo(map)
      .bindPopup(`<strong>${ctx.branchName}</strong><br/>Central Dispatch Hub`);

    dynamicLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);
    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      dynamicLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, [ctx.branchName]);

  // Render live order & rider markers whenever data changes
  useEffect(() => {
    const group = dynamicLayerRef.current;
    if (!group) return;
    group.clearLayers();

    // Order Drop Pins
    deliveryOrders.forEach((ord, idx) => {
      const coords = resolveOrderCoords(ord, idx);
      const isSelected = selectedOrder?.id === ord.id;
      const assigned = Boolean(ord.riderId);
      const bg = assigned ? '#059669' : '#d97706';
      const ring = isSelected ? 'box-shadow:0 0 0 4px rgba(16,185,129,0.35);' : '';

      const icon = L.divIcon({
        className: 'rektrs-order-pin',
        html: `<div style="background:${bg};color:#fff;border:2px solid #fff;border-radius:999px;padding:3px 8px;font-size:11px;font-weight:700;white-space:nowrap;${ring}">${ord.orderNumber}</div>`,
        iconSize: [74, 24],
        iconAnchor: [37, 12],
      });

      const marker = L.marker(coords, { icon }).addTo(group);
      marker.bindPopup(
        `<strong>${ord.orderNumber}</strong> · ${ord.customerName || 'Guest'}<br/>${
          ord.deliveryZone || 'Lahore'
        }<br/>COD: ${formatPKR(ord.totalPaisa)}`
      );
      marker.on('click', () => setSelectedOrderId(ord.id));
    });

    // Live Rider Pins
    ctx.riders.forEach((rider, idx) => {
      const lat = rider.lat ?? HUB_COORDS[0] + (idx + 1) * 0.004;
      const lng = rider.lng ?? HUB_COORDS[1] + (idx % 2 === 0 ? 0.006 : -0.005);
      const active = rider.status === 'ON_DELIVERY';
      const bg = active ? '#2563eb' : '#334155';

      const icon = L.divIcon({
        className: 'rektrs-rider-pin',
        html: `<div style="background:${bg};color:#fff;border:2px solid #fff;border-radius:8px;padding:3px 7px;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 3px 8px rgba(0,0,0,0.28);">🏍 ${rider.name.split(' ')[0]}</div>`,
        iconSize: [80, 24],
        iconAnchor: [40, 12],
      });

      L.marker([lat, lng], { icon })
        .addTo(group)
        .bindPopup(
          `<strong>${rider.name}</strong> (${rider.status})<br/>Stage: ${
            rider.deliveryStage || 'STANDBY'
          }<br/>COD Held: ${formatPKR(rider.codCollectedPaisa)}`
        );
    });
  }, [deliveryOrders, ctx.riders, selectedOrder?.id]);

  // Fetch free OSRM road route for selected order (with geodesic fallback)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (routeLayerRef.current) {
      routeLayerRef.current.remove();
      routeLayerRef.current = null;
    }

    if (!selectedOrder) {
      setRouteMeta(null);
      return;
    }

    const orderIdx = deliveryOrders.findIndex((o) => o.id === selectedOrder.id);
    const targetCoords = resolveOrderCoords(selectedOrder, Math.max(0, orderIdx));
    const assignedRider = ctx.riders.find((r) => r.id === selectedOrder.riderId);
    const originCoords: [number, number] =
      assignedRider?.lat && assignedRider?.lng
        ? [assignedRider.lat, assignedRider.lng]
        : HUB_COORDS;

    let cancelled = false;
    const drawRoute = (points: [number, number][], distanceKm: number, etaMin: number, source: 'OSRM' | 'GEODESIC') => {
      if (cancelled || !mapRef.current) return;
      if (routeLayerRef.current) routeLayerRef.current.remove();
      routeLayerRef.current = L.polyline(points, {
        color: source === 'OSRM' ? '#059669' : '#0284c7',
        weight: 4,
        opacity: 0.85,
        dashArray: source === 'OSRM' ? undefined : '8 6',
      }).addTo(mapRef.current);
      setRouteMeta({ distanceKm, etaMin, source });
    };

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);

    fetch(
      `https://router.project-osrm.org/route/v1/driving/${originCoords[1]},${originCoords[0]};${targetCoords[1]},${targetCoords[0]}?overview=full&geometries=geojson`,
      { signal: controller.signal }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        window.clearTimeout(timer);
        const route = json?.routes?.[0];
        if (route?.geometry?.coordinates?.length) {
          const latLngs: [number, number][] = route.geometry.coordinates.map(
            (c: [number, number]) => [c[1], c[0]]
          );
          const distKm = Number((route.distance / 1000).toFixed(1));
          const etaMin = Math.max(4, Math.round(route.duration / 60));
          drawRoute(latLngs, distKm, etaMin, 'OSRM');
          return;
        }
        const km = Number(haversineKm(originCoords, targetCoords).toFixed(1));
        drawRoute([originCoords, targetCoords], km, Math.max(5, Math.round(km * 3.1)), 'GEODESIC');
      })
      .catch(() => {
        window.clearTimeout(timer);
        const km = Number(haversineKm(originCoords, targetCoords).toFixed(1));
        drawRoute([originCoords, targetCoords], km, Math.max(5, Math.round(km * 3.1)), 'GEODESIC');
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedOrder, deliveryOrders, ctx.riders]);

  const simulateRiderGpsStep = async (rider: Rider) => {
    setSteppingRiderId(rider.id);
    try {
      const assignedOrd = deliveryOrders.find((o) => o.riderId === rider.id);
      const ordIdx = assignedOrd ? deliveryOrders.findIndex((o) => o.id === assignedOrd.id) : 0;
      const dest = assignedOrd
        ? resolveOrderCoords(assignedOrd, Math.max(0, ordIdx))
        : ([31.4835, 74.365] as [number, number]);

      const curLat = rider.lat ?? HUB_COORDS[0];
      const curLng = rider.lng ?? HUB_COORDS[1];
      const nextLat = Number((curLat + (dest[0] - curLat) * 0.45).toFixed(5));
      const nextLng = Number((curLng + (dest[1] - curLng) * 0.45).toFixed(5));
      const stage =
        rider.deliveryStage === 'ASSIGNED'
          ? 'PICKED_UP'
          : rider.deliveryStage === 'PICKED_UP'
          ? 'ARRIVED'
          : rider.deliveryStage || 'PICKED_UP';

      const res = await fetch('/api/v1/delivery/rider-progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riderId: rider.id,
          orderId: assignedOrd?.id,
          stage,
          lat: nextLat,
          lng: nextLng,
        }),
      });
      if (res.ok) {
        onRefresh(await res.json());
        onNotify(`GPS pinged ${rider.name} (${nextLat}, ${nextLng}) · Stage ${stage}`);
      }
    } finally {
      setSteppingRiderId(null);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Compass className="w-5 h-5 text-emerald-700" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Live Open-Source Delivery Dispatch Map (Leaflet · OSM · OSRM)
            </h3>
            <p className="text-xs text-slate-500">
              Click any order pin to calculate real driving route &amp; ETA across Gulberg, DHA, Model Town &amp; Johar Town zones
            </p>
          </div>
        </div>

        {routeMeta && selectedOrder && (
          <div className="flex items-center gap-3 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-900 font-mono-tabular">
            <Route className="w-3.5 h-3.5 text-emerald-700" />
            <span>
              {selectedOrder.orderNumber}: {routeMeta.distanceKm} km · ~{routeMeta.etaMin} min ({routeMeta.source})
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Map Canvas */}
        <div className="lg:col-span-8 relative min-h-[380px] bg-slate-100">
          <div ref={mapContainerRef} className="w-full h-[400px] z-0" />
          <div className="absolute bottom-3 left-3 z-[400] bg-white/95 backdrop-blur-xs border border-slate-200 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-slate-700 flex items-center gap-3 shadow-xs">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" /> Unassigned
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" /> Dispatched
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block" /> Live Rider
            </span>
          </div>
        </div>

        {/* Live Telemetry & Route Sidebar */}
        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-200 p-4 flex flex-col justify-between gap-4 bg-slate-50/50">
          <div className="space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Active Route Targets ({deliveryOrders.length})
            </p>
            {deliveryOrders.length === 0 ? (
              <p className="text-xs text-slate-500">
                Create a COD Delivery order below to plot drop pins and live road routes.
              </p>
            ) : (
              <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1">
                {deliveryOrders.map((ord) => {
                  const selected = selectedOrder?.id === ord.id;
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
                        <span className="truncate">{ord.deliveryZone || 'Lahore Zone'}</span>
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-200">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Live Fleet GPS Telemetry
            </p>
            <div className="space-y-2">
              {ctx.riders.map((rider) => (
                <div
                  key={rider.id}
                  className="p-2.5 bg-white border border-slate-200 rounded-lg flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 flex items-center gap-1.5 truncate">
                      <Bike className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span className="truncate">{rider.name}</span>
                    </p>
                    <p className="text-[10px] font-mono-tabular text-slate-500">
                      {rider.lat ? `${rider.lat.toFixed(4)}, ${rider.lng?.toFixed(4)}` : 'At Hub'} ·{' '}
                      {rider.deliveryStage || rider.status}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={steppingRiderId === rider.id}
                    onClick={() => void simulateRiderGpsStep(rider)}
                    className="px-2.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Navigation className="w-3 h-3" />
                    <span>Sync GPS Ping</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
