import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { PosKdsSandbox } from '@zb/components/PosKdsSandbox';
import {
  EnterpriseNetworkStage,
  HeroEcosystemStage,
  KitchenSyncStage,
  ModularStackStage,
} from '@zb/components/three/SceneStage';

type TourCategory =
  | '3d-studio'
  | 'live-sandbox'
  | 'pos'
  | 'kitchen-floor'
  | 'checkout-finance'
  | 'mobile'
  | 'enterprise';
type StudioSceneKey = 'hardware' | 'architecture' | 'kitchen' | 'enterprise';

const STUDIO_SCENES: { key: StudioSceneKey; label: string; summary: string }[] = [
  {
    key: 'hardware',
    label: 'Countertop POS Suite',
    summary: 'Inspect the touchscreen POS terminal, 80mm thermal printer, dark-mode KDS display, and Waiter smartphone with material finishes and exploded-view controls.',
  },
  {
    key: 'architecture',
    label: '4-Layer Modular Stack',
    summary: 'Orbit the four-layer Zill Bill architecture from Core POS and double-entry ledger up through Operqon modules, local integrations, and enterprise controls.',
  },
  {
    key: 'kitchen',
    label: 'Synchronized Kitchen Pass',
    summary: 'Explore the 4-station dark KDS kitchen pass routing Grill, Tandoor, Fryer, and Expo orders with synchronized prep-time handovers.',
  },
  {
    key: 'enterprise',
    label: 'Multi-Branch Network',
    summary: 'Visualize central kitchen commissary replenishment, live branch sales telemetry, and multi-region fiscal sync across cities.',
  },
];

const TOUR_GROUPS: Record<
  Exclude<TourCategory, '3d-studio' | 'live-sandbox'>,
  {
    label: string;
    description: string;
    items: { assetId: string; title: string; scope: string; frame: 'screen' | 'mobile' | 'editorial'; dark?: boolean }[];
  }
> = {
  pos: {
    label: 'Counter POS & Shifts',
    description: 'Daylight counter order entry, opening float, blind Close-Z, and offline Edge Bridge queuing.',
    items: [
      { assetId: '01', title: 'Flagship POS Counter Terminal', scope: 'Zill Bill POS', frame: 'screen' },
      { assetId: '16', title: 'Sequential Shift Opening Float', scope: 'Zill Bill POS', frame: 'screen' },
      { assetId: '17', title: 'Blind Close-Z Denomination Counter', scope: 'Zill Bill POS', frame: 'screen' },
      { assetId: '18', title: 'Offline Edge Bridge Local Queue', scope: 'Zill Bill POS', frame: 'screen' },
    ],
  },
  'kitchen-floor': {
    label: 'Kitchen & Dining Floor',
    description: 'Dark-mode station KDS, interactive floor plan, omnichannel intake, and delivery dispatch.',
    items: [
      { assetId: '03', title: 'Real-Time Dark-Mode Kitchen Display', scope: 'Zill Bill Kitchen', frame: 'screen', dark: true },
      { assetId: '04', title: 'Interactive Floor Plan & Reservations', scope: 'Zill Bill POS', frame: 'screen' },
      { assetId: '14', title: 'Omnichannel Order Queue & 86 Sync', scope: 'Zill Bill Connect', frame: 'screen' },
      { assetId: '10', title: 'Delivery & Rider Dispatch Console', scope: 'Zill Bill Connect', frame: 'screen' },
    ],
  },
  'checkout-finance': {
    label: 'Checkout, Splits & Finance ERP',
    description: 'Multi-tender settlement, item/seat/equal splitting, double-entry Finance ERP, and Recipe Inventory.',
    items: [
      { assetId: '06', title: 'POS Multi-Tender Checkout', scope: 'Zill Bill Pay', frame: 'screen' },
      { assetId: '06a', title: 'Split Check by Item', scope: 'Zill Bill Pay', frame: 'screen' },
      { assetId: '06b', title: 'Split Check by Seat', scope: 'Zill Bill Pay', frame: 'screen' },
      { assetId: '06c', title: 'Equal N-Way Split Check', scope: 'Zill Bill Pay', frame: 'screen' },
      { assetId: '12', title: 'Finance & Double-Entry ERP Dashboard', scope: 'Zill Bill Insights', frame: 'screen' },
      { assetId: '07', title: 'Recipe Inventory & Mandi Purchasing', scope: 'Zill Bill Kitchen', frame: 'screen' },
    ],
  },
  mobile: {
    label: 'Mobile Apps (Waiter, Guest & Owner)',
    description: 'Coordinated smartphone screens for floor waiters, table QR diners, delivery riders, and restaurant owners.',
    items: [
      { assetId: '05a', title: 'Waiter Live Tables', scope: 'Zill Bill POS', frame: 'mobile' },
      { assetId: '05c', title: 'Waiter Modifiers & Course Fire', scope: 'Zill Bill Kitchen', frame: 'mobile' },
      { assetId: '09b', title: 'Guest QR Digital Menu', scope: 'Zill Bill Connect', frame: 'mobile' },
      { assetId: '09c', title: 'Shared Multi-Guest Table Cart', scope: 'Zill Bill Connect', frame: 'mobile' },
      { assetId: '08a', title: 'Owner Pulse Multi-Branch Sales', scope: 'Zill Bill Insights', frame: 'mobile' },
      { assetId: '08c', title: 'Owner Pulse Anti-Fraud Alerts', scope: 'Zill Bill Insights', frame: 'mobile' },
    ],
  },
  enterprise: {
    label: 'Operqon, Staff & Multi-Branch',
    description: 'Operqon App Store, payment integration setup wizard, shift payroll, and enterprise command center.',
    items: [
      { assetId: '11', title: 'Operqon App Store Module Console', scope: 'Operqon', frame: 'screen' },
      { assetId: '19', title: '3-Step Payment Integration Wizard', scope: 'Zill Bill Pay', frame: 'screen' },
      { assetId: '02', title: 'Daily Restaurant Management Dashboard', scope: 'Zill Bill Insights', frame: 'screen' },
      { assetId: '13', title: 'Staff Roster, Attendance & Peshgi Payroll', scope: 'Zill Bill Insights', frame: 'screen' },
      { assetId: '15', title: 'Multi-Branch Enterprise Command Center', scope: 'Enterprise', frame: 'screen' },
    ],
  },
};

export default function ProductToursPage() {
  const [category, setCategory] = useState<TourCategory>('3d-studio');
  const [studioScene, setStudioScene] = useState<StudioSceneKey>('hardware');
  const activeGroup = category === '3d-studio' || category === 'live-sandbox' ? null : TOUR_GROUPS[category];
  const activeStudio = STUDIO_SCENES.find((s) => s.key === studioScene) ?? STUDIO_SCENES[0];

  return (
    <div>
      <section className="pt-10 pb-12 lg:pt-14 lg:pb-16 zb-hero-backdrop">
        <div className="zb-container">
          <Breadcrumbs currentPath="/product-tours" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Interactive 3D Studio & Interface Gallery</p>
            <h1 className="text-page-display text-[#101820]">
              Explore every Zill Bill operating surface up close.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Orbit real-time 3D hardware and architecture scenes or browse Zill Bill interfaces organized by restaurant workflow—built with Daylight counter screens and Dark Kitchen displays.
            </p>
          </div>
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div role="tablist" aria-label="Product tour screen categories" className="flex flex-wrap gap-2">
            <button
              type="button"
              role="tab"
              aria-selected={category === '3d-studio'}
              onClick={() => setCategory('3d-studio')}
              className={`px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                category === '3d-studio'
                  ? 'bg-[#101820] text-[#C8F546]'
                  : 'bg-[#F7F8F3] text-[#475569] hover:text-[#101820] border border-[#101820]/10'
              }`}
            >
              Interactive 3D Studio
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={category === 'live-sandbox'}
              onClick={() => setCategory('live-sandbox')}
              className={`px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                category === 'live-sandbox'
                  ? 'bg-[#101820] text-[#C8F546]'
                  : 'bg-[#F7F8F3] text-[#475569] hover:text-[#101820] border border-[#101820]/10'
              }`}
            >
              Live POS & KDS Sandbox
            </button>
            {(Object.keys(TOUR_GROUPS) as Exclude<TourCategory, '3d-studio' | 'live-sandbox'>[]).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={category === key}
                onClick={() => setCategory(key)}
                className={`px-4 py-2.5 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  category === key
                    ? 'bg-[#101820] text-white'
                    : 'bg-[#F7F8F3] text-[#475569] hover:text-[#101820] border border-[#101820]/10'
                }`}
              >
                {TOUR_GROUPS[key].label}
              </button>
            ))}
          </div>

          {category === 'live-sandbox' ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="text-sm sm:text-base text-[#475569] max-w-2xl">
                  Punch real counter orders, fire them directly to the dark Kitchen Display board, bump tickets through prep stages, and generate an 80mm fiscal receipt with regional tax toggles.
                </p>
                <Link
                  to="/live-sandbox"
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#101820] hover:underline whitespace-nowrap"
                >
                  <span>Open Full-Screen Sandbox</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              </div>
              <PosKdsSandbox compact />
            </div>
          ) : category === '3d-studio' ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="text-sm sm:text-base text-[#475569] max-w-2xl">{activeStudio.summary}</p>
                <div
                  role="tablist"
                  aria-label="3D scene selector"
                  className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F7F8F3] border border-[#101820]/10"
                >
                  {STUDIO_SCENES.map((sc) => (
                    <button
                      key={sc.key}
                      type="button"
                      role="tab"
                      aria-selected={studioScene === sc.key}
                      onClick={() => setStudioScene(sc.key)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        studioScene === sc.key
                          ? 'bg-[#101820] text-[#C8F546]'
                          : 'text-[#475569] hover:text-[#101820]'
                      }`}
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>
              </div>

              {studioScene === 'hardware' && (
                <HeroEcosystemStage theme="light" heightClass="h-[460px] sm:h-[540px] lg:h-[600px]" />
              )}
              {studioScene === 'architecture' && (
                <ModularStackStage heightClass="h-[460px] sm:h-[540px] lg:h-[600px]" />
              )}
              {studioScene === 'kitchen' && (
                <KitchenSyncStage heightClass="h-[460px] sm:h-[540px] lg:h-[600px]" />
              )}
              {studioScene === 'enterprise' && (
                <EnterpriseNetworkStage heightClass="h-[460px] sm:h-[540px] lg:h-[600px]" />
              )}
            </div>
          ) : (
            activeGroup && (
              <>
                <p className="text-sm sm:text-base text-[#475569] max-w-2xl">{activeGroup.description}</p>

                <div
                  className={`grid gap-8 ${
                    category === 'mobile' ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 lg:grid-cols-2'
                  }`}
                >
                  {activeGroup.items.map((item) => (
                    <article
                      key={item.assetId}
                      className={`zb-card-lift p-6 rounded-2xl border space-y-4 ${
                        item.dark
                          ? 'bg-[#0B1120] border-[#101820] text-white'
                          : 'bg-[#F7F8F3] border-[#101820]/10 text-[#101820]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-base font-bold">{item.title}</h2>
                        <span className={`font-mono-tabular text-xs ${item.dark ? 'text-[#C8F546]' : 'text-[#64748B]'}`}>
                          {item.scope}
                        </span>
                      </div>
                      <ProductVisual assetId={item.assetId} darkSurface={item.dark} frame={item.frame} />
                    </article>
                  ))}
                </div>
              </>
            )
          )}
        </div>
      </section>

      <ConversionPanel headline="Want a live guided tour tailored to your menu?" />
    </div>
  );
}
