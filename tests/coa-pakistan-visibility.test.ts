import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanonicalCoa, getAccountingState, addCustomAccount } from '../server/services/accounting-gl-engine.ts';

test('Pakistan COA codes present', () => {
  const coa = createCanonicalCoa();
  const codes = new Set(coa.map(a => a.code));
  for (const c of ['1001','1010','1101','1301','2001','2201','2210','3001','4001','5001','6101','6201','6202','6301']) assert.ok(codes.has(c), c);
  assert.equal(codes.size, coa.length);
});
test('tenant state top-up preserves custom', () => {
  const t = 'coa-test-' + Date.now();
  const s1 = getAccountingState(t);
  addCustomAccount(t, { code: '6999', name: 'Custom Test', accountType: 'EXPENSE', normalBalance: 'DEBIT' } as any);
  const s2 = getAccountingState(t);
  assert.ok(s2.coa.length >= s1.coa.length);
  assert.ok(s2.coa.some(a => a.code === '6999'));
  assert.ok(s2.coa.some(a => a.code === '1001'));
});
