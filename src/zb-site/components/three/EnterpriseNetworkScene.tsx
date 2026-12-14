import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ChevronDown, ChevronUp, MapPin } from 'lucide-react';
import {
  applyStudioEnvironment,
  createContactShadowMesh,
  createStudioGridTexture,
  createStudioRenderer,
  detectSoftwareGl,
  disposeObject3D,
  isWebGLAvailable,
  prefersReducedMotion,
  scheduleAfterDraw,
} from './threeEngine';
import {
  HotspotOverlay,
  projectHotspotsToContainer,
  syncHotspotPinDom,
  type ProjectedHotspot,
  type SceneHotspotDef,
} from './HotspotOverlay';
import { ProductVisual } from '@zb/components/ProductVisual';

type NetworkMode = 'orders' | 'commissary' | 'fiscal';
type NetworkCamera = 'network' | 'hub' | 'branches';

const CAMERA_VIEWS: Record<
  NetworkCamera,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  network: { label: 'Regional Network', pos: [0, 5.4, 7.2], target: [0, 0.65, 0] },
  hub: { label: 'Central Kitchen Hub', pos: [2.6, 2.35, 3.2], target: [0, 0.85, 0] },
  branches: { label: 'Branch Telemetry', pos: [-5.8, 3.3, 4.6], target: [0, 0.55, 0] },
};

const FLOW_MODES: Record<NetworkMode, { label: string; color: number; note: string }> = {
  orders: {
    label: 'Live Branch Orders',
    color: 0xc8f546,
    note: 'Real-time branch sales, void alerts, and shift reconciliation streaming into Owner Pulse.',
  },
  commissary: {
    label: 'Central Kitchen Stock',
    color: 0x10b981,
    note: 'Automated branch requisitions, central commissary dispatch challans, and weighted-average stock transfers.',
  },
  fiscal: {
    label: 'Fiscal & Royalty Sync',
    color: 0x38bdf8,
    note: 'Multi-region tax filings (PRA, FBR, GCC VAT) and automated franchise royalty ledger postings.',
  },
};

const _camGoal = new THREE.Vector3();
const _targetGoal = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _dummy = new THREE.Object3D();

const ENTERPRISE_HOTSPOTS: SceneHotspotDef<NetworkCamera>[] = [
  {
    id: 'hq-commissary',
    index: 1,
    label: 'Central Kitchen HQ',
    headline: 'Central Commissary & Enterprise Command',
    specSummary:
      'Consolidates branch stock requisitions, recipe batching, weighted-average transfers, and live group-wide margin telemetry.',
    worldPosition: [0, 1.85, 0],
    preset: 'hub',
    ctaLabel: 'Estimate Multi-Branch ROI',
    ctaTo: '/pricing#roi-calculator',
  },
  {
    id: 'branch-node',
    index: 2,
    label: 'Flagship Branch',
    headline: 'Autonomous Branch POS & Offline Edge',
    specSummary:
      'Each outlet runs with strict tenant isolation, local LAN printing and queuing, and automatic cloud journal reconciliation.',
    worldPosition: [2.65, 0.92, 0.48],
    preset: 'branches',
    ctaLabel: 'Book Enterprise Demo',
    ctaTo: '/book-demo?type=enterprise',
  },
  {
    id: 'regional-fiscal',
    index: 3,
    label: 'GCC & PK Compliance',
    headline: 'Multi-Region Tax & Franchise Royalties',
    specSummary:
      'Routes PRA/FBR invoices in Pakistan alongside UAE VAT and Saudi ZATCA Phase 2 clearing with automated franchise royalty posting.',
    worldPosition: [-2.4, 1.35, -1.6],
    preset: 'network',
    ctaLabel: 'View Integrations',
    ctaTo: '/integrations',
  },
];

export default function EnterpriseNetworkScene({
  heightClass = 'h-[430px] sm:h-[500px] lg:h-[540px]',
}: {
  heightClass?: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const outerRef = useRef<HTMLDivElement>(null);
  const [webglOk] = useState(() => isWebGLAvailable());
  const [contextLost, setContextLost] = useState(false);
  const [view, setView] = useState<NetworkCamera>('network');
  const [mode, setMode] = useState<NetworkMode>('orders');
  const [dockOpen, setDockOpen] = useState(true);
  const [showHotspots, setShowHotspots] = useState(true);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const projectedRef = useRef<Record<string, ProjectedHotspot>>({});
  const pinElementsRef = useRef<Record<string, HTMLButtonElement | null>>({});

  const stateRef = useRef({
    view: 'network' as NetworkCamera,
    camDirty: false,
    userInteracting: false,
    mode: 'orders' as NetworkMode,
    modeDirty: false,
    isVisible: true,
    showHotspots: true,
  });

  useEffect(() => {
    stateRef.current.view = view;
    stateRef.current.camDirty = true;
    stateRef.current.userInteracting = false;
  }, [view]);

  useEffect(() => {
    stateRef.current.mode = mode;
    stateRef.current.modeDirty = true;
  }, [mode]);

  useEffect(() => {
    stateRef.current.showHotspots = showHotspots;
  }, [showHotspots]);

  useEffect(() => {
    const mount = mountRef.current;
    const outer = outerRef.current;
    if (!mount || !outer || !webglOk) return;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = prefersReducedMotion();
    const bgHex = 0x0b121a;

    const width = mount.clientWidth || 960;
    const height = mount.clientHeight || 520;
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
    scene.fog = new THREE.FogExp2(bgHex, 0.038);

    const envTarget = applyStudioEnvironment(renderer, scene, 0.04);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 70);
    camera.position.set(...CAMERA_VIEWS.network.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_VIEWS.network.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 3.2;
    controls.maxDistance = 13;
    controls.minPolarAngle = 0.22;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.update();

    const onControlStart = () => {
      stateRef.current.camDirty = false;
      stateRef.current.userInteracting = true;
    };
    controls.addEventListener('start', onControlStart);

    // Lighting
    scene.add(new THREE.HemisphereLight(0xdbeafe, 0x090f16, 0.78));
    const key = new THREE.DirectionalLight(0xfff4e0, 1.9);
    key.position.set(5, 9, 6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xc8f546, 0.95);
    rim.position.set(-6, 4, -5);
    scene.add(rim);

    // Architectural command map grid
    const gridTex = createStudioGridTexture(
      renderer,
      '#0B121A',
      'rgba(255,255,255,0.04)',
      'rgba(200,245,70,0.14)'
    );
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshStandardMaterial({ map: gridTex, roughness: 0.9, metalness: 0.05 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    scene.add(floor);

    const hubShadow = createContactShadowMesh(7.6, 7.6, 0.58, '#04070B');
    hubShadow.position.y = 0.004;
    scene.add(hubShadow);

    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    // Concentric regional distance rings
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x263547,
      roughness: 0.5,
      metalness: 0.6,
    });
    for (const r of [1.45, 2.7, 3.8]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012, 10, 96), ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.015;
      worldGroup.add(ring);
    }

    // CENTRAL KITCHEN & ENTERPRISE HQ HUB (Multi-Part Architectural Model)
    const hubGroup = new THREE.Group();
    worldGroup.add(hubGroup);

    const obsidianMat = new THREE.MeshPhysicalMaterial({
      color: 0x162230,
      metalness: 0.82,
      roughness: 0.24,
      anisotropy: 0.6,
    });
    const steelMat = new THREE.MeshPhysicalMaterial({
      color: 0xcbd5e1,
      metalness: 0.9,
      roughness: 0.18,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: FLOW_MODES.orders.color,
      emissive: FLOW_MODES.orders.color,
      emissiveIntensity: 1.35,
      roughness: 0.25,
    });

    // Stepped octagonal foundation
    const plinthLower = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.08, 0.18, 8), obsidianMat);
    plinthLower.position.y = 0.09;
    hubGroup.add(plinthLower);

    const plinthMid = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.78, 0.52, 8), obsidianMat);
    plinthMid.position.y = 0.44;
    hubGroup.add(plinthMid);

    const glowCollar = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.025, 12, 48), accentMat);
    glowCollar.rotation.x = Math.PI / 2;
    glowCollar.position.y = 0.72;
    hubGroup.add(glowCollar);

    // Floating geodesic command sphere inside steel orbital rings
    const geoCore = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.46, 1),
      new THREE.MeshStandardMaterial({
        color: 0x1e2e40,
        metalness: 0.7,
        roughness: 0.3,
        wireframe: true,
      })
    );
    geoCore.position.y = 1.28;
    hubGroup.add(geoCore);

    const innerCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), accentMat);
    innerCrystal.position.y = 1.28;
    hubGroup.add(innerCrystal);

    const orbitRingA = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.014, 12, 64), steelMat);
    orbitRingA.position.y = 1.28;
    orbitRingA.rotation.x = 0.95;
    hubGroup.add(orbitRingA);

    // 10 PERIMETER BRANCH NODES (Multi-city + GCC hubs) + Curved Data Arcs
    const branchCount = 10;
    const branchBaseGeo = new THREE.CylinderGeometry(0.22, 0.26, 0.14, 6);
    const branchTowerGeo = new THREE.BoxGeometry(0.22, 0.42, 0.22);
    const branchCapGeo = new THREE.BoxGeometry(0.24, 0.04, 0.24);

    const basesMesh = new THREE.InstancedMesh(branchBaseGeo, obsidianMat, branchCount);
    const towersMesh = new THREE.InstancedMesh(branchTowerGeo, steelMat, branchCount);
    const capsMesh = new THREE.InstancedMesh(branchCapGeo, accentMat, branchCount);

    const curves: THREE.QuadraticBezierCurve3[] = [];
    const arcMat = new THREE.MeshStandardMaterial({
      color: FLOW_MODES.orders.color,
      emissive: FLOW_MODES.orders.color,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.35,
      roughness: 0.3,
    });

    for (let i = 0; i < branchCount; i++) {
      const angle = (i / branchCount) * Math.PI * 2 + 0.18;
      const radius = i % 2 === 0 ? 2.7 : 3.8;
      const bx = Math.cos(angle) * radius;
      const bz = Math.sin(angle) * radius;
      const towerH = i % 3 === 0 ? 1.25 : 0.85;

      _dummy.position.set(bx, 0.07, bz);
      _dummy.rotation.set(0, -angle, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      basesMesh.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(bx, 0.14 + 0.21 * towerH, bz);
      _dummy.scale.set(1, towerH, 1);
      _dummy.updateMatrix();
      towersMesh.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(bx, 0.14 + 0.42 * towerH + 0.03, bz);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      capsMesh.setMatrixAt(i, _dummy.matrix);

      const start = new THREE.Vector3(bx, 0.14 + 0.42 * towerH + 0.05, bz);
      const end = new THREE.Vector3(0, 1.28, 0);
      const mid = new THREE.Vector3(bx * 0.5, 1.85 + (i % 3) * 0.35, bz * 0.5);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      curves.push(curve);

      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.011, 8, false), arcMat);
      worldGroup.add(tube);
    }

    basesMesh.computeBoundingSphere();
    towersMesh.computeBoundingSphere();
    capsMesh.computeBoundingSphere();
    worldGroup.add(basesMesh, towersMesh, capsMesh);

    // Instanced telemetry pulses traveling along arcs
    const pulseMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.042, 10, 10),
      accentMat,
      branchCount * 2
    );
    pulseMesh.frustumCulled = false;
    worldGroup.add(pulseMesh);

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
        worldGroup.rotation.y = elapsed * 0.07;
        geoCore.rotation.y = -elapsed * 0.35;
        innerCrystal.rotation.y = elapsed * 0.8;
        orbitRingA.rotation.z = elapsed * 0.45;
      }

      if (stateRef.current.modeDirty) {
        const hex = FLOW_MODES[stateRef.current.mode].color;
        accentMat.color.setHex(hex);
        accentMat.emissive.setHex(hex);
        arcMat.color.setHex(hex);
        arcMat.emissive.setHex(hex);
        stateRef.current.modeDirty = false;
      }

      // Direction reverses for Commissary Stock (Central Hub -> Branches) vs Orders/Fiscal (Branches -> Hub)
      const outbound = stateRef.current.mode === 'commissary';
      let pIdx = 0;
      for (let i = 0; i < curves.length; i++) {
        for (let k = 0; k < 2; k++) {
          let t = (elapsed * 0.34 + i * 0.13 + k * 0.5) % 1;
          if (outbound) t = 1 - t;
          curves[i].getPointAt(t, _pt);
          _dummy.position.copy(_pt);
          _dummy.scale.setScalar(0.7 + Math.sin(t * Math.PI) * 0.55);
          _dummy.updateMatrix();
          pulseMesh.setMatrixAt(pIdx++, _dummy.matrix);
        }
      }
      pulseMesh.instanceMatrix.needsUpdate = true;

      if (stateRef.current.camDirty && !stateRef.current.userInteracting) {
        const cfg = CAMERA_VIEWS[stateRef.current.view];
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
        const rotY = worldGroup.rotation.y;
        const cosY = Math.cos(rotY);
        const sinY = Math.sin(rotY);
        projectHotspotsToContainer(
          ENTERPRISE_HOTSPOTS,
          camera,
          mount.clientWidth || width,
          mount.clientHeight || height,
          projectedRef.current,
          (h) => {
            const [lx, , lz] = h.worldPosition;
            if (lx === 0 && lz === 0) return [0, 0, 0];
            return [lx * cosY + lz * sinY - lx, 0, -lx * sinY + lz * cosY - lz];
          }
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
    return <ProductVisual assetId="15" priority darkSurface frame="screen" />;
  }

  return (
    <div
      ref={outerRef}
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden bg-[#0B121A] border border-white/12 shadow-[0_32px_72px_rgba(0,0,0,0.45)] select-none`}
    >
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        role="img"
        aria-label="Interactive 3D Zill Bill multi-branch and central kitchen command network topology"
      />

      <div className="pointer-events-none absolute top-4 left-4 z-10">
        <div className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101820]/92 text-slate-200 border border-white/12">
          Multi-Branch 3D Command Topology · Central Kitchen & Branches
        </div>
      </div>

      <HotspotOverlay
        hotspots={ENTERPRISE_HOTSPOTS}
        projectedRef={projectedRef}
        pinElementsRef={pinElementsRef}
        activeHotspotId={activeHotspotId}
        showHotspots={showHotspots}
        dockOpen={dockOpen}
        darkSurface
        onSelectHotspot={(h) => {
          setActiveHotspotId(h.id);
          setView(h.preset);
          if (h.id === 'hq-commissary') setMode('commissary');
          else if (h.id === 'regional-fiscal') setMode('fiscal');
          else setMode('orders');
        }}
        onCloseInspector={() => setActiveHotspotId(null)}
      />

      {/* Collapsible Bottom Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(920px,94%)] flex flex-col items-center pointer-events-none">
        <button
          type="button"
          onClick={() => setDockOpen((p) => !p)}
          aria-expanded={dockOpen}
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-semibold bg-[#17222D] text-slate-200 hover:text-[#C8F546] border border-white/12 transition-colors cursor-pointer whitespace-nowrap"
        >
          {dockOpen ? (
            <>
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hide Controls</span>
            </>
          ) : (
            <>
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Show Network Controls</span>
            </>
          )}
        </button>

        {dockOpen && (
          <div className="pointer-events-auto w-full rounded-xl bg-[#101820]/95 border border-white/14 px-4 py-3 text-white space-y-2.5 shadow-[0_14px_32px_rgba(0,0,0,0.4)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Network stream mode">
                {(Object.keys(FLOW_MODES) as NetworkMode[]).map((mk) => (
                  <button
                    key={mk}
                    type="button"
                    onClick={() => setMode(mk)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      mode === mk
                        ? 'bg-[#C8F546] text-[#101820] font-semibold'
                        : 'text-slate-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {FLOW_MODES[mk].label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Camera angle">
                {(Object.keys(CAMERA_VIEWS) as NetworkCamera[]).map((vk) => (
                  <button
                    key={vk}
                    type="button"
                    onClick={() => setView(vk)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      view === vk
                        ? 'bg-white/16 text-white font-semibold'
                        : 'text-slate-400 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {CAMERA_VIEWS[vk].label}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={showHotspots}
                  onClick={() => {
                    setShowHotspots((prev) => {
                      if (prev) setActiveHotspotId(null);
                      return !prev;
                    });
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                    showHotspots
                      ? 'bg-[#C8F546]/15 text-[#C8F546] border-[#C8F546]/40'
                      : 'text-slate-400 border-white/15 hover:text-white'
                  }`}
                >
                  <MapPin className="w-3 h-3" aria-hidden="true" />
                  <span>Pins</span>
                </button>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{FLOW_MODES[mode].note}</p>
          </div>
        )}
      </div>
    </div>
  );
}
