import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('Modules is its own super admin section, separate from pricing',()=>{
  const app=read('src/zb-site/App.tsx');
  assert.match(app,/\/admin\/modules/);
  assert.match(app,/AdminModulesPage/);
  const plans=read('src/zb-site/pages/admin/AdminPlansPage.tsx');
  assert.doesNotMatch(plans,/FeatureModulesHub/);
  assert.match(plans,/\/admin\/modules/);
  const layout=read('src/zb-site/pages/admin/AdminLayout.tsx');
  assert.match(layout,/Modules & Switches/);
});
test('Super admin has a clear separate login link',()=>{
  const app=read('src/zb-site/App.tsx');
  assert.match(app,/\/admin\/login/);
  const auth=read('src/zb-site/pages/auth/NativeAuthPage.tsx');
  assert.match(auth,/Super Admin Login/);
  assert.match(auth,/adminLogin \? '\/admin'/);
});
test('Index and service worker are never cached stale',()=>{
  const server=read('server.ts');
  assert.match(server,/no-store, no-cache, must-revalidate/);
  assert.match(server,/immutable/);
});
