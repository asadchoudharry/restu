import fs from 'fs';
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

const DATA_DIR = path.resolve(process.cwd(), 'data');
const POS_STORE_PATH = path.join(DATA_DIR, 'rektrs-local-store.json');
const CONTROL_STATE_PATH = path.join(DATA_DIR, 'zillbill-control-state.json');

function isDiskPersistenceEnabled(): boolean {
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

function atomicWriteJson(filePath: string, data: unknown): void {
  if (!isDiskPersistenceEnabled()) return;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn(
      '[local-fallback-store] Could not flush local store to disk:',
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
      atomicWriteJson(POS_STORE_PATH, cachedStore);
    }
  }, 150);
  if (typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }
}

export function getLocalPosStore(): LocalPosStoreData {
  if (cachedStore) return cachedStore;
  if (isDiskPersistenceEnabled() && fs.existsSync(POS_STORE_PATH)) {
    try {
      const raw = fs.readFileSync(POS_STORE_PATH, 'utf8');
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
  scheduleFlush();
}

export function upsertLocalTenantWithExactSlug(params: {
  slug: string;
  name: string;
  branchName: string;
  currency?: CurrencyCode;
  packageTier: 'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE';
  status?: 'ACTIVE' | 'SUSPENDED';
  monthlyMrrPkr: number;
  seedState: RektrsDatabase;
}): TenantSummary {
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

let cachedControlState: unknown = null;

export function loadLocalControlState<T>(): T | null {
  if (cachedControlState) return cachedControlState as T;
  if (!isDiskPersistenceEnabled() || !fs.existsSync(CONTROL_STATE_PATH)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(CONTROL_STATE_PATH, 'utf8');
    cachedControlState = JSON.parse(raw);
    return cachedControlState as T;
  } catch {
    return null;
  }
}

export function saveLocalControlState(state: unknown): boolean {
  cachedControlState = state;
  atomicWriteJson(CONTROL_STATE_PATH, state);
  return true;
}
