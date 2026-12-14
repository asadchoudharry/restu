import { createRoot } from 'react-dom/client';
import ZillBillSiteApp from './zb-site/App';
import './index.css';
import { installApiFetchInterceptor } from './lib/firebase.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

installApiFetchInterceptor();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <ZillBillSiteApp />
  </ErrorBoundary>
);
