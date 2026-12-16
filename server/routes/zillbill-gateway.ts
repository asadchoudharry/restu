import { loadAllZbControlPlaneRecords, upsertZbTenantBundle, upsertZbUser, recordZbAuditEvent } from '../services/zillbill-control-plane-repo.ts';
import crypto from 'crypto';
import { isTwoFactorEnabledForEmail, verifyTwoFactorForLogin } from './auth-security-and-push.ts';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { adminAuth } from '../../src/lib/firebase-admin.ts';
import type {
  AccountRecord,
  AdminDemoRequestView,
  AdminInvoiceView,
  AdminStats,
  AdminTenantView,
  BillingRunResult,
  DashboardResponse,
  DashboardSurface,
  DemoRequestStatus,
  InvoiceRecord,
  MenuItemDraft,
  PackagesResponse,
  PlanDefinition,
  PlanId,
  SubscriptionRecord,
  TenantRecord,
} from '../types/zillbill.ts';
import type { UserRole } from '../../src/types/rektrs.ts';
import {
  loadKeyedControlState,
  loadZillBillControlState,
  saveKeyedControlState,
  saveZillBillControlState,
  type NormalizedSyncPayload,
  type ProvisionPosTenantInput,
} from '../services/zillbill-control-plane.ts';
import { getUnifiedSessionSecret } from '../../src/middleware/auth.ts';
import {
  DEMO_BRANCH_NAME,
  DEMO_META_KEY,
  DEMO_OWNER_EMAIL,
  DEMO_RESET_INTERVAL_MS,
  DEMO_RESTAURANT_NAME,
  DEMO_SLUG,
  demoTenantEnabled,
  generateDemoCredentials,
  isDemoSlug,
  type DemoCredentials,
} from '../services/demo-tenant.ts';
import { decryptByocSecret, encryptByocSecret } from '../../src/lib/crypto-vault.ts';
import { isValidStaffPin, validateSurfaceRoleAccess } from '../services/rbac-policy.ts';
import { checkPinLockout, clearPinLockout, recordFailedPinAttempt } from '../services/device-sessions.ts';
import {
  buildWhatsAppDeepLink,
  computeAgingReceivables,
  computeProratedUpgradeDeltaPaisa,
  computeTenantHealthScore,
  hasAdminPermission,
  PLAN_BRANCH_QUOTAS,
  type AdminPlatformRole,
  type AdminTeamMember,
  type BillingRunHistoryEntry,
  type DemoCrmExtension,
  type PaymentSlipRecord,
  type PlatformAnnouncementRecord,
  type PlatformAuditLogEntry,
  type SupportImpersonationRecord,
  type TenantBranchRecord,
  type TenantEnterpriseOverride,
} from '../services/saas-control-extensions.ts';

export interface StaffPinLookupResult {
  matched: boolean;
  disabled?: boolean;
  staffId?: string;
  staffName?: string;
  role?: UserRole;
  assignedBranchIds?: string[];
  hasIndividualStaffPins: boolean;
}

export interface ZillBillPosBridge {
  provisionLiveTenant: (
    input: ProvisionPosTenantInput & {
      monthlyMrrPkr: number;
      status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    }
  ) => Promise<void>;
  syncTenantStatus: (slug: string, status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED') => Promise<void>;
  resetDemoTenant?: (creds: import('../services/demo-tenant.ts').DemoCredentials) => Promise<Record<string, number>>;
  syncTenantPlanModules?: (
    slug: string,
    plan: PlanId,
    moduleOverrides?: Record<string, boolean>
  ) => Promise<void>;
  getFleetHealthSummary?: () => Promise<
    Array<{
      slug: string;
      branchName: string;
      activeSessions: number;
      fiscalQueuePending: number;
      fiscalQueueFailed: number;
      configuredIntegrations: number;
      webhookErrors: number;
      edgeBridgeOnline: boolean;
    }>
  >;
  lookupStaffByPin?: (slug: string, pin: string) => Promise<StaffPinLookupResult>;
  issuePosSessionForTenant: (
    req: Request,
    res: Response,
    params: {
      slug: string;
      role: UserRole;
      name: string;
      staffId?: string;
      surface?: string;
      assignedBranchIds?: string[];
      email?: string;
      authMode: 'OIDC' | 'PIN' | 'SUPPORT_VIEW';
      isSupportReadOnly?: boolean;
      supportReason?: string;
      supportAdminEmail?: string;
      ttlSeconds?: number;
    }
  ) => Promise<{ sessionToken: string; deviceSessionId?: string }>;
}

const MARKETING_SITEMAP_PATHS = [
  '/',
  '/platform',
  '/products',
  '/products/pos',
  '/products/connect',
  '/products/pay',
  '/products/kitchen',
  '/products/insights',
  '/how-it-works',
  '/modules',
  '/pricing',
  '/integrations',
  '/hardware',
  '/enterprise',
  '/solutions',
  '/solutions/full-service-dining',
  '/solutions/qsr-fast-casual',
  '/solutions/cafes-bakeries',
  '/solutions/cloud-kitchens',
  '/solutions/multi-branch-chains',
  '/resources',
  '/product-tours',
  '/live-sandbox',
  '/help',
  '/whats-new',
  '/about',
  '/book-demo',
  '/contact',
  '/partners',
  '/support',
  '/privacy',
  '/terms',
];

const RESERVED_SLUGS = new Set([
  'www',
  'app',
  'api',
  'admin',
  'login',
  'signup',
  'auth',
  'mail',
  'smtp',
  'status',
  'docs',
  'help',
  'support',
  'billing',
  'cdn',
  'static',
  'assets',
  'sendqon',
  'operqon',
  'pos',
  'kds',
  'kitchen',
  'waiter',
  'pay',
  'owner',
  'dashboard',
  'onboarding',
  'pricing',
  'platform',
  'products',
  'solutions',
  'restaurant',
  'demo',
  'zillbill',
  'test',
  'trial',
  'rektrs-sandbox',
]);

const PLANS: PlanDefinition[] = [
  {
    id: 'starter',
    name: 'Starter',
    monthly_paisa: 600000,
    branches: 1,
    users: 'Unlimited users',
    products: ['Zill Bill POS', 'Zill Bill Pay'],
    features: [
      '1 branch included',
      'Zill Bill POS + Zill Bill Pay',
      'Unlimited staff users',
      'Basic daily & shift reports',
      '3-day free trial — launch first, pay after',
    ],
    trial_days: 3,
  },
  {
    id: 'growth',
    name: 'Growth',
    monthly_paisa: 1200000,
    branches: 1,
    users: 'Unlimited users',
    products: [
      'Zill Bill POS',
      'Zill Bill Kitchen',
      'Zill Bill Connect',
      'Zill Bill Pay',
      'Zill Bill Insights',
    ],
    features: [
      '1 branch included',
      'All five Zill Bill products included',
      'Unlimited staff users',
      'Real-time Kitchen & Waiter coordination',
      '3-day free trial — launch first, pay after',
    ],
    popular: true,
    trial_days: 3,
  },
  {
    id: 'pro',
    name: 'Pro',
    monthly_paisa: 2400000,
    branches: 3,
    users: 'Unlimited users',
    products: [
      'Zill Bill POS',
      'Zill Bill Kitchen',
      'Zill Bill Connect',
      'Zill Bill Pay',
      'Zill Bill Insights',
    ],
    features: [
      'Up to 3 branches included',
      'All five Zill Bill products included',
      'Advanced Insights & multi-branch rollup',
      'Priority onboarding & support',
      '3-day free trial — launch first, pay after',
    ],
    trial_days: 3,
  },
];

const PACKAGES_PAYLOAD: PackagesResponse = {
  plans: PLANS,
  package: {
    id: 'growth',
    name: 'Growth',
    monthly_paisa: 1200000,
    trial_days: 3,
    summary: 'Most Popular — 1 branch, all five products, unlimited users, 3-day free trial.',
  },
  integrations: [
    {
      name: 'Sendqon',
      description:
        'Connect Zill Bill with Sendqon for automated WhatsApp & SMS customer notifications through your own Sendqon account.',
      website: 'https://sendqon.rektrs.com',
    },
  ],
};

function getPlan(id: string): PlanDefinition | undefined {
  return PLANS.find((p) => p.id === id);
}

// Unified session signing secret shared with src/middleware/auth.ts (fail-closed in production)
function getSessionSecret(): string {
  return getUnifiedSessionSecret();
}

const DEFAULT_MASTER_ADMIN_EMAILS = [
  'admin@zillbill.com',
  'admin@rektrs.com',
  'asadahmad.gemini@gmail.com',
  'asadchoudhary@rektrs.com',
];

function isMasterAdminEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  const envList = (process.env.ZILLBILL_MASTER_ADMIN_EMAILS || process.env.MASTER_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const all = new Set([...DEFAULT_MASTER_ADMIN_EMAILS, ...envList]);
  return all.has(normalized);
}

export function hashSecretScrypt(raw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecretScrypt(raw: string, storedHash: string): boolean {
  const [salt, keyHex] = (storedHash || '').split(':');
  if (!salt || !keyHex) return false;
  const candidate = crypto.scryptSync(raw, salt, 32);
  const expected = Buffer.from(keyHex, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

interface SessionTokenPayload {
  email: string;
  name: string;
  master_admin: boolean;
  admin_role?: AdminPlatformRole;
  tenant_slug?: string;
  exp: number;
}

function signCookiePayload(payload: object): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyCookiePayload<T>(raw?: string): T | null {
  if (!raw || !raw.includes('.')) return null;
  const [body, sig] = raw.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isProductionZillBillHost(req: Request): boolean {
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().toLowerCase();
  return host === 'zillbill.com' || host.endsWith('.zillbill.com');
}

function isSecureRequest(req: Request): boolean {
  const xfProto = (req.headers['x-forwarded-proto'] || '').toString().toLowerCase();
  return req.secure || xfProto === 'https';
}

function setZillBillCookie(
  req: Request,
  res: Response,
  name: string,
  value: string,
  maxAgeSeconds: number
): void {
  const secure = isSecureRequest(req);
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', `Max-Age=${maxAgeSeconds}`];
  if (isProductionZillBillHost(req)) {
    parts.push('Domain=.zillbill.com', 'SameSite=Lax', 'Secure');
  } else if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearZillBillCookie(req: Request, res: Response, name: string): void {
  const secure = isSecureRequest(req);
  const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isProductionZillBillHost(req)) {
    parts.push('Domain=.zillbill.com', 'SameSite=Lax', 'Secure');
  } else if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function isLoopbackRequest(req: Request): boolean {
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  // Host loopback reaches the container via the Docker bridge gateway
  // (172.16-31.x). Caddy-proxied public traffic carries X-Forwarded-For;
  // the host ask proxy does not, so private-IP + no XFF = internal caller.
  const isPrivate =
    /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
  return isPrivate && !req.headers['x-forwarded-for'];
}

export function normalizeSlug(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/g, '');
}

export function slugSuggestions(base: string, isTaken: (slug: string) => boolean, count = 5): string[] {
  const out: string[] = [];
  const root = normalizeSlug(base) || 'my-restaurant';
  for (let i = 2; out.length < count && i < 100; i++) {
    const cand = `${root.slice(0, 32)}-${i}`;
    if (!RESERVED_SLUGS.has(cand) && !isTaken(cand)) out.push(cand);
  }
  return out;
}

function createWindowLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip =
      (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim() ||
      req.socket.remoteAddress ||
      'unknown';
    const now = Date.now();
    const arr = (hits.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (arr.length >= maxRequests) {
      const oldest = arr[0];
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `Too many requests. Please try again in ${retryAfterSec} seconds.`,
      });
      return;
    }
    arr.push(now);
    hits.set(ip, arr);
    next();
  };
}

export function slugifyRestaurant(name: string): string {
  const candidate = normalizeSlug(name);
  // Generic/reserved names (e.g. a restaurant literally named "Restaurant")
  // must never auto-claim restaurant.zillbill.com.
  if (!candidate || RESERVED_SLUGS.has(candidate)) {
    return `my-restaurant-${crypto.randomBytes(2).toString('hex')}`;
  }
  return candidate;
}

function addDaysIso(baseDate: Date, days: number): string {
  const d = new Date(baseDate.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

function addMonthsIso(baseDate: Date, months: number): string {
  const d = new Date(baseDate.getTime());
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
}

function toDateOnly(iso: string): string {
  return iso.slice(0, 10);
}

function computeTrialDaysLeft(sub: SubscriptionRecord): number {
  if (sub.status !== 'trial') return 0;
  const diffMs = new Date(sub.trial_ends_at).getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}

function buildSurfaces(slug: string, req: Request): DashboardSurface[] {
  const prod = isProductionZillBillHost(req);
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwardedProto || req.protocol || 'https';
  const host = req.get('host') || 'zillbill.com';
  const base = prod ? `https://${slug}.zillbill.com` : `${proto}://${host}/t/${slug}`;
  return [
    {
      id: 'pos',
      role: 'Cashier',
      product: 'Zill Bill POS',
      description: 'Counter till — take orders, dual-tax billing, and settle bills.',
      url: `${base}/pos`,
    },
    {
      id: 'kitchen',
      role: 'Chef / Kitchen',
      product: 'Zill Bill Kitchen',
      description: 'Kitchen display — real-time tickets oldest first with bump sync.',
      url: `${base}/kitchen`,
    },
    {
      id: 'waiter',
      role: 'Waiter / Service',
      product: 'Zill Bill Connect',
      description: 'Table ordering, floor plan, and guest coordination from the floor.',
      url: `${base}/waiter`,
    },
    {
      id: 'pay',
      role: 'Payments',
      product: 'Zill Bill Pay',
      description: 'Checkout, cash drawer, split billing, and blind Close-Z settlement.',
      url: `${base}/pay`,
    },
    {
      id: 'owner',
      role: 'Owner / Manager',
      product: 'Zill Bill Insights',
      description: 'Sales, double-entry accounting, recipes, Khata, delivery & multi-branch ERP.',
      url: `${base}/owner`,
    },
  ];
}

// ============================================================================
// PORTED ZILLBILL-ENGINE STORE (PostgreSQL-backed with local fallback)
// ============================================================================
export interface NativeAuthUser {
  id: string;
  email: string;
  name: string;
  auth_provider: 'password' | 'google' | 'both';
  password_hash: string;
  master_admin: boolean;
  created_at: string;
}

export interface ReminderRecord {
  id: string;
  account_id: string;
  invoice_id?: string;
  kind: 'trial_ending' | 'period_ending' | 'renewal_invoice';
  dedupe_key: string;
  status: 'queued' | 'sent';
  created_at: string;
}

interface StoredTenantBundle {
  account: AccountRecord;
  tenant: TenantRecord;
  staffPinHash: string | null;
  subscription: SubscriptionRecord;
  invoices: InvoiceRecord[];
}

interface SerializedControlPlaneState {
  users?: NativeAuthUser[];
  bundles: StoredTenantBundle[];
  demoRequests: AdminDemoRequestView[];
  reminders?: ReminderRecord[];
  remindersQueued?: number;
}

export class ZillBillEngineStore {
  usersByEmail = new Map<string, NativeAuthUser>();
  bundlesBySlug = new Map<string, StoredTenantBundle>();
  slugByEmail = new Map<string, string>();
  demoRequests: AdminDemoRequestView[] = [];
  reminders: ReminderRecord[] = [];
  private reminderKeys = new Set<string>();
  paymentSlips: PaymentSlipRecord[] = [];
  tenantBranches: TenantBranchRecord[] = [];
  adminTeam: AdminTeamMember[] = [];
  platformAuditLog: PlatformAuditLogEntry[] = [];
  billingRuns: BillingRunHistoryEntry[] = [];
  announcements: PlatformAnnouncementRecord[] = [];
  supportImpersonations: SupportImpersonationRecord[] = [];
  demoCrmById: Record<string, DemoCrmExtension> = {};
  tenantOverridesBySlug: Record<string, TenantEnterpriseOverride> = {};

  constructor() {
    this.seedInitialData();
  }

  getAdminRole(email: string): AdminPlatformRole | null {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;
    const user = this.usersByEmail.get(normalized);
    // SEC-001: Only pre-provisioned / explicitly promoted master_admin accounts get MASTER_ADMIN.
    // Never elevate an unverified self-registered user solely from an email allowlist string.
    if (user?.master_admin) return 'MASTER_ADMIN';
    const member = this.adminTeam.find((m) => m.active && m.email.toLowerCase() === normalized);
    if (member) return member.admin_role;
    return null;
  }

  recordPlatformAudit(entry: Omit<PlatformAuditLogEntry, 'id' | 'created_at'>): PlatformAuditLogEntry {
    const rec: PlatformAuditLogEntry = {
      ...entry,
      id: `aud_${crypto.randomBytes(5).toString('hex')}`,
      created_at: new Date().toISOString(),
    };
    this.platformAuditLog.unshift(rec);
    if (this.platformAuditLog.length > 500) {
      this.platformAuditLog.length = 500;
    }
    void recordZbAuditEvent({ id: rec.id, actor_email: rec.actor_email, action: rec.action, target_slug: rec.target_id ?? null, details: rec, created_at: rec.created_at });
    return rec;
  }

  exportSnapshot(): NormalizedSyncPayload {
    const users = Array.from(this.usersByEmail.values()).map((u) => {
      const slug = this.slugByEmail.get(u.email.toLowerCase()) || null;
      const bundle = slug ? this.bundlesBySlug.get(slug) : undefined;
      return {
        ...u,
        restaurant_name: bundle?.account.restaurant_name || '',
        slug,
      };
    });
    return {
      users,
      bundles: Array.from(this.bundlesBySlug.values()),
      demoRequests: this.demoRequests,
      reminders: this.reminders,
    };
  }

  importSnapshot(data: SerializedControlPlaneState): void {
    if (!data) return;
    // Users must import even when no bundles are present, otherwise a
    // users-only hydration silently drops every login (incl. master admin).
    if (!Array.isArray(data.bundles) || data.bundles.length === 0) {
      if (Array.isArray(data.users) && data.users.length > 0) {
        for (const u of data.users) {
          if (!u?.email) continue;
          this.usersByEmail.set(u.email.toLowerCase(), { ...u, email: u.email.toLowerCase(), master_admin: Boolean(u.master_admin || isMasterAdminEmail(u.email)) });
        }
      }
      this.ensureSeededAuthUsers();
      return;
    }

    this.bundlesBySlug.clear();
    this.slugByEmail.clear();
    for (const bundle of data.bundles) {
      if (!bundle?.tenant?.slug || !bundle?.account?.email) continue;
      this.bundlesBySlug.set(bundle.tenant.slug, bundle);
      this.slugByEmail.set(bundle.account.email.toLowerCase(), bundle.tenant.slug);
    }

    if (Array.isArray(data.users) && data.users.length > 0) {
      this.usersByEmail.clear();
      for (const u of data.users) {
        if (!u?.email) continue;
        this.usersByEmail.set(u.email.toLowerCase(), {
          ...u,
          email: u.email.toLowerCase(),
          master_admin: Boolean(u.master_admin || isMasterAdminEmail(u.email)),
        });
      }
    }
    this.ensureSeededAuthUsers();

    if (Array.isArray(data.demoRequests)) {
      this.demoRequests = data.demoRequests;
    }
    if (Array.isArray(data.reminders)) {
      this.reminders = data.reminders;
      this.reminderKeys = new Set(data.reminders.map((r) => r.dedupe_key));
    }
  }

  private ensureSeededAuthUsers(): void {
    const now = new Date().toISOString();
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEEDS !== 'true') {
      for (const email of ['demo@rektrs.com', 'owner@samplebistro.pk', 'admin@zillbill.com']) {
        this.usersByEmail.delete(email);
      }
      const asad = this.usersByEmail.get('asadchoudhary@rektrs.com');
      if (asad) { asad.master_admin = true; }
      if (!this.adminTeam.some((m) => m.email.toLowerCase() === 'asadchoudhary@rektrs.com')) {
        this.adminTeam.unshift({ id: 'team_asad_master', email: 'asadchoudhary@rektrs.com', name: 'Asad Choudhary', admin_role: 'MASTER_ADMIN', active: true, created_at: now } as AdminTeamMember);
      } else {
        for (const m of this.adminTeam) if (m.email.toLowerCase() === 'asadchoudhary@rektrs.com') { m.admin_role = 'MASTER_ADMIN'; m.active = true; }
      }
    }
    const allowDemoSeeds =
      process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEMO_SEEDS === 'true';

    const defaults: Array<{
      id: string;
      email: string;
      name: string;
      password: string;
      master_admin: boolean;
    }> = allowDemoSeeds
      ? [
          {
            id: 'usr_master_admin',
            email: 'admin@zillbill.com',
            name: 'Zill Bill Master Admin',
            password: process.env.ZILLBILL_ADMIN_SEED_PASSWORD || 'Admin@1234',
            master_admin: true,
          },
          {
            id: 'acc_rektrs_demo',
            email: 'demo@rektrs.com',
            name: 'Rektrs Demo Operator',
            password: process.env.ZILLBILL_DEMO_SEED_PASSWORD || 'Demo@1234',
            master_admin: false,
          },
          {
            id: 'acc_sample_lahore',
            email: 'owner@samplebistro.pk',
            name: 'Bilal Tariq (Sample)',
            password: process.env.ZILLBILL_SAMPLE_SEED_PASSWORD || 'Owner@1234',
            master_admin: false,
          },
        ]
      : process.env.ZILLBILL_ADMIN_SEED_PASSWORD
      ? [
          {
            id: 'usr_master_admin',
            email: 'admin@zillbill.com',
            name: 'Zill Bill Master Admin',
            password: process.env.ZILLBILL_ADMIN_SEED_PASSWORD,
            master_admin: true,
          },
        ]
      : [];

    for (const item of defaults) {
      if (!this.usersByEmail.has(item.email)) {
        this.usersByEmail.set(item.email, {
          id: item.id,
          email: item.email,
          name: item.name,
          auth_provider: 'password',
          password_hash: hashSecretScrypt(item.password),
          master_admin: item.master_admin,
          created_at: now,
        });
      }
    }
  }

  private seedInitialData(): void {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEEDS !== 'true') {
      this.ensureSeededAuthUsers();
      return;
    }
    const now = new Date();
    const created20DaysAgo = addDaysIso(now, -20);
    const periodEnd = addDaysIso(now, 10);

    // 1. Live Demo Restaurant: Rektrs Demo Restaurant (rektrs.zillbill.com)
    const rektrsBundle: StoredTenantBundle = {
      account: {
        id: 'acc_rektrs_demo',
        email: 'demo@rektrs.com',
        owner_name: 'Rektrs Demo Operator',
        restaurant_name: 'Rektrs Demo Restaurant',
        slug: 'rektrs',
        created_at: created20DaysAgo,
      },
      tenant: {
        id: 'ten_rektrs_demo',
        account_id: 'acc_rektrs_demo',
        slug: 'rektrs',
        status: 'provisioned',
        branch_name: 'Gulberg Flagship Branch',
        tables_count: 18,
        menu_items: [
          { name: 'Charcoal Chicken Karahi (Full)', price_paisa: 245000 },
          { name: 'Seekh Kabab Platter (4 pcs)', price_paisa: 118000 },
          { name: 'Garlic Naan', price_paisa: 12000 },
          { name: 'Fresh Mint Margarita', price_paisa: 42000 },
        ],
        staff_pin_set: true,
      },
      staffPinHash: hashSecretScrypt('1234'),
      subscription: {
        id: 'sub_rektrs_demo',
        status: 'active',
        plan_id: 'growth',
        sendqon_addon: true,
        monthly_paisa: 1200000,
        trial_ends_at: addDaysIso(new Date(created20DaysAgo), 3),
        current_period_end: periodEnd,
      },
      invoices: [
        {
          id: 'inv_rektrs_001',
          amount_paisa: 1200000,
          status: 'paid',
          kind: 'initial',
          period_start: created20DaysAgo,
          period_end: periodEnd,
          created_at: created20DaysAgo,
          paid_at: addDaysIso(new Date(created20DaysAgo), 1),
        },
      ],
    };

    // 2. Sample Returning Customer Trial Tenant
    const trialCreated = addDaysIso(now, -1);
    const trialEnds = addDaysIso(now, 2);
    const spiceBundle: StoredTenantBundle = {
      account: {
        id: 'acc_sample_lahore',
        email: 'owner@samplebistro.pk',
        owner_name: 'Bilal Tariq (Sample)',
        restaurant_name: 'Sample Copper Bistro',
        slug: 'sample-copper-bistro',
        created_at: trialCreated,
      },
      tenant: {
        id: 'ten_sample_lahore',
        account_id: 'acc_sample_lahore',
        slug: 'sample-copper-bistro',
        status: 'provisioned',
        branch_name: 'DHA Phase 5 Dining Room',
        tables_count: 14,
        menu_items: [
          { name: 'Mutton Handi', price_paisa: 295000 },
          { name: 'Wood-Fired Margherita', price_paisa: 165000 },
          { name: 'Iced Spanish Latte', price_paisa: 68000 },
        ],
        staff_pin_set: true,
      },
      staffPinHash: hashSecretScrypt('2468'),
      subscription: {
        id: 'sub_sample_lahore',
        status: 'trial',
        plan_id: 'growth',
        sendqon_addon: false,
        monthly_paisa: 1200000,
        trial_ends_at: trialEnds,
        current_period_end: addMonthsIso(new Date(trialEnds), 1),
      },
      invoices: [
        {
          id: 'inv_sample_001',
          amount_paisa: 1200000,
          status: 'unpaid',
          kind: 'initial',
          period_start: trialCreated,
          period_end: addMonthsIso(new Date(trialEnds), 1),
          created_at: trialCreated,
        },
      ],
    };

    // 3. Sample Multi-Branch Pro Tenant (overdue trial ready for billing cycle test)
    const expCreated = addDaysIso(now, -5);
    const expTrialEnds = addDaysIso(now, -2);
    const brewBundle: StoredTenantBundle = {
      account: {
        id: 'acc_sample_brew',
        email: 'ops@samplebrew.pk',
        owner_name: 'Sana Naveed (Sample)',
        restaurant_name: 'Sample Roast Collective',
        slug: 'sample-roast-collective',
        created_at: expCreated,
      },
      tenant: {
        id: 'ten_sample_brew',
        account_id: 'acc_sample_brew',
        slug: 'sample-roast-collective',
        status: 'provisioned',
        branch_name: 'F-7 Markaz Flagship',
        tables_count: 22,
        menu_items: [
          { name: 'Flat White', price_paisa: 59000 },
          { name: 'Sourdough Brioche Toast', price_paisa: 95000 },
        ],
        staff_pin_set: true,
      },
      staffPinHash: hashSecretScrypt('4321'),
      subscription: {
        id: 'sub_sample_brew',
        status: 'trial',
        plan_id: 'pro',
        sendqon_addon: true,
        monthly_paisa: 2400000,
        trial_ends_at: expTrialEnds,
        current_period_end: expTrialEnds,
      },
      invoices: [
        {
          id: 'inv_sample_002',
          amount_paisa: 2400000,
          status: 'unpaid',
          kind: 'initial',
          period_start: expCreated,
          period_end: addMonthsIso(new Date(expTrialEnds), 1),
          created_at: expCreated,
        },
      ],
    };

    for (const bundle of [rektrsBundle, spiceBundle, brewBundle]) {
      this.bundlesBySlug.set(bundle.tenant.slug, bundle);
      this.slugByEmail.set(bundle.account.email.toLowerCase(), bundle.tenant.slug);
    }

    this.ensureSeededAuthUsers();

    this.demoRequests = [
      {
        id: 'demo_sample_001',
        full_name: 'Hamza Qureshi (Sample)',
        business_email: 'hamza@samplegrill.pk',
        phone: '+92 300 5550192',
        restaurant_name: 'Sample Charcoal Grill',
        business_type: 'Dine-In Restaurant',
        locations: 2,
        country: 'Pakistan',
        message: 'Looking for Growth or Pro plan for 2 Lahore branches with kitchen display.',
        status: 'new',
        created_at: addDaysIso(now, -1),
      },
      {
        id: 'demo_sample_002',
        full_name: 'Ayesha Kamran (Sample)',
        business_email: 'ayesha@samplebakery.pk',
        phone: '+92 321 5550148',
        restaurant_name: 'Sample Oven Bakery & Cafe',
        business_type: 'Cafe / Bakery',
        locations: 1,
        country: 'Pakistan',
        message: 'Interested in Starter POS + Pay rollout next month.',
        status: 'contacted',
        created_at: addDaysIso(now, -3),
      },
    ];

    this.adminTeam = [
      {
        id: 'adm_master_001',
        email: 'admin@zillbill.com',
        name: 'Zill Bill Master Admin',
        admin_role: 'MASTER_ADMIN',
        active: true,
        created_by: 'system',
        created_at: created20DaysAgo,
      },
    ];

    this.tenantBranches = [
      {
        id: 'br_rektrs_main',
        tenant_slug: 'rektrs',
        name: 'Gulberg Flagship Branch',
        city: 'Lahore',
        address: 'MM Alam Road, Gulberg III, Lahore',
        phone: '+92 42 35750011',
        tax_authority: 'PRA',
        active: true,
        created_at: created20DaysAgo,
      },
      {
        id: 'br_copper_main',
        tenant_slug: 'sample-copper-bistro',
        name: 'DHA Phase 5 Dining Room',
        city: 'Lahore',
        address: 'Sector K Commercial, DHA Phase 5, Lahore',
        phone: '+92 42 37184422',
        tax_authority: 'PRA',
        active: true,
        created_at: trialCreated,
      },
      {
        id: 'br_roast_main',
        tenant_slug: 'sample-roast-collective',
        name: 'F-7 Markaz Flagship',
        city: 'Islamabad',
        address: 'Jinnah Super Market, F-7 Markaz, Islamabad',
        phone: '+92 51 2653399',
        tax_authority: 'FBR',
        active: true,
        created_at: expCreated,
      },
    ];

    this.paymentSlips = [
      {
        id: 'slip_sample_001',
        tenant_slug: 'sample-copper-bistro',
        restaurant_name: 'Sample Copper Bistro',
        invoice_id: 'inv_sample_001',
        bank_name: 'Meezan Bank (Raast IBFT)',
        transfer_ref: 'RAAST-2026-884921',
        amount_paisa: 1200000,
        paid_at: addDaysIso(now, -1),
        status: 'PENDING_VERIFICATION',
        created_at: addDaysIso(now, -1),
      },
    ];

    this.announcements = [
      {
        id: 'ann_pra_dual_tax',
        title: 'PRA Punjab Dual-Tax Advisory (16% Cash / 5% Digital)',
        body: 'Verify your PRA IMS POS Registration ID under Business Profile so digital card/QR payments apply the reduced 5% sales tax rate automatically.',
        severity: 'INFO',
        target_provinces: ['PUNJAB', 'ALL'],
        active: true,
        created_by: 'admin@zillbill.com',
        created_at: created20DaysAgo,
      },
    ];
  }

  private queueReminder(
    accountId: string,
    invoiceId: string,
    kind: ReminderRecord['kind'],
    periodIso: string,
    nowIso: string
  ): boolean {
    const dedupeKey = `${accountId}:${kind}:${periodIso}`;
    if (this.reminderKeys.has(dedupeKey)) return false;
    this.reminderKeys.add(dedupeKey);
    this.reminders.unshift({
      id: `rem_${crypto.randomBytes(5).toString('hex')}`,
      account_id: accountId,
      invoice_id: invoiceId || undefined,
      kind,
      dedupe_key: dedupeKey,
      status: 'queued',
      created_at: nowIso,
    });
    return true;
  }

  toAdminTenantView(bundle: StoredTenantBundle): AdminTenantView {
    const plan = getPlan(bundle.subscription.plan_id) || PLANS[1];
    const latestInvoice = bundle.invoices[bundle.invoices.length - 1];
    const nowMs = Date.now();
    const unpaidInvoices = bundle.invoices.filter((i) => i.status === 'unpaid');
    const overdueInvoices = unpaidInvoices.filter(
      (i) => new Date(bundle.subscription.trial_ends_at || i.period_end).getTime() < nowMs
    );
    const health = computeTenantHealthScore({
      tenantStatus: bundle.tenant.status,
      subscriptionStatus: bundle.subscription.status,
      staffPinSet: bundle.tenant.staff_pin_set,
      menuItemsCount: bundle.tenant.menu_items.length,
      unpaidInvoicesCount: unpaidInvoices.length,
      overdueInvoicesCount: overdueInvoices.length,
      sendqonEnabled: bundle.subscription.sendqon_addon,
    });
    const branchesCount = Math.max(
      1,
      this.tenantBranches.filter((b) => b.tenant_slug === bundle.tenant.slug && b.active).length
    );
    const overrides = this.tenantOverridesBySlug[bundle.tenant.slug];
    return {
      restaurant_name: bundle.account.restaurant_name,
      slug: bundle.tenant.slug,
      subdomain: `${bundle.tenant.slug}.zillbill.com`,
      owner_email: bundle.account.email,
      owner_name: bundle.account.owner_name,
      branch_name: bundle.tenant.branch_name,
      tables_count: bundle.tenant.tables_count,
      menu_count: bundle.tenant.menu_items.length,
      menu_items: bundle.tenant.menu_items,
      staff_pin_set: bundle.tenant.staff_pin_set,
      tenant_status: bundle.tenant.status,
      plan_id: bundle.subscription.plan_id,
      plan_name: plan.name,
      monthly_paisa: overrides?.custom_monthly_paisa ?? bundle.subscription.monthly_paisa,
      subscription_status: bundle.subscription.status,
      trial_ends_at: bundle.subscription.trial_ends_at,
      current_period_end: bundle.subscription.current_period_end,
      latest_invoice_id: latestInvoice?.id,
      invoice_status: latestInvoice?.status,
      invoice_amount_paisa: latestInvoice?.amount_paisa,
      created_at: bundle.account.created_at,
      health_score: health.score,
      health_tier: health.tier,
      health_factors: health.factors,
      branches_count: branchesCount,
      enterprise_overrides: overrides,
    };
  }

  toAdminInvoices(): AdminInvoiceView[] {
    const list: AdminInvoiceView[] = [];
    for (const bundle of this.bundlesBySlug.values()) {
      for (const inv of bundle.invoices) {
        list.push({
          ...inv,
          account_id: bundle.account.id,
          restaurant_name: bundle.account.restaurant_name,
          slug: bundle.tenant.slug,
          owner_email: bundle.account.email,
          due_date: toDateOnly(bundle.subscription.trial_ends_at || inv.period_end),
        });
      }
    }
    return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  getAbandonedSignups(): Array<{
    id: string;
    email: string;
    name: string;
    auth_provider: string;
    created_at: string;
    hours_since_signup: number;
  }> {
    const nowMs = Date.now();
    const out: Array<{
      id: string;
      email: string;
      name: string;
      auth_provider: string;
      created_at: string;
      hours_since_signup: number;
    }> = [];
    for (const u of this.usersByEmail.values()) {
      if (u.master_admin || this.getAdminRole(u.email)) continue;
      if (this.slugByEmail.has(u.email.toLowerCase())) continue;
      const createdMs = new Date(u.created_at).getTime();
      const hours = Number.isFinite(createdMs) ? Math.max(0, Math.round((nowMs - createdMs) / 3600000)) : 0;
      out.push({
        id: u.id,
        email: u.email,
        name: u.name,
        auth_provider: u.auth_provider,
        created_at: u.created_at,
        hours_since_signup: hours,
      });
    }
    return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  computeStats(): AdminStats {
    const bundles = Array.from(this.bundlesBySlug.values());
    const invoices = this.toAdminInvoices();
    let trial = 0;
    let active = 0;
    let expired = 0;
    let suspended = 0;
    let expectedMonthly = 0;
    const activeByPlan: Record<PlanId, number> = { starter: 0, growth: 0, pro: 0 };
    const mrrByPlan: Record<PlanId, number> = { starter: 0, growth: 0, pro: 0 };

    for (const b of bundles) {
      if (isDemoSlug(b.tenant.slug)) continue;
      const effectiveMonthly = this.tenantOverridesBySlug[b.tenant.slug]?.custom_monthly_paisa ?? b.subscription.monthly_paisa;
      if (b.subscription.status === 'trial') trial += 1;
      if (b.subscription.status === 'active') active += 1;
      if (b.subscription.status === 'expired') expired += 1;
      if (b.subscription.status === 'suspended' || b.tenant.status === 'suspended') suspended += 1;
      if (b.subscription.status === 'active' || b.subscription.status === 'trial') {
        expectedMonthly += effectiveMonthly;
        activeByPlan[b.subscription.plan_id] = (activeByPlan[b.subscription.plan_id] || 0) + 1;
        mrrByPlan[b.subscription.plan_id] = (mrrByPlan[b.subscription.plan_id] || 0) + effectiveMonthly;
      }
    }

    let unpaidInvoices = 0;
    let unpaidPaisa = 0;
    let paidPaisa = 0;
    for (const inv of invoices) {
      if (inv.status === 'unpaid') {
        unpaidInvoices += 1;
        unpaidPaisa += inv.amount_paisa;
      } else if (inv.status === 'paid') {
        paidPaisa += inv.amount_paisa;
      }
    }

    const pendingDemos = this.demoRequests.filter((d) => d.status === 'new').length;
    const pendingSlips = this.paymentSlips.filter((s) => s.status === 'PENDING_VERIFICATION').length;
    const abandonedCount = this.getAbandonedSignups().length;
    const aging = computeAgingReceivables(invoices);
    const convertedDenom = Math.max(1, active + trial + expired);
    const trialToPaidPct = Math.round((active / convertedDenom) * 100);

    return {
      tenants_total: bundles.length,
      trial,
      active,
      expired,
      suspended,
      expected_monthly_paisa: expectedMonthly,
      unpaid_invoices: unpaidInvoices,
      unpaid_paisa: unpaidPaisa,
      paid_paisa: paidPaisa,
      demo_requests_pending: pendingDemos,
      demo_requests_total: this.demoRequests.length,
      pending_slips_count: pendingSlips,
      abandoned_signups_count: abandonedCount,
      aging_receivables: aging,
      cohorts: {
        trial_to_paid_rate_pct: trialToPaidPct,
        active_by_plan: activeByPlan,
        mrr_by_plan_paisa: mrrByPlan,
      },
    };
  }

  buildDashboardForUser(user: SessionTokenPayload, req: Request, existed?: boolean): DashboardResponse {
    const slug = this.slugByEmail.get(user.email.toLowerCase());
    const adminRole = this.getAdminRole(user.email) || undefined;
    const base: DashboardResponse = {
      authenticated: true,
      user: {
        email: user.email,
        name: user.name,
        master_admin: Boolean(user.master_admin || adminRole === 'MASTER_ADMIN'),
        admin_role: adminRole,
      },
      onboarded: false,
    };
    if (!slug) return base;
    const bundle = this.bundlesBySlug.get(slug);
    if (!bundle) return base;
    const plan = getPlan(bundle.subscription.plan_id) || PLANS[1];
    const sortedInvoices = [...bundle.invoices].sort((a, b) => b.created_at.localeCompare(a.created_at));
    const latestInvoice = sortedInvoices[0];
    const prod = isProductionZillBillHost(req);
    return {
      authenticated: true,
      user: base.user,
      onboarded: true,
      existed,
      account: bundle.account,
      tenant: bundle.tenant,
      subscription: bundle.subscription,
      invoice: latestInvoice,
      invoices: sortedInvoices,
      plan,
      trial_days_left: computeTrialDaysLeft(bundle.subscription),
      tenant_url: prod
        ? `https://${bundle.tenant.slug}.zillbill.com`
        : `${req.protocol}://${req.get('host')}/t/${bundle.tenant.slug}`,
      surfaces: buildSurfaces(bundle.tenant.slug, req),
    };
  }

  runBillingCycleDryRun(nowDate: Date = new Date()): BillingRunResult {
    const nowMs = nowDate.getTime();
    const twentyFourHoursMs = 24 * 60 * 60 * 1000;
    let expired = 0;
    let renewalInvoices = 0;
    let remindersQueued = 0;
    let tenantsSuspended = 0;
    const previewTenants: Array<{ slug: string; restaurant_name: string; action: string; amount_paisa: number }> = [];

    for (const bundle of this.bundlesBySlug.values()) {
      if (isDemoSlug(bundle.tenant.slug)) continue;
      const sub = bundle.subscription;
      if (sub.status !== 'trial' && sub.status !== 'active') continue;
      const deadlineIso = sub.status === 'trial' ? sub.trial_ends_at : sub.current_period_end;
      const deadlineMs = new Date(deadlineIso).getTime();
      if (nowMs < deadlineMs) {
        if (deadlineMs - nowMs <= twentyFourHoursMs) {
          remindersQueued += 1;
          previewTenants.push({
            slug: bundle.tenant.slug,
            restaurant_name: bundle.account.restaurant_name,
            action: sub.status === 'trial' ? 'QUEUE_TRIAL_ENDING_REMINDER' : 'QUEUE_PERIOD_ENDING_REMINDER',
            amount_paisa: sub.monthly_paisa,
          });
        }
        continue;
      }
      expired += 1;
      if (bundle.tenant.status !== 'suspended') tenantsSuspended += 1;
      const existingRenewal = bundle.invoices.find(
        (i) => i.kind === 'renewal' && i.period_end === deadlineIso
      );
      if (!existingRenewal) {
        renewalInvoices += 1;
        remindersQueued += 1;
      }
      previewTenants.push({
        slug: bundle.tenant.slug,
        restaurant_name: bundle.account.restaurant_name,
        action: 'EXPIRE_AND_SUSPEND_WITH_RENEWAL_INVOICE',
        amount_paisa: sub.monthly_paisa,
      });
    }

    return {
      expired,
      renewal_invoices: renewalInvoices,
      reminders_queued: remindersQueued,
      tenants_suspended: tenantsSuspended,
      dry_run: true,
      preview_tenants: previewTenants,
    };
  }

  markInvoicePaid(invoiceId: string): AdminInvoiceView | null {
    for (const bundle of this.bundlesBySlug.values()) {
      const inv = bundle.invoices.find((i) => i.id === invoiceId);
      if (!inv) continue;
      if (inv.status === 'paid') {
        return {
          ...inv,
          account_id: bundle.account.id,
          restaurant_name: bundle.account.restaurant_name,
          slug: bundle.tenant.slug,
          owner_email: bundle.account.email,
          due_date: toDateOnly(bundle.subscription.trial_ends_at || inv.period_end),
        };
      }
      const now = new Date();
      const trialEndDate = new Date(bundle.subscription.trial_ends_at);
      const anchor = now.getTime() < trialEndDate.getTime() ? trialEndDate : now;
      inv.status = 'paid';
      inv.paid_at = now.toISOString();
      bundle.subscription.status = 'active';
      bundle.subscription.current_period_end = addMonthsIso(anchor, 1);
      bundle.tenant.status = 'provisioned';
      return {
        ...inv,
        account_id: bundle.account.id,
        restaurant_name: bundle.account.restaurant_name,
        slug: bundle.tenant.slug,
        owner_email: bundle.account.email,
        due_date: toDateOnly(bundle.subscription.trial_ends_at || inv.period_end),
      };
    }
    return null;
  }

  /**
   * Ported verbatim from zillbill-engine/internal/engine/engine.go RunBilling:
   * - Inside last 24h of a trial or active period: queues deduplicated trial_ending / period_ending reminder.
   * - Past period end: expires subscription, suspends tenant, creates exactly one idempotent renewal invoice,
   *   and queues a renewal_invoice reminder.
   */
  runBillingCycle(nowDate: Date = new Date()): BillingRunResult {
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    const twentyFourHoursMs = 24 * 60 * 60 * 1000;

    let expired = 0;
    let renewalInvoices = 0;
    let remindersQueued = 0;
    let tenantsSuspended = 0;

    for (const bundle of this.bundlesBySlug.values()) {
      if (isDemoSlug(bundle.tenant.slug)) continue;
      const sub = bundle.subscription;
      if (sub.status !== 'trial' && sub.status !== 'active') continue;

      const deadlineIso = sub.status === 'trial' ? sub.trial_ends_at : sub.current_period_end;
      const deadlineMs = new Date(deadlineIso).getTime();

      if (nowMs < deadlineMs) {
        if (deadlineMs - nowMs <= twentyFourHoursMs) {
          const kind = sub.status === 'trial' ? 'trial_ending' : 'period_ending';
          if (this.queueReminder(bundle.account.id, '', kind, deadlineIso, nowIso)) {
            remindersQueued += 1;
          }
        }
        continue;
      }

      // Period expired -> expire subscription + suspend tenant + idempotent renewal invoice + reminder
      sub.status = 'expired';
      expired += 1;

      if (bundle.tenant.status !== 'suspended') {
        bundle.tenant.status = 'suspended';
        tenantsSuspended += 1;
      }

      const existingRenewal = bundle.invoices.find(
        (i) => i.kind === 'renewal' && i.period_end === deadlineIso
      );
      if (!existingRenewal) {
        const inv: InvoiceRecord = {
          id: `inv_ren_${crypto.randomBytes(4).toString('hex')}`,
          amount_paisa: sub.monthly_paisa,
          status: 'unpaid',
          kind: 'renewal',
          period_start: deadlineIso,
          period_end: deadlineIso,
          created_at: nowIso,
        };
        bundle.invoices.push(inv);
        renewalInvoices += 1;
        if (this.queueReminder(bundle.account.id, inv.id, 'renewal_invoice', deadlineIso, nowIso)) {
          remindersQueued += 1;
        }
      }
    }

    return {
      expired,
      renewal_invoices: renewalInvoices,
      reminders_queued: remindersQueued,
      tenants_suspended: tenantsSuspended,
    };
  }
}

function resolveSlugFromHost(req: Request): string | null {
  const rawHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(':')[0]
    .toLowerCase();
  if (rawHost.endsWith('.zillbill.com')) {
    const sub = rawHost.slice(0, -'.zillbill.com'.length);
    if (sub && !RESERVED_SLUGS.has(sub)) {
      return sub;
    }
  }
  return null;
}

let activePasswordResetHandler:
  | ((email: string, newPassword: string) => Promise<boolean>)
  | null = null;

/**
 * Reset a native (email/password) account password in the live gateway store.
 * Wired into the forgot-password OTP flow in server.ts; returns false when
 * the account does not exist so callers never claim a fake success.
 */
export async function resetNativeAuthPassword(
  email: string,
  newPassword: string
): Promise<boolean> {
  if (!activePasswordResetHandler) return false;
  return activePasswordResetHandler(email.trim().toLowerCase(), newPassword);
}

export function createZillBillGateway(posBridge?: ZillBillPosBridge): Router {
  const router = express.Router();
  const store = new ZillBillEngineStore();

  const publicContactEmail = (process.env.PUBLIC_CONTACT_EMAIL || 'partner@rektrs.com').trim();
  const marketingUrl = (process.env.APP_URL || 'https://zillbill.com').replace(/\/+$/, '');
  const appUrl = (process.env.VITE_REKTRS_APP_URL || 'https://app.zillbill.com').replace(/\/+$/, '');

  const inquiriesLimiter = createWindowLimiter(15, 15 * 60 * 1000);
  const demoRequestsLimiter = createWindowLimiter(15, 60 * 60 * 1000);
  const authLimiter = createWindowLimiter(40, 10 * 60 * 1000);
  const pinLimiter = createWindowLimiter(30, 10 * 60 * 1000);

  let hydratedPromise: Promise<void> | null = null;
  const provisionedLiveSlugs = new Set<string>();

  async function ensureLiveTenantSynced(bundle: StoredTenantBundle, rawPinForSeed?: string): Promise<void> {
    if (!posBridge || provisionedLiveSlugs.has(bundle.tenant.slug)) return;
    provisionedLiveSlugs.add(bundle.tenant.slug);
    const defaultPin =
      rawPinForSeed ||
      (bundle.tenant.slug === 'rektrs'
        ? '1234'
        : bundle.tenant.slug === 'sample-copper-bistro'
          ? '2468'
          : bundle.tenant.slug === 'sample-roast-collective'
            ? '4321'
            : '1234');
    const isAllowed =
      bundle.tenant.status === 'provisioned' &&
      (bundle.subscription.status === 'trial' || bundle.subscription.status === 'active');
    try {
      await posBridge.provisionLiveTenant({
        slug: bundle.tenant.slug,
        restaurantName: bundle.account.restaurant_name,
        branchName: bundle.tenant.branch_name,
        ownerName: bundle.account.owner_name,
        ownerEmail: bundle.account.email,
        plan: bundle.subscription.plan_id,
        tablesCount: bundle.tenant.tables_count,
        menuItems: bundle.tenant.menu_items,
        staffPin: defaultPin,
        isDemo: bundle.tenant.slug === 'rektrs',
        monthlyMrrPkr: Math.round(bundle.subscription.monthly_paisa / 100),
        status: isAllowed ? 'ACTIVE' : 'SUSPENDED',
      });
    } catch (err) {
      provisionedLiveSlugs.delete(bundle.tenant.slug);
      console.warn('[zillbill-engine] Failed syncing live tenant to POS engine:', err instanceof Error ? err.message : String(err));
    }
  }

  // --- Owner demo restaurant: full access, credentials view, 5h reset ---
  interface DemoMeta {
    encryptedCredentials: unknown;
    counts: Record<string, number> | null;
    lastResetAt: string | null;
    nextResetAt: string | null;
  }
  let demoMeta: DemoMeta | null = null;
  let demoResetInFlight: Promise<Record<string, number>> | null = null;

  function readDemoCredentials(): DemoCredentials | null {
    if (!demoMeta?.encryptedCredentials) return null;
    try {
      return JSON.parse(decryptByocSecret(demoMeta.encryptedCredentials as never)) as DemoCredentials;
    } catch {
      return null;
    }
  }

  async function saveDemoMeta(creds: DemoCredentials, counts: Record<string, number> | null): Promise<void> {
    demoMeta = {
      encryptedCredentials: encryptByocSecret(JSON.stringify(creds)),
      counts,
      lastResetAt: creds.lastResetAt,
      nextResetAt: creds.nextResetAt,
    };
    await saveKeyedControlState(DEMO_META_KEY, demoMeta).catch(() => false);
  }

  function repairDemoBundle(creds: DemoCredentials): void {
    const now = new Date();
    const farFuture = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();
    let user = store.usersByEmail.get(DEMO_OWNER_EMAIL);
    if (!user) {
      const ownerPassword = creds.ownerPassword || generateDemoCredentials().staffPassword;
      creds.ownerPassword = ownerPassword;
      user = {
        id: 'acc_demo_restaurant',
        email: DEMO_OWNER_EMAIL,
        name: 'Zill Bill Demo Owner',
        auth_provider: 'password',
        password_hash: hashSecretScrypt(ownerPassword),
        master_admin: false,
        created_at: now.toISOString(),
      };
      store.usersByEmail.set(DEMO_OWNER_EMAIL, user);
    } else if (user.master_admin) {
      user.master_admin = false;
    }
    const existing = store.bundlesBySlug.get(DEMO_SLUG);
    const bundle: StoredTenantBundle = {
      account: {
        id: existing?.account.id || user.id,
        email: DEMO_OWNER_EMAIL,
        owner_name: existing?.account.owner_name || 'Zill Bill Demo Owner',
        restaurant_name: DEMO_RESTAURANT_NAME,
        slug: DEMO_SLUG,
        created_at: existing?.account.created_at || now.toISOString(),
      },
      tenant: {
        id: existing?.tenant.id || 'ten_demo_restaurant',
        account_id: existing?.account.id || user.id,
        slug: DEMO_SLUG,
        status: 'provisioned',
        branch_name: DEMO_BRANCH_NAME,
        tables_count: 8,
        menu_items: existing?.tenant.menu_items?.length
          ? existing.tenant.menu_items
          : [
              { name: 'Crispy Zinger Burger', price_paisa: 55000 },
              { name: 'Lahori Chicken Karahi (Full)', price_paisa: 185000 },
              { name: 'Chicken Malai Boti Platter', price_paisa: 92000 },
              { name: 'Fresh Mint Margarita', price_paisa: 26000 },
            ],
        staff_pin_set: true,
      },
      staffPinHash: hashSecretScrypt(creds.staffPin),
      subscription: {
        id: existing?.subscription.id || 'sub_demo_restaurant',
        status: 'active',
        plan_id: 'pro',
        sendqon_addon: true,
        monthly_paisa: 0,
        trial_ends_at: farFuture,
        current_period_end: farFuture,
      },
      invoices: existing?.invoices?.length
        ? existing.invoices
        : [
            {
              id: 'inv_demo_001',
              amount_paisa: 0,
              status: 'paid',
              kind: 'initial',
              period_start: now.toISOString(),
              period_end: farFuture,
              created_at: now.toISOString(),
              paid_at: now.toISOString(),
            },
          ],
    };
    store.bundlesBySlug.set(DEMO_SLUG, bundle);
    store.slugByEmail.set(DEMO_OWNER_EMAIL, DEMO_SLUG);
    store.tenantOverridesBySlug[DEMO_SLUG] = {
      ...(store.tenantOverridesBySlug[DEMO_SLUG] || {}),
      custom_monthly_paisa: 0,
      custom_branches_limit: 10,
    } as never;
  }

  async function resetDemoTenant(trigger: 'schedule' | 'manual' | 'boot'): Promise<Record<string, number>> {
    if (demoResetInFlight) return demoResetInFlight;
    demoResetInFlight = (async () => {
      const previous = readDemoCredentials();
      const creds = generateDemoCredentials(previous);
      repairDemoBundle(creds);
      const counts = posBridge?.resetDemoTenant
        ? await posBridge.resetDemoTenant(creds)
        : {};
      await saveDemoMeta(creds, counts);
      persistControlState({ tenantSlug: DEMO_SLUG, userEmail: DEMO_OWNER_EMAIL });
      store.recordPlatformAudit({
        actor_email: 'system@zillbill.com',
        actor_role: 'MASTER_ADMIN',
        action: 'DEMO_TENANT_RESET',
        target_type: 'tenant',
        target_id: DEMO_SLUG,
        detail: `Demo restaurant reset (${trigger}); full-access demo data restored. Next reset in 5 hours.`,
        ip_address: '',
      });
      return counts;
    })().finally(() => {
      demoResetInFlight = null;
    });
    return demoResetInFlight;
  }

  async function ensureDemoTenantOnBoot(): Promise<void> {
    if (!demoTenantEnabled()) return;
    demoMeta = await loadKeyedControlState<DemoMeta>(DEMO_META_KEY).catch(() => null);
    const creds = readDemoCredentials();
    const lastResetMs = demoMeta?.lastResetAt ? new Date(demoMeta.lastResetAt).getTime() : 0;
    const due = !creds || !Number.isFinite(lastResetMs) || Date.now() - lastResetMs >= DEMO_RESET_INTERVAL_MS;
    if (due) {
      await resetDemoTenant('boot');
    } else {
      repairDemoBundle(creds);
    }
  }

  let hydrationSucceeded = false;
  async function ensureControlPlaneHydrated(): Promise<void> {
    if (!hydratedPromise) {
      hydratedPromise = (async () => {
        // Phase 4: Prefer normalized O(1) control-plane tables; fall back to legacy JSONB snapshot for zero-downtime migration
        const normalized = await loadAllZbControlPlaneRecords();
        if (normalized && (normalized.bundles.length > 0 || normalized.users.length > 0)) {
          store.importSnapshot({
            users: normalized.users as unknown as SerializedControlPlaneState['users'],
            bundles: normalized.bundles as unknown as SerializedControlPlaneState['bundles'],
            demoRequests: store.demoRequests,
            reminders: store.reminders,
          });
        } else {
          const persisted = await loadZillBillControlState<SerializedControlPlaneState>();
          if (persisted) {
            store.importSnapshot(persisted);
          } else {
            await saveZillBillControlState(store.exportSnapshot());
          }
          // Backfill normalized O(1) tables asynchronously
          for (const u of store.usersByEmail.values()) {
            const slug = store.slugByEmail.get(u.email.toLowerCase()) || null;
            void upsertZbUser({ ...u, slug });
          }
          for (const b of store.bundlesBySlug.values()) {
            void upsertZbTenantBundle(b as unknown as Parameters<typeof upsertZbTenantBundle>[0]);
          }
        }
        // Merge legacy snapshot extras (demo requests/reminders, any bundle
        // the normalized tables do not know yet) without overwriting users.
        const legacy = await loadZillBillControlState<SerializedControlPlaneState>().catch(() => null);
        if (legacy) {
          if (Array.isArray(legacy.demoRequests) && legacy.demoRequests.length > 0 && store.demoRequests.length === 0) store.demoRequests = legacy.demoRequests;
          if (Array.isArray(legacy.reminders) && legacy.reminders.length > 0 && store.reminders.length === 0) store.reminders = legacy.reminders;
          if (Array.isArray(legacy.bundles)) {
            for (const b of legacy.bundles) {
              if (b?.tenant?.slug && !store.bundlesBySlug.has(b.tenant.slug)) {
                store.bundlesBySlug.set(b.tenant.slug, b);
                if (b.account?.email) store.slugByEmail.set(b.account.email.toLowerCase(), b.tenant.slug);
              }
            }
          }
          if (Array.isArray(legacy.users)) {
            for (const u of legacy.users) {
              if (u?.email && u.password_hash && !store.usersByEmail.has(u.email.toLowerCase())) {
                store.usersByEmail.set(u.email.toLowerCase(), { ...u, email: u.email.toLowerCase(), master_admin: Boolean(u.master_admin || isMasterAdminEmail(u.email)) });
              }
            }
          }
        }
        // Backfill normalized tables from the merged legacy+normalized state.
        // This repairs databases where zb_tenants had bundles but zb_users was
        // empty (the post-swap admin-login regression), without overwriting a
        // usable credential with an empty one.
        await Promise.allSettled([
          ...Array.from(store.usersByEmail.values())
            .filter((u) => u.email && u.password_hash)
            .map((u) => upsertZbUser({ ...u, slug: store.slugByEmail.get(u.email.toLowerCase()) || null })),
          ...Array.from(store.bundlesBySlug.values()).map((b) =>
            upsertZbTenantBundle(b as unknown as Parameters<typeof upsertZbTenantBundle>[0])
          ),
        ]);
        hydrationSucceeded = true;
        await ensureDemoTenantOnBoot().catch((err) => {
          console.warn('[zillbill-engine] Demo tenant ensure failed:', err instanceof Error ? err.message : String(err));
        });
        for (const bundle of store.bundlesBySlug.values()) {
          if (isDemoSlug(bundle.tenant.slug)) continue;
          await ensureLiveTenantSynced(bundle);
        }
      })().catch((err) => {
        // Allow the next request to retry instead of caching the failure,
        // and never persist a degraded/empty store over the real snapshot.
        hydratedPromise = null;
        console.warn('[zillbill-engine] Control plane hydration failed, will retry:', err instanceof Error ? err.message : String(err));
        throw err;
      });
    }
    await hydratedPromise;
  }

  function persistControlState(scope?: { userEmail?: string; tenantSlug?: string }): void {
    if (scope?.userEmail) {
      const emailKey = scope.userEmail.trim().toLowerCase();
      const u = store.usersByEmail.get(emailKey);
      if (u) {
        const slug = store.slugByEmail.get(emailKey) || null;
        void upsertZbUser({ ...u, slug });
      }
    }
    if (scope?.tenantSlug) {
      const b = store.bundlesBySlug.get(scope.tenantSlug.trim().toLowerCase());
      if (b) {
        void upsertZbTenantBundle(b as unknown as Parameters<typeof upsertZbTenantBundle>[0]);
      }
    }
    // Only write legacy snapshot when no O(1) scope was supplied (e.g. bulk admin ops),
    // and only after a successful hydration — a failed hydration must never
    // overwrite the real snapshot with a degraded in-memory store.
    const degradedProductionStore =
      process.env.NODE_ENV === 'production' && store.usersByEmail.size === 0;
    if (!scope?.userEmail && !scope?.tenantSlug && hydrationSucceeded && !degradedProductionStore) {
      void saveZillBillControlState(store.exportSnapshot());
      for (const u of store.usersByEmail.values()) {
        const slug = store.slugByEmail.get(u.email.toLowerCase()) || null;
        void upsertZbUser({ ...u, slug });
      }
      for (const b of store.bundlesBySlug.values()) {
        void upsertZbTenantBundle(b as unknown as Parameters<typeof upsertZbTenantBundle>[0]);
      }
    }
  }

  activePasswordResetHandler = async (email, newPassword) => {
    await ensureControlPlaneHydrated();
    const user = store.usersByEmail.get(email);
    if (!user) return false;
    user.password_hash = hashSecretScrypt(newPassword);
    if (user.auth_provider === 'google') user.auth_provider = 'both';
    if (isMasterAdminEmail(email)) user.master_admin = true;
    persistControlState({ userEmail: email });
    return true;
  };

  // Periodic background billing scheduler (every 15 min, unref'd so tests exit cleanly)
  const billingTicker = setInterval(() => {
    void ensureControlPlaneHydrated().then(async () => {
      const res = store.runBillingCycle();
      if (res.expired > 0 || res.reminders_queued > 0 || res.tenants_suspended > 0) {
        if (posBridge) {
          for (const bundle of store.bundlesBySlug.values()) {
            if (bundle.tenant.status === 'suspended' || bundle.subscription.status === 'expired') {
              await posBridge.syncTenantStatus(bundle.tenant.slug, 'SUSPENDED');
            }
          }
        }
        persistControlState();
      }
    });
  }, 15 * 60 * 1000);
  if (typeof billingTicker.unref === 'function') billingTicker.unref();

  // Demo restaurant auto-reset: check every 5 minutes, reset when 5h elapsed.
  const demoResetTicker = setInterval(() => {
    if (!demoTenantEnabled()) return;
    void ensureControlPlaneHydrated()
      .then(async () => {
        const lastResetMs = demoMeta?.lastResetAt ? new Date(demoMeta.lastResetAt).getTime() : 0;
        if (!Number.isFinite(lastResetMs) || Date.now() - lastResetMs >= DEMO_RESET_INTERVAL_MS) {
          await resetDemoTenant('schedule');
        }
      })
      .catch((err) => {
        console.warn('[zillbill-engine] Demo reset ticker failed:', err instanceof Error ? err.message : String(err));
      });
  }, 5 * 60 * 1000);
  if (typeof demoResetTicker.unref === 'function') demoResetTicker.unref();

  const hydrateMiddleware = (req: Request, res: Response, next: NextFunction) => {
    // Liveness/readiness probes must never wait on control-plane hydration.
    if (req.path === '/health' || req.path === '/ready' || req.path === '/v1/health' || req.path === '/v1/ready') { next(); return; }
    void ensureControlPlaneHydrated()
      .then(() => next())
      .catch(() => {
        // Auth/admin must fail closed: running them against an empty store
        // turns a database/hydration outage into a misleading 401 and can
        // persist degraded state over the real control-plane snapshot.
        if (req.path.startsWith('/v1/auth/') || req.path.startsWith('/v1/admin/')) {
          res.status(503).json({
            error: 'CONTROL_PLANE_UNAVAILABLE',
            message: 'Account service is temporarily unavailable. Please try again shortly.',
          });
          return;
        }
        next();
      });
  };

  router.use('/api', hydrateMiddleware);
  router.use('/internal', hydrateMiddleware);

  // Origin check on browser POST mutations (skip server-to-server lead webhook)
  router.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    if (req.path === '/v1/lead-webhook') {
      next();
      return;
    }
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const referer = typeof req.headers.referer === 'string' ? req.headers.referer : undefined;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim().toLowerCase();
    const isAdminOrAuthRoute = req.path.startsWith('/v1/admin/') || req.path.startsWith('/v1/auth/');
    const cookieHeader = req.headers.cookie || '';
    const hasSessionCookie =
      cookieHeader.includes('zillbill_session=') || cookieHeader.includes('rektrs_session=');

    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      res.status(403).json({
        error: 'CSRF_FETCH_SITE_BLOCKED',
        message: 'Cross-site mutation blocked by Fetch Metadata policy.',
      });
      return;
    }

    const isLoopbackHost = host.startsWith('127.0.0.1') || host.startsWith('localhost');
    const checkHeader = origin || referer;
    if (checkHeader) {
      try {
        const parsed = new URL(checkHeader);
        const originHost = parsed.host.toLowerCase();
        // Admin and Auth routes require exact host match (prevent <tenant>.zillbill.com -> app.zillbill.com CSRF)
        const isAllowedControlPlaneHost =
          originHost === host ||
          (!isAdminOrAuthRoute &&
            (originHost === 'zillbill.com' ||
              originHost === 'www.zillbill.com' ||
              originHost === 'app.zillbill.com'));
        if (!isAllowedControlPlaneHost) {
          res.status(403).json({ error: 'CSRF_ORIGIN_MISMATCH', message: 'Cross-origin request blocked.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid Origin header.' });
        return;
      }
    } else if (hasSessionCookie && !req.headers.authorization?.startsWith('Bearer ') && !isLoopbackHost) {
      res.status(403).json({
        error: 'CSRF_ORIGIN_MISSING',
        message: 'Cookie-authenticated mutations require a same-origin Origin or Referer header.',
      });
      return;
    }
    next();
  });

  // --------------------------------------------------------------------------
  // 1. Clean URLs: 301 redirect any *.html request to the clean path
  // --------------------------------------------------------------------------
  router.get(/\.html$/i, (req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/@') || req.path.startsWith('/src/') || req.path.startsWith('/node_modules/')) {
      next();
      return;
    }
    let clean = req.path.replace(/\/index\.html$/i, '/').replace(/\.html$/i, '');
    if (!clean.startsWith('/')) clean = `/${clean}`;
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    res.redirect(301, `${clean}${qs}`);
  });

  // --------------------------------------------------------------------------
  // 2. Dynamic Clean-URL Sitemap & Robots
  // --------------------------------------------------------------------------
  router.get('/sitemap.xml', (_req: Request, res: Response) => {
    const urls = MARKETING_SITEMAP_PATHS.map(
      (p) => `  <url><loc>${marketingUrl}${p === '/' ? '/' : p}</loc></url>`
    ).join('\n');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`);
  });

  router.get('/robots.txt', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /dashboard\nDisallow: /onboarding\nSitemap: ${marketingUrl}/sitemap.xml\n`);
  });

  // --------------------------------------------------------------------------
  // 3. Health & Public Runtime Config
  // --------------------------------------------------------------------------
  router.get('/healthz', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'zillbill-engine-unified' });
  });

  router.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'zillbill-unified-platform',
      engineMode: 'native-integrated',
      publicContactEmail,
    });
  });

  router.get('/api/v1/runtime-config', (_req: Request, res: Response) => {
    res.json({
      engineMode: 'native-integrated',
      publicContactEmail,
      appUrl,
      marketingUrl,
    });
  });

  // --------------------------------------------------------------------------
  // 4. Native Authentication (ZERO Keycloak: Email/Password + Firebase Google)
  // --------------------------------------------------------------------------
  function getZillBillSession(req: Request): SessionTokenPayload | null {
    const cookies = parseCookies(req);
    const payload = verifyCookiePayload<SessionTokenPayload>(cookies.zillbill_session);
    if (!payload) return null;
    if (typeof payload.exp === 'number' && payload.exp < Date.now()) return null;
    return payload;
  }

  function issueSessionCookie(req: Request, res: Response, user: NativeAuthUser): SessionTokenPayload {
    const adminRole = store.getAdminRole(user.email);
    const isTrueMasterAdmin = Boolean(user.master_admin || adminRole === 'MASTER_ADMIN');
    const boundTenantSlug = store.slugByEmail.get(user.email.toLowerCase());
    const sessionPayload: SessionTokenPayload = {
      email: user.email,
      name: user.name,
      master_admin: isTrueMasterAdmin,
      admin_role: adminRole || undefined,
      tenant_slug: boundTenantSlug || undefined,
      exp: Date.now() + 8 * 60 * 60 * 1000, // 8-hour TTL
    };
    setZillBillCookie(req, res, 'zillbill_session', signCookiePayload(sessionPayload), 8 * 60 * 60);
    // AUD-FE-001: Keep rektrs_tenant cookie aligned with signed tenant_slug (or clear if unboarded)
    if (boundTenantSlug) {
      setZillBillCookie(req, res, 'rektrs_tenant', boundTenantSlug, 8 * 60 * 60);
    } else if (!isTrueMasterAdmin) {
      clearZillBillCookie(req, res, 'rektrs_tenant');
    }
    return sessionPayload;
  }

  router.post('/api/v1/auth/register', authLimiter, (req: Request, res: Response) => {
    const b = (req.body || {}) as { email?: string; password?: string; name?: string };
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');
    const name = String(b.name || '').trim();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (isMasterAdminEmail(email)) {
      res.status(403).json({
        error: 'RESERVED_ADMIN_EMAIL',
        message: 'Platform administrator accounts must be pre-provisioned or invited by an existing administrator.',
      });
      return;
    }
    if (store.usersByEmail.has(email)) {
      res.status(409).json({ error: 'An account with this email already exists. Please log in instead.' });
      return;
    }

    const user: NativeAuthUser = {
      id: `usr_${crypto.randomBytes(6).toString('hex')}`,
      email,
      name,
      auth_provider: 'password',
      password_hash: hashSecretScrypt(password),
      master_admin: false, // P0-05: Never grant master_admin via unverified self-registration
      created_at: new Date().toISOString(),
    };
    store.usersByEmail.set(email, user);
    persistControlState({ userEmail: email });

    const sess = issueSessionCookie(req, res, user);
    const onboarded = store.slugByEmail.has(email);
    res.status(201).json({
      authenticated: true,
      onboarded,
      user: {
        email: sess.email,
        name: sess.name,
        master_admin: sess.master_admin,
      },
    });
  });

  router.post('/api/v1/auth/login', authLimiter, (req: Request, res: Response) => {
    const b = (req.body || {}) as { email?: string; password?: string; totpCode?: string; code?: string };
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = store.usersByEmail.get(email);
    if (!user || !user.password_hash || !verifySecretScrypt(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    // 2FA-001: Enforce configured TOTP/recovery 2FA during actual login
    if (isTwoFactorEnabledForEmail(email)) {
      const mfaCode = String(b.totpCode || b.code || '').trim();
      if (!mfaCode) {
        res.status(401).json({
          error: 'TWO_FACTOR_REQUIRED',
          twoFactorRequired: true,
          message: 'Two-factor authentication code is required to complete sign-in.',
        });
        return;
      }
      const mfaCheck = verifyTwoFactorForLogin(email, mfaCode);
      if (!mfaCheck.ok) {
        res.status(mfaCheck.locked ? 429 : 401).json({
          error: mfaCheck.locked ? 'TWO_FACTOR_LOCKED' : 'INVALID_2FA_CODE',
          twoFactorRequired: true,
          message: mfaCheck.message || 'Invalid two-factor authentication code.',
        });
        return;
      }
    }

    const sess = issueSessionCookie(req, res, user);
    const onboarded = store.slugByEmail.has(email);
    res.json({
      authenticated: true,
      onboarded,
      user: {
        email: sess.email,
        name: sess.name,
        master_admin: sess.master_admin,
      },
    });
  });

  // One-time password reset link (server-generated, hash-only in DB, burns on use).
  // Recovery route when SMTP is not configured for OTP email delivery.
  router.post('/api/v1/auth/reset-with-token', authLimiter, async (req: Request, res: Response) => {
    const b = (req.body || {}) as { token?: string; newPassword?: string };
    const token = String(b.token || '').trim();
    const newPassword = String(b.newPassword || '');
    if (!token || newPassword.length < 8) {
      res.status(400).json({ error: 'A valid reset link and a password of at least 8 characters are required.' });
      return;
    }
    const record = await loadKeyedControlState<{
      email: string;
      tokenHash: string;
      expiresAt: number;
      used: boolean;
    }>('password-reset-token');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    if (
      !record ||
      record.used ||
      Date.now() > record.expiresAt ||
      tokenHash.length !== record.tokenHash.length ||
      !crypto.timingSafeEqual(Buffer.from(tokenHash), Buffer.from(record.tokenHash))
    ) {
      res.status(400).json({ error: 'This reset link is invalid or has expired. Please request a new one.' });
      return;
    }
    const updated = await resetNativeAuthPassword(record.email, newPassword);
    if (!updated) {
      res.status(404).json({ error: 'No account found for this reset link.' });
      return;
    }
    await saveKeyedControlState('password-reset-token', { ...record, used: true });
    res.json({ ok: true, email: record.email, message: 'Password updated. You can now sign in.' });
  });

  router.post('/api/v1/auth/google', authLimiter, async (req: Request, res: Response) => {
    const b = (req.body || {}) as { idToken?: string };
    const idToken = String(b.idToken || '').trim();
    if (!idToken) {
      res.status(400).json({ error: 'Missing Google ID token.' });
      return;
    }

    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      const email = String(decoded.email || '').trim().toLowerCase();
      if (!email) {
        res.status(400).json({ error: 'Google account did not provide an email address.' });
        return;
      }
      const displayName = String(decoded.name || email.split('@')[0] || 'Restaurant Owner').trim();

      let user = store.usersByEmail.get(email);
      if (!user) {
        user = {
          id: `usr_${crypto.randomBytes(6).toString('hex')}`,
          email,
          name: displayName,
          auth_provider: 'google',
          password_hash: '',
          master_admin: isMasterAdminEmail(email),
          created_at: new Date().toISOString(),
        };
        store.usersByEmail.set(email, user);
      } else {
        if (user.auth_provider === 'password') {
          user.auth_provider = 'both';
        }
        if (!user.name && displayName) {
          user.name = displayName;
        }
        if (isMasterAdminEmail(email)) {
          user.master_admin = true;
        }
      }
      persistControlState();

      const sess = issueSessionCookie(req, res, user);
      const onboarded = store.slugByEmail.has(email);
      res.json({
        authenticated: true,
        onboarded,
        user: {
          email: sess.email,
          name: sess.name,
          master_admin: sess.master_admin,
        },
      });
    } catch {
      res.status(401).json({ error: 'Could not verify Google Sign-In token. Please try again.' });
    }
  });

  router.get('/api/v1/auth/me', (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.json({ authenticated: false });
      return;
    }
    const currentUser = store.usersByEmail.get(session.email.trim().toLowerCase());
    const email = currentUser?.email || session.email;
    const adminRole = store.getAdminRole(email) || undefined;
    res.json({
      authenticated: true,
      user: {
        email,
        name: currentUser?.name || session.name,
        master_admin: Boolean(currentUser?.master_admin || session.master_admin || adminRole === 'MASTER_ADMIN'),
        admin_role: adminRole,
      },
    });
  });

  // Profile edit for the signed-in account (Super Admin My Profile + owner).
  // Name-only edits need just the session; email/password changes require the
  // current password when the account has one. Master-admin rights, tenant
  // slug binding and admin-team membership follow an email change.
  router.patch('/api/v1/auth/profile', authLimiter, (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'Please sign in again to edit your profile.' });
      return;
    }
    const oldEmail = session.email.trim().toLowerCase();
    const user = store.usersByEmail.get(oldEmail);
    if (!user) {
      res.status(404).json({ error: 'Account not found. Please sign in again.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const name = String(b.name ?? user.name).trim();
    const email = String(b.email ?? user.email).trim().toLowerCase();
    const currentPw = String(b.currentPassword || '');
    const newPw = String(b.newPassword || '');
    if (name.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (newPw && newPw.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }
    const emailChanged = email !== oldEmail;
    if (emailChanged && store.usersByEmail.has(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    if ((emailChanged || newPw) && user.password_hash) {
      if (!currentPw || !verifySecretScrypt(currentPw, user.password_hash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
    }
    const wasMaster = Boolean(user.master_admin || isMasterAdminEmail(oldEmail) || store.getAdminRole(oldEmail));
    user.name = name;
    if (newPw) {
      user.password_hash = hashSecretScrypt(newPw);
      if (user.auth_provider === 'google') user.auth_provider = 'both';
    }
    if (emailChanged) {
      store.usersByEmail.delete(oldEmail);
      user.email = email;
      user.master_admin = wasMaster;
      store.usersByEmail.set(email, user);
      const slug = store.slugByEmail.get(oldEmail);
      if (slug) {
        store.slugByEmail.delete(oldEmail);
        store.slugByEmail.set(email, slug);
        const bundle = store.bundlesBySlug.get(slug);
        if (bundle) {
          bundle.account.email = email;
          bundle.account.owner_name = name;
        }
      }
      for (const member of store.adminTeam) {
        if (member.email.toLowerCase() === oldEmail) {
          member.email = email;
          member.name = name;
          if (wasMaster) { member.admin_role = 'MASTER_ADMIN'; member.active = true; }
        }
      }
    } else if (wasMaster) {
      user.master_admin = true;
    }
    persistControlState();
    const sess = issueSessionCookie(req, res, user);
    res.json({
      ok: true,
      authenticated: true,
      user: {
        email: sess.email,
        name: sess.name,
        master_admin: sess.master_admin,
        admin_role: store.getAdminRole(sess.email) || undefined,
      },
    });
  });

  router.post('/api/v1/auth/logout', (req: Request, res: Response) => {
    clearZillBillCookie(req, res, 'zillbill_session');
    clearZillBillCookie(req, res, 'zillbill_staff');
    clearZillBillCookie(req, res, 'rektrs_session');
    clearZillBillCookie(req, res, 'rektrs_tenant');
    res.json({ logged_out: true });
  });

  // --------------------------------------------------------------------------
  // 5. Public Packages & Lead Capture (Website Inquiry + Book-a-Demo + Webhook)
  // --------------------------------------------------------------------------
  router.get('/api/v1/packages', (_req: Request, res: Response) => {
    res.json(PACKAGES_PAYLOAD);
  });

  router.post('/api/inquiries', inquiriesLimiter, (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const fieldErrors: Record<string, string> = {};

    const fullName = String(body.fullName || '').trim();
    const workEmail = String(body.workEmail || '').trim();
    const phone = String(body.phone || '').trim();
    const businessName = String(body.businessName || '').trim();
    const cityCountry = String(body.cityCountry || '').trim();
    const businessType = String(body.businessType || '').trim();
    const branchCount = Number(String(body.branchCount || '1').replace(/[^\d]/g, '') || 1);
    const selectedPlan = String(body.selectedPlan || '').trim();
    const selectedModules = Array.isArray(body.selectedModules)
      ? body.selectedModules.map((m) => String(m).trim()).filter(Boolean)
      : [];
    const message = String(body.message || '').trim();
    const sourcePath = String(body.sourcePath || '/book-demo').trim();

    if (fullName.length < 2) fieldErrors.fullName = 'Please enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail)) {
      fieldErrors.workEmail = 'Please enter a valid business email address.';
    }
    if (phone.length < 7) fieldErrors.phone = 'Please enter a valid phone number.';
    if (businessName.length < 2) fieldErrors.businessName = 'Please enter your restaurant or business name.';
    if (!businessType) fieldErrors.businessType = 'Please select your business type.';
    if (!Number.isFinite(branchCount) || branchCount < 1 || branchCount > 500) {
      fieldErrors.branchCount = 'Branch count must be between 1 and 500.';
    }
    if (cityCountry.length < 2) fieldErrors.cityCountry = 'Please enter your city and country.';

    if (Object.keys(fieldErrors).length > 0) {
      res.status(400).json({
        ok: false,
        error: 'Please review the highlighted fields and try again.',
        fieldErrors,
      });
      return;
    }

    const referenceId = `ZB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const compiledMessage = [
      `Ref ${referenceId} · Source: ${sourcePath}`,
      selectedPlan ? `Plan: ${selectedPlan}` : '',
      selectedModules.length > 0 ? `Modules: ${selectedModules.join(', ')}` : '',
      message,
    ]
      .filter(Boolean)
      .join('\n');

    store.demoRequests.unshift({
      id: `demo_${crypto.randomBytes(4).toString('hex')}`,
      full_name: fullName,
      business_email: workEmail,
      phone,
      restaurant_name: businessName,
      business_type: businessType,
      locations: branchCount,
      country: cityCountry,
      message: compiledMessage,
      status: 'new',
      created_at: new Date().toISOString(),
    });
    persistControlState();

    res.status(201).json({ ok: true, deliveryMode: 'database', referenceId });
  });

  router.post('/api/v1/demo-requests', demoRequestsLimiter, (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const fullName = String(b.full_name || '').trim();
    const email = String(b.business_email || '').trim();
    const phone = String(b.phone || '').trim();
    const restaurant = String(b.restaurant_name || '').trim();
    const businessType = String(b.business_type || '').trim();
    const locations = Number(b.locations || 1);
    const country = String(b.country || '').trim();
    const message = b.message ? String(b.message).trim() : undefined;

    if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone || !restaurant || !businessType || !country) {
      res.status(400).json({ error: 'All required demo request fields must be provided.' });
      return;
    }
    if (!Number.isFinite(locations) || locations < 1) {
      res.status(400).json({ error: 'Locations must be at least 1.' });
      return;
    }

    const record: AdminDemoRequestView = {
      id: `demo_${crypto.randomBytes(4).toString('hex')}`,
      full_name: fullName,
      business_email: email,
      phone,
      restaurant_name: restaurant,
      business_type: businessType,
      locations,
      country,
      message,
      status: 'new',
      created_at: new Date().toISOString(),
    };
    store.demoRequests.unshift(record);
    persistControlState();
    res.status(201).json({ id: record.id, status: 'new' });
  });

  router.post('/api/v1/lead-webhook', demoRequestsLimiter, (req: Request, res: Response) => {
    const configured = (process.env.LEAD_WEBHOOK_AUTH_TOKEN || '').trim();
    if (!configured) {
      res.status(503).json({ error: 'Lead webhook token is not configured on this server.' });
      return;
    }
    const auth = (req.headers.authorization || '').trim();
    const expected = `Bearer ${configured}`;
    const aBuf = Buffer.from(auth);
    const eBuf = Buffer.from(expected);
    if (aBuf.length !== eBuf.length || !crypto.timingSafeEqual(aBuf, eBuf)) {
      res.status(401).json({ error: 'Unauthorized webhook token.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const referenceId = String(b.referenceId || `ZB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`);
    const id = `demo_${crypto.randomBytes(4).toString('hex')}`;
    store.demoRequests.unshift({
      id,
      full_name: String(b.fullName || 'Website Inquiry'),
      business_email: String(b.workEmail || ''),
      phone: String(b.phone || 'not provided'),
      restaurant_name: String(b.businessName || ''),
      business_type: String(b.businessType || 'Restaurant'),
      locations: Math.max(1, Number(String(b.branchCount || '1').replace(/[^\d]/g, '') || 1)),
      country: String(b.cityCountry || 'Pakistan'),
      message: b.message ? String(b.message) : undefined,
      status: 'new',
      created_at: new Date().toISOString(),
    });
    persistControlState();
    res.status(201).json({ id, status: 'new', referenceId });
  });

  // --------------------------------------------------------------------------
  // 6. Customer Dashboard & Idempotent Onboarding
  // --------------------------------------------------------------------------
  router.get('/api/v1/dashboard', (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    res.json(store.buildDashboardForUser(session, req));
  });

  router.get('/api/v1/onboarding/slug-availability', authLimiter, (req: Request, res: Response) => {
    const raw = String(req.query.slug || req.query.restaurant_name || '');
    const slug = normalizeSlug(raw);
    const taken = (cand: string) => store.bundlesBySlug.has(cand);
    if (!slug || slug.length < 3) {
      res.json({ slug, available: false, reason: 'too_short', message: 'Use at least 3 characters.', suggestions: slugSuggestions(raw || 'my-restaurant', taken) });
      return;
    }
    if (RESERVED_SLUGS.has(slug)) {
      res.json({ slug, available: false, reason: 'reserved', message: `"${slug}" is reserved. Choose another address.`, suggestions: slugSuggestions(slug, taken) });
      return;
    }
    if (taken(slug)) {
      res.json({ slug, available: false, reason: 'taken', message: `${slug}.zillbill.com is already taken.`, suggestions: slugSuggestions(slug, taken) });
      return;
    }
    res.json({ slug, available: true, reason: null, message: `${slug}.zillbill.com is available.`, suggestions: [] });
  });

  router.post('/api/v1/onboarding', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }

    // Idempotent per email (matches zillbill-engine Onboard)
    const existingSlug = store.slugByEmail.get(session.email.toLowerCase());
    if (existingSlug && store.bundlesBySlug.has(existingSlug)) {
      res.json(store.buildDashboardForUser(session, req, true));
      return;
    }

    const b = (req.body || {}) as {
      restaurant_name?: string;
      slug?: string;
      plan?: string;
      sendqon_addon?: boolean;
      onboarding?: {
        owner_name?: string;
        branch_name?: string;
        tables_count?: number;
        menu_items?: MenuItemDraft[];
        staff_pin?: string;
      };
    };

    const restaurantName = String(b.restaurant_name || '').trim();
    const plan = getPlan(String(b.plan || ''));
    const ob = b.onboarding || {};
    const ownerName = String(ob.owner_name || session.name || '').trim();
    const branchName = String(ob.branch_name || '').trim();
    const tablesCount = Number(ob.tables_count ?? 0);
    const staffPin = String(ob.staff_pin || '').trim();

    if (!restaurantName || restaurantName.length < 2) {
      res.status(400).json({ error: 'Restaurant name must be at least 2 characters.' });
      return;
    }
    if (!plan) {
      res.status(400).json({ error: 'Invalid plan selected. Choose starter, growth, or pro.' });
      return;
    }
    if (!branchName) {
      res.status(400).json({ error: 'Primary branch name is required.' });
      return;
    }
    if (!Number.isInteger(tablesCount) || tablesCount < 0 || tablesCount > 500) {
      res.status(400).json({ error: 'Tables count must be a whole number between 0 and 500.' });
      return;
    }
    if (!/^\d{4,6}$/.test(staffPin)) {
      res.status(400).json({ error: 'Staff PIN must be 4 to 6 digits.' });
      return;
    }

    const rawItems = Array.isArray(ob.menu_items) ? ob.menu_items : [];
    const menuItems: MenuItemDraft[] = rawItems
      .map((item) => ({
        name: String(item?.name || '').trim(),
        price_paisa:
          typeof item?.price_paisa === 'number' && Number.isFinite(item.price_paisa) && item.price_paisa >= 0
            ? Math.round(item.price_paisa)
            : 0,
      }))
      .filter((item) => item.name.length > 0);

    const requestedSlug = b.slug ? normalizeSlug(b.slug) : '';
    if (requestedSlug) {
      if (requestedSlug.length < 3 || RESERVED_SLUGS.has(requestedSlug) || store.bundlesBySlug.has(requestedSlug)) {
        res.status(409).json({
          error: 'SLUG_UNAVAILABLE',
          message: `${requestedSlug}.zillbill.com is not available. Choose one of the available addresses.`,
          suggestions: slugSuggestions(requestedSlug, (cand) => store.bundlesBySlug.has(cand)),
        });
        return;
      }
    }
    let slug = requestedSlug || slugifyRestaurant(restaurantName);
    if (store.bundlesBySlug.has(slug)) {
      slug = slugSuggestions(slug, (cand) => store.bundlesBySlug.has(cand), 1)[0] || `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const now = new Date();
    const trialEnds = addDaysIso(now, plan.trial_days);
    const periodEnd = addMonthsIso(new Date(trialEnds), 1);
    const authUser = store.usersByEmail.get(session.email.toLowerCase());
    const accountId = authUser?.id || `acc_${crypto.randomBytes(5).toString('hex')}`;
    const tenantId = `ten_${crypto.randomBytes(5).toString('hex')}`;

    const bundle: StoredTenantBundle = {
      account: {
        id: accountId,
        email: session.email,
        owner_name: ownerName,
        restaurant_name: restaurantName,
        slug,
        created_at: now.toISOString(),
      },
      tenant: {
        id: tenantId,
        account_id: accountId,
        slug,
        status: 'provisioned',
        branch_name: branchName,
        tables_count: tablesCount,
        menu_items: menuItems,
        staff_pin_set: true,
      },
      staffPinHash: hashSecretScrypt(staffPin),
      subscription: {
        id: `sub_${crypto.randomBytes(5).toString('hex')}`,
        status: 'trial',
        plan_id: plan.id as PlanId,
        sendqon_addon: Boolean(b.sendqon_addon),
        monthly_paisa: plan.monthly_paisa,
        trial_ends_at: trialEnds,
        current_period_end: periodEnd,
      },
      invoices: [
        {
          id: `inv_${crypto.randomBytes(5).toString('hex')}`,
          amount_paisa: plan.monthly_paisa,
          status: 'unpaid',
          kind: 'initial',
          period_start: now.toISOString(),
          period_end: periodEnd,
          created_at: now.toISOString(),
        },
      ],
    };

    store.bundlesBySlug.set(slug, bundle);
    store.slugByEmail.set(session.email.toLowerCase(), slug);
    store.tenantBranches.push({
      id: `br_${crypto.randomBytes(4).toString('hex')}`,
      tenant_slug: slug,
      name: branchName,
      city: 'Lahore',
      address: `${branchName}`,
      phone: '',
      tax_authority: 'PRA',
      active: true,
      created_at: now.toISOString(),
    });
    await ensureLiveTenantSynced(bundle, staffPin);
    persistControlState({ userEmail: session.email, tenantSlug: slug });
    // Also issue an updated session cookie with the newly provisioned tenant_slug immediately
    issueSessionCookie(req, res, store.usersByEmail.get(session.email.toLowerCase()) || {
      id: accountId,
      email: session.email,
      name: ownerName,
      auth_provider: 'password',
      password_hash: '',
      master_admin: Boolean(session.master_admin),
      created_at: now.toISOString(),
    });
    res.status(201).json(store.buildDashboardForUser(session, req, false));
  });

  // --------------------------------------------------------------------------
  // 6b. Phase 2 Customer Portal Endpoints (Slips, Receipts, Plan Upgrade, Branches, Checklist)
  // --------------------------------------------------------------------------
  function getAuthedCustomerBundle(req: Request, res: Response): { session: SessionTokenPayload; bundle: StoredTenantBundle } | null {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return null;
    }
    const slug = store.slugByEmail.get(session.email.toLowerCase());
    const bundle = slug ? store.bundlesBySlug.get(slug) : undefined;
    if (!bundle) {
      res.status(404).json({ error: 'Workspace not onboarded yet.' });
      return null;
    }
    return { session, bundle };
  }

  router.get('/api/v1/account/slips', (req: Request, res: Response) => {
    const ctx = getAuthedCustomerBundle(req, res);
    if (!ctx) return;
    const slips = store.paymentSlips.filter((s) => s.tenant_slug === ctx.bundle.tenant.slug);
    res.json({ slips });
  });

  router.post('/api/v1/account/invoices/:id/submit-slip', (req: Request, res: Response) => {
    const ctx = getAuthedCustomerBundle(req, res);
    if (!ctx) return;
    const invoiceId = String(req.params.id || '');
    const inv = ctx.bundle.invoices.find((i) => i.id === invoiceId);
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found for your workspace.' });
      return;
    }
    if (inv.status === 'paid' || inv.status === 'void') {
      res.status(400).json({ error: `Invoice is already ${inv.status}.` });
      return;
    }
    const b = (req.body || {}) as {
      bank_name?: string;
      transfer_ref?: string;
      amount_paisa?: number;
      paid_at?: string;
      slip_data_url?: string;
      slip_mime?: string;
    };
    const bankName = String(b.bank_name || '').trim();
    const transferRef = String(b.transfer_ref || '').trim();
    if (bankName.length < 2 || transferRef.length < 3) {
      res.status(400).json({ error: 'Bank name and IBFT/Raast transaction reference are required.' });
      return;
    }
    const slipDataUrl = typeof b.slip_data_url === 'string' ? b.slip_data_url.trim() : undefined;
    if (slipDataUrl && slipDataUrl.length > 2_800_000) {
      res.status(400).json({ error: 'Payment slip file must be under 2 MB.' });
      return;
    }
    const amountPaisa =
      typeof b.amount_paisa === 'number' && Number.isFinite(b.amount_paisa) && b.amount_paisa > 0
        ? Math.round(b.amount_paisa)
        : inv.amount_paisa;

    const slip: PaymentSlipRecord = {
      id: `slip_${crypto.randomBytes(5).toString('hex')}`,
      tenant_slug: ctx.bundle.tenant.slug,
      restaurant_name: ctx.bundle.account.restaurant_name,
      invoice_id: inv.id,
      bank_name: bankName,
      transfer_ref: transferRef,
      amount_paisa: amountPaisa,
      paid_at: b.paid_at && !Number.isNaN(new Date(b.paid_at).getTime()) ? new Date(b.paid_at).toISOString() : new Date().toISOString(),
      slip_mime: b.slip_mime || (slipDataUrl?.startsWith('data:application/pdf') ? 'application/pdf' : 'image/png'),
      slip_data_url: slipDataUrl,
      status: 'PENDING_VERIFICATION',
      created_at: new Date().toISOString(),
    };
    store.paymentSlips.unshift(slip);
    persistControlState();
    res.status(201).json({ slip });
  });

  router.get('/api/v1/account/invoices/:id/receipt', (req: Request, res: Response) => {
    const ctx = getAuthedCustomerBundle(req, res);
    if (!ctx) return;
    const inv = ctx.bundle.invoices.find((i) => i.id === String(req.params.id || ''));
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    const plan = getPlan(ctx.bundle.subscription.plan_id) || PLANS[1];
    res.json({
      receipt: {
        receipt_number: `ZB-RCPT-${inv.id.toUpperCase()}`,
        invoice: inv,
        issuer: {
          legal_name: 'Zill Bill / Rektrs Technologies (Pvt.) Ltd.',
          ntn: 'NTN-9041822-7',
          address: 'Arfa Software Technology Park, Ferozepur Road, Lahore, Pakistan',
          support_email: publicContactEmail,
          ibft_bank: 'Meezan Bank Ltd. · Raast ID 03001234567',
        },
        customer: {
          restaurant_name: ctx.bundle.account.restaurant_name,
          owner_name: ctx.bundle.account.owner_name,
          email: ctx.bundle.account.email,
          slug: ctx.bundle.tenant.slug,
          plan_name: plan.name,
        },
      },
    });
  });

  router.post('/api/v1/account/subscription/upgrade', async (req: Request, res: Response) => {
    const ctx = getAuthedCustomerBundle(req, res);
    if (!ctx) return;
    const targetPlanId = String((req.body as { target_plan_id?: string })?.target_plan_id || '').toLowerCase() as PlanId;
    const targetPlan = getPlan(targetPlanId);
    if (!targetPlan) {
      res.status(400).json({ error: 'Select a valid plan: starter, growth, or pro.' });
      return;
    }
    const currentPlan = getPlan(ctx.bundle.subscription.plan_id) || PLANS[1];
    if (targetPlan.id === currentPlan.id) {
      res.status(400).json({ error: `Your workspace is already on the ${currentPlan.name} plan.` });
      return;
    }
    const deltaPaisa = computeProratedUpgradeDeltaPaisa({
      currentMonthlyPaisa: ctx.bundle.subscription.monthly_paisa,
      targetMonthlyPaisa: targetPlan.monthly_paisa,
      daysRemainingInCycle: 30,
    });
    const now = new Date();
    ctx.bundle.subscription.plan_id = targetPlan.id;
    ctx.bundle.subscription.monthly_paisa = targetPlan.monthly_paisa;
    let createdInvoice: InvoiceRecord | null = null;
    if (deltaPaisa > 0) {
      createdInvoice = {
        id: `inv_upg_${crypto.randomBytes(4).toString('hex')}`,
        amount_paisa: deltaPaisa,
        status: 'unpaid',
        kind: 'upgrade',
        description: `Plan upgrade: ${currentPlan.name} → ${targetPlan.name}`,
        period_start: now.toISOString(),
        period_end: ctx.bundle.subscription.current_period_end,
        created_at: now.toISOString(),
      };
      ctx.bundle.invoices.push(createdInvoice);
    }
    if (posBridge?.syncTenantPlanModules) {
      const overrides = store.tenantOverridesBySlug[ctx.bundle.tenant.slug]?.module_overrides;
      await posBridge.syncTenantPlanModules(ctx.bundle.tenant.slug, targetPlan.id, overrides);
    }
    persistControlState();
    res.json({
      upgraded: true,
      plan: targetPlan,
      delta_paisa: deltaPaisa,
      invoice: createdInvoice,
      dashboard: store.buildDashboardForUser(ctx.session, req),
    });
  });

  router.get('/api/v1/account/onboarding-progress', (req: Request, res: Response) => {
    const ctx = getAuthedCustomerBundle(req, res);
    if (!ctx) return;
    const slips = store.paymentSlips.filter((s) => s.tenant_slug === ctx.bundle.tenant.slug);
    const hasPaidOrSlip =
      ctx.bundle.subscription.status === 'active' ||
      slips.some((s) => s.status === 'PENDING_VERIFICATION' || s.status === 'APPROVED');
    const items = [
      {
        id: 'workspace',
        label: 'Workspace & Subdomain Provisioned',
        done: ctx.bundle.tenant.status === 'provisioned',
        action_hint: `${ctx.bundle.tenant.slug}.zillbill.com`,
      },
      {
        id: 'menu',
        label: 'Menu Items Added (3+ items recommended)',
        done: ctx.bundle.tenant.menu_items.length >= 3,
        action_hint: `${ctx.bundle.tenant.menu_items.length} items configured`,
      },
      {
        id: 'pin',
        label: 'Staff 4–6 Digit Terminal PIN Configured',
        done: ctx.bundle.tenant.staff_pin_set,
        action_hint: 'Ready for POS, Kitchen & Waiter tablets',
      },
      {
        id: 'tables',
        label: 'Dining Tables & Floor Configured',
        done: ctx.bundle.tenant.tables_count > 0,
        action_hint: `${ctx.bundle.tenant.tables_count} tables active`,
      },
      {
        id: 'billing',
        label: 'Submit IBFT/Raast Payment Slip or Activate Plan',
        done: hasPaidOrSlip,
        action_hint: hasPaidOrSlip ? 'Payment submitted / active' : `${computeTrialDaysLeft(ctx.bundle.subscription)} day(s) left in trial`,
      },
    ];
    const completed = items.filter((i) => i.done).length;
    res.json({
      completed,
      total: items.length,
      percent: Math.round((completed / items.length) * 100),
      trial_days_left: computeTrialDaysLeft(ctx.bundle.subscription),
      items,
      surfaces: buildSurfaces(ctx.bundle.tenant.slug, req),
    });
  });

  router.get('/api/v1/account/branches', (req: Request, res: Response) => {
    const ctx = getAuthedCustomerBundle(req, res);
    if (!ctx) return;
    const branches = store.tenantBranches.filter((b) => b.tenant_slug === ctx.bundle.tenant.slug);
    const overrides = store.tenantOverridesBySlug[ctx.bundle.tenant.slug];
    const quota = overrides?.custom_branches_limit ?? PLAN_BRANCH_QUOTAS[ctx.bundle.subscription.plan_id] ?? 1;
    res.json({ branches, quota, plan_id: ctx.bundle.subscription.plan_id });
  });

  router.post('/api/v1/account/branches', (req: Request, res: Response) => {
    const ctx = getAuthedCustomerBundle(req, res);
    if (!ctx) return;
    const existing = store.tenantBranches.filter((b) => b.tenant_slug === ctx.bundle.tenant.slug && b.active);
    const overrides = store.tenantOverridesBySlug[ctx.bundle.tenant.slug];
    const quota = overrides?.custom_branches_limit ?? PLAN_BRANCH_QUOTAS[ctx.bundle.subscription.plan_id] ?? 1;
    if (existing.length >= quota) {
      res.status(403).json({
        error: 'BRANCH_QUOTA_REACHED',
        message: `Your ${ctx.bundle.subscription.plan_id.toUpperCase()} plan allows up to ${quota} active branch(es). Upgrade to Pro to add more locations.`,
        quota,
      });
      return;
    }
    const b = (req.body || {}) as {
      name?: string;
      city?: string;
      address?: string;
      phone?: string;
      tax_authority?: 'PRA' | 'FBR' | 'SRB' | 'KPRA';
    };
    const name = String(b.name || '').trim();
    const city = String(b.city || '').trim();
    if (name.length < 2 || city.length < 2) {
      res.status(400).json({ error: 'Branch name and city are required.' });
      return;
    }
    const taxAuthority = (['PRA', 'FBR', 'SRB', 'KPRA'].includes(String(b.tax_authority || ''))
      ? b.tax_authority
      : 'PRA') as 'PRA' | 'FBR' | 'SRB' | 'KPRA';
    const branch: TenantBranchRecord = {
      id: `br_${crypto.randomBytes(5).toString('hex')}`,
      tenant_slug: ctx.bundle.tenant.slug,
      name,
      city,
      address: String(b.address || '').trim(),
      phone: String(b.phone || '').trim(),
      tax_authority: taxAuthority,
      active: true,
      created_at: new Date().toISOString(),
    };
    store.tenantBranches.push(branch);
    persistControlState();
    res.status(201).json({ branch, quota });
  });

  router.get('/api/v1/account/announcements', (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    const slug = session ? store.slugByEmail.get(session.email.toLowerCase()) : undefined;
    const province = slug ? store.tenantOverridesBySlug[slug]?.province : undefined;
    const nowMs = Date.now();
    const active = store.announcements.filter((a) => {
      if (!a.active) return false;
      if (a.expires_at && new Date(a.expires_at).getTime() < nowMs) return false;
      if (a.target_provinces.includes('ALL')) return true;
      if (!province) return true;
      return a.target_provinces.includes(province);
    });
    res.json({ announcements: active });
  });

  // --------------------------------------------------------------------------
  // 7. Tenant Subdomain Resolution, Access Gate, Owner Auto-Unlock & Staff PIN
  // --------------------------------------------------------------------------
  router.get('/api/v1/tenant/resolve', (req: Request, res: Response) => {
    const slugParam = String(req.query.slug || '').trim().toLowerCase();
    const slug = slugParam || resolveSlugFromHost(req) || '';
    const bundle = store.bundlesBySlug.get(slug);
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    res.json({ tenant: bundle.tenant });
  });

  router.get('/api/v1/tenant/:slug/access', (req: Request, res: Response) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const bundle = store.bundlesBySlug.get(slug);
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    const allowed =
      bundle.tenant.status === 'provisioned' &&
      (bundle.subscription.status === 'trial' || bundle.subscription.status === 'active');
    res.json({
      slug: bundle.tenant.slug,
      allowed,
      tenant_status: bundle.tenant.status,
      subscription_status: bundle.subscription.status,
    });
  });

  router.post('/api/v1/tenant/:slug/enter-owner', async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const surface = String((req.body as { surface?: string })?.surface || 'pos').toLowerCase();
    const bundle = store.bundlesBySlug.get(slug);
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    const allowed =
      bundle.tenant.status === 'provisioned' &&
      (bundle.subscription.status === 'trial' || bundle.subscription.status === 'active');
    if (!allowed) {
      res.status(403).json({ error: 'Workspace access is currently suspended or expired.' });
      return;
    }

    const session = getZillBillSession(req);
    const isDemoTenant =
      slug === 'rektrs' &&
      process.env.NODE_ENV !== 'production' &&
      process.env.ALLOW_DEMO_SEEDS === 'true';
    const isOwnerOrAdmin =
      Boolean(session?.master_admin) ||
      (session?.email && session.email.toLowerCase() === bundle.account.email.toLowerCase());

    if (!isOwnerOrAdmin && !isDemoTenant) {
      res.status(401).json({ error: 'Owner login or branch Staff PIN required.' });
      return;
    }

    const roleMap: Record<string, UserRole> = {
      pos: 'OWNER',
      kitchen: 'KITCHEN',
      waiter: 'WAITER',
      pay: 'CASHIER',
      owner: 'OWNER',
    };
    const role: UserRole = roleMap[surface] || 'OWNER';
    const actorName = session?.name || bundle.account.owner_name || 'Restaurant Owner';
    const actorEmail = session?.email || bundle.account.email;

    await ensureLiveTenantSynced(bundle);
    let sessionToken = '';
    if (posBridge) {
      const issued = await posBridge.issuePosSessionForTenant(req, res, {
        slug: bundle.tenant.slug,
        role,
        name: actorName,
        email: actorEmail,
        authMode: 'OIDC',
      });
      sessionToken = issued.sessionToken;
    }
    res.json({
      authenticated: true,
      slug: bundle.tenant.slug,
      role,
      name: actorName,
      sessionToken,
    });
  });

  router.post('/api/v1/tenant/pin', pinLimiter, async (req: Request, res: Response) => {
    const b = (req.body || {}) as { pin?: string; slug?: string; surface?: string };
    const pin = String(b.pin || '').trim();
    const slug = String(b.slug || '').trim().toLowerCase() || resolveSlugFromHost(req) || '';
    const surface = String(b.surface || 'pos').trim().toLowerCase();

    // P0 Security Fix (SEC-01): Strictly forbid unlocking /owner via Staff PIN
    if (surface === 'owner') {
      res.status(403).json({
        error: 'OWNER_LOGIN_REQUIRED',
        message: 'Owner Console cannot be unlocked with a Staff PIN. Please sign in with your Owner or Manager account.',
      });
      return;
    }

    const bundle = store.bundlesBySlug.get(slug);
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    const allowed =
      bundle.tenant.status === 'provisioned' &&
      (bundle.subscription.status === 'trial' || bundle.subscription.status === 'active');
    if (!allowed) {
      res.status(403).json({ error: 'Workspace access is currently suspended or expired.' });
      return;
    }

    const clientIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const terminalId = typeof req.headers['x-rektrs-client-id'] === 'string' ? req.headers['x-rektrs-client-id'] : undefined;

    // R-35 per-terminal/IP lockout check before verifying PIN
    const preLock = checkPinLockout({ tenantId: bundle.tenant.slug, ipAddress: clientIp, terminalId });
    if (preLock.locked) {
      res.status(429).json({
        error: 'PIN_LOCKED',
        remainingAttempts: 0,
        lockedUntil: preLock.lockedUntil,
        message: 'Too many failed PIN attempts. Terminal PIN pad is locked for 15 minutes.',
      });
      return;
    }

    if (!isValidStaffPin(pin)) {
      res.status(400).json({ error: 'INVALID_PIN_FORMAT', message: 'Enter a 4 to 6 digit numeric Staff PIN.' });
      return;
    }

    await ensureLiveTenantSynced(bundle);

    // Unified PIN architecture: check individual scrypt-hashed employee records (db.staff) first,
    // falling back to branch bootstrap PIN only if no individual staff records exist yet.
    let resolvedRole: UserRole =
      surface === 'kitchen' ? 'KITCHEN' : surface === 'waiter' ? 'WAITER' : 'CASHIER';
    let resolvedName = `${bundle.tenant.branch_name} ${resolvedRole}`;
    let resolvedStaffId: string | undefined;
    let resolvedBranchIds: string[] | undefined = [bundle.tenant.branch_name];
    let authenticated = false;

    if (posBridge?.lookupStaffByPin) {
      const lookup = await posBridge.lookupStaffByPin(bundle.tenant.slug, pin);
      if (lookup.matched) {
        if (lookup.disabled) {
          res.status(403).json({
            error: 'STAFF_DISABLED',
            message: 'This staff account has been disabled by management.',
          });
          return;
        }
        if (lookup.staffId) {
          const staffLock = checkPinLockout({
            tenantId: bundle.tenant.slug,
            ipAddress: clientIp,
            terminalId,
            staffId: lookup.staffId,
          });
          if (staffLock.locked) {
            res.status(429).json({
              error: 'PIN_LOCKED',
              remainingAttempts: 0,
              lockedUntil: staffLock.lockedUntil,
              message: 'This staff PIN is temporarily locked (15 minutes). Ask your Manager/Owner to unlock it.',
            });
            return;
          }
        }
        const matchedRole = lookup.role || resolvedRole;
        const surfaceCheck = validateSurfaceRoleAccess(surface, matchedRole);
        if (!surfaceCheck.allowed) {
          res.status(surfaceCheck.status).json({
            error: surfaceCheck.error,
            message: surfaceCheck.message,
          });
          return;
        }
        resolvedRole = matchedRole;
        resolvedName = lookup.staffName || resolvedName;
        resolvedStaffId = lookup.staffId;
        resolvedBranchIds = lookup.assignedBranchIds || resolvedBranchIds;
        authenticated = true;
      } else if (!lookup.hasIndividualStaffPins && bundle.tenant.staff_pin_set && bundle.staffPinHash) {
        authenticated = verifySecretScrypt(pin, bundle.staffPinHash);
      }
    } else if (bundle.tenant.staff_pin_set && bundle.staffPinHash) {
      authenticated = verifySecretScrypt(pin, bundle.staffPinHash);
    }

    if (!authenticated) {
      const failState = recordFailedPinAttempt({
        tenantId: bundle.tenant.slug,
        ipAddress: clientIp,
        terminalId,
      });
      res.status(failState.locked ? 429 : 401).json({
        error: failState.locked ? 'PIN_LOCKED' : 'INVALID_PIN',
        remainingAttempts: failState.remainingAttempts,
        lockedUntil: failState.lockedUntil,
        message: failState.locked
          ? 'Too many failed PIN attempts. Terminal PIN pad is locked for 15 minutes.'
          : `Incorrect staff PIN. ${failState.remainingAttempts} of 5 attempts left before 15-minute lock.`,
      });
      return;
    }

    clearPinLockout({
      tenantId: bundle.tenant.slug,
      ipAddress: clientIp,
      terminalId,
      staffId: resolvedStaffId,
    });

    const token = signCookiePayload({ slug: bundle.tenant.slug, exp: Date.now() + 12 * 60 * 60 * 1000 });
    setZillBillCookie(req, res, 'zillbill_staff', token, 12 * 60 * 60);

    let sessionToken = '';
    let deviceSessionId: string | undefined;
    if (posBridge) {
      const issued = await posBridge.issuePosSessionForTenant(req, res, {
        slug: bundle.tenant.slug,
        role: resolvedRole,
        name: resolvedName,
        staffId: resolvedStaffId,
        surface,
        assignedBranchIds: resolvedBranchIds,
        authMode: 'PIN',
      });
      sessionToken = issued.sessionToken;
      deviceSessionId = issued.deviceSessionId;
    }

    res.json({
      authenticated: true,
      slug: bundle.tenant.slug,
      role: resolvedRole,
      name: resolvedName,
      staffId: resolvedStaffId,
      deviceSessionId,
      sessionToken,
    });
  });

  // Loopback-only Caddy production proxy gates ported from zillbill-engine
  router.get('/internal/tls-ask', (req: Request, res: Response) => {
    if (!isLoopbackRequest(req)) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    const domain = String(req.query.domain || '').trim().toLowerCase();
    const sub = domain.endsWith('.zillbill.com') ? domain.slice(0, -'.zillbill.com'.length) : '';
    if (!sub || RESERVED_SLUGS.has(sub) || !store.bundlesBySlug.has(sub)) {
      res.status(403).json({ error: 'not a tenant hostname' });
      return;
    }
    res.json({ status: 'ok', slug: sub });
  });

  router.get('/internal/tenant-gate', (req: Request, res: Response) => {
    if (!isLoopbackRequest(req)) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    const domain = String(req.query.domain || '').trim().toLowerCase();
    const sub = domain.endsWith('.zillbill.com') ? domain.slice(0, -'.zillbill.com'.length) : '';
    const bundle = sub ? store.bundlesBySlug.get(sub) : undefined;
    const allowed =
      Boolean(bundle) &&
      bundle!.tenant.status === 'provisioned' &&
      (bundle!.subscription.status === 'trial' || bundle!.subscription.status === 'active');
    if (!allowed) {
      res.status(403).json({ error: 'tenant access not allowed' });
      return;
    }
    res.json({ status: 'ok', slug: sub });
  });

  // --------------------------------------------------------------------------
  // 8. Super Admin Control Plane (Scoped Platform RBAC + Immutable Audit Log)
  // --------------------------------------------------------------------------
  type AdminPerm =
    | 'OVERVIEW_READ'
    | 'BILLING_OPS'
    | 'SLIPS_REVIEW'
    | 'TENANT_MANAGE'
    | 'SUPPORT_VIEW'
    | 'DEMO_CRM'
    | 'ANNOUNCEMENTS'
    | 'TEAM_RBAC'
    | 'AUDIT_READ';

  function resolveAdminContext(req: Request): { session: SessionTokenPayload; adminRole: AdminPlatformRole } | null {
    const session = getZillBillSession(req);
    if (!session) return null;
    const adminRole = store.getAdminRole(session.email);
    if (!adminRole) return null;
    return { session, adminRole };
  }

  const requireAdminPermission = (perm: AdminPerm) => (req: Request, res: Response, next: NextFunction) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const adminRole = store.getAdminRole(session.email);
    if (!adminRole) {
      res.status(403).json({ error: 'master admin only' });
      return;
    }
    if (!hasAdminPermission(adminRole, perm)) {
      res.status(403).json({
        error: 'ADMIN_ROLE_FORBIDDEN',
        message: `Your platform role (${adminRole}) does not permit ${perm}.`,
      });
      return;
    }
    (req as Request & { adminActor?: { email: string; name: string; role: AdminPlatformRole } }).adminActor = {
      email: session.email,
      name: session.name,
      role: adminRole,
    };
    next();
  };

  function auditAdminAction(req: Request, action: string, targetType: string, targetId: string, detail: string) {
    const actor = (req as Request & { adminActor?: { email: string; name: string; role: AdminPlatformRole } }).adminActor;
    store.recordPlatformAudit({
      actor_email: actor?.email || 'admin@zillbill.com',
      actor_role: actor?.role || 'MASTER_ADMIN',
      action,
      target_type: targetType,
      target_id: targetId,
      detail,
      ip_address: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim(),
    });
  }

  const requireMasterAdmin = requireAdminPermission('OVERVIEW_READ');

  router.get('/api/v1/admin/stats', requireMasterAdmin, (_req, res) => {
    res.json(store.computeStats());
  });

  router.get('/api/v1/admin/tenants', requireMasterAdmin, (_req, res) => {
    const tenants = Array.from(store.bundlesBySlug.values())
      .map((b) => store.toAdminTenantView(b))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    res.json({ tenants, count: tenants.length });
  });

  const requireMasterOnly = (req: Request, res: Response, next: NextFunction) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    if (store.getAdminRole(session.email) !== 'MASTER_ADMIN') {
      res.status(403).json({ error: 'MASTER_ADMIN_REQUIRED', message: 'Only the Master Admin can view demo credentials.' });
      return;
    }
    (req as Request & { adminActor?: { email: string; name: string; role: AdminPlatformRole } }).adminActor = {
      email: session.email,
      name: session.name,
      role: 'MASTER_ADMIN',
    };
    next();
  };

  // Seeded demo credentials only — never real user passwords or hashes.
  router.get('/api/v1/admin/demo/credentials', requireMasterOnly, async (req, res) => {
    if (!demoTenantEnabled()) {
      res.status(404).json({ error: 'DEMO_DISABLED', message: 'Demo tenant is disabled.' });
      return;
    }
    if (!demoMeta) demoMeta = await loadKeyedControlState<DemoMeta>(DEMO_META_KEY).catch(() => null);
    const creds = readDemoCredentials();
    if (!creds) {
      res.status(404).json({ error: 'DEMO_NOT_SEEDED', message: 'Demo credentials have not been seeded yet. Reset the demo first.' });
      return;
    }
    const owner = store.usersByEmail.get(DEMO_OWNER_EMAIL);
    const ownerPasswordSeeded = Boolean(
      creds.ownerPassword && owner?.password_hash && verifySecretScrypt(creds.ownerPassword, owner.password_hash)
    );
    auditAdminAction(req, 'DEMO_CREDENTIALS_VIEWED', 'tenant', DEMO_SLUG, 'Master Admin viewed seeded demo credentials.');
    res.json({
      ok: true,
      demo: {
        slug: DEMO_SLUG,
        restaurantName: DEMO_RESTAURANT_NAME,
        branchName: DEMO_BRANCH_NAME,
        ownerEmail: DEMO_OWNER_EMAIL,
        ownerPassword: ownerPasswordSeeded ? creds.ownerPassword : null,
        ownerPasswordNote: ownerPasswordSeeded
          ? 'Seeded demo owner password.'
          : 'Owner password was set by the account owner and is not stored here. Use the staff username/password or PIN below, or reset the demo owner password from Super Admin.',
        staffUsername: creds.staffUsername,
        staffPassword: creds.staffPassword,
        staffPin: creds.staffPin,
        managerPin: creds.managerPin,
        seededAt: creds.seededAt,
        lastResetAt: demoMeta?.lastResetAt || creds.lastResetAt,
        nextResetAt: demoMeta?.nextResetAt || creds.nextResetAt,
        resetIntervalHours: 5,
        counts: demoMeta?.counts || null,
        loginUrl: '/login',
        tenantUrl: `https://${DEMO_SLUG}.zillbill.com/pos`,
      },
    });
  });

  router.post('/api/v1/admin/demo/reset', requireMasterOnly, async (req, res) => {
    if (!demoTenantEnabled()) {
      res.status(404).json({ error: 'DEMO_DISABLED', message: 'Demo tenant is disabled.' });
      return;
    }
    const counts = await resetDemoTenant('manual');
    auditAdminAction(req, 'DEMO_TENANT_MANUAL_RESET', 'tenant', DEMO_SLUG, 'Master Admin manually reset the demo restaurant.');
    res.json({
      ok: true,
      slug: DEMO_SLUG,
      counts,
      lastResetAt: demoMeta?.lastResetAt || null,
      nextResetAt: demoMeta?.nextResetAt || null,
    });
  });

  router.get('/api/v1/admin/tenants/:slug', requireMasterAdmin, (req, res) => {
    const bundle = store.bundlesBySlug.get(String(req.params.slug || '').toLowerCase());
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    const branches = store.tenantBranches.filter((b) => b.tenant_slug === bundle.tenant.slug);
    const slips = store.paymentSlips.filter((s) => s.tenant_slug === bundle.tenant.slug);
    res.json({
      tenant: store.toAdminTenantView(bundle),
      branches,
      slips,
      invoices: bundle.invoices,
    });
  });

  router.post('/api/v1/admin/tenants/provision', requireAdminPermission('TENANT_MANAGE'), async (req, res) => {
    const b = (req.body || {}) as {
      restaurant_name?: string;
      slug?: string;
      owner_email?: string;
      owner_name?: string;
      owner_password?: string;
      plan?: string;
      plan_id?: string;
      branch_name?: string;
      tables_count?: number;
      staff_pin?: string;
      activate_immediately?: boolean;
      sendqon_addon?: boolean;
      menu_items?: MenuItemDraft[];
    };

    const restaurantName = String(b.restaurant_name || '').trim();
    const ownerEmail = String(b.owner_email || '').trim().toLowerCase();
    const ownerName = String(b.owner_name || '').trim() || `${restaurantName} Owner`;
    const ownerPassword = String(b.owner_password || 'Welcome@1234');
    const branchName = String(b.branch_name || 'Main Branch').trim();
    const plan = getPlan(String(b.plan_id || b.plan || 'growth'));
    const tablesCount = Number(b.tables_count ?? 12);
    const staffPin = String(b.staff_pin || '').trim();
    const activateImmediately = Boolean(b.activate_immediately);

    if (restaurantName.length < 2) {
      res.status(400).json({ error: 'Restaurant name must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
      res.status(400).json({ error: 'A valid owner email address is required.' });
      return;
    }
    if (store.slugByEmail.has(ownerEmail)) {
      res.status(409).json({ error: 'An account with this owner email already has a provisioned tenant.' });
      return;
    }
    if (!branchName) {
      res.status(400).json({ error: 'Branch name is required.' });
      return;
    }
    if (!plan) {
      res.status(400).json({ error: 'Plan must be starter, growth, or pro.' });
      return;
    }
    if (!Number.isInteger(tablesCount) || tablesCount < 0 || tablesCount > 500) {
      res.status(400).json({ error: 'Tables count must be an integer between 0 and 500.' });
      return;
    }
    if (!/^\d{4,6}$/.test(staffPin)) {
      res.status(400).json({ error: 'Staff PIN must be 4 to 6 digits.' });
      return;
    }

    const rawItems = Array.isArray(b.menu_items) ? b.menu_items : [];
    const menuItems: MenuItemDraft[] = rawItems
      .map((item) => ({
        name: String(item?.name || '').trim(),
        price_paisa:
          typeof item?.price_paisa === 'number' && Number.isFinite(item.price_paisa) && item.price_paisa >= 0
            ? Math.round(item.price_paisa)
            : 0,
      }))
      .filter((item) => item.name.length > 0);

    const rawCustomSlug = b.slug
      ? String(b.slug)
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '')
      : '';
    if (rawCustomSlug && RESERVED_SLUGS.has(rawCustomSlug)) {
      res.status(409).json({ error: `Subdomain "${rawCustomSlug}" is reserved. Choose another slug.` });
      return;
    }
    let slug = rawCustomSlug ? slugifyRestaurant(rawCustomSlug) : slugifyRestaurant(restaurantName);
    if (RESERVED_SLUGS.has(slug)) {
      res.status(409).json({ error: `Subdomain "${slug}" is reserved. Choose another slug.` });
      return;
    }
    if (store.bundlesBySlug.has(slug)) {
      if (b.slug) {
        res.status(409).json({ error: `Subdomain "${slug}" is already taken.` });
        return;
      }
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const now = new Date();
    const trialEnds = addDaysIso(now, plan.trial_days);
    const periodEnd = activateImmediately ? addMonthsIso(now, 1) : addMonthsIso(new Date(trialEnds), 1);

    let authUser = store.usersByEmail.get(ownerEmail);
    if (!authUser) {
      authUser = {
        id: `acc_${crypto.randomBytes(5).toString('hex')}`,
        email: ownerEmail,
        name: ownerName,
        auth_provider: 'password',
        password_hash: hashSecretScrypt(ownerPassword.length >= 8 ? ownerPassword : 'Welcome@1234'),
        master_admin: isMasterAdminEmail(ownerEmail),
        created_at: now.toISOString(),
      };
      store.usersByEmail.set(ownerEmail, authUser);
    }

    const accountId = authUser.id;
    const tenantId = `ten_${crypto.randomBytes(5).toString('hex')}`;

    const bundle: StoredTenantBundle = {
      account: {
        id: accountId,
        email: ownerEmail,
        owner_name: ownerName,
        restaurant_name: restaurantName,
        slug,
        created_at: now.toISOString(),
      },
      tenant: {
        id: tenantId,
        account_id: accountId,
        slug,
        status: 'provisioned',
        branch_name: branchName,
        tables_count: tablesCount,
        menu_items: menuItems,
        staff_pin_set: true,
      },
      staffPinHash: hashSecretScrypt(staffPin),
      subscription: {
        id: `sub_${crypto.randomBytes(5).toString('hex')}`,
        status: activateImmediately ? 'active' : 'trial',
        plan_id: plan.id as PlanId,
        sendqon_addon: Boolean(b.sendqon_addon),
        monthly_paisa: plan.monthly_paisa,
        trial_ends_at: trialEnds,
        current_period_end: periodEnd,
      },
      invoices: [
        {
          id: `inv_${crypto.randomBytes(5).toString('hex')}`,
          amount_paisa: plan.monthly_paisa,
          status: activateImmediately ? 'paid' : 'unpaid',
          kind: 'initial',
          period_start: now.toISOString(),
          period_end: periodEnd,
          created_at: now.toISOString(),
          ...(activateImmediately ? { paid_at: now.toISOString() } : {}),
        },
      ],
    };

    store.bundlesBySlug.set(slug, bundle);
    store.slugByEmail.set(ownerEmail, slug);
    store.tenantBranches.push({
      id: `br_${crypto.randomBytes(4).toString('hex')}`,
      tenant_slug: slug,
      name: branchName,
      city: 'Lahore',
      address: branchName,
      phone: '',
      tax_authority: 'PRA',
      active: true,
      created_at: now.toISOString(),
    });
    await ensureLiveTenantSynced(bundle, staffPin);
    auditAdminAction(req, 'TENANT_PROVISIONED', 'tenant', slug, `Provisioned ${restaurantName} (${plan.name})`);
    persistControlState();
    res.status(201).json({ tenant: store.toAdminTenantView(bundle) });
  });

  router.post('/api/v1/admin/tenants/:slug/suspend', requireAdminPermission('TENANT_MANAGE'), async (req, res) => {
    const bundle = store.bundlesBySlug.get(String(req.params.slug || '').toLowerCase());
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    bundle.tenant.status = 'suspended';
    bundle.subscription.status = 'suspended';
    if (posBridge) {
      await posBridge.syncTenantStatus(bundle.tenant.slug, 'SUSPENDED');
    }
    auditAdminAction(req, 'TENANT_SUSPENDED', 'tenant', bundle.tenant.slug, `Suspended ${bundle.account.restaurant_name}`);
    persistControlState();
    res.json({ tenant: store.toAdminTenantView(bundle) });
  });

  router.post('/api/v1/admin/tenants/:slug/activate', requireAdminPermission('TENANT_MANAGE'), async (req, res) => {
    const bundle = store.bundlesBySlug.get(String(req.params.slug || '').toLowerCase());
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    bundle.tenant.status = 'provisioned';
    if (bundle.subscription.status === 'expired' || bundle.subscription.status === 'suspended') {
      bundle.subscription.status = 'active';
      bundle.subscription.current_period_end = addMonthsIso(new Date(), 1);
    }
    if (posBridge) {
      await posBridge.syncTenantStatus(bundle.tenant.slug, 'ACTIVE');
    }
    auditAdminAction(req, 'TENANT_ACTIVATED', 'tenant', bundle.tenant.slug, `Activated ${bundle.account.restaurant_name}`);
    persistControlState();
    res.json({ tenant: store.toAdminTenantView(bundle) });
  });

  router.post('/api/v1/admin/tenants/:slug/extend-trial', requireAdminPermission('TENANT_MANAGE'), async (req, res) => {
    const bundle = store.bundlesBySlug.get(String(req.params.slug || '').toLowerCase());
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    const rawDays = (req.body as { days?: unknown })?.days;
    const days = rawDays === undefined || rawDays === null || rawDays === '' ? 7 : Number(rawDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      res.status(400).json({ error: 'Days must be an integer between 1 and 365.' });
      return;
    }
    const base =
      new Date(bundle.subscription.trial_ends_at).getTime() > Date.now()
        ? new Date(bundle.subscription.trial_ends_at)
        : new Date();
    bundle.subscription.trial_ends_at = addDaysIso(base, days);
    bundle.subscription.current_period_end = bundle.subscription.trial_ends_at;
    bundle.subscription.status = 'trial';
    bundle.tenant.status = 'provisioned';
    if (posBridge) {
      await posBridge.syncTenantStatus(bundle.tenant.slug, 'ACTIVE');
    }
    auditAdminAction(req, 'TRIAL_EXTENDED', 'tenant', bundle.tenant.slug, `Extended trial by ${days} day(s)`);
    persistControlState();
    res.json({ tenant: store.toAdminTenantView(bundle) });
  });

  // Per-Tenant Operqon Module Matrix & Enterprise Overrides
  router.patch('/api/v1/admin/tenants/:slug/overrides', requireAdminPermission('TENANT_MANAGE'), async (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const bundle = store.bundlesBySlug.get(slug);
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    const b = (req.body || {}) as TenantEnterpriseOverride & { plan_id?: PlanId };
    if (b.plan_id && getPlan(b.plan_id)) {
      const p = getPlan(b.plan_id)!;
      bundle.subscription.plan_id = p.id;
      bundle.subscription.monthly_paisa = p.monthly_paisa;
    }
    const current = store.tenantOverridesBySlug[slug] || {};
    const next: TenantEnterpriseOverride = {
      custom_branches_limit:
        b.custom_branches_limit !== undefined ? Math.max(1, Math.min(200, Math.round(Number(b.custom_branches_limit)))) : current.custom_branches_limit,
      custom_users_limit:
        b.custom_users_limit !== undefined ? Math.max(1, Math.min(1000, Math.round(Number(b.custom_users_limit)))) : current.custom_users_limit,
      custom_monthly_paisa:
        b.custom_monthly_paisa !== undefined ? Math.max(0, Math.round(Number(b.custom_monthly_paisa))) : current.custom_monthly_paisa,
      module_overrides: b.module_overrides ? { ...(current.module_overrides || {}), ...b.module_overrides } : current.module_overrides,
      province: b.province || current.province,
    };
    store.tenantOverridesBySlug[slug] = next;
    if (posBridge?.syncTenantPlanModules) {
      await posBridge.syncTenantPlanModules(slug, bundle.subscription.plan_id, next.module_overrides);
    }
    auditAdminAction(req, 'TENANT_OVERRIDES_UPDATED', 'tenant', slug, `Updated enterprise overrides & module matrix`);
    persistControlState();
    res.json({ tenant: store.toAdminTenantView(bundle) });
  });

  // Safe 15-Minute Read-Only Support View Impersonation
  router.post('/api/v1/admin/tenants/:slug/support-view', requireAdminPermission('SUPPORT_VIEW'), async (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const bundle = store.bundlesBySlug.get(slug);
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    const reason = String((req.body as { reason?: string })?.reason || '').trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'A support troubleshooting reason (min 5 chars) is required for audit compliance.' });
      return;
    }
    const adminCtx = resolveAdminContext(req);
    const adminEmail = adminCtx?.session.email || 'admin@zillbill.com';
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const record: SupportImpersonationRecord = {
      id: `sup_${crypto.randomBytes(5).toString('hex')}`,
      admin_email: adminEmail,
      tenant_slug: slug,
      reason,
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
    };
    store.supportImpersonations.unshift(record);
    await ensureLiveTenantSynced(bundle);
    let sessionToken = '';
    if (posBridge) {
      const issued = await posBridge.issuePosSessionForTenant(req, res, {
        slug,
        role: 'OWNER',
        name: `${adminCtx?.session.name || 'Support'} (Read-Only)`,
        email: adminEmail,
        authMode: 'SUPPORT_VIEW',
        isSupportReadOnly: true,
        supportReason: reason,
        supportAdminEmail: adminEmail,
        ttlSeconds: 15 * 60,
      });
      sessionToken = issued.sessionToken;
    }
    auditAdminAction(req, 'SUPPORT_IMPERSONATION_STARTED', 'tenant', slug, `15-min Read-Only Support View: ${reason}`);
    persistControlState();
    const prod = isProductionZillBillHost(req);
    const launchUrl = prod ? `https://${slug}.zillbill.com/owner` : `/t/${slug}/owner`;
    res.json({
      ok: true,
      impersonation: record,
      sessionToken,
      launch_url: launchUrl,
      read_only: true,
      expires_at: expiresAt,
    });
  });

  // Invoices + Void + Custom Invoice
  router.get('/api/v1/admin/invoices', requireMasterAdmin, (_req, res) => {
    const invoices = store.toAdminInvoices();
    res.json({ invoices, count: invoices.length });
  });

  router.post('/api/v1/admin/invoices/:id/mark-paid', requireAdminPermission('BILLING_OPS'), async (req, res) => {
    const updated = store.markInvoicePaid(String(req.params.id || ''));
    if (!updated) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (posBridge) {
      await posBridge.syncTenantStatus(updated.slug, 'ACTIVE');
    }
    auditAdminAction(req, 'INVOICE_MARKED_PAID', 'invoice', updated.id, `Marked paid (${updated.slug}, ${updated.amount_paisa} paisa)`);
    persistControlState();
    res.json({ invoice: updated });
  });

  router.post('/api/v1/admin/invoices/:id/void', requireAdminPermission('BILLING_OPS'), (req, res) => {
    const invoiceId = String(req.params.id || '');
    const reason = String((req.body as { reason?: string })?.reason || 'Voided by billing ops').trim();
    for (const bundle of store.bundlesBySlug.values()) {
      const inv = bundle.invoices.find((i) => i.id === invoiceId);
      if (!inv) continue;
      if (inv.status === 'paid') {
        res.status(400).json({ error: 'Paid invoices cannot be voided directly.' });
        return;
      }
      inv.status = 'void';
      inv.voided_at = new Date().toISOString();
      inv.void_reason = reason;
      auditAdminAction(req, 'INVOICE_VOIDED', 'invoice', inv.id, `Voided ${inv.id} (${bundle.tenant.slug}): ${reason}`);
      persistControlState();
      res.json({
        invoice: {
          ...inv,
          account_id: bundle.account.id,
          restaurant_name: bundle.account.restaurant_name,
          slug: bundle.tenant.slug,
          owner_email: bundle.account.email,
          due_date: toDateOnly(bundle.subscription.trial_ends_at || inv.period_end),
        },
      });
      return;
    }
    res.status(404).json({ error: 'Invoice not found.' });
  });

  router.post('/api/v1/admin/invoices/custom', requireAdminPermission('BILLING_OPS'), (req, res) => {
    const b = (req.body || {}) as { slug?: string; amount_paisa?: number; description?: string; due_days?: number };
    const slug = String(b.slug || '').trim().toLowerCase();
    const bundle = store.bundlesBySlug.get(slug);
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    const amountPaisa = Math.round(Number(b.amount_paisa || 0));
    if (!Number.isFinite(amountPaisa) || amountPaisa < 100) {
      res.status(400).json({ error: 'Amount (in paisa) must be at least 100 (Rs 1).' });
      return;
    }
    const dueDays = Math.max(1, Math.min(90, Math.round(Number(b.due_days || 7))));
    const now = new Date();
    const periodEnd = addDaysIso(now, dueDays);
    const inv: InvoiceRecord = {
      id: `inv_cst_${crypto.randomBytes(4).toString('hex')}`,
      amount_paisa: amountPaisa,
      status: 'unpaid',
      kind: 'custom',
      description: String(b.description || 'Custom onboarding / enterprise services').trim().slice(0, 180),
      period_start: now.toISOString(),
      period_end: periodEnd,
      created_at: now.toISOString(),
    };
    bundle.invoices.push(inv);
    auditAdminAction(req, 'CUSTOM_INVOICE_ISSUED', 'invoice', inv.id, `Issued custom invoice ${inv.id} (${amountPaisa} paisa) to ${slug}`);
    persistControlState();
    res.status(201).json({
      invoice: {
        ...inv,
        account_id: bundle.account.id,
        restaurant_name: bundle.account.restaurant_name,
        slug: bundle.tenant.slug,
        owner_email: bundle.account.email,
        due_date: toDateOnly(periodEnd),
      },
    });
  });

  // IBFT / Raast Payment Slip Verification Queue
  router.get('/api/v1/admin/slips', requireAdminPermission('SLIPS_REVIEW'), (_req, res) => {
    res.json({ slips: store.paymentSlips, count: store.paymentSlips.length });
  });

  router.post('/api/v1/admin/slips/:id/approve', requireAdminPermission('SLIPS_REVIEW'), async (req, res) => {
    const slip = store.paymentSlips.find((s) => s.id === req.params.id);
    if (!slip) {
      res.status(404).json({ error: 'Payment slip not found.' });
      return;
    }
    if (slip.status === 'APPROVED') {
      res.json({ slip, already_approved: true });
      return;
    }
    const adminCtx = resolveAdminContext(req);
    slip.status = 'APPROVED';
    slip.reviewed_by = adminCtx?.session.email || 'admin@zillbill.com';
    slip.reviewed_at = new Date().toISOString();
    const updatedInv = store.markInvoicePaid(slip.invoice_id);
    if (updatedInv && posBridge) {
      await posBridge.syncTenantStatus(updatedInv.slug, 'ACTIVE');
    }
    auditAdminAction(req, 'SLIP_APPROVED', 'slip', slip.id, `Approved IBFT/Raast slip ${slip.transfer_ref} & activated ${slip.tenant_slug}`);
    persistControlState();
    res.json({ slip, invoice: updatedInv });
  });

  router.post('/api/v1/admin/slips/:id/reject', requireAdminPermission('SLIPS_REVIEW'), (req, res) => {
    const slip = store.paymentSlips.find((s) => s.id === req.params.id);
    if (!slip) {
      res.status(404).json({ error: 'Payment slip not found.' });
      return;
    }
    const reason = String((req.body as { reason?: string })?.reason || 'Reference mismatch / amount not credited').trim();
    const adminCtx = resolveAdminContext(req);
    slip.status = 'REJECTED';
    slip.reviewed_by = adminCtx?.session.email || 'admin@zillbill.com';
    slip.reviewed_at = new Date().toISOString();
    slip.rejection_reason = reason;
    auditAdminAction(req, 'SLIP_REJECTED', 'slip', slip.id, `Rejected slip ${slip.transfer_ref}: ${reason}`);
    persistControlState();
    res.json({ slip });
  });

  // Demo Requests Mini-CRM + 1-Click Trial Provision
  router.get('/api/v1/admin/demo-requests', requireAdminPermission('DEMO_CRM'), (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100) || 100));
    const list = store.demoRequests.slice(0, limit).map((d) => ({
      ...d,
      ...(store.demoCrmById[d.id] || {}),
    }));
    res.json({ demo_requests: list, count: list.length });
  });

  router.post('/api/v1/admin/demo-requests/:id/status', requireAdminPermission('DEMO_CRM'), (req, res) => {
    const nextStatus = String((req.body as { status?: string })?.status || '') as DemoRequestStatus;
    if (nextStatus !== 'new' && nextStatus !== 'contacted' && nextStatus !== 'closed') {
      res.status(400).json({ error: 'Status must be new, contacted, or closed.' });
      return;
    }
    const item = store.demoRequests.find((d) => d.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Demo request not found.' });
      return;
    }
    item.status = nextStatus;
    auditAdminAction(req, 'DEMO_STATUS_UPDATED', 'demo_request', item.id, `Status set to ${nextStatus}`);
    persistControlState();
    res.json({ demo_request: { ...item, ...(store.demoCrmById[item.id] || {}) } });
  });

  router.patch('/api/v1/admin/demo-requests/:id', requireAdminPermission('DEMO_CRM'), (req, res) => {
    const item = store.demoRequests.find((d) => d.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Demo request not found.' });
      return;
    }
    const b = (req.body || {}) as DemoCrmExtension & { status?: DemoRequestStatus };
    if (b.status && ['new', 'contacted', 'closed'].includes(b.status)) {
      item.status = b.status;
    }
    store.demoCrmById[item.id] = {
      ...(store.demoCrmById[item.id] || {}),
      ...(b.call_notes !== undefined ? { call_notes: String(b.call_notes).slice(0, 1000) } : {}),
      ...(b.follow_up_at !== undefined ? { follow_up_at: String(b.follow_up_at) } : {}),
      ...(b.assigned_to !== undefined ? { assigned_to: String(b.assigned_to).trim() } : {}),
    };
    auditAdminAction(req, 'DEMO_CRM_UPDATED', 'demo_request', item.id, `Updated CRM notes/follow-up for ${item.restaurant_name}`);
    persistControlState();
    res.json({ demo_request: { ...item, ...store.demoCrmById[item.id] } });
  });

  router.post('/api/v1/admin/demo-requests/:id/provision', requireAdminPermission('DEMO_CRM'), async (req, res) => {
    const item = store.demoRequests.find((d) => d.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Demo request not found.' });
      return;
    }
    const ownerEmail = item.business_email.trim().toLowerCase();
    if (store.slugByEmail.has(ownerEmail)) {
      const existingSlug = store.slugByEmail.get(ownerEmail)!;
      res.status(409).json({ error: `Already provisioned as ${existingSlug}.zillbill.com` });
      return;
    }
    const planId = (String((req.body as { plan_id?: string })?.plan_id || 'growth').toLowerCase()) as PlanId;
    const plan = getPlan(planId) || PLANS[1];
    const staffPin = String((req.body as { staff_pin?: string })?.staff_pin || '1234');
    let slug = slugifyRestaurant(item.restaurant_name);
    if (store.bundlesBySlug.has(slug)) {
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }
    const now = new Date();
    const trialEnds = addDaysIso(now, plan.trial_days);
    const periodEnd = addMonthsIso(new Date(trialEnds), 1);
    let authUser = store.usersByEmail.get(ownerEmail);
    if (!authUser) {
      authUser = {
        id: `acc_${crypto.randomBytes(5).toString('hex')}`,
        email: ownerEmail,
        name: item.full_name,
        auth_provider: 'password',
        password_hash: hashSecretScrypt('Welcome@1234'),
        master_admin: false,
        created_at: now.toISOString(),
      };
      store.usersByEmail.set(ownerEmail, authUser);
    }
    const bundle: StoredTenantBundle = {
      account: {
        id: authUser.id,
        email: ownerEmail,
        owner_name: item.full_name,
        restaurant_name: item.restaurant_name,
        slug,
        created_at: now.toISOString(),
      },
      tenant: {
        id: `ten_${crypto.randomBytes(5).toString('hex')}`,
        account_id: authUser.id,
        slug,
        status: 'provisioned',
        branch_name: `${item.restaurant_name} Main Branch`,
        tables_count: 12,
        menu_items: [
          { name: 'Signature Platter', price_paisa: 185000 },
          { name: 'House Burger', price_paisa: 89000 },
          { name: 'Fresh Mint Lemonade', price_paisa: 35000 },
        ],
        staff_pin_set: true,
      },
      staffPinHash: hashSecretScrypt(staffPin),
      subscription: {
        id: `sub_${crypto.randomBytes(5).toString('hex')}`,
        status: 'trial',
        plan_id: plan.id,
        sendqon_addon: false,
        monthly_paisa: plan.monthly_paisa,
        trial_ends_at: trialEnds,
        current_period_end: periodEnd,
      },
      invoices: [
        {
          id: `inv_${crypto.randomBytes(5).toString('hex')}`,
          amount_paisa: plan.monthly_paisa,
          status: 'unpaid',
          kind: 'initial',
          period_start: now.toISOString(),
          period_end: periodEnd,
          created_at: now.toISOString(),
        },
      ],
    };
    store.bundlesBySlug.set(slug, bundle);
    store.slugByEmail.set(ownerEmail, slug);
    item.status = 'closed';
    store.demoCrmById[item.id] = {
      ...(store.demoCrmById[item.id] || {}),
      provisioned_tenant_slug: slug,
    };
    await ensureLiveTenantSynced(bundle, staffPin);
    auditAdminAction(req, 'DEMO_PROVISIONED_TO_TENANT', 'tenant', slug, `Provisioned trial tenant from demo request ${item.id}`);
    persistControlState();
    res.status(201).json({
      tenant: store.toAdminTenantView(bundle),
      demo_request: { ...item, ...store.demoCrmById[item.id] },
    });
  });

  // Reminders Queue + 1-Click WhatsApp Fallback
  router.get('/api/v1/admin/reminders', requireMasterAdmin, (_req, res) => {
    const bundleByAccount = new Map<string, StoredTenantBundle>();
    for (const b of store.bundlesBySlug.values()) {
      bundleByAccount.set(b.account.id, b);
    }
    const enriched = store.reminders.map((r) => {
      const b = bundleByAccount.get(r.account_id);
      const inv = b?.invoices.find((i) => i.id === r.invoice_id) || b?.invoices[b.invoices.length - 1];
      const amountPkr = Math.round((inv?.amount_paisa || b?.subscription.monthly_paisa || 0) / 100);
      const msg = `Assalam-o-Alaikum ${b?.account.owner_name || 'Partner'}, friendly reminder from Zill Bill regarding ${b?.account.restaurant_name || 'your workspace'} (${r.kind.replace(/_/g, ' ')}) — PKR ${amountPkr.toLocaleString()}. Please share your IBFT/Raast slip in your dashboard.`;
      return {
        ...r,
        tenant_slug: b?.tenant.slug || '',
        restaurant_name: b?.account.restaurant_name || 'Unknown Workspace',
        owner_email: b?.account.email || '',
        amount_paisa: inv?.amount_paisa || b?.subscription.monthly_paisa || 0,
        whatsapp_deep_link: buildWhatsAppDeepLink('', msg),
        message: msg,
      };
    });
    res.json({ reminders: enriched, count: enriched.length });
  });

  router.post('/api/v1/admin/reminders/:id/resend', requireAdminPermission('BILLING_OPS'), (req, res) => {
    const rem = store.reminders.find((r) => r.id === req.params.id);
    if (!rem) {
      res.status(404).json({ error: 'Reminder not found.' });
      return;
    }
    rem.status = 'sent';
    const b = Array.from(store.bundlesBySlug.values()).find((x) => x.account.id === rem.account_id);
    const amountPkr = Math.round((b?.subscription.monthly_paisa || 0) / 100);
    const msg = `Assalam-o-Alaikum ${b?.account.owner_name || 'Partner'}, reminder from Zill Bill for ${b?.account.restaurant_name || 'your restaurant'} (PKR ${amountPkr.toLocaleString()}).`;
    auditAdminAction(req, 'REMINDER_RESENT', 'reminder', rem.id, `Re-sent reminder ${rem.kind} for ${b?.tenant.slug || rem.account_id}`);
    persistControlState();
    res.json({
      ok: true,
      reminder: rem,
      whatsapp_deep_link: buildWhatsAppDeepLink('', msg),
    });
  });

  // Abandoned Signups Tracker
  router.get('/api/v1/admin/abandoned-signups', requireMasterAdmin, (_req, res) => {
    const signups = store.getAbandonedSignups();
    res.json({ signups, count: signups.length });
  });

  // Overview + Billing Dry-Run + Billing History + Live Billing Run
  router.get('/api/v1/admin/overview', requireMasterAdmin, (_req, res) => {
    const bundles = Array.from(store.bundlesBySlug.values());
    res.json({
      stats: store.computeStats(),
      accounts: bundles.map((b) => b.account),
      subscriptions: bundles.map((b) => b.subscription),
      tenants: bundles.map((b) => store.toAdminTenantView(b)),
      invoices: store.toAdminInvoices(),
      demo_requests_count: store.demoRequests.length,
      reminders_count: store.reminders.length,
      pending_slips_count: store.paymentSlips.filter((s) => s.status === 'PENDING_VERIFICATION').length,
    });
  });

  router.post('/api/v1/admin/billing/dry-run', requireAdminPermission('BILLING_OPS'), (req, res) => {
    const preview = store.runBillingCycleDryRun();
    const adminCtx = resolveAdminContext(req);
    const totalPaisa = (preview.preview_tenants || []).reduce((acc, t) => acc + t.amount_paisa, 0);
    store.billingRuns.unshift({
      id: `brun_${crypto.randomBytes(4).toString('hex')}`,
      run_mode: 'DRY_RUN',
      triggered_by: adminCtx?.session.email || 'admin@zillbill.com',
      invoices_generated: preview.renewal_invoices,
      total_paisa: totalPaisa,
      reminders_queued: preview.reminders_queued,
      tenants_suspended: preview.tenants_suspended,
      summary: `Dry-run: ${preview.expired} would expire, ${preview.renewal_invoices} renewal invoice(s), ${preview.reminders_queued} reminder(s).`,
      created_at: new Date().toISOString(),
    });
    res.json(preview);
  });

  router.get('/api/v1/admin/billing/runs', requireMasterAdmin, (_req, res) => {
    res.json({ runs: store.billingRuns, count: store.billingRuns.length });
  });

  router.post('/api/v1/admin/billing/run', requireAdminPermission('BILLING_OPS'), async (req, res) => {
    const result = store.runBillingCycle();
    if (posBridge) {
      for (const bundle of store.bundlesBySlug.values()) {
        if (bundle.tenant.status === 'suspended' || bundle.subscription.status === 'expired') {
          await posBridge.syncTenantStatus(bundle.tenant.slug, 'SUSPENDED');
        }
      }
    }
    const adminCtx = resolveAdminContext(req);
    store.billingRuns.unshift({
      id: `brun_${crypto.randomBytes(4).toString('hex')}`,
      run_mode: 'LIVE',
      triggered_by: adminCtx?.session.email || 'admin@zillbill.com',
      invoices_generated: result.renewal_invoices,
      total_paisa: 0,
      reminders_queued: result.reminders_queued,
      tenants_suspended: result.tenants_suspended,
      summary: `Live run: ${result.expired} expired, ${result.renewal_invoices} invoice(s), ${result.tenants_suspended} suspended.`,
      created_at: new Date().toISOString(),
    });
    auditAdminAction(
      req,
      'BILLING_CYCLE_EXECUTED',
      'billing',
      'cycle',
      `Expired ${result.expired}, invoices ${result.renewal_invoices}, suspended ${result.tenants_suspended}`
    );
    persistControlState();
    res.json(result);
  });

  // Fleet Integration Health
  router.get('/api/v1/admin/fleet-health', requireMasterAdmin, async (_req, res) => {
    const fleet = posBridge?.getFleetHealthSummary ? await posBridge.getFleetHealthSummary() : [];
    res.json({
      fleet,
      summary: {
        total_tenants: fleet.length,
        active_sessions: fleet.reduce((a, x) => a + x.activeSessions, 0),
        fiscal_pending: fleet.reduce((a, x) => a + x.fiscalQueuePending, 0),
        fiscal_failed: fleet.reduce((a, x) => a + x.fiscalQueueFailed, 0),
        webhook_errors: fleet.reduce((a, x) => a + x.webhookErrors, 0),
      },
    });
  });

  // Province-Targeted Announcements & Tax Advisories
  router.get('/api/v1/admin/announcements', requireMasterAdmin, (_req, res) => {
    res.json({ announcements: store.announcements });
  });

  router.post('/api/v1/admin/announcements', requireAdminPermission('ANNOUNCEMENTS'), (req, res) => {
    const b = (req.body || {}) as {
      title?: string;
      body?: string;
      severity?: 'INFO' | 'WARNING' | 'CRITICAL';
      target_provinces?: Array<'ALL' | 'PUNJAB' | 'SINDH' | 'KP' | 'ICT'>;
      expires_at?: string;
    };
    const title = String(b.title || '').trim();
    const body = String(b.body || '').trim();
    if (title.length < 3 || body.length < 5) {
      res.status(400).json({ error: 'Title and message body are required.' });
      return;
    }
    const adminCtx = resolveAdminContext(req);
    const ann: PlatformAnnouncementRecord = {
      id: `ann_${crypto.randomBytes(4).toString('hex')}`,
      title,
      body,
      severity: b.severity === 'CRITICAL' || b.severity === 'WARNING' ? b.severity : 'INFO',
      target_provinces: Array.isArray(b.target_provinces) && b.target_provinces.length > 0 ? b.target_provinces : ['ALL'],
      active: true,
      expires_at: b.expires_at || undefined,
      created_by: adminCtx?.session.email || 'admin@zillbill.com',
      created_at: new Date().toISOString(),
    };
    store.announcements.unshift(ann);
    auditAdminAction(req, 'ANNOUNCEMENT_PUBLISHED', 'announcement', ann.id, `Published "${ann.title}" (${ann.target_provinces.join(',')})`);
    persistControlState();
    res.status(201).json({ announcement: ann });
  });

  router.delete('/api/v1/admin/announcements/:id', requireAdminPermission('ANNOUNCEMENTS'), (req, res) => {
    const idx = store.announcements.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    const [removed] = store.announcements.splice(idx, 1);
    auditAdminAction(req, 'ANNOUNCEMENT_REMOVED', 'announcement', removed.id, `Removed "${removed.title}"`);
    persistControlState();
    res.json({ deleted: true, id: removed.id });
  });

  // Scoped Internal Super Admin Team RBAC
  router.get('/api/v1/admin/team', requireAdminPermission('TEAM_RBAC'), (_req, res) => {
    res.json({ team: store.adminTeam });
  });

  router.post('/api/v1/admin/team', requireAdminPermission('TEAM_RBAC'), (req, res) => {
    const b = (req.body || {}) as { email?: string; name?: string; admin_role?: AdminPlatformRole; password?: string };
    const email = String(b.email || '').trim().toLowerCase();
    const name = String(b.name || '').trim();
    const role = b.admin_role;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2) {
      res.status(400).json({ error: 'Valid email and name are required.' });
      return;
    }
    if (!role || !['MASTER_ADMIN', 'BILLING_OPS', 'SALES_REP', 'SUPPORT_ENGINEER'].includes(role)) {
      res.status(400).json({ error: 'Role must be MASTER_ADMIN, BILLING_OPS, SALES_REP, or SUPPORT_ENGINEER.' });
      return;
    }
    if (store.adminTeam.some((m) => m.email.toLowerCase() === email)) {
      res.status(409).json({ error: 'Admin user with this email already exists.' });
      return;
    }
    const adminCtx = resolveAdminContext(req);
    const member: AdminTeamMember = {
      id: `adm_${crypto.randomBytes(4).toString('hex')}`,
      email,
      name,
      admin_role: role,
      active: true,
      created_by: adminCtx?.session.email || 'admin@zillbill.com',
      created_at: new Date().toISOString(),
    };
    store.adminTeam.push(member);
    if (!store.usersByEmail.has(email)) {
      const pw = b.password && b.password.length >= 8 ? b.password : 'AdminStaff@1234';
      store.usersByEmail.set(email, {
        id: member.id,
        email,
        name,
        auth_provider: 'password',
        password_hash: hashSecretScrypt(pw),
        master_admin: role === 'MASTER_ADMIN',
        created_at: member.created_at,
      });
    }
    auditAdminAction(req, 'ADMIN_TEAM_MEMBER_ADDED', 'admin_user', member.id, `Added ${email} as ${role}`);
    persistControlState();
    res.status(201).json({ member });
  });

  router.patch('/api/v1/admin/team/:id', requireAdminPermission('TEAM_RBAC'), (req, res) => {
    const member = store.adminTeam.find((m) => m.id === req.params.id);
    if (!member) {
      res.status(404).json({ error: 'Team member not found.' });
      return;
    }
    const b = (req.body || {}) as { admin_role?: AdminPlatformRole; active?: boolean };
    if (b.admin_role && ['MASTER_ADMIN', 'BILLING_OPS', 'SALES_REP', 'SUPPORT_ENGINEER'].includes(b.admin_role)) {
      member.admin_role = b.admin_role;
    }
    if (typeof b.active === 'boolean') {
      member.active = b.active;
    }
    auditAdminAction(req, 'ADMIN_TEAM_MEMBER_UPDATED', 'admin_user', member.id, `Updated ${member.email} (${member.admin_role}, active=${member.active})`);
    persistControlState();
    res.json({ member });
  });

  // Immutable Platform Audit Log
  router.get('/api/v1/admin/audit-log', requireAdminPermission('AUDIT_READ'), (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100) || 100));
    res.json({ logs: store.platformAuditLog.slice(0, limit), count: store.platformAuditLog.length });
  });

  return router;
}
