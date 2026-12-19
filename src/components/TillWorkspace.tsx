import { sectionTabNames } from '../lib/menu-sections.ts';
import { PAKISTAN_BANK_CATALOG, accountsForTenderMethod, bankAccountLabel } from '../lib/pakistan-banks.ts';
import { renderCanonicalDocument, type DesignerBlock } from '../lib/canonical-print-renderer.ts';
import { discountLabel, serviceChargeLabel, roundOffSigned, roundBillTotalPaisa } from '../lib/bill-labels.ts';
import { classifyOfflinePayment, computeProvisionalZ } from '../lib/offline-money.ts';
import { ShiftReconciliationAndDayPanel } from './ShiftReconciliationAndDayPanel';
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
  Maximize2,
  Minimize2,
  Gift,
  Eye,
  FileText,
  Delete,
  ScanBarcode,
  Keyboard,
  LayoutGrid,
  List,
  Zap,
  Store,
  ArrowRightLeft,
  Flame,
  Merge,
  RotateCw,
  StickyNote,
  UserPlus,
  Users,
  Wallet,
  BookOpen,
} from 'lucide-react';
import type {
  CartLineModifier,
  MenuItem,
  ModuleId,
  Order,
  OrderChannel,
  OrderItem,
  PreCloseBlocker,
  SystemContextPayload,
  TenderLine,
  TenderMethod,
} from '../types/rektrs.ts';
import { computeDualTax, isTenantTaxConfigured, taxRatePctLabel, formatPKR, generateZatcaTlvBase64, isDigitalTender, splitNWayPaisa } from '../utils/money.ts';
import { computeServiceChargePaisa, formatServiceChargePct, resolveServiceChargeSettings, serviceChargeBpsForChannel } from '../utils/service-charge.ts';
import { playBeep } from '../utils/sound.ts';
import { hardwareHub, resolvePrintFields } from '../lib/hardware-hub.ts';
import {
  EdgeHubError,
  edgeUuidOf,
  fetchEdgeOrders,
  isEdgeOrder,
  mergeHeldOrders,
  payEdgeOrder as payEdgeHubOrder,
  pushMenuSnapshotThrottled,
} from '../lib/edge-hub.ts';
import { broadcastPoleDisplayState, mapCartItemsForPole } from '../lib/pole-display-channel.ts';
import { DailyZReportModal } from './DailyZReportModal.tsx';
import { OrderViewModal } from './OrderViewModal.tsx';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { QrCodeCanvas } from './QrCodeCanvas.tsx';
import { CashEventsSlideOverDrawer } from './CashEventsSlideOverDrawer.tsx';
import { StandaloneDueCollectionModal, CustomerKhataLedgerDrawer } from './CustomerKhataDrawers.tsx';
import { ManagerVoidConfirmationModal, PartialLineItemRefundDrawer } from './VoidAndPartialRefundDrawers.tsx';

interface TillWorkspaceProps {
  ctx: SystemContextPayload;
  offlineMode: boolean;
  onRefresh: (next: SystemContextPayload) => void;
  onQueueOfflineOrder: (payload: Record<string, unknown>) => void;
  offlineOutbox?: Record<string, unknown>[];
  preselectedTableId?: string | null;
  preselectSplit?: boolean;
  onClearPreselectedTable?: () => void;
  activeSubPanel: 'TILL' | 'HELD' | 'CASH_DRAWER' | 'CLOSE_Z';
  setActiveSubPanel: (p: 'TILL' | 'HELD' | 'CASH_DRAWER' | 'CLOSE_Z') => void;
  onNavigatePosRoute?: (route: 'TILL' | 'HELD' | 'TABLES' | 'DELIVERY' | 'MANDI' | 'AGGREGATORS' | 'CASH_DRAWER' | 'CLOSE_Z') => void;
}

// Category tabs come from the Menu Sections master (dynamic).

const CATEGORY_TOP_ACCENT: Record<string, string> = {
  All: 'border-t-slate-900',
  Popular: 'border-t-emerald-600',
  Burgers: 'border-t-amber-500',
  BBQ: 'border-t-rose-500',
  Karahi: 'border-t-orange-500',
  Deals: 'border-t-blue-600',
  Sides: 'border-t-teal-600',
  Drinks: 'border-t-indigo-500',
};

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
  offlineOutbox = [],
  preselectedTableId,
  preselectSplit,
  onClearPreselectedTable,
  activeSubPanel,
  setActiveSubPanel,
  onNavigatePosRoute,
}) => {
  const isActive = (id: ModuleId) => ctx.modules.some((m) => m.id === id && m.active);
  const kdsActive = isActive('M-01');
  const tablesActive = isActive('M-02');
  const splitActive = isActive('M-03');
  const combosActive = isActive('M-05');
  const deliveryActive = isActive('M-06');
  const corpActive = isActive('M-07');
  const isWithoutTaxBusiness = ctx.enterpriseProfile?.taxMode === 'NONE' || ctx.enterpriseProfile?.taxRegistered === false;
  const taxConfigured = isTenantTaxConfigured(ctx.taxConfig, ctx.enterpriseProfile);
  const dualTaxActive = taxConfigured && (isActive('P-01') || isActive('P-02') || isActive('P-03') || !!ctx.taxConfig?.taxAuthority);
  const zatcaActive = taxConfigured && isActive('P-09');
  const cashTaxRateLabel = taxConfigured ? taxRatePctLabel(ctx.taxConfig?.cashTaxBps) : '';
  const digitalTaxRateLabel = taxConfigured ? taxRatePctLabel(ctx.taxConfig?.digitalTaxBps) : '';
  const whatsappActive = isActive('P-07');
  const jazzCashActive = isActive('P-04');
  const easypaisaActive = isActive('P-05');
  const raastActive = isActive('P-06');
  const darkKitchenActive = isActive('E-04');

  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [stationFilter, setStationFilter] = useState<'All' | MenuItem['station']>('All');
  const [catalogDensity, setCatalogDensity] = useState<'cards' | 'compact'>(() => {
    try {
      return localStorage.getItem('rektrs_till_density') === 'compact' ? 'compact' : 'cards';
    } catch {
      return 'cards';
    }
  });
  const [activeVirtualBrand, setActiveVirtualBrand] = useState<string>(ctx.enterprise.activeDarkBrand);
  const [searchQuery, setSearchQuery] = useState('');
  const [channel, setChannel] = useState<OrderChannel>(preselectedTableId && tablesActive ? 'DINE_IN' : 'TAKEAWAY');
  const [selectedTableId, setSelectedTableId] = useState<string>(preselectedTableId || ctx.tables[0]?.id || '');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [selectedCorporateId, setSelectedCorporateId] = useState<string>('');
  const [selectedCorporateEmpId, setSelectedCorporateEmpId] = useState<string>('');
  const [selectedRiderMode, setSelectedRiderMode] = useState<string>('AUTO');
  const [deliveryZone, setDeliveryZone] = useState<{ label: string; feePaisa: number }>({ label: '', feePaisa: 0 });
  const [tenantZones, setTenantZones] = useState<Array<{ label: string; feePaisa: number }>>([]);
  useEffect(() => {
    let active = true;
    fetch('/api/v1/pipeline/delivery/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { zones?: Array<{ zoneName?: string; feePaisa?: number; isActive?: boolean }> } | null) => {
        if (!active || !Array.isArray(data?.zones)) return;
        const mapped = data.zones
          .filter((z) => z.isActive !== false && z.zoneName)
          .map((z) => ({ label: String(z.zoneName), feePaisa: Number(z.feePaisa) || 0 }));
        setTenantZones(mapped);
        if (mapped[0]) setDeliveryZone((prev) => (prev.label ? prev : mapped[0]));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const [tillAddrQuery, setTillAddrQuery] = useState('');
  const [tillAddrBusy, setTillAddrBusy] = useState(false);
  const [tillAddrResults, setTillAddrResults] = useState<
    Array<{
      label: string;
      roadDistanceKm: number;
      etaMinutes: number;
      deliveryFeePaisa: number;
      feeTier: string;
    }>
  >([]);

  const [cart, setCart] = useState<OrderItem[]>([]);
  const [billDiscountPaisa, setBillDiscountPaisa] = useState<number>(0);
  const [billDiscountPercentBps, setBillDiscountPercentBps] = useState<number>(0);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Open Shift Modal state
  const [openFloatPaisa, setOpenFloatPaisa] = useState<number>(0);
  const [openDenomCounts, setOpenDenomCounts] = useState<Record<number, number>>({});
  const [retainedFloatPkr, setRetainedFloatPkr] = useState<string>('');
  const [handoverDestination, setHandoverDestination] = useState<'OWNER' | 'BANK' | 'SAFE' | 'COUNTER'>('OWNER');
  const [handoverEntityId, setHandoverEntityId] = useState<string>('');
  const [handoverCatalog, setHandoverCatalog] = useState<{
    owners: Array<{ id: string; name: string; role: string; designation?: string }>;
    bankAccounts: Array<{ id: string; bankName: string; accountTitle: string; accountLast4: string }>;
    safes: Array<{ id: string; name: string; branchName?: string }>;
  }>({ owners: [], bankAccounts: [], safes: [] });
  const [newBank, setNewBank] = useState({ bankName: '', accountTitle: '', accountLast4: '' });
  const [newSafeName, setNewSafeName] = useState('');
  const loadHandoverCatalog = React.useCallback(async () => {
    try {
      const res = await fetch('/api/v1/production-readiness/dropdown-catalog', { credentials: 'include' });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setHandoverCatalog({
          owners: Array.isArray(data.owners) ? data.owners : [],
          bankAccounts: Array.isArray(data.bankAccounts) ? data.bankAccounts : [],
          safes: Array.isArray(data.safes) ? data.safes : [],
        });
      }
    } catch { /* catalog reloads when Day Close opens */ }
  }, []);
  useEffect(() => { void loadHandoverCatalog(); }, [loadHandoverCatalog]);
  // Modifier / Combo Drawer state (Screen 04)
  const [drawerItem, setDrawerItem] = useState<MenuItem | null>(null);
  const [selectedMods, setSelectedMods] = useState<Record<string, CartLineModifier[]>>({});
  const [comboSelections, setComboSelections] = useState<Record<string, { itemId: string; name: string; upchargePaisa: number }>>({});
  const [seatNo, setSeatNo] = useState<number>(1);

  // Checkout Sheet state (Screen 06)
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [orderViewOpen, setOrderViewOpen] = useState(false);
  const [activeHeldOrder, setActiveHeldOrder] = useState<Order | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<TenderMethod>('CASH');
  const [tenderLines, setTenderLines] = useState<TenderLine[]>([]);
  const [tenderInputPkr, setTenderInputPkr] = useState<string>('');
  const [tenderRef, setTenderRef] = useState<string>('');
  const [selectedBankAccountId, setSelectedBankAccountId] = useState<string>('');
  const [giftCardPin, setGiftCardPin] = useState<string>('');
  // Receiving-account selection for digital/bank tenders: a single matching
  // account selects itself; with several, the cashier picks from the list.
  const tenderAccountOptions = accountsForTenderMethod(handoverCatalog.bankAccounts, selectedMethod);
  const tenderNeedsAccount = ['CARD', 'RAAST', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'].includes(selectedMethod);
  useEffect(() => {
    if (!tenderNeedsAccount) return;
    if (tenderAccountOptions.length === 1) {
      setSelectedBankAccountId(tenderAccountOptions[0].id);
    } else if (!tenderAccountOptions.some((a) => a.id === selectedBankAccountId)) {
      setSelectedBankAccountId(tenderAccountOptions[0]?.id || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMethod, handoverCatalog.bankAccounts]);
  const selectedBankAccount = handoverCatalog.bankAccounts.find((a) => a.id === selectedBankAccountId);
  const tenderAccountFields = (method: TenderMethod) =>
    ['CARD', 'RAAST', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'].includes(method) && selectedBankAccount
      ? { bankAccountId: selectedBankAccount.id, bankAccountLabel: bankAccountLabel(selectedBankAccount) }
      : {};

  const giftCardReference = () =>
    giftCardPin.trim() ? `${tenderRef.trim()}:${giftCardPin.trim()}` : tenderRef.trim();
  const [qrWaiting, setQrWaiting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const submissionRef = useRef<{ signature: string; key: string } | null>(null);
  const [applyTillCashback, setApplyTillCashback] = useState(false);
  const [checkoutTipMode, setCheckoutTipMode] = useState<'NONE' | '5PCT' | '10PCT' | '100PKR'>('NONE');
  const [fxRates, setFxRates] = useState<Record<string, number> | null>(null);
  const [touristCurrency, setTouristCurrency] = useState<string>(ctx.currency === 'USD' ? 'PKR' : 'USD');

  useEffect(() => {
    if (!checkoutOpen) return;
    let active = true;
    fetch(`/api/v1/open-apis/fx?base=${encodeURIComponent(ctx.currency)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((env: { data?: { rates?: Record<string, number> } } | null) => {
        if (active && env?.data?.rates) setFxRates(env.data.rates);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [checkoutOpen, ctx.currency]);

  // Split Check Modal state (Screen 05)
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitMode, setSplitMode] = useState<'by_item' | 'by_seat' | 'n_way'>('by_item');
  const [nWayCount, setNWayCount] = useState(3);
  const [guest2Ids, setGuest2Ids] = useState<string[]>([]);
  const [splitGuestTenders, setSplitGuestTenders] = useState<Record<number, 'CASH' | 'CARD' | 'RAAST'>>({});
  const [paidSplitShares, setPaidSplitShares] = useState<Record<number, string>>({});
  const splitSettlingRef = useRef<Set<string>>(new Set());
  const printInFlightRef = useRef<Set<string>>(new Set());
  const [splitSourceOrderId, setSplitSourceOrderId] = useState<string | null>(null);
  const [serverSplitShares, setServerSplitShares] = useState<number[] | null>(null);
  const [splitVerifyError, setSplitVerifyError] = useState<string | null>(null);

  // Cash Drawer Pay-In/Out state
  const [cashEventType, setCashEventType] = useState<'PAY_IN' | 'PAY_OUT' | 'SAFE_DROP'>('PAY_OUT');
  const [drawerName, setDrawerName] = useState('Counter Drawer');
  const [countInSign, setCountInSign] = useState(false);
  const [countOutSign, setCountOutSign] = useState(false);
  const [blindRevealed, setBlindRevealed] = useState(false);
  const [openOverrideReason, setOpenOverrideReason] = useState('');
  const [closeManagerPin, setCloseManagerPin] = useState('');
  const [cashEventPkr, setCashEventPkr] = useState('');
  const [cashEventReason, setCashEventReason] = useState('');

  // Blind Close-Z & Mid-Shift X-Report state (Screen 07 — AUD-POS-002: always start at 0, never prefill fake cash)
  const [denomCounts, setDenomCounts] = useState<Record<number, number>>({
    500000: 0,
    100000: 0,
    50000: 0,
    10000: 0,
    5000: 0,
    2000: 0,
    1000: 0,
    100: 0,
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
  const [clearingParkedId, setClearingParkedId] = useState<string | null>(null);
  const [amendTargetOrder, setAmendTargetOrder] = useState<Order | null>(null);
  const [amendNote, setAmendNote] = useState('TEZ MIRCH + EXTRA GARLIC');

  // Orders history filter (Held/Open vs Paid Reprint & Refund)
  const [ordersTab, setOrdersTab] = useState<'OPEN' | 'PAID'>('OPEN');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [refundTargetOrder, setRefundTargetOrder] = useState<Order | null>(null);

  // CORE-01 / CORE-05 Drawers, Udhaar Override & Close-Z Blockers
  const [cashEventsDrawerOpen, setCashEventsDrawerOpen] = useState(false);
  const [khataCollectOpen, setKhataCollectOpen] = useState(false);
  const [khataCollectCustomerId, setKhataCollectCustomerId] = useState<string>('');
  const [khataLedgerCustomerId, setKhataLedgerCustomerId] = useState<string | null>(null);
  const [udhaarOverridePin, setUdhaarOverridePin] = useState('');
  const [closeZBlockers, setCloseZBlockers] = useState<PreCloseBlocker[]>([]);

  // Thermal Receipt, Daily Z-Report Quick Preview & Customer Pole Display Modals
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [billViewOrder, setBillViewOrder] = useState<Order | null>(null);
  // Cashier PC Edge Hub (offline LAN orders from waiter mobiles). These
  // hooks stay above the no-shift early return (React #310).
  const [edgeOrders, setEdgeOrders] = useState<Order[]>([]);
  const [edgeHubNote, setEdgeHubNote] = useState<string | null>(null);
  const [edgePayingUuid, setEdgePayingUuid] = useState<string | null>(null);
  const edgePayingRef = useRef<string | null>(null);
  useEffect(() => {
    if (activeSubPanel !== 'HELD') return;
    let alive = true;
    const load = async () => {
      try {
        const local = await fetchEdgeOrders(ctx);
        if (!alive) return;
        setEdgeOrders(local);
        setEdgeHubNote(null);
      } catch (err) {
        if (!alive) return;
        setEdgeOrders([]);
        // Only surface the hub problem when it matters (offline) — an
        // online Till with no hub configured stays quiet.
        setEdgeHubNote(
          offlineMode
            ? err instanceof EdgeHubError
              ? err.message
              : 'Cashier PC Edge Hub se rabta nahi hua.'
            : null
        );
      }
    };
    void load();
    const iv = window.setInterval(() => void load(), 10000);
    return () => {
      alive = false;
      window.clearInterval(iv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubPanel, offlineMode, ctx.enterprise?.networkSettings?.hubLanUrl]);
  // While online, keep the Edge Hub menu/settings snapshot fresh.
  useEffect(() => {
    if (offlineMode) return;
    void pushMenuSnapshotThrottled(ctx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineMode, ctx.snapshotVersion]);
  const [receiptPrintState, setReceiptPrintState] = useState<'idle' | 'printing' | 'printed' | 'failed'>('idle');
  const [receiptWidth, setReceiptWidth] = useState<'80mm' | '58mm'>('80mm');
  // Receipt preview must show the SAVED Print Centre template + fields,
  // and fiscal (PRA/FBR/ZATCA) QR only when tax is actually configured
  // and a real fiscal invoice exists — never on a non-tax bill.
  const receiptPf = resolvePrintFields({ printFields: ctx.businessProfile?.printFields || {} });
  const receiptTemplate = ctx.businessProfile?.receiptTemplateDesign || 'CENTERED';
  const showFiscalQr = Boolean(
    taxConfigured && receiptOrder && receiptOrder.taxPaisa > 0 &&
    (zatcaActive || receiptOrder.fiscalInvoiceNo)
  );
  const [zPreviewOpen, setZPreviewOpen] = useState(false);
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [customerDisplayOpen, setCustomerDisplayOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [editingDrawerLineId, setEditingDrawerLineId] = useState<string | null>(null);
  const [billDiscOpen, setBillDiscOpen] = useState(false);
  const [customBillDiscPkr, setCustomBillDiscPkr] = useState('');
  const [serviceChargePct, setServiceChargePct] = useState<0 | 5 | 10>(0);
  const [serviceChargeWaived, setServiceChargeWaived] = useState(false);
  const [taxExempt, setTaxExempt] = useState(false);
  const [guestsCount, setGuestsCount] = useState<number>(2);
  const [orderNote, setOrderNote] = useState<string>('');
  const [orderNoteOpen, setOrderNoteOpen] = useState(false);
  const [customerPhoneQuery, setCustomerPhoneQuery] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountPaisa: number } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [quickGuestOpen, setQuickGuestOpen] = useState(false);
  const [quickGuestName, setQuickGuestName] = useState('');
  const [quickGuestPhone, setQuickGuestPhone] = useState('');
  const [quickGuestBusy, setQuickGuestBusy] = useState(false);
  const [tableTransferOpen, setTableTransferOpen] = useState(false);
  const [transferMode, setTransferMode] = useState<'TRANSFER' | 'MERGE'>('TRANSFER');
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferSourceOrderId, setTransferSourceOrderId] = useState<string | null>(null);
  const [ipnVerifying, setIpnVerifying] = useState(false);
  const [hygieneChefPin, setHygieneChefPin] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const hidBarcodeHandlerRef = useRef<(code: string) => void>(() => {});

  useEffect(() => {
    setActiveVirtualBrand(ctx.enterprise.activeDarkBrand);
  }, [ctx.enterprise.activeDarkBrand]);

  useEffect(() => {
    try {
      localStorage.setItem('rektrs_till_density', catalogDensity);
    } catch {
      // ignore storage errors
    }
  }, [catalogDensity]);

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
          setSplitSourceOrderId(ord.id);
          if (ord.guestsCount && ord.guestsCount > 0) setNWayCount(ord.guestsCount);
        } else {
          setSplitSourceOrderId(null);
        }
        setServerSplitShares(null);
        setSplitVerifyError(null);
        setPaidSplitShares({});
        setSplitGuestTenders({});
        setSplitOpen(true);
      }
      onClearPreselectedTable?.();
    }
  }, [preselectedTableId, preselectSplit, tablesActive, onClearPreselectedTable, ctx.tables, ctx.orders]);

  // Verify M-03 Split Check calculation against server route POST /api/v1/orders/:id/split when splitting an existing order
  useEffect(() => {
    if (!splitOpen || !splitSourceOrderId || offlineMode) {
      setServerSplitShares(null);
      setSplitVerifyError(null);
      return;
    }
    let active = true;
    fetch(`/api/v1/orders/${splitSourceOrderId}/split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: splitMode, guestCount: nWayCount }),
    })
      .then(async (res) => {
        const data = (await res.json()) as { shares?: number[]; message?: string };
        if (!active) return;
        if (!res.ok) {
          setSplitVerifyError(data.message || 'Server split verification denied.');
          setServerSplitShares(null);
          return;
        }
        setSplitVerifyError(null);
        setServerSplitShares(Array.isArray(data.shares) ? data.shares : null);
      })
      .catch(() => {
        if (active) setServerSplitShares(null);
      });
    return () => {
      active = false;
    };
  }, [splitOpen, splitSourceOrderId, splitMode, nWayCount, offlineMode]);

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

  const popularItemIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of ctx.orders) {
      if (o.status === 'VOIDED') continue;
      for (const it of o.items) {
        counts.set(it.itemId, (counts.get(it.itemId) || 0) + it.qty);
      }
    }
    const set = new Set<string>(ctx.catalog.filter((c) => c.isQuickKey).map((c) => c.id));
    Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .forEach(([id]) => set.add(id));
    return set;
  }, [ctx.orders, ctx.catalog]);

  const filteredCatalog = useMemo(() => {
    return ctx.catalog.filter((item) => {
      if (item.isCombo && !combosActive) return false;
      if (selectedCategory === 'Popular') {
        if (!popularItemIds.has(item.id)) return false;
      } else if (selectedCategory !== 'All' && item.category !== selectedCategory) {
        return false;
      }
      if (stationFilter !== 'All' && item.station !== stationFilter) return false;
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
  }, [ctx.catalog, combosActive, selectedCategory, popularItemIds, stationFilter, searchQuery]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: 0, Popular: 0 };
    for (const item of ctx.catalog) {
      if (item.isCombo && !combosActive) continue;
      if (stationFilter !== 'All' && item.station !== stationFilter) continue;
      counts.All = (counts.All || 0) + 1;
      if (popularItemIds.has(item.id)) {
        counts.Popular = (counts.Popular || 0) + 1;
      }
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [ctx.catalog, combosActive, popularItemIds, stationFilter]);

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
        allergens: item.allergens,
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
    setEditingDrawerLineId(null);
    setDrawerItem(item);
  };

  const openEditLineDrawer = (line: OrderItem) => {
    const item = ctx.catalog.find((c) => c.id === line.itemId);
    if (!item) return;
    const initMods: Record<string, CartLineModifier[]> = {};
    item.modifierGroups.forEach((g) => {
      initMods[g.id] = line.modifiers.filter((m) => m.groupId === g.id);
    });
    const initCombos: Record<string, { itemId: string; name: string; upchargePaisa: number }> = {};
    if (item.comboSlots) {
      item.comboSlots.forEach((slot) => {
        const chosen = slot.options.find((opt) => line.comboChoices?.includes(opt.name)) || slot.options[0];
        if (chosen) initCombos[slot.id] = chosen;
      });
    }
    if (line.seatNo) setSeatNo(line.seatNo);
    setSelectedMods(initMods);
    setComboSelections(initCombos);
    setEditingDrawerLineId(line.lineId);
    setDrawerItem(item);
  };

  const addToCart = (line: OrderItem) => {
    setCart((prev) => {
      const sameIdx = prev.findIndex(
        (p) =>
          p.itemId === line.itemId &&
          p.seatNo === line.seatNo &&
          (p.courseNo || 1) === (line.courseNo || 1) &&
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

  const adjustCatalogItemQty = (item: MenuItem, delta: 1 | -1) => {
    if (delta > 0) {
      addDirectOrOpenDrawer(item);
      return;
    }
    setCart((prev) => {
      const idx = [...prev].reverse().findIndex((p) => p.itemId === item.id);
      if (idx === -1) return prev;
      const targetIdx = prev.length - 1 - idx;
      const target = prev[targetIdx];
      if (target.qty <= 1) {
        return prev.filter((_, i) => i !== targetIdx);
      }
      return prev.map((p, i) => (i === targetIdx ? { ...p, qty: p.qty - 1 } : p));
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
    if (editingDrawerLineId) {
      setCart((prev) =>
        prev.map((line) =>
          line.lineId === editingDrawerLineId
            ? {
                ...line,
                unitPricePaisa: drawerTotalPaisa,
                seatNo: channel === 'DINE_IN' ? seatNo : line.seatNo,
                modifiers: flatMods,
                comboChoices: comboChoices.length > 0 ? comboChoices : undefined,
                comboItemIds: comboItemIds.length > 0 ? comboItemIds : undefined,
              }
            : line
        )
      );
      setEditingDrawerLineId(null);
      setDrawerItem(null);
      return;
    }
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
      allergens: drawerItem.allergens,
    });
    setDrawerItem(null);
  };

  // Cart totals
  // Edited parked items live in cart; untouched Recall & Pay uses held items.
  const activeCartItems = cart.length > 0 ? cart : activeHeldOrder ? activeHeldOrder.items : cart;
  const cartSubtotalPaisa = useMemo(() => {
    return activeCartItems.reduce((s, l) => s + Math.max(0, l.unitPricePaisa * l.qty - l.discountPaisa), 0);
  }, [activeCartItems]);

  const baseNetSubtotalPaisa = Math.max(
    0,
    cartSubtotalPaisa -
      billDiscountPaisa -
      (appliedCoupon?.discountPaisa || 0)
  );
  const activeCheckoutCustomer = ctx.customers.find((c) => c.id === selectedCustomerId);
  const appliedCashbackPaisa =
    applyTillCashback && activeCheckoutCustomer && activeCheckoutCustomer.loyaltyCashbackPaisa > 0
      ? Math.min(activeCheckoutCustomer.loyaltyCashbackPaisa, baseNetSubtotalPaisa)
      : 0;
  const activeCheckoutCorp = selectedCorporateId
    ? ctx.corporates.find((c) => c.id === selectedCorporateId && (c.status || 'ACTIVE') === 'ACTIVE')
    : undefined;
  const autoCorpDiscountPaisa =
    activeCheckoutCorp && !activeHeldOrder && billDiscountPaisa === 0 && (activeCheckoutCorp.specialDiscountPct || 0) > 0
      ? Math.round((cartSubtotalPaisa * (activeCheckoutCorp.specialDiscountPct || 0)) / 100)
      : 0;
  const netSubtotalPaisa = Math.max(0, baseNetSubtotalPaisa - appliedCashbackPaisa - autoCorpDiscountPaisa);
  // Business Settings service charge auto-applies for the selected channel;
  // the cashier can waive it per bill. Manual 0/5/10% remains when the
  // setting is off for this channel.
  const svcSettings = resolveServiceChargeSettings(ctx.businessProfile);
  const configuredSvcBps = serviceChargeBpsForChannel(svcSettings, channel);
  const rawServiceChargePaisa = activeHeldOrder
    ? netSubtotalPaisa === 0 || serviceChargeWaived
      ? 0
      : configuredSvcBps > 0
        ? computeServiceChargePaisa(netSubtotalPaisa, svcSettings, activeHeldOrder.channel || channel)
        : activeHeldOrder.serviceChargePaisa || 0
    : serviceChargeWaived
      ? 0
      : configuredSvcBps > 0
        ? computeServiceChargePaisa(netSubtotalPaisa, svcSettings, channel)
        : Math.round((netSubtotalPaisa * serviceChargePct) / 100);
  const serviceChargePaisa =
    activeCheckoutCorp?.waiveServiceCharge || (activeHeldOrder && serviceChargeWaived)
      ? 0
      : rawServiceChargePaisa;
  const serviceChargeLabelPct =
    configuredSvcBps > 0 ? formatServiceChargePct(configuredSvcBps) : `${serviceChargePct}%`;
  // No configured tax: taxExempt stays false so checkout is never blocked
  // by a Manager-authorization rule for a tax that does not exist.
  const effectiveTaxExempt = taxConfigured && (activeHeldOrder ? Boolean(activeHeldOrder.taxExempt) : taxExempt);
  const rawDeliveryFeePaisa = channel === 'DELIVERY' && deliveryActive && !activeHeldOrder ? deliveryZone.feePaisa : 0;
  const deliveryFeePaisa = activeCheckoutCorp?.freeDelivery ? 0 : rawDeliveryFeePaisa;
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

  const checkoutTaxBreakdown = computeDualTax(
    netSubtotalPaisa,
    previewTenders,
    dualTaxActive,
    zatcaActive,
    effectiveTaxExempt,
    ctx.taxConfig
  );
  const checkoutTaxPaisa = checkoutTaxBreakdown.taxPaisa;
  const checkoutTaxLabel = checkoutTaxBreakdown.taxRateLabel;
  const cashTaxCompare = computeDualTax(
    netSubtotalPaisa,
    [{ method: 'CASH', amountPaisa: netSubtotalPaisa }],
    dualTaxActive,
    zatcaActive,
    effectiveTaxExempt,
    ctx.taxConfig
  ).taxPaisa;
  const digitalTaxCompare = computeDualTax(
    netSubtotalPaisa,
    [{ method: 'RAAST', amountPaisa: netSubtotalPaisa }],
    dualTaxActive,
    zatcaActive,
    effectiveTaxExempt,
    ctx.taxConfig
  ).taxPaisa;
  const digitalSavingsPaisa = Math.max(0, cashTaxCompare - checkoutTaxPaisa);
  const potentialDigitalSavingsPaisa = Math.max(0, cashTaxCompare - digitalTaxCompare);
  const checkoutRounded = roundBillTotalPaisa(netSubtotalPaisa + checkoutTaxPaisa + serviceChargePaisa + deliveryFeePaisa + checkoutTipPaisa);
  const checkoutTotalPaisa = checkoutRounded.totalPaisa;
  const checkoutRoundOffPaisa = checkoutRounded.roundOffPaisa;
  const paidSoFarPaisa = tenderLines.reduce((s, t) => s + t.amountPaisa, 0);
  const remainingDuePaisa = Math.max(0, checkoutTotalPaisa - paidSoFarPaisa);
  const changeDuePaisa = Math.max(0, paidSoFarPaisa - checkoutTotalPaisa);

  // Mirror live Till cart & payment confirmation to Second-Screen Customer Pole Display (?view=pole-display)
  useEffect(() => {
    const digitalTaxPaisa = computeDualTax(
      netSubtotalPaisa,
      [{ method: 'RAAST', amountPaisa: netSubtotalPaisa }],
      dualTaxActive,
      zatcaActive,
      effectiveTaxExempt,
      ctx.taxConfig
    ).taxPaisa;
    const mode = receiptOrder
      ? 'PAID'
      : activeCartItems.length > 0
      ? 'CART'
      : 'IDLE';

    broadcastPoleDisplayState({
      tenantId: ctx.tenantId || 'rektrs-flagship',
      branchName: ctx.branchName,
      currency: ctx.currency,
      mode,
      items: mapCartItemsForPole(activeCartItems),
      subtotalPaisa: cartSubtotalPaisa,
      discountPaisa: billDiscountPaisa + appliedCashbackPaisa,
      cashTaxPaisa: cashTaxCompare,
      digitalTaxPaisa,
      cashTaxBps: taxConfigured ? ctx.taxConfig?.cashTaxBps || 0 : 0,
      digitalTaxBps: taxConfigured ? ctx.taxConfig?.digitalTaxBps || 0 : 0,
      totalCashPaisa: netSubtotalPaisa + cashTaxCompare + serviceChargePaisa + deliveryFeePaisa,
      totalDigitalPaisa: netSubtotalPaisa + digitalTaxPaisa + serviceChargePaisa + deliveryFeePaisa,
      paidTotalPaisa: receiptOrder?.totalPaisa,
      changeDuePaisa: receiptOrder?.changeDuePaisa,
      orderNumber: receiptOrder?.orderNumber,
      customerName: receiptOrder?.customerName || activeCheckoutCustomer?.name,
      updatedAt: new Date().toISOString(),
    });
  }, [
    ctx.tenantId,
    ctx.branchName,
    ctx.currency,
    activeCartItems,
    cartSubtotalPaisa,
    netSubtotalPaisa,
    serviceChargePaisa,
    effectiveTaxExempt,
    billDiscountPaisa,
    appliedCashbackPaisa,
    activeHeldOrder,
    cashTaxCompare,
    dualTaxActive,
    zatcaActive,
    deliveryFeePaisa,
    receiptOrder,
    activeCheckoutCustomer?.name,
    taxConfigured,
    ctx.taxConfig,
  ]);

  // Open Shift handler
  const handleOpenShift = async () => {
    const denominations: Record<string, number> = {};
    for (const d of DENOMINATIONS) { const c = openDenomCounts[d.valuePaisa] || 0; if (c > 0) denominations[String(Math.round(d.valuePaisa / 100))] = c; }
    const denomTotal = DENOMINATIONS.reduce((s, d) => s + (openDenomCounts[d.valuePaisa] || 0) * d.valuePaisa, 0);
    const res = await fetch('/api/v1/shifts/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ openingFloatPaisa: denomTotal > 0 ? denomTotal : openFloatPaisa, denominations: Object.keys(denominations).length ? denominations : undefined, drawerName, countInSignOff: countInSign }),
    });
    const data = await res.json();
    if (res.ok) {
      onRefresh(data);
      showToast('ok', `Shift #${data.shift.shiftNumber} opened`);
    }
  };

  // Submit Order (HOLD / FIRE / PAY)
  const submitOrder = async (mode: 'HOLD' | 'FIRE' | 'PAY' | 'SAVE', overrideTenders?: TenderLine[]) => {
    if (activeCartItems.length === 0 || submittingRef.current) return;
    if (activeHeldOrder && mode === 'FIRE' && activeHeldOrder.status === 'FIRED') {
      const fp = (list: typeof activeCartItems) => list.map((c) => `${c.itemId}:${c.qty}:${c.courseNo || 1}:${c.note || ''}`).sort().join('|');
      if (fp(activeCartItems) === fp(activeHeldOrder.items as typeof activeCartItems)) {
        showToast('ok', 'Order already sent to kitchen — no change, KOT not printed again.');
        return;
      }
      // Edited fired order: fall through — server updates the SAME order
      // and KOTs only new/changed items, never a duplicate order.
    }
    submittingRef.current = true;
    const signature = `${mode}|${channel}|${selectedTableId || ''}|${billDiscountPaisa}|${checkoutTotalPaisa}|${activeCartItems.map((c) => `${c.itemId}:${c.qty}:${c.courseNo || 1}:${c.seatNo || 1}:${c.note || ''}`).sort().join('|')}`;
    if (submissionRef.current?.signature !== signature) {
      submissionRef.current = { signature, key: `idk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}` };
    }
    setSubmitting(true);

    const payload = {
      idempotencyKey: submissionRef.current.key,
      heldOrderId: activeHeldOrder?.id || undefined,
      heldOrderNumber: activeHeldOrder?.orderNumber || undefined,
      tableName: channel === 'DINE_IN' ? ctx.tables.find((t) => t.id === selectedTableId)?.name : undefined,
      channel,
      tableId: channel === 'DINE_IN' ? selectedTableId : undefined,
      customerId: selectedCustomerId || undefined,
      corporateId: selectedCorporateId || undefined,
      corporateEmployeeId: selectedCorporateEmpId || undefined,
      deliveryZone: channel === 'DELIVERY' ? deliveryZone.label || undefined : undefined,
      deliveryFeePaisa,
      riderId: channel === 'DELIVERY' && selectedRiderMode !== 'AUTO' && selectedRiderMode !== 'MANUAL' ? selectedRiderMode : undefined,
      autoAssignRider: channel === 'DELIVERY' ? selectedRiderMode === 'AUTO' : undefined,
      items: activeCartItems,
      discountPaisa: billDiscountPaisa,
      discountPercentBps: billDiscountPercentBps || undefined,
      couponCode: appliedCoupon?.code || undefined,
      customerPhone: customerPhoneQuery.trim() || activeCheckoutCustomer?.phone || undefined,
      serviceChargePaisa: !activeHeldOrder ? serviceChargePaisa : 0,
      serviceChargeWaived,
      taxExempt: effectiveTaxExempt,
      guestsCount: channel === 'DINE_IN' ? guestsCount : undefined,
      orderNote: orderNote.trim() || undefined,
      tipPaisa: mode === 'PAY' && checkoutOpen ? checkoutTipPaisa : 0,
      loyaltyRedeemPaisa: mode === 'PAY' && checkoutOpen ? appliedCashbackPaisa : 0,
      tenders: overrideTenders || tenderLines,
      mode,
      virtualBrand: darkKitchenActive ? activeVirtualBrand : undefined,
      udhaarOverridePin: udhaarOverridePin.trim() || undefined,
      paymentState: undefined as string | undefined,
    };

    // Internet/router down: order is queued locally for auto-sync AND the KOT
    // prints locally (Bluetooth/LAN/OS) so the kitchen never waits for internet.
    const queueOfflineAndPrintKot = (reason: string) => {
      // P07 paisa rule har offline raste par (offlineMode ho ya request
      // timeout): sirf cash PAID banta hai. Card/digital reference ke
      // sath PENDING_RECONCILE, bina reference band; gift/loyalty/
      // wallet/coupon offline band. Cart mehfooz rehta hai.
      let offlinePayState: string | undefined;
      if (mode === 'PAY') {
        const verdict = classifyOfflinePayment({
          tenders: overrideTenders || tenderLines,
          loyaltyRedeemPaisa: payload.loyaltyRedeemPaisa,
          couponCode: payload.couponCode,
        });
        if (verdict.state === 'BLOCKED') {
          submittingRef.current = false;
          setSubmitting(false);
          showToast('err', verdict.reason || 'This payment cannot be taken offline. Take cash instead.');
          return;
        }
        offlinePayState = verdict.state;
        payload.paymentState = verdict.state;
      }
      onQueueOfflineOrder(payload);
      if (mode === 'PAY') {
        // Offline cash pay must PROCESS here: receipt prints now,
        // bill shows Paid Offline in Held, sync settles it later.
        // No KOT re-print for an already-fired bill.
        const paidSnapshot = {
          ...(activeHeldOrder || ({} as Order)),
          id: activeHeldOrder?.id || `offline-${payload.idempotencyKey}`,
          orderNumber: activeHeldOrder?.orderNumber || `OFFLINE-${String(payload.idempotencyKey).slice(-6).toUpperCase()}`,
          channel,
          tableId: selectedTableId || undefined,
          tableName: payload.tableName,
          // P07: pending digital PAID nahi dikhta — receipt par bhi nahi.
          status: offlinePayState === 'PENDING_RECONCILE' ? 'HELD' : 'PAID',
          items: activeCartItems,
          subtotalPaisa: netSubtotalPaisa + billDiscountPaisa,
          discountPaisa: billDiscountPaisa,
          discountPercentBps: billDiscountPercentBps || undefined,
          taxPaisa: checkoutTaxPaisa,
          taxRateLabel: checkoutTaxLabel,
          tipPaisa: checkoutTipPaisa,
          serviceChargePaisa,
          totalPaisa: checkoutTotalPaisa,
          roundOffPaisa: checkoutRoundOffPaisa,
          tenders: overrideTenders || tenderLines,
          changeDuePaisa,
          paidAt: new Date().toISOString(),
          createdAt: activeHeldOrder?.createdAt || new Date().toISOString(),
        } as Order;
        setReceiptOrder(paidSnapshot);
        setReceiptPrintState('idle');
        const hwState = hardwareHub.getState();
        if ((overrideTenders || tenderLines).some((t) => t.method === 'CASH') && hwState.drawerAutoKickOnCash) {
          void hardwareHub.kickCashDrawer({ reason: 'Cash Checkout Settlement (offline)', orderNumber: paidSnapshot.orderNumber });
        }
        if (hwState.autoPrintReceipt) {
          setReceiptPrintState('printing');
          void hardwareHub.printOrderReceipt(paidSnapshot, ctx.branchName, {
            logoUrl: ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl || '',
            businessName: ctx.businessProfile?.businessName || ctx.enterpriseProfile?.legalName || ctx.branchName,
            receiptFooter: ctx.businessProfile?.receiptFooter || ctx.enterpriseProfile?.receiptFooter || '',
            isTaxFree: ctx.enterpriseProfile?.taxMode === 'NONE' || ctx.businessProfile?.taxAuthority === 'NONE',
            ntn: ctx.businessProfile?.ntn || ctx.enterpriseProfile?.ntnNumber || '',
            strn: ctx.businessProfile?.strn || ctx.enterpriseProfile?.strnNumber || '',
            width: receiptWidth,
            openOsPrint: false,
            zatcaActive,
          }).then((job) => {
            setReceiptPrintState(job.printStatus === 'PRINTED' ? 'printed' : 'failed');
            showToast(job.printStatus === 'PRINTED' ? 'ok' : 'err', `Receipt ${paidSnapshot.orderNumber}: ${job.statusMessage}`);
          });
        }
      } else if (mode !== 'HOLD') {
        void hardwareHub.printOrderKots(
          {
            orderNumber: `OFFLINE-${String(payload.idempotencyKey).slice(-6).toUpperCase()}`,
            channel,
            tableName:
              channel === 'DINE_IN'
                ? ctx.tables.find((t) => t.id === selectedTableId)?.name
                : undefined,
            waiterOrCashier: ctx.user?.name || 'Till 01',
            items: activeCartItems,
            orderNote: orderNote.trim() || undefined,
          },
          ctx.branchName,
          ctx.enterpriseProfile?.kitchens,
          kdsActive,
          false,
          true
        );
      }
      setCart([]);
      setBillDiscountPaisa(0); setBillDiscountPercentBps(0);
      setServiceChargePct(0);
      setServiceChargeWaived(false);
      setTaxExempt(false);
      setOrderNote('');
      setOrderNoteOpen(false);
      setTenderLines([]);
      setUdhaarOverridePin('');
      setApplyTillCashback(false);
      setCheckoutTipMode('NONE');
      setCheckoutOpen(false);
      setActiveHeldOrder(null);
      submittingRef.current = false;
      setSubmitting(false);
      submissionRef.current = null;
      showToast('ok', mode === 'PAY'
        ? offlinePayState === 'PENDING_RECONCILE'
          ? 'Payment pending — reference save ho gaya hai, bill PAID nahi bana. Internet aane par reconcile hoga. Dobara pay na karein.'
          : 'Paid offline — cash pay local queue mein save ho gaya, internet aane par sync ho jayega. Dobara pay na karein.'
        : reason);
    };

    // Stale offline flag (deploy/restart/health-probe miss) must never queue
    // a bill the server can take right now — probe first, queue only if the
    // server is genuinely unreachable.
    let serverReachable = !offlineMode;
    if (offlineMode) {
      try {
        const probeAbort = new AbortController();
        const probeTimer = window.setTimeout(() => probeAbort.abort(), 6000);
        const probe = await fetch('/api/v1/health', { signal: probeAbort.signal, cache: 'no-store' });
        window.clearTimeout(probeTimer);
        serverReachable = probe.ok;
      } catch {
        serverReachable = false;
      }
      if (serverReachable) {
        window.dispatchEvent(new CustomEvent('zillbill:server-reachable'));
      }
    }
    // Offline Edge Bridge execution (Section 6 of PRD + EDGE-01 / CORE-05 buffer cap)
    if (offlineMode && !serverReachable) {
      const hasOnlineOnly = (overrideTenders || tenderLines).some(
        (t) => (t.method === 'JAZZCASH' || t.method === 'EASYPAISA' || t.method === 'RAAST') && !t.reference
      );
      if (hasOnlineOnly) {
        submittingRef.current = false;
        setSubmitting(false);
        showToast('err', 'Offline Guardrail: Online wallet push disabled offline unless manual reference ID is entered.');
        return;
      }
      const offlineCap = ctx.offlineCreditBufferCapPaisa || 500000;
      const udhaarAmt = (overrideTenders || tenderLines)
        .filter((t) => t.method === 'UDHAAR')
        .reduce((s, t) => s + t.amountPaisa, 0);
      if (udhaarAmt > offlineCap) {
        submittingRef.current = false;
        setSubmitting(false);
        showToast('err', `Offline Credit Buffer Cap (${formatPKR(offlineCap)}) exceeded while offline.`);
        return;
      }

      queueOfflineAndPrintKot(
        'Offline: order saved locally, KOT printed, will auto-sync when internet returns'
      );
      return;
    }

    try {
      // Edited parked bill: save edits onto the same parked order first,
      // then pay it — otherwise pay-held settles the old items.
      if (activeHeldOrder && cart.length > 0 && mode === 'PAY') {
        try {
          const saveAbort = new AbortController();
          const saveTimer = window.setTimeout(() => saveAbort.abort(), 8000);
          let saveRes: Response;
          try {
            saveRes = await fetch('/api/v1/orders', {
              method: 'POST',
              signal: saveAbort.signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...payload, mode: 'HOLD', tenders: [] }),
            });
          } finally {
            window.clearTimeout(saveTimer);
          }
          if (!saveRes.ok) {
            if (saveRes.status >= 502) {
              window.dispatchEvent(new CustomEvent('zillbill:server-unreachable'));
              queueOfflineAndPrintKot('Server unreachable: paid offline, will sync on reconnect');
              return;
            }
            const d = await saveRes.json().catch(() => null);
            showToast('err', d?.message || 'Edited parked bill save nahi hua.');
            submittingRef.current = false; setSubmitting(false);
            return;
          }
        } catch {
          window.dispatchEvent(new CustomEvent('zillbill:server-unreachable'));
          queueOfflineAndPrintKot('Internet unreachable: paid offline, will sync on reconnect');
          return;
        }
      }
      const endpoint = activeHeldOrder && mode === 'PAY'
        ? `/api/v1/orders/${activeHeldOrder.id}/pay-held`
        : '/api/v1/orders';

      // Internet down but router LAN up: browser still says "online" and a
      // plain fetch hangs — screen stuck, no order, no KOT. Hard timeout:
      // unreachable server = offline queue + local printer, never a hang.
      const abort = new AbortController();
      const abortTimer = window.setTimeout(() => abort.abort(), mode === 'PAY' ? 10000 : 25000);
      let res: Response;
      try {
        res = await fetch(endpoint, {
        method: 'POST',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          activeHeldOrder && mode === 'PAY'
            ? {
                tenders: overrideTenders || tenderLines,
                idempotencyKey: `pay-held-${activeHeldOrder.id}-${(overrideTenders || tenderLines).map((t) => `${t.method}:${t.amountPaisa}`).join('|')}`,
                discountPaisa: billDiscountPaisa,
                discountPercentBps: billDiscountPercentBps || undefined,
                tipPaisa: checkoutTipPaisa,
                loyaltyRedeemPaisa: appliedCashbackPaisa,
                serviceChargePaisa,
                serviceChargeWaived,
                taxExempt: effectiveTaxExempt,
                customerId: selectedCustomerId || undefined,
                corporateId: selectedCorporateId || undefined,
                udhaarOverridePin: udhaarOverridePin.trim() || undefined,
              }
            : payload
        ),
        });
      } finally {
        window.clearTimeout(abortTimer);
      }
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }
      if (!res.ok || !data) {
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          window.dispatchEvent(new CustomEvent('zillbill:server-unreachable'));
          queueOfflineAndPrintKot(
            'Server unreachable: order queued locally, KOT printed, will auto-sync on reconnect'
          );
          return;
        }
        const errMsg =
          data?.message ||
          data?.error ||
          (res.status === 502 || res.status === 503 || res.status === 504
            ? `Backend server unreachable (HTTP ${res.status}). Check VPS/Docker service.`
            : `Order request failed (HTTP ${res.status || 'ERR'}).`);
        showToast('err', errMsg);
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      onRefresh(data.context);
      submissionRef.current = null;
      setCart([]);
      setBillDiscountPaisa(0); setBillDiscountPercentBps(0);
      setCouponInput('');
      setAppliedCoupon(null);
      setServiceChargePct(0);
      setServiceChargeWaived(false);
      setTaxExempt(false);
      setOrderNote('');
      setOrderNoteOpen(false);
      setTenderLines([]);
      setUdhaarOverridePin('');
      setApplyTillCashback(false);
      setCheckoutTipMode('NONE');
      setCheckoutOpen(false);
      setActiveHeldOrder(null);
      playBeep(1120, 120);
      if (mode === 'PAY' && !data.duplicate && !data.idempotentHit) {
        setReceiptOrder(data.order);
        setReceiptPrintState('idle');
        const hwState = hardwareHub.getState();
        const usedCash = (overrideTenders || tenderLines).some((t) => t.method === 'CASH' && t.amountPaisa > 0);
        if (usedCash && hwState.drawerAutoKickOnCash) {
          void hardwareHub.kickCashDrawer({
            reason: 'Cash Checkout Settlement',
            orderNumber: data.order.orderNumber,
          });
        }
        if (hwState.autoPrintReceipt) {
          // Receipt auto-prints direct on the paired printer — no print
          // dialog, no printer selection. Modal only offers WhatsApp/reprint.
          setReceiptPrintState('printing');
          void hardwareHub.printOrderReceipt(data.order, ctx.branchName, {
                    logoUrl: ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl || '',
                    businessName: ctx.businessProfile?.businessName || ctx.enterpriseProfile?.legalName || ctx.branchName,
                    receiptFooter: ctx.businessProfile?.receiptFooter || ctx.enterpriseProfile?.receiptFooter || '',
                    isTaxFree: ctx.enterpriseProfile?.taxMode === 'NONE' || ctx.businessProfile?.taxAuthority === 'NONE',
                    ntn: ctx.businessProfile?.ntn || ctx.enterpriseProfile?.ntnNumber || '',
                    strn: ctx.businessProfile?.strn || ctx.enterpriseProfile?.strnNumber || '',
            width: receiptWidth,
            openOsPrint: false,
            zatcaActive,
          }).then((job) => {
            const printed = job.printStatus === 'PRINTED';
            setReceiptPrintState(printed ? 'printed' : 'failed');
            showToast(printed ? 'ok' : 'err', `Receipt ${data.order.orderNumber}: ${job.statusMessage}`);
          });
        }
      }
      // No KDS screen (module off or display off) = paper KOT kitchen:
      // the KOT auto-prints on Fire, and also on direct Pay so a paid
      // counter order still reaches the kitchen printer.
      if (!data.duplicate && !data.idempotentHit && (mode === 'FIRE' || mode === 'SAVE' || (mode === 'PAY' && !activeHeldOrder))) {
        void hardwareHub.printOrderKots(
          {
            orderNumber: data.order.orderNumber,
            channel: data.order.channel,
            tableName: data.order.tableName,
            waiterOrCashier: ctx.user?.name || 'Till 01',
            items: Array.isArray(data.kotItems) && data.resumed ? data.kotItems : mode === 'SAVE' ? [] : data.order.items,
            orderNote: data.order.orderNote,
          },
          ctx.branchName,
          ctx.enterpriseProfile?.kitchens,
          kdsActive,
          Boolean(ctx.enterpriseProfile?.printStationEnabled)
        );
      }
      showToast(
        'ok',
        mode === 'SAVE'
          ? `Bill ${data.order.orderNumber} save ho gaya${Array.isArray(data.kotItems) && data.kotItems.length > 0 ? ' — KOT sirf naye/changed items ka gaya' : ''}`
          : mode === 'HOLD'
          ? `Order ${data.order.orderNumber} parked`
          : mode === 'FIRE'
          ? `Order ${data.order.orderNumber} fired to Kitchen`
          : `Paid ${data.order.orderNumber} · ${data.order.fiscalInvoiceNo || 'Receipt Ready'}`
      );
    } catch (err) {
      // A slow/failed request is not proof the server is down. If the server
      // answers health, do NOT queue an offline copy of a bill it may already
      // have taken — keep the cart and let the cashier retry (same
      // idempotency key, so a retry cannot double-post).
      let reachable = false;
      try {
        const probeAbort = new AbortController();
        const probeTimer = window.setTimeout(() => probeAbort.abort(), 6000);
        const probe = await fetch('/api/v1/health', { signal: probeAbort.signal, cache: 'no-store' });
        window.clearTimeout(probeTimer);
        reachable = probe.ok;
      } catch {
        reachable = false;
      }
      if (reachable) {
        window.dispatchEvent(new CustomEvent('zillbill:server-reachable'));
        showToast('err', 'Server is reachable but the request did not complete. Press Complete again — it will not double-post.');
        return;
      }
      // Internet went down mid-order (router LAN may still be up): do not lose
      // the order — queue it for auto-sync and print the KOT locally.
      window.dispatchEvent(new CustomEvent('zillbill:server-unreachable'));
      queueOfflineAndPrintKot(
        'Internet unreachable: order queued locally, KOT printed, will auto-sync on reconnect'
      );
      return;
    } finally {
      submittingRef.current = false;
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
      showToast('err', 'Enter the gift card code and its 4-digit PIN.');
      return;
    }
    playBeep(900, 60);
    setTenderLines((prev) => [
      ...prev,
      {
        id: `t-${Date.now()}`,
        method: selectedMethod,
        amountPaisa,
        reference:
          selectedMethod === 'GIFT_CARD' ? giftCardReference() || undefined : tenderRef.trim() || undefined,
        ...tenderAccountFields(selectedMethod),
      },
    ]);
    setTenderInputPkr('');
    setTenderRef('');
    setGiftCardPin('');
  };

  const triggerDynamicQr = (method: TenderMethod) => {
    setSelectedMethod(method);
    if (offlineMode) {
      showToast('err', 'Live QR webhook unavailable in LAN Offline mode.');
      return;
    }
    setQrWaiting(true);
  };

  hidBarcodeHandlerRef.current = (code: string) => {
    const exact = ctx.catalog.find((c) => !c.soldOut86 && (c.barcode === code || c.id === code));
    if (exact) {
      playBeep(980, 110);
      addDirectOrOpenDrawer(exact);
      showToast('ok', `USB HID Scanned: ${exact.name}`);
      return;
    }
    if (/^ZB-GC-/i.test(code) || /^REK-GC-/i.test(code)) {
      playBeep(980, 110);
      setSelectedMethod('GIFT_CARD');
      setTenderRef(code.toUpperCase());
      showToast('ok', 'Gift card code scanned — enter its 4-digit PIN to redeem');
    }
  };

  // Global USB HID Keyboard-Wedge Barcode Burst Listener
  useEffect(() => {
    let buffer = '';
    let lastTs = 0;
    const onHidKey = (e: KeyboardEvent) => {
      if (activeSubPanel !== 'TILL' || barcodeScannerOpen || checkoutOpen || quickGuestOpen || tableTransferOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const now = performance.now();
      if (e.key === 'Enter') {
        if (buffer.length >= 4 && now - lastTs < 120) {
          e.preventDefault();
          hidBarcodeHandlerRef.current(buffer);
        }
        buffer = '';
        lastTs = 0;
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (now - lastTs > 65) buffer = '';
        buffer += e.key;
        lastTs = now;
      }
    };
    window.addEventListener('keydown', onHidKey);
    return () => window.removeEventListener('keydown', onHidKey);
  }, [activeSubPanel, barcodeScannerOpen, checkoutOpen, quickGuestOpen, tableTransferOpen]);

  // Global Till Keyboard Shortcuts (/, F2, F4, F8, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (shortcutsOpen) setShortcutsOpen(false);
        else if (quickGuestOpen) setQuickGuestOpen(false);
        else if (tableTransferOpen) setTableTransferOpen(false);
        else if (drawerItem) {
          setEditingDrawerLineId(null);
          setDrawerItem(null);
        }
        else if (checkoutOpen) setCheckoutOpen(false);
        else if (splitOpen) setSplitOpen(false);
        else if (customerDisplayOpen) setCustomerDisplayOpen(false);
        else if (zPreviewOpen) setZPreviewOpen(false);
        else if (barcodeScannerOpen) setBarcodeScannerOpen(false);
        else if (receiptOrder) setReceiptOrder(null);
        return;
      }
      if (activeSubPanel !== 'TILL' || checkoutOpen || splitOpen || drawerItem || quickGuestOpen || tableTransferOpen) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F2' && cart.length > 0) {
        e.preventDefault();
        void submitOrder('HOLD');
      } else if (e.key === 'F4' && cart.length > 0) {
        e.preventDefault();
        void submitOrder('FIRE');
      } else if (e.key === 'F8' && cart.length > 0) {
        e.preventDefault();
        setActiveHeldOrder(null);
        setTenderLines([]);
        setSelectedMethod('CASH');
        setApplyTillCashback(false);
        setCheckoutTipMode('NONE');
        setCheckoutOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSubPanel,
    checkoutOpen,
    splitOpen,
    drawerItem,
    quickGuestOpen,
    tableTransferOpen,
    shortcutsOpen,
    customerDisplayOpen,
    zPreviewOpen,
    barcodeScannerOpen,
    receiptOrder,
    cart.length,
    kdsActive,
  ]);

  const handleCloseZ = async () => {
    setCloseZBlockers([]);
    const countedCashPaisa = DENOMINATIONS.reduce(
      (sum, d) => sum + (denomCounts[d.valuePaisa] || 0) * d.valuePaisa,
      0
    );
    const denominations: Record<string, number> = {};
    for (const d of DENOMINATIONS) {
      const cnt = denomCounts[d.valuePaisa] || 0;
      if (cnt > 0) denominations[String(Math.round(d.valuePaisa / 100))] = cnt;
    }
    const closeBody = {
        countedCashPaisa,
        varianceReason,
        denominations: Object.keys(denominations).length > 0 ? denominations : undefined,
        retainedFloatPaisa: retainedFloatPkr.trim() === '' ? (ctx.shift?.openingFloatPaisa || 0) : Math.max(0, Math.round(Number(retainedFloatPkr) * 100)),
        handoverDestination,
        handoverEntityId: handoverDestination === 'COUNTER' ? undefined : handoverEntityId || undefined,
        countOutSignOff: countOutSign,
        openOrdersOverrideReason: openOverrideReason.trim() || undefined,
        managerPin: closeManagerPin || undefined,
        idempotencyKey: ctx.shift ? `close-z-${ctx.shift.id}` : undefined,
    };
    // P07: offline shift close = provisional Z. Ginti queue mein jaati
    // hai, final Z internet par server se banta aur is se milta hai.
    const queueProvisionalZ = () => {
      const prov = computeProvisionalZ({
        shiftNumber: ctx.shift?.shiftNumber,
        openingFloatPaisa: ctx.shift?.openingFloatPaisa || 0,
        paidOrders: ctx.orders.filter((o) => o.shiftId === ctx.shift?.id && o.status === 'PAID'),
        offlineQueue: offlineOutbox as Array<{ mode?: string; tenders?: Array<{ method?: string; amountPaisa?: number }>; paymentState?: string }>,
        cashEvents: ctx.shift?.cashEvents || [],
        countedCashPaisa,
      });
      onQueueOfflineOrder({
        mode: 'CLOSE_Z',
        idempotencyKey: closeBody.idempotencyKey || `close-z-offline-${Date.now()}`,
        closeZBody: closeBody,
        provisionalZ: prov,
        queuedAt: new Date().toISOString(),
      });
      setZResult({
        expected: prov.expectedCashPaisa,
        counted: prov.countedCashPaisa,
        variance: prov.variancePaisa,
        shiftNumber: prov.shiftNumber || 0,
      });
      showToast('ok', `Provisional Z saved offline — expected ${formatPKR(prov.expectedCashPaisa)}, counted ${formatPKR(prov.countedCashPaisa)}. Final Z internet aane par server se banega aur is ginti se milega.`);
    };
    if (offlineMode) { queueProvisionalZ(); return; }
    let res: Response;
    try {
      res = await fetch('/api/v1/shifts/close-z', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(closeBody),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      queueProvisionalZ();
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      if (Array.isArray(data.blockers) && data.blockers.length > 0) {
        setCloseZBlockers(data.blockers);
      } else if (data.error) {
        setCloseZBlockers([
          {
            code: data.error,
            moduleId: data.error === 'UNSETTLED_RIDER_FLOAT' ? 'M-06' : 'CORE-01',
            entityId: ctx.shift?.id || 'shift',
            entityName: `Shift #${ctx.shift?.shiftNumber ?? ''}`.trim(),
            amountPaisa: 0,
            message: data.message || 'Close-Z pre-check blocked shift closure.',
            actionTarget:
              data.error === 'UNSETTLED_RIDER_FLOAT'
                ? 'DELIVERY'
                : data.error === 'OPEN_ORDERS_EXIST'
                ? 'HELD'
                : 'KDS',
          },
        ]);
      }
      showToast('err', data.message || 'Close-Z rejected');
      return;
    }
    setCloseZBlockers([]);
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
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 max-h-full overflow-y-auto">
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-xs font-medium text-slate-500">{ctx.branchName}</p>
              <h2 className="text-xl font-bold text-slate-900">Open Sequential Shift</h2>
            </div>
            <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 font-mono-tabular text-xs font-semibold rounded-md">
              Shift #{(ctx.zReports[0]?.shiftNumber || 0) + 1}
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

          {ctx.zReports[0] && (
            <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm">
              <div className="flex justify-between"><span className="text-slate-600">Previous Close-Z #{ctx.zReports[0].shiftNumber} counted</span><strong>{formatPKR(ctx.zReports[0].countedCashPaisa)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-600">Safe drop</span><strong>{formatPKR(ctx.zReports[0].cashDropPaisa || 0)}</strong></div>
              <div className="flex justify-between text-emerald-800"><span>Retained in till (expected opening float)</span><strong>{formatPKR(ctx.zReports[0].retainedFloatPaisa ?? ctx.zReports[0].nextOpeningFloatPaisa ?? 0)}</strong></div>
            </div>
          )}
          <p className="text-sm font-semibold text-slate-800 mb-2">Opening Cash Count — count the notes in the till</p>
          <div className="grid grid-cols-2 gap-2 mb-3">
            {DENOMINATIONS.map((d) => (
              <label key={d.valuePaisa} className="flex items-center justify-between gap-2 border border-slate-200 rounded-lg px-2 py-1.5 text-xs">
                <span className="font-semibold">{d.label}</span>
                <input type="number" min={0} value={openDenomCounts[d.valuePaisa] || 0} onChange={(e) => setOpenDenomCounts((prev) => ({ ...prev, [d.valuePaisa]: Math.max(0, Number(e.target.value)) }))} className="w-16 h-9 text-center border border-slate-200 rounded-md font-bold" />
              </label>
            ))}
          </div>
          <div className="flex justify-between mb-4 text-sm font-bold"><span>Counted Opening Float</span><span>{formatPKR(DENOMINATIONS.reduce((s, d) => s + (openDenomCounts[d.valuePaisa] || 0) * d.valuePaisa, 0) || openFloatPaisa)}</span></div>
          <p className="text-sm text-slate-600 mb-3">
            Opening float starts at zero. Enter only the cash physically counted in the till:
          </p>

          <div className="grid grid-cols-2 gap-2 mb-4">
            <button type="button" onClick={() => { setOpenFloatPaisa(0); setOpenDenomCounts({}); }} className={`min-h-[48px] px-2 rounded-lg border text-xs font-semibold cursor-pointer ${openFloatPaisa === 0 ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-200'}`}>Zero Opening Float</button>
            <div className="min-h-[48px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600 flex items-center">First shift of the day starts at zero unless cash was retained from the previous close.</div>
          </div>

          <label className="block text-xs font-medium text-slate-600 mb-1">Custom Opening Float (PKR)</label>
          <input
            type="number"
            value={openFloatPaisa / 100}
            onChange={(e) => setOpenFloatPaisa(Math.max(0, Number(e.target.value) * 100))}
            className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular mb-5 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />

          <label className="block text-xs font-medium text-slate-600 mb-1">Cash Drawer (one drawer, one person)</label>
          <select value={drawerName} onChange={(e) => setDrawerName(e.target.value)} className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm mb-3 bg-white">
            <option>Counter Drawer</option><option>Bar Drawer</option><option>Takeaway Drawer</option>
          </select>
          <label className="flex items-center gap-2 text-sm text-slate-700 mb-4"><input type="checkbox" checked={countInSign} onChange={(e) => setCountInSign(e.target.checked)} /> Count-in sign-off — I counted the opening cash and accept this drawer.</label>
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

  const cloudHeldOrFiredOrders = ctx.orders.filter((o) => o.status === 'HELD' || o.status === 'FIRED');
  // Held/Open = cloud + Cashier PC Edge Hub local orders, merged with
  // uuid dedupe (a synced local order never shows twice).
  const heldOrFiredOrders = mergeHeldOrders(cloudHeldOrFiredOrders, edgeOrders);
  const paidOfflineIds = new Set(offlineOutbox.filter((e:any)=>e.mode==='PAY'&&e.heldOrderId&&e.paymentState!=='PENDING_RECONCILE').map((e:any)=>String(e.heldOrderId)));
  const pendingOfflineIds = new Set(offlineOutbox.filter((e:any)=>e.mode==='PAY'&&e.heldOrderId&&e.paymentState==='PENDING_RECONCILE').map((e:any)=>String(e.heldOrderId)));
  const parkedOnlyOrders = cloudHeldOrFiredOrders.filter((o) => o.status === 'HELD');
  const clearParkedOrder = async (ord: Order) => {
    if (clearingParkedId) return;
    if (!window.confirm(ord.status === 'FIRED' ? `Order ${ord.orderNumber} already went to the kitchen. Clear it anyway? Table will be freed.` : `Clear parked order ${ord.orderNumber}? Items will be removed and the table freed.`)) return;
    setClearingParkedId(ord.id);
    try {
      const res = await fetch(`/api/v1/orders/${ord.id}/clear-parked`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmFiredClear: ord.status === 'FIRED' }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) { showToast('err', data?.message || 'Parked order clear nahi hua.'); return; }
      if (activeHeldOrder?.id === ord.id) { setActiveHeldOrder(null); setCart([]); }
      onRefresh(data.context);
      showToast('ok', `Parked order ${ord.orderNumber} cleared`);
    } catch { showToast('err', 'Network error — parked order clear nahi hua.'); }
    finally { setClearingParkedId(null); }
  };
  const clearAllParked = async () => {
    if (parkedOnlyOrders.length === 0 || clearingParkedId) return;
    if (!window.confirm(`Clear all ${parkedOnlyOrders.length} parked orders? Fired kitchen orders will stay.`)) return;
    setClearingParkedId('ALL');
    try {
      let lastContext: any = null; let cleared = 0;
      for (const ord of parkedOnlyOrders) {
        const res = await fetch(`/api/v1/orders/${ord.id}/clear-parked`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const data = await res.json().catch(() => null);
        if (res.ok) { cleared++; lastContext = data.context; }
      }
      if (lastContext) onRefresh(lastContext);
      setActiveHeldOrder(null); setCart([]);
      showToast(cleared ? 'ok' : 'err', cleared ? `${cleared} parked orders cleared` : 'Parked orders clear nahi hue.');
    } catch { showToast('err', 'Network error — parked orders clear nahi hue.'); }
    finally { setClearingParkedId(null); }
  };
  // Bill before payment: totals + direct pre-bill print for any held/open order.
  const preBillTotals = (ord: Order) => {
    const sub = ord.items.reduce((sum, it) => sum + Math.max(0, it.unitPricePaisa * it.qty - (it.discountPaisa || 0)), 0);
    const net = Math.max(0, sub - (ord.discountPaisa || 0));
    const svc = ord.serviceChargePaisa || 0;
    const cashTax = taxConfigured ? computeDualTax(net, [{ method: 'CASH', amountPaisa: net }], dualTaxActive, zatcaActive, Boolean(ord.taxExempt), ctx.taxConfig).taxPaisa : 0;
    const digitalTax = taxConfigured ? computeDualTax(net, [{ method: 'RAAST', amountPaisa: net }], dualTaxActive, zatcaActive, Boolean(ord.taxExempt), ctx.taxConfig).taxPaisa : 0;
    const cashR = roundBillTotalPaisa(net + cashTax + svc);
    const digR = roundBillTotalPaisa(net + digitalTax + svc);
    return { sub, net, svc, cashTax, digitalTax, cashTotal: cashR.totalPaisa, digitalTotal: digR.totalPaisa, roundOff: cashR.roundOffPaisa };
  };
  const printPreBill = async (ord: Order) => {
    const x = preBillTotals(ord);
    const job = await hardwareHub.printGuestPreBill({ branchName: ctx.branchName, tableName: ord.tableName || ord.orderNumber, items: ord.items, subtotalPaisa: x.sub, discountPaisa: ord.discountPaisa || 0, discountPercentBps: ord.discountPercentBps, serviceChargePaisa: x.svc, serviceChargeBps: ord.serviceChargeBps, roundOffPaisa: x.roundOff, cashTaxPaisa: x.cashTax, digitalTaxPaisa: x.digitalTax, cashTotalPaisa: x.cashTotal, digitalTotalPaisa: x.digitalTotal, customerName: ord.customerName, dualTaxActive: dualTaxActive && x.cashTax !== x.digitalTax, logoUrl: ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl || '', businessName: ctx.businessProfile?.businessName || ctx.enterpriseProfile?.legalName || ctx.branchName, receiptFooter: ctx.businessProfile?.receiptFooter || ctx.enterpriseProfile?.receiptFooter || '' });
    showToast(job.printStatus === 'PRINTED' ? 'ok' : 'err', `Pre-Bill ${ord.orderNumber}: ${job.statusMessage}`);
  };
  const settledOrRefundedOrders = ctx.orders.filter((o) => o.status === 'PAID' || o.status === 'REFUNDED');
  // Local (Edge Hub) order payment: cash / manual reference settle on
  // the Cashier PC over LAN; the receipt then prints through the same
  // existing receipt modal + paired-printer path as a cloud payment.
  const payLocalEdgeOrder = async (ord: Order, method: 'CASH' | 'MANUAL') => {
    const uuid = edgeUuidOf(ord);
    if (edgePayingRef.current) return;
    edgePayingRef.current = uuid;
    let reference: string | undefined;
    if (method === 'MANUAL') {
      const entered = window.prompt(`Manual payment reference for ${ord.orderNumber} (e.g. Raast/JazzCash txn id):`, '');
      if (entered === null) { edgePayingRef.current = null; return; }
      reference = entered.trim() || undefined;
      if (!reference) {
        showToast('err', 'Manual payment ke liye reference lazmi hai.');
        edgePayingRef.current = null;
        return;
      }
    }
    setEdgePayingUuid(uuid);
    try {
      await payEdgeHubOrder(ctx, uuid, method, ord.totalPaisa, reference);
      setEdgeOrders((prev) => prev.filter((o) => edgeUuidOf(o) !== uuid));
      setBillViewOrder(null);
      const paidOrder: Order = {
        ...ord,
        status: 'PAID',
        paidAt: new Date().toISOString(),
        tenders: [
          {
            id: `edge-tender-${uuid}`,
            method: method === 'CASH' ? 'CASH' : 'RAAST',
            amountPaisa: ord.totalPaisa,
            ...(reference ? { reference } : {}),
          },
        ],
        changeDuePaisa: 0,
      };
      setReceiptOrder(paidOrder);
      setReceiptPrintState('idle');
      const hwState = hardwareHub.getState();
      if (method === 'CASH' && hwState.drawerAutoKickOnCash) {
        void hardwareHub.kickCashDrawer({ reason: 'Cash Checkout Settlement', orderNumber: ord.orderNumber });
      }
      if (hwState.autoPrintReceipt) {
        setReceiptPrintState('printing');
        void hardwareHub
          .printOrderReceipt(paidOrder, ctx.branchName, {
            logoUrl: ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl || '',
            businessName: ctx.businessProfile?.businessName || ctx.enterpriseProfile?.legalName || ctx.branchName,
            receiptFooter: ctx.businessProfile?.receiptFooter || ctx.enterpriseProfile?.receiptFooter || '',
            isTaxFree: ctx.enterpriseProfile?.taxMode === 'NONE' || ctx.businessProfile?.taxAuthority === 'NONE',
            ntn: ctx.businessProfile?.ntn || ctx.enterpriseProfile?.ntnNumber || '',
            strn: ctx.businessProfile?.strn || ctx.enterpriseProfile?.strnNumber || '',
            width: receiptWidth,
            openOsPrint: false,
            zatcaActive,
          })
          .then((job) => {
            const printed = job.printStatus === 'PRINTED';
            setReceiptPrintState(printed ? 'printed' : 'failed');
            showToast(printed ? 'ok' : 'err', `Receipt ${ord.orderNumber}: ${job.statusMessage}`);
          });
      }
      showToast('ok', `Paid ${ord.orderNumber} (offline · Cashier PC) — internet aane par sync ho jayega`);
    } catch (err) {
      showToast(
        'err',
        err instanceof EdgeHubError ? err.message : 'Cashier PC par payment nahi hui — dobara try karein.'
      );
    } finally {
      edgePayingRef.current = null;
      setEdgePayingUuid(null);
    }
  };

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
                {ordersTab === 'OPEN' && parkedOnlyOrders.length > 0 && (
                  <button
                    type="button"
                    disabled={clearingParkedId !== null}
                    onClick={() => void clearAllParked()}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg text-sm font-bold cursor-pointer"
                  >
                    {clearingParkedId === 'ALL' ? 'Clearing…' : `Clear All Parked (${parkedOnlyOrders.length})`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveSubPanel('TILL')}
                  className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Back to Till
                </button>
              </div>
            </div>

            {ordersTab === 'OPEN' && edgeHubNote && (
              <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
                Offline local orders (Cashier PC): {edgeHubNote}
              </div>
            )}
            {ordersTab === 'OPEN' && edgeOrders.length > 0 && (
              <div className="mb-4 rounded-lg border border-sky-300 bg-sky-50 px-4 py-3 text-sm font-semibold text-sky-900">
                {edgeOrders.length} offline order(s) Cashier PC se — OFF number wale. Bill/pay yahin se hoga, internet aane par sync ho jayenge.
              </div>
            )}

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
                        {(ord.placedByName || ord.waiterName) && (
                          <p className="text-[11px] font-semibold text-slate-500 mb-2">Lagaya: <span className="text-slate-800 font-bold">{ord.placedByName || ord.waiterName}</span>{ord.placedByRole ? ` · ${ord.placedByRole}` : ''}{ord.terminalLabel ? ` · ${ord.terminalLabel}` : ''} · {new Date(ord.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                        )}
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
                      <div className="flex items-center justify-between mb-2 gap-2">
                        <span className="font-mono-tabular text-lg font-extrabold text-slate-900">{ord.orderNumber}</span>
                        {isEdgeOrder(ord) && (
                          <span className="px-2 py-0.5 rounded-md bg-sky-600 text-white text-[11px] font-extrabold" title="Offline order — Cashier PC Edge Hub">
                            OFF · Cashier PC
                          </span>
                        )}
                        {paidOfflineIds.has(ord.id) && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-extrabold" title="Cash pay local queue mein hai — internet aane par sync hoga">
                            PAID OFFLINE · Sync Pending
                          </span>
                        )}
                        {pendingOfflineIds.has(ord.id) && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500 text-white text-[11px] font-extrabold" title="Card/digital reference save hai — PAID nahi, internet par reconcile hoga">
                            PAYMENT PENDING · Reconcile
                          </span>
                        )}
                        <span className="px-2.5 py-1 rounded-md bg-emerald-700 text-white text-sm font-extrabold">
                          {ord.tableName || ord.channel}
                        </span>
                        <span className="text-xs font-bold text-slate-500">{ord.status}</span>
                      </div>
                      {(ord.placedByName || ord.waiterName) && (
                          <p className="text-[11px] font-semibold text-slate-500 mb-2">Lagaya: <span className="text-slate-800 font-bold">{ord.placedByName || ord.waiterName}</span>{ord.placedByRole ? ` · ${ord.placedByRole}` : ''}{ord.terminalLabel ? ` · ${ord.terminalLabel}` : ''} · {new Date(ord.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                        )}
                      <ul className="space-y-1 text-sm text-slate-700 mb-4 border-t border-slate-100 pt-2">
                        {ord.items.map((it) => (
                          <li key={it.lineId} className="flex items-center gap-2">
                            <span className="min-w-12 text-center px-2 py-0.5 rounded bg-slate-900 text-white text-base font-extrabold tabular-nums">{it.qty}x</span>
                            <span className="truncate flex-1 font-semibold">{it.name}</span>
                            <span className="tabular-nums text-slate-500">{formatPKR(it.unitPricePaisa * it.qty)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="pt-3 border-t border-slate-100 flex flex-col gap-2">
                      <span className="text-lg font-extrabold text-slate-900 tabular-nums">{formatPKR(ord.totalPaisa)}</span>
                      <div className="grid grid-cols-2 gap-2 flex-1 [&>button]:h-11 [&>button]:w-full [&>button]:text-sm [&>button]:font-bold [&>button]:rounded-lg">
                        <button
                          type="button"
                          onClick={() => setBillViewOrder(ord)}
                          className="px-3 py-2 text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
                        >
                          Bill View
                        </button>
                        <button
                          type="button"
                          onClick={() => void printPreBill(ord)}
                          className="px-3 py-2 text-sm font-bold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 rounded-md cursor-pointer"
                        >
                          Print Pre-Bill
                        </button>
                        {isEdgeOrder(ord) && (
                          <>
                            <button
                              type="button"
                              disabled={edgePayingUuid !== null}
                              onClick={() => void payLocalEdgeOrder(ord, 'CASH')}
                              className="px-3 py-2 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md cursor-pointer"
                            >
                              {edgePayingUuid === edgeUuidOf(ord) ? 'Paying…' : 'Cash Pay (Offline)'}
                            </button>
                            <button
                              type="button"
                              disabled={edgePayingUuid !== null}
                              onClick={() => void payLocalEdgeOrder(ord, 'MANUAL')}
                              className="px-3 py-2 text-sm font-bold text-sky-900 bg-sky-100 hover:bg-sky-200 border border-sky-300 disabled:opacity-50 rounded-md cursor-pointer"
                            >
                              Manual Pay (Reference)
                            </button>
                          </>
                        )}
                        {!isEdgeOrder(ord) && (
                          <>
                        <button type="button" onClick={async () => { if (printInFlightRef.current.has(ord.id)) return; printInFlightRef.current.add(ord.id); try { const r = await fetch(`/api/v1/orders/${ord.id}/reprint-kot`, { method: 'POST' }); showToast(r.ok ? 'ok' : 'err', r.ok ? `KOT queued for ${ord.orderNumber}` : 'KOT queue failed'); } finally { setTimeout(() => printInFlightRef.current.delete(ord.id), 3000); } }} className="px-3 py-2 text-sm font-bold text-white bg-orange-600 hover:bg-orange-700 rounded-md cursor-pointer">Print KOT</button>
                        {ord.channel === 'DINE_IN' && (
                          <button
                            type="button"
                            onClick={() => { setTransferSourceOrderId(ord.id); setTransferMode('TRANSFER'); setTableTransferOpen(true); }}
                            className="px-3 py-2 text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                          >
                            Change Table
                          </button>
                        )}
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
                        {ord.status === 'HELD' && (
                          <button
                            type="button"
                            disabled={clearingParkedId !== null}
                            onClick={() => void clearParkedOrder(ord)}
                            className="px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-md cursor-pointer"
                          >
                            {clearingParkedId === ord.id ? 'Clearing…' : 'Clear Parked'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setVoidTargetOrder(ord)}
                          className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-md cursor-pointer"
                        >
                          Void
                        </button>
                        {splitActive && ord.items.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setCart(ord.items);
                              setActiveHeldOrder(null);
                              setSplitSourceOrderId(ord.id);
                              setServerSplitShares(null);
                              setSplitVerifyError(null);
                              setPaidSplitShares({});
                              setSplitGuestTenders({});
                              setSplitOpen(true);
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                          >
                            Split
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setCart(ord.items.map((it) => ({ ...it })));
                            setChannel(ord.channel);
                            if (ord.tableId) setSelectedTableId(ord.tableId);
                            if (ord.customerId) setSelectedCustomerId(ord.customerId);
                            setBillDiscountPaisa(ord.discountPaisa || 0); setBillDiscountPercentBps(ord.discountPercentBps || 0);
                            // Keep the parked order linked: Park/Fire/Pay
                            // updates this same order, no duplicate copy.
                            setActiveHeldOrder(ord);
                            setActiveSubPanel('TILL');
                            showToast('ok', `Editing ${ord.orderNumber} — Save Bill isi bill ko update karega, naya order nahi banega`);
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                        >
                          Edit in Till
                        </button>
                        <button
                          type="button"
                          disabled={paidOfflineIds.has(ord.id) || pendingOfflineIds.has(ord.id)}
                          onClick={() => {
                            if (paidOfflineIds.has(ord.id) || pendingOfflineIds.has(ord.id)) { showToast('ok', 'Ye bill offline pay/pending hai — sync pending hai, dobara pay na karein.'); return; }
                            setCart([]);
                            setActiveHeldOrder(ord);
                            setBillDiscountPaisa(ord.discountPaisa || 0); setBillDiscountPercentBps(ord.discountPercentBps || 0);
                            setTenderLines([]);
                            setCheckoutOpen(true);
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 rounded-md cursor-pointer"
                        >
                          {paidOfflineIds.has(ord.id) ? 'Paid Offline' : pendingOfflineIds.has(ord.id) ? 'Payment Pending' : 'Recall & Pay'}
                        </button>
                          </>
                        )}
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Cash Drawer Operations</h2>
                <p className="text-sm text-slate-500">Pay-In, Petty-Cash Pay-Out, and Audited No-Sale Drawer Kicks</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCashEventsDrawerOpen(true)}
                  className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold hover:bg-slate-800 cursor-pointer"
                >
                  Open Touch Drawer Sheet
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubPanel('TILL')}
                  className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Back to Till
                </button>
              </div>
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

              <button type="button" onClick={() => setCashEventType('SAFE_DROP')} className={`w-full min-h-[44px] rounded-lg text-sm font-semibold border cursor-pointer ${cashEventType === 'SAFE_DROP' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'}`}>Safe Drop (mid-shift, to safe)</button>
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
                        // Cash Drawer Operations is the general expense form:
                        // always send an explicit non-rider reason code so a
                        // pay-out is never misread as Rider Float Issue
                        // (rider float lives in the Touch Drawer Sheet).
                        reasonCode:
                          cashEventType === 'PAY_OUT'
                            ? 'GENERAL_EXPENSE'
                            : cashEventType === 'PAY_IN'
                              ? 'FLOAT_TOPUP'
                              : 'SAFE_DROP',
                        reason: cashEventReason,
                        idempotencyKey: `ce-till-${cashEventType}-${Math.round(Number(cashEventPkr) * 100)}-${cashEventReason.trim()}-${Math.floor(Date.now() / 10000)}`,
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
                    <span>Mid-Shift X-Report (Manager Authorization Required)</span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    Cashiers cannot see expected till totals during Blind Close-Z; Manager PIN unlocks a live X-Report snapshot.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    placeholder="Manager PIN"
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
                      : 'Sign off with Head Chef PIN or Manager PIN before sealing Close-Z.'}
                  </p>
                </div>
                {!ctx.shift.hygieneChecklistDone && (
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      maxLength={6}
                      placeholder="Chef or Manager PIN"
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
                  <p className="text-xs font-semibold text-slate-500">Step 1 — Blind PKR Denomination Grid · Step 2 — Variance & Pre-Close Checks</p>
                  <h2 className="text-xl font-bold text-slate-900">Day Close (Z) &amp; Denomination Count</h2>
                  <p className="text-sm text-slate-500">
                    Shift #{ctx.shift.shiftNumber} · Sales, cash in/out and expected cash balance are detailed below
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

              {closeZBlockers.length > 0 && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-red-900 font-bold text-sm">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Pre-Close Checks Blocked Shift Seal ({closeZBlockers.length})</span>
                  </div>
                  <div className="space-y-2">
                    {closeZBlockers.map((blocker, idx) => (
                      <div
                        key={`${blocker.code}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 bg-white border border-red-200 rounded-lg px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-red-800 font-mono-tabular">
                            {blocker.code} · {blocker.moduleId}
                          </p>
                          <p className="text-xs text-slate-700 mt-0.5">{blocker.message}</p>
                        </div>
                        {blocker.actionTarget === 'DELIVERY' && onNavigatePosRoute && (
                          <button
                            type="button"
                            onClick={() => onNavigatePosRoute('DELIVERY')}
                            className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Settle Rider Float →
                          </button>
                        )}
                        {blocker.actionTarget === 'HELD' && (
                          <button
                            type="button"
                            onClick={() => setActiveSubPanel('HELD')}
                            className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Resolve Open Orders →
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!blindRevealed && (
                <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 text-sm space-y-2">
                  <p className="font-bold text-amber-900">Blind count — expected cash is hidden until you finish counting.</p>
                  <p className="text-amber-800 text-xs">Count the drawer first. A manager/owner may reveal the session summary after the count; the reveal is shown on this terminal only and X-Report remains PIN-gated.</p>
                  <button type="button" onClick={() => setBlindRevealed(true)} className="h-9 px-3 bg-slate-900 text-white rounded-lg text-xs font-bold cursor-pointer">I have counted — reveal summary</button>
                </div>
              )}
              {blindRevealed && (() => {
                const shift = ctx.shift!;
                const paid = ctx.orders.filter((o) => o.shiftId === shift.id && o.status === 'PAID');
                const totalSale = paid.reduce((sum, o) => sum + (o.totalPaisa || 0), 0);
                const cashSale = paid.reduce((sum, o) => sum + o.tenders.filter((t) => t.method === 'CASH').reduce((a, t) => a + Math.max(0, t.amountPaisa - (o.changeDuePaisa || 0)), 0), 0);
                const digitalSale = paid.reduce((sum, o) => sum + o.tenders.filter((t) => t.method !== 'CASH' && t.method !== 'UDHAAR' && t.method !== 'CORPORATE_KHATA').reduce((a, t) => a + t.amountPaisa, 0), 0);
                const cashIn = shift.cashEvents.filter((e) => e.type === 'PAY_IN').reduce((a, e) => a + e.amountPaisa, 0);
                const cashOut = shift.cashEvents.filter((e) => e.type !== 'PAY_IN' && e.type !== 'NO_SALE').reduce((a, e) => a + e.amountPaisa, 0);
                const expected = shift.openingFloatPaisa + cashSale + cashIn - cashOut;
                const rows: Array<[string, number]> = [['Opening Float', shift.openingFloatPaisa], [`Total Sale (${paid.length} bills)`, totalSale], ['Cash Sale', cashSale], ['Digital / Card Sale', digitalSale], ['Cash In', cashIn], ['Cash Out', -cashOut], ['Expected Cash in Till', expected]];
                return (
                  <div className="border border-slate-200 rounded-xl p-4 space-y-1.5 text-sm">
                    <h3 className="font-bold text-slate-900 pb-2 border-b border-slate-100">Day Close Detail — Session Summary</h3>
                    {rows.map(([label, val]) => (
                      <div key={label} className={`flex justify-between ${label.startsWith('Expected') ? 'font-bold text-base pt-2 border-t border-slate-100' : ''}`}><span className="text-slate-600">{label}</span><span className="font-mono-tabular font-semibold">{formatPKR(val)}</span></div>
                    ))}
                    {shift.cashEvents.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 space-y-1">
                        <p className="text-xs font-bold text-slate-700">Cash In / Out Detail</p>
                        {shift.cashEvents.map((e) => (
                          <div key={e.id} className="flex justify-between text-xs"><span className="text-slate-600">{e.type === 'PAY_IN' ? 'IN' : 'OUT'} · {e.reason} · {e.createdBy}</span><span className="font-mono-tabular">{formatPKR(e.amountPaisa)}</span></div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {DENOMINATIONS.map((d) => {
                  const count = denomCounts[d.valuePaisa] || 0;
                  return (
                    <div key={d.valuePaisa} className="flex items-center justify-between p-3 border border-slate-200 rounded-lg">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{d.label}</p>
                        <p className="text-xs text-slate-500 font-mono-tabular">{formatPKR(count * d.valuePaisa)}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setDenomCounts((p) => ({ ...p, [d.valuePaisa]: Math.max(0, (p[d.valuePaisa] || 0) - 1) }))}
                          className="w-12 h-12 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <input
                          type="number"
                          value={count}
                          onChange={(e) => setDenomCounts((p) => ({ ...p, [d.valuePaisa]: Math.max(0, Number(e.target.value)) }))}
                          className="w-16 h-12 text-center border border-slate-200 rounded-lg font-mono-tabular text-sm font-bold"
                        />
                        <button
                          type="button"
                          onClick={() => setDenomCounts((p) => ({ ...p, [d.valuePaisa]: (p[d.valuePaisa] || 0) + 1 }))}
                          className="w-12 h-12 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                <div>
                  <span className="text-sm font-medium text-slate-700 block">Total Physical Cash Counted</span>
                  <span className="text-xs text-slate-500">Expected balance reveals only after sealing</span>
                </div>
                <span className="text-2xl font-bold text-slate-900 font-mono-tabular">
                  {formatPKR(DENOMINATIONS.reduce((s, d) => s + (denomCounts[d.valuePaisa] || 0) * d.valuePaisa, 0))}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block border border-slate-200 rounded-lg p-3">
                  <span className="text-xs font-semibold text-slate-700 block mb-1">Cash retained in till (next opening float) PKR</span>
                  <input type="number" min={0} placeholder={String(Math.round((ctx.shift.openingFloatPaisa || 0) / 100))} value={handoverDestination === 'COUNTER' ? String(Math.round(DENOMINATIONS.reduce((sum, d) => sum + (denomCounts[d.valuePaisa] || 0) * d.valuePaisa, 0) / 100)) : retainedFloatPkr} disabled={handoverDestination === 'COUNTER'} onChange={(e) => setRetainedFloatPkr(e.target.value)} className="w-full h-11 px-3 border border-slate-300 rounded-lg font-mono-tabular disabled:bg-slate-100" />
                </label>
                <div className="border border-emerald-200 bg-emerald-50 rounded-lg p-3">
                  <span className="text-xs font-semibold text-emerald-800 block mb-1">Cash Handover Amount</span>
                  <span className="text-xl font-bold font-mono-tabular">{formatPKR(handoverDestination === 'COUNTER' ? 0 : Math.max(0, DENOMINATIONS.reduce((sum, d) => sum + (denomCounts[d.valuePaisa] || 0) * d.valuePaisa, 0) - (retainedFloatPkr.trim() === '' ? (ctx.shift.openingFloatPaisa || 0) : Math.max(0, Math.round(Number(retainedFloatPkr) * 100)))))}</span>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                <p className="text-sm font-bold text-slate-900">Cash Handover Destination</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {([['OWNER','Owner'],['BANK','Bank Account'],['SAFE','Safe'],['COUNTER','Retain in Counter']] as const).map(([val,label]) => (
                    <button key={val} type="button" onClick={() => { setHandoverDestination(val); setHandoverEntityId(''); void loadHandoverCatalog(); }} className={`min-h-[44px] rounded-lg border text-sm font-semibold cursor-pointer ${handoverDestination === val ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-200'}`}>{label}</button>
                  ))}
                </div>
                {handoverDestination === 'OWNER' && (
                  <label className="block">
                    <span className="text-xs font-semibold text-slate-700 block mb-1">Select Owner</span>
                    <select value={handoverEntityId} onChange={(e) => setHandoverEntityId(e.target.value)} className="w-full h-11 px-3 border border-slate-300 rounded-lg bg-white">
                      <option value="">Select owner / manager</option>
                      {handoverCatalog.owners.map((o) => <option key={o.id} value={o.id}>{o.name} — {o.designation || o.role}</option>)}
                    </select>
                    <span className="text-xs text-slate-500 block mt-1">Owners and managers are maintained in Human Resources. Add a new owner there and the name will appear here. The amount posts to that owner&apos;s drawings ledger.</span>
                  </label>
                )}
                {handoverDestination === 'BANK' && (
                  <div className="space-y-2">
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-700 block mb-1">Select Bank Account</span>
                      <select value={handoverEntityId} onChange={(e) => setHandoverEntityId(e.target.value)} className="w-full h-11 px-3 border border-slate-300 rounded-lg bg-white">
                        <option value="">Select bank account</option>
                        {handoverCatalog.bankAccounts.map((b) => <option key={b.id} value={b.id}>{b.bankName} ****{b.accountLast4} — {b.accountTitle}</option>)}
                      </select>
                    </label>
                    {handoverCatalog.bankAccounts.length === 0 && <p className="text-xs text-amber-700">No bank account is registered yet. Add the bank account below or under Finance, Bank Accounts. The deposit posts to that bank account&apos;s ledger.</p>}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <select value={newBank.bankName} onChange={(e) => setNewBank({ ...newBank, bankName: e.target.value })} className="h-10 px-3 border border-slate-300 rounded-lg text-sm bg-white"><option value="">Select bank / wallet</option>{[...new Set(PAKISTAN_BANK_CATALOG.map((b) => b.group))].map((group) => (<optgroup key={group} label={group}>{PAKISTAN_BANK_CATALOG.filter((b) => b.group === group).map((b) => (<option key={b.name} value={b.name}>{b.name}</option>))}</optgroup>))}</select>
                      <input value={newBank.accountTitle} onChange={(e) => setNewBank({ ...newBank, accountTitle: e.target.value })} placeholder="Account title" className="h-10 px-3 border border-slate-300 rounded-lg text-sm" />
                      <input value={newBank.accountLast4} onChange={(e) => setNewBank({ ...newBank, accountLast4: e.target.value.replace(/\D/g, '').slice(0, 4) })} placeholder="Last 4 digits" className="h-10 px-3 border border-slate-300 rounded-lg text-sm" />
                      <button type="button" className="h-10 rounded-lg bg-slate-900 text-white text-sm font-semibold cursor-pointer" onClick={async () => {
                        const res = await fetch('/api/v1/production-readiness/bank-accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(newBank) });
                        const data = await res.json().catch(() => null);
                        if (!res.ok) { showToast('err', data?.error || 'Bank account could not be added.'); return; }
                        setNewBank({ bankName: '', accountTitle: '', accountLast4: '' });
                        await loadHandoverCatalog();
                        if (data.account?.id) setHandoverEntityId(data.account.id);
                        showToast('ok', 'Bank account added');
                      }}>Add Bank Account</button>
                    </div>
                  </div>
                )}
                {handoverDestination === 'SAFE' && (
                  <div className="space-y-2">
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-700 block mb-1">Select Safe</span>
                      <select value={handoverEntityId} onChange={(e) => setHandoverEntityId(e.target.value)} className="w-full h-11 px-3 border border-slate-300 rounded-lg bg-white">
                        <option value="">Select safe</option>
                        {handoverCatalog.safes.map((s) => <option key={s.id} value={s.id}>{s.name}{s.branchName ? ` — ${s.branchName}` : ''}</option>)}
                      </select>
                    </label>
                    {handoverCatalog.safes.length === 0 && <p className="text-xs text-amber-700">No safe is registered yet. Add the safe below. The amount posts to that safe&apos;s ledger.</p>}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input value={newSafeName} onChange={(e) => setNewSafeName(e.target.value)} placeholder="Safe name, for example Main Safe" className="h-10 px-3 border border-slate-300 rounded-lg text-sm" />
                      <button type="button" className="h-10 rounded-lg bg-slate-900 text-white text-sm font-semibold cursor-pointer" onClick={async () => {
                        const res = await fetch('/api/v1/production-readiness/safes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ name: newSafeName, branchName: ctx.branchName }) });
                        const data = await res.json().catch(() => null);
                        if (!res.ok) { showToast('err', data?.error || 'Safe could not be added.'); return; }
                        setNewSafeName('');
                        await loadHandoverCatalog();
                        if (data.safe?.id) setHandoverEntityId(data.safe.id);
                        showToast('ok', 'Safe added');
                      }}>Add Safe</button>
                    </div>
                  </div>
                )}
                {handoverDestination === 'COUNTER' && (
                  <p className="text-xs text-slate-600">All counted cash remains in the counter till and becomes the next opening float. No handover journal is posted.</p>
                )}
                <p className="text-xs text-slate-500">A balanced journal is posted for every handover: debit the selected owner, bank account or safe ledger, and credit Cash in Till. Cash retained in the till becomes the next opening float.</p>
              </div>

              <div>
                <p className="text-xs font-medium text-slate-600 mb-2">Step 2: Structured Variance Reason (Required if variance exists)</p>
                <div className="flex flex-wrap gap-2">
                  {[
                    'Exact Match / No Variance',
                    'Mandi Petty Cash Unlogged',
                    'Change Error',
                    'Rider Float Pending',
                    'Shortage — Manager Review',
                  ].map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setVarianceReason(reason)}
                      className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-medium border cursor-pointer ${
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

              {(() => { const open = ctx.orders.filter((o) => o.status === 'HELD' || o.status === 'FIRED'); return open.length ? (
                <div className="border border-red-200 bg-red-50 rounded-xl p-4 text-sm space-y-2">
                  <p className="font-bold text-red-900">Open-order gate — {open.length} unpaid order(s): {open.slice(0, 8).map((o) => o.orderNumber).join(', ')}</p>
                  <p className="text-xs text-red-800">Settle or clear these before sealing. Manager override requires a reason (and manager PIN if you are not manager/owner); the override is recorded on the Z report.</p>
                  <input value={openOverrideReason} onChange={(e) => setOpenOverrideReason(e.target.value)} placeholder="Manager override reason" className="w-full h-10 px-3 border border-red-200 rounded-lg text-sm bg-white" />
                  <input type="password" value={closeManagerPin} onChange={(e) => setCloseManagerPin(e.target.value)} placeholder="Manager PIN (if required)" className="w-full h-10 px-3 border border-red-200 rounded-lg text-sm bg-white" />
                </div>) : null; })()}
              <ShiftReconciliationAndDayPanel shiftId={ctx.shift.id} onNotify={(tone, msg) => showToast(tone, msg)} />
              <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={countOutSign} onChange={(e) => setCountOutSign(e.target.checked)} /> Count-out sign-off — I counted the closing cash{ctx.shift.drawerName ? ` (${ctx.shift.drawerName})` : ''} and hand over as selected above.</label>
              <button
                type="button"
                onClick={() => void handleCloseZ()}
                className="w-full min-h-[52px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Seal Shift #{ctx.shift.shiftNumber} &amp; Post Balanced Z-Journal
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
            {/* Search & Single-Line Command Toolbar */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[230px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  id="till-barcode-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleBarcodeOrSearchKey}
                  placeholder="Search menu, Urdu name, or scan barcode... ( / )"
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
                    title="Open Camera, USB HID & Gift Card Scanner"
                    className="h-7 px-2 rounded-md bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 border border-slate-200 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Scan</span>
                  </button>
                </div>
              </div>

              {/* Grid Density Switcher */}
              <div className="flex items-center p-0.5 bg-slate-200/70 rounded-lg border border-slate-200 shrink-0">
                <button
                  type="button"
                  onClick={() => setCatalogDensity('cards')}
                  title="Visual Photo Cards"
                  className={`h-9 px-2.5 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    catalogDensity === 'cards' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogDensity('compact')}
                  title="Compact Fast-Tap Grid"
                  className={`h-9 px-2.5 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    catalogDensity === 'compact' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Fast</span>
                </button>
              </div>

              {darkKitchenActive && (
                <div className="h-11 px-2.5 rounded-lg border border-slate-200 bg-white flex items-center gap-1.5 shrink-0">
                  <Store className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <select
                    aria-label="Order Virtual Brand"
                    value={activeVirtualBrand}
                    onChange={(e) => setActiveVirtualBrand(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer pr-1"
                  >
                    <option value="REKTRS_MAIN">Rektrs Main</option>
                    <option value="NASHTA_EXPRESS">Nashta Express</option>
                    <option value="BIRYANI_HUB">Biryani Hub</option>
                  </select>
                </div>
              )}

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
                    className={`h-11 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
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
                    className="h-11 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Pole Display</span>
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
                  className="h-11 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Last Receipt</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (!document.fullscreenElement) {
                    void document.documentElement.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
                  } else {
                    void document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
                  }
                }}
                title={isFullscreen ? 'Exit Fullscreen' : 'POS Fullscreen'}
                className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span className="hidden md:inline">{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
              </button>

              <button
                type="button"
                onClick={() => setCashEventsDrawerOpen(true)}
                title="Pay-In, Pay-Out, or Audited No-Sale Drawer Kick"
                className="h-11 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Banknote className="w-3.5 h-3.5 text-slate-600" />
                <span className="hidden xl:inline">Cash Events</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setKhataCollectCustomerId(selectedCustomerId || ctx.customers.find((c) => c.currentDuePaisa > 0)?.id || ctx.customers[0]?.id || '');
                  setKhataCollectOpen(true);
                }}
                title="Collect Standalone Udhaar / Khata Due"
                className="h-11 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Wallet className="w-3.5 h-3.5 text-amber-600" />
                <span className="hidden xl:inline">Collect Khata</span>
              </button>

              <button
                type="button"
                onClick={() => setZPreviewOpen(true)}
                className="h-11 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <FileText className="w-3.5 h-3.5 text-emerald-400" />
                <span>Z-Report</span>
              </button>

              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setShortcutsOpen((v) => !v)}
                  title="Cashier Keyboard Shortcuts"
                  className="h-11 w-11 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
                >
                  <Keyboard className="w-4 h-4" />
                </button>
                {shortcutsOpen && (
                  <div className="absolute right-0 mt-1.5 w-64 bg-white border border-slate-200 rounded-xl shadow-lg p-3.5 z-30 space-y-2">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <span className="text-xs font-bold text-slate-900">Till Hotkeys</span>
                      <button
                        type="button"
                        onClick={() => setShortcutsOpen(false)}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1.5 text-xs">
                      {[
                        ['/', 'Focus search / barcode'],
                        ['F2', 'Park / Hold active ticket'],
                        ['F4', 'Fire ticket to Kitchen KDS'],
                        ['F8', 'Open Multi-Tender Checkout'],
                        ['Esc', 'Close active modal / drawer'],
                      ].map(([k, desc]) => (
                        <div key={k} className="flex items-center justify-between text-slate-600">
                          <span>{desc}</span>
                          <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[11px] font-mono-tabular font-bold text-slate-800">
                            {k}
                          </kbd>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Quick Keys Strip */}
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 whitespace-nowrap shrink-0">
                Quick Keys
              </span>
              {ctx.catalog
                .filter((c) => c.isQuickKey && !c.soldOut86)
                .map((qk) => (
                  <button
                    key={qk.id}
                    type="button"
                    onClick={() => addDirectOrOpenDrawer(qk)}
                    className="h-9 px-3 bg-white hover:bg-emerald-50 hover:border-emerald-400 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    {qk.name} · <span className="font-mono-tabular text-emerald-700">{formatPKR(getEffectivePrice(qk))}</span>
                  </button>
                ))}
            </div>

            {/* Lightspeed Top-Accented Category Tabs + Station Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5">
                {['All','Popular',...sectionTabNames(ctx.catalog, ctx.menuSections, { onlyWithItems: true })].map((cat) => {
                  if (cat === 'Deals' && !combosActive) return null;
                  const count = categoryCounts[cat] || 0;
                  const accentTop = CATEGORY_TOP_ACCENT[cat] || 'border-t-slate-700';
                  const isSel = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1.5 rounded-lg border border-t-[3px] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-all flex items-center gap-1.5 ${accentTop} ${
                        isSel
                          ? 'bg-white border-slate-300 text-slate-900 shadow-xs'
                          : 'bg-slate-100/80 border-slate-200/80 text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      {cat === 'Popular' && <Flame className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                      <span>{cat}</span>
                      <span className="text-[11px] font-mono-tabular text-slate-400">{count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1 overflow-x-auto max-w-full">
                {(['All', 'Grill', 'BBQ', 'Fryer', 'Karahi', 'Tandoor', 'Chinese', 'Rice & Biryani', 'Fast Food', 'Continental', 'Soup', 'Salad & Raita', 'Drinks', 'Dessert', 'Tea & Juice'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStationFilter(st)}
                    className={`h-8 px-2.5 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      stationFilter === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {st === 'All' ? 'All Stations' : st}
                  </button>
                ))}
              </div>
            </div>

            {/* Menu Grid — Visual Cards or Compact Fast Grid */}
            <div
              className={`flex-1 overflow-y-auto content-start pr-1 pb-2 ${
                catalogDensity === 'compact'
                  ? 'grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5'
                  : 'grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5'
              }`}
            >
              {filteredCatalog.length === 0 ? (
                <div className="col-span-full py-12 bg-white border border-slate-200 rounded-xl text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-700">No menu items match this filter</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategory('All');
                      setStationFilter('All');
                    }}
                    className="px-3.5 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                filteredCatalog.map((item) => {
                  const effPrice = getEffectivePrice(item);
                  const discounted = effPrice < item.pricePaisa;
                  const inCartQty = cart
                    .filter((c) => c.itemId === item.id)
                    .reduce((sum, c) => sum + c.qty, 0);

                  if (catalogDensity === 'compact') {
                    return (
                      <div
                        key={item.id}
                        className={`relative bg-white border rounded-xl p-3 flex flex-col justify-between gap-2 transition-colors min-h-[104px] ${
                          item.soldOut86
                            ? 'border-slate-200 opacity-55 grayscale'
                            : inCartQty > 0
                            ? 'border-emerald-500 ring-1 ring-emerald-500/20'
                            : 'border-slate-200 hover:border-emerald-500'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={item.soldOut86}
                          onClick={() => addDirectOrOpenDrawer(item)}
                          className="text-left flex-1 cursor-pointer disabled:cursor-not-allowed space-y-1"
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">{item.name}</p>
                            {inCartQty > 0 && (
                              <span className="min-w-[22px] h-[22px] px-1 rounded-md bg-emerald-600 text-white text-[11px] font-bold font-mono-tabular flex items-center justify-center shrink-0">
                                {inCartQty}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400 truncate">
                            {item.station} · {item.prepMinutes}m
                            {item.isCombo ? ' · Combo' : ''}
                            {item.allergens && item.allergens.length > 0 ? ` · ${item.allergens.join(', ')}` : ''}
                          </p>
                        </button>
                        <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100">
                          <div className="flex items-baseline gap-1">
                            <span className="text-xs font-bold text-emerald-700 font-mono-tabular">
                              {formatPKR(effPrice)}
                            </span>
                            {discounted && (
                              <span className="text-[10px] text-slate-400 line-through font-mono-tabular">
                                {formatPKR(item.pricePaisa)}
                              </span>
                            )}
                          </div>
                          {item.soldOut86 ? (
                            <span className="text-[10px] font-bold text-red-600">86 OUT</span>
                          ) : inCartQty > 0 ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => adjustCatalogItemQty(item, -1)}
                                className="w-7 h-7 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => adjustCatalogItemQty(item, 1)}
                                className="w-7 h-7 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] font-medium text-slate-400">
                              {item.modifierGroups.length > 0 ? 'Options' : '+ Add'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={item.id}
                      className={`group relative bg-white border rounded-xl overflow-hidden flex flex-col transition-all duration-150 h-full min-h-[236px] ${
                        item.soldOut86
                          ? 'border-slate-200 opacity-55 grayscale'
                          : inCartQty > 0
                          ? 'border-emerald-500 ring-1 ring-emerald-500/25 shadow-sm'
                          : 'border-slate-200/90 hover:border-emerald-500 hover:shadow-sm'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={item.soldOut86}
                        onClick={() => addDirectOrOpenDrawer(item)}
                        className="text-left flex-1 flex flex-col cursor-pointer disabled:cursor-not-allowed"
                      >
                        {item.imageUrl ? (
                          <div className="h-24 w-full shrink-0 bg-slate-100 overflow-hidden relative">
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
                          <div className="h-24 w-full shrink-0 bg-slate-50 border-b border-slate-100 p-3 flex flex-col justify-between relative">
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

                        <div className="p-3 pb-2 flex-1 flex flex-col justify-between gap-1">
                          <div>
                            <div className="flex items-start justify-between gap-1.5">
                              <p className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                                {item.name}
                              </p>
                              {item.imageUrl && item.urduName && (
                                <span className="font-urdu text-xs text-slate-500 shrink-0 leading-none pt-0.5">
                                  {item.urduName}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                              {item.station} · {item.prepMinutes}m
                              {item.allergens && item.allergens.length > 0 ? ` · Allergens: ${item.allergens.join(', ')}` : ''}
                            </p>
                          </div>
                        </div>
                      </button>

                      <div className="px-3 py-2.5 shrink-0 border-t border-slate-100 flex items-center justify-between gap-2">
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
                        {inCartQty > 0 && !item.soldOut86 ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => adjustCatalogItemQty(item, -1)}
                              className="w-7 h-7 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                              title="Decrease quantity"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => adjustCatalogItemQty(item, 1)}
                              className="w-7 h-7 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center cursor-pointer"
                              title="Add one more"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-400">
                            {item.modifierGroups.length > 0 ? 'Customize' : '1-Tap'}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Cart / Order Panel */}
          <div className="w-full lg:w-[460px] xl:w-[500px] bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col shrink-0">
            {/* Channel & Table / Customer Header */}
            <div className="p-4 border-b border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <h3 className="text-sm font-bold text-slate-900">Active Ticket</h3>
                  {taxConfigured && (<span
                    title="Active Tax Regime configured in Enterprise Business Profile"
                    className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${
                      isWithoutTaxBusiness
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : ctx.enterpriseProfile?.taxMode === 'VAT_FLAT'
                          ? 'bg-indigo-100 text-indigo-800 border border-indigo-200'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                    }`}
                  >
                    {ctx.enterpriseProfile?.taxMode === 'VAT_FLAT' ? `VAT FLAT${cashTaxRateLabel ? ` ${cashTaxRateLabel}` : ''}` : `${ctx.taxConfig?.taxAuthority || 'Tax'} ${cashTaxRateLabel}/${digitalTaxRateLabel}`}
                  </span>)}
                  <span className="text-xs text-slate-500 font-mono-tabular truncate">
                    {cart.reduce((s, c) => s + c.qty, 0)} items · Shift #{ctx.shift.shiftNumber}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {heldOrFiredOrders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveSubPanel('HELD')}
                      className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Recall ({heldOrFiredOrders.length})
                    </button>
                  )}
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCart([]);
                        setActiveHeldOrder(null);
                        setBillDiscountPaisa(0); setBillDiscountPercentBps(0);
                        setEditingLineId(null);
                      }}
                      className="text-xs font-semibold text-slate-400 hover:text-red-600 cursor-pointer transition-colors"
                    >
                      Clear
                    </button>
                  )}
                </div>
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
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedTableId(nextId);
                      const tbl = ctx.tables.find((t) => t.id === nextId);
                      if (tbl?.guestsCount) setGuestsCount(tbl.guestsCount);
                      // Table select = us table ka open bill POS mein load.
                      // Edit hamesha usi bill par, duplicate naya order kabhi nahi.
                      const openBill =
                        (tbl?.activeOrderId
                          ? ctx.orders.find((o) => o.id === tbl.activeOrderId && (o.status === 'HELD' || o.status === 'FIRED'))
                          : undefined) ||
                        ctx.orders.find((o) => o.tableId === nextId && (o.status === 'HELD' || o.status === 'FIRED'));
                      if (openBill) {
                        setCart(openBill.items.map((it) => ({ ...it })));
                        setChannel(openBill.channel);
                        setBillDiscountPaisa(openBill.discountPaisa || 0); setBillDiscountPercentBps(openBill.discountPercentBps || 0);
                        setActiveHeldOrder(openBill);
                        showToast('ok', `${tbl?.name || 'Table'} ka bill ${openBill.orderNumber} load ho gaya — edit isi bill par hoga`);
                      } else if (activeHeldOrder) {
                        setCart([]);
                        setActiveHeldOrder(null);
                        setBillDiscountPaisa(0); setBillDiscountPercentBps(0);
                      }
                    }}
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
                  <div className="space-y-1.5">
                    <select
                      value={deliveryZone.label}
                      onChange={(e) => {
                        const found = tenantZones.find((z) => z.label === e.target.value)
                          || tillAddrResults
                            .map((r) => ({ label: `${r.label} · ${r.roadDistanceKm} km`, feePaisa: r.deliveryFeePaisa }))
                            .find((z) => z.label === e.target.value);
                        if (found) setDeliveryZone(found);
                      }}
                      className="w-full h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800"
                    >
                      {tenantZones.length === 0 && tillAddrResults.length === 0 && (
                        <option value="">No delivery zones configured — fee Rs 0</option>
                      )}
                      {tenantZones.map((z) => (
                        <option key={z.label} value={z.label}>
                          {z.label} ({z.feePaisa === 0 ? 'Free' : formatPKR(z.feePaisa)})
                        </option>
                      ))}
                      {tillAddrResults.map((r) => {
                        const lbl = `${r.label} · ${r.roadDistanceKm} km`;
                        return (
                          <option key={lbl} value={lbl}>
                            {r.label} ({r.roadDistanceKm} km · {formatPKR(r.deliveryFeePaisa)})
                          </option>
                        );
                      })}
                    </select>
                    {tenantZones.length === 0 && (
                      <p className="text-[11px] text-amber-700">
                        No delivery zones configured for this branch yet — delivery fee is Rs 0. Add routes in Delivery & Riders → Delivery Routes / Zones.
                      </p>
                    )}
                    <select
                      value={selectedRiderMode}
                      onChange={(e) => setSelectedRiderMode(e.target.value)}
                      className="w-full h-9 px-2.5 bg-indigo-50/70 border border-indigo-200 rounded-lg text-xs font-semibold text-indigo-900"
                      title="Delivery Rider Dispatch Mode"
                    >
                      <option value="AUTO">⚡ Auto-Assign Best Available Rider</option>
                      <option value="MANUAL">Assign Rider Later (Dispatch Queue)</option>
                      {ctx.riders
                        .filter((r) => r.status !== 'OFF_DUTY')
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            🛵 {r.name} ({r.status === 'AVAILABLE' ? 'Available' : `On Delivery · ${r.assignedOrderIds.length}`})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div className={`flex items-center gap-1.5 ${channel === 'TAKEAWAY' ? 'col-span-2' : ''}`}>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="flex-1 min-w-0 h-10 px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700"
                  >
                    <option value="">Walk-In / Loyalty Guest...</option>
                    {ctx.customers
                      .filter(
                        (c) =>
                          !customerPhoneQuery.trim() ||
                          c.phone.includes(customerPhoneQuery.trim()) ||
                          c.name.toLowerCase().includes(customerPhoneQuery.trim().toLowerCase())
                      )
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.phone}) · Bal {formatPKR(c.loyaltyCashbackPaisa)}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setQuickGuestOpen(true)}
                    title="Quick Add Loyalty / Khata Guest"
                    className="h-10 w-9 shrink-0 rounded-lg border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-300 text-slate-700 flex items-center justify-center cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* CORE-05 Live Customer Khata Credit Headroom Indicator */}
              {activeCheckoutCustomer && (
                (() => {
                  const availableKhata = Math.max(
                    0,
                    activeCheckoutCustomer.creditLimitPaisa - activeCheckoutCustomer.currentDuePaisa
                  );
                  const tight = availableKhata < checkoutTotalPaisa;
                  return (
                    <div
                      className={`px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 text-xs ${
                        tight
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold truncate">
                          Available Khata:{' '}
                          <span className="font-mono-tabular font-bold text-slate-900">
                            {formatPKR(availableKhata)}
                          </span>{' '}
                          / <span className="font-mono-tabular">{formatPKR(activeCheckoutCustomer.creditLimitPaisa)}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {activeCheckoutCustomer.currentDuePaisa > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setKhataCollectCustomerId(activeCheckoutCustomer.id);
                              setKhataCollectOpen(true);
                            }}
                            className="px-2 py-1 rounded bg-white border border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 text-[10px] font-semibold text-emerald-800 cursor-pointer"
                          >
                            Collect Due
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setKhataLedgerCustomerId(activeCheckoutCustomer.id)}
                          className="px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <BookOpen className="w-3 h-3" />
                          <span>Ledger</span>
                        </button>
                      </div>
                    </div>
                  );
                })()
              )}

              {/* Customer Phone Lookup & Order Note Strip */}
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customerPhoneQuery}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomerPhoneQuery(val);
                    if (val.trim().length >= 4) {
                      const match = ctx.customers.find(
                        (c) => c.phone.replace(/\D/g, '').includes(val.replace(/\D/g, ''))
                      );
                      if (match) setSelectedCustomerId(match.id);
                    }
                  }}
                  placeholder="Guest phone lookup (0300...)"
                  className="flex-1 h-8 px-2.5 bg-slate-50 border border-slate-200 rounded-md text-[11px] font-mono-tabular text-slate-700"
                />
                <button
                  type="button"
                  onClick={() => setOrderNoteOpen((v) => !v)}
                  className={`h-8 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                    orderNote.trim() || orderNoteOpen
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <StickyNote className="w-3 h-3" />
                  <span>{orderNote.trim() ? 'Note ✓' : 'Order Note'}</span>
                </button>
              </div>

              {orderNoteOpen && (
                <input
                  type="text"
                  value={orderNote}
                  onChange={(e) => setOrderNote(e.target.value)}
                  placeholder="Check-level kitchen / VIP note (e.g. Nut allergy, Birthday table)..."
                  className="w-full h-8 px-2.5 bg-amber-50/50 border border-amber-200 rounded-md text-xs text-slate-800"
                />
              )}

              {/* Phase 5: Phone-Locked Single-Use Dynamic Coupon Strip (REK-XXXX-XXXX) */}
              <div className="flex items-center gap-1.5">
                {appliedCoupon ? (
                  <div className="flex-1 h-8 px-2.5 rounded-md bg-emerald-50 border border-emerald-200 flex items-center justify-between text-[11px]">
                    <span className="font-mono font-bold text-emerald-900">
                      {appliedCoupon.code} (−{formatPKR(appliedCoupon.discountPaisa)})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedCoupon(null);
                        setCouponInput('');
                      }}
                      className="text-emerald-700 hover:text-rose-700 font-bold cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="Dynamic coupon (REK-XXXX-XXXX)"
                      className="flex-1 h-8 px-2.5 bg-slate-50 border border-slate-200 rounded-md text-[11px] font-mono uppercase text-slate-700"
                    />
                    <button
                      type="button"
                      disabled={couponBusy || !couponInput.trim() || activeCartItems.length === 0}
                      onClick={async () => {
                        setCouponBusy(true);
                        try {
                          const res = await fetch('/api/v1/coupons/validate', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              code: couponInput.trim(),
                              customerPhone: customerPhoneQuery.trim() || activeCheckoutCustomer?.phone || '',
                              subtotalPaisa: cartSubtotalPaisa,
                              existingDiscountPaisa: billDiscountPaisa,
                            }),
                          });
                          const data = await res.json();
                          if (!res.ok || !data.valid) {
                            showToast('err', data.message || data.error || 'Coupon invalid');
                            return;
                          }
                          setAppliedCoupon({ code: data.coupon.code, discountPaisa: data.discountPaisa });
                          showToast('ok', `Coupon ${data.coupon.code} applied (−${formatPKR(data.discountPaisa)})`);
                        } finally {
                          setCouponBusy(false);
                        }
                      }}
                      className="h-8 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-[11px] font-semibold text-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {couponBusy ? '...' : 'Apply Code'}
                    </button>
                  </>
                )}
              </div>

              {/* Toast Dine-In Hospitality Controls: Seat, Guest Covers, Pre-Bill & Transfer/Merge */}
              {channel === 'DINE_IN' && tablesActive && (() => {
                const activeTableObj = ctx.tables.find((t) => t.id === selectedTableId);
                const activeTableOrder = activeTableObj?.activeOrderId
                  ? ctx.orders.find((o) => o.id === activeTableObj.activeOrderId && (o.status === 'HELD' || o.status === 'FIRED'))
                  : undefined;
                return (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-slate-400" />
                        <span className="text-[11px] font-semibold text-slate-500">Guests</span>
                        <button
                          type="button"
                          onClick={async () => {
                            const next = Math.max(1, guestsCount - 1);
                            setGuestsCount(next);
                            if (activeTableObj) {
                              await fetch(`/api/v1/floor/tables/${activeTableObj.id}/guests`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ guestsCount: next }),
                              }).catch(() => {});
                            }
                          }}
                          className="w-6 h-6 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold cursor-pointer"
                        >
                          -
                        </button>
                        <span className="w-5 text-center text-xs font-bold font-mono-tabular text-slate-900">
                          {guestsCount}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            const next = Math.min(40, guestsCount + 1);
                            setGuestsCount(next);
                            if (activeTableObj) {
                              await fetch(`/api/v1/floor/tables/${activeTableObj.id}/guests`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ guestsCount: next }),
                              }).catch(() => {});
                            }
                          }}
                          className="w-6 h-6 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold cursor-pointer"
                        >
                          +
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <span className="text-[10px] font-semibold text-slate-400 mr-0.5">Seat</span>
                        {[1, 2, 3, 4].map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setSeatNo(s)}
                            className={`h-6 px-2 rounded text-[11px] font-bold border cursor-pointer transition-colors ${
                              seatNo === s
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            S{s}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={cart.length === 0 && !activeTableOrder}
                        onClick={async () => {
                          const targetItems = cart.length > 0 ? cart : activeTableOrder?.items || [];
                          if (targetItems.length === 0) return;
                          const sub = targetItems.reduce((s, l) => s + Math.max(0, l.unitPricePaisa * l.qty - l.discountPaisa), 0);
                          const disc = cart.length > 0 ? billDiscountPaisa : activeTableOrder?.discountPaisa || 0;
                          const netSub = Math.max(0, sub - disc);
                          const svc = activeTableOrder && cart.length === 0
                            ? (serviceChargeWaived ? 0 : configuredSvcBps > 0 ? computeServiceChargePaisa(netSub, svcSettings, activeTableOrder.channel || channel) : activeTableOrder.serviceChargePaisa || 0)
                            : serviceChargeWaived
                              ? 0
                              : configuredSvcBps > 0
                                ? computeServiceChargePaisa(netSub, svcSettings, channel)
                                : Math.round((netSub * serviceChargePct) / 100);
                          const cTax = computeDualTax(netSub, [{ method: 'CASH', amountPaisa: netSub }], dualTaxActive, zatcaActive, effectiveTaxExempt, ctx.taxConfig).taxPaisa;
                          const dTax = computeDualTax(netSub, [{ method: 'RAAST', amountPaisa: netSub }], dualTaxActive, zatcaActive, effectiveTaxExempt, ctx.taxConfig).taxPaisa;
                          const job = await hardwareHub.printGuestPreBill({
                            branchName: ctx.branchName,
                            tableName: activeTableObj?.name || 'Counter',
                            guestsCount,
                            items: targetItems,
                            subtotalPaisa: sub,
                            discountPaisa: disc,
                            discountPercentBps: cart.length > 0 ? billDiscountPercentBps || undefined : activeTableOrder?.discountPercentBps,
                            serviceChargePaisa: svc,
                            serviceChargeBps: configuredSvcBps > 0 ? configuredSvcBps : serviceChargePct > 0 ? serviceChargePct * 100 : activeTableOrder?.serviceChargeBps,
                            cashTaxPaisa: cTax,
                            digitalTaxPaisa: dTax,
                            roundOffPaisa: roundBillTotalPaisa(netSub + cTax + svc).roundOffPaisa,
                            cashTotalPaisa: roundBillTotalPaisa(netSub + cTax + svc).totalPaisa,
                            digitalTotalPaisa: roundBillTotalPaisa(netSub + dTax + svc).totalPaisa,
                            customerName: activeCheckoutCustomer?.name,
                            dualTaxActive: dualTaxActive && !zatcaActive && !effectiveTaxExempt,
                            logoUrl: ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl || '',
                            businessName: ctx.businessProfile?.businessName || ctx.enterpriseProfile?.legalName || ctx.branchName,
                            receiptFooter: ctx.businessProfile?.receiptFooter || ctx.enterpriseProfile?.receiptFooter || '',
                          });
                          showToast('ok', `Pre-Bill Check for ${activeTableObj?.name || 'Table'}: ${job.statusMessage}`);
                        }}
                        className="flex-1 h-7 px-2 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-[11px] font-semibold text-slate-700 inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Printer className="w-3 h-3" />
                        <span>Pre-Bill Check</span>
                      </button>
                      <button
                        type="button"
                        disabled={!activeTableOrder && heldOrFiredOrders.length < 2}
                        onClick={() => {
                          setTransferMode(activeTableOrder ? 'TRANSFER' : 'MERGE');
                          setTableTransferOpen(true);
                        }}
                        className="flex-1 h-7 px-2 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 text-[11px] font-semibold text-slate-700 inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        <span>Transfer / Merge</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {channel === 'DELIVERY' && deliveryActive && (
                <div className="mt-2 flex items-center gap-1.5">
                  <input
                    type="text"
                    value={tillAddrQuery}
                    onChange={(e) => setTillAddrQuery(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter' && tillAddrQuery.trim().length >= 2) {
                        setTillAddrBusy(true);
                        try {
                          const res = await fetch(`/api/v1/open-apis/address-search?q=${encodeURIComponent(tillAddrQuery.trim())}`);
                          if (res.ok) {
                            const payload = (await res.json()) as { data?: typeof tillAddrResults };
                            const list = payload.data || [];
                            setTillAddrResults(list);
                            if (list[0] && list[0].roadDistanceKm > 0) {
                              setDeliveryZone({
                                label: `${list[0].label} · ${list[0].roadDistanceKm} km`,
                                feePaisa: list[0].deliveryFeePaisa,
                              });
                            }
                          }
                        } finally {
                          setTillAddrBusy(false);
                        }
                      }
                    }}
                    placeholder="Address fee lookup (enter customer area)..."
                    className="flex-1 h-8 px-2.5 bg-slate-50 border border-slate-200 rounded-md text-[11px] text-slate-800"
                  />
                  <button
                    type="button"
                    disabled={tillAddrBusy || tillAddrQuery.trim().length < 2}
                    onClick={async () => {
                      setTillAddrBusy(true);
                      try {
                        const res = await fetch(`/api/v1/open-apis/address-search?q=${encodeURIComponent(tillAddrQuery.trim())}`);
                        if (res.ok) {
                          const payload = (await res.json()) as { data?: typeof tillAddrResults };
                          const list = payload.data || [];
                          setTillAddrResults(list);
                          if (list[0] && list[0].roadDistanceKm > 0) {
                            setDeliveryZone({
                              label: `${list[0].label} · ${list[0].roadDistanceKm} km`,
                              feePaisa: list[0].deliveryFeePaisa,
                            });
                            showToast('ok', `Delivery fee set: ${list[0].roadDistanceKm} km (${formatPKR(list[0].deliveryFeePaisa)})`);
                          }
                        }
                      } finally {
                        setTillAddrBusy(false);
                      }
                    }}
                    className="h-8 px-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-[11px] font-semibold rounded-md cursor-pointer"
                  >
                    {tillAddrBusy ? '...' : 'Calc KM'}
                  </button>
                </div>
              )}
            </div>

            {/* Cart Items List */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {cart.length === 0 ? (
                <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center text-slate-400 px-4">
                  <Receipt className="w-8 h-8 mb-2 text-slate-300" />
                  <p className="text-sm font-medium text-slate-600">Current Ticket Empty</p>
                  <p className="text-xs text-slate-400 mt-1">
                    Tap menu items, use Quick Keys, or press <kbd className="px-1 py-0.5 bg-slate-100 border border-slate-200 rounded text-[10px] font-mono-tabular">/</kbd> to scan a barcode.
                  </p>
                </div>
              ) : (
                cart.map((line) => {
                  const isEditing = editingLineId === line.lineId;
                  const lineGross = line.unitPricePaisa * line.qty;
                  return (
                    <div key={line.lineId} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 leading-tight">
                            {line.name}
                            {line.seatNo ? (
                              <span className="ml-1.5 text-xs font-normal text-slate-500">· S{line.seatNo}</span>
                            ) : null}
                            {kdsActive && (line.courseNo || 1) > 1 ? (
                              <span className="ml-1.5 text-xs font-semibold text-amber-700">· Course {line.courseNo}</span>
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
                            {formatPKR(Math.max(0, lineGross - line.discountPaisa))}
                          </span>
                          {line.discountPaisa > 0 && (
                            <span className="text-[10px] font-mono-tabular text-emerald-700">
                              -{formatPKR(line.discountPaisa)} disc
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1 gap-1.5">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev
                                  .map((p) => (p.lineId === line.lineId ? { ...p, qty: Math.round((p.qty - (p.qty > 1 ? 1 : 0.5)) * 100) / 100 } : p))
                                  .filter((p) => p.qty > 0)
                              )
                            }
                            className="w-8 h-8 bg-white border border-slate-200 rounded-md flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input key={line.qty} type="number" inputMode="decimal" step="0.5" min="0" defaultValue={line.qty} title="Quantity — type 0.5 for half" aria-label="Quantity" onBlur={(e) => { const v = Math.round((parseFloat(e.target.value) || 0) * 100) / 100; setCart((prev) => prev.map((p) => (p.lineId === line.lineId ? { ...p, qty: v } : p)).filter((p) => p.qty > 0)); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="w-14 h-8 text-center text-sm font-semibold tabular-nums border border-slate-200 rounded-md bg-white" />
                          <button type="button" title="Half portion (0.5)" onClick={() => setCart((prev) => prev.map((p) => (p.lineId === line.lineId ? { ...p, qty: 0.5 } : p)))} className="h-8 px-2 bg-amber-50 border border-amber-300 text-amber-800 rounded-md text-xs font-bold hover:bg-amber-100 cursor-pointer">½ Half</button>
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

                        <div className="flex items-center gap-1 flex-wrap justify-end">
                          <button
                            type="button"
                            title="Repeat / Duplicate this exact line"
                            onClick={() => {
                              playBeep(860, 50);
                              setCart((prev) => [
                                ...prev,
                                {
                                  ...line,
                                  lineId: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                  qty: 1,
                                  discountPaisa: 0,
                                },
                              ]);
                            }}
                            className="px-1.5 py-1 rounded text-[10px] font-semibold border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <RotateCw className="w-2.5 h-2.5" />
                            <span>Repeat</span>
                          </button>
                          {(() => {
                            const catItem = ctx.catalog.find((c) => c.id === line.itemId);
                            if (!catItem || (catItem.modifierGroups.length === 0 && !catItem.isCombo)) return null;
                            return (
                              <button
                                type="button"
                                onClick={() => openEditLineDrawer(line)}
                                className="px-1.5 py-1 rounded text-[10px] font-semibold border border-slate-200 bg-white text-blue-700 hover:bg-blue-50 cursor-pointer"
                              >
                                Edit
                              </button>
                            );
                          })()}
                          {kdsActive && (
                            <button
                              type="button"
                              title="Cycle KDS Course (C1 Starter -> C2 Main -> C3 Dessert/Drink)"
                              onClick={() =>
                                setCart((prev) =>
                                  prev.map((p) => {
                                    if (p.lineId !== line.lineId) return p;
                                    const cur = p.courseNo || 1;
                                    const next: 1 | 2 | 3 = cur === 1 ? 2 : cur === 2 ? 3 : 1;
                                    return { ...p, courseNo: next };
                                  })
                                )
                              }
                              className={`px-2 py-1 rounded text-[10px] font-bold border cursor-pointer font-mono-tabular ${
                                (line.courseNo || 1) > 1
                                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                                  : 'bg-white border-slate-200 text-slate-600'
                              }`}
                            >
                              C{line.courseNo || 1}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingLineId(isEditing ? null : line.lineId)}
                            className={`px-2 py-1 rounded text-[10px] font-semibold border cursor-pointer ${
                              isEditing || line.note || line.discountPaisa > 0
                                ? 'bg-slate-900 border-slate-900 text-white'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {isEditing ? 'Done' : 'Note / %'}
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

                      {isEditing && (
                        <div className="pt-2 border-t border-slate-200 space-y-2">
                          <div className="flex flex-wrap gap-1">
                            {['Extra Crispy', 'Less Spicy', 'No Onion', 'Pack Separate'].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() =>
                                  setCart((prev) =>
                                    prev.map((p) =>
                                      p.lineId === line.lineId
                                        ? { ...p, note: p.note === preset ? undefined : preset }
                                        : p
                                    )
                                  )
                                }
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                                  line.note === preset
                                    ? 'bg-amber-100 border-amber-300 text-amber-900'
                                    : 'bg-white border-slate-200 text-slate-600'
                                }`}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                          <input
                            type="text"
                            value={line.note || ''}
                            onChange={(e) =>
                              setCart((prev) =>
                                prev.map((p) =>
                                  p.lineId === line.lineId ? { ...p, note: e.target.value || undefined } : p
                                )
                              )
                            }
                            placeholder="Custom kitchen instruction..."
                            className="w-full h-8 px-2.5 bg-white border border-slate-200 rounded text-xs"
                          />
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-semibold text-slate-500">Line Disc:</span>
                            <div className="flex gap-1">
                              {[
                                { label: '0%', val: 0 },
                                { label: '5%', val: Math.round(lineGross * 0.05) },
                                { label: '10%', val: Math.round(lineGross * 0.1) },
                                { label: '15%', val: Math.round(lineGross * 0.15) },
                              ].map((d) => (
                                <button
                                  key={d.label}
                                  type="button"
                                  onClick={() =>
                                    setCart((prev) =>
                                      prev.map((p) =>
                                        p.lineId === line.lineId ? { ...p, discountPaisa: d.val } : p
                                      )
                                    )
                                  }
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer font-mono-tabular ${
                                    line.discountPaisa === d.val
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-white text-slate-700 border-slate-200'
                                  }`}
                                >
                                  {d.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Totals, Dual-Tax Savings & 1-Tap Fast Cash Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50/80 space-y-3">
              {(() => {
                const cashTaxPaisa = computeDualTax(
                  netSubtotalPaisa,
                  [{ method: 'CASH', amountPaisa: netSubtotalPaisa }],
                  dualTaxActive,
                  zatcaActive,
                  effectiveTaxExempt,
                  ctx.taxConfig
                ).taxPaisa;
                const digitalTaxPaisa = computeDualTax(
                  netSubtotalPaisa,
                  [{ method: 'RAAST', amountPaisa: netSubtotalPaisa }],
                  dualTaxActive,
                  zatcaActive,
                  effectiveTaxExempt,
                  ctx.taxConfig
                ).taxPaisa;
                const cashGrandPaisa = roundBillTotalPaisa(netSubtotalPaisa + cashTaxPaisa + serviceChargePaisa + deliveryFeePaisa).totalPaisa;
                const digitalGrandPaisa = roundBillTotalPaisa(netSubtotalPaisa + digitalTaxPaisa + serviceChargePaisa + deliveryFeePaisa).totalPaisa;
                const taxSavePaisa = Math.max(0, cashGrandPaisa - digitalGrandPaisa);
                const hasHeldCourses = kdsActive && cart.some((c) => (c.courseNo || 1) > 1);
                const fastCashNotes = Array.from(
                  new Set([
                    cashGrandPaisa,
                    Math.ceil(cashGrandPaisa / 50000) * 50000,
                    Math.ceil(cashGrandPaisa / 100000) * 100000,
                    500000,
                  ])
                )
                  .filter((n) => n >= cashGrandPaisa && n > 0)
                  .slice(0, 3);

                return (
                  <>
                    <div className="space-y-1 text-sm">
                      <div className="flex justify-between text-slate-600">
                        <span>Subtotal</span>
                        <span className="font-mono-tabular">{formatPKR(cartSubtotalPaisa)}</span>
                      </div>
                      {billDiscountPaisa > 0 && (
                        <div className="flex justify-between text-emerald-700 font-medium">
                          <span>{discountLabel(billDiscountPaisa, billDiscountPercentBps).replace('Discount', 'Bill Discount')}</span>
                          <span className="font-mono-tabular">-{formatPKR(billDiscountPaisa)}</span>
                        </div>
                      )}
                      {serviceChargePaisa > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>Service Charge ({serviceChargeLabelPct})</span>
                          <span className="font-mono-tabular">{formatPKR(serviceChargePaisa)}</span>
                        </div>
                      )}
                      {checkoutRoundOffPaisa !== 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>Round Off</span>
                          <span className="font-mono-tabular">{roundOffSigned(checkoutRoundOffPaisa, formatPKR)}</span>
                        </div>
                      )}
                      {deliveryFeePaisa > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>Delivery ({deliveryZone.label})</span>
                          <span className="font-mono-tabular">{formatPKR(deliveryFeePaisa)}</span>
                        </div>
                      )}
                      {taxConfigured && cashTaxPaisa > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>{zatcaActive ? `VAT (${cashTaxRateLabel} ZATCA)` : `Tax (${cashTaxRateLabel} Cash)`}</span>
                        <span className="font-mono-tabular">{formatPKR(cashTaxPaisa)}</span>
                      </div>)}
                      {dualTaxActive && !zatcaActive && !effectiveTaxExempt && cart.length > 0 && (
                        <div className="flex justify-between text-xs font-semibold text-blue-700 pt-0.5">
                          <span>Card / Raast Total{digitalTaxRateLabel ? ` (${digitalTaxRateLabel} Tax)` : ''}</span>
                          <span className="font-mono-tabular">
                            {formatPKR(digitalGrandPaisa)} {taxSavePaisa > 0 ? `(Save ${formatPKR(taxSavePaisa)})` : ''}
                          </span>
                        </div>
                      )}
                      {hasHeldCourses && (
                        <p className="text-[11px] font-semibold text-amber-800 pt-0.5">
                          Course Hold Active: C2/C3 items hold on KDS until fired.
                        </p>
                      )}
                    </div>

                    {/* Discount, Service Charge & Tax-Exempt Popover Bar */}
                    {billDiscOpen && activeCartItems.length > 0 && (
                      <div className="p-2.5 bg-white border border-slate-200 rounded-lg space-y-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: 'Off', val: 0, bps: 0 },
                            { label: '5%', val: Math.round(cartSubtotalPaisa * 0.05), bps: 500 },
                            { label: '10%', val: Math.round(cartSubtotalPaisa * 0.1), bps: 1000 },
                            { label: '15%', val: Math.round(cartSubtotalPaisa * 0.15), bps: 1500 },
                            { label: 'Rs 200', val: Math.min(cartSubtotalPaisa, 20000), bps: 0 },
                            { label: '100%', val: cartSubtotalPaisa, bps: 10000 },
                          ].map((opt) => (
                            <button
                              key={opt.label}
                              type="button"
                              onClick={() => {
                                setBillDiscountPaisa(opt.val);
                                setBillDiscountPercentBps(opt.bps);
                              }}
                              className={`px-2.5 py-1 rounded text-xs font-semibold border cursor-pointer ${
                                billDiscountPaisa === opt.val
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                          <div className="flex items-center gap-1">
                            <span className="text-[11px] font-semibold text-slate-500">
                              {configuredSvcBps > 0 ? `Service Charge ${formatServiceChargePct(configuredSvcBps)}:` : 'Svc Chg:'}
                            </span>
                            {configuredSvcBps > 0 ? (
                              <button
                                type="button"
                                onClick={() => setServiceChargeWaived((v) => !v)}
                                className={`px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer ${
                                  serviceChargeWaived
                                    ? 'bg-amber-100 border-amber-300 text-amber-900'
                                    : 'bg-emerald-600 text-white border-emerald-600'
                                }`}
                              >
                                {serviceChargeWaived ? 'Waived — tap to apply' : 'Applied — tap to waive'}
                              </button>
                            ) : ([0, 5, 10] as const).map((pct) => (
                              <button
                                key={pct}
                                type="button"
                                onClick={() => setServiceChargePct(pct)}
                                className={`px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer font-mono-tabular ${
                                  serviceChargePct === pct
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-slate-50 text-slate-700 border-slate-200'
                                }`}
                              >
                                {pct}%
                              </button>
                            ))}
                          </div>
                          {taxConfigured && (
                          <button
                            type="button"
                            onClick={() => setTaxExempt((v) => !v)}
                            className={`px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer ${
                              taxExempt
                                ? 'bg-amber-100 border-amber-300 text-amber-900'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                          >
                            Tax Exempt
                          </button>
                          )}
                        </div>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            min={0}
                            placeholder="Custom Rs off..."
                            value={customBillDiscPkr}
                            onChange={(e) => setCustomBillDiscPkr(e.target.value)}
                            className="flex-1 h-8 px-2 border border-slate-200 rounded text-xs font-mono-tabular"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const p = Math.min(cartSubtotalPaisa, Math.max(0, Math.round(Number(customBillDiscPkr) * 100)));
                              setBillDiscountPaisa(p);
                              setBillDiscountPercentBps(0);
                              setCustomBillDiscPkr('');
                              setBillDiscOpen(false);
                            }}
                            className="px-3 h-8 bg-slate-900 text-white text-xs font-semibold rounded cursor-pointer"
                          >
                            Apply
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={cart.length === 0}
                        onClick={() => setBillDiscOpen((v) => !v)}
                        className={`px-3 h-10 border rounded-lg text-xs font-medium disabled:opacity-40 flex items-center gap-1 cursor-pointer ${
                          billDiscountPaisa > 0 || serviceChargePct > 0 || effectiveTaxExempt
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Percent className="w-3.5 h-3.5" />
                        <span>
                          {billDiscountPaisa > 0
                            ? `Disc -${formatPKR(billDiscountPaisa)}`
                            : serviceChargeWaived && configuredSvcBps > 0
                            ? 'Svc Waived'
                            : configuredSvcBps > 0
                            ? `Svc ${formatServiceChargePct(configuredSvcBps)}`
                            : serviceChargePct > 0
                            ? `Svc ${serviceChargePct}%`
                            : effectiveTaxExempt
                            ? 'Exempt'
                            : 'Disc / Svc'}
                        </span>
                      </button>
                      {activeHeldOrder ? (
                        <button
                          type="button"
                          disabled={cart.length === 0 || submitting}
                          onClick={() => void submitOrder('SAVE')}
                          className="px-3 h-10 bg-sky-600 hover:bg-sky-700 border border-sky-600 rounded-lg text-xs font-extrabold text-white disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                          title="Bill save karein — pay lazmi nahi, KOT sirf naye/changed items ka"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>Save Bill</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={cart.length === 0}
                          onClick={() => void submitOrder('HOLD')}
                          className="px-3 h-10 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                          title="Shortcut: F2"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>Hold</span>
                        </button>
                      )}
                      {splitActive && (
                        <button
                          type="button"
                          disabled={cart.length === 0}
                          onClick={() => {
                            setSplitSourceOrderId(activeHeldOrder?.id || null);
                            setServerSplitShares(null);
                            setSplitVerifyError(null);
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

                    {/* 1-Tap Fast Cash Strip */}
                    {cart.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-0.5 shrink-0">
                          <Zap className="w-3 h-3 text-emerald-600" />
                          Cash
                        </span>
                        <div className="flex-1 grid grid-cols-3 gap-1.5">
                          {fastCashNotes.map((amt, idx) => (
                            <button
                              key={`${amt}-${idx}`}
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                void submitOrder('PAY', [
                                  {
                                    id: `fast-cash-${Date.now()}`,
                                    method: 'CASH',
                                    amountPaisa: amt,
                                    reference: idx === 0 ? 'EXACT-CASH' : 'FAST-CASH',
                                  },
                                ])
                              }
                              className="h-9 px-2 bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-400 rounded-lg text-[11px] font-bold text-slate-800 font-mono-tabular cursor-pointer truncate transition-colors"
                              title={`1-Tap Cash Settlement (${formatPKR(amt)})`}
                            >
                              {idx === 0 ? `Exact ${formatPKR(amt)}` : formatPKR(amt)}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setOrderViewOpen(true)}
                      className="w-full mb-2 min-h-[40px] px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-950 text-xs font-extrabold flex items-center justify-between cursor-pointer transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Eye className="w-4 h-4 text-emerald-700" />
                        <span>Order View (Inspect Full Check)</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-950 text-emerald-300 font-mono text-[11px] tabular-nums">
                        {cart.reduce((sum, l) => sum + l.qty, 0)} items
                      </span>
                    </button>

                    {activeHeldOrder && (
                      <button
                        type="button"
                        disabled={cart.length === 0 || submitting}
                        onClick={() => void submitOrder('SAVE')}
                        className="w-full mb-2 min-h-[54px] px-3 bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white font-extrabold rounded-lg text-sm flex items-center justify-center gap-2 cursor-pointer"
                        title="Bill save karein — pay lazmi nahi, KOT sirf naye/changed items ka niklega"
                      >
                        <span>Save Bill {activeHeldOrder.orderNumber}</span>
                      </button>
                    )}
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={cart.length === 0}
                        onClick={() => void submitOrder('FIRE')}
                        title={
                          kdsActive && hardwareHub.getState().kdsDisplayEnabled
                            ? 'Send to Kitchen Display (Shortcut: F4)'
                            : 'Print KOT on kitchen printer (Shortcut: F4)'
                        }
                        className="min-h-[54px] px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white font-semibold rounded-lg text-sm flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ChefHat className="w-4 h-4" />
                        <span>
                          {kdsActive && hardwareHub.getState().kdsDisplayEnabled
                            ? 'Send Kitchen'
                            : 'Print KOT'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={cart.length === 0}
                        title="Open Checkout & Multi-Tender (Shortcut: F8)"
                        onClick={() => {
                          setTenderLines([]);
                          setSelectedMethod('CASH');
                          setApplyTillCashback(false);
                          setCheckoutTipMode('NONE');
                          setCheckoutOpen(true);
                        }}
                        className="min-h-[54px] px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold rounded-lg text-sm flex items-center justify-center gap-2 font-mono-tabular cursor-pointer"
                      >
                        <span>Pay {formatPKR(cashGrandPaisa)}</span>
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* International POS Order View Modal (Sent vs Unsent Full Breakdown) */}
      <OrderViewModal
        open={orderViewOpen}
        onClose={() => setOrderViewOpen(false)}
        title={`${channel === 'DINE_IN' ? (ctx.tables.find((t) => t.id === selectedTableId)?.name || 'Dine-In Table') : channel.replace('_', ' ')} · Order View`}
        subtitle={`${ctx.branchName} · Cashier: ${ctx.user?.name || 'Staff'}`}
        currency={ctx.currency}
        unsentItems={(() => {
          // Edit load par cart = poora bill hota hai. Order View mein
          // sent bill + poora cart dono dikhane se items double ho jate
          // thay (owner 2026-12-18: 10 items, Rs 8,000). Unsent sirf
          // delta hai: nayi cheez / badhi hui quantity.
          const sent = activeHeldOrder || (channel === 'DINE_IN' && selectedTableId
            ? ctx.orders.find((o) => o.tableId === selectedTableId && (o.status === 'FIRED' || o.status === 'HELD')) || null
            : null);
          if (!sent) return cart;
          const keyOf = (it: OrderItem) => `${it.itemId}|${it.courseNo || 1}|${it.note || ''}|${it.seatNo || 1}`;
          const sentQty = new Map<string, number>();
          for (const it of sent.items) sentQty.set(keyOf(it), (sentQty.get(keyOf(it)) || 0) + it.qty);
          return cart.flatMap((it) => {
            const delta = Math.round((it.qty - (sentQty.get(keyOf(it)) || 0)) * 100) / 100;
            return delta > 0 ? [{ ...it, qty: delta }] : [];
          });
        })()}
        sentOrder={
          activeHeldOrder || (channel === 'DINE_IN' && selectedTableId
            ? ctx.orders.find((o) => o.tableId === selectedTableId && (o.status === 'FIRED' || o.status === 'HELD')) || null
            : null)
        }
        guestsCount={guestsCount}
        isWithoutTax={isWithoutTaxBusiness}
        estimatedTaxPaisa={checkoutTaxPaisa}
        discountPaisa={billDiscountPaisa}
        onAdjustQty={(lineId, delta) => {
          setCart((prev) =>
            prev
              .map((l) => (l.lineId === lineId ? { ...l, qty: l.qty + delta } : l))
              .filter((l) => l.qty > 0)
          );
        }}
        onRemoveLine={(lineId) => setCart((prev) => prev.filter((l) => l.lineId !== lineId))}
        onFireToKitchen={
          cart.length > 0
            ? () => {
                setOrderViewOpen(false);
                void submitOrder('FIRE');
              }
            : undefined
        }
        onProceedToPay={
          cart.length > 0
            ? () => {
                setOrderViewOpen(false);
                setTenderLines([]);
                setSelectedMethod('CASH');
                setApplyTillCashback(false);
                setCheckoutTipMode('NONE');
                setCheckoutOpen(true);
              }
            : undefined
        }
        payButtonLabel="Proceed to Checkout / Pay"
      />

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
                onClick={() => {
                  setEditingDrawerLineId(null);
                  setDrawerItem(null);
                }}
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
                {editingDrawerLineId ? 'Update Line' : 'Add to Cart'} — {formatPKR(drawerTotalPaisa)}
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
                  Split the bill by guest and pay each share separately
                </p>
              </div>
              <button type="button" onClick={() => setSplitOpen(false)} className="p-2 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto">
              {splitVerifyError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-semibold text-red-800">
                  {splitVerifyError}
                </div>
              )}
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
                    {(serverSplitShares && serverSplitShares.length === nWayCount
                      ? serverSplitShares
                      : splitNWayPaisa(netSubtotalPaisa, nWayCount)
                    ).map((share, idx) => {
                      const method = splitGuestTenders[idx] || 'CASH';
                      const tax = computeDualTax(share, [{ method, amountPaisa: share }], dualTaxActive, zatcaActive, effectiveTaxExempt, ctx.taxConfig).taxPaisa;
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
                                    {m === 'CASH'
                                      ? `Cash${cashTaxRateLabel ? ` ${cashTaxRateLabel}` : ''}`
                                      : m === 'CARD'
                                      ? `Card${(zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel) ? ` ${zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel}` : ''}`
                                      : `Raast${(zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel) ? ` ${zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel}` : ''}`}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                disabled={offlineMode}
                                onClick={async () => {
                                  if (splitSettlingRef.current.has(`n-${idx}`)) return;
                                  splitSettlingRef.current.add(`n-${idx}`);
                                  const res = await fetch('/api/v1/orders', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      idempotencyKey: `split-n-${splitSourceOrderId || selectedTableId || channel}-${idx}-${share}`,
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
                      const tax = computeDualTax(sub, [{ method, amountPaisa: sub }], dualTaxActive, zatcaActive, effectiveTaxExempt, ctx.taxConfig).taxPaisa;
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
                                    {m === 'CASH'
                                      ? `Cash${cashTaxRateLabel ? ` ${cashTaxRateLabel}` : ''}`
                                      : m === 'CARD'
                                      ? `Card${(zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel) ? ` ${zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel}` : ''}`
                                      : `Raast${(zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel) ? ` ${zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel}` : ''}`}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                disabled={offlineMode}
                                onClick={async () => {
                                  if (splitSettlingRef.current.has(`it-${chk.idx}`)) return;
                                  splitSettlingRef.current.add(`it-${chk.idx}`);
                                  const res = await fetch('/api/v1/orders', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      idempotencyKey: `split-it-${splitSourceOrderId || selectedTableId || channel}-${chk.idx}-${sub}`,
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
                    const tax = computeDualTax(seatSub, [{ method, amountPaisa: seatSub }], dualTaxActive, zatcaActive, effectiveTaxExempt, ctx.taxConfig).taxPaisa;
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
                                      {m === 'CASH'
                                        ? `Cash${cashTaxRateLabel ? ` ${cashTaxRateLabel}` : ''}`
                                        : m === 'CARD'
                                        ? `Card${(zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel) ? ` ${zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel}` : ''}`
                                        : `Raast${(zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel) ? ` ${zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel}` : ''}`}
                                    </button>
                                  ))}
                                </div>
                                <button
                                  type="button"
                                  disabled={offlineMode}
                                  onClick={async () => {
                                    if (splitSettlingRef.current.has(`seat-${s}`)) return;
                                    splitSettlingRef.current.add(`seat-${s}`);
                                    const res = await fetch('/api/v1/orders', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({
                                        idempotencyKey: `split-seat-${splitSourceOrderId || selectedTableId || channel}-${s}-${seatSub}`,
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
                    setBillDiscountPaisa(0); setBillDiscountPercentBps(0);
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
                  {dualTaxActive
                    ? `${ctx.taxConfig?.taxAuthority || 'Tax'} (${cashTaxRateLabel} Cash / ${digitalTaxRateLabel} Digital)`
                    : 'Checkout'}
                </p>
                <div className="flex items-baseline gap-3 mt-0.5">
                  <span className="text-2xl font-bold text-slate-900 font-mono-tabular">
                    Total Due: {formatPKR(checkoutTotalPaisa)}
                  </span>
                  <span className="text-xs font-semibold text-blue-700">{checkoutTaxLabel}</span>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {dualTaxActive && !zatcaActive && !effectiveTaxExempt && (
                  digitalSavingsPaisa > 0 ? (
                    <span className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs font-semibold font-mono-tabular">
                      Digital Tax {digitalTaxRateLabel} applied — Saved {formatPKR(digitalSavingsPaisa)}
                    </span>
                  ) : potentialDigitalSavingsPaisa > 0 ? (
                    <span className="px-3 py-1.5 bg-blue-50 border border-blue-200 text-blue-800 rounded-lg text-xs font-semibold font-mono-tabular">
                      Pay Card / Raast{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''} to save {formatPKR(potentialDigitalSavingsPaisa)}
                    </span>
                  ) : null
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
                    <span>Cash{cashTaxRateLabel ? ` (${cashTaxRateLabel})` : ''}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setSelectedMethod('CARD'); setQrWaiting(false); }}
                    className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                      selectedMethod === 'CARD' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-800 border-slate-200'
                    }`}
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>Card POS{(zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel) ? ` (${zatcaActive ? cashTaxRateLabel : digitalTaxRateLabel})` : ''}</span>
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
                      <span>Raast QR{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''}</span>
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
                      <span>JazzCash{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''}</span>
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
                      <span>Easypaisa{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setSelectedMethod('BANK_TRANSFER'); setQrWaiting(false); }}
                    className={`min-h-[52px] px-3 rounded-lg border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                      selectedMethod === 'BANK_TRANSFER' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-800 border-slate-200'
                    }`}
                  >
                    <Wallet className="w-4 h-4" />
                    <span>Bank Transfer{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''}</span>
                  </button>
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

                {tenderNeedsAccount && (
                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg space-y-2">
                    <p className="text-xs font-semibold text-blue-900">Receiving Account — paisa kis account mein gaya</p>
                    {tenderAccountOptions.length === 0 ? (
                      <p className="text-[11px] text-amber-700">No bank/wallet account registered yet. Add it under Finance, Bank Accounts — payment will post to digital clearing until then.</p>
                    ) : tenderAccountOptions.length === 1 ? (
                      <p className="text-sm font-semibold text-slate-900">{bankAccountLabel(tenderAccountOptions[0])} <span className="text-[11px] font-medium text-blue-700">(auto-selected)</span></p>
                    ) : (
                      <select
                        value={selectedBankAccountId}
                        onChange={(e) => setSelectedBankAccountId(e.target.value)}
                        className="w-full h-11 px-3 bg-white border border-blue-300 rounded-lg text-sm font-semibold"
                      >
                        {tenderAccountOptions.map((a) => (
                          <option key={a.id} value={a.id}>{bankAccountLabel(a)}</option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                {selectedMethod === 'GIFT_CARD' && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2">
                    <p className="text-xs font-semibold text-emerald-900">
                      Enter Gift Card Code &amp; PIN
                    </p>
                    <input
                      type="text"
                      placeholder="Gift card code"
                      value={tenderRef}
                      onChange={(e) => setTenderRef(e.target.value.toUpperCase())}
                      className="w-full h-10 px-3 bg-white border border-emerald-300 rounded-lg text-xs font-mono-tabular"
                    />
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="4-digit PIN"
                      value={giftCardPin}
                      onChange={(e) => setGiftCardPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      className="w-full h-10 px-3 bg-white border border-emerald-300 rounded-lg text-xs font-mono-tabular"
                    />
                    <p className="text-[11px] text-emerald-800">
                      The code and PIN are printed on the issued card. Balances are verified by the
                      server at payment.
                    </p>
                  </div>
                )}

                {selectedMethod === 'UDHAAR' && (
                  <div className="space-y-2">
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
                    {selectedCustomerId && (() => {
                      const cust = ctx.customers.find((c) => c.id === selectedCustomerId);
                      if (!cust) return null;
                      const avail = Math.max(0, cust.creditLimitPaisa - cust.currentDuePaisa);
                      const udhaarPlanned =
                        tenderLines.filter((t) => t.method === 'UDHAAR').reduce((s, t) => s + t.amountPaisa, 0) +
                        (tenderLines.length === 0 ? checkoutTotalPaisa : remainingDuePaisa);
                      const overLimit = udhaarPlanned > avail;
                      return (
                        <div className={`p-3 rounded-lg border text-xs space-y-2 ${overLimit ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-700">Available Khata Headroom</span>
                            <span className={`font-mono-tabular font-bold ${overLimit ? 'text-amber-800' : 'text-emerald-700'}`}>
                              {formatPKR(avail)} / {formatPKR(cust.creditLimitPaisa)}
                            </span>
                          </div>
                          {overLimit && !offlineMode && (
                            <div className="space-y-1.5 pt-1 border-t border-amber-200">
                              <p className="text-[11px] font-semibold text-amber-900">
                                Exceeds credit limit by {formatPKR(udhaarPlanned - avail)}. Enter Manager PIN for one-time override (audited):
                              </p>
                              <input
                                type="password"
                                inputMode="numeric"
                                maxLength={6}
                                placeholder="Manager PIN (UDHAAR_LIMIT_OVERRIDE)"
                                value={udhaarOverridePin}
                                onChange={(e) => setUdhaarOverridePin(e.target.value)}
                                className="w-full h-9 px-2.5 bg-white border border-amber-300 rounded-md text-xs font-mono-tabular"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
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
                    <div className="bg-white border border-blue-200 rounded-lg p-1.5 shrink-0 flex items-center justify-center">
                      <QrCodeCanvas
                        value={`${selectedMethod}://REKTRS/${encodeURIComponent(ctx.branchName)}?amount=${((remainingDuePaisa > 0 ? remainingDuePaisa : checkoutTotalPaisa) / 100).toFixed(2)}&currency=${ctx.currency}`}
                        size={84}
                        label={`Dynamic ${selectedMethod} QR`}
                      />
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
                        disabled={ipnVerifying}
                        onClick={async () => {
                          const targetAmt = remainingDuePaisa > 0 ? remainingDuePaisa : checkoutTotalPaisa;
                          const modId = selectedMethod === 'JAZZCASH' ? 'P-04' : selectedMethod === 'EASYPAISA' ? 'P-05' : 'P-06';
                          setIpnVerifying(true);
                          try {
                            const res = await fetch('/api/v1/plugins/verify-ipn', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ moduleId: modId, amountPaisa: targetAmt }),
                            });
                            const data = (await res.json()) as {
                              verified?: boolean;
                              status?: string;
                              orderRef?: string;
                              signatureHex?: string;
                              message?: string;
                            };
                            if (!res.ok || !data.verified) {
                              showToast(
                                'err',
                                data.message ||
                                  `${selectedMethod} live gateway is not configured. Add credentials in Live Integrations or enter a bank reference manually.`
                              );
                              return;
                            }
                            const ref = data.orderRef || `${selectedMethod}-${Date.now().toString().slice(-6)}`;
                            setTenderLines((prev) => [
                              ...prev,
                              { id: `t-${Date.now()}`, method: selectedMethod, amountPaisa: targetAmt, reference: ref },
                            ]);
                            setTenderRef('');
                            setQrWaiting(false);
                            playBeep(940, 80);
                            showToast(
                              'ok',
                              data.status === 'SANDBOX_TEST'
                                ? `Sandbox Test ${selectedMethod} Applied (${ref})`
                                : `Verified ${selectedMethod} Gateway (${ref})`
                            );
                          } catch {
                            showToast('err', 'Network error contacting payment gateway');
                          } finally {
                            setIpnVerifying(false);
                          }
                        }}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold rounded-md cursor-pointer"
                      >
                        {ipnVerifying ? 'Verifying IPN...' : 'Verify Gateway IPN & Apply'}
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

                {/* Live Multi-Currency Tourist Checkout Helper (Fawaz CDN) */}
                {fxRates && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-600">Foreign FX Due:</span>
                      <select
                        aria-label="Tourist Currency"
                        value={touristCurrency}
                        onChange={(e) => setTouristCurrency(e.target.value)}
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs font-bold text-slate-800"
                      >
                        {['USD', 'AED', 'SAR', 'GBP', 'EUR', 'KWD', 'PKR']
                          .filter((c) => c !== ctx.currency)
                          .map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                      </select>
                    </div>
                    <span className="font-mono-tabular font-bold text-emerald-700">
                      {touristCurrency}{' '}
                      {(
                        ((remainingDuePaisa > 0 ? remainingDuePaisa : checkoutTotalPaisa) / 100) *
                        (fxRates[touristCurrency] || 0)
                      ).toFixed(2)}
                    </span>
                  </div>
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
                <div className="grid grid-cols-5 gap-2">
                  {[50000, 100000, 200000, 500000].map((amt) => (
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
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && tenderInputPkr) {
                        addTenderAmount(Math.round(Number(tenderInputPkr) * 100));
                      }
                    }}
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

                {/* Applied Tender Lines & Live Proportional Dual-Tax Split */}
                <div className="border border-slate-200 rounded-lg p-3 space-y-2 min-h-[96px]">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-slate-500">Applied Payments</p>
                    {dualTaxActive && !zatcaActive && !effectiveTaxExempt && (
                      <span className="text-[11px] font-mono-tabular text-slate-500">
                        2210-CASH: {formatPKR(checkoutTaxBreakdown.cashTaxPaisa)} · 2210-DIGITAL: {formatPKR(checkoutTaxBreakdown.digitalTaxPaisa)}
                      </span>
                    )}
                  </div>
                  {tenderLines.length === 0 ? (
                    <p className="text-xs text-slate-400">Tap Exact or a PKR note chip above to apply tender.</p>
                  ) : (
                    tenderLines.map((t, idx) => {
                      const alloc = checkoutTaxBreakdown.allocations[idx];
                      return (
                        <div key={t.id} className="flex items-center justify-between text-sm">
                          <div className="min-w-0">
                            <span className="font-medium text-slate-800">
                              {t.method === 'BANK_TRANSFER' ? 'Bank Transfer' : t.method} {t.reference ? `(${t.reference})` : ''}
                              {t.bankAccountLabel ? <span className="block text-[11px] font-semibold text-blue-700">{t.bankAccountLabel}</span> : null}
                            </span>
                            {['CARD', 'RAAST', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'].includes(t.method) && accountsForTenderMethod(handoverCatalog.bankAccounts, t.method).length > 1 && (
                              <select
                                value={t.bankAccountId || ''}
                                onChange={(e) => {
                                  const acc = handoverCatalog.bankAccounts.find((a) => a.id === e.target.value);
                                  setTenderLines((prev) => prev.map((x) => x.id === t.id ? { ...x, bankAccountId: acc?.id, bankAccountLabel: acc ? bankAccountLabel(acc) : undefined } : x));
                                }}
                                className="mt-1 h-8 px-2 border border-slate-300 rounded-md text-[11px] bg-white"
                              >
                                {accountsForTenderMethod(handoverCatalog.bankAccounts, t.method).map((a) => (
                                  <option key={a.id} value={a.id}>{bankAccountLabel(a)}</option>
                                ))}
                              </select>
                            )}
                            {alloc && dualTaxActive && !effectiveTaxExempt && (
                              <span className="ml-2 text-[11px] font-mono-tabular text-slate-500">
                                {taxRatePctLabel(alloc.taxRateBps)} tax: {formatPKR(alloc.taxPaisa)}
                              </span>
                            )}
                          </div>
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
                      );
                    })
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
                        checkoutTotalPaisa === 0
                          ? []
                          : tenderLines.length > 0
                            ? tenderLines
                            : [{ id: `t-${Date.now()}`, method: selectedMethod, amountPaisa: checkoutTotalPaisa, reference: selectedMethod === 'GIFT_CARD' ? giftCardReference() || undefined : tenderRef || undefined, ...tenderAccountFields(selectedMethod) }];
                      void submitOrder('PAY', finalTenders);
                    }}
                    className="min-h-[56px] px-6 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold rounded-lg text-sm cursor-pointer"
                  >
                    {submitting ? 'Posting...' : checkoutTotalPaisa === 0 ? 'Complete — Complimentary (Rs 0)' : 'Complete & Print Receipt'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CORE-03 Live Owner-Session & Manager-PIN Void Confirmation Modal */}
      {voidTargetOrder && (
        <ManagerVoidConfirmationModal
          ctx={ctx}
          order={voidTargetOrder}
          onClose={() => setVoidTargetOrder(null)}
          onRefresh={onRefresh}
          onNotify={(kind, msg) => showToast(kind, msg)}
        />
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

      {/* Bill View (pre-bill) — customer bill before payment, from Held/Open */}
      {billViewOrder && (() => {
        const x = preBillTotals(billViewOrder);
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[92vh]">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                <span className="text-sm font-bold text-slate-900">Bill View — {billViewOrder.orderNumber}{billViewOrder.tableName ? ` · ${billViewOrder.tableName}` : ''}</span>
                <button type="button" onClick={() => setBillViewOrder(null)} className="p-1.5 hover:bg-slate-200 rounded-lg cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
              <div className="flex-1 overflow-y-auto p-5 space-y-3 text-sm">
                <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">Guest Check / Pre-Bill — payment abhi baqi hai</p>
                <ul className="space-y-1.5">
                  {billViewOrder.items.map((it) => (
                    <li key={it.lineId} className="flex justify-between gap-3">
                      <span>{it.qty}x {it.name} <span className="text-xs text-slate-400">[{it.station}]</span></span>
                      <span className="tabular-nums">{formatPKR(it.unitPricePaisa * it.qty)}</span>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-dashed border-slate-300 pt-2 space-y-1 tabular-nums">
                  <div className="flex justify-between"><span>Subtotal</span><span>{formatPKR(x.sub)}</span></div>
                  {(billViewOrder.discountPaisa || 0) > 0 && <div className="flex justify-between"><span>{discountLabel(billViewOrder.discountPaisa || 0, billViewOrder.discountPercentBps)}</span><span>-{formatPKR(billViewOrder.discountPaisa || 0)}</span></div>}
                  {x.svc > 0 && <div className="flex justify-between"><span>{serviceChargeLabel(x.svc, x.net, billViewOrder.serviceChargeBps)}</span><span>{formatPKR(x.svc)}</span></div>}
                  {x.cashTax > 0 && <div className="flex justify-between"><span>Tax</span><span>{formatPKR(x.cashTax)}</span></div>}
                  {x.roundOff !== 0 && <div className="flex justify-between"><span>Round Off</span><span>{roundOffSigned(x.roundOff, formatPKR)}</span></div>}
                  <div className="flex justify-between text-base font-extrabold text-slate-900 border-t border-slate-200 pt-2"><span>Total Payable</span><span>{formatPKR(x.cashTotal)}</span></div>
                  {dualTaxActive && x.cashTax !== x.digitalTax && <div className="flex justify-between text-slate-600"><span>Digital Total</span><span>{formatPKR(x.digitalTotal)}</span></div>}
                </div>
              </div>
              <div className="px-5 py-3.5 border-t border-slate-200 flex gap-2">
                <button type="button" onClick={() => void printPreBill(billViewOrder)} className="flex-1 px-4 py-2.5 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer">Print Pre-Bill</button>
                {isEdgeOrder(billViewOrder) ? (
                  <button type="button" disabled={edgePayingUuid !== null} onClick={() => void payLocalEdgeOrder(billViewOrder, 'CASH')} className="flex-1 px-4 py-2.5 text-sm font-bold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-lg cursor-pointer">Cash Pay (Offline)</button>
                ) : (
                  <button type="button" onClick={() => { setActiveHeldOrder(billViewOrder); setBillDiscountPaisa(billViewOrder.discountPaisa || 0); setBillDiscountPercentBps(billViewOrder.discountPercentBps || 0); setBillViewOrder(null); setTenderLines([]); setCheckoutOpen(true); }} className="flex-1 px-4 py-2.5 text-sm font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">Recall &amp; Pay</button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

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
                <div className={`${receiptTemplate === 'MINIMAL' ? 'text-left' : 'text-center'} ${receiptTemplate === 'CLASSIC' ? 'border-y-2 border-slate-800 py-2' : 'border-b border-dashed border-slate-300 pb-3'} space-y-0.5`}>
                  {receiptPf.logo && (ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl) && (
                    <img
                      src={ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl}
                      alt="Restaurant Logo"
                      className={`h-12 max-w-[150px] object-contain mb-1.5 ${receiptTemplate === 'MINIMAL' ? '' : 'mx-auto'}`}
                    />
                  )}
                  {receiptPf.businessName && (
                  <p className="font-sans text-base font-extrabold tracking-tight">
                    {receiptOrder.virtualBrand && receiptOrder.virtualBrand !== 'REKTRS_MAIN'
                      ? receiptOrder.virtualBrand.replace('_', ' ')
                      : (ctx.businessProfile?.businessName || ctx.enterpriseProfile?.legalName || ctx.branchName || 'REKTRS KITCHEN')}
                  </p>
                  )}
                  {(ctx.businessProfile?.receiptHeader || ctx.enterpriseProfile?.receiptHeader) && (
                    <p className="text-[11px] text-slate-500 whitespace-pre-line">{ctx.businessProfile?.receiptHeader || ctx.enterpriseProfile?.receiptHeader}</p>
                  )}
                  {receiptPf.branch && <p className="text-[11px] text-slate-500">{ctx.branchName}</p>}
                  {receiptPf.address && ctx.businessProfile?.address && (
                    <p className="text-[11px] text-slate-500">{ctx.businessProfile.address}</p>
                  )}
                  {receiptPf.phone && ctx.businessProfile?.phone && (
                    <p className="text-[11px] text-slate-500">{ctx.businessProfile.phone}</p>
                  )}
                  {taxConfigured && (receiptPf.ntn || receiptPf.strn || receiptPf.fiscalProvider) && (
                    <p className="text-[11px] text-slate-500">
                      {[
                        receiptPf.ntn && ctx.businessProfile?.ntn ? `NTN: ${ctx.businessProfile.ntn}` : '',
                        receiptPf.strn && ctx.businessProfile?.strn ? `STRN: ${ctx.businessProfile.strn}` : '',
                        receiptPf.fiscalProvider && receiptOrder.taxPaisa > 0 ? (receiptOrder.fiscalProvider || '') : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>

                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>{receiptPf.orderNumber ? `Order: ${receiptOrder.orderNumber}` : ''}</span>
                  <span>{receiptPf.channel ? receiptOrder.channel : ''}{receiptPf.table && receiptOrder.tableName ? ` (${receiptOrder.tableName})` : ''}</span>
                </div>
                {receiptPf.dateTime && (
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>{new Date(receiptOrder.paidAt || receiptOrder.createdAt).toLocaleString()}</span>
                  <span>{receiptPf.guest && receiptOrder.customerName ? receiptOrder.customerName : ''}</span>
                </div>
                )}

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
                      {receiptPf.itemModifiers && it.modifiers.length > 0 && (
                        <p className="text-[10px] text-slate-500 pl-2">
                          + {it.modifiers.map((m) => m.label).join(', ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                <div className="space-y-1 text-[11px]">
                  {receiptPf.subtotal && (<div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>{formatPKR(receiptOrder.subtotalPaisa)}</span>
                  </div>)}
                  {receiptPf.discount && receiptOrder.discountPaisa > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>{discountLabel(receiptOrder.discountPaisa, receiptOrder.discountPercentBps)}</span>
                      <span>-{formatPKR(receiptOrder.discountPaisa)}</span>
                    </div>
                  )}
                  {receiptPf.serviceCharge && (receiptOrder.serviceChargePaisa || 0) > 0 && (
                    <div className="flex justify-between">
                      <span>{serviceChargeLabel(receiptOrder.serviceChargePaisa || 0, Math.max(0, receiptOrder.subtotalPaisa - receiptOrder.discountPaisa), receiptOrder.serviceChargeBps)}</span>
                      <span>{formatPKR(receiptOrder.serviceChargePaisa || 0)}</span>
                    </div>
                  )}
                  {receiptPf.deliveryFee && receiptOrder.deliveryFeePaisa > 0 && (
                    <div className="flex justify-between">
                      <span>Delivery Fee</span>
                      <span>{formatPKR(receiptOrder.deliveryFeePaisa)}</span>
                    </div>
                  )}
                  {receiptPf.tax && taxConfigured && receiptOrder.taxPaisa > 0 && (
                  <div className="flex justify-between">
                    <span>Tax{receiptOrder.taxRateLabel ? ` (${receiptOrder.taxRateLabel})` : ''}</span>
                    <span>{formatPKR(receiptOrder.taxPaisa)}</span>
                  </div>
                  )}
                  {(receiptOrder.roundOffPaisa || 0) !== 0 && (
                    <div className="flex justify-between">
                      <span>Round Off</span>
                      <span>{roundOffSigned(receiptOrder.roundOffPaisa!, formatPKR)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-sm border-t border-slate-300 pt-1.5">
                    <span>TOTAL</span>
                    <span>{formatPKR(receiptOrder.totalPaisa)}</span>
                  </div>
                  {(receiptPf.tenders ? receiptOrder.tenders : []).map((t) => (
                    <div key={t.id} className="flex justify-between text-slate-600">
                      <span>Tender: {t.method === 'BANK_TRANSFER' ? 'Bank Transfer' : t.method}{t.bankAccountLabel ? ` — ${t.bankAccountLabel}` : ''}</span>
                      <span>{formatPKR(t.amountPaisa)}</span>
                    </div>
                  ))}
                  {receiptPf.change && receiptOrder.changeDuePaisa > 0 && (
                    <div className="flex justify-between font-semibold">
                      <span>Change Due</span>
                      <span>{formatPKR(receiptOrder.changeDuePaisa)}</span>
                    </div>
                  )}
                  {receiptOrder.orderNote && (
                    <div className="pt-1 text-[10px] text-amber-800 font-semibold">
                      Note: {receiptOrder.orderNote}
                    </div>
                  )}
                </div>

                <div className="border-t border-dashed border-slate-300 pt-3 flex flex-col items-center gap-1.5 text-center">
                  {showFiscalQr && (
                  <>
                  <div className="border border-slate-200 p-1 bg-white rounded">
                    <QrCodeCanvas
                      value={
                        zatcaActive
                          ? generateZatcaTlvBase64(
                              ctx.businessProfile?.businessName || 'Restaurant',
                              ctx.businessProfile?.strn || '',
                              receiptOrder.paidAt || receiptOrder.createdAt,
                              receiptOrder.totalPaisa,
                              receiptOrder.taxPaisa
                            )
                          : `${receiptOrder.fiscalProvider || 'FISCAL'}|INV:${receiptOrder.fiscalInvoiceNo}|TOTAL:${(receiptOrder.totalPaisa / 100).toFixed(2)} ${ctx.currency}|TAX:${(receiptOrder.taxPaisa / 100).toFixed(2)}`
                      }
                      size={80}
                      label="Fiscal Verification QR"
                    />
                  </div>
                  {receiptPf.fiscalInvoice && receiptOrder.fiscalInvoiceNo && (
                  <p className="text-[10px] font-bold">{receiptOrder.fiscalInvoiceNo}</p>
                  )}
                  </>
                  )}
                  {receiptPf.footer && (
                  <p className="text-[10px] text-slate-500 whitespace-pre-line">{ctx.businessProfile?.receiptFooter || ctx.enterpriseProfile?.receiptFooter || 'Thank you for dining with us!'}</p>
                  )}
                </div>
              </div>
            </div>

            {receiptPrintState !== 'idle' && (
              <div className={`px-4 py-2 text-xs font-semibold ${receiptPrintState === 'printed' ? 'bg-emerald-50 text-emerald-800' : receiptPrintState === 'failed' ? 'bg-rose-50 text-rose-800' : 'bg-slate-50 text-slate-600'}`}>
                {receiptPrintState === 'printed'
                  ? 'Receipt printed directly on the paired printer.'
                  : receiptPrintState === 'failed'
                    ? 'Receipt did not print — printer unreachable. Tap Print Receipt to reconnect and print direct (no dialog).'
                    : 'Printing receipt directly on the paired printer…'}
              </div>
            )}
            <div className="p-4 border-t border-slate-200 bg-white flex flex-wrap gap-2">
              {whatsappActive && (
                <button
                  type="button"
                  onClick={async () => {
                    // WhatsApp bill = same saved template fields + tax gate
                    // as the printed receipt. Non-tax: no tax/fiscal lines.
                    const phone = (ctx.customers.find((c) => c.id === receiptOrder.customerId)?.phone
                      || ctx.customers.find((c) => c.name === receiptOrder.customerName)?.phone
                      || customerPhoneQuery || '').trim();
                    if (!phone) {
                      showToast('err', 'Customer phone number required for WhatsApp bill — add the guest phone first.');
                      return;
                    }
                    const pf = receiptPf;
                    // Phase 04: saved Print Designer layout governs WhatsApp bill too
                    // (same canonical renderer as preview + thermal). Legacy lines below
                    // remain the fallback when no designer bundle is saved.
                    let designerSummary = '';
                    try {
                      const rawDesigner = ctx.businessProfile?.printDesigner;
                      if (typeof rawDesigner === 'string' && rawDesigner.trim()) {
                        const parsed = JSON.parse(rawDesigner);
                        const receiptBlocks: DesignerBlock[] | null =
                          parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.RECEIPT?.blocks)
                            ? parsed.RECEIPT.blocks
                            : Array.isArray(parsed) && parsed.length > 0
                              ? parsed
                              : null;
                        if (receiptBlocks && receiptBlocks.length > 0) {
                          const bp = ctx.businessProfile as unknown as Record<string, unknown>;
                          const rendered = renderCanonicalDocument({
                            blocks: receiptBlocks,
                            paperWidthMm: parsed?.RECEIPT?.paperWidthMm || 80,
                            snapshot: {
                              documentType: 'RECEIPT',
                              orderNumber: receiptOrder.orderNumber,
                              channel: receiptOrder.channel,
                              createdAt: receiptOrder.paidAt || receiptOrder.createdAt,
                              tableName: receiptOrder.tableName,
                              customerName: receiptOrder.customerName,
                              businessName: ctx.businessProfile?.businessName || ctx.branchName,
                              address: ctx.businessProfile?.address,
                              phone: ctx.businessProfile?.phone,
                              logoDataUrl: ctx.businessProfile?.logoDataUrl,
                              taxConfigured: taxConfigured && receiptOrder.taxPaisa > 0,
                              taxRateLabel: receiptOrder.taxRateLabel,
                              fiscalProvider: receiptOrder.fiscalProvider,
                              fiscalInvoiceNo: receiptOrder.fiscalInvoiceNo,
                              subtotalPaisa: receiptOrder.subtotalPaisa,
                              discountPaisa: receiptOrder.discountPaisa,
                              discountPercentBps: receiptOrder.discountPercentBps,
                              serviceChargePaisa: receiptOrder.serviceChargePaisa || 0,
                              serviceChargeBps: receiptOrder.serviceChargeBps,
                              roundOffPaisa: receiptOrder.roundOffPaisa,
                              taxPaisa: receiptOrder.taxPaisa,
                              deliveryFeePaisa: receiptOrder.deliveryFeePaisa || 0,
                              tipPaisa: receiptOrder.tipPaisa || 0,
                              totalPaisa: receiptOrder.totalPaisa,
                              tenders: receiptOrder.tenders,
                              changeDuePaisa: receiptOrder.changeDuePaisa || 0,
                              items: receiptOrder.items.map((it) => ({
                                itemId: it.itemId,
                                lineId: it.lineId,
                                name: it.name,
                                urduName: it.urduName,
                                qty: it.qty,
                                unitPricePaisa: it.unitPricePaisa,
                                courseNo: it.courseNo || 1,
                                station: it.station,
                                modifiers: it.modifiers,
                                note: it.note,
                              })),
                              qrReviewUrl: typeof bp.googleReviewUrl === 'string' ? bp.googleReviewUrl : undefined,
                              qrMenuUrl: typeof bp.menuUrl === 'string' ? bp.menuUrl : undefined,
                              qrWifiSsid: typeof bp.wifiQrText === 'string' ? bp.wifiQrText : undefined,
                              qrPaymentRaastId: typeof bp.paymentQrText === 'string' ? bp.paymentQrText : undefined,
                              thankYouText: ctx.businessProfile?.receiptFooter || undefined,
                            },
                          });
                          if (rendered.ok) designerSummary = rendered.whatsappText;
                        }
                      }
                    } catch { designerSummary = ''; }
                    const lines = [
                      ...(pf.businessName ? [ctx.businessProfile?.businessName || ctx.branchName] : []),
                      ...(ctx.businessProfile?.receiptHeader ? [ctx.businessProfile.receiptHeader] : []),
                      ...(pf.branch ? [ctx.branchName] : []),
                      ...(pf.address && ctx.businessProfile?.address ? [ctx.businessProfile.address] : []),
                      ...(pf.phone && ctx.businessProfile?.phone ? [ctx.businessProfile.phone] : []),
                      ...(taxConfigured && pf.ntn && ctx.businessProfile?.ntn ? [`NTN: ${ctx.businessProfile.ntn}`] : []),
                      ...(taxConfigured && pf.strn && ctx.businessProfile?.strn ? [`STRN: ${ctx.businessProfile.strn}`] : []),
                      ...(pf.orderNumber ? [`Order: ${receiptOrder.orderNumber}`] : []),
                      ...receiptOrder.items.map((it) => `${it.qty}x ${it.name} — ${formatPKR(it.unitPricePaisa * it.qty)}`),
                      ...(pf.subtotal ? [`Subtotal: ${formatPKR(receiptOrder.subtotalPaisa)}`] : []),
                      ...(pf.discount && receiptOrder.discountPaisa > 0 ? [`${discountLabel(receiptOrder.discountPaisa, receiptOrder.discountPercentBps)}: -${formatPKR(receiptOrder.discountPaisa)}`] : []),
                      ...(pf.serviceCharge && (receiptOrder.serviceChargePaisa || 0) > 0 ? [`${serviceChargeLabel(receiptOrder.serviceChargePaisa || 0, Math.max(0, receiptOrder.subtotalPaisa - receiptOrder.discountPaisa), receiptOrder.serviceChargeBps)}: ${formatPKR(receiptOrder.serviceChargePaisa || 0)}`] : []),
                      ...(pf.deliveryFee && receiptOrder.deliveryFeePaisa > 0 ? [`Delivery Fee: ${formatPKR(receiptOrder.deliveryFeePaisa)}`] : []),
                      ...(pf.tax && taxConfigured && receiptOrder.taxPaisa > 0 ? [`Tax${receiptOrder.taxRateLabel ? ` (${receiptOrder.taxRateLabel})` : ''}: ${formatPKR(receiptOrder.taxPaisa)}`] : []),
                      ...((receiptOrder.roundOffPaisa || 0) !== 0 ? [`Round Off: ${roundOffSigned(receiptOrder.roundOffPaisa!, formatPKR)}`] : []),
                      `TOTAL: ${formatPKR(receiptOrder.totalPaisa)}`,
                      ...(pf.tenders ? receiptOrder.tenders.map((t) => `Paid (${t.method === 'BANK_TRANSFER' ? 'Bank Transfer' : t.method}${t.bankAccountLabel ? ` — ${t.bankAccountLabel}` : ''}): ${formatPKR(t.amountPaisa)}`) : []),
                      ...(pf.fiscalInvoice && taxConfigured && receiptOrder.fiscalInvoiceNo && receiptOrder.taxPaisa > 0 ? [`Fiscal Inv: ${receiptOrder.fiscalInvoiceNo}`] : []),
                      ...(pf.footer ? [ctx.businessProfile?.receiptFooter || 'Thank you for dining with us!'] : []),
                    ];
                    const res = await fetch('/api/v1/comms/sendqon', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        recipient: receiptOrder.customerName || 'Guest',
                        phone,
                        template: 'RECEIPT',
                        summary: designerSummary || lines.join('\n'),
                      }),
                    });
                    const d = await res.json().catch(() => ({}));
                    if (res.ok && d.context) onRefresh(d.context);
                    if (res.ok && d.status === 'SENT') {
                      showToast('ok', `WhatsApp bill ${receiptOrder.orderNumber} sent.`);
                      setReceiptOrder(null);
                    } else {
                      showToast('err', d.message || 'WhatsApp bill not sent — check WhatsApp/Sendqon settings.');
                    }
                  }}
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>WhatsApp Bill</span>
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  setReceiptPrintState('printing');
                  const job = await hardwareHub.printOrderReceipt(receiptOrder, ctx.branchName, {
                    width: receiptWidth,
                    openOsPrint: false,
                    interactivePairing: true,
                    zatcaActive,
                    logoUrl: ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl || '',
                    businessName: ctx.businessProfile?.businessName || ctx.enterpriseProfile?.legalName || ctx.branchName,
                    receiptFooter: ctx.businessProfile?.receiptFooter || ctx.enterpriseProfile?.receiptFooter || '',
                    isTaxFree: ctx.enterpriseProfile?.taxMode === 'NONE' || ctx.businessProfile?.taxAuthority === 'NONE',
                    ntn: ctx.businessProfile?.ntn || ctx.enterpriseProfile?.ntnNumber || '',
                    strn: ctx.businessProfile?.strn || ctx.enterpriseProfile?.strnNumber || '',
                  });
                  setReceiptPrintState(job.printStatus === 'PRINTED' ? 'printed' : 'failed');
                  showToast(job.printStatus === 'PRINTED' ? 'ok' : 'err', `${receiptWidth} Print: ${job.statusMessage}`);
                }}
                className="flex-1 min-h-[44px] px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-4 h-4 text-emerald-400" />
                <span>{receiptPrintState === 'printed' ? `Reprint Receipt (${receiptWidth})` : receiptPrintState === 'printing' ? 'Printing…' : `Print Receipt (${receiptWidth})`}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const job = await hardwareHub.printKitchenKot(
                    {
                      orderNumber: receiptOrder.orderNumber,
                      channel: receiptOrder.channel,
                      tableName: receiptOrder.tableName,
                      waiterOrCashier: ctx.user?.name || 'Till 01',
                      items: receiptOrder.items,
                      orderNote: receiptOrder.orderNote,
                    },
                    ctx.branchName,
                    { interactivePairing: true }
                  );
                  showToast(job.printStatus === 'PRINTED' ? 'ok' : 'err', `KOT ${receiptOrder.orderNumber}: ${job.statusMessage}`);
                }}
                className="px-3 min-h-[44px] border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg flex items-center justify-center cursor-pointer whitespace-nowrap"
              >
                Print KOT
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CORE-03 Partial Line-Item & Full Refund Drawer */}
      {refundTargetOrder && (
        <PartialLineItemRefundDrawer
          ctx={ctx}
          order={refundTargetOrder}
          onClose={() => setRefundTargetOrder(null)}
          onRefresh={onRefresh}
          onNotify={(kind, msg) => showToast(kind, msg)}
        />
      )}

      {/* CORE-01 Slide-Over Cash Events Drawer */}
      <CashEventsSlideOverDrawer
        ctx={ctx}
        open={cashEventsDrawerOpen}
        onClose={() => setCashEventsDrawerOpen(false)}
        onRefresh={onRefresh}
        onNotify={(kind, msg) => showToast(kind, msg)}
      />

      {/* CORE-05 Standalone Udhaar Due Collection Modal */}
      <StandaloneDueCollectionModal
        ctx={ctx}
        open={khataCollectOpen}
        initialCustomerId={khataCollectCustomerId}
        onClose={() => setKhataCollectOpen(false)}
        onRefresh={onRefresh}
        onNotify={(kind, msg) => showToast(kind, msg)}
      />

      {/* CORE-05 Customer Khata Ledger & Statement Drawer */}
      <CustomerKhataLedgerDrawer
        customer={ctx.customers.find((c) => c.id === khataLedgerCustomerId) || null}
        branchName={ctx.branchName}
        open={Boolean(khataLedgerCustomerId)}
        onClose={() => setKhataLedgerCustomerId(null)}
        onRefresh={onRefresh}
        onOpenCollectDue={(cid) => {
          setKhataLedgerCustomerId(null);
          setKhataCollectCustomerId(cid);
          setKhataCollectOpen(true);
        }}
        onNotify={(kind, msg) => showToast(kind, msg)}
      />

      {/* Secondary Customer Pole Display Modal (M-05) */}
      {customerDisplayOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-[#0B1120] border border-slate-700 rounded-2xl overflow-hidden text-white">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-emerald-400">Secondary Customer Pole Display (M-05)</p>
                <h3 className="text-xl font-bold">{ctx.branchName} · Welcome</h3>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`?view=pole-display&tenantId=${encodeURIComponent(ctx.tenantId || 'rektrs-flagship')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors"
                >
                  Open Live 2nd Screen
                </a>
                <button type="button" onClick={() => setCustomerDisplayOpen(false)} className="p-2 hover:bg-slate-800 rounded-lg cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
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
                  {taxConfigured && (
                  <div className="flex justify-between text-sm text-blue-300">
                    <span>Pay Digital ({digitalTaxRateLabel} Tax vs {cashTaxRateLabel} Cash)</span>
                    <span className="font-mono-tabular">
                      {formatPKR(digitalTaxCompare)}
                    </span>
                  </div>
                  )}
                  <div className="flex justify-between text-2xl font-bold text-white border-t border-slate-800 pt-3 font-mono-tabular">
                    <span>{taxConfigured ? 'Digital Total' : 'Total'}</span>
                    <span className="text-emerald-400">
                      {formatPKR(netSubtotalPaisa + digitalTaxCompare + deliveryFeePaisa)}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 bg-emerald-950/50 border border-emerald-500/40 rounded-xl flex items-center gap-3">
                  <div className="bg-white p-1 rounded shrink-0">
                    <QrCodeCanvas
                      value={`RAAST-CONFIGURE-IN-SETTINGS?amount=${((netSubtotalPaisa + digitalTaxCompare + deliveryFeePaisa) / 100).toFixed(2)}&branch=${encodeURIComponent(ctx.branchName)}`}
                      size={64}
                      label="Scan Raast QR"
                    />
                  </div>
                  <div className="text-xs">
                    <p className="font-bold text-emerald-300">{taxConfigured && potentialDigitalSavingsPaisa > 0 ? `Scan Raast / JazzCash to Save ${formatPKR(potentialDigitalSavingsPaisa)} Tax` : 'Scan Raast / JazzCash to Pay'}</p>
                    <p className="text-slate-400 mt-0.5">Instant POS receipt confirmation</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Inline Quick-Add Loyalty / Khata Guest Modal */}
      {quickGuestOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Quick Add Loyalty / Khata Guest</h3>
              <button type="button" onClick={() => setQuickGuestOpen(false)} className="p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                autoFocus
                value={quickGuestName}
                onChange={(e) => setQuickGuestName(e.target.value)}
                placeholder="Guest full name..."
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
              />
              <input
                type="text"
                value={quickGuestPhone}
                onChange={(e) => setQuickGuestPhone(e.target.value)}
                placeholder="Customer phone"
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setQuickGuestOpen(false)} className="px-3.5 py-2 border border-slate-200 rounded-lg text-xs font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={quickGuestBusy || !quickGuestName.trim() || !quickGuestPhone.trim()}
                onClick={async () => {
                  setQuickGuestBusy(true);
                  try {
                    const res = await fetch('/api/v1/customers/create', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ name: quickGuestName.trim(), phone: quickGuestPhone.trim() }),
                    });
                    const data = (await res.json()) as SystemContextPayload & { message?: string };
                    if (!res.ok) {
                      showToast('err', data.message || 'Could not add guest');
                      return;
                    }
                    onRefresh(data);
                    if (data.customers[0]?.id) {
                      setSelectedCustomerId(data.customers[0].id);
                    }
                    setQuickGuestName('');
                    setQuickGuestPhone('');
                    setQuickGuestOpen(false);
                    showToast('ok', `Added & attached ${data.customers[0]?.name || 'Guest'}`);
                  } finally {
                    setQuickGuestBusy(false);
                  }
                }}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                {quickGuestBusy ? 'Saving...' : 'Save & Attach Guest'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dine-In Table Transfer & Check Merge Modal */}
      {tableTransferOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-base font-bold text-slate-900">Dine-In Table Transfer &amp; Check Merge</h3>
                <p className="text-xs text-slate-500">Move an occupied check to a free table or combine two open checks</p>
              </div>
              <button type="button" onClick={() => setTableTransferOpen(false)} className="p-1.5 hover:bg-slate-200 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setTransferMode('TRANSFER')}
                  className={`py-2 rounded-md cursor-pointer flex items-center justify-center gap-1.5 ${
                    transferMode === 'TRANSFER' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  <span>Move Table</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTransferMode('MERGE')}
                  className={`py-2 rounded-md cursor-pointer flex items-center justify-center gap-1.5 ${
                    transferMode === 'MERGE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <Merge className="w-3.5 h-3.5" />
                  <span>Merge Checks</span>
                </button>
              </div>

              {(() => {
                const activeTableObj = ctx.tables.find((t) => t.id === selectedTableId);
                const sourceOrder = (transferSourceOrderId
                  ? ctx.orders.find((o) => o.id === transferSourceOrderId && (o.status === 'HELD' || o.status === 'FIRED'))
                  : undefined) || (activeTableObj?.activeOrderId
                  ? ctx.orders.find((o) => o.id === activeTableObj.activeOrderId && (o.status === 'HELD' || o.status === 'FIRED'))
                  : heldOrFiredOrders[0]);

                if (!sourceOrder) {
                  return <p className="text-xs text-slate-500 py-4 text-center">No active open Dine-In check selected to transfer or merge.</p>;
                }

                if (transferMode === 'TRANSFER') {
                  const freeTables = ctx.tables.filter((t) => t.status === 'FREE');
                  return (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-600">
                        Transferring <strong className="text-slate-900">{sourceOrder.orderNumber}</strong> ({activeTableObj?.name || sourceOrder.tableName || 'Counter'}) to:
                      </p>
                      {freeTables.length === 0 ? (
                        <p className="text-xs text-amber-700">No FREE tables currently available on the floor.</p>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          {freeTables.map((ft) => (
                            <button
                              key={ft.id}
                              type="button"
                              disabled={transferBusy}
                              onClick={async () => {
                                setTransferBusy(true);
                                try {
                                  const res = await fetch(`/api/v1/orders/${sourceOrder.id}/transfer-table`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ targetTableId: ft.id }),
                                  });
                                  const data = await res.json();
                                  if (!res.ok) {
                                    showToast('err', data.message || 'Table transfer failed');
                                    return;
                                  }
                                  onRefresh(data.context);
                                  setSelectedTableId(ft.id);
                                  setTableTransferOpen(false);
                                  showToast('ok', `Moved ${sourceOrder.orderNumber} to ${ft.name}`);
                                } finally {
                                  setTransferBusy(false);
                                }
                              }}
                              className="p-3 bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-400 rounded-lg text-left cursor-pointer"
                            >
                              <p className="text-xs font-bold text-slate-900">{ft.name}</p>
                              <p className="text-[11px] text-slate-500">{ft.zone} · {ft.seats} seats</p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }

                const otherOpen = heldOrFiredOrders.filter((o) => o.id !== sourceOrder.id);
                return (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-600">
                      Merge another open check into <strong className="text-slate-900">{sourceOrder.orderNumber}</strong> ({sourceOrder.tableName || sourceOrder.channel}):
                    </p>
                    {otherOpen.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3">Hold or fire a second check first to merge checks.</p>
                    ) : (
                      <div className="space-y-2">
                        {otherOpen.map((other) => (
                          <button
                            key={other.id}
                            type="button"
                            disabled={transferBusy}
                            onClick={async () => {
                              setTransferBusy(true);
                              try {
                                const res = await fetch('/api/v1/orders/merge', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ sourceOrderId: other.id, targetOrderId: sourceOrder.id }),
                                });
                                const data = await res.json();
                                if (!res.ok) {
                                  showToast('err', data.message || 'Check merge failed');
                                  return;
                                }
                                onRefresh(data.context);
                                setTableTransferOpen(false);
                                showToast('ok', `Merged ${other.orderNumber} into ${sourceOrder.orderNumber}`);
                              } finally {
                                setTransferBusy(false);
                              }
                            }}
                            className="w-full p-3 bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-400 rounded-lg flex items-center justify-between text-left cursor-pointer"
                          >
                            <div>
                              <p className="text-xs font-bold text-slate-900">
                                {other.orderNumber} · {other.tableName || other.channel}
                              </p>
                              <p className="text-[11px] text-slate-500">{other.items.length} line(s)</p>
                            </div>
                            <span className="text-xs font-mono-tabular font-bold text-emerald-700">
                              +{formatPKR(other.totalPaisa)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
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
            if (/^ZB-GC-/i.test(code) || /^REK-GC-/i.test(code)) {
              setSelectedMethod('GIFT_CARD');
              setTenderRef(code.toUpperCase());
              showToast('ok', 'Gift card code scanned — enter its 4-digit PIN to redeem');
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
