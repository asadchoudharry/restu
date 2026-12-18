import { Component, Suspense, type ReactNode } from 'react';
import { safeLazy } from '@/src/lib/safe-lazy';
import { ProductVisual } from '@zb/components/ProductVisual';
import type { CameraPresetId } from './HeroEcosystemScene';

const LazyHeroEcosystem = safeLazy(() => import('./HeroEcosystemScene'));
const LazyModularStack = safeLazy(() => import('./ModularStackScene'));
const LazyEnterpriseNetwork = safeLazy(() => import('./EnterpriseNetworkScene'));
const LazyKitchenSync = safeLazy(() => import('./KitchenSyncScene'));

interface ErrorBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class ThreeErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function StudioLoader({ dark, heightClass, label }: { dark?: boolean; heightClass: string; label: string }) {
  return (
    <div
      className={`w-full ${heightClass} rounded-2xl border flex flex-col items-center justify-center gap-3 px-6 text-center ${
        dark
          ? 'bg-[#0D151E] border-white/12 text-slate-300'
          : 'bg-[#F2F4EC] border-[#101820]/10 text-[#475569]'
      }`}
    >
      <div
        className={`w-9 h-9 rounded-lg border flex items-center justify-center font-mono-tabular text-xs font-bold ${
          dark
            ? 'border-[#C8F546]/40 text-[#C8F546] bg-[#101820]'
            : 'border-[#101820]/15 text-[#101820] bg-white'
        }`}
      >
        3D
      </div>
      <p className="text-xs font-medium tracking-tight">{label}</p>
    </div>
  );
}

export function HeroEcosystemStage({
  theme = 'light',
  initialPreset = 'overview',
  heightClass = 'h-[430px] sm:h-[520px] lg:h-[580px]',
  compact = false,
  badgeText,
}: {
  theme?: 'light' | 'dark';
  initialPreset?: CameraPresetId;
  heightClass?: string;
  compact?: boolean;
  badgeText?: string;
}) {
  return (
    <ThreeErrorBoundary fallback={<ProductVisual assetId="J01" priority frame="editorial" darkSurface={theme === 'dark'} />}>
      <Suspense fallback={<StudioLoader dark={theme === 'dark'} heightClass={heightClass} label="Initializing 3D Hardware Suite..." />}>
        <LazyHeroEcosystem
          theme={theme}
          initialPreset={initialPreset}
          heightClass={heightClass}
          compact={compact}
          badgeText={badgeText}
        />
      </Suspense>
    </ThreeErrorBoundary>
  );
}

export function ModularStackStage({ heightClass = 'h-[430px] sm:h-[500px] lg:h-[540px]' }: { heightClass?: string }) {
  return (
    <ThreeErrorBoundary fallback={<ProductVisual assetId="J08" frame="editorial" />}>
      <Suspense fallback={<StudioLoader dark heightClass={heightClass} label="Initializing 3D Architecture Stack..." />}>
        <LazyModularStack heightClass={heightClass} />
      </Suspense>
    </ThreeErrorBoundary>
  );
}

export function EnterpriseNetworkStage({ heightClass = 'h-[430px] sm:h-[500px] lg:h-[540px]' }: { heightClass?: string }) {
  return (
    <ThreeErrorBoundary fallback={<ProductVisual assetId="15" priority darkSurface frame="screen" />}>
      <Suspense fallback={<StudioLoader dark heightClass={heightClass} label="Initializing 3D Multi-Branch Network..." />}>
        <LazyEnterpriseNetwork heightClass={heightClass} />
      </Suspense>
    </ThreeErrorBoundary>
  );
}

export function KitchenSyncStage({ heightClass = 'h-[400px] sm:h-[470px] lg:h-[510px]' }: { heightClass?: string }) {
  return (
    <ThreeErrorBoundary fallback={<ProductVisual assetId="03" darkSurface frame="screen" />}>
      <Suspense fallback={<StudioLoader dark heightClass={heightClass} label="Initializing 3D Kitchen Pass..." />}>
        <LazyKitchenSync heightClass={heightClass} />
      </Suspense>
    </ThreeErrorBoundary>
  );
}
