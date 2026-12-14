import React, { useState } from 'react';
import {
  Building2,
  ChefHat,
  Compass,
  CreditCard,
  Globe,
  LayoutDashboard,
  LineChart,
  Monitor,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import { useRouter } from '../lib/router';

function isProductionZillBillDomain(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'zillbill.com' || host.endsWith('.zillbill.com');
}

const PREVIEW_DESTINATIONS: Array<{
  label: string;
  sub: string;
  path: string;
  icon: React.ReactNode;
}> = [
  {
    label: 'Public Website',
    sub: 'zillbill.com',
    path: '/',
    icon: <Globe className="h-4 w-4" aria-hidden="true" />,
  },
  {
    label: 'Pricing Plans',
    sub: 'Rs 6k / 12k / 24k',
    path: '/pricing',
    icon: <CreditCard className="h-4 w-4" aria-hidden="true" />,
  },
  {
    label: 'Onboarding Wizard',
    sub: 'Provision tenant',
    path: '/onboarding',
    icon: <Sparkles className="h-4 w-4" aria-hidden="true" />,
  },
  {
    label: 'Tenant Dashboard',
    sub: 'app.zillbill.com',
    path: '/dashboard',
    icon: <LayoutDashboard className="h-4 w-4" aria-hidden="true" />,
  },
  {
    label: 'Super Admin',
    sub: '/admin console',
    path: '/admin',
    icon: <Shield className="h-4 w-4" aria-hidden="true" />,
  },
  {
    label: 'Demo Live POS',
    sub: 'rektrs · PIN 1234',
    path: '/t/rektrs/pos',
    icon: <Monitor className="h-4 w-4" aria-hidden="true" />,
  },
  {
    label: 'Demo Live KDS',
    sub: 'rektrs · Kitchen',
    path: '/t/rektrs/kitchen',
    icon: <ChefHat className="h-4 w-4" aria-hidden="true" />,
  },
  {
    label: 'Demo Restaurant Admin',
    sub: 'rektrs · ERP/Ledger',
    path: '/t/rektrs/owner',
    icon: <LineChart className="h-4 w-4" aria-hidden="true" />,
  },
  {
    label: 'Demo Role Hub',
    sub: 'rektrs.zillbill.com',
    path: '/t/rektrs',
    icon: <Building2 className="h-4 w-4" aria-hidden="true" />,
  },
];

/**
 * Collapsible preview-only switcher for walking through the complete connected Zill Bill
 * Website, Onboarding, Customer Dashboard, Super Admin, and Live POS/KDS/Admin system.
 * Automatically hidden on production zillbill.com and *.zillbill.com hosts.
 */
export function QuickPreviewSwitcher() {
  const { pathname, navigate } = useRouter();
  const [open, setOpen] = useState(false);

  if (isProductionZillBillDomain()) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50">
      {open ? (
        <div
          role="dialog"
          aria-label="Zill Bill quick preview switcher"
          className="w-72 rounded-2xl border border-white/15 bg-[#101820] text-[#F7F8F3] shadow-2xl overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/assets/brand/icons/zill_bill_zb_monogram_lime.svg"
                alt=""
                className="h-5 w-5 shrink-0"
              />
              <span className="text-xs font-bold tracking-tight text-[#C8F546] truncate">
                Preview Switcher
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Collapse preview switcher"
              className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[#F7F8F3]/70 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-2 max-h-[65vh] overflow-y-auto space-y-1">
            {PREVIEW_DESTINATIONS.map((dest) => {
              const active = pathname === dest.path;
              return (
                <button
                  key={dest.path}
                  type="button"
                  onClick={() => {
                    navigate(dest.path);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${
                    active
                      ? 'bg-[#C8F546] text-[#101820]'
                      : 'text-[#F7F8F3] hover:bg-white/10'
                  }`}
                >
                  <span className={active ? 'text-[#101820]' : 'text-[#C8F546]'}>
                    {dest.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold leading-tight truncate">{dest.label}</div>
                    <div
                      className={`text-[11px] font-mono-tabular truncate ${
                        active ? 'text-[#101820]/75' : 'text-[#F7F8F3]/60'
                      }`}
                    >
                      {dest.sub}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-white/15 bg-[#101820] text-xs font-bold text-[#F7F8F3] shadow-lg hover:bg-[#182430] transition-colors"
        >
          <Compass className="h-4 w-4 text-[#C8F546]" aria-hidden="true" />
          <span>Switch View</span>
        </button>
      )}
    </div>
  );
}
