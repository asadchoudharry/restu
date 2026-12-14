import { Link, useParams } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { FAQAccordion } from '@zb/components/FAQAccordion';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { INDUSTRY_SOLUTIONS, SOLUTION_MAP } from '@zb/data/solutions';
import { PRODUCT_MAP } from '@zb/data/products';
import { ALL_MODULES, MODULE_LAYER_LABELS, MODULE_NAME_MAP } from '@zb/data/modules';
import NotFoundPage from './NotFoundPage';

export default function SolutionDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const solution = slug ? SOLUTION_MAP[slug] : undefined;

  if (!solution) {
    return <NotFoundPage />;
  }

  const resolvedModules = solution.recommendedModules
    .map((code) => ALL_MODULES.find((m) => m.code === code))
    .filter((m): m is NonNullable<typeof m> => Boolean(m));

  const otherSolutions = INDUSTRY_SOLUTIONS.filter((s) => s.slug !== solution.slug).slice(0, 4);

  return (
    <div>
      {/* Industry Hero */}
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath={`/solutions/${solution.slug}`} />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-xs font-medium text-[#64748B]">Industry Solution · {solution.name}</p>
              <h1 className="text-page-display text-[#101820]">{solution.heroHeadline}</h1>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">{solution.heroSummary}</p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  to={`/book-demo?tier=${encodeURIComponent(solution.name)}&modules=${encodeURIComponent(
                    solution.recommendedModules.map((c) => MODULE_NAME_MAP[c] || c).join(',')
                  )}`}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Book a {solution.shortName} Demo</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/pricing"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Customize Modules</span>
                </Link>
              </div>
            </div>
            <div className="lg:col-span-7">
              <ProductVisual
                assetId={solution.heroAssetId}
                priority
                frame={solution.heroAssetId.startsWith('J') ? 'editorial' : 'screen'}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Operating Challenges */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Operational Friction</p>
            <h2 className="text-section-display text-[#101820]">
              What slows {solution.name.toLowerCase()} down today.
            </h2>
          </div>
          <div className="lg:col-span-8 divide-y divide-[#101820]/10 border-t border-[#101820]/10">
            {solution.challenges.map((ch, idx) => (
              <div key={ch.title} className="py-6 grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-6">
                <div className="sm:col-span-2 font-mono-tabular text-xs font-semibold text-[#64748B] pt-1">
                  0{idx + 1}
                </div>
                <div className="sm:col-span-10 space-y-1.5">
                  <h3 className="text-lg font-bold text-[#101820]">{ch.title}</h3>
                  <p className="text-sm sm:text-base text-[#475569] leading-relaxed">{ch.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Realistic Industry Workflow + Secondary Product Visual */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#64748B]">Connected Service Workflow</p>
              <h2 className="text-section-display text-[#101820]">How a shift runs on Zill Bill.</h2>
            </div>
            <div className="space-y-4">
              {solution.workflowSteps.map((ws) => (
                <div key={ws.step} className="p-5 rounded-xl bg-white border border-[#101820]/10 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs text-[#64748B]">
                    <span className="font-mono-tabular font-semibold text-[#059669]">{ws.step}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ws.surface}</span>
                  </div>
                  <p className="text-sm text-[#101820] leading-relaxed">{ws.detail}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="lg:col-span-6">
            <ProductVisual
              assetId={solution.secondaryAssetId}
              darkSurface={solution.secondaryAssetId === '03' || solution.secondaryAssetId === 'J05'}
              frame={solution.secondaryAssetId.startsWith('J') ? 'editorial' : 'screen'}
            />
          </div>
        </div>
      </section>

      {/* Recommended Product Combination & Modular Guidance */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Recommended Zill Bill Configuration</p>
            <h2 className="text-section-display text-[#101820]">Start clean and add modules as volume grows.</h2>
            <p className="text-base text-[#475569] leading-relaxed">{solution.modularGuidance}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {resolvedModules.map((mod) => (
              <div key={mod.code} className="p-5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 space-y-2">
                <p className="text-xs font-semibold text-[#059669]">
                  {MODULE_LAYER_LABELS[mod.layer]}
                </p>
                <h3 className="text-base font-bold text-[#101820]">{mod.name}</h3>
                <p className="text-xs text-[#475569] leading-relaxed">{mod.summary}</p>
              </div>
            ))}
          </div>

          <div className="pt-4 flex flex-wrap items-center gap-3 text-xs">
            <span className="text-[#64748B] font-medium">Recommended products:</span>
            {solution.recommendedProducts.map((pid) => (
              <Link
                key={pid}
                to={PRODUCT_MAP[pid].slug}
                className="px-3 py-1.5 rounded-lg bg-[#F7F8F3] border border-[#101820]/12 font-semibold text-[#101820] hover:bg-[#EFF1E9]"
              >
                {PRODUCT_MAP[pid].name}
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Industry FAQ & Related Solutions */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-7 space-y-4">
            <p className="text-xs font-medium text-[#64748B]">{solution.name} FAQ</p>
            <h2 className="text-subsection-display text-[#101820]">Operational questions.</h2>
            <FAQAccordion items={solution.faqs} />
          </div>
          <div className="lg:col-span-5 p-7 rounded-2xl bg-white border border-[#101820]/10 space-y-4 h-fit">
            <p className="text-xs font-medium text-[#64748B]">Explore Other Formats</p>
            <div className="divide-y divide-[#101820]/10">
              {otherSolutions.map((other) => (
                <Link
                  key={other.slug}
                  to={`/solutions/${other.slug}`}
                  className="py-3.5 flex items-center justify-between gap-3 group"
                >
                  <div>
                    <div className="text-sm font-semibold text-[#101820]">{other.name}</div>
                    <div className="text-xs text-[#64748B] line-clamp-1">{other.tagline}</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#64748B] group-hover:text-[#101820] shrink-0" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>

      <ConversionPanel
        headline={`See Zill Bill configured for ${solution.name.toLowerCase()}.`}
        defaultPlan={solution.name}
        defaultModules={solution.recommendedModules.map((c) => MODULE_NAME_MAP[c] || c)}
        submitLabel={`Book a ${solution.shortName} Demo`}
      />
    </div>
  );
}
