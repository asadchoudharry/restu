import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { INDUSTRY_SOLUTIONS, ROLE_PROFILES } from '@zb/data/solutions';
import { MODULE_NAME_MAP } from '@zb/data/modules';

export default function SolutionsOverviewPage() {
  return (
    <div>
      <section className="pt-10 pb-12 lg:pt-14 lg:pb-16 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/solutions" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Industry & Role Solutions</p>
            <h1 className="text-page-display text-[#101820]">
              One modular operating system tailored to nine hospitality formats and seven team roles.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Whether you pour 200 morning coffees at a single counter or orchestrate dine-in courses across multi-city branches, Zill Bill activates only the surfaces and modules your format requires.
            </p>
          </div>
        </div>
      </section>

      {/* By Business Type (All 9 Verticals) */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-medium text-[#64748B]">By Business Type</p>
            <h2 className="text-section-display text-[#101820]">Select your restaurant format.</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {INDUSTRY_SOLUTIONS.map((sol) => (
              <Link
                key={sol.slug}
                to={`/solutions/${sol.slug}`}
                className="group p-6 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 hover:border-[#101820]/30 flex flex-col justify-between gap-5 transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-bold text-[#101820]">{sol.name}</h3>
                    <ArrowRight
                      className="w-4 h-4 text-[#64748B] group-hover:text-[#101820] group-hover:translate-x-0.5 transition-all shrink-0"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-sm text-[#475569] leading-relaxed">{sol.tagline}</p>
                </div>
                <div className="pt-4 border-t border-[#101820]/10 text-xs text-[#64748B] truncate">
                  Includes: {sol.recommendedModules.slice(0, 2).map((c) => MODULE_NAME_MAP[c] || c).join(' · ')}
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* By Business Role (All 7 Roles with Anchor IDs) */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-medium text-[#64748B]">By Business Role</p>
            <h2 className="text-section-display text-[#101820]">Purpose-built interfaces for every person on shift.</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {ROLE_PROFILES.map((role) => (
              <article
                key={role.id}
                id={`role-${role.id}`}
                className="scroll-mt-24 p-7 rounded-2xl bg-white border border-[#101820]/10 flex flex-col justify-between gap-5"
              >
                <div className="space-y-3">
                  <p className="text-xs font-medium text-[#64748B]">{role.surface}</p>
                  <h3 className="text-xl font-bold text-[#101820]">{role.role}</h3>
                  <p className="text-sm font-medium text-[#101820]">{role.headline}</p>
                  <p className="text-sm text-[#475569] leading-relaxed">{role.summary}</p>
                  <ul className="space-y-1.5 pt-2">
                    {role.keyJobs.map((job) => (
                      <li key={job} className="flex items-start gap-2 text-xs text-[#101820]">
                        <Check className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{job}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <Link
                  to={role.targetPath}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101820] hover:underline"
                >
                  <span>Explore primary surface</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </article>
            ))}
          </div>
        </div>
      </section>

      <ConversionPanel headline="Get a configuration tailored to your exact restaurant format." />
    </div>
  );
}
