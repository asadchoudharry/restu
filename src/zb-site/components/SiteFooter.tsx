import { Link } from 'react-router-dom';
import { BRAND_ASSETS } from '@zb/data/assets';
import { SITE_META } from '@zb/data/routes';
import { PWAInstallButton } from './PWAInstallButton';

const FOOTER_COLUMNS = [
  {
    title: 'Products',
    links: [
      { label: 'Zill Bill POS', to: '/products/pos' },
      { label: 'Zill Bill Connect', to: '/products/connect' },
      { label: 'Zill Bill Pay', to: '/products/pay' },
      { label: 'Zill Bill Kitchen', to: '/products/kitchen' },
      { label: 'Zill Bill Insights', to: '/products/insights' },
      { label: 'Platform Overview', to: '/platform' },
    ],
  },
  {
    title: 'Solutions',
    links: [
      { label: 'Full-Service Restaurants', to: '/solutions/full-service-dining' },
      { label: 'Cafés & Coffee Shops', to: '/solutions/cafes-bakeries' },
      { label: 'Quick-Service (QSR)', to: '/solutions/qsr-fast-casual' },
      { label: 'Cloud Kitchens', to: '/solutions/cloud-kitchens' },
      { label: 'Chains & Franchises', to: '/solutions/multi-branch-chains' },
      { label: 'Enterprise', to: '/enterprise' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'Live POS & KDS Sandbox', to: '/live-sandbox' },
      { label: 'Product Tours', to: '/product-tours' },
      { label: 'How It Works', to: '/how-it-works' },
      { label: 'Modules & App Store', to: '/modules' },
      { label: 'Integrations', to: '/integrations' },
      { label: 'Hardware Compatibility', to: '/hardware' },
      { label: 'Help Center', to: '/help' },
      { label: "What's New", to: '/whats-new' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About Zill Bill', to: '/about' },
      { label: 'Pricing', to: '/pricing' },
      { label: 'Book a Demo', to: '/book-demo' },
      { label: 'Contact', to: '/contact' },
      { label: 'Partners', to: '/partners' },
      { label: 'Support', to: '/support' },
      { label: 'Privacy Notice', to: '/privacy' },
      { label: 'Terms Notice', to: '/terms' },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="dark-surface bg-[#101820] text-white border-t border-white/10">
      <div className="zb-container py-16 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10">
          {/* Brand Identity Column */}
          <div className="lg:col-span-4 space-y-5">
            <Link to="/" aria-label="Zill Bill Home" className="inline-block">
              <img
                src={BRAND_ASSETS.logoReversedWhite}
                alt="Zill Bill"
                width={132}
                height={36}
                className="h-8 w-auto"
              />
            </Link>
            <p className="text-base font-semibold text-white">{SITE_META.tagline}</p>
            <p className="text-sm text-slate-400 leading-relaxed max-w-sm">
              Unified Restaurant Operating System and modular vertical ERP built by {SITE_META.companyLegal}—starting in Pakistan and architected for GCC and international restaurant operations.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-2.5 text-xs text-slate-400">
              <Link to="/login" className="text-white hover:text-[#C8F546] transition-colors font-medium">
                Workspace Log in
              </Link>
              <span aria-hidden="true">·</span>
              <Link to="/get-started" className="text-white hover:text-[#C8F546] transition-colors font-medium">
                Get Started
              </Link>
              <span aria-hidden="true">·</span>
              <span>Pakistan · GCC · Global</span>
              <PWAInstallButton variant="footer" />
            </div>
          </div>

          {/* 4 Structured Navigation Columns */}
          <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-8">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title}>
                <h2 className="text-xs font-semibold text-slate-300 tracking-wide mb-4">{col.title}</h2>
                <ul className="space-y-2.5">
                  {col.links.map((link) => (
                    <li key={link.to}>
                      <Link
                        to={link.to}
                        className="text-sm text-slate-400 hover:text-white transition-colors inline-block"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Legal Bar */}
        <div className="mt-14 pt-8 border-t border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs text-slate-400">
          <p>
            © {new Date().getFullYear()} {SITE_META.companyLegal}. All rights reserved. Zill Bill is a product of Rektrs.
          </p>
          <p className="md:text-right">
            Every Order. One System. · Unified Restaurant Operating System
          </p>
        </div>
      </div>
    </footer>
  );
}
