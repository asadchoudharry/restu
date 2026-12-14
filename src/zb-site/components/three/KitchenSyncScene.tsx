import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ChevronDown, ChevronUp, MapPin } from 'lucide-react';
import {
  applyStudioEnvironment,
  createContactShadowMesh,
  createRoundedRectShape,
  createStudioGridTexture,
  createStudioRenderer,
  detectSoftwareGl,
  disposeObject3D,
  isWebGLAvailable,
  prefersReducedMotion,
  scheduleAfterDraw,
} from './threeEngine';
import { createKdsScreenTexture } from './screenTextures';
import {
  HotspotOverlay,
  projectHotspotsToContainer,
  syncHotspotPinDom,
  type ProjectedHotspot,
  type SceneHotspotDef,
} from './HotspotOverlay';
import { ProductVisual } from '@zb/components/ProductVisual';

type StationView = 'pass' | 'grill' | 'fryer' | 'expo';

const STATION_VIEWS: Record<
  StationView,
  { label: string; caption: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  pass: {
    label: 'Full Kitchen Pass',
    caption: 'Synchronized Grill, Tandoor, Fryer, and Expo stations routing live orders across one stainless pass.',
    pos: [0.3, 2.55, 5.4],
    target: [0, 1.15, 0],
  },
  grill: {
    label: 'Grill & Tandoor',
    caption: '10-minute mains fire immediately on Grill and Tandoor with high-contrast bilingual Urdu/English modifiers.',
    pos: [-2.1, 1.9, 3.2],
    target: [-1.75, 1.45, -0.15],
  },
  fryer: {
    label: 'Fryer Auto-Sync',
    caption: '4-minute Masala Fries hold cleanly until the exact 6-minute mark so sides finish hot beside grilled mains.',
    pos: [0.65, 1.9, 3.2],
    target: [0.6, 1.45, -0.15],
  },
  expo: {
    label: 'Expo Pass',
    caption: 'Expo verifies every dish, drink, and dip before bumping Order #1042 and alerting the Waiter app instantly.',
    pos: [2.5, 1.9, 3.2],
    target: [1.85, 1.45, -0.15],
  },
};

const _camGoal = new THREE.Vector3();
const _targetGoal = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _dummy = new THREE.Object3D();

const KITCHEN_HOTSPOTS: SceneHotspotDef<StationView>[] = [
  {
    id: 'st-grill',
    index: 1,
    label: 'Grill & Tandoor',
    headline: 'Station 01–02 · Mains & Bilingual Modifiers',
    specSummary:
      'Long-cook mains fire immediately with high-contrast English/Urdu spice and allergy callouts readable across hot kitchens.',
    worldPosition: [-1.45, 1.98, -0.18],
    preset: 'grill',
    ctaLabel: 'Test Live KDS',
    ctaTo: '/live-sandbox',
  },
  {
    id: 'st-fryer',
    index: 2,
    label: 'Fryer Auto-Sync',
    headline: 'Station 03 · Smart Prep-Time Hold & Fire',
    specSummary:
      'Fast sides hold automatically until mains reach their finish window so fries and mains arrive hot together.',
    worldPosition: [0.62, 1.98, -0.18],
    preset: 'fryer',
    ctaLabel: 'Explore Kitchen',
    ctaTo: '/products/kitchen',
  },
  {
    id: 'st-expo',
    index: 3,
    label: 'Expo Pass',
    headline: 'Station 04 · Final Bagging & Waiter Alert',
    specSummary:
      'Expo checks off every item on one consolidated ticket and alerts the assigned waiter or rider the instant the tray is ready.',
    worldPosition: [1.85, 1.98, -0.18],
    preset: 'expo',
    ctaLabel: 'Try Live Sandbox',
    ctaTo: '/live-sandbox',
  },
];

export default function KitchenSyncScene({
  heightClass = 'h-[400px] sm:h-[470px] lg:h-[510px]',
}: {
  heightClass?: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const outerRef = useRef<HTMLDivElement>(null);
  const [webglOk] = useState(() => isWebGLAvailable());
  const [contextLost, setContextLost] = useState(false);
  const [station, setStation] = useState<StationView>('pass');
  const [dockOpen, setDockOpen] = useState(true);
  const [showHotspots, setShowHotspots] = useState(true);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const projectedRef = useRef<Record<string, ProjectedHotspot>>({});
  const pinElementsRef = useRef<Record<string, HTMLButtonElement | null>>({});

  const stateRef = useRef({
    station: 'pass' as StationView,
    camDirty: false,
    userInteracting: false,
    isVisible: true,
    showHotspots: true,
  });

  useEffect(() => {
    stateRef.current.station = station;
    stateRef.current.camDirty = true;
    stateRef.current.userInteracting = false;
  }, [station]);

  useEffect(() => {
    stateRef.current.showHotspots = showHotspots;
  }, [showHotspots]);

  useEffect(() => {
    const mount = mountRef.current;
    const outer = outerRef.current;
    if (!mount || !outer || !webglOk) return;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = prefersReducedMotion();
    const bgHex = 0x0b1120;

    const width = mount.clientWidth || 960;
    const height = mount.clientHeight || 480;
    const renderer = createStudioRenderer(width, height, isSoftwareGl, { exposure: 1.15 });
    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => setContextLost(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.045);

    const envTarget = applyStudioEnvironment(renderer, scene, 0.04);

    const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 60);
    camera.position.set(...STATION_VIEWS.pass.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...STATION_VIEWS.pass.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 2.6;
    controls.maxDistance = 9.5;
    controls.minPolarAngle = 0.25;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.update();

    const onControlStart = () => {
      stateRef.current.camDirty = false;
      stateRef.current.userInteracting = true;
    };
    controls.addEventListener('start', onControlStart);

    // Warm kitchen pass lamps + cool dark kitchen fill
    scene.add(new THREE.HemisphereLight(0xcbd5e1, 0x090d16, 0.72));
    const key = new THREE.DirectionalLight(0xffe9c8, 1.95);
    key.position.set(4, 7, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xc8f546, 0.75);
    rim.position.set(-4, 4, -4);
    scene.add(rim);

    // Floor
    const floorTex = createStudioGridTexture(
      renderer,
      '#0B1120',
      'rgba(255,255,255,0.035)',
      'rgba(200,245,70,0.12)'
    );
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 34),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.88, metalness: 0.06 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    scene.add(floor);

    const passShadow = createContactShadowMesh(6.2, 2.2, 0.58, '#04070D');
    passShadow.position.set(0, 0.004, 0);
    scene.add(passShadow);

    // Materials
    const brushedSteelMat = new THREE.MeshPhysicalMaterial({
      color: 0xb8c4d0,
      metalness: 0.9,
      roughness: 0.24,
      anisotropy: 0.75,
    });
    const darkCabinetMat = new THREE.MeshStandardMaterial({
      color: 0x162033,
      metalness: 0.35,
      roughness: 0.55,
    });
    const heatLampGlowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.4,
      roughness: 0.3,
    });
    const limeMat = new THREE.MeshStandardMaterial({
      color: 0xc8f546,
      emissive: 0xc8f546,
      emissiveIntensity: 1.45,
      roughness: 0.2,
    });

    // STAINLESS STEEL KITCHEN PASS COUNTER (Multi-part)
    const counterGroup = new THREE.Group();
    scene.add(counterGroup);

    const counterBody = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.82, 1.15), darkCabinetMat);
    counterBody.position.set(0, 0.41, 0);
    counterGroup.add(counterBody);

    const counterTop = new THREE.Mesh(new THREE.BoxGeometry(5.76, 0.08, 1.28), brushedSteelMat);
    counterTop.position.set(0, 0.86, 0);
    counterGroup.add(counterTop);

    // Overhead stainless gantry bar + warm pass lamp strip
    for (const gx of [-2.55, 2.55]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.38, 18), brushedSteelMat);
      post.position.set(gx, 1.56, -0.35);
      counterGroup.add(post);
    }
    const railBar = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.08, 0.1), brushedSteelMat);
    railBar.position.set(0, 2.22, -0.35);
    counterGroup.add(railBar);

    const heatLamp = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.025, 0.04), heatLampGlowMat);
    heatLamp.position.set(0, 2.17, -0.32);
    counterGroup.add(heatLamp);

    // 4 MOUNTED KDS STATION MONITORS (Grill, Tandoor, Fryer, Expo)
    const stationSpecs = [
      { x: -1.85, label: 'STATION 01 · GRILL (10M)' },
      { x: -0.62, label: 'STATION 02 · TANDOOR (7M)' },
      { x: 0.62, label: 'STATION 03 · FRYER SYNC (4M)' },
      { x: 1.85, label: 'STATION 04 · EXPO PASS' },
    ];

    const screenShape = createRoundedRectShape(1.08, 0.66, 0.04);
    const chassisGeo = new THREE.ExtrudeGeometry(screenShape, {
      depth: 0.04,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    });

    stationSpecs.forEach((st, idx) => {
      const stGroup = new THREE.Group();
      stGroup.position.set(st.x, 1.54, -0.22);
      stGroup.rotation.x = 0.14;
      counterGroup.add(stGroup);

      // Vertical hanging mount arm from gantry rail
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.56, 12), brushedSteelMat);
      arm.position.set(0, 0.44, -0.1);
      stGroup.add(arm);

      const chassis = new THREE.Mesh(chassisGeo, darkCabinetMat);
      chassis.position.z = -0.04;
      stGroup.add(chassis);

      const tex = createKdsScreenTexture(renderer, st.label);
      const scrMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: 0xffffff,
        emissiveMap: tex,
        emissiveIntensity: 0.68,
        roughness: 0.22,
      });
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.58), scrMat);
      scr.position.z = 0.01;
      stGroup.add(scr);

      // Station top accent bar (Expo gets bright Lime highlight)
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 0.016, 0.018),
        idx === 3 ? limeMat : heatLampGlowMat
      );
      trim.position.set(0, 0.35, -0.01);
      stGroup.add(trim);

      // Serving tray on stainless counter below each station
      const tray = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.03, 0.48), brushedSteelMat);
      tray.position.set(st.x, 0.915, 0.12);
      counterGroup.add(tray);
    });

    // Ticket Synchronization Arcs flowing from Grill / Tandoor / Fryer -> Expo Pass
    const syncCurves = [
      new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-1.85, 1.5, 0.02),
        new THREE.Vector3(0.0, 2.55, 0.42),
        new THREE.Vector3(1.85, 1.5, 0.02)
      ),
      new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-0.62, 1.5, 0.02),
        new THREE.Vector3(0.6, 2.28, 0.34),
        new THREE.Vector3(1.85, 1.5, 0.02)
      ),
      new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0.62, 1.5, 0.02),
        new THREE.Vector3(1.24, 2.02, 0.26),
        new THREE.Vector3(1.85, 1.5, 0.02)
      ),
    ];

    const arcMat = new THREE.MeshStandardMaterial({
      color: 0xc8f546,
      emissive: 0xc8f546,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.32,
    });
    syncCurves.forEach((c) => {
      counterGroup.add(new THREE.Mesh(new THREE.TubeGeometry(c, 32, 0.008, 8, false), arcMat));
    });

    const pulseMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.036, 10, 10), limeMat, 6);
    pulseMesh.frustumCulled = false;
    counterGroup.add(pulseMesh);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, Math.floor(entry.contentRect.width));
        const h = Math.max(1, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      }
    });
    resizeObserver.observe(mount);

    const io = new IntersectionObserver(
      (entries) => {
        stateRef.current.isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    io.observe(outer);

    let frameId = 0;
    let cancelAfterDraw: (() => void) | null = null;
    let disposed = false;
    let elapsed = 0;
    let lastNow = performance.now();

    const animate = () => {
      if (disposed) return;

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      if (!stateRef.current.isVisible) {
        frameId = window.setTimeout(animate, 200);
        return;
      }

      if (!reducedMotion) {
        elapsed += dt;
      }

      let pIdx = 0;
      for (let i = 0; i < syncCurves.length; i++) {
        for (let k = 0; k < 2; k++) {
          const t = (elapsed * 0.34 + i * 0.22 + k * 0.5) % 1;
          syncCurves[i].getPointAt(t, _pt);
          _dummy.position.copy(_pt);
          _dummy.scale.setScalar(0.75 + Math.sin(t * Math.PI) * 0.45);
          _dummy.updateMatrix();
          pulseMesh.setMatrixAt(pIdx++, _dummy.matrix);
        }
      }
      pulseMesh.instanceMatrix.needsUpdate = true;

      if (stateRef.current.camDirty && !stateRef.current.userInteracting) {
        const cfg = STATION_VIEWS[stateRef.current.station];
        _camGoal.set(...cfg.pos);
        _targetGoal.set(...cfg.target);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoal.x, 5, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoal.y, 5, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoal.z, 5, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetGoal.x, 5, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetGoal.y, 5, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetGoal.z, 5, dt);
        if (camera.position.distanceToSquared(_camGoal) < 0.001) {
          stateRef.current.camDirty = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (stateRef.current.showHotspots) {
        projectHotspotsToContainer(
          KITCHEN_HOTSPOTS,
          camera,
          mount.clientWidth || width,
          mount.clientHeight || height,
          projectedRef.current
        );
        syncHotspotPinDom(projectedRef.current, pinElementsRef.current);
      }

      if (isSoftwareGl) {
        cancelAfterDraw = scheduleAfterDraw(renderer, animate, 80);
      } else {
        frameId = requestAnimationFrame(animate);
      }
    };

    animate();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      if (cancelAfterDraw) cancelAfterDraw();
      io.disconnect();
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      disposeObject3D(scene);
      envTarget.dispose();
      renderer.dispose();
    };
  }, [webglOk]);

  if (!webglOk || contextLost) {
    return <ProductVisual assetId="03" darkSurface frame="screen" />;
  }

  return (
    <div
      ref={outerRef}
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden bg-[#0B1120] border border-white/12 shadow-[0_28px_64px_rgba(0,0,0,0.45)] select-none`}
    >
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        role="img"
        aria-label="Interactive 3D Zill Bill Kitchen Display System multi-station pass showing Grill, Tandoor, Fryer, and Expo screens"
      />

      <div className="pointer-events-none absolute top-4 left-4 z-10">
        <div className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#141E33]/95 text-slate-200 border border-white/12">
          3D Synchronized Kitchen Pass · 4 Stations
        </div>
      </div>

      <HotspotOverlay
        hotspots={KITCHEN_HOTSPOTS}
        projectedRef={projectedRef}
        pinElementsRef={pinElementsRef}
        activeHotspotId={activeHotspotId}
        showHotspots={showHotspots}
        dockOpen={dockOpen}
        darkSurface
        onSelectHotspot={(h) => {
          setActiveHotspotId(h.id);
          setStation(h.preset);
        }}
        onCloseInspector={() => setActiveHotspotId(null)}
      />

      {/* Collapsible Bottom Control Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(880px,94%)] flex flex-col items-center pointer-events-none">
        <button
          type="button"
          onClick={() => setDockOpen((p) => !p)}
          aria-expanded={dockOpen}
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-semibold bg-[#141E33] text-slate-200 hover:text-[#C8F546] border border-white/12 transition-colors cursor-pointer whitespace-nowrap"
        >
          {dockOpen ? (
            <>
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hide Controls</span>
            </>
          ) : (
            <>
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Inspect Stations</span>
            </>
          )}
        </button>

        {dockOpen && (
          <div className="pointer-events-auto w-full rounded-xl bg-[#141E33]/95 border border-white/14 px-4 py-3 text-white space-y-2 shadow-[0_14px_32px_rgba(0,0,0,0.38)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Kitchen stations">
                {(Object.keys(STATION_VIEWS) as StationView[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={station === key}
                    onClick={() => setStation(key)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      station === key
                        ? 'bg-[#C8F546] text-[#101820] font-semibold'
                        : 'text-slate-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {STATION_VIEWS[key].label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={showHotspots}
                  onClick={() => {
                    setShowHotspots((prev) => {
                      if (prev) setActiveHotspotId(null);
                      return !prev;
                    });
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                    showHotspots
                      ? 'bg-[#C8F546]/15 text-[#C8F546] border-[#C8F546]/40'
                      : 'text-slate-400 border-white/15 hover:text-white'
                  }`}
                >
                  <MapPin className="w-3 h-3" aria-hidden="true" />
                  <span>Pins</span>
                </button>
                <span className="text-[11px] font-mono-tabular text-[#C8F546] whitespace-nowrap">
                  Drag to Orbit 360°
                </span>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{STATION_VIEWS[station].caption}</p>
          </div>
        )}
      </div>
    </div>
  );
}
