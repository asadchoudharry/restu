import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { HeroEcosystemStage } from '@zb/components/three/SceneStage';
import { PRODUCT_FAMILIES } from '@zb/data/products';

export default function ProductsOverviewPage() {
  const [heroView, setHeroView] = useState<'3d' | 'visual'>('3d');

  return (
    <div>
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 zb-hero-backdrop">
        <div className="zb-container">
          <Breadcrumbs currentPath="/products" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Zill Bill Product Ecosystem</p>
            <h1 className="text-page-display text-[#101820]">Five products. One restaurant operating system.</h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Every Zill Bill product is built for a specific operating surface—counter, dining floor, checkout, kitchen line, and back office—while sharing one unified menu, permissions model, and double-entry ledger.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/book-demo"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>Book a Demo</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/modules"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>Browse Operqon Modules</span>
              </Link>
            </div>
          </div>

          <div className="mt-10 lg:mt-14 space-y-4">
            <div className="flex justify-end">
              <div
                role="tablist"
                aria-label="Products showcase mode"
                className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#101820]/6 border border-[#101820]/10"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={heroView === '3d'}
                  onClick={() => setHeroView('3d')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    heroView === '3d' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  Interactive 3D Suite
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={heroView === 'visual'}
                  onClick={() => setHeroView('visual')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    heroView === 'visual' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  Ecosystem Visual
                </button>
              </div>
            </div>

            {heroView === '3d' ? (
              <HeroEcosystemStage theme="light" heightClass="h-[430px] sm:h-[510px] lg:h-[550px]" />
            ) : (
              <ProductVisual assetId="J07" priority frame="editorial" />
            )}
          </div>
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-12">
          {PRODUCT_FAMILIES.map((product, idx) => {
            const isKitchen = product.id === 'kitchen';
            const reverse = idx % 2 === 1;
            return (
              <article
                key={product.id}
                className={`rounded-3xl p-6 sm:p-10 lg:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center border ${
                  isKitchen
                    ? 'dark-surface bg-[#101820] text-white border-white/10'
                    : 'bg-[#F7F8F3] text-[#101820] border-[#101820]/10'
                }`}
              >
                <div className={`lg:col-span-5 space-y-5 ${reverse ? 'lg:order-2' : ''}`}>
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className={`font-mono-tabular text-xs font-semibold ${
                        isKitchen ? 'text-[#C8F546]' : 'text-[#64748B]'
                      }`}
                    >
                      0{idx + 1} · {product.name}
                    </span>
                  </div>
                  <h2 className={`text-subsection-display ${isKitchen ? 'text-white' : 'text-[#101820]'}`}>
                    {product.heroHeadline}
                  </h2>
                  <p className={`text-sm sm:text-base leading-relaxed ${isKitchen ? 'text-slate-300' : 'text-[#475569]'}`}>
                    {product.heroSubheadline}
                  </p>
                  <ul className="space-y-2.5">
                    {product.homepageHighlights.slice(0, 3).map((item) => (
                      <li
                        key={item}
                        className={`flex items-start gap-2.5 text-sm ${isKitchen ? 'text-slate-200' : 'text-[#101820]'}`}
                      >
                        <Check
                          className={`w-4 h-4 shrink-0 mt-0.5 ${isKitchen ? 'text-[#C8F546]' : 'text-[#059669]'}`}
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="pt-2">
                    <Link
                      to={product.slug}
                      className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg transition-colors ${
                        isKitchen
                          ? 'bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63]'
                          : 'bg-[#101820] text-white hover:bg-[#1e2c3a]'
                      }`}
                    >
                      <span>Explore {product.name}</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </Link>
                  </div>
                </div>

                <div className={`lg:col-span-7 ${reverse ? 'lg:order-1' : ''}`}>
                  <ProductVisual assetId={product.heroAssetId} darkSurface={isKitchen} frame="none" />
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <ConversionPanel />
    </div>
  );
}
