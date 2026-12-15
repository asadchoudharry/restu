import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();

test('Phase 9 Gate: CI workflow fails closed on lint, test, backup drill, capacity proof, npm audit, Gitleaks, and Trivy fs + image scans', () => {
  const ciYaml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf-8');
  assert.match(ciYaml, /"feat\/\*\*"/);
  assert.match(ciYaml, /npm run lint/);
  assert.match(ciYaml, /npm test/);
  assert.match(ciYaml, /npm run drill:backup/);
  assert.match(ciYaml, /npm run bench:capacity/);
  assert.match(ciYaml, /npm run build/);
  assert.match(ciYaml, /npm audit --omit=dev --audit-level=high/);
  assert.match(ciYaml, /gitleaks\/gitleaks-action@v2/);
  assert.match(ciYaml, /scan-type:\s*'fs'/);
  assert.match(ciYaml, /scan-type:\s*'image'/);
  assert.match(ciYaml, /exit-code:\s*'1'/);
  assert.doesNotMatch(ciYaml, /continue-on-error:\s*true/);
});

test('Phase 9 Gate: package.json pins patched unzipper >= 0.12.5 override and exposes drill:backup script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
  assert.equal(pkg.overrides?.unzipper, '>=0.12.5');
  assert.equal(pkg.scripts?.['drill:backup'], 'tsx scripts/backup-restore-drill.ts');
});

test('Phase 9 Gate: Repeatable HMAC-signed Tenant Backup/Restore Drill executes cleanly and passes all 7 integrity checks', () => {
  const out = execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/backup-restore-drill.ts'], {
    cwd: ROOT,
    encoding: 'utf-8',
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.status, 'PASS');
  assert.equal(parsed.checks.hmacEnvelopeSigned, true);
  assert.equal(parsed.checks.staffPinsStripped, true);
  assert.equal(parsed.checks.owningTenantVerifyPass, true);
  assert.equal(parsed.checks.crossTenantRestoreBlocked, true);
  assert.equal(parsed.checks.payloadTamperBlocked, true);
  assert.equal(parsed.checks.forgedHmacBlocked, true);
  assert.equal(parsed.checks.roundTripFinancialIntegrity, true);
});

test('Phase 9 Gate: Admin-guarded /api/v1/observability/metrics and PRODUCTION_CERTIFICATION_RUNBOOK.md are wired', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf-8');
  assert.match(
    serverSrc,
    /app\.get\('\/api\/v1\/observability\/metrics',\s*requireRoles\('OWNER',\s*'PLATFORM_ADMIN'\)/,
  );
  assert.match(serverSrc, /getDurableStoreMetrics\(\)/);
  assert.match(serverSrc, /getControlPlaneWriteTelemetry\(\)/);

  const runbook = fs.readFileSync(path.join(ROOT, 'docs/PRODUCTION_CERTIFICATION_RUNBOOK.md'), 'utf-8');
  assert.match(runbook, /Trivy/);
  assert.match(runbook, /NOT RUN/);
  assert.match(runbook, /\/api\/v1\/observability\/metrics/);
});
