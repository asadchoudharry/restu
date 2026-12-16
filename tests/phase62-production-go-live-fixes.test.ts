import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getActiveTenantHeader, setActiveTenantHeader } from '../src/lib/firebase.ts';

test('Phase 62 (AUD-FE-001): firebase.ts starts with empty active tenant header (no stale rektrs-flagship 403s)', () => {
  setActiveTenantHeader('');
  assert.equal(getActiveTenantHeader(), '');
  const src = fs.readFileSync('src/lib/firebase.ts', 'utf8');
  assert.match(src, /let memoryTenantId: string = '';/);
  assert.match(src, /if \(memoryTenantId && !headers\.has\('X-Rektrs-Tenant'\)\)/);
});

test('Phase 62 (AUD-DR-001): onboarding persists both normalized user and tenant bundle O(1) records', () => {
  const gw = fs.readFileSync('server/routes/zillbill-gateway.ts', 'utf8');
  assert.match(gw, /persistControlState\(\{ userEmail: session\.email, tenantSlug: slug \}\)/);
});

test('Phase 62 (SEC-003): server.ts uses Express trusted-proxy req.ip instead of raw x-forwarded-for', () => {
  const srv = fs.readFileSync('server.ts', 'utf8');
  assert.doesNotMatch(srv, /req\.headers\['x-forwarded-for'\]/);
});

test('Phase 62 (AUD-RT-002): useRealtimeSync triggers authoritative catch-up on every reconnect regardless of replica seq', () => {
  const rt = fs.readFileSync('src/lib/useRealtimeSync.ts', 'utf8');
  assert.match(rt, /if \(hasConnectedOnceRef\.current\) \{/);
  assert.doesNotMatch(rt, /if \(hasConnectedOnceRef\.current && serverSeq > lastSeqRef\.current\)/);
});

test('Phase 62 (AUD-ERP-001..006 & AUD-POS-001..003 & AUD-UX-002..005 & AUD-SA-002): UI/UX & ERP fixes verified in source', () => {
  const adminErp = fs.readFileSync('src/components/AdminOperqonAndEnterprise.tsx', 'utf8');
  assert.match(adminErp, /if \(mode === 'DATA_IMPORT'\)/);

  const appTsx = fs.readFileSync('src/App.tsx', 'utf8');
  assert.match(appTsx, /Admin &amp; ERP/);
  assert.match(appTsx, /\{canUsePlatform && \(\s*<SidebarBtn\s+active=\{adminRoute === 'CONSOLIDATED_PNL'\}/);

  const till = fs.readFileSync('src/components/TillWorkspace.tsx', 'utf8');
  assert.match(till, /500000:\s*0,\s*100000:\s*0/);
  assert.doesNotMatch(till, /Shukriya! Powered by Rektrs/);

  const floor = fs.readFileSync('src/components/FloorAndWaitlistView.tsx', 'utf8');
  assert.match(floor, /hasValidPctLayout/);

  const router = fs.readFileSync('src/zb-site/pages/tenant/TenantHostRouter.tsx', 'utf8');
  assert.match(router, /PoleDisplayView/);

  const kds = fs.readFileSync('src/components/KdsWorkspace.tsx', 'utf8');
  assert.match(kds, /grid-cols-1 md:grid-cols-2 lg:grid-cols-3/);

  const fm = fs.readFileSync('src/components/FeatureModulesHub.tsx', 'utf8');
  assert.match(fm, /bg-\[#101820\] p-4/);
  assert.match(fm, /text-\[#C8F546\]/);

  const meta = fs.readFileSync('src/zb-site/components/RouteMetaManager.tsx', 'utf8');
  assert.match(meta, /cleanPath === '\/status'/);

  const adminLayout = fs.readFileSync('src/zb-site/pages/admin/AdminLayout.tsx', 'utf8');
  assert.match(adminLayout, /navigate\('\/admin\/login', \{ replace: true \}\)/);

  const resetPage = fs.readFileSync('src/zb-site/pages/auth/ResetPasswordPage.tsx', 'utf8');
  assert.match(resetPage, /<main /);
});
