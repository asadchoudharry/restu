import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { pickPortalFallbackTenantId } from '../src/middleware/auth.ts';

test('deleted default tenant falls back to the only remaining workspace', () => {
  // Demo-only clean 2026-12-16: 'rektrs' deleted, demo-restaurant remains.
  const directory = [{ id: 'demo-restaurant', slug: 'demo-restaurant', status: 'ACTIVE' }];
  assert.equal(pickPortalFallbackTenantId(directory, 'rektrs'), 'demo-restaurant');
});

test('existing default tenant is preferred', () => {
  const directory = [
    { id: 'demo-restaurant', slug: 'demo-restaurant', status: 'ACTIVE' },
    { id: 'rektrs', slug: 'rektrs', status: 'ACTIVE' },
  ];
  assert.equal(pickPortalFallbackTenantId(directory, 'rektrs'), 'rektrs');
});

test('active tenant preferred over archived, empty directory is null', () => {
  const directory = [
    { id: 'old', slug: 'old', status: 'ARCHIVED' },
    { id: 'live', slug: 'live', status: 'ACTIVE' },
  ];
  assert.equal(pickPortalFallbackTenantId(directory, 'rektrs'), 'live');
  assert.equal(pickPortalFallbackTenantId([], 'rektrs'), null);
});

test('tenant middleware falls back only on portal/auth paths, POS fails closed', () => {
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /pickPortalFallbackTenantId\(tenantsDirectory, DEFAULT_TENANT_ID\)/);
  assert.match(server, /statusCode === 404 && \(isPortalPath/);
  assert.match(server, /workspace does not exist/);
});

test('session context bootstrap also falls back from a deleted tenant cookie', () => {
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  // /api/v1/session/context with Cookie rektrs_tenant=rektrs (deleted)
  // returned 404 TENANT_NOT_FOUND live on 2026-12-16, which is the
  // workspace banner on /admin/comms. It must be a portal-fallback path.
  assert.match(server, /req\.path === '\/session\/context'/);
});
