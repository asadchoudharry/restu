import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bell,
  Building2,
  CreditCard,
  Inbox,
  LayoutDashboard,
  Layers,
  Boxes,
  Lock,
  LogOut,
  Mail,
  Menu,
  Target,
  Receipt,
  Shield,
  ShieldAlert,
  UserRound,
  X,
} from 'lucide-react';
import { BRAND_ASSETS } from '@zb/data/assets';
import { useAuth } from '@zb/context/AuthContext';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import { RealtimeNotificationBell } from '../../../components/RealtimeNotificationBell';

const ADMIN_NAV_ITEMS = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard },
  { to: '/admin/tenants', label: 'Tenants', icon: Building2 },
  { to: '/admin/invoices', label: 'Invoices & Slips', icon: Receipt },
  { to: '/admin/reminders', label: 'Reminders & Runs', icon: Bell },
  { to: '/admin/demo-requests', label: 'Demo CRM', icon: Inbox },
  { to: '/admin/health', label: 'Fleet Health & Audit', icon: Activity },
  { to: '/admin/team', label: 'Admin Team RBAC', icon: Shield },
  { to: '/admin/comms', label: 'Comms, SMTP & Email', icon: Mail },
  { to: '/admin/crm', label: 'CRM & Facebook Ads', icon: Target },
  { to: '/admin/sla-reports', label: 'SLA & WhatsApp Reports', icon: Activity },
  { to: '/admin/plans', label: 'Live Pricing & Plans', icon: Layers },
  { to: '/admin/modules', label: 'Modules & Switches', icon: Boxes },
  { to: '/admin/hidden-demo', label: 'Demo Restaurant', icon: ShieldAlert },
  { to: '/admin/profile', label: 'My Profile', icon: UserRound },
] as const;

interface AdminLayoutProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
}

export function AdminLayout({ title, subtitle, action, children }: AdminLayoutProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, loading, logout } = useAuth();
  const { toast } = useFeedback();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    toast.info('Signed out of Super Admin.');
    navigate('/admin/login', { replace: true });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl bg-white border border-[#101820]/10 p-8 text-center space-y-3">
          <div className="h-5 w-32 bg-[#101820]/10 rounded mx-auto animate-pulse" />
          <div className="h-4 w-48 bg-[#101820]/8 rounded mx-auto animate-pulse" />
        </div>
      </div>
    );
  }

  // Gate 1: Unauthenticated -> Native Login Gate returning straight to /admin
  if (!session.authenticated) {
    const targetReturn = pathname.startsWith('/admin') ? pathname : '/admin';
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-white border border-[#101820]/12 p-8 space-y-6 shadow-[0_12px_32px_rgba(16,24,32,0.06)]">
          <div className="flex items-center justify-between">
            <img src={BRAND_ASSETS.logoPrimary} alt="Zill Bill" className="h-7 w-auto" />
            <span className="text-xs font-medium text-[#64748B]">Super Admin</span>
          </div>
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#101820] text-[#C8F546] flex items-center justify-center">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold text-[#101820]">Master admin sign-in required</h1>
            <p className="text-sm text-[#475569] leading-relaxed">
              Sign in with the authorized Zill Bill master admin account (email & password or Google) to open the Super Admin console.
            </p>
          </div>
          <Link
            to={`/admin/login?returnTo=${encodeURIComponent(targetReturn)}`}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
          >
            <span>Log in as Master Admin</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  // Gate 2: Logged in as regular customer -> Clean "Master admin only" screen
  if (!session.master_admin) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-white border border-[#101820]/12 p-8 space-y-6 text-center">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#64748B]">Access Restricted</p>
            <h1 className="text-2xl font-bold text-[#101820]">Master admin only</h1>
            <p className="text-sm text-[#475569] leading-relaxed">
              You are signed in as <span className="font-medium text-[#101820]">{session.email}</span>, which does not have master administrator permissions for this console.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <Link
              to="/dashboard"
              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15"
            >
              <span>Go to Dashboard</span>
            </Link>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] rounded-lg border border-[#101820]/15 cursor-pointer"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-44px)] bg-[#F7F8F3] text-[#101820] flex pb-16 lg:pb-0">
      {/* Desktop Midnight Ink Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[252px] lg:shrink-0 lg:sticky lg:top-0 lg:h-[calc(100vh-44px)] bg-[#101820] text-white border-r border-white/10">
        <div className="h-[60px] px-5 flex items-center justify-between border-b border-white/10 shrink-0">
          <Link to="/admin" aria-label="Zill Bill Super Admin Home" className="inline-flex items-center">
            <img src={BRAND_ASSETS.logoReversedWhite} alt="Zill Bill" className="h-6 w-auto" />
          </Link>
          <span className="text-[11px] font-mono-tabular text-[#C8F546]">Admin</span>
        </div>

        <nav aria-label="Super Admin navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          {ADMIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.to === '/admin' ? pathname === '/admin' : pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`min-h-[40px] flex items-center gap-3 px-3.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[#C8F546] text-[#101820] font-semibold'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}

          <div className="pt-3 mt-3 border-t border-white/10">
            <Link
              to="/dashboard"
              className="min-h-[40px] flex items-center gap-3 px-3.5 py-2 rounded-lg text-sm font-medium text-slate-300 hover:bg-white/5 hover:text-white transition-colors"
            >
              <CreditCard className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Customer Dashboard</span>
            </Link>
          </div>
        </nav>

        <div className="p-3.5 border-t border-white/10 space-y-2.5 shrink-0">
          <Link to="/admin/profile" className="block rounded-lg px-2 py-1.5 space-y-1 hover:bg-white/5" aria-label="Edit my profile">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white truncate">{session.name || 'Master Admin'}</div>
              <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-[#C8F546]/15 text-[#C8F546] shrink-0">
                {session.admin_role || 'MASTER_ADMIN'}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 truncate">{session.email}</div>
            <div className="text-[11px] font-medium text-[#C8F546]">Edit profile, email & password</div>
          </Link>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-200 bg-white/5 hover:bg-white/10 border border-white/10 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Log out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 min-h-[64px] bg-white/95 backdrop-blur-sm border-b border-[#101820]/10 px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-[140px] flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open admin menu"
              className="lg:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg text-[#101820] hover:bg-[#101820]/5 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <div className="text-[11px] text-[#64748B] truncate">Super Admin / {title}</div>
              <h1 className="text-base sm:text-lg font-bold text-[#101820] truncate">{title}</h1>
            </div>
          </div>

          <div className="w-full sm:w-auto flex flex-wrap items-center justify-end gap-2 shrink-0">
            {action}
            <RealtimeNotificationBell audience="SUPER_ADMIN" />
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-semibold text-[#101820] hover:bg-[#101820]/5 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 max-w-[1320px] w-full mx-auto space-y-6">
          {subtitle && <p className="text-sm text-[#475569]">{subtitle}</p>}
          {children}
        </main>
      </div>

      {/* Mobile Bottom Nav (Primary 5 items; full list in Mobile Drawer) */}
      <nav
        aria-label="Mobile admin navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#101820] border-t border-white/10 grid grid-cols-5"
      >
        {ADMIN_NAV_ITEMS.filter((item) => ['/admin', '/admin/tenants', '/admin/plans', '/admin/modules', '/admin/profile'].includes(item.to)).map((item) => {
          const Icon = item.icon;
          const active = item.to === '/admin' ? pathname === '/admin' : pathname.startsWith(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              className={`min-h-[56px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
                active ? 'text-[#C8F546]' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span className="truncate max-w-full px-1">{item.label.split(' ')[0]}</span>
            </Link>
          );
        })}
      </nav>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div role="dialog" aria-modal="true" aria-label="Super Admin menu" className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-[#101820]/60" onClick={() => setMobileOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-[#101820] text-white flex flex-col h-full">
            <div className="h-[68px] px-5 flex items-center justify-between border-b border-white/10">
              <img src={BRAND_ASSETS.logoReversedWhite} alt="Zill Bill" className="h-6 w-auto" />
              <button
                type="button"
                aria-label="Close admin menu"
                onClick={() => setMobileOpen(false)}
                className="w-11 h-11 inline-flex items-center justify-center rounded-lg text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-1 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {ADMIN_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = item.to === '/admin' ? pathname === '/admin' : pathname.startsWith(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={`min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium ${
                      active ? 'bg-[#C8F546] text-[#101820] font-semibold' : 'text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/10 space-y-2">
              <Link to="/admin/profile" onClick={() => setMobileOpen(false)} className="block rounded-lg bg-white/5 px-3.5 py-2.5">
                <span className="block text-sm font-semibold text-white truncate">{session.name || 'Master Admin'}</span>
                <span className="block text-xs text-slate-400 truncate">{session.email}</span>
                <span className="block text-xs font-medium text-[#C8F546] mt-1">Edit profile, email & password</span>
              </Link>
              <Link to="/dashboard" onClick={() => setMobileOpen(false)} className="min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-300">
                <CreditCard className="w-4 h-4" aria-hidden="true" /><span>Customer Dashboard</span>
              </Link>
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
