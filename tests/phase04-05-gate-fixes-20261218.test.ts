import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('gate: Phase 03 agent allowlist present in BOTH default-deny lists', () => {
  const s = read('server.ts');
  assert.equal((s.match(/=== '\/agents\/enroll'/g) || []).length, 2);
  assert.equal((s.match(/startsWith\('\/agents\/jobs\/'\)/g) || []).length, 2);
  // Phase 04/05 endpoints are NOT public-allowlisted
  assert.ok(!s.includes("p.startsWith('/print/')"));
  assert.ok(!s.includes("p.startsWith('/reports/')"));
});

test('gate: designer bundle reaches thermal branding via App wiring', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('printDesigner: ctx.businessProfile?.printDesigner'));
  const hw = read('src/lib/hardware-hub.ts');
  assert.ok(hw.includes('printDesigner?: string;'));
  assert.ok(hw.includes('renderCanonicalDocument'));
});

test('gate: WhatsApp bill uses canonical designer renderer with legacy fallback', () => {
  const till = read('src/components/TillWorkspace.tsx');
  assert.ok(till.includes('renderCanonicalDocument'));
  assert.ok(till.includes("summary: designerSummary || lines.join('\\n')"));
});

test('gate: QR blocks read real business-profile field names', () => {
  for (const f of ['src/lib/hardware-hub.ts', 'src/components/PrintDesignerStudio.tsx']) {
    const s = read(f);
    assert.ok(s.includes('bp.menuUrl'), f);
    assert.ok(s.includes('bp.wifiQrText'), f);
    assert.ok(s.includes('bp.paymentQrText'), f);
    assert.ok(!s.includes('bp.digitalMenuUrl'), f);
    assert.ok(!s.includes('bp.guestWifiSsid'), f);
  }
});

test('gate: salary reports owner/HR only in engine + routes guarded', () => {
  const eng = read('server/services/report-centre-engine.ts');
  assert.ok(eng.includes("const OWNER_HR_ROLES = new Set(['OWNER', 'HR', 'PLATFORM_ADMIN'])"));
  assert.ok(eng.includes('SALARY_DATA_OWNER_HR_ONLY'));
  const routes = read('server/routes/report-centre.ts');
  assert.ok(routes.includes('REPORT_CENTRE_ROLES'));
  const proutes = read('server/routes/print-designer.ts');
  assert.ok(proutes.includes('EDIT_ROLES'));
  assert.ok(proutes.includes('READ_ROLES'));
});
