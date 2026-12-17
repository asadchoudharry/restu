import { createInitialDatabase, type RektrsDatabase } from '../seed.ts';
import { hashStaffPin } from '../../src/middleware/auth.ts';
import { buildDefaultBusinessProfile } from './enterprise-suite.ts';
import { buildDefaultWarehouses } from './warehouse-erp.ts';
import type { CurrencyCode, MenuItem, ModuleId, StaffMember } from '../../src/types/rektrs.ts';

export interface OnboardingStaffInput {
  name: string;
  role: 'OWNER' | 'MANAGER' | 'CASHIER' | 'WAITER' | 'KITCHEN';
  pin: string;
}

export interface OnboardingMenuItemInput {
  name: string;
  category: MenuItem['category'];
  pricePaisa: number;
  station?: MenuItem['station'];
  prepMinutes?: number;
}

export interface ProvisionCleanBranchInput {
  restaurantName: string;
  branchName?: string;
  currency: CurrencyCode;
  taxRegime: 'PRA_PK' | 'FBR_PK' | 'ZATCA_SA' | 'VAT_GCC' | 'NONE';
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  ownerName: string;
  ownerEmail?: string;
  ownerPin?: string;
  staff?: OnboardingStaffInput[];
  menuItems?: OnboardingMenuItemInput[];
  printerIp?: string;
}

/**
 * Parses a simple CSV menu upload with columns: name,category,price_pkr,station,prep_minutes
 */
export function parseMenuCsv(csvText: string): OnboardingMenuItemInput[] {
  const validCategories = new Set<MenuItem['category']>([
    'Burgers',
    'BBQ',
    'Karahi',
    'Deals',
    'Sides',
    'Drinks',
  ]);
  const validStations = new Set<MenuItem['station']>([
    'Grill', 'BBQ', 'Tandoor', 'Fryer', 'Karahi', 'Chinese', 'Rice & Biryani',
    'Fast Food', 'Continental', 'Soup', 'Salad & Raita', 'Drinks', 'Dessert', 'Tea & Juice',
  ]);

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items: OnboardingMenuItemInput[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const cols = lines[idx].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 3) continue;
    // Skip header row
    if (idx === 0 && cols[0].toLowerCase() === 'name') continue;

    const name = cols[0];
    const rawCat = cols[1] as MenuItem['category'];
    const priceMajor = Number(cols[2]);
    if (!name || !Number.isFinite(priceMajor) || priceMajor <= 0) continue;

    const category: MenuItem['category'] = validCategories.has(rawCat) ? rawCat : 'Burgers';
    const rawStation = (cols[3] || 'Grill') as MenuItem['station'];
    const station: MenuItem['station'] = validStations.has(rawStation) ? rawStation : 'Grill';
    const prepMinutes = Math.max(2, Math.min(60, Math.round(Number(cols[4]) || 10)));

    items.push({
      name: name.slice(0, 80),
      category,
      pricePaisa: Math.round(priceMajor * 100),
      station,
      prepMinutes,
    });
  }
  return items;
}

/**
 * Creates a clean production restaurant workspace with zero fake orders, zero fake sales,
 * zero demo PINs, owner-configured scrypt-hashed staff PINs, chosen tax regime, and starter menu.
 */
export function createCleanProductionDatabase(input: ProvisionCleanBranchInput): RektrsDatabase {
  const base = createInitialDatabase();
  const branchName = (input.branchName || '').trim() || 'Main Branch';

  // Configure modules for package tier + chosen tax regime
  const sets: Record<ProvisionCleanBranchInput['packageTier'], ModuleId[]> = {
    STARTER: ['P-01'],
    GROWTH: ['M-01', 'M-02', 'M-03', 'M-04', 'M-05', 'M-08', 'M-14', 'P-01', 'P-04', 'P-07'],
    SCALE: [
      'M-01', 'M-02', 'M-03', 'M-04', 'M-05', 'M-06', 'M-07', 'M-08',
      'M-09', 'M-10', 'M-11', 'M-12', 'M-13', 'M-14',
      'P-01', 'P-04', 'P-05', 'P-06', 'P-07', 'P-08',
    ],
    ENTERPRISE: base.modules.map((m) => m.id),
  };
  const activeSet = new Set<ModuleId>(sets[input.packageTier] || sets.GROWTH);
  if (input.taxRegime === 'NONE') {
    activeSet.delete('P-01');
    activeSet.delete('P-02');
    activeSet.delete('P-03');
    activeSet.delete('P-09');
  } else {
    if (input.taxRegime === 'PRA_PK') activeSet.add('P-01');
    if (input.taxRegime === 'FBR_PK') activeSet.add('P-02');
    if (input.taxRegime === 'ZATCA_SA') activeSet.add('P-09');
  }

  const modules = base.modules.map((m) => ({
    ...m,
    active: activeSet.has(m.id),
    wizardConfigured: false,
    wizardMeta: undefined,
  }));

  // Build real staff roster with scrypt-hashed PINs (no plaintext PINs stored)
  const staff: StaffMember[] = [
    {
      id: `staff-owner-${Date.now().toString(36)}`,
      name: input.ownerName.trim(),
      role: 'OWNER',
      pinHash: /^\d{4,6}$/.test((input.ownerPin || '').trim()) ? hashStaffPin(input.ownerPin!.trim()) : undefined,
      pinAttempts: 0,
      lockedUntil: null,
      branch: branchName,
      baseSalaryPaisa: 0,
      overtimePaisa: 0,
      tipPoolPaisa: 0,
      lateFinesPaisa: 0,
      peshgiPaisa: 0,
      shiftBlock: 'Full Day',
    },
  ];

  (input.staff || []).forEach((member, idx) => {
    if (!member.name.trim() || !/^\d{4,6}$/.test(member.pin.trim())) return;
    staff.push({
      id: `staff-${member.role.toLowerCase()}-${idx + 1}-${Date.now().toString(36).slice(-3)}`,
      name: member.name.trim(),
      role: member.role,
      pinHash: hashStaffPin(member.pin.trim()),
      pinAttempts: 0,
      lockedUntil: null,
      branch: branchName,
      baseSalaryPaisa: 0,
      overtimePaisa: 0,
      tipPoolPaisa: 0,
      lateFinesPaisa: 0,
      peshgiPaisa: 0,
      shiftBlock: 'Morning 10-6',
    });
  });

  // Build clean catalog from wizard entries (or clean empty catalog if user prefers adding later)
  const catalog: MenuItem[] = (input.menuItems || []).map((item, idx) => ({
    id: `item-${idx + 1}-${Date.now().toString(36).slice(-4)}`,
    name: item.name.trim(),
    category: item.category,
    pricePaisa: Math.max(100, Math.round(item.pricePaisa)),
    prepMinutes: item.prepMinutes ?? 10,
    station: item.station ?? 'Grill',
    barcode: '',
    soldOut86: false,
    isQuickKey: idx < 6,
    modifierGroups: [],
    recipe: [],
    recipeYieldQty: 1,
    recipeYieldUnit: 'portions',
    includeTrimWastage: true,
    wastageBufferPct: 0,
    targetFoodCostPct: 32,
  }));

  // No starter tables: floors and tables are set up later from inside the workspace.
  const tables: typeof base.tables = [];

  // Business profile tax follows the chosen regime; NONE stays unregistered.
  const businessProfile = {
    ...buildDefaultBusinessProfile(branchName),
    ...(input.taxRegime === 'NONE'
      ? {}
      : {
          taxMode: (input.taxRegime === 'ZATCA_SA' || input.taxRegime === 'VAT_GCC'
            ? 'VAT_FLAT'
            : 'GST_DUAL') as 'VAT_FLAT' | 'GST_DUAL',
          taxRegistered: true,
          taxAuthority: (input.taxRegime === 'PRA_PK'
            ? 'PRA'
            : input.taxRegime === 'FBR_PK'
              ? 'FBR'
              : 'ZATCA') as 'PRA' | 'FBR' | 'ZATCA',
          ...(input.taxRegime === 'ZATCA_SA' || input.taxRegime === 'VAT_GCC'
            ? { flatTaxRatePct: 15 }
            : {}),
        }),
  };

  return {
    ...base,
    branchName,
    currency: input.currency,
    modules,
    staff,
    catalog,
    orders: [],
    kdsTickets: [],
    tables,
    waitlist: [],
    reservations: [],
    // No seed raw items: stock appears only after a purchase/receipt.
    ingredients: [],
    stockLogs: [],
    warehouses: buildDefaultWarehouses(),
    warehouseBalances: [],
    warehouseTransfers: [],
    inventoryBatches: [],
    productionBatches: [],
    vendorContracts: [],
    riders: [],
    customers: [],
    giftCards: [],
    corporates: [],
    currentShift: null,
    nextShiftNumber: 1,
    nextOrderSeq: 1001,
    journals: [],
    zReports: [],
    auditLogs: [
      {
        id: `aud-onboard-${Date.now()}`,
        timestamp: new Date().toISOString(),
        actor: input.ownerName.trim(),
        role: 'OWNER',
        action: 'BRANCH_ONBOARDED',
        detail: `Provisioned clean production branch "${branchName}" (${input.currency}, ${input.taxRegime}, ${staff.length} staff, ${catalog.length} menu items${input.printerIp ? `, LAN Printer ${input.printerIp}` : ''}).`,
        severity: 'INFO',
      },
    ],
    aggregators: base.aggregators.map((a) => ({ ...a, ordersToday: 0, salesPaisa: 0, paused: true })),
    feedbacks: [],
    happyHourActive: false,
    intercomPings: [],
    nvrWebhook: {
      enabled: false,
      endpointUrl: '',
      cameraPrefix: 'CAM-01',
      lastStatus: 'UNCONFIGURED',
      deliveryLog: [],
    },
    fiscalOutbox: [],
    // Tax follows the regime chosen at onboarding; NONE means 0% until a
    // fiscal plugin is configured inside the workspace.
    taxConfig:
      input.taxRegime === 'PRA_PK'
        ? { cashTaxBps: 1600, digitalTaxBps: 800, dualTaxEnabled: true, taxAuthority: 'PRA' }
        : input.taxRegime === 'FBR_PK'
          ? { cashTaxBps: 1600, digitalTaxBps: 800, dualTaxEnabled: true, taxAuthority: 'FBR' }
          : input.taxRegime === 'ZATCA_SA' || input.taxRegime === 'VAT_GCC'
            ? { cashTaxBps: 1500, digitalTaxBps: 1500, dualTaxEnabled: false, taxAuthority: 'ZATCA' }
            : { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' },
    enterpriseProfile: input.printerIp?.trim()
      ? {
          ...businessProfile,
          kitchens: [
            {
              id: 'kitchen-1',
              name: 'Kitchen 1',
              stations: [],
              output: 'AUTO' as const,
              kotTransport: 'LAN' as const,
              kotPrinterIp: input.printerIp.trim().slice(0, 80),
              enabled: true,
            },
          ],
        } as typeof base.enterpriseProfile
      : businessProfile,
    enterprise: {
      ...base.enterprise,
      whatsappAiOrders: [],
      commissaryTransfers: [],
      franchises: [],
      cateringEvents: [],
      prepForecasts: [],
      lanMeshNodes: [],
      supplierPOs: [],
      scaleTargetGrams: 0,
      scaleLiveGrams: 0,
      activeDarkBrand: '' as typeof base.enterprise.activeDarkBrand,
      kdsQueueThrottled: false,
    },
  };
}
