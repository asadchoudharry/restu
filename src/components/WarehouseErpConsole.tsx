import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Package,
  PackagePlus,
  Plus,
  RefreshCw,
  Send,
  ShoppingCart,
  Sparkles,
  Truck,
  Warehouse,
} from 'lucide-react';
import type { SystemContextPayload, WarehouseLocation, WarehouseStockBalance, WarehouseTransferOrder } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface WarehouseOverviewPayload {
  totalStockValuationPaisa: number;
  warehouseCount: number;
  pendingPoCount: number;
  inTransitTransferCount: number;
  lowStockForPoCount: number;
  kitchenReplenishmentCount: number;
  warehouses: Array<
    WarehouseLocation & {
      skuCount: number;
      totalValuationPaisa: number;
      lowStockCount: number;
    }
  >;
  balances: WarehouseStockBalance[];
  lowStockForPo: Array<{
    ingredientId: string;
    ingredientName: string;
    unit: string;
    currentStockQty: number;
    reorderLevel: number;
    suggestedOrderQty: number;
    estimatedCostPaisa: number;
  }>;
  kitchenReplenishmentSuggestions: Array<{
    ingredientId: string;
    ingredientName: string;
    unit: string;
    kitchenQty: number;
    kitchenParLevel: number;
    mainAvailableQty: number;
    suggestedTransferQty: number;
  }>;
  supplierPOs: SystemContextPayload['enterprise']['supplierPOs'];
  transfers: WarehouseTransferOrder[];
}

interface WarehouseErpConsoleProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

export const WarehouseErpConsole: React.FC<WarehouseErpConsoleProps> = ({ ctx, onRefresh }) => {
  const [tab, setTab] = useState<'OVERVIEW' | 'AUTO_PO' | 'GRN' | 'TRANSFERS' | 'BLIND_COUNT'>('OVERVIEW');
  const [overview, setOverview] = useState<WarehouseOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Add Warehouse form
  const [newWhCode, setNewWhCode] = useState('');
  const [newWhName, setNewWhName] = useState('');
  const [newWhType, setNewWhType] = useState<WarehouseLocation['type']>('COLD_STORAGE');
  const [newWhTemp, setNewWhTemp] = useState<WarehouseLocation['temperatureZone']>('CHILLER_0_4C');

  // Auto-PO form
  const [poSupplierName, setPoSupplierName] = useState('Al-Makkah Fresh Mandi Suppliers');
  const [poSupplierPhone, setPoSupplierPhone] = useState('0300-8824110');
  const [poSendWa, setPoSendWa] = useState(true);

  // GRN Receive modal/panel state
  const [selectedPoId, setSelectedPoId] = useState('');
  const [grnWarehouseId, setGrnWarehouseId] = useState('wh-main');
  const [grnQty, setGrnQty] = useState('');
  const [grnRatePkr, setGrnRatePkr] = useState('');
  const [grnTaxPct, setGrnTaxPct] = useState('18');
  const [grnPayMode, setGrnPayMode] = useState<'CREDIT_AP' | 'CASH_TILL'>('CREDIT_AP');
  const [grnLotNumber, setGrnLotNumber] = useState('');
  const [grnExpiryDate, setGrnExpiryDate] = useState(
    new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10)
  );

  // Manual Transfer form
  const [trfFromId, setTrfFromId] = useState('wh-main');
  const [trfToId, setTrfToId] = useState('wh-kitchen');
  const [trfIngId, setTrfIngId] = useState(ctx.ingredients[0]?.id || '');
  const [trfQty, setTrfQty] = useState('5');

  // Blind Stock Count state
  const [countWhId, setCountWhId] = useState('wh-main');
  const [blindInputs, setBlindInputs] = useState<Record<string, string>>({});
  const [countNotes, setCountNotes] = useState('');
  const [lastCountResult, setLastCountResult] = useState<{
    countRef: string;
    totalShortagePaisa: number;
    totalSurplusPaisa: number;
    varianceLines: Array<{
      ingredientName: string;
      unit: string;
      systemQty: number;
      physicalQty: number;
      deltaQty: number;
      variancePaisa: number;
    }>;
  } | null>(null);

  const notify = (kind: 'ok' | 'err', msg: string) => {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 4200);
  };

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/warehouse-ops/overview');
      if (res.ok) {
        const data = (await res.json()) as WarehouseOverviewPayload;
        setOverview(data);
        const firstPending = data.supplierPOs.find((p) => p.status !== 'RECEIVED_GRN');
        if (firstPending && !selectedPoId) {
          setSelectedPoId(firstPending.id);
          setGrnQty(String(firstPending.qty));
          setGrnRatePkr((firstPending.unitRatePaisa / 100).toFixed(2));
        }
      }
    } catch {
      notify('err', 'Failed to load Warehouse ERP overview.');
    } finally {
      setLoading(false);
    }
  }, [selectedPoId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWhCode.trim() || !newWhName.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/warehouses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: newWhCode.trim().toUpperCase(),
          name: newWhName.trim(),
          type: newWhType,
          temperatureZone: newWhTemp,
        }),
      });
      const data = await res.json();
      if (!res.ok) return notify('err', data.message || 'Could not create warehouse');
      setNewWhCode('');
      setNewWhName('');
      notify('ok', `Warehouse ${data.warehouse?.code || newWhCode} created!`);
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleAutoReplenishKitchen = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/warehouse-ops/auto-replenish-kitchen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok) return notify('err', data.message || 'No replenishment needed');
      if (data.context) onRefresh(data.context);
      notify('ok', `Auto-Replenish ${data.transfer.transferNo} created (${data.transfer.lines.length} items)!`);
      setTab('TRANSFERS');
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateAutoPos = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/warehouse-ops/po/generate-auto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierName: poSupplierName,
          supplierPhone: poSupplierPhone,
          sendWhatsApp: poSendWa,
        }),
      });
      const data = await res.json();
      if (!res.ok) return notify('err', data.message || 'Could not generate POs');
      if (data.context) onRefresh(data.context);
      notify(
        'ok',
        `Generated ${data.createdCount} Auto-POs${data.whatsAppQueued ? ' + WhatsApp PO sent to supplier!' : ''}`
      );
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleReceiveGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPoId) return notify('err', 'Select a pending Purchase Order first.');
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/warehouse-ops/po/${selectedPoId}/receive-grn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouseId: grnWarehouseId,
          receivedQty: Number(grnQty) || undefined,
          unitRatePkr: Number(grnRatePkr) || undefined,
          purchaseTaxRatePct: Number(grnTaxPct) || 0,
          paymentMode: grnPayMode,
          lotNumber: grnLotNumber.trim() || undefined,
          expiryDate: grnExpiryDate || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) return notify('err', data.message || 'GRN receiving failed');
      if (data.context) onRefresh(data.context);
      notify(
        'ok',
        `Posted ${data.grnNumber} into ${data.warehouseCode} (Input Tax ${formatPKR(data.inputTaxPaisa)} → GL 1150)!`
      );
      setSelectedPoId('');
      setGrnLotNumber('');
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trfIngId || !(Number(trfQty) > 0)) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/warehouses/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromWarehouseId: trfFromId,
          toWarehouseId: trfToId,
          lines: [{ ingredientId: trfIngId, requestedQty: Number(trfQty) }],
        }),
      });
      const data = await res.json();
      if (!res.ok) return notify('err', data.message || 'Transfer creation failed');
      notify('ok', `Store Issue Note ${data.transfer?.transferNo || ''} requested!`);
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleTransferAction = async (transferId: string, action: 'issue' | 'receive') => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/warehouses/transfers/${transferId}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) return notify('err', data.message || `Transfer ${action} failed`);
      if (data.context) onRefresh(data.context);
      notify('ok', `Transfer ${action === 'issue' ? 'issued (In-Transit)' : 'received into destination warehouse'}!`);
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitBlindCount = async () => {
    const counts = Object.entries(blindInputs)
      .filter(([, v]) => v.trim() !== '' && Number.isFinite(Number(v)))
      .map(([ingredientId, v]) => ({ ingredientId, physicalQty: Number(v) }));
    if (counts.length === 0) return notify('err', 'Enter at least one physical counted quantity.');
    setBusy(true);
    try {
      const res = await fetch('/api/v1/warehouse-ops/stock-count', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouseId: countWhId,
          counts,
          notes: countNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) return notify('err', data.message || 'Blind count failed');
      if (data.context) onRefresh(data.context);
      setLastCountResult(data);
      setBlindInputs({});
      notify('ok', `Blind count ${data.countRef} posted! Variance GL automatically balanced.`);
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const pendingPOs = (overview?.supplierPOs || []).filter((p) => p.status !== 'RECEIVED_GRN');
  const selectedPo = pendingPOs.find((p) => p.id === selectedPoId);
  const grnSubtotalPaisa = Math.round((Number(grnQty) || 0) * (Number(grnRatePkr) || 0) * 100);
  const grnTaxPaisa = Math.round((grnSubtotalPaisa * (Number(grnTaxPct) || 0)) / 100);
  const grnTotalPaisa = grnSubtotalPaisa + grnTaxPaisa;

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-5 md:p-6">
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 text-white text-sm font-semibold rounded-xl shadow-lg ${
            toast.kind === 'ok' ? 'bg-emerald-800' : 'bg-rose-700'
          }`}
        >
          {toast.msg}
        </div>
      )}

      <div className="max-w-7xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <Warehouse className="w-6 h-6 text-indigo-600" />
              Warehouse ERP &amp; Procurement Command Center
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Multi-Warehouse Stock, Kitchen Par-Level Auto-Replenishment, WhatsApp Auto-PO, GRN with Odoo Purchase Input Tax (GL 1150) &amp; Blind Variance Counts
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/api/v1/import/templates/master_all/download?mode=export_live"
              download
              className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"
            >
              Export Live Stock (.xlsx)
            </a>
            <button
              type="button"
              disabled={busy}
              onClick={handleAutoReplenishKitchen}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-Replenish Kitchen
            </button>
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="p-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-slate-600 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Stock Value</p>
            <p className="text-lg font-bold font-mono-tabular text-slate-900 mt-1">
              {formatPKR(overview?.totalStockValuationPaisa || 0)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Warehouses</p>
            <p className="text-lg font-bold font-mono-tabular text-indigo-700 mt-1">
              {overview?.warehouseCount || 0} Active
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Low-Stock (PO Needed)</p>
            <p className="text-lg font-bold font-mono-tabular text-amber-600 mt-1">
              {overview?.lowStockForPoCount || 0} SKUs
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Pending POs (GRN)</p>
            <p className="text-lg font-bold font-mono-tabular text-emerald-700 mt-1">
              {overview?.pendingPoCount || 0} Open
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Kitchen Par Alerts</p>
            <p className="text-lg font-bold font-mono-tabular text-rose-600 mt-1">
              {overview?.kitchenReplenishmentCount || 0} Items
            </p>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap gap-1.5 bg-slate-200/70 p-1 rounded-xl w-fit">
          {[
            { id: 'OVERVIEW', label: 'Warehouses & Par Alerts', icon: Building2 },
            { id: 'AUTO_PO', label: 'Auto-Reorder POs', icon: ShoppingCart },
            { id: 'GRN', label: 'Receive GRN (Tax + Batch)', icon: PackagePlus },
            { id: 'TRANSFERS', label: 'Store Transfers (SIN)', icon: ArrowRightLeft },
            { id: 'BLIND_COUNT', label: 'Blind Stock Count', icon: ClipboardCheck },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as typeof tab)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  tab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: OVERVIEW & WAREHOUSES */}
        {tab === 'OVERVIEW' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(overview?.warehouses || []).map((wh) => (
                  <div key={wh.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono font-bold px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded">
                        {wh.code}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">{wh.temperatureZone}</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">{wh.name}</h3>
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                      <div>
                        <span className="text-slate-400 block">SKUs</span>
                        <span className="font-bold text-slate-800">{wh.skuCount}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Valuation</span>
                        <span className="font-bold font-mono-tabular text-emerald-700">
                          {formatPKR(wh.totalValuationPaisa)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Low Alerts</span>
                        <span className={`font-bold ${wh.lowStockCount > 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                          {wh.lowStockCount}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Kitchen Par-Level Replenishment Suggestions */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Kitchen Par-Level Auto-Replenishment Queue</h3>
                    <p className="text-xs text-slate-500">
                      Items below 60% par level in Kitchen Warehouse that have stock available in Main Warehouse
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || (overview?.kitchenReplenishmentSuggestions.length || 0) === 0}
                    onClick={handleAutoReplenishKitchen}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-40"
                  >
                    Create SIN Transfer Now
                  </button>
                </div>
                {(overview?.kitchenReplenishmentSuggestions.length || 0) === 0 ? (
                  <p className="text-xs text-emerald-700 bg-emerald-50 px-3 py-2 rounded-lg font-medium">
                    Kitchen warehouse is currently stocked above par threshold.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3">Ingredient</th>
                          <th className="py-2 px-3">Kitchen On-Hand</th>
                          <th className="py-2 px-3">Par Level</th>
                          <th className="py-2 px-3">Main Available</th>
                          <th className="py-2 px-3 text-right">Suggested Transfer</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {overview?.kitchenReplenishmentSuggestions.map((row) => (
                          <tr key={row.ingredientId}>
                            <td className="py-2 px-3 font-semibold text-slate-800">{row.ingredientName}</td>
                            <td className="py-2 px-3 text-rose-600 font-mono-tabular">
                              {row.kitchenQty} {row.unit}
                            </td>
                            <td className="py-2 px-3 font-mono-tabular">
                              {row.kitchenParLevel} {row.unit}
                            </td>
                            <td className="py-2 px-3 font-mono-tabular text-emerald-700">
                              {row.mainAvailableQty} {row.unit}
                            </td>
                            <td className="py-2 px-3 text-right font-bold font-mono-tabular text-indigo-700">
                              +{row.suggestedTransferQty} {row.unit}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Right: Create New Warehouse */}
            <form onSubmit={handleCreateWarehouse} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 h-fit">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-indigo-600" />
                Add New Warehouse / Store
              </h3>
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Warehouse Code</label>
                  <input
                    value={newWhCode}
                    onChange={(e) => setNewWhCode(e.target.value)}
                    placeholder="e.g. WH-FREEZER-2"
                    className="w-full h-9 px-3 border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Warehouse Name</label>
                  <input
                    value={newWhName}
                    onChange={(e) => setNewWhName(e.target.value)}
                    placeholder="e.g. Deep Freezer Meat Vault"
                    className="w-full h-9 px-3 border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Type</label>
                  <select
                    value={newWhType}
                    onChange={(e) => setNewWhType(e.target.value as WarehouseLocation['type'])}
                    className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
                  >
                    <option value="MAIN_WAREHOUSE">Main Warehouse</option>
                    <option value="COLD_STORAGE">Cold Storage</option>
                    <option value="FREEZER">Deep Freezer</option>
                    <option value="KITCHEN_STORE">Kitchen Sub-Store</option>
                    <option value="BAR_STORE">Beverage / Bar Store</option>
                    <option value="CENTRAL_COMMISSARY">Central Commissary</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Temperature Zone</label>
                  <select
                    value={newWhTemp}
                    onChange={(e) => setNewWhTemp(e.target.value as WarehouseLocation['temperatureZone'])}
                    className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
                  >
                    <option value="AMBIENT">Ambient (Dry)</option>
                    <option value="CHILLER_0_4C">Chiller (0°C to 4°C)</option>
                    <option value="FREEZER_MINUS_18C">Freezer (-18°C)</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-10 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg cursor-pointer"
                >
                  Create Warehouse Location
                </button>
              </div>
            </form>
          </div>
        )}

        {/* TAB 2: AUTO-REORDER POs */}
        {tab === 'AUTO_PO' && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">1-Click Auto-Reorder PO Generator + WhatsApp Supplier Dispatch</h3>
                  <p className="text-xs text-slate-500">
                    Scans ingredients at or below reorder level and generates Purchase Orders with optional Sendqon WhatsApp alert
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGenerateAutoPos}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Generate Auto-POs ({overview?.lowStockForPoCount || 0} Low Items)
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <input
                  value={poSupplierName}
                  onChange={(e) => setPoSupplierName(e.target.value)}
                  placeholder="Supplier Name"
                  className="h-9 px-3 border border-slate-300 rounded-lg"
                />
                <input
                  value={poSupplierPhone}
                  onChange={(e) => setPoSupplierPhone(e.target.value)}
                  placeholder="Supplier WhatsApp Phone (0300-...)"
                  className="h-9 px-3 border border-slate-300 rounded-lg"
                />
                <label className="flex items-center gap-2 px-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={poSendWa}
                    onChange={(e) => setPoSendWa(e.target.checked)}
                    className="rounded"
                  />
                  <span className="font-semibold text-slate-700">Send WhatsApp Auto-PO via Sendqon</span>
                </label>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Active &amp; Historical Supplier Purchase Orders</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">PO #</th>
                      <th className="py-2 px-3">Supplier</th>
                      <th className="py-2 px-3">Ingredient</th>
                      <th className="py-2 px-3">Qty</th>
                      <th className="py-2 px-3">Total</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(overview?.supplierPOs || []).map((po) => (
                      <tr key={po.id}>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900">{po.poNumber}</td>
                        <td className="py-2.5 px-3 text-slate-700">{po.supplierName}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-800">{po.ingredientName}</td>
                        <td className="py-2.5 px-3 font-mono-tabular">
                          {po.qty} {po.unit}
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular font-semibold">{formatPKR(po.totalPaisa)}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              po.status === 'RECEIVED_GRN'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {po.status === 'RECEIVED_GRN' ? `GRN ${po.grnNumber || 'Posted'}` : po.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {po.status !== 'RECEIVED_GRN' && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPoId(po.id);
                                setGrnQty(String(po.qty));
                                setGrnRatePkr((po.unitRatePaisa / 100).toFixed(2));
                                setTab('GRN');
                              }}
                              className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md font-semibold cursor-pointer"
                            >
                              Receive GRN
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: RECEIVE GRN WITH PURCHASE INPUT TAX & BATCH */}
        {tab === 'GRN' && (
          <form onSubmit={handleReceiveGrn} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Goods Received Note (GRN) — Warehouse Placement, FEFO Batch &amp; Odoo Purchase Input Tax (GL 1150)
              </h3>
              <p className="text-xs text-slate-500">
                Automatically updates weighted-average cost, registers FEFO lot expiry, and posts balanced Double-Entry GL
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Pending Purchase Order</label>
                <select
                  value={selectedPoId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedPoId(id);
                    const found = pendingPOs.find((p) => p.id === id);
                    if (found) {
                      setGrnQty(String(found.qty));
                      setGrnRatePkr((found.unitRatePaisa / 100).toFixed(2));
                    }
                  }}
                  className="w-full h-10 px-2.5 border border-slate-300 rounded-lg"
                >
                  <option value="">Select open PO...</option>
                  {pendingPOs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.poNumber} · {p.ingredientName} ({p.qty} {p.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Target Warehouse</label>
                <select
                  value={grnWarehouseId}
                  onChange={(e) => setGrnWarehouseId(e.target.value)}
                  className="w-full h-10 px-2.5 border border-slate-300 rounded-lg"
                >
                  {(overview?.warehouses || []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Payment Mode</label>
                <select
                  value={grnPayMode}
                  onChange={(e) => setGrnPayMode(e.target.value as 'CREDIT_AP' | 'CASH_TILL')}
                  className="w-full h-10 px-2.5 border border-slate-300 rounded-lg"
                >
                  <option value="CREDIT_AP">Supplier Credit (GL 2000 AP)</option>
                  <option value="CASH_TILL">Cash from Till (GL 1001 Cash)</option>
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Received Qty ({selectedPo?.unit || 'unit'})</label>
                <input
                  type="number"
                  step="0.01"
                  value={grnQty}
                  onChange={(e) => setGrnQty(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg font-mono-tabular"
                  required
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Unit Rate (PKR)</label>
                <input
                  type="number"
                  step="0.01"
                  value={grnRatePkr}
                  onChange={(e) => setGrnRatePkr(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg font-mono-tabular"
                  required
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Purchase Input Tax % (GL 1150)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="35"
                  value={grnTaxPct}
                  onChange={(e) => setGrnTaxPct(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">FEFO Lot / Batch #</label>
                <input
                  value={grnLotNumber}
                  onChange={(e) => setGrnLotNumber(e.target.value)}
                  placeholder="e.g. LOT-2026-A1"
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Batch Expiry Date</label>
                <input
                  type="date"
                  value={grnExpiryDate}
                  onChange={(e) => setGrnExpiryDate(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Live Double-Entry GL Preview */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 font-mono-tabular">
                <p className="font-bold text-slate-800">Live Double-Entry GL Preview:</p>
                <p className="text-slate-600">
                  Dr 1301 Inventory: <strong>{formatPKR(grnSubtotalPaisa)}</strong> · Dr 1150 Purchase Input Tax:{' '}
                  <strong className="text-indigo-700">{formatPKR(grnTaxPaisa)}</strong> → Cr{' '}
                  {grnPayMode === 'CASH_TILL' ? '1001 Cash' : '2000 Supplier AP'}:{' '}
                  <strong className="text-emerald-700">{formatPKR(grnTotalPaisa)}</strong>
                </p>
              </div>
              <button
                type="submit"
                disabled={busy || !selectedPoId}
                className="px-5 h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg cursor-pointer disabled:opacity-40"
              >
                Post GRN &amp; Book Input Tax GL
              </button>
            </div>
          </form>
        )}

        {/* TAB 4: STORE TRANSFERS (SIN) */}
        {tab === 'TRANSFERS' && (
          <div className="space-y-4">
            <form onSubmit={handleCreateTransfer} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Create Store Issue Note (Warehouse → Kitchen Transfer)</h3>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs">
                <select
                  value={trfFromId}
                  onChange={(e) => setTrfFromId(e.target.value)}
                  className="h-10 px-2.5 border border-slate-300 rounded-lg"
                >
                  {(overview?.warehouses || []).map((w) => (
                    <option key={w.id} value={w.id}>
                      From: {w.code}
                    </option>
                  ))}
                </select>
                <select
                  value={trfToId}
                  onChange={(e) => setTrfToId(e.target.value)}
                  className="h-10 px-2.5 border border-slate-300 rounded-lg"
                >
                  {(overview?.warehouses || []).map((w) => (
                    <option key={w.id} value={w.id}>
                      To: {w.code}
                    </option>
                  ))}
                </select>
                <select
                  value={trfIngId}
                  onChange={(e) => setTrfIngId(e.target.value)}
                  className="h-10 px-2.5 border border-slate-300 rounded-lg"
                >
                  {ctx.ingredients.map((ing) => (
                    <option key={ing.id} value={ing.id}>
                      {ing.name} ({ing.unit})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.1"
                  value={trfQty}
                  onChange={(e) => setTrfQty(e.target.value)}
                  placeholder="Qty"
                  className="h-10 px-3 border border-slate-300 rounded-lg font-mono-tabular"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg cursor-pointer"
                >
                  Request SIN Transfer
                </button>
              </div>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Active &amp; Completed Store Issue Notes</h3>
              {(overview?.transfers.length || 0) === 0 ? (
                <p className="text-xs text-slate-500">No warehouse transfers yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {overview?.transfers.map((trf) => (
                    <div
                      key={trf.id}
                      className="p-3.5 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900">
                          {trf.transferNo} · {trf.fromWarehouseId} → {trf.toWarehouseId}
                        </p>
                        <p className="text-slate-500">
                          {trf.lines.length} line(s) · Value {formatPKR(trf.totalValuePaisa)} · Status:{' '}
                          <strong className="text-indigo-700">{trf.status}</strong>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {trf.status === 'REQUESTED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleTransferAction(trf.id, 'issue')}
                            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            Issue Stock (Dispatch)
                          </button>
                        )}
                        {trf.status === 'ISSUED_IN_TRANSIT' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleTransferAction(trf.id, 'receive')}
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg cursor-pointer"
                          >
                            Receive at Destination
                          </button>
                        )}
                        {trf.status === 'RECEIVED' && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-4 h-4" /> Completed
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: BLIND STOCK COUNT & VARIANCE GL */}
        {tab === 'BLIND_COUNT' && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Blind Physical Stock Count &amp; Auto Variance GL (5101 Shrinkage / 4902 Audit Gain)
                </h3>
                <p className="text-xs text-slate-500">
                  System quantities are hidden during entry to prevent bias. Exact variance is revealed and posted to GL upon submission.
                </p>
              </div>
              <select
                value={countWhId}
                onChange={(e) => setCountWhId(e.target.value)}
                className="h-9 px-3 border border-slate-300 rounded-lg text-xs font-semibold"
              >
                {(overview?.warehouses || []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {ctx.ingredients.slice(0, 18).map((ing) => (
                <div key={ing.id} className="p-3 border border-slate-200 rounded-lg flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold text-slate-800">{ing.name}</p>
                    <p className="text-[11px] text-slate-400">System Qty: ••• (Blind)</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Count"
                      value={blindInputs[ing.id] ?? ''}
                      onChange={(e) => setBlindInputs((prev) => ({ ...prev, [ing.id]: e.target.value }))}
                      className="w-20 h-8 px-2 border border-slate-300 rounded-md font-mono-tabular text-right"
                    />
                    <span className="text-slate-500 w-7">{ing.unit}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <input
                value={countNotes}
                onChange={(e) => setCountNotes(e.target.value)}
                placeholder="Audit note (e.g., Night Shift Blind Check)"
                className="flex-1 min-w-[220px] h-10 px-3 border border-slate-300 rounded-lg text-xs"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleSubmitBlindCount}
                className="px-5 h-10 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Submit Blind Count &amp; Post Variance GL
              </button>
            </div>

            {lastCountResult && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2 text-xs">
                <div className="flex items-center justify-between font-bold text-amber-900">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    Variance Report — {lastCountResult.countRef}
                  </span>
                  <span className="font-mono-tabular">
                    Shortage (GL 5101): {formatPKR(lastCountResult.totalShortagePaisa)} · Surplus (GL 4902):{' '}
                    {formatPKR(lastCountResult.totalSurplusPaisa)}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {lastCountResult.varianceLines.map((vl) => (
                    <div key={vl.ingredientName} className="bg-white px-2.5 py-1.5 rounded border border-amber-100 flex justify-between">
                      <span className="font-medium text-slate-800">{vl.ingredientName}</span>
                      <span className="font-mono-tabular">
                        Sys {vl.systemQty} → Phys {vl.physicalQty} ({vl.deltaQty >= 0 ? '+' : ''}
                        {vl.deltaQty} {vl.unit})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
