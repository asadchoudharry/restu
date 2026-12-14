import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CONNECTED_WORKFLOW_STAGES } from '@zb/data/workflows';
import { ProductVisual } from './ProductVisual';

interface WorkflowExplorerProps {
  compactHeader?: boolean;
}

export function WorkflowExplorer({ compactHeader = false }: WorkflowExplorerProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const current = CONNECTED_WORKFLOW_STAGES[activeIndex];
  const isMobileScreen = current.assetId === '05c' || current.assetId === '05d';

  return (
    <div className="space-y-8">
      {!compactHeader && (
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-[#64748B] mb-2">
              Connected Order Lifecycle
            </p>
            <h2 className="text-section-display text-[#101820]">
              One order, flowing cleanly across every operating surface.
            </h2>
          </div>
          <Link
            to="/how-it-works"
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline whitespace-nowrap shrink-0"
          >
            <span>Open full walkthrough</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      )}

      {/* Accessible Interactive Stage Tabs */}
      <div
        role="tablist"
        aria-label="Restaurant order workflow stages"
        className="flex flex-wrap gap-1.5 p-1.5 rounded-xl bg-[#EFF1E9] border border-[#101820]/8"
      >
        {CONNECTED_WORKFLOW_STAGES.map((stage, index) => {
          const isActive = index === activeIndex;
          return (
            <button
              key={stage.id}
              role="tab"
              type="button"
              id={`wf-tab-${stage.id}`}
              aria-selected={isActive}
              aria-controls={`wf-panel-${stage.id}`}
              onClick={() => setActiveIndex(index)}
              className={`flex-1 min-w-[130px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-all cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-[#101820] text-white shadow-sm'
                  : 'text-[#475569] hover:text-[#101820] hover:bg-white/60'
              }`}
            >
              <span
                className={`font-mono-tabular text-[11px] ${
                  isActive ? 'text-[#C8F546]' : 'text-[#64748B]'
                }`}
              >
                {stage.stepNumber}
              </span>
              <span>{stage.label}</span>
            </button>
          );
        })}
      </div>

      {/* Stage Panel */}
      <div
        role="tabpanel"
        id={`wf-panel-${current.id}`}
        aria-labelledby={`wf-tab-${current.id}`}
        className="rounded-2xl bg-white border border-[#101820]/10 p-6 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center"
      >
        <div className="lg:col-span-5 space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
            <span className="font-mono-tabular font-semibold text-[#101820]">Step {current.stepNumber}</span>
            <span aria-hidden="true">·</span>
            <span>{current.surface}</span>
          </div>
          <h3 className="text-subsection-display text-[#101820]">{current.headline}</h3>
          <p className="text-sm sm:text-base text-[#475569] leading-relaxed">{current.description}</p>

          <ul className="space-y-2.5 pt-2 border-t border-[#101820]/8">
            {current.demoDetails.map((detail) => (
              <li key={detail} className="flex items-start gap-2.5 text-sm text-[#101820]">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>{detail}</span>
              </li>
            ))}
          </ul>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-4 text-xs text-[#64748B]">
            <span>{current.surface}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setActiveIndex((prev) => (prev === 0 ? CONNECTED_WORKFLOW_STAGES.length - 1 : prev - 1))
                }
                className="px-3 py-1.5 rounded-md border border-[#101820]/15 text-[#101820] hover:bg-[#F7F8F3] font-medium cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => setActiveIndex((prev) => (prev + 1) % CONNECTED_WORKFLOW_STAGES.length)}
                className="px-3 py-1.5 rounded-md bg-[#101820] text-white hover:bg-[#1e2c3a] font-medium cursor-pointer"
              >
                Next stage
              </button>
            </div>
          </div>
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
              frame={isMobileScreen ? 'mobile' : 'screen'}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
