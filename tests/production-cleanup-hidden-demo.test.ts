import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p:string)=>fs.readFileSync(p,'utf8');
test('no public demo credentials or switcher patti',()=>{
  assert.equal(read('src/zb-site/pages/auth/NativeAuthPage.tsx').includes('Demo@1234'),false);
  assert.equal(read('src/zb-site/pages/auth/NativeAuthPage.tsx').includes('Admin@1234'),false);
  assert.match(read('src/zb-site/components/ui/PreviewModeBar.tsx'),/return null/);
  assert.equal(read('src/components/AuthLockScreen.tsx').includes('Try Training Sandbox'),false);
  assert.equal(read('src/components/AuthLockScreen.tsx').includes('Sandbox Training PINs'),false);
});
test('hidden demo master only and asad master roles',()=>{
  assert.match(read('server/routes/onboarding.ts'),/hidden-demo\/install', requireRoles\('PLATFORM_ADMIN'\)/);
  assert.match(read('src/middleware/auth.ts'),/asadchoudhary@rektrs\.com/);
  assert.match(read('server/routes/zillbill-gateway.ts'),/team_asad_master/);
  assert.match(read('src/zb-site/App.tsx'),/\/admin\/hidden-demo/);
});
