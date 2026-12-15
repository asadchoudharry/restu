import { Link, useLocation } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { useHostContext } from '@zb/lib/host';

/**
 * Non-production Quick Test Switcher bar for navigating seamlessly between
 * the public Zill Bill website, live Demo Restaurant POS, Customer Dashboard,
 * Onboarding Wizard, Super Admin Console, and Login on a single preview host.
 * Never renders on production *.zillbill.com domains or while inside a live full-screen POS surface.
 */
export function PreviewModeBar() {
  const ctx = useHostContext();
  const { pathname } = useLocation();

  return null; // Production: workspace/demo switcher patti removed (owner order 2026-12-15)

  // Hide while inside a live full-screen tenant operational surface so POS/KDS/Admin ERP has 100% viewport
  if (/^\/t\/[^/]+\/(pos|kitchen|waiter|pay|owner)/i.test(pathname)) {
    return null;
  }

  const links = [
    { label: 'Website', to: '/', active: pathname === '/' },
    { label: 'Live Demo POS', to: '/t/rektrs/pos', active: pathname.startsWith('/t/rektrs') },
    { label: 'Dashboard', to: '/dashboard', active: pathname.startsWith('/dashboard') },
    { label: 'Onboarding', to: '/onboarding', active: pathname.startsWith('/onboarding') },
    { label: 'Super Admin', to: '/admin', active: pathname.startsWith('/admin') },
    { label: 'Sign In', to: '/login', active: pathname === '/login' || pathname === '/signup' },
  ];

  return (
    <div
      role="region"
      aria-label="Zill Bill Quick Switcher"
      className="sticky top-0 z-[85] bg-[#101820] text-[#F7F8F3] border-b border-white/10"
    >
      <div className="max-w-[1440px] mx-auto px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-medium text-slate-300">
          <Compass className="w-3.5 h-3.5 text-[#C8F546] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-white">Zill Bill Workspace Switcher</span>
          <span className="hidden md:inline text-slate-400">· Live PostgreSQL + Restaurant POS</span>
        </div>

        <nav aria-label="Quick environment switcher" className="flex flex-wrap items-center gap-1.5">
          {links.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                item.active
                  ? 'bg-[#C8F546] text-[#101820] font-semibold'
                  : 'bg-white/10 text-slate-200 hover:bg-white/15 hover:text-white'
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
