import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Flame,
  Gauge,
  Plus,
  Printer,
  RefreshCw,
  Wrench,
  Zap,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type AssetCategory =
  | 'REFRIGERATION'
  | 'COOKING_LINE'
  | 'HVAC_EXHAUST'
  | 'GENERATOR_UPS'
  | 'POS_HARDWARE'
  | 'WATER_FILTRATION';

type AssetStatus = 'OPERATIONAL' | 'NEEDS_SERVICE' | 'OUT_OF_ORDER' | 'RETIRED';
type TicketType = 'PREVENTIVE' | 'BREAKDOWN' | 'CALIBRATION' | 'WARRANTY_CLAIM';
type TicketPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
type UtilityType = 'ELECTRICITY_KWH' | 'GAS_MMBTU_KG' | 'DIESEL_LITERS' | 'WATER_UNITS';

interface KitchenAsset {
  id: string;
  assetTag: string;
  name: string;
  category: AssetCategory;
  location: string;
  serialNumber: string;
  vendorName: string;
  vendorPhone: string;
  purchaseCostPaisa: number;
  serviceIntervalDays: number;
  lastServicedAt: string;
  nextServiceDueAt: string;
  warrantyExpiresAt?: string;
  status: AssetStatus;
}

interface MaintenanceTicket {
  id: string;
  ticketNumber: string;
  assetId: string;
  assetName: string;
  type: TicketType;
  priority: TicketPriority;
  description: string;
  technicianName: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED';
  costPaisa: number;
  downtimeMinutes: number;
  resolutionNotes?: string;
  paymentSource?: 'CASH' | 'AP';
  journalId?: string;
  createdBy: string;
  createdAt: string;
  completedAt?: string;
}

interface UtilityReading {
  id: string;
  utilityType: UtilityType;
  meterName: string;
  readingDate: string;
  previousReading: number;
  currentReading: number;
  consumedUnits: number;
  unitRatePaisa: number;
  totalCostPaisa: number;
  meterReset: boolean;
  loggedBy: string;
  notes?: string;
}

interface PreventiveAlert {
  assetId: string;
  assetTag: string;
  assetName: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  alertType: 'OUT_OF_ORDER' | 'SERVICE_OVERDUE' | 'SERVICE_DUE_SOON' | 'WARRANTY_EXPIRING';
  message: string;
  dueDate?: string;
}

interface EquipmentOverview {
  utilityLabels: Record<UtilityType, { label: string; unit: string }>;
  kpis: {
    totalAssets: number;
    operationalAssets: number;
    alertsCount: number;
    overdueCount: number;
    openTicketsCount: number;
    totalMaintenanceSpendPaisa: number;
    totalUtilitySpendPaisa: number;
    energyPctOfSales: number;
  };
  costByUtility: Record<UtilityType, { units: number; costPaisa: number }>;
  alerts: PreventiveAlert[];
  assets: KitchenAsset[];
  tickets: MaintenanceTicket[];
  utilityReadings: UtilityReading[];
}

export const EquipmentUtilityHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'ASSETS' | 'TICKETS' | 'UTILITIES' | 'ALERTS'>('ASSETS');
  const [data, setData] = useState<EquipmentOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const registerPrintRef = useRef<HTMLDivElement | null>(null);

  // Asset registration form
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState<AssetCategory>('REFRIGERATION');
  const [assetLocation, setAssetLocation] = useState('Main Kitchen');
  const [assetSerial, setAssetSerial] = useState('');
  const [assetVendor, setAssetVendor] = useState('CoolTech Refrigeration');
  const [assetPhone, setAssetPhone] = useState('+92-300-0000000');
  const [assetCostPkr, setAssetCostPkr] = useState('250000');
  const [assetIntervalDays, setAssetIntervalDays] = useState('90');
  const [assetLastServiced, setAssetLastServiced] = useState(new Date().toISOString().slice(0, 10));
  const [assetWarranty, setAssetWarranty] = useState('');

  // Maintenance ticket form
  const [ticketAssetId, setTicketAssetId] = useState('');
  const [ticketType, setTicketType] = useState<TicketType>('BREAKDOWN');
  const [ticketPriority, setTicketPriority] = useState<TicketPriority>('HIGH');
  const [ticketDesc, setTicketDesc] = useState('');
  const [ticketTech, setTicketTech] = useState('');

  // Complete ticket inline form
  const [closingTicketId, setClosingTicketId] = useState<string | null>(null);
  const [closeCostPkr, setCloseCostPkr] = useState('4500');
  const [closeDowntime, setCloseDowntime] = useState('45');
  const [closePaymentSource, setClosePaymentSource] = useState<'CASH' | 'AP'>('CASH');
  const [closeResolution, setCloseResolution] = useState('');

  // Utility reading form
  const [utilType, setUtilType] = useState<UtilityType>('ELECTRICITY_KWH');
  const [meterName, setMeterName] = useState('Main WAPDA Commercial Meter');
  const [readingDate, setReadingDate] = useState(new Date().toISOString().slice(0, 10));
  const [prevReading, setPrevReading] = useState('14200');
  const [currReading, setCurrReading] = useState('14380');
  const [unitRatePkr, setUnitRatePkr] = useState('62');
  const [meterReset, setMeterReset] = useState(false);
  const [utilNotes, setUtilNotes] = useState('');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const r = await fetch('/api/v1/equipment-utility/overview');
      if (r.ok) {
        const json = (await r.json()) as EquipmentOverview;
        setData(json);
        if (!ticketAssetId && json.assets.length > 0) {
          setTicketAssetId(json.assets[0].id);
        }
      }
    } catch {
      notify('err', 'Failed to load equipment & utility overview.');
    }
  }, [ticketAssetId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRegisterAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetName.trim()) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/equipment-utility/assets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: assetName,
          category: assetCategory,
          location: assetLocation,
          serialNumber: assetSerial,
          vendorName: assetVendor,
          vendorPhone: assetPhone,
          purchaseCostPaisa: Math.round((Number(assetCostPkr) || 0) * 100),
          serviceIntervalDays: Number(assetIntervalDays) || 90,
          lastServicedAt: assetLastServiced,
          warrantyExpiresAt: assetWarranty || undefined,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not register asset.');
      } else {
        notify('ok', `Asset ${json.asset.assetTag} registered.`);
        setAssetName('');
        setAssetSerial('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateAssetStatus = async (assetId: string, status: AssetStatus) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/equipment-utility/assets/${assetId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (r.ok) {
        notify('ok', `Asset status updated to ${status}.`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketAssetId || !ticketDesc.trim()) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/equipment-utility/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetId: ticketAssetId,
          type: ticketType,
          priority: ticketPriority,
          description: ticketDesc,
          technicianName: ticketTech,
          createdBy: ctx.user?.name || 'Manager',
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not create work order.');
      } else {
        notify('ok', `Work order ${json.ticket.ticketNumber} created.`);
        setTicketDesc('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleQuickPreventiveTicket = async (alert: PreventiveAlert) => {
    setBusy(true);
    try {
      const r = await fetch('/api/v1/equipment-utility/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetId: alert.assetId,
          type: alert.alertType === 'OUT_OF_ORDER' ? 'BREAKDOWN' : 'PREVENTIVE',
          priority: alert.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
          description: alert.message,
          createdBy: ctx.user?.name || 'Manager',
        }),
      });
      const json = await r.json();
      if (r.ok) {
        notify('ok', `Ticket ${json.ticket.ticketNumber} opened for ${alert.assetTag}.`);
        setSubTab('TICKETS');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteTicket = async (ticketId: string) => {
    if (!closeResolution.trim()) {
      notify('err', 'Please enter resolution notes before closing.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/equipment-utility/tickets/${ticketId}/complete`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          costPaisa: Math.round((Number(closeCostPkr) || 0) * 100),
          downtimeMinutes: Number(closeDowntime) || 0,
          paymentSource: closePaymentSource,
          resolutionNotes: closeResolution,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not complete ticket.');
      } else {
        notify(
          'ok',
          json.journalId
            ? `Ticket closed & GL Journal ${json.journalId} posted.`
            : 'Ticket closed and next service schedule updated.'
        );
        setClosingTicketId(null);
        setCloseResolution('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLogUtility = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/equipment-utility/utility-readings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          utilityType: utilType,
          meterName,
          readingDate,
          previousReading: Number(prevReading) || 0,
          currentReading: Number(currReading) || 0,
          unitRatePaisa: Math.round((Number(unitRatePkr) || 0) * 100),
          meterReset,
          loggedBy: ctx.user?.name || 'Supervisor',
          notes: utilNotes,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not log utility reading.');
      } else {
        notify('ok', `Logged ${json.reading.consumedUnits} units (${formatPKR(json.reading.totalCostPaisa)}).`);
        setPrevReading(String(json.reading.currentReading));
        setUtilNotes('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrintRegister = () => {
    if (!registerPrintRef.current) return;
    printElementInIsolation(registerPrintRef.current, {
      title: `${ctx.branchName} — Equipment & Maintenance Register`,
      pageSize: 'A4',
    });
  };

  const previewUnits = meterReset
    ? Math.max(0, Number(currReading) || 0)
    : Math.max(0, (Number(currReading) || 0) - (Number(prevReading) || 0));
  const previewCostPaisa = Math.round(previewUnits * (Number(unitRatePkr) || 0) * 100);

  return (
    <div className="space-y-5">
      {/* Header & KPI Bar */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Wrench className="w-5 h-5 text-emerald-600" />
              Kitchen Equipment, Preventive Maintenance & Utility Energy Tracking
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Track chillers, ovens, generators, repair work orders with GL expense posting, and WAPDA/Gas/Diesel meter costs.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrintRegister}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print A4 Register
            </button>
            <button
              onClick={() => void loadOverview()}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
        </div>

        {toast && (
          <div
            className={`mb-4 px-3.5 py-2.5 rounded-xl text-xs font-semibold border ${
              toast.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {toast.text}
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Registered Assets</div>
            <div className="text-2xl font-black text-slate-900 mt-1">
              {data?.kpis.operationalAssets ?? 0} / {data?.kpis.totalAssets ?? 0}
            </div>
            <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">Operational</div>
          </div>
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-amber-800">Service Alerts</div>
            <div className="text-2xl font-black text-amber-900 mt-1">{data?.kpis.alertsCount ?? 0}</div>
            <div className="text-[11px] text-rose-700 font-semibold mt-0.5">
              {data?.kpis.overdueCount ?? 0} Overdue / Out-of-Order
            </div>
          </div>
          <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-indigo-800">Maintenance Spend</div>
            <div className="text-2xl font-black text-indigo-900 mt-1">
              {formatPKR(data?.kpis.totalMaintenanceSpendPaisa ?? 0)}
            </div>
            <div className="text-[11px] text-indigo-700 font-semibold mt-0.5">
              {data?.kpis.openTicketsCount ?? 0} Open Work Orders
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-800">Utility & Energy Cost</div>
            <div className="text-2xl font-black text-emerald-900 mt-1">
              {formatPKR(data?.kpis.totalUtilitySpendPaisa ?? 0)}
            </div>
            <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
              {data?.kpis.energyPctOfSales ?? 0}% of Branch Sales
            </div>
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'ASSETS', label: 'Kitchen Assets Registry', icon: Wrench },
          { id: 'TICKETS', label: `Work Orders (${data?.kpis.openTicketsCount ?? 0} Open)`, icon: AlertTriangle },
          { id: 'UTILITIES', label: 'Utility Meters & Energy Cost', icon: Zap },
          { id: 'ALERTS', label: `Preventive Alerts (${data?.kpis.alertsCount ?? 0})`, icon: Gauge },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: ASSETS */}
      {subTab === 'ASSETS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleRegisterAsset} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-emerald-600" /> Register Kitchen Equipment
            </h3>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Equipment Name</label>
              <input
                required
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="e.g., 4-Door Upright Chiller #1"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Category</label>
                <select
                  value={assetCategory}
                  onChange={(e) => setAssetCategory(e.target.value as AssetCategory)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="REFRIGERATION">Refrigeration</option>
                  <option value="COOKING_LINE">Cooking Line / Ovens</option>
                  <option value="HVAC_EXHAUST">HVAC & Exhaust Hood</option>
                  <option value="GENERATOR_UPS">Generator / UPS</option>
                  <option value="POS_HARDWARE">POS & Printers</option>
                  <option value="WATER_FILTRATION">Water / RO Plant</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Station / Location</label>
                <input
                  value={assetLocation}
                  onChange={(e) => setAssetLocation(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Serial Number</label>
                <input
                  value={assetSerial}
                  onChange={(e) => setAssetSerial(e.target.value)}
                  placeholder="SN-88219"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Purchase Cost (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={assetCostPkr}
                  onChange={(e) => setAssetCostPkr(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Service Vendor</label>
                <input
                  value={assetVendor}
                  onChange={(e) => setAssetVendor(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Vendor Phone</label>
                <input
                  value={assetPhone}
                  onChange={(e) => setAssetPhone(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Interval (Days)</label>
                <input
                  type="number"
                  min={7}
                  max={365}
                  value={assetIntervalDays}
                  onChange={(e) => setAssetIntervalDays(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Last Serviced</label>
                <input
                  type="date"
                  value={assetLastServiced}
                  onChange={(e) => setAssetLastServiced(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Warranty End</label>
                <input
                  type="date"
                  value={assetWarranty}
                  onChange={(e) => setAssetWarranty(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
            >
              + Save Kitchen Asset
            </button>
          </form>

          <div ref={registerPrintRef} className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-extrabold text-slate-900">Asset & Preventive Service Register</h3>
              <span className="text-[11px] text-slate-500 font-semibold">{ctx.branchName}</span>
            </div>
            {!data || data.assets.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No kitchen assets registered yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-[11px] uppercase">
                      <th className="py-2 pr-2">Tag & Asset</th>
                      <th className="py-2 pr-2">Location</th>
                      <th className="py-2 pr-2">Next Service</th>
                      <th className="py-2 pr-2">Value</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.assets.map((a) => (
                      <tr key={a.id} className="border-b border-slate-100">
                        <td className="py-2.5 pr-2">
                          <div className="font-bold text-slate-900">
                            {a.assetTag} · {a.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {a.category} · {a.vendorName}
                          </div>
                        </td>
                        <td className="py-2.5 pr-2 text-slate-700">{a.location}</td>
                        <td className="py-2.5 pr-2 font-mono text-[11px] text-slate-700">
                          {a.nextServiceDueAt}
                          <div className="text-[10px] text-slate-400">Every {a.serviceIntervalDays}d</div>
                        </td>
                        <td className="py-2.5 pr-2 font-bold text-slate-800">{formatPKR(a.purchaseCostPaisa)}</td>
                        <td className="py-2.5">
                          <select
                            value={a.status}
                            onChange={(e) => void handleUpdateAssetStatus(a.id, e.target.value as AssetStatus)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${
                              a.status === 'OPERATIONAL'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : a.status === 'OUT_OF_ORDER'
                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            <option value="OPERATIONAL">OPERATIONAL</option>
                            <option value="NEEDS_SERVICE">NEEDS SERVICE</option>
                            <option value="OUT_OF_ORDER">OUT OF ORDER</option>
                            <option value="RETIRED">RETIRED</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: MAINTENANCE WORK ORDERS */}
      {subTab === 'TICKETS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreateTicket} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Open Maintenance Work Order</h3>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Equipment Asset</label>
              <select
                required
                value={ticketAssetId}
                onChange={(e) => setTicketAssetId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="">Select an asset...</option>
                {(data?.assets || []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetTag} — {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Work Type</label>
                <select
                  value={ticketType}
                  onChange={(e) => setTicketType(e.target.value as TicketType)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="BREAKDOWN">Breakdown Repair</option>
                  <option value="PREVENTIVE">Preventive Service</option>
                  <option value="CALIBRATION">Thermostat Calibration</option>
                  <option value="WARRANTY_CLAIM">Warranty Claim</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Priority</label>
                <select
                  value={ticketPriority}
                  onChange={(e) => setTicketPriority(e.target.value as TicketPriority)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="CRITICAL">CRITICAL (Out of Order)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Assigned Technician / Vendor</label>
              <input
                value={ticketTech}
                onChange={(e) => setTicketTech(e.target.value)}
                placeholder="e.g., Ustad Rashid HVAC"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Fault / Service Description</label>
              <textarea
                required
                rows={3}
                value={ticketDesc}
                onChange={(e) => setTicketDesc(e.target.value)}
                placeholder="Compressor tripping, gasket leaking, oil change..."
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-extrabold cursor-pointer"
            >
              + Open Work Order
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Work Orders & GL Repair History</h3>
            {!data || data.tickets.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No maintenance tickets logged yet.</p>
            ) : (
              <div className="space-y-3">
                {data.tickets.map((t) => (
                  <div key={t.id} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-extrabold text-slate-900">{t.ticketNumber}</span>{' '}
                        <span className="text-xs font-bold text-slate-700">{t.assetName}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-800 text-[10px] font-bold">
                          {t.type}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            t.status === 'COMPLETED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {t.status}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 mt-1.5">{t.description}</p>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Tech: <strong className="text-slate-700">{t.technicianName}</strong> · Priority: {t.priority}
                    </div>

                    {t.status === 'COMPLETED' ? (
                      <div className="mt-2 pt-2 border-t border-slate-200 text-[11px] text-emerald-800 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" />
                          {t.resolutionNotes} · Downtime: {t.downtimeMinutes}m
                        </span>
                        <span className="font-bold">
                          Cost: {formatPKR(t.costPaisa)} ({t.paymentSource}){t.journalId ? ` · GL: ${t.journalId}` : ''}
                        </span>
                      </div>
                    ) : closingTicketId === t.id ? (
                      <div className="mt-3 pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-2">
                        <input
                          type="number"
                          min={0}
                          value={closeCostPkr}
                          onChange={(e) => setCloseCostPkr(e.target.value)}
                          placeholder="Cost PKR"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                        <input
                          type="number"
                          min={0}
                          value={closeDowntime}
                          onChange={(e) => setCloseDowntime(e.target.value)}
                          placeholder="Downtime (min)"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                        <select
                          value={closePaymentSource}
                          onChange={(e) => setClosePaymentSource(e.target.value as 'CASH' | 'AP')}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                        >
                          <option value="CASH">Paid via Cash (1000)</option>
                          <option value="AP">Vendor Payable (2000)</option>
                        </select>
                        <input
                          value={closeResolution}
                          onChange={(e) => setCloseResolution(e.target.value)}
                          placeholder="Resolution summary"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white md:col-span-3"
                        />
                        <button
                          disabled={busy}
                          onClick={() => void handleCompleteTicket(t.id)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                        >
                          Complete & Post GL
                        </button>
                      </div>
                    ) : (
                      <div className="mt-2">
                        <button
                          onClick={() => setClosingTicketId(t.id)}
                          className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Close Ticket & Post Cost
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: UTILITY METERS & ENERGY COST */}
      {subTab === 'UTILITIES' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleLogUtility} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <Flame className="w-4 h-4 text-amber-600" /> Log Utility Meter Reading
            </h3>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Utility Type</label>
              <select
                value={utilType}
                onChange={(e) => setUtilType(e.target.value as UtilityType)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="ELECTRICITY_KWH">Electricity (WAPDA / MEPCO kWh)</option>
                <option value="GAS_MMBTU_KG">Gas / LPG Cylinders (kg/unit)</option>
                <option value="DIESEL_LITERS">Generator Diesel (Liters)</option>
                <option value="WATER_UNITS">Water Supply / RO Plant (Units)</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Meter / Tank Name</label>
                <input
                  required
                  value={meterName}
                  onChange={(e) => setMeterName(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Reading Date</label>
                <input
                  type="date"
                  value={readingDate}
                  onChange={(e) => setReadingDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Previous</label>
                <input
                  type="number"
                  step="0.01"
                  value={prevReading}
                  onChange={(e) => setPrevReading(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Current</label>
                <input
                  type="number"
                  step="0.01"
                  value={currReading}
                  onChange={(e) => setCurrReading(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Rate (PKR/unit)</label>
                <input
                  type="number"
                  step="0.01"
                  value={unitRatePkr}
                  onChange={(e) => setUnitRatePkr(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input type="checkbox" checked={meterReset} onChange={(e) => setMeterReset(e.target.checked)} />
              Meter reset / new tank refill (count full current reading)
            </label>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between text-xs">
              <span className="text-slate-600">Consumed: <strong>{previewUnits.toFixed(2)}</strong></span>
              <span className="font-black text-emerald-700">{formatPKR(previewCostPaisa)}</span>
            </div>
            <input
              value={utilNotes}
              onChange={(e) => setUtilNotes(e.target.value)}
              placeholder="Optional note (peak load, outage hours...)"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
            >
              + Save Meter Reading
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900">Energy Cost Breakdown & Reading Log</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              {(['ELECTRICITY_KWH', 'GAS_MMBTU_KG', 'DIESEL_LITERS', 'WATER_UNITS'] as UtilityType[]).map((u) => (
                <div key={u} className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[10px] font-bold uppercase text-slate-500">
                    {data?.utilityLabels[u]?.label || u}
                  </div>
                  <div className="text-sm font-black text-slate-900 mt-1">
                    {formatPKR(data?.costByUtility[u]?.costPaisa ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {data?.costByUtility[u]?.units ?? 0} {data?.utilityLabels[u]?.unit || ''}
                  </div>
                </div>
              ))}
            </div>

            {!data || data.utilityReadings.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No utility meter readings recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                      <th className="py-2 pr-2">Date</th>
                      <th className="py-2 pr-2">Meter</th>
                      <th className="py-2 pr-2">Prev → Curr</th>
                      <th className="py-2 pr-2">Consumed</th>
                      <th className="py-2">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.utilityReadings.map((r) => (
                      <tr key={r.id} className="border-b border-slate-100">
                        <td className="py-2 pr-2 font-mono text-[11px]">{r.readingDate}</td>
                        <td className="py-2 pr-2">
                          <div className="font-bold text-slate-800">{r.meterName}</div>
                          <div className="text-[10px] text-slate-500">{r.utilityType}</div>
                        </td>
                        <td className="py-2 pr-2 font-mono text-[11px]">
                          {r.previousReading} → {r.currentReading}
                        </td>
                        <td className="py-2 pr-2 font-bold">{r.consumedUnits}</td>
                        <td className="py-2 font-extrabold text-emerald-700">{formatPKR(r.totalCostPaisa)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: PREVENTIVE ALERTS */}
      {subTab === 'ALERTS' && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5">
          <h3 className="text-sm font-extrabold text-slate-900 mb-3">Preventive Maintenance & Warranty Alerts</h3>
          {!data || data.alerts.length === 0 ? (
            <div className="py-8 text-center text-xs text-emerald-700 font-semibold">
              All kitchen assets are up-to-date with zero overdue services or breakdowns.
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.alerts.map((al, idx) => (
                <div
                  key={`${al.assetId}-${al.alertType}-${idx}`}
                  className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                    al.severity === 'CRITICAL'
                      ? 'bg-rose-50 border-rose-200'
                      : al.severity === 'WARNING'
                      ? 'bg-amber-50 border-amber-200'
                      : 'bg-sky-50 border-sky-200'
                  }`}
                >
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">
                      [{al.severity}] {al.assetTag} · {al.assetName}
                    </div>
                    <div className="text-xs text-slate-700 mt-0.5">{al.message}</div>
                  </div>
                  <button
                    disabled={busy}
                    onClick={() => void handleQuickPreventiveTicket(al)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer"
                  >
                    + Create Ticket
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
