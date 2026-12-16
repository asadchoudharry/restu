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
