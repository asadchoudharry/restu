import crypto from 'crypto';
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
  loadZillBillControlState,
  saveZillBillControlState,
  type NormalizedSyncPayload,
  type ProvisionPosTenantInput,
} from '../services/zillbill-control-plane.ts';
import { getVaultHealthStatus } from '../../src/lib/crypto-vault.ts';
import {
  buildCsvDocument,
  computeProRatedUpgradePaisa,
  createBranchForTenant,
  createSupportTicketForTenant,
  findActiveTenantMemberByEmail,
  getBranchCapForPlan,
  getLatestPaymentSlipForInvoice,
  getTenantBrandingAndChecklist,
  inviteTenantMember,
  listBranchesForTenant,
  listPaymentSlipsForAccount,
  listSupportTicketsForTenant,
  listTenantMembers,
  revokeTenantMember,
  savePaymentSlipToStore,
  saveTenantBranding,
  saveTenantChecklist,
  updateBranchForTenant,
  validatePaymentSlipUpload,
  validateReceiptLogoDataUrl,
} from '../services/owner-hub.ts';

export interface ZillBillPosBridge {
  provisionLiveTenant: (
    input: ProvisionPosTenantInput & {
      monthlyMrrPkr: number;
      status?: 'ACTIVE' | 'SUSPENDED';
    }
  ) => Promise<void>;
  syncTenantStatus: (slug: string, status: 'ACTIVE' | 'SUSPENDED') => Promise<void>;
  issuePosSessionForTenant: (
    req: Request,
    res: Response,
    params: {
      slug: string;
      role: UserRole;
      name: string;
      staffId?: string;
      assignedBranchIds?: string[];
      surface?: string;
      email?: string;
      authMode: 'OIDC' | 'PIN';
    }
  ) => Promise<{ sessionToken: string; deviceSessionId?: string }>;
  authenticateStaffPinForTenant?: (
    req: Request,
    res: Response,
    params: {
      slug: string;
      pin: string;
      surface: 'pos' | 'kitchen' | 'waiter' | 'pay';
      bootstrapPinHash?: string;
      branchName: string;
    }
  ) => Promise<
    | {
        ok: true;
        staffId: string;
        name: string;
        role: UserRole;
        assignedBranchIds: string[];
        sessionToken: string;
        deviceSessionId?: string;
      }
    | {
        ok: false;
        status: number;
        error: string;
        message: string;
        remainingAttempts?: number;
      }
  >;
  syncTenantPlanModules?: (slug: string, plan: PlanId, sendqonAddon: boolean) => Promise<void>;
  syncTenantReceiptBranding?: (
    slug: string,
    branding: {
      businessName?: string;
      logoDataUrl?: string;
      address?: string;
      phone?: string;
      ntn?: string;
      strn?: string;
      province?: string;
      thermalHeader?: string;
      thermalFooter?: string;
      updatedAt?: string;
    }
  ) => Promise<void>;
  getTenantLiveOverview?: (slug: string) => Promise<{
    ordersCount: number;
    todaySalesPaisa: number;
    openShiftNumber: number | null;
    staffCount: number;
    activeDevicesCount: number;
    edgeBridgeStatus: 'ONLINE' | 'LOCAL_QUEUE';
    pendingFiscalCount: number;
    branchSalesBreakdown: Array<{ branchName: string; ordersCount: number; salesPaisa: number }>;
  }>;
  getTenantExportData?: (
    slug: string,
    dataset: 'orders' | 'shifts' | 'ledger' | 'inventory' | 'payroll'
  ) => Promise<{
    headers: string[];
    rows: unknown[][];
    records: unknown[];
  }>;
  listTenantStaffAndDevices?: (slug: string) => Promise<{
    staff: Array<{
      id: string;
      name: string;
      role: string;
      branch: string;
      status: string;
      pinAttempts: number;
      lockedUntil?: string | null;
      assignedBranchIds?: string[];
    }>;
    devices: Array<{
      id: string;
      deviceLabel: string;
      surface: string;
      staffId: string;
      staffName: string;
      role: string;
      ip: string;
      geoCity?: string | null;
      lastSeenAt: string;
      revokedAt?: string | null;
      active: boolean;
    }>;
  }>;
  saveTenantStaffMember?: (
    slug: string,
    actorName: string,
    payload: {
      id?: string;
      name: string;
      role: UserRole;
      branch: string;
      pin?: string;
      assignedBranchIds?: string[];
    }
  ) => Promise<{ ok: true; staffId: string } | { ok: false; status: number; error: string; message: string }>;
  runTenantStaffAction?: (
    slug: string,
    actorName: string,
    staffId: string,
    action: 'status' | 'unlock-pin' | 'reset-pin',
    payload: { status?: 'ACTIVE' | 'DISABLED'; newPin?: string }
  ) => Promise<{ ok: true; revokedSessions?: number } | { ok: false; status: number; error: string; message: string }>;
  revokeTenantDeviceSession?: (
    slug: string,
    actorName: string,
    sessionIdOrAll: string
  ) => Promise<{ ok: true; revokedCount: number }>;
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
  '/solutions/dine-in',
  '/solutions/quick-service',
  '/solutions/cafes-bakeries',
  '/solutions/cloud-kitchens',
  '/solutions/multi-branch',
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

// Signing secret kept exclusively in server memory / env
const SESSION_SECRET =
  process.env.ZILLBILL_SESSION_SECRET ||
  process.env.REKTRS_SESSION_SECRET ||
  crypto.randomBytes(32).toString('hex');

const DEFAULT_MASTER_ADMIN_EMAILS = [
  'admin@zillbill.com',
  'admin@rektrs.com',
  'asadahmad.gemini@gmail.com',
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
  exp: number;
}

function signCookiePayload(payload: object): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyCookiePayload<T>(raw?: string): T | null {
  if (!raw || !raw.includes('.')) return null;
  const [body, sig] = raw.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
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
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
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
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const candidate = base || `restaurant-${crypto.randomBytes(2).toString('hex')}`;
  if (RESERVED_SLUGS.has(candidate)) {
    return `${candidate}-${crypto.randomBytes(2).toString('hex')}`;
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
  const base = prod ? `https://${slug}.zillbill.com` : `/t/${slug}`;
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

  constructor() {
    this.seedInitialData();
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
    if (!data || !Array.isArray(data.bundles) || data.bundles.length === 0) return;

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
    const defaults: Array<{
      id: string;
      email: string;
      name: string;
      password: string;
      master_admin: boolean;
    }> = [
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
        password: 'Owner@1234',
        master_admin: false,
      },
    ];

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
      monthly_paisa: bundle.subscription.monthly_paisa,
      subscription_status: bundle.subscription.status,
      trial_ends_at: bundle.subscription.trial_ends_at,
      current_period_end: bundle.subscription.current_period_end,
      latest_invoice_id: latestInvoice?.id,
      invoice_status: latestInvoice?.status,
      invoice_amount_paisa: latestInvoice?.amount_paisa,
      created_at: bundle.account.created_at,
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

  computeStats(): AdminStats {
    const bundles = Array.from(this.bundlesBySlug.values());
    const invoices = this.toAdminInvoices();
    let trial = 0;
    let active = 0;
    let expired = 0;
    let suspended = 0;
    let expectedMonthly = 0;

    for (const b of bundles) {
      if (b.subscription.status === 'trial') trial += 1;
      if (b.subscription.status === 'active') active += 1;
      if (b.subscription.status === 'expired') expired += 1;
      if (b.subscription.status === 'suspended' || b.tenant.status === 'suspended') suspended += 1;
      if (b.subscription.status === 'active' || b.subscription.status === 'trial') {
        expectedMonthly += b.subscription.monthly_paisa;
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
    };
  }

  buildDashboardForUser(user: SessionTokenPayload, req: Request, existed?: boolean): DashboardResponse {
    const slug = this.slugByEmail.get(user.email.toLowerCase());
    const base: DashboardResponse = {
      authenticated: true,
      user: {
        email: user.email,
        name: user.name,
        master_admin: user.master_admin,
      },
      onboarded: false,
    };
    if (!slug) return base;
    const bundle = this.bundlesBySlug.get(slug);
    if (!bundle) return base;
    const plan = getPlan(bundle.subscription.plan_id) || PLANS[1];
    const latestInvoice = bundle.invoices[bundle.invoices.length - 1];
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
      plan,
      trial_days_left: computeTrialDaysLeft(bundle.subscription),
      tenant_url: prod
        ? `https://${bundle.tenant.slug}.zillbill.com`
        : `${req.protocol}://${req.get('host')}/t/${bundle.tenant.slug}`,
      surfaces: buildSurfaces(bundle.tenant.slug, req),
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

  async function ensureControlPlaneHydrated(): Promise<void> {
    if (!hydratedPromise) {
      hydratedPromise = (async () => {
        const persisted = await loadZillBillControlState<SerializedControlPlaneState>();
        if (persisted) {
          store.importSnapshot(persisted);
        } else {
          await saveZillBillControlState(store.exportSnapshot());
        }
        for (const bundle of store.bundlesBySlug.values()) {
          await ensureLiveTenantSynced(bundle);
        }
      })();
    }
    await hydratedPromise;
  }

  function persistControlState(): void {
    void saveZillBillControlState(store.exportSnapshot());
  }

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

  const hydrateMiddleware = (_req: Request, _res: Response, next: NextFunction) => {
    void ensureControlPlaneHydrated()
      .then(() => next())
      .catch(() => next());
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
    const origin = req.headers.origin;
    if (origin) {
      try {
        const parsed = new URL(origin);
        const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().toLowerCase();
        const originHost = parsed.host.toLowerCase();
        const isAllowedZillBill =
          originHost === 'zillbill.com' || originHost.endsWith('.zillbill.com');
        if (originHost !== host && !isAllowedZillBill) {
          res.status(403).json({ error: 'Cross-origin request blocked.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid Origin header.' });
        return;
      }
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
    const sessionPayload: SessionTokenPayload = {
      email: user.email,
      name: user.name,
      master_admin: Boolean(user.master_admin || isMasterAdminEmail(user.email)),
      exp: Date.now() + 8 * 60 * 60 * 1000, // 8-hour TTL
    };
    setZillBillCookie(req, res, 'zillbill_session', signCookiePayload(sessionPayload), 8 * 60 * 60);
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
      master_admin: isMasterAdminEmail(email),
      created_at: new Date().toISOString(),
    };
    store.usersByEmail.set(email, user);
    persistControlState();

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
    const b = (req.body || {}) as { email?: string; password?: string };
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
    res.json({
      authenticated: true,
      user: {
        email: session.email,
        name: session.name,
        master_admin: session.master_admin,
      },
    });
  });

  router.post('/api/v1/auth/logout', (req: Request, res: Response) => {
    clearZillBillCookie(req, res, 'zillbill_session');
    clearZillBillCookie(req, res, 'zillbill_staff');
    clearZillBillCookie(req, res, 'rektrs_session');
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
  async function resolveOwnerPortalAccess(session: SessionTokenPayload): Promise<{
    bundle: TenantBundle;
    portalRole: 'OWNER' | 'SUB_OWNER' | 'ACCOUNTANT';
  } | null> {
    const ownedSlug = store.slugByEmail.get(session.email.toLowerCase());
    if (ownedSlug) {
      const ownedBundle = store.bundlesBySlug.get(ownedSlug);
      if (ownedBundle) {
        return { bundle: ownedBundle, portalRole: 'OWNER' };
      }
    }
    const member = await findActiveTenantMemberByEmail(session.email);
    if (member) {
      const memberBundle = store.bundlesBySlug.get(member.tenant_slug);
      if (memberBundle) {
        return { bundle: memberBundle, portalRole: member.role };
      }
    }
    return null;
  }

  router.get('/api/v1/dashboard', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.json(store.buildDashboardForUser(session, req));
      return;
    }
    const { bundle, portalRole } = access;
    const plan = getPlan(bundle.subscription.plan_id) || PLANS[1];
    const latestInvoice = bundle.invoices[bundle.invoices.length - 1];
    const prod = isProductionZillBillHost(req);
    const [meta, branches, slips, liveSummary] = await Promise.all([
      getTenantBrandingAndChecklist(bundle.tenant.slug),
      listBranchesForTenant({
        accountId: bundle.account.id,
        tenantSlug: bundle.tenant.slug,
        primaryBranchName: bundle.tenant.branch_name,
        primaryTablesCount: bundle.tenant.tables_count,
      }),
      listPaymentSlipsForAccount(bundle.account.id),
      posBridge?.getTenantLiveOverview
        ? posBridge.getTenantLiveOverview(bundle.tenant.slug).catch(() => null)
        : Promise.resolve(null),
    ]);

    const autoChecklist = {
      menu_verified: Boolean(meta.checklist.menu_verified || (bundle.tenant.menu_items?.length || 0) >= 2),
      staff_pin_tested: Boolean(meta.checklist.staff_pin_tested || (liveSummary?.activeDevicesCount || 0) > 0),
      pos_order_placed: Boolean(meta.checklist.pos_order_placed || (liveSummary?.ordersCount || 0) > 0),
      receipt_branding_saved: Boolean(
        meta.checklist.receipt_branding_saved ||
          Boolean(meta.branding.thermal_header || meta.branding.ntn || meta.branding.address)
      ),
      payment_slip_submitted: Boolean(
        meta.checklist.payment_slip_submitted ||
          slips.length > 0 ||
          bundle.invoices.some((i) => i.status === 'paid')
      ),
      updated_at: meta.checklist.updated_at,
    };

    res.json({
      authenticated: true,
      user: {
        email: session.email,
        name: session.name,
        master_admin: session.master_admin,
      },
      onboarded: true,
      portal_role: portalRole,
      account: bundle.account,
      tenant: bundle.tenant,
      subscription: bundle.subscription,
      invoice: latestInvoice,
      invoices_count: bundle.invoices.length,
      plan,
      trial_days_left: computeTrialDaysLeft(bundle.subscription),
      tenant_url: prod
        ? `https://${bundle.tenant.slug}.zillbill.com`
        : `${req.protocol}://${req.get('host')}/t/${bundle.tenant.slug}`,
      surfaces: buildSurfaces(bundle.tenant.slug, req),
      vault_status: getVaultHealthStatus(),
      branding: meta.branding,
      checklist: autoChecklist,
      province: meta.province,
      branches_count: branches.length,
      branch_cap: getBranchCapForPlan(bundle.subscription.plan_id),
      latest_slip: latestInvoice
        ? slips.find((s) => s.invoice_id === latestInvoice.id) || null
        : null,
      live_summary: liveSummary,
    });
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

    let slug = slugifyRestaurant(restaurantName);
    if (store.bundlesBySlug.has(slug)) {
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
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
    await ensureLiveTenantSynced(bundle, staffPin);
    persistControlState();
    res.status(201).json(store.buildDashboardForUser(session, req, false));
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
    const isDemoTenant = slug === 'rektrs';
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

    // P0 Security Fix: Strictly reject /owner escalation via Staff PIN pad.
    // /owner MUST ONLY unlock via authenticated Owner/Manager account session (/api/v1/tenant/:slug/enter-owner).
    if (surface === 'owner') {
      res.status(403).json({
        error: 'OWNER_LOGIN_REQUIRED',
        message: 'Owner Console cannot be unlocked with a Staff PIN. Sign in with your Owner/Manager account.',
      });
      return;
    }

    const validSurfaces = new Set(['pos', 'kitchen', 'waiter', 'pay']);
    if (!validSurfaces.has(surface)) {
      res.status(400).json({
        error: 'INVALID_SURFACE',
        message: 'Unsupported staff surface. Allowed surfaces: pos, kitchen, waiter, pay.',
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
    if (!/^\d{4,6}$/.test(pin)) {
      res.status(400).json({ error: 'INVALID_PIN_FORMAT', message: 'Enter a valid 4 to 6 digit numeric staff PIN.' });
      return;
    }

    await ensureLiveTenantSynced(bundle);

    if (posBridge?.authenticateStaffPinForTenant) {
      const result = await posBridge.authenticateStaffPinForTenant(req, res, {
        slug: bundle.tenant.slug,
        pin,
        surface: surface as 'pos' | 'kitchen' | 'waiter' | 'pay',
        bootstrapPinHash: bundle.tenant.staff_pin_set ? (bundle.staffPinHash ?? undefined) : undefined,
        branchName: bundle.tenant.branch_name,
      });
      if (!result.ok) {
        res.status(result.status).json({
          error: result.error,
          message: result.message,
          ...(typeof result.remainingAttempts === 'number' ? { remainingAttempts: result.remainingAttempts } : {}),
        });
        return;
      }

      const token = signCookiePayload({
        slug: bundle.tenant.slug,
        staffId: result.staffId,
        role: result.role,
        exp: Date.now() + 12 * 60 * 60 * 1000,
      });
      setZillBillCookie(req, res, 'zillbill_staff', token, 12 * 60 * 60);

      res.json({
        authenticated: true,
        slug: bundle.tenant.slug,
        staffId: result.staffId,
        name: result.name,
        role: result.role,
        assignedBranchIds: result.assignedBranchIds,
        deviceSessionId: result.deviceSessionId,
        sessionToken: result.sessionToken,
      });
      return;
    }

    // Fallback when running standalone gateway tests without POS bridge attached
    if (!bundle.tenant.staff_pin_set || !bundle.staffPinHash) {
      res.status(403).json({ error: 'Staff PIN has not been set for this restaurant yet.' });
      return;
    }
    if (!verifySecretScrypt(pin, bundle.staffPinHash)) {
      res.status(401).json({ error: 'INVALID_PIN', message: 'Incorrect staff PIN.' });
      return;
    }

    const token = signCookiePayload({ slug: bundle.tenant.slug, exp: Date.now() + 12 * 60 * 60 * 1000 });
    setZillBillCookie(req, res, 'zillbill_staff', token, 12 * 60 * 60);

    const roleMap: Record<string, UserRole> = {
      pos: 'CASHIER',
      kitchen: 'KITCHEN',
      waiter: 'WAITER',
      pay: 'CASHIER',
    };
    const role: UserRole = roleMap[surface] || 'CASHIER';

    let sessionToken = '';
    if (posBridge) {
      const issued = await posBridge.issuePosSessionForTenant(req, res, {
        slug: bundle.tenant.slug,
        role,
        name: `${bundle.tenant.branch_name} ${role}`,
        surface,
        authMode: 'PIN',
      });
      sessionToken = issued.sessionToken;
    }

    res.json({
      authenticated: true,
      slug: bundle.tenant.slug,
      role,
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
  // 8. Super Admin Control Plane (Master Admin Only)
  // --------------------------------------------------------------------------
  const requireMasterAdmin = (req: Request, res: Response, next: NextFunction) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    if (!session.master_admin) {
      res.status(403).json({ error: 'master admin only' });
      return;
    }
    next();
  };

  router.get('/api/v1/admin/stats', requireMasterAdmin, (_req, res) => {
    res.json(store.computeStats());
  });

  router.get('/api/v1/admin/tenants', requireMasterAdmin, (_req, res) => {
    const tenants = Array.from(store.bundlesBySlug.values())
      .map((b) => store.toAdminTenantView(b))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    res.json({ tenants, count: tenants.length });
  });

  router.get('/api/v1/admin/tenants/:slug', requireMasterAdmin, (req, res) => {
    const bundle = store.bundlesBySlug.get(String(req.params.slug || '').toLowerCase());
    if (!bundle) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }
    res.json({ tenant: store.toAdminTenantView(bundle) });
  });

  router.post('/api/v1/admin/tenants/provision', requireMasterAdmin, async (req, res) => {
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
    await ensureLiveTenantSynced(bundle, staffPin);
    persistControlState();
    res.status(201).json({ tenant: store.toAdminTenantView(bundle) });
  });

  router.post('/api/v1/admin/tenants/:slug/suspend', requireMasterAdmin, async (req, res) => {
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
    persistControlState();
    res.json({ tenant: store.toAdminTenantView(bundle) });
  });

  router.post('/api/v1/admin/tenants/:slug/activate', requireMasterAdmin, async (req, res) => {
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
    persistControlState();
    res.json({ tenant: store.toAdminTenantView(bundle) });
  });

  router.post('/api/v1/admin/tenants/:slug/extend-trial', requireMasterAdmin, async (req, res) => {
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
    persistControlState();
    res.json({ tenant: store.toAdminTenantView(bundle) });
  });

  router.get('/api/v1/admin/invoices', requireMasterAdmin, (_req, res) => {
    const invoices = store.toAdminInvoices();
    res.json({ invoices, count: invoices.length });
  });

  router.post('/api/v1/admin/invoices/:id/mark-paid', requireMasterAdmin, async (req, res) => {
    const updated = store.markInvoicePaid(String(req.params.id || ''));
    if (!updated) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (posBridge) {
      await posBridge.syncTenantStatus(updated.slug, 'ACTIVE');
    }
    persistControlState();
    res.json({ invoice: updated });
  });

  router.get('/api/v1/admin/demo-requests', requireMasterAdmin, (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100) || 100));
    const list = store.demoRequests.slice(0, limit);
    res.json({ demo_requests: list, count: list.length });
  });

  router.post('/api/v1/admin/demo-requests/:id/status', requireMasterAdmin, (req, res) => {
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
    persistControlState();
    res.json({ demo_request: item });
  });

  router.get('/api/v1/admin/reminders', requireMasterAdmin, (_req, res) => {
    res.json({ reminders: store.reminders, count: store.reminders.length });
  });

  router.get('/api/v1/admin/overview', requireMasterAdmin, (_req, res) => {
    const bundles = Array.from(store.bundlesBySlug.values());
    res.json({
      accounts: bundles.map((b) => b.account),
      subscriptions: bundles.map((b) => b.subscription),
      tenants: bundles.map((b) => b.tenant),
      invoices: store.toAdminInvoices(),
      demo_requests_count: store.demoRequests.length,
      reminders_count: store.reminders.length,
    });
  });

  router.post('/api/v1/admin/billing/run', requireMasterAdmin, async (_req, res) => {
    const result = store.runBillingCycle();
    if (posBridge) {
      for (const bundle of store.bundlesBySlug.values()) {
        if (bundle.tenant.status === 'suspended' || bundle.subscription.status === 'expired') {
          await posBridge.syncTenantStatus(bundle.tenant.slug, 'SUSPENDED');
        }
      }
    }
    persistControlState();
    res.json(result);
  });

  // --------------------------------------------------------------------------
  // 10. Phase 2 — Customer / Owner Dashboard Hub APIs
  // --------------------------------------------------------------------------

  // Full Invoice History Ledger (Owner, Sub-Owner, Accountant, or Master Admin)
  router.get('/api/v1/invoices', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found for this account.' });
      return;
    }
    const { bundle, portalRole } = access;
    const slips = await listPaymentSlipsForAccount(bundle.account.id);
    const meta = await getTenantBrandingAndChecklist(bundle.tenant.slug);
    const invoices = [...bundle.invoices]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .map((inv) => ({
        ...inv,
        restaurant_name: bundle.account.restaurant_name,
        owner_email: bundle.account.email,
        slug: bundle.tenant.slug,
        plan_name: (getPlan(bundle.subscription.plan_id) || PLANS[1]).name,
        ntn: meta.branding.ntn || '',
        strn: meta.branding.strn || '',
        latest_slip: slips.find((s) => s.invoice_id === inv.id) || null,
      }));
    res.json({
      invoices,
      portal_role: portalRole,
      bank_instructions: {
        bank_name: 'Meezan Bank (Pakistan)',
        account_title: 'Zill Bill / Rektrs Technologies (Pvt) Ltd',
        iban: 'PK42MEZN0002810104928172',
        raast_id: '0300-8449912',
        support_whatsapp: '+923008449912',
      },
    });
  });

  // Upload IBFT / Raast Payment Slip (<= 2 MB stored in PostgreSQL zb_payment_slips)
  router.post('/api/v1/invoices/:id/submit-slip', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found for this account.' });
      return;
    }
    if (access.portalRole === 'ACCOUNTANT') {
      res.status(403).json({
        error: 'ACCOUNTANT_READ_ONLY',
        message: 'Accountant role has read-only access and cannot submit payment slips.',
      });
      return;
    }
    const { bundle } = access;
    const invoice = bundle.invoices.find((i) => i.id === req.params.id);
    if (!invoice) {
      res.status(404).json({ error: 'Invoice not found for your restaurant workspace.' });
      return;
    }
    if (invoice.status === 'void') {
      res.status(409).json({ error: 'Cannot attach a payment slip to a void invoice.' });
      return;
    }

    const body = (req.body || {}) as {
      file_name?: string;
      mime_type?: string;
      data_base64?: string;
      submitted_amount_paisa?: number;
      payment_method?: string;
      bank_reference?: string;
    };

    const validated = validatePaymentSlipUpload({
      fileName: String(body.file_name || 'payment-slip'),
      mimeType: String(body.mime_type || ''),
      dataBase64: String(body.data_base64 || ''),
    });
    if (!validated.ok) {
      res.status(validated.status).json({ error: validated.error, message: validated.message });
      return;
    }

    const methodRaw = String(body.payment_method || 'IBFT').toUpperCase();
    const paymentMethod: 'IBFT' | 'RAAST' | 'BANK_DEPOSIT' =
      methodRaw === 'RAAST' || methodRaw === 'BANK_DEPOSIT' ? methodRaw : 'IBFT';
    const submittedAmountPaisa =
      typeof body.submitted_amount_paisa === 'number' && Number.isFinite(body.submitted_amount_paisa) && body.submitted_amount_paisa > 0
        ? Math.round(body.submitted_amount_paisa)
        : invoice.amount_paisa;
    const idemHeader = String(req.headers['idempotency-key'] || '').trim() || undefined;

    const saved = await savePaymentSlipToStore({
      invoiceId: invoice.id,
      accountId: bundle.account.id,
      tenantSlug: bundle.tenant.slug,
      fileName: validated.fileName,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      dataBase64: validated.cleanBase64,
      submittedAmountPaisa,
      paymentMethod,
      bankReference: String(body.bank_reference || ''),
      idempotencyKey: idemHeader,
    });

    await saveTenantChecklist(bundle.tenant.slug, { payment_slip_submitted: true });

    res.status(saved.idempotentReplay ? 200 : 201).json({
      slip: saved.slip,
      idempotent_replay: saved.idempotentReplay,
    });
  });

  // Download Payment Slip (Strictly Owner, Sub-Owner, Accountant of that tenant, or Master Admin)
  router.get('/api/v1/invoices/:id/slip', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const slip = await getLatestPaymentSlipForInvoice(req.params.id);
    if (!slip) {
      res.status(404).json({ error: 'No payment slip attached to this invoice.' });
      return;
    }

    if (!session.master_admin) {
      const access = await resolveOwnerPortalAccess(session);
      if (!access || access.bundle.account.id !== slip.account_id) {
        res.status(403).json({
          error: 'SLIP_ACCESS_FORBIDDEN',
          message: 'You are not authorized to access payment slips belonging to another restaurant.',
        });
        return;
      }
    }

    if (String(req.query.format || '') === 'raw') {
      const buf = Buffer.from(slip.data_base64, 'base64');
      res.setHeader('Content-Type', slip.mime_type);
      res.setHeader('Content-Disposition', `inline; filename="${slip.file_name}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
      return;
    }

    res.json({
      slip: {
        id: slip.id,
        invoice_id: slip.invoice_id,
        file_name: slip.file_name,
        mime_type: slip.mime_type,
        size_bytes: slip.size_bytes,
        submitted_amount_paisa: slip.submitted_amount_paisa,
        payment_method: slip.payment_method,
        bank_reference: slip.bank_reference,
        status: slip.status,
        reviewer_note: slip.reviewer_note,
        reviewed_by: slip.reviewed_by,
        reviewed_at: slip.reviewed_at,
        created_at: slip.created_at,
        data_url: `data:${slip.mime_type};base64,${slip.data_base64}`,
      },
    });
  });

  // Self-Serve Plan Upgrade (Starter -> Growth -> Pro + Sendqon flag) with Pro-Rated Integer Paisa Preview
  const upgradeIdempotencyCache = new Map<string, Record<string, unknown>>();
  router.post('/api/v1/subscription/upgrade', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole === 'ACCOUNTANT') {
      res.status(403).json({ error: 'ACCOUNTANT_READ_ONLY', message: 'Accountants cannot change subscription plans.' });
      return;
    }

    const body = (req.body || {}) as {
      plan_id?: string;
      sendqon_addon?: boolean;
      preview_only?: boolean;
    };
    const targetPlan = getPlan(String(body.plan_id || access.bundle.subscription.plan_id));
    if (!targetPlan) {
      res.status(400).json({ error: 'Select a valid plan: starter, growth, or pro.' });
      return;
    }

    const { bundle } = access;
    const currentPlan = getPlan(bundle.subscription.plan_id) || PLANS[1];
    const orderRank: Record<PlanId, number> = { starter: 1, growth: 2, pro: 3 };
    if (orderRank[targetPlan.id] < orderRank[currentPlan.id]) {
      res.status(400).json({
        error: 'DOWNGRADE_VIA_SUPPORT',
        message: 'Self-serve plan changes support upgrades and Sendqon add-ons. Contact Zill Bill support to downgrade.',
      });
      return;
    }

    const nextSendqon =
      typeof body.sendqon_addon === 'boolean' ? body.sendqon_addon : bundle.subscription.sendqon_addon;

    const preview = computeProRatedUpgradePaisa({
      currentMonthlyPaisa: bundle.subscription.monthly_paisa,
      targetMonthlyPaisa: targetPlan.monthly_paisa,
      currentPeriodEndIso: bundle.subscription.current_period_end,
      subscriptionStatus: bundle.subscription.status,
    });

    if (body.preview_only) {
      res.json({
        preview_only: true,
        current_plan: currentPlan,
        target_plan: targetPlan,
        sendqon_addon: nextSendqon,
        ...preview,
        branch_cap: getBranchCapForPlan(targetPlan.id),
      });
      return;
    }

    const idemKey = String(req.headers['idempotency-key'] || '').trim();
    if (idemKey && upgradeIdempotencyCache.has(`${bundle.tenant.slug}:${idemKey}`)) {
      res.json(upgradeIdempotencyCache.get(`${bundle.tenant.slug}:${idemKey}`));
      return;
    }

    const nowIso = new Date().toISOString();
    bundle.subscription.plan_id = targetPlan.id;
    bundle.subscription.monthly_paisa = targetPlan.monthly_paisa;
    bundle.subscription.sendqon_addon = nextSendqon;

    let upgradeInvoice: InvoiceRecord | null = null;
    if (preview.proratedDuePaisa > 0) {
      if (bundle.subscription.status === 'trial') {
        const latestInitial = [...bundle.invoices].reverse().find((i) => i.status === 'unpaid' && i.kind === 'initial');
        if (latestInitial) {
          latestInitial.amount_paisa = targetPlan.monthly_paisa;
          upgradeInvoice = latestInitial;
        }
      }
      if (!upgradeInvoice) {
        upgradeInvoice = {
          id: `inv_upg_${crypto.randomBytes(4).toString('hex')}`,
          amount_paisa: preview.proratedDuePaisa,
          status: 'unpaid',
          kind: 'renewal',
          period_start: nowIso,
          period_end: bundle.subscription.current_period_end,
          created_at: nowIso,
        };
        bundle.invoices.push(upgradeInvoice);
      }
    }

    if (posBridge?.syncTenantPlanModules) {
      await posBridge.syncTenantPlanModules(bundle.tenant.slug, targetPlan.id, nextSendqon);
    }
    persistControlState();

    const payload = {
      upgraded: true,
      subscription: bundle.subscription,
      plan: targetPlan,
      invoice: upgradeInvoice,
      ...preview,
      branch_cap: getBranchCapForPlan(targetPlan.id),
    };
    if (idemKey) {
      upgradeIdempotencyCache.set(`${bundle.tenant.slug}:${idemKey}`, payload);
    }
    res.json(payload);
  });

  // Multi-Branch Manager (Enforcing Plan-Tier Caps)
  router.get('/api/v1/branches', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    const { bundle } = access;
    const [branches, liveOverview] = await Promise.all([
      listBranchesForTenant({
        accountId: bundle.account.id,
        tenantSlug: bundle.tenant.slug,
        primaryBranchName: bundle.tenant.branch_name,
        primaryTablesCount: bundle.tenant.tables_count,
      }),
      posBridge?.getTenantLiveOverview
        ? posBridge.getTenantLiveOverview(bundle.tenant.slug).catch(() => null)
        : Promise.resolve(null),
    ]);
    const cap = getBranchCapForPlan(bundle.subscription.plan_id);
    res.json({
      branches,
      branch_cap: cap,
      plan_id: bundle.subscription.plan_id,
      consolidated_sales: {
        total_orders: liveOverview?.ordersCount ?? 0,
        total_sales_paisa: liveOverview?.todaySalesPaisa ?? 0,
        per_branch: liveOverview?.branchSalesBreakdown ?? [],
      },
    });
  });

  router.post('/api/v1/branches', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole === 'ACCOUNTANT') {
      res.status(403).json({ error: 'ACCOUNTANT_READ_ONLY', message: 'Accountants cannot create branches.' });
      return;
    }
    const { bundle } = access;
    const existing = await listBranchesForTenant({
      accountId: bundle.account.id,
      tenantSlug: bundle.tenant.slug,
      primaryBranchName: bundle.tenant.branch_name,
      primaryTablesCount: bundle.tenant.tables_count,
    });
    const cap = getBranchCapForPlan(bundle.subscription.plan_id);
    if (existing.length >= cap) {
      res.status(403).json({
        error: 'BRANCH_LIMIT_REACHED',
        message: `Your ${bundle.subscription.plan_id.toUpperCase()} plan supports up to ${cap} branch${cap === 1 ? '' : 'es'}. Upgrade to Pro (up to 3 branches) or contact support for enterprise overrides.`,
        branch_cap: cap,
      });
      return;
    }
    const body = (req.body || {}) as {
      name?: string;
      code?: string;
      city?: string;
      address?: string;
      phone?: string;
      tables_count?: number;
    };
    if (!body.name || body.name.trim().length < 2) {
      res.status(400).json({ error: 'Branch name must be at least 2 characters.' });
      return;
    }
    const created = await createBranchForTenant({
      accountId: bundle.account.id,
      tenantSlug: bundle.tenant.slug,
      name: body.name,
      code: body.code,
      city: body.city,
      address: body.address,
      phone: body.phone,
      tablesCount: body.tables_count,
    });
    res.status(201).json({ branch: created, branch_cap: cap });
  });

  router.patch('/api/v1/branches/:id', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole === 'ACCOUNTANT') {
      res.status(403).json({ error: 'ACCOUNTANT_READ_ONLY', message: 'Accountants cannot edit branches.' });
      return;
    }
    const body = (req.body || {}) as {
      name?: string;
      code?: string;
      city?: string;
      address?: string;
      phone?: string;
      tables_count?: number;
      status?: 'ACTIVE' | 'INACTIVE';
    };
    const updated = await updateBranchForTenant(access.bundle.tenant.slug, req.params.id, body);
    if (!updated) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    if (updated.is_primary && body.name) {
      access.bundle.tenant.branch_name = updated.name;
      if (typeof body.tables_count === 'number') {
        access.bundle.tenant.tables_count = updated.tables_count;
      }
      persistControlState();
    }
    res.json({ branch: updated });
  });

  // Business Profile & Receipt Branding (Synced live to POS thermal receipts)
  router.post('/api/v1/tenant/branding', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole === 'ACCOUNTANT') {
      res.status(403).json({ error: 'ACCOUNTANT_READ_ONLY', message: 'Accountants cannot modify receipt branding.' });
      return;
    }
    const body = (req.body || {}) as {
      business_name?: string;
      logo_data_url?: string;
      address?: string;
      phone?: string;
      ntn?: string;
      strn?: string;
      province?: string;
      thermal_header?: string;
      thermal_footer?: string;
    };

    if (body.logo_data_url !== undefined) {
      const logoCheck = validateReceiptLogoDataUrl(body.logo_data_url);
      if (!logoCheck.ok) {
        res.status(logoCheck.status).json({ error: logoCheck.error, message: logoCheck.message });
        return;
      }
      body.logo_data_url = logoCheck.value;
    }

    const saved = await saveTenantBranding(
      access.bundle.tenant.slug,
      {
        business_name: body.business_name !== undefined ? String(body.business_name).trim().slice(0, 100) : undefined,
        logo_data_url: body.logo_data_url,
        address: body.address !== undefined ? String(body.address).trim().slice(0, 220) : undefined,
        phone: body.phone !== undefined ? String(body.phone).trim().slice(0, 40) : undefined,
        ntn: body.ntn !== undefined ? String(body.ntn).trim().slice(0, 40) : undefined,
        strn: body.strn !== undefined ? String(body.strn).trim().slice(0, 40) : undefined,
        province: body.province !== undefined ? String(body.province).trim().slice(0, 40) : undefined,
        thermal_header: body.thermal_header !== undefined ? String(body.thermal_header).trim().slice(0, 180) : undefined,
        thermal_footer: body.thermal_footer !== undefined ? String(body.thermal_footer).trim().slice(0, 220) : undefined,
      },
      body.province
    );

    await saveTenantChecklist(access.bundle.tenant.slug, { receipt_branding_saved: true });

    if (posBridge?.syncTenantReceiptBranding) {
      await posBridge.syncTenantReceiptBranding(access.bundle.tenant.slug, {
        businessName: saved.branding.business_name || access.bundle.account.restaurant_name,
        logoDataUrl: saved.branding.logo_data_url,
        address: saved.branding.address,
        phone: saved.branding.phone,
        ntn: saved.branding.ntn,
        strn: saved.branding.strn,
        province: saved.province,
        thermalHeader: saved.branding.thermal_header,
        thermalFooter: saved.branding.thermal_footer,
        updatedAt: saved.branding.updated_at,
      });
    }

    res.json({ branding: saved.branding, province: saved.province });
  });

  // Trial Activation Checklist Update
  router.post('/api/v1/tenant/checklist', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const updated = await saveTenantChecklist(access.bundle.tenant.slug, {
      ...(typeof b.menu_verified === 'boolean' ? { menu_verified: b.menu_verified } : {}),
      ...(typeof b.staff_pin_tested === 'boolean' ? { staff_pin_tested: b.staff_pin_tested } : {}),
      ...(typeof b.pos_order_placed === 'boolean' ? { pos_order_placed: b.pos_order_placed } : {}),
      ...(typeof b.receipt_branding_saved === 'boolean' ? { receipt_branding_saved: b.receipt_branding_saved } : {}),
      ...(typeof b.payment_slip_submitted === 'boolean' ? { payment_slip_submitted: b.payment_slip_submitted } : {}),
    });
    res.json({ checklist: updated });
  });

  // Portal Members (SUB_OWNER & Read-Only ACCOUNTANT Management)
  router.get('/api/v1/tenant/members', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    const members = await listTenantMembers(access.bundle.tenant.slug);
    res.json({ members, portal_role: access.portalRole });
  });

  router.post('/api/v1/tenant/members', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole !== 'OWNER' && access.portalRole !== 'SUB_OWNER') {
      res.status(403).json({ error: 'OWNER_REQUIRED', message: 'Only Owners can invite Accountant or Sub-Owner members.' });
      return;
    }
    const body = (req.body || {}) as { email?: string; name?: string; role?: string };
    const email = String(body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (email === access.bundle.account.email.toLowerCase()) {
      res.status(400).json({ error: 'This email is already the primary workspace owner.' });
      return;
    }
    const role: 'SUB_OWNER' | 'ACCOUNTANT' =
      String(body.role || '').toUpperCase() === 'SUB_OWNER' ? 'SUB_OWNER' : 'ACCOUNTANT';
    const member = await inviteTenantMember({
      accountId: access.bundle.account.id,
      tenantSlug: access.bundle.tenant.slug,
      email,
      name: String(body.name || email.split('@')[0]),
      role,
      invitedBy: session.email,
    });
    res.status(201).json({ member });
  });

  router.delete('/api/v1/tenant/members/:id', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole !== 'OWNER' && access.portalRole !== 'SUB_OWNER') {
      res.status(403).json({ error: 'OWNER_REQUIRED', message: 'Only Owners can revoke portal members.' });
      return;
    }
    const revoked = await revokeTenantMember(access.bundle.tenant.slug, req.params.id);
    if (!revoked) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    res.json({ member: revoked });
  });

  // Owner Hub Bridge: Manage Live POS Staff PINs & Active Device Sessions
  router.get('/api/v1/tenant/staff-devices', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (!posBridge?.listTenantStaffAndDevices) {
      res.json({ staff: [], devices: [] });
      return;
    }
    const snapshot = await posBridge.listTenantStaffAndDevices(access.bundle.tenant.slug);
    res.json({ ...snapshot, portal_role: access.portalRole });
  });

  router.post('/api/v1/tenant/staff', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole === 'ACCOUNTANT') {
      res.status(403).json({ error: 'ACCOUNTANT_READ_ONLY', message: 'Accountants cannot modify staff PINs.' });
      return;
    }
    if (!posBridge?.saveTenantStaffMember) {
      res.status(501).json({ error: 'Staff sync bridge unavailable.' });
      return;
    }
    const b = (req.body || {}) as {
      id?: string;
      name?: string;
      role?: UserRole;
      branch?: string;
      pin?: string;
      assignedBranchIds?: string[];
    };
    const result = await posBridge.saveTenantStaffMember(access.bundle.tenant.slug, session.name || session.email, {
      id: b.id,
      name: String(b.name || ''),
      role: (b.role || 'CASHIER') as UserRole,
      branch: String(b.branch || access.bundle.tenant.branch_name),
      pin: b.pin ? String(b.pin) : undefined,
      assignedBranchIds: b.assignedBranchIds,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json(result);
  });

  router.post('/api/v1/tenant/staff/:id/:action', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole === 'ACCOUNTANT') {
      res.status(403).json({ error: 'ACCOUNTANT_READ_ONLY', message: 'Accountants cannot manage staff status or PINs.' });
      return;
    }
    const action = req.params.action;
    if (action !== 'status' && action !== 'unlock-pin' && action !== 'reset-pin') {
      res.status(400).json({ error: 'Unsupported staff action.' });
      return;
    }
    if (!posBridge?.runTenantStaffAction) {
      res.status(501).json({ error: 'Staff sync bridge unavailable.' });
      return;
    }
    const b = (req.body || {}) as { status?: 'ACTIVE' | 'DISABLED'; newPin?: string };
    const result = await posBridge.runTenantStaffAction(
      access.bundle.tenant.slug,
      session.name || session.email,
      req.params.id,
      action,
      b
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json(result);
  });

  router.post('/api/v1/tenant/devices/:id/revoke', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    if (access.portalRole === 'ACCOUNTANT') {
      res.status(403).json({ error: 'ACCOUNTANT_READ_ONLY', message: 'Accountants cannot revoke terminal sessions.' });
      return;
    }
    if (!posBridge?.revokeTenantDeviceSession) {
      res.json({ ok: true, revokedCount: 0 });
      return;
    }
    const result = await posBridge.revokeTenantDeviceSession(
      access.bundle.tenant.slug,
      session.name || session.email,
      req.params.id
    );
    res.json(result);
  });

  // 1-Click CSV / JSON Export Center (Owner, Sub-Owner, Accountant)
  router.get('/api/v1/exports/:dataset', async (req: Request, res: Response, next: NextFunction) => {
    const session = getZillBillSession(req);
    // If no Zill Bill portal session, defer to POS token-authenticated /api/v1/exports/:dataset in server.ts
    if (!session) {
      next();
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    const dataset = String(req.params.dataset || '').toLowerCase();
    if (
      dataset !== 'orders' &&
      dataset !== 'shifts' &&
      dataset !== 'ledger' &&
      dataset !== 'inventory' &&
      dataset !== 'payroll'
    ) {
      res.status(400).json({
        error: 'INVALID_EXPORT_DATASET',
        message: 'Supported export datasets: orders, shifts, ledger, inventory, payroll.',
      });
      return;
    }
    const format = String(req.query.format || 'csv').toLowerCase() === 'json' ? 'json' : 'csv';
    const data = posBridge?.getTenantExportData
      ? await posBridge.getTenantExportData(access.bundle.tenant.slug, dataset)
      : { headers: ['id'], rows: [], records: [] };

    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${access.bundle.tenant.slug}-${dataset}-${stamp}.json"`
      );
      res.json({
        tenant_slug: access.bundle.tenant.slug,
        dataset,
        exported_at: new Date().toISOString(),
        count: data.records.length,
        records: data.records,
      });
      return;
    }
    const csv = buildCsvDocument(data.headers, data.rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${access.bundle.tenant.slug}-${dataset}-${stamp}.csv"`
    );
    res.send(csv);
  });

  // In-App Support Tickets & 1-Click WhatsApp Escalation
  router.get('/api/v1/support/tickets', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    const tickets = await listSupportTicketsForTenant(access.bundle.tenant.slug);
    res.json({
      tickets,
      support_whatsapp: '+923008449912',
      support_email: publicContactEmail,
    });
  });

  router.post('/api/v1/support/tickets', async (req: Request, res: Response) => {
    const session = getZillBillSession(req);
    if (!session) {
      res.status(401).json({ error: 'login required' });
      return;
    }
    const access = await resolveOwnerPortalAccess(session);
    if (!access) {
      res.status(404).json({ error: 'No restaurant workspace found.' });
      return;
    }
    const body = (req.body || {}) as {
      subject?: string;
      category?: string;
      priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
      message?: string;
      whatsapp_escalated?: boolean;
    };
    if (!body.subject || body.subject.trim().length < 3 || !body.message || body.message.trim().length < 8) {
      res.status(400).json({ error: 'Please include a clear subject and message (at least 8 characters).' });
      return;
    }
    const ticket = await createSupportTicketForTenant({
      accountId: access.bundle.account.id,
      tenantSlug: access.bundle.tenant.slug,
      subject: body.subject,
      category: body.category || 'POS_OPS',
      priority: body.priority || 'NORMAL',
      message: body.message,
      whatsappEscalated: Boolean(body.whatsapp_escalated),
    });
    const waText = encodeURIComponent(
      `Zill Bill Support [${ticket.id}] (${access.bundle.account.restaurant_name} / ${access.bundle.tenant.slug})\nSubject: ${ticket.subject}\nPriority: ${ticket.priority}\n${ticket.message}`
    );
    res.status(201).json({
      ticket,
      whatsapp_url: `https://wa.me/923008449912?text=${waText}`,
    });
  });

  return router;
}
