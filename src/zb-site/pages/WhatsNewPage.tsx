import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { ROLLOUT_GATES } from '@zb/data/workflows';

export default function WhatsNewPage() {
  return (
    <div>
      <section className="pt-10 pb-12 lg:pt-14 lg:pb-16 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/whats-new" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Platform Highlights</p>
            <h1 className="text-page-display text-[#101820]">
              A complete restaurant operating system built in modular suites.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Explore the four core Zill Bill capability suites—from daily counter POS and kitchen execution to recipe ERP, guest engagement, and multi-branch enterprise governance.
            </p>
          </div>
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-8">
          {ROLLOUT_GATES.map((gate, idx) => (
            <article
              key={gate.gate}
              className={`p-7 sm:p-9 rounded-2xl border grid grid-cols-1 lg:grid-cols-12 gap-8 ${
                idx === 0
                  ? 'bg-[#101820] text-white border-[#101820]'
                  : 'bg-[#F7F8F3] text-[#101820] border-[#101820]/10'
              }`}
            >
              <div className="lg:col-span-4 space-y-2.5">
                <p
                  className={`font-mono-tabular text-xs font-semibold ${
                    idx === 0 ? 'text-[#C8F546]' : 'text-[#059669]'
                  }`}
                >
                  {gate.gate} · {gate.phase}
                </p>
                <h2 className={`text-2xl font-bold ${idx === 0 ? 'text-white' : 'text-[#101820]'}`}>
                  {gate.title}
                </h2>
                <p className={`text-sm leading-relaxed ${idx === 0 ? 'text-slate-300' : 'text-[#475569]'}`}>
                  {gate.summary}
                </p>
              </div>
              <div className="lg:col-span-8">
                <ul className="space-y-3">
                  {gate.items.map((item) => (
                    <li
                      key={item}
                      className={`flex items-start gap-3 text-sm leading-relaxed ${
                        idx === 0 ? 'text-slate-200' : 'text-[#101820]'
                      }`}
                    >
                      <Check
                        className={`w-4 h-4 shrink-0 mt-0.5 ${idx === 0 ? 'text-[#C8F546]' : 'text-[#059669]'}`}
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}

          <div className="pt-4">
            <Link
              to="/modules"
              className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline"
            >
              <span>Browse every module in the Operqon Catalog</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      <ConversionPanel headline="Ready to launch Zill Bill across your branches?" />
    </div>
  );
}
