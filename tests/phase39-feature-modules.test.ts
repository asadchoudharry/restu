import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import {
  applyPricingPlanPreset,
  buildFeatureModulesOverview,
  getTenantFeatureModulesState,
  isFeatureEffectivelyEnabled,
  toggleFeatureSwitch,
  toggleModuleSwitch,
  updateModulePricingConfig,
} from '../server/services/feature-modules-engine.ts';

function signZillBillCookie(payload: Record<string, unknown>, secret: string): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `zillbill_session=${b64}.${sig}`;
}

test('Phase 39 Unit: 8 Modules & 25 Features Registry, Safe ON/OFF Isolation, Core Protection & Plan Presets', () => {
  const state = getTenantFeatureModulesState(`test-phase39-${Date.now()}`);
  const ov0 = buildFeatureModulesOverview(state);

  assert.equal(ov0.modules.length, 10); // + MULTI_BRANCH & FRANCHISE_HQ
  assert.ok(ov0.billingSummary.totalFeaturesCount >= 25);
  assert.equal(ov0.billingSummary.enabledFeaturesCount, ov0.billingSummary.totalFeaturesCount);

  // 1. Turning a single feature OFF isolates only that feature
  const fOff = toggleFeatureSwitch(state, 'CRM_CHURN', false, 'Not needed for this branch');
  assert.equal(fOff.ok, true);
  assert.equal(isFeatureEffectivelyEnabled(state, 'CRM_CHURN'), false);
  assert.equal(isFeatureEffectivelyEnabled(state, 'KITCHEN_SLA'), true);

  // 2. Core protected BRANDING cannot be turned OFF
  const coreAttempt = toggleFeatureSwitch(state, 'BRANDING', false);
  assert.equal(coreAttempt.ok, false);
  assert.equal(isFeatureEffectivelyEnabled(state, 'BRANDING'), true);

  // 3. Turning an entire module OFF disables all child features without touching others
  const modOff = toggleModuleSwitch(state, 'EVENTS_CATERING_SUITE', false);
  assert.equal(modOff.ok, true);
  assert.equal(isFeatureEffectivelyEnabled(state, 'EVENTS'), false);
  assert.equal(isFeatureEffectivelyEnabled(state, 'CATERING_COMMISSARY'), false);
  assert.equal(isFeatureEffectivelyEnabled(state, 'WASTE_SUSTAINABILITY'), true);

  // 4. Applying STARTER plan disables paid higher-tier modules while keeping STARTER core active
  const starter = applyPricingPlanPreset(state, 'STARTER', false);
  assert.equal(starter.ok, true);
  assert.equal(isFeatureEffectivelyEnabled(state, 'BRANDING'), true);
  assert.equal(isFeatureEffectivelyEnabled(state, 'TREASURY_RECON'), false);
  assert.equal(isFeatureEffectivelyEnabled(state, 'CRM_CHURN'), false);

  // 5. Update module pricing config
  const pr = updateModulePricingConfig(state, 'EVENTS_CATERING_SUITE', {
    includedFromPlan: 'PRO',
    addonPricePkr: 6_500,
  });
  assert.equal(pr.ok, true);
  if (pr.ok) {
    assert.equal(pr.module.includedFromPlan, 'PRO');
    assert.equal(pr.module.addonPricePkr, 6_500);
  }
});

test('Phase 39 Live HTTP E2E: Runtime Feature Kill-Switch 403 Isolation Without Breaking Other Modules', async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  const secret = 'phase39-live-e2e-signing-secret-32chars!!';
  const base = `http://127.0.0.1:${port}`;

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      SESSION_SIGNING_SECRET: secret,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`${base}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, 'Server must boot cleanly for Phase 39 E2E');

    // 0. Fail-closed auth check
    const unauth = await fetch(`${base}/api/v1/feature-modules/overview`);
    assert.equal(unauth.status, 401);

    const cookie = signZillBillCookie(
      {
        uid: 'owner-phase39',
        email: 'owner@zillbill.pk',
        name: 'Branch Owner',
        role: 'OWNER',
        tenantId: 'rektrs-flagship',
        iat: Date.now(),
        exp: Date.now() + 3600_000,
      },
      secret
    );
    const headers = {
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: base,
    };

    // 1. GET /overview
    const ovRes = await fetch(`${base}/api/v1/feature-modules/overview`, { headers });
    assert.equal(ovRes.status, 200);
    const ovJson = (await ovRes.json()) as {
      ok: boolean;
      modules: unknown[];
      billingSummary: { totalFeaturesCount: number };
    };
    assert.equal(ovJson.ok, true);
    assert.equal(ovJson.modules.length, 10);
    assert.ok(ovJson.billingSummary.totalFeaturesCount >= 25);

    // 2. Turn OFF WASTE_SUSTAINABILITY -> /api/v1/waste-sustainability/overview returns 403 FEATURE_MODULE_DISABLED
    //    while /api/v1/kitchen-sla/overview stays 200 OK (zero collateral breakage!)
    const offRes = await fetch(
      `${base}/api/v1/feature-modules/features/WASTE_SUSTAINABILITY/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: false, reason: 'E2E isolation test' }),
      }
    );
    assert.equal(offRes.status, 200);

    const blockedWaste = await fetch(`${base}/api/v1/waste-sustainability/overview`, { headers });
    assert.equal(blockedWaste.status, 403);
    const blockedJson = (await blockedWaste.json()) as { code: string };
    assert.equal(blockedJson.code, 'FEATURE_MODULE_DISABLED');

    const healthyKitchen = await fetch(`${base}/api/v1/kitchen-sla/overview`, { headers });
    assert.equal(healthyKitchen.status, 200);

    // 3. Turn WASTE_SUSTAINABILITY back ON -> immediately returns 200 OK again!
    const onRes = await fetch(
      `${base}/api/v1/feature-modules/features/WASTE_SUSTAINABILITY/toggle`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: true, reason: 'Re-enabled' }),
      }
    );
    assert.equal(onRes.status, 200);

    const restoredWaste = await fetch(`${base}/api/v1/waste-sustainability/overview`, { headers });
    assert.equal(restoredWaste.status, 200);

    // 4. Apply STARTER plan preset -> CRM_CHURN returns 403, then ENTERPRISE restores 200 OK
    const starterRes = await fetch(`${base}/api/v1/feature-modules/plan/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ plan: 'STARTER' }),
    });
    assert.equal(starterRes.status, 200);

    const blockedCrm = await fetch(`${base}/api/v1/crm-churn/overview`, { headers });
    assert.equal(blockedCrm.status, 403);

    const entRes = await fetch(`${base}/api/v1/feature-modules/plan/apply`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ plan: 'ENTERPRISE', includeAddOns: true }),
    });
    assert.equal(entRes.status, 200);

    const restoredCrm = await fetch(`${base}/api/v1/crm-churn/overview`, { headers });
    assert.equal(restoredCrm.status, 200);
  } finally {
    child.kill('SIGTERM');
  }
});
