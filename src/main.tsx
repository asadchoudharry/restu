import { createRoot } from 'react-dom/client';
import ZillBillSiteApp from './zb-site/App';
import './index.css';
import { installApiFetchInterceptor } from './lib/firebase.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

installApiFetchInterceptor();
window.addEventListener('vite:preloadError', () => {
  // Do NOT preventDefault: Vite's preload helper treats a prevented
  // event as "handled" and resolves the dynamic import to undefined,
  // which crashed React.lazy with reading-'default' (2026-12-18 mobile
  // Terminal Recovery). Let it reject so the ErrorBoundary recognises a
  // chunk error while recovery unregisters the stale SW and reloads.
  void import('./lib/chunk-recovery.ts').then((m) => m.recoverFromStaleChunk());
});

// When a new service worker takes control (autoUpdate deploy), reload once
// so the page never keeps running a stale precached shell that is missing
// newer routes such as /admin/login.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    // Production guard: never auto-refresh an operational terminal
    // (POS / waiter / kitchen / tenant admin) — a reload mid-order can
    // lose the cashier's in-progress work. The new shell applies on the
    // next manual navigation/refresh. Marketing pages may reload.
    const host = window.location.hostname.toLowerCase();
    const path = window.location.pathname.toLowerCase();
    const tenantHost = host.endsWith('.zillbill.com') && host !== 'www.zillbill.com';
    const operationalPath = /^\/(t\/|pos|kitchen|waiter|admin|app)(\/|$)/.test(path);
    if (tenantHost || operationalPath) return;
    reloading = true;
    window.location.reload();
  });
  navigator.serviceWorker.getRegistration().then((registration) => {
    registration?.update().catch(() => undefined);
  }).catch(() => undefined);
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <ZillBillSiteApp />
  </ErrorBoundary>
);
