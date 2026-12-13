import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installApiFetchInterceptor } from './lib/firebase.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

installApiFetchInterceptor();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

