import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { FAQAccordion } from '@zb/components/FAQAccordion';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { KitchenSyncStage } from '@zb/components/three/SceneStage';
import { PRODUCT_MAP } from '@zb/data/products';

const PREP_TIMELINE = [
  { time: '14:26:00', station: 'Order Fired', detail: 'Order #1042 enters KDS: 2× Zinger Burger (10m), 1× Masala Fries (4m), 2× Cola (1m).' },
  { time: '14:26:00', station: 'Grill Starts Immediately', detail: 'Zinger Burgers fire immediately with Urdu/English modifier note: "Tez Mirch · Pyaaz Nahi".' },
  { time: '14:32:00', station: 'Fryer Auto-Fires', detail: 'Prep-Time Sync releases Masala Fries 6 minutes later (10m − 4m) so fries arrive crisp and hot.' },
  { time: '14:36:00', station: 'Expo & Ready Alert', detail: 'Expo verifies complete bag/tray, bumps Order #1042, and pings Table 08 waiter immediately.' },
];

export default function KitchenProductPage() {
  const product = PRODUCT_MAP.kitchen;
  const [passMode, setPassMode] = useState<'3d' | 'screen'>('3d');

  return (
    <div>
      {/* 1. High-Impact Dark Kitchen Hero */}
      <section className="dark-surface pt-10 pb-16 lg:pt-14 lg:pb-24 zb-dark-architectural text-white">
        <div className="zb-container">
          <Breadcrumbs currentPath="/products/kitchen" darkSurface />
          <div className="max-w-4xl space-y-5">
            <p className="text-xs font-medium text-[#C8F546]">{product.heroEyebrow}</p>
            <h1 className="text-page-display text-white">{product.heroHeadline}</h1>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
              {product.heroSubheadline}
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/book-demo?product=Kitchen"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg transition-colors"
              >
                <span>Book a Kitchen Demo</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <a
                href="#kitchen-stations"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-white/10 hover:bg-white/15 rounded-lg border border-white/15 transition-colors"
              >
                <span>Inspect Station Routing</span>
              </a>
            </div>
          </div>

          <div className="mt-10 lg:mt-14">
            <ProductVisual assetId="J05" priority darkSurface frame="none" />
          </div>

          <nav aria-label="Zill Bill Kitchen sections" className="mt-10 pt-5 border-t border-white/10 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-slate-400">
            <a href="#kitchen-stations" className="hover:text-white">Station Routing</a>
            <a href="#kitchen-prep-sync" className="hover:text-white">Prep-Time Sync</a>
            <a href="#kitchen-modifiers" className="hover:text-white">Modifiers & All-Day</a>
            <a href="#kitchen-expo" className="hover:text-white">Expo & Exceptions</a>
            <a href="#kitchen-hardware" className="hover:text-white">Hardware</a>
            <a href="#kitchen-faq" className="hover:text-white">FAQ</a>
          </nav>
        </div>
      </section>

      {/* 2 & 3. Station Routing & Ticket Lifecycle */}
      <section id="kitchen-stations" className="zb-section bg-[#F7F8F3]">
        <div className="zb-container space-y-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
            <div className="lg:col-span-7 space-y-3">
              <p className="text-xs font-medium text-[#64748B]">Multi-Station KDS Routing</p>
              <h2 className="text-section-display text-[#101820]">Every cook sees only what belongs on their station—with zero prices cluttering the card.</h2>
            </div>
            <div className="lg:col-span-5">
              <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                Route incoming dine-in, takeaway, QR, and delivery items automatically across Grill, Tandoor, Fryer, Drinks, and Expo screens—while preserving thermal printer fallback wherever needed.
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex justify-end">
              <div
                role="tablist"
                aria-label="Kitchen pass visualization"
                className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#101820]/6 border border-[#101820]/10"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={passMode === '3d'}
                  onClick={() => setPassMode('3d')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    passMode === '3d' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  3D Kitchen Pass
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={passMode === 'screen'}
                  onClick={() => setPassMode('screen')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    passMode === 'screen' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  KDS Interface
                </button>
              </div>
            </div>

            {passMode === '3d' ? (
              <KitchenSyncStage heightClass="h-[400px] sm:h-[470px] lg:h-[510px]" />
            ) : (
              <div className="rounded-2xl bg-[#0B1120] p-4 sm:p-6 lg:p-8 border border-[#101820]/20">
                <ProductVisual assetId="03" darkSurface frame="screen" />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
            {[
              {
                title: 'Zero Price Distraction',
                body: 'Kitchen tickets hide rupee amounts completely so chefs focus strictly on dish counts, modifiers, course timing, and elapsed age.',
              },
              {
                title: '5-Second Bump Undo',
                body: 'Bumped an active ticket accidentally during a rush? Restore it in one tap within 5 seconds without losing prep timestamps.',
              },
              {
                title: 'Amber & Red SLA Timers',
                body: 'Tickets transition visually as preparation times approach or exceed branch thresholds, preventing silent delays at the pass.',
              },
            ].map((item) => (
              <div key={item.title} className="p-6 rounded-2xl bg-white border border-[#101820]/10 space-y-2">
                <h3 className="text-base font-bold text-[#101820]">{item.title}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. Prep-Time Synchronization Timeline */}
      <section id="kitchen-prep-sync" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-5 space-y-4">
            <p className="text-xs font-medium text-[#64748B]">Smart Prep-Time Sync</p>
            <h2 className="text-section-display text-[#101820]">Every plate finishes hot at the exact same minute.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Zill Bill calculates prep differentials automatically so quick sides wait while slower mains cook—keeping every course synchronized at the pass.
            </p>
          </div>
          <div className="lg:col-span-7 divide-y divide-[#101820]/10 border-t border-[#101820]/10">
            {PREP_TIMELINE.map((step) => (
              <div key={step.station} className="py-5 grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-6">
                <div className="sm:col-span-3 font-mono-tabular text-xs font-semibold text-[#059669] pt-1">
                  {step.time}
                </div>
                <div className="sm:col-span-9 space-y-1">
                  <h3 className="text-base font-bold text-[#101820]">{step.station}</h3>
                  <p className="text-sm text-[#475569] leading-relaxed">{step.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5, 6, 7 & 8. Modifiers, All-Day Production, Expo & Enhanced KDS Gate 2 */}
      <section id="kitchen-modifiers" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="p-7 sm:p-8 rounded-2xl bg-white border border-[#101820]/10 space-y-4">
            <p className="text-xs font-medium text-[#059669]">Line Production & Sync</p>
            <h3 className="text-subsection-display text-[#101820]">All-Day production visibility & clean handovers</h3>
            <ul className="space-y-3 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Persistent All-Day production counter totaling active Burgers, Biryanis, Fries, Naan, and Drinks across queued orders.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>In-place dining room table transfers update KDS ticket headers live without re-printing.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Bump actions fire immediate Food Ready alerts directly to the Waiter mobile app.</span>
              </li>
            </ul>
          </div>

          <div id="kitchen-expo" className="p-7 sm:p-8 rounded-2xl bg-white border border-[#101820]/10 space-y-4">
            <p className="text-xs font-medium text-[#059669]">Modifiers & Expo Precision</p>
            <h3 className="text-subsection-display text-[#101820]">Bilingual modifiers, diff-highlights & expo checklists</h3>
            <ul className="space-y-3 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Dual-language Urdu and Roman Urdu modifier badges in bold typography for zero misreads on the line.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Modification diff-highlights (e.g., Regular → SPICY) with clear cook acknowledgment taps.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Expo bagging verification checklist (Drinks, Dips, Cutlery), Rider Arrival Handover Hold, USB foot-pedal bump, and shift hygiene sign-off.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 9. Hardware Compatibility */}
      <section id="kitchen-hardware" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container flex flex-col lg:flex-row lg:items-center justify-between gap-8 p-8 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-medium text-[#64748B]">Kitchen Hardware Compatibility</p>
            <h2 className="text-subsection-display text-[#101820]">Mount standard 15"–27" monitors or combine with LAN kitchen printers.</h2>
            <p className="text-sm text-[#475569] leading-relaxed">
              Zill Bill Kitchen runs smoothly over local LAN on mounted touchscreens or display monitors with bump inputs, and falls back to 80mm Ethernet thermal printers on high-heat tandoor or open-grill stations.
            </p>
          </div>
          <Link
            to="/hardware"
            className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 whitespace-nowrap shrink-0"
          >
            <span>View Hardware Specs</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {/* FAQ & CTA */}
      <section id="kitchen-faq" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Zill Bill Kitchen FAQ</p>
            <h2 className="text-section-display text-[#101820]">KDS & kitchen station questions.</h2>
          </div>
          <div className="lg:col-span-8">
            <FAQAccordion items={product.faqs} />
          </div>
        </div>
      </section>

      <ConversionPanel
        headline="Replace paper kitchen chaos with synchronized stations."
        defaultPlan="Growth (POS + KDS)"
        defaultModules={['Kitchen Display System (KDS) & Smart Prep']}
        submitLabel="Book a Kitchen Demo"
      />
    </div>
  );
}
