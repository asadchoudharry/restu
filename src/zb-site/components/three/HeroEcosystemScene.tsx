import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ChevronDown, ChevronUp, MapPin, RotateCcw } from 'lucide-react';
import {
  applyStudioEnvironment,
  createContactShadowMesh,
  createRoundedRectShape,
  createStudioGridTexture,
  createStudioRenderer,
  detectSoftwareGl,
  disposeObject3D,
  ensureRectAreaLightUniforms,
  isWebGLAvailable,
  prefersReducedMotion,
  scheduleAfterDraw,
} from './threeEngine';
import {
  createKdsScreenTexture,
  createPosScreenTexture,
  createThermalReceiptTexture,
  createWaiterPhoneTexture,
} from './screenTextures';
import {
  HotspotOverlay,
  projectHotspotsToContainer,
  syncHotspotPinDom,
  type ProjectedHotspot,
  type SceneHotspotDef,
} from './HotspotOverlay';
import { ProductVisual } from '@zb/components/ProductVisual';

export type CameraPresetId = 'overview' | 'pos' | 'kds' | 'printer' | 'mobile';
export type HardwareFinishId = 'midnight' | 'silver' | 'obsidian';

interface HeroEcosystemSceneProps {
  theme?: 'light' | 'dark';
  initialPreset?: CameraPresetId;
  heightClass?: string;
  compact?: boolean;
  badgeText?: string;
}

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  overview: { label: 'Overview', pos: [4.6, 3.1, 5.4], target: [0.05, 0.92, 0] },
  pos: { label: 'Counter POS', pos: [0.55, 1.85, 3.45], target: [-0.25, 1.05, 0.15] },
  kds: { label: 'Kitchen KDS', pos: [2.95, 2.55, 2.6], target: [1.55, 1.55, -0.78] },
  printer: { label: '80mm Printer', pos: [-2.85, 1.65, 2.45], target: [-1.85, 0.52, 0.25] },
  mobile: { label: 'Waiter App', pos: [2.15, 1.4, 2.7], target: [1.28, 0.56, 0.78] },
};

const FINISH_PRESETS: Record<
  HardwareFinishId,
  { label: string; swatch: string; primaryHex: number; metalness: number; roughness: number }
> = {
  midnight: {
    label: 'Midnight Ink',
    swatch: '#16222E',
    primaryHex: 0x16222e,
    metalness: 0.78,
    roughness: 0.26,
  },
  silver: {
    label: 'Anodized Silver',
    swatch: '#CBD5E1',
    primaryHex: 0xd0d8e0,
    metalness: 0.88,
    roughness: 0.2,
  },
  obsidian: {
    label: 'Obsidian Matte',
    swatch: '#1F242B',
    primaryHex: 0x181c22,
    metalness: 0.42,
    roughness: 0.48,
  },
};

// Reusable math objects (zero GC in render loop)
const _targetCamPos = new THREE.Vector3();
const _targetLookAt = new THREE.Vector3();
const _packetPos = new THREE.Vector3();
const _dummy = new THREE.Object3D();

const HERO_HOTSPOTS: SceneHotspotDef<CameraPresetId>[] = [
  {
    id: 'pos-terminal',
    index: 1,
    label: 'Counter POS',
    headline: 'Daylight Touch POS + Rear Guest Display',
    specSummary:
      'Dual-screen counter till with sub-second modifier entry, blind Close-Z shifts, NFC/EMV card sidecar, and local LAN offline continuity.',
    worldPosition: [-0.22, 1.72, 0.2],
    preset: 'pos',
    ctaLabel: 'Try Live POS',
    ctaTo: '/live-sandbox',
  },
  {
    id: 'kds-display',
    index: 2,
    label: 'Kitchen KDS',
    headline: 'High-Contrast Dark-Mode Kitchen Pass',
    specSummary:
      'Station-routed Grill, Tandoor, Fryer, and Expo monitors with prep-time firing, All-Day counters, and zero-paper order bump.',
    worldPosition: [1.58, 2.22, -0.78],
    preset: 'kds',
    ctaLabel: 'Explore Kitchen',
    ctaTo: '/products/kitchen',
  },
  {
    id: 'thermal-printer',
    index: 3,
    label: '80mm Fiscal Printer',
    headline: 'ESC/POS Thermal Receipts & Fiscal QR',
    specSummary:
      'Direct 58/80mm thermal output with automated PRA/FBR and GCC ZATCA tax invoice codes and instant cash-drawer kick.',
    worldPosition: [-1.85, 1.24, 0.3],
    preset: 'printer',
    ctaLabel: 'Hardware Specs',
    ctaTo: '/hardware',
  },
  {
    id: 'waiter-handheld',
    index: 4,
    label: 'Waiter App',
    headline: 'Tableside Mobile Ordering & Sync',
    specSummary:
      'Waiters capture tableside modifiers, course firing, and split checks directly from Android or iOS handhelds synced to the floor plan.',
    worldPosition: [1.28, 1.0, 0.82],
    preset: 'mobile',
    ctaLabel: 'Explore Connect',
    ctaTo: '/products/connect',
  },
];

export default function HeroEcosystemScene({
  theme = 'light',
  initialPreset = 'overview',
  heightClass = 'h-[430px] sm:h-[520px] lg:h-[580px]',
  compact = false,
  badgeText = 'Interactive 3D Suite · Drag to Orbit',
}: HeroEcosystemSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglSupported] = useState(() => isWebGLAvailable());
  const [preset, setPreset] = useState<CameraPresetId>(initialPreset);
  const [finish, setFinish] = useState<HardwareFinishId>('midnight');
  const [explode, setExplode] = useState<number>(0);
  const [dockOpen, setDockOpen] = useState<boolean>(!compact);
  const [showHotspots, setShowHotspots] = useState<boolean>(true);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const projectedRef = useRef<Record<string, ProjectedHotspot>>({});
  const pinElementsRef = useRef<Record<string, HTMLButtonElement | null>>({});

  // Mutable state bridge so React UI never tears down WebGL
  const stateRef = useRef({
    preset: initialPreset,
    presetDirty: false,
    finish: 'midnight' as HardwareFinishId,
    finishDirty: false,
    explode: 0,
    isVisible: true,
    userInteracting: false,
    showHotspots: true,
  });

  useEffect(() => {
    stateRef.current.showHotspots = showHotspots;
  }, [showHotspots]);

  useEffect(() => {
    stateRef.current.preset = preset;
    stateRef.current.presetDirty = true;
    stateRef.current.userInteracting = false;
  }, [preset]);

  useEffect(() => {
    stateRef.current.finish = finish;
    stateRef.current.finishDirty = true;
  }, [finish]);

  useEffect(() => {
    stateRef.current.explode = explode;
  }, [explode]);

  useEffect(() => {
    const mount = mountRef.current;
    const outer = containerRef.current;
    if (!mount || !outer || !webglSupported) return;

    const isSoftwareGl = detectSoftwareGl();
    const reducedMotion = prefersReducedMotion();
    const isDark = theme === 'dark';

    const bgColorHex = isDark ? 0x0d151e : 0xf2f4ec;
    const width = mount.clientWidth || 960;
    const height = mount.clientHeight || 540;

    const renderer = createStudioRenderer(width, height, isSoftwareGl, {
      exposure: isDark ? 1.16 : 1.08,
    });
    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(bgColorHex);
    scene.fog = new THREE.FogExp2(bgColorHex, isDark ? 0.042 : 0.036);

    const envTarget = applyStudioEnvironment(renderer, scene, 0.04);

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 60);
    const startCfg = CAMERA_PRESETS[initialPreset];
    camera.position.set(...startCfg.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...startCfg.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 2.4;
    controls.maxDistance = 10.5;
    controls.minPolarAngle = 0.25;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.update();

    const onControlStart = () => {
      stateRef.current.presetDirty = false;
      stateRef.current.userInteracting = true;
    };
    controls.addEventListener('start', onControlStart);

    // Three-point warm/cool studio lighting rig
    const hemi = new THREE.HemisphereLight(
      isDark ? 0xdbeafe : 0xf8fafc,
      isDark ? 0x0f172a : 0xd5dacb,
      isDark ? 0.85 : 1.05
    );
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e2, isDark ? 2.1 : 1.85);
    keyLight.position.set(5.5, 8.5, 5.2);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 22;
      keyLight.shadow.camera.left = -5.5;
      keyLight.shadow.camera.right = 5.5;
      keyLight.shadow.camera.top = 5.5;
      keyLight.shadow.camera.bottom = -5.5;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xc8f546, isDark ? 0.85 : 0.42);
    rimLight.position.set(-5.2, 4.2, -4.8);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xbcd6ff, 0.55);
    fillLight.position.set(-4.0, 2.8, 3.8);
    scene.add(fillLight);

    if (!isSoftwareGl) {
      ensureRectAreaLightUniforms();
      const softboxTop = new THREE.RectAreaLight(0xffffff, 2.2, 5.5, 2.4);
      softboxTop.position.set(0, 4.8, 1.2);
      softboxTop.lookAt(0, 0.8, 0);
      scene.add(softboxTop);
    }

    // Ground studio floor + precision architectural plinth
    const floorTex = createStudioGridTexture(
      renderer,
      isDark ? '#0D151E' : '#F2F4EC',
      isDark ? 'rgba(255,255,255,0.045)' : 'rgba(16,24,32,0.055)',
      isDark ? 'rgba(200,245,70,0.16)' : 'rgba(16,24,32,0.13)'
    );
    const floorGeo = new THREE.PlaneGeometry(36, 36);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.88,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = !isSoftwareGl;
    scene.add(floor);

    // Subtle circular studio counter deck sitting at y=0
    const plinthMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x15202c : 0xe8ebe0,
      roughness: 0.72,
      metalness: 0.12,
    });
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(3.45, 3.55, 0.04, 64), plinthMat);
    plinth.position.y = -0.02;
    plinth.receiveShadow = !isSoftwareGl;
    scene.add(plinth);

    const plinthRingMat = new THREE.MeshStandardMaterial({
      color: 0xc8f546,
      emissive: 0xc8f546,
      emissiveIntensity: isDark ? 0.55 : 0.28,
      roughness: 0.35,
      metalness: 0.2,
    });
    const plinthRing = new THREE.Mesh(new THREE.TorusGeometry(3.48, 0.008, 12, 96), plinthRingMat);
    plinthRing.rotation.x = Math.PI / 2;
    plinthRing.position.y = 0.004;
    scene.add(plinthRing);

    // Shared PBR hardware materials
    const chassisMetalMat = new THREE.MeshPhysicalMaterial({
      color: FINISH_PRESETS.midnight.primaryHex,
      metalness: FINISH_PRESETS.midnight.metalness,
      roughness: FINISH_PRESETS.midnight.roughness,
      anisotropy: 0.65,
      clearcoat: 0.25,
      clearcoatRoughness: 0.3,
    });

    const matteTrimMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.72,
      metalness: 0.12,
    });

    const chromeAccentMat = new THREE.MeshPhysicalMaterial({
      color: 0xe2e8f0,
      metalness: 0.94,
      roughness: 0.14,
      anisotropy: 0.5,
    });

    const limeLedMat = new THREE.MeshStandardMaterial({
      color: 0xc8f546,
      emissive: 0xc8f546,
      emissiveIntensity: 1.25,
      roughness: 0.25,
      metalness: 0.1,
    });

    const emeraldLedMat = new THREE.MeshStandardMaterial({
      color: 0x059669,
      emissive: 0x059669,
      emissiveIntensity: 0.9,
      roughness: 0.3,
      metalness: 0.1,
    });

    const glassCoverMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.06,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });

    // Procedural screen textures
    const posTex = createPosScreenTexture(renderer);
    const kdsTex = createKdsScreenTexture(renderer);
    const waiterTex = createWaiterPhoneTexture(renderer);
    const receiptTex = createThermalReceiptTexture(renderer);

    // =========================================================================
    // 1. FLAGSHIP COUNTERTOP POS TERMINAL (Multi-Part Composite Group)
    // =========================================================================
    const posGroup = new THREE.Group();
    posGroup.position.set(-0.22, 0, 0.15);
    scene.add(posGroup);

    const posShadow = createContactShadowMesh(2.05, 1.5, isDark ? 0.55 : 0.32);
    posShadow.position.set(0, 0.005, 0.05);
    posGroup.add(posShadow);

    // Base plate (beveled ExtrudeGeometry)
    const baseShape = createRoundedRectShape(1.18, 0.96, 0.14);
    const baseGeo = new THREE.ExtrudeGeometry(baseShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 3,
    });
    baseGeo.rotateX(Math.PI / 2);
    const posBase = new THREE.Mesh(baseGeo, chassisMetalMat);
    posBase.position.set(0, 0.075, 0.04);
    posBase.castShadow = !isSoftwareGl;
    posBase.receiveShadow = !isSoftwareGl;
    posGroup.add(posBase);

    // Rubber foot pad under base
    const footPad = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.014, 0.84), matteTrimMat);
    footPad.position.set(0, 0.007, 0.04);
    posGroup.add(footPad);

    // Forged angled neck stand
    const neckShape = createRoundedRectShape(0.32, 0.78, 0.05);
    const neckGeo = new THREE.ExtrudeGeometry(neckShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 3,
    });
    const posNeck = new THREE.Mesh(neckGeo, chassisMetalMat);
    posNeck.position.set(0, 0.44, -0.14);
    posNeck.rotation.x = 0.24;
    posNeck.castShadow = !isSoftwareGl;
    posGroup.add(posNeck);

    // Machined cylindrical hinge joint
    const hingeMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.068, 0.46, 28),
      chromeAccentMat
    );
    hingeMesh.rotation.z = Math.PI / 2;
    hingeMesh.position.set(0, 0.86, -0.02);
    posGroup.add(hingeMesh);

    // Tilted Screen Assembly (supports exploded separation!)
    const posHeadPivot = new THREE.Group();
    posHeadPivot.position.set(0, 1.08, 0.1);
    posHeadPivot.rotation.x = -0.34;
    posGroup.add(posHeadPivot);

    // Rear aluminum shell
    const shellShape = createRoundedRectShape(1.92, 1.24, 0.09);
    const shellGeo = new THREE.ExtrudeGeometry(shellShape, {
      depth: 0.07,
      bevelEnabled: true,
      bevelThickness: 0.016,
      bevelSize: 0.016,
      bevelSegments: 3,
    });
    const posBackShell = new THREE.Mesh(shellGeo, chassisMetalMat);
    posBackShell.position.z = -0.07;
    posBackShell.castShadow = !isSoftwareGl;
    posHeadPivot.add(posBackShell);

    // Rear customer-facing display bezel
    const rearDisplayBezel = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.56, 0.022), matteTrimMat);
    rearDisplayBezel.position.set(0, 0.06, -0.095);
    posHeadPivot.add(rearDisplayBezel);

    const rearLimeBar = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.022, 0.025), limeLedMat);
    rearLimeBar.position.set(0, -0.14, -0.098);
    posHeadPivot.add(rearLimeBar);

    // Front bezel frame
    const bezelShape = createRoundedRectShape(1.88, 1.2, 0.075);
    const bezelGeo = new THREE.ExtrudeGeometry(bezelShape, {
      depth: 0.024,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    });
    const posFrontBezel = new THREE.Mesh(bezelGeo, matteTrimMat);
    posFrontBezel.position.z = 0.012;
    posHeadPivot.add(posFrontBezel);

    // Crisp Daylight POS LCD panel
    const posScreenMat = new THREE.MeshStandardMaterial({
      map: posTex,
      emissive: 0xffffff,
      emissiveMap: posTex,
      emissiveIntensity: 0.42,
      roughness: 0.2,
      metalness: 0.05,
    });
    const posScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.76, 1.1), posScreenMat);
    posScreen.position.z = 0.046;
    posHeadPivot.add(posScreen);

    // Outer optical cover glass (explodes forward!)
    const posGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.82, 1.15), glassCoverMat);
    posGlass.position.z = 0.056;
    posGlass.renderOrder = 3;
    posHeadPivot.add(posGlass);

    // Side NFC / EMV reader attachment with lime accent bar
    const nfcReaderGroup = new THREE.Group();
    nfcReaderGroup.position.set(1.03, -0.05, 0.01);
    posHeadPivot.add(nfcReaderGroup);

    const nfcBody = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.54, 0.085), matteTrimMat);
    nfcBody.castShadow = !isSoftwareGl;
    nfcReaderGroup.add(nfcBody);

    const nfcLed = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.34, 0.092), limeLedMat);
    nfcLed.position.x = 0.04;
    nfcReaderGroup.add(nfcLed);

    // =========================================================================
    // 2. 80MM THERMAL RECEIPT PRINTER (Left Front Counter)
    // =========================================================================
    const printerGroup = new THREE.Group();
    printerGroup.position.set(-1.85, 0, 0.25);
    printerGroup.rotation.y = 0.38;
    scene.add(printerGroup);

    const printerShadow = createContactShadowMesh(1.15, 1.25, isDark ? 0.5 : 0.28);
    printerShadow.position.set(0, 0.005, 0);
    printerGroup.add(printerShadow);

    const printerShape = createRoundedRectShape(0.76, 0.86, 0.09);
    const printerGeo = new THREE.ExtrudeGeometry(printerShape, {
      depth: 0.52,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 3,
    });
    printerGeo.rotateX(Math.PI / 2);
    const printerBody = new THREE.Mesh(printerGeo, matteTrimMat);
    printerBody.position.y = 0.55;
    printerBody.castShadow = !isSoftwareGl;
    printerBody.receiveShadow = !isSoftwareGl;
    printerGroup.add(printerBody);

    // Top brushed cover lid
    const printerLid = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.045, 0.62), chassisMetalMat);
    printerLid.position.set(0, 0.59, -0.04);
    printerGroup.add(printerLid);

    // Chrome tear bar + emerald status bar
    const tearBar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.018, 0.025), chromeAccentMat);
    tearBar.position.set(0, 0.615, 0.28);
    printerGroup.add(tearBar);

    const printerLed = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.016, 0.018), emeraldLedMat);
    printerLed.position.set(0.24, 0.51, 0.445);
    printerGroup.add(printerLed);

    // Emerging curved 80mm Zill Bill thermal receipt ribbon
    const receiptGeo = new THREE.PlaneGeometry(0.46, 0.72, 4, 16);
    const rPos = receiptGeo.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      const y = rPos.getY(i);
      const t = (y + 0.36) / 0.72; // 0 bottom -> 1 top
      rPos.setZ(i, Math.sin(t * Math.PI * 0.85) * 0.11 + t * t * 0.14);
    }
    receiptGeo.computeVertexNormals();
    const receiptMat = new THREE.MeshStandardMaterial({
      map: receiptTex,
      roughness: 0.85,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const receiptRibbon = new THREE.Mesh(receiptGeo, receiptMat);
    receiptRibbon.position.set(0, 0.86, 0.25);
    receiptRibbon.rotation.x = 0.18;
    receiptRibbon.castShadow = !isSoftwareGl;
    printerGroup.add(receiptRibbon);

    // =========================================================================
    // 3. CANTILEVERED DARK-MODE KITCHEN KDS DISPLAY (Right Rear Elevated)
    // =========================================================================
    const kdsGroup = new THREE.Group();
    kdsGroup.position.set(1.58, 0, -0.82);
    kdsGroup.rotation.y = -0.44;
    scene.add(kdsGroup);

    const kdsShadow = createContactShadowMesh(1.4, 1.1, isDark ? 0.5 : 0.28);
    kdsShadow.position.set(0, 0.005, 0);
    kdsGroup.add(kdsShadow);

    const kdsBase = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.05, 32), chassisMetalMat);
    kdsBase.position.y = 0.025;
    kdsBase.castShadow = !isSoftwareGl;
    kdsGroup.add(kdsBase);

    const kdsPole = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 1.48, 24), chromeAccentMat);
    kdsPole.position.set(0, 0.76, -0.06);
    kdsPole.castShadow = !isSoftwareGl;
    kdsGroup.add(kdsPole);

    const kdsHead = new THREE.Group();
    kdsHead.position.set(0, 1.56, 0.04);
    kdsHead.rotation.x = 0.1;
    kdsGroup.add(kdsHead);

    const kdsChassisShape = createRoundedRectShape(2.1, 1.22, 0.06);
    const kdsChassisGeo = new THREE.ExtrudeGeometry(kdsChassisShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    });
    const kdsChassis = new THREE.Mesh(kdsChassisGeo, matteTrimMat);
    kdsChassis.position.z = -0.06;
    kdsChassis.castShadow = !isSoftwareGl;
    kdsHead.add(kdsChassis);

    const kdsScreenMat = new THREE.MeshStandardMaterial({
      map: kdsTex,
      emissive: 0xffffff,
      emissiveMap: kdsTex,
      emissiveIntensity: 0.65,
      roughness: 0.22,
      metalness: 0.05,
    });
    const kdsScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.98, 1.1), kdsScreenMat);
    kdsScreen.position.z = 0.014;
    kdsHead.add(kdsScreen);

    // Top kitchen alert trim strip
    const kdsTopStrip = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.018, 0.022), limeLedMat);
    kdsTopStrip.position.set(0, 0.635, -0.02);
    kdsHead.add(kdsTopStrip);

    // =========================================================================
    // 4. HANDHELD WAITER SMARTPHONE ON ALUMINUM DOCK (Right Front)
    // =========================================================================
    const mobileGroup = new THREE.Group();
    mobileGroup.position.set(1.28, 0, 0.78);
    mobileGroup.rotation.y = -0.52;
    scene.add(mobileGroup);

    const mobileShadow = createContactShadowMesh(0.75, 0.75, isDark ? 0.45 : 0.24);
    mobileShadow.position.set(0, 0.005, 0);
    mobileGroup.add(mobileShadow);

    const dockBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.42), chassisMetalMat);
    dockBase.position.y = 0.025;
    dockBase.castShadow = !isSoftwareGl;
    mobileGroup.add(dockBase);

    const phonePivot = new THREE.Group();
    phonePivot.position.set(0, 0.48, 0.02);
    phonePivot.rotation.x = -0.26;
    mobileGroup.add(phonePivot);

    const phoneShape = createRoundedRectShape(0.42, 0.84, 0.055);
    const phoneGeo = new THREE.ExtrudeGeometry(phoneShape, {
      depth: 0.032,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    });
    const phoneBody = new THREE.Mesh(phoneGeo, chassisMetalMat);
    phoneBody.position.z = -0.032;
    phoneBody.castShadow = !isSoftwareGl;
    phonePivot.add(phoneBody);

    const phoneScreenMat = new THREE.MeshStandardMaterial({
      map: waiterTex,
      emissive: 0xffffff,
      emissiveMap: waiterTex,
      emissiveIntensity: 0.55,
      roughness: 0.16,
      metalness: 0.05,
    });
    const phoneScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.77), phoneScreenMat);
    phoneScreen.position.z = 0.01;
    phonePivot.add(phoneScreen);

    // =========================================================================
    // 5. LUMINOUS ORDER-SYNC DATA TRAJECTORIES & INSTANCED PACKETS
    // =========================================================================
    const conduitsGroup = new THREE.Group();
    scene.add(conduitsGroup);

    const paths = [
      // POS -> KDS
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.25, 1.05, 0.05),
        new THREE.Vector3(0.72, 1.95, -0.35),
        new THREE.Vector3(1.45, 1.56, -0.78),
      ]),
      // POS -> Thermal Printer
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.68, 0.92, 0.15),
        new THREE.Vector3(-1.28, 1.28, 0.22),
        new THREE.Vector3(-1.82, 0.62, 0.25),
      ]),
      // POS -> Waiter Smartphone
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.32, 0.95, 0.28),
        new THREE.Vector3(0.84, 1.18, 0.55),
        new THREE.Vector3(1.26, 0.58, 0.78),
      ]),
    ];

    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0x059669,
      emissive: 0x059669,
      emissiveIntensity: isDark ? 0.55 : 0.3,
      transparent: true,
      opacity: isDark ? 0.42 : 0.34,
      roughness: 0.3,
    });

    paths.forEach((curve) => {
      const tubeGeo = new THREE.TubeGeometry(curve, 36, 0.0085, 8, false);
      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      conduitsGroup.add(tube);
    });

    const packetCount = paths.length * 3;
    const packetGeo = new THREE.SphereGeometry(0.032, 12, 12);
    const packetMat = new THREE.MeshStandardMaterial({
      color: 0xc8f546,
      emissive: 0xc8f546,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });
    const packetMesh = new THREE.InstancedMesh(packetGeo, packetMat, packetCount);
    packetMesh.frustumCulled = false;
    conduitsGroup.add(packetMesh);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // ResizeObserver for crisp responsive viewport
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

    // IntersectionObserver so offscreen 3D scenes pause cleanly
    const io = new IntersectionObserver(
      (entries) => {
        stateRef.current.isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    io.observe(outer);

    // Animation loop with frame-rate-independent damping & software-WebGL pacing
    let frameId = 0;
    let cancelAfterDraw: (() => void) | null = null;
    let disposed = false;
    let currentExplode = 0;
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

      // Smooth finish updates
      if (stateRef.current.finishDirty) {
        const cfg = FINISH_PRESETS[stateRef.current.finish];
        chassisMetalMat.color.setHex(cfg.primaryHex);
        chassisMetalMat.metalness = cfg.metalness;
        chassisMetalMat.roughness = cfg.roughness;
        stateRef.current.finishDirty = false;
      }

      // Smooth camera preset damping
      if (stateRef.current.presetDirty && !stateRef.current.userInteracting) {
        const cfg = CAMERA_PRESETS[stateRef.current.preset];
        _targetCamPos.set(...cfg.pos);
        _targetLookAt.set(...cfg.target);
        const lambda = 5.2;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetCamPos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetCamPos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetCamPos.z, lambda, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetLookAt.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetLookAt.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetLookAt.z, lambda, dt);

        if (
          camera.position.distanceToSquared(_targetCamPos) < 0.0008 &&
          controls.target.distanceToSquared(_targetLookAt) < 0.0008
        ) {
          stateRef.current.presetDirty = false;
        }
      }

      // Smooth exploded hardware inspection
      currentExplode = THREE.MathUtils.damp(currentExplode, stateRef.current.explode, 6.5, dt);
      posGlass.position.z = 0.056 + currentExplode * 0.42;
      posScreen.position.z = 0.046 + currentExplode * 0.22;
      posFrontBezel.position.z = 0.012 + currentExplode * 0.1;
      posBackShell.position.z = -0.07 - currentExplode * 0.14;
      rearDisplayBezel.position.z = -0.095 - currentExplode * 0.34;
      rearLimeBar.position.z = -0.098 - currentExplode * 0.34;
      nfcReaderGroup.position.x = 1.03 + currentExplode * 0.32;
      printerLid.position.y = 0.59 + currentExplode * 0.24;
      receiptRibbon.position.y = 0.86 + currentExplode * 0.34;
      kdsHead.position.y = 1.56 + currentExplode * 0.28;
      phonePivot.position.y = 0.48 + currentExplode * 0.24;
      conduitsGroup.position.y = currentExplode * 0.26;

      // Subtle living micro-breath on data packets along order splines
      let idx = 0;
      for (let p = 0; p < paths.length; p++) {
        for (let k = 0; k < 3; k++) {
          const t = (elapsed * 0.28 + k / 3 + p * 0.17) % 1;
          paths[p].getPointAt(t, _packetPos);
          _dummy.position.copy(_packetPos);
          const s = 0.75 + Math.sin(t * Math.PI) * 0.45;
          _dummy.scale.setScalar(s);
          _dummy.updateMatrix();
          packetMesh.setMatrixAt(idx++, _dummy.matrix);
        }
      }
      packetMesh.instanceMatrix.needsUpdate = true;

      controls.update();
      renderer.render(scene, camera);

      if (stateRef.current.showHotspots) {
        projectHotspotsToContainer(
          HERO_HOTSPOTS,
          camera,
          mount.clientWidth || width,
          mount.clientHeight || height,
          projectedRef.current,
          (h) => {
            if (h.id === 'kds-display') return [0, currentExplode * 0.28, 0];
            if (h.id === 'thermal-printer') return [0, currentExplode * 0.34, 0];
            if (h.id === 'waiter-handheld') return [0, currentExplode * 0.24, 0];
            return [0, currentExplode * 0.14, 0];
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
  }, [theme, initialPreset, webglSupported]);

  if (!webglSupported || contextLost) {
    return <ProductVisual assetId="J01" priority frame="editorial" darkSurface={theme === 'dark'} />;
  }

  const isDark = theme === 'dark';

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden border select-none ${
        isDark
          ? 'bg-[#0D151E] border-white/12 shadow-[0_32px_70px_rgba(0,0,0,0.45)]'
          : 'bg-[#F2F4EC] border-[#101820]/12 shadow-[0_24px_60px_rgba(16,24,32,0.09)]'
      }`}
    >
      {/* Isolated WebGL Canvas Mount */}
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="Interactive 3D Zill Bill restaurant hardware suite including countertop POS terminal, 80mm thermal printer, dark-mode Kitchen Display System, and Waiter smartphone"
        role="img"
      />

      {/* Minimal Top-Left Spec Label (Unobtrusive, No Backdrop Filter Over WebGL) */}
      <div className="pointer-events-none absolute top-4 left-4 z-10">
        <div
          className={`px-3 py-1.5 rounded-lg text-xs font-medium tracking-tight border ${
            isDark
              ? 'bg-[#101820]/90 text-slate-200 border-white/12'
              : 'bg-[#FFFFFF]/92 text-[#101820] border-[#101820]/10'
          }`}
        >
          {badgeText}
        </div>
      </div>

      {/* Projected 3D Feature Hotspots + Docked Spec Strip */}
      <HotspotOverlay
        hotspots={HERO_HOTSPOTS}
        projectedRef={projectedRef}
        pinElementsRef={pinElementsRef}
        activeHotspotId={activeHotspotId}
        showHotspots={showHotspots}
        dockOpen={dockOpen}
        darkSurface={isDark}
        onSelectHotspot={(h) => {
          setActiveHotspotId(h.id);
          setPreset(h.preset);
        }}
        onCloseInspector={() => setActiveHotspotId(null)}
      />

      {/* Collapsible Bottom Control Dock (Zero Mid-Screen Occlusion, No Backdrop Blur) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(920px,94%)] flex flex-col items-center pointer-events-none">
        <button
          type="button"
          onClick={() => setDockOpen((prev) => !prev)}
          aria-expanded={dockOpen}
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-semibold bg-[#101820] text-slate-200 hover:text-[#C8F546] border border-white/12 transition-colors cursor-pointer whitespace-nowrap"
        >
          {dockOpen ? (
            <>
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hide Controls</span>
            </>
          ) : (
            <>
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Show 3D Controls</span>
            </>
          )}
        </button>

        {dockOpen && (
          <div className="pointer-events-auto w-full rounded-xl bg-[#101820]/94 border border-white/14 px-3.5 py-2.5 text-white flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 shadow-[0_14px_32px_rgba(0,0,0,0.3)]">
            {/* Camera Presets */}
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Camera views">
              {(Object.keys(CAMERA_PRESETS) as CameraPresetId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPreset(id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    preset === id
                      ? 'bg-[#C8F546] text-[#101820] font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {CAMERA_PRESETS[id].label}
                </button>
              ))}
            </div>

            {/* Hardware Finish & Exploded View Controls */}
            <div className="flex flex-wrap items-center gap-3.5">
              {/* Finish Swatches */}
              <div className="flex items-center gap-1.5" role="group" aria-label="Hardware finish">
                <span className="text-[11px] text-slate-400 whitespace-nowrap">Finish</span>
                {(Object.keys(FINISH_PRESETS) as HardwareFinishId[]).map((fid) => (
                  <button
                    key={fid}
                    type="button"
                    title={FINISH_PRESETS[fid].label}
                    aria-label={FINISH_PRESETS[fid].label}
                    aria-pressed={finish === fid}
                    onClick={() => setFinish(fid)}
                    className={`w-5 h-5 rounded-full border transition-transform cursor-pointer ${
                      finish === fid ? 'border-[#C8F546] scale-110' : 'border-white/30 hover:scale-105'
                    }`}
                    style={{ backgroundColor: FINISH_PRESETS[fid].swatch }}
                  />
                ))}
              </div>

              {/* Explode Slider */}
              <label className="flex items-center gap-2 text-[11px] text-slate-300 whitespace-nowrap">
                <span>Explode</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={explode}
                  onChange={(e) => setExplode(parseFloat(e.target.value))}
                  aria-label="Exploded hardware inspection"
                  className="w-20 sm:w-24 accent-[#C8F546] cursor-pointer"
                />
              </label>

              {/* Hotspots Toggle */}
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

              {/* Reset */}
              <button
                type="button"
                onClick={() => {
                  setPreset('overview');
                  setExplode(0);
                  setFinish('midnight');
                  setActiveHotspotId(null);
                  stateRef.current.preset = 'overview';
                  stateRef.current.presetDirty = true;
                  stateRef.current.userInteracting = false;
                }}
                title="Reset 3D view"
                aria-label="Reset 3D view"
                className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
