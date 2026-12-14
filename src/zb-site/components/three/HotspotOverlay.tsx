import { Link } from 'react-router-dom';
import { ArrowRight, X } from 'lucide-react';
import * as THREE from 'three';

export interface SceneHotspotDef<TPreset extends string = string> {
  id: string;
  index: number;
  label: string;
  headline: string;
  specSummary: string;
  worldPosition: [number, number, number];
  preset: TPreset;
  ctaLabel?: string;
  ctaTo?: string;
}

export interface ProjectedHotspot {
  id: string;
  x: number;
  y: number;
  visible: boolean;
}

const _projVec = new THREE.Vector3();

/**
 * Projects an array of 3D hotspot anchors into container pixel coordinates
 * using a single module-scoped Vector3 (zero GC allocations per frame).
 */
export function projectHotspotsToContainer<TPreset extends string>(
  hotspots: SceneHotspotDef<TPreset>[],
  camera: THREE.Camera,
  width: number,
  height: number,
  targetMap: Record<string, ProjectedHotspot>,
  getDynamicOffset?: (hotspot: SceneHotspotDef<TPreset>) => [number, number, number]
): void {
  for (let i = 0; i < hotspots.length; i += 1) {
    const h = hotspots[i];
    const [wx, wy, wz] = h.worldPosition;
    if (getDynamicOffset) {
      const [ox, oy, oz] = getDynamicOffset(h);
      _projVec.set(wx + ox, wy + oy, wz + oz);
    } else {
      _projVec.set(wx, wy, wz);
    }
    _projVec.project(camera);

    const inFront = _projVec.z >= -1 && _projVec.z <= 1;
    const x = (_projVec.x * 0.5 + 0.5) * width;
    const y = (-_projVec.y * 0.5 + 0.5) * height;
    // Keep pins safely away from top title and bottom dock edges
    const inBounds = inFront && x > 28 && x < width - 28 && y > 48 && y < height - 108;

    const existing = targetMap[h.id];
    if (existing) {
      existing.x = x;
      existing.y = y;
      existing.visible = inBounds;
    } else {
      targetMap[h.id] = { id: h.id, x, y, visible: inBounds };
    }
  }
}

interface HotspotOverlayProps<TPreset extends string> {
  hotspots: SceneHotspotDef<TPreset>[];
  projectedRef: React.MutableRefObject<Record<string, ProjectedHotspot>>;
  pinElementsRef: React.MutableRefObject<Record<string, HTMLButtonElement | null>>;
  activeHotspotId: string | null;
  showHotspots: boolean;
  onSelectHotspot: (hotspot: SceneHotspotDef<TPreset>) => void;
  onCloseInspector: () => void;
  dockOpen: boolean;
  darkSurface?: boolean;
}

/**
 * Renders crisp projected 3D hotspot pins and a docked bottom spec inspector strip
 * (zero backdrop-filter over WebGL, zero mid-viewport occlusion).
 */
export function HotspotOverlay<TPreset extends string>({
  hotspots,
  pinElementsRef,
  activeHotspotId,
  showHotspots,
  onSelectHotspot,
  onCloseInspector,
  dockOpen,
  darkSurface = false,
}: HotspotOverlayProps<TPreset>) {
  const activeHotspot = hotspots.find((h) => h.id === activeHotspotId) ?? null;

  return (
    <>
      {/* Projected 3D Feature Pins (positions updated imperatively via transform in rAF) */}
      {showHotspots && (
        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
          {hotspots.map((hotspot) => {
            const isSelected = hotspot.id === activeHotspotId;
            return (
              <button
                key={hotspot.id}
                ref={(el) => {
                  pinElementsRef.current[hotspot.id] = el;
                }}
                type="button"
                aria-label={`Inspect ${hotspot.label}`}
                aria-pressed={isSelected}
                onClick={() => onSelectHotspot(hotspot)}
                style={{
                  transform: 'translate3d(-999px, -999px, 0)',
                  opacity: 0,
                }}
                className={`pointer-events-auto absolute top-0 left-0 -ml-3.5 -mt-3.5 inline-flex items-center gap-1.5 rounded-full border text-[11px] font-bold transition-colors duration-150 cursor-pointer shadow-md ${
                  isSelected
                    ? 'bg-[#C8F546] text-[#101820] border-[#101820] px-2.5 py-1 z-20'
                    : darkSurface
                    ? 'bg-[#101820]/95 text-[#C8F546] border-[#C8F546]/60 hover:bg-[#C8F546] hover:text-[#101820] px-2 py-1'
                    : 'bg-[#101820]/95 text-white border-white/30 hover:bg-[#C8F546] hover:text-[#101820] hover:border-[#101820] px-2 py-1'
                }`}
              >
                <span className="font-mono-tabular leading-none">{hotspot.index}</span>
                <span className="hidden sm:inline whitespace-nowrap leading-none">{hotspot.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Docked Spec Inspector Strip (anchored directly above bottom dock — center stays unobstructed) */}
      {activeHotspot && showHotspots && (
        <div
          className={`pointer-events-auto absolute left-1/2 -translate-x-1/2 z-20 w-[min(640px,92%)] transition-[bottom] duration-200 ${
            dockOpen ? 'bottom-[86px] sm:bottom-[76px]' : 'bottom-12'
          }`}
        >
          <div className="rounded-xl bg-[#101820]/95 text-white border border-white/15 px-4 py-3 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-[#C8F546]">
                <span className="font-mono-tabular">0{activeHotspot.index}</span>
                <span>·</span>
                <span>{activeHotspot.label}</span>
              </div>
              <div className="text-xs sm:text-sm font-bold text-white leading-snug">
                {activeHotspot.headline}
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                {activeHotspot.specSummary}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {activeHotspot.ctaTo && activeHotspot.ctaLabel && (
                <Link
                  to={activeHotspot.ctaTo}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63] whitespace-nowrap transition-colors"
                >
                  <span>{activeHotspot.ctaLabel}</span>
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </Link>
              )}
              <button
                type="button"
                onClick={onCloseInspector}
                aria-label="Close feature inspector"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Imperatively updates projected hotspot pin DOM transforms inside the Three.js loop
 * so React never re-renders on camera orbit frames.
 */
export function syncHotspotPinDom(
  projected: Record<string, ProjectedHotspot>,
  pinElements: Record<string, HTMLButtonElement | null>
): void {
  for (const id in projected) {
    const el = pinElements[id];
    if (!el) continue;
    const p = projected[id];
    if (p.visible) {
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      el.style.opacity = '1';
      el.style.pointerEvents = 'auto';
    } else {
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
    }
  }
}
