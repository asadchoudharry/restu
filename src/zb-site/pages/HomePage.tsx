import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { ProductVisual } from '@zb/components/ProductVisual';
import { WorkflowExplorer } from '@zb/components/WorkflowExplorer';
import { ServiceExceptionSwitcher } from '@zb/components/ServiceExceptionSwitcher';
import { FAQAccordion } from '@zb/components/FAQAccordion';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { PosKdsSandbox } from '@zb/components/PosKdsSandbox';
import { RevealSection } from '@zb/components/RevealSection';
import { HeroEcosystemStage, ModularStackStage } from '@zb/components/three/SceneStage';
import { PRODUCT_MAP } from '@zb/data/products';
import { INTEGRATION_PLUGINS, MODULE_NAME_MAP } from '@zb/data/modules';
import { INDUSTRY_SOLUTIONS } from '@zb/data/solutions';
import { HOMEPAGE_FAQS } from '@zb/data/workflows';

const OPERATIONAL_CHALLENGES = [
  {
    index: '01',
    title: 'Disconnected ordering channels',
    detail:
      'Counter walk-ins, dine-in tables, phone orders, and delivery apps run on separate screens—forcing staff to re-key tickets and creating constant pricing or stock drift.',
  },
  {
    index: '02',
    title: 'Front-of-house and kitchen miscommunication',
    detail:
      'Handwritten slips get lost at the pass, Urdu/English spice notes are misread, and quick sides sit cold while grilled mains are still cooking.',
  },
  {
    index: '03',
    title: 'Manual stock, Mandi runs, and cash tracking',
    detail:
      'Daily produce purchases happen in cash outside the POS, recipe depletion sits in spreadsheets, and open cash drawers hide end-of-shift variances.',
  },
  {
    index: '04',
    title: 'Inconsistent reporting across branches',
    detail:
      'Owners wait days for manual spreadsheets to compare branch sales, tenders, food cost, and void activity across locations.',
  },
  {
    index: '05',
    title: 'Service disruption when internet drops',
    detail:
      'Cloud-only browser tills stall during ISP outages instead of queuing local counter tickets cleanly and syncing automatically on reconnect.',
  },
];

const FEATURED_INDUSTRIES = [
  'restaurants',
  'cafes',
  'quick-service',
  'fine-dining',
  'cloud-kitchens',
  'chains',
] as const;

export default function HomePage() {
  const pos = PRODUCT_MAP.pos;
  const connect = PRODUCT_MAP.connect;
  const pay = PRODUCT_MAP.pay;
  const kitchen = PRODUCT_MAP.kitchen;
  const insights = PRODUCT_MAP.insights;
  const [heroMode, setHeroMode] = useState<'3d' | 'sandbox' | 'visual'>('3d');
  const [archMode, setArchMode] = useState<'3d' | 'visual'>('3d');

  return (
    <div>
      {/* SECTION 01 — HERO */}
      <section className="pt-10 sm:pt-14 lg:pt-16 pb-12 sm:pb-16 lg:pb-24 zb-hero-backdrop">
        <div className="zb-container">
          <div className="max-w-4xl mx-auto text-center zb-enter">
            <p className="text-xs sm:text-sm font-medium text-[#64748B] mb-4">
              Unified Restaurant Operating System · Beyond Billing
            </p>
            <h1 className="text-hero-display text-[#101820]">Every order. One system.</h1>
            <p className="mt-5 text-base sm:text-lg lg:text-xl text-[#475569] leading-relaxed max-w-2xl mx-auto">
              Run your counter, kitchen, staff, payments, and restaurant operations through one connected modular platform.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
              <Link
                to="/book-demo"
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm sm:text-base font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors whitespace-nowrap"
              >
                <span>Book a Demo</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/platform"
                className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm sm:text-base font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors whitespace-nowrap"
              >
                <span>Explore the Platform</span>
              </Link>
            </div>
          </div>

          <div className="mt-10 sm:mt-12 lg:mt-14 max-w-6xl mx-auto space-y-4 zb-enter-delay-1">
            <div className="flex justify-center">
              <div
                role="tablist"
                aria-label="Hero showcase view"
                className="inline-flex flex-wrap justify-center max-w-full items-center gap-1 p-1 rounded-lg bg-[#101820]/6 border border-[#101820]/10"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={heroMode === '3d'}
                  onClick={() => setHeroMode('3d')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    heroMode === '3d'
                      ? 'bg-[#101820] text-[#C8F546]'
                      : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  Interactive 3D Suite
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={heroMode === 'sandbox'}
                  onClick={() => setHeroMode('sandbox')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    heroMode === 'sandbox'
                      ? 'bg-[#101820] text-[#C8F546]'
                      : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  Live POS & KDS
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={heroMode === 'visual'}
                  onClick={() => setHeroMode('visual')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    heroMode === 'visual'
                      ? 'bg-[#101820] text-[#C8F546]'
                      : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  Product Preview
                </button>
              </div>
            </div>

            {heroMode === '3d' ? (
              <HeroEcosystemStage
                theme="light"
                initialPreset="overview"
                heightClass="h-[430px] sm:h-[520px] lg:h-[580px]"
              />
            ) : heroMode === 'sandbox' ? (
              <div className="space-y-3">
                <PosKdsSandbox compact />
                <div className="flex flex-wrap items-center justify-between gap-3 px-1">
                  <Link
                    to="/live-sandbox"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101820] hover:underline"
                  >
                    <span>Open Full-Screen POS & KDS Sandbox</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/pricing#roi-calculator"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] hover:text-[#101820] hover:underline"
                  >
                    <span>Estimate Your Restaurant ROI</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            ) : (
              <ProductVisual assetId="J01" priority frame="none" />
            )}

            {/* Full-Width Architectural Capabilities Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 pt-3">
              {[
                { metric: '05', label: 'Unified Surfaces', detail: 'POS · Connect · Pay · Kitchen · Insights' },
                { metric: '14', label: 'Operqon Modules', detail: 'Enable capabilities on demand' },
                { metric: '09', label: 'Direct Integrations', detail: 'Fiscal, wallets, messaging & delivery' },
                { metric: 'LAN', label: 'Local Edge Bridge', detail: 'Offline counter continuity & replay' },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl bg-white/90 border border-[#101820]/10 px-4 py-3.5 flex flex-col gap-0.5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono-tabular text-lg font-bold text-[#101820]">{stat.metric}</span>
                    <span className="text-xs font-semibold text-[#101820] truncate">{stat.label}</span>
                  </div>
                  <p className="text-[11px] text-[#64748B] truncate">{stat.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 02 — RESTAURANT OPERATIONAL CHALLENGES */}
      <section className="zb-section bg-white border-y border-[#101820]/8">
        <RevealSection className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          <div className="lg:col-span-5 lg:sticky lg:top-28 space-y-4">
            <p className="text-xs font-medium text-[#64748B]">Why Restaurants Outgrow Basic Billing</p>
            <h2 className="text-section-display text-[#101820]">
              A cash register only records the receipt. Restaurants break everywhere around it.
            </h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Zill Bill is engineered from the ground up for real hospitality operations—starting in Pakistan and built to scale across GCC and international restaurant groups.
            </p>
          </div>

          <div className="lg:col-span-7 divide-y divide-[#101820]/10 border-t border-[#101820]/10">
            {OPERATIONAL_CHALLENGES.map((item) => (
              <div key={item.index} className="py-6 sm:py-7 grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-6">
                <div className="sm:col-span-2 font-mono-tabular text-xs font-semibold text-[#64748B] pt-1">
                  {item.index}
                </div>
                <div className="sm:col-span-10 space-y-2">
                  <h3 className="text-lg font-bold text-[#101820]">{item.title}</h3>
                  <p className="text-sm sm:text-base text-[#475569] leading-relaxed">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </RevealSection>
      </section>

      {/* SECTION 03 — FIVE PRODUCTS, ONE PLATFORM */}
      <section className="zb-section bg-[#F7F8F3]">
        <RevealSection className="zb-container space-y-12">
          <div className="max-w-3xl space-y-4">
            <p className="text-xs font-medium text-[#64748B]">Five Products · One Connected Architecture</p>
            <h2 className="text-section-display text-[#101820]">
              One restaurant. Every operating surface. One connected system.
            </h2>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Each Zill Bill product family serves a distinct operating surface in your restaurant while sharing one unified menu, ledger, and permissions backbone.
            </p>
          </div>

          {/* Row 1: Two Prominent Marquee Product Panels (POS & Insights) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
            {[pos, insights].map((product) => (
              <article
                key={product.id}
                className="zb-card-lift rounded-2xl bg-white border border-[#101820]/10 p-6 sm:p-8 flex flex-col justify-between gap-6"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <img
                      src={product.lockupSvg}
                      alt={product.name}
                      height={24}
                      className="h-6 w-auto"
                    />
                    <Link
                      to={product.slug}
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#101820] hover:underline whitespace-nowrap"
                    >
                      <span>View Product</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  </div>
                  <h3 className="text-subsection-display text-[#101820]">{product.homepageHeadline}</h3>
                  <p className="text-sm sm:text-base text-[#475569] leading-relaxed">{product.homepageSummary}</p>
                </div>

                <div className="pt-2">
                  <ProductVisual assetId={product.showcaseAssetId} frame="none" />
                </div>
              </article>
            ))}
          </div>

          {/* Row 2: Three Supporting Product Panels (Connect, Pay, Kitchen) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
            {[connect, pay, kitchen].map((product) => {
              const isKitchen = product.id === 'kitchen';
              return (
                <article
                  key={product.id}
                  className={`zb-card-lift rounded-2xl p-6 sm:p-7 flex flex-col justify-between gap-6 border ${
                    isKitchen
                      ? 'dark-surface bg-[#101820] text-white border-white/10'
                      : 'bg-white text-[#101820] border-[#101820]/10'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <span
                        className={`text-xs font-semibold tracking-wide ${
                          isKitchen ? 'text-[#C8F546]' : 'text-[#64748B]'
                        }`}
                      >
                        {product.name}
                      </span>
                      <Link
                        to={product.slug}
                        className={`inline-flex items-center gap-1 text-xs font-semibold hover:underline whitespace-nowrap ${
                          isKitchen ? 'text-white' : 'text-[#101820]'
                        }`}
                      >
                        <span>Explore</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                    <h3 className={`text-xl font-bold leading-snug ${isKitchen ? 'text-white' : 'text-[#101820]'}`}>
                      {product.homepageHeadline}
                    </h3>
                    <p className={`text-sm leading-relaxed ${isKitchen ? 'text-slate-300' : 'text-[#475569]'}`}>
                      {product.homepageSummary}
                    </p>
                  </div>

                  <div>
                    <ProductVisual
                      assetId={product.showcaseAssetId}
                      darkSurface={isKitchen}
                      frame="none"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        </RevealSection>
      </section>

      {/* SECTION 04 — ONE CONNECTED RESTAURANT WORKFLOW */}
      <section className="zb-section bg-white border-y border-[#101820]/8">
        <RevealSection className="zb-container">
          <WorkflowExplorer />
        </RevealSection>
      </section>

      {/* SECTION 05 — ZILL BILL POS SHOWCASE */}
      <section className="zb-section bg-[#F7F8F3]">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-5 space-y-5">
            <img src={pos.lockupSvg} alt={pos.name} height={26} className="h-6 w-auto" />
            <h2 className="text-section-display text-[#101820]">{pos.homepageHeadline}</h2>
            <p className="text-base text-[#475569] leading-relaxed">{pos.heroSubheadline}</p>
            <ul className="space-y-3 pt-2">
              {pos.homepageHighlights.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-[#101820]">
                  <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="pt-3">
              <Link
                to={pos.slug}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline"
              >
                <span>Explore Zill Bill POS</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="lg:col-span-7">
            <ProductVisual assetId="J02" frame="editorial" />
          </div>
        </div>
      </section>

      {/* SECTION 06 — ZILL BILL CONNECT SHOWCASE */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-7 order-2 lg:order-1">
            <ProductVisual assetId="J03" frame="editorial" />
          </div>
          <div className="lg:col-span-5 order-1 lg:order-2 space-y-5">
            <img src={connect.lockupSvg} alt={connect.name} height={26} className="h-6 w-auto" />
            <h2 className="text-section-display text-[#101820]">{connect.homepageHeadline}</h2>
            <p className="text-base text-[#475569] leading-relaxed">{connect.heroSubheadline}</p>
            <ul className="space-y-3 pt-2">
              {connect.homepageHighlights.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-[#101820]">
                  <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="pt-3">
              <Link
                to={connect.slug}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline"
              >
                <span>Explore Zill Bill Connect</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 07 — ZILL BILL PAY SHOWCASE */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-5 space-y-5">
            <img src={pay.lockupSvg} alt={pay.name} height={26} className="h-6 w-auto" />
            <h2 className="text-section-display text-[#101820]">{pay.homepageHeadline}</h2>
            <p className="text-base text-[#475569] leading-relaxed">{pay.heroSubheadline}</p>
            <ul className="space-y-3 pt-2">
              {pay.homepageHighlights.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-[#101820]">
                  <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="pt-2">
              <Link
                to={pay.slug}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline"
              >
                <span>Explore Zill Bill Pay</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="lg:col-span-7">
            <ProductVisual assetId="J04" frame="editorial" />
          </div>
        </div>
      </section>

      {/* SECTION 08 — ZILL BILL KITCHEN SHOWCASE */}
      <section className="zb-section dark-surface zb-dark-architectural text-white">
        <div className="zb-container space-y-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
            <div className="lg:col-span-7 space-y-4">
              <p className="text-xs font-medium text-[#C8F546]">
                Zill Bill Kitchen · High-Contrast Dark KDS
              </p>
              <h2 className="text-section-display text-white">{kitchen.homepageHeadline}</h2>
              <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
                {kitchen.heroSubheadline}
              </p>
            </div>
            <div className="lg:col-span-5 lg:text-right">
              <Link
                to={kitchen.slug}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Explore Zill Bill Kitchen</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <ProductVisual assetId="J05" darkSurface frame="none" />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-4 border-t border-white/10">
            {kitchen.homepageHighlights.map((item, idx) => (
              <div key={item} className="space-y-2">
                <div className="font-mono-tabular text-xs text-[#C8F546]">0{idx + 1}</div>
                <p className="text-sm text-slate-200 leading-relaxed">{item}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 09 — ZILL BILL INSIGHTS SHOWCASE */}
      <section className="zb-section bg-white">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-7 order-2 lg:order-1">
            <ProductVisual assetId="J06" frame="editorial" />
          </div>
          <div className="lg:col-span-5 order-1 lg:order-2 space-y-5">
            <img src={insights.lockupSvg} alt={insights.name} height={26} className="h-6 w-auto" />
            <h2 className="text-section-display text-[#101820]">{insights.homepageHeadline}</h2>
            <p className="text-base text-[#475569] leading-relaxed">{insights.heroSubheadline}</p>
            <ul className="space-y-3 pt-2">
              {insights.homepageHighlights.map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-[#101820]">
                  <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="pt-3">
              <Link
                to={insights.slug}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline"
              >
                <span>Explore Zill Bill Insights</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 10 — MODULAR ARCHITECTURE */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
            <div className="lg:col-span-7 space-y-4">
              <p className="text-xs font-medium text-[#64748B]">Operqon App Store · Modular Architecture</p>
              <h2 className="text-section-display text-[#101820]">
                Start simple. Expand when you need to.
              </h2>
              <p className="text-base text-[#475569] leading-relaxed max-w-2xl">
                Never force a neighborhood café to pay for central-kitchen ERP screens—and never force a growing chain to migrate POS software. Enable modules on demand while inactive tabs stay completely out of your staff’s way.
              </p>
            </div>
            <div className="lg:col-span-5 lg:text-right flex flex-wrap lg:justify-end gap-3">
              <Link
                to="/modules"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>Explore Modules</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/pricing#roi-calculator"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>ROI Calculator</span>
              </Link>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <p className="text-xs font-medium text-[#64748B]">
                Explore the 4-layer platform architecture in 3D or inspect the Operqon App Store interface.
              </p>
              <div
                role="tablist"
                aria-label="Architecture visualization mode"
                className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#101820]/6 border border-[#101820]/10"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={archMode === '3d'}
                  onClick={() => setArchMode('3d')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    archMode === '3d' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  3D Architecture Stack
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={archMode === 'visual'}
                  onClick={() => setArchMode('visual')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    archMode === 'visual' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  App Store UI
                </button>
              </div>
            </div>

            {archMode === '3d' ? (
              <ModularStackStage heightClass="h-[430px] sm:h-[500px] lg:h-[540px]" />
            ) : (
              <ProductVisual assetId="J08" frame="editorial" />
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              {
                layer: '01 · Core Platform',
                title: 'Zero-Bloat Core POS',
                body: 'Counter till, base menu, shifts, blind Close-Z, multi-tender checkout, customer udhaar, double-entry ledger, and local LAN offline queue.',
              },
              {
                layer: '02 · Operations',
                title: '14 Operational Modules',
                body: 'KDS & Smart Prep, Dine-In Floor & Waiter App, Split Check, Recipe & Mandi Inventory, Combos, Riders, QR Ordering, Payroll, and Review Interceptor.',
              },
              {
                layer: '03 · Integrations',
                title: 'Fiscal & Payment Connectors',
                body: 'Connect PRA e-IMS, FBR, JazzCash, Easypaisa, Raast/PayFast, Sendqon WhatsApp, and Foodpanda with your own credentials via a 3-step guided wizard.',
              },
              {
                layer: '04 · Enterprise',
                title: 'Multi-Branch & AI Suite',
                body: 'Central Kitchen commissaries, Franchise Royalties, Dark Kitchen multi-brand, Catering, AI forecasting, and Multi-Terminal LAN Mesh.',
              },
            ].map((item) => (
              <div key={item.layer} className="p-6 rounded-2xl bg-white border border-[#101820]/10 space-y-2.5">
                <p className="font-mono-tabular text-xs text-[#64748B]">{item.layer}</p>
                <h3 className="text-base font-bold text-[#101820]">{item.title}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 11 — INDUSTRY SOLUTIONS */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-medium text-[#64748B]">Built for Every Hospitality Format</p>
              <h2 className="text-section-display text-[#101820]">
                Configured around how your restaurant actually serves guests.
              </h2>
            </div>
            <Link
              to="/solutions"
              className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline whitespace-nowrap shrink-0"
            >
              <span>View all 9 industry solutions</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {FEATURED_INDUSTRIES.map((slug) => {
              const sol = INDUSTRY_SOLUTIONS.find((s) => s.slug === slug);
              if (!sol) return null;
              return (
                <Link
                  key={sol.slug}
                  to={`/solutions/${sol.slug}`}
                  className="zb-card-lift group rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 hover:border-[#101820]/30 p-6 flex flex-col justify-between gap-5"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-lg font-bold text-[#101820]">{sol.name}</h3>
                      <ArrowRight
                        className="w-4 h-4 text-[#64748B] group-hover:text-[#101820] group-hover:translate-x-0.5 transition-all shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-sm text-[#475569] leading-relaxed">{sol.tagline}</p>
                  </div>
                  <div className="pt-4 border-t border-[#101820]/8 text-xs text-[#64748B] truncate">
                    Includes: {sol.recommendedModules.slice(0, 2).map((c) => MODULE_NAME_MAP[c] || c).join(' · ')}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECTION 12 — OFFLINE CONTINUITY & OPERATIONAL RELIABILITY */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Local Edge Bridge · Deterministic Sync</p>
            <h2 className="text-section-display text-[#101820]">
              Built to keep taking orders when local internet drops.
            </h2>
            <p className="text-base text-[#475569] leading-relaxed">
              During connectivity interruptions, Zill Bill’s Local Edge Bridge continues counter billing, local printing, and cash settlements using pre-synced menu and tax snapshots.
            </p>
            <ul className="space-y-3 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Offline transactions carry local sequence IDs and replay idempotently in causal order on reconnect.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Online-only digital wallets pause safely offline—never fabricating payment confirmation without network verification.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Offline udhaar enforces a configurable Offline Credit Buffer Cap to control credit risk until sync resumes.</span>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-7">
            <ProductVisual assetId="18" frame="screen" />
          </div>
        </div>
      </section>

      {/* SECTION 13 — REAL RESTAURANT SERVICE SITUATIONS */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <RevealSection className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Built for Real Peak-Hour Pressure</p>
            <h2 className="text-section-display text-[#101820]">
              What happens when service gets unpredictable?
            </h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Select a common restaurant service exception to see how Zill Bill’s connected screens guide your staff cleanly through the moment.
            </p>
          </div>
          <ServiceExceptionSwitcher />
        </RevealSection>
      </section>

      {/* SECTION 14 — INTEGRATIONS */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-medium text-[#64748B]">Connected Integrations</p>
              <h2 className="text-section-display text-[#101820]">
                Connect fiscal authorities, wallets, messaging, and delivery on your own accounts.
              </h2>
              <p className="text-base text-[#475569] leading-relaxed">
                External integrations run on your restaurant’s own encrypted merchant credentials with a guided 3-step sandbox setup wizard inside Operqon.
              </p>
            </div>
            <Link
              to="/integrations"
              className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline whitespace-nowrap shrink-0"
            >
              <span>Explore all integrations</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {INTEGRATION_PLUGINS.slice(0, 6).map((plugin) => (
              <div
                key={plugin.code}
                className="rounded-xl bg-white border border-[#101820]/10 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <h3 className="text-base font-bold text-[#101820]">{plugin.name}</h3>
                  <p className="text-sm text-[#475569] leading-relaxed">{plugin.summary}</p>
                </div>
                <p className="text-xs text-[#64748B] pt-3 border-t border-[#101820]/8">{plugin.billingUnit}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 15 — FREQUENTLY ASKED QUESTIONS */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          <div className="lg:col-span-4 space-y-4 lg:sticky lg:top-28">
            <p className="text-xs font-medium text-[#64748B]">Frequently Asked Questions</p>
            <h2 className="text-section-display text-[#101820]">Clear answers before you switch.</h2>
            <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
              Need specific answers on multi-branch migration, provincial fiscal compliance, or hardware compatibility?
            </p>
            <div className="pt-2">
              <Link
                to="/contact"
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline"
              >
                <span>Talk to our onboarding team</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-8">
            <FAQAccordion items={HOMEPAGE_FAQS} />
          </div>
        </div>
      </section>

      {/* SECTION 16 — FINAL CONVERSION PANEL */}
      <ConversionPanel />
    </div>
  );
}
