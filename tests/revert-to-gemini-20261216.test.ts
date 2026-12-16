import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import QRCode from 'qrcode';
import { mergeZbControlPlaneRecords } from '../server/services/zillbill-control-plane-repo.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

// Owner order 2026-12-16: back to Gemini rc2 (ec783a0) keeping ONLY admin
// login correction, DNS/subdomain correction, and Real QR.

test('admin login: partial normalized tables never shadow legacy master credential', () => {
  const merged = mergeZbControlPlaneRecords(
    {
      users: [
        { email: 'asadchoudhary@rektrs.com', password_hash: '', master_admin: false } as never,
      ],
      bundles: [{} as never],
    },
    {
      users: [
        {
          email: 'asadchoudhary@rektrs.com',
          password_hash: 'scrypt$legacy-hash',
          master_admin: true,
        } as never,
      ],
      bundles: [
        {
          tenant: { slug: 'demo-restaurant' },
          account: { email: 'accounts@rektrs.com' },
        } as never,
      ],
    }
  );
  assert.equal(merged.users.length, 1);
  assert.equal((merged.users[0] as { password_hash: string }).password_hash, 'scrypt$legacy-hash');
  assert.equal((merged.users[0] as { master_admin: boolean }).master_admin, true);
  assert.equal(merged.bundles.length, 1, 'empty {} bundle ignored, legacy bundle kept');
});

test('admin login: hydration backfill + fail-closed 503 + 2FA resubmission kept', () => {
  const gw = read('server/routes/zillbill-gateway.ts');
  assert.match(gw, /Backfill normalized tables from the merged legacy\+normalized state/);
  assert.match(gw, /CONTROL_PLANE_UNAVAILABLE/);
  assert.match(gw, /degradedProductionStore/);
  const page = read('src/zb-site/pages/auth/NativeAuthPage.tsx');
  assert.match(page, /loginWithEmail\(pending2FA\.email, password, totpCode\.trim\(\)\)/);
  assert.doesNotMatch(page, /security-push\/2fa\/verify/);
});

test('DNS/subdomain: TLS ask via docker bridge + app href stays on apex', () => {
  const gw = read('server/routes/zillbill-gateway.ts');
  assert.match(gw, /Docker bridge gateway/);
  assert.match(gw, /x-forwarded-for/);
  const host = read('src/zb-site/lib/host.ts');
  assert.doesNotMatch(host, /https:\/\/app\.zillbill\.com/);
  assert.match(host, /https:\/\/zillbill\.com\$\{normalized\}/);
});

test('real QR encoding produces an image; no hash-matrix QR remains', async () => {
  const url = 'https://demo-restaurant.zillbill.com/pos';
  const dataUrl = await QRCode.toDataURL(url, { width: 224, margin: 2, errorCorrectionLevel: 'M' });
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(dataUrl.length > 1000);
  const card = read('src/zb-site/components/dashboard/SetupQrAndChecklistCard.tsx');
  assert.match(card, /QRCode\.toDataURL/);
  assert.doesNotMatch(card, /SimpleQrSvg/);
  const sandbox = read('src/zb-site/components/PosKdsSandbox.tsx');
  assert.match(sandbox, /QRCode\.toDataURL/);
  const canvas = read('src/components/QrCodeCanvas.tsx');
  assert.doesNotMatch(canvas, /REKTRS-POS/, 'empty QR value must not encode a fake payload');
});

test('reverted production-review surfaces are gone', () => {
  const gw = read('server/routes/zillbill-gateway.ts');
  assert.doesNotMatch(gw, /demo\/credentials|demo\/reset|slug-availability|DEMO_RESET/);
  assert.equal(fs.existsSync(path.join(root, 'server/services/demo-tenant.ts')), false);
  assert.equal(fs.existsSync(path.join(root, 'src/components/GeminiApiSetupPanel.tsx')), false);
  const app = read('src/App.tsx');
  assert.doesNotMatch(app, /ERP: Warehouse & Stock|ERP: HR & Payroll/);
});
