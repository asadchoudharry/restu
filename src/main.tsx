import { createRoot } from 'react-dom/client';
import ZillBillSiteApp from './zb-site/App';
import './index.css';
import { installApiFetchInterceptor } from './lib/firebase.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

installApiFetchInterceptor();

// When a new service worker takes control (autoUpdate deploy), reload once
// so the page never keeps running a stale precached shell that is missing
// newer routes such as /admin/login.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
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
