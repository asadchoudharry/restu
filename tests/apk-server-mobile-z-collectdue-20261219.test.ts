import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// Assad 2026-12-19 "ye sab set karo" server lane:
// 1) mobile app update serving, 2) Z_REPORT server template payload,
// 3) collect-due idempotency. Saray real data kabhi istemal nahi —
// sab fixture / temp dir / in-memory dedupe.

process.env.SESSION_SIGNING_SECRET = process.env.SESSION_SIGNING_SECRET || 'test-signing-secret';

const {
  latestMobileAppRelease,
  listMobileAppReleases,
  mobileAppLatestPayload,
  sanitizeMobileFileName,
  saveMobileAppRelease,
  signMobileDownload,
  verifyMobileDownloadSignature,
} = await import('../server/services/mobile-app-releases.ts');
const { buildMobileZPrintPayload } = await import('../server/services/mobile-print-payload.ts');
const { buildEscPosZReport } = await import('../src/lib/hardware-hub.ts');
const { createIdempotencyMiddleware } = await import('../server/services/idempotency-service.ts');

const apk = Buffer.from([0x50, 0x4b, 0x03, 0x04, 9, 8, 7, 6]);

test('mobile release save/list/latest by versionCode, same code replace, payload shape', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-releases-'));
  const a = saveMobileAppRelease({
    versionName: '0.5.0', versionCode: 50, fileName: 'zillbill-go.apk',
    notes: 'first', uploadedBy: 'Assad', buffer: apk, dir,
  });
  assert.equal(a.sizeBytes, apk.length);
  assert.match(a.sha256, /^[a-f0-9]{64}$/);
  const b = saveMobileAppRelease({
    versionName: '0.5.1', versionCode: 51, fileName: 'zillbill-go.apk',
    uploadedBy: 'Assad', buffer: Buffer.from([0x50, 0x4b, 1, 2]), dir,
  });
  assert.equal(latestMobileAppRelease(dir)?.id, b.id);
  const c = saveMobileAppRelease({
    versionName: '0.5.1', versionCode: 51, fileName: 'zillbill-go2.apk',
    uploadedBy: 'Assad', buffer: Buffer.from([0x50, 0x4b, 3, 4, 5]), dir,
  });
  assert.equal(listMobileAppReleases(dir).filter((r) => r.versionCode === 51).length, 1);
  assert.equal(latestMobileAppRelease(dir)?.id, c.id);

  const payload = mobileAppLatestPayload(c, 'https://sarayenawab.zillbill.com/api/v1/agents/mobile-app/releases/x/download?exp=1&sig=y');
  assert.equal(payload.versionName, '0.5.1');
  assert.equal(payload.versionCode, 51);
  assert.equal(payload.sizeBytes, c.sizeBytes);
  assert.equal(payload.sha256, c.sha256);
  assert.ok(payload.downloadUrl.startsWith('https://'));
  assert.equal(typeof payload.notes, 'string');
});

test('mobile release galat version/code/file/non-apk reject', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-releases-'));
  assert.equal(sanitizeMobileFileName('../../evil.apk'), 'evil.apk');
  assert.equal(sanitizeMobileFileName('setup.zip'), null);
  assert.throws(
    () => saveMobileAppRelease({ versionName: 'v0.5', versionCode: 50, fileName: 'a.apk', uploadedBy: 'A', buffer: apk, dir }),
    /INVALID_VERSION_NAME/
  );
  assert.throws(
    () => saveMobileAppRelease({ versionName: '0.5.0', versionCode: 0, fileName: 'a.apk', uploadedBy: 'A', buffer: apk, dir }),
    /INVALID_VERSION_CODE/
  );
  assert.throws(
    () => saveMobileAppRelease({ versionName: '0.5.0', versionCode: 50, fileName: 'a.apk', uploadedBy: 'A', buffer: Buffer.from('nope'), dir }),
    /NOT_AN_APK/
  );
});

test('signed download: sahi sig chalti hai, galat/expired nahi', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-releases-'));
  const rel = saveMobileAppRelease({
    versionName: '0.5.0', versionCode: 50, fileName: 'a.apk', uploadedBy: 'A', buffer: apk, dir,
  });
  const signed = signMobileDownload(rel);
  assert.ok(signed);
  assert.equal(verifyMobileDownloadSignature(rel, signed!.exp, signed!.sig), true);
  assert.equal(verifyMobileDownloadSignature(rel, signed!.exp, '0'.repeat(64)), false);
  assert.equal(verifyMobileDownloadSignature(rel, Math.floor(Date.now() / 1000) - 10, signed!.sig), false);
  assert.equal(verifyMobileDownloadSignature(rel, signed!.exp, ''), false);
});

const zFixture = {
  id: 'z-7', shiftNumber: 7, tillName: 'Counter', cashierName: 'Ali',
  openedAt: '2026-12-19T08:00:00.000Z', closedAt: '2026-12-19T22:00:00.000Z',
  grossSalesPaisa: 500000, discountsPaisa: 10000, taxPaisa: 0,
  netSalesPaisa: 490000, cashSalesPaisa: 300000, digitalSalesPaisa: 150000,
  udhaarSalesPaisa: 40000, cogsPaisa: 0, openingFloatPaisa: 50000,
  payInPaisa: 0, payOutPaisa: 20000, expectedCashPaisa: 330000,
  countedCashPaisa: 330000, variancePaisa: 0, orderCount: 12,
  cashDropPaisa: 280000, retainedFloatPaisa: 50000,
  serviceChargePaisa: 25000, journalId: 'jrn-1',
} as never;

test('Z payload server template: web builder wahi bytes, preview wahi', () => {
  const p = buildMobileZPrintPayload({ zReport: zFixture, branchName: 'Saray-e-Nawab' });
  assert.equal(p.documentType, 'Z_REPORT');
  assert.equal(p.zReportId, 'z-7');
  assert.equal(p.shiftNumber, 7);
  assert.ok(p.previewText.includes('DAILY Z-REPORT SHIFT #7'));
  assert.ok(p.previewText.includes('Saray-e-Nawab'));
  assert.ok(p.previewText.includes('SEALED'));
  assert.ok(!/Fiscal Tax/.test(p.previewText), 'tax 0 par tax line nahi');
  const bytes = Buffer.from(p.payloadBase64, 'base64');
  assert.equal(bytes.length, p.byteLength);
  assert.equal(bytes[0], 0x1b); // ESC @ init
  assert.ok(bytes.includes(Buffer.from('DAILY Z-REPORT SHIFT #7')));
  // Web builder se byte-for-byte wahi (ek template).
  const web = buildEscPosZReport({
    branchName: 'Saray-e-Nawab', shiftNumber: 7, cashierName: 'Ali', isSealed: true,
    orderCount: 12, grossSalesPaisa: 500000, discountsPaisa: 10000, taxPaisa: 0,
    serviceChargePaisa: 25000, netSalesPaisa: 490000, cashSalesPaisa: 300000,
    digitalSalesPaisa: 150000, udhaarSalesPaisa: 40000, openingFloatPaisa: 50000,
    payInPaisa: 0, payOutPaisa: 20000, cashDropPaisa: 280000, retainedFloatPaisa: 50000,
    expectedCashPaisa: 330000, countedCashPaisa: 330000, variancePaisa: 0,
  });
  assert.deepEqual(bytes, Buffer.from(web.bytes));
  assert.equal(p.previewText, web.textPreview);
});

function fakeExchange(body: unknown) {
  const req = {
    method: 'POST',
    path: '/api/v1/customers/collect-due',
    headers: {},
    body,
  } as never;
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    payload: undefined as unknown,
    setHeader(k: string, v: string) { this.headers[k] = v; },
    status(code: number) { this.statusCode = code; return this; },
    json(payload: unknown) { this.payload = payload; return this; },
    on() { return this; },
  };
  return { req, res };
}

test('collect-due idempotency: same key+payload replay (ek collect), different payload 409', async () => {
  // SQL configured nahi test mein -> in-memory durable store rasta.
  const guard = createIdempotencyMiddleware(() => 'test-tenant-collect-due');
  let collects = 0;
  const handler = (res: { json: (b: unknown) => unknown }) => {
    collects += 1;
    res.json({ ok: true, collectionReceipt: { refNo: 'UDH-TEST', collectedPaisa: 10000 } });
  };
  const body = { customerId: 'cust-fixture', amountPaisa: 10000, method: 'CASH', idempotencyKey: 'test-key-1' };

  const first = fakeExchange(body);
  await guard(first.req, first.res as never, () => handler(first.res));
  assert.equal(collects, 1);
  assert.equal(first.res.statusCode, 200);
  // save record async hai — chota sa wait.
  await new Promise((r) => setTimeout(r, 30));

  const replay = fakeExchange({ ...body });
  let replayHandlerRan = false;
  await guard(replay.req, replay.res as never, () => { replayHandlerRan = true; });
  assert.equal(replayHandlerRan, false, 'replay par handler dobara nahi chala');
  assert.equal(collects, 1, 'sirf ek collect hua');
  assert.equal(replay.res.headers['X-Idempotency-Replayed'], 'true');
  assert.deepEqual(replay.res.payload, { ok: true, collectionReceipt: { refNo: 'UDH-TEST', collectedPaisa: 10000 } });

  const mismatch = fakeExchange({ ...body, amountPaisa: 20000 });
  let mismatchHandlerRan = false;
  await guard(mismatch.req, mismatch.res as never, () => { mismatchHandlerRan = true; });
  assert.equal(mismatchHandlerRan, false);
  assert.equal(mismatch.res.statusCode, 409);
  assert.equal((mismatch.res.payload as { error: string }).error, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
  assert.equal(collects, 1);
});

test('routes wiring: auth guards, paths, compose bind-mount', () => {
  const routes = readFileSync(new URL('../server/routes/printer-core.ts', import.meta.url), 'utf8');
  assert.match(routes, /\/agents\/mobile-app\/releases/);
  assert.match(routes, /\/agents\/mobile-app\/update-check/);
  assert.match(routes, /\/mobile\/latest/);
  assert.match(routes, /Only the master admin can upload a mobile app update/);
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /app\.use\('\/api\/v1\/customers\/collect-due', idempotencyGuard\)/);
  assert.match(server, /app\.post\('\/api\/v1\/shifts\/z-print-payload'/);
  assert.match(server, /app\.use\('\/api\/v1\/shifts\/z-print-payload', tillRoles\)/);
  assert.match(server, /zPrintPayload: buildMobileZPrintPayload/);
  // update-check / mobile/latest public allowlist mein NAHI (authenticated).
  assert.doesNotMatch(server, /req\.path === '\/mobile\/latest'/);
  assert.doesNotMatch(server, /p === '\/mobile\/latest'/);
  assert.doesNotMatch(server, /req\.path === '\/agents\/mobile-app\/update-check'/);
  const compose = readFileSync(new URL('../deploy/docker-compose.vps.yml', import.meta.url), 'utf8');
  assert.match(compose, /\/opt\/restu-zillbill\/mobile-releases:\/app\/mobile-releases/);
  assert.match(compose, /MOBILE_APP_RELEASE_DIR: \/app\/mobile-releases/);
});
