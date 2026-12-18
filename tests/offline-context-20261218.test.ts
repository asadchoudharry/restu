import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearOfflineContext,
  loadOfflineContext,
  saveOfflineContext,
  trimContextForOffline,
  OFFLINE_CTX_MAX_AGE_MS,
} from '../src/lib/offline-context.ts';
import type { SystemContextPayload } from '../src/types/rektrs.ts';

// Minimal window/localStorage stand-in (Node test runtime).
const store = new Map<string, string>();
(globalThis as Record<string, unknown>).window = {
  location: { hostname: 'sarayenawab.zillbill.com' },
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
};

function makeCtx(): SystemContextPayload {
  return {
    tenantId: 'tenant-1',
    branchName: 'Saray-e-Nawab',
    currency: 'PKR',
    user: { id: 'u1', name: 'Ali Waiter', role: 'WAITER', pin: '1234' },
    catalog: [{ id: 'm1', name: 'Karahi', pricePaisa: 120000 }],
    tables: [{ id: 'tbl-3', name: 'T-03' }],
    orders: [
      { id: 'o-held', status: 'HELD' },
      { id: 'o-paid', status: 'PAID' },
    ],
    journals: [{ id: 'j1', ref: 'ORD-#1' }],
    customers: [{ id: 'c1', name: 'Secret Customer' }],
    staff: [{ id: 's1', name: 'Staff', pin: '9999' }],
    enterprise: {
      networkSettings: {
        routerIp: '192.168.1.1',
        hubLanUrl: 'http://192.168.1.50:18181',
        wanUrl: '',
        dhcpReserved: true,
        edgeToken: 'edge-token-value',
        edgeTokenSource: 'auto',
      },
    },
  } as unknown as SystemContextPayload;
}

test('trim keeps menu/tables/held/edge settings, drops finance and PII', () => {
  const trimmed = trimContextForOffline(makeCtx());
  const text = JSON.stringify(trimmed);
  assert.ok(text.includes('Karahi'));
  assert.ok(text.includes('edge-token-value'), 'edge token needed offline');
  assert.ok(text.includes('o-held'));
  assert.ok(!text.includes('o-paid'), 'paid history is finance data');
  assert.ok(!text.includes('Secret Customer'));
  assert.ok(!text.includes('ORD-#1'));
  assert.ok(!text.includes('1234') && !text.includes('9999'), 'no PINs in cache');
});

test('save/load round-trip on the tenant host; other host gets nothing', () => {
  store.clear();
  assert.equal(saveOfflineContext(makeCtx()), true);
  const loaded = loadOfflineContext();
  assert.equal(loaded?.user?.name, 'Ali Waiter');
  assert.equal(loaded?.enterprise?.networkSettings?.hubLanUrl, 'http://192.168.1.50:18181');
  assert.equal(loadOfflineContext('other.zillbill.com'), null);
});

test('locked/sandbox context clears instead of saving; expiry clears', () => {
  store.clear();
  saveOfflineContext(makeCtx());
  const locked = { ...makeCtx(), user: null } as unknown as SystemContextPayload;
  assert.equal(saveOfflineContext(locked), false);
  assert.equal(loadOfflineContext(), null);

  saveOfflineContext(makeCtx());
  assert.equal(loadOfflineContext(undefined, Date.now() + OFFLINE_CTX_MAX_AGE_MS + 1000), null);
  assert.equal(loadOfflineContext(), null, 'expired entry removed');

  saveOfflineContext(makeCtx());
  clearOfflineContext();
  assert.equal(loadOfflineContext(), null);
});
