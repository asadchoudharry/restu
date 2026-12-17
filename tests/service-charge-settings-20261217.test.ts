import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  computeServiceChargePaisa,
  resolveServiceChargeSettings,
  sanitizeServiceChargeFields,
  serviceChargeBpsForChannel,
} from '../src/utils/service-charge.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('service charge defaults off, 10%, dine-in only', () => {
  const s = resolveServiceChargeSettings(undefined);
  assert.equal(s.enabled, false);
  assert.equal(s.bps, 1000);
  assert.equal(s.applyDineIn, true);
  assert.equal(s.applyTakeaway, false);
  assert.equal(s.applyDelivery, false);
  assert.equal(computeServiceChargePaisa(100000, s, 'DINE_IN'), 0);
});

test('enabled service charge applies per selected channel only', () => {
  const s = resolveServiceChargeSettings({
    serviceChargeEnabled: true,
    serviceChargeBps: 1000,
    serviceChargeApplyDineIn: true,
    serviceChargeApplyTakeaway: false,
    serviceChargeApplyDelivery: true,
  } as never);
  assert.equal(computeServiceChargePaisa(100000, s, 'DINE_IN'), 10000); // Rs 100 on Rs 1,000
  assert.equal(computeServiceChargePaisa(100000, s, 'QR_GUEST'), 10000);
  assert.equal(computeServiceChargePaisa(100000, s, 'TAKEAWAY'), 0);
  assert.equal(computeServiceChargePaisa(100000, s, 'DELIVERY'), 10000);
  assert.equal(computeServiceChargePaisa(100000, s, 'FOODPANDA'), 0);
  assert.equal(serviceChargeBpsForChannel(s, 'DINE_IN'), 1000);
});

test('waived service charge is zero and rate is clamped to 30%', () => {
  const s = resolveServiceChargeSettings({
    serviceChargeEnabled: true,
    serviceChargeBps: 9999,
    serviceChargeApplyDineIn: true,
  } as never);
  assert.equal(s.bps, 3000);
  assert.equal(computeServiceChargePaisa(100000, s, 'DINE_IN', true), 0);
  assert.equal(computeServiceChargePaisa(100000, s, 'DINE_IN'), 30000);
});

test('sanitize keeps current values when fields are missing', () => {
  const out = sanitizeServiceChargeFields({}, {
    serviceChargeEnabled: true,
    serviceChargeBps: 750,
    serviceChargeApplyDineIn: false,
    serviceChargeApplyTakeaway: true,
    serviceChargeApplyDelivery: false,
  } as never);
  assert.deepEqual(out, {
    serviceChargeEnabled: true,
    serviceChargeBps: 750,
    serviceChargeApplyDineIn: false,
    serviceChargeApplyTakeaway: true,
    serviceChargeApplyDelivery: false,
  });
});

test('Business Settings, POS and server are wired to the setting', () => {
  const settings = read('src/components/OwnerBusinessAndExportsView.tsx');
  assert.match(settings, /Service Charges/);
  assert.match(settings, /serviceChargeEnabled/);
  assert.match(settings, /Apply on/);
  const pos = read('src/components/TillWorkspace.tsx');
  assert.match(pos, /resolveServiceChargeSettings\(ctx\.businessProfile\)/);
  assert.match(pos, /serviceChargeWaived/);
  assert.match(pos, /Applied — tap to waive/);
  const server = read('server.ts');
  assert.match(server, /sanitizeServiceChargeFields\(b, current\)/);
  assert.match(server, /computeServiceChargePaisa\(netSubtotal, svcSettings, channel/);
});
