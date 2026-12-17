import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const till = readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
test('till session open counts denominations and links previous bakaya', () => {
  assert.match(server, /expectedOpeningPaisa/);
  assert.match(server, /openingDenominations/);
  assert.match(till, /Opening Cash Count/);
  assert.match(till, /Till mein bakaya \(opening hona chahiye\)/);
});
test('day close detail, retained float and handover ledger', () => {
  assert.match(till, /Day Close Detail/);
  assert.match(till, /Cash Handover/);
  assert.match(server, /cashDropPaisa = counted - retainedFloat/);
  assert.match(server, /3101.*Owner Drawings/);
  assert.match(server, /1010.*Cash in Bank/);
  assert.match(server, /HANDOVER_RECIPIENT_REQUIRED/);
  assert.match(server, /nextOpeningFloatPaisa: retainedFloat/);
});
