import test from 'node:test';
import assert from 'node:assert/strict';
import { ZillBillEngineStore } from '../server/routes/zillbill-gateway.ts';

test('users-only snapshot imports master admin login (no bundles)', () => {
  const store = new ZillBillEngineStore();
  store.importSnapshot({
    users: [{ id: 'u1', email: 'AsadChoudhary@Rektrs.com', name: 'Asad', auth_provider: 'password', password_hash: 'scrypt$x$y', master_admin: false, created_at: new Date().toISOString() }],
    bundles: [], demoRequests: [], reminders: [],
  } as never);
  const u = store.usersByEmail.get('asadchoudhary@rektrs.com');
  assert.ok(u);
  assert.equal(u.password_hash, 'scrypt$x$y');
  assert.equal(u.master_admin, true);
});
