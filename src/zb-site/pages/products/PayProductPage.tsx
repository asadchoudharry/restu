import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { FAQAccordion } from '@zb/components/FAQAccordion';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { PRODUCT_MAP } from '@zb/data/products';

const SPLIT_MODES = [
  {
    id: 'item',
    label: 'By Item',
    assetId: '06a',
    title: 'Split by individual dish—including fractional shared platters',
    body: 'Assign individual items or fractional quantities (such as half a karahi or shared fries) to each guest bill with exact server-calculated minor-unit subtotals.',
  },
  {
    id: 'seat',
    label: 'By Seat',
    assetId: '06b',
    title: 'Group items automatically by guest seat number',
    body: 'When waiters tag dishes by seat number during fine-dining service, Zill Bill generates per-seat bills with independent tender-aware tax math.',
  },
  {
    id: 'equal',
    label: 'Equal N-Way',
    assetId: '06c',
    title: 'Divide evenly across guests with exact minor-unit accuracy',
    body: 'Split a table bill equally across any number of guests without rounding discrepancies—even when one guest pays cash and another pays digitally.',
  },
];

export default function PayProductPage() {
  const product = PRODUCT_MAP.pay;
  const [splitIdx, setSplitIdx] = useState(0);
  const currentSplit = SPLIT_MODES[splitIdx];

  return (
    <div>
      {/* 1. Payment Hero */}
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/products/pay" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <img src={product.lockupSvg} alt={product.name} height={28} className="h-7 w-auto" />
              <h1 className="text-page-display text-[#101820]">{product.heroHeadline}</h1>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">{product.heroSubheadline}</p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  to="/book-demo?product=Pay"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Book a Pay Demo</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <a
                  href="#pay-splitting"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Explore Bill Splitting</span>
                </a>
              </div>
            </div>
            <div className="lg:col-span-7">
              <ProductVisual assetId="J04" priority frame="none" />
            </div>
          </div>

          <nav aria-label="Zill Bill Pay sections" className="mt-10 pt-5 border-t border-[#101820]/10 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-[#64748B]">
            <a href="#pay-tenders" className="hover:text-[#101820]">Tenders & Recording</a>
            <a href="#pay-splitting" className="hover:text-[#101820]">Bill Splitting</a>
            <a href="#pay-reconciliation" className="hover:text-[#101820]">Reconciliation & Khata</a>
            <a href="#pay-plugins" className="hover:text-[#101820]">Payment & Fiscal Plugins</a>
            <a href="#pay-faq" className="hover:text-[#101820]">FAQ</a>
          </nav>
        </div>
      </section>

      {/* 2 & 3. Cash, External Card Recording & Multi-Tender */}
      <section id="pay-tenders" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Multi-Tender Checkout</p>
            <h2 className="text-section-display text-[#101820]">Every tender settled and mapped cleanly to your ledger.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Every monetary total is computed server-side in configurable integer minor units (2 decimals for PKR/AED/SAR, 3 decimals for KWD/BHD). Cashiers settle single or mixed tenders cleanly without rounding drift.
            </p>
            <ul className="space-y-3 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>Cash & Gift Cards:</strong> Instant change calculation, till drawer accounting, and balance-verified gift card redemption.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>External Card Recording:</strong> Record slips from your existing bank POS terminal into a dedicated card clearing account for exact settlement matching.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>Idempotent Refunds & Receipts:</strong> Every payment and refund is safeguarded against duplicate charges or double tax filings.</span>
              </li>
            </ul>
          </div>
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
            <div className="sm:col-span-8">
              <ProductVisual assetId="06" frame="screen" />
            </div>
            <div className="sm:col-span-4">
              <ProductVisual assetId="06d" frame="mobile" />
            </div>
          </div>
        </div>
      </section>

      {/* 4. Interactive Bill Splitting Showcase */}
      <section id="pay-splitting" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-8">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Advanced Check Splitting</p>
            <h2 className="text-section-display text-[#101820]">Split checks cleanly—by item, by seat, or equally.</h2>
          </div>

          <div role="tablist" aria-label="Split check methods" className="flex flex-wrap gap-2">
            {SPLIT_MODES.map((mode, idx) => (
              <button
                key={mode.id}
                type="button"
                role="tab"
                aria-selected={idx === splitIdx}
                onClick={() => setSplitIdx(idx)}
                className={`px-4 py-2.5 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                  idx === splitIdx
                    ? 'bg-[#101820] text-white'
                    : 'bg-white text-[#475569] hover:text-[#101820] border border-[#101820]/10'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center rounded-2xl bg-white border border-[#101820]/10 p-6 sm:p-8">
            <div className="lg:col-span-4 space-y-4">
              <h3 className="text-subsection-display text-[#101820]">{currentSplit.title}</h3>
              <p className="text-sm sm:text-base text-[#475569] leading-relaxed">{currentSplit.body}</p>
            </div>
            <div className="lg:col-span-8">
              <ProductVisual assetId={currentSplit.assetId} frame="screen" />
            </div>
          </div>
        </div>
      </section>

      {/* 6 & 7. Settlement Reconciliation & Corporate Khata */}
      <section id="pay-reconciliation" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 order-2 lg:order-1">
            <ProductVisual assetId="12" frame="screen" />
          </div>
          <div className="lg:col-span-5 order-1 lg:order-2 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Double-Entry Reconciliation & Corporate Khata</p>
            <h2 className="text-section-display text-[#101820]">Every tender maps to a balanced journal—automatically.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Zill Bill never leaves finance teams reconciling loose receipt totals in Excel. Close-Z posts balanced double-entry journals separating cash in tills, external card clearing, wallet clearing, customer udhaar, and Corporate Khata receivables.
            </p>
            <div className="p-4 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 text-xs text-[#475569] leading-relaxed">
              <strong className="text-[#101820]">Corporate Khata & Monthly Invoicing:</strong> Manage B2B client accounts with authorized employee sub-accounts, department spend caps, consolidated monthly statements, and WHT tracking alongside standard customer udhaar.
            </div>
          </div>
        </div>
      </section>

      {/* 8 & 9. BYOC Payment & Fiscal Plugins */}
      <section id="pay-plugins" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Payment & Fiscal Connectors · Guided 3-Step Setup</p>
            <h2 className="text-section-display text-[#101820]">Connect your own merchant and fiscal accounts with sandbox testing.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Activate JazzCash Merchant, Easypaisa, Raast/PayFast QR, or PRA e-IMS dual-tax fiscal reporting directly inside Operqon using AES-256-GCM encrypted merchant credentials.
            </p>
            <ul className="space-y-2.5 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Dual-tax PRA calculation (16% cash / 8% digital proportional split) with USIN idempotency.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Support for FBR POS (PRAL), SRB/KPRA/BRA provincial fiscal authorities, and Raast/PayFast dynamic QR.</span>
              </li>
            </ul>
            <Link to="/integrations" className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline">
              <span>Explore all payment & fiscal integrations</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
          <div className="lg:col-span-7">
            <ProductVisual assetId="19" frame="screen" />
          </div>
        </div>
      </section>

      {/* FAQ & CTA */}
      <section id="pay-faq" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Zill Bill Pay FAQ</p>
            <h2 className="text-section-display text-[#101820]">Payments, taxes & reconciliation questions.</h2>
          </div>
          <div className="lg:col-span-8">
            <FAQAccordion items={product.faqs} />
          </div>
        </div>
      </section>

      <ConversionPanel
        headline="Bring double-entry precision to every checkout."
        defaultPlan="Growth / Pay & Fiscal"
        defaultModules={['Advanced Check Splitting', 'PRA e-IMS (Punjab Fiscal)', 'JazzCash Merchant']}
        submitLabel="Book a Pay Demo"
      />
    </div>
  );
}
