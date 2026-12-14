import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { HELP_GUIDES, type HelpGuide } from '@zb/data/workflows';

const CATEGORIES: ('All' | HelpGuide['category'])[] = [
  'All',
  'Counter & Shifts',
  'Kitchen & Floor',
  'Offline & Sync',
  'Plugins & Modules',
];

export default function HelpCenterPage() {
  const [selectedCat, setSelectedCat] = useState<'All' | HelpGuide['category']>('All');

  const visibleGuides =
    selectedCat === 'All' ? HELP_GUIDES : HELP_GUIDES.filter((g) => g.category === selectedCat);

  return (
    <div>
      <section className="pt-10 pb-12 lg:pt-14 lg:pb-16 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/help" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Zill Bill Help Center</p>
            <h1 className="text-page-display text-[#101820]">
              Step-by-step operational guides for every restaurant shift.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Practical workflows covering sequential shift floats, blind Close-Z, Local Edge Bridge offline behavior, KDS prep synchronization, and direct integration setup.
            </p>
          </div>
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-8">
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCat(cat)}
                className={`px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                  selectedCat === cat
                    ? 'bg-[#101820] text-white'
                    : 'bg-[#F7F8F3] text-[#475569] hover:text-[#101820] border border-[#101820]/10'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="space-y-6">
            {visibleGuides.map((guide) => (
              <article
                key={guide.id}
                className="p-6 sm:p-8 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
                  <span className="font-semibold text-[#101820]">{guide.category}</span>
                  <span className="font-mono-tabular">{guide.prdScope}</span>
                </div>
                <div className="space-y-2 max-w-3xl">
                  <h2 className="text-xl sm:text-2xl font-bold text-[#101820]">{guide.title}</h2>
                  <p className="text-sm sm:text-base text-[#475569] leading-relaxed">{guide.summary}</p>
                </div>
                <ol className="space-y-3 pt-3 border-t border-[#101820]/10">
                  {guide.steps.map((step, idx) => (
                    <li key={step} className="flex items-start gap-3 text-sm text-[#101820] leading-relaxed">
                      <span className="font-mono-tabular text-xs font-semibold text-[#059669] pt-0.5 shrink-0">
                        0{idx + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </article>
            ))}
          </div>

          <div className="p-7 rounded-2xl bg-[#101820] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div>
              <h2 className="text-lg font-bold">Need direct operational support?</h2>
              <p className="text-sm text-slate-300 mt-1">
                Submit a support request with your branch and module details.
              </p>
            </div>
            <Link
              to="/support"
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg whitespace-nowrap shrink-0"
            >
              <span>Open Support Request</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
