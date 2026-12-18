import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  deleteDeliveryZone,
  getPhaseBState,
  upsertDeliveryZone,
} from '../server/services/phase-b-pipeline.ts';

const TENANT = 'test-delivery-routes-20261218';

test('delivery route zone saves name, area, fee, min order, time and map pin', () => {
  const zone = upsertDeliveryZone(TENANT, {
    branchId: 'HQ',
    zoneName: '  City Centre Route  ',
    area: 'Model Town, Satellite Town',
    zoneType: 'NAMED_AREA',
    feePaisa: 15000,
    minOrderPaisa: 50000,
    freeAbovePaisa: 200000,
    baseEtaMinutes: 35,
    isActive: true,
    pin: { lat: 29.3956, lng: 71.6836 },
  });
  assert.equal(zone.zoneName, 'City Centre Route');
  assert.equal(zone.area, 'Model Town, Satellite Town');
  assert.equal(zone.feePaisa, 15000);
  assert.equal(zone.minOrderPaisa, 50000);
  assert.equal(zone.baseEtaMinutes, 35);
  assert.deepEqual(zone.pin, { lat: 29.3956, lng: 71.6836 });
  assert.ok(getPhaseBState(TENANT).deliveryZones.some((z) => z.id === zone.id));

  const edited = upsertDeliveryZone(TENANT, { ...zone, feePaisa: 20000, isActive: false });
  assert.equal(edited.id, zone.id);
  assert.equal(edited.feePaisa, 20000);
  assert.equal(edited.isActive, false);
  assert.equal(getPhaseBState(TENANT).deliveryZones.filter((z) => z.id === zone.id).length, 1);

  assert.equal(deleteDeliveryZone(TENANT, zone.id), true);
});

test('invalid map pin is dropped, eta is clamped, empty name rejected', () => {
  const zone = upsertDeliveryZone(TENANT, {
    branchId: 'HQ',
    zoneName: 'North Route',
    zoneType: 'NAMED_AREA',
    feePaisa: 0,
    minOrderPaisa: 0,
    baseEtaMinutes: 9999,
    isActive: true,
    pin: { lat: 999, lng: 71 },
  });
  assert.equal(zone.pin, undefined);
  assert.equal(zone.baseEtaMinutes, 240);
  deleteDeliveryZone(TENANT, zone.id);
  assert.throws(
    () =>
      upsertDeliveryZone(TENANT, {
        branchId: 'HQ',
        zoneName: '   ',
        zoneType: 'NAMED_AREA',
        feePaisa: 0,
        minOrderPaisa: 0,
        baseEtaMinutes: 30,
        isActive: true,
      }),
    /Zone name is required/
  );
});

test('Delivery & Riders screen has a clear Delivery Routes / Zones tab', () => {
  const view = fs.readFileSync(new URL('../src/components/DeliveryAndMandiView.tsx', import.meta.url), 'utf8');
  assert.match(view, /Delivery Routes \/ Zones/);
  assert.match(view, /<DeliveryRoutesZones onNotify=\{notify\} \/>/);
  const section = fs.readFileSync(new URL('../src/components/DeliveryRoutesZones.tsx', import.meta.url), 'utf8');
  for (const label of ['Route / Zone Name', 'Areas Covered', 'Delivery Fee (Rs)', 'Minimum Order (Rs)', 'Delivery Time (minutes)', 'tile.openstreetmap.org', '/api/v1/pipeline/delivery/zones']) {
    assert.ok(section.includes(label), `missing ${label}`);
  }
  const till = fs.readFileSync(new URL('../src/components/TillWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(till, /Delivery & Riders → Delivery Routes \/ Zones/);
});
