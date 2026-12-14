import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, ChevronDown, LogOut, Menu, X } from 'lucide-react';
import { BRAND_ASSETS, PRODUCT_ASSETS } from '@zb/data/assets';
import { PRODUCT_FAMILIES, type ProductId } from '@zb/data/products';
import { INDUSTRY_SOLUTIONS, ROLE_PROFILES } from '@zb/data/solutions';
import { useAuth } from '@zb/context/AuthContext';
import { getAppHref } from '@zb/lib/host';
import { PWAInstallButton } from './PWAInstallButton';

type MenuKey = 'products' | 'solutions' | 'resources' | null;

const RESOURCE_LINKS = [
  { label: 'Live POS & KDS Sandbox', summary: 'Try counter billing, KDS & 80mm fiscal receipts live', to: '/live-sandbox' },
  { label: 'Product Tours', summary: 'Interactive 3D studio & screen walkthroughs', to: '/product-tours' },
  { label: 'Integrations', summary: 'Fiscal, wallet, messaging & delivery plugins', to: '/integrations' },
  { label: 'Modules & App Store', summary: 'Operational modules, integrations & enterprise tools', to: '/modules' },
  { label: 'Hardware Compatibility', summary: 'POS terminals, KDS displays & printers', to: '/hardware' },
  { label: 'Help Center', summary: 'Operational guides & setup documentation', to: '/help' },
  { label: "What's New", summary: 'Latest platform releases and product updates', to: '/whats-new' },
  { label: 'About Zill Bill', summary: 'Company mission & platform principles', to: '/about' },
];

export function SiteHeader() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, logout } = useAuth();
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const [hoveredProduct, setHoveredProduct] = useState<ProductId | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileAccordion, setMobileAccordion] = useState<MenuKey>('products');
  const [scrolled, setScrolled] = useState(false);

  const handleOpenDashboard = () => {
    const dest = getAppHref(session.master_admin ? '/admin' : '/dashboard');
    if (dest.startsWith('http')) {
      window.location.assign(dest);
      return;
    }
    navigate(dest);
  };

  const handleDirectLogin = () => {
    const dest = getAppHref('/login');
    if (dest.startsWith('http')) {
      window.location.assign(dest);
      return;
    }
    navigate(dest);
  };

  const headerRef = useRef<HTMLElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const triggerRefs = useRef<Record<'products' | 'solutions' | 'resources', HTMLButtonElement | null>>({
    products: null,
    solutions: null,
    resources: null,
  });

  // Close menus on route change
  useEffect(() => {
    setOpenMenu(null);
    setMobileOpen(false);
    setHoveredProduct(null);
  }, [pathname]);

  // Sticky scroll elevation
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Lock body scroll when mobile drawer is open
  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  // Outside click and Escape dismissal with focus restoration
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openMenu) {
          const prevMenu = openMenu;
          setOpenMenu(null);
          triggerRefs.current[prevMenu]?.focus();
        } else if (mobileOpen) {
          setMobileOpen(false);
        }
      }
    };

    const onPointerDown = (e: MouseEvent) => {
      if (openMenu && headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [openMenu, mobileOpen]);

  const cancelCloseTimer = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenMenu(null);
      setHoveredProduct(null);
    }, 180);
  };

  const openDesktopMenu = (menu: Exclude<MenuKey, null>) => {
    cancelCloseTimer();
    setOpenMenu(menu);
  };

  const toggleDesktopMenu = (menu: Exclude<MenuKey, null>) => {
    cancelCloseTimer();
    setOpenMenu((prev) => (prev === menu ? null : menu));
  };

  const activePreviewAsset = hoveredProduct
    ? PRODUCT_ASSETS[PRODUCT_FAMILIES.find((p) => p.id === hoveredProduct)?.megaMenuAssetId ?? 'J07']
    : PRODUCT_ASSETS.J07;

  const activePreviewTitle = hoveredProduct
    ? PRODUCT_FAMILIES.find((p) => p.id === hoveredProduct)?.name ?? 'Five products. One powerful system.'
    : 'Five products. One powerful system.';

  const activePreviewSubtitle = hoveredProduct
    ? PRODUCT_FAMILIES.find((p) => p.id === hoveredProduct)?.navSummary ?? ''
    : 'POS, Connect, Pay, Kitchen, and Insights unified in one system.';

  return (
    <header
      ref={headerRef}
      onMouseLeave={scheduleClose}
      className={`sticky top-0 z-50 w-full transition-[background-color,border-color,box-shadow] duration-200 ${
        scrolled || openMenu
          ? 'bg-[#F7F8F3]/95 backdrop-blur-md border-b border-[#101820]/10 shadow-[0_6px_24px_rgba(16,24,32,0.05)]'
          : 'bg-[#F7F8F3]/90 backdrop-blur-sm border-b border-transparent'
      }`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[70] focus:px-4 focus:py-2 focus:bg-[#101820] focus:text-[#C8F546] focus:rounded-lg focus:text-sm focus:font-semibold"
      >
        Skip to main content
      </a>

      <div className="zb-container h-16 lg:h-[74px] flex items-center justify-between gap-6 lg:gap-8">
        {/* Zone 1: Approved Brand Logo */}
        <Link
          to="/"
          aria-label="Zill Bill Home"
          className="inline-flex items-center shrink-0 focus-visible:rounded-md"
        >
          <img
            src={BRAND_ASSETS.logoPrimary}
            alt="Zill Bill"
            width={118}
            height={32}
            className="h-7 lg:h-8 w-auto"
          />
        </Link>

        {/* Zone 2: Primary Desktop Navigation */}
        <nav aria-label="Primary" className="hidden lg:flex items-center gap-1 xl:gap-2">
          {/* Products trigger */}
          <div onMouseEnter={() => openDesktopMenu('products')}>
            <button
              ref={(el) => {
                triggerRefs.current.products = el;
              }}
              type="button"
              aria-expanded={openMenu === 'products'}
              aria-controls="mega-menu-products"
              onClick={() => toggleDesktopMenu('products')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                openMenu === 'products' || pathname.startsWith('/products') || pathname === '/platform'
                  ? 'text-[#101820] bg-[#101820]/[0.05]'
                  : 'text-[#101820]/80 hover:text-[#101820] hover:bg-[#101820]/[0.04]'
              }`}
            >
              <span>Products</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  openMenu === 'products' ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Solutions trigger */}
          <div onMouseEnter={() => openDesktopMenu('solutions')}>
            <button
              ref={(el) => {
                triggerRefs.current.solutions = el;
              }}
              type="button"
              aria-expanded={openMenu === 'solutions'}
              aria-controls="mega-menu-solutions"
              onClick={() => toggleDesktopMenu('solutions')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                openMenu === 'solutions' || pathname.startsWith('/solutions') || pathname === '/enterprise'
                  ? 'text-[#101820] bg-[#101820]/[0.05]'
                  : 'text-[#101820]/80 hover:text-[#101820] hover:bg-[#101820]/[0.04]'
              }`}
            >
              <span>Solutions</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  openMenu === 'solutions' ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>
          </div>

          <Link
            to="/how-it-works"
            onMouseEnter={() => setOpenMenu(null)}
            className={`px-3.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              pathname === '/how-it-works'
                ? 'text-[#101820] bg-[#101820]/[0.05]'
                : 'text-[#101820]/80 hover:text-[#101820] hover:bg-[#101820]/[0.04]'
            }`}
          >
            How It Works
          </Link>

          <Link
            to="/pricing"
            onMouseEnter={() => setOpenMenu(null)}
            className={`px-3.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              pathname === '/pricing'
                ? 'text-[#101820] bg-[#101820]/[0.05]'
                : 'text-[#101820]/80 hover:text-[#101820] hover:bg-[#101820]/[0.04]'
            }`}
          >
            Pricing
          </Link>

          {/* Resources trigger */}
          <div onMouseEnter={() => openDesktopMenu('resources')}>
            <button
              ref={(el) => {
                triggerRefs.current.resources = el;
              }}
              type="button"
              aria-expanded={openMenu === 'resources'}
              aria-controls="mega-menu-resources"
              onClick={() => toggleDesktopMenu('resources')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                openMenu === 'resources' ||
                ['/resources', '/product-tours', '/live-sandbox', '/integrations', '/modules', '/hardware', '/help', '/whats-new'].includes(
                  pathname
                )
                  ? 'text-[#101820] bg-[#101820]/[0.05]'
                  : 'text-[#101820]/80 hover:text-[#101820] hover:bg-[#101820]/[0.04]'
              }`}
            >
              <span>Resources</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  openMenu === 'resources' ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>
          </div>
        </nav>

        {/* Zone 3: Session-Aware Actions */}
        <div className="hidden lg:flex items-center gap-4 shrink-0">
          {session.authenticated ? (
            <>
              <button
                type="button"
                onClick={handleOpenDashboard}
                className="inline-flex items-center justify-center min-h-[44px] px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-2.5 py-2 text-sm font-medium text-[#101820]/85 hover:text-[#101820] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span>Log out</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleDirectLogin}
                className="min-h-[44px] text-sm font-medium text-[#101820]/85 hover:text-[#101820] transition-colors whitespace-nowrap shrink-0 px-2.5 py-2 cursor-pointer"
              >
                Log in
              </button>
              <Link
                to="/book-demo"
                className="inline-flex items-center justify-center min-h-[44px] px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors whitespace-nowrap shrink-0"
              >
                Book a Demo
              </Link>
            </>
          )}
        </div>

        {/* Mobile Controls (Compact single bar <= 64px, 44px touch targets) */}
        <div className="flex lg:hidden items-center gap-2 shrink-0">
          {session.authenticated ? (
            <button
              type="button"
              onClick={handleOpenDashboard}
              className="inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] rounded-lg border border-[#101820]/15 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Dashboard
            </button>
          ) : (
            <Link
              to="/book-demo"
              className="inline-flex items-center justify-center min-h-[44px] px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] rounded-lg border border-[#101820]/15 whitespace-nowrap shrink-0"
            >
              Book a Demo
            </Link>
          )}
          <button
            type="button"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation-drawer"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex items-center justify-center w-11 h-11 rounded-lg text-[#101820] hover:bg-[#101820]/5 transition-colors cursor-pointer"
          >
            {mobileOpen ? <X className="w-5 h-5" aria-hidden="true" /> : <Menu className="w-5 h-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Desktop Mega Menu: Products */}
      {openMenu === 'products' && (
        <div
          id="mega-menu-products"
          onMouseEnter={cancelCloseTimer}
          onMouseLeave={scheduleClose}
          className="hidden lg:block absolute left-0 right-0 top-full bg-[#FFFFFF] border-b border-[#101820]/12 shadow-[0_24px_48px_rgba(16,24,32,0.10)]"
        >
          <div className="zb-container py-8 grid grid-cols-12 gap-8 items-stretch">
            <div className="col-span-6 flex flex-col justify-between">
              <div>
                <p className="text-xs font-medium text-[#64748B] mb-4">
                  Five products · One connected restaurant system
                </p>
                <ul className="divide-y divide-[#101820]/8">
                  {PRODUCT_FAMILIES.map((product) => (
                    <li key={product.id}>
                      <Link
                        to={product.slug}
                        onMouseEnter={() => setHoveredProduct(product.id)}
                        onFocus={() => setHoveredProduct(product.id)}
                        className="group flex items-center justify-between gap-4 py-3.5 px-3 -mx-3 rounded-lg hover:bg-[#F7F8F3] transition-colors"
                      >
                        <div>
                          <div className="text-sm font-semibold text-[#101820] group-hover:text-[#101820]">
                            {product.name}
                          </div>
                          <div className="text-xs text-[#64748B] mt-0.5">{product.navSummary}</div>
                        </div>
                        <ArrowRight
                          className="w-4 h-4 text-[#64748B] group-hover:text-[#101820] group-hover:translate-x-0.5 transition-all shrink-0"
                          aria-hidden="true"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="pt-5 mt-4 border-t border-[#101820]/10 flex items-center gap-6 text-xs font-medium">
                <Link to="/products" className="text-[#101820] hover:underline">
                  All products overview
                </Link>
                <Link to="/modules" className="text-[#101820] hover:underline">
                  Operqon App Store & modules
                </Link>
                <Link to="/integrations" className="text-[#101820] hover:underline">
                  Fiscal & payment plugins
                </Link>
              </div>
            </div>

            <div className="col-span-6 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 p-6 flex flex-col justify-between">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-lg font-bold text-[#101820]">{activePreviewTitle}</h3>
                  <p className="text-xs text-[#64748B] mt-1">{activePreviewSubtitle}</p>
                </div>
                <Link
                  to="/platform"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] px-3.5 py-2 rounded-lg whitespace-nowrap shrink-0 transition-colors"
                >
                  <span>Explore the platform</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>

              <div className="mt-5 aspect-[16/9] w-full flex items-center justify-center">
                <img
                  src={activePreviewAsset.src}
                  alt={activePreviewAsset.alt}
                  width={activePreviewAsset.width}
                  height={activePreviewAsset.height}
                  className="w-full h-full object-contain transition-opacity duration-200"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Mega Menu: Solutions */}
      {openMenu === 'solutions' && (
        <div
          id="mega-menu-solutions"
          onMouseEnter={cancelCloseTimer}
          onMouseLeave={scheduleClose}
          className="hidden lg:block absolute left-0 right-0 top-full bg-[#FFFFFF] border-b border-[#101820]/12 shadow-[0_24px_48px_rgba(16,24,32,0.10)]"
        >
          <div className="zb-container py-8 grid grid-cols-12 gap-8">
            <div className="col-span-7">
              <div className="flex items-center justify-between mb-4">
                <p className="text-xs font-medium text-[#64748B]">By business type</p>
                <Link to="/solutions" className="text-xs font-semibold text-[#101820] hover:underline">
                  View all solutions
                </Link>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {INDUSTRY_SOLUTIONS.map((solution) => (
                  <Link
                    key={solution.slug}
                    to={`/solutions/${solution.slug}`}
                    className="group p-3 rounded-lg hover:bg-[#F7F8F3] transition-colors"
                  >
                    <div className="text-sm font-semibold text-[#101820]">{solution.shortName}</div>
                    <div className="text-xs text-[#64748B] mt-1 line-clamp-2">{solution.tagline}</div>
                  </Link>
                ))}
              </div>
            </div>

            <div className="col-span-5 border-l border-[#101820]/10 pl-8 flex flex-col justify-between">
              <div>
                <p className="text-xs font-medium text-[#64748B] mb-4">By business role</p>
                <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
                  {ROLE_PROFILES.map((role) => (
                    <li key={role.id}>
                      <Link
                        to={`/solutions#role-${role.id}`}
                        className="block py-2 px-2.5 -mx-2.5 rounded-lg hover:bg-[#F7F8F3] transition-colors"
                      >
                        <div className="text-sm font-medium text-[#101820]">{role.role}</div>
                        <div className="text-[11px] text-[#64748B] truncate">{role.surface}</div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 p-4 rounded-xl bg-[#101820] text-white flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">Operating multiple branches?</div>
                  <div className="text-xs text-slate-300 mt-0.5">
                    Central kitchen, franchise control & command center.
                  </div>
                </div>
                <Link
                  to="/enterprise"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] px-3 py-2 rounded-lg whitespace-nowrap shrink-0 transition-colors"
                >
                  <span>Enterprise</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Dropdown: Resources */}
      {openMenu === 'resources' && (
        <div
          id="mega-menu-resources"
          onMouseEnter={cancelCloseTimer}
          onMouseLeave={scheduleClose}
          className="hidden lg:block absolute left-0 right-0 top-full bg-[#FFFFFF] border-b border-[#101820]/12 shadow-[0_24px_48px_rgba(16,24,32,0.10)]"
        >
          <div className="zb-container py-7 grid grid-cols-12 gap-8 items-start">
            <div className="col-span-8 grid grid-cols-2 gap-2">
              {RESOURCE_LINKS.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="p-3 rounded-lg hover:bg-[#F7F8F3] transition-colors"
                >
                  <div className="text-sm font-semibold text-[#101820]">{item.label}</div>
                  <div className="text-xs text-[#64748B] mt-0.5">{item.summary}</div>
                </Link>
              ))}
            </div>
            <div className="col-span-4 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 p-5">
              <p className="text-xs font-medium text-[#64748B]">Resources Hub</p>
              <h3 className="text-base font-bold text-[#101820] mt-1">
                Verify how Zill Bill fits your restaurant before switching.
              </h3>
              <p className="text-xs text-[#64748B] mt-2 leading-relaxed">
                Explore hardware specifications, operational guides, and step-by-step integration setup.
              </p>
              <Link
                to="/resources"
                className="inline-flex items-center gap-1.5 mt-4 text-xs font-semibold text-[#101820] hover:underline"
              >
                <span>Open Resources Hub</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Independently Art-Directed Full-Screen Mobile Navigation Drawer */}
      {mobileOpen && (
        <div
          id="mobile-navigation-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          className="lg:hidden fixed inset-0 top-16 z-50 bg-[#F7F8F3] overflow-y-auto border-t border-[#101820]/10"
        >
          <div className="px-5 py-6 pb-20 space-y-2">
            {/* Products Accordion */}
            <div className="border-b border-[#101820]/10 pb-2">
              <button
                type="button"
                aria-expanded={mobileAccordion === 'products'}
                onClick={() => setMobileAccordion(mobileAccordion === 'products' ? null : 'products')}
                className="w-full flex items-center justify-between py-3.5 text-base font-semibold text-[#101820]"
              >
                <span>Products</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${mobileAccordion === 'products' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {mobileAccordion === 'products' && (
                <div className="pb-3 space-y-1">
                  {PRODUCT_FAMILIES.map((p) => (
                    <Link
                      key={p.id}
                      to={p.slug}
                      className="block py-2.5 px-3 rounded-lg hover:bg-white transition-colors"
                    >
                      <div className="text-sm font-semibold text-[#101820]">{p.name}</div>
                      <div className="text-xs text-[#64748B]">{p.navSummary}</div>
                    </Link>
                  ))}
                  <Link
                    to="/platform"
                    className="inline-flex items-center gap-1.5 py-2.5 px-3 text-sm font-semibold text-[#101820]"
                  >
                    <span>Explore the platform</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>

            {/* Solutions Accordion */}
            <div className="border-b border-[#101820]/10 pb-2">
              <button
                type="button"
                aria-expanded={mobileAccordion === 'solutions'}
                onClick={() => setMobileAccordion(mobileAccordion === 'solutions' ? null : 'solutions')}
                className="w-full flex items-center justify-between py-3.5 text-base font-semibold text-[#101820]"
              >
                <span>Solutions</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${mobileAccordion === 'solutions' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {mobileAccordion === 'solutions' && (
                <div className="pb-3 grid grid-cols-2 gap-1.5">
                  {INDUSTRY_SOLUTIONS.map((s) => (
                    <Link
                      key={s.slug}
                      to={`/solutions/${s.slug}`}
                      className="py-2.5 px-3 rounded-lg text-sm font-medium text-[#101820] hover:bg-white"
                    >
                      {s.shortName}
                    </Link>
                  ))}
                  <Link
                    to="/enterprise"
                    className="col-span-2 mt-2 py-2.5 px-3 rounded-lg text-sm font-semibold bg-[#101820] text-[#C8F546]"
                  >
                    Enterprise & Multi-Branch →
                  </Link>
                </div>
              )}
            </div>

            <Link
              to="/how-it-works"
              className="block py-3.5 border-b border-[#101820]/10 text-base font-semibold text-[#101820]"
            >
              How It Works
            </Link>

            <Link
              to="/pricing"
              className="block py-3.5 border-b border-[#101820]/10 text-base font-semibold text-[#101820]"
            >
              Pricing
            </Link>

            {/* Resources Accordion */}
            <div className="border-b border-[#101820]/10 pb-2">
              <button
                type="button"
                aria-expanded={mobileAccordion === 'resources'}
                onClick={() => setMobileAccordion(mobileAccordion === 'resources' ? null : 'resources')}
                className="w-full flex items-center justify-between py-3.5 text-base font-semibold text-[#101820]"
              >
                <span>Resources</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${mobileAccordion === 'resources' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {mobileAccordion === 'resources' && (
                <div className="pb-3 space-y-1">
                  {RESOURCE_LINKS.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="block py-2.5 px-3 rounded-lg text-sm font-medium text-[#101820] hover:bg-white"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Bottom Actions */}
            <div className="pt-6 space-y-3">
              {session.authenticated ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      handleOpenDashboard();
                    }}
                    className="w-full min-h-[44px] inline-flex items-center justify-center py-3 px-5 text-sm font-semibold text-[#101820] bg-[#C8F546] rounded-lg border border-[#101820]/15 cursor-pointer"
                  >
                    Open Dashboard
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      void logout();
                    }}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-3 px-5 text-sm font-semibold text-[#101820] bg-white rounded-lg border border-[#101820]/15 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" aria-hidden="true" />
                    <span>Log out</span>
                  </button>
                </>
              ) : (
                <>
                  <Link
                    to="/book-demo"
                    className="w-full min-h-[44px] inline-flex items-center justify-center py-3 px-5 text-sm font-semibold text-[#101820] bg-[#C8F546] rounded-lg border border-[#101820]/15"
                  >
                    Book a Demo
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      handleDirectLogin();
                    }}
                    className="w-full min-h-[44px] inline-flex items-center justify-center py-3 px-5 text-sm font-semibold text-[#101820] bg-white rounded-lg border border-[#101820]/15 cursor-pointer"
                  >
                    Log in
                  </button>
                </>
              )}
              <PWAInstallButton variant="drawer" />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
