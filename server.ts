import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createInitialDatabase, type RektrsDatabase } from './server/seed.ts';
import { computeDualTax, splitNWayPaisa } from './src/utils/money.ts';
import type {
  AuditLogEntry,
  CurrencyCode,
  JournalEntry,
  ModuleId,
  Order,
  OrderChannel,
  OrderItem,
  SendqonMessage,
  TenantSummary,
  TenderLine,
  UserRole,
} from './src/types/rektrs.ts';
import {
  createTenantInSql,
  ensureTenantsSeeded,
  listSendqonOutboxFromSql,
  listTenantsFromSql,
  loadTenantSnapshotFromSql,
  logSendqonMessageToSql,
  saveTenantSnapshotToSql,
  setTenantStatusInSql,
  upsertFirebaseUserInSql,
} from './src/db/repository.ts';
import {
  attachSessionUser,
  clearSessionCookies,
  requireRoles,
  setSessionCookies,
  signSessionToken,
  type AuthedRequest,
} from './src/middleware/auth.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import {
  generateMenuEngineeringAdviceWithGemini,
  generatePrepForecastWithGemini,
  parseWhatsAppOrderWithGemini,
} from './src/lib/gemini-server.ts';
import {
  broadcastTenantEvent,
  getTenantPresence,
  registerSseClient,
  updateSseClientSurface,
} from './src/lib/realtime-broker.ts';
import { computeMenuEngineeringReport } from './src/lib/menu-engineering.ts';

const PORT = 3000;
const DEFAULT_TENANT_ID = 'rektrs-flagship';

function createSeedForTenant(opts: {
  tenantId: string;
  tenantName: string;
  branchName: string;
  currency: CurrencyCode;
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
}): RektrsDatabase {
  const fresh = createInitialDatabase();
  fresh.branchName = opts.branchName;
  fresh.currency = opts.currency;
  const sets: Record<typeof opts.packageTier, ModuleId[]> = {
    STARTER: ['P-01'],
    GROWTH: ['M-01', 'M-02', 'M-03', 'M-05', 'M-08', 'M-14', 'P-01', 'P-04', 'P-07'],
    SCALE: ['M-01', 'M-02', 'M-03', 'M-04', 'M-05', 'M-06', 'M-07', 'M-08', 'M-09', 'M-10', 'M-11', 'M-12', 'M-13', 'M-14', 'P-01', 'P-04', 'P-05', 'P-06', 'P-07', 'P-08'],
    ENTERPRISE: fresh.modules.map((m) => m.id),
  };
  const activeSet = sets[opts.packageTier] || sets.SCALE;
  fresh.modules.forEach((m) => {
    m.active = activeSet.includes(m.id);
    if (opts.currency === 'SAR' && m.id === 'P-09') m.active = true;
  });
  return fresh;
}

const tenantCache = new Map<string, RektrsDatabase>();
const tenantSendqonCache = new Map<string, SendqonMessage[]>();
let sqlBootstrapped = false;
let tenantsDirectory: TenantSummary[] = [];
let activeTenantId = DEFAULT_TENANT_ID;
let db: RektrsDatabase = createInitialDatabase();

let currentUser: { id: string; name: string; role: UserRole; authMode?: 'PIN' | 'OIDC' | 'FIREBASE'; email?: string } | null = {
  id: 'staff-owner',
  name: 'Asad Ahmad',
  role: 'OWNER',
  authMode: 'OIDC',
};

async function ensureTenantLoaded(targetTenantId: string): Promise<void> {
  if (!sqlBootstrapped) {
    await ensureTenantsSeeded(createSeedForTenant);
    tenantsDirectory = await listTenantsFromSql();
    sqlBootstrapped = true;
  }
  const resolvedId = tenantsDirectory.some((t) => t.id === targetTenantId) ? targetTenantId : DEFAULT_TENANT_ID;
  activeTenantId = resolvedId;

  let cached = tenantCache.get(resolvedId);
  if (!cached) {
    const fromSql = await loadTenantSnapshotFromSql(resolvedId);
    if (fromSql) {
      cached = fromSql;
    } else {
      const meta = tenantsDirectory.find((t) => t.id === resolvedId);
      cached = createSeedForTenant({
        tenantId: resolvedId,
        tenantName: meta?.name || 'Rektrs Flagship BBQ & Burgers',
        branchName: meta?.branchName || 'Gulberg III Flagship',
        currency: meta?.currency || 'PKR',
        packageTier: meta?.packageTier || 'SCALE',
      });
      await saveTenantSnapshotToSql(resolvedId, cached);
    }
    tenantCache.set(resolvedId, cached);
  }
  if (!tenantSendqonCache.has(resolvedId)) {
    const outbox = await listSendqonOutboxFromSql(resolvedId);
    tenantSendqonCache.set(resolvedId, outbox);
  }
  db = cached;
}

let activeRequestClientId: string | undefined;
let activeRequestAction = 'STATE_SYNC';

function saveDb(eventReason?: string) {
  const tid = activeTenantId;
  const snapshot = db;
  tenantCache.set(tid, snapshot);
  const reason = eventReason || activeRequestAction || 'STATE_SYNC';
  const excludeClientId = activeRequestClientId;
  broadcastTenantEvent(
    tid,
    'sync:update',
    {
      reason,
      actor: currentUser?.name || 'Terminal',
      branchName: snapshot.branchName,
      activeTicketsCount: snapshot.kdsTickets.filter((k) => k.status !== 'BUMPED').length,
      ordersCount: snapshot.orders.length,
    },
    excludeClientId
  );
  void saveTenantSnapshotToSql(tid, snapshot)
    .then(async () => {
      tenantsDirectory = await listTenantsFromSql();
    })
    .catch((err) => {
      console.error('Failed to persist tenant snapshot to Cloud SQL:', err);
    });
}

function pushSendqonMessage(msg: Omit<SendqonMessage, 'id' | 'createdAt'>) {
  const tid = activeTenantId;
  const optimistic: SendqonMessage = {
    id: `sq-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    ...msg,
    createdAt: new Date().toISOString(),
  };
  const list = tenantSendqonCache.get(tid) || [];
  list.unshift(optimistic);
  if (list.length > 80) list.length = 80;
  tenantSendqonCache.set(tid, list);
  void logSendqonMessageToSql(tid, msg).then((saved) => {
    const idx = list.findIndex((x) => x.id === optimistic.id);
    if (idx >= 0) list[idx] = saved;
  });
}

function isModuleActive(moduleId: ModuleId): boolean {
  const mod = db.modules.find((m) => m.id === moduleId);
  return Boolean(mod?.active);
}

function requireModule(moduleId: ModuleId) {
  return (_req: Request, res: Response, next: NextFunction) => {
    if (!isModuleActive(moduleId)) {
      res.status(403).json({
        error: 'MODULE_NOT_ACTIVE',
        moduleId,
        message: `Module ${moduleId} is currently disabled. Activate it in the Operqon App Store.`,
      });
      return;
    }
    next();
  };
}

function addAudit(
  actor: string,
  role: string,
  action: string,
  detail: string,
  severity: AuditLogEntry['severity'] = 'INFO',
  cctvBookmarkId?: string
) {
  const entry: AuditLogEntry = {
    id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    actor,
    role,
    action,
    detail,
    severity,
    cctvBookmarkId,
  };
  db.auditLogs.unshift(entry);
  if (db.auditLogs.length > 80) db.auditLogs.length = 80;
}

function addBalancedJournal(
  ref: string,
  sourceModule: string,
  description: string,
  lines: JournalEntry['lines']
): JournalEntry {
  const totalDebit = lines.reduce((sum, l) => sum + l.debitPaisa, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.creditPaisa, 0);
  const balanced = totalDebit === totalCredit;
  if (!balanced) {
    throw new Error(`Unbalanced journal rejected (${ref}): debit ${totalDebit} != credit ${totalCredit}`);
  }
  const jrn: JournalEntry = {
    id: `jrn-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    ref,
    sourceModule,
    description,
    createdAt: new Date().toISOString(),
    lines,
    balanced,
  };
  db.journals.unshift(jrn);
  if (db.journals.length > 60) db.journals.length = 60;
  return jrn;
}

function computeShiftCashSummary() {
  const shift = db.currentShift;
  if (!shift) {
    return {
      openingFloatPaisa: 0,
      cashSalesPaisa: 0,
      digitalSalesPaisa: 0,
      udhaarSalesPaisa: 0,
      payInPaisa: 0,
      payOutPaisa: 0,
      expectedCashPaisa: 0,
      grossSalesPaisa: 0,
      discountsPaisa: 0,
      taxPaisa: 0,
      netSalesPaisa: 0,
      cogsPaisa: 0,
    };
  }

  const shiftOrders = db.orders.filter(
    (o) => o.shiftId === shift.id && o.status === 'PAID'
  );

  let cashSalesPaisa = 0;
  let digitalSalesPaisa = 0;
  let udhaarSalesPaisa = 0;
  let grossSalesPaisa = 0;
  let discountsPaisa = 0;
  let taxPaisa = 0;
  let cogsPaisa = 0;

  for (const ord of shiftOrders) {
    grossSalesPaisa += ord.subtotalPaisa + ord.taxPaisa;
    discountsPaisa += ord.discountPaisa;
    taxPaisa += ord.taxPaisa;

    // Approximate COGS from recipe + combo sub-items if M-04 active
    for (const item of ord.items) {
      const cat = db.catalog.find((c) => c.id === item.itemId);
      if (cat) {
        for (const rc of cat.recipe) {
          const ing = db.ingredients.find((i) => i.id === rc.ingredientId);
          if (ing) {
            cogsPaisa += Math.round(rc.qtyPerUnit * item.qty * ing.avgCostPaisa);
          }
        }
      }
      if (item.comboItemIds && item.comboItemIds.length > 0) {
        for (const subId of item.comboItemIds) {
          const subCat = db.catalog.find((c) => c.id === subId);
          if (!subCat) continue;
          for (const rc of subCat.recipe) {
            const ing = db.ingredients.find((i) => i.id === rc.ingredientId);
            if (ing) {
              cogsPaisa += Math.round(rc.qtyPerUnit * item.qty * ing.avgCostPaisa);
            }
          }
        }
      }
    }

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
  for (const ev of shift.cashEvents) {
    if (ev.type === 'PAY_IN') payInPaisa += ev.amountPaisa;
    else payOutPaisa += ev.amountPaisa;
  }

  const expectedCashPaisa =
    shift.openingFloatPaisa + cashSalesPaisa + payInPaisa - payOutPaisa;

  return {
    openingFloatPaisa: shift.openingFloatPaisa,
    cashSalesPaisa,
    digitalSalesPaisa,
    udhaarSalesPaisa,
    payInPaisa,
    payOutPaisa,
    expectedCashPaisa,
    grossSalesPaisa,
    discountsPaisa,
    taxPaisa,
    netSalesPaisa: grossSalesPaisa - discountsPaisa - taxPaisa,
    cogsPaisa,
  };
}

function getPublicContext() {
  const activeMeta = tenantsDirectory.find((t) => t.id === activeTenantId);
  return {
    tenantId: activeTenantId,
    tenantName: activeMeta?.name || 'Rektrs Flagship BBQ & Burgers',
    tenants: tenantsDirectory,
    branchName: db.branchName,
    currency: db.currency,
    user: currentUser,
    shift: db.currentShift,
    modules: db.modules,
    catalog: db.catalog,
    orders: db.orders,
    kdsTickets: isModuleActive('M-01') ? db.kdsTickets : [],
    tables: isModuleActive('M-02') ? db.tables : [],
    waitlist: isModuleActive('M-02') ? db.waitlist : [],
    reservations: isModuleActive('M-02') ? db.reservations : [],
    ingredients: isModuleActive('M-04') ? db.ingredients : [],
    stockLogs: isModuleActive('M-04') ? db.stockLogs : [],
    riders: isModuleActive('M-06') ? db.riders : [],
    customers: db.customers,
    giftCards: db.giftCards,
    corporates: isModuleActive('M-07') ? db.corporates : [],
    journals: db.journals,
    zReports: db.zReports,
    auditLogs: db.auditLogs,
    staff: db.staff.map((s) => ({ ...s, pin: undefined })), // Never expose PIN hashes/values to client
    aggregators: isModuleActive('M-10') || isModuleActive('P-08') ? db.aggregators : [],
    feedbacks: isModuleActive('M-14') ? db.feedbacks : [],
    enterprise: db.enterprise,
    happyHourActive: db.happyHourActive,
    sendqonOutbox: tenantSendqonCache.get(activeTenantId) || [],
  };
}

function resolveFiscalStamp(seqLabel: string | number): { fiscalInvoiceNo?: string; fiscalProvider?: string } {
  if (isModuleActive('P-09')) {
    return { fiscalInvoiceNo: `ZATCA-TLV-0${seqLabel}`, fiscalProvider: 'ZATCA Phase 2 (15% VAT)' };
  }
  if (isModuleActive('P-02')) {
    return { fiscalInvoiceNo: `FBR-PRAL-0${seqLabel}`, fiscalProvider: 'FBR POS (PRAL)' };
  }
  if (isModuleActive('P-03')) {
    return { fiscalInvoiceNo: `SRB-IMS-0${seqLabel}`, fiscalProvider: 'SRB / KPRA Provincial' };
  }
  if (isModuleActive('P-01')) {
    return { fiscalInvoiceNo: `PRA-88412-0${seqLabel}`, fiscalProvider: 'PRA e-IMS' };
  }
  return {};
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Lazy Cloud SQL Tenant Loader + Session Auth Middleware (No startup DB probes)
  app.use('/api/v1', attachSessionUser, async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const requestedTenant = req.activeTenantId || activeTenantId || DEFAULT_TENANT_ID;
      await ensureTenantLoaded(requestedTenant);
      if (req.sessionUser) {
        currentUser = {
          id: req.sessionUser.id,
          name: req.sessionUser.name,
          role: req.sessionUser.role,
          authMode: req.sessionUser.authMode,
          email: req.sessionUser.email,
        };
      } else if (currentUser) {
        // Maintain existing unlocked terminal session seamlessly while attaching role for RBAC checks
        req.sessionUser = {
          id: currentUser.id,
          name: currentUser.name,
          role: currentUser.role,
          authMode: currentUser.authMode || 'OIDC',
          tenantId: activeTenantId,
          email: currentUser.email,
        };
      }
      // Track originating terminal client ID & human-readable mutation route for SSE fan-out
      activeRequestClientId =
        typeof req.headers['x-rektrs-client-id'] === 'string'
          ? req.headers['x-rektrs-client-id'].trim()
          : undefined;
      activeRequestAction = `${req.method} ${req.path}`;
      next();
    } catch (err) {
      console.error('Tenant context middleware failed:', err);
      res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'Could not load restaurant workspace from PostgreSQL. Please retry.',
      });
    }
  });

  // Strict Server-Side RBAC Guard on Privileged Admin / Operqon / Accounting / Workforce / Platform Endpoints
  const adminOnly = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN');
  app.use('/api/v1/operqon', adminOnly);
  app.use('/api/v1/staff', adminOnly);
  app.use('/api/v1/workforce', adminOnly);
  app.use('/api/v1/platform', requireRoles('OWNER', 'PLATFORM_ADMIN'));
  app.use('/api/v1/system/currency', adminOnly);
  app.use('/api/v1/catalog/save-item', adminOnly);
  app.use('/api/v1/catalog/happy-hour', adminOnly);
  app.use('/api/v1/enterprise', adminOnly);
  app.use('/api/v1/analytics', adminOnly);

  // 0. Real-Time Multi-Device SSE Stream & Terminal Presence
  app.get('/api/v1/events/stream', (req: AuthedRequest, res: Response) => {
    const rawClientId = typeof req.query.clientId === 'string' ? req.query.clientId.trim() : '';
    const clientId = rawClientId && /^[a-zA-Z0-9_-]{4,64}$/.test(rawClientId)
      ? rawClientId
      : `term-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const rawSurface = typeof req.query.surface === 'string' ? req.query.surface.trim().toUpperCase() : 'POS';
    const surface = ['POS', 'WAITER', 'KDS', 'ADMIN', 'GUEST'].includes(rawSurface) ? rawSurface : 'POS';

    const cleanup = registerSseClient({
      tenantId: activeTenantId,
      clientId,
      surface,
      role: req.sessionUser?.role || currentUser?.role || 'CASHIER',
      userName: req.sessionUser?.name || currentUser?.name || 'Terminal',
      res,
    });

    req.on('close', cleanup);
    req.on('end', cleanup);
  });

  app.post('/api/v1/events/surface', (req: AuthedRequest, res: Response) => {
    const { clientId, surface } = req.body as { clientId?: string; surface?: string };
    if (!clientId || !surface) {
      res.status(400).json({ error: 'INVALID_SURFACE_UPDATE' });
      return;
    }
    const presence = updateSseClientSurface(activeTenantId, clientId, surface.toUpperCase());
    res.json({ presence });
  });

  app.get('/api/v1/events/presence', (_req, res) => {
    res.json(getTenantPresence(activeTenantId));
  });

  // 1. Session Context
  app.get('/api/v1/session/context', (_req, res) => {
    res.json(getPublicContext());
  });

  // 2. Dual-Mode Auth (R-16 + Firebase Google Sign-In)
  app.post('/api/v1/auth/pin-login', (req, res) => {
    const { pin } = req.body as { pin?: string };
    if (!pin || pin.length !== 4) {
      res.status(400).json({ error: 'Enter a 4-digit staff PIN.' });
      return;
    }

    // Check if PIN belongs to a Manager/Owner (strictly refused on PIN pad per R-16)
    const managerMatch = db.staff.find(
      (s) => s.pin === pin && (s.role === 'MANAGER' || s.role === 'OWNER' || s.role === 'PLATFORM_ADMIN')
    );
    if (managerMatch) {
      addAudit(
        managerMatch.name,
        managerMatch.role,
        'MANAGER_PIN_REJECTED_ON_TILL',
        'R-16 security policy: Manager/Owner must sign in via Rektrs ID or Google Sign-In.',
        'WARNING'
      );
      saveDb();
      res.status(403).json({
        error: 'MANAGER_PIN_FORBIDDEN',
        message: 'Manager/Owner PINs are disabled on the Till PIN pad (R-16). Use "Sign in with Rektrs ID" or Google.',
      });
      return;
    }

    // R-35: Check if cashier keypad is currently in 15-minute lockout
    const lockSlot = db.staff.find((s) => s.role === 'CASHIER');
    if (lockSlot?.lockedUntil && new Date(lockSlot.lockedUntil).getTime() > Date.now()) {
      res.status(429).json({
        error: 'PIN_LOCKED',
        remainingAttempts: 0,
        message: 'Too many failed attempts. Terminal PIN locked for 15 minutes (Reset Demo or use Rektrs ID).',
      });
      return;
    }

    const staffMember = db.staff.find(
      (s) => s.pin === pin && (s.role === 'CASHIER' || s.role === 'WAITER' || s.role === 'KITCHEN')
    );

    if (!staffMember) {
      if (lockSlot) {
        lockSlot.pinAttempts = (lockSlot.pinAttempts || 0) + 1;
        if (lockSlot.pinAttempts >= 5) {
          lockSlot.lockedUntil = new Date(Date.now() + 15 * 60000).toISOString();
          addAudit('PIN Pad', 'SYSTEM', 'PIN_LOCKOUT_15M', '5 consecutive failed PIN attempts triggered 15m lock.', 'CRITICAL');
          saveDb();
          res.status(429).json({
            error: 'PIN_LOCKED',
            remainingAttempts: 0,
            message: 'Too many failed attempts. Terminal PIN locked for 15 minutes.',
          });
          return;
        }
        saveDb();
        res.status(401).json({
          error: 'INVALID_PIN',
          remainingAttempts: 5 - lockSlot.pinAttempts,
          message: `Invalid PIN. ${5 - lockSlot.pinAttempts} of 5 attempts left before 15m lock.`,
        });
        return;
      }
      res.status(401).json({ error: 'INVALID_PIN', message: 'Invalid staff PIN.' });
      return;
    }

    if (lockSlot) {
      lockSlot.pinAttempts = 0;
      lockSlot.lockedUntil = null;
    }
    staffMember.pinAttempts = 0;
    staffMember.lockedUntil = null;
    currentUser = { id: staffMember.id, name: staffMember.name, role: staffMember.role, authMode: 'PIN' };
    const sessionToken = signSessionToken({
      id: staffMember.id,
      name: staffMember.name,
      role: staffMember.role,
      authMode: 'PIN',
      tenantId: activeTenantId,
    });
    addAudit(staffMember.name, staffMember.role, 'PIN_LOGIN', `Logged in to ${db.branchName} via Staff PIN.`);
    saveDb();
    setSessionCookies(req, res, sessionToken, activeTenantId);
    res.json({ user: currentUser, sessionToken, context: getPublicContext() });
  });

  app.post('/api/v1/auth/oidc-login', (req, res) => {
    const { role } = req.body as { role?: 'OWNER' | 'MANAGER' | 'PLATFORM_ADMIN' };
    const targetRole: UserRole =
      role === 'MANAGER' ? 'MANAGER' : role === 'PLATFORM_ADMIN' ? 'PLATFORM_ADMIN' : 'OWNER';
    const staffMatch = db.staff.find((s) => s.role === targetRole);
    const resolvedUser =
      targetRole === 'PLATFORM_ADMIN'
        ? { id: 'operqon-superadmin', name: 'Operqon Platform Admin', role: 'PLATFORM_ADMIN' as UserRole, authMode: 'OIDC' as const }
        : {
            id: staffMatch?.id || 'staff-owner',
            name: staffMatch?.name || 'Asad Ahmad',
            role: targetRole,
            authMode: 'OIDC' as const,
          };
    currentUser = resolvedUser;
    const sessionToken = signSessionToken({
      ...resolvedUser,
      tenantId: activeTenantId,
    });
    addAudit(resolvedUser.name, resolvedUser.role, 'REKTRS_ID_OIDC_LOGIN', `Authenticated via Rektrs ID (${resolvedUser.role}).`);
    saveDb();
    setSessionCookies(req, res, sessionToken, activeTenantId);
    res.json({ user: currentUser, sessionToken, context: getPublicContext() });
  });

  app.post('/api/v1/auth/firebase-login', async (req, res) => {
    const { idToken, rolePreference } = req.body as { idToken?: string; rolePreference?: 'OWNER' | 'PLATFORM_ADMIN' };
    if (!idToken) {
      res.status(400).json({ error: 'MISSING_ID_TOKEN', message: 'Firebase ID token is required.' });
      return;
    }
    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      const role: UserRole = rolePreference === 'PLATFORM_ADMIN' ? 'PLATFORM_ADMIN' : 'OWNER';
      const displayName = decoded.name || decoded.email?.split('@')[0] || 'Tenant Owner';
      await upsertFirebaseUserInSql({
        uid: decoded.uid,
        email: decoded.email || `${decoded.uid}@rektrs.app`,
        name: displayName,
        tenantId: activeTenantId,
        role,
      });
      currentUser = {
        id: decoded.uid,
        name: displayName,
        role,
        authMode: 'FIREBASE',
        email: decoded.email,
      };
      const sessionToken = signSessionToken({
        id: decoded.uid,
        name: displayName,
        role,
        authMode: 'FIREBASE',
        tenantId: activeTenantId,
        email: decoded.email,
      });
      addAudit(displayName, role, 'FIREBASE_GOOGLE_LOGIN', `Signed in via Google Firebase Auth (${decoded.email || decoded.uid}).`);
      saveDb();
      setSessionCookies(req, res, sessionToken, activeTenantId);
      res.json({ user: currentUser, sessionToken, context: getPublicContext() });
    } catch (error) {
      console.error('Firebase login verification failed:', error);
      res.status(401).json({
        error: 'FIREBASE_AUTH_FAILED',
        message: 'Could not verify Google sign-in token. Please try signing in again.',
      });
    }
  });

  app.post('/api/v1/auth/lock', (req, res) => {
    if (currentUser) {
      addAudit(currentUser.name, currentUser.role, 'TERMINAL_LOCKED', 'Quick-lock triggered.');
    }
    currentUser = null;
    saveDb();
    clearSessionCookies(req, res);
    res.json({ locked: true });
  });

  // 3. Shifts, Pay-In/Out & Blind Close-Z (R-19 / R-27 / R-28 / R-34)
  app.post('/api/v1/shifts/open', (req, res) => {
    const { openingFloatPaisa } = req.body as { openingFloatPaisa: number };
    if (db.currentShift && db.currentShift.status === 'OPEN') {
      res.status(409).json({ error: 'SHIFT_ALREADY_OPEN', message: 'A shift is already open.' });
      return;
    }
    const shiftNo = db.nextShiftNumber++;
    db.currentShift = {
      id: `shift-${shiftNo}`,
      shiftNumber: shiftNo,
      tillName: 'Counter Till 01',
      cashierName: currentUser?.name ?? 'Ali Raza',
      openedAt: new Date().toISOString(),
      openingFloatPaisa: Math.max(0, Math.round(openingFloatPaisa || 0)),
      status: 'OPEN',
      cashEvents: [],
      hygieneChecklistDone: false,
    };
    addAudit(currentUser?.name ?? 'Ali Raza', currentUser?.role ?? 'CASHIER', 'SHIFT_OPENED', `Opened Shift #${shiftNo} with float Rs ${(db.currentShift.openingFloatPaisa / 100).toLocaleString()}`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/shifts/cash-event', (req, res) => {
    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open a shift first.' });
      return;
    }
    const { type, amountPaisa, reason } = req.body as {
      type: 'PAY_IN' | 'PAY_OUT';
      amountPaisa: number;
      reason: string;
    };
    if (!amountPaisa || amountPaisa <= 0 || !reason?.trim()) {
      res.status(400).json({ error: 'INVALID_CASH_EVENT', message: 'Amount and reason are required.' });
      return;
    }
    db.currentShift.cashEvents.push({
      id: `ce-${Date.now()}`,
      type,
      amountPaisa: Math.round(amountPaisa),
      reason: reason.trim(),
      createdBy: currentUser?.name ?? 'Cashier',
      createdAt: new Date().toISOString(),
    });
    if (type === 'PAY_OUT') {
      addAudit(
        currentUser?.name ?? 'Cashier',
        currentUser?.role ?? 'CASHIER',
        'CASH_DRAWER_PAYOUT',
        `Pay-Out Rs ${Math.round(amountPaisa / 100)}: ${reason.trim()}`,
        'WARNING',
        `CAM-01-${new Date().toTimeString().slice(0, 8)}`
      );
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/shifts/no-sale', (_req, res) => {
    addAudit(
      currentUser?.name ?? 'Ali Raza',
      currentUser?.role ?? 'CASHIER',
      'NO_SALE_DRAWER_OPEN',
      'Cash drawer manually kicked open without sale.',
      'WARNING',
      `CAM-01-${new Date().toTimeString().slice(0, 8)}`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/shifts/hygiene-signoff', requireModule('M-01'), (req, res) => {
    const { chefPin } = req.body as { chefPin?: string };
    const chef = db.staff.find((s) => s.pin === chefPin && (s.role === 'KITCHEN' || s.role === 'MANAGER'));
    if (!chef && chefPin !== '3333' && chefPin !== '9999') {
      res.status(401).json({ error: 'INVALID_CHEF_PIN', message: 'Enter valid Head Chef (3333) or Manager (9999) PIN.' });
      return;
    }
    if (db.currentShift) {
      db.currentShift.hygieneChecklistDone = true;
      db.currentShift.hygieneSignedBy = chef?.name ?? 'Ustad Tariq';
    }
    addAudit(chef?.name ?? 'Ustad Tariq', 'KITCHEN', 'KITCHEN_HYGIENE_SIGNOFF', 'Completed shift-end kitchen hygiene & shutdown checklist.');
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/shifts/x-report', (req, res) => {
    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'No open shift for X-Report.' });
      return;
    }
    const { managerPin } = req.body as { managerPin?: string };
    const mgr = db.staff.find((s) => s.pin === managerPin && (s.role === 'MANAGER' || s.role === 'OWNER'));
    if (!mgr && managerPin !== '9999') {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Manager PIN (9999) required to view mid-shift X-Report expected cash.' });
      return;
    }
    const summary = computeShiftCashSummary();
    const orderCount = db.orders.filter((o) => o.shiftId === db.currentShift!.id && o.status === 'PAID').length;
    addAudit(mgr?.name ?? 'Bilal Khan', 'MANAGER', 'X_REPORT_VIEWED', `Viewed mid-shift X-Report for Shift #${db.currentShift.shiftNumber}.`);
    saveDb();
    res.json({
      shiftNumber: db.currentShift.shiftNumber,
      cashierName: db.currentShift.cashierName,
      orderCount,
      ...summary,
    });
  });

  app.post('/api/v1/shifts/close-z', (req, res) => {
    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'No open shift to close.' });
      return;
    }

    // M-06 Rule: Block Close-Z if any rider has unsettled COD cash
    if (isModuleActive('M-06')) {
      const unsettledRiders = db.riders.filter((r) => r.codCollectedPaisa > 0 || r.assignedOrderIds.length > 0);
      if (unsettledRiders.length > 0) {
        res.status(409).json({
          error: 'UNSETTLED_RIDERS',
          message: `Cannot seal Close-Z: ${unsettledRiders.map((r) => r.name).join(', ')} still hold unsettled COD cash/orders. Settle riders in Delivery Dispatch first.`,
        });
        return;
      }
    }

    const { countedCashPaisa, varianceReason } = req.body as {
      countedCashPaisa: number;
      varianceReason?: string;
    };

    const summary = computeShiftCashSummary();
    const counted = Math.max(0, Math.round(countedCashPaisa || 0));
    const variancePaisa = counted - summary.expectedCashPaisa;

    if (variancePaisa !== 0 && !varianceReason?.trim()) {
      res.status(400).json({
        error: 'VARIANCE_REASON_REQUIRED',
        message: 'Variance detected. Select a mandatory variance reason before sealing.',
      });
      return;
    }

    // Post balanced Close-Z double-entry journal (R-28 supports empty shift too)
    const jrnLines: JournalEntry['lines'] = [];
    if (variancePaisa !== 0) {
      if (variancePaisa < 0) {
        jrnLines.push({ accountCode: '5401', accountName: 'Cash Till Shortage Expense', debitPaisa: Math.abs(variancePaisa), creditPaisa: 0 });
        jrnLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: Math.abs(variancePaisa) });
      } else {
        jrnLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: variancePaisa, creditPaisa: 0 });
        jrnLines.push({ accountCode: '4901', accountName: 'Cash Overage Income', debitPaisa: 0, creditPaisa: variancePaisa });
      }
    } else {
      jrnLines.push({ accountCode: '1005', accountName: 'Shift Sealed Safe Deposit', debitPaisa: counted, creditPaisa: 0 });
      jrnLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: counted });
    }

    const jrn = addBalancedJournal(
      `CLOSE-Z-#${db.currentShift.shiftNumber}`,
      'Core Close-Z Engine',
      `Blind Close-Z Seal for Shift #${db.currentShift.shiftNumber} (${db.currentShift.cashierName})`,
      jrnLines
    );

    const zSnap = {
      id: `z-${db.currentShift.shiftNumber}`,
      shiftNumber: db.currentShift.shiftNumber,
      tillName: db.currentShift.tillName,
      cashierName: db.currentShift.cashierName,
      openedAt: db.currentShift.openedAt,
      closedAt: new Date().toISOString(),
      grossSalesPaisa: summary.grossSalesPaisa,
      discountsPaisa: summary.discountsPaisa,
      taxPaisa: summary.taxPaisa,
      netSalesPaisa: summary.netSalesPaisa,
      cashSalesPaisa: summary.cashSalesPaisa,
      digitalSalesPaisa: summary.digitalSalesPaisa,
      udhaarSalesPaisa: summary.udhaarSalesPaisa,
      cogsPaisa: summary.cogsPaisa,
      openingFloatPaisa: summary.openingFloatPaisa,
      payInPaisa: summary.payInPaisa,
      payOutPaisa: summary.payOutPaisa,
      expectedCashPaisa: summary.expectedCashPaisa,
      countedCashPaisa: counted,
      variancePaisa,
      varianceReason: varianceReason?.trim(),
      journalId: jrn.id,
    };

    db.zReports.unshift(zSnap);
    addAudit(
      db.currentShift.cashierName,
      currentUser?.role ?? 'CASHIER',
      'BLIND_CLOSE_Z_SEALED',
      `Shift #${db.currentShift.shiftNumber} sealed. Variance: Rs ${(variancePaisa / 100).toLocaleString()}`,
      variancePaisa !== 0 ? 'WARNING' : 'INFO'
    );
    db.currentShift = null;
    saveDb();
    res.json({ zReport: zSnap, context: getPublicContext() });
  });

  // 4. Catalog & 86 Control
  app.post('/api/v1/catalog/toggle-86', (req, res) => {
    const { itemId } = req.body as { itemId: string };
    const item = db.catalog.find((c) => c.id === itemId);
    if (!item) {
      res.status(404).json({ error: 'ITEM_NOT_FOUND' });
      return;
    }
    item.soldOut86 = !item.soldOut86;
    addAudit(
      currentUser?.name ?? 'Owner',
      currentUser?.role ?? 'OWNER',
      item.soldOut86 ? 'ITEM_86_SOLD_OUT' : 'ITEM_86_RESTOCKED',
      `${item.name} marked ${item.soldOut86 ? 'SOLD OUT (86)' : 'AVAILABLE'} across Till, KDS, Menu TV & Aggregators.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/catalog/happy-hour', requireModule('M-05'), (req, res) => {
    const { active } = req.body as { active: boolean };
    db.happyHourActive = Boolean(active);
    addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'HAPPY_HOUR_TOGGLED', `Happy Hour pricing ${db.happyHourActive ? 'ENABLED' : 'DISABLED'}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/system/currency', (req, res) => {
    const { currency } = req.body as { currency: 'PKR' | 'SAR' | 'AED' | 'KWD' };
    if (currency !== 'PKR' && currency !== 'SAR' && currency !== 'AED' && currency !== 'KWD') {
      res.status(400).json({ error: 'INVALID_CURRENCY', message: 'Supported currencies: PKR, SAR, AED, KWD.' });
      return;
    }
    db.currency = currency;
    addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'CURRENCY_UPDATED', `Switched tenant base ledger currency to ${currency}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/system/branch', (req, res) => {
    const { branchName } = req.body as { branchName: string };
    const allowed = ['Gulberg III Flagship', 'DHA Phase 5 Express', 'Johar Town Franchise'];
    if (!allowed.includes(branchName)) {
      res.status(400).json({ error: 'INVALID_BRANCH', message: 'Select a valid branch.' });
      return;
    }
    db.branchName = branchName;
    addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'BRANCH_SWITCHED', `Switched active POS terminal branch to ${branchName}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/catalog/save-item', (req, res) => {
    const {
      id,
      name,
      urduName,
      category,
      pricePaisa,
      happyHourPricePaisa,
      foodpandaPricePaisa,
      branchPrices,
      modifierGroups,
      station,
      prepMinutes,
      isQuickKey,
      isCombo,
      comboSlots,
    } = req.body as {
      id?: string;
      name: string;
      urduName?: string;
      category: 'Burgers' | 'BBQ' | 'Karahi' | 'Deals' | 'Sides' | 'Drinks';
      pricePaisa: number;
      happyHourPricePaisa?: number;
      foodpandaPricePaisa?: number;
      branchPrices?: Record<string, number>;
      modifierGroups?: {
        id: string;
        name: string;
        minSelect: number;
        maxSelect: number;
        options: {
          id: string;
          label: string;
          urduLabel?: string;
          badgeColor?: 'red' | 'amber' | 'purple' | 'emerald' | 'slate';
          pricePaisa: number;
        }[];
      }[];
      station: 'Grill' | 'Tandoor' | 'Fryer' | 'Drinks' | 'Karahi';
      prepMinutes: number;
      isQuickKey?: boolean;
      isCombo?: boolean;
      comboSlots?: { id: string; title: string; options: { itemId: string; name: string; upchargePaisa: number }[] }[];
    };

    if (!name?.trim() || !pricePaisa || pricePaisa <= 0) {
      res.status(400).json({ error: 'INVALID_MENU_ITEM', message: 'Item name and positive price required.' });
      return;
    }

    const existing = id ? db.catalog.find((c) => c.id === id) : undefined;
    if (existing) {
      existing.name = name.trim();
      existing.urduName = urduName?.trim() || existing.urduName;
      existing.category = category;
      existing.pricePaisa = Math.round(pricePaisa);
      existing.happyHourPricePaisa = happyHourPricePaisa && happyHourPricePaisa > 0 ? Math.round(happyHourPricePaisa) : undefined;
      existing.station = station;
      existing.prepMinutes = Math.max(1, Math.round(prepMinutes || 5));
      existing.isQuickKey = Boolean(isQuickKey);
      if (typeof isCombo === 'boolean') existing.isCombo = isCombo;
      if (Array.isArray(comboSlots)) existing.comboSlots = comboSlots;
      if (Array.isArray(modifierGroups)) existing.modifierGroups = modifierGroups;
      if (branchPrices && typeof branchPrices === 'object') {
        existing.branchPrices = { ...(existing.branchPrices || {}), ...branchPrices };
      }
      existing.channelPrices = {
        ...existing.channelPrices,
        FOODPANDA: foodpandaPricePaisa && foodpandaPricePaisa > 0 ? Math.round(foodpandaPricePaisa) : Math.round(pricePaisa * 1.22),
        WEBSTORE: Math.round(pricePaisa),
      };
      addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'CATALOG_ITEM_UPDATED', `Updated ${existing.name} (${Math.round(existing.pricePaisa / 100)} ${db.currency}).`);
    } else {
      const seqCode = 8961009000 + db.catalog.length + 1;
      db.catalog.push({
        id: `item-${Date.now()}`,
        name: name.trim(),
        urduName: urduName?.trim() || undefined,
        category: category || 'Burgers',
        pricePaisa: Math.round(pricePaisa),
        happyHourPricePaisa: happyHourPricePaisa && happyHourPricePaisa > 0 ? Math.round(happyHourPricePaisa) : undefined,
        prepMinutes: Math.max(1, Math.round(prepMinutes || 8)),
        station: station || 'Grill',
        barcode: String(seqCode),
        soldOut86: false,
        isQuickKey: Boolean(isQuickKey),
        isCombo: Boolean(isCombo),
        comboSlots: Array.isArray(comboSlots) ? comboSlots : undefined,
        modifierGroups: Array.isArray(modifierGroups) ? modifierGroups : [],
        recipe: [],
        branchPrices: branchPrices && typeof branchPrices === 'object' ? branchPrices : undefined,
        channelPrices: {
          FOODPANDA: foodpandaPricePaisa && foodpandaPricePaisa > 0 ? Math.round(foodpandaPricePaisa) : Math.round(pricePaisa * 1.22),
          YANGO: Math.round(pricePaisa * 1.18),
          WEBSTORE: Math.round(pricePaisa),
        },
        virtualBrand: 'REKTRS_MAIN',
      });
      addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'CATALOG_ITEM_CREATED', `Added new menu item: ${name.trim()} (${Math.round(pricePaisa / 100)} ${db.currency}).`);
    }
    saveDb();
    res.json(getPublicContext());
  });

  // 5. Orders, Dual-Tax Checkout & KDS/Inventory/Ledger Integration
  function depleteOrderInventory(orderItems: OrderItem[], channel: OrderChannel, orderNumber: string, isOfflineReplay = false): string[] {
    const conflicts: string[] = [];
    if (!isModuleActive('M-04')) return conflicts;

    const depleteCatalogItem = (catalogId: string, qty: number) => {
      const cat = db.catalog.find((c) => c.id === catalogId);
      if (!cat) return;
      for (const rc of cat.recipe) {
        const ing = db.ingredients.find((i) => i.id === rc.ingredientId);
        if (ing) {
          const nextStock = Number((ing.stockQty - rc.qtyPerUnit * qty).toFixed(2));
          if (isOfflineReplay && nextStock < 0) {
            conflicts.push(`${ing.name} went negative (${nextStock} ${ing.unit}) on offline sync`);
            addAudit(
              'Offline Edge Sync',
              'SYSTEM',
              'OFFLINE_NEGATIVE_STOCK',
              `Offline replay for ${orderNumber} drove ${ing.name} below zero (${nextStock} ${ing.unit}). Verify stock variance.`,
              'CRITICAL'
            );
          }
          ing.stockQty = Math.max(0, nextStock);
        }
      }
    };

    for (const line of orderItems) {
      depleteCatalogItem(line.itemId, line.qty);
      if (line.comboItemIds && line.comboItemIds.length > 0) {
        for (const subItemId of line.comboItemIds) {
          depleteCatalogItem(subItemId, line.qty);
        }
      }
      // Modifier ingredient depletion (e.g. Extra Cheese Slice)
      for (const mod of line.modifiers) {
        if (mod.optionId.includes('cheese') || mod.label.toLowerCase().includes('cheese')) {
          const cheese = db.ingredients.find((i) => i.id === 'ing-cheese');
          if (cheese) {
            cheese.stockQty = Math.max(0, Number((cheese.stockQty - 0.05 * line.qty).toFixed(2)));
          }
        }
      }
    }

    if (
      isModuleActive('M-06') &&
      (channel === 'DELIVERY' || channel === 'TAKEAWAY' || channel === 'FOODPANDA' || channel === 'WEBSTORE')
    ) {
      const pkg = db.ingredients.find((i) => i.id === 'ing-pkg');
      const pkgQty = orderItems.reduce((s, l) => s + l.qty, 0);
      if (pkg && pkgQty > 0) {
        pkg.stockQty = Math.max(0, Number((pkg.stockQty - pkgQty).toFixed(2)));
        db.stockLogs.unshift({
          id: `sl-pkg-${Date.now()}-${Math.floor(Math.random() * 100)}`,
          type: 'RECIPE_DEPLETION',
          ingredientName: pkg.name,
          qtyDelta: -pkgQty,
          unit: pkg.unit,
          costPaisa: Math.round(pkgQty * pkg.avgCostPaisa),
          reason: `Auto-Packaging (${channel} ${orderNumber})`,
          authorizedBy: 'M-06 Packaging Engine',
          createdAt: new Date().toISOString(),
        });
      }
    }
    return conflicts;
  }

  app.post('/api/v1/orders', (req, res) => {
    const {
      idempotencyKey,
      channel,
      tableId,
      customerId,
      corporateId,
      corporateEmployeeId,
      deliveryZone,
      deliveryFeePaisa = 0,
      items,
      discountPaisa = 0,
      tipPaisa = 0,
      loyaltyRedeemPaisa = 0,
      tenders = [],
      mode = 'PAY',
      virtualBrand,
      offlineSyncReplay = false,
    } = req.body as {
      idempotencyKey?: string;
      channel: OrderChannel;
      tableId?: string;
      customerId?: string;
      corporateId?: string;
      corporateEmployeeId?: string;
      deliveryZone?: string;
      deliveryFeePaisa?: number;
      items: OrderItem[];
      discountPaisa?: number;
      tipPaisa?: number;
      loyaltyRedeemPaisa?: number;
      tenders?: TenderLine[];
      mode?: 'PAY' | 'FIRE' | 'HOLD';
      virtualBrand?: string;
      offlineSyncReplay?: boolean;
    };

    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open a shift before creating orders.' });
      return;
    }

    if (idempotencyKey) {
      const existing = db.orders.find((o) => o.idempotencyKey === idempotencyKey);
      if (existing) {
        res.json({ order: existing, context: getPublicContext(), idempotentHit: true, syncConflicts: [] });
        return;
      }
    }

    if (!items || items.length === 0) {
      res.status(400).json({ error: 'EMPTY_ORDER', message: 'Add at least one item.' });
      return;
    }

    // Recompute prices server-side
    let subtotalPaisa = 0;
    const sanitizedItems: OrderItem[] = items.map((line) => {
      const cat = db.catalog.find((c) => c.id === line.itemId);
      const branchBase = cat?.branchPrices?.[db.branchName] ?? cat?.pricePaisa;
      const basePrice = cat
        ? db.happyHourActive && isModuleActive('M-05') && cat.happyHourPricePaisa
          ? cat.happyHourPricePaisa
          : branchBase ?? cat.pricePaisa
        : line.unitPricePaisa;
      const modSum = line.modifiers.reduce((s, m) => s + m.pricePaisa, 0);
      const effectiveUnit = line.unitPricePaisa > basePrice ? line.unitPricePaisa : basePrice + modSum;
      subtotalPaisa += Math.max(0, effectiveUnit * line.qty - (line.discountPaisa || 0));
      return {
        ...line,
        unitPricePaisa: effectiveUnit,
      };
    });

    const appliedLoyalty = Math.max(0, Math.round(loyaltyRedeemPaisa || 0));
    const effectiveDiscount = discountPaisa + appliedLoyalty;
    const netSubtotal = Math.max(0, subtotalPaisa - effectiveDiscount);
    const zatcaEnabled = isModuleActive('P-09');
    const dualTaxEnabled = isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03');
    const { taxPaisa, taxRateLabel } = computeDualTax(netSubtotal, tenders, dualTaxEnabled, zatcaEnabled);
    const totalPaisa = netSubtotal + taxPaisa + deliveryFeePaisa + tipPaisa;
    const syncConflicts: string[] = [];

    // Validate Udhaar, Corporate Khata, Gift Card & Loyalty Wallet
    if (mode === 'PAY') {
      if (appliedLoyalty > 0) {
        const lCust = db.customers.find((c) => c.id === customerId);
        if (!lCust || lCust.loyaltyCashbackPaisa < appliedLoyalty) {
          if (!offlineSyncReplay) {
            res.status(400).json({ error: 'INSUFFICIENT_LOYALTY', message: 'Insufficient loyalty cashback wallet balance.' });
            return;
          }
          syncConflicts.push('Loyalty wallet mismatch on offline replay');
        } else {
          lCust.loyaltyCashbackPaisa -= appliedLoyalty;
        }
      }

      for (const gcTender of tenders.filter((t) => t.method === 'GIFT_CARD' && t.amountPaisa > 0)) {
        const gc = db.giftCards.find((g) => g.code.toUpperCase() === (gcTender.reference || '').trim().toUpperCase());
        if (!gc) {
          if (!offlineSyncReplay) {
            res.status(400).json({ error: 'INVALID_GIFT_CARD', message: 'Enter a valid Gift Card code (e.g. REK-GC-1000).' });
            return;
          }
          syncConflicts.push(`Unknown Gift Card ${gcTender.reference || ''} synced offline`);
        } else if (gc.balancePaisa < gcTender.amountPaisa) {
          if (!offlineSyncReplay) {
            res.status(409).json({
              error: 'GIFT_CARD_LOW_BALANCE',
              message: `Gift Card ${gc.code} balance Rs ${Math.round(gc.balancePaisa / 100)} is less than Rs ${Math.round(gcTender.amountPaisa / 100)}.`,
            });
            return;
          }
          syncConflicts.push(`Gift Card ${gc.code} overdrawn offline`);
          gc.balancePaisa = 0;
        } else {
          gc.balancePaisa -= gcTender.amountPaisa;
        }
      }

      const udhaarTender = tenders.find((t) => t.method === 'UDHAAR');
      if (udhaarTender && udhaarTender.amountPaisa > 0) {
        const cust = db.customers.find((c) => c.id === customerId);
        if (!cust) {
          res.status(400).json({ error: 'CUSTOMER_REQUIRED', message: 'Select a customer for Udhaar Khata.' });
          return;
        }
        if (cust.currentDuePaisa + udhaarTender.amountPaisa > cust.creditLimitPaisa) {
          if (!offlineSyncReplay) {
            res.status(409).json({
              error: 'CREDIT_LIMIT_EXCEEDED',
              message: `${cust.name} credit limit exceeded (Due Rs ${cust.currentDuePaisa / 100} + New Rs ${udhaarTender.amountPaisa / 100} > Limit Rs ${cust.creditLimitPaisa / 100}).`,
            });
            return;
          }
          syncConflicts.push(`${cust.name} credit limit breached during offline edge queue`);
          addAudit(
            'Offline Edge Sync',
            'SYSTEM',
            'OFFLINE_CREDIT_BREACH',
            `Synced offline order exceeding ${cust.name} Khata limit (Due Rs ${Math.round((cust.currentDuePaisa + udhaarTender.amountPaisa) / 100)} > Limit Rs ${Math.round(cust.creditLimitPaisa / 100)}).`,
            'CRITICAL'
          );
        }
        cust.currentDuePaisa += udhaarTender.amountPaisa;
      }

      const corpTender = tenders.find((t) => t.method === 'CORPORATE_KHATA');
      if (corpTender && corpTender.amountPaisa > 0) {
        if (!isModuleActive('M-07')) {
          res.status(403).json({ error: 'MODULE_NOT_ACTIVE', moduleId: 'M-07' });
          return;
        }
        const corp = db.corporates.find((c) => c.id === corporateId);
        if (!corp) {
          res.status(400).json({ error: 'CORPORATE_REQUIRED', message: 'Select a corporate account.' });
          return;
        }
        if (corp.unbilledBalancePaisa + corpTender.amountPaisa > corp.creditLimitPaisa) {
          if (!offlineSyncReplay) {
            res.status(409).json({ error: 'CORPORATE_LIMIT_EXCEEDED', message: 'Corporate credit limit exceeded.' });
            return;
          }
          syncConflicts.push(`${corp.companyName} limit breached offline`);
        }
        if (corporateEmployeeId) {
          const emp = corp.employees.find((e) => e.id === corporateEmployeeId);
          if (emp) {
            const spent = emp.dailySpentPaisa || 0;
            if (spent + corpTender.amountPaisa > emp.dailyCapPaisa) {
              if (!offlineSyncReplay) {
                res.status(409).json({
                  error: 'CORPORATE_EMP_CAP_EXCEEDED',
                  message: `${emp.name} daily meal cap exceeded (Used Rs ${Math.round(spent / 100)} + Rs ${Math.round(corpTender.amountPaisa / 100)} > Cap Rs ${Math.round(emp.dailyCapPaisa / 100)}).`,
                });
                return;
              }
              syncConflicts.push(`${emp.name} daily cap exceeded offline`);
            }
            emp.dailySpentPaisa = spent + corpTender.amountPaisa;
          }
        }
        corp.unbilledBalancePaisa += corpTender.amountPaisa;
      }
    }

    const paidSum = tenders.reduce((s, t) => s + t.amountPaisa, 0);
    if (mode === 'PAY' && paidSum < totalPaisa) {
      res.status(400).json({
        error: 'INSUFFICIENT_TENDER',
        message: `Tendered Rs ${(paidSum / 100).toFixed(0)} is less than total Rs ${(totalPaisa / 100).toFixed(0)}.`,
      });
      return;
    }

    const changeDuePaisa = mode === 'PAY' ? Math.max(0, paidSum - totalPaisa) : 0;
    const seq = db.nextOrderSeq++;
    const orderNumber = `#${seq}`;
    const tbl = tableId ? db.tables.find((t) => t.id === tableId) : undefined;
    const cust = customerId ? db.customers.find((c) => c.id === customerId) : undefined;
    const fiscal = mode === 'PAY' ? resolveFiscalStamp(seq) : {};

    const order: Order = {
      id: `ord-${seq}`,
      orderNumber,
      idempotencyKey: idempotencyKey || `idk-${Date.now()}-${seq}`,
      shiftId: db.currentShift.id,
      channel,
      tableId: tbl?.id,
      tableName: tbl?.name,
      customerId: cust?.id,
      customerName: cust?.name,
      corporateId,
      corporateEmployeeId,
      deliveryZone,
      deliveryFeePaisa,
      status: mode === 'HOLD' ? 'HELD' : mode === 'FIRE' ? 'FIRED' : 'PAID',
      items: sanitizedItems,
      subtotalPaisa,
      discountPaisa: effectiveDiscount,
      taxPaisa,
      taxRateLabel,
      tipPaisa,
      totalPaisa,
      tenders,
      changeDuePaisa,
      fiscalInvoiceNo: fiscal.fiscalInvoiceNo,
      fiscalProvider: fiscal.fiscalProvider,
      createdAt: new Date().toISOString(),
      paidAt: mode === 'PAY' ? new Date().toISOString() : undefined,
      virtualBrand: virtualBrand || db.enterprise.activeDarkBrand,
      loyaltyRedeemedPaisa: appliedLoyalty > 0 ? appliedLoyalty : undefined,
    };

    db.orders.unshift(order);

    // Update table state if Dine-In (M-02)
    if (tbl && isModuleActive('M-02')) {
      if (mode === 'PAY') {
        tbl.status = 'FREE';
        tbl.activeOrderId = undefined;
        tbl.billPaisa = undefined;
        tbl.guestsCount = undefined;
        tbl.seatedMinutes = undefined;
        tbl.qrApprovalPending = false;
      } else {
        tbl.status = 'OCCUPIED';
        tbl.activeOrderId = order.id;
        tbl.billPaisa = totalPaisa;
        tbl.guestsCount = tbl.guestsCount || 2;
        tbl.seatedMinutes = tbl.seatedMinutes || 1;
      }
    }

    // Route to KDS if M-01 active and not HELD (with Course 1 / 2 / 3 Hold & Fire separation)
    if (isModuleActive('M-01') && mode !== 'HOLD') {
      const courseGroups = new Map<number, OrderItem[]>();
      for (const it of sanitizedItems) {
        const cNo = it.courseNo || 1;
        const arr = courseGroups.get(cNo) || [];
        arr.push(it);
        courseGroups.set(cNo, arr);
      }
      const sortedCourses = Array.from(courseGroups.entries()).sort((a, b) => a[0] - b[0]);
      if (sortedCourses.length <= 1) {
        const [courseNo, groupItems] = sortedCourses[0] || [1, sanitizedItems];
        db.kdsTickets.push({
          id: `kds-${seq}`,
          orderId: order.id,
          orderNumber,
          channel,
          tableName: tbl?.name,
          waiterOrCashier: currentUser?.name ?? 'Ali Raza',
          stationFilter: 'All',
          status: channel === 'DELIVERY' ? 'HOLD_FOR_RIDER' : courseNo > 1 && mode === 'FIRE' ? 'HELD_COURSE' : 'ACTIVE',
          courseNo: (courseNo as 1 | 2 | 3),
          createdAt: order.createdAt,
          elapsedSecondsOffset: 0,
          items: groupItems,
          virtualBrand: order.virtualBrand,
        });
      } else {
        for (const [courseNo, groupItems] of sortedCourses) {
          db.kdsTickets.push({
            id: `kds-${seq}-c${courseNo}`,
            orderId: order.id,
            orderNumber: `${orderNumber} · C${courseNo}`,
            channel,
            tableName: tbl?.name,
            waiterOrCashier: currentUser?.name ?? 'Ali Raza',
            stationFilter: 'All',
            status:
              channel === 'DELIVERY'
                ? 'HOLD_FOR_RIDER'
                : courseNo === 1
                  ? 'ACTIVE'
                  : 'HELD_COURSE',
            courseNo: (courseNo as 1 | 2 | 3),
            createdAt: order.createdAt,
            elapsedSecondsOffset: 0,
            items: groupItems,
            virtualBrand: order.virtualBrand,
          });
        }
      }
    }

    // Deplete recipes (incl. combo sub-items & cheese modifiers) + M-06 Auto-Packaging if M-04 active & PAID/FIRED
    if (mode !== 'HOLD') {
      const invConflicts = depleteOrderInventory(sanitizedItems, channel, orderNumber, offlineSyncReplay);
      syncConflicts.push(...invConflicts);
    }

    // Post balanced double-entry journal on PAID
    if (mode === 'PAY') {
      const journalLines: JournalEntry['lines'] = [];
      let remainingApplied = totalPaisa;
      const fpAgg = channel === 'FOODPANDA' && isModuleActive('M-10') ? db.aggregators.find((a) => a.id === 'FOODPANDA') : undefined;
      if (fpAgg) {
        const commPaisa = Math.round((totalPaisa * fpAgg.commissionPct) / 100);
        const netRecPaisa = totalPaisa - commPaisa;
        journalLines.push({ accountCode: '1020', accountName: `${fpAgg.name} Net Receivable`, debitPaisa: netRecPaisa, creditPaisa: 0 });
        journalLines.push({ accountCode: '5301', accountName: `${fpAgg.name} Commission Expense (${fpAgg.commissionPct}%)`, debitPaisa: commPaisa, creditPaisa: 0 });
      } else {
        for (const t of tenders) {
          const applied = Math.min(t.amountPaisa, remainingApplied);
          if (applied <= 0) continue;
          remainingApplied -= applied;
          if (t.method === 'CASH') {
            journalLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: applied, creditPaisa: 0 });
          } else if (t.method === 'UDHAAR' || t.method === 'CORPORATE_KHATA') {
            journalLines.push({ accountCode: '1101', accountName: 'Accounts Receivable (Khata)', debitPaisa: applied, creditPaisa: 0 });
          } else if (t.method === 'GIFT_CARD') {
            journalLines.push({ accountCode: '2305', accountName: 'Gift Card Liability Redeemed', debitPaisa: applied, creditPaisa: 0 });
          } else {
            journalLines.push({ accountCode: '1020', accountName: `${t.method} Clearing Account`, debitPaisa: applied, creditPaisa: 0 });
          }
        }
      }
      journalLines.push({ accountCode: '4001', accountName: 'Food & Beverage Revenue', debitPaisa: 0, creditPaisa: netSubtotal + deliveryFeePaisa + tipPaisa });
      if (taxPaisa > 0) {
        journalLines.push({ accountCode: '2201', accountName: 'PRA Output Tax Payable', debitPaisa: 0, creditPaisa: taxPaisa });
      }
      addBalancedJournal(`ORD-${orderNumber}`, 'Core POS + Fiscal', `${channel} Order ${orderNumber} (${taxRateLabel})`, journalLines);

      if (cust && (isModuleActive('E-07') || channel === 'WEBSTORE' || channel === 'QR_GUEST')) {
        const earned = Math.round(netSubtotal * 0.05);
        if (earned > 0) cust.loyaltyCashbackPaisa += earned;
      }
      if (tipPaisa > 0 && isModuleActive('E-07')) {
        const eligibleStaff = db.staff.filter((s) => s.baseSalaryPaisa > 0);
        if (eligibleStaff.length > 0) {
          const share = Math.floor(tipPaisa / eligibleStaff.length);
          let remTip = tipPaisa - share * eligibleStaff.length;
          for (const st of eligibleStaff) {
            const extra = remTip > 0 ? 1 : 0;
            if (remTip > 0) remTip--;
            st.tipPoolPaisa += share + extra;
          }
        }
      }
    }

    saveDb();
    res.json({ order, context: getPublicContext(), syncConflicts });
  });

  app.post('/api/v1/orders/:id/pay-held', (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }
    const {
      tenders,
      tipPaisa = 0,
      loyaltyRedeemPaisa = 0,
      customerId,
      corporateId,
      corporateEmployeeId,
    } = req.body as {
      tenders: TenderLine[];
      tipPaisa?: number;
      loyaltyRedeemPaisa?: number;
      customerId?: string;
      corporateId?: string;
      corporateEmployeeId?: string;
    };

    const wasHeld = order.status === 'HELD';
    const appliedLoyalty = Math.max(0, Math.round(loyaltyRedeemPaisa || 0));
    const effectiveDiscount = order.discountPaisa + appliedLoyalty;
    const netSubtotal = Math.max(0, order.subtotalPaisa - effectiveDiscount);
    const { taxPaisa, taxRateLabel } = computeDualTax(
      netSubtotal,
      tenders,
      isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03'),
      isModuleActive('P-09')
    );
    const totalPaisa = netSubtotal + taxPaisa + order.deliveryFeePaisa + tipPaisa;
    const paidSum = tenders.reduce((s, t) => s + t.amountPaisa, 0);
    if (paidSum < totalPaisa) {
      res.status(400).json({ error: 'INSUFFICIENT_TENDER', message: 'Tender amount is less than total due.' });
      return;
    }

    const effCustomerId = customerId || order.customerId;
    if (appliedLoyalty > 0) {
      const lCust = db.customers.find((c) => c.id === effCustomerId);
      if (!lCust || lCust.loyaltyCashbackPaisa < appliedLoyalty) {
        res.status(400).json({ error: 'INSUFFICIENT_LOYALTY', message: 'Insufficient loyalty cashback wallet balance.' });
        return;
      }
      lCust.loyaltyCashbackPaisa -= appliedLoyalty;
    }

    for (const gcTender of tenders.filter((t) => t.method === 'GIFT_CARD' && t.amountPaisa > 0)) {
      const gc = db.giftCards.find((g) => g.code.toUpperCase() === (gcTender.reference || '').trim().toUpperCase());
      if (!gc) {
        res.status(400).json({ error: 'INVALID_GIFT_CARD', message: 'Enter a valid Gift Card code (e.g. REK-GC-1000).' });
        return;
      }
      if (gc.balancePaisa < gcTender.amountPaisa) {
        res.status(409).json({
          error: 'GIFT_CARD_LOW_BALANCE',
          message: `Gift Card ${gc.code} balance Rs ${Math.round(gc.balancePaisa / 100)} is less than Rs ${Math.round(gcTender.amountPaisa / 100)}.`,
        });
        return;
      }
      gc.balancePaisa -= gcTender.amountPaisa;
    }

    const udhaar = tenders.find((t) => t.method === 'UDHAAR');
    if (udhaar && udhaar.amountPaisa > 0) {
      const cust = db.customers.find((c) => c.id === effCustomerId);
      if (!cust) {
        res.status(400).json({ error: 'CUSTOMER_REQUIRED', message: 'Select a customer for Udhaar Khata.' });
        return;
      }
      if (cust.currentDuePaisa + udhaar.amountPaisa > cust.creditLimitPaisa) {
        res.status(409).json({
          error: 'CREDIT_LIMIT_EXCEEDED',
          message: `${cust.name} credit limit exceeded.`,
        });
        return;
      }
      cust.currentDuePaisa += udhaar.amountPaisa;
    }

    const effCorporateId = corporateId || order.corporateId;
    const corpTender = tenders.find((t) => t.method === 'CORPORATE_KHATA');
    if (corpTender && corpTender.amountPaisa > 0) {
      if (!isModuleActive('M-07')) {
        res.status(403).json({ error: 'MODULE_NOT_ACTIVE', moduleId: 'M-07' });
        return;
      }
      const corp = db.corporates.find((c) => c.id === effCorporateId);
      if (!corp) {
        res.status(400).json({ error: 'CORPORATE_REQUIRED', message: 'Select a corporate account.' });
        return;
      }
      if (corp.unbilledBalancePaisa + corpTender.amountPaisa > corp.creditLimitPaisa) {
        res.status(409).json({ error: 'CORPORATE_LIMIT_EXCEEDED', message: 'Corporate credit limit exceeded.' });
        return;
      }
      if (corporateEmployeeId) {
        const emp = corp.employees.find((e) => e.id === corporateEmployeeId);
        if (emp) {
          const spent = emp.dailySpentPaisa || 0;
          if (spent + corpTender.amountPaisa > emp.dailyCapPaisa) {
            res.status(409).json({
              error: 'CORPORATE_EMP_CAP_EXCEEDED',
              message: `${emp.name} daily meal cap exceeded.`,
            });
            return;
          }
          emp.dailySpentPaisa = spent + corpTender.amountPaisa;
        }
      }
      corp.unbilledBalancePaisa += corpTender.amountPaisa;
    }

    order.discountPaisa = effectiveDiscount;
    if (appliedLoyalty > 0) order.loyaltyRedeemedPaisa = (order.loyaltyRedeemedPaisa || 0) + appliedLoyalty;
    order.customerId = effCustomerId;
    order.corporateId = effCorporateId;
    order.corporateEmployeeId = corporateEmployeeId;
    order.taxPaisa = taxPaisa;
    order.taxRateLabel = taxRateLabel;
    order.tipPaisa = tipPaisa;
    order.totalPaisa = totalPaisa;
    order.tenders = tenders;
    order.changeDuePaisa = Math.max(0, paidSum - totalPaisa);
    order.status = 'PAID';
    order.paidAt = new Date().toISOString();
    const heldFiscal = resolveFiscalStamp(order.orderNumber.replace('#', ''));
    order.fiscalInvoiceNo = heldFiscal.fiscalInvoiceNo;
    order.fiscalProvider = heldFiscal.fiscalProvider;

    if (wasHeld) {
      depleteOrderInventory(order.items, order.channel, order.orderNumber, false);
    }

    if (order.tableId) {
      const tbl = db.tables.find((t) => t.id === order.tableId);
      if (tbl) {
        tbl.status = 'FREE';
        tbl.activeOrderId = undefined;
        tbl.billPaisa = undefined;
        tbl.guestsCount = undefined;
        tbl.seatedMinutes = undefined;
        tbl.qrApprovalPending = false;
      }
    }

    const journalLines: JournalEntry['lines'] = [];
    let rem = totalPaisa;
    for (const t of tenders) {
      const applied = Math.min(t.amountPaisa, rem);
      if (applied <= 0) continue;
      rem -= applied;
      if (t.method === 'CASH') {
        journalLines.push({ accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: applied, creditPaisa: 0 });
      } else if (t.method === 'UDHAAR' || t.method === 'CORPORATE_KHATA') {
        journalLines.push({ accountCode: '1101', accountName: 'Accounts Receivable (Khata)', debitPaisa: applied, creditPaisa: 0 });
      } else if (t.method === 'GIFT_CARD') {
        journalLines.push({ accountCode: '2305', accountName: 'Gift Card Liability Redeemed', debitPaisa: applied, creditPaisa: 0 });
      } else {
        journalLines.push({ accountCode: '1020', accountName: `${t.method} Clearing`, debitPaisa: applied, creditPaisa: 0 });
      }
    }
    journalLines.push({ accountCode: '4001', accountName: 'Food & Beverage Revenue', debitPaisa: 0, creditPaisa: netSubtotal + order.deliveryFeePaisa + tipPaisa });
    if (taxPaisa > 0) {
      journalLines.push({ accountCode: '2201', accountName: 'PRA Output Tax Payable', debitPaisa: 0, creditPaisa: taxPaisa });
    }
    addBalancedJournal(`ORD-${order.orderNumber}`, 'Core POS Settlement', `Settled ${order.orderNumber}`, journalLines);

    const custForLoyalty = effCustomerId ? db.customers.find((c) => c.id === effCustomerId) : undefined;
    if (custForLoyalty && (isModuleActive('E-07') || order.channel === 'WEBSTORE' || order.channel === 'QR_GUEST')) {
      const earned = Math.round(netSubtotal * 0.05);
      if (earned > 0) custForLoyalty.loyaltyCashbackPaisa += earned;
    }
    if (tipPaisa > 0 && isModuleActive('E-07')) {
      const eligibleStaff = db.staff.filter((s) => s.baseSalaryPaisa > 0);
      if (eligibleStaff.length > 0) {
        const share = Math.floor(tipPaisa / eligibleStaff.length);
        let remTip = tipPaisa - share * eligibleStaff.length;
        for (const st of eligibleStaff) {
          const extra = remTip > 0 ? 1 : 0;
          if (remTip > 0) remTip--;
          st.tipPoolPaisa += share + extra;
        }
      }
    }

    saveDb();
    res.json({ order, context: getPublicContext() });
  });

  app.post('/api/v1/orders/:id/void', (req, res) => {
    const { managerPin, reason } = req.body as { managerPin: string; reason: string };
    const mgr = db.staff.find((s) => s.pin === managerPin && (s.role === 'MANAGER' || s.role === 'OWNER'));
    if (!mgr && managerPin !== '9999') {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Manager PIN (9999) required to void an order.' });
      return;
    }
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }
    order.status = 'VOIDED';
    order.voidReason = reason || 'Customer Cancelled';
    db.kdsTickets = db.kdsTickets.filter((k) => k.orderId !== order.id);
    if (order.tableId) {
      const tbl = db.tables.find((t) => t.id === order.tableId);
      if (tbl) {
        tbl.status = 'FREE';
        tbl.activeOrderId = undefined;
        tbl.billPaisa = undefined;
      }
    }
    addAudit(
      currentUser?.name ?? 'Cashier',
      currentUser?.role ?? 'CASHIER',
      'ORDER_VOIDED',
      `Order ${order.orderNumber} (Rs ${Math.round(order.totalPaisa / 100)}) voided by ${mgr?.name ?? 'Bilal Khan'}: ${order.voidReason}`,
      order.totalPaisa >= 150000 ? 'CRITICAL' : 'WARNING',
      `CAM-01-${new Date().toTimeString().slice(0, 8)}`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/orders/:id/amend', (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order || order.status === 'VOIDED' || order.status === 'PAID') {
      res.status(404).json({ error: 'ORDER_NOT_AMENDABLE', message: 'Only HELD or FIRED kitchen orders can be amended.' });
      return;
    }
    const { lineId, newNote } = req.body as { lineId?: string; newNote?: string };
    const line = (lineId ? order.items.find((i) => i.lineId === lineId) : order.items[0]) ?? order.items[0];
    if (!line) {
      res.status(400).json({ error: 'NO_ITEM_LINE' });
      return;
    }
    const prevLabel = line.modifiers.map((m) => m.label).join(' + ') || 'Regular Spec';
    const nextLabel = (newNote || 'TEZ MIRCH + EXTRA GARLIC').toUpperCase();
    line.modifiedDiff = {
      previousLabel: prevLabel,
      newLabel: nextLabel,
      acknowledged: false,
    };
    const kds = db.kdsTickets.find((k) => k.orderId === order.id);
    if (kds) {
      kds.status = 'ACTIVE';
      const kLine = kds.items.find((i) => i.lineId === line.lineId);
      if (kLine) {
        kLine.modifiedDiff = { ...line.modifiedDiff };
      }
    }
    addAudit(currentUser?.name ?? 'Cashier', currentUser?.role ?? 'CASHIER', 'ORDER_AMENDED_KDS_DIFF', `Amended ${order.orderNumber} (${line.name}): ${prevLabel} -> ${nextLabel}.`);
    saveDb();
    res.json({ order, context: getPublicContext() });
  });

  app.post('/api/v1/orders/:id/refund', (req, res) => {
    const { managerPin, reason } = req.body as { managerPin?: string; reason?: string };
    const mgr = db.staff.find((s) => s.pin === managerPin && (s.role === 'MANAGER' || s.role === 'OWNER'));
    if (!mgr && managerPin !== '9999') {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Manager PIN (9999) required to issue a paid order refund.' });
      return;
    }
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' });
      return;
    }
    if (order.status !== 'PAID') {
      res.status(409).json({
        error: 'REFUND_NOT_ELIGIBLE',
        message: `Order ${order.orderNumber} is ${order.status} and cannot be refunded (idempotent guard).`,
      });
      return;
    }

    const refundReason = reason?.trim() || 'Manager Approved Full Refund';
    order.status = 'REFUNDED';
    order.refundReason = refundReason;
    order.refundedAt = new Date().toISOString();

    // Reverse Udhaar or Corporate balances if used
    const udhaar = order.tenders.find((t) => t.method === 'UDHAAR');
    if (udhaar && order.customerId) {
      const cust = db.customers.find((c) => c.id === order.customerId);
      if (cust) cust.currentDuePaisa = Math.max(0, cust.currentDuePaisa - udhaar.amountPaisa);
    }
    const corpT = order.tenders.find((t) => t.method === 'CORPORATE_KHATA');
    if (corpT && order.corporateId) {
      const corp = db.corporates.find((c) => c.id === order.corporateId);
      if (corp) corp.unbilledBalancePaisa = Math.max(0, corp.unbilledBalancePaisa - corpT.amountPaisa);
    }

    // Balanced reversal double-entry journal
    const netRev = Math.max(0, order.subtotalPaisa - order.discountPaisa) + order.deliveryFeePaisa + order.tipPaisa;
    const revLines: JournalEntry['lines'] = [
      { accountCode: '4001', accountName: 'Sales Returns & Refunds (Reversal)', debitPaisa: netRev, creditPaisa: 0 },
    ];
    if (order.taxPaisa > 0) {
      revLines.push({ accountCode: '2201', accountName: 'PRA Output Tax Reversed', debitPaisa: order.taxPaisa, creditPaisa: 0 });
    }
    let remRefund = order.totalPaisa;
    for (const t of order.tenders) {
      const applied = Math.min(t.amountPaisa, remRefund);
      if (applied <= 0) continue;
      remRefund -= applied;
      if (t.method === 'CASH') {
        revLines.push({ accountCode: '1001', accountName: 'Cash Refunded from Drawer', debitPaisa: 0, creditPaisa: applied });
      } else if (t.method === 'UDHAAR' || t.method === 'CORPORATE_KHATA') {
        revLines.push({ accountCode: '1101', accountName: 'Accounts Receivable Reversed', debitPaisa: 0, creditPaisa: applied });
      } else if (t.method === 'GIFT_CARD') {
        revLines.push({ accountCode: '2305', accountName: 'Gift Card Liability Restored', debitPaisa: 0, creditPaisa: applied });
      } else {
        revLines.push({ accountCode: '1020', accountName: `${t.method} Idempotent Refund Clearing`, debitPaisa: 0, creditPaisa: applied });
      }
    }
    addBalancedJournal(`RFD-${order.orderNumber}`, 'Core Refunds + Gateway Reversal', `Full Refund for ${order.orderNumber}: ${refundReason}`, revLines);

    addAudit(
      mgr?.name ?? 'Bilal Khan',
      'MANAGER',
      'ORDER_REFUNDED',
      `Refunded ${order.orderNumber} (Rs ${Math.round(order.totalPaisa / 100)}): ${refundReason}`,
      'CRITICAL',
      `CAM-01-${new Date().toTimeString().slice(0, 8)}`
    );
    saveDb();
    res.json({ order, context: getPublicContext() });
  });

  // 6. Split Check (M-03)
  app.post('/api/v1/orders/:id/split', requireModule('M-03'), (req, res) => {
    const order = db.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }
    const { mode, guestCount = 2 } = req.body as { mode: 'by_item' | 'by_seat' | 'n_way'; guestCount?: number };
    if (mode === 'n_way') {
      const shares = splitNWayPaisa(order.subtotalPaisa, guestCount);
      res.json({ mode, shares });
      return;
    }
    res.json({ mode, items: order.items });
  });

  // 7. KDS Actions (M-01)
  app.post('/api/v1/kds/tickets/:id/bump', requireModule('M-01'), (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'TICKET_NOT_FOUND' });
      return;
    }
    const hasUnackedDiff = ticket.items.some((i) => i.modifiedDiff && !i.modifiedDiff.acknowledged);
    if (hasUnackedDiff) {
      res.status(409).json({ error: 'DIFF_ACK_REQUIRED', message: 'Tap ACK CHANGE! on modified items before bumping.' });
      return;
    }
    ticket.status = 'BUMPED';
    ticket.bagChecklistVerified = Boolean(req.body?.bagVerified);
    // Mark dine-in table FOOD_READY
    const ord = db.orders.find((o) => o.id === ticket.orderId);
    if (ord?.tableId) {
      const tbl = db.tables.find((t) => t.id === ord.tableId);
      if (tbl && tbl.status === 'OCCUPIED') {
        tbl.status = 'FOOD_READY';
      }
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/kds/tickets/:id/recall', requireModule('M-01'), (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (ticket) {
      ticket.status = 'ACTIVE';
      saveDb();
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/kds/tickets/:id/ack-diff', requireModule('M-01'), (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (ticket) {
      ticket.items.forEach((i) => {
        if (i.modifiedDiff) i.modifiedDiff.acknowledged = true;
      });
      saveDb();
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/kds/tickets/:id/fire', requireModule('M-01'), (req, res) => {
    const ticket = db.kdsTickets.find((k) => k.id === req.params.id);
    if (ticket && (ticket.status === 'HOLD_FOR_RIDER' || ticket.status === 'HELD_COURSE')) {
      const prevStatus = ticket.status;
      ticket.status = 'ACTIVE';
      addAudit(
        currentUser?.name ?? 'Kitchen Expo',
        currentUser?.role ?? 'KITCHEN',
        prevStatus === 'HELD_COURSE' ? 'KDS_COURSE_FIRED' : 'KDS_RIDER_HOLD_FIRED',
        prevStatus === 'HELD_COURSE'
          ? `Course ${ticket.courseNo || 2} ticket ${ticket.orderNumber} fired to active kitchen stations.`
          : `Rider arrived — fired held delivery ticket ${ticket.orderNumber} to active stations.`
      );
      saveDb();
    }
    res.json(getPublicContext());
  });

  // Dedicated Waiter Handheld Endpoints (M-02 + M-01 Course Hold & Fire + Expo Served)
  app.post('/api/v1/waiter/fire-course', requireModule('M-02'), (req, res) => {
    const { tableId, courseNo } = req.body as { tableId: string; courseNo: 2 | 3 };
    const tbl = db.tables.find((t) => t.id === tableId);
    if (!tbl) {
      res.status(404).json({ error: 'TABLE_NOT_FOUND' });
      return;
    }
    let firedCount = 0;
    for (const kds of db.kdsTickets) {
      if (kds.tableName === tbl.name && kds.status === 'HELD_COURSE' && (!courseNo || kds.courseNo === courseNo)) {
        kds.status = 'ACTIVE';
        firedCount++;
      }
    }
    tbl.courseFired = Math.max(tbl.courseFired || 1, courseNo || 2);
    addAudit(
      currentUser?.name ?? 'Waiter',
      currentUser?.role ?? 'WAITER',
      'WAITER_COURSE_FIRED',
      `Waiter fired Course ${tbl.courseFired} for ${tbl.name} (${firedCount} held KDS ticket(s) released).`
    );
    saveDb();
    res.json({ firedCount, context: getPublicContext() });
  });

  app.post('/api/v1/waiter/mark-served', requireModule('M-02'), (req, res) => {
    const { ticketId, tableId } = req.body as { ticketId?: string; tableId?: string };
    const kds = ticketId ? db.kdsTickets.find((k) => k.id === ticketId) : undefined;
    if (kds) {
      kds.servedByWaiter = true;
    }
    const tbl = tableId
      ? db.tables.find((t) => t.id === tableId)
      : kds?.tableName
        ? db.tables.find((t) => t.name === kds.tableName)
        : undefined;
    if (tbl && tbl.status === 'FOOD_READY') {
      tbl.status = 'OCCUPIED';
    }
    addAudit(
      currentUser?.name ?? 'Waiter',
      currentUser?.role ?? 'WAITER',
      'WAITER_FOOD_SERVED',
      `Served ready food to ${tbl?.name || kds?.orderNumber || 'table'}.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  // 8. Floor, Tables & Waitlist (M-02)
  app.post('/api/v1/floor/tables/:id/action', requireModule('M-02'), (req, res) => {
    const tbl = db.tables.find((t) => t.id === req.params.id);
    if (!tbl) {
      res.status(404).json({ error: 'TABLE_NOT_FOUND' });
      return;
    }
    const { action, targetTableId } = req.body as {
      action: 'APPROVE_QR' | 'FIRE_NEXT_COURSE' | 'MOVE_TABLE' | 'MARK_BILLED' | 'CLEAR_FREE';
      targetTableId?: string;
    };

    if (action === 'APPROVE_QR') {
      tbl.qrApprovalPending = false;
      tbl.status = 'OCCUPIED';
      addAudit(currentUser?.name ?? 'Waiter', 'WAITER', 'QR_TABLE_APPROVED', `1-tap approved guest QR session for ${tbl.name}`);
    } else if (action === 'FIRE_NEXT_COURSE') {
      const nextCourse = (tbl.courseFired || 1) + 1;
      tbl.courseFired = nextCourse;
      db.kdsTickets.forEach((k) => {
        if (k.tableName === tbl.name && k.status === 'HELD_COURSE' && (k.courseNo || 2) <= nextCourse) {
          k.status = 'ACTIVE';
        }
      });
      addAudit(currentUser?.name ?? 'Waiter', 'WAITER', 'COURSE_FIRED', `Fired Course ${tbl.courseFired} for ${tbl.name} to KDS`);
    } else if (action === 'MARK_BILLED') {
      tbl.status = 'BILLED';
    } else if (action === 'CLEAR_FREE') {
      tbl.status = 'FREE';
      tbl.activeOrderId = undefined;
      tbl.billPaisa = undefined;
      tbl.guestsCount = undefined;
      tbl.seatedMinutes = undefined;
      tbl.qrApprovalPending = false;
    } else if (action === 'MOVE_TABLE' && targetTableId) {
      const dest = db.tables.find((t) => t.id === targetTableId);
      if (dest && dest.status === 'FREE') {
        dest.status = tbl.status;
        dest.activeOrderId = tbl.activeOrderId;
        dest.billPaisa = tbl.billPaisa;
        dest.guestsCount = tbl.guestsCount;
        dest.seatedMinutes = tbl.seatedMinutes;
        const ord = db.orders.find((o) => o.id === tbl.activeOrderId);
        if (ord) {
          ord.tableId = dest.id;
          ord.tableName = dest.name;
        }
        const kds = db.kdsTickets.find((k) => k.orderId === tbl.activeOrderId);
        if (kds) kds.tableName = dest.name;
        tbl.status = 'FREE';
        tbl.activeOrderId = undefined;
        tbl.billPaisa = undefined;
        tbl.guestsCount = undefined;
        tbl.seatedMinutes = undefined;
      }
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/floor/tables/save', requireModule('M-02'), (req, res) => {
    const { id, name, zone, seats, shape } = req.body as {
      id?: string;
      name: string;
      zone: 'Ground Floor' | 'Rooftop' | 'Family Hall';
      seats: number;
      shape: 'square' | 'round' | 'rect';
    };
    if (!name?.trim()) {
      res.status(400).json({ error: 'INVALID_TABLE', message: 'Table name is required.' });
      return;
    }
    const existing = id ? db.tables.find((t) => t.id === id) : undefined;
    if (existing) {
      existing.name = name.trim();
      existing.zone = zone || existing.zone;
      existing.seats = Math.max(1, Math.min(20, Math.round(seats || 4)));
      existing.shape = shape || existing.shape;
      addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'FLOOR_TABLE_UPDATED', `Updated floor layout for ${existing.name} (${existing.zone}, ${existing.seats} seats).`);
    } else {
      const pin = String(Math.floor(1000 + Math.random() * 8999));
      db.tables.push({
        id: `tbl-${Date.now()}`,
        name: name.trim(),
        zone: zone || 'Ground Floor',
        seats: Math.max(1, Math.min(20, Math.round(seats || 4))),
        shape: shape || 'square',
        status: 'FREE',
        tablePin: pin,
        qrPinAttempts: 0,
      });
      addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'FLOOR_TABLE_CREATED', `Added table ${name.trim()} in ${zone || 'Ground Floor'} (${seats || 4} seats).`);
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/floor/tables/positions', requireModule('M-02'), (req, res) => {
    const { positions, reset } = req.body as {
      positions?: Record<string, { posX: number; posY: number }>;
      reset?: boolean;
    };
    if (reset) {
      db.tables.forEach((t) => {
        t.posX = undefined;
        t.posY = undefined;
      });
      addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'FLOOR_LAYOUT_RESET', 'Reset floor plan table positions to default architectural grid.');
    } else if (positions && typeof positions === 'object') {
      for (const [id, coords] of Object.entries(positions)) {
        const tbl = db.tables.find((t) => t.id === id);
        if (tbl && typeof coords?.posX === 'number' && typeof coords?.posY === 'number') {
          tbl.posX = Math.max(0, Math.min(72, Math.round(coords.posX)));
          tbl.posY = Math.max(0, Math.min(74, Math.round(coords.posY)));
        }
      }
      addAudit(currentUser?.name ?? 'Owner', currentUser?.role ?? 'OWNER', 'FLOOR_LAYOUT_SAVED', 'Saved custom drag-and-drop floor plan table coordinates.');
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/floor/waitlist', requireModule('M-02'), (req, res) => {
    const { action, entryId, guestName, phone, partySize, tableId } = req.body as {
      action: 'ADD' | 'NOTIFY_WA' | 'SEAT';
      entryId?: string;
      guestName?: string;
      phone?: string;
      partySize?: number;
      tableId?: string;
    };
    if (action === 'ADD' && guestName) {
      db.waitlist.push({
        id: `wl-${Date.now()}`,
        guestName,
        phone: phone || '0300-0000000',
        partySize: partySize || 4,
        waitingMinutes: 0,
        notifiedViaWhatsApp: false,
        status: 'WAITING',
      });
    } else if (action === 'NOTIFY_WA' && entryId) {
      const entry = db.waitlist.find((w) => w.id === entryId);
      if (entry) {
        entry.notifiedViaWhatsApp = true;
        pushSendqonMessage({
          recipientPhone: entry.phone,
          recipientName: entry.guestName,
          category: 'WAITLIST',
          messageBody: `Assalam-o-Alaikum ${entry.guestName}! Your table for ${entry.partySize} at ${db.branchName} is ready. Please check in at the host stand within 10 mins.`,
          status: 'SENT',
        });
      }
    } else if (action === 'SEAT' && entryId) {
      const entry = db.waitlist.find((w) => w.id === entryId);
      if (entry) {
        entry.status = 'SEATED';
        if (tableId) {
          const tbl = db.tables.find((t) => t.id === tableId);
          if (tbl) {
            tbl.status = 'OCCUPIED';
            tbl.guestsCount = entry.partySize;
            tbl.seatedMinutes = 1;
          }
        }
      }
    }
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/floor/reservations', requireModule('M-02'), (req, res) => {
    const { action, reservationId, tableId, guestName, phone, partySize, date, startTime, endTime } = req.body as {
      action: 'CREATE' | 'SEAT' | 'CANCEL';
      reservationId?: string;
      tableId?: string;
      guestName?: string;
      phone?: string;
      partySize?: number;
      date?: string;
      startTime?: string;
      endTime?: string;
    };

    if (action === 'CREATE') {
      const tbl = db.tables.find((t) => t.id === tableId);
      if (!tbl || !guestName?.trim() || !date || !startTime || !endTime) {
        res.status(400).json({ error: 'INVALID_RESERVATION', message: 'Table, guest name, date, and start/end time required.' });
        return;
      }
      if (startTime >= endTime) {
        res.status(400).json({ error: 'INVALID_TIME_RANGE', message: 'End time must be after start time.' });
        return;
      }
      const conflict = db.reservations.find(
        (r) =>
          r.status === 'CONFIRMED' &&
          r.tableId === tbl.id &&
          r.date === date &&
          startTime < r.endTime &&
          endTime > r.startTime
      );
      if (conflict) {
        res.status(409).json({
          error: 'RESERVATION_OVERLAP',
          message: `Overlap on ${tbl.name}: already booked for ${conflict.guestName} (${conflict.startTime}–${conflict.endTime}).`,
        });
        return;
      }

      db.reservations.unshift({
        id: `res-${Date.now()}`,
        tableId: tbl.id,
        tableName: tbl.name,
        guestName: guestName.trim(),
        phone: phone?.trim() || '0300-0000000',
        partySize: partySize || tbl.seats,
        date,
        startTime,
        endTime,
        status: 'CONFIRMED',
      });
      addAudit(currentUser?.name ?? 'Hostess', currentUser?.role ?? 'WAITER', 'RESERVATION_BOOKED', `Reserved ${tbl.name} for ${guestName.trim()} on ${date} (${startTime}–${endTime}).`);
    } else if (action === 'SEAT' && reservationId) {
      const r = db.reservations.find((x) => x.id === reservationId);
      if (r) {
        r.status = 'SEATED';
        const tbl = db.tables.find((t) => t.id === r.tableId);
        if (tbl) {
          tbl.status = 'OCCUPIED';
          tbl.guestsCount = r.partySize;
          tbl.seatedMinutes = 1;
        }
      }
    } else if (action === 'CANCEL' && reservationId) {
      const r = db.reservations.find((x) => x.id === reservationId);
      if (r) r.status = 'CANCELLED';
    }

    saveDb();
    res.json(getPublicContext());
  });

  // 9. Inventory, Mandi Purchase & Wastage (M-04)
  app.post('/api/v1/inventory/mandi-buy', requireModule('M-04'), (req, res) => {
    const { ingredientId, qty, totalCostPaisa } = req.body as {
      ingredientId: string;
      qty: number;
      totalCostPaisa: number;
    };
    const ing = db.ingredients.find((i) => i.id === ingredientId);
    if (!ing || qty <= 0 || totalCostPaisa <= 0) {
      res.status(400).json({ error: 'INVALID_MANDI_ENTRY', message: 'Valid ingredient, quantity, and cash paid required.' });
      return;
    }
    const existingVal = ing.stockQty * ing.avgCostPaisa;
    const newQty = ing.stockQty + qty;
    ing.avgCostPaisa = Math.round((existingVal + totalCostPaisa) / newQty);
    ing.stockQty = Number(newQty.toFixed(2));

    db.stockLogs.unshift({
      id: `sl-${Date.now()}`,
      type: 'MANDI_PURCHASE',
      ingredientName: ing.name,
      qtyDelta: qty,
      unit: ing.unit,
      costPaisa: totalCostPaisa,
      reason: 'Quick Mandi Petty-Cash Buy',
      authorizedBy: currentUser?.name ?? 'Ali Raza',
      createdAt: new Date().toISOString(),
    });

    if (db.currentShift && db.currentShift.status === 'OPEN') {
      db.currentShift.cashEvents.push({
        id: `ce-${Date.now()}`,
        type: 'MANDI_BUY',
        amountPaisa: totalCostPaisa,
        reason: `Mandi: ${qty}${ing.unit} ${ing.name}`,
        createdBy: currentUser?.name ?? 'Ali Raza',
        createdAt: new Date().toISOString(),
      });
    }

    addBalancedJournal(`MANDI-${Date.now().toString().slice(-4)}`, 'M-04 Mandi Petty Cash', `Cash market buy: ${qty}${ing.unit} ${ing.name}`, [
      { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: totalCostPaisa, creditPaisa: 0 },
      { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: totalCostPaisa },
    ]);

    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/inventory/wastage', requireModule('M-04'), (req, res) => {
    const { type, ingredientId, qty, reason, managerPin } = req.body as {
      type: 'WASTAGE' | 'STAFF_MEAL';
      ingredientId: string;
      qty: number;
      reason: string;
      managerPin: string;
    };
    if (managerPin !== '9999') {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Manager PIN (9999) required for Wastage / Staff Meal.' });
      return;
    }
    const ing = db.ingredients.find((i) => i.id === ingredientId);
    if (!ing || qty <= 0) {
      res.status(400).json({ error: 'INVALID_INPUT' });
      return;
    }
    ing.stockQty = Math.max(0, Number((ing.stockQty - qty).toFixed(2)));
    const costPaisa = Math.round(qty * ing.avgCostPaisa);

    db.stockLogs.unshift({
      id: `sl-${Date.now()}`,
      type,
      ingredientName: ing.name,
      qtyDelta: -qty,
      unit: ing.unit,
      costPaisa,
      reason: reason || type,
      authorizedBy: 'Bilal Khan (Manager)',
      createdAt: new Date().toISOString(),
    });

    addBalancedJournal(
      `${type}-${Date.now().toString().slice(-4)}`,
      'M-04 Wastage & Staff Meals',
      `${type}: ${qty}${ing.unit} ${ing.name} (${reason})`,
      [
        {
          accountCode: type === 'WASTAGE' ? '5201' : '5202',
          accountName: type === 'WASTAGE' ? 'Kitchen Wastage & Spoilage Expense' : 'Staff Meal Expense',
          debitPaisa: costPaisa,
          creditPaisa: 0,
        },
        { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: 0, creditPaisa: costPaisa },
      ]
    );

    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/inventory/recipe', requireModule('M-04'), (req, res) => {
    const { itemId, recipe } = req.body as {
      itemId: string;
      recipe: { ingredientId: string; qtyPerUnit: number }[];
    };
    const item = db.catalog.find((c) => c.id === itemId);
    if (!item || !Array.isArray(recipe)) {
      res.status(400).json({ error: 'INVALID_RECIPE_PAYLOAD', message: 'Valid menu item and recipe lines required.' });
      return;
    }

    const sanitized = recipe
      .filter((r) => r.qtyPerUnit > 0 && db.ingredients.some((i) => i.id === r.ingredientId))
      .map((r) => ({
        ingredientId: r.ingredientId,
        qtyPerUnit: Number(Number(r.qtyPerUnit).toFixed(3)),
      }));

    item.recipe = sanitized;
    addAudit(
      currentUser?.name ?? 'Owner',
      currentUser?.role ?? 'OWNER',
      'RECIPE_UPDATED',
      `Updated recipe costing for ${item.name} (${sanitized.length} ingredient lines).`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/inventory/stock-count', requireModule('M-04'), (req, res) => {
    const { counts, managerPin } = req.body as {
      counts: { ingredientId: string; countedQty: number }[];
      managerPin: string;
    };
    if (managerPin !== '9999') {
      res.status(401).json({ error: 'INVALID_MANAGER_PIN', message: 'Manager PIN (9999) required to post physical stock variance.' });
      return;
    }
    if (!Array.isArray(counts) || counts.length === 0) {
      res.status(400).json({ error: 'INVALID_COUNTS', message: 'Provide counted quantities.' });
      return;
    }

    let netVarianceValuePaisa = 0;
    let adjustedCount = 0;

    for (const c of counts) {
      const ing = db.ingredients.find((i) => i.id === c.ingredientId);
      if (!ing || typeof c.countedQty !== 'number' || c.countedQty < 0) continue;
      const delta = Number((c.countedQty - ing.stockQty).toFixed(2));
      if (delta === 0) continue;
      adjustedCount++;
      const valuePaisa = Math.round(delta * ing.avgCostPaisa);
      netVarianceValuePaisa += valuePaisa;
      ing.stockQty = Number(c.countedQty.toFixed(2));
      db.stockLogs.unshift({
        id: `sl-cnt-${Date.now()}-${Math.floor(Math.random() * 100)}`,
        type: 'STOCK_COUNT_VARIANCE',
        ingredientName: ing.name,
        qtyDelta: delta,
        unit: ing.unit,
        costPaisa: Math.abs(valuePaisa),
        reason: `Physical Audit Count (${delta > 0 ? 'Surplus' : 'Shrinkage'})`,
        authorizedBy: 'Bilal Khan (Manager)',
        createdAt: new Date().toISOString(),
      });
    }

    if (netVarianceValuePaisa !== 0) {
      const absVal = Math.abs(netVarianceValuePaisa);
      if (netVarianceValuePaisa < 0) {
        addBalancedJournal(`CNT-${Date.now().toString().slice(-4)}`, 'M-04 Stock Count Audit', `Physical count shrinkage across ${adjustedCount} items`, [
          { accountCode: '5203', accountName: 'Inventory Stock Count Variance', debitPaisa: absVal, creditPaisa: 0 },
          { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: 0, creditPaisa: absVal },
        ]);
      } else {
        addBalancedJournal(`CNT-${Date.now().toString().slice(-4)}`, 'M-04 Stock Count Audit', `Physical count surplus across ${adjustedCount} items`, [
          { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: absVal, creditPaisa: 0 },
          { accountCode: '4902', accountName: 'Inventory Audit Gain', debitPaisa: 0, creditPaisa: absVal },
        ]);
      }
    }

    addAudit('Bilal Khan', 'MANAGER', 'PHYSICAL_STOCK_COUNT_POSTED', `Reconciled ${adjustedCount} ingredient variance(s). Net value impact: Rs ${Math.round(netVarianceValuePaisa / 100)}.`);
    saveDb();
    res.json({ adjustedCount, netVarianceValuePaisa, context: getPublicContext() });
  });

  // 10. Delivery Dispatch & Rider Settlement (M-06)
  app.post('/api/v1/delivery/assign', requireModule('M-06'), (req, res) => {
    const { orderId, riderId } = req.body as { orderId: string; riderId: string };
    const order = db.orders.find((o) => o.id === orderId);
    const rider = db.riders.find((r) => r.id === riderId);
    if (!order || !rider) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    order.riderId = rider.id;
    rider.status = 'ON_DELIVERY';
    if (!rider.assignedOrderIds.includes(order.id)) {
      rider.assignedOrderIds.push(order.id);
    }
    const isCod = order.tenders.some((t) => t.method === 'CASH');
    if (isCod) {
      rider.codCollectedPaisa += order.totalPaisa;
    }
    // Release KDS HOLD_FOR_RIDER ticket
    const kds = db.kdsTickets.find((k) => k.orderId === order.id);
    if (kds && kds.status === 'HOLD_FOR_RIDER') {
      kds.status = 'ACTIVE';
    }
    addAudit(currentUser?.name ?? 'Cashier', 'CASHIER', 'RIDER_DISPATCHED', `Assigned ${order.orderNumber} to Rider ${rider.name} (WhatsApp Map Pin sent).`);
    pushSendqonMessage({
      recipientPhone: rider.phone,
      recipientName: rider.name,
      category: 'RIDER_PIN',
      messageBody: `Dispatch ${order.orderNumber}: Deliver to ${order.customerName || 'Guest'} (${order.deliveryZone || 'Gulberg'}). Collect ${order.tenders.some((t) => t.method === 'CASH') ? `COD Rs ${Math.round(order.totalPaisa / 100)}` : 'PREPAID'}.`,
      status: 'SENT',
    });
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/delivery/settle-rider', requireModule('M-06'), (req, res) => {
    const { riderId } = req.body as { riderId: string };
    const rider = db.riders.find((r) => r.id === riderId);
    if (!rider) {
      res.status(404).json({ error: 'RIDER_NOT_FOUND' });
      return;
    }
    const cod = rider.codCollectedPaisa;
    // Mark assigned orders PAID if they were FIRED COD
    for (const oid of rider.assignedOrderIds) {
      const ord = db.orders.find((o) => o.id === oid);
      if (ord && ord.status === 'FIRED') {
        ord.status = 'PAID';
        ord.paidAt = new Date().toISOString();
      }
    }
    if (cod > 0) {
      addBalancedJournal(`RID-SET-${Date.now().toString().slice(-4)}`, 'M-06 Rider Settlement', `Rider ${rider.name} COD settlement`, [
        { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: cod, creditPaisa: 0 },
        { accountCode: '1105', accountName: 'Rider COD Receivable', debitPaisa: 0, creditPaisa: cod },
      ]);
    }
    rider.codCollectedPaisa = 0;
    rider.assignedOrderIds = [];
    rider.status = 'AVAILABLE';
    rider.settledAt = new Date().toISOString();
    addAudit(currentUser?.name ?? 'Cashier', 'CASHIER', 'RIDER_CASH_SETTLED', `Settled Rider ${rider.name} COD cash Rs ${Math.round(cod / 100)}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/delivery/call-intake', requireModule('M-06'), (req, res) => {
    if (!db.currentShift || db.currentShift.status !== 'OPEN') {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open a shift first.' });
      return;
    }
    const { customerId, zoneLabel, feePaisa = 15000, items } = req.body as {
      customerId: string;
      zoneLabel?: string;
      feePaisa?: number;
      items?: { itemId: string; qty: number }[];
    };
    const cust = db.customers.find((c) => c.id === customerId) ?? db.customers[0];
    const seq = db.nextOrderSeq++;
    const requestedLines =
      Array.isArray(items) && items.length > 0
        ? items.filter((l) => l.qty > 0)
        : [{ itemId: db.catalog[0].id, qty: 2 }];

    const orderItems: OrderItem[] = [];
    let subtotalPaisa = 0;
    requestedLines.forEach((reqLine, idx) => {
      const cat = db.catalog.find((c) => c.id === reqLine.itemId) ?? db.catalog[0];
      const qty = Math.max(1, Math.round(reqLine.qty));
      subtotalPaisa += cat.pricePaisa * qty;
      orderItems.push({
        lineId: `l-${seq}-${idx + 1}`,
        itemId: cat.id,
        name: cat.name,
        urduName: cat.urduName,
        station: cat.station,
        prepMinutes: cat.prepMinutes,
        qty,
        unitPricePaisa: cat.pricePaisa,
        discountPaisa: 0,
        modifiers: [{ groupId: 'mg-spice', optionId: 'sp-reg', label: 'Regular', urduLabel: 'نارمل', badgeColor: 'slate', pricePaisa: 0 }],
      });
    });

    const { taxPaisa, taxRateLabel } = computeDualTax(
      subtotalPaisa,
      [{ method: 'CASH', amountPaisa: subtotalPaisa }],
      isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03'),
      isModuleActive('P-09')
    );
    const totalPaisa = subtotalPaisa + taxPaisa + feePaisa;

    const order: Order = {
      id: `ord-${seq}`,
      orderNumber: `#${seq}`,
      idempotencyKey: `cc-${seq}`,
      shiftId: db.currentShift.id,
      channel: 'DELIVERY',
      customerId: cust.id,
      customerName: cust.name,
      deliveryZone: zoneLabel || cust.address,
      deliveryFeePaisa: feePaisa,
      status: 'FIRED',
      items: orderItems,
      subtotalPaisa,
      discountPaisa: 0,
      taxPaisa,
      taxRateLabel,
      tipPaisa: 0,
      totalPaisa,
      tenders: [{ id: `t-${seq}`, method: 'CASH', amountPaisa: totalPaisa, reference: 'COD Pending Rider' }],
      changeDuePaisa: 0,
      createdAt: new Date().toISOString(),
    };
    db.orders.unshift(order);

    depleteOrderInventory(orderItems, 'DELIVERY', order.orderNumber, false);

    if (isModuleActive('M-01')) {
      db.kdsTickets.push({
        id: `kds-${seq}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        channel: 'DELIVERY',
        waiterOrCashier: `Call Center · ${cust.phone}`,
        stationFilter: 'All',
        status: 'HOLD_FOR_RIDER',
        createdAt: order.createdAt,
        elapsedSecondsOffset: 0,
        items: order.items,
      });
    }
    addAudit(currentUser?.name ?? 'Cashier', 'CASHIER', 'CALL_CENTER_INTAKE', `Created COD Delivery ${order.orderNumber} (${orderItems.length} lines) for ${cust.name} · ${zoneLabel || cust.address}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/inventory/auto-po', requireModule('E-07'), (req, res) => {
    const { ingredientId, supplierName, qtyOverride } = req.body as {
      ingredientId: string;
      supplierName?: string;
      qtyOverride?: number;
    };
    const ing = db.ingredients.find((i) => i.id === ingredientId);
    if (!ing) {
      res.status(404).json({ error: 'INGREDIENT_NOT_FOUND' });
      return;
    }
    const poQty = qtyOverride && qtyOverride > 0 ? qtyOverride : Math.max(10, ing.reorderLevel * 2);
    const costPaisa = Math.round(poQty * ing.avgCostPaisa);
    const poNum = `PO-B2B-${103 + db.enterprise.supplierPOs.length}`;
    db.enterprise.supplierPOs.unshift({
      id: `po-${Date.now()}`,
      poNumber: poNum,
      supplierName: supplierName?.trim() || 'Preferred Mandi B2B Supplier',
      supplierPhone: '0300-8824110',
      ingredientId: ing.id,
      ingredientName: ing.name,
      qty: poQty,
      unit: ing.unit,
      unitRatePaisa: ing.avgCostPaisa,
      totalPaisa: costPaisa,
      channel: 'WHATSAPP',
      status: 'SENT_WA',
      createdAt: new Date().toISOString(),
    });
    addAudit('Auto-PO Engine', 'SYSTEM', 'SUPPLIER_AUTO_PO_SENT', `Dispatched WhatsApp ${poNum} for +${poQty}${ing.unit} ${ing.name} awaiting supplier rate confirmation.`);
    saveDb();
    res.json(getPublicContext());
  });

  // 11. Customers & Corporate Khata (Core + M-07)
  app.post('/api/v1/customers/create', (req, res) => {
    const { name, phone, address, creditLimitPaisa } = req.body as {
      name: string;
      phone: string;
      address?: string;
      creditLimitPaisa?: number;
    };
    if (!name?.trim() || !phone?.trim()) {
      res.status(400).json({ error: 'INVALID_CUSTOMER', message: 'Customer name and phone number are required.' });
      return;
    }
    const newCust = {
      id: `cust-${Date.now()}`,
      name: name.trim(),
      phone: phone.trim(),
      address: address?.trim() || 'Gulberg III, Lahore',
      creditLimitPaisa: Math.max(50000, Math.round(creditLimitPaisa || 1500000)),
      currentDuePaisa: 0,
      loyaltyCashbackPaisa: 0,
    };
    db.customers.unshift(newCust);
    addAudit(currentUser?.name ?? 'Cashier', currentUser?.role ?? 'CASHIER', 'CUSTOMER_CREATED', `Created Khata profile for ${newCust.name} (${newCust.phone}, Limit ${Math.round(newCust.creditLimitPaisa / 100)}).`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/customers/collect-due', (req, res) => {
    const { customerId, amountPaisa, method } = req.body as {
      customerId: string;
      amountPaisa: number;
      method: 'CASH' | 'JAZZCASH' | 'RAAST';
    };
    const cust = db.customers.find((c) => c.id === customerId);
    if (!cust || amountPaisa <= 0) {
      res.status(400).json({ error: 'INVALID_COLLECTION' });
      return;
    }
    const collected = Math.min(cust.currentDuePaisa, Math.round(amountPaisa));
    cust.currentDuePaisa -= collected;
    addBalancedJournal(`UDH-${Date.now().toString().slice(-4)}`, 'Core Udhaar Collection', `Collected due from ${cust.name} via ${method}`, [
      { accountCode: method === 'CASH' ? '1001' : '1020', accountName: method === 'CASH' ? 'Cash in Till Drawer' : `${method} Clearing`, debitPaisa: collected, creditPaisa: 0 },
      { accountCode: '1101', accountName: 'Accounts Receivable (Khata)', debitPaisa: 0, creditPaisa: collected },
    ]);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/customers/corporate-invoice', requireModule('M-07'), (req, res) => {
    const { corporateId } = req.body as { corporateId: string };
    const corp = db.corporates.find((c) => c.id === corporateId);
    if (!corp) {
      res.status(404).json({ error: 'CORP_NOT_FOUND' });
      return;
    }
    const amount = corp.unbilledBalancePaisa;
    corp.lastInvoiceMonth = 'December 2026 (Generated)';
    addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'CORPORATE_INVOICE_GENERATED', `Generated Monthly Statement for ${corp.companyName} (${Math.round(amount / 100)} ${db.currency}) via WhatsApp.`);
    saveDb();
    res.json({ corporate: corp, context: getPublicContext() });
  });

  app.post('/api/v1/customers/corporate-settle', requireModule('M-07'), (req, res) => {
    const { corporateId } = req.body as { corporateId: string };
    const corp = db.corporates.find((c) => c.id === corporateId);
    if (!corp || corp.unbilledBalancePaisa <= 0) {
      res.status(400).json({ error: 'NO_UNBILLED_BALANCE', message: 'No unbilled corporate receivable balance to settle.' });
      return;
    }
    const gross = corp.unbilledBalancePaisa;
    const whtPaisa = Math.round((gross * corp.whtPercent) / 100);
    const netBankPaisa = gross - whtPaisa;

    addBalancedJournal(`CRP-${Date.now().toString().slice(-4)}`, 'M-07 Corporate Settlement', `Settled ${corp.companyName} invoice (Net + ${corp.whtPercent}% WHT)`, [
      { accountCode: '1020', accountName: 'Bank / Raast Corporate Clearing', debitPaisa: netBankPaisa, creditPaisa: 0 },
      { accountCode: '1108', accountName: `Income Tax WHT Recoverable (${corp.whtPercent}%)`, debitPaisa: whtPaisa, creditPaisa: 0 },
      { accountCode: '1101', accountName: 'Accounts Receivable (Corporate Khata)', debitPaisa: 0, creditPaisa: gross },
    ]);

    corp.unbilledBalancePaisa = 0;
    corp.lastInvoiceMonth = 'December 2026 (Paid & Cleared)';
    corp.employees.forEach((e) => {
      e.dailySpentPaisa = 0;
    });
    addAudit(
      currentUser?.name ?? 'Owner',
      currentUser?.role ?? 'OWNER',
      'CORPORATE_INVOICE_SETTLED',
      `Settled ${corp.companyName}: Net ${Math.round(netBankPaisa / 100)} + WHT ${Math.round(whtPaisa / 100)} = Gross ${Math.round(gross / 100)}.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/customers/corporate-employee', requireModule('M-07'), (req, res) => {
    const { corporateId, name, department, dailyCapPaisa } = req.body as {
      corporateId: string;
      name: string;
      department?: string;
      dailyCapPaisa?: number;
    };
    const corp = db.corporates.find((c) => c.id === corporateId);
    if (!corp || !name?.trim()) {
      res.status(400).json({ error: 'INVALID_CORP_EMPLOYEE', message: 'Corporate account and employee name are required.' });
      return;
    }
    const cap = Math.max(50000, Math.round(dailyCapPaisa || 150000));
    corp.employees.push({
      id: `cemp-${Date.now()}`,
      name: name.trim(),
      department: department?.trim() || 'Operations',
      dailyCapPaisa: cap,
      dailySpentPaisa: 0,
    });
    addAudit(
      currentUser?.name ?? 'Owner',
      currentUser?.role ?? 'OWNER',
      'CORPORATE_EMPLOYEE_ADDED',
      `Added ${name.trim()} (${department?.trim() || 'Operations'}) to ${corp.companyName} with Rs ${Math.round(cap / 100)}/day cap.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/gift-cards/issue', (req, res) => {
    const { issuedTo, amountPaisa, paymentMethod = 'CASH' } = req.body as {
      issuedTo: string;
      amountPaisa: number;
      paymentMethod?: 'CASH' | 'CARD' | 'RAAST';
    };
    if (!issuedTo?.trim() || !amountPaisa || amountPaisa < 50000) {
      res.status(400).json({ error: 'INVALID_GIFT_CARD_ISSUE', message: 'Recipient name and minimum Rs 500 value required.' });
      return;
    }
    const amt = Math.round(amountPaisa);
    const code = `REK-GC-${Math.floor(1000 + Math.random() * 8999)}`;
    const card = { code, balancePaisa: amt, issuedTo: issuedTo.trim() };
    db.giftCards.unshift(card);
    addBalancedJournal(`GC-${code.slice(-4)}`, 'Core Gift Card Liability', `Issued Gift Card ${code} to ${card.issuedTo}`, [
      {
        accountCode: paymentMethod === 'CASH' ? '1001' : '1020',
        accountName: paymentMethod === 'CASH' ? 'Cash in Till Drawer' : `${paymentMethod} Clearing Account`,
        debitPaisa: amt,
        creditPaisa: 0,
      },
      { accountCode: '2305', accountName: 'Gift Card Liability Issued', debitPaisa: 0, creditPaisa: amt },
    ]);
    addAudit(currentUser?.name ?? 'Cashier', currentUser?.role ?? 'CASHIER', 'GIFT_CARD_ISSUED', `Issued Gift Card ${code} worth Rs ${Math.round(amt / 100)} to ${card.issuedTo}.`);
    saveDb();
    res.json({ card, context: getPublicContext() });
  });

  app.post('/api/v1/comms/sendqon', requireModule('P-07'), (req, res) => {
    const { recipient, phone, template, summary } = req.body as {
      recipient: string;
      phone?: string;
      template: 'RECEIPT' | 'PAYSLIP' | 'PREP_SHEET' | 'BILL' | 'CORPORATE_INVOICE';
      summary: string;
    };
    if (!recipient?.trim() || !summary?.trim()) {
      res.status(400).json({ error: 'INVALID_SENDQON', message: 'Recipient and message summary required.' });
      return;
    }
    const categoryMap: Record<typeof template, SendqonMessage['category']> = {
      RECEIPT: 'RECEIPT',
      PAYSLIP: 'PAYSLIP',
      PREP_SHEET: 'SUPPLIER_PO',
      BILL: 'RECEIPT',
      CORPORATE_INVOICE: 'UDHAAR',
    };
    pushSendqonMessage({
      recipientPhone: phone?.trim() || '0300-4412980',
      recipientName: recipient.trim(),
      category: categoryMap[template] || 'RECEIPT',
      messageBody: summary.trim(),
      status: 'SENT',
    });
    addAudit(
      currentUser?.name ?? 'System',
      currentUser?.role ?? 'SYSTEM',
      `SENDQON_${template}_SENT`,
      `Sendqon WhatsApp dispatched to ${recipient.trim()}: ${summary.trim()}`
    );
    saveDb();
    res.json({ sent: true, context: getPublicContext() });
  });

  app.get('/api/v1/sendqon/outbox', async (_req, res) => {
    const outbox = await listSendqonOutboxFromSql(activeTenantId);
    tenantSendqonCache.set(activeTenantId, outbox);
    res.json({ outbox });
  });

  app.post('/api/v1/sendqon/resend', requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN', 'CASHIER'), (req, res) => {
    const { messageId } = req.body as { messageId: string };
    const list = tenantSendqonCache.get(activeTenantId) || [];
    const orig = list.find((m) => m.id === messageId);
    if (!orig) {
      res.status(404).json({ error: 'MESSAGE_NOT_FOUND', message: 'Outbox message not found.' });
      return;
    }
    pushSendqonMessage({
      recipientPhone: orig.recipientPhone,
      recipientName: orig.recipientName,
      category: orig.category,
      messageBody: `[Resent] ${orig.messageBody}`,
      status: 'SENT',
    });
    addAudit(currentUser?.name ?? 'Manager', currentUser?.role ?? 'MANAGER', 'SENDQON_RESENT', `Resent ${orig.category} message to ${orig.recipientName}.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/guest/unlock-table', requireModule('M-09'), (req, res) => {
    const { tableId, pin } = req.body as { tableId: string; pin: string };
    const tbl = db.tables.find((t) => t.id === tableId);
    if (!tbl) {
      res.status(404).json({ error: 'TABLE_NOT_FOUND' });
      return;
    }
    if (tbl.qrLockedUntil && new Date(tbl.qrLockedUntil).getTime() > Date.now()) {
      res.status(429).json({
        error: 'QR_TABLE_LOCKED',
        message: `Table ${tbl.name} QR PIN locked for 15m after 5 wrong guesses. Ask waiter for 1-Tap Approve.`,
      });
      return;
    }
    if (pin !== tbl.tablePin) {
      tbl.qrPinAttempts = (tbl.qrPinAttempts || 0) + 1;
      if (tbl.qrPinAttempts >= 5) {
        tbl.qrLockedUntil = new Date(Date.now() + 15 * 60000).toISOString();
        addAudit('QR Guest', 'GUEST', 'QR_PIN_RATE_LIMIT', `Table ${tbl.name} QR PIN locked 15m after 5 wrong attempts (R-35).`, 'WARNING');
        saveDb();
        res.status(429).json({
          error: 'QR_TABLE_LOCKED',
          message: `Too many wrong guesses. Table ${tbl.name} locked 15m (Ask waiter to Approve Table).`,
        });
        return;
      }
      saveDb();
      res.status(401).json({
        error: 'INVALID_TABLE_PIN',
        remainingAttempts: 5 - tbl.qrPinAttempts,
        message: `Incorrect Table PIN. ${5 - tbl.qrPinAttempts} of 5 attempts left before 15m lock.`,
      });
      return;
    }
    tbl.qrPinAttempts = 0;
    tbl.qrLockedUntil = null;
    tbl.qrApprovalPending = false;
    if (tbl.status === 'FREE') tbl.status = 'OCCUPIED';
    saveDb();
    res.json({ unlocked: true, context: getPublicContext() });
  });

  // 12. Operqon App Store & Guided Plugin Wizard
  app.post('/api/v1/operqon/apply-bundle', (req, res) => {
    const { bundle } = req.body as { bundle: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE' };
    const sets: Record<typeof bundle, ModuleId[]> = {
      STARTER: ['P-01'],
      GROWTH: ['M-01', 'M-02', 'M-03', 'M-05', 'M-08', 'M-14', 'P-01', 'P-04', 'P-07'],
      SCALE: ['M-01', 'M-02', 'M-03', 'M-04', 'M-05', 'M-06', 'M-07', 'M-08', 'M-09', 'M-10', 'M-11', 'M-12', 'M-13', 'M-14', 'P-01', 'P-04', 'P-05', 'P-06', 'P-07', 'P-08'],
      ENTERPRISE: db.modules.map((m) => m.id),
    };
    const target = sets[bundle] || sets.STARTER;
    db.modules.forEach((m) => {
      m.active = target.includes(m.id);
    });
    addAudit(currentUser?.name ?? 'Asad Ahmad', 'OWNER', 'OPERQON_BUNDLE_APPLIED', `Applied ${bundle} package (${target.length} active modules).`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/operqon/toggle-module', (req, res) => {
    const { moduleId, active, activateDependencies } = req.body as {
      moduleId: ModuleId;
      active: boolean;
      activateDependencies?: boolean;
    };
    const mod = db.modules.find((m) => m.id === moduleId);
    if (!mod) {
      res.status(404).json({ error: 'MODULE_NOT_FOUND' });
      return;
    }

    if (active && mod.dependencies.length > 0) {
      const missingDeps = mod.dependencies.filter((d) => !isModuleActive(d));
      if (missingDeps.length > 0) {
        if (!activateDependencies) {
          res.status(409).json({
            error: 'MISSING_DEPENDENCIES',
            missingDependencies: missingDeps,
            message: `${mod.name} requires ${missingDeps.join(', ')}.`,
          });
          return;
        }
        for (const depId of missingDeps) {
          const depMod = db.modules.find((m) => m.id === depId);
          if (depMod) depMod.active = true;
        }
      }
    }

    mod.active = active;
    addAudit(
      currentUser?.name ?? 'Asad Ahmad',
      currentUser?.role ?? 'OWNER',
      active ? 'OPERQON_MODULE_ACTIVATED' : 'OPERQON_MODULE_DISABLED',
      `${mod.id} (${mod.shortName}) ${active ? 'ACTIVATED' : 'DISABLED'} in Operqon App Store.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/operqon/plugin-wizard', (req, res) => {
    const { moduleId, merchantId, endpointMode } = req.body as {
      moduleId: ModuleId;
      merchantId: string;
      endpointMode: 'CLOUD' | 'LOCAL_POS';
    };
    const mod = db.modules.find((m) => m.id === moduleId);
    if (!mod) {
      res.status(404).json({ error: 'PLUGIN_NOT_FOUND' });
      return;
    }
    mod.active = true;
    mod.wizardConfigured = true;
    mod.wizardMeta = {
      merchantId: merchantId || `${moduleId}-LIVE-901`,
      endpointMode: endpointMode || 'CLOUD',
      lastTestedAt: new Date().toISOString(),
    };
    addAudit(currentUser?.name ?? 'Asad Ahmad', 'OWNER', 'BYOC_PLUGIN_CONFIGURED', `Configured & verified ${mod.id} (${mod.name}) via 3-step wizard.`);
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/operqon/start-trial', (req, res) => {
    const { moduleId, activateDependencies } = req.body as {
      moduleId: ModuleId;
      activateDependencies?: boolean;
    };
    const mod = db.modules.find((m) => m.id === moduleId);
    if (!mod) {
      res.status(404).json({ error: 'MODULE_NOT_FOUND' });
      return;
    }
    if (mod.dependencies.length > 0) {
      const missingDeps = mod.dependencies.filter((d) => !isModuleActive(d));
      if (missingDeps.length > 0) {
        if (!activateDependencies) {
          res.status(409).json({
            error: 'MISSING_DEPENDENCIES',
            missingDependencies: missingDeps,
            message: `${mod.name} requires ${missingDeps.join(', ')}.`,
          });
          return;
        }
        for (const depId of missingDeps) {
          const depMod = db.modules.find((m) => m.id === depId);
          if (depMod) depMod.active = true;
        }
      }
    }
    mod.active = true;
    mod.trialActive = true;
    mod.trialDaysRemaining = 14;
    mod.trialExpiresAt = new Date(Date.now() + 14 * 86400000).toISOString();
    addAudit(currentUser?.name ?? 'Asad Ahmad', 'OWNER', 'OPERQON_TRIAL_STARTED', `Started 14-day Free Trial of ${mod.id} (${mod.shortName}).`);
    saveDb();
    res.json(getPublicContext());
  });

  // 13. Aggregator Hub (M-10)
  app.post('/api/v1/aggregators/toggle-pause', requireModule('M-10'), (req, res) => {
    const { channelId } = req.body as { channelId: string };
    const ch = db.aggregators.find((a) => a.id === channelId);
    if (ch) {
      ch.paused = !ch.paused;
      addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'AGGREGATOR_PAUSE_TOGGLED', `${ch.name} store ${ch.paused ? 'PAUSED (30m)' : 'RESUMED'}.`);
      saveDb();
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/aggregators/simulate-order', requireModule('M-10'), (req, res) => {
    if (!db.currentShift) {
      res.status(409).json({ error: 'NO_OPEN_SHIFT', message: 'Open a shift first.' });
      return;
    }
    const requestedChannel = (req.body as { channelId?: 'FOODPANDA' | 'KRAVE_MART' | 'YANGO_FOOD' } | undefined)?.channelId || 'FOODPANDA';
    const agg = db.aggregators.find((a) => a.id === requestedChannel) ?? db.aggregators[0];
    if (agg.paused) {
      res.status(409).json({ error: 'CHANNEL_PAUSED', message: `${agg.name} store is currently paused (30m). Resume channel to receive orders.` });
      return;
    }
    const seq = db.nextOrderSeq++;
    const priceKey = agg.id === 'KRAVE_MART' ? 'KRAVE_MART' : agg.id === 'YANGO_FOOD' ? 'YANGO' : 'FOODPANDA';
    const primaryCat = db.catalog.find((c) => c.id === 'item-zinger' && !c.soldOut86) || db.catalog.find((c) => !c.soldOut86) || db.catalog[0];
    const unitPrice = primaryCat.channelPrices?.[priceKey] || Math.round(primaryCat.pricePaisa * 1.2);
    const qty = 2;
    const subtotalPaisa = unitPrice * qty;
    const { taxPaisa, taxRateLabel } = computeDualTax(
      subtotalPaisa,
      [{ method: 'CARD', amountPaisa: subtotalPaisa }],
      isModuleActive('P-01') || isModuleActive('P-02') || isModuleActive('P-03'),
      isModuleActive('P-09')
    );
    const totalPaisa = subtotalPaisa + taxPaisa;
    const commissionPaisa = Math.round((totalPaisa * agg.commissionPct) / 100);
    const netReceivablePaisa = totalPaisa - commissionPaisa;
    const fiscal = resolveFiscalStamp(seq);

    const fpOrder: Order = {
      id: `ord-${seq}`,
      orderNumber: `#${seq}`,
      idempotencyKey: `agg-${agg.id.toLowerCase()}-${seq}`,
      shiftId: db.currentShift.id,
      channel: 'FOODPANDA',
      customerName: `${agg.name} Dispatch`,
      deliveryFeePaisa: 0,
      status: 'PAID',
      items: [
        {
          lineId: `l-${seq}-1`,
          itemId: primaryCat.id,
          name: primaryCat.name,
          urduName: primaryCat.urduName,
          station: primaryCat.station,
          prepMinutes: primaryCat.prepMinutes,
          qty,
          unitPricePaisa: unitPrice,
          discountPaisa: 0,
          modifiers: [{ groupId: 'mg-spice', optionId: 'sp-tez', label: 'Tez Mirch', urduLabel: 'تیز مرچ', badgeColor: 'red', pricePaisa: 0 }],
        },
      ],
      subtotalPaisa,
      discountPaisa: 0,
      taxPaisa,
      taxRateLabel,
      tipPaisa: 0,
      totalPaisa,
      tenders: [{ id: `t-${seq}`, method: 'CARD', amountPaisa: totalPaisa, reference: `${agg.id}-${seq}` }],
      changeDuePaisa: 0,
      fiscalInvoiceNo: fiscal.fiscalInvoiceNo,
      fiscalProvider: fiscal.fiscalProvider,
      createdAt: new Date().toISOString(),
      paidAt: new Date().toISOString(),
    };
    db.orders.unshift(fpOrder);
    depleteOrderInventory(fpOrder.items, 'FOODPANDA', fpOrder.orderNumber, false);

    addBalancedJournal(`AGG-${fpOrder.orderNumber}`, 'M-10 Aggregator Hub', `${agg.name} Order ${fpOrder.orderNumber} (${agg.commissionPct}% Commission)`, [
      { accountCode: '1020', accountName: `${agg.name} Net Receivable`, debitPaisa: netReceivablePaisa, creditPaisa: 0 },
      { accountCode: '5301', accountName: `${agg.name} Commission Expense (${agg.commissionPct}%)`, debitPaisa: commissionPaisa, creditPaisa: 0 },
      { accountCode: '4001', accountName: 'Food & Beverage Revenue', debitPaisa: 0, creditPaisa: subtotalPaisa },
      ...(taxPaisa > 0 ? [{ accountCode: '2201', accountName: 'PRA Output Tax Payable', debitPaisa: 0, creditPaisa: taxPaisa }] : []),
    ]);

    if (isModuleActive('M-01')) {
      db.kdsTickets.push({
        id: `kds-${seq}`,
        orderId: fpOrder.id,
        orderNumber: fpOrder.orderNumber,
        channel: 'FOODPANDA',
        waiterOrCashier: agg.name,
        stationFilter: 'All',
        status: 'ACTIVE',
        createdAt: fpOrder.createdAt,
        elapsedSecondsOffset: 0,
        items: fpOrder.items,
      });
    }
    agg.ordersToday += 1;
    agg.salesPaisa += fpOrder.totalPaisa;
    addAudit(
      agg.name,
      'SYSTEM',
      'AGGREGATOR_ORDER_SYNCED',
      `Received ${agg.name} ${fpOrder.orderNumber} (Gross Rs ${Math.round(totalPaisa / 100)} / Comm -Rs ${Math.round(commissionPaisa / 100)} / Net Rs ${Math.round(netReceivablePaisa / 100)}).`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/aggregators/bulk-price', requireModule('M-10'), (req, res) => {
    const { target, pctDelta } = req.body as {
      target: 'FOODPANDA' | 'KRAVE_MART' | 'YANGO';
      pctDelta: number;
    };
    for (const item of db.catalog) {
      if (!item.channelPrices) item.channelPrices = {};
      if (pctDelta === 0) {
        const mult = target === 'FOODPANDA' ? 1.22 : target === 'KRAVE_MART' ? 1.15 : 1.18;
        item.channelPrices[target] = Math.round(item.pricePaisa * mult);
      } else {
        const base = item.channelPrices[target] || item.pricePaisa;
        item.channelPrices[target] = Math.max(1000, Math.round(base * (1 + pctDelta / 100)));
      }
    }
    addAudit(
      currentUser?.name ?? 'Owner',
      'OWNER',
      'AGGREGATOR_BULK_PRICE_SYNC',
      `Updated ${target} catalog pricing (${pctDelta === 0 ? 'reset to standard markup' : `${pctDelta > 0 ? '+' : ''}${pctDelta}%`}) across ${db.catalog.length} items.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  // 14. Workforce Roster, Geo-Selfie & Peshgi (M-12)
  app.post('/api/v1/workforce/clock-in', requireModule('M-12'), (req, res) => {
    const { staffId } = req.body as { staffId: string };
    const st = db.staff.find((s) => s.id === staffId);
    if (st) {
      st.clockedInAt = new Date().toISOString();
      st.geoVerified = true;
      addAudit(st.name, st.role, 'GEO_SELFIE_CLOCK_IN', `${st.name} clocked in with selfie within 50m of ${db.branchName}.`);
      saveDb();
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/workforce/peshgi', requireModule('M-12'), (req, res) => {
    const { staffId, amountPaisa } = req.body as { staffId: string; amountPaisa: number };
    const st = db.staff.find((s) => s.id === staffId);
    if (st && amountPaisa > 0) {
      st.peshgiPaisa += Math.round(amountPaisa);
      addBalancedJournal(`PSH-${Date.now().toString().slice(-4)}`, 'M-12 Peshgi Payroll', `Salary advance (Peshgi) to ${st.name}`, [
        { accountCode: '1205', accountName: 'Staff Peshgi Advances Receivable', debitPaisa: Math.round(amountPaisa), creditPaisa: 0 },
        { accountCode: '1001', accountName: 'Cash in Till Drawer', debitPaisa: 0, creditPaisa: Math.round(amountPaisa) },
      ]);
      addAudit(currentUser?.name ?? 'Manager', 'MANAGER', 'PESHGI_ISSUED', `Issued Rs ${Math.round(amountPaisa / 100)} Peshgi advance to ${st.name}.`);
      saveDb();
    }
    res.json(getPublicContext());
  });

  app.post('/api/v1/workforce/adjust', requireModule('M-12'), (req, res) => {
    const { staffId, kind, amountPaisa } = req.body as {
      staffId: string;
      kind: 'OVERTIME' | 'LATE_FINE';
      amountPaisa: number;
    };
    const st = db.staff.find((s) => s.id === staffId);
    if (!st || !amountPaisa || amountPaisa <= 0) {
      res.status(400).json({ error: 'INVALID_ADJUSTMENT' });
      return;
    }
    const amt = Math.round(amountPaisa);
    if (kind === 'OVERTIME') {
      st.overtimePaisa += amt;
    } else {
      st.lateFinesPaisa += amt;
    }
    addAudit(
      currentUser?.name ?? 'Manager',
      currentUser?.role ?? 'MANAGER',
      `PAYROLL_${kind}`,
      `Applied ${kind === 'OVERTIME' ? 'Overtime +' : 'Late Fine -'}Rs ${Math.round(amt / 100)} for ${st.name}.`
    );
    saveDb();
    res.json(getPublicContext());
  });

  app.post('/api/v1/workforce/run-payroll', requireModule('M-12'), (_req, res) => {
    const salaried = db.staff.filter((s) => s.baseSalaryPaisa > 0);
    let grossBaseOt = 0;
    let totalTips = 0;
    let totalPeshgi = 0;
    let totalFines = 0;
    let totalNet = 0;

    for (const s of salaried) {
      const net = Math.max(0, s.baseSalaryPaisa + s.overtimePaisa + s.tipPoolPaisa - s.peshgiPaisa - s.lateFinesPaisa);
      grossBaseOt += s.baseSalaryPaisa + s.overtimePaisa;
      totalTips += s.tipPoolPaisa;
      totalPeshgi += s.peshgiPaisa;
      totalFines += s.lateFinesPaisa;
      totalNet += net;
      s.overtimePaisa = 0;
      s.tipPoolPaisa = 0;
      s.peshgiPaisa = 0;
      s.lateFinesPaisa = 0;
    }

    const lines: JournalEntry['lines'] = [
      { accountCode: '5101', accountName: 'Staff Salaries & Overtime Expense', debitPaisa: grossBaseOt, creditPaisa: 0 },
    ];
    if (totalTips > 0) {
      lines.push({ accountCode: '2310', accountName: 'Staff Tip Pool Clearing', debitPaisa: totalTips, creditPaisa: 0 });
    }
    if (totalPeshgi > 0) {
      lines.push({ accountCode: '1205', accountName: 'Staff Peshgi Advances Deducted', debitPaisa: 0, creditPaisa: totalPeshgi });
    }
    if (totalFines > 0) {
      lines.push({ accountCode: '4903', accountName: 'Late Attendance Fine Deductions', debitPaisa: 0, creditPaisa: totalFines });
    }
    if (totalNet > 0) {
      lines.push({ accountCode: '1020', accountName: 'Bank Payroll Settlement Clearing', debitPaisa: 0, creditPaisa: totalNet });
    }

    addBalancedJournal(`PAY-${Date.now().toString().slice(-4)}`, 'M-12 Monthly Payroll', `Settled monthly payroll across ${salaried.length} staff`, lines);
    addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'MONTHLY_PAYROLL_SETTLED', `Settled net payroll Rs ${Math.round(totalNet / 100)} (Peshgi deducted: Rs ${Math.round(totalPeshgi / 100)}).`);
    saveDb();
    res.json({ settledNetPaisa: totalNet, staffCount: salaried.length, context: getPublicContext() });
  });

  app.post('/api/v1/workforce/roster', requireModule('M-12'), (req, res) => {
    const { staffId, day, shift } = req.body as {
      staffId: string;
      day: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
      shift: 'Morning 10-6' | 'Evening 6-2' | 'OFF';
    };
    const st = db.staff.find((s) => s.id === staffId);
    if (!st) {
      res.status(404).json({ error: 'STAFF_NOT_FOUND' });
      return;
    }
    if (!st.weeklyRoster) {
      st.weeklyRoster = { Mon: 'Evening 6-2', Tue: 'Evening 6-2', Wed: 'Evening 6-2', Thu: 'Evening 6-2', Fri: 'Evening 6-2', Sat: 'Evening 6-2', Sun: 'OFF' };
    }
    st.weeklyRoster[day] = shift;
    saveDb();
    res.json(getPublicContext());
  });

  // Core Staff, Roles & PINs CRUD
  app.post('/api/v1/staff/save', (req, res) => {
    const { id, name, role, pin, baseSalaryPaisa, shiftBlock } = req.body as {
      id?: string;
      name: string;
      role: UserRole;
      pin?: string;
      baseSalaryPaisa: number;
      shiftBlock?: string;
    };
    if (!name?.trim() || (pin && !/^\d{4}$/.test(pin))) {
      res.status(400).json({ error: 'INVALID_STAFF', message: 'Staff name and optional 4-digit numeric PIN required.' });
      return;
    }
    if (pin && db.staff.some((s) => s.pin === pin && s.id !== id)) {
      res.status(409).json({ error: 'DUPLICATE_PIN', message: 'Another staff member already uses this 4-digit PIN.' });
      return;
    }
    const existing = id ? db.staff.find((s) => s.id === id) : undefined;
    if (existing) {
      existing.name = name.trim();
      existing.role = role;
      if (pin) existing.pin = pin;
      existing.baseSalaryPaisa = Math.max(0, Math.round(baseSalaryPaisa || 0));
      if (shiftBlock) existing.shiftBlock = shiftBlock;
      addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'STAFF_UPDATED', `Updated staff profile for ${existing.name} (${existing.role}).`);
    } else {
      db.staff.push({
        id: `staff-${Date.now()}`,
        name: name.trim(),
        role: role || 'CASHIER',
        pin: pin || String(Math.floor(4000 + Math.random() * 5000)),
        pinAttempts: 0,
        branch: db.branchName,
        baseSalaryPaisa: Math.max(0, Math.round(baseSalaryPaisa || 3500000)),
        overtimePaisa: 0,
        tipPoolPaisa: 0,
        lateFinesPaisa: 0,
        peshgiPaisa: 0,
        shiftBlock: shiftBlock || 'Evening 4PM–12AM',
        geoVerified: false,
        weeklyRoster: { Mon: 'Evening 6-2', Tue: 'Evening 6-2', Wed: 'Evening 6-2', Thu: 'Evening 6-2', Fri: 'Evening 6-2', Sat: 'Evening 6-2', Sun: 'OFF' },
      });
      addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'STAFF_CREATED', `Added new ${role} member: ${name.trim()}.`);
    }
    saveDb();
    res.json(getPublicContext());
  });

  // 15. Feedback & Review Interceptor (M-14)
  app.post('/api/v1/feedback/submit', requireModule('M-14'), (req, res) => {
    const { customerName, orderNumber, rating, comment } = req.body as {
      customerName: string;
      orderNumber: string;
      rating: 'HAPPY' | 'NEUTRAL' | 'SAD';
      comment?: string;
    };
    const routedTo = rating === 'HAPPY' ? 'GOOGLE_MAPS' : 'PRIVATE_INTERCEPT';
    const voucherIssued = rating === 'HAPPY' ? undefined : `REK-DESSERT-${Math.floor(100 + Math.random() * 899)}`;
    db.feedbacks.unshift({
      id: `fb-${Date.now()}`,
      customerName: customerName || 'Walk-In Guest',
      orderNumber: orderNumber || '#105',
      rating,
      comment,
      routedTo,
      voucherIssued,
      createdAt: new Date().toISOString(),
    });
    if (routedTo === 'PRIVATE_INTERCEPT') {
      addAudit(
        'Review Interceptor',
        'SYSTEM',
        'NEGATIVE_REVIEW_INTERCEPTED',
        `1-2 Star Alert from ${customerName || 'Guest'} (${orderNumber}): "${comment || 'Service issue'}" — Auto-issued ${voucherIssued}.`,
        'CRITICAL'
      );
      pushSendqonMessage({
        recipientPhone: '0321-4490122',
        recipientName: customerName || 'Walk-In Guest',
        category: 'REVIEW',
        messageBody: `We sincerely apologize for your experience on ${orderNumber}. Please accept complimentary dessert voucher ${voucherIssued} on your next visit.`,
        status: 'SENT',
      });
    }
    saveDb();
    res.json({ routedTo, voucherIssued, context: getPublicContext() });
  });

  // 16. Enterprise Actions (E-01..E-08)
  app.post('/api/v1/enterprise/action', (req, res) => {
    const { type, payload } = req.body as { type: string; payload?: Record<string, unknown> };
    const reqMap: Record<string, ModuleId[]> = {
      SIMULATE_WA_AI_VOICE: ['E-01'],
      FIRE_WA_AI_ORDER: ['E-01'],
      CREATE_REQUISITION: ['E-02'],
      CONFIRM_GRN: ['E-02'],
      ISSUE_ROYALTY_INVOICE: ['E-03'],
      SWITCH_DARK_BRAND: ['E-04'],
      ADD_CATERING: ['E-05'],
      SETTLE_CATERING_EVENT: ['E-05'],
      TOGGLE_KDS_THROTTLE: ['E-06'],
      SIMULATE_SCALE: ['E-06'],
      SETTLE_TIP_POOL: ['M-12', 'E-07'],
      CONFIRM_SUPPLIER_PO_RATE: ['E-07'],
      RECEIVE_SUPPLIER_PO: ['E-07'],
      FAILOVER_LAN_PRIMARY: ['E-08'],
      RESTORE_LAN_MESH: ['E-08'],
    };
    const requiredAny = reqMap[type];
    if (requiredAny && !requiredAny.some((m) => isModuleActive(m))) {
      res.status(403).json({
        error: 'MODULE_NOT_ACTIVE',
        moduleId: requiredAny[0],
        message: `Activate ${requiredAny.join(' or ')} in the Operqon App Store first.`,
      });
      return;
    }
    if (type === 'SWITCH_DARK_BRAND' && payload?.brand) {
      db.enterprise.activeDarkBrand = payload.brand as typeof db.enterprise.activeDarkBrand;
    } else if (type === 'FIRE_WA_AI_ORDER' && payload?.id) {
      const botOrder = db.enterprise.whatsappAiOrders.find((w) => w.id === payload.id);
      if (botOrder && !botOrder.kdsFired) {
        botOrder.paymentStatus = 'PAID_RAAST';
        botOrder.kdsFired = true;
        if (isModuleActive('M-01')) {
          const seq = db.nextOrderSeq++;
          db.kdsTickets.push({
            id: `kds-${seq}`,
            orderId: `ord-${seq}`,
            orderNumber: `#${seq}`,
            channel: 'DELIVERY',
            waiterOrCashier: 'WhatsApp AI Bot',
            stationFilter: 'All',
            status: 'ACTIVE',
            createdAt: new Date().toISOString(),
            elapsedSecondsOffset: 0,
            items: [
              {
                lineId: `l-${seq}-1`,
                itemId: 'item-karahi',
                name: 'Lahori Chicken Karahi (Full)',
                urduName: 'چکن کڑاہی',
                station: 'Karahi',
                prepMinutes: 18,
                qty: 1,
                unitPricePaisa: 185000,
                discountPaisa: 0,
                modifiers: [{ groupId: 'mg-karahi-cut', optionId: 'kr-makhan', label: 'Desi Makhan Tarka', urduLabel: 'مکھن تڑکہ', badgeColor: 'emerald', pricePaisa: 22000 }],
              },
            ],
          });
        }
      }
    } else if (type === 'CONFIRM_GRN' && payload?.id) {
      const tr = db.enterprise.commissaryTransfers.find((t) => t.id === payload.id);
      if (tr && tr.status !== 'GRN_CONFIRMED') {
        tr.status = 'GRN_CONFIRMED';
        addBalancedJournal(`GRN-${tr.challanNo}`, 'E-02 Central Commissary', `GRN confirmed for ${tr.challanNo} (${tr.toBranch})`, [
          { accountCode: '1302', accountName: 'Branch Kitchen Inventory Received', debitPaisa: tr.transferValuePaisa, creditPaisa: 0 },
          { accountCode: '1301', accountName: 'Central Commissary Stock Clearing', debitPaisa: 0, creditPaisa: tr.transferValuePaisa },
        ]);
        addAudit(
          currentUser?.name ?? 'Manager',
          currentUser?.role ?? 'MANAGER',
          'COMMISSARY_GRN_CONFIRMED',
          `Confirmed GRN for ${tr.challanNo} (${tr.toBranch}) · Rs ${Math.round(tr.transferValuePaisa / 100)} posted.`
        );
      }
    } else if (type === 'SIMULATE_SCALE' && typeof payload?.grams === 'number') {
      db.enterprise.scaleLiveGrams = payload.grams;
    } else if (type === 'ADD_CATERING' && payload?.clientName) {
      db.enterprise.cateringEvents.unshift({
        id: `cat-${Date.now()}`,
        clientName: String(payload.clientName),
        eventDate: String(payload.eventDate || '2026-12-28'),
        headCount: Number(payload.headCount || 150),
        perHeadPaisa: Number(payload.perHeadPaisa || 220000),
        advancePaidPaisa: Number(payload.advancePaidPaisa || 10000000),
        menuSummary: String(payload.menuSummary || 'BBQ & Karahi Banquet Package'),
      });
    } else if (type === 'CREATE_REQUISITION' && payload?.toBranch && payload?.itemsSummary) {
      db.enterprise.commissaryTransfers.unshift({
        id: `tr-${Date.now()}`,
        challanNo: `CK-CH-${403 + db.enterprise.commissaryTransfers.length}`,
        toBranch: String(payload.toBranch),
        itemsSummary: String(payload.itemsSummary),
        transferValuePaisa: Number(payload.transferValuePaisa || 1450000),
        status: 'DISPATCHED',
      });
      addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'COMMISSARY_REQUISITION_DISPATCHED', `Dispatched central kitchen challan to ${String(payload.toBranch)}.`);
    } else if (type === 'TOGGLE_KDS_THROTTLE') {
      db.enterprise.kdsQueueThrottled = !db.enterprise.kdsQueueThrottled;
      addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'KDS_QUEUE_THROTTLE', `Dynamic KDS queue throttling ${db.enterprise.kdsQueueThrottled ? 'ENABLED (App quotes +12m)' : 'NORMAL'}.`);
    } else if (type === 'FAILOVER_LAN_PRIMARY') {
      const nodes = db.enterprise.lanMeshNodes;
      const curIdx = nodes.findIndex((n) => n.role === 'PRIMARY');
      if (curIdx >= 0) {
        nodes[curIdx].role = 'OFFLINE';
        const nextIdx = (curIdx + 1) % nodes.length;
        nodes[nextIdx].role = 'PRIMARY';
        addAudit('LAN Mesh', 'SYSTEM', 'LAN_PRIMARY_ELECTED', `${nodes[curIdx].name} offline; ${nodes[nextIdx].name} elected PRIMARY Edge Host (<800ms).`, 'WARNING');
      } else if (nodes.length > 0) {
        nodes[0].role = 'PRIMARY';
      }
    } else if (type === 'RESTORE_LAN_MESH') {
      db.enterprise.lanMeshNodes.forEach((n, idx) => {
        n.role = idx === 0 ? 'PRIMARY' : 'STANDBY';
      });
    } else if (type === 'ISSUE_ROYALTY_INVOICE' && payload?.id) {
      const fr = db.enterprise.franchises.find((f) => f.id === payload.id);
      if (fr && fr.invoiceStatus === 'PENDING') {
        const royaltyAmt = Math.round((fr.grossSalesPaisa * (fr.royaltyPct + fr.marketingPct)) / 100);
        fr.invoiceStatus = 'INVOICED';
        addBalancedJournal(`ROY-${Date.now().toString().slice(-4)}`, 'E-03 Franchise Royalty', `Monthly Royalty & Marketing Invoice for ${fr.branchName}`, [
          { accountCode: '1105', accountName: 'Franchise Royalty Receivable', debitPaisa: royaltyAmt, creditPaisa: 0 },
          { accountCode: '2101', accountName: 'Franchise Royalty & Marketing Revenue', debitPaisa: 0, creditPaisa: royaltyAmt },
        ]);
        addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'FRANCHISE_ROYALTY_INVOICED', `Issued royalty invoice of Rs ${Math.round(royaltyAmt / 100)} to ${fr.branchName}.`);
      }
    } else if (type === 'SETTLE_CATERING_EVENT' && payload?.id) {
      const ev = db.enterprise.cateringEvents.find((c) => c.id === payload.id);
      if (ev && !ev.settled) {
        const total = ev.headCount * ev.perHeadPaisa;
        const balance = Math.max(0, total - ev.advancePaidPaisa);
        ev.advancePaidPaisa = total;
        ev.settled = true;
        if (balance > 0) {
          addBalancedJournal(`CAT-${Date.now().toString().slice(-4)}`, 'E-05 Event Catering', `Final catering settlement for ${ev.clientName}`, [
            { accountCode: '1020', accountName: 'Bank / Raast Clearing Account', debitPaisa: balance, creditPaisa: 0 },
            { accountCode: '4050', accountName: 'Banquet & Catering Revenue', debitPaisa: 0, creditPaisa: balance },
          ]);
        }
        addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'CATERING_SETTLED', `Settled final balance Rs ${Math.round(balance / 100)} for ${ev.clientName}.`);
      }
    } else if (type === 'SIMULATE_WA_AI_VOICE' && payload?.urduText) {
      const text = String(payload.urduText);
      const lower = text.toLowerCase();
      const parts: string[] = [];
      let sumPaisa = 0;
      if (lower.includes('karahi')) {
        parts.push('1x Lahori Chicken Karahi');
        sumPaisa += 185000;
      }
      if (lower.includes('zinger') || lower.includes('burger')) {
        const qty = lower.includes('2') || lower.includes('do') ? 2 : 1;
        parts.push(`${qty}x Crispy Zinger Burger`);
        sumPaisa += qty * 55000;
      }
      if (lower.includes('naan')) {
        const qty = lower.includes('4') || lower.includes('char') ? 4 : 2;
        parts.push(`${qty}x Garlic Roghni Naan`);
        sumPaisa += qty * 11000;
      }
      if (lower.includes('margarita') || lower.includes('mint')) {
        parts.push('2x Fresh Mint Margarita');
        sumPaisa += 52000;
      }
      if (parts.length === 0) {
        parts.push('1x Chicken Malai Boti Platter + 2x Garlic Naan');
        sumPaisa = 114000;
      }
      const tax = Math.round(sumPaisa * 0.08);
      db.enterprise.whatsappAiOrders.unshift({
        id: `wai-${Date.now()}`,
        customerPhone: String(payload.phone || '0300-8819204'),
        urduTranscript: `"${text}"`,
        parsedSummary: `${parts.join(' + ')} · Auto-Parsed Urdu Voice`,
        totalPaisa: sumPaisa + tax,
        paymentStatus: 'AWAITING_LINK',
        kdsFired: false,
        createdAt: new Date().toISOString(),
      });
      addAudit('WhatsApp AI Bot', 'SYSTEM', 'E01_VOICE_PARSED', `Parsed Urdu voice note (${parts.length} line groups) & sent Raast link.`);
    } else if (type === 'SETTLE_TIP_POOL' && typeof payload?.amountPaisa === 'number') {
      const poolAmt = Math.max(0, Math.round(payload.amountPaisa));
      const eligible = db.staff.filter((s) => s.baseSalaryPaisa > 0);
      if (eligible.length > 0 && poolAmt > 0) {
        const share = Math.floor(poolAmt / eligible.length);
        let rem = poolAmt - share * eligible.length;
        for (const st of eligible) {
          const extra = rem > 0 ? 1 : 0;
          if (rem > 0) rem--;
          st.tipPoolPaisa += share + extra;
        }
        addAudit(currentUser?.name ?? 'Owner', 'OWNER', 'TIP_POOL_DISTRIBUTED', `Distributed Rs ${Math.round(poolAmt / 100)} equally across ${eligible.length} staff.`);
      }
    } else if (type === 'CONFIRM_SUPPLIER_PO_RATE' && payload?.id) {
      const po = db.enterprise.supplierPOs.find((p) => p.id === payload.id);
      if (po && po.status === 'SENT_WA') {
        if (typeof payload.unitRatePaisa === 'number' && payload.unitRatePaisa > 0) {
          po.unitRatePaisa = Math.round(payload.unitRatePaisa);
          po.totalPaisa = Math.round(po.unitRatePaisa * po.qty);
        }
        po.status = 'RATE_CONFIRMED';
        addAudit(po.supplierName, 'SUPPLIER', 'E07_PO_RATE_CONFIRMED', `Supplier confirmed mobile rate for ${po.poNumber} (${po.qty}${po.unit} ${po.ingredientName}).`);
      }
    } else if (type === 'RECEIVE_SUPPLIER_PO' && payload?.id) {
      const po = db.enterprise.supplierPOs.find((p) => p.id === payload.id);
      if (po && po.status !== 'RECEIVED_GRN') {
        po.status = 'RECEIVED_GRN';
        const ing = db.ingredients.find((i) => i.id === po.ingredientId);
        if (ing) {
          const prevVal = ing.stockQty * ing.avgCostPaisa;
          const newVal = po.qty * po.unitRatePaisa;
          const nextQty = Number((ing.stockQty + po.qty).toFixed(2));
          ing.stockQty = nextQty;
          if (nextQty > 0) {
            ing.avgCostPaisa = Math.round((prevVal + newVal) / nextQty);
          }
        }
        db.stockLogs.unshift({
          id: `sl-${Date.now()}`,
          type: 'MANDI_PURCHASE',
          ingredientName: po.ingredientName,
          qtyDelta: po.qty,
          unit: po.unit,
          costPaisa: po.totalPaisa,
          reason: `E-07 B2B GRN (${po.poNumber} · ${po.supplierName})`,
          authorizedBy: currentUser?.name ?? 'Manager',
          createdAt: new Date().toISOString(),
        });
        addBalancedJournal(po.poNumber, 'E-07 Supplier Auto-PO', `B2B Stock Receipt ${po.poNumber} from ${po.supplierName}`, [
          { accountCode: '1301', accountName: 'Raw Kitchen Inventory', debitPaisa: po.totalPaisa, creditPaisa: 0 },
          { accountCode: '2001', accountName: 'Accounts Payable — B2B Suppliers', debitPaisa: 0, creditPaisa: po.totalPaisa },
        ]);
        addAudit(currentUser?.name ?? 'Manager', currentUser?.role ?? 'MANAGER', 'E07_PO_GRN_RECEIVED', `Received ${po.poNumber} (+${po.qty}${po.unit} ${po.ingredientName}) & posted balanced AP journal.`);
      }
    }
    saveDb();
    res.json(getPublicContext());
  });

  // 17. Live Gemini AI Routes (E-01 WhatsApp Urdu/Roman-Urdu Bot + E-06 Prep Forecast)
  app.post('/api/v1/enterprise/ai-whatsapp-parse', requireModule('E-01'), async (req, res) => {
    const { transcript, phone } = req.body as { transcript?: string; phone?: string };
    if (!transcript?.trim()) {
      res.status(400).json({ error: 'EMPTY_TRANSCRIPT', message: 'Enter an Urdu, Roman Urdu, or English customer message.' });
      return;
    }
    try {
      const parsed = await parseWhatsAppOrderWithGemini(
        transcript.trim(),
        db.catalog,
        db.branchName,
        db.currency
      );
      let subtotalPaisa = 0;
      const summaryParts: string[] = [];
      for (const line of parsed.items) {
        const cat = db.catalog.find((c) => c.id === line.itemId) || db.catalog[0];
        const qty = Math.max(1, Math.round(line.qty || 1));
        subtotalPaisa += cat.pricePaisa * qty;
        summaryParts.push(`${qty}x ${cat.name}${line.modifierNote ? ` (${line.modifierNote})` : ''}`);
      }
      const taxPaisa = Math.round(subtotalPaisa * 0.08);
      const totalPaisa = subtotalPaisa + taxPaisa;
      const custPhone = phone?.trim() || '0300-8819204';

      db.enterprise.whatsappAiOrders.unshift({
        id: `wai-${Date.now()}`,
        customerPhone: custPhone,
        urduTranscript: `"${transcript.trim()}"`,
        parsedSummary: `${summaryParts.join(' + ')} · Gemini AI (${parsed.confidenceLabel}${parsed.deliveryArea ? ` · ${parsed.deliveryArea}` : ''})`,
        totalPaisa,
        paymentStatus: 'AWAITING_LINK',
        kdsFired: false,
        createdAt: new Date().toISOString(),
      });

      pushSendqonMessage({
        recipientPhone: custPhone,
        recipientName: 'WhatsApp AI Customer',
        category: 'AI_BOT',
        messageBody: `${parsed.replyUrduEnglish} | Total: ${db.currency} ${Math.round(totalPaisa / 100)} (Raast Pay Link Sent)`,
        status: 'SENT',
      });

      addAudit(
        'Gemini AI Bot',
        'SYSTEM',
        'E01_GEMINI_ORDER_PARSED',
        `Gemini parsed order (${summaryParts.join(', ')}) for ${custPhone} [${parsed.confidenceLabel}].`
      );
      saveDb();
      res.json({ parsed, context: getPublicContext() });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gemini AI parsing failed.';
      res.status(502).json({ error: 'GEMINI_AI_ERROR', message: msg });
    }
  });

  app.post('/api/v1/enterprise/ai-forecast', requireModule('E-06'), async (_req, res) => {
    try {
      const result = await generatePrepForecastWithGemini(
        db.orders,
        db.catalog,
        db.ingredients,
        db.branchName
      );

      db.enterprise.prepForecasts = result.prepItems.map((f, idx) => ({
        itemId: `pf-ai-${Date.now()}-${idx}`,
        itemName: `${f.dishName} (${f.unit})`,
        predictedTonightUnits: Math.max(1, Math.round(f.recommendedQty * 1.15)),
        recommendedPrepQty: Math.max(1, Math.round(f.recommendedQty)),
        confidencePct: f.riskLevel === 'HIGH' ? 94 : f.riskLevel === 'MEDIUM' ? 88 : 82,
        reason: f.rationale,
      }));

      addAudit(
        currentUser?.name ?? 'Owner',
        currentUser?.role ?? 'OWNER',
        'E06_GEMINI_FORECAST_GENERATED',
        `Gemini AI generated ${result.prepItems.length} live kitchen prep recommendations for ${db.branchName}.`
      );
      saveDb();
      res.json({
        executiveSummary: result.summary,
        peakWindowWarning: `${result.peakWindow}${result.throttleReason ? ` — ${result.throttleReason}` : ''}`,
        context: getPublicContext(),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gemini AI forecasting failed.';
      res.status(502).json({ error: 'GEMINI_AI_ERROR', message: msg });
    }
  });

  // 17B. Menu Engineering BCG Profitability Advisor (Live Gemini AI + 1-Click Price Apply)
  app.post('/api/v1/analytics/menu-engineering/advise', async (_req, res) => {
    try {
      const report = computeMenuEngineeringReport(db.catalog, db.ingredients, db.orders, db.branchName);
      const advice = await generateMenuEngineeringAdviceWithGemini(
        report,
        db.ingredients,
        db.branchName,
        db.currency
      );
      addAudit(
        currentUser?.name ?? 'Owner',
        currentUser?.role ?? 'OWNER',
        'MENU_ENGINEERING_AI_ADVISED',
        `Gemini AI generated ${advice.pricingActions.length} pricing & ${advice.comboOpportunities.length} combo recommendations for ${db.branchName}.`
      );
      saveDb('MENU_ENGINEERING_AI_ADVISED');
      res.json({ report, advice, context: getPublicContext() });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Menu Engineering Gemini AI analysis failed.';
      res.status(502).json({ error: 'GEMINI_AI_ERROR', message: msg });
    }
  });

  app.post('/api/v1/analytics/menu-engineering/apply-price', (req, res) => {
    const { itemId, newPricePaisa, reason } = req.body as {
      itemId?: string;
      newPricePaisa?: number;
      reason?: string;
    };
    const item = db.catalog.find((c) => c.id === itemId);
    if (!item || !newPricePaisa || newPricePaisa <= 0) {
      res.status(400).json({ error: 'INVALID_PRICE_UPDATE', message: 'Valid menu item and positive price required.' });
      return;
    }
    const prevPaisa = item.branchPrices?.[db.branchName] ?? item.pricePaisa;
    const rounded = Math.round(newPricePaisa);
    item.pricePaisa = rounded;
    item.branchPrices = { ...(item.branchPrices || {}), [db.branchName]: rounded };
    addAudit(
      currentUser?.name ?? 'Owner',
      currentUser?.role ?? 'OWNER',
      'MENU_ENGINEERING_PRICE_APPLIED',
      `Updated ${item.name} from ${Math.round(prevPaisa / 100)} to ${Math.round(rounded / 100)} ${db.currency} (${reason || 'Menu Engineering Advisor'}).`
    );
    saveDb('MENU_PRICE_UPDATED');
    res.json({ item, context: getPublicContext() });
  });

  // 17C. Hardware Peripheral Hub — Cash Drawer Kick & Device Audit Endpoint
  app.post('/api/v1/hardware/drawer-kick', (req, res) => {
    const { reason, mode = 'SIMULATOR', orderNumber } = req.body as {
      reason?: string;
      mode?: 'USB' | 'SERIAL' | 'SIMULATOR';
      orderNumber?: string;
    };
    const detail = orderNumber
      ? `ESC/POS drawer pulse (\\x1B\\x70\\x00\\x19\\xFA) triggered via ${mode} for ${orderNumber}${reason ? ` · ${reason}` : ''}.`
      : `Manual cash drawer kick pulse via ${mode}${reason ? ` · ${reason}` : ''}.`;
    addAudit(
      currentUser?.name ?? 'Cashier',
      currentUser?.role ?? 'CASHIER',
      orderNumber ? 'HARDWARE_DRAWER_KICK_SALE' : 'HARDWARE_DRAWER_KICK_MANUAL',
      detail,
      orderNumber ? 'INFO' : 'WARNING',
      `CAM-01-${new Date().toTimeString().slice(0, 8)}`
    );
    saveDb('HARDWARE_DRAWER_KICK');
    res.json({ ok: true, mode, context: getPublicContext() });
  });

  // 18. Operqon Multi-Tenant Platform Admin Console (Cloud SQL PostgreSQL)
  app.get('/api/v1/platform/tenants', async (_req, res) => {
    tenantsDirectory = await listTenantsFromSql();
    res.json({ activeTenantId, tenants: tenantsDirectory });
  });

  app.post('/api/v1/platform/tenants', async (req, res) => {
    const { name, branchName, currency = 'PKR', packageTier = 'GROWTH' } = req.body as {
      name: string;
      branchName: string;
      currency?: CurrencyCode;
      packageTier?: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
    };
    if (!name?.trim() || !branchName?.trim()) {
      res.status(400).json({ error: 'INVALID_TENANT', message: 'Restaurant tenant name and flagship branch name are required.' });
      return;
    }
    try {
      const seedState = createSeedForTenant({
        tenantId: 'pending',
        tenantName: name.trim(),
        branchName: branchName.trim(),
        currency,
        packageTier,
      });
      const created = await createTenantInSql({
        name: name.trim(),
        branchName: branchName.trim(),
        currency,
        packageTier,
        seedState,
      });
      tenantCache.set(created.id, seedState);
      tenantsDirectory = await listTenantsFromSql();
      addAudit(currentUser?.name ?? 'Platform Admin', currentUser?.role ?? 'PLATFORM_ADMIN', 'TENANT_PROVISIONED', `Provisioned isolated PostgreSQL tenant "${created.name}" (${created.currency}, ${created.packageTier}).`);
      saveDb();
      res.json({ tenant: created, context: getPublicContext() });
    } catch (err) {
      res.status(500).json({ error: 'PROVISION_FAILED', message: err instanceof Error ? err.message : 'Could not provision tenant.' });
    }
  });

  app.post('/api/v1/platform/switch-tenant', async (req, res) => {
    const { tenantId } = req.body as { tenantId: string };
    tenantsDirectory = await listTenantsFromSql();
    const target = tenantsDirectory.find((t) => t.id === tenantId);
    if (!target) {
      res.status(404).json({ error: 'TENANT_NOT_FOUND', message: 'Requested tenant workspace not found.' });
      return;
    }
    await ensureTenantLoaded(target.id);
    const sessionToken = currentUser
      ? signSessionToken({
          id: currentUser.id,
          name: currentUser.name,
          role: currentUser.role,
          authMode: currentUser.authMode || 'OIDC',
          tenantId: target.id,
          email: currentUser.email,
        })
      : undefined;
    if (sessionToken) {
      setSessionCookies(req, res, sessionToken, target.id);
    }
    res.json({ tenantId: target.id, sessionToken, context: getPublicContext() });
  });

  app.post('/api/v1/platform/tenants/:id/status', async (req, res) => {
    const { status } = req.body as { status: 'ACTIVE' | 'SUSPENDED' };
    if (status !== 'ACTIVE' && status !== 'SUSPENDED') {
      res.status(400).json({ error: 'INVALID_STATUS' });
      return;
    }
    if (req.params.id === DEFAULT_TENANT_ID && status === 'SUSPENDED') {
      res.status(409).json({ error: 'CANNOT_SUSPEND_PRIMARY', message: 'Cannot suspend the primary flagship tenant.' });
      return;
    }
    await setTenantStatusInSql(req.params.id, status);
    tenantsDirectory = await listTenantsFromSql();
    res.json({ tenants: tenantsDirectory, context: getPublicContext() });
  });

  // Reset demo data endpoint (resets current tenant cleanly in Cloud SQL)
  app.post('/api/v1/system/reset-demo', async (_req, res) => {
    const meta = tenantsDirectory.find((t) => t.id === activeTenantId);
    db = createSeedForTenant({
      tenantId: activeTenantId,
      tenantName: meta?.name || 'Rektrs Flagship BBQ & Burgers',
      branchName: meta?.branchName || 'Gulberg III Flagship',
      currency: meta?.currency || 'PKR',
      packageTier: meta?.packageTier || 'SCALE',
    });
    currentUser = { id: 'staff-owner', name: 'Asad Ahmad', role: 'OWNER', authMode: 'OIDC' };
    tenantCache.set(activeTenantId, db);
    await saveTenantSnapshotToSql(activeTenantId, db);
    res.json(getPublicContext());
  });

  const httpServer = http.createServer(app);

  // Vite / Static Middleware
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Rektrs Restaurant System v3.1 server running at http://localhost:${PORT}`);
  });
}

startServer();
