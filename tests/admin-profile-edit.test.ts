import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import { createZillBillGateway } from '../server/routes/zillbill-gateway.ts';

test('profile page, sidebar link and both admin routers are wired', () => {
  const app = fs.readFileSync('src/zb-site/App.tsx', 'utf8');
  const layout = fs.readFileSync('src/zb-site/pages/admin/AdminLayout.tsx', 'utf8');
  assert.equal((app.match(/\/admin\/profile/g) || []).length, 2);
  assert.match(layout, /My Profile/);
  assert.match(layout, /Edit profile, email & password/);
});

test('signed-in user can edit name, email and password with current-password proof', async () => {
  const app = express();
  app.use(express.json());
  app.use(createZillBillGateway());
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const stamp = Date.now();
  const oldEmail = `profile-${stamp}@example.com`;
  const newEmail = `profile-new-${stamp}@example.com`;
  const oldPw = 'OldPassw0rd!';
  const newPw = 'NewPassw0rd!';
  let cookie = '';
  const call = async (method: string, path: string, body?: Record<string, string>) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  try {
    const unauth = await call('PATCH', '/api/v1/auth/profile', { name: 'No Session' });
    assert.equal(unauth.status, 401);

    const reg = await call('POST', '/api/v1/auth/register', { name: 'Profile Test', email: oldEmail, password: oldPw });
    assert.equal(reg.status, 201);
    assert.ok(cookie.includes('zillbill_session='));

    const renamed = await call('PATCH', '/api/v1/auth/profile', { name: 'Profile Renamed', email: oldEmail });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.user.name, 'Profile Renamed');

    const wrongCurrent = await call('PATCH', '/api/v1/auth/profile', {
      name: 'Profile Renamed', email: newEmail, currentPassword: 'WrongPassw0rd!', newPassword: newPw,
    });
    assert.equal(wrongCurrent.status, 401);

    const changed = await call('PATCH', '/api/v1/auth/profile', {
      name: 'Profile Renamed', email: newEmail, currentPassword: oldPw, newPassword: newPw,
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.json.user.email, newEmail);

    const me = await call('GET', '/api/v1/auth/me');
    assert.equal(me.json.user.email, newEmail);
    assert.equal(me.json.user.name, 'Profile Renamed');

    cookie = '';
    const oldLogin = await call('POST', '/api/v1/auth/login', { email: oldEmail, password: oldPw });
    assert.equal(oldLogin.status, 401);
    const newLogin = await call('POST', '/api/v1/auth/login', { email: newEmail, password: newPw });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.json.authenticated, true);
  } finally {
    srv.close();
  }
});
