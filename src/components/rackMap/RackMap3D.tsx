import React, { useEffect, useRef, useState } from 'react';
import { Info, X } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  getBinLetterForSlot,
  type RackMapIndex,
} from '../../domain/rackMap';
import {
  RACK_MAP_LAYER_LABELS,
  type BinLayerState,
  type BinLayerTone,
  type RackMapLayerMode,
} from '../../domain/rackMapLayers';
import type { OpnameBinState, PickRouteStop } from '../../domain/rackMapPhase3';
import {
  COL_SPACING,
  DOOR_X,
  getAisleForRack,
  getColumnZ,
  getLevelY,
  getRackFacing,
  getRackFacingLabel,
  getRackX,
  LEFT_WALL_X,
  LEVEL_HEIGHT,
  RACK_COLS,
  RACK_DEPTH,
  RACK_HEIGHT,
  RACK_LEVELS,
  RACK_NUMBERS,
  RACK_WIDTH,
} from '../../domain/warehouseLayout';

export interface RackMap3DProps {
  index: RackMapIndex;
  selectedRack: number;
  selectedBinCode: string;
  focusSeq: number;
  autoFocusOnMount?: boolean;
  workflowMode: 'normal' | 'opname' | 'pick';
  layerMode: RackMapLayerMode;
  binLayerStates: Map<string, BinLayerState>;
  opnameByBin: Map<string, OpnameBinState>;
  pickStopsByBin: Map<string, number[]>;
  pickStops?: PickRouteStop[];
  focusedItemBinSet: Set<string>;
  onSelectBin: (canonicalCode: string) => void;
  onSelectRack: (rackNumber: number) => void;
  onFocusedRackChange?: (rackNumber: number) => void;
  onFallbackTo2D: (reason: string) => void;
}

interface Palette {
  bg: number;
  floor: number;
  wall: number;
  safetyLine: number;
  emptyBin: number;
  neutralBin: number;
  upright: number;
  beam: number;
  selectedBin: number;
  focusedItem: number;
  fillLow: number;
  fillMid: number;
  fillHigh: number;
  danger: number;
  warning: number;
  info: number;
  success: number;
  primary: number;
  doorPad: number;
}

const LIGHT_PALETTE: Palette = {
  bg: 0xe9edf1,
  floor: 0x94a3b8,
  wall: 0x64748b,
  safetyLine: 0xf2c200,
  emptyBin: 0x9aa7b5,
  neutralBin: 0xb6c2cf,
  upright: 0x2a5d9f,
  beam: 0xe8711a,
  selectedBin: 0x0ea5e9,
  focusedItem: 0x0f4c81,
  fillLow: 0xdcb57c,
  fillMid: 0xb4762f,
  fillHigh: 0x7c3f12,
  danger: 0xb91c1c,
  warning: 0xb45309,
  info: 0x0369a1,
  success: 0x15803d,
  primary: 0x0f4c81,
  doorPad: 0x15803d,
};

const DARK_PALETTE: Palette = {
  bg: 0x0f172a,
  floor: 0x334155,
  wall: 0x475569,
  safetyLine: 0xeab308,
  emptyBin: 0x475569,
  neutralBin: 0x64748b,
  upright: 0x3b82f6,
  beam: 0xf97316,
  selectedBin: 0x22d3ee,
  focusedItem: 0x60a5fa,
  fillLow: 0xdcb57c,
  fillMid: 0xb4762f,
  fillHigh: 0x8f4c1a,
  danger: 0xf87171,
  warning: 0xfbbf24,
  info: 0x38bdf8,
  success: 0x4ade80,
  primary: 0x60a5fa,
  doorPad: 0x22c55e,
};

const BINS_PER_RACK = RACK_COLS * RACK_LEVELS;
const _tmpObj = new THREE.Object3D();
const _tmpColor = new THREE.Color();
const _tmpPos = new THREE.Vector3();
const _tmpTarget = new THREE.Vector3();

function isDarkModeActive(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  if (root.classList.contains('dark')) return true;
  if (root.getAttribute('data-theme') === 'dark') return true;
  if (root.getAttribute('data-theme') === 'light') return false;
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
}

function prefersReducedMotion(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createLabelSprite(
  text: string,
  width: number,
  bg: string,
  alwaysOnTop = false
): { sprite: THREE.Sprite; texture: THREE.CanvasTexture; material: THREE.SpriteMaterial } {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 12);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 34px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    depthTest: !alwaysOnTop,
    transparent: true,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(width, (width * canvas.height) / canvas.width, 1);
  if (alwaysOnTop) sprite.renderOrder = 20;
  return { sprite, texture, material };
}

function createOverviewRackBadge(
  rackNumber: number,
  size: number,
  bg: string
): { sprite: THREE.Sprite; texture: THREE.CanvasTexture; material: THREE.SpriteMaterial } {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 84px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(rackNumber), canvas.width / 2, canvas.height / 2 + 4);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    depthTest: false,
    transparent: true,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(size, size, 1);
  sprite.renderOrder = 30;
  return { sprite, texture, material };
}

export interface RouteSegment3D {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  isSpur: boolean;
  rackNumber?: number;
}

const PICK_ROUTE_Y = 0.22;
const PICK_WALKWAY_Z = 4.65;
const PICK_DOOR_START_Z = 5.85;

/**
 * Build orthogonal aisle-safe route segments starting from the entrance pad
 * through the front walkway and each aisle center X to the open face of every
 * pick stop. Never crosses through any rack footprint.
 */
export function buildPickRouteSegments(
  stops: PickRouteStop[]
): RouteSegment3D[] {
  const validStops = stops
    .filter((s) => s.slot !== null)
    .sort((a, b) => a.stopNumber - b.stopNumber);
  if (validStops.length === 0) return [];

  const segments: RouteSegment3D[] = [];
  let curX = DOOR_X;
  let curZ = PICK_DOOR_START_Z;

  const pushFloor = (nx: number, nz: number) => {
    if (Math.abs(nx - curX) < 0.01 && Math.abs(nz - curZ) < 0.01) return;
    segments.push({
      ax: curX,
      ay: PICK_ROUTE_Y,
      az: curZ,
      bx: nx,
      by: PICK_ROUTE_Y,
      bz: nz,
      isSpur: false,
    });
    curX = nx;
    curZ = nz;
  };

  // Step out from entrance onto the front walkway
  pushFloor(DOOR_X, PICK_WALKWAY_Z);

  const visitedSpurs = new Set<string>();
  for (const stop of validStops) {
    const slot = stop.slot!;
    const aisleX = getAisleForRack(slot.rackNumber).centerX;
    const stopZ = getColumnZ(slot.col);
    const sign = getRackFacing(slot.rackNumber) === 'right' ? 1 : -1;
    const faceX = getRackX(slot.rackNumber) + sign * (RACK_WIDTH / 2 + 0.14);
    const stopY = getLevelY(slot.level);

    if (Math.abs(curX - aisleX) > 0.01) {
      if (Math.abs(curZ - PICK_WALKWAY_Z) > 0.01) {
        pushFloor(curX, PICK_WALKWAY_Z);
      }
      pushFloor(aisleX, PICK_WALKWAY_Z);
    }
    if (Math.abs(curZ - stopZ) > 0.01) {
      pushFloor(aisleX, stopZ);
    }

    const spurKey = `${slot.rackNumber}-${slot.col}-${slot.level}`;
    if (!visitedSpurs.has(spurKey)) {
      visitedSpurs.add(spurKey);
      // Short spur from aisle center to the bin's open aisle-side face
      segments.push({
        ax: aisleX,
        ay: PICK_ROUTE_Y,
        az: stopZ,
        bx: faceX,
        by: PICK_ROUTE_Y,
        bz: stopZ,
        isSpur: true,
        rackNumber: slot.rackNumber,
      });
      if (stopY > PICK_ROUTE_Y + 0.05) {
        segments.push({
          ax: faceX,
          ay: PICK_ROUTE_Y,
          az: stopZ,
          bx: faceX,
          by: stopY,
          bz: stopZ,
          isSpur: true,
          rackNumber: slot.rackNumber,
        });
      }
    }
  }

  return segments;
}

function createPickBadgeSprite(
  text: string,
  height: number,
  bg: string
): { sprite: THREE.Sprite; texture: THREE.CanvasTexture; material: THREE.SpriteMaterial } {
  const canvas = document.createElement('canvas');
  canvas.height = 96;
  canvas.width = Math.max(96, text.length * 46 + 44);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 24);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 54px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    depthTest: false,
    transparent: true,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set((height * canvas.width) / canvas.height, height, 1);
  sprite.renderOrder = 25;
  return { sprite, texture, material };
}

function toneToHex(tone: BinLayerTone, pal: Palette): number {
  switch (tone) {
    case 'danger':
      return pal.danger;
    case 'warning':
      return pal.warning;
    case 'info':
      return pal.info;
    case 'success':
      return pal.success;
    case 'primary':
      return pal.primary;
    case 'neutral':
      return pal.neutralBin;
    case 'empty':
    default:
      return pal.emptyBin;
  }
}

function opnameStatusToHex(status: OpnameBinState['status'], pal: Palette): number {
  switch (status) {
    case 'variance':
      return pal.danger;
    case 'uncounted':
      return pal.info;
    case 'partial':
      return pal.warning;
    case 'completed':
      return pal.success;
    case 'none':
    default:
      return pal.emptyBin;
  }
}

function resolveBinColor(
  canonicalCode: string,
  skuCount: number,
  pal: Palette,
  props: Pick<
    RackMap3DProps,
    | 'selectedBinCode'
    | 'workflowMode'
    | 'layerMode'
    | 'binLayerStates'
    | 'opnameByBin'
    | 'pickStopsByBin'
    | 'focusedItemBinSet'
  >
): number {
  if (canonicalCode === props.selectedBinCode) {
    return pal.selectedBin;
  }
  if (props.workflowMode === 'pick') {
    const stops = props.pickStopsByBin.get(canonicalCode);
    if (stops && stops.length > 0) return pal.primary;
    return skuCount > 0 ? pal.neutralBin : pal.emptyBin;
  }
  if (props.workflowMode === 'opname') {
    const st = props.opnameByBin.get(canonicalCode);
    if (st && st.status !== 'none') return opnameStatusToHex(st.status, pal);
    return pal.emptyBin;
  }
  if (props.focusedItemBinSet.has(canonicalCode)) {
    return pal.focusedItem;
  }
  if (props.layerMode !== 'fill') {
    const state = props.binLayerStates.get(canonicalCode);
    if (state && state.tone !== 'empty') return toneToHex(state.tone, pal);
    return pal.emptyBin;
  }
  if (skuCount >= 15) return pal.fillHigh;
  if (skuCount >= 5) return pal.fillMid;
  if (skuCount > 0) return pal.fillLow;
  return pal.emptyBin;
}

interface CameraGoal {
  target: THREE.Vector3;
  position: THREE.Vector3;
}

interface SceneController {
  syncBins: (props: RackMap3DProps, dark: boolean) => void;
  focusOverview: () => void;
  focusRack: (rackNumber: number, side?: boolean) => void;
  setDark: (dark: boolean) => void;
}

export const RackMap3D: React.FC<RackMap3DProps> = (props) => {
  const {
    index,
    selectedRack,
    selectedBinCode,
    focusSeq,
    workflowMode,
    layerMode,
    binLayerStates,
    opnameByBin,
    pickStopsByBin,
    focusedItemBinSet,
    onSelectBin,
    onSelectRack,
    onFocusedRackChange,
    onFallbackTo2D,
  } = props;

  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<SceneController | null>(null);
  const propsRef = useRef<RackMap3DProps>(props);
  propsRef.current = props;
  const onSelectBinRef = useRef(onSelectBin);
  onSelectBinRef.current = onSelectBin;
  const onSelectRackRef = useRef(onSelectRack);
  onSelectRackRef.current = onSelectRack;
  const onFocusedRackChangeRef = useRef(onFocusedRackChange);
  onFocusedRackChangeRef.current = onFocusedRackChange;
  const onFallbackRef = useRef(onFallbackTo2D);
  onFallbackRef.current = onFallbackTo2D;

  const [focusedRack, setFocusedRack] = useState<number>(0);
  const focusedRackRef = useRef(0);
  focusedRackRef.current = focusedRack;
  useEffect(() => {
    onFocusedRackChangeRef.current?.(focusedRack);
  }, [focusedRack]);
  const [darkMode, setDarkMode] = useState<boolean>(() => isDarkModeActive());
  const darkModeRef = useRef(darkMode);
  darkModeRef.current = darkMode;
  const [gestureInfoOpen, setGestureInfoOpen] = useState(false);
  useEffect(() => {
    if (!gestureInfoOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGestureInfoOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [gestureInfoOpen]);
  const [isFinePointer, setIsFinePointer] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(pointer: fine)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(pointer: fine)');
    const onChange = (e: MediaQueryListEvent) => setIsFinePointer(e.matches);
    setIsFinePointer(mq.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);
  const lastFocusSeqRef = useRef<number>(focusSeq);
  const lastSelectedBinRef = useRef<string>(selectedBinCode);
  const skipNextAutoFocusRef = useRef<boolean>(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer;
    const isSoftwareGl = detectSoftwareGl();

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      onFallbackRef.current(
        'Perangkat ini tidak mendukung WebGL 3D. Peta dialihkan kembali ke tampilan 2D.'
      );
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.setAttribute('aria-label', 'Kanvas Peta Rak Gudang 3D StokCek');
    container.appendChild(canvas);

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      if (!disposed) {
        onFallbackRef.current(
          'Koneksi grafis 3D terputus (WebGL context lost). Peta dialihkan kembali ke tampilan 2D.'
        );
      }
    };
    canvas.addEventListener('webglcontextlost', handleContextLost, false);

    const scene = new THREE.Scene();
    const initialPal = darkModeRef.current ? DARK_PALETTE : LIGHT_PALETTE;
    scene.background = new THREE.Color(initialPal.bg);
    scene.fog = new THREE.Fog(initialPal.bg, 45, 115);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    camera.position.set(-14, 18, 28);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 5;
    controls.maxDistance = 80;
    controls.minPolarAngle = 0.25;
    controls.maxPolarAngle = Math.PI / 2;
    controls.touches = {
      ONE: null as unknown as THREE.TOUCH,
      TWO: null as unknown as THREE.TOUCH,
    };
    controls.target.set(0, 2.0, 0);
    // Allow native vertical page scrolling over the canvas on touch devices
    canvas.style.touchAction = 'pan-y';

    // Warm/cool 3-point lighting rig
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.0);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfff7ed, 0.95);
    keyLight.position.set(16, 28, 18);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -18;
      keyLight.shadow.camera.right = 18;
      keyLight.shadow.camera.top = 14;
      keyLight.shadow.camera.bottom = -14;
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 70;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.35);
    rimLight.position.set(-18, 12, -16);
    scene.add(rimLight);

    // Shared geometry & materials (low draw calls, easy full dispose)
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const uprightMat = new THREE.MeshStandardMaterial({
      color: initialPal.upright,
      metalness: 0.55,
      roughness: 0.42,
    });
    const beamMat = new THREE.MeshStandardMaterial({
      color: initialPal.beam,
      metalness: 0.22,
      roughness: 0.55,
    });
    const binMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.06,
      roughness: 0.68,
    });
    const hitboxMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      color: initialPal.floor,
      metalness: 0.05,
      roughness: 0.9,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      color: initialPal.wall,
      metalness: 0.05,
      roughness: 0.85,
    });
    const safetyLineMat = new THREE.MeshStandardMaterial({
      color: initialPal.safetyLine,
      metalness: 0.02,
      roughness: 0.75,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const doorMat = new THREE.MeshStandardMaterial({
      color: initialPal.doorPad,
      metalness: 0.05,
      roughness: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    // Floor, safety stripe, left wall, and entrance pad (sourced from warehouseLayout.ts)
    const floor = new THREE.Mesh(boxGeo, floorMat);
    floor.scale.set(30, 0.08, 15);
    floor.position.set(0.5, -0.04, 0.8);
    floor.receiveShadow = !isSoftwareGl;
    scene.add(floor);

    const safetyLine = new THREE.Mesh(boxGeo, safetyLineMat);
    safetyLine.scale.set(27, 0.02, 0.18);
    safetyLine.position.set(0.5, 0.01, 4.65);
    scene.add(safetyLine);

    const wall = new THREE.Mesh(boxGeo, wallMat);
    wall.scale.set(0.24, 6.0, 9.2);
    wall.position.set(LEFT_WALL_X, 3.0, 0);
    wall.receiveShadow = !isSoftwareGl;
    scene.add(wall);

    const doorPad = new THREE.Mesh(boxGeo, doorMat);
    doorPad.scale.set(2.4, 0.03, 1.8);
    doorPad.position.set(DOOR_X, 0.015, 5.85);
    scene.add(doorPad);

    const disposableSprites: Array<{
      texture: THREE.CanvasTexture;
      material: THREE.SpriteMaterial;
      sprite: THREE.Sprite;
    }> = [];
    const doorLabel = createLabelSprite('PINTU', 2.4, '#15803d');
    doorLabel.sprite.position.set(DOOR_X, 0.9, 6.6);
    scene.add(doorLabel.sprite);
    disposableSprites.push(doorLabel);

    // Rack groups with InstancedMesh for uprights (12), beams (10), visible bins (20), and full-cell hitboxes (20)
    const rackGroups: THREE.Group[] = [];
    const binMeshes: THREE.InstancedMesh[] = [];
    const hitboxMeshes: THREE.InstancedMesh[] = [];
    const overviewRackLabels: THREE.Sprite[] = [];
    const focusedRackLabels: THREE.Sprite[] = [];
    const halfW = RACK_WIDTH / 2;

    for (const r of RACK_NUMBERS) {
      const rx = getRackX(r);
      const group = new THREE.Group();
      group.userData.rackNumber = r;
      scene.add(group);
      rackGroups.push(group);

      // 12 upright posts per rack
      const uprights = new THREE.InstancedMesh(boxGeo, uprightMat, 12);
      let uIdx = 0;
      for (const dx of [-halfW, halfW]) {
        for (let c = 0; c <= RACK_COLS; c++) {
          const z = (RACK_COLS / 2) * COL_SPACING - c * COL_SPACING;
          _tmpObj.position.set(rx + dx, RACK_HEIGHT / 2, z);
          _tmpObj.scale.set(0.09, RACK_HEIGHT, 0.09);
          _tmpObj.updateMatrix();
          uprights.setMatrixAt(uIdx++, _tmpObj.matrix);
        }
      }
      uprights.instanceMatrix.needsUpdate = true;
      uprights.computeBoundingSphere();
      uprights.castShadow = !isSoftwareGl;
      uprights.receiveShadow = !isSoftwareGl;
      group.add(uprights);

      // 10 horizontal shelf beams per rack (5 levels x 2 sides)
      const beams = new THREE.InstancedMesh(boxGeo, beamMat, 10);
      let bIdx = 0;
      for (const dx of [-halfW, halfW]) {
        for (let lv = 0; lv <= RACK_LEVELS; lv++) {
          _tmpObj.position.set(rx + dx, 0.05 + lv * LEVEL_HEIGHT, 0);
          _tmpObj.scale.set(0.1, 0.1, RACK_DEPTH);
          _tmpObj.updateMatrix();
          beams.setMatrixAt(bIdx++, _tmpObj.matrix);
        }
      }
      beams.instanceMatrix.needsUpdate = true;
      beams.computeBoundingSphere();
      group.add(beams);

      // Rack title sprite (focused single-rack mode)
      const rackLabel = createLabelSprite(`Rak ${r}`, 1.45, '#0f4c81');
      rackLabel.sprite.position.set(rx, RACK_HEIGHT + 0.75, 0);
      group.add(rackLabel.sprite);
      focusedRackLabels.push(rackLabel.sprite);
      disposableSprites.push(rackLabel);

      // Large non-overlapping numeric rack badge (overview "Semua rak" mode only)
      // Placed behind back edge (z=-4.8) and staggered vertically (odd 5.8 / even 8.6)
      // so neither paired rack labels nor any of the 180 pick-list badges overlap.
      const isEven = r % 2 === 0;
      const overviewLabel = createOverviewRackBadge(r, 2.0, '#0f4c81');
      overviewLabel.sprite.position.set(rx, isEven ? 8.6 : 5.8, -4.8);
      group.add(overviewLabel.sprite);
      overviewRackLabels.push(overviewLabel.sprite);
      disposableSprites.push(overviewLabel);

      // 20 instanced visual stock bins per rack
      const binMesh = new THREE.InstancedMesh(boxGeo, binMat, BINS_PER_RACK);
      binMesh.userData.rackNumber = r;
      binMesh.receiveShadow = !isSoftwareGl;
      group.add(binMesh);
      binMeshes.push(binMesh);

      // 20 invisible full-cell raycast hitboxes per rack (covers empty & occupied bins identically)
      const hitboxMesh = new THREE.InstancedMesh(boxGeo, hitboxMat, BINS_PER_RACK);
      hitboxMesh.userData.rackNumber = r;
      let hIdx = 0;
      for (let col = 1; col <= RACK_COLS; col++) {
        for (let level = 1; level <= RACK_LEVELS; level++) {
          _tmpObj.position.set(rx, getLevelY(level), getColumnZ(col));
          _tmpObj.scale.set(RACK_WIDTH, LEVEL_HEIGHT - 0.02, COL_SPACING - 0.02);
          _tmpObj.updateMatrix();
          hitboxMesh.setMatrixAt(hIdx++, _tmpObj.matrix);
        }
      }
      hitboxMesh.instanceMatrix.needsUpdate = true;
      hitboxMesh.computeBoundingSphere();
      group.add(hitboxMesh);
      hitboxMeshes.push(hitboxMesh);
    }

    // Dynamic A..T sprites for the currently focused rack
    let letterSprites: Array<{
      texture: THREE.CanvasTexture;
      material: THREE.SpriteMaterial;
      sprite: THREE.Sprite;
    }> = [];

    const clearLetterSprites = () => {
      for (const s of letterSprites) {
        scene.remove(s.sprite);
        s.texture.dispose();
        s.material.dispose();
      }
      letterSprites = [];
    };

    const rebuildLetterSprites = (rackNum: number) => {
      clearLetterSprites();
      if (!rackNum) return;
      const rx = getRackX(rackNum);
      const sign = getRackFacing(rackNum) === 'right' ? 1 : -1;
      const faceX = rx + sign * (RACK_WIDTH / 2 + 0.08);
      for (let col = 1; col <= RACK_COLS; col++) {
        for (let level = 1; level <= RACK_LEVELS; level++) {
          const letter = getBinLetterForSlot(col, level);
          const item = createLabelSprite(letter, 0.68, '#0f172a', true);
          item.sprite.position.set(faceX, getLevelY(level), getColumnZ(col));
          scene.add(item.sprite);
          letterSprites.push(item);
        }
      }
    };

    // Pick-list route line (orthogonal aisle-safe bars) & numbered stop badges
    const pickRouteMat = new THREE.MeshBasicMaterial({ color: 0x15803d });
    const pickRouteGroup = new THREE.Group();
    scene.add(pickRouteGroup);
    let pickRouteMesh: THREE.InstancedMesh | null = null;
    let pickBadgeSprites: Array<{
      rackNumber: number;
      faceX: number;
      sign: number;
      stopY: number;
      stopZ: number;
      texture: THREE.CanvasTexture;
      material: THREE.SpriteMaterial;
      sprite: THREE.Sprite;
      aspect: number;
    }> = [];

    const clearPickRoute = () => {
      if (pickRouteMesh) {
        pickRouteGroup.remove(pickRouteMesh);
        pickRouteMesh.dispose();
        pickRouteMesh = null;
      }
      for (const b of pickBadgeSprites) {
        scene.remove(b.sprite);
        b.texture.dispose();
        b.material.dispose();
      }
      pickBadgeSprites = [];
    };

    const layoutPickBadgesForRack = (activeRack: number) => {
      const showAll = activeRack === 0;
      for (const b of pickBadgeSprites) {
        b.sprite.visible = showAll || b.rackNumber === activeRack;
        const h = showAll ? 0.92 : 0.56;
        b.sprite.scale.set(h * b.aspect, h, 1);
        b.sprite.position.set(
          b.faceX + b.sign * (showAll ? 0.22 : 0.1),
          showAll ? b.stopY + 0.12 : b.stopY + 0.34,
          b.stopZ
        );
      }
    };

    const rebuildPickRoute = (curProps: RackMap3DProps, dark: boolean) => {
      clearPickRoute();
      if (curProps.workflowMode !== 'pick') return;

      const stops = curProps.pickStops ?? [];
      const segments = buildPickRouteSegments(stops);
      pickRouteMat.color.setHex(dark ? 0x4ade80 : 0x15803d);

      if (segments.length > 0) {
        const mesh = new THREE.InstancedMesh(boxGeo, pickRouteMat, segments.length);
        const thickness = 0.16;
        for (let i = 0; i < segments.length; i++) {
          const s = segments[i];
          const dx = s.bx - s.ax;
          const dy = s.by - s.ay;
          const dz = s.bz - s.az;
          const t = s.isSpur ? 0.1 : thickness;
          _tmpObj.position.set((s.ax + s.bx) / 2, (s.ay + s.by) / 2, (s.az + s.bz) / 2);
          _tmpObj.scale.set(
            Math.max(t, Math.abs(dx) + t * 0.5),
            Math.max(t, Math.abs(dy) + t * 0.5),
            Math.max(t, Math.abs(dz) + t * 0.5)
          );
          _tmpObj.updateMatrix();
          mesh.setMatrixAt(i, _tmpObj.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        pickRouteGroup.add(mesh);
        pickRouteMesh = mesh;
      }

      // One merged badge per bin (e.g. "1,2") using pickStopsByBin
      const badgeBg = dark ? '#166534' : '#15803d';
      const seen = new Set<string>();
      for (const stop of stops) {
        if (!stop.slot) continue;
        if (seen.has(stop.canonicalCode)) continue;
        seen.add(stop.canonicalCode);
        const nums = curProps.pickStopsByBin.get(stop.canonicalCode);
        if (!nums || nums.length === 0) continue;
        const { rackNumber, col, level } = stop.slot;
        const sign = getRackFacing(rackNumber) === 'right' ? 1 : -1;
        const faceX = getRackX(rackNumber) + sign * (RACK_WIDTH / 2 + 0.14);
        const stopY = getLevelY(level);
        const stopZ = getColumnZ(col);
        const badge = createPickBadgeSprite(nums.join(','), 0.92, badgeBg);
        const aspect = badge.sprite.scale.x / badge.sprite.scale.y;
        scene.add(badge.sprite);
        pickBadgeSprites.push({
          rackNumber,
          faceX,
          sign,
          stopY,
          stopZ,
          aspect,
          ...badge,
        });
      }
      layoutPickBadgesForRack(focusedRackRef.current);
    };

    // On-demand render scheduler with software-WebGL pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTickMs = performance.now();
    let cameraGoal: CameraGoal | null = null;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext | WebGLRenderingContext;
      if ('fenceSync' in gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const updateVisibilityForCamera = () => {
      const activeRack = focusedRackRef.current;
      for (const group of rackGroups) {
        const r = group.userData.rackNumber as number;
        group.visible = !activeRack || r === activeRack;
      }
      for (const label of overviewRackLabels) {
        label.visible = !activeRack;
      }
      for (const label of focusedRackLabels) {
        label.visible = activeRack > 0;
      }
      wall.visible = !activeRack;
      doorPad.visible = !activeRack;
      doorLabel.sprite.visible = !activeRack;
      safetyLine.visible = !activeRack;
      pickRouteGroup.visible = propsRef.current.workflowMode === 'pick';
      layoutPickBadgesForRack(activeRack);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTickMs) / 1000));
        lastTickMs = now;

        let needsAnother = false;
        if (cameraGoal) {
          if (prefersReducedMotion()) {
            camera.position.copy(cameraGoal.position);
            controls.target.copy(cameraGoal.target);
            cameraGoal = null;
          } else {
            const lambda = 9;
            camera.position.x = THREE.MathUtils.damp(
              camera.position.x,
              cameraGoal.position.x,
              lambda,
              dt
            );
            camera.position.y = THREE.MathUtils.damp(
              camera.position.y,
              cameraGoal.position.y,
              lambda,
              dt
            );
            camera.position.z = THREE.MathUtils.damp(
              camera.position.z,
              cameraGoal.position.z,
              lambda,
              dt
            );
            controls.target.x = THREE.MathUtils.damp(
              controls.target.x,
              cameraGoal.target.x,
              lambda,
              dt
            );
            controls.target.y = THREE.MathUtils.damp(
              controls.target.y,
              cameraGoal.target.y,
              lambda,
              dt
            );
            controls.target.z = THREE.MathUtils.damp(
              controls.target.z,
              cameraGoal.target.z,
              lambda,
              dt
            );
            const dist =
              camera.position.distanceTo(cameraGoal.position) +
              controls.target.distanceTo(cameraGoal.target);
            if (dist < 0.05) {
              camera.position.copy(cameraGoal.position);
              controls.target.copy(cameraGoal.target);
              cameraGoal = null;
            } else {
              needsAnother = true;
            }
          }
        }

        const prevPosX = camera.position.x;
        const prevPosY = camera.position.y;
        const prevPosZ = camera.position.z;
        controls.update();
        if (
          controls.enableDamping &&
          Math.abs(camera.position.x - prevPosX) +
            Math.abs(camera.position.y - prevPosY) +
            Math.abs(camera.position.z - prevPosZ) >
            0.002
        ) {
          needsAnother = true;
        }

        updateVisibilityForCamera();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (disposed) return;
          if (renderDirty || needsAnother) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const fitOverviewDistance = (
      aspect: number,
      target: THREE.Vector3,
      theta: number,
      phi: number
    ): number => {
      // Exact world bounds covering left wall, all 9 racks, overview badges (1..9 at z=-4.8 y=5.8/8.6), and entrance pad
      const minX = LEFT_WALL_X - 0.15;
      const maxX = getRackX(9) + 1.05;
      const minY = 0;
      const maxY = 8.6 + 1.0;
      const minZ = -4.9;
      const maxZ = 6.75;
      const corners = [
        new THREE.Vector3(minX, minY, minZ),
        new THREE.Vector3(maxX, minY, minZ),
        new THREE.Vector3(minX, maxY, minZ),
        new THREE.Vector3(maxX, maxY, minZ),
        new THREE.Vector3(minX, minY, maxZ),
        new THREE.Vector3(maxX, minY, maxZ),
        new THREE.Vector3(minX, maxY, maxZ),
        new THREE.Vector3(maxX, maxY, maxZ),
      ];
      const sinPhi = Math.sin(phi);
      const dirX = sinPhi * Math.sin(theta);
      const dirY = Math.cos(phi);
      const dirZ = sinPhi * Math.cos(theta);

      const probeCam = new THREE.PerspectiveCamera(
        camera.fov,
        Math.max(aspect || 1, 0.35),
        camera.near,
        240
      );
      const proj = new THREE.Vector3();

      const fitsAt = (d: number): boolean => {
        probeCam.position.set(target.x + d * dirX, target.y + d * dirY, target.z + d * dirZ);
        probeCam.lookAt(target);
        probeCam.updateMatrixWorld();
        probeCam.updateProjectionMatrix();
        for (const c of corners) {
          proj.copy(c).project(probeCam);
          if (proj.z < -1 || proj.z > 1) return false;
          // Leave clean margin horizontally and clear top info pill / bottom dock
          if (Math.abs(proj.x) > 0.9 || proj.y < -0.74 || proj.y > 0.8) {
            return false;
          }
        }
        return true;
      };

      let lo = 12;
      let hi = 95;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) * 0.5;
        if (fitsAt(mid)) hi = mid;
        else lo = mid;
      }
      return hi;
    };

    const fitRackDistance = (aspect: number): number => {
      const vTan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      const hTan = vTan * Math.max(aspect || 1, 0.35);
      const rackHalfW = RACK_DEPTH / 2; // 5 columns across Z
      const rackHalfH = RACK_HEIGHT / 2; // 4 levels across Y
      const distForWidth = (rackHalfW * 1.14) / hTan;
      const distForHeight = (rackHalfH * 1.48) / vTan;
      return Math.max(distForWidth, distForHeight) + RACK_WIDTH / 2;
    };

    const setCameraGoal = (target: THREE.Vector3, position: THREE.Vector3) => {
      if (prefersReducedMotion()) {
        controls.target.copy(target);
        camera.position.copy(position);
        cameraGoal = null;
      } else {
        cameraGoal = { target: target.clone(), position: position.clone() };
      }
      updateVisibilityForCamera();
      requestRender();
    };

    const focusOverview = () => {
      focusedRackRef.current = 0;
      clearLetterSprites();
      const theta = -0.42;
      const phi = 0.92;
      _tmpTarget.set(-0.1, 2.35, 0.45);
      const dist = fitOverviewDistance(camera.aspect, _tmpTarget, theta, phi);
      if (dist > controls.maxDistance) {
        controls.maxDistance = Math.ceil(dist * 1.25);
      }
      _tmpPos.set(
        _tmpTarget.x + dist * Math.sin(phi) * Math.sin(theta),
        _tmpTarget.y + dist * Math.cos(phi),
        _tmpTarget.z + dist * Math.sin(phi) * Math.cos(theta)
      );
      setCameraGoal(_tmpTarget, _tmpPos);
    };

    const focusRack = (rackNum: number, side = true) => {
      focusedRackRef.current = rackNum;
      rebuildLetterSprites(rackNum);
      const rx = getRackX(rackNum);
      const sign = getRackFacing(rackNum) === 'right' ? 1 : -1;
      const targetY = RACK_HEIGHT / 2;
      const dist = fitRackDistance(camera.aspect);

      _tmpTarget.set(rx, targetY, 0);
      if (side) {
        // Strictly perpendicular to the rack face from its own aisle
        _tmpPos.set(rx + sign * dist, targetY, 0);
      } else {
        const theta = sign * 1.25;
        const phi = 1.42;
        _tmpPos.set(
          rx + dist * Math.sin(phi) * Math.sin(theta),
          targetY + dist * Math.cos(phi),
          dist * Math.sin(phi) * Math.cos(theta)
        );
      }
      setCameraGoal(_tmpTarget, _tmpPos);
    };

    const syncBins = (curProps: RackMap3DProps, dark: boolean) => {
      const pal = dark ? DARK_PALETTE : LIGHT_PALETTE;
      for (let rIdx = 0; rIdx < RACK_NUMBERS.length; rIdx++) {
        const r = RACK_NUMBERS[rIdx];
        const rx = getRackX(r);
        const slotMap = curProps.index.racks.get(r);
        const mesh = binMeshes[rIdx];
        let i = 0;
        for (let col = 1; col <= RACK_COLS; col++) {
          for (let level = 1; level <= RACK_LEVELS; level++) {
            const letter = getBinLetterForSlot(col, level);
            const canonicalCode = `${r}${letter}`;
            const skuCount = slotMap?.get(canonicalCode)?.totalSku ?? 0;
            const isSelected = canonicalCode === curProps.selectedBinCode;
            const h =
              skuCount > 0
                ? Math.min(1.08, 0.36 + skuCount / 36)
                : isSelected
                  ? 0.24
                  : 0.08;
            _tmpObj.position.set(
              rx,
              0.1 + (level - 1) * LEVEL_HEIGHT + h / 2,
              getColumnZ(col)
            );
            _tmpObj.scale.set(
              isSelected ? 1.16 : 1.08,
              h,
              isSelected ? 1.38 : 1.3
            );
            _tmpObj.updateMatrix();
            mesh.setMatrixAt(i, _tmpObj.matrix);
            const colorHex = resolveBinColor(canonicalCode, skuCount, pal, curProps);
            mesh.setColorAt(i, _tmpColor.setHex(colorHex));
            i++;
          }
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
      rebuildPickRoute(curProps, dark);
      requestRender();
    };

    const setDark = (dark: boolean) => {
      const pal = dark ? DARK_PALETTE : LIGHT_PALETTE;
      (scene.background as THREE.Color).setHex(pal.bg);
      if (scene.fog instanceof THREE.Fog) scene.fog.color.setHex(pal.bg);
      uprightMat.color.setHex(pal.upright);
      beamMat.color.setHex(pal.beam);
      floorMat.color.setHex(pal.floor);
      wallMat.color.setHex(pal.wall);
      safetyLineMat.color.setHex(pal.safetyLine);
      doorMat.color.setHex(pal.doorPad);
      syncBins(propsRef.current, dark);
    };

    controllerRef.current = { syncBins, focusOverview, focusRack, setDark };

    // Cancel automatic camera glides when user drags/zooms manually
    controls.addEventListener('start', () => {
      cameraGoal = null;
    });
    controls.addEventListener('change', requestRender);

    // Raycast tap/click on invisible full-cell hitboxes + mobile touch gesture controller
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const activePointers = new Map<number, [number, number]>();
    const spherical = new THREE.Spherical();
    const offset = new THREE.Vector3();
    let pointerMoved = 0;

    // Touch gesture state: vertical swipe scrolls page, horizontal swipe rotates azimuth, 2-finger pinch zooms
    let touchAxis: 'none' | 'scroll' | 'rotate' | 'pinch' = 'none';
    let touchStartX = 0;
    let touchStartY = 0;
    let touchLastX = 0;
    let lastPinchDist = 0;

    const getTouchDistance = (t1: Touch, t2: Touch): number =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchAxis = 'none';
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        touchLastX = touchStartX;
        lastPinchDist = 0;
      } else if (e.touches.length === 2) {
        touchAxis = 'pinch';
        lastPinchDist = getTouchDistance(e.touches[0], e.touches[1]);
        cameraGoal = null;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        cameraGoal = null;
        touchAxis = 'pinch';
        const dist = getTouchDistance(e.touches[0], e.touches[1]);
        if (lastPinchDist > 0 && dist > 0) {
          const ratio = lastPinchDist / dist;
          offset.copy(camera.position).sub(controls.target);
          spherical.setFromVector3(offset);
          spherical.radius = THREE.MathUtils.clamp(
            spherical.radius * ratio,
            controls.minDistance,
            controls.maxDistance
          );
          offset.setFromSpherical(spherical);
          camera.position.copy(controls.target).add(offset);
          controls.update();
          requestRender();
        }
        lastPinchDist = dist;
        return;
      }

      if (e.touches.length !== 1) return;
      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;

      if (touchAxis === 'none') {
        const dx = Math.abs(x - touchStartX);
        const dy = Math.abs(y - touchStartY);
        if (Math.hypot(dx, dy) > 6) {
          touchAxis = dy > dx ? 'scroll' : 'rotate';
          touchLastX = x;
        } else {
          return;
        }
      }

      if (touchAxis === 'scroll') {
        // Leave event unprevented so browser natively scrolls the page
        return;
      }

      if (touchAxis === 'rotate') {
        e.preventDefault();
        cameraGoal = null;
        const deltaX = x - touchLastX;
        touchLastX = x;
        const rotateSpeed = (2 * Math.PI) / Math.max(canvas.clientWidth || 360, 240);
        offset.copy(camera.position).sub(controls.target);
        spherical.setFromVector3(offset);
        spherical.theta -= deltaX * rotateSpeed * 0.7;
        offset.setFromSpherical(spherical);
        camera.position.copy(controls.target).add(offset);
        controls.update();
        requestRender();
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchAxis = 'none';
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        touchLastX = touchStartX;
        lastPinchDist = 0;
      } else if (e.touches.length === 0) {
        touchAxis = 'none';
        lastPinchDist = 0;
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      // Prevent OrbitControls from capturing touch pointers so vertical scroll & touch gestures work natively
      if (e.pointerType === 'touch') {
        e.stopPropagation();
      }
      if (activePointers.size === 0) pointerMoved = 0;
      activePointers.set(e.pointerId, [e.clientX, e.clientY]);
    };
    const handlePointerMove = (e: PointerEvent) => {
      const prev = activePointers.get(e.pointerId);
      if (!prev) return;
      pointerMoved += Math.abs(e.clientX - prev[0]) + Math.abs(e.clientY - prev[1]);
      activePointers.set(e.pointerId, [e.clientX, e.clientY]);
    };
    const handlePointerUp = (e: PointerEvent) => {
      activePointers.delete(e.pointerId);
      if (pointerMoved > 10 || activePointers.size > 0) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const activeRack = focusedRackRef.current;
      const rayTargets =
        activeRack > 0 && hitboxMeshes[activeRack - 1]
          ? [hitboxMeshes[activeRack - 1]]
          : hitboxMeshes;
      const hits = raycaster.intersectObjects(rayTargets, false);
      if (hits.length === 0) return;
      const hit = hits[0];
      if (hit.instanceId === undefined) return;
      const rackNum = hit.object.userData.rackNumber as number;
      const col = Math.floor(hit.instanceId / RACK_LEVELS) + 1;
      const level = (hit.instanceId % RACK_LEVELS) + 1;
      const letter = getBinLetterForSlot(col, level);
      const code = `${rackNum}${letter}`;
      skipNextAutoFocusRef.current = true;
      setFocusedRack(rackNum);
      if (activeRack !== rackNum) {
        focusRack(rackNum, true);
      }
      onSelectRackRef.current(rackNum);
      onSelectBinRef.current(code);
    };
    const handlePointerCancel = (e: PointerEvent) => {
      activePointers.delete(e.pointerId);
    };

    canvas.addEventListener('pointerdown', handlePointerDown, true);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerCancel);
    canvas.addEventListener('touchstart', handleTouchStart, { passive: true });
    canvas.addEventListener('touchmove', handleTouchMove, { passive: false });
    canvas.addEventListener('touchend', handleTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    // ResizeObserver for crisp sizing & re-fitting focused rack on mobile rotation / resize
    let initialized = false;
    let lastContainerWidth = 0;
    let lastContainerHeight = 0;
    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (!initialized) {
        initialized = true;
        lastContainerWidth = w;
        lastContainerHeight = h;
        // On initial mount, if a specific bin was already selected via ?loc= or search, focus it; else overview
        if (propsRef.current.autoFocusOnMount && propsRef.current.selectedBinCode) {
          setFocusedRack(propsRef.current.selectedRack);
          focusRack(propsRef.current.selectedRack, true);
        } else {
          focusOverview();
        }
      } else if (
        Math.abs(w - lastContainerWidth) > 8 ||
        Math.abs(h - lastContainerHeight) > 8
      ) {
        lastContainerWidth = w;
        lastContainerHeight = h;
        if (focusedRackRef.current > 0) {
          focusRack(focusedRackRef.current, true);
        } else {
          focusOverview();
        }
      } else {
        lastContainerWidth = w;
        lastContainerHeight = h;
      }
      requestRender();
    });
    resizeObserver.observe(container);

    // Sync Light/Dark theme changes live
    const themeObserver = new MutationObserver(() => {
      const nextDark = isDarkModeActive();
      if (nextDark !== darkModeRef.current) {
        darkModeRef.current = nextDark;
        setDarkMode(nextDark);
        setDark(nextDark);
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });

    // Initial bin population & shader pre-warm
    syncBins(propsRef.current, darkModeRef.current);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    return () => {
      disposed = true;
      controllerRef.current = null;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      themeObserver.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('pointerdown', handlePointerDown, true);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerCancel);
      canvas.removeEventListener('touchstart', handleTouchStart);
      canvas.removeEventListener('touchmove', handleTouchMove);
      canvas.removeEventListener('touchend', handleTouchEnd);
      canvas.removeEventListener('touchcancel', handleTouchEnd);
      clearLetterSprites();
      clearPickRoute();
      for (const s of disposableSprites) {
        s.texture.dispose();
        s.material.dispose();
      }
      for (const group of rackGroups) {
        group.traverse((child) => {
          if (child instanceof THREE.InstancedMesh) {
            child.dispose();
          }
        });
      }
      boxGeo.dispose();
      uprightMat.dispose();
      beamMat.dispose();
      binMat.dispose();
      hitboxMat.dispose();
      pickRouteMat.dispose();
      floorMat.dispose();
      wallMat.dispose();
      safetyLineMat.dispose();
      doorMat.dispose();
      envTarget.dispose();
      controls.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  // Re-color & re-scale instanced bins when data, selection, layer, or workflow changes
  useEffect(() => {
    controllerRef.current?.syncBins(propsRef.current, darkMode);
  }, [
    index,
    selectedBinCode,
    workflowMode,
    layerMode,
    binLayerStates,
    opnameByBin,
    pickStopsByBin,
    props.pickStops,
    focusedItemBinSet,
    darkMode,
  ]);

  // Smoothly move camera when search, scan, ?loc=, or external selection triggers focusSeq or changes selectedBinCode
  useEffect(() => {
    const seqChanged = focusSeq !== lastFocusSeqRef.current;
    const binChanged = selectedBinCode !== lastSelectedBinRef.current;
    lastFocusSeqRef.current = focusSeq;
    lastSelectedBinRef.current = selectedBinCode;
    if (!seqChanged && !binChanged) return;
    if (skipNextAutoFocusRef.current) {
      skipNextAutoFocusRef.current = false;
      return;
    }
    if (!controllerRef.current) return;
    setFocusedRack(selectedRack);
    controllerRef.current.focusRack(selectedRack, true);
  }, [focusSeq, selectedRack, selectedBinCode]);

  const activeAisle = getAisleForRack(focusedRack || selectedRack);
  const activeFacing = getRackFacingLabel(focusedRack || selectedRack);
  const modeSummary =
    workflowMode === 'opname'
      ? 'Opname'
      : workflowMode === 'pick'
        ? 'Daftar Ambil'
        : RACK_MAP_LAYER_LABELS[layerMode];

  const gestureHintText = isFinePointer
    ? `Seret putar, gulir roda zoom, klik kanan geser · ${modeSummary}`
    : `Geser kiri/kanan putar, atas/bawah gulir, 2 jari zoom · ${modeSummary}`;

  return (
    <div
      data-testid="rack-map-3d-container"
      className="flex flex-col gap-2 lg:block lg:relative w-full select-none"
    >
      {/* Dedicated isolated WebGL canvas box */}
      <div className="relative w-full h-[360px] sm:h-[460px] lg:h-[540px] rounded-xl overflow-hidden border border-[var(--color-border-strong)]/70 bg-[var(--color-bg-subtle)]">
        <div
          ref={mountRef}
          className="w-full h-full touch-pan-y cursor-grab active:cursor-grabbing"
        />

        {/* Top overlay: static status pill (left) + mobile toggleable gesture info icon (right) */}
        <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex items-start justify-between gap-2">
          <div
            aria-live="polite"
            className="rounded-lg border border-[var(--color-border-strong)]/80 bg-[var(--color-bg-surface)]/95 px-2.5 py-1.5 text-[11px] shadow-xs max-w-[230px] lg:max-w-[260px]"
          >
            <p className="font-semibold text-[var(--color-text-primary)] leading-tight">
              {focusedRack
                ? `Rak ${focusedRack} · ${activeFacing}`
                : 'Tampilan 3D: Semua Rak'}
            </p>
            <p className="hidden lg:block text-[10px] text-[var(--color-text-muted)] leading-tight mt-0.5">
              {focusedRack
                ? `Dilihat dari ${activeAisle.label} · Lapisan: ${modeSummary}`
                : gestureHintText}
            </p>
          </div>

          <div className="lg:hidden relative pointer-events-auto shrink-0">
            <button
              type="button"
              data-testid="rack-3d-gesture-info-btn"
              aria-expanded={gestureInfoOpen}
              aria-label={gestureInfoOpen ? 'Tutup petunjuk kontrol 3D' : 'Buka petunjuk kontrol 3D'}
              onClick={() => setGestureInfoOpen((open) => !open)}
              className={`flex h-9 w-9 items-center justify-center rounded-lg border shadow-xs transition-colors ${
                gestureInfoOpen
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                  : 'border-[var(--color-border-strong)]/80 bg-[var(--color-bg-surface)]/95 text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
              }`}
            >
              {gestureInfoOpen ? (
                <X className="h-4 w-4" strokeWidth={2} />
              ) : (
                <Info className="h-4 w-4" strokeWidth={2} />
              )}
            </button>
            {gestureInfoOpen && (
              <div
                role="dialog"
                aria-label="Petunjuk gestur peta 3D"
                data-testid="rack-3d-gesture-info-popover"
                className="absolute right-0 top-full mt-1.5 w-60 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] p-2.5 text-[11px] text-[var(--color-text-secondary)] shadow-lg"
              >
                <p className="font-semibold text-[var(--color-text-primary)] mb-1">
                  Kontrol Tampilan 3D
                </p>
                <p className="leading-relaxed">
                  {focusedRack
                    ? `Dilihat dari ${activeAisle.label} · Lapisan: ${modeSummary}. ${gestureHintText}.`
                    : gestureHintText}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Rack selector dock: below canvas as a single scrollable row on mobile (<lg), floating overlay on desktop (lg+) */}
      <div className="lg:absolute lg:bottom-2.5 lg:left-2.5 lg:right-2.5 flex flex-col gap-1.5">
        <div
          data-testid="rack-3d-dock"
          className="flex flex-nowrap overflow-x-auto lg:overflow-visible lg:flex-wrap items-center gap-1.5 rounded-xl border border-[var(--color-border-strong)]/80 bg-[var(--color-bg-surface)]/95 p-1.5 shadow-sm"
        >
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="rack-3d-overview-btn"
              aria-pressed={focusedRack === 0}
              onClick={() => {
                setFocusedRack(0);
                controllerRef.current?.focusOverview();
              }}
              className={`min-h-[40px] lg:min-h-[34px] shrink-0 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                focusedRack === 0
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                  : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
              }`}
            >
              Semua rak
            </button>
            <button
              type="button"
              data-testid="rack-3d-side-btn"
              onClick={() => {
                const targetRack = focusedRack || selectedRack;
                setFocusedRack(targetRack);
                controllerRef.current?.focusRack(targetRack, true);
              }}
              className="min-h-[40px] lg:min-h-[34px] shrink-0 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
            >
              Sisi rak
            </button>
          </div>
          <div className="h-5 w-px bg-[var(--color-border-default)] shrink-0 mx-0.5 lg:hidden xl:block" />
          <div className="flex flex-nowrap lg:flex-wrap items-center gap-1 sm:gap-1.5 shrink-0">
            {RACK_NUMBERS.map((num) => (
              <button
                key={num}
                type="button"
                data-testid={`rack-3d-btn-${num}`}
                aria-label={`Fokus Rak ${num}`}
                aria-pressed={focusedRack === num}
                onClick={() => {
                  setFocusedRack(num);
                  onSelectRack(num);
                  controllerRef.current?.focusRack(num, true);
                }}
                className={`min-h-[40px] min-w-[36px] lg:min-h-[34px] lg:min-w-[34px] shrink-0 rounded-lg border font-mono text-xs font-bold transition-colors ${
                  focusedRack === num
                    ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                    : 'border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]'
                }`}
              >
                {num}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default RackMap3D;
