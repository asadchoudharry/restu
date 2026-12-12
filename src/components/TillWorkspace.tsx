import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Minus,
  Trash2,
  CreditCard,
  Banknote,
  QrCode,
  Split,
  PauseCircle,
  ChefHat,
  Check,
  X,
  AlertTriangle,
  WifiOff,
  Receipt,
  Percent,
  Tag,
  Monitor,
  MessageSquare,
  Printer,
  Gift,
  Eye,
  FileText,
  Delete,
  ScanBarcode,
} from 'lucide-react';
import type {
  CartLineModifier,
  MenuItem,
  ModuleId,
  Order,
  OrderChannel,
  OrderItem,
  SystemContextPayload,
  TenderLine,
  TenderMethod,
} from '../types/rektrs.ts';
import { computeDualTax, formatPKR, generateZatcaTlvBase64, isDigitalTender, splitNWayPaisa } from '../utils/money.ts';
import { playBeep } from '../utils/sound.ts';
import { hardwareHub } from '../lib/hardware-hub.ts';
import { DailyZReportModal } from './DailyZReportModal.tsx';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';

interface TillWorkspaceProps {
  ctx: SystemContextPayload;
  offlineMode: boolean;
  onRefresh: (next: SystemContextPayload) => void;
  onQueueOfflineOrder: (payload: Record<string, unknown>) => void;
  preselectedTableId?: string | null;
  preselectSplit?: boolean;
  onClearPreselectedTable?: () => void;
  activeSubPanel: 'TILL' | 'HELD' | 'CASH_DRAWER' | 'CLOSE_Z';
  setActiveSubPanel: (p: 'TILL' | 'HELD' | 'CASH_DRAWER' | 'CLOSE_Z') => void;
}

const CATEGORIES: Array<'All' | MenuItem['category']> = [
  'All',
  'Burgers',
  'BBQ',
  'Karahi',
  'Deals',
  'Sides',
  'Drinks',
];

const DENOMINATIONS = [
  { label: 'Rs 5,000', valuePaisa: 500000 },
  { label: 'Rs 1,000', valuePaisa: 100000 },
  { label: 'Rs 500', valuePaisa: 50000 },
  { label: 'Rs 100', valuePaisa: 10000 },
  { label: 'Rs 50', valuePaisa: 5000 },
  { label: 'Rs 20', valuePaisa: 2000 },
  { label: 'Rs 10', valuePaisa: 1000 },
  { label: 'Coins (Rs 1–5)', valuePaisa: 100 },
];

export const TillWorkspace: React.FC<TillWorkspaceProps> = ({
  ctx,
  offlineMode,
  onRefresh,
  onQueueOfflineOrder,
  preselectedTableId,
  preselectSplit,
  onClearPreselectedTable,
  activeSubPanel,
  setActiveSubPanel,
}) => {
  const isActive = (id: ModuleId) => ctx.modules.some((m) => m.id === id && m.active);
  const kdsActive = isActive('M-01');
  const tablesActive = isActive('M-02');
  const splitActive = isActive('M-03');
  const combosActive = isActive('M-05');
  const deliveryActive = isActive('M-06');
  const corpActive = isActive('M-07');
  const dualTaxActive = isActive('P-01') || isActive('P-02') || isActive('P-03');
  const zatcaActive = isActive('P-09');
  const whatsappActive = isActive('P-07');
  const jazzCashActive = isActive('P-04');
  const easypaisaActive = isActive('P-05');
  const raastActive = isActive('P-06');
  const darkKitchenActive = isActive('E-04');

  const [selectedCategory, setSelectedCategory] = useState<'All' | MenuItem['category']>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [channel, setChannel] = useState<OrderChannel>(preselectedTableId && tablesActive ? 'DINE_IN' : 'TAKEAWAY');
  const [selectedTableId, setSelectedTableId] = useState<string>(preselectedTableId || ctx.tables[0]?.id || '');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [selectedCorporateId, setSelectedCorporateId] = useState<string>('');
  const [selectedCorporateEmpId, setSelectedCorporateEmpId] = useState<string>('');
  const [deliveryZone, setDeliveryZone] = useState<{ label: string; feePaisa: number }>({
    label: 'Gulberg III · 2.1 km',
    feePaisa: 10000,
  });

  const [cart, setCart] = useState<OrderItem[]>([]);
  const [billDiscountPaisa, setBillDiscountPaisa] = useState<number>(0);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Open Shift Modal state
  const [openFloatPaisa, setOpenFloatPaisa] = useState<number>(1000000);

  // Modifier / Combo Drawer state (Screen 04)
  const [drawerItem, setDrawerItem] = useState<MenuItem | null>(null);
  const [selectedMods, setSelectedMods] = useState<Record<string, CartLineModifier[]>>({});
  const [comboSelections, setComboSelections] = useState<Record<string, { itemId: string; name: string; upchargePaisa: number }>>({});
  const [seatNo, setSeatNo] = useState<number>(1);

  // Checkout Sheet state (Screen 06)
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [activeHeldOrder, setActiveHeldOrder] = useState<Order | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<TenderMethod>('CASH');
  const [tenderLines, setTenderLines] = useState<TenderLine[]>([]);
  const [tenderInputPkr, setTenderInputPkr] = useState<string>('');
  const [tenderRef, setTenderRef] = useState<string>('');
  const [qrWaiting, setQrWaiting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [applyTillCashback, setApplyTillCashback] = useState(false);
  const [checkoutTipMode, setCheckoutTipMode] = useState<'NONE' | '5PCT' | '10PCT' | '100PKR'>('NONE');

  // Split Check Modal state (Screen 05)
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitMode, setSplitMode] = useState<'by_item' | 'by_seat' | 'n_way'>('by_item');
  const [nWayCount, setNWayCount] = useState(3);
  const [guest2Ids, setGuest2Ids] = useState<string[]>([]);
  const [splitGuestTenders, setSplitGuestTenders] = useState<Record<number, 'CASH' | 'CARD' | 'RAAST'>>({});
  const [paidSplitShares, setPaidSplitShares] = useState<Record<number, string>>({});

  // Cash Drawer Pay-In/Out state
  const [cashEventType, setCashEventType] = useState<'PAY_IN' | 'PAY_OUT'>('PAY_OUT');
  const [cashEventPkr, setCashEventPkr] = useState('');
  const [cashEventReason, setCashEventReason] = useState('');

  // Blind Close-Z & Mid-Shift X-Report state (Screen 07)
  const [denomCounts, setDenomCounts] = useState<Record<number, number>>({
    500000: 1,
    100000: 4,
    50000: 6,
    10000: 12,
    5000: 4,
    2000: 5,
    1000: 6,
    100: 15,
  });
  const [varianceReason, setVarianceReason] = useState('');
  const [zResult, setZResult] = useState<{ expected: number; counted: number; variance: number; shiftNumber: number } | null>(null);
  const [xReportPin, setXReportPin] = useState('');
  const [xReportData, setXReportData] = useState<{
    shiftNumber: number;
    cashierName: string;
    orderCount: number;
    grossSalesPaisa: number;
    discountsPaisa: number;
    taxPaisa: number;
    netSalesPaisa: number;
    cashSalesPaisa: number;
    digitalSalesPaisa: number;
    udhaarSalesPaisa: number;
    openingFloatPaisa: number;
    payInPaisa: number;
    payOutPaisa: number;
    expectedCashPaisa: number;
  } | null>(null);

  // Void & Amend Diff Modal state
  const [voidTargetOrder, setVoidTargetOrder] = useState<Order | null>(null);
  const [voidPin, setVoidPin] = useState('');
  const [voidReason, setVoidReason] = useState('Customer Changed Mind');
  const [amendTargetOrder, setAmendTargetOrder] = useState<Order | null>(null);
  const [amendNote, setAmendNote] = useState('TEZ MIRCH + EXTRA GARLIC');

  // Orders history filter (Held/Open vs Paid Reprint & Refund)
  const [ordersTab, setOrdersTab] = useState<'OPEN' | 'PAID'>('OPEN');
  const [refundTargetOrder, setRefundTargetOrder] = useState<Order | null>(null);
  const [refundPin, setRefundPin] = useState('');
  const [refundReason, setRefundReason] = useState('Customer Quality Recovery');

  // Thermal Receipt, Daily Z-Report Quick Preview & Customer Pole Display Modals
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [receiptWidth, setReceiptWidth] = useState<'80mm' | '58mm'>('80mm');
  const [zPreviewOpen, setZPreviewOpen] = useState(false);
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [customerDisplayOpen, setCustomerDisplayOpen] = useState(false);
  const [hygieneChefPin, setHygieneChefPin] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeSubPanel !== 'TILL' || checkoutOpen || splitOpen || drawerItem) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSubPanel, checkoutOpen, splitOpen, drawerItem]);

  React.useEffect(() => {
    if (preselectedTableId && tablesActive) {
      setChannel('DINE_IN');
      setSelectedTableId(preselectedTableId);
      if (preselectSplit) {
        const tbl = ctx.tables.find((t) => t.id === preselectedTableId);
        const ord = tbl?.activeOrderId ? ctx.orders.find((o) => o.id === tbl.activeOrderId) : undefined;
        if (ord && ord.items.length > 0) {
          setCart(ord.items);
          setActiveHeldOrder(null);
        }
        setPaidSplitShares({});
        setSplitGuestTenders({});
        setSplitOpen(true);
      }
      onClearPreselectedTable?.();
    }
  }, [preselectedTableId, preselectSplit, tablesActive, onClearPreselectedTable, ctx.tables, ctx.orders]);

  const showToast = (kind: 'ok' | 'err', msg: string) => {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 3500);
  };

  const getEffectivePrice = (item: MenuItem) => {
    const branchBase = item.branchPrices?.[ctx.branchName] ?? item.pricePaisa;
    if (combosActive && ctx.happyHourActive && item.happyHourPricePaisa) {
      return item.happyHourPricePaisa;
    }
    return branchBase;
  };

  const filteredCatalog = useMemo(() => {
    return ctx.catalog.filter((item) => {
      if (item.isCombo && !combosActive) return false;
      if (selectedCategory !== 'All' && item.category !== selectedCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.barcode.includes(q) ||
          (item.urduName && item.urduName.includes(searchQuery))
        );
      }
      return true;
    });
  }, [ctx.catalog, combosActive, selectedCategory, searchQuery]);

  const handleBarcodeOrSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      const exact = ctx.catalog.find((c) => c.barcode === searchQuery.trim() && !c.soldOut86);
      if (exact) {
        playBeep(980, 120);
        addDirectOrOpenDrawer(exact);
        setSearchQuery('');
        showToast('ok', `Scanned ${exact.name} (+1)`);
      }
    }
  };

  const addDirectOrOpenDrawer = (item: MenuItem) => {
    if (item.soldOut86) return;
    if (item.modifierGroups.length === 0 && !item.isCombo) {
      playBeep(820, 60);
      addToCart({
        lineId: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: item.id,
        name: item.name,
        urduName: item.urduName,
        station: item.station,
        prepMinutes: item.prepMinutes,
        qty: 1,
        unitPricePaisa: getEffectivePrice(item),
        discountPaisa: 0,
        seatNo: channel === 'DINE_IN' ? seatNo : undefined,
        modifiers: [],
      });
      return;
    }

    // Open Slide-over Modifier / Combo Drawer
    const initMods: Record<string, CartLineModifier[]> = {};
    item.modifierGroups.forEach((g) => {
      if (g.minSelect > 0 && g.options[1]) {
        initMods[g.id] = [{ groupId: g.id, optionId: g.options[1].id, label: g.options[1].label, urduLabel: g.options[1].urduLabel, badgeColor: g.options[1].badgeColor, pricePaisa: g.options[1].pricePaisa }];
      } else {
        initMods[g.id] = [];
      }
    });
    const initCombos: Record<string, { itemId: string; name: string; upchargePaisa: number }> = {};
    if (item.comboSlots) {
      item.comboSlots.forEach((slot) => {
        if (slot.options[0]) initCombos[slot.id] = slot.options[0];
      });
    }
    setSelectedMods(initMods);
    setComboSelections(initCombos);
    setDrawerItem(item);
  };

  const addToCart = (line: OrderItem) => {
    setCart((prev) => {
      const sameIdx = prev.findIndex(
        (p) =>
          p.itemId === line.itemId &&
          p.seatNo === line.seatNo &&
          JSON.stringify(p.modifiers) === JSON.stringify(line.modifiers) &&
          JSON.stringify(p.comboChoices) === JSON.stringify(line.comboChoices)
      );
      if (sameIdx >= 0) {
        const clone = [...prev];
        clone[sameIdx] = { ...clone[sameIdx], qty: clone[sameIdx].qty + line.qty };
        return clone;
      }
      return [...prev, line];
    });
  };

  const drawerValid = useMemo(() => {
    if (!drawerItem) return false;
    return drawerItem.modifierGroups.every((g) => {
      const count = (selectedMods[g.id] || []).length;
      return count >= g.minSelect && count <= g.maxSelect;
    });
  }, [drawerItem, selectedMods]);

  const drawerTotalPaisa = useMemo(() => {
    if (!drawerItem) return 0;
    const base = getEffectivePrice(drawerItem);
    const modSum = Object.values(selectedMods)
      .flat()
      .reduce((s, m) => s + m.pricePaisa, 0);
    const comboUp = Object.values(comboSelections).reduce((s, c) => s + c.upchargePaisa, 0);
    return base + modSum + comboUp;
  }, [drawerItem, selectedMods, comboSelections, ctx.happyHourActive, combosActive]);

  const confirmDrawerAdd = () => {
    if (!drawerItem || !drawerValid) return;
    playBeep(860, 70);
    const flatMods = Object.values(selectedMods).flat();
    const selectedCombos = Object.values(comboSelections);
    const comboChoices = selectedCombos.map((c) => c.name);
    const comboItemIds = selectedCombos.map((c) => c.itemId).filter(Boolean);
    addToCart({
      lineId: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      itemId: drawerItem.id,
      name: drawerItem.name,
      urduName: drawerItem.urduName,
      station: drawerItem.station,
      prepMinutes: drawerItem.prepMinutes,
      qty: 1,
      unitPricePaisa: drawerTotalPaisa,
      discountPaisa: 0,
      seatNo: channel === 'DINE_IN' ? seatNo : undefined,
      modifiers: flatMods,
      comboChoices: comboChoices.length > 0 ? comboChoices : undefined,
      comboItemIds: comboItemIds.length > 0 ? comboItemIds : undefined,
    });
    setDrawerItem(null);
  };

  // Cart totals
  const activeCartItems = activeHeldOrder ? activeHeldOrder.items : cart;
  const cartSubtotalPaisa = useMemo(() => {
    return activeCartItems.reduce((s, l) => s + Math.max(0, l.unitPricePaisa * l.qty - l.discountPaisa), 0);
  }, [activeCartItems]);

  const baseNetSubtotalPaisa = Math.max(0, cartSubtotalPaisa - (activeHeldOrder ? activeHeldOrder.discountPaisa : billDiscountPaisa));
  const activeCheckoutCustomer = ctx.customers.find((c) => c.id === selectedCustomerId);
  const appliedCashbackPaisa =
    applyTillCashback && activeCheckoutCustomer && activeCheckoutCustomer.loyaltyCashbackPaisa > 0
      ? Math.min(activeCheckoutCustomer.loyaltyCashbackPaisa, baseNetSubtotalPaisa)
      : 0;
  const netSubtotalPaisa = Math.max(0, baseNetSubtotalPaisa - appliedCashbackPaisa);
  const deliveryFeePaisa = channel === 'DELIVERY' && deliveryActive && !activeHeldOrder ? deliveryZone.feePaisa : 0;
  const checkoutTipPaisa =
    checkoutTipMode === '5PCT'
      ? Math.round(netSubtotalPaisa * 0.05)
      : checkoutTipMode === '10PCT'
      ? Math.round(netSubtotalPaisa * 0.1)
      : checkoutTipMode === '100PKR'
      ? 10000
      : 0;

  // Live Dual-Tax preview based on current tenderLines (or selectedMethod if none added yet)
  const previewTenders: Pick<TenderLine, 'method' | 'amountPaisa'>[] =
    tenderLines.length > 0
      ? tenderLines
      : [{ method: selectedMethod, amountPaisa: netSubtotalPaisa }];

  const { taxPaisa: checkoutTaxPaisa, taxRateLabel: checkoutTaxLabel } = computeDualTax(
    netSubtotalPaisa,
    previewTenders,
    dualTaxActive,
    zatcaActive
  );
  const cashTaxCompare = computeDualTax(netSubtotalPaisa, [{ method: 'CASH', amountPaisa: netSubtotalPaisa }], dualTaxActive, zatcaActive).taxPaisa;
  const digitalSavingsPaisa = Math.max(0, cashTaxCompare - checkoutTaxPaisa);
  const checkoutTotalPaisa = netSubtotalPaisa + checkoutTaxPaisa + deliveryFeePaisa + checkoutTipPaisa;
  const paidSoFarPaisa = tenderLines.reduce((s, t) => s + t.amountPaisa, 0);
  const remainingDuePaisa = Math.max(0, checkoutTotalPaisa - paidSoFarPaisa);
  const changeDuePaisa = Math.max(0, paidSoFarPaisa - checkoutTotalPaisa);

  // Open Shift handler
  const handleOpenShift = async () => {
    const res = await fetch('/api/v1/shifts/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ openingFloatPaisa: openFloatPaisa }),
    });
    const data = await res.json();
    if (res.ok) {
      onRefresh(data);
      showToast('ok', `Shift #${data.shift.shiftNumber} opened`);
    }
  };

  // Submit Order (HOLD / FIRE / PAY)
  const submitOrder = async (mode: 'HOLD' | 'FIRE' | 'PAY', overrideTenders?: TenderLine[]) => {
    if (activeCartItems.length === 0) return;
    setSubmitting(true);

    const payload = {
      idempotencyKey: `idk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      channel,
      tableId: channel === 'DINE_IN' ? selectedTableId : undefined,
      customerId: selectedCustomerId || undefined,
      corporateId: selectedCorporateId || undefined,
      corporateEmployeeId: selectedCorporateEmpId || undefined,
      deliveryZone: channel === 'DELIVERY' ? deliveryZone.label : undefined,
      deliveryFeePaisa,
      items: activeCartItems,
      discountPaisa: billDiscountPaisa,
      tipPaisa: mode === 'PAY' ? checkoutTipPaisa : 0,
      loyaltyRedeemPaisa: mode === 'PAY' ? appliedCashbackPaisa : 0,
      tenders: overrideTenders || tenderLines,
      mode,
    };

    // Offline Edge Bridge execution (Section 6 of PRD)
    if (offlineMode) {
      const hasOnlineOnly = (overrideTenders || tenderLines).some(
        (t) => (t.method === 'JAZZCASH' || t.method === 'EASYPAISA' || t.method === 'RAAST') && !t.reference
      );
      if (hasOnlineOnly) {
        setSubmitting(false);
        showToast('err', 'Offline Guardrail: Online wallet push disabled offline unless manual reference ID is entered.');
        return;
      }
      const udhaarAmt = (overrideTenders || tenderLines)
        .filter((t) => t.method === 'UDHAAR')
        .reduce((s, t) => s + t.amountPaisa, 0);
      if (udhaarAmt > 500000) {
        setSubmitting(false);
        showToast('err', 'Offline Credit Buffer Cap (Rs 5,000) exceeded while offline.');
        return;
      }

      onQueueOfflineOrder(payload);
      setCart([]);
      setBillDiscountPaisa(0);
      setTenderLines([]);
      setApplyTillCashback(false);
      setCheckoutTipMode('NONE');
      setCheckoutOpen(false);
      setActiveHeldOrder(null);
      setSubmitting(false);
      showToast('ok', 'Saved to Local Edge Bridge Outbox (will auto-sync on reconnect)');
      return;
    }

    try {
      const endpoint = activeHeldOrder && mode === 'PAY'
        ? `/api/v1/orders/${activeHeldOrder.id}/pay-held`
        : '/api/v1/orders';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          activeHeldOrder && mode === 'PAY'
            ? {
                tenders: overrideTenders || tenderLines,
                tipPaisa: checkoutTipPaisa,
                loyaltyRedeemPaisa: appliedCashbackPaisa,
                customerId: selectedCustomerId || undefined,
                corporateId: selectedCorporateId || undefined,
              }
            : payload
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast('err', data.message || 'Order failed');
        setSubmitting(false);
        return;
      }

      onRefresh(data.context);
      setCart([]);
      setBillDiscountPaisa(0);
      setTenderLines([]);
      setApplyTillCashback(false);
      setCheckoutTipMode('NONE');
      setCheckoutOpen(false);
      setActiveHeldOrder(null);
      playBeep(1120, 120);
      if (mode === 'PAY') {
        setReceiptOrder(data.order);
        const usedCash = (overrideTenders || tenderLines).some((t) => t.method === 'CASH' && t.amountPaisa > 0);
        if (usedCash && hardwareHub.getState().drawerAutoKickOnCash) {
          void hardwareHub.kickCashDrawer({
            reason: 'Cash Checkout Settlement',
            orderNumber: data.order.orderNumber,
          });
        }
      }
      showToast(
        'ok',
        mode === 'HOLD'
          ? `Order ${data.order.orderNumber} parked`
          : mode === 'FIRE'
          ? `Order ${data.order.orderNumber} fired to Kitchen`
          : `Paid ${data.order.orderNumber} · ${data.order.fiscalInvoiceNo || 'Receipt Ready'}`
      );
    } catch {
      showToast('err', 'Network error communicating with server');
    } finally {
      setSubmitting(false);
    }
  };

  const addTenderAmount = (amountPaisa: number) => {
    if (amountPaisa <= 0) return;
    if (offlineMode && (selectedMethod === 'JAZZCASH' || selectedMethod === 'EASYPAISA' || selectedMethod === 'RAAST') && !tenderRef.trim()) {
      showToast('err', 'Enter manual transaction reference ID for offline digital fallback.');
      return;
    }
    if (selectedMethod === 'GIFT_CARD' && !tenderRef.trim()) {
      showToast('err', 'Enter or select a valid Gift Card code (e.g. REK-GC-1000).');
      return;
    }
    playBeep(900, 60);
    setTenderLines((prev) => [
      ...prev,
      {
        id: `t-${Date.now()}`,
        method: selectedMethod,
        amountPaisa,
        reference: tenderRef.trim() || undefined,
      },
    ]);
    setTenderInputPkr('');
    setTenderRef('');
  };

  const triggerDynamicQr = (method: TenderMethod) => {
    setSelectedMethod(method);
    if (offlineMode) {
      showToast('err', 'Live QR webhook unavailable in LAN Offline mode.');
      return;
    }
    setQrWaiting(true);
  };

  const handleCloseZ = async () => {
    const countedCashPaisa = DENOMINATIONS.reduce(
      (sum, d) => sum + (denomCounts[d.valuePaisa] || 0) * d.valuePaisa,
      0
    );
    const res = await fetch('/api/v1/shifts/close-z', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ countedCashPaisa, varianceReason }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast('err', data.message || 'Close-Z rejected');
      return;
    }
    setZResult({
      expected: data.zReport.expectedCashPaisa,
      counted: data.zReport.countedCashPaisa,
      variance: data.zReport.variancePaisa,
      shiftNumber: data.zReport.shiftNumber,
    });
    onRefresh(data.context);
  };

  // Screen 02: If no open shift, show Open Shift Card
  if (!ctx.shift || ctx.shift.status !== 'OPEN') {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-[#F8FAFC]">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-xs font-medium text-slate-500">{ctx.branchName}</p>
              <h2 className="text-xl font-bold text-slate-900">Open Sequential Shift</h2>
            </div>
            <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 font-mono-tabular text-xs font-semibold rounded-md">
              Shift #{zResult ? zResult.shiftNumber + 1 : 16}
            </span>
          </div>

          {zResult && (
            <div className="mb-5 p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm space-y-1">
              <p className="font-semibold text-slate-900">
                Previous Shift #{zResult.shiftNumber} Blind Close-Z Sealed
              </p>
              <div className="flex justify-between text-slate-600 tabular-nums">
                <span>Expected Cash:</span>
                <span>{formatPKR(zResult.expected)}</span>
              </div>
              <div className="flex justify-between text-slate-600 tabular-nums">
                <span>Counted Cash:</span>
                <span>{formatPKR(zResult.counted)}</span>
              </div>
              <div className={`flex justify-between font-semibold tabular-nums ${zResult.variance === 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                <span>Variance:</span>
                <span>{formatPKR(zResult.variance)}</span>
              </div>
              <button
                type="button"
                onClick={() => setZPreviewOpen(true)}
                className="mt-2 w-full py-2 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-emerald-700" />
                <span>Preview &amp; Print Sealed Z-Report</span>
              </button>
            </div>
          )}

          <p className="text-sm text-slate-600 mb-3">
            Select opening till cash float for Counter Till 01:
          </p>

          <div className="grid grid-cols-4 gap-2 mb-4">
            {[0, 500000, 1000000, 1500000].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setOpenFloatPaisa(val)}
                className={`min-h-[48px] px-2 rounded-lg border text-xs font-semibold tabular-nums cursor-pointer transition-colors ${
                  openFloatPaisa === val
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {formatPKR(val)}
              </button>
            ))}
          </div>

          <label className="block text-xs font-medium text-slate-600 mb-1">Custom Opening Float (PKR)</label>
          <input
            type="number"
            value={openFloatPaisa / 100}
            onChange={(e) => setOpenFloatPaisa(Math.max(0, Number(e.target.value) * 100))}
            className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular mb-5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />

          <button
            type="button"
            onClick={() => void handleOpenShift()}
            className="w-full min-h-[52px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg transition-colors cursor-pointer"
          >
            Open Shift & Start Billing
          </button>
        </div>

        {zPreviewOpen && (
          <DailyZReportModal
            ctx={ctx}
            initialReportId={ctx.zReports[0]?.id || null}
            onClose={() => setZPreviewOpen(false)}
            onRefresh={onRefresh}
            onOpenBlindCount={() => setActiveSubPanel('CLOSE_Z')}
            onNotify={showToast}
          />
        )}
      </div>
    );
  }

  const heldOrFiredOrders = ctx.orders.filter((o) => o.status === 'HELD' || o.status === 'FIRED');
  const settledOrRefundedOrders = ctx.orders.filter((o) => o.status === 'PAID' || o.status === 'REFUNDED');

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] relative overflow-hidden">
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg border text-sm font-medium shadow-lg flex items-center gap-2 ${
            toast.kind === 'ok'
              ? 'bg-emerald-900 text-white border-emerald-700'
              : 'bg-red-900 text-white border-red-700'
          }`}
        >
          {toast.kind === 'ok' ? <Check className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Sub-panel Views: Held Orders & Paid History / Cash Drawer / Close-Z */}
      {activeSubPanel === 'HELD' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-5xl mx-auto">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Shift #{ctx.shift.shiftNumber} Orders Console</h2>
                <p className="text-sm text-slate-500">Recall parked orders, amend kitchen tickets, reprint 80mm bills, or issue Manager-PIN refunds</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex p-1 bg-slate-200/70 rounded-lg text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setOrdersTab('OPEN')}
                    className={`px-3 py-1.5 rounded-md cursor-pointer ${ordersTab === 'OPEN' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                  >
                    Open / Parked ({heldOrFiredOrders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrdersTab('PAID')}
                    className={`px-3 py-1.5 rounded-md cursor-pointer ${ordersTab === 'PAID' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                  >
                    Paid / Refunded ({settledOrRefundedOrders.length})
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSubPanel('TILL')}
                  className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Back to Till
                </button>
              </div>
            </div>

            {ordersTab === 'PAID' ? (
              settledOrRefundedOrders.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500 text-sm">
                  No settled orders yet in Shift #{ctx.shift.shiftNumber}.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {settledOrRefundedOrders.map((ord) => (
                    <div key={ord.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="font-mono-tabular font-bold text-slate-900">{ord.orderNumber}</span>
                          <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${ord.status === 'REFUNDED' ? 'bg-red-100 text-red-800' : 'bg-emerald-50 text-emerald-800'}`}>
                            {ord.channel} · {ord.status}
                          </span>
                        </div>
                        <ul className="space-y-1 text-sm text-slate-700 mb-3 border-t border-slate-100 pt-2">
                          {ord.items.map((it) => (
                            <li key={it.lineId} className="flex justify-between">
                              <span className="truncate">{it.qty}x {it.name}</span>
                              <span className="tabular-nums text-slate-500">{formatPKR(it.unitPricePaisa * it.qty)}</span>
                            </li>
                          ))}
                        </ul>
                        {ord.refundReason && (
                          <p className="text-xs text-red-700 mb-2">Refunded: {ord.refundReason}</p>
                        )}
                      </div>
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 tabular-nums">{formatPKR(ord.totalPaisa)}</span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setReceiptOrder(ord)}
                            className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                          >
                            Reprint
                          </button>
                          {ord.status === 'PAID' && (
                            <button
                              type="button"
                              onClick={() => setRefundTargetOrder(ord)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-md cursor-pointer"
                            >
                              Refund (PIN)
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : heldOrFiredOrders.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500 text-sm">
                No parked or open unpaid orders in Shift #{ctx.shift.shiftNumber}.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {heldOrFiredOrders.map((ord) => (
                  <div key={ord.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-mono-tabular font-bold text-slate-900">{ord.orderNumber}</span>
                        <span className="text-xs font-medium text-slate-600">
                          {ord.channel} {ord.tableName ? `· ${ord.tableName}` : ''} · {ord.status}
                        </span>
                      </div>
                      <ul className="space-y-1 text-sm text-slate-700 mb-4 border-t border-slate-100 pt-2">
                        {ord.items.map((it) => (
                          <li key={it.lineId} className="flex justify-between">
                            <span className="truncate">{it.qty}x {it.name}</span>
                            <span className="tabular-nums text-slate-500">{formatPKR(it.unitPricePaisa * it.qty)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 tabular-nums">{formatPKR(ord.totalPaisa)}</span>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAmendTargetOrder(ord);
                            setAmendNote('TEZ MIRCH + EXTRA GARLIC');
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-md cursor-pointer"
                        >
                          Amend Diff
                        </button>
                        <button
                          type="button"
                          onClick={() => setVoidTargetOrder(ord)}
                          className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md cursor-pointer"
                        >
                          Void
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveHeldOrder(ord);
                            setTenderLines([]);
                            setCheckoutOpen(true);
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer"
                        >
                          Recall & Pay
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeSubPanel === 'CASH_DRAWER' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-3xl mx-auto space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Cash Drawer Operations</h2>
                <p className="text-sm text-slate-500">Pay-In, Petty-Cash Pay-Out, and Audited No-Sale Drawer Kicks</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSubPanel('TILL')}
                className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Back to Till
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setCashEventType('PAY_OUT')}
                  className={`flex-1 min-h-[44px] rounded-lg text-sm font-semibold border cursor-pointer ${
                    cashEventType === 'PAY_OUT' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  Cash Pay-Out (Expense)
                </button>
                <button
                  type="button"
                  onClick={() => setCashEventType('PAY_IN')}
                  className={`flex-1 min-h-[44px] rounded-lg text-sm font-semibold border cursor-pointer ${
                    cashEventType === 'PAY_IN' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  Cash Pay-In (Add Float)
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Amount (PKR)</label>
                  <input
                    type="number"
                    placeholder="e.g. 1500"
                    value={cashEventPkr}
                    onChange={(e) => setCashEventPkr(e.target.value)}
                    className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Reason</label>
                  <input
                    type="text"
                    placeholder="e.g. Ice blocks / Generator diesel"
                    value={cashEventReason}
                    onChange={(e) => setCashEventReason(e.target.value)}
                    className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-3 pt-2">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch('/api/v1/shifts/cash-event', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        type: cashEventType,
                        amountPaisa: Math.round(Number(cashEventPkr) * 100),
                        reason: cashEventReason,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) return showToast('err', data.message);
                    onRefresh(data);
                    setCashEventPkr('');
                    setCashEventReason('');
                    showToast('ok', 'Cash drawer event logged');
                  }}
                  className="px-5 min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  Save Cash Event
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const { transport } = await hardwareHub.kickCashDrawer({ reason: 'No-Sale Manual Kick' });
                    const res = await fetch('/api/v1/shifts/no-sale', { method: 'POST' });
                    const data = await res.json();
                    onRefresh(data);
                    showToast('err', `Cash Drawer Kicked (${transport}) — Audited with CCTV Bookmark`);
                  }}
                  className="px-5 min-h-[44px] bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-sm font-semibold rounded-lg cursor-pointer"
                >
                  Open Drawer (No-Sale — Audited)
                </button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">Shift #{ctx.shift.shiftNumber} Drawer Events</h3>
              {ctx.shift.cashEvents.length === 0 ? (
                <p className="text-sm text-slate-500">No cash events logged yet.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {ctx.shift.cashEvents.map((ev) => (
                    <div key={ev.id} className="py-2.5 flex items-center justify-between text-sm">
                      <div>
                        <span className="font-medium text-slate-900">{ev.reason}</span>
                        <span className="ml-2 text-xs text-slate-500">{ev.type} · {ev.createdBy}</span>
                      </div>
                      <span className={`font-mono-tabular font-semibold ${ev.type === 'PAY_IN' ? 'text-emerald-700' : 'text-red-700'}`}>
                        {ev.type === 'PAY_IN' ? '+' : '-'}{formatPKR(ev.amountPaisa)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeSubPanel === 'CLOSE_Z' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-3xl mx-auto space-y-5">
            {/* Manager-PIN Mid-Shift X-Report */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-blue-600" />
                    <span>Mid-Shift X-Report (Manager PIN 9999 Required)</span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    Cashiers cannot see expected till totals during Blind Close-Z; Manager PIN unlocks a live X-Report snapshot.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    placeholder="Manager PIN (9999)"
                    value={xReportPin}
                    onChange={(e) => setXReportPin(e.target.value)}
                    className="w-36 h-9 px-3 border border-slate-300 rounded-lg text-xs font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch('/api/v1/shifts/x-report', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ managerPin: xReportPin }),
                      });
                      const data = await res.json();
                      if (!res.ok) return showToast('err', data.message || 'Invalid Manager PIN');
                      setXReportData(data);
                      setXReportPin('');
                    }}
                    className="px-3.5 h-9 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View X-Report</span>
                  </button>
                  {xReportData && (
                    <button
                      type="button"
                      onClick={() => setXReportData(null)}
                      className="px-2.5 h-9 border border-slate-200 text-slate-600 text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Hide
                    </button>
                  )}
                </div>
              </div>

              {xReportData && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 text-xs">
                  <div className="p-3 bg-slate-50 rounded-lg">
                    <p className="text-slate-500">Settled Orders</p>
                    <p className="text-base font-bold text-slate-900 font-mono-tabular">{xReportData.orderCount}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg">
                    <p className="text-slate-500">Net Sales + Tax</p>
                    <p className="text-base font-bold text-slate-900 font-mono-tabular">
                      {formatPKR(xReportData.netSalesPaisa + xReportData.taxPaisa)}
                    </p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg">
                    <p className="text-slate-500">Digital Sales</p>
                    <p className="text-base font-bold text-blue-700 font-mono-tabular">
                      {formatPKR(xReportData.digitalSalesPaisa)}
                    </p>
                  </div>
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
                    <p className="text-emerald-800 font-medium">Expected Drawer Cash</p>
                    <p className="text-base font-bold text-emerald-900 font-mono-tabular">
                      {formatPKR(xReportData.expectedCashPaisa)}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* KDS Kitchen Shutdown Hygiene SOP Status (when M-01 active) */}
            {kdsActive && (
              <div
                className={`border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 ${
                  ctx.shift.hygieneChecklistDone
                    ? 'bg-emerald-50 border-emerald-200'
                    : 'bg-amber-50 border-amber-200'
                }`}
              >
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    {ctx.shift.hygieneChecklistDone
                      ? `Kitchen Shutdown Hygiene SOP Signed ✓ (${ctx.shift.hygieneSignedBy || 'Head Chef'})`
                      : 'Kitchen Shutdown Hygiene SOP Pending (M-01 Active)'}
                  </p>
                  <p className="text-xs text-slate-600">
                    {ctx.shift.hygieneChecklistDone
                      ? 'Fryer, chiller <4°C, gas manifold, and exhaust hood verified before Close-Z.'
                      : 'Sign off with Head Chef PIN (3333) or Manager PIN (9999) before sealing Close-Z.'}
                  </p>
                </div>
                {!ctx.shift.hygieneChecklistDone && (
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      maxLength={4}
                      placeholder="Chef PIN (3333)"
                      value={hygieneChefPin}
                      onChange={(e) => setHygieneChefPin(e.target.value)}
                      className="w-32 h-9 px-2.5 bg-white border border-amber-300 rounded-lg text-xs font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch('/api/v1/shifts/hygiene-signoff', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ chefPin: hygieneChefPin }),
                        });
                        const data = await res.json();
                        if (!res.ok) return showToast('err', data.message || 'Invalid Chef PIN');
                        onRefresh(data);
                        setHygieneChefPin('');
                        showToast('ok', 'Kitchen Hygiene SOP signed for shift close');
                      }}
                      className="h-9 px-3.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Verify Hygiene SOP
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Blind Close-Z & Denomination Count</h2>
                <p className="text-sm text-slate-500">
                  Shift #{ctx.shift.shiftNumber} · Expected cash is hidden by blind-close policy (R-19/R-27)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSubPanel('TILL')}
                className="px-4 py-2 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {DENOMINATIONS.map((d) => {
                const count = denomCounts[d.valuePaisa] || 0;
                return (
                  <div key={d.valuePaisa} className="flex items-center justify-between p-3 border border-slate-200 rounded-lg">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{d.label}</p>
                      <p className="text-xs text-slate-500 tabular-nums">{formatPKR(count * d.valuePaisa)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDenomCounts((p) => ({ ...p, [d.valuePaisa]: Math.max(0, (p[d.valuePaisa] || 0) - 1) }))}
                        className="w-10 h-10 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <input
                        type="number"
                        value={count}
                        onChange={(e) => setDenomCounts((p) => ({ ...p, [d.valuePaisa]: Math.max(0, Number(e.target.value)) }))}
                        className="w-14 h-10 text-center border border-slate-200 rounded-lg font-mono-tabular text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setDenomCounts((p) => ({ ...p, [d.valuePaisa]: (p[d.valuePaisa] || 0) + 1 }))}
                        className="w-10 h-10 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">Total Physical Cash Counted</span>
              <span className="text-2xl font-bold text-slate-900 font-mono-tabular">
                {formatPKR(DENOMINATIONS.reduce((s, d) => s + (denomCounts[d.valuePaisa] || 0) * d.valuePaisa, 0))}
              </span>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-600 mb-2">Variance Reason Tag (Required if variance exists)</p>
              <div className="flex flex-wrap gap-2">
                {['Exact Match / No Variance', 'Mandi Petty Cash Unlogged', 'Change Error', 'Shortage — Manager Review'].map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => setVarianceReason(reason)}
                    className={`px-3 py-2 rounded-lg text-xs font-medium border cursor-pointer ${
                      varianceReason === reason
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {reason}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCloseZ()}
              className="w-full min-h-[52px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg transition-colors cursor-pointer"
            >
              Seal Shift #{ctx.shift.shiftNumber} & Post Balanced Z-Journal
            </button>
            </div>
          </div>
        </div>
      )}

      {/* Main 3-Zone Landscape POS Till (Screen 03) */}
      {activeSubPanel === 'TILL' && (
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
          {/* Center Catalog Zone */}
          <div className="flex-1 flex flex-col overflow-hidden p-4 lg:p-5 gap-3">
            {/* Search & Quick Keys */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  id="till-barcode-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleBarcodeOrSearchKey}
                  placeholder="Search menu or scan barcode (8961001001 + Enter)..."
                  className="w-full h-11 pl-10 pr-24 bg-white border border-slate-200 rounded-xl text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      title="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setBarcodeScannerOpen(true)}
                    title="Open Camera / Simulator Barcode & Gift Card Scanner"
                    className="h-7 px-2 rounded-md bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 border border-slate-200 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Scan</span>
                  </button>
                </div>
              </div>

              {combosActive && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch('/api/v1/catalog/happy-hour', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ active: !ctx.happyHourActive }),
                      });
                      if (res.ok) onRefresh(await res.json());
                    }}
                    className={`h-11 px-3.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      ctx.happyHourActive
                        ? 'bg-amber-50 border-amber-300 text-amber-800'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5" />
                    <span>Happy Hour: {ctx.happyHourActive ? 'ON' : 'OFF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomerDisplayOpen(true)}
                    className="h-11 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>Customer Display</span>
                  </button>
                </>
              )}

              {ctx.orders.some((o) => o.status === 'PAID') && (
                <button
                  type="button"
                  onClick={() => {
                    const lastPaid = ctx.orders.find((o) => o.status === 'PAID');
                    if (lastPaid) setReceiptOrder(lastPaid);
                  }}
                  className="h-11 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  <span>Last Receipt</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setZPreviewOpen(true)}
                className="h-11 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <FileText className="w-3.5 h-3.5 text-emerald-400" />
                <span>Daily Z-Report</span>
              </button>

              {darkKitchenActive && (
                <span className="h-11 px-3.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-800 text-xs font-semibold flex items-center whitespace-nowrap">
                  Brand: {ctx.enterprise.activeDarkBrand.replace('_', ' ')}
                </span>
              )}
            </div>

            {/* Quick Keys Strip */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <span className="text-xs font-medium text-slate-500 whitespace-nowrap">Quick Keys:</span>
              {ctx.catalog
                .filter((c) => c.isQuickKey && !c.soldOut86)
                .map((qk) => (
                  <button
                    key={qk.id}
                    type="button"
                    onClick={() => addDirectOrOpenDrawer(qk)}
                    className="h-9 px-3 bg-white hover:bg-emerald-50 hover:border-emerald-300 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    {qk.name} · <span className="tabular-nums text-emerald-700">{formatPKR(getEffectivePrice(qk))}</span>
                  </button>
                ))}
            </div>

            {/* Category Tabs */}
            <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg w-fit overflow-x-auto max-w-full">
              {CATEGORIES.map((cat) => {
                if (cat === 'Deals' && !combosActive) return null;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3.5 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      selectedCategory === cat
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            {/* Menu Grid — Orion POS Visual Catalog */}
            <div className="flex-1 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5 content-start pr-1 pb-2">
              {filteredCatalog.map((item) => {
                const effPrice = getEffectivePrice(item);
                const discounted = effPrice < item.pricePaisa;
                const inCartQty = cart
                  .filter((c) => c.itemId === item.id)
                  .reduce((sum, c) => sum + c.qty, 0);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={item.soldOut86}
                    onClick={() => addDirectOrOpenDrawer(item)}
                    className={`group relative text-left bg-white border rounded-xl overflow-hidden flex flex-col transition-all duration-150 min-h-[168px] ${
                      item.soldOut86
                        ? 'border-slate-200 opacity-55 grayscale cursor-not-allowed'
                        : inCartQty > 0
                        ? 'border-emerald-500 ring-1 ring-emerald-500/25 shadow-sm cursor-pointer'
                        : 'border-slate-200/90 hover:border-emerald-500 hover:shadow-sm cursor-pointer'
                    }`}
                  >
                    {item.imageUrl ? (
                      <div className="h-28 w-full bg-slate-100 overflow-hidden relative">
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                        {inCartQty > 0 && !item.soldOut86 && (
                          <span className="absolute top-2 right-2 min-w-[26px] h-[26px] px-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold font-mono-tabular flex items-center justify-center shadow-sm">
                            {inCartQty}
                          </span>
                        )}
                        {item.isCombo && !item.soldOut86 && (
                          <span className="absolute bottom-2 left-2 px-2 py-0.5 bg-slate-900/80 text-white text-[10px] font-bold tracking-wide rounded">
                            COMBO
                          </span>
                        )}
                        {item.soldOut86 && (
                          <div className="absolute inset-0 bg-slate-900/65 flex items-center justify-center">
                            <span className="px-2.5 py-1 bg-red-600 text-white text-xs font-bold tracking-wide rounded">
                              86 · SOLD OUT
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="h-28 w-full bg-slate-50 border-b border-slate-100 p-3 flex flex-col justify-between relative">
                        <span className="text-xs font-medium text-slate-500">
                          {item.station} · {item.prepMinutes}m
                        </span>
                        {item.urduName && (
                          <span className="font-urdu text-lg font-bold text-slate-700 text-right">
                            {item.urduName}
                          </span>
                        )}
                        {inCartQty > 0 && !item.soldOut86 && (
                          <span className="absolute top-2 right-2 min-w-[26px] h-[26px] px-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold font-mono-tabular flex items-center justify-center">
                            {inCartQty}
                          </span>
                        )}
                        {item.soldOut86 && (
                          <div className="absolute inset-0 bg-slate-900/65 flex items-center justify-center">
                            <span className="px-2.5 py-1 bg-red-600 text-white text-xs font-bold tracking-wide rounded">
                              86 · SOLD OUT
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                          {item.name}
                        </p>
                        {item.urduName && (
                          <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                            {item.station} · {item.prepMinutes}m
                          </p>
                        )}
                      </div>
                      <div className="flex items-baseline justify-between gap-2 pt-1 border-t border-slate-100">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-sm font-bold text-emerald-700 font-mono-tabular">
                            {formatPKR(effPrice)}
                          </span>
                          {discounted && (
                            <span className="text-xs text-slate-400 line-through font-mono-tabular">
                              {formatPKR(item.pricePaisa)}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-medium text-slate-400">
                          {item.modifierGroups.length > 0 ? 'Customize' : '1-Tap'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Cart / Order Panel */}
          <div className="w-full lg:w-[390px] xl:w-[420px] bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col shrink-0">
            {/* Channel & Table / Customer Header */}
            <div className="p-4 border-b border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-sm font-bold text-slate-900">Active Ticket</h3>
                  <span className="text-xs text-slate-500 font-mono-tabular">
                    {cart.reduce((s, c) => s + c.qty, 0)} items · Shift #{ctx.shift.shiftNumber}
                  </span>
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCart([]);
                      setBillDiscountPaisa(0);
                    }}
                    className="text-xs font-semibold text-slate-400 hover:text-red-600 cursor-pointer transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setChannel('TAKEAWAY')}
                  className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${
                    channel === 'TAKEAWAY' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Takeaway
                </button>
                {tablesActive && (
                  <button
                    type="button"
                    onClick={() => setChannel('DINE_IN')}
                    className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${
                      channel === 'DINE_IN' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Dine-In
                  </button>
                )}
                {deliveryActive && (
                  <button
                    type="button"
                    onClick={() => setChannel('DELIVERY')}
                    className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${
                      channel === 'DELIVERY' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Delivery
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {channel === 'DINE_IN' && tablesActive && (
                  <select
                    value={selectedTableId}
                    onChange={(e) => setSelectedTableId(e.target.value)}
                    className="h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800"
                  >
                    {ctx.tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.zone}) · {t.status}
                      </option>
                    ))}
                  </select>
                )}

                {channel === 'DELIVERY' && deliveryActive && (
                  <select
                    value={deliveryZone.label}
                    onChange={(e) => {
                      const zones = [
                        { label: 'Gulberg III · 2.1 km', feePaisa: 10000 },
                        { label: 'DHA Phase 5 · 4.2 km', feePaisa: 15000 },
                        { label: 'Johar Town · 7.5 km', feePaisa: 25000 },
                      ];
                      const found = zones.find((z) => z.label === e.target.value);
                      if (found) setDeliveryZone(found);
                    }}
                    className="h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800"
                  >
                    <option value="Gulberg III · 2.1 km">Gulberg III (Rs 100)</option>
                    <option value="DHA Phase 5 · 4.2 km">DHA Ph 5 (Rs 150)</option>
                    <option value="Johar Town · 7.5 km">Johar Town (Rs 250)</option>
                  </select>
                )}

                <select
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  className={`h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 ${
                    channel === 'TAKEAWAY' ? 'col-span-2' : ''
                  }`}
                >
                  <option value="">Walk-In / Select Khata Customer...</option>
                  {ctx.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Due: {formatPKR(c.currentDuePaisa)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Cart Items List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {cart.length === 0 ? (
                <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center text-slate-400 px-4">
                  <Receipt className="w-8 h-8 mb-2 text-slate-300" />
                  <p className="text-sm font-medium text-slate-600">Current Ticket Empty</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Tap menu items or scan a barcode to start billing in 3 taps.
                  </p>
                </div>
              ) : (
                cart.map((line) => (
                  <div key={line.lineId} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 leading-tight">
                          {line.name}
                          {line.seatNo ? (
                            <span className="ml-1.5 text-xs font-normal text-slate-500">· Seat {line.seatNo}</span>
                          ) : null}
                        </p>
                        {line.modifiers.length > 0 && (
                          <p className="text-xs text-slate-600 mt-0.5">
                            {line.modifiers.map((m) => m.label).join(' · ')}
                          </p>
                        )}
                        {line.comboChoices && line.comboChoices.length > 0 && (
                          <p className="text-xs text-emerald-700 mt-0.5">
                            {line.comboChoices.join(' + ')}
                          </p>
                        )}
                        {line.note && (
                          <p className="text-[11px] font-medium text-amber-800 mt-0.5">Note: {line.note}</p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-sm font-bold text-slate-900 font-mono-tabular block">
                          {formatPKR(Math.max(0, line.unitPricePaisa * line.qty - line.discountPaisa))}
                        </span>
                        {line.discountPaisa > 0 && (
                          <span className="text-[10px] font-mono-tabular text-emerald-700">
                            -{formatPKR(line.discountPaisa)} line disc
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1 gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev
                                .map((p) => (p.lineId === line.lineId ? { ...p, qty: p.qty - 1 } : p))
                                .filter((p) => p.qty > 0)
                            )
                          }
                          className="w-8 h-8 bg-white border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-7 text-center text-sm font-semibold tabular-nums">{line.qty}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev.map((p) => (p.lineId === line.lineId ? { ...p, qty: p.qty + 1 } : p))
                            )
                          }
                          className="w-8 h-8 bg-white border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev.map((p) =>
                                p.lineId === line.lineId
                                  ? { ...p, discountPaisa: p.discountPaisa > 0 ? 0 : Math.round(p.unitPricePaisa * p.qty * 0.1) }
                                  : p
                              )
                            )
                          }
                          className={`px-2 py-1 rounded text-[10px] font-semibold border cursor-pointer ${
                            line.discountPaisa > 0
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          {line.discountPaisa > 0 ? '-10% ✓' : '-10%'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev.map((p) =>
                                p.lineId === line.lineId
                                  ? { ...p, note: p.note ? undefined : 'Make Extra Crispy / Serve Hot' }
                                  : p
                              )
                            )
                          }
                          className={`px-2 py-1 rounded text-[10px] font-semibold border cursor-pointer ${
                            line.note
                              ? 'bg-amber-50 border-amber-300 text-amber-800'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          Note
                        </button>
                        <button
                          type="button"
                          onClick={() => setCart((prev) => prev.filter((p) => p.lineId !== line.lineId))}
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Remove line"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Totals & Action Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50/80 space-y-3">
              <div className="space-y-1 text-sm">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono-tabular">{formatPKR(cartSubtotalPaisa)}</span>
                </div>
                {deliveryFeePaisa > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Delivery ({deliveryZone.label})</span>
                    <span className="font-mono-tabular">{formatPKR(deliveryFeePaisa)}</span>
                  </div>
                )}
                <div className="flex justify-between text-slate-600">
                  <span>
                    Est. Tax ({zatcaActive ? '15% ZATCA VAT' : dualTaxActive ? '16% Cash / 8% Digital' : '16% Standard'})
                  </span>
                  <span className="font-mono-tabular">
                    {formatPKR(computeDualTax(netSubtotalPaisa, [], dualTaxActive, zatcaActive).taxPaisa)}
                  </span>
                </div>
                {billDiscountPaisa > 0 && (
                  <div className="flex justify-between text-emerald-700 font-medium">
                    <span>Discount</span>
                    <span className="font-mono-tabular">-{formatPKR(billDiscountPaisa)}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => setBillDiscountPaisa((d) => (d > 0 ? 0 : Math.round(cartSubtotalPaisa * 0.1)))}
                  className="px-3 h-10 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <Percent className="w-3.5 h-3.5" />
                  <span>{billDiscountPaisa > 0 ? 'Clear 10%' : '10% Disc'}</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => void submitOrder('HOLD')}
                  className="px-3 h-10 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                  <span>Hold</span>
                </button>
                {splitActive && (
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={() => {
                      setPaidSplitShares({});
                      setSplitGuestTenders({});
                      setSplitOpen(true);
                    }}
                    className="px-3 h-10 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                  >
                    <Split className="w-3.5 h-3.5" />
                    <span>Split</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={cart.length === 0 || !kdsActive}
                  onClick={() => void submitOrder('FIRE')}
                  className="min-h-[56px] px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white font-semibold rounded-lg text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ChefHat className="w-4 h-4" />
                  <span>Send Kitchen</span>
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => {
                    setActiveHeldOrder(null);
                    setTenderLines([]);
                    setSelectedMethod('CASH');
                    setApplyTillCashback(false);
                    setCheckoutTipMode('NONE');
                    setCheckoutOpen(true);
                  }}
                  className="min-h-[56px] px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold rounded-lg text-sm flex items-center justify-center gap-2 font-mono-tabular cursor-pointer"
                >
                  <span>
                    Pay {formatPKR(netSubtotalPaisa + computeDualTax(netSubtotalPaisa, [], dualTaxActive, zatcaActive).taxPaisa + deliveryFeePaisa)}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Screen 04: Slide-Over Modifier & Combo Deal Drawer */}
      {drawerItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-end">
          <div className="w-full max-w-[440px] bg-white h-full flex flex-col border-l border-slate-200">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{drawerItem.name}</h3>
                <p className="text-xs text-slate-500">
                  Station: {drawerItem.station} · Prep {drawerItem.prepMinutes}m
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerItem(null)}
                className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {channel === 'DINE_IN' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-2">Seat Assignment (for By-Seat Split)</label>
                  <div className="flex gap-2">
                    {[1, 2, 3, 4].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSeatNo(s)}
                        className={`px-3.5 py-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                          seatNo === s ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        Seat {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {drawerItem.isCombo && drawerItem.comboSlots && (
                <div className="space-y-4">
                  {drawerItem.comboSlots.map((slot) => (
                    <div key={slot.id} className="border border-slate-200 rounded-xl p-4 space-y-2.5">
                      <p className="text-xs font-bold text-slate-900">{slot.title}</p>
                      <div className="space-y-2">
                        {slot.options.map((opt) => {
                          const chosen = comboSelections[slot.id]?.itemId === opt.itemId;
                          return (
                            <button
                              key={opt.itemId}
                              type="button"
                              onClick={() => setComboSelections((prev) => ({ ...prev, [slot.id]: opt }))}
                              className={`w-full p-3 rounded-lg border text-left text-sm flex items-center justify-between cursor-pointer ${
                                chosen
                                  ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-semibold'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <span>{opt.name}</span>
                              <span className="font-mono-tabular text-xs">
                                {opt.upchargePaisa > 0 ? `+${formatPKR(opt.upchargePaisa)}` : 'Included'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {drawerItem.modifierGroups.map((grp) => {
                const chosenList = selectedMods[grp.id] || [];
                const satisfied = chosenList.length >= grp.minSelect;
                return (
                  <div key={grp.id} className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-900">{grp.name}</p>
                      {grp.minSelect > 0 && (
                        <span
                          className={`text-xs font-semibold ${
                            satisfied ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {satisfied ? '✓ Required Satisfied' : `Pick ${grp.minSelect}`}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      {grp.options.map((opt) => {
                        const isSelected = chosenList.some((m) => m.optionId === opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setSelectedMods((prev) => {
                                const current = prev[grp.id] || [];
                                if (grp.maxSelect === 1) {
                                  return {
                                    ...prev,
                                    [grp.id]: [{ groupId: grp.id, optionId: opt.id, label: opt.label, urduLabel: opt.urduLabel, badgeColor: opt.badgeColor, pricePaisa: opt.pricePaisa }],
                                  };
                                }
                                if (isSelected) {
                                  return { ...prev, [grp.id]: current.filter((m) => m.optionId !== opt.id) };
                                }
                                if (current.length >= grp.maxSelect) return prev;
                                return {
                                  ...prev,
                                  [grp.id]: [...current, { groupId: grp.id, optionId: opt.id, label: opt.label, urduLabel: opt.urduLabel, badgeColor: opt.badgeColor, pricePaisa: opt.pricePaisa }],
                                };
                              });
                            }}
                            className={`min-h-[48px] px-4 py-2.5 rounded-lg border flex items-center justify-between text-sm cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-emerald-50 border-emerald-600 text-emerald-950 font-semibold'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span>{opt.label}</span>
                              {opt.urduLabel && (
                                <span className="font-urdu text-sm text-slate-500">({opt.urduLabel})</span>
                              )}
                            </div>
                            <span className="font-mono-tabular text-xs">
                              {opt.pricePaisa > 0 ? `+${formatPKR(opt.pricePaisa)}` : 'Free'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-5 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                disabled={!drawerValid}
                onClick={confirmDrawerAdd}
                className="w-full min-h-[56px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold rounded-lg text-base font-mono-tabular cursor-pointer"
              >
                Add to Cart — {formatPKR(drawerTotalPaisa)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screen 05: Split-Check Interactive Modal (M-03) */}
      {splitOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Split Check Engine (M-03)</h3>
                <p className="text-xs text-slate-500">
                  Independent per-guest tender (Cash 16% vs Card/Raast 8%) & deterministic paisa remainder
                </p>
              </div>
              <button type="button" onClick={() => setSplitOpen(false)} className="p-2 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto">
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {[
                  { id: 'by_item', label: 'By Item' },
                  { id: 'by_seat', label: 'By Seat' },
                  { id: 'n_way', label: 'N-Way Equal' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setSplitMode(tab.id as typeof splitMode);
                      setPaidSplitShares({});
                    }}
                    className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${
                      splitMode === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {splitMode === 'n_way' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between bg-slate-50 p-4 rounded-lg border border-slate-200">
                    <span className="text-sm font-semibold text-slate-800">Number of Guests (2–12)</span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setNWayCount((n) => Math.max(2, n - 1))}
                        className="w-10 h-10 bg-white border border-slate-200 rounded-lg flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="text-lg font-bold font-mono-tabular w-8 text-center">{nWayCount}</span>
                      <button
                        type="button"
                        onClick={() => setNWayCount((n) => Math.min(12, n + 1))}
                        className="w-10 h-10 bg-white border border-slate-200 rounded-lg flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {splitNWayPaisa(netSubtotalPaisa, nWayCount).map((share, idx) => {
                      const method = splitGuestTenders[idx] || 'CASH';
                      const tax = computeDualTax(share, [{ method, amountPaisa: share }], dualTaxActive, zatcaActive).taxPaisa;
                      const due = share + tax;
                      const paidOrd = paidSplitShares[idx];
                      return (
                        <div key={idx} className={`p-3.5 border rounded-lg space-y-2.5 ${paidOrd ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200'}`}>
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-slate-600">Guest {idx + 1}</p>
                            {paidOrd && <span className="text-[11px] font-bold text-emerald-700">Paid {paidOrd} ✓</span>}
                          </div>
                          <p className="text-lg font-bold text-slate-900 font-mono-tabular">{formatPKR(due)}</p>
                          <p className="text-[11px] text-slate-500 font-mono-tabular">
                            Base {formatPKR(share)} + Tax {formatPKR(tax)}
                          </p>
                          {!paidOrd && (
                            <>
                              <div className="grid grid-cols-3 gap-1">
                                {(['CASH', 'CARD', 'RAAST'] as const).map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => setSplitGuestTenders((p) => ({ ...p, [idx]: m }))}
                                    className={`py-1 rounded text-[10px] font-bold border cursor-pointer ${
                                      method === m ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
                                    }`}
                                  >
                                    {zatcaActive
                                      ? `${m === 'CASH' ? 'Cash' : m === 'CARD' ? 'Card' : 'Raast'} 15%`
                                      : m === 'CASH'
                                      ? 'Cash 16%'
                                      : m === 'CARD'
                                      ? 'Card 8%'
                                      : 'Raast 8%'}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                disabled={offlineMode}
                                onClick={async () => {
                                  const res = await fetch('/api/v1/orders', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      idempotencyKey: `split-n-${Date.now()}-${idx}`,
                                      channel,
                                      tableId: channel === 'DINE_IN' ? selectedTableId : undefined,
                                      items: [
                                        {
                                          lineId: `spl-${idx}`,
                                          itemId: cart[0]?.itemId || 'split-share',
                                          name: `Split Check (${idx + 1}/${nWayCount})`,
                                          station: 'Grill',
                                          prepMinutes: 5,
                                          qty: 1,
                                          unitPricePaisa: share,
                                          discountPaisa: 0,
                                          modifiers: [],
                                        },
                                      ],
                                      tenders: [{ id: `st-${idx}`, method, amountPaisa: due, reference: `SPLIT-${idx + 1}` }],
                                      mode: 'PAY',
                                    }),
                                  });
                                  const data = await res.json();
                                  if (!res.ok) return showToast('err', data.message || 'Share settlement failed');
                                  onRefresh(data.context);
                                  setPaidSplitShares((p) => ({ ...p, [idx]: data.order.orderNumber }));
                                  showToast('ok', `Guest ${idx + 1} paid ${formatPKR(due)} (${data.order.orderNumber})`);
                                }}
                                className="w-full py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-md cursor-pointer"
                              >
                                Settle Guest {idx + 1}
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {splitMode === 'by_item' && (() => {
                const g1Items = cart.filter((c) => !guest2Ids.includes(c.lineId));
                const g2Items = cart.filter((c) => guest2Ids.includes(c.lineId));
                const checks = [
                  { idx: 1, label: 'Guest 1 Check', list: g1Items },
                  { idx: 2, label: 'Guest 2 Check', list: g2Items },
                ];
                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {checks.map((chk) => {
                      const sub = chk.list.reduce((s, l) => s + l.unitPricePaisa * l.qty, 0);
                      const method = splitGuestTenders[chk.idx] || 'CASH';
                      const tax = computeDualTax(sub, [{ method, amountPaisa: sub }], dualTaxActive, zatcaActive).taxPaisa;
                      const due = sub + tax;
                      const paidOrd = paidSplitShares[chk.idx];
                      return (
                        <div key={chk.idx} className={`border rounded-lg p-3.5 space-y-2.5 ${paidOrd ? 'border-emerald-300 bg-emerald-50/50' : 'border-slate-200'}`}>
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-slate-700">{chk.label}</p>
                            <span className="font-mono-tabular text-sm font-bold text-slate-900">{formatPKR(due)}</span>
                          </div>
                          {chk.list.length === 0 ? (
                            <p className="text-xs text-slate-400 py-2">No items assigned</p>
                          ) : (
                            chk.list.map((c) => (
                              <div key={c.lineId} className={`flex items-center justify-between gap-2 text-xs p-2 rounded ${chk.idx === 2 ? 'bg-emerald-50' : 'bg-slate-50'}`}>
                                <span className="truncate">{c.qty}x {c.name}</span>
                                {!paidOrd && (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {!c.lineId.includes('-half') && !c.lineId.includes('-third') && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const [p1, p2] = splitNWayPaisa(c.unitPricePaisa * c.qty, 2);
                                            const first: OrderItem = { ...c, lineId: `${c.lineId}-half1`, qty: 1, unitPricePaisa: p1, name: `${c.name} (1/2 Share)` };
                                            const second: OrderItem = { ...c, lineId: `${c.lineId}-half2`, qty: 1, unitPricePaisa: p2, name: `${c.name} (1/2 Share)` };
                                            setCart((prev) => prev.flatMap((x) => (x.lineId === c.lineId ? [first, second] : [x])));
                                            setGuest2Ids((p) => [...p.filter((id) => id !== c.lineId), second.lineId]);
                                            showToast('ok', `Split ${c.name} 1/2 across Guest 1 & Guest 2`);
                                          }}
                                          className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                                        >
                                          1/2
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const [p1, p2, p3] = splitNWayPaisa(c.unitPricePaisa * c.qty, 3);
                                            const one: OrderItem = { ...c, lineId: `${c.lineId}-third1`, qty: 1, unitPricePaisa: p1, name: `${c.name} (1/3 Share)` };
                                            const two: OrderItem = { ...c, lineId: `${c.lineId}-third2`, qty: 1, unitPricePaisa: p2, name: `${c.name} (1/3 Share)` };
                                            const three: OrderItem = { ...c, lineId: `${c.lineId}-third3`, qty: 1, unitPricePaisa: p3, name: `${c.name} (1/3 Share)` };
                                            setCart((prev) => prev.flatMap((x) => (x.lineId === c.lineId ? [one, two, three] : [x])));
                                            setGuest2Ids((p) => [...p.filter((id) => id !== c.lineId), three.lineId]);
                                            showToast('ok', `Split ${c.name} 1/3 across Guest checks`);
                                          }}
                                          className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                                        >
                                          1/3
                                        </button>
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setGuest2Ids((p) =>
                                          chk.idx === 1 ? [...p, c.lineId] : p.filter((id) => id !== c.lineId)
                                        )
                                      }
                                      className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                                    >
                                      {chk.idx === 1 ? 'Move →' : '← Return'}
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))
                          )}
                          {chk.list.length > 0 && !paidOrd && (
                            <div className="pt-2 border-t border-slate-100 space-y-2">
                              <div className="grid grid-cols-3 gap-1">
                                {(['CASH', 'CARD', 'RAAST'] as const).map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => setSplitGuestTenders((p) => ({ ...p, [chk.idx]: m }))}
                                    className={`py-1 rounded text-[10px] font-bold border cursor-pointer ${
                                      method === m ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
                                    }`}
                                  >
                                    {zatcaActive
                                      ? `${m === 'CASH' ? 'Cash' : m === 'CARD' ? 'Card' : 'Raast'} 15%`
                                      : m === 'CASH'
                                      ? 'Cash 16%'
                                      : m === 'CARD'
                                      ? 'Card 8%'
                                      : 'Raast 8%'}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                disabled={offlineMode}
                                onClick={async () => {
                                  const res = await fetch('/api/v1/orders', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      idempotencyKey: `split-it-${Date.now()}-${chk.idx}`,
                                      channel,
                                      tableId: channel === 'DINE_IN' ? selectedTableId : undefined,
                                      items: chk.list,
                                      tenders: [{ id: `st-${chk.idx}`, method, amountPaisa: due, reference: `BYITEM-G${chk.idx}` }],
                                      mode: 'PAY',
                                    }),
                                  });
                                  const data = await res.json();
                                  if (!res.ok) return showToast('err', data.message || 'Check payment failed');
                                  onRefresh(data.context);
                                  setPaidSplitShares((p) => ({ ...p, [chk.idx]: data.order.orderNumber }));
                                  showToast('ok', `${chk.label} paid ${formatPKR(due)} (${data.order.orderNumber})`);
                                }}
                                className="w-full py-2 bg-emerald-600 text-white text-xs font-semibold rounded-md cursor-pointer"
                              >
                                Settle {chk.label} ({formatPKR(due)})
                              </button>
                            </div>
                          )}
                          {paidOrd && <p className="text-xs font-bold text-emerald-700">Settled · Receipt {paidOrd} ✓</p>}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {splitMode === 'by_seat' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[1, 2, 3, 4].map((s) => {
                    const seatItems = cart.filter((c) => (c.seatNo || 1) === s);
                    const seatSub = seatItems.reduce((sum, i) => sum + i.unitPricePaisa * i.qty, 0);
                    const method = splitGuestTenders[s] || 'CASH';
                    const tax = computeDualTax(seatSub, [{ method, amountPaisa: seatSub }], dualTaxActive, zatcaActive).taxPaisa;
                    const due = seatSub + tax;
                    const paidOrd = paidSplitShares[s];
                    return (
                      <div key={s} className={`border rounded-lg p-3.5 space-y-2 ${paidOrd ? 'border-emerald-300 bg-emerald-50/50' : 'border-slate-200'}`}>
                        <div className="flex justify-between text-xs font-semibold text-slate-700">
                          <span>Seat {s}</span>
                          <span className="font-mono-tabular">{seatItems.length > 0 ? formatPKR(due) : formatPKR(0)}</span>
                        </div>
                        {seatItems.length === 0 ? (
                          <p className="text-xs text-slate-400">No items assigned</p>
                        ) : (
                          <>
                            {seatItems.map((i) => (
                              <div key={i.lineId} className="flex items-center justify-between gap-2 text-xs text-slate-700 bg-slate-50 px-2 py-1 rounded">
                                <span className="truncate">{i.qty}x {i.name}</span>
                                {!paidOrd && (
                                  <div className="flex items-center gap-0.5 shrink-0">
                                    {[1, 2, 3, 4].map((targetSeat) => (
                                      <button
                                        key={targetSeat}
                                        type="button"
                                        onClick={() =>
                                          setCart((prev) =>
                                            prev.map((x) => (x.lineId === i.lineId ? { ...x, seatNo: targetSeat } : x))
                                          )
                                        }
                                        className={`w-5 h-5 rounded text-[10px] font-bold cursor-pointer ${
                                          (i.seatNo || 1) === targetSeat
                                            ? 'bg-slate-900 text-white'
                                            : 'bg-white border border-slate-200 text-slate-500 hover:text-slate-900'
                                        }`}
                                      >
                                        {targetSeat}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ))}
                            {!paidOrd ? (
                              <div className="pt-2 space-y-2 border-t border-slate-100">
                                <div className="grid grid-cols-3 gap-1">
                                  {(['CASH', 'CARD', 'RAAST'] as const).map((m) => (
                                    <button
                                      key={m}
                                      type="button"
                                      onClick={() => setSplitGuestTenders((p) => ({ ...p, [s]: m }))}
                                      className={`py-1 rounded text-[10px] font-bold border cursor-pointer ${
                                        method === m ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
                                      }`}
                                    >
                                      {zatcaActive
                                        ? `${m === 'CASH' ? 'Cash' : m === 'CARD' ? 'Card' : 'Raast'} 15%`
                                        : m === 'CASH'
                                        ? 'Cash 16%'
                                        : m === 'CARD'
                                        ? 'Card 8%'
                                        : 'Raast 8%'}
                                    </button>
                                  ))}
                                </div>
                                <button
                                  type="button"
                                  disabled={offlineMode}
                                  onClick={async () => {
                                    const res = await fetch('/api/v1/orders', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({
                                        idempotencyKey: `split-seat-${Date.now()}-${s}`,
                                        channel,
                                        tableId: channel === 'DINE_IN' ? selectedTableId : undefined,
                                        items: seatItems,
                                        tenders: [{ id: `ss-${s}`, method, amountPaisa: due, reference: `SEAT-${s}` }],
                                        mode: 'PAY',
                                      }),
                                    });
                                    const data = await res.json();
                                    if (!res.ok) return showToast('err', data.message || 'Seat payment failed');
                                    onRefresh(data.context);
                                    setPaidSplitShares((p) => ({ ...p, [s]: data.order.orderNumber }));
                                    showToast('ok', `Seat ${s} paid ${formatPKR(due)} (${data.order.orderNumber})`);
                                  }}
                                  className="w-full py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-md cursor-pointer"
                                >
                                  Settle Seat {s} ({formatPKR(due)})
                                </button>
                              </div>
                            ) : (
                              <p className="text-xs font-bold text-emerald-700">Paid {paidOrd} ✓</p>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-wrap justify-between gap-2">
              {Object.keys(paidSplitShares).length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setBillDiscountPaisa(0);
                    setSplitOpen(false);
                  }}
                  className="px-4 py-2.5 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Clear Settled Split Ticket &amp; Done
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => {
                  setSplitOpen(false);
                  setCheckoutOpen(true);
                }}
                className="px-5 py-2.5 bg-emerald-600 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Proceed to Full Multi-Tender Sheet
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screen 06: Multi-Tender & Dual-Tax Checkout Sheet */}
      {checkoutOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[92vh]">
            {/* Dynamic PRA Dual-Tax Banner */}
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  {dualTaxActive ? 'PRA e-IMS Dual-Tax Engine (16% Cash / 8% Digital)' : 'Standard Tax Checkout'}
                </p>
                <div className="flex items-baseline gap-3 mt-0.5">
                  <span className="text-2xl font-bold text-slate-900 font-mono-tabular">
                    Total Due: {formatPKR(checkoutTotalPaisa)}
                  </span>
                  <span className="text-xs font-semibold text-blue-700">{checkoutTaxLabel}</span>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {digitalSavingsPaisa > 0 && (
                  <span className="px-3 py-1.5 bg-emerald-100 text-emerald-800 rounded-lg text-xs font-semibold tabular-nums">
                    Saved {formatPKR(digitalSavingsPaisa)} via Digital Payment
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setCheckoutOpen(false)}
                  className="p-2 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {offlineMode && (
              <div className="px-6 py-2.5 bg-amber-50 border-b border-amber-200 text-xs font-medium text-amber-900 flex items-center gap-2">
                <WifiOff className="w-4 h-4" />
                <span>LAN Offline Edge Bridge Active: Cash & Manual-Ref Card supported; Offline Udhaar capped at Rs 5,000.</span>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Left Column: Tender Method Picker & Dynamic QR */}
              <div className="space-y-4">
                <p className="text-xs font-semibold text-slate-500">Select Tender Method (Mix Cash + Digital Supported)</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => { setSelectedMethod('CASH'); setQrWaiting(false); }}
                    className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                      selectedMethod === 'CASH' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-800 border-slate-200'
                    }`}
                  >
                    <Banknote className="w-4 h-4" />
                    <span>Cash (16%)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSelectedMethod('CARD'); setQrWaiting(false); }}
                    className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                      selectedMethod === 'CARD' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-800 border-slate-200'
                    }`}
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>Card POS (8%)</span>
                  </button>
                  {raastActive && (
                    <button
                      type="button"
                      onClick={() => triggerDynamicQr('RAAST')}
                      className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                        selectedMethod === 'RAAST' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-800 border-slate-200'
                      }`}
                    >
                      <QrCode className="w-4 h-4" />
                      <span>Raast QR (8%)</span>
                    </button>
                  )}
                  {jazzCashActive && (
                    <button
                      type="button"
                      onClick={() => triggerDynamicQr('JAZZCASH')}
                      className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                        selectedMethod === 'JAZZCASH' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-800 border-slate-200'
                      }`}
                    >
                      <QrCode className="w-4 h-4" />
                      <span>JazzCash (8%)</span>
                    </button>
                  )}
                  {easypaisaActive && (
                    <button
                      type="button"
                      onClick={() => triggerDynamicQr('EASYPAISA')}
                      className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                        selectedMethod === 'EASYPAISA' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-800 border-slate-200'
                      }`}
                    >
                      <QrCode className="w-4 h-4" />
                      <span>Easypaisa (8%)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setSelectedMethod('UDHAAR'); setQrWaiting(false); }}
                    className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                      selectedMethod === 'UDHAAR' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-slate-800 border-slate-200'
                    }`}
                  >
                    <span>Udhaar Khata</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSelectedMethod('GIFT_CARD'); setQrWaiting(false); }}
                    className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                      selectedMethod === 'GIFT_CARD' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-slate-800 border-slate-200'
                    }`}
                  >
                    <Gift className="w-4 h-4" />
                    <span>Gift Card</span>
                  </button>
                  {corpActive && (
                    <button
                      type="button"
                      onClick={() => { setSelectedMethod('CORPORATE_KHATA'); setQrWaiting(false); }}
                      className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold col-span-2 flex items-center justify-center gap-2 cursor-pointer ${
                        selectedMethod === 'CORPORATE_KHATA' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-800 border-slate-200'
                      }`}
                    >
                      <span>Corporate Khata (Monthly Invoice)</span>
                    </button>
                  )}
                </div>

                {selectedMethod === 'GIFT_CARD' && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2">
                    <p className="text-xs font-semibold text-emerald-900">Select or Enter Gift Card Code</p>
                    <div className="flex flex-wrap gap-1.5">
                      {ctx.giftCards.map((gc) => (
                        <button
                          key={gc.code}
                          type="button"
                          onClick={() => setTenderRef(gc.code)}
                          className={`px-2.5 py-1 rounded text-[11px] font-mono-tabular font-semibold border cursor-pointer ${
                            tenderRef.toUpperCase() === gc.code
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-emerald-900 border-emerald-300'
                          }`}
                        >
                          {gc.code} ({formatPKR(gc.balancePaisa)})
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      placeholder="Gift Card Code (e.g. REK-GC-1000)"
                      value={tenderRef}
                      onChange={(e) => setTenderRef(e.target.value)}
                      className="w-full h-10 px-3 bg-white border border-emerald-300 rounded-lg text-xs font-mono-tabular"
                    />
                  </div>
                )}

                {selectedMethod === 'UDHAAR' && (
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
                  >
                    <option value="">Select Customer Account...</option>
                    {ctx.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · Limit {formatPKR(c.creditLimitPaisa)} (Used {formatPKR(c.currentDuePaisa)})
                      </option>
                    ))}
                  </select>
                )}

                {selectedMethod === 'CORPORATE_KHATA' && (
                  <div className="space-y-2">
                    <select
                      value={selectedCorporateId}
                      onChange={(e) => {
                        setSelectedCorporateId(e.target.value);
                        const found = ctx.corporates.find((c) => c.id === e.target.value);
                        setSelectedCorporateEmpId(found?.employees[0]?.id || '');
                      }}
                      className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
                    >
                      <option value="">Select Corporate Account...</option>
                      {ctx.corporates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.companyName} · Unbilled {formatPKR(c.unbilledBalancePaisa)}
                        </option>
                      ))}
                    </select>
                    {selectedCorporateId && (() => {
                      const corp = ctx.corporates.find((c) => c.id === selectedCorporateId);
                      if (!corp) return null;
                      return (
                        <select
                          value={selectedCorporateEmpId}
                          onChange={(e) => setSelectedCorporateEmpId(e.target.value)}
                          className="w-full h-10 px-3 border border-slate-200 bg-slate-50 rounded-lg text-xs font-medium"
                        >
                          <option value="">Any Authorized Employee...</option>
                          {corp.employees.map((emp) => (
                            <option key={emp.id} value={emp.id}>
                              {emp.name} · Daily Cap {formatPKR(emp.dailyCapPaisa)} (Used {formatPKR(emp.dailySpentPaisa || 0)})
                            </option>
                          ))}
                        </select>
                      );
                    })()}
                  </div>
                )}

                {qrWaiting && (
                  <div className="p-4 border border-blue-200 bg-blue-50/70 rounded-xl flex items-center gap-4">
                    <div className="w-24 h-24 bg-white border border-blue-200 rounded-lg p-2 shrink-0 flex items-center justify-center">
                      <svg viewBox="0 0 36 36" className="w-full h-full text-slate-900">
                        <rect x="2" y="2" width="10" height="10" fill="currentColor" />
                        <rect x="4" y="4" width="6" height="6" fill="white" />
                        <rect x="5" y="5" width="4" height="4" fill="currentColor" />
                        <rect x="24" y="2" width="10" height="10" fill="currentColor" />
                        <rect x="26" y="4" width="6" height="6" fill="white" />
                        <rect x="27" y="5" width="4" height="4" fill="currentColor" />
                        <rect x="2" y="24" width="10" height="10" fill="currentColor" />
                        <rect x="4" y="26" width="6" height="6" fill="white" />
                        <rect x="5" y="27" width="4" height="4" fill="currentColor" />
                        <path d="M15 4h6v4h-6zM14 14h8v8h-8zM24 16h10v4H24zM16 26h6v8h-6zM26 24h8v10h-8z" fill="currentColor" />
                      </svg>
                    </div>
                    <div className="space-y-2">
                      <p className="text-sm font-bold text-slate-900">
                        Dynamic {selectedMethod} QR Ready
                      </p>
                      <p className="text-xs text-slate-600">
                        Waiting for customer scan ({formatPKR(remainingDuePaisa > 0 ? remainingDuePaisa : checkoutTotalPaisa)})
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setTenderRef(`${selectedMethod}-IPN-${Math.floor(100000 + Math.random() * 899999)}`);
                          addTenderAmount(remainingDuePaisa > 0 ? remainingDuePaisa : checkoutTotalPaisa);
                          setQrWaiting(false);
                        }}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-md cursor-pointer"
                      >
                        Simulate IPN Payment Received
                      </button>
                    </div>
                  </div>
                )}

                {isDigitalTender(selectedMethod) && (
                  <input
                    type="text"
                    placeholder="Optional Reference / RRN (Required if offline)"
                    value={tenderRef}
                    onChange={(e) => setTenderRef(e.target.value)}
                    className="w-full h-10 px-3 border border-slate-200 rounded-lg text-xs"
                  />
                )}

                {/* E-07 Loyalty Cashback Wallet Redemption & Staff Tip Selector */}
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-600">Loyalty Cashback Wallet</p>
                      {activeCheckoutCustomer && (
                        <span className="text-[11px] font-mono-tabular font-semibold text-emerald-700">
                          Bal: {formatPKR(activeCheckoutCustomer.loyaltyCashbackPaisa)}
                        </span>
                      )}
                    </div>
                    {!activeCheckoutCustomer ? (
                      <select
                        value={selectedCustomerId}
                        onChange={(e) => {
                          setSelectedCustomerId(e.target.value);
                          setApplyTillCashback(false);
                        }}
                        className="w-full h-9 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700"
                      >
                        <option value="">Attach Loyalty Customer to Redeem / Earn 5%...</option>
                        {ctx.customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} · Cashback {formatPKR(c.loyaltyCashbackPaisa)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-emerald-950 truncate">{activeCheckoutCustomer.name}</p>
                          <p className="text-[11px] text-emerald-800">
                            {activeCheckoutCustomer.loyaltyCashbackPaisa > 0
                              ? `Redeem up to ${formatPKR(Math.min(activeCheckoutCustomer.loyaltyCashbackPaisa, baseNetSubtotalPaisa))}`
                              : 'Will earn 5% cashback on this order'}
                          </p>
                        </div>
                        {activeCheckoutCustomer.loyaltyCashbackPaisa > 0 && (
                          <button
                            type="button"
                            onClick={() => setApplyTillCashback((v) => !v)}
                            className={`px-3 py-1.5 rounded-md text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                              applyTillCashback
                                ? 'bg-emerald-600 text-white'
                                : 'bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                            }`}
                          >
                            {applyTillCashback ? `Applied -${formatPKR(appliedCashbackPaisa)}` : 'Redeem Wallet'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-600">Staff Tip Pool</p>
                      {checkoutTipPaisa > 0 && (
                        <span className="text-[11px] font-mono-tabular font-semibold text-slate-800">
                          +{formatPKR(checkoutTipPaisa)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: 'NONE', label: 'No Tip' },
                          { id: '5PCT', label: '5%' },
                          { id: '10PCT', label: '10%' },
                          { id: '100PKR', label: 'Rs 100' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCheckoutTipMode(opt.id)}
                          className={`h-9 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                            checkoutTipMode === opt.id
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: PKR Denomination Chips, Applied Tenders & Change Due */}
              <div className="space-y-4">
                <p className="text-xs font-semibold text-slate-500">Quick Amount & Applied Tenders</p>
                <div className="grid grid-cols-4 gap-2">
                  {[50000, 100000, 500000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => addTenderAmount(amt)}
                      className="min-h-[48px] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 font-mono-tabular cursor-pointer"
                    >
                      {formatPKR(amt)}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => addTenderAmount(remainingDuePaisa > 0 ? remainingDuePaisa : checkoutTotalPaisa)}
                    className="min-h-[48px] bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg text-xs font-bold text-emerald-800 cursor-pointer"
                  >
                    Exact
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="Enter amount via keypad..."
                    value={tenderInputPkr}
                    onChange={(e) => setTenderInputPkr(e.target.value.replace(/[^0-9]/g, ''))}
                    className="flex-1 h-11 px-3 border border-slate-300 rounded-lg text-base font-bold font-mono-tabular text-right bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={() => addTenderAmount(Math.round(Number(tenderInputPkr) * 100))}
                    className="px-4 h-11 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Add Tender
                  </button>
                </div>

                {/* Orion POS Tactile Touch Numeric Keypad (R-10 Zero-Typing) */}
                <div className="grid grid-cols-3 gap-1.5">
                  {['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0'].map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setTenderInputPkr((prev) => {
                          const next = `${prev}${key}`;
                          return next.length <= 7 ? next : prev;
                        })
                      }
                      className="h-11 bg-white hover:bg-slate-100 active:bg-slate-200 border border-slate-200 rounded-lg text-sm font-bold text-slate-900 font-mono-tabular cursor-pointer transition-colors"
                    >
                      {key}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setTenderInputPkr((prev) => prev.slice(0, -1))}
                    className="h-11 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg text-slate-700 flex items-center justify-center cursor-pointer transition-colors"
                    title="Backspace"
                  >
                    <Delete className="w-4 h-4" />
                  </button>
                </div>

                {/* Applied Tender Lines */}
                <div className="border border-slate-200 rounded-lg p-3 space-y-2 min-h-[96px]">
                  <p className="text-xs font-medium text-slate-500">Applied Payments</p>
                  {tenderLines.length === 0 ? (
                    <p className="text-xs text-slate-400">Tap Exact or a PKR note chip above to apply tender.</p>
                  ) : (
                    tenderLines.map((t) => (
                      <div key={t.id} className="flex items-center justify-between text-sm">
                        <span className="font-medium text-slate-800">
                          {t.method} {t.reference ? `(${t.reference})` : ''}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono-tabular font-semibold">{formatPKR(t.amountPaisa)}</span>
                          <button
                            type="button"
                            onClick={() => setTenderLines((prev) => prev.filter((x) => x.id !== t.id))}
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-emerald-800">
                      {remainingDuePaisa > 0 ? 'Remaining Balance' : 'Change Due'}
                    </p>
                    <p className="text-2xl font-bold text-emerald-900 font-mono-tabular">
                      {formatPKR(remainingDuePaisa > 0 ? remainingDuePaisa : changeDuePaisa)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={submitting || (tenderLines.length > 0 && remainingDuePaisa > 0)}
                    onClick={() => {
                      const finalTenders =
                        tenderLines.length > 0
                          ? tenderLines
                          : [{ id: `t-${Date.now()}`, method: selectedMethod, amountPaisa: checkoutTotalPaisa, reference: tenderRef || undefined }];
                      void submitOrder('PAY', finalTenders);
                    }}
                    className="min-h-[56px] px-6 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold rounded-lg text-sm cursor-pointer"
                  >
                    {submitting ? 'Posting...' : 'Complete & Print Receipt'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manager-PIN Void Modal */}
      {voidTargetOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">
              Manager Void Approval ({voidTargetOrder.orderNumber})
            </h3>
            <p className="text-xs text-slate-600">
              High-value voids emit an Owner Pulse alert & CCTV bookmark. Enter Manager PIN (9999):
            </p>
            <input
              type="password"
              placeholder="Manager PIN (9999)"
              value={voidPin}
              onChange={(e) => setVoidPin(e.target.value)}
              className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
            />
            <input
              type="text"
              placeholder="Void Reason"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTargetOrder(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch(`/api/v1/orders/${voidTargetOrder.id}/void`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ managerPin: voidPin, reason: voidReason }),
                  });
                  const data = await res.json();
                  if (!res.ok) return showToast('err', data.message);
                  onRefresh(data);
                  setVoidTargetOrder(null);
                  setVoidPin('');
                  showToast('ok', `Order ${voidTargetOrder.orderNumber} voided & audited`);
                }}
                className="px-4 py-2 bg-red-600 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Confirm Void
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KDS Diff-Highlight Order Amendment Modal */}
      {amendTargetOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">
              Amend Fired Ticket ({amendTargetOrder.orderNumber})
            </h3>
            <p className="text-xs text-slate-600">
              Sends a yellow diff highlight to KDS requiring the chef to tap ACK CHANGE! before bumping.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {['TEZ MIRCH + EXTRA GARLIC', 'NO MAYO / PLAIN BUN', 'MAKE IT EXTRA CRISPY'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmendNote(preset)}
                  className="px-2.5 py-1 bg-amber-50 border border-amber-200 rounded text-[11px] font-semibold text-amber-900 cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={amendNote}
              onChange={(e) => setAmendNote(e.target.value)}
              placeholder="Updated modifier instruction"
              className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAmendTargetOrder(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch(`/api/v1/orders/${amendTargetOrder.id}/amend`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ newNote: amendNote }),
                  });
                  const data = await res.json();
                  if (!res.ok) return showToast('err', data.message || 'Amend failed');
                  onRefresh(data.context);
                  setAmendTargetOrder(null);
                  showToast('ok', `KDS Diff Alert sent for ${amendTargetOrder.orderNumber}`);
                }}
                className="px-4 py-2 bg-amber-600 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Send KDS Diff Alert
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 58/80mm Thermal Receipt Preview & Fiscal QR Modal */}
      {receiptOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <Printer className="w-4 h-4 text-slate-700" />
                <span className="text-sm font-bold text-slate-900">Thermal Receipt Preview</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex bg-slate-200 p-0.5 rounded-md text-xs font-semibold">
                  {(['80mm', '58mm'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setReceiptWidth(w)}
                      className={`px-2 py-1 rounded cursor-pointer ${receiptWidth === w ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => setReceiptOrder(null)} className="p-1.5 hover:bg-slate-200 rounded-lg cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 bg-slate-100 flex justify-center">
              <div
                className={`bg-white border border-slate-300 shadow-sm p-5 font-mono-tabular text-xs text-slate-900 space-y-3 ${
                  receiptWidth === '58mm' ? 'w-[260px]' : 'w-[330px]'
                }`}
              >
                <div className="text-center border-b border-dashed border-slate-300 pb-3 space-y-0.5">
                  <p className="font-sans text-base font-extrabold tracking-tight">
                    {receiptOrder.virtualBrand && receiptOrder.virtualBrand !== 'REKTRS_MAIN'
                      ? receiptOrder.virtualBrand.replace('_', ' ')
                      : 'REKTRS KITCHEN'}
                  </p>
                  <p className="text-[11px] text-slate-500">{ctx.branchName} · Lahore</p>
                  <p className="text-[11px] text-slate-500">
                    {receiptOrder.virtualBrand === 'NASHTA_EXPRESS'
                      ? 'STRN: 32-99102-1'
                      : receiptOrder.virtualBrand === 'BIRYANI_HUB'
                      ? 'STRN: 32-88401-9'
                      : 'NTN: 4419281-7'}{' '}
                    · {receiptOrder.fiscalProvider || 'PRA e-IMS'}
                  </p>
                </div>

                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Order: {receiptOrder.orderNumber}</span>
                  <span>{receiptOrder.channel}{receiptOrder.tableName ? ` (${receiptOrder.tableName})` : ''}</span>
                </div>

                <div className="border-t border-b border-dashed border-slate-300 py-2.5 space-y-2">
                  {receiptOrder.items.map((it) => (
                    <div key={it.lineId} className="space-y-0.5">
                      <div className="flex justify-between font-semibold">
                        <span>{it.qty}x {it.name}</span>
                        <span>{formatPKR(it.unitPricePaisa * it.qty)}</span>
                      </div>
                      {it.urduName && (
                        <p className="font-urdu text-right text-xs text-slate-500">{it.urduName}</p>
                      )}
                      {it.modifiers.length > 0 && (
                        <p className="text-[10px] text-slate-500 pl-2">
                          + {it.modifiers.map((m) => m.label).join(', ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                <div className="space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>{formatPKR(receiptOrder.subtotalPaisa)}</span>
                  </div>
                  {receiptOrder.discountPaisa > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount</span>
                      <span>-{formatPKR(receiptOrder.discountPaisa)}</span>
                    </div>
                  )}
                  {receiptOrder.deliveryFeePaisa > 0 && (
                    <div className="flex justify-between">
                      <span>Delivery Fee</span>
                      <span>{formatPKR(receiptOrder.deliveryFeePaisa)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Tax ({receiptOrder.taxRateLabel})</span>
                    <span>{formatPKR(receiptOrder.taxPaisa)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-sm border-t border-slate-300 pt-1.5">
                    <span>TOTAL</span>
                    <span>{formatPKR(receiptOrder.totalPaisa)}</span>
                  </div>
                  {receiptOrder.tenders.map((t) => (
                    <div key={t.id} className="flex justify-between text-slate-600">
                      <span>Tender: {t.method}</span>
                      <span>{formatPKR(t.amountPaisa)}</span>
                    </div>
                  ))}
                  {receiptOrder.changeDuePaisa > 0 && (
                    <div className="flex justify-between font-semibold">
                      <span>Change Due</span>
                      <span>{formatPKR(receiptOrder.changeDuePaisa)}</span>
                    </div>
                  )}
                </div>

                <div className="border-t border-dashed border-slate-300 pt-3 flex flex-col items-center gap-1.5 text-center">
                  <div className="w-20 h-20 border border-slate-200 p-1.5 bg-white">
                    <svg viewBox="0 0 36 36" className="w-full h-full text-slate-900">
                      <rect x="2" y="2" width="10" height="10" fill="currentColor" />
                      <rect x="4" y="4" width="6" height="6" fill="white" />
                      <rect x="5" y="5" width="4" height="4" fill="currentColor" />
                      <rect x="24" y="2" width="10" height="10" fill="currentColor" />
                      <rect x="26" y="4" width="6" height="6" fill="white" />
                      <rect x="27" y="5" width="4" height="4" fill="currentColor" />
                      <rect x="2" y="24" width="10" height="10" fill="currentColor" />
                      <rect x="4" y="26" width="6" height="6" fill="white" />
                      <rect x="5" y="27" width="4" height="4" fill="currentColor" />
                      <path d="M15 4h6v4h-6zM14 14h8v8h-8zM24 16h10v4H24zM16 26h6v8h-6zM26 24h8v10h-8z" fill="currentColor" />
                    </svg>
                  </div>
                  <p className="text-[10px] font-bold">
                    {receiptOrder.fiscalInvoiceNo || `POS-INV-${receiptOrder.orderNumber.replace('#', '')}`}
                  </p>
                  {(zatcaActive || receiptOrder.fiscalProvider?.includes('ZATCA')) && (
                    <div className="w-full p-1.5 bg-slate-50 border border-slate-200 rounded text-[9px] text-slate-600 break-all">
                      <span className="font-bold text-slate-800">ZATCA TLV: </span>
                      {generateZatcaTlvBase64(
                        'Rektrs Kitchen',
                        '310982341200003',
                        receiptOrder.paidAt || receiptOrder.createdAt,
                        receiptOrder.totalPaisa,
                        receiptOrder.taxPaisa
                      )}
                    </div>
                  )}
                  <p className="text-[10px] text-slate-400">Shukriya! Powered by Rektrs</p>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 bg-white flex gap-2.5">
              {whatsappActive && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch('/api/v1/comms/sendqon', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        recipient: receiptOrder.customerName || 'Walk-In Guest',
                        template: 'RECEIPT',
                        summary: `${receiptOrder.orderNumber} (${formatPKR(receiptOrder.totalPaisa)})`,
                      }),
                    });
                    if (res.ok) {
                      const d = await res.json();
                      if (d.context) onRefresh(d.context);
                    }
                    showToast('ok', `Digital receipt ${receiptOrder.orderNumber} sent via Sendqon WhatsApp`);
                    setReceiptOrder(null);
                  }}
                  className="flex-1 min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>Send WhatsApp Bill</span>
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const job = await hardwareHub.printOrderReceipt(receiptOrder, ctx.branchName, {
                    width: receiptWidth,
                    openSimulatorPreview: false,
                  });
                  showToast('ok', `ESC/POS ${receiptWidth} sent (${job.byteLength} bytes via ${job.transport})`);
                }}
                className="flex-1 min-h-[44px] bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-emerald-400" />
                <span>ESC/POS Print ({receiptWidth})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  window.print();
                }}
                className="px-3.5 min-h-[44px] bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg flex items-center justify-center cursor-pointer"
              >
                PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manager-PIN Full Order Refund Modal */}
      {refundTargetOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">
              Refund Settled Order ({refundTargetOrder.orderNumber})
            </h3>
            <p className="text-xs text-slate-600">
              Posts balanced ledger reversal &amp; idempotent digital refund for {formatPKR(refundTargetOrder.totalPaisa)}. Enter Manager PIN (9999):
            </p>
            <input
              type="password"
              placeholder="Manager PIN (9999)"
              value={refundPin}
              onChange={(e) => setRefundPin(e.target.value)}
              className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
            />
            <input
              type="text"
              placeholder="Refund Reason"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTargetOrder(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch(`/api/v1/orders/${refundTargetOrder.id}/refund`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ managerPin: refundPin, reason: refundReason }),
                  });
                  const data = await res.json();
                  if (!res.ok) return showToast('err', data.message || 'Refund rejected');
                  onRefresh(data.context);
                  setRefundTargetOrder(null);
                  setRefundPin('');
                  showToast('ok', `Refunded ${data.order.orderNumber} & posted reversal journal`);
                }}
                className="px-4 py-2 bg-red-600 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Confirm Refund
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Secondary Customer Pole Display Modal (M-05) */}
      {customerDisplayOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-[#0B1120] border border-slate-700 rounded-2xl overflow-hidden text-white">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-emerald-400">Secondary Customer Pole Display (M-05)</p>
                <h3 className="text-xl font-bold">{ctx.branchName} · Welcome</h3>
              </div>
              <button type="button" onClick={() => setCustomerDisplayOpen(false)} className="p-2 hover:bg-slate-800 rounded-lg cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Your Current Order</p>
                {cart.length === 0 ? (
                  <div className="p-6 bg-slate-900 border border-slate-800 rounded-xl text-center text-slate-400 text-sm">
                    Ask our cashier about today&apos;s Happy Hour &amp; Family Deals!
                  </div>
                ) : (
                  <div className="bg-slate-900 border border-slate-800 rounded-xl divide-y divide-slate-800">
                    {cart.map((line) => (
                      <div key={line.lineId} className="p-3.5 flex items-center justify-between">
                        <div>
                          <p className="font-semibold text-sm">{line.qty}x {line.name}</p>
                          {line.urduName && <p className="font-urdu text-sm text-emerald-300">{line.urduName}</p>}
                        </div>
                        <span className="font-mono-tabular font-bold text-emerald-400">
                          {formatPKR(line.unitPricePaisa * line.qty)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex justify-between text-sm text-slate-300">
                    <span>Subtotal</span>
                    <span className="font-mono-tabular">{formatPKR(cartSubtotalPaisa)}</span>
                  </div>
                  <div className="flex justify-between text-sm text-blue-300">
                    <span>Pay Digital (8% Tax vs 16% Cash)</span>
                    <span className="font-mono-tabular">
                      {formatPKR(computeDualTax(netSubtotalPaisa, [{ method: 'RAAST', amountPaisa: netSubtotalPaisa }], dualTaxActive, zatcaActive).taxPaisa)}
                    </span>
                  </div>
                  <div className="flex justify-between text-2xl font-bold text-white border-t border-slate-800 pt-3 font-mono-tabular">
                    <span>Digital Total</span>
                    <span className="text-emerald-400">
                      {formatPKR(
                        netSubtotalPaisa +
                          computeDualTax(netSubtotalPaisa, [{ method: 'RAAST', amountPaisa: netSubtotalPaisa }], dualTaxActive, zatcaActive).taxPaisa +
                          deliveryFeePaisa
                      )}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 bg-emerald-950/50 border border-emerald-500/40 rounded-xl flex items-center gap-3">
                  <div className="w-16 h-16 bg-white p-1 rounded shrink-0">
                    <svg viewBox="0 0 36 36" className="w-full h-full text-slate-900">
                      <rect x="2" y="2" width="10" height="10" fill="currentColor" />
                      <rect x="24" y="2" width="10" height="10" fill="currentColor" />
                      <rect x="2" y="24" width="10" height="10" fill="currentColor" />
                      <path d="M14 14h8v8h-8zM24 16h10v4H24zM16 26h6v8h-6z" fill="currentColor" />
                    </svg>
                  </div>
                  <div className="text-xs">
                    <p className="font-bold text-emerald-300">Scan Raast / JazzCash to Save 8% Tax</p>
                    <p className="text-slate-400 mt-0.5">Instant POS receipt confirmation</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {zPreviewOpen && (
        <DailyZReportModal
          ctx={ctx}
          onClose={() => setZPreviewOpen(false)}
          onRefresh={onRefresh}
          onOpenBlindCount={() => setActiveSubPanel('CLOSE_Z')}
          onNotify={showToast}
        />
      )}
      {barcodeScannerOpen && (
        <BarcodeScannerModal
          mode="TILL"
          ctx={ctx}
          onClose={() => setBarcodeScannerOpen(false)}
          onScan={(code) => {
            const skuMatch = ctx.catalog.find(
              (c) => !c.soldOut86 && (c.barcode === code || c.id === code)
            );
            if (skuMatch) {
              addDirectOrOpenDrawer(skuMatch);
              showToast('ok', `Scanned ${skuMatch.name} (${skuMatch.barcode})`);
              setBarcodeScannerOpen(false);
              return;
            }
            const gcMatch = ctx.giftCards.find(
              (g) => g.code.toUpperCase() === code.toUpperCase()
            );
            if (gcMatch) {
              setSelectedMethod('GIFT_CARD');
              setTenderRef(gcMatch.code);
              showToast('ok', `Gift Card ${gcMatch.code} ready · Balance ${formatPKR(gcMatch.balancePaisa)}`);
              setBarcodeScannerOpen(false);
              return;
            }
            setSearchQuery(code);
            showToast('err', `Barcode "${code}" not found in active catalog or gift cards.`);
            setBarcodeScannerOpen(false);
          }}
        />
      )}
    </div>
  );
};
