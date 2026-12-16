import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { isSqlConfigured, sqlDb } from '../../src/db/index.ts';
import { DurableTenantStore } from './durable-module-store.ts';

export interface NormalizedZbUser {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  auth_provider?: string;
  master_admin?: boolean;
  slug?: string | null;
  restaurant_name?: string;
  created_at?: string;
  [key: string]: unknown;
}

export interface NormalizedZbTenantBundle {
  tenant: {
    id?: string;
    slug: string;
    status?: string;
    plan_code?: string;
    [key: string]: unknown;
  };
  account: {
    email: string;
    restaurant_name?: string;
    [key: string]: unknown;
  };
  invoices?: Array<{
    id: string;
    status?: string;
    amount_paisa?: number;
    due_date?: string;
    paid_at?: string | null;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

export interface NormalizedZbAuditEvent {
  id: string;
  actor_email: string;
  action: string;
  target_slug?: string | null;
  details?: unknown;
  created_at: string;
}

// Per-entity O(1) bounded LRU durable stores (keyed individually by email / slug, NEVER a global blob!)
const zbUsersStore = new DurableTenantStore<NormalizedZbUser>('zb_cp_user', 2000);
const zbTenantsStore = new DurableTenantStore<NormalizedZbTenantBundle>('zb_cp_tenant', 2000);
const zbAuditStore = new DurableTenantStore<NormalizedZbAuditEvent[]>('zb_cp_audit', 50);

// Index of known local keys for cold enumeration in non-SQL mode
function getLocalCpDir(): string {
  const explicit = process.env.REKTRS_LOCAL_DATA_DIR;
  const isTest = Boolean(process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT || process.env.VITEST);
  return explicit
    ? explicit
    : isTest
      ? path.join(os.tmpdir(), 'rektrs-durable-modules', `test-${process.pid}`)
      : path.join(os.tmpdir(), 'rektrs-durable-modules');
}

export interface ControlPlaneWriteTelemetry {
  singleUserWrites: number;
  singleTenantWrites: number;
  singleInvoiceWrites: number;
  auditWrites: number;
  lastWriteOp: string | null;
}

const telemetry: ControlPlaneWriteTelemetry = {
  singleUserWrites: 0,
  singleTenantWrites: 0,
  singleInvoiceWrites: 0,
  auditWrites: 0,
  lastWriteOp: null,
};

export function getControlPlaneWriteTelemetry(): ControlPlaneWriteTelemetry {
  return { ...telemetry };
}

export function resetControlPlaneWriteTelemetry(): void {
  telemetry.singleUserWrites = 0;
  telemetry.singleTenantWrites = 0;
  telemetry.singleInvoiceWrites = 0;
  telemetry.auditWrites = 0;
  telemetry.lastWriteOp = null;
}

/**
 * O(1) single-user upsert — touches ONLY 1 row in zb_users (never rewrites other users or tenants).
 */
export async function upsertZbUser(user: NormalizedZbUser): Promise<void> {
  const email = user.email.trim().toLowerCase();
  const normalized: NormalizedZbUser = { ...user, email };
  telemetry.singleUserWrites++;
  telemetry.lastWriteOp = `UPSERT_USER:${email}`;

  if (!isSqlConfigured()) {
    zbUsersStore.set(email, normalized);
    return;
  }

  await sqlDb.execute(
    sql`INSERT INTO zb_users (email, id, name, password_hash, auth_provider, master_admin, slug, restaurant_name, updated_at)
        VALUES (
          ${email},
          ${normalized.id},
          ${normalized.name || ''},
          ${normalized.password_hash || ''},
          ${normalized.auth_provider || 'password'},
          ${Boolean(normalized.master_admin)},
          ${normalized.slug ?? null},
          ${normalized.restaurant_name || ''},
          NOW()
        )
        ON CONFLICT (email) DO UPDATE SET
          name = EXCLUDED.name,
          password_hash = EXCLUDED.password_hash,
          auth_provider = EXCLUDED.auth_provider,
          master_admin = EXCLUDED.master_admin,
          slug = EXCLUDED.slug,
          restaurant_name = EXCLUDED.restaurant_name,
          version = zb_users.version + 1,
          updated_at = NOW()`
  );
}

/**
 * O(1) indexed user lookup by email.
 */
export async function getZbUserByEmail(emailRaw: string): Promise<NormalizedZbUser | null> {
  const email = emailRaw.trim().toLowerCase();
  if (!isSqlConfigured()) {
    return zbUsersStore.get(email) ?? null;
  }

  const res = await sqlDb.execute(
    sql`SELECT id, email, name, password_hash, auth_provider, master_admin, slug, restaurant_name, created_at
        FROM zb_users WHERE email = ${email} LIMIT 1`
  );
  const rows = (res as unknown as { rows?: NormalizedZbUser[] }).rows || [];
  return rows[0] ?? null;
}

/**
 * O(1) single-tenant bundle + invoices upsert — touches ONLY 1 tenant row (never rewrites all tenants).
 */
export async function upsertZbTenantBundle(bundle: NormalizedZbTenantBundle): Promise<void> {
  const slug = bundle.tenant.slug.trim().toLowerCase();
  telemetry.singleTenantWrites++;
  telemetry.lastWriteOp = `UPSERT_TENANT:${slug}`;

  if (!isSqlConfigured()) {
    zbTenantsStore.set(slug, bundle);
    return;
  }

  const tenantId = String(bundle.tenant.id || slug);
  const email = String(bundle.account?.email || '').trim().toLowerCase();
  const restaurantName = String(bundle.account?.restaurant_name || slug);
  const planCode = String(bundle.tenant.plan_code || 'STARTER');
  const status = String(bundle.tenant.status || 'ACTIVE');
  const bundleJson = JSON.stringify(bundle);

  await sqlDb.transaction(async (tx) => {
    await tx.execute(
      sql`INSERT INTO zb_tenants (slug, tenant_id, account_email, restaurant_name, plan_code, status, bundle_json, updated_at)
          VALUES (${slug}, ${tenantId}, ${email}, ${restaurantName}, ${planCode}, ${status}, ${bundleJson}::jsonb, NOW())
          ON CONFLICT (slug) DO UPDATE SET
            account_email = EXCLUDED.account_email,
            restaurant_name = EXCLUDED.restaurant_name,
            plan_code = EXCLUDED.plan_code,
            status = EXCLUDED.status,
            bundle_json = EXCLUDED.bundle_json,
            version = zb_tenants.version + 1,
            updated_at = NOW()`
    );

    if (Array.isArray(bundle.invoices)) {
      for (const inv of bundle.invoices) {
        if (!inv?.id) continue;
        telemetry.singleInvoiceWrites++;
        const invJson = JSON.stringify(inv);
        await tx.execute(
          sql`INSERT INTO zb_invoices (id, tenant_slug, status, amount_paisa, due_date, paid_at, invoice_json, updated_at)
              VALUES (
                ${inv.id},
                ${slug},
                ${String(inv.status || 'PENDING')},
                ${Math.max(0, Math.round(Number(inv.amount_paisa) || 0))},
                ${inv.due_date ? String(inv.due_date) : null}::timestamptz,
                ${inv.paid_at ? String(inv.paid_at) : null}::timestamptz,
                ${invJson}::jsonb,
                NOW()
              )
              ON CONFLICT (id) DO UPDATE SET
                status = EXCLUDED.status,
                amount_paisa = EXCLUDED.amount_paisa,
                paid_at = EXCLUDED.paid_at,
                invoice_json = EXCLUDED.invoice_json,
                updated_at = NOW()`
        );
      }
    }
  });
}

/**
 * O(1) indexed tenant bundle lookup by slug.
 */
export async function getZbTenantBundleBySlug(slugRaw: string): Promise<NormalizedZbTenantBundle | null> {
  const slug = slugRaw.trim().toLowerCase();
  if (!isSqlConfigured()) {
    return zbTenantsStore.get(slug) ?? null;
  }

  const res = await sqlDb.execute(
    sql`SELECT bundle_json FROM zb_tenants WHERE slug = ${slug} LIMIT 1`
  );
  const rows = (res as unknown as { rows?: Array<{ bundle_json: NormalizedZbTenantBundle }> }).rows || [];
  return rows[0]?.bundle_json ?? null;
}

/**
 * O(1) append-only platform audit event write.
 */
export async function recordZbAuditEvent(event: NormalizedZbAuditEvent): Promise<void> {
  telemetry.auditWrites++;
  telemetry.lastWriteOp = `AUDIT:${event.action}`;

  if (!isSqlConfigured()) {
    let list = zbAuditStore.get('platform');
    if (!list) {
      zbAuditStore.set('platform', []);
      list = zbAuditStore.get('platform')!;
    }
    list.unshift(event);
    if (list.length > 500) list.length = 500;
    return;
  }

  const detailsJson = JSON.stringify(event.details ?? {});
  await sqlDb.execute(
    sql`INSERT INTO zb_audit_events (id, actor_email, action, target_slug, details_json, created_at)
        VALUES (${event.id}, ${event.actor_email}, ${event.action}, ${event.target_slug ?? null}, ${detailsJson}::jsonb, ${event.created_at}::timestamptz)
        ON CONFLICT (id) DO NOTHING`
  );
}


/** Legacy normalized tables fallback (pre-migration-013 schema). */
async function loadLegacyZbControlPlaneRecords(): Promise<{
  users: NormalizedZbUser[];
  bundles: NormalizedZbTenantBundle[];
} | null> {
  const [aRes, tRes, sRes] = await Promise.all([
    sqlDb.execute(sql`SELECT id, email, owner_name, restaurant_name, slug, auth_provider, password_hash, master_admin, created_at FROM zb_accounts`),
    sqlDb.execute(sql`SELECT id, account_id, slug, status, branch_name, tables_count, menu_items, staff_pin_hash, created_at FROM zb_tenants`),
    sqlDb.execute(sql`SELECT id, account_id, plan_id, status, sendqon_addon, monthly_paisa, trial_ends_at, current_period_end, created_at FROM zb_subscriptions`),
  ]);
  const accounts = ((aRes as unknown as { rows?: Array<Record<string, unknown>> }).rows || []);
  const tenants = ((tRes as unknown as { rows?: Array<Record<string, unknown>> }).rows || []);
  const subs = ((sRes as unknown as { rows?: Array<Record<string, unknown>> }).rows || []);
  const users: NormalizedZbUser[] = accounts
    .filter((a) => a.email && a.password_hash)
    .map((a) => ({
      id: String(a.id), email: String(a.email).toLowerCase(), name: String(a.owner_name || ''),
      password_hash: String(a.password_hash), auth_provider: String(a.auth_provider || 'password'),
      master_admin: Boolean(a.master_admin), slug: (a.slug as string) || null,
      restaurant_name: String(a.restaurant_name || ''), created_at: a.created_at ? new Date(a.created_at as string).toISOString() : undefined,
    }));
  const bundles = tenants.map((t) => {
    const acc = accounts.find((a) => a.id === t.account_id) || accounts.find((a) => a.slug === t.slug);
    const sub = subs.find((x) => x.account_id === t.account_id);
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : new Date().toISOString());
    return {
      account: { id: String(acc?.id || t.account_id), email: String(acc?.email || '').toLowerCase(), owner_name: String(acc?.owner_name || ''), restaurant_name: String(acc?.restaurant_name || t.slug), slug: String(t.slug), created_at: iso(acc?.created_at || t.created_at) },
      tenant: { id: String(t.id), account_id: String(t.account_id), slug: String(t.slug), status: String(t.status || 'provisioned'), branch_name: String(t.branch_name || 'Main Branch'), tables_count: Number(t.tables_count || 0), menu_items: Array.isArray(t.menu_items) ? t.menu_items : [] },
      staffPinHash: (t.staff_pin_hash as string) || null,
      subscription: { id: String(sub?.id || `sub_${t.slug}`), status: String(sub?.status || 'trial'), plan_id: String(sub?.plan_id || 'growth'), sendqon_addon: Boolean(sub?.sendqon_addon), monthly_paisa: Number(sub?.monthly_paisa || 0), trial_ends_at: iso(sub?.trial_ends_at), current_period_end: iso(sub?.current_period_end) },
      invoices: [],
    } as unknown as NormalizedZbTenantBundle;
  }).filter((b) => b.account.email);
  if (users.length === 0 && bundles.length === 0) return null;
  return { users, bundles };
}

export function mergeZbControlPlaneRecords(
  normalized: { users: NormalizedZbUser[]; bundles: NormalizedZbTenantBundle[] },
  legacy: { users: NormalizedZbUser[]; bundles: NormalizedZbTenantBundle[] } | null,
): { users: NormalizedZbUser[]; bundles: NormalizedZbTenantBundle[] } {
  const usersByEmail = new Map<string, NormalizedZbUser>();
  for (const user of legacy?.users || []) {
    if (user?.email && user.password_hash) usersByEmail.set(user.email.toLowerCase(), { ...user, email: user.email.toLowerCase() });
  }
  for (const user of normalized.users || []) {
    if (!user?.email) continue;
    const email = user.email.toLowerCase();
    const legacyUser = usersByEmail.get(email);
    // A partial normalized row must never shadow a usable legacy credential.
    if (user.password_hash || !legacyUser) {
      usersByEmail.set(email, {
        ...legacyUser,
        ...user,
        email,
        password_hash: user.password_hash || legacyUser?.password_hash || '',
        master_admin: Boolean(user.master_admin || legacyUser?.master_admin),
        slug: user.slug ?? legacyUser?.slug ?? null,
        restaurant_name: user.restaurant_name || legacyUser?.restaurant_name || '',
      });
    }
  }

  const bundlesBySlug = new Map<string, NormalizedZbTenantBundle>();
  for (const bundle of legacy?.bundles || []) {
    if (bundle?.tenant?.slug && bundle?.account?.email) bundlesBySlug.set(bundle.tenant.slug.toLowerCase(), bundle);
  }
  for (const bundle of normalized.bundles || []) {
    // Migration defaults can leave bundle_json='{}'; that is not a bundle.
    if (bundle?.tenant?.slug && bundle?.account?.email) bundlesBySlug.set(bundle.tenant.slug.toLowerCase(), bundle);
  }
  return { users: Array.from(usersByEmail.values()), bundles: Array.from(bundlesBySlug.values()) };
}

/**
 * Cold hydration helper for startup / admin listing — loads all normalized records cleanly.
 */
export async function loadAllZbControlPlaneRecords(): Promise<{
  users: NormalizedZbUser[];
  bundles: NormalizedZbTenantBundle[];
} | null> {
  if (!isSqlConfigured()) {
    const dir = getLocalCpDir();
    if (!fs.existsSync(dir)) return null;
    const files = fs.readdirSync(dir);
    const users: NormalizedZbUser[] = [];
    const bundles: NormalizedZbTenantBundle[] = [];
    for (const f of files) {
      if (f.endsWith('__zb_cp_user.json')) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { data?: NormalizedZbUser };
          if (parsed.data?.email) users.push(parsed.data);
        } catch {
          // skip corrupt
        }
      } else if (f.endsWith('__zb_cp_tenant.json')) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { data?: NormalizedZbTenantBundle };
          if (parsed.data?.tenant?.slug) bundles.push(parsed.data);
        } catch {
          // skip corrupt
        }
      }
    }
    if (users.length === 0 && bundles.length === 0) return null;
    return { users, bundles };
  }

  try {
    const [uRes, tRes] = await Promise.all([
      sqlDb.execute(
        sql`SELECT id, email, name, password_hash, auth_provider, master_admin, slug, restaurant_name, created_at FROM zb_users`
      ),
      sqlDb.execute(sql`SELECT bundle_json FROM zb_tenants`),
    ]);
    const users = ((uRes as unknown as { rows?: NormalizedZbUser[] }).rows || []);
    const bundles = ((tRes as unknown as { rows?: Array<{ bundle_json: NormalizedZbTenantBundle }> }).rows || [])
      .map((r) => r.bundle_json)
      .filter((bundle) => Boolean(bundle?.tenant?.slug && bundle?.account?.email));
    // Always merge legacy accounts. A migrated database can legitimately have
    // tenant bundles in zb_tenants while zb_users is still empty; returning
    // that partial normalized state used to erase every login, including the
    // master admin whose credential remained in zb_accounts.
    const legacy = await loadLegacyZbControlPlaneRecords().catch((err) => {
      console.warn('[zillbill-control-plane] Legacy account merge unavailable:', err instanceof Error ? err.message : String(err));
      return null;
    });
    const merged = mergeZbControlPlaneRecords({ users, bundles }, legacy);
    if (merged.users.length > 0 || merged.bundles.length > 0) return merged;
    return null;
  } catch (err) {
    // Migrations 013+ (zb_users / zb_tenants.bundle_json) may not be applied yet.
    // Never let that abort hydration: fall through to the legacy normalized
    // tables (zb_accounts / zb_tenants / zb_subscriptions) that hold the
    // real accounts, including the master admin password hash.
    console.warn('[zillbill-control-plane] Normalized tables unavailable, using legacy tables:', err instanceof Error ? err.message : String(err));
  }
  return loadLegacyZbControlPlaneRecords();
}
