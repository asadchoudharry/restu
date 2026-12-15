import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import {
  createZillBillGateway,
  resetNativeAuthPassword,
} from '../server/routes/zillbill-gateway.ts';
import { createSecurityAndPushRouter } from '../server/routes/auth-security-and-push.ts';

test('server.ts wires forgot-password OTP reset into the gateway store', () => {
  const server = fs.readFileSync('server.ts', 'utf8');
  assert.match(server, /onPasswordReset: resetNativeAuthPassword/);
});

test('OTP password reset actually changes the login password', async () => {
  const app = express();
  app.use(express.json());
  app.use(createZillBillGateway());
  app.use(
    '/api/v1/security-push',
    createSecurityAndPushRouter({ onPasswordReset: resetNativeAuthPassword })
  );
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const post = async (path: string, body: Record<string, string>) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  try {
    const email = `reset-test-${Date.now()}@example.com`;
    const oldPw = 'OldPassw0rd!';
    const newPw = 'NewPassw0rd!';
    const reg = await post('/api/v1/auth/register', { name: 'Reset Test', email, password: oldPw });
    assert.equal(reg.status, 201);

    const reqOtp = await post('/api/v1/security-push/forgot-password/request', { email });
    assert.equal(reqOtp.status, 200);
    const otp = String(reqOtp.json.previewOtp || '');
    assert.match(otp, /^\d{6}$/);

    const reset = await post('/api/v1/security-push/forgot-password/reset', {
      email,
      otp,
      newPassword: newPw,
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.json.updated, true);

    const oldLogin = await post('/api/v1/auth/login', { email, password: oldPw });
    assert.equal(oldLogin.status, 401);
    const newLogin = await post('/api/v1/auth/login', { email, password: newPw });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.json.authenticated, true);

    // Unknown account must not claim a fake reset success.
    const ghost = `ghost-${Date.now()}@example.com`;
    const ghostOtp = await post('/api/v1/security-push/forgot-password/request', { email: ghost });
    const ghostReset = await post('/api/v1/security-push/forgot-password/reset', {
      email: ghost,
      otp: String(ghostOtp.json.previewOtp || ''),
      newPassword: newPw,
    });
    assert.equal(ghostReset.status, 404);
  } finally {
    srv.close();
  }
});
