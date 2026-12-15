import { sql } from 'drizzle-orm';
import { isSqlConfigured, sqlDb } from '../../src/db/index.ts';
import {
  loadLocalControlState,
  saveLocalControlState,
  upsertLocalTenantWithExactSlug,
} from '../../src/db/local-fallback-store.ts';
import { tenants, tenantSnapshots } from '../../src/db/schema.ts';
import { withTransientSqlRetry } from '../../src/db/repository.ts';
import { hashStaffPin } from '../../src/middleware/auth.ts';
import { createInitialDatabase, type RektrsDatabase } from '../seed.ts';
import type {
  CurrencyCode,
  FloorTable,
  MenuItem,
  ModuleId,
  StaffMember,
  TenantSummary,
} from '../../src/types/rektrs.ts';
import type { MenuItemDraft, PlanId } from '../types/zillbill.ts';

export const STARTER_MODULE_IDS: ModuleId[] = ['P-01'];

export const GROWTH_MODULE_IDS: ModuleId[] = [
  'M-01',
  'M-02',
  'M-03',
  'M-05',
  'M-08',
  'M-14',
  'P-01',
  'P-04',
  'P-07',
];

export const PRO_MODULE_IDS: ModuleId[] = [
  'M-01',
  'M-02',
  'M-03',
  'M-04',
  'M-05',
  'M-06',
  'M-07',
  'M-08',
  'M-09',
  'M-10',
  'M-11',
  'M-12',
  'M-13',
  'M-14',
  'P-01',
  'P-04',
  'P-05',
  'P-06',
  'P-07',
  'P-08',
  'E-01',
  'E-02',
  'E-03',
  'E-04',
  'E-05',
  'E-06',
  'E-07',
  'E-08',
];

/**
 * Maps Zill Bill subscription plans to the exact live POS & ERP modules unlocked for that tenant:
 * - Starter (Rs 6,000/mo): POS Till + Pay core + PRA Dual-Tax + Shifts & Blind Close-Z
 * - Growth (Rs 12,000/mo): All 5 products (POS, Kitchen KDS, Connect Floor/Waiter, Pay, Insights/Accounting/Inventory/Khata/QR)
 * - Pro (Rs 24,000/mo): Everything in Growth + Multi-Branch Consolidated P&L, Delivery Dispatch, Aggregator Hub, Workforce, Menu TV, Kiosk
 */
export function getModuleIdsForZillBillPlan(plan: PlanId): ModuleId[] {
  if (plan === 'starter') return [...STARTER_MODULE_IDS];
  if (plan === 'pro') return [...PRO_MODULE_IDS];
  return [...GROWTH_MODULE_IDS];
}

export function mapPlanIdToPackageTier(plan: PlanId): 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE' {
  if (plan === 'starter') return 'STARTER';
  if (plan === 'pro') return 'ENTERPRISE';
  return 'GROWTH';
}

export interface ProvisionPosTenantInput {
  slug: string;
  restaurantName: string;
  branchName: string;
  ownerName: string;
  ownerEmail: string;
  plan: PlanId;
  tablesCount: number;
  menuItems: MenuItemDraft[];
  staffPin: string;
  isDemo?: boolean;
}

function guessCategoryAndStation(
  name: string
): { category: MenuItem['category']; station: MenuItem['station'] } {
  const lower = name.toLowerCase();
  if (/(tea|chai|coffee|latte|margarita|cola|shake|drink|juice|water|lassi|espresso|flat white)/.test(lower)) {
    return { category: 'Drinks', station: 'Drinks' };
  }
  if (/(karahi|handi|biryani|pulao|nihari|haleem|curry)/.test(lower)) {
    return { category: 'Karahi', station: 'Karahi' };
  }
  if (/(tikka|kabab|kebab|malai|boti|bbq|grill|steak|charcoal|platter)/.test(lower)) {
    return { category: 'BBQ', station: 'Grill' };
  }
  if (/(naan|roti|paratha|fries|toast|bread|salad|side|starter|samosa)/.test(lower)) {
    return { category: 'Sides', station: 'Tandoor' };
  }
  if (/(deal|combo|family|feast|box)/.test(lower)) {
    return { category: 'Deals', station: 'Grill' };
  }
  return { category: 'Burgers', station: 'Grill' };
}

function buildFloorTables(tablesCount: number): FloorTable[] {
  const count = Math.max(0, Math.min(60, Math.round(tablesCount)));
  if (count === 0) return [];

  const zones: FloorTable['zone'][] = ['Ground Floor', 'Family Hall', 'Rooftop'];
  const out: FloorTable[] = [];
  for (let i = 0; i < count; i++) {
    const num = i + 1;
    const zone = zones[Math.floor(i / 8) % zones.length];
    const col = i % 4;
    const row = Math.floor((i % 8) / 4);
    out.push({
      id: `tbl-${num}`,
      name: `T${num}`,
      zone,
      seats: num % 3 === 0 ? 6 : num % 2 === 0 ? 4 : 2,
      shape: num % 3 === 0 ? 'rect' : num % 2 === 0 ? 'square' : 'round',
      status: 'FREE',
      tablePin: String(1000 + ((num * 137) % 8999)),
      posX: 40 + col * 155,
      posY: 40 + row * 135,
    });
  }
  return out;
}

/**
 * Constructs a real live RektrsDatabase workspace for a Zill Bill tenant.
 * - Demo tenant ('rektrs') gets a rich live shift, floor tables, KDS tickets, and balanced ledger.
 * - Newly provisioned customer/admin tenants get their exact branch name, T1..TN tables,
 *   custom integer-paisa menu items, scrypt-hashed Staff PIN, and plan-tier unlocked modules.
 */
export function buildProvisionedPosDatabase(input: ProvisionPosTenantInput): RektrsDatabase {
  const base = createInitialDatabase();
  const activeSet = new Set<ModuleId>(getModuleIdsForZillBillPlan(input.plan));
  const branchName = input.branchName.trim() || `${input.restaurantName.trim()} Main Branch`;
  const ownerName = input.ownerName.trim() || 'Restaurant Owner';
  const cleanPin = /^\d{4,6}$/.test(input.staffPin.trim()) ? input.staffPin.trim() : '1234';
  const pinHash = hashStaffPin(cleanPin);

  const modules = base.modules.map((m) => ({
    ...m,
    active: activeSet.has(m.id),
  }));

  if (input.isDemo) {
    const ownerOverrideHash = hashStaffPin('9999');
    const demoStaff: StaffMember[] = base.staff.map((s) => ({
      ...s,
      status: 'ACTIVE',
      branch: branchName,
      pin: undefined,
      pinHash: s.role === 'OWNER' || s.role === 'MANAGER' ? ownerOverrideHash : pinHash,
      pinAttempts: 0,
      lockedUntil: null,
    }));

    return {
      ...base,
      branchName,
      currency: 'PKR',
      modules,
      staff: demoStaff,
    };
  }

  // Distinct manager override hash so OWNER never collides with or shadows CASHIER's bootstrap PIN (R-16)
  const distinctOwnerOverridePin = (input.staffPin || '1234').trim() === '9999' ? '8888' : '9999';
  const ownerOverrideHash = hashStaffPin(distinctOwnerOverridePin);
  const nowIso = new Date().toISOString();
  const staff: StaffMember[] = [
    {
      id: `staff-owner-${input.slug}`,
      name: ownerName,
      email: input.ownerEmail,
      role: 'OWNER',
      status: 'ACTIVE',
      pinHash: ownerOverrideHash,
      pinAttempts: 0,
      lockedUntil: null,
      pinUpdatedAt: nowIso,
      branch: branchName,
      assignedBranchIds: [branchName],
      baseSalaryPaisa: 0,
      overtimePaisa: 0,
      tipPoolPaisa: 0,
      lateFinesPaisa: 0,
      peshgiPaisa: 0,
      shiftBlock: 'Full Day',
    },
    {
      id: `staff-cashier-${input.slug}`,
      name: `${branchName} Cashier`,
      role: 'CASHIER',
      status: 'ACTIVE',
      pinHash,
      pinAttempts: 0,
      lockedUntil: null,
      pinUpdatedAt: nowIso,
      branch: branchName,
      assignedBranchIds: [branchName],
      baseSalaryPaisa: 5200000,
      overtimePaisa: 0,
      tipPoolPaisa: 0,
      lateFinesPaisa: 0,
      peshgiPaisa: 0,
      shiftBlock: 'Morning 10-6',
    },
    {
      id: `staff-kitchen-${input.slug}`,
      name: `${branchName} Kitchen Lead`,
      role: 'KITCHEN',
      status: 'ACTIVE',
      pinHash,
      pinAttempts: 0,
      lockedUntil: null,
      pinUpdatedAt: nowIso,
      branch: branchName,
      assignedBranchIds: [branchName],
      baseSalaryPaisa: 5800000,
      overtimePaisa: 0,
      tipPoolPaisa: 0,
      lateFinesPaisa: 0,
      peshgiPaisa: 0,
      shiftBlock: 'Morning 10-6',
    },
    {
      id: `staff-waiter-${input.slug}`,
      name: `${branchName} Floor Server`,
      role: 'WAITER',
      status: 'ACTIVE',
      pinHash,
      pinAttempts: 0,
      lockedUntil: null,
      pinUpdatedAt: nowIso,
      branch: branchName,
      assignedBranchIds: [branchName],
      baseSalaryPaisa: 4200000,
      overtimePaisa: 0,
      tipPoolPaisa: 0,
      lateFinesPaisa: 0,
      peshgiPaisa: 0,
      shiftBlock: 'Evening 6-2',
    },
  ];

  const validItems = input.menuItems.filter((item) => item.name.trim().length > 0);
  const catalog: MenuItem[] =
    validItems.length > 0
      ? validItems.map((item, idx) => {
          const guessed = guessCategoryAndStation(item.name);
          return {
            id: `zb-item-${idx + 1}`,
            name: item.name.trim(),
            category: guessed.category,
            pricePaisa: Math.max(100, Math.round(item.price_paisa ?? 0)),
            prepMinutes: guessed.station === 'Drinks' ? 4 : 12,
            station: guessed.station,
            barcode: `89640020${String(idx + 1).padStart(4, '0')}`,
            soldOut86: false,
            isQuickKey: idx < 8,
            modifierGroups: [],
            recipe: [],
            recipeYieldQty: 1,
            recipeYieldUnit: 'portions',
            includeTrimWastage: true,
            wastageBufferPct: 0,
            targetFoodCostPct: 32,
          };
        })
      : base.catalog.slice(0, 6);

  const tables = buildFloorTables(input.tablesCount);

  return {
    ...base,
    branchName,
    currency: 'PKR',
    modules,
    staff,
    catalog,
    tables,
    orders: [],
    kdsTickets: [],
    waitlist: [],
    reservations: [],
    stockLogs: [],
    riders: input.plan === 'pro' ? base.riders : [],
    customers: [],
    giftCards: [],
    corporates: [],
    currentShift: {
      id: `shift-1-${input.slug}`,
      shiftNumber: 1,
      tillName: `${branchName} Till #1`,
      cashierName: ownerName,
      openedAt: nowIso,
      openingFloatPaisa: 1000000,
      status: 'OPEN',
      cashEvents: [],
      hygieneChecklistDone: true,
    },
    nextShiftNumber: 2,
    nextOrderSeq: 1001,
    journals: [],
    zReports: [],
    auditLogs: [
      {
        id: `aud-zb-prov-${Date.now()}`,
        timestamp: nowIso,
        actor: ownerName,
        role: 'OWNER',
        action: 'ZILLBILL_TENANT_PROVISIONED',
        detail: `Provisioned "${input.restaurantName.trim()}" (${input.slug}.zillbill.com) on Zill Bill ${input.plan.toUpperCase()} plan with ${tables.length} tables and ${catalog.length} menu items.`,
        severity: 'INFO',
      },
    ],
    aggregators: base.aggregators.map((a) => ({ ...a, ordersToday: 0, salesPaisa: 0 })),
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
    enterprise: {
      ...base.enterprise,
      whatsappAiOrders: [],
      commissaryTransfers: [],
      cateringEvents: [],
      supplierPOs: [],
    },
  };
}

let controlTableReady = false;

/**
 * Verifies that the Zill Bill control-plane tables (managed via Drizzle schema push)
 * are reachable by the runtime Cloud SQL user without attempting runtime DDL.
 */
export async function ensureZillBillControlTable(): Promise<boolean> {
  if (controlTableReady) return true;
  if (!isSqlConfigured()) {
    return false;
  }
  try {
    await withTransientSqlRetry(() =>
      sqlDb.execute(sql`SELECT 1 FROM zillbill_control_state LIMIT 1`)
    );
    await withTransientSqlRetry(() =>
      sqlDb.execute(sql`SELECT 1 FROM zb_accounts LIMIT 1`)
    );
    controlTableReady = true;
    return true;
  } catch (err) {
    console.warn(
      '[zillbill-control-plane] PostgreSQL unavailable, using local fallback store:',
      err instanceof Error ? err.message : String(err)
    );
    return false;
  }
}

export async function loadZillBillControlState<T>(): Promise<T | null> {
  if (!isSqlConfigured()) {
    return loadLocalControlState<T>();
  }
  const ok = await ensureZillBillControlTable();
  if (!ok) return loadLocalControlState<T>();
  try {
    const result = await withTransientSqlRetry(() =>
      sqlDb.execute(sql`SELECT state_json FROM zillbill_control_state WHERE id = 'primary' LIMIT 1`)
    );
    const rows = (result as { rows?: Array<{ state_json?: unknown }> }).rows ?? [];
    if (rows.length === 0 || !rows[0]?.state_json) return null;
    return rows[0].state_json as T;
  } catch (err) {
    console.warn('[zillbill-control-plane] Could not read control state from SQL:', err instanceof Error ? err.message : String(err));
    return loadLocalControlState<T>();
  }
}

/**
 * Generic keyed platform state (same durable table, separate row id).
 * Used for super-admin suite state so plans/CRM/comms survive restarts.
 * Callers must encrypt secrets before handing state over.
 */
export async function loadKeyedControlState<T>(id: string): Promise<T | null> {
  if (!isSqlConfigured()) return null;
  const ok = await ensureZillBillControlTable();
  if (!ok) return null;
  try {
    const result = await withTransientSqlRetry(() =>
      sqlDb.execute(sql`SELECT state_json FROM zillbill_control_state WHERE id = ${id} LIMIT 1`)
    );
    const rows = (result as { rows?: Array<{ state_json?: unknown }> }).rows ?? [];
    if (rows.length === 0 || !rows[0]?.state_json) return null;
    return rows[0].state_json as T;
  } catch (err) {
    console.warn('[zillbill-control-plane] Could not read keyed state:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

export async function saveKeyedControlState(id: string, state: unknown): Promise<boolean> {
  if (!isSqlConfigured()) return false;
  const ok = await ensureZillBillControlTable();
  if (!ok) return false;
  try {
    const serialized = JSON.stringify(state);
    await withTransientSqlRetry(() =>
      sqlDb.execute(sql`
        INSERT INTO zillbill_control_state (id, state_json, updated_at)
        VALUES (${id}, ${serialized}::jsonb, NOW())
        ON CONFLICT (id)
        DO UPDATE SET state_json = EXCLUDED.state_json, updated_at = NOW()
      `)
    );
    return true;
  } catch (err) {
    console.warn('[zillbill-control-plane] Could not save keyed state:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

export interface NormalizedSyncPayload {
  users: Array<{
    id: string;
    email: string;
    name: string;
    auth_provider: string;
    password_hash: string;
    master_admin: boolean;
    created_at: string;
    restaurant_name?: string;
    slug?: string | null;
  }>;
  bundles: Array<{
    account: { id: string; email: string; owner_name: string; restaurant_name: string; slug: string; created_at: string };
    tenant: { id: string; account_id: string; slug: string; status: string; branch_name: string; tables_count: number; menu_items: unknown[] };
    staffPinHash: string | null;
    subscription: { id: string; status: string; plan_id: string; sendqon_addon: boolean; monthly_paisa: number; trial_ends_at: string; current_period_end: string };
    invoices: Array<{ id: string; amount_paisa: number; status: string; kind: string; period_start: string; period_end: string; created_at: string; paid_at?: string | null }>;
  }>;
  demoRequests: Array<{
    id: string;
    full_name: string;
    business_email: string;
    phone: string;
    restaurant_name: string;
    business_type: string;
    locations: number;
    country: string;
    message?: string;
    status: string;
    created_at: string;
  }>;
  reminders: Array<{
    id: string;
    account_id: string;
    invoice_id?: string;
    kind: string;
    dedupe_key: string;
    status: string;
    created_at: string;
  }>;
}

export async function saveZillBillControlState(state: NormalizedSyncPayload): Promise<boolean> {
  if (!isSqlConfigured()) {
    return saveLocalControlState(state);
  }
  const ok = await ensureZillBillControlTable();
  if (!ok) return saveLocalControlState(state);
  try {
    const serialized = JSON.stringify(state);
    await withTransientSqlRetry(() =>
      sqlDb.execute(sql`
        INSERT INTO zillbill_control_state (id, state_json, updated_at)
        VALUES ('primary', ${serialized}::jsonb, NOW())
        ON CONFLICT (id)
        DO UPDATE SET state_json = EXCLUDED.state_json, updated_at = NOW()
      `)
    );

    // Mirror normalized zillbill-engine relational tables cleanly in SQL
    for (const u of state.users) {
      await sqlDb.execute(sql`
        INSERT INTO zb_accounts (id, email, owner_name, restaurant_name, slug, auth_provider, password_hash, master_admin, created_at)
        VALUES (${u.id}, ${u.email.toLowerCase()}, ${u.name}, ${u.restaurant_name || ''}, ${u.slug || null}, ${u.auth_provider}, ${u.password_hash}, ${u.master_admin}, ${u.created_at}::timestamptz)
        ON CONFLICT (email) DO UPDATE SET
          owner_name = EXCLUDED.owner_name,
          restaurant_name = COALESCE(NULLIF(EXCLUDED.restaurant_name, ''), zb_accounts.restaurant_name),
          slug = COALESCE(EXCLUDED.slug, zb_accounts.slug),
          auth_provider = EXCLUDED.auth_provider,
          password_hash = COALESCE(NULLIF(EXCLUDED.password_hash, ''), zb_accounts.password_hash),
          master_admin = EXCLUDED.master_admin
      `);
    }

    for (const b of state.bundles) {
      await sqlDb.execute(sql`
        INSERT INTO zb_accounts (id, email, owner_name, restaurant_name, slug, auth_provider, password_hash, master_admin, created_at)
        VALUES (${b.account.id}, ${b.account.email.toLowerCase()}, ${b.account.owner_name}, ${b.account.restaurant_name}, ${b.account.slug}, 'password', '', FALSE, ${b.account.created_at}::timestamptz)
        ON CONFLICT (email) DO UPDATE SET
          owner_name = EXCLUDED.owner_name,
          restaurant_name = EXCLUDED.restaurant_name,
          slug = EXCLUDED.slug
      `);
      const accRow = await sqlDb.execute(sql`SELECT id FROM zb_accounts WHERE email = ${b.account.email.toLowerCase()} LIMIT 1`);
      const resolvedAccountId =
        ((accRow as unknown as { rows?: Array<{ id: string }> }).rows?.[0]?.id) || b.account.id;

      await sqlDb.execute(sql`
        INSERT INTO zb_subscriptions (id, account_id, plan_id, status, sendqon_addon, monthly_paisa, trial_ends_at, current_period_end, created_at)
        VALUES (${b.subscription.id}, ${resolvedAccountId}, ${b.subscription.plan_id}, ${b.subscription.status}, ${b.subscription.sendqon_addon}, ${b.subscription.monthly_paisa}, ${b.subscription.trial_ends_at}::timestamptz, ${b.subscription.current_period_end}::timestamptz, ${b.account.created_at}::timestamptz)
        ON CONFLICT (id) DO UPDATE SET
          plan_id = EXCLUDED.plan_id,
          status = EXCLUDED.status,
          sendqon_addon = EXCLUDED.sendqon_addon,
          monthly_paisa = EXCLUDED.monthly_paisa,
          trial_ends_at = EXCLUDED.trial_ends_at,
          current_period_end = EXCLUDED.current_period_end
      `);

      await sqlDb.execute(sql`
        INSERT INTO zb_tenants (id, account_id, slug, status, branch_name, tables_count, menu_items, staff_pin_hash, created_at)
        VALUES (${b.tenant.id}, ${resolvedAccountId}, ${b.tenant.slug}, ${b.tenant.status}, ${b.tenant.branch_name}, ${b.tenant.tables_count}, ${JSON.stringify(b.tenant.menu_items)}::jsonb, ${b.staffPinHash || ''}, ${b.account.created_at}::timestamptz)
        ON CONFLICT (slug) DO UPDATE SET
          status = EXCLUDED.status,
          branch_name = EXCLUDED.branch_name,
          tables_count = EXCLUDED.tables_count,
          menu_items = EXCLUDED.menu_items,
          staff_pin_hash = COALESCE(NULLIF(EXCLUDED.staff_pin_hash, ''), zb_tenants.staff_pin_hash)
      `);

      for (const inv of b.invoices) {
        await sqlDb.execute(sql`
          INSERT INTO zb_invoices (id, account_id, amount_paisa, status, kind, period_start, period_end, created_at, paid_at)
          VALUES (${inv.id}, ${resolvedAccountId}, ${inv.amount_paisa}, ${inv.status}, ${inv.kind}, ${inv.period_start}::timestamptz, ${inv.period_end}::timestamptz, ${inv.created_at}::timestamptz, ${inv.paid_at ? inv.paid_at : null}::timestamptz)
          ON CONFLICT (id) DO UPDATE SET
            status = EXCLUDED.status,
            paid_at = EXCLUDED.paid_at
        `);
      }
    }

    for (const d of state.demoRequests) {
      await sqlDb.execute(sql`
        INSERT INTO zb_demo_requests (id, full_name, business_email, phone, restaurant_name, business_type, locations, country, message, status, created_at)
        VALUES (${d.id}, ${d.full_name}, ${d.business_email}, ${d.phone}, ${d.restaurant_name}, ${d.business_type}, ${Math.max(1, d.locations)}, ${d.country}, ${d.message || ''}, ${d.status}, ${d.created_at}::timestamptz)
        ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status
      `);
    }

    for (const r of state.reminders) {
      await sqlDb.execute(sql`
        INSERT INTO zb_reminders (id, account_id, invoice_id, kind, dedupe_key, status, created_at)
        VALUES (${r.id}, ${r.account_id}, ${r.invoice_id || ''}, ${r.kind}, ${r.dedupe_key}, ${r.status}, ${r.created_at}::timestamptz)
        ON CONFLICT (dedupe_key) DO UPDATE SET status = EXCLUDED.status
      `);
    }

    return true;
  } catch (err) {
    console.warn('[zillbill-control-plane] Could not persist control state to SQL:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

/**
 * Upserts a provisioned Zill Bill tenant into the live POS PostgreSQL `tenants` + `tenant_snapshots`
 * tables using its exact subdomain slug as primary ID so `X-Rektrs-Tenant: <slug>` resolves immediately.
 */
export async function upsertTenantWithExactSlugInSql(params: {
  slug: string;
  name: string;
  branchName: string;
  currency?: CurrencyCode;
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  monthlyMrrPkr: number;
  seedState: RektrsDatabase;
}): Promise<TenantSummary> {
  const currency: CurrencyCode = params.currency || 'PKR';
  const status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED' = params.status || 'ACTIVE';
  const nowIso = new Date().toISOString();

  if (!isSqlConfigured()) {
    return upsertLocalTenantWithExactSlug(params);
  }

  try {
    await withTransientSqlRetry(() =>
      sqlDb.transaction(async (tx) => {
        await tx
          .insert(tenants)
          .values({
            id: params.slug,
            slug: params.slug,
            name: params.name.trim(),
            branchName: params.branchName.trim(),
            currency,
            packageTier: params.packageTier,
            status,
            isSandbox: false,
            onboarded: true,
            monthlyMrrPkr: params.monthlyMrrPkr,
          })
          .onConflictDoNothing();

        await tx
          .insert(tenantSnapshots)
          .values({
            tenantId: params.slug,
            version: 1,
            stateJson: params.seedState,
          })
          .onConflictDoNothing();
      })
    );
  } catch (err) {
    console.warn(
      `[zillbill-control-plane] Could not persist tenant "${params.slug}" to SQL (using in-memory cache):`,
      err instanceof Error ? err.message : String(err)
    );
  }

  return {
    id: params.slug,
    slug: params.slug,
    name: params.name.trim(),
    branchName: params.branchName.trim(),
    currency,
    packageTier: params.packageTier,
    status,
    isSandbox: false,
    onboarded: true,
    monthlyMrrPkr: params.monthlyMrrPkr,
    createdAt: nowIso,
  };
}
