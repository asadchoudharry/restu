/**
 * Local app design acceptance (requirement dated 2026-12-19): the local
 * design must match the main system — same login screen, same
 * order-booker headline, same brand tokens. Also proves the inline
 * page script parses (a quoting error once killed every GUI button)
 * and no non-English helper copy remains in the product UI.
 *
 *   npm run build && npm run test:local
 */
import assert from 'node:assert';
import { localAppHtml, localAppManifest, LOCAL_APP_ICON_SVG } from '../dist/local-app.js';

let checks = 0;
function ok(cond, label) {
  checks += 1;
  assert.ok(cond, label);
  console.log(`ok ${checks} - ${label}`);
}

const html = localAppHtml('');
const manifest = localAppManifest('');

// Headline: identical to the main Waiter workspace command bar.
ok(html.includes('<h1>ZillBill Waiter Pro'), 'headline is ZillBill Waiter Pro (asal brand)');
ok(html.includes('Order View'), 'Order View button like main header');
ok(html.includes('Edge Hub Running'), 'Edge Hub status badge in header');
ok(html.includes('Order Pad') && html.includes('Checks'), 'tabs named Order Pad / Checks like main');

// Login: same shape as main Staff Terminal login.
ok(html.includes('Production Branch Terminal'), 'login terminal label like main');
ok(html.includes('Unlock Staff Terminal'), 'login unlock button like main');
ok(html.includes('Owner &amp; Manager Workspace'), 'login right panel like main');
ok(html.includes('Rektrs ID Management Sign-In'), 'login management label like main');
ok(html.includes('Secure Tenant Workspace · Role-Based Access · Offline Order Queue'), 'login footer like main');
ok(html.includes("fetchWithTimeout('/edge/menu-snapshot'"), 'login verifies passcode against Edge Hub (no fake PIN)');
ok(!html.includes('if (token && waiterName) enterApp()'), 'saved name se auto-unlock nahi (Phase4 lane C)');
ok(html.includes('pendingPayload') && html.includes('Retry Same Order'), 'frozen retry payload (Phase4 lane C)');
ok(html.includes('paymentFingerprint'), 'payment idempotency fingerprint (Phase4 lane C)');

// Brand tokens from main index.css.
for (const token of ['#101820', '#C8F546', '#F7F8F3', '#020617', '#059669', 'Manrope', 'Plus Jakarta Sans']) {
  ok(html.includes(token), `brand token ${token} present`);
}
ok(manifest.theme_color === '#101820' && manifest.background_color === '#F7F8F3', 'manifest brand colours');
ok(LOCAL_APP_ICON_SVG.includes('data:image/png;base64,'), 'icon mein asal ZillBill logo');
ok(html.includes('data:image/png;base64,'), 'header/login mein asal ZillBill logo');
ok(html.includes("style.display = 'inline-block'"), 'install button asal mein visible hota hai');
ok(html.includes('friendlyError'), 'raw network error screen par nahi');
ok(html.includes('Sent to kitchen'), 'order status professional English, FIRED code nahi');
ok(!html.includes('Zill Bill'), 'brand spelling ZillBill har jagah');
ok(html.includes('Select a table first'), 'table ke baghair order nahi jata');

// Professional English only: no non-English helper copy in the product UI.
for (const phrase of ['karein', 'bhejein', 'ho gaya', 'nahi hai', 'Cashier PC se', 'Order Bhejein']) {
  ok(!html.toLowerCase().includes(phrase.toLowerCase()), `no Roman-Urdu copy: ${phrase}`);
}

// Inline script must parse cleanly (GUI quoting-error lesson).
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
new Function(script);
ok(true, 'inline page script parses');

// Order/payment wiring unchanged.
ok(html.includes("api('/edge/orders'"), 'order intake endpoint kept');
ok(html.includes("'/pay'"), 'pay endpoint kept');
ok(html.includes('idempotencyKey'), 'pay idempotency kept');
ok(html.includes('pendingUuid'), 'order UUID dedupe kept');

// One screen, Online/Local: dynamic badge, snapshot age and warning.
ok(html.includes('id="modeBadge"'), 'P04 mode badge present');
ok(html.includes("api('/edge/health')"), 'P04 badge polls Edge health truth');
ok(html.includes('Online · Edge Hub Running'), 'P04 Online badge text');
ok(html.includes('Local · Edge Hub Running'), 'P04 Local badge text');
ok(html.includes('pending sync'), 'P04 Local badge shows pending sync count');
ok(html.includes('menu snapshot '), 'P04 snapshot age shown on menu');
ok(html.includes('id="snapshotWarn"'), 'P04 snapshot warning element');
ok(html.includes('orders still work, but prices may have changed'), 'P04 stale snapshot warning, ordering not blocked');
ok(html.includes('24 * 60 * 60'), 'P04 stale threshold 24 hours');

console.log(`local-app-test: ${checks} checks PASS`);
