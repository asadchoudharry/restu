import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  buildA4FooterHtml,
  buildA4LetterheadHtml,
  sanitizeA4PrintSettings,
} from '../src/utils/printDocument.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('A4 template settings sanitize bad values', () => {
  const s = sanitizeA4PrintSettings({
    design: 'NEON', orientation: 'SIDEWAYS', marginMm: 999, accentColor: 'red;evil',
    showLogo: false, showNtnStrn: true, headerText: 'x'.repeat(400),
  });
  assert.equal(s.design, 'MODERN');
  assert.equal(s.orientation, 'PORTRAIT');
  assert.equal(s.marginMm, 25);
  assert.equal(s.accentColor, '#047857');
  assert.equal(s.showLogo, false);
  assert.equal(s.showNtnStrn, true);
  assert.equal(s.headerText.length, 300);
});

test('A4 letterhead respects editable fields and escapes html', () => {
  const s = sanitizeA4PrintSettings({
    design: 'CLASSIC', businessName: 'Demo <Restaurant>', address: 'Main Road', phone: '0300-123',
    ntn: '1234567-8', showNtnStrn: true, headerText: 'Open daily', accentColor: '#1d4ed8',
  });
  const html = buildA4LetterheadHtml(s, 'Supplier Ledger', 'Coke Distributor');
  assert.match(html, /Demo &lt;Restaurant&gt;/);
  assert.match(html, /NTN 1234567-8/);
  assert.match(html, /Open daily/);
  assert.match(html, /Supplier Ledger/);
  assert.match(html, /#1d4ed8/);
  const hidden = buildA4LetterheadHtml(sanitizeA4PrintSettings({ ...s, showBusinessName: false, showAddressPhone: false, showNtnStrn: false }), 'Report');
  assert.doesNotMatch(hidden, /Demo/);
  assert.doesNotMatch(hidden, /Main Road/);
});

test('A4 footer uses editable footer text', () => {
  const s = sanitizeA4PrintSettings({ footerText: 'Thank you for your business.' });
  assert.match(buildA4FooterHtml(s), /Thank you for your business\./);
});

test('Print Centre edits A4 templates and new modules print A4', () => {
  const panel = read('src/components/HardwareHubView.tsx');
  assert.match(panel, /A4 Document Templates/);
  assert.match(panel, /a4TemplateDesign: a4Design/);
  assert.match(panel, /Test Print A4/);
  for (const [file, label] of [
    ['src/components/BuyerCentreView.tsx', 'Print A4 Statement'],
    ['src/components/BanquetProposalsHub.tsx', 'Print A4 Proposal'],
    ['src/components/AuditLogView.tsx', 'Print A4'],
    ['src/components/LicenseComplianceVaultHub.tsx', 'Print A4 Register'],
  ] as const) {
    const src = read(file);
    assert.match(src, /printA4TableDocument/, file);
    assert.ok(src.includes(label), `${file} missing ${label}`);
  }
  const app = read('src/App.tsx');
  assert.match(app, /setA4PrintSettings\(/);
  const server = read('server.ts');
  assert.match(server, /updated\.a4AccentColor/);
});
