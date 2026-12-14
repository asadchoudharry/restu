import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { PosKdsSandbox } from '@zb/components/PosKdsSandbox';
import { ConversionPanel } from '@zb/components/ConversionPanel';

const GUIDED_STEPS = [
  {
    step: '01',
    title: 'Punch orders & modifiers at the counter',
    detail:
      'Switch between Pakistan (PKR), UAE (AED), Saudi Arabia (SAR), or Global (USD) presets. Pick Dine-In tables, Takeaway, or Delivery and customize dish modifiers in two taps.',
  },
  {
    step: '02',
    title: 'Fire live tickets to station-routed KDS',
    detail:
      'Watch items route automatically to Grill, Tandoor, Fryer & Pass, and Bar monitors with live All-Day production counters, elapsed timers, and bump-to-ready handoffs.',
  },
  {
    step: '03',
    title: 'Settle tenders & inspect the 80mm fiscal receipt',
    detail:
      'Close the check with regional payment methods (Cash, Card, JazzCash, Easypaisa, Raast, Mada, or Apple Pay) and preview the compliant 80mm thermal receipt with fiscal QR code.',
  },
];

export default function LiveSandboxPage() {
  return (
    <div>
      <section className="pt-10 pb-10 lg:pt-14 lg:pb-12 zb-hero-backdrop">
        <div className="zb-container">
          <Breadcrumbs currentPath="/live-sandbox" />
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-3xl space-y-4">
              <p className="text-xs font-medium text-[#64748B]">
                Interactive Demo Preview (Simulated Sample Data) · Counter POS + Dark-Mode KDS + 80mm Receipt
              </p>
              <h1 className="text-page-display text-[#101820]">
                Preview Zill Bill’s counter-to-kitchen workflow in your browser.
              </h1>
              <p className="text-base text-[#475569] leading-relaxed">
                This interactive marketing preview runs locally on sample menu data to demonstrate how Zill Bill links counter billing, station-routed kitchen displays, and fiscal receipts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                to="/pricing#roi-calculator"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EAECE3] rounded-lg border border-[#101820]/15 transition-colors whitespace-nowrap"
              >
                <span>Calculate Your ROI</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/book-demo"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors whitespace-nowrap"
              >
                <span>Book a Live Walkthrough</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="pb-14 lg:pb-20 bg-[#F7F8F3]">
        <div className="zb-container">
          <PosKdsSandbox />
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-8">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-medium text-[#64748B]">End-to-End Service Choreography</p>
            <h2 className="text-section-display text-[#101820]">
              Three connected steps inside every service shift.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {GUIDED_STEPS.map((item) => (
              <div
                key={item.step}
                className="rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 p-6 space-y-3"
              >
                <div className="text-xs font-mono-tabular font-semibold text-[#64748B]">{item.step}</div>
                <h3 className="text-lg font-bold text-[#101820]">{item.title}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <ConversionPanel
        headline="We configure Zill Bill with your real menu, stations, and regional tax rules."
        subheadline="Schedule a 25-minute guided walkthrough with our onboarding engineers and see your own floor plan, recipes, and fiscal printer flow."
        submitLabel="Book a Live Demo"
      />
    </div>
  );
}
