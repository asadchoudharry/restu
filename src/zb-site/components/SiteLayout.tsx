import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SiteHeader } from './SiteHeader';
import { SiteFooter } from './SiteFooter';
import { RouteMetaManager } from './RouteMetaManager';
import { OfflineIndicator } from './OfflineIndicator';

interface ErrorBoundaryState {
  hasError: boolean;
}

class PageErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error handled gracefully by fallback UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="zb-container py-24 text-center max-w-xl mx-auto space-y-5">
          <p className="text-xs font-medium text-[#64748B]">Unexpected Rendering Error</p>
          <h1 className="text-section-display text-[#101820]">Something interrupted this page.</h1>
          <p className="text-sm text-[#475569]">
            Try reloading the view or return to the Zill Bill homepage.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#C8F546] text-[#101820] cursor-pointer"
            >
              Reload page
            </button>
            <Link
              to="/"
              onClick={() => this.setState({ hasError: false })}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg border border-[#101820]/20 text-[#101820]"
            >
              Back to Home
            </Link>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8F3] text-[#101820]">
      <RouteMetaManager />
      <SiteHeader />
      <main id="main-content" className="flex-1">
        <PageErrorBoundary>{children}</PageErrorBoundary>
      </main>
      <SiteFooter />
      <OfflineIndicator />
    </div>
  );
}
