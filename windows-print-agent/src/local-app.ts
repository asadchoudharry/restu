/**
 * ZillBill Local App — the light LAN web app served by the Cashier PC
 * agent itself (http://<cashier-pc-ip>:18181/app).
 *
 * Requirement (2026-12-18): the system installs locally, opens from the
 * local link, and data syncs to the live system automatically. Waiter
 * mobiles open the same LAN link (QR scan / home-screen shortcut);
 * orders reach the Edge Hub with or without internet.
 *
 * Design requirement (2026-12-19): the local design must match the main system
 * design — the same login screen, the same order-booker headline
 * ("ZillBill Waiter Pro" command bar), the same colours, cards and
 * buttons as the live Waiter / Auth screens. Design tokens below are
 * copied from the main app: midnight ink #101820, electric lime
 * #C8F546, soft ivory #F7F8F3, slate-950 command bar, emerald-600
 * primary actions, Manrope / Plus Jakarta Sans type.
 *
 * Scope is deliberately limited: this is not a copy of the full cloud web app.
 * It is the offline essentials — waiter order pad, Held/Open checks,
 * cash/manual payment — menu/tables from the Edge Hub snapshot,
 * orders in the same SQLite + KOT + sync outbox, cloud sync on its
 * own when internet returns.
 *
 * Auth: the QR/shortcut link carries the Edge device token (?t=...),
 * kept in localStorage. On the Cashier PC itself (127.0.0.1) the
 * server injects the token. The passcode/token is the credential and
 * is verified against the Edge Hub on every unlock; the staff name
 * is attribution only (it labels orders, it authenticates nobody)
 * and the screen copy says so. A saved name never auto-unlocks the
 * terminal, and an idle terminal locks itself again.
 *
 * PWA note: manifest + icon give Chrome an "Add to Home screen"
 * shortcut. LAN http is not a secure context, so waiter mobiles load
 * the page from the Cashier PC each time — which works on restaurant
 * Wi-Fi without internet. Localhost caches the shell.
 */

export function localAppManifest(token: string): Record<string, unknown> {
  const start = token ? `/app?t=${encodeURIComponent(token)}` : '/app';
  return {
    id: '/app',
    name: 'ZillBill Waiter Pro — Local (Cashier PC)',
    short_name: 'ZillBill Local',
    description: 'Offline waiter orders and Held/Open payment on the restaurant LAN. Syncs to the live system when internet returns.',
    start_url: start,
    scope: '/app',
    display: 'standalone',
    orientation: 'any',
    theme_color: '#101820',
    background_color: '#F7F8F3',
    icons: [
      { src: '/app/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  };
}

export const ZILLBILL_LOGO_PNG = 'data:image/png;base64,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';
export const LOCAL_APP_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#101820"/><image href="${ZILLBILL_LOGO_PNG}" x="36" y="176" width="440" height="160" preserveAspectRatio="xMidYMid meet"/></svg>`;

export const LOCAL_APP_SW_JS = `// ZillBill Local shell cache (localhost secure context only; LAN http
// mobiles load the page from the Cashier PC each time — no internet
// needed either way). API calls are never cached.
const CACHE = 'zillbill-local-shell-v2';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/app', '/app/icon.svg'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/edge/')) return; // live LAN API, never cache
  if (e.request.mode === 'navigate' && url.pathname.startsWith('/app')) {
    e.respondWith(fetch(e.request).catch(() => caches.match('/app', { ignoreSearch: true })));
  }
});
`;

/** The local app page. `injectedToken` only for loopback requests. */
export function localAppHtml(injectedToken: string): string {
  const tokenJson = JSON.stringify(injectedToken || '');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ZillBill Waiter Pro — Local</title>
<link rel="manifest" href="/app/manifest.webmanifest" id="manifestLink">
<link rel="icon" href="/app/icon.svg">
<meta name="theme-color" content="#101820">
<style>
:root{
  --ink:#101820;--lime:#C8F546;--ivory:#F7F8F3;--slate:#64748B;--slate-dark:#475569;
  --line:#e2e8f0;--emerald:#059669;--emerald-dark:#047857;
  --font-display:'Manrope','Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
  --font-sans:'Plus Jakarta Sans','Manrope',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
}
*{box-sizing:border-box}
body{margin:0;font-family:var(--font-sans);background:#F1F5F9;color:#0f172a;-webkit-font-smoothing:antialiased}
h1,h2,h3{font-family:var(--font-display);letter-spacing:-.025em}
button{font-family:inherit;cursor:pointer}
button:disabled{opacity:.55;cursor:wait}
input,select{width:100%;font-family:inherit;background:#fff;color:#0f172a}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}

/* ---- Command bar: same as main ZillBill Waiter Pro header ---- */
header{background:#020617;border-bottom:1px solid #1e293b;color:#fff;padding:10px 16px;
  display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;
  box-shadow:0 4px 14px rgba(2,6,23,.25);position:sticky;top:0;z-index:20}
.brand{display:flex;align-items:center;gap:12px;min-width:0}
.brand-icon{height:40px;width:40px;border-radius:12px;flex-shrink:0;display:flex;align-items:center;justify-content:center;
  background:linear-gradient(135deg,#10b981,#047857);box-shadow:0 4px 10px rgba(0,0,0,.3),inset 0 0 0 1px rgba(52,211,153,.35)}
.brand h1{font-size:16px;font-weight:800;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.branch-badge{display:inline-block;border-radius:6px;background:#1e293b;padding:2px 8px;font-size:10px;font-weight:700;color:#cbd5e1;vertical-align:2px;margin-left:8px}
.brand .sub{font-size:11px;color:#94a3b8;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand .sub .table-name{color:#6ee7b7;font-weight:600}
.head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.edge-badge{display:inline-flex;align-items:center;gap:6px;border-radius:12px;padding:8px 12px;font-size:12px;font-weight:800;
  background:rgba(16,185,129,.15);color:#6ee7b7;border:1px solid rgba(16,185,129,.4)}
.edge-badge .dot{height:8px;width:8px;border-radius:50%;background:#34d399}
.edge-badge.local{background:rgba(245,158,11,.15);color:#fcd34d;border-color:rgba(245,158,11,.45)}
.edge-badge.local .dot{background:#f59e0b}
.edge-badge.down{background:rgba(239,68,68,.15);color:#fca5a5;border-color:rgba(239,68,68,.45)}
.edge-badge.down .dot{background:#ef4444}
.snap-warn{display:none;margin-top:12px;padding:10px 14px;background:#fffbeb;border:1px solid #fde68a;border-radius:12px;
  font-size:13px;font-weight:600;color:#92400e;line-height:1.55}
.order-view{display:inline-flex;align-items:center;gap:6px;min-height:38px;border:0;border-radius:12px;padding:6px 14px;
  font-size:12px;font-weight:800;background:#1e293b;color:#e2e8f0;border:1px solid #334155}
.order-view.has{background:#10b981;color:#020617}
.order-view .count{border-radius:6px;padding:2px 6px;font-size:10px;font-family:ui-monospace,Menlo,monospace;background:#334155;color:#cbd5e1}
.order-view.has .count{background:#020617;color:#6ee7b7}
.lock-btn{min-height:38px;border-radius:12px;padding:6px 12px;font-size:12px;font-weight:700;
  background:transparent;color:#94a3b8;border:1px solid #334155}

/* ---- Login: same shape as main Staff Terminal login ---- */
#loginScreen{min-height:100vh;background:#F8FAFC;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px}
.login-card{width:100%;max-width:896px;background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden;
  display:grid;grid-template-columns:1fr}
@media(min-width:768px){.login-card{grid-template-columns:1fr 1fr}}
.login-left{padding:32px;border-bottom:1px solid var(--line)}
@media(min-width:768px){.login-left{border-bottom:0;border-right:1px solid var(--line)}}
.login-right{padding:32px;background:rgba(248,250,252,.7);display:flex;flex-direction:column;justify-content:space-between;gap:24px}
.terminal-label{font-size:12px;font-weight:500;color:var(--slate);margin:0}
.branch-title{font-size:20px;font-weight:700;color:#0f172a;margin:2px 0 0}
.login-left .hint{font-size:14px;color:var(--slate-dark);margin:16px 0}
.field-label{display:block;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--slate);margin:14px 0 6px}
.field{height:44px;padding:0 14px;border:1px solid var(--line);border-radius:8px;font-size:15px}
.field:focus{outline:none;border-color:#0f172a}
.unlock-btn{margin-top:18px;width:100%;height:44px;border:0;border-radius:8px;background:var(--emerald);color:#fff;
  font-size:14px;font-weight:600}
.unlock-btn:hover{background:var(--emerald-dark)}
.login-error{display:none;margin-top:14px;padding:8px 12px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;
  font-size:12px;font-weight:500;color:#b91c1c}
.connected-note{display:flex;align-items:center;gap:8px;margin-top:14px;padding:8px 12px;background:#ecfdf5;
  border:1px solid #a7f3d0;border-radius:8px;font-size:12px;font-weight:600;color:#065f46}
.login-foot{margin-top:24px;padding-top:16px;border-top:1px solid #f1f5f9;font-size:12px;color:var(--slate);line-height:1.6}
.mgmt-label{display:flex;align-items:center;gap:8px;color:#047857;font-weight:600;font-size:14px;margin-bottom:12px}
.login-right h2{font-size:24px;font-weight:700;color:#0f172a;margin:0 0 8px}
.login-right p{font-size:14px;color:var(--slate-dark);line-height:1.65;margin:0}
.login-right .foot{padding-top:16px;border-top:1px solid var(--line);font-size:12px;color:var(--slate)}

/* ---- App body: same cards/tabs as main Waiter workspace ---- */
main{max-width:1152px;margin:0 auto;padding:12px 12px 110px;display:grid;gap:14px}
@media(min-width:640px){main{padding:20px 20px 110px}}
.card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:14px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
@media(min-width:640px){.kpis{gap:12px}}
.kpi{border-radius:16px;background:#fff;border:1px solid var(--line);padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:6px}
.kpi .k-label{font-size:11px;font-weight:700;color:var(--slate)}
.kpi .k-value{font-size:16px;font-weight:900;color:#1e293b;font-family:ui-monospace,Menlo,monospace}
.kpi.emerald{background:#ecfdf5;border-color:#a7f3d0}.kpi.emerald .k-label{color:#065f46}.kpi.emerald .k-value{color:#064e3b}
.kpi.amber{background:#fffbeb;border-color:#fde68a}.kpi.amber .k-label{color:#92400e}.kpi.amber .k-value{color:#78350f}
.kpi.sky{background:#f0f9ff;border-color:#bae6fd}.kpi.sky .k-label{color:#075985}.kpi.sky .k-value{color:#0c4a6e}
.tabs{display:flex;align-items:center;gap:4px;border-radius:12px;background:#0f172a;padding:4px;border:1px solid #1e293b}
.tabs button{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;border:0;border-radius:8px;
  padding:10px 12px;font-size:12px;font-weight:700;background:transparent;color:#cbd5e1}
.tabs button.on{background:#fff;color:#020617;box-shadow:0 1px 3px rgba(0,0,0,.25)}
.tabs .count{border-radius:6px;padding:2px 6px;font-size:10px;font-family:ui-monospace,Menlo,monospace;background:#1e293b;color:#6ee7b7}
.tabs button.on .count{background:var(--emerald);color:#fff}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.grow{flex:1;min-width:140px}
.meta{color:var(--slate);font-size:13px;line-height:1.6}
.search{height:42px;padding:0 14px;border:1px solid #cbd5e1;border-radius:12px;font-size:14px;background:#f8fafc}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.chip{min-height:38px;border-radius:12px;padding:0 16px;font-size:12px;font-weight:700;border:1px solid #cbd5e1;background:#fff;color:#334155}
.chip.on{background:#020617;color:#fff;border-color:#020617}
.menu{display:grid;grid-template-columns:repeat(auto-fill,minmax(158px,1fr));gap:10px;margin-top:12px}
.item{border:1px solid var(--line);border-radius:16px;padding:12px;background:#fff;text-align:left}
.item.in-cart{border-color:#6ee7b7;background:#ecfdf5}
.item .name{font-weight:700;font-size:14px;color:#0f172a;line-height:1.35}
.item .urdu{color:var(--slate);font-size:13px;margin-top:2px}
.item .cat{color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;margin-top:6px}
.item .price{color:var(--emerald-dark);font-weight:800;margin-top:4px;font-family:ui-monospace,Menlo,monospace}
.qty{display:flex;align-items:center;gap:10px;margin-top:10px}
.qty button{height:34px;min-width:40px;border-radius:10px;font-size:16px;font-weight:800;border:1px solid #cbd5e1;background:#fff;color:#0f172a}
.qty button.plus{background:#020617;color:#fff;border-color:#020617}
.qty strong{min-width:22px;text-align:center;font-family:ui-monospace,Menlo,monospace}
.cart-bar{position:fixed;left:0;right:0;bottom:0;z-index:20;background:#020617;color:#fff;
  padding:12px 16px calc(12px + env(safe-area-inset-bottom));display:flex;align-items:center;gap:14px;flex-wrap:wrap;
  box-shadow:0 -6px 20px rgba(2,6,23,.3)}
.cart-bar .lines{font-size:12px;color:#94a3b8;line-height:1.5;flex:1;min-width:160px}
.cart-bar .total{font-size:20px;font-weight:900;font-family:ui-monospace,Menlo,monospace}
.send-btn{min-height:46px;border:0;border-radius:12px;padding:0 22px;background:#10b981;color:#020617;font-size:14px;font-weight:900}
.order{border:1px solid var(--line);border-radius:16px;padding:14px;margin:10px 0;background:#fff}
.badge{background:#0284c7;color:#fff;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:800;font-family:ui-monospace,Menlo,monospace}
.pay-btn{min-height:40px;border:0;border-radius:12px;padding:0 18px;background:var(--emerald);color:#fff;font-size:13px;font-weight:800}
.ghost-btn{min-height:40px;border-radius:12px;padding:0 18px;background:#fff;color:#1e293b;border:1px solid #cbd5e1;font-size:13px;font-weight:800}
.total{font-size:18px;font-weight:900;font-family:ui-monospace,Menlo,monospace}
#toast{position:fixed;left:16px;right:16px;bottom:92px;background:var(--emerald);color:#fff;padding:12px 16px;
  border-radius:12px;font-size:13px;font-weight:700;text-align:center;display:none;z-index:30;line-height:1.5;
  box-shadow:0 10px 24px rgba(4,120,87,.35)}
.install-note{display:none}
</style></head><body>

<!-- Login screen — same design as the main Staff Terminal login -->
<section id="loginScreen">
  <div class="login-card">
    <div class="login-left">
      <div style="background:#101820;border-radius:12px;padding:14px 18px;margin-bottom:18px"><img src="${ZILLBILL_LOGO_PNG}" alt="ZillBill" style="height:38px;width:auto;display:block"></div>
      <div class="row" style="justify-content:space-between">
        <div>
          <p class="terminal-label">Production Branch Terminal · Local</p>
          <h2 class="branch-title" id="loginBranch">ZillBill Waiter Pro</h2>
        </div>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
      </div>
      <p class="hint">Cashier, Waiter &amp; Kitchen Staff: sign in to the local terminal. The Edge passcode is the sign-in; your name only labels your orders.</p>
      <label class="field-label" for="staffName">Staff Name (shown on orders)</label>
      <input class="field" id="staffName" placeholder="Your name" autocomplete="name">
      <div id="passcodeBox">
        <label class="field-label" for="tokenInput">Edge Passcode</label>
        <input class="field" id="tokenInput" type="password" placeholder="Scan the Cashier PC QR, or paste the passcode" autocomplete="off">
      </div>
      <div class="connected-note" id="connectedNote" style="display:none">
        <span>Saved passcode found on this device. Confirm your name and unlock — the passcode is verified with the Cashier PC every time.</span>
      </div>
      <div class="login-error" id="loginError"></div>
      <button class="unlock-btn" id="unlockBtn" onclick="unlock()">Unlock Staff Terminal</button>
      <div class="login-foot">Orders placed here go to the Cashier PC, print in the kitchen, and sync to the live system automatically when internet returns.</div>
    </div>
    <div class="login-right">
      <div>
        <div class="mgmt-label">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
          <span>Rektrs ID Management Sign-In</span>
        </div>
        <h2>Owner &amp; Manager Workspace</h2>
        <p>This local terminal runs on the Cashier PC. The full Owner &amp; Manager workspace — shifts, inventory, integrations and accounting — opens on the live system. Sign in here only for waiter orders and Held/Open payment.</p>
        <p style="margin-top:14px">On a waiter mobile, add this page to the home screen: Chrome menu → <strong>Add to Home screen</strong>. The same local link then opens without internet on restaurant Wi-Fi.</p>
        <div style="margin-top:14px"><button class="ghost-btn install-note" id="installBtn" onclick="installApp()">Install / Add to Home Screen</button></div>
      </div>
      <div class="foot">Secure Tenant Workspace · Role-Based Access · Offline Order Queue</div>
    </div>
  </div>
</section>

<!-- App — same command bar headline as the main Waiter workspace -->
<div id="appScreen" style="display:none">
<header>
  <div class="brand">
    <img src="${ZILLBILL_LOGO_PNG}" alt="ZillBill" style="height:34px;width:auto;display:block">
    <div style="min-width:0">
      <h1>ZillBill Waiter Pro<span class="branch-badge" id="branchBadge" style="display:none"></span></h1>
      <div class="sub" id="headSub">Tap a table to start service</div>
    </div>
  </div>
  <div class="head-actions">
    <span class="edge-badge local" id="modeBadge" title="Local — orders run on the Cashier PC and sync when internet returns"><span class="dot"></span><span id="modeBadgeText">Local · Edge Hub Running</span></span>
    <button class="order-view" id="orderViewBtn" onclick="showTab('held')">Order View <span class="count" id="heldCount">0</span></button>
    <button class="lock-btn" onclick="lockUser()">Lock</button>
  </div>
</header>
<main>
  <div class="kpis">
    <div class="kpi"><span class="k-label">Tables</span><span class="k-value" id="kpiTables">0</span></div>
    <div class="kpi emerald"><span class="k-label">Menu Items</span><span class="k-value" id="kpiMenu">0</span></div>
    <div class="kpi amber"><span class="k-label">Held / Open</span><span class="k-value" id="kpiHeld">0</span></div>
    <div class="kpi sky"><span class="k-label">Cart</span><span class="k-value" id="kpiCart">Rs 0</span></div>
  </div>

  <div class="tabs">
    <button id="tabOrder" class="on" onclick="showTab('order')">Order Pad <span class="count" id="cartCount" style="display:none">0</span></button>
    <button id="tabHeld" onclick="showTab('held')">Checks <span class="count" id="checksCount" style="display:none">0</span></button>
  </div>

  <section class="card" id="orderCard">
    <div class="row">
      <div class="grow">
        <label class="field-label" for="tableSel" style="margin-top:0">Table</label>
        <select class="field" id="tableSel" onchange="updateHeadSub()"></select>
      </div>
      <div class="grow">
        <label class="field-label" for="searchInput" style="margin-top:0">Search Menu</label>
        <input class="search" id="searchInput" placeholder="Search items…" oninput="renderMenu()">
      </div>
    </div>
    <div class="chips" id="catChips"></div>
    <div class="meta" id="menuNote" style="margin-top:12px">Loading menu…</div>
    <div class="snap-warn" id="snapshotWarn"></div>
    <div class="menu" id="menu"></div>
  </section>

  <section class="card" id="heldCard" style="display:none">
    <div class="row"><strong class="grow" style="font-size:15px">Held / Open Checks</strong>
    <button class="ghost-btn" onclick="loadHeld()">Refresh</button></div>
    <div id="heldList"><div class="meta" style="margin-top:10px">Loading…</div></div>
  </section>
</main>
<div class="cart-bar" id="cartBar" style="display:none">
  <div class="lines" id="cartLines"></div>
  <span class="total" id="cartTotal">Rs 0</span>
  <button class="ghost-btn" id="discardPendingBtn" style="display:none" onclick="discardPending()">Discard Pending Retry</button>
  <button class="send-btn" id="sendBtn" onclick="sendOrder()">Send to Kitchen</button>
</div>
</div>
<div id="toast"></div>
<script>
var INJECTED_TOKEN = ${tokenJson};
var token = '';
var waiterName = '';
try {
  var q = new URLSearchParams(location.search).get('t') || '';
  if (q) { token = q; localStorage.setItem('zb_edge_token', q); }
  else token = INJECTED_TOKEN || localStorage.getItem('zb_edge_token') || '';
  waiterName = localStorage.getItem('zb_waiter_name') || '';
  if (token) document.getElementById('manifestLink').href = '/app/manifest.webmanifest?t=' + encodeURIComponent(token);
} catch (e) { token = INJECTED_TOKEN || ''; }
if ('serviceWorker' in navigator && (location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/app/sw.js', { scope: '/app' }).catch(function(){});
}
var deferredInstall = null;
window.addEventListener('beforeinstallprompt', function(e){ e.preventDefault(); deferredInstall = e; document.getElementById('installBtn').style.display = 'inline-block'; });
function installApp(){ if (deferredInstall) deferredInstall.prompt(); }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function rs(paisa){ return 'Rs ' + (Math.round(paisa)/100).toLocaleString('en-PK', {maximumFractionDigits: 2}); }
// One screen, Online/Local: snapshot age always shown; older than
// 24 hours = warning only, ordering never blocks.
function snapshotAgeSec(storedAt){
  if (!storedAt) return null;
  var t = Date.parse(storedAt);
  if (!isFinite(t)) return null;
  return Math.max(0, Math.round((Date.now() - t) / 1000));
}
function ageLabel(sec){
  if (sec === null) return 'unknown age';
  if (sec < 60) return 'just now';
  if (sec < 3600) return Math.floor(sec / 60) + ' min ago';
  if (sec < 86400) return Math.floor(sec / 3600) + 'h ago';
  return Math.floor(sec / 86400) + 'd ago';
}
// Single-flight health poll with failure hysteresis: overlapping
// polls (10 s timer + unlock + tab switches) must not race each
// other, and one dropped Wi-Fi packet must not flash the terminal
// to "not answering" — only two consecutive failures do.
var pollInFlight = null, pollFailures = 0;
function pollMode(){
  if (pollInFlight) return pollInFlight;
  pollInFlight = (async function(){
    var badge = document.getElementById('modeBadge');
    var text = document.getElementById('modeBadgeText');
    try {
      var d = await api('/edge/health');
      pollFailures = 0;
      if (d.mode === 'ONLINE') {
        badge.className = 'edge-badge';
        text.textContent = 'Online · Edge Hub Running';
        badge.title = 'Online — live system connected, orders sync immediately';
      } else {
        badge.className = 'edge-badge local';
        text.textContent = 'Local · Edge Hub Running' + (d.pendingSync ? ' · ' + d.pendingSync + ' pending sync' : '');
        badge.title = 'Local — internet/cloud unreachable. Same screen, orders run on the Cashier PC and sync when internet returns';
      }
    } catch (e) {
      pollFailures += 1;
      if (pollFailures >= 2) {
        badge.className = 'edge-badge down';
        text.textContent = 'Cashier PC not answering';
        badge.title = 'Cashier PC did not answer — check restaurant Wi-Fi and that ZillBill Print Agent is running';
      }
    } finally {
      pollInFlight = null;
    }
  })();
  return pollInFlight;
}
function toast(msg,isError){ var el=document.getElementById('toast'); el.textContent=msg; el.style.background=isError?'#b91c1c':'#059669'; el.style.display='block'; setTimeout(function(){el.style.display='none';},8000); }
function friendlyError(e,fallback){
  var m=(e&&e.message)?String(e.message):'';
  if(!m||/failed to fetch|networkerror|load failed/i.test(m)) return fallback||'The Cashier PC did not answer. Check restaurant Wi-Fi and that ZillBill Print Agent is running, then try again.';
  if(/^[A-Z][A-Z0-9_]+(:.*)?$/.test(m)) return fallback||'That did not work. Please try again.';
  return m;
}
function headers(){ return {'Content-Type':'application/json','x-edge-token':token}; }
// Every LAN call is time-bounded: a half-open Wi-Fi socket must not
// leave Send/Pay spinning forever with the cart frozen.
function fetchWithTimeout(path, opts, timeoutMs){
  var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  var timer = controller ? setTimeout(function(){ controller.abort(); }, timeoutMs || 15000) : null;
  var finalOpts = Object.assign({}, opts || {});
  if (controller && !finalOpts.signal) finalOpts.signal = controller.signal;
  return fetch(path, finalOpts).finally(function(){ if (timer) clearTimeout(timer); });
}
async function api(path, opts){
  var r = await fetchWithTimeout(path, Object.assign({headers: headers()}, opts || {}), 15000);
  var d = await r.json().catch(function(){ return {}; });
  if (r.status === 401) {
    // The saved passcode is dead (rotated/revoked): forget it so the
    // login screen asks for a fresh QR scan instead of looping.
    token = '';
    try { localStorage.removeItem('zb_edge_token'); } catch(e){}
    showLogin('Passcode is not valid — scan the Cashier PC QR code again.');
    throw new Error('Invalid passcode.');
  }
  if (!r.ok) throw new Error(friendlyError({message:d.message},'The Cashier PC could not complete that request. Please try again.'));
  return d;
}
function showLogin(error){
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('appScreen').style.display = 'none';
  document.getElementById('staffName').value = waiterName || '';
  var hasToken = !!token;
  document.getElementById('passcodeBox').style.display = hasToken ? 'none' : '';
  document.getElementById('connectedNote').style.display = hasToken ? 'flex' : 'none';
  var err = document.getElementById('loginError');
  err.textContent = error || '';
  err.style.display = error ? 'block' : 'none';
}
async function unlock(){
  var name = document.getElementById('staffName').value.trim();
  var err = document.getElementById('loginError');
  err.style.display = 'none';
  if (!name) { err.textContent = 'Enter your staff name.'; err.style.display = 'block'; return; }
  if (!token) token = document.getElementById('tokenInput').value.trim();
  if (!token) { err.textContent = 'Scan the Cashier PC QR code, or paste the Edge passcode.'; err.style.display = 'block'; return; }
  var btn = document.getElementById('unlockBtn');
  btn.disabled = true; btn.textContent = 'Verifying…';
  try {
    // Real verification against the Edge Hub: 401 = wrong passcode.
    // 404 only means no menu snapshot yet — the passcode is still valid.
    var r = await fetchWithTimeout('/edge/menu-snapshot', { headers: headers() }, 15000);
    if (r.status === 401) throw new Error('Passcode is not valid — scan the Cashier PC QR code again.');
    if (!r.ok && r.status !== 404) throw new Error('The Cashier PC could not verify the passcode right now. Please try again in a moment.');
    waiterName = name;
    try {
      localStorage.setItem('zb_waiter_name', waiterName);
      localStorage.setItem('zb_edge_token', token);
    } catch(e){}
    enterApp();
  } catch (e) {
    err.textContent = friendlyError(e,'Cashier PC did not answer — check restaurant Wi-Fi.');
    err.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Unlock Staff Terminal';
  }
}
function lockUser(){
  waiterName = '';
  try { localStorage.removeItem('zb_waiter_name'); } catch(e){}
  showLogin('');
}
// Idle lock: a waiter phone left on a table must not stay an open
// order/payment terminal. Any touch/key press resets the timer.
var idleTimer = null;
function armIdleLock(){
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(function(){
    if (document.getElementById('appScreen').style.display !== 'none' && !sending) lockUser();
    else armIdleLock();
  }, 30 * 60 * 1000);
}
['pointerdown','keydown','touchstart'].forEach(function(evt){
  document.addEventListener(evt, function(){
    if (document.getElementById('appScreen').style.display !== 'none') armIdleLock();
  }, { passive: true });
});
function enterApp(){
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('appScreen').style.display = '';
  armIdleLock();
  updateHeadSub();
  loadMenu();
  loadHeld();
  pollMode();
}
function selectedTableLabel(){
  var sel = document.getElementById('tableSel');
  var opt = sel.options[sel.selectedIndex];
  if (!opt || !sel.value) return '';
  return opt.getAttribute('data-label') || opt.textContent;
}
function updateHeadSub(){
  var label = selectedTableLabel();
  document.getElementById('headSub').innerHTML =
    esc(waiterName || 'Waiter') + ' · ' +
    (label ? '<span class="table-name">' + esc(label) + '</span>' : 'Tap a table to start service');
}
function showTab(which){
  document.getElementById('orderCard').style.display = which==='order' ? '' : 'none';
  document.getElementById('heldCard').style.display = which==='held' ? '' : 'none';
  document.getElementById('tabOrder').className = which==='order' ? 'on' : '';
  document.getElementById('tabHeld').className = which==='held' ? 'on' : '';
  document.getElementById('cartBar').style.display = which==='order' && cartQty() > 0 ? 'flex' : 'none';
  if (which==='held') loadHeld();
}
var menuItems = [], cart = {}, activeCat = 'All', branchName = '';
var loadMenuInFlight = null;
function loadMenu(){
  if (loadMenuInFlight) return loadMenuInFlight;
  loadMenuInFlight = loadMenuOnce().finally(function(){ loadMenuInFlight = null; });
  return loadMenuInFlight;
}
async function loadMenuOnce(){
  try {
    var d = await api('/edge/menu-snapshot');
    var snap = d.snapshot || {};
    menuItems = (snap.items || []).filter(function(i){ return !i.soldOut86; });
    branchName = snap.branchName || '';
    if (branchName) {
      var badge = document.getElementById('branchBadge');
      badge.textContent = branchName;
      badge.style.display = '';
      document.getElementById('loginBranch').textContent = branchName;
    }
    var tables = snap.tables || [];
    document.getElementById('tableSel').innerHTML = tables.length
      ? tables.map(function(t){
          var label = t.name + (t.zone ? ' (' + t.zone + ')' : '');
          return '<option value="'+esc(t.id)+'" data-name="'+esc(t.name)+'" data-label="'+esc(label)+'">'+esc(label)+(t.seats?' · '+t.seats+' seats':'')+'</option>';
        }).join('')
      : '<option value="">No tables yet — check the live system</option>';
    document.getElementById('kpiTables').textContent = tables.length;
    document.getElementById('kpiMenu').textContent = menuItems.length;
    var snapAge = snapshotAgeSec(snap.storedAt || snap.updatedAt);
    document.getElementById('menuNote').textContent = menuItems.length
      ? menuItems.length + ' items · menu updated ' + ageLabel(snapAge)
      : 'The menu has not arrived on this Cashier PC yet. With internet, it downloads from the live system on its own.';
    var warn = document.getElementById('snapshotWarn');
    if (menuItems.length && snapAge !== null && snapAge > 24 * 60 * 60) {
      warn.textContent = 'This menu was updated ' + ageLabel(snapAge) + ' ago — orders still work, but prices may have changed. Please confirm prices before billing.';
      warn.style.display = 'block';
    } else {
      warn.style.display = 'none';
    }
    renderCats();
    renderMenu();
    updateHeadSub();
  } catch (e) {
    document.getElementById('menuNote').textContent = friendlyError(e,'The menu could not load. Check restaurant Wi-Fi and try Refresh.');
  }
}
function renderCats(){
  var cats = ['All'];
  menuItems.forEach(function(i){ if (i.category && cats.indexOf(i.category) === -1) cats.push(i.category); });
  document.getElementById('catChips').innerHTML = cats.map(function(c){
    return '<button class="chip' + (c===activeCat ? ' on' : '') + '" data-cat="'+esc(c)+'">'+esc(c)+'</button>';
  }).join('');
}
document.getElementById('catChips').addEventListener('click', function(e){
  var btn = e.target.closest('[data-cat]');
  if (!btn) return;
  activeCat = btn.getAttribute('data-cat');
  renderCats();
  renderMenu();
});
function cartQty(){
  var n = 0;
  Object.keys(cart).forEach(function(id){ n += cart[id] || 0; });
  return n;
}
function renderMenu(){
  var search = (document.getElementById('searchInput').value || '').trim().toLowerCase();
  var visible = menuItems.filter(function(i){
    if (activeCat !== 'All' && i.category !== activeCat) return false;
    if (search && (i.name + ' ' + (i.urduName || '')).toLowerCase().indexOf(search) === -1) return false;
    return true;
  });
  document.getElementById('menu').innerHTML = visible.length ? visible.map(function(i){
    var q = cart[i.id] || 0;
    return '<div class="item' + (q>0 ? ' in-cart' : '') + '"><div class="name">'+esc(i.name)+'</div>'
      + (i.urduName ? '<div class="urdu">'+esc(i.urduName)+'</div>' : '')
      + (i.category ? '<div class="cat">'+esc(i.category)+'</div>' : '')
      + '<div class="price">'+rs(i.pricePaisa)+'</div>'
      + '<div class="qty"><button data-bump="-1" data-id="'+esc(i.id)+'" aria-label="Remove one"' + (sending ? ' disabled' : '') + '>−</button><strong>'+q+'</strong>'
      + '<button class="plus" data-bump="1" data-id="'+esc(i.id)+'" aria-label="Add one"' + (sending ? ' disabled' : '') + '>+</button></div></div>';
  }).join('') : '<div class="meta">No items match.</div>';
  var total = 0, lines = [];
  menuItems.forEach(function(i){ var q = cart[i.id]||0; if (q>0){ total += q*i.pricePaisa; lines.push(q+' × '+i.name); } });
  document.getElementById('cartLines').textContent = lines.join(' · ');
  document.getElementById('cartTotal').textContent = rs(total);
  document.getElementById('kpiCart').textContent = rs(total);
  var n = cartQty();
  var cc = document.getElementById('cartCount');
  cc.textContent = n;
  cc.style.display = n > 0 ? '' : 'none';
  document.getElementById('cartBar').style.display =
    document.getElementById('orderCard').style.display !== 'none' && (n > 0 || pendingPayload) ? 'flex' : 'none';
  var discardBtn = document.getElementById('discardPendingBtn');
  if (discardBtn) discardBtn.style.display = pendingPayload && !sending ? '' : 'none';
  var sendBtn = document.getElementById('sendBtn');
  if (sendBtn && !sending) sendBtn.textContent = pendingPayload ? 'Retry Same Order' : 'Send to Kitchen';
}
document.getElementById('menu').addEventListener('click', function(e){
  if (sending) return; // cart is frozen while an order is in flight
  var btn = e.target.closest('[data-bump]');
  if (!btn) return;
  var id = btn.getAttribute('data-id');
  var delta = Number(btn.getAttribute('data-bump')) || 0;
  cart[id] = Math.max(0, (cart[id]||0) + delta);
  if (!cart[id]) delete cart[id];
  renderMenu();
});
// Order send state machine:
// - The payload is frozen (deep-copied) with its UUID before the
//   first attempt. A retry re-sends the identical body; editing the
//   cart after a failure can never mutate the retry into a different
//   order under the same UUID (the hub would deduplicate it and the
//   changed items would silently vanish).
// - The cart is frozen while a send is in flight, and on confirmed
//   success only the sent quantities are subtracted — anything added
//   afterwards stays for the next order.
// - The cart/pending state clears ONLY on a confirmed hub response
//   carrying the same UUID. A malformed/empty response is treated as
//   unconfirmed: keep everything and retry the same order.
var sending = false, pendingUuid = null, pendingPayload = null;
function discardPending(){
  if (sending || !pendingPayload) return;
  if (!confirm('Discard the pending retry? If the Cashier PC already received that order, sending the cart again will create a second order. Check Held/Open first.')) return;
  pendingUuid = null;
  pendingPayload = null;
  renderMenu();
}
async function sendOrder(){
  if (sending) return;
  if (!pendingPayload) {
    var items = menuItems.filter(function(i){ return cart[i.id]>0; }).map(function(i){
      return { itemId: i.id, name: i.name, urduName: i.urduName, station: i.station, qty: cart[i.id], unitPricePaisa: i.pricePaisa, discountPaisa: 0, modifiers: [] };
    });
    if (!items.length) { toast('Select an item from the menu first.', true); return; }
    var sel = document.getElementById('tableSel');
    if (!sel.value) { toast('Select a table first, then send the order to the kitchen.', true); return; }
    var opt = sel.options[sel.selectedIndex];
    pendingUuid = (crypto.randomUUID ? crypto.randomUUID() : 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2,9));
    pendingPayload = JSON.parse(JSON.stringify({
      uuid: pendingUuid,
      tableId: sel.value || undefined,
      tableName: opt ? (opt.getAttribute('data-name') || opt.textContent) : undefined,
      waiterName: waiterName || 'Waiter',
      orderType: 'DINE_IN',
      items: items
    }));
  }
  var payload = pendingPayload;
  sending = true;
  document.getElementById('sendBtn').disabled = true;
  document.getElementById('tableSel').disabled = true;
  renderMenu();
  try {
    var d = await api('/edge/orders', { method: 'POST', body: JSON.stringify(payload) });
    var o = (d && d.order) || null;
    if (!o || o.uuid !== payload.uuid || !o.localNumber) {
      throw new Error('The Cashier PC reply did not confirm this order. Press Retry Same Order; no duplicate will be created.');
    }
    toast('Order sent to kitchen · ' + o.localNumber + ' · ' + rs(o.totalPaisa || 0) + (o.deduplicated ? ' (already received — no duplicate)' : ''));
    payload.items.forEach(function(sentItem){
      var left = (cart[sentItem.itemId] || 0) - sentItem.qty;
      if (left > 0) cart[sentItem.itemId] = left; else delete cart[sentItem.itemId];
    });
    pendingUuid = null;
    pendingPayload = null;
    loadHeld();
  } catch (e) {
    toast('Order did not go through. ' + friendlyError(e) + ' Press Retry Same Order; the identical order is re-sent, so no duplicate will be created.', true);
  } finally {
    sending = false;
    document.getElementById('sendBtn').disabled = false;
    document.getElementById('tableSel').disabled = false;
    renderMenu();
  }
}
// Single-flight with one coalesced re-run: the 10 s timer, tab
// switches and post-send refreshes overlap, and a slow older
// response must never overwrite a newer Held/Open list.
var loadHeldInFlight = null, loadHeldAgain = false;
function loadHeld(){
  if (loadHeldInFlight) { loadHeldAgain = true; return loadHeldInFlight; }
  loadHeldInFlight = (async function(){
    do {
      loadHeldAgain = false;
      await loadHeldOnce();
    } while (loadHeldAgain);
  })().finally(function(){ loadHeldInFlight = null; });
  return loadHeldInFlight;
}
async function loadHeldOnce(){
  try {
    var d = await api('/edge/orders?status=HELD,FIRED');
    var orders = d.orders || [];
    document.getElementById('heldCount').textContent = orders.length;
    document.getElementById('kpiHeld').textContent = orders.length;
    var checks = document.getElementById('checksCount');
    checks.textContent = orders.length;
    checks.style.display = orders.length > 0 ? '' : 'none';
    document.getElementById('orderViewBtn').className = 'order-view' + (orders.length > 0 ? ' has' : '');
    document.getElementById('heldList').innerHTML = orders.length ? orders.map(function(o){
      var lines = (o.items||[]).map(function(i){ return i.qty+' × '+i.name; }).join(' · ');
      return '<div class="order"><div class="row"><span class="badge">'+esc(o.localNumber)+'</span>'
        + '<strong>'+esc(o.tableName ? 'Table '+o.tableName : 'Takeaway / counter order')+'</strong>'
        + '<span class="meta">'+esc(o.status==='FIRED'?'Sent to kitchen':(o.status==='HELD'?'Held / Open':'Open'))+(o.waiterName?' · '+esc(o.waiterName):'')+'</span>'
        + '<span class="grow"></span><span class="total">'+rs(o.totalPaisa)+'</span></div>'
        + '<div class="meta" style="margin-top:6px">'+esc(lines)+'</div>'
        + '<div class="meta">Subtotal '+rs(o.subtotalPaisa)+' · Service '+rs(o.serviceChargePaisa)+' · Tax '+rs(o.taxPaisa)+' · Balance '+rs(o.balancePaisa)+'</div>'
        + '<div class="row" style="margin-top:10px"><button class="pay-btn" data-pay="CASH" data-uuid="'+esc(o.uuid)+'" data-amount="'+o.balancePaisa+'"' + (paying[o.uuid] ? ' disabled' : '') + '>Cash Pay</button>'
        + '<button class="ghost-btn" data-pay="MANUAL" data-uuid="'+esc(o.uuid)+'" data-amount="'+o.balancePaisa+'"' + (paying[o.uuid] ? ' disabled' : '') + '>Manual Pay</button></div></div>';
    }).join('') : '<div class="meta" style="margin-top:10px">No Held/Open checks.</div>';
  } catch (e) {
    document.getElementById('heldList').innerHTML = '<div class="meta" style="margin-top:10px">' + esc(friendlyError(e,'Checks could not load. Check restaurant Wi-Fi and press Refresh.')) + '</div>';
  }
}
document.getElementById('heldList').addEventListener('click', function(e){
  var btn = e.target.closest('[data-pay]');
  if (!btn) return;
  payOrder(btn.getAttribute('data-uuid'), btn.getAttribute('data-pay'), Number(btn.getAttribute('data-amount')) || 0);
});
var paying = {};
// Payment idempotency key carries a fingerprint of the payment
// intent: retrying the same payment reuses the key (hub deduplicates),
// while a different method/amount/reference is a different payment
// with a different key — it can never be silently swallowed as a
// "retry" of the first one.
function paymentFingerprint(uuid, method, amountPaisa, reference){
  var text = [uuid, method, amountPaisa, reference || ''].join('|');
  var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
async function payOrder(uuid, method, amountPaisa){
  if (paying[uuid]) return;
  var reference;
  if (method === 'MANUAL') {
    reference = prompt('Manual payment reference (Raast/JazzCash transaction ID):', '');
    if (!reference) { toast('A reference is required for manual payment.', true); return; }
    reference = reference.trim();
  }
  if (!(amountPaisa > 0)) { toast('This check has no balance to pay. Press Refresh.', true); return; }
  paying[uuid] = true;
  try {
    var d = await api('/edge/orders/' + encodeURIComponent(uuid) + '/pay', { method: 'POST', body: JSON.stringify({
      method: method, amountPaisa: amountPaisa, reference: reference || undefined,
      idempotencyKey: 'local-app-pay-' + uuid + '-' + paymentFingerprint(uuid, method, amountPaisa, reference)
    })});
    var paidOrder = (d && d.order) || null;
    if (!paidOrder || paidOrder.uuid !== uuid) {
      throw new Error('The Cashier PC reply did not confirm this payment. Check Held/Open before paying again.');
    }
    toast('Paid · ' + (paidOrder.localNumber || '') + ' · syncs to the live system when internet returns.');
    loadHeld();
  } catch (e) { toast('Payment did not go through. ' + friendlyError(e), true); }
  finally { delete paying[uuid]; }
}
document.getElementById('staffName').addEventListener('keydown', function(e){ if (e.key === 'Enter') unlock(); });
document.getElementById('tokenInput').addEventListener('keydown', function(e){ if (e.key === 'Enter') unlock(); });
// Never auto-unlock from a saved name/passcode: every terminal open
// verifies the passcode with the Cashier PC (one Unlock tap; the
// name is prefilled for attribution only).
showLogin('');
setInterval(function(){
  if (document.hidden) return;
  if (document.getElementById('appScreen').style.display !== 'none') { loadHeld(); pollMode(); }
}, 10000);
</script></body></html>`;
}
