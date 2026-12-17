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
  Printer,
  RefreshCw,
  Send,
  ShoppingCart,
  Sparkles,
  Truck,
  Warehouse,
  BarChart3,
  Download,
} from 'lucide-react';
import type { StockMovement, SystemContextPayload, WarehouseLocation, WarehouseStockBalance, WarehouseTransferOrder } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import {
  printStockMovementA4,
  printStockMovementThermal,
  printStockTransferA4,
  printStockTransferThermal,
  receiptPrinterFor,
  resolveWarehouseLabel,
  stockDirectionLabel,
  stockMovementTypeLabel,
  stockTransferDirection,
  stockTransferStatusLabel,
} from '../utils/transferPrint.ts';

interface WarehouseOverviewPayload {
  totalStockValuationPaisa: number;
  warehouseCount: number;
  totalIngredientCount?: number;
  stockedIngredientCount?: number;
  zeroStockIngredientCount?: number;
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
  grns?: Array<{
    grnNumber: string; supplierName: string; vendorInvoiceNumber: string;
    warehouseName: string; status: string; lineCount: number;
    receivedLineCount: number; holdLineCount: number; totalPaisa: number;
    receivedValuePaisa: number; journalRef: string; receivedAt: string; receivedBy: string;
  }>;
  receivedGrnCount?: number;
  grnHoldLineCount?: number;
  inventoryItems?: Array<{
    ingredientId: string; name: string; unit: string; stockQty: number;
    mainWarehouseQty: number; avgCostPaisa: number; valuePaisa: number;
    purchaseQty: number | null; purchaseUnit: string | null;
    purchaseRatePaisa: number | null; vendorInvoiceNumber: string | null;
    grnNumber: string | null; grnStatus: string | null;
  }>;
  transfers: WarehouseTransferOrder[];
  movements?: StockMovement[];
}

interface WarehouseErpConsoleProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  embedded?: boolean;
}

export const WarehouseErpConsole: React.FC<WarehouseErpConsoleProps> = ({ ctx, onRefresh, embedded = false }) => {
  const [tab, setTab] = useState<'OVERVIEW' | 'REPORTS' | 'AUTO_PO' | 'GRN' | 'TRANSFERS' | 'BLIND_COUNT'>('OVERVIEW');
  const [overview, setOverview] = useState<WarehouseOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reportWarehouseId, setReportWarehouseId] = useState('ALL');
  const [reportSearch, setReportSearch] = useState('');
  const [reportOnlyNegative, setReportOnlyNegative] = useState(false);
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

  // Stock issue / return / transfer form (multi-line)
  const [trfKind, setTrfKind] = useState<WarehouseTransferOrder['kind']>('KITCHEN_REQUISITION');
  const [trfFromId, setTrfFromId] = useState('wh-main');
  const [trfToId, setTrfToId] = useState('wh-kitchen');
  const [trfLines, setTrfLines] = useState<Array<{ ingredientId: string; qty: string }>>([
    { ingredientId: ctx.ingredients[0]?.id || '', qty: '' },
  ]);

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
      notify('err', 'Failed to load Warehouse & Inventory overview.');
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
    const lines = trfLines
      .filter((l) => l.ingredientId && Number(l.qty) > 0)
      .map((l) => ({ ingredientId: l.ingredientId, requestedQty: Number(l.qty) }));
    if (lines.length === 0) return notify('err', 'Add at least one item with quantity.');
    if (trfFromId === trfToId) return notify('err', 'From and To warehouse must be different.');
    setBusy(true);
    try {
      const res = await fetch('/api/v1/warehouses/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromWarehouseId: trfFromId,
          toWarehouseId: trfToId,
          kind: trfKind,
          lines,
        }),
      });
      const data = await res.json();
      if (!res.ok) return notify('err', data.message || 'Transfer creation failed');
      notify('ok', `${stockMovementTypeLabel(trfKind)} ${data.transfer?.transferNo || ''} requested!`);
      setTrfLines([{ ingredientId: ctx.ingredients[0]?.id || '', qty: '' }]);
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const balanceOf = (warehouseId: string, ingredientId: string) =>
    overview?.balances.find((b) => b.warehouseId === warehouseId && b.ingredientId === ingredientId)
      ?.qtyOnHand;

  const handleTransferAction = async (transferId: string, action: 'approve' | 'issue' | 'receive') => {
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
      notify(
        'ok',
        action === 'approve'
          ? 'Note approved — ready to dispatch.'
          : action === 'issue'
            ? 'Stock dispatched (out of From warehouse, in transit).'
            : 'Stock received into To warehouse.'
      );
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handlePrintTransferA4 = (trf: WarehouseTransferOrder) => {
    printStockTransferA4(trf, overview?.warehouses, ctx.branchName);
  };

  const handlePrintTransferThermal = async (trf: WarehouseTransferOrder) => {
    const job = await printStockTransferThermal(
      trf,
      overview?.warehouses,
      ctx.branchName,
      receiptPrinterFor(ctx)
    );
    notify(job.printStatus === 'PRINTED' ? 'ok' : 'err', job.statusMessage);
  };

  const handlePrintMovementReceipt = async (movement: StockMovement) => {
    const job = await printStockMovementThermal(movement, ctx.branchName, receiptPrinterFor(ctx));
    notify(job.printStatus === 'PRINTED' ? 'ok' : 'err', job.statusMessage);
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

  const pendingPOs = (overview?.supplierPOs || []).filter((p) => p.status !== 'RECEIVED_GRN' && p.status !== 'GRN_HOLD');
  const selectedPo = pendingPOs.find((p) => p.id === selectedPoId);
  const grnSubtotalPaisa = Math.round((Number(grnQty) || 0) * (Number(grnRatePkr) || 0) * 100);
  const grnTaxPaisa = Math.round((grnSubtotalPaisa * (Number(grnTaxPct) || 0)) / 100);
  const grnTotalPaisa = grnSubtotalPaisa + grnTaxPaisa;

  return (
    <div className={embedded ? 'bg-[#F8FAFC] p-5 md:p-6' : 'h-full overflow-y-auto bg-[#F8FAFC] p-5 md:p-6'}>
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
              Warehouse &amp; Inventory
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
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Stock Valuation</p>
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
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">GRNs Received</p>
            <p className="text-lg font-bold font-mono-tabular text-emerald-700 mt-1">
              {overview?.receivedGrnCount || 0} Received{(overview?.grnHoldLineCount || 0) > 0 ? ` · ${overview?.grnHoldLineCount} Hold` : ''}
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
            { id: 'REPORTS', label: 'Inventory Reports', icon: BarChart3 },
            { id: 'AUTO_PO', label: 'Auto-Reorder POs', icon: ShoppingCart },
            { id: 'GRN', label: 'Receive GRN (Tax + Batch)', icon: PackagePlus },
            { id: 'TRANSFERS', label: 'Stock Issue / Return / Transfer', icon: ArrowRightLeft },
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
                        <span className="text-slate-400 block">Items in Stock</span>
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

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">All Inventory Items ({overview?.totalIngredientCount ?? ctx.ingredients.length})</h3>
                <p className="text-xs text-slate-500">{overview?.stockedIngredientCount ?? ctx.ingredients.filter((i)=>i.stockQty>0).length} items in stock · {overview?.zeroStockIngredientCount ?? ctx.ingredients.filter((i)=>!(i.stockQty>0)).length} items with zero stock. Purchasing stock is included in Main Warehouse.</p>
                <div className="max-h-96 overflow-auto border border-slate-100 rounded-lg">
                  <table className="w-full text-xs"><thead className="bg-slate-50 sticky top-0"><tr><th className="text-left p-2">Item</th><th className="text-left p-2">Unit</th><th className="text-right p-2">Pricing Quantity</th><th className="text-right p-2">Purchase Rate</th><th className="text-right p-2">Stock (Main)</th><th className="text-right p-2">Avg Cost</th><th className="text-right p-2">Stock Value</th><th className="text-left p-2">GRN</th></tr></thead>
                  <tbody>{(overview?.inventoryItems && overview.inventoryItems.length > 0 ? overview.inventoryItems : ctx.ingredients.map((ing) => ({ ingredientId: ing.id, name: ing.name, unit: ing.unit, stockQty: ing.stockQty, mainWarehouseQty: ing.stockQty, avgCostPaisa: ing.avgCostPaisa, valuePaisa: Math.round(ing.stockQty * ing.avgCostPaisa), purchaseQty: null, purchaseUnit: null, purchaseRatePaisa: null, vendorInvoiceNumber: null, grnNumber: null, grnStatus: null }))).map((ing)=>(<tr key={ing.ingredientId} className="border-t border-slate-100"><td className="p-2 font-medium">{ing.name}</td><td className="p-2">{ing.unit}</td><td className="p-2 text-right font-mono-tabular">{ing.purchaseQty !== null && ing.purchaseQty !== undefined ? `${ing.purchaseQty} ${ing.purchaseUnit || ''}` : '—'}</td><td className="p-2 text-right">{ing.purchaseRatePaisa ? formatPKR(ing.purchaseRatePaisa) : '—'}</td><td className="p-2 text-right font-mono-tabular">{ing.mainWarehouseQty}</td><td className="p-2 text-right">{ing.avgCostPaisa ? formatPKR(ing.avgCostPaisa) : '—'}</td><td className="p-2 text-right font-mono-tabular font-bold">{formatPKR(ing.valuePaisa)}</td><td className="p-2 font-mono">{ing.grnNumber || '—'}</td></tr>))}</tbody></table>
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">Goods Received Notes (GRN) — Vendor Bill → GRN → Main Warehouse → Ledger</h3>
                <p className="text-xs text-slate-500">Every vendor bill is received through a GRN into Main Warehouse; the ledger journal reference is shown for each receipt. Hold lines are not added to stock until identified.</p>
                {(overview?.grns || []).length === 0 ? (
                  <p className="text-xs text-slate-500">—</p>
                ) : (
                  <div className="overflow-x-auto"><table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500"><tr>
                      <th className="text-left p-2">GRN Number</th><th className="text-left p-2">Vendor Bill</th>
                      <th className="text-left p-2">Supplier</th><th className="text-left p-2">Warehouse</th>
                      <th className="text-right p-2">Lines Received</th><th className="text-right p-2">Received Value</th>
                      <th className="text-left p-2">Ledger</th><th className="text-left p-2">Status</th>
                    </tr></thead>
                    <tbody>{(overview?.grns || []).map((g) => (
                      <tr key={g.grnNumber} className="border-t border-slate-100">
                        <td className="p-2 font-mono font-bold">{g.grnNumber}</td>
                        <td className="p-2">{g.vendorInvoiceNumber || '—'}</td>
                        <td className="p-2">{g.supplierName}</td>
                        <td className="p-2">{g.warehouseName}</td>
                        <td className="p-2 text-right font-mono-tabular">{g.receivedLineCount}/{g.lineCount}{g.holdLineCount > 0 ? ` (${g.holdLineCount} hold)` : ''}</td>
                        <td className="p-2 text-right font-mono-tabular font-bold text-emerald-700">{formatPKR(g.receivedValuePaisa)}</td>
                        <td className="p-2 font-mono">{g.journalRef || '—'}</td>
                        <td className="p-2"><span className={`px-2 py-0.5 rounded-full font-semibold ${g.status === 'RECEIVED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{g.status === 'RECEIVED' ? 'Received' : g.status === 'RECEIVED_WITH_HOLD' ? 'Received · Hold lines' : 'Hold'}</span></td>
                      </tr>))}
                    </tbody></table></div>
                )}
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

        {tab === 'REPORTS' && (() => {
          const warehouses = overview?.warehouses || [];
          const rows = ctx.ingredients.flatMap((ing) => {
            const whs = reportWarehouseId === 'ALL' ? warehouses : warehouses.filter((w) => w.id === reportWarehouseId);
            return whs.map((wh) => {
              const bal = overview?.balances.find((b) => b.warehouseId === wh.id && b.ingredientId === ing.id);
              const qty = bal?.qtyOnHand ?? 0;
              const avg = bal?.avgCostPaisa || ing.avgCostPaisa || 0;
              return { ing, wh, qty, avg, value: Math.round(qty * avg), reorder: bal?.reorderPoint ?? ing.reorderLevel };
            });
          }).filter((r) => (!reportOnlyNegative || r.qty < 0) && (!reportSearch.trim() || r.ing.name.toLowerCase().includes(reportSearch.trim().toLowerCase())));
          const negativeRows = rows.filter((r) => r.qty < 0);
          const downloadCsv = () => {
            const csv = ['Warehouse,Item,Unit,Quantity,Avg Cost (PKR),Stock Value (PKR),Status',
              ...rows.map((r) => [r.wh.name, `"${r.ing.name.replace(/"/g, '""')}"`, r.ing.unit, r.qty, (r.avg / 100).toFixed(2), (r.value / 100).toFixed(2), r.qty < 0 ? 'NEGATIVE - REPLENISH' : r.qty <= r.reorder ? 'LOW' : 'OK'].join(','))].join('\n');
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
            a.download = 'inventory-report.csv'; a.click(); URL.revokeObjectURL(a.href);
          };
          return (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Inventory Reports — Warehouse Quantities</h3>
                  <p className="text-xs text-slate-500">Open any warehouse to see every item quantity. Negative quantity means the dish was served before stock reached that warehouse; replenish/transfer stock and it will settle.</p>
                </div>
                <button type="button" onClick={downloadCsv} className="px-3 py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> Download Report (CSV)</button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setReportWarehouseId('ALL')} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${reportWarehouseId === 'ALL' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>All Warehouses</button>
                {warehouses.map((wh) => (
                  <button key={wh.id} type="button" onClick={() => setReportWarehouseId(wh.id)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${reportWarehouseId === wh.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>{wh.name}</button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input value={reportSearch} onChange={(e) => setReportSearch(e.target.value)} placeholder="Search item…" className="border border-slate-300 rounded-lg px-3 py-2 text-xs w-56" />
                <label className="text-xs font-semibold text-rose-700 inline-flex items-center gap-1.5"><input type="checkbox" checked={reportOnlyNegative} onChange={(e) => setReportOnlyNegative(e.target.checked)} /> Negative stock only ({negativeRows.length})</label>
                <span className="text-xs text-slate-500">{rows.length} rows · Value {formatPKR(rows.reduce((sum, r) => sum + r.value, 0))}</span>
              </div>
              <div className="max-h-[32rem] overflow-auto border border-slate-100 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 sticky top-0"><tr><th className="text-left p-2">Warehouse</th><th className="text-left p-2">Item</th><th className="text-left p-2">Unit</th><th className="text-right p-2">Quantity</th><th className="text-right p-2">Avg Cost</th><th className="text-right p-2">Stock Value</th><th className="text-left p-2">Status</th></tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={`${r.wh.id}-${r.ing.id}`} className={`border-t border-slate-100 ${r.qty < 0 ? 'bg-rose-50' : ''}`}>
                      <td className="p-2">{r.wh.name}</td><td className="p-2 font-medium">{r.ing.name}</td><td className="p-2">{r.ing.unit}</td>
                      <td className={`p-2 text-right font-mono-tabular font-bold ${r.qty < 0 ? 'text-rose-700' : ''}`}>{r.qty}</td>
                      <td className="p-2 text-right">{formatPKR(r.avg)}</td><td className="p-2 text-right font-mono-tabular">{formatPKR(r.value)}</td>
                      <td className="p-2">{r.qty < 0 ? <span className="text-rose-700 font-bold">Negative — replenish</span> : r.qty <= r.reorder ? <span className="text-amber-700 font-semibold">Low</span> : 'OK'}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            </div>
          );
        })()}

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
                          {po.purchaseQty !== undefined ? `${po.purchaseQty} ${po.purchaseUnit || ''} (${po.qty} ${po.unit})` : `${po.qty} ${po.unit}`}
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
                            {po.status === 'RECEIVED_GRN' ? `${po.grnNumber || 'GRN'} · Received` : po.status === 'GRN_HOLD' ? `${po.grnNumber || 'GRN'} · Hold` : po.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {po.status !== 'RECEIVED_GRN' && po.status !== 'GRN_HOLD' && (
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

        {/* TAB 4: STOCK ISSUE / RETURN / TRANSFER + MOVEMENT HISTORY */}
        {tab === 'TRANSFERS' && (
          <div className="space-y-4">
            <form onSubmit={handleCreateTransfer} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Stock Issue / Return / Transfer Note</h3>
                <p className="text-xs text-slate-500">
                  Choose where stock goes from and to — Main, Kitchen, Barbecue or Bar. Flow: Requested → Approved → Dispatched → Received. Balances and ledger update on dispatch and receipt.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <label className="font-semibold text-slate-700">
                  Movement Type
                  <select
                    value={trfKind}
                    onChange={(e) => {
                      const kind = e.target.value as WarehouseTransferOrder['kind'];
                      setTrfKind(kind);
                      if (kind === 'RETURN_TO_MAIN') {
                        setTrfFromId('wh-kitchen');
                        setTrfToId('wh-main');
                      } else if (kind === 'KITCHEN_REQUISITION') {
                        setTrfFromId('wh-main');
                        setTrfToId('wh-kitchen');
                      }
                    }}
                    className="mt-1 w-full h-10 px-2.5 border border-slate-300 rounded-lg font-normal"
                  >
                    <option value="KITCHEN_REQUISITION">Stock Issue (to Kitchen)</option>
                    <option value="RETURN_TO_MAIN">Stock Return (wapas)</option>
                    <option value="INTER_BRANCH">Stock Transfer (warehouse to warehouse)</option>
                  </select>
                </label>
                <label className="font-semibold text-slate-700">
                  From Warehouse (stock yahan se jayega)
                  <select
                    value={trfFromId}
                    onChange={(e) => setTrfFromId(e.target.value)}
                    className="mt-1 w-full h-10 px-2.5 border border-slate-300 rounded-lg font-normal"
                  >
                    {(overview?.warehouses || []).map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="font-semibold text-slate-700">
                  To Warehouse (stock yahan aayega)
                  <select
                    value={trfToId}
                    onChange={(e) => setTrfToId(e.target.value)}
                    className="mt-1 w-full h-10 px-2.5 border border-slate-300 rounded-lg font-normal"
                  >
                    {(overview?.warehouses || []).map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="text-xs font-semibold text-indigo-700">
                {stockDirectionLabel(trfKind === 'RETURN_TO_MAIN' ? 'RETURN' : 'OUT')}:{' '}
                {resolveWarehouseLabel(trfFromId, overview?.warehouses)} →{' '}
                {resolveWarehouseLabel(trfToId, overview?.warehouses)}
              </p>
              <div className="space-y-2">
                {trfLines.map((line, idx) => {
                  const ing = ctx.ingredients.find((i) => i.id === line.ingredientId);
                  const fromBal = line.ingredientId ? balanceOf(trfFromId, line.ingredientId) : undefined;
                  const toBal = line.ingredientId ? balanceOf(trfToId, line.ingredientId) : undefined;
                  return (
                    <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs items-center">
                      <select
                        value={line.ingredientId}
                        onChange={(e) =>
                          setTrfLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, ingredientId: e.target.value } : l))
                          )
                        }
                        className="md:col-span-5 h-10 px-2.5 border border-slate-300 rounded-lg"
                        aria-label="Item"
                      >
                        <option value="">Select item...</option>
                        {ctx.ingredients.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} ({item.unit})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        value={line.qty}
                        onChange={(e) =>
                          setTrfLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, qty: e.target.value } : l))
                          )
                        }
                        placeholder="Qty"
                        className="md:col-span-2 h-10 px-3 border border-slate-300 rounded-lg font-mono-tabular"
                        aria-label="Quantity"
                      />
                      <span className="md:col-span-4 text-slate-500">
                        {ing
                          ? `Balance — From: ${fromBal ?? 0} ${ing.unit} · To: ${toBal ?? 0} ${ing.unit}`
                          : 'Select an item to see both balances.'}
                      </span>
                      <button
                        type="button"
                        disabled={trfLines.length <= 1}
                        onClick={() => setTrfLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="md:col-span-1 h-10 text-rose-700 font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setTrfLines((prev) => [...prev, { ingredientId: ctx.ingredients[0]?.id || '', qty: '' }])
                  }
                  className="h-10 px-4 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Add Item
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 px-5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  Request {stockMovementTypeLabel(trfKind)}
                </button>
              </div>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Stock Issue / Return / Transfer Notes</h3>
              {(overview?.transfers.length || 0) === 0 ? (
                <p className="text-xs text-slate-500">No stock issue, return or transfer notes yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {overview?.transfers.map((trf) => (
                    <div
                      key={trf.id}
                      className="p-3.5 border border-slate-200 rounded-lg space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-bold text-slate-900">
                            {trf.transferNo} · {stockMovementTypeLabel(trf.kind)} ·{' '}
                            {stockDirectionLabel(stockTransferDirection(trf))}
                          </p>
                          <p className="text-slate-600">
                            From: <strong>{resolveWarehouseLabel(trf.fromWarehouseId, overview?.warehouses)}</strong>{' '}
                            → To: <strong>{resolveWarehouseLabel(trf.toWarehouseId, overview?.warehouses)}</strong>
                          </p>
                          <p className="text-slate-500">
                            {trf.lines.length} line(s) · Value {formatPKR(trf.totalValuePaisa)} · Status:{' '}
                            <strong className="text-indigo-700">{stockTransferStatusLabel(trf.status)}</strong>
                            {trf.requestedBy ? ` · Requested by ${trf.requestedBy}` : ''}
                            {trf.approvedBy ? ` · Approved by ${trf.approvedBy}` : ''}
                            {trf.issuedBy ? ` · Issued by ${trf.issuedBy}` : ''}
                            {trf.receivedBy ? ` · Received by ${trf.receivedBy}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handlePrintTransferThermal(trf)}
                            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg cursor-pointer inline-flex items-center gap-1"
                          >
                            <Printer className="w-3.5 h-3.5" /> Print Receipt
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrintTransferA4(trf)}
                            className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-lg cursor-pointer inline-flex items-center gap-1"
                          >
                            <Printer className="w-3.5 h-3.5" /> Print A4
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePrintTransferThermal(trf)}
                            className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-lg cursor-pointer inline-flex items-center gap-1"
                          >
                            <Printer className="w-3.5 h-3.5" /> Print Thermal
                          </button>
                          {trf.status === 'REQUESTED' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleTransferAction(trf.id, 'approve')}
                              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg cursor-pointer"
                            >
                              Approve
                            </button>
                          )}
                          {(trf.status === 'REQUESTED' || trf.status === 'APPROVED') && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleTransferAction(trf.id, 'issue')}
                              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg cursor-pointer"
                            >
                              Dispatch Stock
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
                      <div className="overflow-x-auto">
                        <table className="w-full text-left">
                          <thead className="text-slate-500 border-b border-slate-100">
                            <tr>
                              <th className="py-1 pr-3">Item</th>
                              <th className="py-1 pr-3 text-right">Requested</th>
                              <th className="py-1 pr-3 text-right">Issued</th>
                              <th className="py-1 pr-3 text-right">Received</th>
                              <th className="py-1 pr-3 text-right">From Balance</th>
                              <th className="py-1 text-right">To Balance</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-50">
                            {trf.lines.map((line) => (
                              <tr key={line.ingredientId}>
                                <td className="py-1 pr-3 font-semibold text-slate-800">{line.ingredientName}</td>
                                <td className="py-1 pr-3 text-right font-mono-tabular">{line.requestedQty} {line.unit}</td>
                                <td className="py-1 pr-3 text-right font-mono-tabular">{line.issuedQty || '—'}{line.issuedQty ? ` ${line.unit}` : ''}</td>
                                <td className="py-1 pr-3 text-right font-mono-tabular">{line.receivedQty || '—'}{line.receivedQty ? ` ${line.unit}` : ''}</td>
                                <td className="py-1 pr-3 text-right font-mono-tabular">{balanceOf(trf.fromWarehouseId, line.ingredientId) ?? 0} {line.unit}</td>
                                <td className="py-1 text-right font-mono-tabular">{balanceOf(trf.toWarehouseId, line.ingredientId) ?? 0} {line.unit}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Stock Movement History</h3>
                <p className="text-xs text-slate-500">
                  Every issue, return, transfer and goods receipt — which warehouse stock left, where it went, and whether it came back. Print a receipt for any movement.
                </p>
              </div>
              {(overview?.movements?.length || 0) === 0 ? (
                <p className="text-xs text-slate-500">No stock movements recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {(overview?.movements || []).map((movement) => (
                    <div
                      key={movement.id}
                      className="p-3 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900">
                          {movement.reference} · {stockMovementTypeLabel(movement.movementType)} ·{' '}
                          <span className={movement.direction === 'IN' ? 'text-emerald-700' : movement.direction === 'RETURN' ? 'text-amber-700' : 'text-indigo-700'}>
                            {stockDirectionLabel(movement.direction)}
                          </span>{' '}
                          · {stockTransferStatusLabel(movement.status)}
                        </p>
                        <p className="text-slate-600">
                          From: <strong>{movement.fromLabel}</strong> → To: <strong>{movement.toLabel}</strong>
                        </p>
                        <p className="text-slate-500">
                          {movement.lines.map((l) => `${l.qty} ${l.unit} ${l.ingredientName}`).join(', ')}
                          {' · '}{formatPKR(movement.totalValuePaisa)}
                          {' · '}{new Date(movement.createdAt).toLocaleString('en-PK')}
                          {movement.issuedBy ? ` · Issued by ${movement.issuedBy}` : ''}
                          {movement.receivedBy ? ` · Received by ${movement.receivedBy}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handlePrintMovementReceipt(movement)}
                          className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg cursor-pointer inline-flex items-center gap-1"
                        >
                          <Printer className="w-3.5 h-3.5" /> Print Receipt
                        </button>
                        <button
                          type="button"
                          onClick={() => printStockMovementA4(movement, ctx.branchName)}
                          className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-lg cursor-pointer inline-flex items-center gap-1"
                        >
                          <Printer className="w-3.5 h-3.5" /> Print A4
                        </button>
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
