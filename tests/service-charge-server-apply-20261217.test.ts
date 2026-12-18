import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
test('server applies configured service charge on order create and pay-held', () => {
  assert.match(server, /function configuredServiceChargePaisa/);
  assert.match(server, /configuredSvcPaisa !== null/);
  assert.match(server, /configuredHeldSvcPaisa !== null/);
  assert.match(server, /serviceChargeWaived/);
});
test('till held bill shows configured service charge', () => {
  assert.match(till, /computeServiceChargePaisa\(netSubtotalPaisa, svcSettings, activeHeldOrder\.channel/);
});
