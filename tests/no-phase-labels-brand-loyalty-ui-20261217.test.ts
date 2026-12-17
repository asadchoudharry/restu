import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Owner order 2026-12-16: development "Phase NN" labels must never show
// in the product UI (Brand, Loyalty & Guest showed "Phase 36"), and the
// Brand Loyalty panels use the light brand UI like the rest of Admin.
// Legitimate uses stay: ZATCA Phase 1/2 (fiscal standard) and DHA Phase
// (area names). Code comments are not UI and are ignored.

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...tsxFiles(path));
    else if (name.endsWith('.tsx')) out.push(path);
  }
  return out;
}

test('no development Phase labels in product UI', () => {
  const srcDir = new URL('../src', import.meta.url).pathname;
  const offenders: string[] = [];
  for (const file of tsxFiles(srcDir)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('{/*') || trimmed.startsWith('*')) return;
      if (/zatca|dha/i.test(line)) return;
      if (/\bPhase\s*(1[0-9]|2[0-9]|3[0-9]|4[0-9]|5[0-9]|6[0-9])\b/.test(line)) {
        offenders.push(`${file.split('/src/')[1]}:${i + 1}: ${trimmed}`);
      }
    });
  }
  assert.deepEqual(offenders, []);
});

test('Brand Loyalty churn panel uses light brand UI, no dark panels', () => {
  const src = readFileSync(
    new URL('../src/components/CrmChurnLoyaltyHub.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(!src.includes('bg-slate-900/70'), 'no dark slate panels');
  assert.ok(!src.includes('bg-slate-950'), 'no near-black panels/inputs');
  assert.ok(src.includes('Guest Retention & Loyalty'), 'professional eyebrow');
  const sop = readFileSync(
    new URL('../src/components/StaffTrainingSopHub.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(!sop.includes('bg-slate-900/70'), 'SOP: no dark slate panels');
  assert.ok(!sop.includes('bg-slate-950'), 'SOP: no near-black panels/inputs');
  assert.ok(sop.includes('Staff Certifications & Daily SOP Checklists'), 'SOP professional heading');
});
