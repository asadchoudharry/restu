import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { FAQAccordion } from '@zb/components/FAQAccordion';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { PRODUCT_MAP } from '@zb/data/products';

const OWNER_PULSE_SCREENS = [
  { id: '08a', label: '01 · Group Sales', summary: 'Consolidated multi-branch sales overview across Gulberg, DHA, and Islamabad F-7.' },
  { id: '08b', label: '02 · Live Activity', summary: 'Real-time open orders, active tables, delayed kitchen SLA count, and low-stock flags.' },
  { id: '08c', label: '03 · Risk Alerts', summary: 'Anti-fraud telemetry flagging high-value voids, unusual discounts, repeated no-sale drawer opens, and bills open >45m.' },
  { id: '08d', label: '04 · Daily Shift Digest', summary: 'Net sales, tender clearing breakdown, balanced Z-reports, COGS, and operating profit snapshot.' },
];

export default function InsightsProductPage() {
  const product = PRODUCT_MAP.insights;
  const [pulseIdx, setPulseIdx] = useState(0);

  return (
    <div>
      {/* 1. Management Dashboard Hero */}
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/products/insights" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <img src={product.lockupSvg} alt={product.name} height={28} className="h-7 w-auto" />
              <h1 className="text-page-display text-[#101820]">{product.heroHeadline}</h1>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">{product.heroSubheadline}</p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  to="/book-demo?product=Insights"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Book an Insights Demo</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <a
                  href="#insights-pulse"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Explore Owner Pulse</span>
                </a>
              </div>
            </div>
            <div className="lg:col-span-7">
              <ProductVisual assetId="J06" priority frame="none" />
            </div>
          </div>

          <nav aria-label="Zill Bill Insights sections" className="mt-10 pt-5 border-t border-[#101820]/10 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-[#64748B]">
            <a href="#insights-sales" className="hover:text-[#101820]">Sales & Activity</a>
            <a href="#insights-finance" className="hover:text-[#101820]">Finance ERP</a>
            <a href="#insights-inventory" className="hover:text-[#101820]">Recipe & Mandi Stock</a>
            <a href="#insights-workforce" className="hover:text-[#101820]">Workforce & Payroll</a>
            <a href="#insights-branches" className="hover:text-[#101820]">Multi-Branch</a>
            <a href="#insights-pulse" className="hover:text-[#101820]">Owner Pulse Mobile</a>
            <a href="#insights-faq" className="hover:text-[#101820]">FAQ</a>
          </nav>
        </div>
      </section>

      {/* 2 & 3. Sales Reporting & Restaurant Activity */}
      <section id="insights-sales" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-4">
            <p className="text-xs font-medium text-[#64748B]">Daily Operations Overview</p>
            <h2 className="text-section-display text-[#101820]">Hourly sales, order channels, and active shifts in one clear view.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Track net sales, average ticket value, channel mix across dine-in, takeaway, delivery, and QR orders, plus live operational exceptions without exporting raw spreadsheets.
            </p>
          </div>
          <div className="lg:col-span-7">
            <ProductVisual assetId="02" frame="screen" />
          </div>
        </div>
      </section>

      {/* 4. Financial Visibility & Double-Entry Accounting */}
      <section id="insights-finance" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 order-2 lg:order-1">
            <ProductVisual assetId="12" frame="screen" />
          </div>
          <div className="lg:col-span-5 order-1 lg:order-2 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Double-Entry Accounting Ledger</p>
            <h2 className="text-section-display text-[#101820]">Provably balanced books—never shallow receipt summaries.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Every module posts structured accounting events directly into the core ledger so every debit matches every credit automatically before commit.
            </p>
            <ul className="space-y-2.5 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Automated Close-Z journal postings mapped to cash, card clearing, and wallet clearing accounts.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Customer udhaar and Corporate Khata B2B receivables tracked in one place.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 5. Inventory, Recipe Depletion & Mandi Purchasing */}
      <section id="insights-inventory" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Recipe Inventory & Mandi Purchasing</p>
            <h2 className="text-section-display text-[#101820]">Built for real kitchens—including daily cash Mandi runs.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Automatically deplete raw ingredients (including modifiers and combo selections) as dishes sell, reconcile physical counts, isolate manager-approved wastage from COGS, and log cash produce runs in one screen.
            </p>
            <ul className="space-y-2.5 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Ingredient-level recipe depletion feeding daily Z-report COGS and low-stock alerts.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Quick Mandi cash purchase updates stock, moving-average unit cost, and till pay-out simultaneously.</span>
              </li>
            </ul>
          </div>
          <div className="lg:col-span-7">
            <ProductVisual assetId="07" frame="screen" />
          </div>
        </div>
      </section>

      {/* 6 & 7. Workforce & Multi-Branch */}
      <section id="insights-workforce" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1">
              <ProductVisual assetId="13" frame="screen" />
            </div>
            <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
              <p className="text-xs font-medium text-[#64748B]">Workforce, Attendance & Peshgi Payroll</p>
              <h2 className="text-section-display text-[#101820]">Rosters, verified check-ins, and peshgi-adjusted payroll.</h2>
              <p className="text-base text-[#475569] leading-relaxed">
                Build weekly shift schedules, prevent proxy check-ins with geo-fenced selfie or biometric verification, and automatically deduct mid-month staff cash advances (peshgi) when generating monthly payslips.
              </p>
            </div>
          </div>

          <div id="insights-branches" className="pt-10 border-t border-[#101820]/10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-4">
              <p className="text-xs font-medium text-[#64748B]">Enterprise Multi-Branch Command Center</p>
              <h2 className="text-section-display text-[#101820]">Compare branches, central kitchen challans, and royalties side by side.</h2>
              <p className="text-base text-[#475569] leading-relaxed">
                As your brand scales across cities, Zill Bill consolidates branch revenue, food cost percentages, central kitchen requisitions, and franchise royalty accounts inside one executive view.
              </p>
              <Link to="/enterprise" className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline">
                <span>Explore Enterprise Capabilities</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
            <div className="lg:col-span-7">
              <ProductVisual assetId="15" frame="screen" />
            </div>
          </div>
        </div>
      </section>

      {/* 8 & 9. Interactive Owner Pulse Mobile & Audit Alerts */}
      <section id="insights-pulse" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-8">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Owner Live Pulse & Anti-Fraud Alerts</p>
            <h2 className="text-section-display text-[#101820]">Spot voids, drawer opens, and daily shift totals from your phone.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Owner Pulse pairs live sales digests with targeted risk alerts—including timestamped CCTV/NVR event webhooks on high-value voids and repeated No-Sale cash drawer opens.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 p-6 sm:p-8">
            <div className="lg:col-span-6 space-y-3">
              {OWNER_PULSE_SCREENS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPulseIdx(idx)}
                  className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                    idx === pulseIdx
                      ? 'bg-[#101820] text-white border-[#101820]'
                      : 'bg-white text-[#101820] border-[#101820]/10 hover:border-[#101820]/25'
                  }`}
                >
                  <div className={`text-sm font-semibold ${idx === pulseIdx ? 'text-[#C8F546]' : 'text-[#101820]'}`}>
                    {item.label}
                  </div>
                  <p className={`text-xs mt-1 leading-relaxed ${idx === pulseIdx ? 'text-slate-300' : 'text-[#475569]'}`}>
                    {item.summary}
                  </p>
                </button>
              ))}
            </div>
            <div className="lg:col-span-6">
              <ProductVisual assetId={OWNER_PULSE_SCREENS[pulseIdx].id} frame="mobile" />
            </div>
          </div>
        </div>
      </section>

      {/* FAQ & CTA */}
      <section id="insights-faq" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Zill Bill Insights FAQ</p>
            <h2 className="text-section-display text-[#101820]">ERP, inventory & accounting questions.</h2>
          </div>
          <div className="lg:col-span-8">
            <FAQAccordion items={product.faqs} />
          </div>
        </div>
      </section>

      <ConversionPanel
        headline="Turn daily restaurant activity into clear financial visibility."
        defaultPlan="Scale (ERP + Insights)"
        defaultModules={['Recipe Inventory, Wastage & Mandi Purchasing', 'Owner Live Pulse & Anti-Fraud Telemetry', 'Staff Roster, Attendance & Peshgi Payroll']}
        submitLabel="Book an Insights Demo"
      />
    </div>
  );
}
