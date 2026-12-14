import { useState } from 'react';
import { Check } from 'lucide-react';
import { SERVICE_EXCEPTIONS } from '@zb/data/workflows';
import { ProductVisual } from './ProductVisual';

export function ServiceExceptionSwitcher() {
  const [activeId, setActiveId] = useState(SERVICE_EXCEPTIONS[0].id);
  const current = SERVICE_EXCEPTIONS.find((s) => s.id === activeId) ?? SERVICE_EXCEPTIONS[0];

  return (
    <div className="space-y-8">
      <div
        role="tablist"
        aria-label="Real restaurant service exception scenarios"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2"
      >
        {SERVICE_EXCEPTIONS.map((item, idx) => {
          const isActive = item.id === current.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`exc-tab-${item.id}`}
              aria-selected={isActive}
              aria-controls={`exc-panel-${item.id}`}
              onClick={() => setActiveId(item.id)}
              className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                isActive
                  ? 'bg-[#101820] text-white border-[#101820]'
                  : 'bg-white text-[#101820] border-[#101820]/10 hover:border-[#101820]/30'
              }`}
            >
              <div
                className={`font-mono-tabular text-xs mb-1.5 ${
                  isActive ? 'text-[#C8F546]' : 'text-[#64748B]'
                }`}
              >
                0{idx + 1}
              </div>
              <div className="text-sm font-semibold">{item.label}</div>
              <div className={`text-xs mt-1 line-clamp-1 ${isActive ? 'text-slate-300' : 'text-[#64748B]'}`}>
                {item.situation}
              </div>
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`exc-panel-${current.id}`}
        aria-labelledby={`exc-tab-${current.id}`}
        className="rounded-2xl bg-white border border-[#101820]/10 p-6 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center"
      >
        <div className="lg:col-span-5 space-y-5">
          <p className="text-xs font-medium text-[#64748B]">{current.situation}</p>
          <h3 className="text-subsection-display text-[#101820]">{current.headline}</h3>
          <p className="text-sm sm:text-base text-[#475569] leading-relaxed">{current.howZillBillResponds}</p>

          <ul className="space-y-2.5 pt-2">
            {current.operationalSteps.map((step) => (
              <li key={step} className="flex items-start gap-2.5 text-sm text-[#101820]">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>{step}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="lg:col-span-7">
          <div
            className={`rounded-xl p-4 sm:p-6 ${
              current.assetId === '03'
                ? 'bg-[#0B1120] border border-[#101820]/20'
                : 'bg-[#F7F8F3] border border-[#101820]/8'
            }`}
          >
            <ProductVisual
              assetId={current.assetId}
              darkSurface={current.assetId === '03'}
              frame="screen"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
