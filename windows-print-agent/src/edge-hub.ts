/**
 * ZillBill Edge Hub (agent v1.2.1) — Cashier-PC local order store.
 * Publisher: Rektrs (Private) Limited
 *
 * Design decision (2026-12-18): the cashier PC agent is the restaurant's local
 * hub (Toast Local Sync / Lightspeed local-network pattern). When the
 * internet is down but the router LAN is up, waiter mobiles and the Till
 * send orders to this agent over Wi-Fi; orders live in a local SQLite
 * database, appear in Held/Open, print their KOT on the owner-set kitchen
 * slot, take cash / manual-reference payment, and sync to the cloud
 * idempotently when the internet returns.
 *
 * Storage: Node's built-in `node:sqlite` (embedded Node 22+/24 in the exe;
 * no native dependency, nothing extra to install on Windows). WAL mode +
 * synchronous=FULL so a power cut does not lose a placed order.
 *
 * Fallback if `node:sqlite` is unavailable in the runtime: Edge Hub refuses
 * to start with a clear EDGE_SQLITE_UNAVAILABLE error and the print agent
 * keeps running exactly as before (printing is never taken down by Edge
 * Hub). There is deliberately no silent JSON-file fallback for orders:
 * order and payment data must not live in a store without transactions.
 *
 * Money: ONE contract everywhere (web LAN API, this store, cloud sync):
 * integer paisa in *Paisa fields. Legacy rupee-denominated fields are
 * accepted on
 * intake only (older clients) and never emitted.
 * Tax: charged ONLY when the menu snapshot rules say a fiscal/tax plugin is
 * configured (`rules.taxConfigured === true`) with a rate. No tax plugin =
 * tax exactly 0, enforced here server-side (2026-12-14).
 * Printer slots: owner-set, no hard lock. A KOT first tries the kitchen
 * slot the owner assigned; with Printer Fallback ON (default) it prints
 * on another available printer when that one is off/not found, and the
 * print job records the actual printer + fallback flag. A possibly
 * partial (UNKNOWN) print is never resent in full to another printer.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { DurableDiskQueue } from './disk-queue.js';
import { sha256Hex } from './disk-queue.js';

export type EdgeOrderStatus = 'HELD' | 'FIRED' | 'PAID' | 'CANCELLED';

export interface EdgeMenuItem {
  id: string;
  name: string;
  urduName?: string;
  pricePaisa: number;
  station?: string;
  kitchenId?: string;
  kitchenName?: string;
  category?: string;
  soldOut86?: boolean;
}

export interface EdgeMenuRules {
  serviceChargeBps: number;
  /** Channels the service charge applies to (cloud rule mirror). */
  serviceChargeApplyTo: string[];
  /** Cash tax rate; cloud recomputes per tender on sync. */
  taxBps: number;
  /** true only when an FBR/other fiscal plugin is configured in cloud. */
  taxConfigured: boolean;
}

export interface EdgeMenuSnapshot {
  version?: string;
  updatedAt?: string;
  currency?: string;
  tenantId?: string;
  branchId?: string;
  branchName?: string;
  items: EdgeMenuItem[];
  tables?: Array<{ id: string; name: string; zone?: string; seats?: number; status?: string }>;
  rules: EdgeMenuRules;
}

export interface EdgeOrderItemView {
  itemId: string;
  name: string;
  urduName: string | null;
  qty: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
  discountPaisa: number;
  note: string | null;
  seatNo: number | null;
  courseNo: number | null;
  modifiers: Array<Record<string, unknown>>;
  kitchenId: string | null;
  kitchenName: string | null;
  station: string | null;
}

export interface EdgePaymentView {
  id: string;
  /** Client idempotency key, echoed to cloud sync so a re-sent order
   *  can never duplicate a payment cloud-side. */
  idempotencyKey: string | null;
  method: string;
  amountPaisa: number;
  tenderedPaisa: number | null;
  changePaisa: number | null;
  reference: string | null;
  createdAt: string;
}

export interface EdgePrintJobView {
  id: string;
  documentType: string;
  /** Owner-assigned slot for this job. */
  slot: string | null;
  /** Slot/printer that actually printed (differs when fallback was used). */
  printedSlot: string | null;
  printedPrinter: string | null;
  fallbackUsed: boolean;
  state: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EdgeOrderView {
  uuid: string;
  localNumber: string;
  cloudOrderId: string | null;
  cloudNumber: string | null;
  status: EdgeOrderStatus;
  syncState: string;
  /**
   * Monotonic per-order revision: 1 at creation, +1 on every local
   * mutation (fire, payment). This — not a wall-clock timestamp — is
   * the sync ordering/ACK token: two mutations inside one millisecond
   * or a skewed PC clock can no longer make newer state look older.
   */
  revision: number;
  tenantId: string;
  branchId: string;
  tableId: string | null;
  tableName: string | null;
  sectionName: string | null;
  orderType: string;
  customerName: string | null;
  waiterName: string | null;
  items: EdgeOrderItemView[];
  payments: EdgePaymentView[];
  printJobs: EdgePrintJobView[];
  subtotalPaisa: number;
  serviceChargePaisa: number;
  taxPaisa: number;
  discountPaisa: number;
  totalPaisa: number;
  paidPaisa: number;
  balancePaisa: number;
  createdAt: string;
  updatedAt: string;
  deduplicated?: boolean;
}

export class EdgeError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

const SCHEMA_VERSION = 4;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS edge_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS local_orders (
  uuid TEXT PRIMARY KEY,
  local_seq INTEGER NOT NULL UNIQUE,
  local_number TEXT NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  station_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('HELD','FIRED','PAID','CANCELLED')),
  table_id TEXT,
  table_name TEXT,
  section_name TEXT,
  order_type TEXT NOT NULL DEFAULT 'DINE_IN',
  customer_name TEXT,
  waiter_name TEXT,
  subtotal_minor INTEGER NOT NULL,
  service_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  cloud_order_id TEXT,
  cloud_number TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  sync_state TEXT NOT NULL DEFAULT 'PENDING',
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_orders_status ON local_orders(status, created_at);
CREATE TABLE IF NOT EXISTS local_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_uuid TEXT NOT NULL REFERENCES local_orders(uuid),
  menu_item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_urdu TEXT,
  qty REAL NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  line_total_minor INTEGER NOT NULL,
  note TEXT,
  kitchen_id TEXT,
  kitchen_name TEXT,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  seat_no INTEGER,
  course_no INTEGER,
  modifiers_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_local_items_order ON local_order_items(order_uuid);
CREATE TABLE IF NOT EXISTS local_payments (
  id TEXT PRIMARY KEY,
  order_uuid TEXT NOT NULL REFERENCES local_orders(uuid),
  method TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  tendered_minor INTEGER,
  change_minor INTEGER,
  reference TEXT,
  idempotency_key TEXT UNIQUE,
  fingerprint TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_payments_order ON local_payments(order_uuid);
CREATE TABLE IF NOT EXISTS local_print_jobs (
  id TEXT PRIMARY KEY,
  order_uuid TEXT NOT NULL REFERENCES local_orders(uuid),
  document_type TEXT NOT NULL DEFAULT 'KOT',
  slot TEXT,
  kitchen_id TEXT,
  kitchen_name TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_base64 TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  disk_queue_job_id TEXT,
  printed_slot TEXT,
  printed_printer TEXT,
  fallback_used INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'QUEUED',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_print_jobs_order ON local_print_jobs(order_uuid);
CREATE TABLE IF NOT EXISTS sync_outbox (
  id TEXT PRIMARY KEY,
  order_uuid TEXT NOT NULL UNIQUE REFERENCES local_orders(uuid),
  event_type TEXT NOT NULL DEFAULT 'ORDER_UPSERT',
  state TEXT NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_state ON sync_outbox(state, next_attempt_at);
CREATE TABLE IF NOT EXISTS menu_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version TEXT,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_uuid TEXT,
  action TEXT NOT NULL,
  detail_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_order ON audit(order_uuid, id);
`;

function toMinor(rupees: number): number {
  return Math.round(Number(rupees) * 100);
}
function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}
function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}
function parseModifiers(raw: unknown): Array<Record<string, unknown>> {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw)) as unknown;
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
}
/** Stable payload fingerprint for idempotency-key reuse checks. */
function fingerprintOf(parts: unknown[]): string {
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any;

function openSqlite(dbPath: string): Db {
  try {
    // import.meta.url is empty in the CJS bundle inside the exe; fall back
    // to an absolute-path anchor so createRequire works in both shapes.
    let req: ReturnType<typeof createRequire>;
    try {
      req = createRequire(import.meta.url);
    } catch {
      req = createRequire(path.join(process.cwd(), 'edge-hub-anchor.cjs'));
    }
    const sqlite = req('node:sqlite') as { DatabaseSync: new (p: string) => Db };
    return new sqlite.DatabaseSync(dbPath);
  } catch (err) {
    throw new EdgeError(
      503,
      'EDGE_SQLITE_UNAVAILABLE',
      `Edge Hub needs Node built-in node:sqlite (Node 22+/24 embedded in the agent exe). ` +
        `This runtime (${process.version}) does not provide it, so Edge Hub is off; printing continues normally. ` +
        `(${(err as Error)?.message || err})`
    );
  }
}


/** Normalize canonical / web-settings / cloud-settings / v1 rules. */
export function normalizeSnapshotRules(input: Record<string, unknown>): EdgeMenuRules {
  const rulesRaw = (input.rules || {}) as Record<string, unknown>;
  const settings = (input.settings || {}) as Record<string, unknown>;
  const svc = (settings.serviceCharge || {}) as Record<string, unknown>;
  const tax = (settings.tax || {}) as Record<string, unknown>;
  const taxConfig = (settings.taxConfig || {}) as Record<string, unknown>;

  let serviceChargeBps = 0;
  if (Number.isFinite(num(rulesRaw.serviceChargeBps))) serviceChargeBps = num(rulesRaw.serviceChargeBps);
  else if (Number.isFinite(num(rulesRaw.serviceChargePercent))) serviceChargeBps = num(rulesRaw.serviceChargePercent) * 100;
  else if (svc.enabled === true && Number.isFinite(num(svc.bps))) serviceChargeBps = num(svc.bps);
  else if (settings.serviceChargeEnabled === true && Number.isFinite(num(settings.serviceChargeBps))) {
    serviceChargeBps = num(settings.serviceChargeBps);
  }
  serviceChargeBps = Math.max(0, Math.min(3000, Math.round(serviceChargeBps)));

  let applyTo: string[] = [];
  if (Array.isArray(rulesRaw.serviceChargeApplyTo)) {
    applyTo = rulesRaw.serviceChargeApplyTo.map((v) => str(v).toUpperCase()).filter(Boolean);
  } else if (Object.keys(svc).length) {
    if (svc.applyDineIn !== false) applyTo.push('DINE_IN', 'QR_GUEST');
    if (svc.applyTakeaway === true) applyTo.push('TAKEAWAY', 'WEBSTORE');
    if (svc.applyDelivery === true) applyTo.push('DELIVERY');
  } else if (settings.serviceChargeEnabled !== undefined || rulesRaw.serviceChargePercent !== undefined) {
    // Web settings shape carries apply flags when present; v1 percent
    // snapshots applied to dine-in (the only offline channel then).
    if (settings.serviceChargeApplyDineIn !== false) applyTo.push('DINE_IN', 'QR_GUEST');
    if (settings.serviceChargeApplyTakeaway === true) applyTo.push('TAKEAWAY', 'WEBSTORE');
    if (settings.serviceChargeApplyDelivery === true) applyTo.push('DELIVERY');
  }
  if (serviceChargeBps === 0) applyTo = [];

  // Tax: charged ONLY when a fiscal/tax plugin is configured in cloud.
  let taxConfigured = false;
  let taxBps = 0;
  if (rulesRaw.taxConfigured !== undefined || rulesRaw.taxBps !== undefined || rulesRaw.taxPercent !== undefined) {
    taxConfigured = rulesRaw.taxConfigured === true;
    taxBps = Number.isFinite(num(rulesRaw.taxBps))
      ? num(rulesRaw.taxBps)
      : Number.isFinite(num(rulesRaw.taxPercent)) ? num(rulesRaw.taxPercent) * 100 : 0;
  } else if (Object.keys(tax).length) {
    taxConfigured = tax.chargeable === true;
    taxBps = taxConfigured
      ? (Number.isFinite(num(tax.cashTaxBps)) && num(tax.cashTaxBps) > 0
          ? num(tax.cashTaxBps)
          : Number.isFinite(num(tax.flatTaxRatePct)) ? num(tax.flatTaxRatePct) * 100 : 0)
      : 0;
  } else if (Object.keys(taxConfig).length || settings.taxMode !== undefined) {
    const authority = str(taxConfig.taxAuthority).toUpperCase();
    taxConfigured =
      !(settings.dualTaxEnabled === false && settings.zatcaEnabled === false) &&
      settings.taxRegistered !== false &&
      str(settings.taxMode).toUpperCase() !== 'NONE' &&
      authority !== '' && authority !== 'NONE';
    taxBps = taxConfigured && Number.isFinite(num(taxConfig.cashTaxBps)) ? num(taxConfig.cashTaxBps) : 0;
  }
  if (!taxConfigured) taxBps = 0;
  taxBps = Math.max(0, Math.min(10000, Math.round(taxBps)));
  return { serviceChargeBps, serviceChargeApplyTo: applyTo, taxBps, taxConfigured };
}

export interface EdgeHubConfig {
  tenantId: string;
  branchId: string;
  stationId: string;
  /** Owner-set kitchen slot resolver: returns 'KOT1' | 'KOT2' | null. */
  resolveKitchenSlot?: (kitchenId?: string, kitchenName?: string) => string | null;
}

export class EdgeHubStore {
  private readonly db: Db;
  readonly dbPath: string;
  private readonly config: EdgeHubConfig;

  constructor(dataDir: string, config: EdgeHubConfig) {
    this.config = config;
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'edge-hub.db');
    const existed = fs.existsSync(this.dbPath);
    this.db = openSqlite(this.dbPath);
    this.db.exec('PRAGMA journal_mode=WAL;');
    this.db.exec('PRAGMA synchronous=FULL;');
    this.db.exec('PRAGMA foreign_keys=ON;');
    this.db.exec('PRAGMA busy_timeout=5000;');
    this.migrate(existed);
    this.backupIfDue(dataDir);
  }

  /** Idempotent migration; a pre-migration file backup is taken first. */
  private migrate(existed: boolean): void {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    const current = Number(row?.user_version || 0);
    if (current >= SCHEMA_VERSION) {
      // Still run CREATE IF NOT EXISTS so a half-created file self-heals.
      this.db.exec(SCHEMA_SQL);
      this.ensureItemColumns();
      this.ensurePrintJobColumns();
      this.ensureRevisionColumns();
      return;
    }
    if (existed) {
      try {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        fs.copyFileSync(this.dbPath, `${this.dbPath}.bak-${stamp}`);
      } catch {
        /* backup is best-effort; migration itself is transactional */
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec(SCHEMA_SQL);
      this.ensureItemColumns();
      this.ensurePrintJobColumns();
      this.ensureRevisionColumns();
      this.db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  /** v2 item columns on a v1 database (idempotent). */
  private ensureItemColumns(): void {
    const cols = (this.db.prepare('PRAGMA table_info(local_order_items)').all() as Array<{ name: string }>).map((c) => c.name);
    const add: Array<[string, string]> = [
      ['discount_minor', 'INTEGER NOT NULL DEFAULT 0'],
      ['seat_no', 'INTEGER'],
      ['course_no', 'INTEGER'],
      ['modifiers_json', 'TEXT'],
    ];
    for (const [name, type] of add) {
      if (!cols.includes(name)) this.db.exec(`ALTER TABLE local_order_items ADD COLUMN ${name} ${type}`);
    }
  }

  /** v3 print-outcome columns on a v1/v2 database (idempotent). */
  private ensurePrintJobColumns(): void {
    const cols = (this.db.prepare('PRAGMA table_info(local_print_jobs)').all() as Array<{ name: string }>).map((c) => c.name);
    const add: Array<[string, string]> = [
      ['printed_slot', 'TEXT'],
      ['printed_printer', 'TEXT'],
      ['fallback_used', 'INTEGER NOT NULL DEFAULT 0'],
    ];
    for (const [name, type] of add) {
      if (!cols.includes(name)) this.db.exec(`ALTER TABLE local_print_jobs ADD COLUMN ${name} ${type}`);
    }
  }

  /** v4 columns on a v1–v3 database (idempotent): order revision +
   *  payment payload fingerprint. Existing orders start at revision 1;
   *  their next mutation makes them revision 2, so a pre-upgrade sync
   *  snapshot can never ACK over post-upgrade state. */
  private ensureRevisionColumns(): void {
    const orderCols = (this.db.prepare('PRAGMA table_info(local_orders)').all() as Array<{ name: string }>).map((c) => c.name);
    if (!orderCols.includes('revision')) {
      this.db.exec('ALTER TABLE local_orders ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
    }
    const payCols = (this.db.prepare('PRAGMA table_info(local_payments)').all() as Array<{ name: string }>).map((c) => c.name);
    if (!payCols.includes('fingerprint')) {
      this.db.exec('ALTER TABLE local_payments ADD COLUMN fingerprint TEXT');
    }
  }

  /** Daily VACUUM INTO backup under <dataDir>/edge-backups, keep last 7. */
  private backupIfDue(dataDir: string): void {
    try {
      const dir = path.join(dataDir, 'edge-backups');
      fs.mkdirSync(dir, { recursive: true });
      const today = new Date().toISOString().slice(0, 10);
      const target = path.join(dir, `edge-hub-${today}.db`);
      if (!fs.existsSync(target)) {
        // Vacuum to a temp name then rename: a power cut mid-vacuum
        // must not leave a corrupt file that looks like today's backup.
        const tmp = `${target}.tmp-${process.pid}`;
        try { fs.unlinkSync(tmp); } catch { /* none */ }
        this.db.prepare('VACUUM INTO ?').run(tmp);
        fs.renameSync(tmp, target);
      }
      const files = fs.readdirSync(dir).filter((f) => f.startsWith('edge-hub-') && f.endsWith('.db')).sort();
      for (const old of files.slice(0, Math.max(0, files.length - 7))) {
        try { fs.unlinkSync(path.join(dir, old)); } catch { /* ignore */ }
      }
    } catch {
      /* backup failure must never stop the hub */
    }
  }

  /** Manual backup (GUI button): consistent VACUUM INTO copy. */
  backupTo(targetPath: string): void {
    const tmp = `${targetPath}.tmp-${process.pid}`;
    try { fs.unlinkSync(tmp); } catch { /* none */ }
    this.db.prepare('VACUUM INTO ?').run(tmp);
    fs.renameSync(tmp, targetPath);
  }

  close(): void {
    try { this.db.close(); } catch { /* ignore */ }
  }

  private audit(orderUuid: string | null, action: string, detail: unknown): void {
    this.db
      .prepare('INSERT INTO audit (order_uuid, action, detail_json, created_at) VALUES (?, ?, ?, ?)')
      .run(orderUuid, action, detail == null ? null : JSON.stringify(detail), new Date().toISOString());
  }

  private metaGet(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM edge_meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }
  private metaSet(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO edge_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  /* ---------------- menu snapshot ---------------- */

  getMenuSnapshot(): (EdgeMenuSnapshot & { storedAt: string }) | null {
    const row = this.db.prepare('SELECT version, payload_json, updated_at FROM menu_snapshot WHERE id = 1').get() as
      | { version: string | null; payload_json: string; updated_at: string }
      | undefined;
    if (!row) return null;
    let parsed: EdgeMenuSnapshot;
    try {
      parsed = JSON.parse(row.payload_json) as EdgeMenuSnapshot;
    } catch {
      // A corrupt stored snapshot must surface as a clean, generic
      // error — never a raw parser/SQLite message to a LAN client.
      throw new EdgeError(503, 'MENU_SNAPSHOT_CORRUPT', 'The stored menu snapshot could not be read. It will be refreshed from the live system.');
    }
    return { ...parsed, version: parsed.version || row.version || undefined, storedAt: row.updated_at };
  }

  /**
   * Store a menu snapshot. Canonical shape (web PUT and cloud GET both
   * emit it; the two legacy shapes below are normalized into it):
   *   { version?, tenantId?, items: [{ id, name, urduName?, pricePaisa,
   *     station?, kitchenId?, kitchenName?, category?, soldOut86? }],
   *     tables?, rules: { serviceChargeBps, serviceChargeApplyTo[],
   *     taxBps, taxConfigured } }
   * Legacy accepted: web { menu:[pricePaisa], settings:{taxConfig,
   * serviceChargeBps/Enabled, taxMode} }, cloud { items, settings:{tax:
   * {chargeable,cashTaxBps}, serviceCharge:{enabled,bps,apply*}} },
   * agent-v1 { items:[price in rupees], rules:{serviceChargePercent,
   * taxPercent, taxConfigured} }.
   */
  putMenuSnapshot(input: Record<string, unknown>): EdgeMenuSnapshot & { storedAt: string } {
    const tenantIn = str(input.tenantId);
    if (tenantIn && tenantIn !== this.config.tenantId) {
      throw new EdgeError(403, 'SNAPSHOT_TENANT_MISMATCH', 'Menu snapshot belongs to another tenant.');
    }
    const branchIn = str(input.branchId);
    if (branchIn && branchIn !== this.config.branchId) {
      throw new EdgeError(403, 'SNAPSHOT_BRANCH_MISMATCH', 'Menu snapshot belongs to another branch.');
    }
    const rawItems = (Array.isArray(input.items) ? input.items : Array.isArray(input.menu) ? input.menu : null) as unknown[] | null;
    if (!rawItems) throw new EdgeError(400, 'INVALID_MENU_SNAPSHOT', 'menu snapshot requires an items array.');
    if (rawItems.length > 5000) {
      throw new EdgeError(400, 'INVALID_MENU_SNAPSHOT', 'menu snapshot has too many items.');
    }
    if (Array.isArray(input.tables) && input.tables.length > 1000) {
      throw new EdgeError(400, 'INVALID_MENU_SNAPSHOT', 'menu snapshot has too many tables.');
    }
    // A cloud fault returning an empty menu must not wipe the last
    // good snapshot that offline ordering depends on.
    if (rawItems.length === 0 && this.getMenuSnapshot()) {
      throw new EdgeError(400, 'EMPTY_MENU_SNAPSHOT', 'Empty menu snapshot refused; keeping the previous snapshot for offline ordering.');
    }
    const incomingAt = Date.parse(str(input.updatedAt ?? input.generatedAt ?? input.sentAt));
    const existingSnap = this.getMenuSnapshot();
    const existingAt = existingSnap ? Date.parse(existingSnap.updatedAt || existingSnap.storedAt) : NaN;
    if (Number.isFinite(incomingAt) && Number.isFinite(existingAt) && incomingAt < existingAt - 60_000) {
      throw new EdgeError(409, 'STALE_MENU_SNAPSHOT', 'Menu snapshot is older than the stored one; keeping the newer snapshot.');
    }
    const items: EdgeMenuItem[] = rawItems.map((raw, i) => {
      const r = (raw || {}) as Record<string, unknown>;
      const id = str(r.id ?? r.itemId ?? r.menuItemId);
      const name = str(r.name);
      const pricePaisa = Number.isFinite(num(r.pricePaisa))
        ? Math.round(num(r.pricePaisa))
        : Number.isFinite(num(r.price ?? r.unitPrice))
          ? toMinor(num(r.price ?? r.unitPrice))
          : NaN;
      if (!id || id.length > 128 || !name || name.length > 200 ||
          !Number.isFinite(pricePaisa) || pricePaisa < 0 || pricePaisa > 100_000_000) {
        throw new EdgeError(400, 'INVALID_MENU_ITEM', `items[${i}] needs id, name and a non-negative pricePaisa.`);
      }
      return {
        id,
        name,
        urduName: str(r.urduName ?? r.nameUrdu) || undefined,
        pricePaisa,
        station: str(r.station) || undefined,
        kitchenId: str(r.kitchenId) || undefined,
        kitchenName: str(r.kitchenName) || str(r.station) || undefined,
        category: str(r.category) || undefined,
        soldOut86: r.soldOut86 === true || undefined,
      };
    });
    // Duplicate item ids would make offline pricing ambiguous (the
    // last one silently wins in the lookup map) — refuse the snapshot.
    if (new Set(items.map((i) => i.id)).size !== items.length) {
      throw new EdgeError(400, 'INVALID_MENU_SNAPSHOT', 'menu snapshot contains duplicate item ids.');
    }
    const rules = normalizeSnapshotRules(input);
    const tablesRaw = Array.isArray(input.tables) ? input.tables : [];
    const snapshot: EdgeMenuSnapshot = {
      version: str(input.version ?? input.snapshotVersion) || undefined,
      updatedAt: str(input.updatedAt ?? input.generatedAt ?? input.sentAt) || new Date().toISOString(),
      currency: str(input.currency) || 'PKR',
      tenantId: tenantIn || this.config.tenantId,
      branchId: str(input.branchId) || this.config.branchId,
      branchName: str(input.branchName) || undefined,
      items,
      tables: tablesRaw.map((raw) => {
        const t = (raw || {}) as Record<string, unknown>;
        return {
          id: str(t.id), name: str(t.name),
          zone: str(t.zone) || undefined,
          seats: Number.isFinite(num(t.seats)) ? num(t.seats) : undefined,
          status: str(t.status) || undefined,
        };
      }).filter((t) => t.id && t.name),
      rules,
    };
    // Byte-identical re-push (cloud pull every 5 minutes, Till retry):
    // a no-op. Bumping storedAt would make an old menu look freshly
    // updated and defeat the snapshot-age warning on waiter phones.
    if (existingSnap) {
      const { storedAt: _s, updatedAt: _u, ...existingBody } = existingSnap;
      const { updatedAt: _u2, ...incomingBody } = snapshot;
      if (JSON.stringify(existingBody) === JSON.stringify(incomingBody)) {
        return existingSnap;
      }
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO menu_snapshot (id, version, payload_json, updated_at) VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET version = excluded.version, payload_json = excluded.payload_json, updated_at = excluded.updated_at`
      )
      .run(snapshot.version || null, JSON.stringify(snapshot), now);
    this.audit(null, 'MENU_SNAPSHOT_UPDATED', { version: snapshot.version || null, items: items.length });
    return { ...snapshot, storedAt: now };
  }

  /* ---------------- orders ---------------- */

  private orderRow(uuid: string): Record<string, unknown> | undefined {
    return this.db.prepare('SELECT * FROM local_orders WHERE uuid = ?').get(uuid) as Record<string, unknown> | undefined;
  }

  private view(row: Record<string, unknown>): EdgeOrderView {
    const uuid = String(row.uuid);
    const items = (this.db.prepare('SELECT * FROM local_order_items WHERE order_uuid = ? ORDER BY id').all(uuid) as Record<string, unknown>[]).map(
      (r): EdgeOrderItemView => ({
        itemId: String(r.menu_item_id),
        name: String(r.name),
        urduName: r.name_urdu == null ? null : String(r.name_urdu),
        qty: Number(r.qty),
        unitPricePaisa: Number(r.unit_price_minor),
        lineTotalPaisa: Number(r.line_total_minor),
        discountPaisa: Number(r.discount_minor || 0),
        note: r.note == null ? null : String(r.note),
        seatNo: r.seat_no == null ? null : Number(r.seat_no),
        courseNo: r.course_no == null ? null : Number(r.course_no),
        modifiers: parseModifiers(r.modifiers_json),
        kitchenId: r.kitchen_id == null ? null : String(r.kitchen_id),
        kitchenName: r.kitchen_name == null ? null : String(r.kitchen_name),
        station: r.kitchen_name == null ? null : String(r.kitchen_name),
      })
    );
    const payments = (this.db.prepare('SELECT * FROM local_payments WHERE order_uuid = ? ORDER BY created_at, id').all(uuid) as Record<string, unknown>[]).map(
      (r): EdgePaymentView => ({
        id: String(r.id),
        idempotencyKey: r.idempotency_key == null ? null : String(r.idempotency_key),
        method: String(r.method),
        amountPaisa: Number(r.amount_minor),
        tenderedPaisa: r.tendered_minor == null ? null : Number(r.tendered_minor),
        changePaisa: r.change_minor == null ? null : Number(r.change_minor),
        reference: r.reference == null ? null : String(r.reference),
        createdAt: String(r.created_at),
      })
    );
    const printJobs = (this.db.prepare('SELECT * FROM local_print_jobs WHERE order_uuid = ? ORDER BY created_at, id').all(uuid) as Record<string, unknown>[]).map(
      (r): EdgePrintJobView => ({
        id: String(r.id),
        documentType: String(r.document_type),
        slot: r.slot == null ? null : String(r.slot),
        printedSlot: r.printed_slot == null ? null : String(r.printed_slot),
        printedPrinter: r.printed_printer == null ? null : String(r.printed_printer),
        fallbackUsed: Number(r.fallback_used || 0) === 1,
        state: String(r.state),
        attempts: Number(r.attempts),
        lastError: r.last_error == null ? null : String(r.last_error),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })
    );
    const total = Number(row.total_minor);
    const paid = Number(row.paid_minor);
    return {
      uuid,
      localNumber: String(row.local_number),
      cloudOrderId: row.cloud_order_id == null ? null : String(row.cloud_order_id),
      cloudNumber: row.cloud_number == null ? null : String(row.cloud_number),
      status: String(row.status) as EdgeOrderStatus,
      syncState: String(row.sync_state),
      revision: Math.max(1, Number(row.revision || 1)),
      tenantId: String(row.tenant_id),
      branchId: String(row.branch_id),
      tableId: row.table_id == null ? null : String(row.table_id),
      tableName: row.table_name == null ? null : String(row.table_name),
      sectionName: row.section_name == null ? null : String(row.section_name),
      orderType: String(row.order_type),
      customerName: row.customer_name == null ? null : String(row.customer_name),
      waiterName: row.waiter_name == null ? null : String(row.waiter_name),
      items,
      payments,
      printJobs,
      subtotalPaisa: Number(row.subtotal_minor),
      serviceChargePaisa: Number(row.service_minor),
      taxPaisa: Number(row.tax_minor),
      discountPaisa: Number(row.discount_minor),
      totalPaisa: total,
      paidPaisa: paid,
      balancePaisa: Math.max(0, total - paid),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  getOrder(uuid: string): EdgeOrderView | null {
    const row = this.orderRow(uuid);
    return row ? this.view(row) : null;
  }

  listOrders(statuses: EdgeOrderStatus[], limit = 500): EdgeOrderView[] {
    const marks = statuses.map(() => '?').join(',');
    const capped = Math.max(1, Math.min(1000, Math.floor(limit) || 500));
    const rows = this.db
      .prepare(`SELECT * FROM local_orders WHERE status IN (${marks}) ORDER BY created_at ASC, local_seq ASC LIMIT ?`)
      .all(...statuses, capped) as Record<string, unknown>[];
    return rows.map((r) => this.view(r));
  }

  /**
   * Idempotent order intake. The same client UUID re-sent (waiter retry,
   * Till + mobile both sending, reconnect replay) returns the SAME order
   * with deduplicated=true and never queues a second KOT.
   * Order + items + KOT print job + sync outbox + audit commit in ONE
   * SQLite transaction: either the whole order exists or none of it does.
   */
  createOrder(input: Record<string, unknown>): EdgeOrderView {
    const uuid = str(input.uuid ?? input.id ?? input.clientOrderId ?? input.idempotencyKey) || crypto.randomUUID();
    if (uuid.length > 128 || /[\u0000-\u001f\u007f]/.test(uuid)) {
      throw new EdgeError(400, 'INVALID_ORDER_UUID', 'Order reference is not valid.');
    }
    const tenantId = str(input.tenantId) || this.config.tenantId;
    const branchId = str(input.branchId) || this.config.branchId;
    if (tenantId !== this.config.tenantId || branchId !== this.config.branchId) {
      throw new EdgeError(403, 'BRANCH_SCOPE_MISMATCH', 'Order tenant/branch does not match this Edge Hub station.');
    }
    for (const field of ['tableId', 'tableName', 'sectionName', 'customerName', 'waiterName'] as const) {
      if (str(input[field]).length > 200) {
        throw new EdgeError(400, 'INVALID_ORDER', `${field} is too long.`);
      }
    }
    const rawItems = Array.isArray(input.items) ? input.items : [];
    if (!rawItems.length) throw new EdgeError(400, 'EMPTY_ORDER', 'Order needs at least one item.');
    if (rawItems.length > 200) throw new EdgeError(400, 'INVALID_ORDER', 'Order has too many items.');

    const snapshot = this.getMenuSnapshot();
    const menuById = new Map((snapshot?.items || []).map((i) => [i.id, i]));

    interface Line {
      menuItemId: string; name: string; nameUrdu?: string; qty: number;
      unitMinor: number; lineMinor: number; discountMinor: number;
      note?: string; seatNo?: number; courseNo?: number;
      modifiers: Array<Record<string, unknown>>;
      kitchenId?: string; kitchenName?: string;
    }
    const lines: Line[] = rawItems.map((raw, i) => {
      const r = (raw || {}) as Record<string, unknown>;
      // Canonical itemId; menuItemId/id accepted from older clients.
      const menuItemId = str(r.itemId ?? r.menuItemId ?? r.id);
      if (!menuItemId) throw new EdgeError(400, 'INVALID_ITEM', `items[${i}] needs itemId.`);
      const qty = num(r.qty ?? r.quantity ?? 1);
      if (!Number.isFinite(qty) || qty <= 0 || qty > 999) throw new EdgeError(400, 'INVALID_QTY', `items[${i}] qty must be between 1 and 999.`);
      const menu = menuById.get(menuItemId);
      // Menu snapshot price is authoritative when we have it; a client-sent
      // pricePaisa is only a fallback before the first snapshot arrives.
      // (Waiter cart unitPricePaisa may include modifiers; the snapshot
      // base price + modifier pricePaisa reconstructs the same figure.)
      if (Array.isArray(r.modifiers) && r.modifiers.length > 20) {
        throw new EdgeError(400, 'INVALID_ITEM', `items[${i}] has too many modifiers.`);
      }
      if (str(r.note).length > 500) {
        throw new EdgeError(400, 'INVALID_ITEM', `items[${i}] note is too long.`);
      }
      const modifiers = (Array.isArray(r.modifiers) ? r.modifiers : [])
        .map((m) => (m && typeof m === 'object' ? (m as Record<string, unknown>) : {}))
        .filter((m) => Object.keys(m).length > 0);
      const modifierMinor = modifiers.reduce(
        (sum, m) => sum + Math.max(0, Math.round(num(m.pricePaisa) || 0)), 0);
      let unitMinor: number;
      if (menu) {
        unitMinor = menu.pricePaisa + modifierMinor;
      } else if (Number.isFinite(num(r.unitPricePaisa))) {
        unitMinor = Math.round(num(r.unitPricePaisa));
      } else if (Number.isFinite(num(r.unitPrice ?? r.price))) {
        unitMinor = toMinor(num(r.unitPrice ?? r.price));
      } else {
        throw new EdgeError(400, 'PRICE_REQUIRED', `items[${i}] (${menuItemId}) is not in the menu snapshot and carries no unitPricePaisa.`);
      }
      if (unitMinor < 0 || unitMinor > 100_000_000) throw new EdgeError(400, 'INVALID_ITEM_PRICE', `items[${i}] price is not valid.`);
      if (r.discountPaisa !== undefined && (!Number.isInteger(num(r.discountPaisa)) || num(r.discountPaisa) < 0)) {
        throw new EdgeError(400, 'INVALID_ITEM', `items[${i}] discountPaisa must be a non-negative integer.`);
      }
      const grossMinor = Math.round(unitMinor * qty);
      const discountMinor = Math.min(grossMinor, Math.max(0, Math.round(num(r.discountPaisa) || 0)));
      return {
        menuItemId,
        name: menu?.name || str(r.name) || menuItemId,
        nameUrdu: menu?.urduName || str(r.urduName ?? r.nameUrdu) || undefined,
        qty,
        unitMinor,
        lineMinor: grossMinor - discountMinor,
        discountMinor,
        note: str(r.note) || undefined,
        seatNo: Number(r.seatNo) > 0 ? Math.round(Number(r.seatNo)) : undefined,
        courseNo: Number(r.courseNo) === 2 || Number(r.courseNo) === 3 ? Number(r.courseNo) : 1,
        modifiers,
        kitchenId: str(r.kitchenId) || menu?.kitchenId,
        kitchenName: str(r.kitchenName) || str(r.station) || menu?.kitchenName || menu?.station,
      };
    });

    const rules: EdgeMenuRules = snapshot?.rules || {
      serviceChargeBps: 0, serviceChargeApplyTo: [], taxBps: 0, taxConfigured: false,
    };
    const orderType = str(input.orderType ?? input.channel).toUpperCase() || 'DINE_IN';
    if (!/^[A-Z0-9_]{1,32}$/.test(orderType)) {
      throw new EdgeError(400, 'INVALID_ORDER', 'orderType is not valid.');
    }
    if (input.discountPaisa !== undefined && (!Number.isInteger(num(input.discountPaisa)) || num(input.discountPaisa) < 0)) {
      throw new EdgeError(400, 'INVALID_ORDER', 'discountPaisa must be a non-negative integer.');
    }
    const subtotalMinor = lines.reduce((s, l) => s + l.lineMinor, 0);
    const discountMinor = Math.min(
      subtotalMinor,
      Math.max(0, Number.isFinite(num(input.discountPaisa))
        ? Math.round(num(input.discountPaisa))
        : toMinor(num(input.discountAmount) || 0))
    );

    // Idempotent retry, but only for the SAME order intent. The same
    // UUID carrying different items/table/discount is a client bug or
    // a mutated retry payload: silently returning the first order
    // would lose the changed items without any error anywhere.
    // Waiter name and menu prices are excluded (attribution / snapshot
    // may legitimately differ between the original send and a retry).
    const canonModifiers = (mods: Array<Record<string, unknown>>) =>
      mods.map((m) => JSON.stringify(Object.keys(m).sort().map((k) => [k, m[k]])));
    const intentOf = (
      tableId: string | null, tableName: string | null, sectionName: string | null,
      type: string, orderDiscount: number,
      items: Array<{ itemId: string; qty: number; discountPaisa: number; note: string | null; seatNo: number | null; courseNo: number | null; modifiers: Array<Record<string, unknown>> }>
    ) => fingerprintOf([
      // Table identity by id when known; the display name is only a
      // fallback so a retry that adds/omits it still deduplicates.
      tableId || tableName || '', sectionName || '', type, orderDiscount,
      items.map((i) => [i.itemId, i.qty, i.discountPaisa, i.note || '', i.seatNo || 0, i.courseNo || 1, canonModifiers(i.modifiers)]),
    ]);
    const incomingIntent = intentOf(
      str(input.tableId) || null, str(input.tableName) || null,
      str(input.sectionName ?? input.floorName) || null,
      orderType, discountMinor,
      lines.map((l) => ({
        itemId: l.menuItemId, qty: l.qty, discountPaisa: l.discountMinor,
        note: l.note || null, seatNo: l.seatNo || null, courseNo: l.courseNo || 1,
        modifiers: l.modifiers,
      }))
    );
    const existingRow = this.orderRow(uuid);
    if (existingRow) {
      const v = this.view(existingRow);
      const existingIntent = intentOf(v.tableId, v.tableName, v.sectionName, v.orderType, v.discountPaisa, v.items);
      if (existingIntent !== incomingIntent) {
        throw new EdgeError(409, 'ORDER_UUID_PAYLOAD_MISMATCH',
          'This order reference was already used for a different order. Send the changed order as a new order.');
      }
      v.deduplicated = true;
      return v;
    }
    // Sold-out is checked only for genuinely new orders: a retry of an
    // accepted order must still deduplicate after the item is 86'd.
    for (const l of lines) {
      const menuItem = menuById.get(l.menuItemId);
      if (menuItem?.soldOut86) {
        throw new EdgeError(422, 'ITEM_SOLD_OUT', `${menuItem.name} is sold out (86) and cannot be ordered offline.`);
      }
    }
    const taxableMinor = subtotalMinor - discountMinor;
    const serviceMinor =
      input.serviceChargeWaived === true || !rules.serviceChargeApplyTo.includes(orderType)
        ? 0
        : Math.round((taxableMinor * rules.serviceChargeBps) / 10000);
    // Cloud tax base is the net subtotal (computeDualTax), service charge
    // excluded — mirror it so the offline bill equals the synced bill.
    const taxMinor = rules.taxConfigured && rules.taxBps > 0
      ? Math.round((taxableMinor * rules.taxBps) / 10000)
      : 0;
    const totalMinor = taxableMinor + serviceMinor + taxMinor;

    const statusRaw = str(input.status).toUpperCase();
    const status: EdgeOrderStatus = statusRaw === 'HELD' ? 'HELD' : 'FIRED';
    const now = new Date().toISOString();
    // HELD = not fired yet: kitchen must not get a KOT until the order
    // is fired. (Previously HELD orders printed a KOT immediately.)
    const wantKot = status !== 'HELD' && input.printKot !== false && input.kot !== false;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Re-check inside the write transaction (two devices, same UUID).
      const raced = this.orderRow(uuid);
      if (raced) {
        const v = this.view(raced);
        if (intentOf(v.tableId, v.tableName, v.sectionName, v.orderType, v.discountPaisa, v.items) !== incomingIntent) {
          throw new EdgeError(409, 'ORDER_UUID_PAYLOAD_MISMATCH',
            'This order reference was already used for a different order. Send the changed order as a new order.');
        }
        this.db.exec('COMMIT');
        v.deduplicated = true;
        return v;
      }
      const seqRow = this.db.prepare('SELECT COALESCE(MAX(local_seq), 0) AS m FROM local_orders').get() as { m: number };
      const seq = Number(seqRow.m) + 1;
      const localNumber = `OFF-${String(seq).padStart(3, '0')}`;
      this.db
        .prepare(
          `INSERT INTO local_orders (uuid, local_seq, local_number, tenant_id, branch_id, station_id, status,
             table_id, table_name, section_name, order_type, customer_name, waiter_name,
             subtotal_minor, service_minor, tax_minor, discount_minor, total_minor, paid_minor,
             sync_state, payload_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'PENDING', ?, ?, ?)`
        )
        .run(
          uuid, seq, localNumber, tenantId, branchId, this.config.stationId, status,
          str(input.tableId) || null, str(input.tableName) || null,
          str(input.sectionName ?? input.floorName) || null,
          orderType,
          str(input.customerName) || null, str(input.waiterName) || null,
          subtotalMinor, serviceMinor, taxMinor, discountMinor, totalMinor,
          JSON.stringify(input), now, now
        );
      const itemStmt = this.db.prepare(
        `INSERT INTO local_order_items (order_uuid, menu_item_id, name, name_urdu, qty, unit_price_minor, line_total_minor, note, kitchen_id, kitchen_name, discount_minor, seat_no, course_no, modifiers_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const l of lines) {
        itemStmt.run(
          uuid, l.menuItemId, l.name, l.nameUrdu || null, l.qty, l.unitMinor, l.lineMinor,
          l.note || null, l.kitchenId || null, l.kitchenName || null, l.discountMinor,
          l.seatNo || null, l.courseNo || null,
          l.modifiers.length ? JSON.stringify(l.modifiers) : null
        );
      }
      if (wantKot) {
        // One KOT per kitchen: Kitchen 2 items must not print on the
        // Kitchen 1 ticket (previously only the first kitchen was used
        // and every line went on that single ticket).
        const groups = new Map<string, { kitchenId?: string; kitchenName?: string; lines: Line[] }>();
        for (const l of lines) {
          const key = `${l.kitchenId || ''}|${l.kitchenName || ''}`;
          const g = groups.get(key) ?? { kitchenId: l.kitchenId, kitchenName: l.kitchenName, lines: [] };
          g.lines.push(l);
          groups.set(key, g);
        }
        let groupIndex = 0;
        for (const g of groups.values()) {
          groupIndex += 1;
          const slot = this.config.resolveKitchenSlot?.(g.kitchenId, g.kitchenName) ?? null;
          const payload = buildKotPayload({
            localNumber,
            tableName: str(input.tableName) || null,
            sectionName: str(input.sectionName ?? input.floorName) || null,
            orderType,
            waiterName: str(input.waiterName) || null,
            lines: g.lines.map((l) => ({ qty: l.qty, name: l.name, nameUrdu: l.nameUrdu, note: l.note })),
            createdAt: now,
          });
          this.db
            .prepare(
              `INSERT INTO local_print_jobs (id, order_uuid, document_type, slot, kitchen_id, kitchen_name,
                 idempotency_key, payload_base64, payload_hash, state, created_at, updated_at)
               VALUES (?, ?, 'KOT', ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?)`
            )
            .run(
              `epj-${crypto.randomUUID()}`, uuid, slot, g.kitchenId || null, g.kitchenName || null,
              groups.size === 1 ? `edge-kot:${uuid}` : `edge-kot:${uuid}:${groupIndex}`,
              payload.toString('base64'), sha256Hex(payload), now, now
            );
        }
      }
      this.db
        .prepare(
          `INSERT INTO sync_outbox (id, order_uuid, event_type, state, created_at, updated_at)
           VALUES (?, ?, 'ORDER_UPSERT', 'PENDING', ?, ?)`
        )
        .run(`eso-${crypto.randomUUID()}`, uuid, now, now);
      this.audit(uuid, 'ORDER_CREATED', { localNumber, status, totalPaisa: totalMinor, kot: wantKot });
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    return this.getOrder(uuid)!;
  }

  /**
   * Fire a HELD order: HELD -> FIRED and queue its KOT(s) now (one per
   * kitchen, same grouping as intake). Without this transition a held
   * order could never reach the kitchen. Idempotent: firing an already
   * FIRED/PAID order returns it unchanged, never a second KOT.
   */
  fireOrder(uuid: string): EdgeOrderView {
    const row = this.orderRow(uuid);
    if (!row) throw new EdgeError(404, 'ORDER_NOT_FOUND', 'Local order not found on this Edge Hub.');
    if (String(row.status) === 'CANCELLED') throw new EdgeError(409, 'ORDER_CANCELLED', 'A cancelled order cannot be fired.');
    if (String(row.status) !== 'HELD') {
      const v = this.view(row); v.deduplicated = true; return v;
    }
    const view = this.view(row);
    const now = new Date().toISOString();
    const groups = new Map<string, { kitchenId?: string; kitchenName?: string; lines: EdgeOrderItemView[] }>();
    for (const l of view.items) {
      const key = `${l.kitchenId || ''}|${l.kitchenName || ''}`;
      const g = groups.get(key) ?? { kitchenId: l.kitchenId || undefined, kitchenName: l.kitchenName || undefined, lines: [] };
      g.lines.push(l); groups.set(key, g);
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`UPDATE local_orders SET status = 'FIRED', sync_state = 'PENDING', revision = revision + 1, updated_at = ? WHERE uuid = ?`).run(now, uuid);
      let idx = 0;
      for (const g of groups.values()) {
        idx += 1;
        const slot = this.config.resolveKitchenSlot?.(g.kitchenId, g.kitchenName) ?? null;
        const payload = buildKotPayload({
          localNumber: view.localNumber, tableName: view.tableName, sectionName: view.sectionName,
          orderType: view.orderType, waiterName: view.waiterName,
          lines: g.lines.map((l) => ({ qty: l.qty, name: l.name, nameUrdu: l.urduName || undefined, note: l.note || undefined })),
          createdAt: now,
        });
        this.db.prepare(
          `INSERT INTO local_print_jobs (id, order_uuid, document_type, slot, kitchen_id, kitchen_name,
             idempotency_key, payload_base64, payload_hash, state, created_at, updated_at)
           VALUES (?, ?, 'KOT', ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?)
           ON CONFLICT(idempotency_key) DO NOTHING`
        ).run(`epj-${crypto.randomUUID()}`, uuid, slot, g.kitchenId || null, g.kitchenName || null,
          groups.size === 1 ? `edge-kot:${uuid}` : `edge-kot:${uuid}:${idx}`,
          payload.toString('base64'), sha256Hex(payload), now, now);
      }
      this.db.prepare(
        `INSERT INTO sync_outbox (id, order_uuid, event_type, state, created_at, updated_at)
         VALUES (?, ?, 'ORDER_UPSERT', 'PENDING', ?, ?)
         ON CONFLICT(order_uuid) DO UPDATE SET state = 'PENDING', attempts = 0, next_attempt_at = NULL, updated_at = excluded.updated_at`
      ).run(`eso-${crypto.randomUUID()}`, uuid, now, now);
      this.audit(uuid, 'ORDER_FIRED', { localNumber: view.localNumber });
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    return this.getOrder(uuid)!;
  }

  /**
   * Cash / manual-reference payment. Idempotent when the caller sends an
   * idempotencyKey (or payment id): a retry returns the order unchanged.
   * Offline card/digital payment is manual-reference only and is
 * never falsely authorized.
   */
  payOrder(uuid: string, input: Record<string, unknown>): EdgeOrderView {
    const row = this.orderRow(uuid);
    if (!row) throw new EdgeError(404, 'ORDER_NOT_FOUND', 'Local order not found on this Edge Hub.');
    const idem = str(input.idempotencyKey ?? input.paymentId ?? input.id) || null;
    if (idem && idem.length > 200) {
      throw new EdgeError(400, 'INVALID_PAYMENT', 'Payment idempotency key is too long.');
    }
    if (str(input.reference).length > 128) {
      throw new EdgeError(400, 'INVALID_PAYMENT', 'Payment reference is too long.');
    }
    // Fingerprint of the payment intent as sent. The same key with a
    // different method/amount/reference is NOT a retry — silently
    // deduplicating it would drop a real second payment (or record
    // the wrong tender) with no error anywhere.
    const payFingerprint = fingerprintOf([
      (str(input.method).toUpperCase() || 'CASH').replace(/\s+/g, '_'),
      input.amountPaisa !== undefined ? num(input.amountPaisa) : null,
      input.amount !== undefined ? num(input.amount) : null,
      input.tenderedPaisa !== undefined ? num(input.tenderedPaisa) : null,
      str(input.reference) || '',
    ]);
    if (idem) {
      const prior = this.db.prepare('SELECT id, order_uuid, fingerprint FROM local_payments WHERE idempotency_key = ?').get(idem) as
        { id: string; order_uuid: string; fingerprint: string | null } | undefined;
      if (prior && prior.order_uuid !== uuid) {
        throw new EdgeError(409, 'PAYMENT_KEY_REUSED', 'This payment idempotency key was already used for another order.');
      }
      if (prior && prior.fingerprint && prior.fingerprint !== payFingerprint) {
        throw new EdgeError(409, 'PAYMENT_KEY_PAYLOAD_MISMATCH',
          'This payment reference was already used for a different payment. Send the new payment with a new reference.');
      }
      if (prior) {
        const v = this.view(row);
        v.deduplicated = true;
        return v;
      }
    }
    if (String(row.status) === 'CANCELLED') throw new EdgeError(409, 'ORDER_CANCELLED', 'A cancelled order cannot be paid.');
    const totalMinor = Number(row.total_minor);
    const paidMinor = Number(row.paid_minor);
    const balanceMinor = totalMinor - paidMinor;
    if (balanceMinor <= 0) {
      // A retry of the recorded payment already returned above via its
      // idempotency key. Anything else here is a NEW payment against a
      // settled bill: reporting success would hide a double charge.
      throw new EdgeError(409, 'ORDER_ALREADY_PAID', 'This order is already fully paid.');
    }
    const method = (str(input.method).toUpperCase() || 'CASH').replace(/\s+/g, '_');
    if (!/^[A-Z0-9_]{1,32}$/.test(method)) {
      throw new EdgeError(400, 'INVALID_PAYMENT', 'Payment method is not valid.');
    }
    // Paisa fields are integer money; a fractional paisa is a client
    // bug, not something to silently round on a payment record.
    for (const field of ['amountPaisa', 'tenderedPaisa'] as const) {
      if (input[field] !== undefined && (!Number.isInteger(num(input[field])) || num(input[field]) < 0)) {
        throw new EdgeError(400, 'INVALID_PAYMENT_AMOUNT', `${field} must be a non-negative integer.`);
      }
    }
    // Offline payment rule: only cash may be marked PAID without proof.
    // Card and digital payments require a transaction reference;
    // gift card, loyalty, wallet and corporate account are unavailable.
    if (['GIFT_CARD', 'WALLET', 'LOYALTY', 'CORPORATE_KHATA'].includes(method)) {
      throw new EdgeError(422, 'OFFLINE_TENDER_NOT_SUPPORTED', `${method.replace(/_/g, ' ')} is not available offline — its balance cannot be verified. Take cash instead.`);
    }
    if (method !== 'CASH' && !str(input.reference)) {
      throw new EdgeError(422, 'OFFLINE_REFERENCE_REQUIRED', `Offline ${method.replace(/_/g, ' ')} needs the transaction reference (RRN/auth code). Without proof it cannot be recorded — enter the reference or take cash.`);
    }
    // Canonical amountPaisa/tenderedPaisa; legacy rupee amount/tendered
    // still accepted from older clients, never emitted back.
    // An explicitly-sent zero/negative amount is a client bug, NOT
    // "pay the full balance" (that silently took the whole bill).
    const hasAmount = input.amountPaisa !== undefined || input.amount !== undefined;
    if (hasAmount && !(num(input.amountPaisa ?? input.amount) > 0)) {
      throw new EdgeError(400, 'INVALID_PAYMENT_AMOUNT', 'Payment amount must be greater than zero.');
    }
    const amountMinor = Number.isFinite(num(input.amountPaisa)) && num(input.amountPaisa) > 0
      ? Math.min(balanceMinor, Math.round(num(input.amountPaisa)))
      : Number.isFinite(num(input.amount)) && num(input.amount) > 0
        ? Math.min(balanceMinor, toMinor(num(input.amount)))
        : balanceMinor;
    const tenderedMinor = Number.isFinite(num(input.tenderedPaisa)) && num(input.tenderedPaisa) > 0
      ? Math.round(num(input.tenderedPaisa))
      : Number.isFinite(num(input.tendered ?? input.tenderedAmount ?? input.cashReceived)) &&
          num(input.tendered ?? input.tenderedAmount ?? input.cashReceived) > 0
        ? toMinor(num(input.tendered ?? input.tenderedAmount ?? input.cashReceived))
        : null;
    const changeMinor = tenderedMinor != null ? Math.max(0, tenderedMinor - amountMinor) : null;
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO local_payments (id, order_uuid, method, amount_minor, tendered_minor, change_minor, reference, idempotency_key, fingerprint, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(`epay-${crypto.randomUUID()}`, uuid, method, amountMinor, tenderedMinor, changeMinor, str(input.reference) || null, idem, payFingerprint, now);
      const newPaid = paidMinor + amountMinor;
      const newStatus = newPaid >= totalMinor ? 'PAID' : String(row.status);
      this.db.prepare('UPDATE local_orders SET paid_minor = ?, status = ?, sync_state = ?, revision = revision + 1, updated_at = ? WHERE uuid = ?')
        .run(newPaid, newStatus, 'PENDING', now, uuid);
      // Re-open sync even if the order already synced once: cloud upserts
      // by UUID, so the payment reaches the cloud on the next sync.
      this.db
        .prepare(
          `INSERT INTO sync_outbox (id, order_uuid, event_type, state, created_at, updated_at)
           VALUES (?, ?, 'ORDER_UPSERT', 'PENDING', ?, ?)
           ON CONFLICT(order_uuid) DO UPDATE SET state = 'PENDING', attempts = 0, next_attempt_at = NULL, updated_at = excluded.updated_at`
        )
        .run(`eso-${crypto.randomUUID()}`, uuid, now, now);
      this.audit(uuid, 'PAYMENT_RECORDED', { method, amountPaisa: amountMinor, reference: str(input.reference) || null, status: newStatus });
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    return this.getOrder(uuid)!;
  }

  /* ---------------- print mirroring ---------------- */

  /**
   * Mirror QUEUED SQLite print jobs into the durable disk queue that the
   * existing queue drainer prints from (owner slot first, Printer
   * Fallback to another available printer when ON). The disk queue's
   * actual printed slot/printer + fallback flag are pulled back here.
   * Idempotency key edge-kot:<uuid> is shared, so mirroring twice — or a
   * cloud replay of the same KOT — can never print twice. Also pulls the
   * disk queue's ACKED/UNKNOWN state back into SQLite.
   */
  reconcilePrintJobs(queue: DurableDiskQueue): { mirrored: number } {
    let mirrored = 0;
    const rows = this.db
      .prepare(
        `SELECT * FROM local_print_jobs
         WHERE state IN ('QUEUED','SENDING','UNKNOWN','FAILED')
            OR (state = 'ACKED' AND printed_slot IS NULL)
         ORDER BY created_at`
      )
      .all() as Record<string, unknown>[];
    const diskByKey = new Map(queue.listJobs().map((j) => [j.idempotencyKey, j]));
    const now = new Date().toISOString();
    for (const r of rows) {
      const key = String(r.idempotency_key);
      const disk = diskByKey.get(key);
      if (!disk && String(r.state) !== 'QUEUED') {
        // The disk job is gone (pruned/rotated) but SQLite says this
        // KOT was already sending or its outcome is unknown/failed.
        // Re-mirroring it would reprint a possibly-partial ticket.
        // UNKNOWN/FAILED are pulled back from the disk queue below
        // while the disk job exists; once it is gone the SQLite state
        // stands as the operator-visible truth.
        continue;
      }
      if (!disk) {
        const enq = queue.enqueue({
          tenantId: this.config.tenantId,
          branchId: this.config.branchId,
          origin: 'LOCAL_LAN',
          documentType: 'KOT',
          sourceId: String(r.order_uuid),
          sourceRevision: 1,
          kitchenId: r.kitchen_id == null ? undefined : String(r.kitchen_id),
          kitchenName: r.kitchen_name == null ? undefined : String(r.kitchen_name),
          idempotencyKey: key,
          payloadBase64: String(r.payload_base64),
          copyNumber: 1,
        });
        if (enq.ok) {
          mirrored += 1;
          this.db.prepare('UPDATE local_print_jobs SET disk_queue_job_id = ?, updated_at = ? WHERE id = ?')
            .run(enq.job.id, now, String(r.id));
        } else {
          this.db.prepare('UPDATE local_print_jobs SET last_error = ?, updated_at = ? WHERE id = ?')
            .run(enq.message, now, String(r.id));
        }
        continue;
      }
      if (
        disk.state !== String(r.state) ||
        (disk.printedSlot || null) !== (r.printed_slot == null ? null : String(r.printed_slot))
      ) {
        this.db.prepare(
          `UPDATE local_print_jobs
           SET state = ?, attempts = ?, disk_queue_job_id = ?, last_error = ?,
               printed_slot = ?, printed_printer = ?, fallback_used = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          disk.state, disk.attempts, disk.id, disk.lastError || null,
          disk.printedSlot || null, disk.printedPrinter || null,
          disk.fallbackUsed ? 1 : 0, now, String(r.id)
        );
      }
    }
    return { mirrored };
  }

  /* ---------------- sync ---------------- */

  pendingSyncOrders(limit = 20): EdgeOrderView[] {
    const now = new Date().toISOString();
    const rows = this.db
      .prepare(
        `SELECT o.* FROM sync_outbox s JOIN local_orders o ON o.uuid = s.order_uuid
         WHERE s.state = 'PENDING' AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= ?)
         ORDER BY s.created_at ASC LIMIT ?`
      )
      .all(now, limit) as Record<string, unknown>[];
    return rows.map((r) => this.view(r));
  }

  markSynced(
    uuid: string, cloudOrderId: string | null, cloudNumber: string | null,
    expectedUpdatedAt?: string, expectedRevision?: number
  ): boolean {
    // Sync race: a payment recorded while the sync request was in
    // flight re-opened the outbox with newer state. Marking SENT here
    // would discard that payment record. Only close the outbox when the
    // order has not changed since the snapshot that was sent. The
    // monotonic revision is the governing check (timestamps collide
    // inside one millisecond and move with the PC clock); the
    // updated_at check stays for callers that only carry that.
    // The check runs inside the write transaction, and cloud ids are
    // still recorded when the state moved on — only the SENT close is
    // withheld, so the newer revision syncs next round against the
    // same cloud order instead of creating a second one.
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.orderRow(uuid);
      if (!row) { this.db.exec('ROLLBACK'); return false; }
      const movedOn =
        (expectedRevision !== undefined && Number(row.revision || 1) !== expectedRevision) ||
        (expectedRevision === undefined && expectedUpdatedAt !== undefined &&
          String(row.updated_at) !== expectedUpdatedAt);
      if (movedOn) {
        this.db.prepare(
          `UPDATE local_orders SET cloud_order_id = COALESCE(?, cloud_order_id),
             cloud_number = COALESCE(?, cloud_number) WHERE uuid = ?`
        ).run(cloudOrderId, cloudNumber, uuid);
        this.db.exec('COMMIT');
        return false;
      }
      this.db
        .prepare(
          `UPDATE local_orders SET cloud_order_id = COALESCE(?, cloud_order_id),
             cloud_number = COALESCE(?, cloud_number), sync_state = 'SYNCED', updated_at = ? WHERE uuid = ?`
        )
        .run(cloudOrderId, cloudNumber, now, uuid);
      this.db.prepare(`UPDATE sync_outbox SET state = 'SENT', attempts = 0, sent_at = ?, last_error = NULL, updated_at = ? WHERE order_uuid = ?`)
        .run(now, now, uuid);
      this.metaSet('last_sync_at', now);
      this.audit(uuid, 'ORDER_SYNCED', { cloudOrderId, cloudNumber });
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  markSyncFailed(uuids: string[], error: string, expectedRevisions?: Map<string, number>): void {
    const now = Date.now();
    for (const uuid of uuids) {
      // A failure for an older revision must not back off (or stamp an
      // error on) newer state that arrived while the request was in
      // flight — that newer revision has not failed anything yet.
      if (expectedRevisions?.has(uuid)) {
        const order = this.orderRow(uuid);
        if (order && Number(order.revision || 1) !== expectedRevisions.get(uuid)) continue;
      }
      const row = this.db.prepare('SELECT attempts FROM sync_outbox WHERE order_uuid = ?').get(uuid) as { attempts: number } | undefined;
      const attempts = Number(row?.attempts || 0) + 1;
      const backoffMs = Math.min(5 * 60_000, 5_000 * 2 ** Math.min(attempts, 6));
      this.db
        .prepare('UPDATE sync_outbox SET attempts = ?, next_attempt_at = ?, last_error = ?, updated_at = ? WHERE order_uuid = ?')
        .run(attempts, new Date(now + backoffMs).toISOString(), error.slice(0, 500), new Date(now).toISOString(), uuid);
    }
  }

  stats(): {
    localOrders: number;
    openOrders: number;
    pendingSync: number;
    queuedPrintJobs: number;
    lastSyncAt: string | null;
    menuSnapshotVersion: string | null;
    menuSnapshotUpdatedAt: string | null;
  } {
    const one = (sql: string) => Number((this.db.prepare(sql).get() as { c: number }).c);
    const snap = this.getMenuSnapshot();
    return {
      localOrders: one('SELECT COUNT(*) AS c FROM local_orders'),
      openOrders: one(`SELECT COUNT(*) AS c FROM local_orders WHERE status IN ('HELD','FIRED')`),
      pendingSync: one(`SELECT COUNT(*) AS c FROM sync_outbox WHERE state = 'PENDING'`),
      queuedPrintJobs: one(`SELECT COUNT(*) AS c FROM local_print_jobs WHERE state IN ('QUEUED','SENDING')`),
      lastSyncAt: this.metaGet('last_sync_at'),
      menuSnapshotVersion: snap?.version || null,
      menuSnapshotUpdatedAt: snap?.storedAt || null,
    };
  }
}

/** ESC/POS KOT: local number, table + section, qty x item (Urdu name when known). */
export function buildKotPayload(params: {
  localNumber: string;
  tableName: string | null;
  sectionName: string | null;
  orderType: string;
  waiterName: string | null;
  lines: Array<{ qty: number; name: string; nameUrdu?: string; note?: string }>;
  createdAt: string;
}): Buffer {
  const out: string[] = [];
  out.push('\x1b@', '\x1ba\x01', '\x1bE\x01', 'KOT\n', '\x1bE\x00');
  out.push(`${params.localNumber}\n`);
  const where = [params.sectionName, params.tableName ? `Table ${params.tableName}` : null].filter(Boolean).join(' - ');
  if (where) out.push(`${where}\n`);
  else if (params.orderType && params.orderType !== 'DINE_IN') out.push(`${params.orderType.replace(/_/g, ' ')}\n`);
  if (params.waiterName) out.push(`Waiter: ${params.waiterName}\n`);
  out.push(`${new Date(params.createdAt).toLocaleString('en-GB')}\n`);
  out.push('\x1ba\x00', '--------------------------------\n');
  for (const l of params.lines) {
    out.push(`${l.qty} x ${l.name}\n`);
    if (l.nameUrdu) out.push(`    ${l.nameUrdu}\n`);
    if (l.note) out.push(`    * ${l.note}\n`);
  }
  out.push('--------------------------------\n', '\n\n\n', '\x1dV\x00');
  return Buffer.from(out.join(''), 'utf8');
}

/** ---------------- cloud sync worker ---------------- */

/**
 * Edge device token waiter/Till browsers present as x-edge-token.
 * Derived from the LAN shared secret so the print-intake HMAC secret
 * itself never reaches staff browsers; the cloud derives the identical
 * value from the enrolled station record and provisions it to signed-in
 * terminals via ctx (networkSettings.edgeToken). The agent GUI shows
 * this same value for manual entry as a fallback.
 */
export function deriveEdgeDeviceToken(lanSharedSecret: string): string {
  return crypto.createHmac('sha256', lanSharedSecret).update('zillbill-edge-hub-v1').digest('hex');
}

/** Timing-safe check of a presented Edge device token. */
export function verifyEdgeDeviceToken(lanSharedSecret: string, candidate: string): boolean {
  if (!lanSharedSecret || !candidate) return false;
  const expected = Buffer.from(deriveEdgeDeviceToken(lanSharedSecret), 'utf8');
  const presented = Buffer.from(candidate.trim(), 'utf8');
  return presented.length === expected.length && crypto.timingSafeEqual(presented, expected);
}

export interface EdgeSyncConfig {
  cloudBaseUrl: string;
  tenantId: string;
  branchId: string;
  stationId: string;
  agentToken: string;
  agentVersion: string;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
}

/**
 * Pushes pending local orders to the cloud when internet is back.
 *
 * Cloud contract (the cloud service implements the other side):
 *   POST {tenant}/api/v1/edge/sync/orders
 *   Headers: Authorization: Bearer <agentToken>, X-Agent-Token: <agentToken>,
 *            x-rektrs-tenant: <tenantId>, Content-Type: application/json
 *   Body: { tenantId, branchId, stationId, agentVersion, orders: [ {
 *     uuid, localNumber, status, channel, tableId, tableName, sectionName,
 *     customerName, waiterName,
 *     items: [{ itemId, qty, unitPricePaisa, discountPaisa, note,
 *               seatNo, courseNo, modifiers }],
 *     payments: [{ id, idempotencyKey, method, amountPaisa, reference }],
 *     subtotalPaisa, discountPaisa, serviceChargePaisa, taxPaisa,
 *     totalPaisa, paidPaisa, balancePaisa, createdAt, updatedAt, paidAt,
 *     revision } ] }
 *   All money integer paisa — the same contract as the LAN API.
 *   `revision` is the monotonic per-order mutation counter; cloud must
 *   ignore an upsert whose revision is older than the stored one, and
 *   deduplicate payments by id/idempotencyKey.
 *   Reply 200: { results: [ { uuid, cloudOrderId, cloudNumber,
 *     revision? } ] } — when the reply echoes `revision` (or
 *     ack.revision) it must equal the revision sent, otherwise the
 *     acknowledgement is incomplete and the order stays pending.
 *     (a bare { cloudOrderId, cloudNumber } for a single order is also accepted)
 *   Cloud MUST upsert by uuid: re-sending the same order (retry, or a later
 *   payment on an already-synced order) updates it, never duplicates it,
 *   and never overwrites a confirmed paid cloud order with older state.
 */
// Store-level single-flight leases. The per-instance flags below do
// not stop two worker instances over the same store (agent restart
// wiring, a second start() path) from running overlapping sync loops
// that double-send and race each other's ACK handling.
const syncLeases = new WeakSet<object>();
const snapshotLeases = new WeakSet<object>();

/** Read a cloud JSON response with a hard size cap. */
async function readJsonCapped(res: Response, maxBytes: number): Promise<Record<string, unknown>> {
  if (typeof res.text === 'function') {
    const text = await res.text().catch(() => '');
    if (text.length > maxBytes) return {};
    try {
      const parsed = JSON.parse(text || '{}') as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  const data = (await res.json().catch(() => ({}))) as unknown;
  return data && typeof data === 'object' && !Array.isArray(data)
    ? (data as Record<string, unknown>) : {};
}

export class EdgeSyncWorker {
  private timer: NodeJS.Timeout | null = null;
  private snapshotTimer: NodeJS.Timeout | null = null;
  private running = false;
  private pullingSnapshot = false;
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly config: EdgeSyncConfig,
    private readonly store: EdgeHubStore
  ) {
    this.fetchFn = config.fetchImpl ?? globalThis.fetch;
  }

  async syncOnce(): Promise<{ sent: number; error?: string; skipped?: boolean }> {
    if (this.running || syncLeases.has(this.store)) return { sent: 0, skipped: true };
    this.running = true;
    syncLeases.add(this.store);
    let orders: EdgeOrderView[] = [];
    let sentRevisions = new Map<string, number>();
    try {
      orders = this.store.pendingSyncOrders(20);
      if (!orders.length) return { sent: 0 };
      sentRevisions = new Map(orders.map((o) => [o.uuid, o.revision]));
      const res = await this.fetchFn(`${this.config.cloudBaseUrl.replace(/\/+$/, '')}/api/v1/edge/sync/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.agentToken}`,
          'X-Agent-Token': this.config.agentToken,
          'x-rektrs-tenant': this.config.tenantId,
        },
        body: JSON.stringify({
          tenantId: this.config.tenantId,
          branchId: this.config.branchId,
          stationId: this.config.stationId,
          agentVersion: this.config.agentVersion,
          orders: orders.map((o) => ({
            uuid: o.uuid,
            localNumber: o.localNumber,
            status: o.status,
            channel: o.orderType,
            tableId: o.tableId,
            tableName: o.tableName,
            sectionName: o.sectionName,
            customerName: o.customerName,
            waiterName: o.waiterName,
            items: o.items.map((it) => ({
              itemId: it.itemId,
              name: it.name,
              urduName: it.urduName || undefined,
              station: it.station || undefined,
              qty: it.qty,
              unitPricePaisa: it.unitPricePaisa,
              discountPaisa: it.discountPaisa,
              note: it.note || undefined,
              seatNo: it.seatNo || undefined,
              courseNo: it.courseNo || undefined,
              modifiers: it.modifiers,
            })),
            payments: o.payments.map((pay) => ({
              id: pay.id,
              idempotencyKey: pay.idempotencyKey || undefined,
              method: pay.method,
              amountPaisa: pay.amountPaisa,
              tenderedPaisa: pay.tenderedPaisa ?? undefined,
              changePaisa: pay.changePaisa ?? undefined,
              reference: pay.reference || undefined,
              createdAt: pay.createdAt,
            })),
            subtotalPaisa: o.subtotalPaisa,
            discountPaisa: o.discountPaisa,
            serviceChargePaisa: o.serviceChargePaisa,
            taxPaisa: o.taxPaisa,
            totalPaisa: o.totalPaisa,
            paidPaisa: o.paidPaisa,
            balancePaisa: o.balancePaisa,
            createdAt: o.createdAt,
            updatedAt: o.updatedAt,
            revision: o.revision,
            paidAt: o.status === 'PAID' ? o.updatedAt : undefined,
          })),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const error = `HTTP_${res.status}`;
        this.store.markSyncFailed(orders.map((o) => o.uuid), error, sentRevisions);
        return { sent: 0, error };
      }
      const data = await readJsonCapped(res, 1024 * 1024);
      const results = Array.isArray(data.results) ? (data.results as Record<string, unknown>[]) : null;
      let sent = 0;
      if (results) {
        const seenResults = new Set<string>();
        for (const r of results) {
          if (!r || typeof r !== 'object') continue;
          const uuid = str(r.uuid ?? r.clientOrderId);
          if (!uuid || !orders.some((o) => o.uuid === uuid)) continue;
          // A duplicated result entry must not double-count or let a
          // second, contradictory ACK overwrite the first decision.
          if (seenResults.has(uuid)) continue;
          seenResults.add(uuid);
          // A complete acknowledgement is required: on an error or an
          // incomplete acknowledgement the local copy is retained and
          // is not treated as synced.
          const ack = (r.ack && typeof r.ack === 'object' ? r.ack : null) as Record<string, unknown> | null;
          const cloudOrderId = str(r.cloudOrderId ?? r.orderId) || null;
          const cloudNumber = str(r.cloudNumber ?? r.orderNumber) || null;
          const sentOrder = orders.find((o) => o.uuid === uuid)!;
          // When cloud echoes a revision it must be the revision that
          // was sent; an ACK for older state does not close this one.
          const ackRevisionRaw = r.revision ?? ack?.revision;
          const ackRevision = ackRevisionRaw === undefined ? undefined : Number(ackRevisionRaw);
          if (r.error || (ack && ack.complete === false) || (!cloudOrderId && !cloudNumber) ||
              (ackRevision !== undefined && ackRevision !== sentOrder.revision)) {
            this.store.markSyncFailed([uuid], str(r.error) || 'ACK_INCOMPLETE', sentRevisions);
            continue;
          }
          if (this.store.markSynced(uuid, cloudOrderId, cloudNumber, sentOrder.updatedAt, sentOrder.revision)) sent += 1;
        }
        const missing = orders.filter((o) => !seenResults.has(o.uuid));
        if (missing.length) this.store.markSyncFailed(missing.map((o) => o.uuid), 'MISSING_IN_SYNC_RESULTS', sentRevisions);
      } else if (orders.length === 1 && (data.cloudOrderId || data.cloudNumber)) {
        const ackRevision = data.revision === undefined ? undefined : Number(data.revision);
        if (ackRevision !== undefined && ackRevision !== orders[0].revision) {
          this.store.markSyncFailed([orders[0].uuid], 'ACK_INCOMPLETE', sentRevisions);
        } else if (this.store.markSynced(orders[0].uuid, str(data.cloudOrderId) || null, str(data.cloudNumber) || null, orders[0].updatedAt, orders[0].revision)) sent = 1;
      } else {
        this.store.markSyncFailed(orders.map((o) => o.uuid), 'UNEXPECTED_SYNC_RESPONSE', sentRevisions);
        return { sent: 0, error: 'UNEXPECTED_SYNC_RESPONSE' };
      }
      if (sent) this.config.log?.(`Edge Hub sync: ${sent} local order(s) synced to cloud.`);
      return { sent };
    } catch (err) {
      const error = (err as Error)?.message || 'CLOUD_UNREACHABLE';
      this.store.markSyncFailed(orders.map((o) => o.uuid), error, sentRevisions);
      return { sent: 0, error };
    } finally {
      this.running = false;
      syncLeases.delete(this.store);
    }
  }

  /**
   * Pull the menu/settings snapshot straight from the cloud whenever
   * online, so offline pricing never depends on a waiter/Till browser
   * having pushed one over the LAN first. Failure is silent (offline):
   * the last stored snapshot keeps governing.
   */
  async pullMenuSnapshot(): Promise<{ ok: boolean; items?: number; error?: string }> {
    if (this.pullingSnapshot || snapshotLeases.has(this.store)) return { ok: false, error: 'IN_PROGRESS' };
    this.pullingSnapshot = true;
    snapshotLeases.add(this.store);
    try {
      const res = await this.fetchFn(
        `${this.config.cloudBaseUrl.replace(/\/+$/, '')}/api/v1/edge/menu-snapshot`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${this.config.agentToken}`,
            'X-Agent-Token': this.config.agentToken,
            'x-rektrs-tenant': this.config.tenantId,
          },
          signal: AbortSignal.timeout(20_000),
        }
      );
      if (!res.ok) return { ok: false, error: `HTTP_${res.status}` };
      const data = await readJsonCapped(res, 4 * 1024 * 1024);
      const snapshot = (data.snapshot && typeof data.snapshot === 'object'
        ? (data.snapshot as Record<string, unknown>)
        : data);
      const stored = this.store.putMenuSnapshot(snapshot);
      this.config.log?.(`Edge Hub menu snapshot pulled from cloud: ${stored.items.length} item(s).`);
      return { ok: true, items: stored.items.length };
    } catch (err) {
      return { ok: false, error: (err as Error)?.message || 'CLOUD_UNREACHABLE' };
    } finally {
      this.pullingSnapshot = false;
      snapshotLeases.delete(this.store);
    }
  }

  start(intervalMs = 15_000): void {
    this.stop();
    this.timer = setInterval(() => void this.syncOnce(), intervalMs);
    this.timer.unref?.();
    // Snapshot pull on start, then every 5 minutes while online.
    this.snapshotTimer = setInterval(() => void this.pullMenuSnapshot(), 5 * 60_000);
    this.snapshotTimer.unref?.();
    void this.pullMenuSnapshot();
    void this.syncOnce();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.snapshotTimer) clearInterval(this.snapshotTimer);
    this.timer = null;
    this.snapshotTimer = null;
  }
}
