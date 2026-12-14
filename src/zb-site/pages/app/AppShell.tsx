import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ExternalLink, LayoutDashboard, LogOut, Menu, Shield, Sparkles, X } from 'lucide-react';
import { BRAND_ASSETS } from '@zb/data/assets';
import { useAuth } from '@zb/context/AuthContext';
import { getMarketingHref } from '@zb/lib/host';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

interface AppShellProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
  hideSidebarNav?: boolean;
}

export function AppShell({ title, subtitle, children, hideSidebarNav = false }: AppShellProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, logout } = useAuth();
  const { toast } = useFeedback();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    toast.info('You have been logged out of Zill Bill.');
    navigate('/', { replace: true });
  };

  const handleBackToMarketing = () => {
    const dest = getMarketingHref('/');
    if (dest.startsWith('http')) {
      window.location.assign(dest);
      return;
    }
    navigate(dest);
  };

  return (
    <div className="min-h-screen bg-[#F7F8F3] text-[#101820] flex">
      {/* Desktop Midnight Ink Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[252px] lg:shrink-0 bg-[#101820] text-white border-r border-white/10">
        <div className="h-[68px] px-6 flex items-center justify-between border-b border-white/10">
          <Link to="/dashboard" aria-label="Zill Bill Dashboard" className="inline-flex items-center">
            <img
              src={BRAND_ASSETS.logoReversedWhite}
              alt="Zill Bill"
              width={112}
              height={28}
              className="h-7 w-auto"
            />
          </Link>
        </div>

        <nav aria-label="Customer workspace" className="flex-1 px-3 py-5 space-y-1">
          {!hideSidebarNav && (
            <Link
              to="/dashboard"
              className={`min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                pathname === '/dashboard'
                  ? 'bg-white/10 text-[#C8F546]'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Dashboard</span>
            </Link>
          )}

          {hideSidebarNav && (
            <div className="min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium bg-white/10 text-[#C8F546]">
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Workspace Setup</span>
            </div>
          )}

          {session.master_admin && (
            <Link
              to="/admin"
              className="min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-300 hover:bg-white/5 hover:text-white transition-colors"
            >
              <Shield className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Super Admin</span>
            </Link>
          )}

          <button
            type="button"
            onClick={handleBackToMarketing}
            className="w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-300 hover:bg-white/5 hover:text-white transition-colors cursor-pointer text-left"
          >
            <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>zillbill.com</span>
          </button>
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          {session.authenticated && (
            <div className="px-2 space-y-0.5">
              <div className="text-xs font-semibold text-white truncate">{session.name || 'Workspace Owner'}</div>
              <div className="text-[11px] text-slate-400 truncate">{session.email}</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Log out</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-[68px] bg-white/95 backdrop-blur-sm border-b border-[#101820]/10 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open workspace navigation"
              className="lg:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg text-[#101820] hover:bg-[#101820]/5 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-[#101820] truncate">{title}</h1>
              {subtitle && <p className="text-xs text-[#64748B] truncate">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {!hideSidebarNav && (
              <Link
                to="/dashboard"
                className="hidden sm:inline-flex items-center justify-center min-h-[40px] px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] border border-[#101820]/12 rounded-lg transition-colors whitespace-nowrap"
              >
                Dashboard
              </Link>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] hover:bg-[#101820]/5 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 max-w-[1200px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Workspace menu"
          className="lg:hidden fixed inset-0 z-50 flex"
        >
          <div className="fixed inset-0 bg-[#101820]/60" onClick={() => setMobileOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-[#101820] text-white flex flex-col h-full shadow-2xl">
            <div className="h-[68px] px-5 flex items-center justify-between border-b border-white/10">
              <img src={BRAND_ASSETS.logoReversedWhite} alt="Zill Bill" className="h-6 w-auto" />
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
                className="w-11 h-11 inline-flex items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1">
              {!hideSidebarNav && (
                <Link
                  to="/dashboard"
                  onClick={() => setMobileOpen(false)}
                  className={`min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium ${
                    pathname === '/dashboard' ? 'bg-white/10 text-[#C8F546]' : 'text-slate-300'
                  }`}
                >
                  <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
                  <span>Dashboard</span>
                </Link>
              )}
              {session.master_admin && (
                <Link
                  to="/admin"
                  onClick={() => setMobileOpen(false)}
                  className="min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-300"
                >
                  <Shield className="w-4 h-4" aria-hidden="true" />
                  <span>Super Admin</span>
                </Link>
              )}
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  handleBackToMarketing();
                }}
                className="w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-300 text-left cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
                <span>zillbill.com</span>
              </button>
            </nav>
            <div className="p-4 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  void handleLogout();
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold text-white bg-white/10 cursor-pointer"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span>Log out</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
