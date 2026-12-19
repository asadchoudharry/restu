import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  effectiveHubLanUrl,
  isPrivateLanHost,
  validLocalName,
  validMacAddress,
  validateNetworkSettings,
} from '../server/services/network-settings.ts';
import { edgeHubNameUrlFromCtx, resolveEdgeHubBaseUrl } from '../src/lib/edge-hub.ts';

test('P06 IP badle to fresh heartbeat wala address jeet-ta hai, manual fallback', () => {
  // Router ne naya IP diya, heartbeat taaza hai: terminals khud follow.
  assert.deepEqual(
    effectiveHubLanUrl({ storedHubLanUrl: 'http://192.168.1.59:18181', stationLanEndpointUrl: 'http://192.168.1.77:18181', heartbeatAgeSec: 5 }),
    { hubLanUrl: 'http://192.168.1.77:18181', source: 'agent' }
  );
  // Agent khamosh (stale): saved manual address hi sach hai.
  assert.deepEqual(
    effectiveHubLanUrl({ storedHubLanUrl: 'http://192.168.1.59:18181', stationLanEndpointUrl: 'http://192.168.1.77:18181', heartbeatAgeSec: 300 }),
    { hubLanUrl: 'http://192.168.1.59:18181', source: 'manual' }
  );
  // Public address heartbeat se kabhi qabool nahi (port-forward wala rasta band).
  assert.deepEqual(
    effectiveHubLanUrl({ storedHubLanUrl: '', stationLanEndpointUrl: 'http://8.8.8.8:18181', heartbeatAgeSec: 5 }),
    { hubLanUrl: '', source: 'none' }
  );
  assert.equal(effectiveHubLanUrl({}).source, 'none');
});

test('P06 port-forward 18181/9100 hamesha mana, hub sirf private/naam', () => {
  assert.equal(validateNetworkSettings({ wanUrl: 'https://example.com:18181' }).ok, false);
  assert.equal(validateNetworkSettings({ wanUrl: 'https://example.com:9100' }).ok, false);
  assert.equal(validateNetworkSettings({ hubLanUrl: 'http://8.8.8.8:18181' }).ok, false);
  assert.equal(validateNetworkSettings({ hubLanUrl: 'http://192.168.1.59:18181' }).ok, true);
  assert.equal(validateNetworkSettings({ hubLanUrl: 'http://sarayenawab-pos.local:18181' }).ok, true);
  assert.equal(isPrivateLanHost('10.0.0.5'), true);
  assert.equal(isPrivateLanHost('172.20.1.5'), true);
  assert.equal(isPrivateLanHost('172.32.1.5'), false);
  assert.equal(isPrivateLanHost('zillbill.com'), false);
});

test('P06 stable naam/MAC validation, ghalat value qabool nahi', () => {
  assert.equal(validLocalName('Sarayenawab-POS.local'), 'sarayenawab-pos.local');
  assert.equal(validLocalName('evil.com'), '');
  assert.equal(validLocalName('a b.local'), '');
  assert.equal(validMacAddress('78-45-61-be-b4-a7'), '78:45:61:BE:B4:A7');
  assert.equal(validMacAddress('not-a-mac'), '');
});

test('P06 waiter client: IP pehle, stable naam fallback, wahi UUID', () => {
  const ctx = { enterprise: { networkSettings: { hubLanUrl: 'http://192.168.1.59:18181', hubLocalName: 'sarayenawab-pos.local' } } } as never;
  assert.equal(resolveEdgeHubBaseUrl('http://192.168.1.59:18181'), 'http://192.168.1.59:18181');
  assert.equal(edgeHubNameUrlFromCtx(ctx), 'http://sarayenawab-pos.local:18181');
  const src = readFileSync(new URL('../src/lib/edge-hub.ts', import.meta.url), 'utf8');
  assert.match(src, /edgeFetchWithNameFallback/);
  assert.match(src, /err\.kind === 'UNREACHABLE'/);
  // HTTP error par naam retry nahi (order do dafa nahi jata).
  assert.doesNotMatch(src, /kind === 'HTTP'.*nameUrl/s);
});

test('P06 settings card: guest/isolation/port-forward warning + MAC guide', () => {
  const view = readFileSync(new URL('../src/components/EnterpriseSuiteHubView.tsx', import.meta.url), 'utf8');
  assert.match(view, /not guest Wi-Fi/);
  assert.match(view, /AP\/client isolation must be OFF/);
  assert.match(view, /Never port-forward 18181 or 9100/);
  assert.match(view, /hubMacAddress/);
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /effectiveHubLanUrl/);
  assert.match(server, /hubLocalName: station\.lanLocalName/);
});
