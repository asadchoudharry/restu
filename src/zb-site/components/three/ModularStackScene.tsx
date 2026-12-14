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
import {
  HotspotOverlay,
  projectHotspotsToContainer,
  syncHotspotPinDom,
  type ProjectedHotspot,
  type SceneHotspotDef,
} from './HotspotOverlay';
import { ProductVisual } from '@zb/components/ProductVisual';

type StackLayerKey = 'all' | 'core' | 'modules' | 'integrations' | 'enterprise';

const LAYER_INFO: Record<
  StackLayerKey,
  {
    label: string;
    caption: string;
    camPos: [number, number, number];
    target: [number, number, number];
    explodeVal: number;
  }
> = {
  all: {
    label: 'All 4 Layers',
    caption: 'Unified Core POS, 14 Operqon modules, fiscal & payment connectors, and multi-branch enterprise governance.',
    camPos: [6.2, 4.4, 6.4],
    target: [0, 1.45, 0],
    explodeVal: 0.35,
  },
  core: {
    label: '01 Core POS',
    caption: 'Zero-bloat counter till, sequential shifts, blind Close-Z, double-entry ledger, and Local Edge Bridge.',
    camPos: [4.6, 2.0, 4.8],
    target: [0, 0.35, 0],
    explodeVal: 0.72,
  },
  modules: {
    label: '02 Modules',
    caption: '14 modular Operqon suites — KDS, Floor Plan, Waiter App, Split Check, Recipe Inventory, Riders, and Payroll.',
    camPos: [4.7, 2.75, 4.7],
    target: [0, 1.25, 0],
    explodeVal: 0.78,
  },
  integrations: {
    label: '03 Integrations',
    caption: 'Direct merchant connectors for PRA e-IMS, FBR, JazzCash, Easypaisa, Raast/PayFast, WhatsApp, and Foodpanda.',
    camPos: [4.7, 3.65, 4.7],
    target: [0, 2.15, 0],
    explodeVal: 0.82,
  },
  enterprise: {
    label: '04 Enterprise',
    caption: 'Central Kitchen commissaries, Franchise Royalties, Dark Kitchen multi-brand control, and LAN Mesh failover.',
    camPos: [4.9, 4.6, 4.9],
    target: [0, 3.05, 0],
    explodeVal: 0.85,
  },
};

const _camGoal = new THREE.Vector3();
const _targetGoal = new THREE.Vector3();
const _dummy = new THREE.Object3D();

const STACK_HOTSPOTS: SceneHotspotDef<StackLayerKey>[] = [
  {
    id: 'layer-core',
    index: 1,
    label: 'Core POS',
    headline: 'Layer 01 · Zero-Bloat Counter Core & Ledger',
    specSummary:
      'Sequential cashier shifts, blind Close-Z counts, double-entry accounting ledger, and offline-capable Edge Bridge foundation.',
    worldPosition: [1.55, 0.32, 0.45],
    preset: 'core',
    ctaLabel: 'Explore POS',
    ctaTo: '/products/pos',
  },
  {
    id: 'layer-modules',
    index: 2,
    label: '14 Modules',
    headline: 'Layer 02 · À La Carte Operqon Suites',
    specSummary:
      'Enable KDS, Dine-In Floor Plan, Waiter App, Recipe Inventory, Split Checks, Rider Dispatch, or Payroll on demand.',
    worldPosition: [-1.55, 0.3, 0.55],
    preset: 'modules',
    ctaLabel: 'Browse Modules',
    ctaTo: '/modules',
  },
  {
    id: 'layer-integrations',
    index: 3,
    label: '9 Connectors',
    headline: 'Layer 03 · Fiscal, Wallet & Delivery Bridges',
    specSummary:
      'Direct merchant plugins for PRA e-IMS, FBR, ZATCA, JazzCash, Easypaisa, Raast/PayFast, Sendqon WhatsApp, and aggregators.',
    worldPosition: [1.55, 0.25, -0.45],
    preset: 'integrations',
    ctaLabel: 'View Integrations',
    ctaTo: '/integrations',
  },
  {
    id: 'layer-enterprise',
    index: 4,
    label: 'Enterprise Crown',
    headline: 'Layer 04 · Multi-Branch & Commissary Governance',
    specSummary:
      'Central Kitchen stock transfers, franchise royalty ledgers, strict tenant isolation, and executive Owner Pulse alerts.',
    worldPosition: [0, 0.55, 0],
    preset: 'enterprise',
    ctaLabel: 'Enterprise Suite',
    ctaTo: '/enterprise',
  },
];

export default function ModularStackScene({
  heightClass = 'h-[430px] sm:h-[500px] lg:h-[540px]',
}: {
  heightClass?: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const outerRef = useRef<HTMLDivElement>(null);
  const [webglOk] = useState(() => isWebGLAvailable());
  const [contextLost, setContextLost] = useState(false);
  const [activeLayer, setActiveLayer] = useState<StackLayerKey>('all');
  const [dockOpen, setDockOpen] = useState(true);
  const [showHotspots, setShowHotspots] = useState(true);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const projectedRef = useRef<Record<string, ProjectedHotspot>>({});
  const pinElementsRef = useRef<Record<string, HTMLButtonElement | null>>({});

  const stateRef = useRef({
    layer: 'all' as StackLayerKey,
    camDirty: false,
    userInteracting: false,
    isVisible: true,
    showHotspots: true,
  });

  useEffect(() => {
    stateRef.current.layer = activeLayer;
    stateRef.current.camDirty = true;
    stateRef.current.userInteracting = false;
  }, [activeLayer]);

  useEffect(() => {
    stateRef.current.showHotspots = showHotspots;
  }, [showHotspots]);

  useEffect(() => {
    const mount = mountRef.current;
    const outer = outerRef.current;
    if (!mount || !outer || !webglOk) return;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = prefersReducedMotion();
    const bgHex = 0x101820;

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
    scene.fog = new THREE.FogExp2(bgHex, 0.04);

    const envTarget = applyStudioEnvironment(renderer, scene, 0.04);

    const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 60);
    camera.position.set(...LAYER_INFO.all.camPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...LAYER_INFO.all.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 4.2;
    controls.maxDistance = 12;
    controls.minPolarAngle = 0.28;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.update();

    const onControlStart = () => {
      stateRef.current.camDirty = false;
      stateRef.current.userInteracting = true;
    };
    controls.addEventListener('start', onControlStart);

    // Warm/cool studio rig
    scene.add(new THREE.HemisphereLight(0xe2f1ff, 0x0b1118, 0.85));
    const key = new THREE.DirectionalLight(0xfff5e4, 2.0);
    key.position.set(6, 9, 5);
    if (!isSoftwareGl) {
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.left = -5;
      key.shadow.camera.right = 5;
      key.shadow.camera.top = 5;
      key.shadow.camera.bottom = -5;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    scene.add(key);

    const rim = new THREE.DirectionalLight(0xc8f546, 0.9);
    rim.position.set(-5, 5, -5);
    scene.add(rim);

    // Technical studio floor
    const floorTex = createStudioGridTexture(
      renderer,
      '#101820',
      'rgba(255,255,255,0.045)',
      'rgba(200,245,70,0.16)'
    );
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 36),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.86, metalness: 0.08 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = !isSoftwareGl;
    scene.add(floor);

    const baseShadow = createContactShadowMesh(5.6, 5.6, 0.62, '#05080C');
    baseShadow.position.y = 0.004;
    scene.add(baseShadow);

    // Materials
    const obsidianMat = new THREE.MeshPhysicalMaterial({
      color: 0x16222f,
      metalness: 0.78,
      roughness: 0.26,
      anisotropy: 0.6,
      clearcoat: 0.3,
    });
    const titaniumMat = new THREE.MeshPhysicalMaterial({
      color: 0xcbd5e1,
      metalness: 0.86,
      roughness: 0.22,
      anisotropy: 0.5,
    });
    const darkSlateMat = new THREE.MeshStandardMaterial({
      color: 0x1e2c3b,
      metalness: 0.35,
      roughness: 0.56,
    });
    const limeEmissiveMat = new THREE.MeshStandardMaterial({
      color: 0xc8f546,
      emissive: 0xc8f546,
      emissiveIntensity: 1.2,
      roughness: 0.25,
    });
    const emeraldEmissiveMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x059669,
      emissiveIntensity: 0.95,
      roughness: 0.28,
    });
    const glassSlabMat = new THREE.MeshPhysicalMaterial({
      color: 0xdbeafe,
      roughness: 0.14,
      metalness: 0.1,
      clearcoat: 1.0,
      transparent: true,
      opacity: isSoftwareGl ? 0.32 : 0.42,
      transmission: isSoftwareGl ? 0 : 0.55,
      ior: 1.48,
      thickness: 0.35,
      depthWrite: false,
    });

    const stackGroup = new THREE.Group();
    scene.add(stackGroup);

    const slabShape = createRoundedRectShape(3.5, 3.5, 0.28);
    const makeSlabGeo = (depth: number) => {
      const geo = new THREE.ExtrudeGeometry(slabShape, {
        depth,
        bevelEnabled: true,
        bevelThickness: 0.03,
        bevelSize: 0.03,
        bevelSegments: 3,
      });
      geo.rotateX(Math.PI / 2);
      return geo;
    };

    // LAYER 01 — CORE POS & DOUBLE-ENTRY LEDGER
    const layer1 = new THREE.Group();
    stackGroup.add(layer1);
    const l1Slab = new THREE.Mesh(makeSlabGeo(0.22), obsidianMat);
    l1Slab.position.y = 0.25;
    l1Slab.castShadow = !isSoftwareGl;
    l1Slab.receiveShadow = !isSoftwareGl;
    layer1.add(l1Slab);

    // Core ledger rails + central processor block
    const coreHub = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 1.15), titaniumMat);
    coreHub.position.y = 0.34;
    layer1.add(coreHub);
    const coreGlowFrame = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.035, 1.26), limeEmissiveMat);
    coreGlowFrame.position.y = 0.29;
    layer1.add(coreGlowFrame);

    // 4 Corner Edge-Bridge anchors
    for (const [cx, cz] of [
      [-1.25, -1.25],
      [1.25, -1.25],
      [-1.25, 1.25],
      [1.25, 1.25],
    ]) {
      const anchor = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.16, 20), darkSlateMat);
      anchor.position.set(cx, 0.33, cz);
      layer1.add(anchor);
    }

    // LAYER 02 — 14 OPERATIONAL MODULES (Instanced modular tiles on precision tray)
    const layer2 = new THREE.Group();
    stackGroup.add(layer2);
    const l2Tray = new THREE.Mesh(makeSlabGeo(0.12), darkSlateMat);
    l2Tray.position.y = 0.15;
    l2Tray.castShadow = !isSoftwareGl;
    layer2.add(l2Tray);

    const tileGeo = new THREE.BoxGeometry(0.64, 0.14, 0.64);
    const tilePositions: [number, number][] = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        // Leave 2 center-edge slots for data bus symmetry -> 14 crisp modules!
        if ((r === 1 && c === 1) || (r === 2 && c === 2)) continue;
        tilePositions.push([-1.14 + c * 0.76, -1.14 + r * 0.76]);
      }
    }
    const moduleTiles = new THREE.InstancedMesh(tileGeo, obsidianMat, tilePositions.length);
    const moduleCaps = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.46, 0.025, 0.08),
      emeraldEmissiveMat,
      tilePositions.length
    );
    tilePositions.forEach(([x, z], i) => {
      _dummy.position.set(x, 0.24, z);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      moduleTiles.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(x, 0.32, z - 0.18);
      _dummy.updateMatrix();
      moduleCaps.setMatrixAt(i, _dummy.matrix);
    });
    moduleTiles.computeBoundingSphere();
    moduleCaps.computeBoundingSphere();
    layer2.add(moduleTiles, moduleCaps);

    // LAYER 03 — FISCAL & PAYMENT CONNECTORS
    const layer3 = new THREE.Group();
    stackGroup.add(layer3);
    const l3Tray = new THREE.Mesh(makeSlabGeo(0.1), obsidianMat);
    l3Tray.position.y = 0.12;
    l3Tray.castShadow = !isSoftwareGl;
    layer3.add(l3Tray);

    // 9 Brushed Titanium Connector Bridges (3x3)
    const connGeo = new THREE.BoxGeometry(0.84, 0.12, 0.56);
    const connMesh = new THREE.InstancedMesh(connGeo, titaniumMat, 9);
    const connPins = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.024, 0.06), limeEmissiveMat, 9);
    let cIdx = 0;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const x = -1.04 + c * 1.04;
        const z = -0.96 + r * 0.96;
        _dummy.position.set(x, 0.2, z);
        _dummy.updateMatrix();
        connMesh.setMatrixAt(cIdx, _dummy.matrix);

        _dummy.position.set(x, 0.27, z + 0.16);
        _dummy.updateMatrix();
        connPins.setMatrixAt(cIdx, _dummy.matrix);
        cIdx++;
      }
    }
    connMesh.computeBoundingSphere();
    connPins.computeBoundingSphere();
    layer3.add(connMesh, connPins);

    // LAYER 04 — ENTERPRISE GOVERNANCE CROWN (Frosted Glass + Multi-Branch Beacons)
    const layer4 = new THREE.Group();
    stackGroup.add(layer4);
    const l4Glass = new THREE.Mesh(makeSlabGeo(0.08), glassSlabMat);
    l4Glass.position.y = 0.1;
    l4Glass.renderOrder = 4;
    layer4.add(l4Glass);

    // Brushed outer bezel frame around glass crown
    const crownRing = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.035, 14, 64), titaniumMat);
    crownRing.rotation.x = Math.PI / 2;
    crownRing.position.y = 0.14;
    layer4.add(crownRing);

    const centralBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), limeEmissiveMat);
    centralBeacon.position.y = 0.34;
    layer4.add(centralBeacon);

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const node = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.18, 16), obsidianMat);
      node.position.set(Math.cos(a) * 1.25, 0.22, Math.sin(a) * 1.25);
      layer4.add(node);

      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 16), emeraldEmissiveMat);
      cap.position.set(Math.cos(a) * 1.25, 0.32, Math.sin(a) * 1.25);
      layer4.add(cap);
    }

    // 4 Vertical Spine Conduits + Rising Instanced Telemetry Packets
    const spineCoords: [number, number][] = [
      [-1.4, -1.4],
      [1.4, -1.4],
      [-1.4, 1.4],
      [1.4, 1.4],
    ];
    const spineMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.75,
      roughness: 0.3,
    });
    const spines: THREE.Mesh[] = [];
    spineCoords.forEach(([sx, sz]) => {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 3.6, 12), spineMat);
      rod.position.set(sx, 1.8, sz);
      stackGroup.add(rod);
      spines.push(rod);
    });

    const pulsePackets = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.07, 0.14, 0.07),
      limeEmissiveMat,
      spineCoords.length * 2
    );
    pulsePackets.frustumCulled = false;
    stackGroup.add(pulsePackets);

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
    let currentExplode = LAYER_INFO.all.explodeVal;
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
        stackGroup.rotation.y = Math.sin(elapsed * 0.18) * 0.22;
        centralBeacon.rotation.y = elapsed * 0.7;
      }

      const activeCfg = LAYER_INFO[stateRef.current.layer];
      currentExplode = THREE.MathUtils.damp(currentExplode, activeCfg.explodeVal, 5.5, dt);

      const gap = 0.56 + currentExplode * 0.52;
      layer1.position.y = 0.02;
      layer2.position.y = gap;
      layer3.position.y = gap * 2;
      layer4.position.y = gap * 3;

      // Subtle highlight lift on focused layer
      const lScale = (k: StackLayerKey) =>
        stateRef.current.layer === 'all' || stateRef.current.layer === k ? 1.0 : 0.94;
      layer1.scale.setScalar(THREE.MathUtils.damp(layer1.scale.x, lScale('core'), 6, dt));
      layer2.scale.setScalar(THREE.MathUtils.damp(layer2.scale.x, lScale('modules'), 6, dt));
      layer3.scale.setScalar(THREE.MathUtils.damp(layer3.scale.x, lScale('integrations'), 6, dt));
      layer4.scale.setScalar(THREE.MathUtils.damp(layer4.scale.x, lScale('enterprise'), 6, dt));

      const maxH = gap * 3 + 0.35;
      spines.forEach((rod) => {
        rod.scale.y = maxH / 3.6;
        rod.position.y = maxH / 2;
      });

      // Rising data packets along corner conduits
      let pIdx = 0;
      for (let s = 0; s < spineCoords.length; s++) {
        const [sx, sz] = spineCoords[s];
        for (let k = 0; k < 2; k++) {
          const t = (elapsed * 0.32 + k * 0.5 + s * 0.21) % 1;
          _dummy.position.set(sx, 0.2 + t * (maxH - 0.35), sz);
          _dummy.scale.set(1, 1, 1);
          _dummy.updateMatrix();
          pulsePackets.setMatrixAt(pIdx++, _dummy.matrix);
        }
      }
      pulsePackets.instanceMatrix.needsUpdate = true;

      if (stateRef.current.camDirty && !stateRef.current.userInteracting) {
        _camGoal.set(...activeCfg.camPos);
        _targetGoal.set(...activeCfg.target);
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
        const rotY = stackGroup.rotation.y;
        const cosY = Math.cos(rotY);
        const sinY = Math.sin(rotY);
        projectHotspotsToContainer(
          STACK_HOTSPOTS,
          camera,
          mount.clientWidth || width,
          mount.clientHeight || height,
          projectedRef.current,
          (h) => {
            const [lx, , lz] = h.worldPosition;
            const rx = lx * cosY + lz * sinY - lx;
            const rz = -lx * sinY + lz * cosY - lz;
            let ly = 0.02;
            if (h.id === 'layer-modules') ly = gap;
            else if (h.id === 'layer-integrations') ly = gap * 2;
            else if (h.id === 'layer-enterprise') ly = gap * 3;
            return [rx, ly, rz];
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
    return <ProductVisual assetId="J08" frame="editorial" />;
  }

  const info = LAYER_INFO[activeLayer];

  return (
    <div
      ref={outerRef}
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden bg-[#101820] border border-white/12 shadow-[0_28px_64px_rgba(16,24,32,0.22)] select-none`}
    >
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        role="img"
        aria-label="Interactive 3D 4-layer modular architecture stack of Zill Bill Core POS, Operqon modules, fiscal and payment connectors, and enterprise governance"
      />

      {/* Minimal Top-Left Label */}
      <div className="pointer-events-none absolute top-4 left-4 z-10">
        <div className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#17222D]/95 text-slate-200 border border-white/12">
          Interactive 3D Architecture · Inspect Layers
        </div>
      </div>

      <HotspotOverlay
        hotspots={STACK_HOTSPOTS}
        projectedRef={projectedRef}
        pinElementsRef={pinElementsRef}
        activeHotspotId={activeHotspotId}
        showHotspots={showHotspots}
        dockOpen={dockOpen}
        darkSurface
        onSelectHotspot={(h) => {
          setActiveHotspotId(h.id);
          setActiveLayer(h.preset);
        }}
        onCloseInspector={() => setActiveHotspotId(null)}
      />

      {/* Collapsible Bottom Control Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(900px,94%)] flex flex-col items-center pointer-events-none">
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
              <span>Inspect Layers</span>
            </>
          )}
        </button>

        {dockOpen && (
          <div className="pointer-events-auto w-full rounded-xl bg-[#17222D]/95 border border-white/14 px-4 py-3 text-white space-y-2 shadow-[0_14px_32px_rgba(0,0,0,0.35)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Platform stack layers">
                {(Object.keys(LAYER_INFO) as StackLayerKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={activeLayer === key}
                    onClick={() => setActiveLayer(key)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      activeLayer === key
                        ? 'bg-[#C8F546] text-[#101820] font-semibold'
                        : 'text-slate-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {LAYER_INFO[key].label}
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
            <p className="text-xs text-slate-300 leading-relaxed">{info.caption}</p>
          </div>
        )}
      </div>
    </div>
  );
}
