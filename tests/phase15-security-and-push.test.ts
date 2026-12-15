import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import {
  computeTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from '../server/services/auth-security-and-push.ts';
import { createSecurityAndPushRouter } from '../server/routes/auth-security-and-push.ts';

function startTestServer() {
  const sentWhatsapps: Array<{ phone: string; msg: string }> = [];
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/security-push',
    createSecurityAndPushRouter({
      onPasswordReset: () => true,
      onSendWhatsappOtp: (phone, msg) => sentWhatsapps.push({ phone, msg }),
    })
  );
  return new Promise<{ server: http.Server; baseUrl: string; sentWhatsapps: typeof sentWhatsapps }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, sentWhatsapps });
    });
  });
}

test('Phase 15: RFC 6238 TOTP generates valid 6-digit codes and rejects wrong codes', () => {
  const secret = generateTotpSecret();
  const now = Date.now();
  const code = computeTotpCode(secret, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code, now), true);
  assert.equal(verifyTotpCode(secret, '000000', now), false);
});

test('Phase 15: 2FA setup, TOTP verify, single-use recovery code & disable lifecycle', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const email = 'owner-2fa@zillbill.com';
    const setupRes = await fetch(`${baseUrl}/api/v1/security-push/2fa/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(setupRes.status, 200);
    const setupData = await setupRes.json();
    assert.ok(setupData.secretBase32.length >= 16);
    assert.match(setupData.otpauthUri, /^otpauth:\/\/totp\//);
    assert.equal(setupData.recoveryCodes.length, 8);

    // Verify with live TOTP code
    const liveCode = computeTotpCode(setupData.secretBase32);
    const verRes = await fetch(`${baseUrl}/api/v1/security-push/2fa/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: liveCode }),
    });
    assert.equal(verRes.status, 200);
    const verData = await verRes.json();
    assert.equal(verData.enabled, true);

    // Verify with single-use recovery code
    const recRes = await fetch(`${baseUrl}/api/v1/security-push/2fa/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: setupData.recoveryCodes[0] }),
    });
    assert.equal(recRes.status, 200);
    const recData = await recRes.json();
    assert.equal(recData.usedRecoveryCode, true);
    assert.equal(recData.remainingRecoveryCodes, 7);

    // Disable 2FA
    const disRes = await fetch(`${baseUrl}/api/v1/security-push/2fa/disable`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(disRes.status, 200);
  } finally {
    server.close();
  }
});

test('Phase 15: Forgot Password sends OTP via SMTP + Sendqon WhatsApp and resets password cleanly', async () => {
  const { server, baseUrl, sentWhatsapps } = await startTestServer();
  try {
    const reqRes = await fetch(`${baseUrl}/api/v1/security-push/forgot-password/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'reset-owner@restaurant.pk',
        phone: '+923001234567',
        channel: 'BOTH',
      }),
    });
    assert.equal(reqRes.status, 200);
    const reqData = await reqRes.json();
    assert.ok(reqData.previewOtp);
    assert.equal(sentWhatsapps.length, 1);

    // Wrong OTP fails closed
    const badRes = await fetch(`${baseUrl}/api/v1/security-push/forgot-password/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'reset-owner@restaurant.pk',
        otp: '000000',
        newPassword: 'NewStrongPassword@2026',
      }),
    });
    assert.equal(badRes.status, 400);

    // Correct OTP succeeds
    const okRes = await fetch(`${baseUrl}/api/v1/security-push/forgot-password/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'reset-owner@restaurant.pk',
        otp: reqData.previewOtp,
        newPassword: 'NewStrongPassword@2026',
      }),
    });
    assert.equal(okRes.status, 200);
  } finally {
    server.close();
  }
});

test('Phase 15: Cross-dashboard Push Notification Hub filters by audience and mounts across all shells', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const postRes = await fetch(`${baseUrl}/api/v1/security-push/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audience: 'KDS',
        severity: 'WARNING',
        category: 'ORDER',
        title: 'VIP Rush Order #402',
        body: 'Table T4 VIP Karahi order requires rush prep.',
      }),
    });
    assert.equal(postRes.status, 201);

    const kdsRes = await fetch(`${baseUrl}/api/v1/security-push/notifications?audience=KDS`);
    const kdsData = await kdsRes.json();
    assert.ok(kdsData.notifications.some((n: { title: string }) => n.title === 'VIP Rush Order #402'));

    const adminLayout = readFileSync('src/zb-site/pages/admin/AdminLayout.tsx', 'utf-8');
    const custDash = readFileSync('src/zb-site/pages/app/CustomerDashboardPage.tsx', 'utf-8');
    const posApp = readFileSync('src/App.tsx', 'utf-8');
    const authPage = readFileSync('src/zb-site/pages/auth/NativeAuthPage.tsx', 'utf-8');

    assert.match(adminLayout, /RealtimeNotificationBell/);
    assert.match(custDash, /RealtimeNotificationBell/);
    assert.match(custDash, /TwoFactorSecurityCard/);
    assert.match(posApp, /RealtimeNotificationBell/);
    assert.match(authPage, /forgot-password\/request/);
    assert.match(authPage, /2fa\/verify/);
  } finally {
    server.close();
  }
});
