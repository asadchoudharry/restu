import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  CreditCard,
  Factory,
  Gift,
  Layers,
  Printer,
  RefreshCw,
  Activity,
  Globe,
  ShieldAlert,
  Store,
  Truck,
  Wifi,
  Crown,
  Flame,
  Leaf,
  Boxes,
  FlaskConical,
  Scale,
  Landmark,
  GraduationCap,
  FileSignature,
  BookOpenCheck,
  FileCheck2,
} from 'lucide-react';
import type {
  BusinessProfileConfig,
  EventBooking,
  FranchiseBranchConfig,
  GiftCard,
  ReceiptTemplateId,
  SystemContextPayload,
} from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import {
  printStockTransferA4,
  printStockTransferThermal,
  receiptPrinterFor,
  resolveWarehouseLabel,
  stockDirectionLabel,
  stockMovementTypeLabel,
  stockTransferDirection,
  stockTransferStatusLabel,
} from '../utils/transferPrint.ts';
import { OperationsControlDeck } from './OperationsControlDeck.tsx';
import { TableQrAndExpoHub } from './TableQrAndExpoHub.tsx';
import { CateringAndCommissaryHub } from './CateringAndCommissaryHub.tsx';
import { HrPayrollHub } from './HrPayrollHub.tsx';
import { ReservationsWaitlistHub } from './ReservationsWaitlistHub.tsx';
import { HaccpFoodSafetyHub } from './HaccpFoodSafetyHub.tsx';
import { EquipmentUtilityHub } from './EquipmentUtilityHub.tsx';
import { GuestExperienceTipsHub } from './GuestExperienceTipsHub.tsx';
import { FranchiseBoardroomHub } from './FranchiseBoardroomHub.tsx';
import { TreasuryReconciliationHub } from './TreasuryReconciliationHub.tsx';
import { ShiftHandoverAuditHub } from './ShiftHandoverAuditHub.tsx';
import { StaffPerformanceLaborHub } from './StaffPerformanceLaborHub.tsx';
import { CrmChurnLoyaltyHub } from './CrmChurnLoyaltyHub.tsx';
import { KitchenSlaThrottleHub } from './KitchenSlaThrottleHub.tsx';
import { WasteSustainabilityHub } from './WasteSustainabilityHub.tsx';
import { MenuAbUpsellHub } from './MenuAbUpsellHub.tsx';
import { CashflowPaymentsHub } from './CashflowPaymentsHub.tsx';
import { StaffTrainingSopHub } from './StaffTrainingSopHub.tsx';
import { BanquetProposalsHub } from './BanquetProposalsHub.tsx';
import { KdsRecipeGuidesHub } from './KdsRecipeGuidesHub.tsx';
import { ProductionReadinessHub } from './ProductionReadinessHub.tsx';
import { LicenseComplianceVaultHub } from './LicenseComplianceVaultHub.tsx';
import { MasterOperationsSuiteHub } from './MasterOperationsSuiteHub.tsx';
import { flushOfflineLanQueue, getLanHubConfig, getOfflineLanQueue, pingLanHub, saveLanHubConfig } from '../utils/offlineQueue.ts';

type HubTab = 'FRANCHISE' | 'EVENTS' | 'BRANDING' | 'GIFT_CARDS' | 'LAN_SYNC' | 'WAREHOUSE' | 'OPS_CONTROLS' | 'AI_BI' | 'TABLE_QR_EXPO' | 'CATERING_COMMISSARY' | 'HR_PAYROLL' | 'PROCUREMENT_AP' | 'RESERVATIONS_WAITLIST' | 'HACCP_SAFETY' | 'EQUIPMENT_UTILITY' | 'GUEST_EXPERIENCE_TIPS' | 'PRICEBOOK_PROMOS' | 'FRANCHISE_BOARDROOM' | 'TREASURY_RECON' | 'SHIFT_AUDIT' | 'STAFF_PERFORMANCE' | 'MARGIN_AUDIT' | 'CRM_CHURN' | 'KITCHEN_SLA' | 'WASTE_SUSTAINABILITY' | 'MENU_AB_UPSELL' | 'SUPPLIER_RFQ_PORTAL' | 'CASHFLOW_PAYMENTS' | 'STAFF_TRAINING_SOP' | 'BANQUET_PROPOSALS_MILESTONES' | 'KDS_RECIPE_ALLERGEN_GUIDES' | 'BANK_REGISTRY' | 'LICENSE_COMPLIANCE_VAULT' | 'MASTER_OPS_SUITE';

export type HubSection =
  | 'FRANCHISE_BRANCHES'
  | 'WAREHOUSE_STOCK'
  | 'FINANCE_TREASURY'
  | 'EVENTS_CATERING'
  | 'BRAND_LOYALTY_GUEST'
  | 'SAFETY_COMPLIANCE'
  | 'IMPORT_EXPORT_LAN'
  | 'BRANCH_FLOOR_OPS'
  | 'HR_TEAM'
  | 'MENU_INTELLIGENCE';

interface EnterpriseSuiteHubViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  initialTab?: HubTab;
  /** Sidebar section: when set, only that department's tabs render. */
  section?: HubSection;
  /** Render inside another scroll container (Warehouse ERP page). */
  embedded?: boolean;
}

interface GiftCardRegistryPayload {
  totalCards: number;
  activeCards: number;
  frozenCards: number;
  totalIssuedPaisa: number;
  totalRedeemedPaisa: number;
  outstandingLiabilityPaisa: number;
  cards: GiftCard[];
}

interface RoyaltyStatementResult {
  statement: {
    branchCode: string;
    branchName: string;
    franchiseeName: string;
    periodLabel: string;
    netSalesPaisa: number;
    royaltyPaisa: number;
    marketingFundPaisa: number;
    totalPayablePaisa: number;
    journalLines: { accountCode: string; accountName: string; debitPaisa: number; creditPaisa: number }[];
  };
  journalId?: string;
}

interface WarehouseSummaryPayload {
  warehouses: { id: string; code: string; name: string; type: string; temperatureZone: string; active: boolean }[];
  balances: { warehouseId: string; ingredientId: string; qtyOnHand: number; avgCostPaisa: number }[];
  transfers: {
    id: string;
    transferNo: string;
    fromWarehouseId: string;
    toWarehouseId: string;
    kind?: string;
    status: string;
    requestedBy?: string;
    approvedBy?: string;
    issuedBy?: string;
    receivedBy?: string;
    createdAt?: string;
    totalValuePaisa: number;
    transitVariancePaisa: number;
    lines: { ingredientId: string; ingredientName: string; unit: string; requestedQty: number; issuedQty: number; receivedQty: number }[];
  }[];
  productionBatches: {
    id: string;
    batchNo: string;
    outputName: string;
    outputQty: number;
    outputUnit: string;
    totalBatchCostPaisa: number;
    lotNumber: string;
    expiryDate: string;
  }[];
  rtvNotes: {
    id: string;
    rtvNumber: string;
    supplierName: string;
    ingredientName: string;
    qty: number;
    unit: string;
    totalPaisa: number;
    reason: string;
  }[];
}

interface FraudRadarPayload {
  riskScore: number;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  signals: { code: string; severity: string; title: string; detail: string }[];
}

const RECEIPT_TEMPLATE_META: { id: ReceiptTemplateId; title: string; subtitle: string }[] = [
  { id: 'STANDARD_80MM', title: 'Standard 80mm', subtitle: 'Balanced dine-in & takeaway thermal slip' },
  { id: 'COMPACT_58MM', title: 'Compact 58mm', subtitle: 'Bluetooth handheld & mobile printer layout' },
  { id: 'GST_FISCAL_80MM', title: 'GST Fiscal 80mm', subtitle: 'Full legal name, NTN/STRN & PRA/FBR QR' },
  { id: 'NO_TAX_CLEAN_80MM', title: 'Without-Tax Clean 80mm', subtitle: 'Zero-tax non-filer slip, hides NTN/STRN' },
  { id: 'A4_CATERING_INVOICE', title: 'A4 Catering Invoice', subtitle: 'Wide corporate & event banquet invoice' },
];

const SECTION_META: Record<HubSection, { title: string; categories: string[]; firstTab: HubTab }> = {
  FRANCHISE_BRANCHES: { title: 'Franchise & Branches', categories: ['FRANCHISE_DEPT'], firstTab: 'FRANCHISE' },
  WAREHOUSE_STOCK: { title: 'Warehouse & Inventory', categories: ['WAREHOUSE_INV_DEPT'], firstTab: 'WAREHOUSE' },
  FINANCE_TREASURY: { title: 'Finance & Treasury', categories: ['FINANCE_DEPT'], firstTab: 'BANK_REGISTRY' },
  EVENTS_CATERING: { title: 'Events & Catering', categories: ['EVENTS_CATERING_DEPT'], firstTab: 'EVENTS' },
  BRAND_LOYALTY_GUEST: { title: 'Brand, Loyalty & Guest', categories: ['BRAND_GUEST_DEPT'], firstTab: 'GIFT_CARDS' },
  SAFETY_COMPLIANCE: { title: 'Safety & Compliance', categories: ['SAFETY_COMPLIANCE_DEPT'], firstTab: 'HACCP_SAFETY' },
  IMPORT_EXPORT_LAN: { title: 'Import, Export & LAN', categories: ['IMPORT_EXPORT_LAN_DEPT'], firstTab: 'LAN_SYNC' },
  BRANCH_FLOOR_OPS: { title: 'Branch & Floor Ops', categories: ['BRANCH_FLOOR_DEPT'], firstTab: 'TABLE_QR_EXPO' },
  HR_TEAM: { title: 'Human Resources', categories: ['HR_DEPT'], firstTab: 'HR_PAYROLL' },
  MENU_INTELLIGENCE: { title: 'Menu Intelligence', categories: ['AI_BI_DEPT'], firstTab: 'MENU_AB_UPSELL' },
};

export const EnterpriseSuiteHubView: React.FC<EnterpriseSuiteHubViewProps> = ({
  ctx,
  onRefresh,
  initialTab,
  section,
  embedded = false,
}) => {
  type HubCategoryId =
    | 'HR_DEPT'
    | 'FRANCHISE_DEPT'
    | 'BRANCH_FLOOR_DEPT'
    | 'SUPPLIER_PROC_DEPT'
    | 'WAREHOUSE_INV_DEPT'
    | 'FINANCE_DEPT'
    | 'EVENTS_CATERING_DEPT'
    | 'AI_BI_DEPT'
    | 'BRAND_GUEST_DEPT'
    | 'SAFETY_COMPLIANCE_DEPT'
    | 'IMPORT_EXPORT_LAN_DEPT';

  const [activeTab, setActiveTab] = useState<HubTab>(initialTab || (section ? SECTION_META[section].firstTab : 'FRANCHISE'));
  const [activeCategory, setActiveCategory] = useState<HubCategoryId>(
    (section ? SECTION_META[section].categories[0] : 'FRANCHISE_DEPT') as HubCategoryId,
  );
  const [lanCfg, setLanCfg] = useState(() => getLanHubConfig());
  const [lanPingResult, setLanPingResult] = useState<{ ok: boolean; targetUrl: string; latencyMs: number; error?: string } | null>(null);
  const [netCfg, setNetCfg] = useState(() => ({ routerIp: ctx.enterprise?.networkSettings?.routerIp || '', hubLanUrl: ctx.enterprise?.networkSettings?.hubLanUrl || '', wanUrl: ctx.enterprise?.networkSettings?.wanUrl || '', dhcpReserved: Boolean(ctx.enterprise?.networkSettings?.dhcpReserved), edgeToken: ctx.enterprise?.networkSettings?.edgeTokenSource === 'override' ? ctx.enterprise?.networkSettings?.edgeToken || '' : '' }));
  const [wanPingResult, setWanPingResult] = useState<{ ok: boolean; latencyMs: number; error?: string } | null>(null);
  const [enabledFeatureIds, setEnabledFeatureIds] = useState<string[] | null>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/v1/feature-modules/overview', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (alive && json?.ok && Array.isArray(json.enabledFeatureIds)) {
          setEnabledFeatureIds(json.enabledFeatureIds);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  // --- Franchise & Branches ---
  const [branches, setBranches] = useState<FranchiseBranchConfig[]>([]);
  const [branchCode, setBranchCode] = useState('');
  const [branchName, setBranchName] = useState('');
  const [branchCity, setBranchCity] = useState('');
  const [isFranchise, setIsFranchise] = useState(true);
  const [franchiseeName, setFranchiseeName] = useState('');
  const [royaltyPct, setRoyaltyPct] = useState('');
  const [marketingFundPct, setMarketingFundPct] = useState('');
  const [branchTaxMode, setBranchTaxMode] = useState<'GST_DUAL' | 'VAT_FLAT' | 'NONE'>('GST_DUAL');
  const [royaltyBranchId, setRoyaltyBranchId] = useState('');
  const [royaltyPeriod, setRoyaltyPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [royaltyGrossPkr, setRoyaltyGrossPkr] = useState('');
  const [royaltyDiscountPkr, setRoyaltyDiscountPkr] = useState('');
  const [royaltyResult, setRoyaltyResult] = useState<RoyaltyStatementResult | null>(null);

  // --- Events & Banquets ---
  const [events, setEvents] = useState<EventBooking[]>([]);
  const [evtClientName, setEvtClientName] = useState('');
  const [evtClientPhone, setEvtClientPhone] = useState('');
  const [evtType, setEvtType] = useState<EventBooking['eventType']>('WEDDING');
  const [evtVenue, setEvtVenue] = useState('');
  const [evtDate, setEvtDate] = useState(new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10));
  const [evtStart, setEvtStart] = useState('19:00');
  const [evtEnd, setEvtEnd] = useState('23:00');
  const [evtGuests, setEvtGuests] = useState('');
  const [evtPriceHeadPkr, setEvtPriceHeadPkr] = useState('');
  const [evtAdvancePkr, setEvtAdvancePkr] = useState('');
  const [evtNotes, setEvtNotes] = useState('');

  // --- Business Profile, Tax / Without-Tax & 5 Receipt Templates ---
  const [profile, setProfile] = useState<BusinessProfileConfig | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string>('');
  const [previewTemplate, setPreviewTemplate] = useState<ReceiptTemplateId>('STANDARD_80MM');

  // --- Gift Cards & Liability Registry ---
  const [gcRegistry, setGcRegistry] = useState<GiftCardRegistryPayload | null>(null);
  const [gcRecipient, setGcRecipient] = useState('');
  const [gcAmountPkr, setGcAmountPkr] = useState('');
  const [gcMethod, setGcMethod] = useState<'CASH' | 'CARD' | 'RAAST'>('CASH');
  const [gcTheme, setGcTheme] = useState<'EMERALD_CLASSIC' | 'GOLD_VIP' | 'EID_FESTIVE' | 'CORPORATE_BLACK'>('EMERALD_CLASSIC');
  const [gcTemplateName, setGcTemplateName] = useState('');
  const [gcExpiresAt, setGcExpiresAt] = useState('');

  // --- Offline LAN Sync ---
  const [lanStatus, setLanStatus] = useState<{ online: boolean; tenantId: string; syncedTransactionsCount: number; serverTime: string } | null>(null);
  const [lanDeviceId, setLanDeviceId] = useState('');
  const [lanEntityType, setLanEntityType] = useState<'ORDER' | 'KDS_BUMP' | 'STOCK_ADJUSTMENT'>('ORDER');
  const [lanIdempKey, setLanIdempKey] = useState(`lan-${Date.now()}`);
  const [lanOutcome, setLanOutcome] = useState<{ accepted: string[]; duplicates: string[]; rejected: { idempotencyKey: string; reason: string }[]; syncedTotal: number } | null>(null);

  // --- Stock transfers ---
  const [whData, setWhData] = useState<WarehouseSummaryPayload | null>(null);
  const [fraudRadar, setFraudRadar] = useState<FraudRadarPayload | null>(null);
  const [newWhCode, setNewWhCode] = useState('');
  const [newWhName, setNewWhName] = useState('');
  const [newWhType, setNewWhType] = useState<'MAIN_STORE' | 'KITCHEN_STORE' | 'CENTRAL_KITCHEN' | 'COLD_ROOM' | 'BAR'>('COLD_ROOM');
  const [trfFromWh, setTrfFromWh] = useState('');
  const [trfToWh, setTrfToWh] = useState('');
  const [trfIngId, setTrfIngId] = useState(ctx.ingredients[0]?.id || '');
  const [trfQty, setTrfQty] = useState('');
  const [prodOutputName, setProdOutputName] = useState('');
  const [prodIngId, setProdIngId] = useState(ctx.ingredients[0]?.id || '');
  const [prodInputQty, setProdInputQty] = useState('');
  const [prodOutputQty, setProdOutputQty] = useState('');
  const [rtvSupplier, setRtvSupplier] = useState('');
  const [rtvIngId, setRtvIngId] = useState(ctx.ingredients[0]?.id || '');
  const [rtvQty, setRtvQty] = useState('');
  const [rtvReason, setRtvReason] = useState('');

  const refreshContext = useCallback(async () => {
    try {
      const r = await fetch('/api/v1/session/context');
      if (r.ok) {
        const next = (await r.json()) as SystemContextPayload;
        onRefresh(next);
      }
    } catch {
      // ignore transient refresh failure
    }
  }, [onRefresh]);

  const loadTabData = useCallback(async (tab: HubTab) => {
    try {
      if (tab === 'FRANCHISE') {
        const r = await fetch('/api/v1/enterprise/branches');
        if (r.ok) {
          const data = (await r.json()) as { branches: FranchiseBranchConfig[] };
          setBranches(data.branches || []);
          if (!royaltyBranchId && data.branches?.[0]?.id) {
            setRoyaltyBranchId(data.branches[0].id);
          }
        }
      } else if (tab === 'EVENTS') {
        const r = await fetch('/api/v1/enterprise/events');
        if (r.ok) {
          const data = (await r.json()) as { events: EventBooking[] };
          setEvents(data.events || []);
        }
      } else if (tab === 'BRANDING') {
        const r = await fetch('/api/v1/enterprise/business-profile');
        if (r.ok) {
          const data = (await r.json()) as { profile: BusinessProfileConfig };
          setProfile(data.profile);
          setPreviewTemplate(data.profile.receiptTemplate);
          const pr = await fetch('/api/v1/enterprise/receipt-preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ templateId: data.profile.receiptTemplate }),
          });
          if (pr.ok) {
            const pdata = (await pr.json()) as { rendered: { plainText: string } };
            setReceiptPreview(pdata.rendered?.plainText || '');
          }
        }
      } else if (tab === 'GIFT_CARDS') {
        const r = await fetch('/api/v1/gift-cards/registry');
        if (r.ok) {
          setGcRegistry((await r.json()) as GiftCardRegistryPayload);
        }
      } else if (tab === 'LAN_SYNC') {
        const r = await fetch('/api/v1/sync/lan-status');
        if (r.ok) {
          setLanStatus(await r.json());
        }
      } else if (tab === 'WAREHOUSE') {
        const [wRes, fRes] = await Promise.all([
          fetch('/api/v1/warehouses'),
          fetch('/api/v1/analytics/fraud-radar'),
        ]);
        if (wRes.ok) {
          const wJson = (await wRes.json()) as WarehouseSummaryPayload;
          setWhData(wJson);
          if (wJson.warehouses?.length >= 2) {
            setTrfFromWh((prev) => prev || wJson.warehouses[0].id);
            setTrfToWh((prev) => prev || wJson.warehouses[1].id);
          }
        }
        if (fRes.ok) {
          setFraudRadar((await fRes.json()) as FraudRadarPayload);
        }
      }
    } catch {
      notify('err', 'Failed to load live module data from server.');
    }
  }, [royaltyBranchId]);

  useEffect(() => {
    void loadTabData(activeTab);
  }, [activeTab, loadTabData]);

  // --- Handlers ---
  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/enterprise/branches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branchCode,
          branchName,
          city: branchCity,
          isFranchise,
          franchiseeName: isFranchise ? franchiseeName : undefined,
          royaltyPct: Number(royaltyPct) || 0,
          marketingFundPct: Number(marketingFundPct) || 0,
          taxMode: branchTaxMode,
        }),
      });
      let data = await r.json();
      if (!r.ok && data.error === 'BRANCH_ADDON_CONFIRM_REQUIRED' && window.confirm(data.message + ' Continue?')) {
        const r2 = await fetch('/api/v1/enterprise/branches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            branchCode, branchName, city: branchCity, isFranchise,
            franchiseeName: isFranchise ? franchiseeName : undefined,
            royaltyPct: Number(royaltyPct) || 0, marketingFundPct: Number(marketingFundPct) || 0,
            taxMode: branchTaxMode, confirmExtraCharge: true,
          }),
        });
        data = await r2.json();
        if (!r2.ok) {
          notify('err', data.message || data.error || 'Could not create branch.');
          return;
        }
        setBranches(data.branches || []);
        if (data.branch?.id) setRoyaltyBranchId(data.branch.id);
        notify('ok', `Branch ${data.branch.branchCode} registered successfully.`);
        return;
      }
      if (!r.ok) {
        notify('err', data.message || data.error || 'Could not create branch.');
      } else {
        setBranches(data.branches || []);
        if (data.branch?.id) setRoyaltyBranchId(data.branch.id);
        notify('ok', `Branch ${data.branch.branchCode} registered successfully.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleComputeRoyalty = async (postJournal: boolean) => {
    if (!royaltyBranchId) {
      notify('err', 'Select or register a branch first.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/v1/enterprise/franchise/royalty-statement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branchId: royaltyBranchId,
          periodLabel: royaltyPeriod,
          grossSalesPaisa: Math.round((Number(royaltyGrossPkr) || 0) * 100),
          discountsPaisa: Math.round((Number(royaltyDiscountPkr) || 0) * 100),
          postJournal,
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Royalty calculation failed.');
      } else {
        setRoyaltyResult(data as RoyaltyStatementResult);
        notify('ok', postJournal ? `Royalty journal posted (${data.journalId}).` : 'Royalty statement calculated.');
        if (postJournal) await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/enterprise/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientName: evtClientName,
          clientPhone: evtClientPhone,
          eventType: evtType,
          venueHall: evtVenue,
          eventDate: evtDate,
          startTime: evtStart,
          endTime: evtEnd,
          guestCount: Number(evtGuests) || 0,
          pricePerHeadPaisa: Math.round((Number(evtPriceHeadPkr) || 0) * 100),
          advancePaidPaisa: Math.round((Number(evtAdvancePkr) || 0) * 100),
          menuNotes: evtNotes,
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Event booking failed.');
      } else {
        notify('ok', `Booked ${data.booking.eventNumber} for ${data.booking.clientName}.`);
        setEvtClientName('');
        await loadTabData('EVENTS');
        await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleEventPayment = async (booking: EventBooking, markCompleted: boolean) => {
    if (booking.balanceDuePaisa <= 0 && !markCompleted) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/enterprise/events/${booking.id}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountPaisa: booking.balanceDuePaisa,
          markCompleted,
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Payment failed.');
      } else {
        notify('ok', `Settled ${booking.eventNumber} (${data.booking.status}).`);
        await loadTabData('EVENTS');
        await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (nextProfile: BusinessProfileConfig, templateForPreview?: ReceiptTemplateId) => {
    setBusy(true);
    try {
      const r = await fetch('/api/v1/enterprise/business-profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextProfile),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Could not save business profile.');
      } else {
        setProfile(data.profile);
        const tpl = templateForPreview || data.profile.receiptTemplate;
        setPreviewTemplate(tpl);
        const pr = await fetch('/api/v1/enterprise/receipt-preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ templateId: tpl }),
        });
        if (pr.ok) {
          const pdata = (await pr.json()) as { rendered: { plainText: string } };
          setReceiptPreview(pdata.rendered?.plainText || '');
        }
        notify('ok', `Saved Business Profile (${data.profile.taxMode === 'NONE' ? 'Without-Tax Mode Active' : data.profile.taxMode}).`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewTemplate = async (tpl: ReceiptTemplateId) => {
    setPreviewTemplate(tpl);
    if (profile) {
      setProfile({ ...profile, receiptTemplate: tpl });
    }
    const pr = await fetch('/api/v1/enterprise/receipt-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: tpl }),
    });
    if (pr.ok) {
      const pdata = (await pr.json()) as { rendered: { plainText: string } };
      setReceiptPreview(pdata.rendered?.plainText || '');
    }
  };

  const handleIssueGiftCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/gift-cards/issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issuedTo: gcRecipient,
          amountPaisa: Math.round((Number(gcAmountPkr) || 0) * 100),
          paymentMethod: gcMethod,
          brandTheme: gcTheme,
          templateName: gcTemplateName,
          expiresAt: gcExpiresAt || undefined,
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Gift card issuance failed.');
      } else {
        notify('ok', `Gift card issued to ${data.card.issuedTo}. Code: ${data.issuedCode} · PIN: ${data.issuedPin} — shown only once.`);
        setGcRecipient('');
        await loadTabData('GIFT_CARDS');
        if (data.context) onRefresh(data.context);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGiftCardStatus = async (code: string, status: 'ACTIVE' | 'FROZEN' | 'VOIDED') => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/gift-cards/${encodeURIComponent(code)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.error || 'Status update failed.');
      } else {
        setGcRegistry(data.registry);
        notify('ok', `Gift card marked ${status}.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePushLanBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/sync/lan-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              idempotencyKey: lanIdempKey,
              deviceId: lanDeviceId,
              entityType: lanEntityType,
              createdAt: new Date().toISOString(),
              payload: { source: 'LAN_UI_SYNC', syncedAt: new Date().toISOString() },
            },
          ],
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'LAN sync failed.');
      } else {
        setLanOutcome(data);
        setLanIdempKey(`lan-${Date.now()}`);
        await loadTabData('LAN_SYNC');
        notify('ok', `LAN Batch synced: ${data.accepted.length} accepted, ${data.duplicates.length} duplicate(s).`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/warehouses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: newWhCode, name: newWhName, type: newWhType }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Could not create warehouse.');
      } else {
        notify('ok', `Created warehouse ${data.warehouse.code}.`);
        await loadTabData('WAREHOUSE');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/warehouses/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromWarehouseId: trfFromWh,
          toWarehouseId: trfToWh,
          kind: 'KITCHEN_REQUISITION',
          lines: [{ ingredientId: trfIngId, requestedQty: Number(trfQty) || 0 }],
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Transfer requisition failed.');
      } else {
        notify('ok', `Created ${data.transfer.transferNo} requisition.`);
        await loadTabData('WAREHOUSE');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTransferStep = async (id: string, step: 'approve' | 'issue' | 'receive') => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/warehouses/transfers/${id}/${step}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || `Transfer ${step} failed.`);
      } else {
        notify('ok', `Transfer ${data.transfer.transferNo} ${step === 'approve' ? 'approved' : step === 'issue' ? 'dispatched (in transit)' : 'received at destination'}.`);
        await loadTabData('WAREHOUSE');
        if (step === 'receive') await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCentralProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/warehouses/production', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outputName: prodOutputName,
          inputs: [{ ingredientId: prodIngId, qtyUsed: Number(prodInputQty) || 0 }],
          outputQty: Number(prodOutputQty) || 0,
          outputUnit: 'kg',
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Production batch failed.');
      } else {
        notify('ok', `Produced ${data.batch.batchNo}: ${data.batch.outputQty}${data.batch.outputUnit} ${data.batch.outputName}.`);
        await loadTabData('WAREHOUSE');
        await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRtvDebitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/warehouses/rtv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierName: rtvSupplier,
          warehouseId: trfFromWh || 'wh-main',
          ingredientId: rtvIngId,
          qty: Number(rtvQty) || 0,
          reason: rtvReason,
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'RTV Debit Note failed.');
      } else {
        notify('ok', `Posted ${data.rtvNote.rtvNumber} (${formatPKR(data.rtvNote.totalPaisa)}).`);
        await loadTabData('WAREHOUSE');
        await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const categories: Array<{ id: HubCategoryId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'FRANCHISE_DEPT', label: 'Franchise & Multi-Branch', icon: Building2 },
    { id: 'BRANCH_FLOOR_DEPT', label: 'Branch & Floor Ops', icon: Flame },
    { id: 'HR_DEPT', label: 'Human Resources (HR)', icon: GraduationCap },
    { id: 'WAREHOUSE_INV_DEPT', label: 'Warehouse & Inventory', icon: Factory },
    { id: 'FINANCE_DEPT', label: 'Finance & Treasury', icon: Landmark },
    { id: 'EVENTS_CATERING_DEPT', label: 'Events & Catering', icon: Calendar },
    { id: 'AI_BI_DEPT', label: 'Menu Intelligence', icon: Activity },
    { id: 'BRAND_GUEST_DEPT', label: 'Brand, Loyalty & Guest', icon: Crown },
    { id: 'SAFETY_COMPLIANCE_DEPT', label: 'Safety & Compliance', icon: ShieldAlert },
    { id: 'IMPORT_EXPORT_LAN_DEPT', label: 'Import, Export & LAN', icon: Wifi },
  ];

  const tabs: { id: HubTab; category: HubCategoryId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    // 1. Franchise & Multi-Branch
    { id: 'FRANCHISE', category: 'FRANCHISE_DEPT', label: 'Franchise & Branches', icon: Store },
    { id: 'FRANCHISE_BOARDROOM', category: 'FRANCHISE_DEPT', label: 'Royalty Billing & Boardroom', icon: Building2 },
    // 2. Branch & Floor Ops
    { id: 'TABLE_QR_EXPO', category: 'BRANCH_FLOOR_DEPT', label: 'Table QR, Expo & Multi-Branch', icon: Globe },
    { id: 'RESERVATIONS_WAITLIST', category: 'BRANCH_FLOOR_DEPT', label: 'Reservations & Waitlist', icon: Store },
    { id: 'KITCHEN_SLA', category: 'BRANCH_FLOOR_DEPT', label: 'Kitchen SLA & ETA Throttle', icon: Flame },
    { id: 'KDS_RECIPE_ALLERGEN_GUIDES', category: 'BRANCH_FLOOR_DEPT', label: 'KDS Recipes & Allergens', icon: BookOpenCheck },
    // 3. Human Resources (HR)
    { id: 'HR_PAYROLL', category: 'HR_DEPT', label: 'HR, Roster & Payroll', icon: Calendar },
    { id: 'STAFF_TRAINING_SOP', category: 'HR_DEPT', label: 'Staff Certs & SOP Compliance', icon: GraduationCap },
    { id: 'STAFF_PERFORMANCE', category: 'HR_DEPT', label: 'Staff Scorecards & Labor', icon: Activity },
    { id: 'SHIFT_AUDIT', category: 'HR_DEPT', label: 'Shift Handover & LP Audit', icon: ShieldAlert },
    // 5. Warehouse & Inventory
    { id: 'WAREHOUSE', category: 'WAREHOUSE_INV_DEPT', label: 'Warehouses, Transfers & Production', icon: Factory },
    { id: 'OPS_CONTROLS', category: 'WAREHOUSE_INV_DEPT', label: 'Period Lock & FEFO', icon: ShieldAlert },
    { id: 'WASTE_SUSTAINABILITY', category: 'WAREHOUSE_INV_DEPT', label: 'Food Waste & ESG Carbon', icon: Leaf },
    // 6. Finance & Treasury
    { id: 'BANK_REGISTRY', category: 'FINANCE_DEPT', label: 'Bank Accounts', icon: Landmark },
    { id: 'TREASURY_RECON', category: 'FINANCE_DEPT', label: 'Bank Recon, CIT & P&L', icon: CreditCard },
    { id: 'CASHFLOW_PAYMENTS', category: 'FINANCE_DEPT', label: 'Cash Flow & IBFT Batches', icon: Landmark },
    // 7. Events & Catering
    { id: 'BANQUET_PROPOSALS_MILESTONES', category: 'EVENTS_CATERING_DEPT', label: 'Banquet Proposals & E-Sign', icon: FileSignature },
    { id: 'EVENTS', category: 'EVENTS_CATERING_DEPT', label: 'Events & Banquets', icon: Calendar },
    { id: 'CATERING_COMMISSARY', category: 'EVENTS_CATERING_DEPT', label: 'Catering & Commissary', icon: Truck },
    // 8. AI Business Intelligence
    { id: 'MENU_AB_UPSELL', category: 'AI_BI_DEPT', label: 'Menu A/B & Upsell Engine', icon: FlaskConical },
    { id: 'CRM_CHURN', category: 'BRAND_GUEST_DEPT', label: 'Churn Radar & VIP Loyalty', icon: Crown },
    // 9. Brand, Loyalty & Guest
    { id: 'GIFT_CARDS', category: 'BRAND_GUEST_DEPT', label: 'Gift Cards & Liability', icon: Gift },
    { id: 'GUEST_EXPERIENCE_TIPS', category: 'BRAND_GUEST_DEPT', label: 'Guest Recovery & Tip-Pool', icon: Gift },
    // 10. Safety & Compliance
    { id: 'HACCP_SAFETY', category: 'SAFETY_COMPLIANCE_DEPT', label: 'HACCP Food Safety', icon: ShieldAlert },
    { id: 'EQUIPMENT_UTILITY', category: 'SAFETY_COMPLIANCE_DEPT', label: 'Equipment & Utilities', icon: Factory },
    { id: 'LICENSE_COMPLIANCE_VAULT', category: 'SAFETY_COMPLIANCE_DEPT', label: 'License & Compliance Vault', icon: FileCheck2 },
    // 11. Import, Export & LAN
    { id: 'LAN_SYNC', category: 'IMPORT_EXPORT_LAN_DEPT', label: 'Offline LAN Sync & Local IP', icon: Wifi },
    { id: 'MASTER_OPS_SUITE', category: 'BRAND_GUEST_DEPT', label: 'Online Ordering, Inbox & Reviews', icon: Globe },
  ];

  // Warehouse & Inventory has its own sidebar menu; do not duplicate it in Enterprise Suite.
  const sectionCategories = section
    ? categories.filter((c) => SECTION_META[section].categories.includes(c.id))
    : categories.filter((c) => c.id !== 'WAREHOUSE_INV_DEPT');
  const sectionTabs = section
    ? tabs.filter((t) => SECTION_META[section].categories.includes(t.category))
    : tabs.filter((t) => t.category !== 'WAREHOUSE_INV_DEPT');

  const isTabEnabled = (id: HubTab) =>
    enabledFeatureIds === null ||
    enabledFeatureIds.includes(id) ||
    id === 'BANK_REGISTRY' ||
    id === 'MASTER_OPS_SUITE' ||
    // Branch registry lives in Multi-Branch; franchise tab doubles as branch list.
    (id === 'FRANCHISE' && enabledFeatureIds.includes('BRANCH_REGISTRY'));

  const visibleCategoryTabs = sectionTabs.filter((t) => t.category === activeCategory && isTabEnabled(t.id));

  const handleSelectCategory = (catId: HubCategoryId) => {
    setActiveCategory(catId);
    const firstMatch =
      sectionTabs.find((t) => t.category === catId && isTabEnabled(t.id)) ||
      sectionTabs.find((t) => t.category === catId);
    if (firstMatch) {
      setActiveTab(firstMatch.id);
    }
  };

  return (
    <div className={embedded ? 'bg-slate-50 p-5 md:p-6' : 'h-full overflow-y-auto bg-slate-50 p-5 md:p-6'}>
      <div className="max-w-7xl mx-auto space-y-4">
        {/* Zill Bill Brand Header */}
        <div className="rounded-2xl bg-slate-950 text-white p-5 border border-slate-800 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-400">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded bg-emerald-500 text-slate-950">
                  Zill Bill Enterprise
                </span>
                <span className="text-xs text-slate-400 font-medium">{ctx.branchName}</span>
              </div>
              <h1 className="text-xl font-bold tracking-tight mt-0.5">
                {section ? SECTION_META[section].title : 'Enterprise Suite'}
              </h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
            <button
              type="button"
              onClick={() => void loadTabData(activeTab)}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Live Data
            </button>
          </div>
        </div>

        {/* Toast Banner */}
        {toast && (
          <div
            className={`px-4 py-3 rounded-xl text-sm font-medium flex items-center gap-2.5 border ${
              toast.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {toast.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertTriangle className="w-4 h-4 text-rose-600" />}
            <span>{toast.text}</span>
          </div>
        )}

        {/* 7-Pillar Category Navigation + Organized Sub-Tabs (AUD-ERP-003: wrap cleanly, no clipped strip) */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-2.5 space-y-2.5">
          {sectionCategories.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-100">
            {sectionCategories.map((cat) => {
              const Icon = cat.icon;
              const isCatActive = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleSelectCategory(cat.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap transition cursor-pointer ${
                    isCatActive
                      ? 'bg-slate-950 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${isCatActive ? 'text-emerald-400' : 'text-slate-400'}`} />
                  {cat.label}
                </button>
              );
            })}
          </div>
          )}
          {true && (
            <div className="flex flex-wrap gap-1.5">
              {visibleCategoryTabs.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer border ${
                      active
                        ? 'bg-emerald-50 text-emerald-900 border-emerald-300 shadow-2xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 ${active ? 'text-emerald-600' : 'text-slate-400'}`} />
                    {t.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* TAB 1: FRANCHISE & BRANCHES */}
        {activeTab === 'FRANCHISE' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={handleCreateBranch} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Register Branch or Franchise</h2>
                <p className="text-xs text-slate-500">Add company-owned outlets or royalty-bearing franchise partners.</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-700">
                  Branch Code
                  <input value={branchCode} onChange={(e) => setBranchCode(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  City
                  <input value={branchCity} onChange={(e) => setBranchCity(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-700">
                Branch Name
                <input value={branchName} onChange={(e) => setBranchName(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <div className="flex items-center justify-between bg-slate-50 px-3 py-2.5 rounded-lg border border-slate-200">
                <span className="text-xs font-semibold text-slate-800">Franchise Partner Outlet</span>
                <input type="checkbox" checked={isFranchise} onChange={(e) => setIsFranchise(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
              </div>
              {isFranchise && (
                <div className="grid grid-cols-3 gap-3">
                  <label className="col-span-3 sm:col-span-1 text-xs font-semibold text-slate-700">
                    Franchisee
                    <input value={franchiseeName} onChange={(e) => setFranchiseeName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Royalty %
                    <input type="number" step="0.5" value={royaltyPct} onChange={(e) => setRoyaltyPct(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Marketing %
                    <input type="number" step="0.5" value={marketingFundPct} onChange={(e) => setMarketingFundPct(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  </label>
                </div>
              )}
              <label className="block text-xs font-semibold text-slate-700">
                Branch Tax Regime
                <select value={branchTaxMode} onChange={(e) => setBranchTaxMode(e.target.value as 'GST_DUAL' | 'VAT_FLAT' | 'NONE')} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                  <option value="GST_DUAL">PRA Dual GST (16% Cash / 8% Digital)</option>
                  <option value="VAT_FLAT">Flat Tax / VAT</option>
                  <option value="NONE">Without-Tax Business (Non-Filer 0%)</option>
                </select>
              </label>
              <button disabled={busy} type="submit" className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-50">
                Save Branch Configuration
              </button>
            </form>

            <div className="space-y-5">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <h2 className="text-base font-bold text-slate-900">Franchise Royalty &amp; Marketing Statement</h2>
                <div className="grid grid-cols-2 gap-3">
                  <label className="col-span-2 text-xs font-semibold text-slate-700">
                    Select Branch
                    <select value={royaltyBranchId} onChange={(e) => setRoyaltyBranchId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                      <option value="">-- Choose Registered Branch --</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.branchCode} — {b.branchName} ({b.royaltyPct}% + {b.marketingFundPct}%)
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Period (YYYY-MM)
                    <input value={royaltyPeriod} onChange={(e) => setRoyaltyPeriod(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Gross Sales (PKR)
                    <input type="number" value={royaltyGrossPkr} onChange={(e) => setRoyaltyGrossPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  </label>
                  <label className="col-span-2 text-xs font-semibold text-slate-700">
                    Discounts (PKR)
                    <input type="number" value={royaltyDiscountPkr} onChange={(e) => setRoyaltyDiscountPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  </label>
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void handleComputeRoyalty(false)} className="flex-1 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">
                    Preview Statement
                  </button>
                  <button type="button" disabled={busy} onClick={() => void handleComputeRoyalty(true)} className="flex-1 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer">
                    Post Balanced GL Journal
                  </button>
                </div>
                {royaltyResult && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5">
                    <div className="flex justify-between"><span>Net Sales:</span><strong>{formatPKR(royaltyResult.statement.netSalesPaisa)}</strong></div>
                    <div className="flex justify-between"><span>Royalty Fee:</span><strong>{formatPKR(royaltyResult.statement.royaltyPaisa)}</strong></div>
                    <div className="flex justify-between"><span>Marketing Fund:</span><strong>{formatPKR(royaltyResult.statement.marketingFundPaisa)}</strong></div>
                    <div className="flex justify-between pt-1.5 border-t border-slate-200 text-sm"><span>Total Receivable:</span><strong className="text-emerald-700">{formatPKR(royaltyResult.statement.totalPayablePaisa)}</strong></div>
                    {royaltyResult.journalId && <p className="text-emerald-700 font-semibold">Posted GL Journal: {royaltyResult.journalId}</p>}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Registered Network ({branches.length})</h3>
                {branches.length === 0 ? (
                  <p className="text-xs text-slate-500">No branches registered yet. Use the form to add your first branch.</p>
                ) : (
                  <div className="space-y-2">
                    {branches.map((b) => (
                      <div key={b.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                        <div>
                          <p className="font-bold text-slate-900">{b.branchCode} · {b.branchName}</p>
                          <p className="text-slate-500">{b.city} · {b.isFranchise ? `Franchise (${b.royaltyPct}% + ${b.marketingFundPct}%)` : 'Company Owned'} · Tax: {b.taxMode}</p>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">ACTIVE</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: EVENTS & BANQUETS */}
        {activeTab === 'EVENTS' && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
            <form onSubmit={handleCreateEvent} className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
              <div>
                <h2 className="text-base font-bold text-slate-900">New Event / Banquet Booking</h2>
                <p className="text-xs text-slate-500">Enforces automatic venue overlap protection &amp; advance deposit GL journal.</p>
              </div>
              <label className="block text-xs font-semibold text-slate-700">
                Client / Host Name
                <input value={evtClientName} onChange={(e) => setEvtClientName(e.target.value)} required placeholder="e.g. Tariq Mahmood" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-700">
                  Phone
                  <input value={evtClientPhone} onChange={(e) => setEvtClientPhone(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Event Type
                  <select value={evtType} onChange={(e) => setEvtType(e.target.value as EventBooking['eventType'])} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                    <option value="WEDDING">Wedding / Walima</option>
                    <option value="CORPORATE">Corporate Dinner</option>
                    <option value="BIRTHDAY">Birthday / Private</option>
                    <option value="CATERING">Outdoor Catering</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-700">
                Venue / Hall
                <input value={evtVenue} onChange={(e) => setEvtVenue(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  Date
                  <input type="date" value={evtDate} onChange={(e) => setEvtDate(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-xs" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Start
                  <input type="time" value={evtStart} onChange={(e) => setEvtStart(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-xs" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  End
                  <input type="time" value={evtEnd} onChange={(e) => setEvtEnd(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-xs" />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  Guests
                  <input type="number" min="1" value={evtGuests} onChange={(e) => setEvtGuests(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Per Head (PKR)
                  <input type="number" min="0" value={evtPriceHeadPkr} onChange={(e) => setEvtPriceHeadPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Advance (PKR)
                  <input type="number" min="0" value={evtAdvancePkr} onChange={(e) => setEvtAdvancePkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm" />
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-700">
                Menu &amp; Setup Notes
                <input value={evtNotes} onChange={(e) => setEvtNotes(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <button disabled={busy} type="submit" className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer">
                Book Event &amp; Post Advance Deposit
              </button>
            </form>

            <div className="lg:col-span-3 bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900">Scheduled Events &amp; Banquet Ledger ({events.length})</h2>
              {events.length === 0 ? (
                <p className="text-xs text-slate-500">No events booked yet. Create a booking to track deposits and prevent hall double-booking.</p>
              ) : (
                <div className="space-y-3">
                  {events.map((ev) => (
                    <div key={ev.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-900">{ev.eventNumber} · {ev.clientName} ({ev.eventType})</p>
                          <p className="text-xs text-slate-600">{ev.venueHall} · {ev.eventDate} ({ev.startTime}–{ev.endTime}) · {ev.guestCount} guests</p>
                        </div>
                        <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${ev.status === 'COMPLETED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                          {ev.status}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs pt-1">
                        <div>Total: <strong>{formatPKR(ev.totalPackagePaisa)}</strong></div>
                        <div>Paid: <strong className="text-emerald-700">{formatPKR(ev.advancePaidPaisa)}</strong></div>
                        <div>Balance: <strong className="text-rose-700">{formatPKR(ev.balanceDuePaisa)}</strong></div>
                      </div>
                      {ev.balanceDuePaisa > 0 && (
                        <div className="flex gap-2 pt-2">
                          <button type="button" disabled={busy} onClick={() => void handleEventPayment(ev, false)} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer">
                            Collect Balance
                          </button>
                          <button type="button" disabled={busy} onClick={() => void handleEventPayment(ev, true)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer">
                            Collect &amp; Mark Completed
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

        {/* TAB 3: BUSINESS PROFILE, WITHOUT-TAX MODE & 5 RECEIPT TEMPLATES */}
        {activeTab === 'BRANDING' && profile && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Business Profile, Tax Registration &amp; Without-Tax Mode</h2>
                  <p className="text-xs text-slate-500">Switch seamlessly between PRA/FBR tax-registered billing and zero-tax non-filer receipts.</p>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${profile.taxMode === 'NONE' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900'}`}>
                  {profile.taxMode === 'NONE' ? 'WITHOUT-TAX MODE' : `${profile.taxAuthority} · ${profile.taxMode}`}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-700">
                  Brand Name
                  <input value={profile.brandName} onChange={(e) => setProfile({ ...profile, brandName: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Legal Entity Name
                  <input value={profile.legalName} onChange={(e) => setProfile({ ...profile, legalName: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <label className="col-span-2 text-xs font-semibold text-slate-700">
                  Branch Address
                  <input value={profile.branchAddress} onChange={(e) => setProfile({ ...profile, branchAddress: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Phone
                  <input value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Tax Mode
                  <select
                    value={profile.taxMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as BusinessProfileConfig['taxMode'];
                      setProfile({
                        ...profile,
                        taxMode: nextMode,
                        taxRegistered: nextMode !== 'NONE',
                        taxAuthority: nextMode === 'NONE' ? 'NONE' : profile.taxAuthority === 'NONE' ? 'PRA' : profile.taxAuthority,
                        showTaxBreakdown: nextMode !== 'NONE',
                        receiptTemplate: nextMode === 'NONE' ? 'NO_TAX_CLEAN_80MM' : profile.receiptTemplate,
                      });
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="GST_DUAL">PRA Dual GST (16% Cash / 8% Digital)</option>
                    <option value="VAT_FLAT">Flat Tax / VAT (%)</option>
                    <option value="NONE">Without-Tax Business (0% Non-Filer)</option>
                  </select>
                </label>
              </div>

              {profile.taxMode !== 'NONE' && (
                <div className="grid grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <label className="text-xs font-semibold text-slate-700">
                    NTN Number
                    <input value={profile.ntnNumber || ''} onChange={(e) => setProfile({ ...profile, ntnNumber: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    STRN Number
                    <input value={profile.strnNumber || ''} onChange={(e) => setProfile({ ...profile, strnNumber: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Authority
                    <select value={profile.taxAuthority} onChange={(e) => setProfile({ ...profile, taxAuthority: e.target.value as BusinessProfileConfig['taxAuthority'] })} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white">
                      <option value="PRA">PRA Punjab</option>
                      <option value="FBR">FBR Tier-1</option>
                      <option value="SRB">SRB Sindh</option>
                      <option value="KPRA">KPRA</option>
                      <option value="ZATCA">ZATCA GCC</option>
                    </select>
                  </label>
                </div>
              )}

              <div>
                <p className="text-xs font-bold text-slate-800 mb-2">Select Receipt Template (5 Production Layouts)</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {RECEIPT_TEMPLATE_META.map((tpl) => {
                    const selected = previewTemplate === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => void handlePreviewTemplate(tpl.id)}
                        className={`text-left p-3 rounded-xl border transition cursor-pointer ${
                          selected ? 'border-emerald-600 bg-emerald-50/70' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <p className="text-xs font-bold text-slate-900">{tpl.title}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{tpl.subtitle}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveProfile({ ...profile, receiptTemplate: previewTemplate }, previewTemplate)}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer"
              >
                Save Business Profile &amp; Refresh Receipt Preview
              </button>
            </div>

            <div className="lg:col-span-5 bg-slate-900 text-slate-100 rounded-2xl p-5 flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">Live Thermal / A4 Receipt Preview</span>
                <span className="text-[11px] text-slate-400">{previewTemplate}</span>
              </div>
              <div className="flex-1 bg-white text-slate-900 p-4 rounded-xl overflow-x-auto shadow-inner">
                {(profile?.logoUrl || ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl) && (
                  <div className="flex justify-center pb-2 mb-2 border-b border-dashed border-slate-200">
                    <img
                      src={profile?.logoUrl || ctx.businessProfile?.logoDataUrl || ctx.enterpriseProfile?.logoUrl}
                      alt="Brand Logo"
                      className="h-12 max-w-[160px] object-contain"
                    />
                  </div>
                )}
                <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
                  {receiptPreview || 'Loading receipt preview...'}
                </pre>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: BRANDED GIFT CARDS & LIABILITY REGISTRY */}
        {activeTab === 'GIFT_CARDS' && (
          <div className="space-y-5">
            {gcRegistry && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-white p-4 rounded-2xl border border-slate-200">
                  <p className="text-[11px] font-semibold text-slate-500 uppercase">Total Issued</p>
                  <p className="text-lg font-black text-slate-900 mt-1">{formatPKR(gcRegistry.totalIssuedPaisa)}</p>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200">
                  <p className="text-[11px] font-semibold text-slate-500 uppercase">Total Redeemed</p>
                  <p className="text-lg font-black text-emerald-700 mt-1">{formatPKR(gcRegistry.totalRedeemedPaisa)}</p>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-emerald-200 bg-emerald-50/40">
                  <p className="text-[11px] font-semibold text-emerald-800 uppercase">GL 2305 Liability</p>
                  <p className="text-lg font-black text-emerald-900 mt-1">{formatPKR(gcRegistry.outstandingLiabilityPaisa)}</p>
                </div>
                <div className="bg-white p-4 rounded-2xl border border-slate-200">
                  <p className="text-[11px] font-semibold text-slate-500 uppercase">Active / Frozen Cards</p>
                  <p className="text-lg font-black text-slate-900 mt-1">{gcRegistry.activeCards} / {gcRegistry.frozenCards}</p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleIssueGiftCard} className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
                <h2 className="text-base font-bold text-slate-900">Issue Branded Gift Card</h2>
                <label className="block text-xs font-semibold text-slate-700">
                  Recipient Name
                  <input value={gcRecipient} onChange={(e) => setGcRecipient(e.target.value)} required placeholder="e.g. Ayesha Siddiqui" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs font-semibold text-slate-700">
                    Value (PKR, min 500)
                    <input type="number" min="500" value={gcAmountPkr} onChange={(e) => setGcAmountPkr(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Payment Method
                    <select value={gcMethod} onChange={(e) => setGcMethod(e.target.value as 'CASH' | 'CARD' | 'RAAST')} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                      <option value="CASH">Cash (Acct 1001)</option>
                      <option value="CARD">Card (Acct 1020)</option>
                      <option value="RAAST">Raast QR (Acct 1020)</option>
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs font-semibold text-slate-700">
                    Brand Theme
                    <select value={gcTheme} onChange={(e) => setGcTheme(e.target.value as typeof gcTheme)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                      <option value="EMERALD_CLASSIC">Emerald Classic</option>
                      <option value="GOLD_VIP">Gold VIP</option>
                      <option value="EID_FESTIVE">Eid Festive</option>
                      <option value="CORPORATE_BLACK">Corporate Black</option>
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Expiry Date (optional)
                    <input type="date" value={gcExpiresAt} onChange={(e) => setGcExpiresAt(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  </label>
                </div>
                <label className="block text-xs font-semibold text-slate-700">
                  Card Title / Template Name
                  <input value={gcTemplateName} onChange={(e) => setGcTemplateName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <button disabled={busy} type="submit" className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer">
                  Issue Card &amp; Credit Liability Account 2305
                </button>
              </form>

              <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Gift Card Liability Registry</h2>
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
                  {(gcRegistry?.cards || []).map((c) => (
                    <div key={c.code} className="p-3.5 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <CreditCard className="w-4 h-4 text-emerald-600" />
                          <span className="font-mono font-bold text-sm text-slate-900">{c.code}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">{c.brandTheme || 'CLASSIC'}</span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${c.status === 'FROZEN' ? 'bg-amber-100 text-amber-800' : c.status === 'VOIDED' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                            {c.status || 'ACTIVE'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1">
                          {c.issuedTo} · Balance: <strong>{formatPKR(c.balancePaisa)}</strong>
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        {c.status !== 'ACTIVE' && c.status !== 'VOIDED' && (
                          <button type="button" disabled={busy} onClick={() => void handleGiftCardStatus(c.id || c.code, 'ACTIVE')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer">
                            Activate
                          </button>
                        )}
                        {c.status !== 'FROZEN' && c.status !== 'VOIDED' && (
                          <button type="button" disabled={busy} onClick={() => void handleGiftCardStatus(c.id || c.code, 'FROZEN')} className="px-2.5 py-1 rounded-lg bg-amber-500 text-white text-[11px] font-semibold cursor-pointer">
                            Freeze
                          </button>
                        )}
                        {c.status !== 'VOIDED' && (
                          <button type="button" disabled={busy} onClick={() => void handleGiftCardStatus(c.id || c.code, 'VOIDED')} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-semibold cursor-pointer">
                            Void
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: OFFLINE LAN SYNC */}
        {activeTab === 'LAN_SYNC' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Branch Offline LAN Node Status</h2>
                <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
                  {lanStatus?.online ? 'ONLINE · READY' : 'CHECKING...'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-slate-500 font-semibold">Tenant / Branch Node</p>
                  <p className="font-mono font-bold text-slate-900 mt-1">{lanStatus?.tenantId || 'default'}</p>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-slate-500 font-semibold">Synced LAN Transactions</p>
                  <p className="text-xl font-black text-emerald-700 mt-0.5">{lanStatus?.syncedTransactionsCount ?? 0}</p>
                </div>
              </div>
              <p className="text-xs text-slate-500">
                Server Clock: <span className="font-mono">{lanStatus?.serverTime || '-'}</span> · Browser Offline Queue: <strong>{getOfflineLanQueue().length}</strong>
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void flushOfflineLanQueue().then((res) => notify('ok', `Flushed ${res.flushed} offline item(s), ${res.duplicates} duplicate(s), ${res.remaining} remaining${res.endpointUsed ? ` via ${res.endpointUsed}` : ''}.`))}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                Flush Browser Offline Queue Now
              </button>

              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <span className="text-xs font-bold text-slate-900">Router, LAN &amp; WAN Settings</span>
                <p className="text-[11px] text-slate-500">The desktop app reports its own LAN address and stable local name automatically — if the router changes the PC address, waiter and Till terminals follow by themselves. Reserve the hub PC address in the router DHCP settings (the app shows the MAC address to reserve) so it stops changing. Waiter phones must be on the same Wi-Fi as the cashier PC — not guest Wi-Fi — and AP/client isolation must be OFF in the router. Never port-forward 18181 or 9100 to the internet; the print agent connects outbound.</p>
                {ctx.enterprise?.networkSettings?.hubLocalName ? <p className="text-[11px] text-slate-600">Stable local name: <span className="font-mono font-semibold">{ctx.enterprise.networkSettings.hubLocalName}</span>{ctx.enterprise.networkSettings.hubMacAddress ? <> · Cashier PC MAC: <span className="font-mono font-semibold">{ctx.enterprise.networkSettings.hubMacAddress}</span></> : null}{ctx.enterprise.networkSettings.hubDhcpEnabled === true ? ' · Address comes from router DHCP — reserve it for this MAC.' : ctx.enterprise.networkSettings.hubDhcpEnabled === false ? ' · Fixed address on the PC.' : ''}</p> : null}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="text-[11px] font-semibold text-slate-700">Router IP<input placeholder="192.168.1.1" value={netCfg.routerIp} onChange={(e) => setNetCfg((v) => ({ ...v, routerIp: e.target.value }))} className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" /></label>
                  <label className="text-[11px] font-semibold text-slate-700">LAN Hub Address (hub PC on same router)<input placeholder="http://192.168.1.50:9123" value={netCfg.hubLanUrl} onChange={(e) => setNetCfg((v) => ({ ...v, hubLanUrl: e.target.value }))} className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" /></label>
                  <label className="text-[11px] font-semibold text-slate-700">WAN Address (cloud / DDNS hostname)<input placeholder="https://sarayenawab.zillbill.com" value={netCfg.wanUrl} onChange={(e) => setNetCfg((v) => ({ ...v, wanUrl: e.target.value }))} className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" /></label>
                  <label className="inline-flex items-end gap-1.5 pb-2 text-xs font-semibold text-slate-700 cursor-pointer"><input type="checkbox" checked={netCfg.dhcpReserved} onChange={(e) => setNetCfg((v) => ({ ...v, dhcpReserved: e.target.checked }))} /> Hub IP reserved in router DHCP</label>
                  <label className="text-[11px] font-semibold text-slate-700 sm:col-span-2">Edge Token (offline waiter/Till ke liye — khali choren to enrolled Cashier PC se automatic mil jata hai; manual chahiye to Print Agent app ke Edge Hub card se copy karke yahan dalen)<input placeholder="Automatic — enrolled Cashier PC se" value={netCfg.edgeToken} onChange={(e) => setNetCfg((v) => ({ ...v, edgeToken: e.target.value }))} className="mt-1 w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" /></label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="px-3 py-1.5 rounded-lg bg-slate-950 text-white text-xs font-semibold cursor-pointer" onClick={() => void (async () => { const r = await fetch('/api/v1/network/settings', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(netCfg) }); const j = await r.json().catch(() => ({})); if (!r.ok) { notify('err', j.error || 'Network settings save failed'); return; } setNetCfg({ routerIp: j.settings.routerIp || '', hubLanUrl: j.settings.hubLanUrl || '', wanUrl: j.settings.wanUrl || '', dhcpReserved: Boolean(j.settings.dhcpReserved), edgeToken: j.settings.edgeToken || '' }); if (j.settings.hubLanUrl) { const saved = saveLanHubConfig({ ...lanCfg, enabled: true, lanBaseUrl: j.settings.hubLanUrl }); setLanCfg(saved); } notify('ok', 'Router, LAN and WAN settings saved for all terminals.'); })()}>Save Router / LAN / WAN</button>
                  <button type="button" className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold cursor-pointer" onClick={() => void pingLanHub(netCfg.hubLanUrl).then((res) => setLanPingResult(res))}>Ping LAN Hub</button>
                  <button type="button" className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold cursor-pointer" onClick={() => void (async () => { const t0 = performance.now(); try { const base = netCfg.wanUrl.startsWith('http') ? netCfg.wanUrl : `https://${netCfg.wanUrl}`; const r = await fetch(`${base.replace(/\/+$/, '')}/api/health`); setWanPingResult({ ok: r.ok, latencyMs: Math.round(performance.now() - t0), error: r.ok ? undefined : `HTTP ${r.status}` }); } catch (e) { setWanPingResult({ ok: false, latencyMs: Math.round(performance.now() - t0), error: e instanceof Error ? e.message : 'unreachable' }); } })()}>Ping WAN</button>
                  {wanPingResult && <span className={`text-xs font-semibold ${wanPingResult.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{wanPingResult.ok ? `WAN reachable (${wanPingResult.latencyMs}ms)` : `WAN unreachable (${wanPingResult.error})`}</span>}
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">Primary Branch LAN Hub IP (Offline Screen Sync)</span>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lanCfg.enabled}
                      onChange={(e) => {
                        const next = saveLanHubConfig({ ...lanCfg, enabled: e.target.checked });
                        setLanCfg(next);
                        notify('ok', next.enabled ? 'Offline LAN IP routing enabled for all screens.' : 'Switched to default relative sync.');
                      }}
                    />
                    Route Offline Sync via LAN IP
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    placeholder="e.g. http://zillbill-hub.local:3000 or http://192.168.1.50:3000"
                    value={lanCfg.lanBaseUrl}
                    onChange={(e) => setLanCfg((prev) => ({ ...prev, lanBaseUrl: e.target.value }))}
                    className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                  <input
                    placeholder="Terminal Label (e.g. Waiter-Tab-02)"
                    value={lanCfg.terminalLabel}
                    onChange={(e) => setLanCfg((prev) => ({ ...prev, terminalLabel: e.target.value }))}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[11px] text-slate-500">
                    Dynamic router IP: use the hub hostname (e.g. zillbill-hub.local) instead of a raw IP,
                    or reserve the hub IP in the router DHCP settings. Orders taken while internet is down
                    queue locally, print KOT locally, and auto-sync when internet returns.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const saved = saveLanHubConfig(lanCfg);
                      setLanCfg(saved);
                      notify('ok', `Saved LAN Hub address: ${saved.lanBaseUrl || 'local origin'}`);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-950 text-white text-xs font-semibold cursor-pointer"
                  >
                    Save LAN IP
                  </button>
                  <button
                    type="button"
                    onClick={() => void pingLanHub(lanCfg.lanBaseUrl).then((res) => setLanPingResult(res))}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Ping LAN Hub
                  </button>
                  {lanPingResult && (
                    <span className={`text-xs font-semibold ${lanPingResult.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {lanPingResult.ok
                        ? `Reachable (${lanPingResult.latencyMs}ms)`
                        : `Unreachable (${lanPingResult.error})`}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <form onSubmit={handlePushLanBatch} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
              <h2 className="text-base font-bold text-slate-900">Reconcile Offline LAN Terminal Batch</h2>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-700">
                  Device / Terminal ID
                  <input value={lanDeviceId} onChange={(e) => setLanDeviceId(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs font-semibold text-slate-700">
                  Entity Type
                  <select value={lanEntityType} onChange={(e) => setLanEntityType(e.target.value as typeof lanEntityType)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                    <option value="ORDER">Offline POS Order</option>
                    <option value="KDS_BUMP">Kitchen KDS Bump</option>
                    <option value="STOCK_ADJUSTMENT">Stock Adjustment</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-700">
                Idempotency Key (re-sending same key safely deduplicates)
                <input value={lanIdempKey} onChange={(e) => setLanIdempKey(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
              </label>
              <button disabled={busy} type="submit" className="w-full py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-white text-sm font-bold cursor-pointer">
                Push &amp; Deduplicate LAN Sync Batch
              </button>
              {lanOutcome && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <p>Accepted: <strong className="text-emerald-700">{lanOutcome.accepted.length}</strong> · Duplicates Skipped: <strong className="text-amber-700">{lanOutcome.duplicates.length}</strong> · Rejected: <strong className="text-rose-700">{lanOutcome.rejected.length}</strong></p>
                  <p className="text-slate-500">Total Reconciled Keys: {lanOutcome.syncedTotal}</p>
                </div>
              )}
            </form>
          </div>
        )}

        {/* TAB 6: WAREHOUSE ERP & REAL-TIME FRAUD RADAR */}
        {activeTab === 'WAREHOUSE' && (
          <div className="space-y-5">
            {/* Fraud Radar Strip */}
            {fraudRadar && (
              <div className={`rounded-2xl border p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                fraudRadar.severity === 'CRITICAL' || fraudRadar.severity === 'HIGH'
                  ? 'bg-rose-50 border-rose-200 text-rose-950'
                  : 'bg-white border-slate-200 text-slate-900'
              }`}>
                <div className="flex items-center gap-3">
                  <ShieldAlert className={`w-6 h-6 ${fraudRadar.severity === 'LOW' ? 'text-emerald-600' : 'text-rose-600'}`} />
                  <div>
                    <p className="text-sm font-bold">Real-Time Fraud &amp; Shrinkage Radar — Risk Score: {fraudRadar.riskScore}/100 ({fraudRadar.severity})</p>
                    <p className="text-xs text-slate-600">
                      {fraudRadar.signals.length === 0
                        ? 'No void spikes, reprint abuse, or cash shrinkage anomalies detected.'
                        : fraudRadar.signals.map((s) => s.title).join(' · ')}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Live Closed-Loop Main Store (wh-main) vs Kitchen Store (wh-kitchen) Stock Levels */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Closed-Loop Warehouse Stock — Main Store (wh-main) vs. Kitchen Store (wh-kitchen)
                  </h2>
                  <p className="text-xs text-slate-500">
                    POS orders automatically deduct recipe ingredients from Kitchen Store (wh-kitchen); pre-cook voids automatically restore kitchen stock.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold shrink-0">
                  Live Closed-Loop Active
                </span>
              </div>
              <div className="overflow-x-auto max-h-64 overflow-y-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-bold uppercase text-[10px] sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Ingredient</th>
                      <th className="px-3 py-2 text-right">Total Branch Stock</th>
                      <th className="px-3 py-2 text-right">Main Store (wh-main)</th>
                      <th className="px-3 py-2 text-right">Kitchen Store (wh-kitchen)</th>
                      <th className="px-3 py-2 text-right">Kitchen Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ctx.ingredients.map((ing) => {
                      const mainBal = whData?.balances.find((b) => b.warehouseId === 'wh-main' && b.ingredientId === ing.id)?.qtyOnHand ?? 0;
                      const kitchenBal = whData?.balances.find((b) => b.warehouseId === 'wh-kitchen' && b.ingredientId === ing.id)?.qtyOnHand ?? 0;
                      const kitchenLow = kitchenBal <= Math.max(1, ing.reorderLevel * 0.25);
                      return (
                        <tr key={ing.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2 font-semibold text-slate-900">
                            {ing.name} <span className="text-slate-400 font-normal">({ing.unit})</span>
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-slate-800">
                            {Number(ing.stockQty.toFixed(3))}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-700">
                            {Number(mainBal.toFixed(3))}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">
                            {Number(kitchenBal.toFixed(3))}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                kitchenLow ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {kitchenLow ? 'REFILL FROM MAIN' : 'IN STOCK'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Main -> Kitchen Transfer */}
              <form onSubmit={handleCreateTransfer} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Truck className="w-4 h-4 text-emerald-600" />
                  <h2 className="text-sm font-bold text-slate-900">Main → Kitchen Transfer (SIN)</h2>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    From Warehouse
                    <select value={trfFromWh} onChange={(e) => setTrfFromWh(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white">
                      {(whData?.warehouses || []).map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    To Warehouse
                    <select value={trfToWh} onChange={(e) => setTrfToWh(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white">
                      {(whData?.warehouses || []).map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
                    </select>
                  </label>
                </div>
                <label className="block text-xs font-semibold text-slate-700">
                  Ingredient
                  <select value={trfIngId} onChange={(e) => setTrfIngId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white">
                    {ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Quantity
                  <input type="number" step="0.5" min="0.5" value={trfQty} onChange={(e) => setTrfQty(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
                </label>
                <button disabled={busy} type="submit" className="w-full py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer">
                  Create Kitchen Requisition
                </button>
              </form>

              {/* Central Kitchen Production */}
              <form onSubmit={handleCentralProduction} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Factory className="w-4 h-4 text-emerald-600" />
                  <h2 className="text-sm font-bold text-slate-900">Central Kitchen Batch Production</h2>
                </div>
                <label className="block text-xs font-semibold text-slate-700">
                  Output Prep / Batch Name
                  <input value={prodOutputName} onChange={(e) => setProdOutputName(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Primary Raw Ingredient
                  <select value={prodIngId} onChange={(e) => setProdIngId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white">
                    {ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Raw Qty Used
                    <input type="number" step="0.5" min="0.5" value={prodInputQty} onChange={(e) => setProdInputQty(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Yield Output (kg)
                    <input type="number" step="0.5" min="0.5" value={prodOutputQty} onChange={(e) => setProdOutputQty(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
                  </label>
                </div>
                <button disabled={busy} type="submit" className="w-full py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer">
                  Run Production Batch &amp; Post GL
                </button>
              </form>

              {/* RTV Debit Note & Add Warehouse */}
              <form onSubmit={handleRtvDebitNote} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-rose-600" />
                  <h2 className="text-sm font-bold text-slate-900">Return-to-Vendor (RTV) Debit Note</h2>
                </div>
                <label className="block text-xs font-semibold text-slate-700">
                  Supplier Name
                  <input value={rtvSupplier} onChange={(e) => setRtvSupplier(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="col-span-2 text-xs font-semibold text-slate-700">
                    Ingredient
                    <select value={rtvIngId} onChange={(e) => setRtvIngId(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white">
                      {ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Qty
                    <input type="number" step="0.5" min="0.5" value={rtvQty} onChange={(e) => setRtvQty(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
                  </label>
                </div>
                <label className="block text-xs font-semibold text-slate-700">
                  Return Reason
                  <input value={rtvReason} onChange={(e) => setRtvReason(e.target.value)} required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
                </label>
                <button disabled={busy} type="submit" className="w-full py-2 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer">
                  Post RTV Debit Note
                </button>
              </form>
            </div>

            {/* Active Transfers & Warehouses */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">Active Store-to-Kitchen Transfers ({whData?.transfers.length ?? 0})</h3>
                {(whData?.transfers || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No transfers created yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {(whData?.transfers || []).map((t) => (
                      <div key={t.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <p className="font-bold text-slate-900">{t.transferNo} · {stockMovementTypeLabel(t.kind)} · {stockDirectionLabel(stockTransferDirection(t))} · {stockTransferStatusLabel(t.status)}</p>
                          <p className="text-slate-500">From: {resolveWarehouseLabel(t.fromWarehouseId, whData?.warehouses)} → To: {resolveWarehouseLabel(t.toWarehouseId, whData?.warehouses)} · Value: {formatPKR(t.totalValuePaisa)}{t.issuedBy ? ` · Issued by ${t.issuedBy}` : ''}{t.receivedBy ? ` · Received by ${t.receivedBy}` : ''}</p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" onClick={() => printStockTransferA4(t, whData?.warehouses, ctx.branchName)} className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer inline-flex items-center gap-1">
                            <Printer className="w-3.5 h-3.5" /> Print A4
                          </button>
                          <button type="button" onClick={() => void printStockTransferThermal(t, whData?.warehouses, ctx.branchName, receiptPrinterFor(ctx)).then((job) => notify(job.printStatus === 'PRINTED' ? 'ok' : 'err', job.statusMessage))} className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer inline-flex items-center gap-1">
                            <Printer className="w-3.5 h-3.5" /> Print Receipt
                          </button>
                          <button type="button" onClick={() => void printStockTransferThermal(t, whData?.warehouses, ctx.branchName, receiptPrinterFor(ctx)).then((job) => notify(job.printStatus === 'PRINTED' ? 'ok' : 'err', job.statusMessage))} className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer inline-flex items-center gap-1">
                            <Printer className="w-3.5 h-3.5" /> Print Thermal
                          </button>
                          {t.status === 'REQUESTED' && (
                            <button type="button" disabled={busy} onClick={() => void handleTransferStep(t.id, 'approve')} className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-semibold cursor-pointer">
                              Approve
                            </button>
                          )}
                          {(t.status === 'REQUESTED' || t.status === 'APPROVED') && (
                            <button type="button" disabled={busy} onClick={() => void handleTransferStep(t.id, 'issue')} className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer">
                              Dispatch Stock
                            </button>
                          )}
                          {t.status === 'ISSUED_IN_TRANSIT' && (
                            <button type="button" disabled={busy} onClick={() => void handleTransferStep(t.id, 'receive')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer">
                              Receive Kitchen
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form onSubmit={handleCreateWarehouse} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">Warehouse Locations ({whData?.warehouses.length ?? 0})</h3>
                <div className="flex flex-wrap gap-2">
                  {(whData?.warehouses || []).map((w) => (
                    <span key={w.id} className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-800">
                      {w.code} · {w.name}
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                  <input value={newWhCode} onChange={(e) => setNewWhCode(e.target.value)} placeholder="Code" className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
                  <input value={newWhName} onChange={(e) => setNewWhName(e.target.value)} placeholder="Name" className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
                  <select value={newWhType} onChange={(e) => setNewWhType(e.target.value as typeof newWhType)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white">
                    <option value="MAIN_STORE">Main Store</option>
                    <option value="KITCHEN_STORE">Kitchen Store</option>
                    <option value="CENTRAL_KITCHEN">Central Kitchen</option>
                    <option value="COLD_ROOM">Cold Room</option>
                    <option value="BAR">Bar</option>
                  </select>
                </div>
                <button disabled={busy} type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">
                  + Add Warehouse Location
                </button>
              </form>
            </div>
          </div>
        )}
        {/* TAB 7: OPS CONTROLS (ACCOUNTING LOCK/REVERSAL, FEFO, GRN, VARIANCE, HARDWARE SPOOLER/SCALE, REPRINT) */}
        {activeTab === 'OPS_CONTROLS' && (
          <OperationsControlDeck ctx={ctx} onRefresh={onRefresh} />
        )}
        {activeTab === 'TABLE_QR_EXPO' && <TableQrAndExpoHub ctx={ctx} />}
        {activeTab === 'CATERING_COMMISSARY' && <CateringAndCommissaryHub ctx={ctx} />}
        {activeTab === 'HR_PAYROLL' && <HrPayrollHub ctx={ctx} />}
        {activeTab === 'RESERVATIONS_WAITLIST' && <ReservationsWaitlistHub ctx={ctx} />}
        {activeTab === 'HACCP_SAFETY' && <HaccpFoodSafetyHub ctx={ctx} />}
        {activeTab === 'EQUIPMENT_UTILITY' && <EquipmentUtilityHub ctx={ctx} />}
        {activeTab === 'GUEST_EXPERIENCE_TIPS' && <GuestExperienceTipsHub ctx={ctx} />}
        {activeTab === 'FRANCHISE_BOARDROOM' && <FranchiseBoardroomHub ctx={ctx} />}
        {activeTab === 'TREASURY_RECON' && <TreasuryReconciliationHub ctx={ctx} />}
        {activeTab === 'SHIFT_AUDIT' && <ShiftHandoverAuditHub ctx={ctx} />}
        {activeTab === 'STAFF_PERFORMANCE' && <StaffPerformanceLaborHub ctx={ctx} />}
        {activeTab === 'CRM_CHURN' && <CrmChurnLoyaltyHub ctx={ctx} />}
        {activeTab === 'KITCHEN_SLA' && <KitchenSlaThrottleHub ctx={ctx} />}
        {activeTab === 'WASTE_SUSTAINABILITY' && <WasteSustainabilityHub ctx={ctx} />}
        {activeTab === 'MENU_AB_UPSELL' && <MenuAbUpsellHub ctx={ctx} />}
        {activeTab === 'CASHFLOW_PAYMENTS' && <CashflowPaymentsHub ctx={ctx} />}
        {activeTab === 'STAFF_TRAINING_SOP' && <StaffTrainingSopHub ctx={ctx} />}
        {activeTab === 'BANQUET_PROPOSALS_MILESTONES' && <BanquetProposalsHub ctx={ctx} />}
        {activeTab === 'KDS_RECIPE_ALLERGEN_GUIDES' && <KdsRecipeGuidesHub ctx={ctx} />}
        {activeTab === 'BANK_REGISTRY' && <ProductionReadinessHub ctx={ctx} />}
        {activeTab === 'LICENSE_COMPLIANCE_VAULT' && <LicenseComplianceVaultHub ctx={ctx} />}
        {activeTab === 'MASTER_OPS_SUITE' && <MasterOperationsSuiteHub />}
      </div>
    </div>
  );
};
