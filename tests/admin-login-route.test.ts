import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

test('/admin/login route exists in both host routers as Super Admin login', () => {
  const app = read('src/zb-site/App.tsx');
  const matches = app.match(/path="\/admin\/login" element=\{<NativeAuthPage mode="login" adminLogin \/>\}/g) || [];
  assert.equal(matches.length, 2, 'app-host and unified routers both expose /admin/login');
  const authPage = read('src/zb-site/pages/auth/NativeAuthPage.tsx');
  assert.match(authPage, /adminLogin \? 'Super Admin Login'/);
  assert.match(authPage, /adminLogin \? '\/admin'/, 'admin login returns to /admin after auth');
});

test('service worker never serves stale shell for auth/admin navigations', () => {
  const vite = read('vite.config.ts');
  assert.match(vite, /navigateFallbackDenylist:.*\\\/admin/);
  assert.match(vite, /navigateFallbackDenylist:.*\\\/login/);
  const main = read('src/main.tsx');
  assert.match(main, /controllerchange/, 'new SW takeover reloads stale shell once');
});
