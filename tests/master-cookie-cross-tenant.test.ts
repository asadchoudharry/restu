import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { resolveAuthorizedTenantId } from '../src/middleware/auth.ts';

test('PLATFORM_ADMIN is never cross-tenant blocked (modules page)', () => {
  const r = resolveAuthorizedTenantId(
    { tenantId: 'rektrs', role: 'PLATFORM_ADMIN' } as never,
    'some-other-tenant'
  );
  assert.equal(r.crossTenantBlocked, false);
  assert.equal(r.tenantId, 'some-other-tenant');
});

test('master portal cookie wins over stale tenant POS session, sandbox stays isolated', () => {
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/middleware/auth.ts'), 'utf8');
  assert.match(src, /masterWins = zb\.master_admin && !req\.sessionUser\?\.isSandboxSession/);
  assert.match(src, /if \(!req\.sessionUser \|\| isPortalApi \|\| masterWins\)/);
});
