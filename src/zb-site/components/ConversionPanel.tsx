import { Check } from 'lucide-react';
import { InquiryForm, type InquiryType } from './InquiryForm';

interface ConversionPanelProps {
  headline?: string;
  subheadline?: string;
  bullets?: string[];
  inquiryType?: InquiryType;
  submitLabel?: string;
  defaultPlan?: string;
  defaultModules?: string[];
}

const DEFAULT_BULLETS = [
  'Live walkthrough mapped to your exact service model—counter, dine-in, kitchen, or multi-branch.',
  'Modular setup covering POS, KDS, floor ordering, payments, inventory, and multi-branch reporting.',
  'Hardware, fiscal integration, and offline continuity review tailored to your locations.',
];

export function ConversionPanel({
  headline = 'See your own restaurant running on Zill Bill.',
  subheadline = 'Tell us how your floor, kitchen, and counter operate today. We will prepare a focused demonstration around the exact modules your team actually uses.',
  bullets = DEFAULT_BULLETS,
  inquiryType = 'demo',
  submitLabel = 'Book a Demo',
  defaultPlan,
  defaultModules,
}: ConversionPanelProps) {
  return (
    <section className="zb-section bg-[#F7F8F3]">
      <div className="zb-container">
        <div className="dark-surface rounded-3xl bg-[#101820] text-white p-7 sm:p-10 lg:p-14 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          <div className="lg:col-span-6 space-y-6 lg:pr-4">
            <p className="text-xs font-medium text-[#C8F546]">Tailored Restaurant Walkthrough</p>
            <h2 className="text-section-display text-white">{headline}</h2>
            <p className="text-base text-slate-300 leading-relaxed max-w-xl">{subheadline}</p>

            <ul className="space-y-3.5 pt-2">
              {bullets.map((item) => (
                <li key={item} className="flex items-start gap-3 text-sm text-slate-200 leading-relaxed">
                  <Check className="w-4 h-4 text-[#C8F546] shrink-0 mt-1" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-6 rounded-2xl bg-[#17222D] border border-white/10 p-6 sm:p-8">
            <InquiryForm
              inquiryType={inquiryType}
              submitLabel={submitLabel}
              defaultPlan={defaultPlan}
              defaultModules={defaultModules}
              compact
              darkSurface
            />
          </div>
        </div>
      </div>
    </section>
  );
}
