import type { OfflineLanSyncItem } from '../types/rektrs.ts';

const STORAGE_KEY = 'zillbill_offline_lan_queue_v1';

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
}> {
  const queue = getOfflineLanQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0, duplicates: 0 };

  try {
    const res = await fetch('/api/v1/sync/lan-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: queue }),
    });
    if (!res.ok) {
      return { flushed: 0, remaining: queue.length, duplicates: 0 };
    }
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
    };
  } catch {
    return { flushed: 0, remaining: queue.length, duplicates: 0 };
  }
}

export function installAutoOfflineLanSync(onSynced?: (summary: { flushed: number; duplicates: number; remaining: number }) => void): () => void {
  const handleOnline = () => {
    void flushOfflineLanQueue().then((res) => {
      if ((res.flushed > 0 || res.duplicates > 0) && onSynced) {
        onSynced(res);
      }
    });
  };
  window.addEventListener('online', handleOnline);
  return () => window.removeEventListener('online', handleOnline);
}
