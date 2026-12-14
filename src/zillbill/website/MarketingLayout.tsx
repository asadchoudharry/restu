import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, LogOut, Menu, X } from 'lucide-react';
import { BrandLogo } from '../components/UiPrimitives';
import { useZillBill } from '../context/ZillBillContext';
import { useRouter, ZbLink } from '../lib/router';
import { SOLUTIONS, SUB_PRODUCTS } from './content';

type OpenMenu = 'products' | 'solutions' | 'resources' | null;

export function MarketingLayout({ children }: { children: React.ReactNode }) {
  const { pathname, navigate } = useRouter();
  const { session, startLogin, logout, runtimeConfig } = useZillBill();
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpenMenu(null);
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  useEffect(() => {
    if (mobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileOpen]);

  const toggleMenu = (target: Exclude<OpenMenu, null>) => {
    setOpenMenu((prev) => (prev === target ? null : target));
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8F3] text-[#101820]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#101820] focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-[#C8F546]"
      >
        Skip to main content
      </a>

      {/* Sticky 3-Zone Top Bar */}
      <header
        ref={navRef}
        className="sticky top-0 z-40 border-b border-[#101820]/10 bg-[#F7F8F3]/95 backdrop-blur-md"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-[72px] flex items-center justify-between gap-8">
          {/* Zone 1: Brand Logo Image (never typed text) */}
          <ZbLink to="/" ariaLabel="Zill Bill Home" className="inline-flex items-center shrink-0 min-h-[44px]">
            <BrandLogo variant="dark" className="h-8 w-auto" />
          </ZbLink>

          {/* Zone 2: Desktop Navigation (Products, Solutions, How It Works, Pricing, Resources) */}
          <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-7">
            <button
              type="button"
              onClick={() => toggleMenu('products')}
              aria-expanded={openMenu === 'products'}
              className="inline-flex items-center gap-1 min-h-[44px] text-sm font-medium text-[#101820]/80 hover:text-[#101820] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Products</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-150 ${openMenu === 'products' ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => toggleMenu('solutions')}
              aria-expanded={openMenu === 'solutions'}
              className="inline-flex items-center gap-1 min-h-[44px] text-sm font-medium text-[#101820]/80 hover:text-[#101820] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Solutions</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-150 ${openMenu === 'solutions' ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            <ZbLink
              to="/how-it-works"
              className={`inline-flex items-center min-h-[44px] text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                pathname === '/how-it-works'
                  ? 'text-[#101820] underline underline-offset-8 decoration-2'
                  : 'text-[#101820]/80 hover:text-[#101820]'
              }`}
            >
              How It Works
            </ZbLink>

            <ZbLink
              to="/pricing"
              className={`inline-flex items-center min-h-[44px] text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                pathname === '/pricing'
                  ? 'text-[#101820] underline underline-offset-8 decoration-2'
                  : 'text-[#101820]/80 hover:text-[#101820]'
              }`}
            >
              Pricing
            </ZbLink>

            <div className="relative">
              <button
                type="button"
                onClick={() => toggleMenu('resources')}
                aria-expanded={openMenu === 'resources'}
                className="inline-flex items-center gap-1 min-h-[44px] text-sm font-medium text-[#101820]/80 hover:text-[#101820] transition-colors whitespace-nowrap shrink-0"
              >
                <span>Resources</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-150 ${openMenu === 'resources' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>

              {openMenu === 'resources' && (
                <div className="absolute right-0 top-[62px] w-64 rounded-xl border border-[#101820]/12 bg-white p-2 shadow-xl">
                  {[
                    { to: '/resources', label: 'Resources Hub', desc: 'Guides & platform overview' },
                    { to: '/product-tours', label: 'Product Tours', desc: 'Walkthrough of all five surfaces' },
                    { to: '/help', label: 'Help Center', desc: 'Setup, billing & PIN guides' },
                    { to: '/whats-new', label: "What's New", desc: 'Latest platform updates' },
                    { to: '/about', label: 'About Zill Bill', desc: 'Our mission & team' },
                    { to: '/support', label: 'Support', desc: 'Reach our onboarding team' },
                  ].map((item) => (
                    <ZbLink
                      key={item.to}
                      to={item.to}
                      className="block rounded-lg px-3 py-2.5 hover:bg-[#F7F8F3] transition-colors"
                    >
                      <div className="text-sm font-semibold text-[#101820]">{item.label}</div>
                      <div className="text-xs text-[#64748B] mt-0.5">{item.desc}</div>
                    </ZbLink>
                  ))}
                </div>
              )}
            </div>
          </nav>

          {/* Zone 3: Auth-aware Actions */}
          <div className="hidden lg:flex items-center gap-3 shrink-0">
            {session.authenticated ? (
              <>
                <ZbLink
                  to={session.master_admin ? '/admin' : '/dashboard'}
                  className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg bg-[#C8F546] text-sm font-semibold text-[#101820] hover:bg-[#B8E635] transition-colors whitespace-nowrap shrink-0"
                >
                  Dashboard
                </ZbLink>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820] hover:bg-[#101820]/[0.04] transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Log out
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void startLogin()}
                  className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold text-[#101820] hover:bg-[#101820]/[0.05] transition-colors whitespace-nowrap shrink-0"
                >
                  Log in
                </button>
                <ZbLink
                  to="/book-demo"
                  className="inline-flex items-center justify-center min-h-[44px] px-5 py-2 rounded-lg bg-[#C8F546] text-sm font-semibold text-[#101820] hover:bg-[#B8E635] transition-colors whitespace-nowrap shrink-0"
                >
                  Book a Demo
                </ZbLink>
              </>
            )}
          </div>

          {/* Mobile Menu Trigger (44px touch target) */}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            className="lg:hidden inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg border border-[#101820]/12 bg-white text-[#101820]"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Mega Menu: Products */}
        {openMenu === 'products' && (
          <div className="hidden lg:block border-t border-[#101820]/10 bg-white shadow-xl">
            <div className="mx-auto max-w-7xl px-8 py-8 grid grid-cols-12 gap-8">
              <div className="col-span-8 grid grid-cols-2 gap-3">
                {SUB_PRODUCTS.map((product) => (
                  <ZbLink
                    key={product.slug}
                    to={`/products/${product.slug}`}
                    className="group rounded-xl border border-[#101820]/8 p-4 hover:border-[#101820]/25 hover:bg-[#F7F8F3]/70 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#101820]">{product.name}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-[#64748B] group-hover:text-[#101820] group-hover:translate-x-0.5 transition-transform" />
                    </div>
                    <p className="mt-1 text-xs text-[#64748B] leading-relaxed">{product.summary}</p>
                  </ZbLink>
                ))}
              </div>
              <div className="col-span-4 rounded-xl bg-[#101820] p-6 text-[#F7F8F3] flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#C8F546]">Unified Restaurant OS</p>
                  <h3 className="mt-2 text-lg font-bold">One system from counter to kitchen</h3>
                  <p className="mt-2 text-xs text-[#F7F8F3]/75 leading-relaxed">
                    Explore the full platform architecture, modular capabilities, supported hardware, and Sendqon integration.
                  </p>
                </div>
                <div className="mt-6 space-y-2 border-t border-white/10 pt-4 text-sm">
                  {[
                    { to: '/platform', label: 'Platform Overview' },
                    { to: '/products', label: 'All Five Products' },
                    { to: '/modules', label: 'Modules & Capabilities' },
                    { to: '/hardware', label: 'Hardware Readiness' },
                    { to: '/integrations', label: 'Integrations & Sendqon' },
                  ].map((link) => (
                    <ZbLink
                      key={link.to}
                      to={link.to}
                      className="flex items-center justify-between py-1 text-[#F7F8F3]/90 hover:text-[#C8F546] transition-colors"
                    >
                      <span>{link.label}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </ZbLink>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Mega Menu: Solutions */}
        {openMenu === 'solutions' && (
          <div className="hidden lg:block border-t border-[#101820]/10 bg-white shadow-xl">
            <div className="mx-auto max-w-7xl px-8 py-8 grid grid-cols-12 gap-8">
              <div className="col-span-8 grid grid-cols-2 gap-3">
                {SOLUTIONS.map((sol) => (
                  <ZbLink
                    key={sol.slug}
                    to={`/solutions/${sol.slug}`}
                    className="group rounded-xl border border-[#101820]/8 p-4 hover:border-[#101820]/25 hover:bg-[#F7F8F3]/70 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#101820]">{sol.name}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-[#64748B] group-hover:text-[#101820] group-hover:translate-x-0.5 transition-transform" />
                    </div>
                    <p className="mt-1 text-xs text-[#64748B] leading-relaxed">{sol.summary}</p>
                  </ZbLink>
                ))}
              </div>
              <div className="col-span-4 rounded-xl border border-[#101820]/10 bg-[#F7F8F3] p-6 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#64748B]">Scale with Zill Bill</p>
                  <h3 className="mt-2 text-lg font-bold text-[#101820]">Enterprise & Partner Rollouts</h3>
                  <p className="mt-2 text-xs text-[#64748B] leading-relaxed">
                    Operating more than three branches or deploying across a hospitality group? Talk directly with our team.
                  </p>
                </div>
                <div className="mt-6 space-y-2 border-t border-[#101820]/10 pt-4 text-sm">
                  <ZbLink to="/solutions" className="flex items-center justify-between py-1 font-medium text-[#101820] hover:text-[#64748B]">
                    <span>All Solutions</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </ZbLink>
                  <ZbLink to="/enterprise" className="flex items-center justify-between py-1 font-medium text-[#101820] hover:text-[#64748B]">
                    <span>Enterprise Rollouts</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </ZbLink>
                  <ZbLink to="/partners" className="flex items-center justify-between py-1 font-medium text-[#101820] hover:text-[#64748B]">
                    <span>Partner Program</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </ZbLink>
                </div>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Full-Screen Mobile Navigation Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#101820] text-[#F7F8F3] flex flex-col overflow-y-auto zb-dark-surface lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div className="flex items-center justify-between px-5 h-[72px] border-b border-white/10 shrink-0">
            <ZbLink to="/" ariaLabel="Zill Bill Home" className="inline-flex items-center min-h-[44px]">
              <BrandLogo variant="light" className="h-7 w-auto" />
            </ZbLink>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg border border-white/15 text-[#F7F8F3]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 px-5 py-6 space-y-6">
            <div>
              <p className="text-xs font-semibold text-[#C8F546] mb-3">Products</p>
              <div className="grid grid-cols-1 gap-1">
                {SUB_PRODUCTS.map((p) => (
                  <ZbLink
                    key={p.slug}
                    to={`/products/${p.slug}`}
                    className="flex items-center justify-between min-h-[44px] px-3 rounded-lg text-base font-medium text-[#F7F8F3] hover:bg-white/5"
                  >
                    <span>{p.name}</span>
                    <ArrowRight className="h-4 w-4 text-white/40" aria-hidden="true" />
                  </ZbLink>
                ))}
                <ZbLink
                  to="/platform"
                  className="flex items-center justify-between min-h-[44px] px-3 rounded-lg text-sm text-[#F7F8F3]/80 hover:bg-white/5"
                >
                  <span>Platform & Modules</span>
                  <ArrowRight className="h-4 w-4 text-white/40" aria-hidden="true" />
                </ZbLink>
              </div>
            </div>

            <div className="border-t border-white/10 pt-5">
              <p className="text-xs font-semibold text-[#C8F546] mb-3">Explore</p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { to: '/solutions', label: 'Solutions' },
                  { to: '/how-it-works', label: 'How It Works' },
                  { to: '/pricing', label: 'Pricing' },
                  { to: '/integrations', label: 'Integrations' },
                  { to: '/hardware', label: 'Hardware' },
                  { to: '/enterprise', label: 'Enterprise' },
                  { to: '/resources', label: 'Resources' },
                  { to: '/help', label: 'Help Center' },
                ].map((item) => (
                  <ZbLink
                    key={item.to}
                    to={item.to}
                    className="flex items-center min-h-[44px] px-3 rounded-lg bg-white/[0.04] text-sm font-medium text-[#F7F8F3]"
                  >
                    {item.label}
                  </ZbLink>
                ))}
              </div>
            </div>
          </div>

          <div className="p-5 border-t border-white/10 space-y-3 shrink-0">
            {session.authenticated ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    navigate(session.master_admin ? '/admin' : '/dashboard');
                  }}
                  className="w-full min-h-[48px] rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold"
                >
                  Open Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    void logout();
                  }}
                  className="w-full min-h-[48px] rounded-xl border border-white/20 text-sm font-semibold text-[#F7F8F3]"
                >
                  Log out
                </button>
              </>
            ) : (
              <>
                <ZbLink
                  to="/book-demo"
                  className="flex items-center justify-center w-full min-h-[48px] rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold"
                >
                  Book a Demo
                </ZbLink>
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    void startLogin();
                  }}
                  className="w-full min-h-[48px] rounded-xl border border-white/20 text-sm font-semibold text-[#F7F8F3]"
                >
                  Log in
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main id="main-content" className="flex-1">
        {children}
      </main>

      {/* Quiet Midnight Ink Footer */}
      <footer className="bg-[#101820] text-[#F7F8F3] border-t border-white/10 zb-dark-surface">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-4 space-y-4">
              <ZbLink to="/" ariaLabel="Zill Bill Home" className="inline-flex items-center">
                <BrandLogo variant="light" className="h-8 w-auto" />
              </ZbLink>
              <p className="text-sm text-[#F7F8F3]/75 leading-relaxed max-w-xs">
                Every Order. One System. Unified Restaurant Operating System built to take hospitality operations beyond billing.
              </p>
              <div className="text-xs text-[#F7F8F3]/60 space-y-1 pt-1">
                <p>
                  Contact:{' '}
                  <a
                    href={`mailto:${runtimeConfig.publicContactEmail}`}
                    className="text-[#F7F8F3]/90 underline underline-offset-4 hover:text-[#C8F546]"
                  >
                    {runtimeConfig.publicContactEmail}
                  </a>
                </p>
                <p>
                  Messaging integration:{' '}
                  <a
                    href="https://sendqon.rektrs.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#F7F8F3]/90 underline underline-offset-4 hover:text-[#C8F546]"
                  >
                    Sendqon
                  </a>
                </p>
              </div>
            </div>

            <div className="lg:col-span-2">
              <h3 className="text-xs font-semibold text-[#C8F546] mb-4">Products</h3>
              <ul className="space-y-2.5 text-sm text-[#F7F8F3]/75">
                {SUB_PRODUCTS.map((p) => (
                  <li key={p.slug}>
                    <ZbLink to={`/products/${p.slug}`} className="hover:text-[#F7F8F3] transition-colors">
                      {p.name}
                    </ZbLink>
                  </li>
                ))}
                <li>
                  <ZbLink to="/platform" className="hover:text-[#F7F8F3] transition-colors">
                    Platform
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/modules" className="hover:text-[#F7F8F3] transition-colors">
                    Modules
                  </ZbLink>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-2">
              <h3 className="text-xs font-semibold text-[#C8F546] mb-4">Solutions</h3>
              <ul className="space-y-2.5 text-sm text-[#F7F8F3]/75">
                {SOLUTIONS.map((s) => (
                  <li key={s.slug}>
                    <ZbLink to={`/solutions/${s.slug}`} className="hover:text-[#F7F8F3] transition-colors">
                      {s.name}
                    </ZbLink>
                  </li>
                ))}
                <li>
                  <ZbLink to="/enterprise" className="hover:text-[#F7F8F3] transition-colors">
                    Enterprise
                  </ZbLink>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-2">
              <h3 className="text-xs font-semibold text-[#C8F546] mb-4">Resources</h3>
              <ul className="space-y-2.5 text-sm text-[#F7F8F3]/75">
                <li>
                  <ZbLink to="/how-it-works" className="hover:text-[#F7F8F3] transition-colors">
                    How It Works
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/pricing" className="hover:text-[#F7F8F3] transition-colors">
                    Pricing
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/integrations" className="hover:text-[#F7F8F3] transition-colors">
                    Integrations
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/hardware" className="hover:text-[#F7F8F3] transition-colors">
                    Hardware
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/product-tours" className="hover:text-[#F7F8F3] transition-colors">
                    Product Tours
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/help" className="hover:text-[#F7F8F3] transition-colors">
                    Help Center
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/whats-new" className="hover:text-[#F7F8F3] transition-colors">
                    What&apos;s New
                  </ZbLink>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-2">
              <h3 className="text-xs font-semibold text-[#C8F546] mb-4">Company & Access</h3>
              <ul className="space-y-2.5 text-sm text-[#F7F8F3]/75">
                <li>
                  <ZbLink to="/about" className="hover:text-[#F7F8F3] transition-colors">
                    About
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/book-demo" className="hover:text-[#F7F8F3] transition-colors">
                    Book a Demo
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/contact" className="hover:text-[#F7F8F3] transition-colors">
                    Contact
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/partners" className="hover:text-[#F7F8F3] transition-colors">
                    Partners
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/support" className="hover:text-[#F7F8F3] transition-colors">
                    Support
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/t/rektrs" className="hover:text-[#F7F8F3] transition-colors">
                    Demo Tenant (Rektrs)
                  </ZbLink>
                </li>
                <li>
                  <ZbLink to="/admin" className="hover:text-[#F7F8F3] transition-colors">
                    Master Admin
                  </ZbLink>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 pt-8 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-[#F7F8F3]/60">
            <p>© {new Date().getFullYear()} Zill Bill. Unified Restaurant Operating System.</p>
            <div className="flex items-center gap-6">
              <ZbLink to="/privacy" className="hover:text-[#F7F8F3] transition-colors">
                Privacy Policy
              </ZbLink>
              <ZbLink to="/terms" className="hover:text-[#F7F8F3] transition-colors">
                Terms of Service
              </ZbLink>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
