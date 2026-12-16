import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  issueOfflineReplayToken,
  verifyOfflineReplayToken,
} from '../src/middleware/auth.ts';
import { BRAND_ASSETS } from '../src/zb-site/data/assets.ts';
import { MARKET_PRESETS } from '../src/zb-site/data/markets.ts';
import { ALL_MODULES, ENTERPRISE_MODULES, INTEGRATION_PLUGINS } from '../src/zb-site/data/modules.ts';
import { PRODUCT_FAMILIES, PRODUCT_MAP } from '../src/zb-site/data/products.ts';
import { SITE_META } from '../src/zb-site/data/routes.ts';
import { INDUSTRY_SOLUTIONS, ROLE_PROFILES } from '../src/zb-site/data/solutions.ts';
import { HARDWARE_CATEGORIES, HELP_GUIDES, HOMEPAGE_FAQS } from '../src/zb-site/data/workflows.ts';

test('Phase 61.1 (P0-01): All 7 @zb/data/* modules exist and export complete non-empty catalogs', () => {
  assert.ok(BRAND_ASSETS && Object.keys(BRAND_ASSETS).length > 0, 'BRAND_ASSETS must be populated');
  assert.ok(MARKET_PRESETS && Object.keys(MARKET_PRESETS).length > 0, 'MARKET_PRESETS must be populated');
  assert.ok(Array.isArray(ALL_MODULES) && ALL_MODULES.length > 0, 'ALL_MODULES must be populated');
  assert.ok(Array.isArray(ENTERPRISE_MODULES) && ENTERPRISE_MODULES.length > 0, 'ENTERPRISE_MODULES must be populated');
  assert.ok(Array.isArray(INTEGRATION_PLUGINS) && INTEGRATION_PLUGINS.length > 0, 'INTEGRATION_PLUGINS must be populated');
  assert.ok(Array.isArray(PRODUCT_FAMILIES) && PRODUCT_FAMILIES.length > 0, 'PRODUCT_FAMILIES must be populated');
  assert.ok(PRODUCT_MAP && Object.keys(PRODUCT_MAP).length > 0, 'PRODUCT_MAP must be populated');
  assert.ok(SITE_META && typeof SITE_META.brandName === 'string' && SITE_META.brandName.length > 0, 'SITE_META must be populated');
  assert.ok(Array.isArray(INDUSTRY_SOLUTIONS) && INDUSTRY_SOLUTIONS.length > 0, 'INDUSTRY_SOLUTIONS must be populated');
  assert.ok(Array.isArray(ROLE_PROFILES) && ROLE_PROFILES.length > 0, 'ROLE_PROFILES must be populated');
  assert.ok(Array.isArray(HARDWARE_CATEGORIES) && HARDWARE_CATEGORIES.length > 0, 'HARDWARE_CATEGORIES must be populated');
  assert.ok(Array.isArray(HELP_GUIDES) && HELP_GUIDES.length > 0, 'HELP_GUIDES must be populated');
  assert.ok(Array.isArray(HOMEPAGE_FAQS) && HOMEPAGE_FAQS.length > 0, 'HOMEPAGE_FAQS must be populated');
});

test('Phase 61.2 (P0-02/P0-04): FIN-001 offline replay token signing, verification, and server.ts wiring', () => {
  const token = issueOfflineReplayToken('tenant-alpha', 'usr-cashier-1', 'CASHIER', 3600);
  assert.ok(token.startsWith('ofr.'), 'Token must use ofr. prefix');

  const valid = verifyOfflineReplayToken(token, 'tenant-alpha');
  assert.ok(valid, 'Valid token must verify for owning tenant');
  assert.equal(valid?.tenantId, 'tenant-alpha');
  assert.equal(valid?.userId, 'usr-cashier-1');
  assert.equal(valid?.role, 'CASHIER');

  assert.equal(verifyOfflineReplayToken(token, 'tenant-beta'), null, 'Cross-tenant replay token MUST be rejected');
  assert.equal(verifyOfflineReplayToken(`${token}tampered`, 'tenant-alpha'), null, 'Tampered token MUST be rejected');
  assert.equal(verifyOfflineReplayToken(issueOfflineReplayToken('tenant-alpha', 'usr-1', 'CASHIER', -10), 'tenant-alpha'), null, 'Expired token MUST be rejected');

  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.ok(serverSrc.includes('issueOfflineReplayToken('), 'server.ts must issue offlineReplayToken in session context');
  assert.ok(serverSrc.includes('verifyOfflineReplayToken('), 'server.ts must verify offlineReplayToken on checkout');
  assert.ok(serverSrc.includes("'UNSIGNED_OFFLINE_REPLAY_BLOCKED'"), 'server.ts must audit unsigned offline replay attempts');
});

test('Phase 61.3 (P1-02): backup-db.sh uses temp-file pg_restore --list (immune to EPIPE on large DBs)', () => {
  const backupScript = fs.readFileSync(path.resolve('scripts/backup-db.sh'), 'utf8');
  assert.ok(backupScript.includes('TMP_VERIFY="$(mktemp)"'), 'backup-db.sh must decrypt to temp file before pg_restore --list');
  assert.ok(backupScript.includes('pg_restore --list "$TMP_VERIFY"'), 'backup-db.sh must verify archive via temp file');
  assert.ok(backupScript.includes('openssl dgst -sha256 -hmac'), 'backup-db.sh must sign backup with keyed HMAC-SHA256');
});

test('Phase 61.4 (P0-05): Migration 015 aligns legacy Migration 010 NOT NULL columns for normalized control-plane upserts', () => {
  const m15 = fs.readFileSync(path.resolve('migrations/015_zillbill_normalized_control_plane.sql'), 'utf8');
  assert.ok(m15.includes('ALTER TABLE zb_tenants ALTER COLUMN account_id DROP NOT NULL'), 'Migration 015 must relax legacy zb_tenants.account_id');
  assert.ok(m15.includes('ALTER TABLE zb_invoices ALTER COLUMN account_id DROP NOT NULL'), 'Migration 015 must relax legacy zb_invoices.account_id');
});
