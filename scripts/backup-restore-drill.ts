import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  buildTenantBackupEnvelope,
  verifyTenantBackupEnvelope,
} from '../server/services/enterprise-suite.ts';

function main() {
  const started = performance.now();

  const sourceTenantId = 'drill-tenant-alpha';
  const foreignTenantId = 'drill-tenant-beta';

  const originalSnapshot: Record<string, unknown> = {
    catalog: [
      { id: 'item-1', name: 'Chicken Karahi', pricePaisa: 185_000 },
      { id: 'item-2', name: 'Garlic Naan', pricePaisa: 12_000 },
    ],
    orders: [
      { id: 'ord-1001', totalPaisa: 197_000, status: 'COMPLETED' },
    ],
    journals: [
      { id: 'jrn-1', totalDebitPaisa: 197_000, totalCreditPaisa: 197_000 },
    ],
    staff: [
      { id: 'st-1', name: 'Cashier Ali', role: 'CASHIER', pin: '4321', pinHash: 'scrypt:secret' },
    ],
    ingredients: [{ id: 'ing-1', name: 'Chicken', qty: 25 }],
    warehouses: [{ id: 'wh-main', name: 'Main Warehouse' }],
  };

  // 1. Export HMAC-SHA256 signed backup envelope
  const envelope = buildTenantBackupEnvelope({
    tenantId: sourceTenantId,
    branchName: 'Lahore Gulberg Flagship',
    snapshot: originalSnapshot,
  });

  assert.equal(envelope.schemaVersion, 'zillbill-backup-v1');
  assert.equal(envelope.tenantId, sourceTenantId);
  assert.ok(envelope.checksumSha256 && envelope.checksumSha256.length === 64);
  assert.ok(envelope.signatureHmac && envelope.signatureHmac.length === 64);

  // 2. Verify staff raw PINs & pinHashes are stripped (zero-trust safety)
  const exportedStaff = envelope.snapshot.staff as Array<Record<string, unknown>>;
  assert.equal(exportedStaff[0].pin, undefined);
  assert.equal(exportedStaff[0].pinHash, undefined);

  // 3. Valid verification for owning tenant succeeds
  const validRes = verifyTenantBackupEnvelope(envelope, sourceTenantId);
  assert.equal(validRes.ok, true);
  if (validRes.ok) {
    assert.equal(validRes.counts.orders, 1);
    assert.equal(validRes.counts.journals, 1);
  }

  // 4. Cross-tenant restore MUST fail closed
  const crossTenantRes = verifyTenantBackupEnvelope(envelope, foreignTenantId);
  assert.equal(crossTenantRes.ok, false);
  if (!crossTenantRes.ok) {
    assert.equal(crossTenantRes.error, 'CROSS_TENANT_BACKUP_FORBIDDEN');
  }

  // 5. Tampered snapshot payload MUST fail closed (checksum/HMAC mismatch)
  const tamperedEnvelope = structuredClone(envelope);
  (tamperedEnvelope.snapshot.orders as Array<Record<string, unknown>>)[0].totalPaisa = 999_999;
  const tamperedRes = verifyTenantBackupEnvelope(tamperedEnvelope, sourceTenantId);
  assert.equal(tamperedRes.ok, false);

  // 6. Forged HMAC signature with recomputed SHA-256 MUST still fail closed
  const forgedHmacEnvelope = structuredClone(envelope);
  forgedHmacEnvelope.signatureHmac = '0'.repeat(64);
  const forgedRes = verifyTenantBackupEnvelope(forgedHmacEnvelope, sourceTenantId);
  assert.equal(forgedRes.ok, false);

  // 7. Simulated clean round-trip restore recovers exact counts & financial totals
  const restored = JSON.parse(JSON.stringify(envelope.snapshot)) as Record<string, unknown>;
  assert.equal((restored.orders as Array<Record<string, unknown>>)[0].totalPaisa, 197_000);
  assert.equal((restored.journals as Array<Record<string, unknown>>)[0].totalDebitPaisa, 197_000);
  assert.equal((restored.journals as Array<Record<string, unknown>>)[0].totalCreditPaisa, 197_000);

  const elapsedMs = Number((performance.now() - started).toFixed(2));
  console.log(
    JSON.stringify(
      {
        drill: 'TENANT_HMAC_BACKUP_RESTORE_DRILL',
        status: 'PASS',
        elapsedMs,
        checks: {
          hmacEnvelopeSigned: true,
          staffPinsStripped: true,
          owningTenantVerifyPass: true,
          crossTenantRestoreBlocked: true,
          payloadTamperBlocked: true,
          forgedHmacBlocked: true,
          roundTripFinancialIntegrity: true,
        },
        pgPointInTimeRestoreDrill: 'NOT RUN (requires live Cloud SQL / PostgreSQL PITR instance)',
      },
      null,
      2,
    ),
  );
}

main();
