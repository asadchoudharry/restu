import test from 'node:test';
import assert from 'node:assert/strict';
import { dedupeLanNodes, stableNodeId, validateNetworkSettings } from '../server/services/network-settings.ts';
test('router/LAN/WAN validation', () => {
  assert.equal(validateNetworkSettings({ routerIp: '192.168.1.1', hubLanUrl: '192.168.1.50:9123', wanUrl: 'sarayenawab.zillbill.com', dhcpReserved: true }).ok, true);
  assert.equal(validateNetworkSettings({ routerIp: '999.1.1.1' }).ok, false);
  assert.equal(validateNetworkSettings({ wanUrl: 'http://example.com:9100' }).ok, false);
});
test('duplicate terminals collapse, real age, offline', () => {
  const now = Date.parse('2026-12-18T01:00:00Z');
  const nodes = Array.from({length: 20}, (_,i)=>({ id:`edge-sess${i}`, name:'Main Branch Terminal', ip:'172.27.0.1', role:'STANDBY', lastHeartbeatSec:0, lastHeartbeatAt:new Date(now-(i+1)*60000).toISOString() }));
  nodes.push({ id:'edge-term-abc', name:'Counter', ip:'1.2.3.4', role:'STANDBY', lastHeartbeatSec:0, lastHeartbeatAt:new Date(now-10000).toISOString() });
  const out = dedupeLanNodes(nodes as any, now);
  assert.equal(out.length, 2);
  assert.equal(out[0].role, 'PRIMARY'); assert.equal(out[0].lastHeartbeatSec, 10);
  assert.equal(stableNodeId('abc 123','x'), 'edge-term-abc123');
});
