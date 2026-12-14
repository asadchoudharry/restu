import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { WorkflowExplorer } from '@zb/components/WorkflowExplorer';
import { ServiceExceptionSwitcher } from '@zb/components/ServiceExceptionSwitcher';
import { ConversionPanel } from '@zb/components/ConversionPanel';

export default function HowItWorksPage() {
  return (
    <div>
      <section className="pt-10 pb-12 lg:pt-14 lg:pb-16 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/how-it-works" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">
              Connected Order Walkthrough
            </p>
            <h1 className="text-page-display text-[#101820]">
              Follow one order from Table 08 straight into your balanced daily ledger.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Explore step by step how Zill Bill synchronizes waiter entry, counter billing, dark-mode KDS stations, fulfillment alerts, multi-tender checkout, and financial reporting on one connected system.
            </p>
          </div>
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container">
          <WorkflowExplorer compactHeader />
        </div>
      </section>

      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Operational Resilience</p>
            <h2 className="text-section-display text-[#101820]">How Zill Bill handles real service exceptions.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Smooth demos are easy; Friday night service is messy. Explore how Zill Bill responds when dishes sell out, tickets age, internet drops, or tables split checks.
            </p>
          </div>
          <ServiceExceptionSwitcher />

          <div className="pt-4 flex flex-wrap gap-3">
            <Link
              to="/product-tours"
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
            >
              <span>Browse Full Screen Gallery</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
            <Link
              to="/modules"
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
            >
              <span>Inspect Modules Behind Each Step</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      <ConversionPanel headline="Walk through your own restaurant’s exact order flow." />
    </div>
  );
}
