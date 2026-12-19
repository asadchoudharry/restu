import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { splitNWayPaisa } from '../src/utils/money.ts';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const server = read('server.ts');
const types = read('src/types/rektrs.ts');

// C4 (Assad 2026-12-19): split asal — har hissa alag Pay, pehle server.

test('shares final payable par bante hain, subtotal par nahi, kul barabar', () => {
  const shares = splitNWayPaisa(227095, 3);
  assert.equal(shares.reduce((a, b) => a + b, 0), 227095);
  assert.match(server, /const amounts = splitNWayPaisa\(order\.totalPaisa, guestCount\)/);
  assert.match(server, /app\.post\('\/api\/v1\/orders\/:id\/split-shares', requireModule\('M-03'\)/);
});

test('har hissa alag pay, paid hissa dobara pay idempotent', () => {
  assert.match(server, /app\.post\('\/api\/v1\/orders\/:id\/split-shares\/:shareId\/pay', requireModule\('M-03'\)/);
  assert.match(server, /if \(share\.status === 'PAID'\) \{[\s\S]{0,200}idempotentHit: true/);
  assert.match(server, /totalPaisa: share\.amountPaisa/);
});

test('sab pay hon to order PAID, journal ek dafa, table free', () => {
  assert.match(server, /const allPaid = shares\.every\(\(sh\) => sh\.status === 'PAID'\)/);
  assert.match(server, /Settled \$\{order\.orderNumber\} via split shares/);
  assert.match(server, /order\.splitPaidPaisa = shares\.filter/);
});

test('aadha split pay ho to full pay-held band, split change/cancel band', () => {
  assert.match(server, /SPLIT_IN_PROGRESS', message: 'Split shares are partly paid/);
  assert.match(server, /Paid split shares exist; the split cannot be cancelled/);
});

test('split shares order par persist hote hain (type maujood)', () => {
  assert.match(types, /export interface SplitShare/);
  assert.match(types, /splitShares\?: SplitShare\[\]/);
  assert.match(server, /app\.use\('\/api\/v1\/orders\/:id\/split-shares', tillRoles\)/);
});
