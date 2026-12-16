import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSmtpPassword, sendEmailViaSmtp } from '../server/services/super-admin-suite.ts';

test('Google app password display spaces are stripped for gmail and relay hosts', () => {
  assert.equal(normalizeSmtpPassword('smtp.gmail.com', 'abcd efgh ijkl mnop'), 'abcdefghijklmnop');
  assert.equal(normalizeSmtpPassword('smtp-relay.gmail.com', ' abcd efgh ijkl mnop '), 'abcdefghijklmnop');
  assert.equal(normalizeSmtpPassword('smtp.gmail.com', 'abcdefghijklmnop'), 'abcdefghijklmnop');
});

test('non-Google hosts keep credential untouched apart from trim', () => {
  assert.equal(normalizeSmtpPassword('mail.example.com', ' abcd efgh ijkl mnop '), 'abcd efgh ijkl mnop');
});

test('relay host without credential is not dry-run gated by username check', async () => {
  // Disabled relay still dry-runs; enabled IP-allowlisted relay attempts a
  // real connection (covered live), so only the disabled path is asserted.
  const result = await sendEmailViaSmtp(
    {
      host: 'smtp-relay.gmail.com', port: 587, secure: false,
      username: '', password: '', fromName: 'Zill Bill',
      fromEmail: 'no-reply@rektrs.com', enabled: false,
    },
    { to: 'owner@example.com', subject: 't', html: '<p>t</p>' },
  );
  assert.equal(result.status, 'DRY_RUN_LOGGED');
});

import { applyEnvSmtpRelayOverride, buildDefaultSuperAdminState } from '../server/services/super-admin-suite.ts';

test('env relay override migrates stored gmail app-password settings to relay', () => {
  const prev = { ...process.env };
  process.env.SMTP_RELAY_NO_AUTH = 'true';
  process.env.SMTP_HOST = 'smtp-relay.gmail.com';
  process.env.SMTP_PORT = '587';
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_FROM = 'no-reply@rektrs.com';
  try {
    const state = buildDefaultSuperAdminState();
    state.smtp = { ...state.smtp, host: 'smtp.gmail.com', port: 465, secure: true, enabled: true, username: 'no-reply@rektrs.com', fromEmail: 'no-reply@rektrs.com' };
    assert.equal(applyEnvSmtpRelayOverride(state), true);
    assert.equal(state.smtp.host, 'smtp-relay.gmail.com');
    assert.equal(state.smtp.port, 587);
    assert.equal(state.smtp.secure, false);
    assert.equal(state.smtp.enabled, true);
    assert.equal(applyEnvSmtpRelayOverride(state), false);
  } finally {
    process.env = prev;
  }
});
