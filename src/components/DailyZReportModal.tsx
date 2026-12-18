import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  FileText,
  Printer,
  Receipt,
  X,
} from 'lucide-react';
import type { Order, SystemContextPayload, ZReportSnapshot } from '../types/rektrs.ts';
import { hardwareHub } from '../lib/hardware-hub.ts';
import { formatPKR, isDigitalTender, isTenantTaxConfigured, taxRatePctLabel } from '../utils/money.ts';

interface DailyZReportModalProps {
  ctx: SystemContextPayload;
  initialReportId?: string | null;
  onClose: () => void;
  onRefresh: (next: SystemContextPayload) => void;
  onOpenBlindCount: () => void;
  onNotify: (kind: 'ok' | 'err', msg: string) => void;
}

interface TaxSlabRow {
  id: string;
  label: string;
  rateLabel: string;
  billCount: number;
  taxableBasePaisa: number;
  taxPaisa: number;
}

function computeTaxBreakdown(
  orders: Order[],
  dualTaxActive: boolean,
  zatcaActive: boolean,
  taxConfig?: { cashTaxBps?: number; digitalTaxBps?: number; taxAuthority?: string } | null
): {
  slabs: TaxSlabRow[];
  totalTaxablePaisa: number;
  totalTaxPaisa: number;
  blendedRatePct: number;
} {
  let cashBase = 0;
  let cashTax = 0;
  let cashBills = 0;

  let digitalBase = 0;
  let digitalTax = 0;
  let digitalBills = 0;

  let zatcaBase = 0;
  let zatcaTax = 0;
  let zatcaBills = 0;

  let exemptBase = 0;
  let exemptBills = 0;

  for (const ord of orders) {
    const netBase = Math.max(0, ord.subtotalPaisa - ord.discountPaisa);
    if (ord.taxPaisa <= 0 || ord.taxRateLabel.toLowerCase().includes('exempt')) {
      exemptBase += netBase;
      exemptBills += 1;
      continue;
    }

    if (zatcaActive || ord.taxRateLabel.toLowerCase().includes('zatca')) {
      zatcaBase += netBase;
      zatcaTax += ord.taxPaisa;
      zatcaBills += 1;
      continue;
    }

    if (!dualTaxActive) {
      cashBase += netBase;
      cashTax += ord.taxPaisa;
      cashBills += 1;
      continue;
    }

    let digitalTender = 0;
    let cashTender = 0;
    for (const t of ord.tenders) {
      if (t.amountPaisa <= 0) continue;
      if (isDigitalTender(t.method)) {
        digitalTender += t.amountPaisa;
      } else {
        cashTender += Math.max(0, t.method === 'CASH' ? t.amountPaisa - ord.changeDuePaisa : t.amountPaisa);
      }
    }

    const totalTender = digitalTender + cashTender;
    if (totalTender <= 0 || digitalTender === 0) {
      cashBase += netBase;
      cashTax += ord.taxPaisa;
      cashBills += 1;
    } else if (cashTender === 0) {
      digitalBase += netBase;
      digitalTax += ord.taxPaisa;
      digitalBills += 1;
    } else {
      const digitalRatio = digitalTender / totalTender;
      const dBase = Math.round(netBase * digitalRatio);
      const cBase = netBase - dBase;
      const dTaxEst = Math.round((dBase * (taxConfig?.digitalTaxBps || 0)) / 10000);
      const cTaxEst = Math.round((cBase * (taxConfig?.cashTaxBps || 0)) / 10000);
      const estSum = dTaxEst + cTaxEst;
      const dTax = estSum > 0 ? Math.round((ord.taxPaisa * dTaxEst) / estSum) : Math.round(ord.taxPaisa * digitalRatio);
      const cTax = ord.taxPaisa - dTax;

      digitalBase += dBase;
      digitalTax += dTax;
      digitalBills += 1;

      cashBase += cBase;
      cashTax += cTax;
      cashBills += 1;
    }
  }

  const slabs: TaxSlabRow[] = [];
  const authority = taxConfig?.taxAuthority && taxConfig.taxAuthority !== 'NONE' ? taxConfig.taxAuthority : 'Tax';
  if (zatcaActive || zatcaBills > 0) {
    slabs.push({
      id: 'zatca',
      label: 'ZATCA Phase-2 Standard VAT',
      rateLabel: taxRatePctLabel(taxConfig?.cashTaxBps),
      billCount: zatcaBills,
      taxableBasePaisa: zatcaBase,
      taxPaisa: zatcaTax,
    });
  } else if (dualTaxActive) {
    slabs.push({
      id: 'cash',
      label: `${authority} Cash & Credit Slab`,
      rateLabel: taxRatePctLabel(taxConfig?.cashTaxBps),
      billCount: cashBills,
      taxableBasePaisa: cashBase,
      taxPaisa: cashTax,
    });
    slabs.push({
      id: 'digital',
      label: `${authority} Digital Slab (Card / Raast / Wallets)`,
      rateLabel: taxRatePctLabel(taxConfig?.digitalTaxBps),
      billCount: digitalBills,
      taxableBasePaisa: digitalBase,
      taxPaisa: digitalTax,
    });
  } else if (cashTax > 0 || cashBills > 0) {
    slabs.push({
      id: 'cash',
      label: 'Standard Sales Tax',
      rateLabel: taxRatePctLabel(taxConfig?.cashTaxBps),
      billCount: cashBills,
      taxableBasePaisa: cashBase,
      taxPaisa: cashTax,
    });
  }

  if (exemptBills > 0) {
    slabs.push({
      id: 'exempt-0',
      label: 'Exempt / Zero-Rated Sales',
      rateLabel: '',
      billCount: exemptBills,
      taxableBasePaisa: exemptBase,
      taxPaisa: 0,
    });
  }

  const totalTaxablePaisa = slabs.reduce((s, r) => s + r.taxableBasePaisa, 0);
  const totalTaxPaisa = slabs.reduce((s, r) => s + r.taxPaisa, 0);
  const blendedRatePct =
    totalTaxablePaisa > 0 ? Number(((totalTaxPaisa / totalTaxablePaisa) * 100).toFixed(2)) : 0;

  return { slabs, totalTaxablePaisa, totalTaxPaisa, blendedRatePct };
}

export const DailyZReportModal: React.FC<DailyZReportModalProps> = ({
  ctx,
  initialReportId,
  onClose,
  onRefresh,
  onOpenBlindCount,
  onNotify,
}) => {
  const hasOpenShift = Boolean(ctx.shift && ctx.shift.status === 'OPEN');
  const [selectedSource, setSelectedSource] = useState<string>(
    initialReportId || (hasOpenShift ? 'LIVE' : ctx.zReports[0]?.id || 'LIVE')
  );
  const [layoutMode, setLayoutMode] = useState<'A4' | 'THERMAL'>('THERMAL');
  const [sealing, setSealing] = useState(false);
  const [sealError, setSealError] = useState<string | null>(null);

  const taxConfigured = isTenantTaxConfigured(ctx.taxConfig, ctx.enterpriseProfile);
  const dualTaxActive = taxConfigured && ctx.modules.some(
    (m) => (m.id === 'P-01' || m.id === 'P-02' || m.id === 'P-03') && m.active
  );
  const zatcaActive = taxConfigured && ctx.modules.some((m) => m.id === 'P-09' && m.active);
  const fiscalAuthorityLabel = !taxConfigured
    ? 'No Tax Configured'
    : zatcaActive
    ? `ZATCA Phase-2 (${taxRatePctLabel(ctx.taxConfig?.cashTaxBps)} VAT)`
    : dualTaxActive
    ? `${ctx.taxConfig?.taxAuthority || 'Tax'} Dual-Tax (${taxRatePctLabel(ctx.taxConfig?.cashTaxBps)} Cash / ${taxRatePctLabel(ctx.taxConfig?.digitalTaxBps)} Digital)`
    : `${ctx.taxConfig?.taxAuthority || 'Tax'} Fiscal Tax (${taxRatePctLabel(ctx.taxConfig?.cashTaxBps)})`;

  const activeSealed: ZReportSnapshot | null = useMemo(() => {
    if (selectedSource === 'LIVE') return null;
    return ctx.zReports.find((z) => z.id === selectedSource) || ctx.zReports[0] || null;
  }, [selectedSource, ctx.zReports]);

  // Live current shift metrics matching server computeShiftCashSummary()
  const liveSnapshot = useMemo(() => {
    const shift = ctx.shift;
    const shiftOrders = shift
      ? ctx.orders.filter((o) => o.shiftId === shift.id)
      : ctx.orders;
    const paidOrders = shiftOrders.filter((o) => o.status === 'PAID');
    const voidedOrders = shiftOrders.filter((o) => o.status === 'VOIDED');
    const refundedOrders = shiftOrders.filter((o) => o.status === 'REFUNDED');

    let grossSalesPaisa = 0;
    let discountsPaisa = 0;
    let taxPaisa = 0;
    let serviceChargePaisa = 0;
    let tipPaisa = 0;
    let deliveryFeePaisa = 0;
    let cashSalesPaisa = 0;
    let digitalSalesPaisa = 0;
    let udhaarSalesPaisa = 0;

    for (const ord of paidOrders) {
      // Gross includes service charges (server computeShiftCashSummary
      // definition) so live preview and sealed Z always reconcile:
      // Gross - Discount - Tax = Net; Net + Tax = Total Collected.
      grossSalesPaisa += ord.subtotalPaisa + ord.taxPaisa + (ord.serviceChargePaisa || 0);
      serviceChargePaisa += ord.serviceChargePaisa || 0;
      discountsPaisa += ord.discountPaisa;
      taxPaisa += ord.taxPaisa;
      tipPaisa += ord.tipPaisa;
      deliveryFeePaisa += ord.deliveryFeePaisa;
      for (const t of ord.tenders) {
        if (t.method === 'CASH') {
          cashSalesPaisa += Math.max(0, t.amountPaisa - ord.changeDuePaisa);
        } else if (t.method === 'UDHAAR' || t.method === 'CORPORATE_KHATA') {
          udhaarSalesPaisa += t.amountPaisa;
        } else {
          digitalSalesPaisa += t.amountPaisa;
        }
      }
    }

    let payInPaisa = 0;
    let payOutPaisa = 0;
    let riderFloatIssuedPaisa = 0;
    let riderFloatReturnedPaisa = 0;
    for (const ev of shift?.cashEvents || []) {
      if (ev.type === 'PAY_IN') payInPaisa += ev.amountPaisa;
      else payOutPaisa += ev.amountPaisa;
      if (ev.reasonCode === 'RIDER_FLOAT_ISSUE') riderFloatIssuedPaisa += ev.amountPaisa;
      if (ev.reasonCode === 'RIDER_FLOAT_RETURN') riderFloatReturnedPaisa += ev.amountPaisa;
    }

    const openingFloatPaisa = shift?.openingFloatPaisa || 0;
    const expectedCashPaisa = openingFloatPaisa + cashSalesPaisa + payInPaisa - payOutPaisa;
    const netSalesPaisa = grossSalesPaisa - discountsPaisa - taxPaisa;

    const taxBreakdown = computeTaxBreakdown(paidOrders, dualTaxActive, zatcaActive, ctx.taxConfig);

    return {
      shiftNumber: shift?.shiftNumber ?? (ctx.zReports[0]?.shiftNumber || 15),
      tillName: shift?.tillName || 'Counter Till 01',
      cashierName: shift?.cashierName || ctx.user?.name || 'Cashier',
      openedAt: shift?.openedAt || new Date().toISOString(),
      paidCount: paidOrders.length,
      voidCount: voidedOrders.length,
      voidValuePaisa: voidedOrders.reduce((s, o) => s + o.totalPaisa, 0),
      refundCount: refundedOrders.length,
      refundValuePaisa: refundedOrders.reduce((s, o) => s + o.totalPaisa, 0),
      grossSalesPaisa,
      discountsPaisa,
      taxPaisa,
      serviceChargePaisa,
      netSalesPaisa,
      tipPaisa,
      deliveryFeePaisa,
      cashSalesPaisa,
      digitalSalesPaisa,
      udhaarSalesPaisa,
      openingFloatPaisa,
      payInPaisa,
      payOutPaisa,
      riderFloatIssuedPaisa,
      riderFloatReturnedPaisa,
      expectedCashPaisa,
      taxBreakdown,
    };
  }, [ctx.shift, ctx.orders, ctx.user?.name, ctx.zReports, dualTaxActive, zatcaActive, ctx.taxConfig]);

  // Tax breakdown for a selected sealed Z-Report (computed from orders belonging to that shift, or proportional fallback)
  const sealedTaxBreakdown = useMemo(() => {
    if (!activeSealed) return null;
    const matchingOrders = ctx.orders.filter(
      (o) => o.shiftId === `shift-${activeSealed.shiftNumber}` && o.status === 'PAID'
    );
    if (matchingOrders.length > 0) {
      return computeTaxBreakdown(matchingOrders, dualTaxActive, zatcaActive, ctx.taxConfig);
    }

    const totalTender = Math.max(
      1,
      activeSealed.cashSalesPaisa + activeSealed.digitalSalesPaisa + activeSealed.udhaarSalesPaisa
    );
    if (zatcaActive) {
      return {
        slabs: [
          {
            id: 'zatca',
            label: 'ZATCA Phase-2 Standard VAT',
            rateLabel: taxRatePctLabel(ctx.taxConfig?.cashTaxBps),
            billCount: 0,
            taxableBasePaisa: activeSealed.netSalesPaisa,
            taxPaisa: activeSealed.taxPaisa,
          },
        ],
        totalTaxablePaisa: activeSealed.netSalesPaisa,
        totalTaxPaisa: activeSealed.taxPaisa,
        blendedRatePct:
          activeSealed.netSalesPaisa > 0
            ? Number(((activeSealed.taxPaisa / activeSealed.netSalesPaisa) * 100).toFixed(2))
            : 0,
      };
    }

    const digitalRatio = activeSealed.digitalSalesPaisa / totalTender;
    const digitalBase = dualTaxActive ? Math.round(activeSealed.netSalesPaisa * digitalRatio) : 0;
    const cashBase = activeSealed.netSalesPaisa - digitalBase;
    const dTaxEst = Math.round((digitalBase * (ctx.taxConfig?.digitalTaxBps || 0)) / 10000);
    const cTaxEst = Math.round((cashBase * (ctx.taxConfig?.cashTaxBps || 0)) / 10000);
    const estTotal = Math.max(1, dTaxEst + cTaxEst);
    const digitalTax = dualTaxActive ? Math.round((activeSealed.taxPaisa * dTaxEst) / estTotal) : 0;
    const cashTax = activeSealed.taxPaisa - digitalTax;

    const slabs: TaxSlabRow[] = taxConfigured || cashTax > 0 ? [
      {
        id: 'cash',
        label: dualTaxActive ? `${ctx.taxConfig?.taxAuthority || 'Tax'} Cash & Credit Slab` : 'Standard Sales Tax',
        rateLabel: taxRatePctLabel(ctx.taxConfig?.cashTaxBps),
        billCount: 0,
        taxableBasePaisa: cashBase,
        taxPaisa: cashTax,
      },
    ] : [];
    if (dualTaxActive) {
      slabs.push({
        id: 'digital',
        label: `${ctx.taxConfig?.taxAuthority || 'Tax'} Digital Slab (Card / Raast / Wallets)`,
        rateLabel: taxRatePctLabel(ctx.taxConfig?.digitalTaxBps),
        billCount: 0,
        taxableBasePaisa: digitalBase,
        taxPaisa: digitalTax,
      });
    }

    return {
      slabs,
      totalTaxablePaisa: activeSealed.netSalesPaisa,
      totalTaxPaisa: activeSealed.taxPaisa,
      blendedRatePct:
        activeSealed.netSalesPaisa > 0
          ? Number(((activeSealed.taxPaisa / activeSealed.netSalesPaisa) * 100).toFixed(2))
          : 0,
    };
  }, [activeSealed, ctx.orders, dualTaxActive, zatcaActive, ctx.taxConfig, taxConfigured]);

  const isSealedView = Boolean(activeSealed);
  const display = activeSealed
    ? {
        shiftNumber: activeSealed.shiftNumber,
        tillName: activeSealed.tillName,
        cashierName: activeSealed.cashierName,
        openedAt: activeSealed.openedAt,
        closedAt: activeSealed.closedAt,
        grossSalesPaisa: activeSealed.grossSalesPaisa,
        serviceChargePaisa: ctx.orders.filter((o) => o.shiftId === `shift-${activeSealed.shiftNumber}` && o.status === 'PAID').reduce((sum, o) => sum + (o.serviceChargePaisa || 0), 0),
        discountsPaisa: activeSealed.discountsPaisa,
        netSalesPaisa: activeSealed.netSalesPaisa,
        taxPaisa: activeSealed.taxPaisa,
        cashSalesPaisa: activeSealed.cashSalesPaisa,
        digitalSalesPaisa: activeSealed.digitalSalesPaisa,
        udhaarSalesPaisa: activeSealed.udhaarSalesPaisa,
        openingFloatPaisa: activeSealed.openingFloatPaisa,
        payInPaisa: activeSealed.payInPaisa,
        payOutPaisa: activeSealed.payOutPaisa,
        riderFloatIssuedPaisa: (activeSealed as any).riderFloatIssuedPaisa || 0,
        riderFloatReturnedPaisa: (activeSealed as any).riderFloatReturnedPaisa || 0,
        expectedCashPaisa: activeSealed.expectedCashPaisa,
        countedCashPaisa: activeSealed.countedCashPaisa,
        variancePaisa: activeSealed.variancePaisa,
        varianceReason: activeSealed.varianceReason,
        cashDropPaisa: activeSealed.cashDropPaisa || 0,
        retainedFloatPaisa: activeSealed.retainedFloatPaisa ?? activeSealed.nextOpeningFloatPaisa ?? 0,
        denominations: activeSealed.denominations,
        journalId: activeSealed.journalId,
        taxBreakdown: sealedTaxBreakdown!,
      }
    : {
        ...liveSnapshot,
        closedAt: null as string | null,
        countedCashPaisa: null as number | null,
        variancePaisa: null as number | null,
        varianceReason: undefined as string | undefined,
        cashDropPaisa: 0,
        retainedFloatPaisa: 0,
        denominations: undefined as Record<string, number> | undefined,
        journalId: null as string | null,
      };

  const handleInstantSealZ = async () => {
    setSealError(null);
    setSealing(true);
    try {
      const res = await fetch('/api/v1/shifts/close-z', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          countedCashPaisa: liveSnapshot.expectedCashPaisa,
          varianceReason: 'Exact Match / No Variance',
          idempotencyKey: `close-z-shift-${liveSnapshot.shiftNumber}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSealError(data.message || 'Could not seal Z-Report.');
        return;
      }
      onRefresh(data.context);
      if (data.zReport?.id) {
        setSelectedSource(data.zReport.id);
      }
      onNotify('ok', `Daily Z-Report Shift #${data.zReport?.shiftNumber ?? liveSnapshot.shiftNumber} sealed and journal posted`);
    } catch {
      setSealError('Network error while sealing Z-Report.');
    } finally {
      setSealing(false);
    }
  };

  return (
    <div className="print-modal-root fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div
        className={`print-sheet-shell bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-h-[92vh] flex flex-col overflow-hidden ${
          layoutMode === 'THERMAL' ? 'max-w-[440px]' : 'max-w-3xl'
        }`}
      >
        {/* Top Modal Control Bar (Hidden on Print) */}
        <div className="no-print px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-4 h-4 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                Daily Z-Report &amp; Tax Breakdown
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                {ctx.branchName} · {isSealedView ? `Official Sealed Shift #${display.shiftNumber}` : `Live Shift #${display.shiftNumber} Preview`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => setLayoutMode('A4')}
                className={`px-2.5 py-1 rounded-md cursor-pointer whitespace-nowrap ${
                  layoutMode === 'A4' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                A4 Sheet
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('THERMAL')}
                className={`px-2.5 py-1 rounded-md cursor-pointer whitespace-nowrap ${
                  layoutMode === 'THERMAL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                80mm Slip
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Z-Report preview"
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Report Selector Strip (Live Shift vs Previous Sealed Z-Reports) */}
        {(hasOpenShift || ctx.zReports.length > 0) && (
          <div className="no-print px-5 py-2.5 border-b border-slate-100 bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {hasOpenShift && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSource('LIVE');
                    setSealError(null);
                  }}
                  className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap shrink-0 cursor-pointer border ${
                    selectedSource === 'LIVE'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Live Shift #{ctx.shift?.shiftNumber} (Preview)
                </button>
              )}
              {ctx.zReports.slice(0, 4).map((zr) => (
                <button
                  key={zr.id}
                  type="button"
                  onClick={() => {
                    setSelectedSource(zr.id);
                    setSealError(null);
                  }}
                  className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap shrink-0 cursor-pointer border ${
                    selectedSource === zr.id
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Sealed Z #{zr.shiftNumber}
                </button>
              ))}
            </div>
            <span className="text-[11px] font-mono-tabular text-slate-500 whitespace-nowrap">
              {fiscalAuthorityLabel}
            </span>
          </div>
        )}

        {/* Scrollable Printable Report Body */}
        <div className="print-a4-content flex-1 overflow-y-auto p-6 bg-white space-y-5">
          {sealError && (
            <div className="no-print p-3.5 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-xs text-red-800">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-red-900">Unable to Seal Daily Z-Report</p>
                <p className="mt-0.5">{sealError}</p>
              </div>
            </div>
          )}

          {/* Printable Header Block */}
          <div
            className={`pb-4 border-b border-slate-200 ${
              layoutMode === 'THERMAL' ? 'text-center font-mono-tabular' : 'flex flex-wrap items-start justify-between gap-4'
            }`}
          >
            <div>
              <p className="text-xs font-semibold text-slate-500">{ctx.tenantName}</p>
              <h2 className={`${layoutMode === 'THERMAL' ? 'text-base' : 'text-xl'} font-bold text-slate-900 mt-0.5`}>
                Daily Z-Report · Shift #{display.shiftNumber}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {ctx.branchName} · {display.tillName} · Cashier: {display.cashierName}
              </p>
            </div>
            <div className={`${layoutMode === 'THERMAL' ? 'mt-2 text-center' : 'text-right'} text-xs text-slate-600 font-mono-tabular space-y-0.5`}>
              <p className={`font-bold ${isSealedView ? 'text-emerald-700' : 'text-amber-700'}`}>
                {isSealedView ? 'SEALED OFFICIAL Z-REPORT' : 'LIVE PREVIEW (UNSEALED)'}
              </p>
              <p>Opened: {new Date(display.openedAt).toLocaleString()}</p>
              {display.closedAt ? (
                <p>Sealed: {new Date(display.closedAt).toLocaleString()}</p>
              ) : (
                <p>Generated: {new Date().toLocaleTimeString()}</p>
              )}
              {display.journalId && <p>Journal Ref: {display.journalId}</p>}
            </div>
          </div>

          {/* 4-Metric Headline Strip (A4 mode) */}
          {layoutMode === 'A4' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] font-medium text-slate-500">Gross Sales (Incl. Tax)</p>
                <p className="text-lg font-bold text-slate-900 font-mono-tabular mt-0.5">
                  {formatPKR(display.grossSalesPaisa)}
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] font-medium text-slate-500">Net Taxable Sales</p>
                <p className="text-lg font-bold text-slate-900 font-mono-tabular mt-0.5">
                  {formatPKR(display.netSalesPaisa)}
                </p>
              </div>
              <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-lg">
                <p className="text-[11px] font-medium text-blue-800">Total Tax Collected</p>
                <p className="text-lg font-bold text-blue-900 font-mono-tabular mt-0.5">
                  {formatPKR(display.taxPaisa)}
                </p>
                {display.taxPaisa > 0 && (
                <p className="text-[11px] text-blue-700 font-mono-tabular">
                  {display.taxBreakdown.blendedRatePct}% blended
                </p>
                )}
              </div>
              <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-lg">
                <p className="text-[11px] font-medium text-emerald-800">Expected Drawer Cash</p>
                <p className="text-lg font-bold text-emerald-900 font-mono-tabular mt-0.5">
                  {formatPKR(display.expectedCashPaisa)}
                </p>
              </div>
            </div>
          )}

          {/* Detailed Tax Breakdown Section */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-900 tracking-tight">
                Tax Breakdown by Fiscal Slab
              </h4>
              <span className="text-[11px] text-slate-500 font-mono-tabular">
                {fiscalAuthorityLabel}
              </span>
            </div>
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2">Tax Slab</th>
                    <th className="text-right font-semibold px-3 py-2">Rate</th>
                    <th className="text-right font-semibold px-3 py-2">Taxable Base</th>
                    <th className="text-right font-semibold px-3 py-2">Tax Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {display.taxBreakdown.slabs.map((slab) => (
                    <tr key={slab.id}>
                      <td className="px-3 py-2.5 text-slate-800 font-medium">
                        {slab.label}
                        {slab.billCount > 0 && (
                          <span className="text-slate-400 font-mono-tabular ml-1.5">
                            ({slab.billCount} bill{slab.billCount > 1 ? 's' : ''})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-tabular text-slate-600">
                        {slab.rateLabel}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-tabular text-slate-800">
                        {formatPKR(slab.taxableBasePaisa)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-tabular font-bold text-slate-900">
                        {formatPKR(slab.taxPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                  <tr>
                    <td className="px-3 py-2">Total Fiscal Tax</td>
                    <td className="px-3 py-2 text-right font-mono-tabular text-slate-600">
                      {display.taxBreakdown.totalTaxPaisa > 0 ? `${display.taxBreakdown.blendedRatePct}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-tabular">
                      {formatPKR(display.taxBreakdown.totalTaxablePaisa)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-tabular text-blue-800">
                      {formatPKR(display.taxBreakdown.totalTaxPaisa)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Revenue, Tenders & Cash Drawer Reconciliation */}
          <div className={`grid gap-4 ${layoutMode === 'THERMAL' ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
            {/* Sales & Tender Split */}
            <div className="border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
              <h4 className="font-bold text-slate-900 pb-1.5 border-b border-slate-100">
                Sales &amp; Payment Tender Summary
              </h4>
              <div className="flex justify-between">
                <span className="text-slate-600">Gross Sales (incl. service charges{display.taxPaisa > 0 ? ' & tax' : ''})</span>
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {formatPKR(display.grossSalesPaisa)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Discounts &amp; Comps</span>
                <span className="font-mono-tabular text-red-700">
                  -{formatPKR(display.discountsPaisa)}
                </span>
              </div>
              {display.serviceChargePaisa > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-600">of which Service Charges</span>
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {formatPKR(display.serviceChargePaisa)}
                </span>
              </div>
              )}
              {display.taxPaisa > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-600">Sales Tax / VAT Collected</span>
                <span className="font-mono-tabular font-semibold text-blue-800">
                  {formatPKR(display.taxPaisa)}
                </span>
              </div>
              )}
              <div className="flex justify-between pt-1.5 border-t border-slate-100 font-bold text-slate-900">
                <span>Net Sales{display.taxPaisa > 0 ? ' (Excl. Tax)' : ''}</span>
                <span className="font-mono-tabular">{formatPKR(display.netSalesPaisa)}</span>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-600">Cash Tenders</span>
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    {formatPKR(display.cashSalesPaisa)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Digital (Card / Raast / Wallets)</span>
                  <span className="font-mono-tabular font-semibold text-blue-700">
                    {formatPKR(display.digitalSalesPaisa)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Udhaar / Corporate Khata</span>
                  <span className="font-mono-tabular font-semibold text-amber-800">
                    {formatPKR(display.udhaarSalesPaisa)}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-100 font-bold text-slate-900">
                  <span>Total Collected</span>
                  <span className="font-mono-tabular">{formatPKR(display.cashSalesPaisa + display.digitalSalesPaisa + display.udhaarSalesPaisa)}</span>
                </div>
                {!isSealedView && (
                  <div className="flex justify-between text-[11px] text-slate-500 pt-1">
                    <span>
                      Settled: {liveSnapshot.paidCount} · Voids: {liveSnapshot.voidCount} · Refunds:{' '}
                      {liveSnapshot.refundCount}
                    </span>
                    <span className="font-mono-tabular">
                      Tips: {formatPKR(liveSnapshot.tipPaisa)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Cash Drawer Reconciliation */}
            <div className="border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
              <h4 className="font-bold text-slate-900 pb-1.5 border-b border-slate-100">
                Cash Drawer Reconciliation
              </h4>
              <div className="flex justify-between">
                <span className="text-slate-600">Opening Shift Float</span>
                <span className="font-mono-tabular text-slate-900">
                  {formatPKR(display.openingFloatPaisa)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">+ Net Cash Sales</span>
                <span className="font-mono-tabular text-emerald-700">
                  +{formatPKR(display.cashSalesPaisa)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">+ Cash Pay-In</span>
                <span className="font-mono-tabular text-emerald-700">
                  +{formatPKR(display.payInPaisa)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">- Cash Pay-Out / Mandi</span>
                <span className="font-mono-tabular text-red-700">
                  -{formatPKR(display.payOutPaisa)}
                </span>
              </div>
              {(display as any).riderFloatIssuedPaisa > 0 && (
                <div className="flex justify-between text-xs">
                  <span className="text-slate-600">Rider Float Issued (in Pay-Out above)</span>
                  <span className="font-mono-tabular font-semibold text-slate-800">-{formatPKR((display as any).riderFloatIssuedPaisa)}</span>
                </div>
              )}
              {(display as any).riderFloatReturnedPaisa > 0 && (
                <div className="flex justify-between text-xs">
                  <span className="text-slate-600">Rider Float Returned (in Pay-In above)</span>
                  <span className="font-mono-tabular font-semibold text-slate-800">+{formatPKR((display as any).riderFloatReturnedPaisa)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-100 font-bold text-slate-900 text-sm">
                <span>Expected Drawer Cash</span>
                <span className="font-mono-tabular">{formatPKR(display.expectedCashPaisa)}</span>
              </div>

              {isSealedView && display.countedCashPaisa !== null && display.variancePaisa !== null ? (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Counted Cash Sealed</span>
                    <span className="font-mono-tabular font-semibold text-slate-900">
                      {formatPKR(display.countedCashPaisa)}
                    </span>
                  </div>
                  <div
                    className={`flex justify-between font-bold ${
                      display.variancePaisa === 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    <span>Cash Variance</span>
                    <span className="font-mono-tabular">
                      {display.variancePaisa > 0 ? '+' : ''}
                      {formatPKR(display.variancePaisa)}
                    </span>
                  </div>
                  {display.varianceReason && (
                    <p className="text-[11px] text-slate-500">Note: {display.varianceReason}</p>
                  )}
                  <div className="flex justify-between"><span className="text-slate-600">Safe / Bank Drop</span><span className="font-mono-tabular font-semibold">{formatPKR(display.cashDropPaisa)}</span></div>
                  <div className="flex justify-between font-bold text-emerald-800"><span>Till Bakaya (Next Opening)</span><span className="font-mono-tabular">{formatPKR(display.retainedFloatPaisa)}</span></div>
                  {display.denominations && Object.keys(display.denominations).length > 0 && (
                    <p className="text-[11px] text-slate-500">Notes: {Object.entries(display.denominations).sort((a,b)=>Number(b[0])-Number(a[0])).map(([v,c])=>`Rs ${Number(v).toLocaleString()} x ${c}`).join(' · ')}</p>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 pt-1">
                  Sealing this Z-Report posts a balanced double-entry Z-Journal to the General Ledger and archives Shift #{display.shiftNumber}.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Action Footer (Hidden on Print) */}
        <div className="no-print px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={async () => {
              const job = await hardwareHub.printZReport({
                branchName: ctx.branchName,
                layout: layoutMode,
                shiftNumber: display.shiftNumber,
                cashierName: display.cashierName,
                isSealed: isSealedView,
                fiscalAuthorityLabel,
                orderCount: isSealedView
                  ? ctx.orders.filter((o) => o.shiftId === `shift-${display.shiftNumber}` && o.status === 'PAID').length || display.taxBreakdown.slabs.reduce((s, r) => s + r.billCount, 0)
                  : liveSnapshot.paidCount,
                grossSalesPaisa: display.grossSalesPaisa,
                discountsPaisa: display.discountsPaisa,
                taxPaisa: display.taxPaisa,
                serviceChargePaisa: display.serviceChargePaisa,
                netSalesPaisa: display.netSalesPaisa,
                cashSalesPaisa: display.cashSalesPaisa,
                digitalSalesPaisa: display.digitalSalesPaisa,
                udhaarSalesPaisa: display.udhaarSalesPaisa,
                openingFloatPaisa: display.openingFloatPaisa,
                payInPaisa: display.payInPaisa,
                payOutPaisa: display.payOutPaisa,
                expectedCashPaisa: display.expectedCashPaisa,
                countedCashPaisa: display.countedCashPaisa,
                variancePaisa: display.variancePaisa,
                cashDropPaisa: display.cashDropPaisa,
                retainedFloatPaisa: display.retainedFloatPaisa,
                denominations: display.denominations,
                taxSlabs: display.taxBreakdown.slabs,
              });
              onNotify('ok', `Z-Report Shift #${display.shiftNumber}: ${job.statusMessage}`);
            }}
            className="px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print {layoutMode === 'THERMAL' ? '80mm Slip' : 'A4 PDF'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {!isSealedView && hasOpenShift && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenBlindCount();
                  }}
                  className="px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  <span>Blind Cash Count</span>
                </button>
                <button
                  type="button"
                  disabled={sealing}
                  onClick={() => void handleInstantSealZ()}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{sealing ? 'Sealing Z-Report...' : `Seal Shift #${display.shiftNumber} Z-Report`}</span>
                </button>
              </>
            )}
            {isSealedView && activeSealed && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await fetch(`/api/v1/shifts/${encodeURIComponent(activeSealed.id)}/z-reprint`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ reason: 'Audited Z-Report Copy Reprint' }),
                      });
                      const data = await res.json();
                      if (!res.ok) {
                        onNotify('err', data.message || 'Could not log audited Z-Report reprint.');
                        return;
                      }
                      const job = await hardwareHub.printZReport({
                        branchName: ctx.branchName,
                        layout: layoutMode,
                        shiftNumber: display.shiftNumber,
                        cashierName: display.cashierName,
                        isSealed: true,
                        fiscalAuthorityLabel,
                        orderCount: ctx.orders.filter((o) => o.shiftId === `shift-${display.shiftNumber}` && o.status === 'PAID').length || display.taxBreakdown.slabs.reduce((s, r) => s + r.billCount, 0),
                        grossSalesPaisa: display.grossSalesPaisa,
                        discountsPaisa: display.discountsPaisa,
                        taxPaisa: display.taxPaisa,
                        serviceChargePaisa: display.serviceChargePaisa,
                        netSalesPaisa: display.netSalesPaisa,
                        cashSalesPaisa: display.cashSalesPaisa,
                        digitalSalesPaisa: display.digitalSalesPaisa,
                        udhaarSalesPaisa: display.udhaarSalesPaisa,
                        openingFloatPaisa: display.openingFloatPaisa,
                        payInPaisa: display.payInPaisa,
                        payOutPaisa: display.payOutPaisa,
                        expectedCashPaisa: display.expectedCashPaisa,
                        countedCashPaisa: display.countedCashPaisa,
                        variancePaisa: display.variancePaisa,
                        cashDropPaisa: display.cashDropPaisa,
                        retainedFloatPaisa: display.retainedFloatPaisa,
                        denominations: display.denominations,
                        taxSlabs: display.taxBreakdown.slabs,
                      });
                      onNotify('ok', `Audited Z-Report Copy #${data.copyNumber} (Shift #${display.shiftNumber}): ${job.statusMessage}`);
                    } catch {
                      onNotify('err', 'Network error while requesting audited Z-Report reprint.');
                    }
                  }}
                  className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Audited Reprint Copy</span>
                </button>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 px-2">
                  <Receipt className="w-3.5 h-3.5" />
                  <span>Archived &amp; Posted to Ledger</span>
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
