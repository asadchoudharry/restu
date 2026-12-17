import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStaffTrainingSopOverview,
  getCertificationDocument,
  upsertStaffCertification,
  type TenantStaffTrainingSopState,
} from '../server/services/staff-training-sop-engine.ts';

const db = {
  staff: [
    { id: 's1', name: 'Ali Cook', role: 'CHEF' },
    { id: 's2', name: 'Bilal Waiter', role: 'WAITER' },
  ],
} as never;

const png = 'data:image/png;base64,iVBORw0KGgo=';

test('medical fitness certificate with upload is stored and retrievable, list strips file', () => {
  const state: TenantStaffTrainingSopState = { certifications: [], sopRuns: [] };
  const result = upsertStaffCertification(state, db, {
    staffId: 's1',
    certType: 'MEDICAL_FITNESS',
    certNumber: 'MED-123',
    expiryDate: '2027-01-01',
    documentName: 'medical.png',
    documentDataUrl: png,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.certification.documentDataUrl, undefined, 'response must not echo the file');

  const overview = buildStaffTrainingSopOverview(state, db);
  assert.equal(overview.certifications[0].hasDocument, true);
  assert.equal(
    (overview.certifications[0] as Record<string, unknown>).documentDataUrl,
    undefined,
    'overview must not carry uploaded files',
  );

  const doc = getCertificationDocument(state, result.certification.id);
  assert.equal(doc.ok, true);
  if (doc.ok) assert.equal(doc.documentDataUrl, png);
});

test('upload rejects wrong type and oversized files', () => {
  const state: TenantStaffTrainingSopState = { certifications: [], sopRuns: [] };
  const bad = upsertStaffCertification(state, db, {
    staffId: 's1',
    certType: 'MEDICAL_FITNESS',
    documentDataUrl: 'data:text/html;base64,PHNjcmlwdD4=',
  });
  assert.equal(bad.ok, false);
  const big = upsertStaffCertification(state, db, {
    staffId: 's1',
    certType: 'MEDICAL_FITNESS',
    documentDataUrl: `data:application/pdf;base64,${'A'.repeat(4_300_000)}`,
  });
  assert.equal(big.ok, false);
});

test('Pakistan required certificates: medical + PFA food handler missing count', () => {
  const state: TenantStaffTrainingSopState = { certifications: [], sopRuns: [] };
  let overview = buildStaffTrainingSopOverview(state, db);
  const required = overview.requiredCertificates.filter((r) => r.required).map((r) => r.certType);
  assert.deepEqual(required, ['PFA_FOOD_BUSINESS_LICENCE', 'MEDICAL_FITNESS', 'FOOD_HANDLER_PFA']);
  assert.equal(overview.kpis.missingRequiredCount, 5, '2 staff x 2 required + PFA business licence');

  upsertStaffCertification(state, db, {
    staffId: 's1',
    certType: 'MEDICAL_FITNESS',
    expiryDate: '2027-01-01',
  });
  upsertStaffCertification(state, db, {
    staffId: 's1',
    certType: 'FOOD_HANDLER_PFA',
    expiryDate: '2027-01-01',
  });
  overview = buildStaffTrainingSopOverview(state, db);
  assert.equal(overview.kpis.missingRequiredCount, 3, 'second staff (2) + PFA business licence (1)');
});

test('PFA food business licence: manual fee, invoice, renewal alert', () => {
  const state: TenantStaffTrainingSopState = { certifications: [], sopRuns: [] };
  const soon = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const result = upsertStaffCertification(state, db, {
    certType: 'PFA_FOOD_BUSINESS_LICENCE',
    certNumber: 'PFA-LIC-001',
    expiryDate: soon,
    feePaisa: 1500000,
    invoiceNumber: 'INV-2026-55',
    renewalNotifyDays: 30,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.certification.staffName, 'Business Licence');
  assert.equal(result.certification.feePaisa, 1500000);
  assert.equal(result.certification.invoiceNumber, 'INV-2026-55');

  const overview = buildStaffTrainingSopOverview(state, db);
  assert.equal(overview.missingBusinessLicences.length, 0);
  const alert = overview.renewalAlerts.find((a) => a.certType === 'PFA_FOOD_BUSINESS_LICENCE');
  assert.ok(alert, 'renewal alert within 30 days');
  assert.equal(alert?.invoiceNumber, 'INV-2026-55');
});
