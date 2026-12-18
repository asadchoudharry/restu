import type { OfflineLanSyncItem } from '../types/rektrs.ts';

const STORAGE_KEY = 'zillbill_offline_lan_queue_v1';
const LAN_CONFIG_KEY = 'zillbill_lan_hub_config_v1';

export interface LanHubConfig {
  enabled: boolean;
  lanBaseUrl: string; // e.g. http://192.168.1.50:3000
  terminalLabel: string;
}

export function normalizeLanBaseUrl(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function getLanHubConfig(): LanHubConfig {
  try {
    const raw = window.localStorage.getItem(LAN_CONFIG_KEY);
    if (!raw) {
      return { enabled: false, lanBaseUrl: '', terminalLabel: 'Counter-01' };
    }
    const parsed = JSON.parse(raw) as Partial<LanHubConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      lanBaseUrl: normalizeLanBaseUrl(parsed.lanBaseUrl || ''),
      terminalLabel: String(parsed.terminalLabel || 'Counter-01'),
    };
  } catch {
    return { enabled: false, lanBaseUrl: '', terminalLabel: 'Counter-01' };
  }
}

export function saveLanHubConfig(cfg: LanHubConfig): LanHubConfig {
  const normalized: LanHubConfig = {
    enabled: Boolean(cfg.enabled),
    lanBaseUrl: normalizeLanBaseUrl(cfg.lanBaseUrl),
    terminalLabel: String(cfg.terminalLabel || 'Counter-01').trim() || 'Counter-01',
  };
  try {
    window.localStorage.setItem(LAN_CONFIG_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors
  }
  return normalized;
}

export function resolveLanApiUrl(path: string): string {
  const cfg = getLanHubConfig();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (cfg.enabled && cfg.lanBaseUrl) {
    return `${cfg.lanBaseUrl}${cleanPath}`;
  }
  return cleanPath;
}

export async function pingLanHub(lanBaseUrl?: string): Promise<{
  ok: boolean;
  targetUrl: string;
  latencyMs: number;
  error?: string;
}> {
  const targetBase = lanBaseUrl ? normalizeLanBaseUrl(lanBaseUrl) : getLanHubConfig().lanBaseUrl;
  const targetUrl = targetBase ? `${targetBase}/api/health` : '/api/health';
  const started = performance.now();
  try {
    const res = await fetch(targetUrl, { method: 'GET' });
    const latencyMs = Math.round(performance.now() - started);
    return { ok: res.ok, targetUrl, latencyMs, error: res.ok ? undefined : `HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      targetUrl,
      latencyMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : 'LAN hub unreachable',
    };
  }
}

export function getOfflineLanQueue(): OfflineLanSyncItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineLanSyncItem[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineLanItem(item: OfflineLanSyncItem): OfflineLanSyncItem[] {
  const queue = getOfflineLanQueue();
  if (!queue.some((q) => q.idempotencyKey === item.idempotencyKey)) {
    queue.push(item);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
    } catch {
      // ignore storage quota errors
    }
  }
  return queue;
}

export async function flushOfflineLanQueue(): Promise<{
  flushed: number;
  remaining: number;
  duplicates: number;
  endpointUsed?: string;
}> {
  const queue = getOfflineLanQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0, duplicates: 0 };

  const primaryUrl = resolveLanApiUrl('/api/v1/sync/lan-batch');
  const candidates = primaryUrl === '/api/v1/sync/lan-batch'
    ? [primaryUrl]
    : [primaryUrl, '/api/v1/sync/lan-batch'];

  for (const endpoint of candidates) {
    try {
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(8000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: queue }),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        accepted?: string[];
        duplicates?: string[];
      };
      const doneKeys = new Set([...(data.accepted || []), ...(data.duplicates || [])]);
      const remainingItems = queue.filter((q) => !doneKeys.has(q.idempotencyKey));
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(remainingItems));
      } catch {
        // ignore
      }
      return {
        flushed: data.accepted?.length || 0,
        duplicates: data.duplicates?.length || 0,
        remaining: remainingItems.length,
        endpointUsed: endpoint,
      };
    } catch {
      // try next candidate
    }
  }

  return { flushed: 0, remaining: queue.length, duplicates: 0 };
}

export function installAutoOfflineLanSync(
  onSynced?: (summary: { flushed: number; duplicates: number; remaining: number; endpointUsed?: string }) => void
): () => void {
  const triggerSync = () => {
    void flushOfflineLanQueue().then((res) => {
      if ((res.flushed > 0 || res.duplicates > 0) && onSynced) {
        onSynced(res);
      }
    });
  };
  window.addEventListener('online', triggerSync);
  // Also periodically attempt LAN sync every 20s when items are queued (works over local Wi-Fi/LAN even without internet)
  const interval = window.setInterval(() => {
    if (getOfflineLanQueue().length > 0) {
      triggerSync();
    }
  }, 8_000);
  return () => {
    window.removeEventListener('online', triggerSync);
    window.clearInterval(interval);
  };
}

// ============================================================================
// Offline LAN Tier A: Unified IndexedDB Outbox + Legacy localStorage Migration
// ============================================================================

const IDB_NAME = 'zillbill_offline_outbox_v2';
const IDB_STORE = 'outbox_mutations';

export interface UnifiedOutboxMutation {
  clientMutationId: string;
  terminalId: string;
  sequenceNo: number;
  orderId: string;
  action: 'CASH_ORDER' | 'ITEM_ADD' | 'PAYMENT' | 'CANCEL';
  payload: Record<string, unknown>;
  status: 'QUEUED' | 'SYNCING' | 'SYNCED' | 'FAILED';
  attempts: number;
  lastError?: string;
  createdAt: string;
}

function openOutboxDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'clientMutationId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function enqueueIndexedDbOutbox(mutation: UnifiedOutboxMutation): Promise<boolean> {
  const db = await openOutboxDb();
  if (!db) return false;
  return new Promise((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(mutation);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  });
}

export async function listIndexedDbOutbox(): Promise<UnifiedOutboxMutation[]> {
  const db = await openOutboxDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).getAll();
    req.onsuccess = () => resolve((req.result as UnifiedOutboxMutation[]) || []);
    req.onerror = () => resolve([]);
  });
}

export async function migrateLegacyLocalStorageQueueToIndexedDb(terminalId: string): Promise<number> {
  const legacy = getOfflineLanQueue();
  if (legacy.length === 0) return 0;
  let migrated = 0;
  for (let i = 0; i < legacy.length; i++) {
    const item = legacy[i];
    const ok = await enqueueIndexedDbOutbox({
      clientMutationId: item.idempotencyKey || `legacy-${Date.now()}-${i}`,
      terminalId,
      sequenceNo: i + 1,
      orderId: String((item as unknown as { orderId?: string }).orderId || `legacy-ord-${i}`),
      action: 'CASH_ORDER',
      payload: item as unknown as Record<string, unknown>,
      status: 'QUEUED',
      attempts: 0,
      createdAt: new Date().toISOString(),
    });
    if (ok) migrated++;
  }
  if (migrated > 0) {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return migrated;
}
