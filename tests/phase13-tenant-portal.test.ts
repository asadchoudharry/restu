import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildDomainRecord,
  createScopedApiKey,
  normalizeAndValidateDomain,
} from '../server/services/tenant-portal.ts';

test('Phase 13: normalizeAndValidateDomain normalizes valid hostnames and rejects invalid/local hosts', () => {
  const ok = normalizeAndValidateDomain('https://Order.MyRestaurant.PK/menu');
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.domain, 'order.myrestaurant.pk');

  const badLocal = normalizeAndValidateDomain('localhost');
  assert.equal(badLocal.ok, false);

  const badIp = normalizeAndValidateDomain('127.0.0.1');
  assert.equal(badIp.ok, false);
});

test('Phase 13: buildDomainRecord generates deterministic CNAME and TXT verification records', () => {
  const rec = buildDomainRecord('order.lahoregrill.pk', 'lahoregrill');
  assert.equal(rec.cnameHost, 'order.lahoregrill.pk');
  assert.equal(rec.cnameTarget, 'lahoregrill.zillbill.com');
  assert.equal(rec.txtHost, '_zillbill-verify.order.lahoregrill.pk');
  assert.match(rec.txtValue, /^zillbill-site-verification=[0-9a-f]{20}$/);
  assert.equal(rec.status, 'PENDING_DNS');
});

test('Phase 13: createScopedApiKey issues zb_live_ key with SHA-256 hash and masked prefix', () => {
  const { record, plaintextKey } = createScopedApiKey('ERP Sync', ['orders:read', 'inventory:read']);
  assert.match(plaintextKey, /^zb_live_[0-9a-f]{48}$/);
  assert.equal(record.keyHash.length, 64);
  assert.notEqual(record.keyHash, plaintextKey);
  assert.ok(record.prefix.startsWith('zb_live_'));
});

test('Phase 13: mounts /api/v1/tenant-portal in server.ts and left-sidebar portal tabs in CustomerDashboardPage.tsx', () => {
  const srv = fs.readFileSync('server.ts', 'utf8');
  const dash = fs.readFileSync('src/zb-site/pages/app/CustomerDashboardPage.tsx', 'utf8');
  assert.match(srv, /\/api\/v1\/tenant-portal/);
  assert.match(dash, /TenantDomainDnsPanel/);
  assert.match(dash, /TenantApiServicesPanel/);
});
