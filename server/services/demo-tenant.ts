import crypto from 'crypto';
import { hashStaffPin } from '../../src/middleware/auth.ts';
import { createInitialDatabase, type RektrsDatabase } from '../seed.ts';

/**
 * The owner demo restaurant (accounts@rektrs.com / demo-restaurant).
 * Full-access demo data, reset every five hours. Demo-only by construction:
 * every reset entry point hard-codes DEMO_SLUG and never accepts a slug.
 */
export const DEMO_SLUG = 'demo-restaurant';
export const DEMO_OWNER_EMAIL = 'accounts@rektrs.com';
export const DEMO_RESTAURANT_NAME = 'Zill Bill Demo Restaurant';
export const DEMO_BRANCH_NAME = 'Demo Restaurant — Main Branch';
export const DEMO_RESET_INTERVAL_MS = 5 * 60 * 60 * 1000;
export const DEMO_META_KEY = 'demo-tenant-meta';

export interface DemoCredentials {
  ownerEmail: string;
  /** Only present when the platform seeded/generated it; never a real user password. */
  ownerPassword: string | null;
  staffUsername: string;
  staffPassword: string;
  staffPin: string;
  managerPin: string;
  seededAt: string;
  lastResetAt: string | null;
  nextResetAt: string | null;
}

export function isDemoSlug(slug?: string | null): boolean {
  return (slug || '').trim().toLowerCase() === DEMO_SLUG;
}

export function demoTenantEnabled(): boolean {
  return process.env['ZILLBILL_DEMO_TENANT_ENABLED'] !== 'false';
}

function randomPassword(): string {
  return `Demo-${crypto.randomBytes(9).toString('base64url')}-2026`;
}

function randomPin(): string {
  // Avoid the publicly known demo PINs that production hardening strips.
  let pin = '';
  do {
    pin = String(crypto.randomInt(1000, 10000));
  } while (['1111', '2222', '3333', '9999', '1234'].includes(pin));
  return pin;
}

/** Fresh seeded demo credentials. Env overrides win; otherwise generated per reset. */
export function generateDemoCredentials(previous?: Partial<DemoCredentials> | null): DemoCredentials {
  const now = new Date();
  return {
    ownerEmail: DEMO_OWNER_EMAIL,
    ownerPassword:
      process.env['ZILLBILL_DEMO_OWNER_PASSWORD']?.trim() || previous?.ownerPassword || null,
    staffUsername: 'demo.manager',
    staffPassword: process.env['ZILLBILL_DEMO_STAFF_PASSWORD']?.trim() || randomPassword(),
    staffPin: process.env['ZILLBILL_DEMO_STAFF_PIN']?.trim() || randomPin(),
    managerPin: process.env['ZILLBILL_DEMO_MANAGER_PIN']?.trim() || randomPin(),
    seededAt: now.toISOString(),
    lastResetAt: now.toISOString(),
    nextResetAt: new Date(now.getTime() + DEMO_RESET_INTERVAL_MS).toISOString(),
  };
}

/**
 * Complete demo workspace: rich POS seed + every module ON + recipes and
 * pricing as separate, independently populated datasets (recipe/BOM lines
 * reference seeded ingredients; channel/branch/happy-hour prices live on the
 * price fields only). Tax stays OFF until a fiscal plugin is configured.
 */
export function buildDemoDatabase(creds: DemoCredentials): RektrsDatabase {
  const db = createInitialDatabase();
  const now = new Date().toISOString();
  db.branchName = DEMO_BRANCH_NAME;
  db.currency = 'PKR';
  db.modules = db.modules.map((m) => ({ ...m, active: true }));
  db.taxConfig = { cashTaxBps: 0, digitalTaxBps: 0, dualTaxEnabled: false, taxAuthority: 'NONE' };

  const staffPinHash = hashStaffPin(creds.staffPin);
  const managerPinHash = hashStaffPin(creds.managerPin);
  db.staff = db.staff.map((s) => ({
    ...s,
    status: 'ACTIVE' as const,
    branch: DEMO_BRANCH_NAME,
    assignedBranchIds: [DEMO_BRANCH_NAME],
    pin: undefined,
    pinHash: s.role === 'OWNER' || s.role === 'MANAGER' ? managerPinHash : staffPinHash,
    pinAttempts: 0,
    lockedUntil: null,
    ...(s.role === 'OWNER' ? { email: DEMO_OWNER_EMAIL } : {}),
  }));
  if (!db.staff.some((s) => s.role === 'MANAGER')) {
    db.staff.push({
      id: 'staff-demo-manager',
      name: 'Demo Manager',
      email: DEMO_OWNER_EMAIL,
      role: 'MANAGER',
      status: 'ACTIVE',
      pinHash: managerPinHash,
      pinAttempts: 0,
      lockedUntil: null,
      pinUpdatedAt: now,
      branch: DEMO_BRANCH_NAME,
      assignedBranchIds: [DEMO_BRANCH_NAME],
      baseSalaryPaisa: 9500000,
      overtimePaisa: 0,
      tipPoolPaisa: 0,
      lateFinesPaisa: 0,
      peshgiPaisa: 0,
      shiftBlock: 'Full Day',
    });
  }

  // Pricing dataset (separate from recipes): branch + price-level prices for
  // every item, channel prices already seeded, happy-hour where missing.
  db.catalog = db.catalog.map((item) => ({
    ...item,
    branchPrices: { ...(item.branchPrices || {}), [DEMO_BRANCH_NAME]: item.pricePaisa },
    priceLevels: {
      ...(item.priceLevels || {}),
      DINE_IN: item.pricePaisa,
      TAKEAWAY: item.pricePaisa,
      DELIVERY: Math.round(item.pricePaisa * 1.08),
    },
    happyHourPricePaisa: item.happyHourPricePaisa || Math.round(item.pricePaisa * 0.85),
  }));

  // Recipe dataset (separate from pricing): sub-recipes so BOM screens demo
  // raw + sub-recipe lines; every catalog item already carries recipe lines.
  db.subRecipes = [
    {
      id: 'sub-demo-zinger-marinade',
      code: 'SUB-DEMO-001',
      name: 'Zinger Marinade Batch',
      batchOutputQty: 5,
      batchUnit: 'kg',
      components: [
        { ingredientId: 'ing-chicken', qtyInBaseUnit: 4.2, displayQty: 4.2 },
        { ingredientId: 'ing-oil', qtyInBaseUnit: 0.5, displayQty: 0.5 },
      ],
      computedUnitCostPaisa: 41200,
      updatedAt: now,
    },
    {
      id: 'sub-demo-karahi-base',
      code: 'SUB-DEMO-002',
      name: 'Karahi Tomato Base',
      batchOutputQty: 8,
      batchUnit: 'kg',
      components: [
        { ingredientId: 'ing-tomato', qtyInBaseUnit: 6, displayQty: 6 },
        { ingredientId: 'ing-oil', qtyInBaseUnit: 0.8, displayQty: 0.8 },
      ],
      computedUnitCostPaisa: 11800,
      updatedAt: now,
    },
  ] as RektrsDatabase['subRecipes'];

  db.chartOfAccounts = [
    { code: '1001', name: 'Cash in Hand', type: 'ASSET', balancePaisa: 24500000 },
    { code: '1002', name: 'Bank — Operating', type: 'ASSET', balancePaisa: 184500000 },
    { code: '1201', name: 'Inventory — Food & Beverage', type: 'ASSET', balancePaisa: 38600000 },
    { code: '2101', name: 'Accounts Payable — Suppliers', type: 'LIABILITY', balancePaisa: 12400000 },
    { code: '3001', name: 'Owner Capital', type: 'EQUITY', balancePaisa: 250000000 },
    { code: '4001', name: 'Food Sales', type: 'REVENUE', balancePaisa: 96400000 },
    { code: '5001', name: 'Cost of Goods Sold', type: 'EXPENSE', balancePaisa: 31800000 },
    { code: '5101', name: 'Staff Salaries & Wages', type: 'EXPENSE', balancePaisa: 14200000 },
  ];

  db.warehouses = [
    { id: 'wh-demo-main', code: 'WH-MAIN', name: 'Main Store', type: 'MAIN_WAREHOUSE', temperatureZone: 'AMBIENT', isDefaultMain: true, active: true },
    { id: 'wh-demo-kitchen', code: 'WH-KIT', name: 'Kitchen Store', type: 'KITCHEN_STORE', temperatureZone: 'CHILLER_0_4C', isDefaultKitchen: true, active: true },
  ] as RektrsDatabase['warehouses'];
  db.warehouseBalances = db.ingredients.map((ing) => ({
    warehouseId: 'wh-demo-main',
    ingredientId: ing.id,
    qtyOnHand: ing.stockQty,
    parLevel: ing.reorderLevel * 2,
    reorderPoint: ing.reorderLevel,
    avgCostPaisa: ing.avgCostPaisa,
    updatedAt: now,
  })) as RektrsDatabase['warehouseBalances'];
  db.warehouseTransfers = [];
  db.productionBatches = [];
  db.inventoryBatches = db.ingredients.slice(0, 6).map((ing, idx) => ({
    id: `batch-demo-${idx + 1}`,
    ingredientId: ing.id,
    lotNumber: `LOT-DEMO-${1001 + idx}`,
    qtyRemaining: Math.max(1, Math.round(ing.stockQty / 2)),
    unit: ing.unit,
    unitCostPaisa: ing.avgCostPaisa,
    receivedAt: now,
    expiryDate: new Date(Date.now() + (idx + 3) * 24 * 60 * 60 * 1000).toISOString(),
  })) as RektrsDatabase['inventoryBatches'];
  db.vendorContracts = [
    {
      id: 'vc-demo-poultry',
      supplierName: 'Demo Poultry Suppliers',
      ingredientId: 'ing-chicken',
      contractedRatePaisa: 68000,
      maxVariancePct: 5,
      validUntil: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ] as RektrsDatabase['vendorContracts'];
  db.franchiseBranches = [
    {
      id: 'fr-demo-main',
      branchCode: 'DEMO-MAIN',
      branchName: DEMO_BRANCH_NAME,
      city: 'Lahore',
      isFranchise: false,
      royaltyPct: 0,
      marketingFundPct: 0,
      taxMode: 'NONE',
      active: true,
      createdAt: now,
    },
    {
      id: 'fr-demo-franchise',
      branchCode: 'DEMO-F7',
      branchName: 'Demo Franchise — F-7',
      city: 'Islamabad',
      isFranchise: true,
      franchiseeName: 'Demo Franchise Partner',
      royaltyPct: 6,
      marketingFundPct: 2,
      taxMode: 'NONE',
      active: true,
      createdAt: now,
    },
  ];
  db.eventBookings = [];
  db.khataEvents = [];
  db.fiscalOutbox = [];
  db.intercomPings = [];
  db.aggregatorItemMappings = [];
  db.aggregatorPayoutBatches = [];
  db.importBatches = [];
  db.printSpoolQueue = [];
  db.offlineLanSyncedKeys = [];

  db.auditLogs = [
    {
      id: `aud-demo-reset-${Date.now()}`,
      timestamp: now,
      actor: 'Zill Bill Demo Reset',
      role: 'PLATFORM_ADMIN',
      action: 'DEMO_DATA_RESET',
      detail: 'Demo restaurant restored to the complete full-access demo dataset (auto-reset every 5 hours).',
      severity: 'INFO',
    },
    ...db.auditLogs,
  ] as RektrsDatabase['auditLogs'];

  return db;
}

export function demoDataCounts(db: RektrsDatabase): Record<string, number> {
  return {
    modulesActive: db.modules.filter((m) => m.active).length,
    modulesTotal: db.modules.length,
    catalog: db.catalog.length,
    recipes: db.catalog.filter((i) => (i.recipe || []).length > 0).length,
    subRecipes: db.subRecipes?.length || 0,
    ingredients: db.ingredients.length,
    staff: db.staff.length,
    tables: db.tables.length,
    orders: db.orders.length,
    customers: db.customers.length,
    riders: db.riders.length,
    journals: db.journals.length,
    reservations: db.reservations.length,
    giftCards: db.giftCards.length,
  };
}
