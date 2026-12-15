import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  BranchIntegrationConfig,
  CurrencyCode,
  SendqonMessage,
  TenantSummary,
  WebhookEventSummary,
} from '../types/rektrs.ts';
import type { EncryptedSecretEnvelope } from '../lib/crypto-vault.ts';
import type { RektrsDatabase } from '../../server/seed.ts';
import {
  isLocalDevFallbackAllowed,
  ProductionDatabaseRequiredError,
} from '../../server/services/runtime-mode.ts';

export interface LocalAppUserRecord {
  uid: string;
  email: string;
  name: string;
  tenantId: string;
  role: string;
}

export interface LocalBranchIntegrationRow extends BranchIntegrationConfig {
  encryptedSecretJson?: EncryptedSecretEnvelope | null;
}

interface LocalPosStoreData {
  tenants: Record<string, TenantSummary>;
  snapshots: Record<string, { version: number; state: RektrsDatabase; updatedAt: string }>;
  appUsers: Record<string, LocalAppUserRecord>;
  sendqonOutbox: Record<string, SendqonMessage[]>;
  idempotency: Record<string, { statusCode: number; responseJson: unknown }>;
  webhookEvents: Record<string, WebhookEventSummary[]>;
  branchIntegrations: Record<string, Record<string, LocalBranchIntegrationRow>>;
}

/**
 * Resolves the external development-only storage directory strictly OUTSIDE
 * the application source tree so runtime snapshots can never be accidentally
 * committed to Git or baked into Docker images.
 */
export function resolveDevDataDir(): string {
  const configured = (process.env['RESTU_DEV_DATA_DIR'] || '').trim();
  const repoRoot = path.resolve(process.cwd());
  if (configured) {
    const resolved = path.resolve(configured);
    if (resolved !== repoRoot && !resolved.startsWith(repoRoot + path.sep)) {
      return resolved;
    }
  }
  return path.join(os.tmpdir(), 'restu-dev-data');
}

function getPosStorePath(): string {
  return path.join(resolveDevDataDir(), 'restu-dev-pos-store.json');
}

function getControlStatePath(): string {
  return path.join(resolveDevDataDir(), 'restu-dev-control-state.json');
}

function assertDevFallbackAllowed(operation: string): void {
  if (!isLocalDevFallbackAllowed()) {
    throw new ProductionDatabaseRequiredError(
      `Local fallback store is disabled in production mode (${operation}). Configure PostgreSQL connectivity.`
    );
  }
}

function isDiskPersistenceEnabled(): boolean {
  if (!isLocalDevFallbackAllowed()) return false;
  return !process.env['NODE_TEST_CONTEXT'] && process.env['REKTRS_LOCAL_STORE_DISK'] !== 'false';
}

function emptyStore(): LocalPosStoreData {
  return {
    tenants: {},
    snapshots: {},
    appUsers: {},
    sendqonOutbox: {},
    idempotency: {},
    webhookEvents: {},
    branchIntegrations: {},
  };
}

let cachedStore: LocalPosStoreData | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let cachedControlState: unknown = null;

export function resetLocalFallbackStoreForTests(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  cachedStore = null;
  cachedControlState = null;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  if (!isDiskPersistenceEnabled()) return;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn(
      '[local-fallback-store] Could not flush dev store to external temp directory:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

function scheduleFlush(): void {
  if (!isDiskPersistenceEnabled() || !cachedStore) return;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (cachedStore) {
      atomicWriteJson(getPosStorePath(), cachedStore);
    }
  }, 150);
  if (typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }
}

export function getLocalPosStore(): LocalPosStoreData {
  assertDevFallbackAllowed('getLocalPosStore');
  if (cachedStore) return cachedStore;
  const storePath = getPosStorePath();
  if (isDiskPersistenceEnabled() && fs.existsSync(storePath)) {
    try {
      const raw = fs.readFileSync(storePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<LocalPosStoreData>;
      cachedStore = {
        tenants: parsed.tenants && typeof parsed.tenants === 'object' ? parsed.tenants : {},
        snapshots: parsed.snapshots && typeof parsed.snapshots === 'object' ? parsed.snapshots : {},
        appUsers: parsed.appUsers && typeof parsed.appUsers === 'object' ? parsed.appUsers : {},
        sendqonOutbox:
          parsed.sendqonOutbox && typeof parsed.sendqonOutbox === 'object' ? parsed.sendqonOutbox : {},
        idempotency:
          parsed.idempotency && typeof parsed.idempotency === 'object' ? parsed.idempotency : {},
        webhookEvents:
          parsed.webhookEvents && typeof parsed.webhookEvents === 'object' ? parsed.webhookEvents : {},
        branchIntegrations:
          parsed.branchIntegrations && typeof parsed.branchIntegrations === 'object'
            ? parsed.branchIntegrations
            : {},
      };
      return cachedStore;
    } catch {
      cachedStore = emptyStore();
      return cachedStore;
    }
  }
  cachedStore = emptyStore();
  return cachedStore;
}

export function markLocalPosStoreDirty(): void {
  assertDevFallbackAllowed('markLocalPosStoreDirty');
  scheduleFlush();
}

export function upsertLocalTenantWithExactSlug(params: {
  slug: string;
  name: string;
  branchName: string;
  currency?: CurrencyCode;
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  monthlyMrrPkr: number;
  seedState: RektrsDatabase;
}): TenantSummary {
  assertDevFallbackAllowed('upsertLocalTenantWithExactSlug');
  const store = getLocalPosStore();
  const existing = store.tenants[params.slug];
  const summary: TenantSummary = existing
    ? {
        ...existing,
        name: params.name.trim(),
        branchName: params.branchName.trim(),
        currency: params.currency || existing.currency || 'PKR',
        packageTier: params.packageTier,
        status: params.status || existing.status || 'ACTIVE',
        monthlyMrrPkr: params.monthlyMrrPkr,
      }
    : {
        id: params.slug,
        slug: params.slug,
        name: params.name.trim(),
        branchName: params.branchName.trim(),
        currency: params.currency || 'PKR',
        packageTier: params.packageTier,
        status: params.status || 'ACTIVE',
        isSandbox: false,
        onboarded: true,
        monthlyMrrPkr: params.monthlyMrrPkr,
        createdAt: new Date().toISOString(),
      };

  store.tenants[params.slug] = summary;
  if (!store.snapshots[params.slug]) {
    store.snapshots[params.slug] = {
      version: 1,
      state: params.seedState,
      updatedAt: new Date().toISOString(),
    };
  }
  markLocalPosStoreDirty();
  return summary;
}

export function loadLocalControlState<T>(): T | null {
  assertDevFallbackAllowed('loadLocalControlState');
  if (cachedControlState) return cachedControlState as T;
  const controlPath = getControlStatePath();
  if (!isDiskPersistenceEnabled() || !fs.existsSync(controlPath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(controlPath, 'utf8');
    cachedControlState = JSON.parse(raw);
    return cachedControlState as T;
  } catch {
    return null;
  }
}

export function saveLocalControlState(state: unknown): boolean {
  assertDevFallbackAllowed('saveLocalControlState');
  cachedControlState = state;
  atomicWriteJson(getControlStatePath(), state);
  return true;
}
