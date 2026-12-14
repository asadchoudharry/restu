import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { HeroEcosystemStage } from '@zb/components/three/SceneStage';
import { HARDWARE_CATEGORIES } from '@zb/data/workflows';

export default function HardwarePage() {
  return (
    <div>
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 zb-hero-backdrop">
        <div className="zb-container">
          <Breadcrumbs currentPath="/hardware" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-xs font-medium text-[#64748B]">Hardware Compatibility</p>
              <h1 className="text-page-display text-[#101820]">
                Flexible restaurant hardware without proprietary lock-in.
              </h1>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
                Zill Bill runs on commercial touch POS terminals, modern tablets, staff smartphones, ESC/POS thermal receipt printers, and mounted KDS displays—verified for your exact floor and counter setup during onboarding.
              </p>
              <Link
                to="/contact"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>Verify Your Existing Hardware</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
            <div className="lg:col-span-7">
              <HeroEcosystemStage
                theme="light"
                initialPreset="overview"
                heightClass="h-[400px] sm:h-[470px]"
                badgeText="3D Hardware Studio · Inspect Finishes & Explode View"
              />
            </div>
          </div>
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 md:grid-cols-2 gap-6">
          {HARDWARE_CATEGORIES.map((hw, idx) => (
            <article
              key={hw.id}
              className="p-7 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <div className="font-mono-tabular text-xs font-semibold text-[#64748B]">0{idx + 1}</div>
                <div>
                  <h2 className="text-xl font-bold text-[#101820]">{hw.category}</h2>
                  <p className="text-sm text-[#475569] mt-1">{hw.summary}</p>
                </div>
                <ul className="space-y-2.5 pt-2">
                  {hw.confirmedGuidance.map((item) => (
                    <li key={item} className="flex items-start gap-2.5 text-sm text-[#101820]">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <p className="pt-4 border-t border-[#101820]/10 text-xs text-[#64748B] leading-relaxed">{hw.notes}</p>
            </article>
          ))}
        </div>
      </section>

      <ConversionPanel
        headline="Need a hardware checklist for your branch layout?"
        submitLabel="Request Hardware Review"
      />
    </div>
  );
}
