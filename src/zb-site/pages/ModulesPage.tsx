import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Search } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import {
  ALL_MODULES,
  MODULE_LAYER_LABELS,
  MODULE_NAME_MAP,
  type ModuleLayer,
} from '@zb/data/modules';
import type { ProductId } from '@zb/data/products';

const LAYER_TABS: { id: 'all' | ModuleLayer; label: string }[] = [
  { id: 'all', label: 'All Capabilities (36)' },
  { id: 'core', label: 'Core Platform (5)' },
  { id: 'operational', label: 'Operations (14)' },
  { id: 'plugin', label: 'Integrations (9)' },
  { id: 'enterprise', label: 'Enterprise (8)' },
];

const PRODUCT_FILTERS: { id: 'all' | ProductId; label: string }[] = [
  { id: 'all', label: 'All Products' },
  { id: 'pos', label: 'POS' },
  { id: 'connect', label: 'Connect' },
  { id: 'pay', label: 'Pay' },
  { id: 'kitchen', label: 'Kitchen' },
  { id: 'insights', label: 'Insights' },
];

const PRODUCT_DISPLAY: Record<ProductId, string> = {
  pos: 'Zill Bill POS',
  connect: 'Zill Bill Connect',
  pay: 'Zill Bill Pay',
  kitchen: 'Zill Bill Kitchen',
  insights: 'Zill Bill Insights',
};

export default function ModulesPage() {
  const [layer, setLayer] = useState<'all' | ModuleLayer>('all');
  const [product, setProduct] = useState<'all' | ProductId>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ALL_MODULES.filter((mod) => {
      if (layer !== 'all' && mod.layer !== layer) return false;
      if (product !== 'all' && mod.productFamily !== product) return false;
      if (
        q &&
        !mod.name.toLowerCase().includes(q) &&
        !mod.summary.toLowerCase().includes(q) &&
        !mod.capabilities.some((c) => c.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [layer, product, query]);

  return (
    <div>
      {/* Hero */}
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/modules" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-xs font-medium text-[#64748B]">Operqon App Store · Modular Catalog</p>
              <h1 className="text-page-display text-[#101820]">
                Activate only the modules your restaurant actually runs.
              </h1>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
                Every Zill Bill workspace starts with a fast, uncluttered Core POS. Add operational modules, regional fiscal and payment connectors, or enterprise extensions on demand inside Operqon.
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  to="/pricing"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Build a Pricing Quote</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
            <div className="lg:col-span-7">
              <ProductVisual assetId="J08" priority frame="editorial" />
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Catalog */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-8">
          {/* Controls */}
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5 p-1.5 rounded-xl bg-[#EFF1E9] border border-[#101820]/8">
              {LAYER_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLayer(tab.id)}
                  className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    layer === tab.id ? 'bg-[#101820] text-white' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-6 relative">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <label htmlFor="module-search" className="sr-only">Search modules</label>
                <input
                  id="module-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search modules, kitchens, payments, payroll, inventory..."
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-[#F7F8F3] border border-[#101820]/15 rounded-lg focus:outline-none focus:border-[#101820]"
                />
              </div>

              <div className="md:col-span-6 flex flex-wrap md:justify-end gap-1.5">
                {PRODUCT_FILTERS.map((pf) => (
                  <button
                    key={pf.id}
                    type="button"
                    onClick={() => setProduct(pf.id)}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                      product === pf.id
                        ? 'bg-[#101820] text-white border-[#101820]'
                        : 'bg-white text-[#475569] border-[#101820]/12 hover:border-[#101820]/30'
                    }`}
                  >
                    {pf.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-[#64748B] pb-2 border-b border-[#101820]/10">
            <span>
              Showing <strong className="text-[#101820] font-mono-tabular">{filtered.length}</strong> of{' '}
              <span className="font-mono-tabular">{ALL_MODULES.length}</span> capabilities
            </span>
            <span>
              Enable or pause modules anytime inside your Operqon workspace.
            </span>
          </div>

          {filtered.length === 0 ? (
            <div className="p-10 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 text-center space-y-3">
              <p className="text-base font-semibold text-[#101820]">No modules match your current filters.</p>
              <button
                type="button"
                onClick={() => {
                  setLayer('all');
                  setProduct('all');
                  setQuery('');
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#101820] text-white cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filtered.map((mod) => (
                <article
                  key={mod.code}
                  className="rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 p-6 flex flex-col justify-between gap-5"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#059669]">
                        {MODULE_LAYER_LABELS[mod.layer]}
                      </span>
                      <span className="text-[#64748B] font-medium">
                        {PRODUCT_DISPLAY[mod.productFamily]}
                      </span>
                    </div>
                    <h2 className="text-base font-bold text-[#101820]">{mod.name}</h2>
                    <p className="text-sm text-[#475569] leading-relaxed">{mod.summary}</p>

                    <ul className="space-y-1.5 pt-2">
                      {mod.capabilities.slice(0, 3).map((cap) => (
                        <li key={cap} className="flex items-start gap-2 text-xs text-[#101820]">
                          <Check className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{cap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-4 border-t border-[#101820]/10 space-y-1.5 text-xs text-[#64748B]">
                    <div>Licensing: {mod.billingUnit}</div>
                    {mod.dependencies && mod.dependencies.length > 0 && (
                      <div className="text-[#101820] font-medium">
                        Requires: {mod.dependencies.map((c) => MODULE_NAME_MAP[c] || c).join(', ')}
                      </div>
                    )}
                    {mod.recommendedWith && mod.recommendedWith.length > 0 && (
                      <div>
                        Pairs well with: {mod.recommendedWith.map((c) => MODULE_NAME_MAP[c] || c).join(', ')}
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      <ConversionPanel headline="Need help choosing your initial Operqon modules?" submitLabel="Request Module Consultation" />
    </div>
  );
}
