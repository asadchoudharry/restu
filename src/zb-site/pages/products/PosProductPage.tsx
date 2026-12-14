import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { FAQAccordion } from '@zb/components/FAQAccordion';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { HeroEcosystemStage } from '@zb/components/three/SceneStage';
import { PRODUCT_MAP } from '@zb/data/products';

const POS_GALLERY = [
  {
    id: 'order-entry',
    label: 'Counter Order Entry',
    assetId: '01',
    title: 'High-contrast daylight till built for peak queues',
    body: 'Category tabs, persistent barcode search, required and optional modifier groups, hold/recall queues, and instant 86 availability controls stay within one thumb reach.',
  },
  {
    id: 'open-shift',
    label: 'Open Shift Float',
    assetId: '16',
    title: 'Sequential Shift #N opening accountability',
    body: 'Every till opens sequentially after the previous immutable Z-report, recording the opening cash float and active cashier Staff PIN.',
  },
  {
    id: 'blind-close',
    label: 'Blind Close-Z',
    assetId: '17',
    title: 'Anti-fraud blind denomination counting',
    body: 'Cashiers enter physical note and coin counts without seeing expected totals. Variances require reason codes and post straight to a balanced double-entry journal.',
  },
  {
    id: 'multi-tender',
    label: 'Multi-Tender Checkout',
    assetId: '06',
    title: 'Cash, external card recording, gift cards & splits',
    body: 'Server-computed integer minor-unit math ensures exact change calculations and routes every tender to its clearing ledger account.',
  },
  {
    id: 'offline-queue',
    label: 'Offline Edge Bridge',
    assetId: '18',
    title: 'Local LAN queuing during ISP outages',
    body: 'Counter orders and cash settlements keep running locally with causal outbox sequence IDs that replay idempotently on reconnect.',
  },
];

export default function PosProductPage() {
  const product = PRODUCT_MAP.pos;
  const [activeSlide, setActiveSlide] = useState(0);
  const [heroView, setHeroView] = useState<'3d' | 'photo'>('3d');
  const currentSlide = POS_GALLERY[activeSlide];

  return (
    <div>
      {/* 1. Product Hero */}
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 zb-hero-backdrop">
        <div className="zb-container">
          <Breadcrumbs currentPath="/products/pos" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <img src={product.lockupSvg} alt={product.name} height={28} className="h-7 w-auto" />
              <h1 className="text-page-display text-[#101820]">{product.heroHeadline}</h1>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">{product.heroSubheadline}</p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  to="/book-demo?product=POS"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Book a POS Demo</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <a
                  href="#pos-tour"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Inspect POS Screens</span>
                </a>
              </div>
            </div>
            <div className="lg:col-span-7 space-y-3">
              <div className="flex justify-end">
                <div
                  role="tablist"
                  aria-label="POS hero view"
                  className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#101820]/6 border border-[#101820]/10"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={heroView === '3d'}
                    onClick={() => setHeroView('3d')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      heroView === '3d' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                    }`}
                  >
                    Interactive 3D Terminal
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={heroView === 'photo'}
                    onClick={() => setHeroView('photo')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      heroView === 'photo' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                    }`}
                  >
                    Product Visual
                  </button>
                </div>
              </div>
              {heroView === '3d' ? (
                <HeroEcosystemStage
                  theme="light"
                  initialPreset="pos"
                  heightClass="h-[390px] sm:h-[460px]"
                  badgeText="3D Counter POS Terminal · Drag to Inspect"
                />
              ) : (
                <ProductVisual assetId="J02" priority frame="none" />
              )}
            </div>
          </div>

          {/* Anchor Sub-Nav */}
          <nav aria-label="Zill Bill POS sections" className="mt-10 pt-5 border-t border-[#101820]/10 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-[#64748B]">
            <a href="#pos-tour" className="hover:text-[#101820]">Interactive Tour</a>
            <a href="#pos-workflows" className="hover:text-[#101820]">Counter & Menu Workflows</a>
            <a href="#pos-shifts" className="hover:text-[#101820]">Shifts & Blind Close-Z</a>
            <a href="#pos-udhaar" className="hover:text-[#101820]">Checkout & Udhaar</a>
            <a href="#pos-offline" className="hover:text-[#101820]">Offline Continuity</a>
            <a href="#pos-hardware" className="hover:text-[#101820]">Hardware</a>
            <a href="#pos-faq" className="hover:text-[#101820]">FAQ</a>
          </nav>
        </div>
      </section>

      {/* 2. Interactive POS Screen Gallery */}
      <section id="pos-tour" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-8">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Interactive POS Screen Tour</p>
            <h2 className="text-section-display text-[#101820]">Every screen a cashier touches—designed for zero friction.</h2>
          </div>

          <div role="tablist" aria-label="POS interface screens" className="flex flex-wrap gap-2">
            {POS_GALLERY.map((slide, idx) => (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={idx === activeSlide}
                onClick={() => setActiveSlide(idx)}
                className={`px-4 py-2.5 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  idx === activeSlide
                    ? 'bg-[#101820] text-white'
                    : 'bg-[#F7F8F3] text-[#475569] hover:text-[#101820] border border-[#101820]/10'
                }`}
              >
                {slide.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 p-6 sm:p-8">
            <div className="lg:col-span-4 space-y-4">
              <p className="font-mono-tabular text-xs text-[#64748B]">
                0{activeSlide + 1} / 0{POS_GALLERY.length}
              </p>
              <h3 className="text-subsection-display text-[#101820]">{currentSlide.title}</h3>
              <p className="text-sm sm:text-base text-[#475569] leading-relaxed">{currentSlide.body}</p>
            </div>
            <div className="lg:col-span-8">
              <ProductVisual assetId={currentSlide.assetId} frame="screen" />
            </div>
          </div>
        </div>
      </section>

      {/* 3 & 4. Menu, Order Entry & Counter Workflows */}
      <section id="pos-workflows" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-5 space-y-4">
            <p className="text-xs font-medium text-[#64748B]">Menu & Counter Ergonomics</p>
            <h2 className="text-section-display text-[#101820]">Glare-free daylight interface engineered for 48px+ touch accuracy.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Zill Bill POS renders in a crisp Daylight Light Mode (#F8FAFC with #059669 Emerald primary actions) so cashiers read modifiers and totals clearly under sunny storefront windows without mis-taps.
            </p>
          </div>
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
            {[
              {
                title: 'Base Menu & Branch Overrides',
                body: 'Organize categories, required/optional modifier groups, and branch-specific pricing from one centralized catalog.',
              },
              {
                title: 'Hold, Recall & Barcode Search',
                body: 'Park paused counter orders instantly, recall them in one tap, and scan packaged retail items with persistent barcode search.',
              },
              {
                title: 'Instant 86 / Sold-Out Toggle',
                body: 'Disable depleted dishes immediately across counter tills so cashiers never promise unavailable items during rush hour.',
              },
              {
                title: 'Audited Discounts & Voids',
                body: 'Apply line or bill discounts with manager-PIN approval rules—every override is permanently recorded in the audit log.',
              },
            ].map((card) => (
              <div key={card.title} className="p-6 rounded-2xl bg-white border border-[#101820]/10 space-y-2">
                <h3 className="text-base font-bold text-[#101820]">{card.title}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{card.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. Shift & Blind Close-Z Control */}
      <section id="pos-shifts" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Financial & Shift Controls</p>
            <h2 className="text-section-display text-[#101820]">Sequential shift discipline and blind cash counts.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Eliminate end-of-day drawer guesswork. Cashiers sign in via personal Staff PINs, declare opening floats sequentially, run mid-shift X-reports, and count physical denominations completely blind at close.
            </p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-4">
              <ProductVisual assetId="16" frame="screen" />
              <h3 className="text-lg font-bold text-[#101820]">Sequential Shift #N & Opening Float</h3>
              <p className="text-sm text-[#475569] leading-relaxed">
                Every till shift increments sequentially against the prior Z-report, linking opening cash float, petty-cash payouts, and cashier identity into an unbroken audit chain.
              </p>
            </div>
            <div className="space-y-4">
              <ProductVisual assetId="17" frame="screen" />
              <h3 className="text-lg font-bold text-[#101820]">Blind Close-Z Denomination Counter</h3>
              <p className="text-sm text-[#475569] leading-relaxed">
                Expected system cash stays hidden until the cashier submits note and coin counts. Any variance requires a reason code and locks an immutable Z-snapshot tied to a balanced ledger journal.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 6 & 7. Multi-Tender Checkout & Customer Udhaar */}
      <section id="pos-udhaar" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Checkout & Credit Controls</p>
            <h2 className="text-section-display text-[#101820]">Multi-tender settlement and structured customer udhaar.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Accept cash with automatic change calculation, record external bank card slips, redeem gift cards, or split payments across multiple tenders—all computed on the server in integer minor units.
            </p>
            <ul className="space-y-2.5 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Customer directory with enforced credit limits to protect outstanding receivables.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Standalone due collection settles udhaar balances straight back into cash and clearing accounts.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Expand effortlessly into Corporate Khata for monthly B2B client invoicing and department limits.</span>
              </li>
            </ul>
            <Link to="/products/pay" className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline">
              <span>Explore Zill Bill Pay & Split Billing</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
          <div className="lg:col-span-7">
            <ProductVisual assetId="06" frame="screen" />
          </div>
        </div>
      </section>

      {/* 8. Offline Continuity */}
      <section id="pos-offline" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 order-2 lg:order-1">
            <ProductVisual assetId="18" frame="screen" />
          </div>
          <div className="lg:col-span-5 order-1 lg:order-2 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Local Edge Bridge · Offline Continuity</p>
            <h2 className="text-section-display text-[#101820]">Built for real-world connectivity drops.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Local offline queuing runs via the Local Edge Bridge so counter cash orders and thermal receipts keep moving seamlessly when your ISP goes down.
            </p>
            <ul className="space-y-2.5 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Pre-synced menu, tax, and customer snapshots power local order creation.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Causal idempotent outbox replay reconciles Shift → Orders → Payments → Stock → Close-Z on reconnect.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Online-only payment plugins fail closed safely offline; offline udhaar obeys a strict credit buffer cap.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 9 & 10. Hardware Summary & Related Products */}
      <section id="pos-hardware" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-6 p-7 rounded-2xl bg-white border border-[#101820]/10 space-y-4">
            <p className="text-xs font-medium text-[#64748B]">Hardware Compatibility</p>
            <h2 className="text-subsection-display text-[#101820]">Runs on commercial touch tills and modern tablets.</h2>
            <p className="text-sm text-[#475569] leading-relaxed">
              Pair a Windows, Linux, or Android touch terminal (1280×800+ resolution) with standard 58mm/80mm ESC/POS thermal receipt printers, RJ11 cash drawers, and USB HID barcode scanners.
            </p>
            <Link to="/hardware" className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline">
              <span>View full Hardware Compatibility guide</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
          <div className="lg:col-span-6 p-7 rounded-2xl bg-white border border-[#101820]/10 space-y-4">
            <p className="text-xs font-medium text-[#64748B]">Connected Zill Bill Products</p>
            <h2 className="text-subsection-display text-[#101820]">Expand cleanly from your counter.</h2>
            <div className="divide-y divide-[#101820]/10">
              {product.relatedIds.map((rid) => {
                const rel = PRODUCT_MAP[rid];
                return (
                  <Link
                    key={rid}
                    to={rel.slug}
                    className="py-3 flex items-center justify-between gap-4 hover:text-[#101820] group"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#101820]">{rel.name}</div>
                      <div className="text-xs text-[#64748B]">{rel.navSummary}</div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#64748B] group-hover:text-[#101820]" aria-hidden="true" />
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 11. Product FAQ */}
      <section id="pos-faq" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Zill Bill POS FAQ</p>
            <h2 className="text-section-display text-[#101820]">Common counter POS questions.</h2>
          </div>
          <div className="lg:col-span-8">
            <FAQAccordion items={product.faqs} />
          </div>
        </div>
      </section>

      {/* 12. Demo CTA */}
      <ConversionPanel
        headline="See Zill Bill POS running your menu and shifts."
        defaultPlan="Starter / POS Core"
        submitLabel="Book a POS Demo"
      />
    </div>
  );
}
