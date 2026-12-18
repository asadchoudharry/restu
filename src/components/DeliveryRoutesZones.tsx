import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, Pencil, Plus, Route, Trash2, X } from 'lucide-react';
import { formatPKR } from '../utils/money.ts';

export interface DeliveryRouteZone {
  id: string;
  branchId: string;
  zoneName: string;
  /** Areas covered by this route, e.g. "Model Town, Satellite Town". */
  area?: string;
  zoneType: 'NAMED_AREA' | 'RADIUS_TIER' | 'POLYGON';
  feePaisa: number;
  minOrderPaisa: number;
  freeAbovePaisa?: number;
  baseEtaMinutes: number;
  isActive: boolean;
  /** Optional map pin for the centre of this route (OpenStreetMap). */
  pin?: { lat: number; lng: number };
  createdAt?: string;
}

interface DeliveryRoutesZonesProps {
  onNotify: (msg: string) => void;
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const emptyForm = {
  id: '',
  zoneName: '',
  area: '',
  feePkr: '',
  minOrderPkr: '',
  etaMinutes: '30',
  freeAbovePkr: '',
  isActive: true,
  pin: null as { lat: number; lng: number } | null,
};

/**
 * Delivery Routes / Zones — the one clear place where the owner sets
 * delivery areas. These zones are the same list the POS Delivery tab,
 * call-centre intake and web store select from
 * (/api/v1/pipeline/delivery/config). Map is OpenStreetMap — free,
 * no API key. Click the map to drop the route pin.
 */
export const DeliveryRoutesZones: React.FC<DeliveryRoutesZonesProps> = ({ onNotify }) => {
  const [zones, setZones] = useState<DeliveryRouteZone[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pinLayerRef = useRef<L.LayerGroup | null>(null);
  const formPinRef = useRef<{ lat: number; lng: number } | null>(null);
  formPinRef.current = form.pin;

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/v1/pipeline/delivery/config');
      if (r.ok) {
        const data = await r.json();
        setZones(Array.isArray(data?.zones) ? data.zones : []);
      }
    } catch {
      /* keep last list; saving will surface errors */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // OpenStreetMap with zone pins; click sets the form pin.
  useEffect(() => {
    const el = mapElRef.current;
    if (!el) return;
    if (!mapRef.current) {
      const map = L.map(el, { center: [29.3956, 71.6836], zoom: 12 });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);
      pinLayerRef.current = L.layerGroup().addTo(map);
      map.on('click', (e: L.LeafletMouseEvent) => {
        setShowForm(true);
        setForm((f) => ({ ...f, pin: { lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) } }));
      });
      mapRef.current = map;
      window.setTimeout(() => map.invalidateSize(), 150);
    }
    const group = pinLayerRef.current;
    if (!group) return;
    group.clearLayers();
    const pinIcon = (label: string, color: string) =>
      L.divIcon({
        className: 'zillbill-zone-pin',
        html: `<div style="background:${color};color:#fff;border:2px solid #fff;border-radius:8px;padding:3px 7px;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 3px 8px rgba(0,0,0,0.28);">${esc(label)}</div>`,
        iconSize: [90, 24],
        iconAnchor: [45, 12],
      });
    zones
      .filter((z) => z.pin && Number.isFinite(z.pin.lat) && Number.isFinite(z.pin.lng))
      .forEach((z) => {
        L.marker([z.pin!.lat, z.pin!.lng], { icon: pinIcon(z.zoneName, z.isActive ? '#047857' : '#94a3b8') })
          .addTo(group)
          .bindPopup(
            `<strong>${esc(z.zoneName)}</strong>${z.area ? `<br/>${esc(z.area)}` : ''}<br/>Fee ${z.feePaisa === 0 ? 'FREE' : formatPKR(z.feePaisa)} · ${z.baseEtaMinutes} min`
          );
      });
    if (form.pin) {
      L.marker([form.pin.lat, form.pin.lng], { icon: pinIcon('New route pin', '#b45309') }).addTo(group);
    }
  }, [zones, form.pin]);

  useEffect(
    () => () => {
      mapRef.current?.remove();
      mapRef.current = null;
      pinLayerRef.current = null;
    },
    []
  );

  const startAdd = () => {
    setForm(emptyForm);
    setShowForm(true);
  };

  const startEdit = (z: DeliveryRouteZone) => {
    setForm({
      id: z.id,
      zoneName: z.zoneName,
      area: z.area || '',
      feePkr: String(Math.round(z.feePaisa / 100)),
      minOrderPkr: String(Math.round(z.minOrderPaisa / 100)),
      etaMinutes: String(z.baseEtaMinutes || 30),
      freeAbovePkr: z.freeAbovePaisa ? String(Math.round(z.freeAbovePaisa / 100)) : '',
      isActive: z.isActive !== false,
      pin: z.pin || null,
    });
    setShowForm(true);
    if (z.pin && mapRef.current) mapRef.current.setView([z.pin.lat, z.pin.lng], Math.max(mapRef.current.getZoom(), 13));
  };

  const save = async () => {
    if (!form.zoneName.trim()) return onNotify('Enter the route / zone name');
    setSaving(true);
    try {
      const res = await fetch('/api/v1/pipeline/delivery/zones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(form.id ? { id: form.id } : {}),
          branchId: 'HQ',
          zoneName: form.zoneName.trim(),
          area: form.area.trim() || undefined,
          zoneType: 'NAMED_AREA',
          feePaisa: Math.max(0, Math.round((Number(form.feePkr) || 0) * 100)),
          minOrderPaisa: Math.max(0, Math.round((Number(form.minOrderPkr) || 0) * 100)),
          freeAbovePaisa: form.freeAbovePkr.trim()
            ? Math.max(0, Math.round((Number(form.freeAbovePkr) || 0) * 100))
            : undefined,
          baseEtaMinutes: Math.min(240, Math.max(1, Math.round(Number(form.etaMinutes) || 30))),
          isActive: form.isActive,
          pin: form.pin || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return onNotify(data.error || data.message || 'Could not save delivery route');
      onNotify(`Delivery route "${form.zoneName.trim()}" saved — it now appears in the POS Delivery tab`);
      setForm(emptyForm);
      setShowForm(false);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const remove = async (z: DeliveryRouteZone) => {
    if (!window.confirm(`Delete delivery route "${z.zoneName}"?`)) return;
    const res = await fetch(`/api/v1/pipeline/delivery/zones/${encodeURIComponent(z.id)}`, { method: 'DELETE' });
    if (res.ok) {
      onNotify(`Delivery route "${z.zoneName}" deleted`);
      await load();
    } else {
      onNotify('Could not delete delivery route');
    }
  };

  const inputCls = 'h-10 w-full px-3 bg-white border border-slate-300 rounded-lg text-xs';
  const labelCls = 'block text-[11px] font-semibold text-slate-600 mb-1';

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Route className="w-5 h-5 text-emerald-700 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">Delivery Routes / Zones</h3>
            <p className="text-xs text-slate-500">
              Set your delivery areas here — route name, areas covered, delivery fee, minimum order and delivery time.
              The same routes appear in the POS Delivery tab. Click the map to drop a route pin (OpenStreetMap, free — no API key).
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={startAdd}
          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Add Delivery Route
        </button>
      </div>

      <div ref={mapElRef} className="h-64 w-full rounded-lg border border-slate-200 z-0" />

      {showForm && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-slate-900">{form.id ? 'Edit Delivery Route' : 'New Delivery Route'}</p>
            <button type="button" onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>Route / Zone Name *</label>
              <input
                value={form.zoneName}
                onChange={(e) => setForm((f) => ({ ...f, zoneName: e.target.value }))}
                placeholder="e.g. City Centre Route"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Areas Covered</label>
              <input
                value={form.area}
                onChange={(e) => setForm((f) => ({ ...f, area: e.target.value }))}
                placeholder="e.g. Model Town, Satellite Town"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Delivery Fee (Rs)</label>
              <input
                value={form.feePkr}
                onChange={(e) => setForm((f) => ({ ...f, feePkr: e.target.value }))}
                placeholder="e.g. 150 (0 = free)"
                inputMode="numeric"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Minimum Order (Rs)</label>
              <input
                value={form.minOrderPkr}
                onChange={(e) => setForm((f) => ({ ...f, minOrderPkr: e.target.value }))}
                placeholder="e.g. 500"
                inputMode="numeric"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Delivery Time (minutes)</label>
              <input
                value={form.etaMinutes}
                onChange={(e) => setForm((f) => ({ ...f, etaMinutes: e.target.value }))}
                placeholder="e.g. 30"
                inputMode="numeric"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Free Delivery Above (Rs, optional)</label>
              <input
                value={form.freeAbovePkr}
                onChange={(e) => setForm((f) => ({ ...f, freeAbovePkr: e.target.value }))}
                placeholder="e.g. 2000"
                inputMode="numeric"
                className={inputCls}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
                  className="w-4 h-4"
                />
                Route active (shows in POS)
              </label>
              <span className="text-xs text-slate-500 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {form.pin
                  ? `Map pin set (${form.pin.lat.toFixed(4)}, ${form.pin.lng.toFixed(4)})`
                  : 'No map pin — click the map above to set one'}
                {form.pin && (
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, pin: null }))}
                    className="ml-1 text-red-600 font-semibold cursor-pointer"
                  >
                    Remove pin
                  </button>
                )}
              </span>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void save()}
              className="h-10 px-5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'Saving…' : form.id ? 'Save Route' : 'Add Route'}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-slate-500">Loading delivery routes…</p>
      ) : zones.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-500">
          No delivery routes set yet — delivery fee stays Rs 0 until you add a route above. Add your first route with
          its areas, fee, minimum order and delivery time.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {zones.map((z) => (
            <div key={z.id} className={`p-4 border rounded-lg space-y-1.5 ${z.isActive ? 'border-slate-200' : 'border-slate-200 opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <p className="font-bold text-slate-900 text-sm">{z.zoneName}</p>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${z.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                  {z.isActive ? 'ACTIVE' : 'OFF'}
                </span>
              </div>
              {z.area && <p className="text-xs text-slate-500">{z.area}</p>}
              <p className="text-xs text-slate-600 font-mono-tabular">
                Fee {z.feePaisa === 0 ? 'FREE' : formatPKR(z.feePaisa)} · Min order {formatPKR(z.minOrderPaisa)} · {z.baseEtaMinutes} min
                {z.freeAbovePaisa ? ` · Free above ${formatPKR(z.freeAbovePaisa)}` : ''}
              </p>
              {z.pin && (
                <p className="text-[11px] text-slate-400 flex items-center gap-1">
                  <MapPin className="w-3 h-3" /> Pin {z.pin.lat.toFixed(4)}, {z.pin.lng.toFixed(4)}
                </p>
              )}
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => startEdit(z)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-md flex items-center gap-1 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => void remove(z)}
                  className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold rounded-md flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
