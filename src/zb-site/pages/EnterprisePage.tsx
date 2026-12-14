import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { EnterpriseNetworkStage } from '@zb/components/three/SceneStage';
import { ENTERPRISE_MODULES } from '@zb/data/modules';

export default function EnterprisePage() {
  const [heroView, setHeroView] = useState<'3d' | 'ui'>('3d');

  return (
    <div>
      {/* Dark Executive Hero */}
      <section className="dark-surface pt-10 pb-16 lg:pt-14 lg:pb-24 zb-dark-architectural text-white">
        <div className="zb-container">
          <Breadcrumbs currentPath="/enterprise" darkSurface />
          <div className="max-w-4xl space-y-5">
            <p className="text-xs font-medium text-[#C8F546]">Zill Bill Enterprise · Multi-Branch & Franchise Architecture</p>
            <h1 className="text-page-display text-white">
              Multi-branch restaurant control built on strict ledger and tenant discipline.
            </h1>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
              Operate multi-city branches, central kitchens, virtual dark kitchen brands, and franchise networks on one unified platform engineered with database-level tenant isolation, immutable audit logs, and configurable multi-currency precision.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <a
                href="#enterprise-inquiry"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg transition-colors"
              >
                <span>Talk to Enterprise Sales</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </a>
              <Link
                to="/whats-new"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-white/10 hover:bg-white/15 rounded-lg border border-white/15 transition-colors"
              >
                <span>Explore Platform Suites</span>
              </Link>
            </div>
          </div>

          <div className="mt-10 lg:mt-14 space-y-4">
            <div className="flex justify-end">
              <div
                role="tablist"
                aria-label="Enterprise visual mode"
                className="inline-flex items-center gap-1 p-1 rounded-lg bg-white/8 border border-white/12"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={heroView === '3d'}
                  onClick={() => setHeroView('3d')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    heroView === '3d' ? 'bg-[#C8F546] text-[#101820]' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  3D Command Topology
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={heroView === 'ui'}
                  onClick={() => setHeroView('ui')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    heroView === 'ui' ? 'bg-[#C8F546] text-[#101820]' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Command Center UI
                </button>
              </div>
            </div>

            {heroView === '3d' ? (
              <EnterpriseNetworkStage heightClass="h-[440px] sm:h-[510px] lg:h-[550px]" />
            ) : (
              <ProductVisual assetId="15" priority darkSurface frame="screen" />
            )}
          </div>
        </div>
      </section>

      {/* Core Multi-Branch Governance */}
      <section className="zb-section bg-white">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Enterprise Architectural Guarantees</p>
            <h2 className="text-section-display text-[#101820]">
              Built from day one for governance, auditability, and regional expansion.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              {
                title: 'Database-Level Tenant Isolation',
                category: 'Security Architecture',
                body: 'Every restaurant group and legal entity operates behind strict database-level row isolation so operational and financial records stay cleanly segregated.',
              },
              {
                title: 'Role-Based Access & Rektrs ID',
                category: 'Identity & Permissions',
                body: 'Owners and managers authenticate through Rektrs ID single sign-on, while fast Staff PINs remain scoped strictly to authorized tills and floor devices.',
              },
              {
                title: 'Immutable Audit Trail',
                category: 'Financial Integrity',
                body: 'PIN access, voids, discounts, splits, wastage, petty-cash payouts, peshgi advances, Close-Z, and module toggles are logged permanently for management review.',
              },
              {
                title: 'Configurable Multi-Currency Precision',
                category: 'Regional Readiness',
                body: 'Supports 2-decimal currencies (PKR, AED, SAR) and 3-decimal GCC currencies (KWD, BHD) in exact minor units with balanced double-entry journals.',
              },
              {
                title: 'Provincial & Multi-Country Fiscal Support',
                category: 'Fiscal Connectivity',
                body: 'Configure distinct provincial and international tax profiles per branch across PRA e-IMS, FBR, SRB/KPRA/BRA, and ZATCA Phase-2 / GCC VAT.',
              },
              {
                title: 'Structured Multi-Branch Rollout',
                category: 'Dedicated Onboarding',
                body: 'Our implementation engineers coordinate menu standardization, local network setup, and phased branch onboarding across every city you operate in.',
              },
            ].map((item) => (
              <div key={item.title} className="p-6 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 space-y-2.5">
                <p className="text-xs font-medium text-[#059669]">{item.category}</p>
                <h3 className="text-base font-bold text-[#101820]">{item.title}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Enterprise Extensions */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Enterprise & AI Suite</p>
            <h2 className="text-section-display text-[#101820]">
              Dedicated enterprise modules built for chains, commissaries, and dark kitchens.
            </h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Scale from your flagship locations into centralized production, franchise royalties, multi-brand dark kitchens, and AI-assisted ordering on one cohesive system.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {ENTERPRISE_MODULES.map((mod) => (
              <article key={mod.code} className="p-6 rounded-2xl bg-white border border-[#101820]/10 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#059669]">Enterprise Module</span>
                  <span className="text-[#64748B]">{mod.billingUnit}</span>
                </div>
                <h3 className="text-lg font-bold text-[#101820]">{mod.name}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{mod.summary}</p>
                <ul className="space-y-1.5 pt-2">
                  {mod.capabilities.map((cap) => (
                    <li key={cap} className="flex items-start gap-2 text-xs text-[#101820]">
                      <Check className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{cap}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      <div id="enterprise-inquiry">
        <ConversionPanel
          headline="Plan your multi-branch rollout with our architecture team."
          subheadline="Share your branch footprint, central kitchen structure, and regional fiscal requirements for a tailored enterprise consultation."
          inquiryType="enterprise"
          defaultPlan="Enterprise Multi-Branch"
          submitLabel="Request Enterprise Consultation"
        />
      </div>
    </div>
  );
}
