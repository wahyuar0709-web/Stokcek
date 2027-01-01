import React, { useEffect, useRef, useState } from 'react';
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
import type { OpnameBinState } from '../../domain/rackMapPhase3';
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
  focusedItemBinSet: Set<string>;
  onSelectBin: (canonicalCode: string) => void;
  onSelectRack: (rackNumber: number) => void;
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
  focusRack: (rackNumber: number, side?: boolean, binCode?: string | null) => void;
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
  const onFallbackRef = useRef(onFallbackTo2D);
  onFallbackRef.current = onFallbackTo2D;

  const [focusedRack, setFocusedRack] = useState<number>(0);
  const focusedRackRef = useRef(0);
  focusedRackRef.current = focusedRack;
  const [darkMode, setDarkMode] = useState<boolean>(() => isDarkModeActive());
  const darkModeRef = useRef(darkMode);
  darkModeRef.current = darkMode;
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
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.target.set(0, 2.0, 0);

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

    // Rack groups with InstancedMesh for uprights (12), beams (10), and bins (20)
    const rackGroups: THREE.Group[] = [];
    const binMeshes: THREE.InstancedMesh[] = [];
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

      // Rack title sprite
      const rackLabel = createLabelSprite(`Rak ${r}`, 1.45, '#0f4c81');
      rackLabel.sprite.position.set(rx, RACK_HEIGHT + 0.75, 3.85);
      group.add(rackLabel.sprite);
      disposableSprites.push(rackLabel);

      // 20 instanced bins per rack
      const binMesh = new THREE.InstancedMesh(boxGeo, binMat, BINS_PER_RACK);
      binMesh.userData.rackNumber = r;
      binMesh.receiveShadow = !isSoftwareGl;
      group.add(binMesh);
      binMeshes.push(binMesh);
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
      for (let col = 1; col <= RACK_COLS; col++) {
        for (let level = 1; level <= RACK_LEVELS; level++) {
          const letter = getBinLetterForSlot(col, level);
          const item = createLabelSprite(letter, 0.68, '#0f172a', true);
          item.sprite.position.set(rx, 0.34 + (level - 1) * LEVEL_HEIGHT, getColumnZ(col));
          scene.add(item.sprite);
          letterSprites.push(item);
        }
      }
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
      const dx = camera.position.x - controls.target.x;
      const dz = camera.position.z - controls.target.z;
      const fromRight = Math.sin(Math.atan2(dx, dz)) >= 0;
      for (const group of rackGroups) {
        const r = group.userData.rackNumber as number;
        group.visible = !activeRack || (fromRight ? r <= activeRack : r >= activeRack);
      }
      wall.visible = !activeRack;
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

    const fitDistance = (halfSpan: number): number => {
      const fovRad = THREE.MathUtils.degToRad(camera.fov) / 2;
      return halfSpan / (Math.tan(fovRad) * Math.min(camera.aspect || 1.2, 1.6));
    };

    const setCameraGoal = (target: THREE.Vector3, position: THREE.Vector3) => {
      if (prefersReducedMotion()) {
        controls.target.copy(target);
        camera.position.copy(position);
        cameraGoal = null;
      } else {
        cameraGoal = { target: target.clone(), position: position.clone() };
      }
      requestRender();
    };

    const focusOverview = () => {
      focusedRackRef.current = 0;
      clearLetterSprites();
      const dist = Math.min(72, Math.max(24, fitDistance(12.8)));
      const theta = -0.42;
      const phi = 0.92;
      _tmpTarget.set(0.2, 1.8, 0.2);
      _tmpPos.set(
        _tmpTarget.x + dist * Math.sin(phi) * Math.sin(theta),
        _tmpTarget.y + dist * Math.cos(phi),
        _tmpTarget.z + dist * Math.sin(phi) * Math.cos(theta)
      );
      setCameraGoal(_tmpTarget, _tmpPos);
    };

    const focusRack = (rackNum: number, side = true, binCode?: string | null) => {
      focusedRackRef.current = rackNum;
      rebuildLetterSprites(rackNum);
      const rx = getRackX(rackNum);
      const sign = getRackFacing(rackNum) === 'right' ? 1 : -1;
      let targetZ = 0;
      let targetY = RACK_HEIGHT / 2;
      let dist = Math.max(10.5, fitDistance(4.4));

      if (binCode && binCode.length >= 2) {
        const parsedRack = Number(binCode[0]);
        if (parsedRack === rackNum) {
          const letterIdx = 'ABCDEFGHIJKLMNOPQRST'.indexOf(binCode[1]);
          if (letterIdx >= 0) {
            const col = Math.floor(letterIdx / RACK_LEVELS) + 1;
            const lv = (letterIdx % RACK_LEVELS) + 1;
            targetZ = getColumnZ(col);
            targetY = getLevelY(lv);
            dist = side ? Math.max(9.5, fitDistance(3.7)) : Math.max(10.5, fitDistance(4.4));
          }
        }
      }

      const theta = sign * (side ? Math.PI / 2 - 0.14 : 1.15);
      const phi = side ? 1.46 : 1.24;
      _tmpTarget.set(rx, targetY, targetZ);
      _tmpPos.set(
        rx + dist * Math.sin(phi) * Math.sin(theta),
        targetY + dist * Math.cos(phi),
        targetZ + dist * Math.sin(phi) * Math.cos(theta)
      );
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

    // Raycast tap/click on visible bins (ignore drags)
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const activePointers = new Map<number, [number, number]>();
    let pointerMoved = 0;

    const handlePointerDown = (e: PointerEvent) => {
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
      const visibleMeshes = binMeshes.filter((m) => m.parent?.visible);
      const hits = raycaster.intersectObjects(visibleMeshes, false);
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
      focusRack(rackNum, false, code);
      onSelectRackRef.current(rackNum);
      onSelectBinRef.current(code);
    };
    const handlePointerCancel = (e: PointerEvent) => {
      activePointers.delete(e.pointerId);
    };

    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerCancel);

    // ResizeObserver for crisp sizing on mobile rotation / split view
    let initialized = false;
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
        // On initial mount, if a specific bin was already selected via ?loc= or search, focus it; else overview
        if (propsRef.current.autoFocusOnMount && propsRef.current.selectedBinCode) {
          setFocusedRack(propsRef.current.selectedRack);
          focusRack(
            propsRef.current.selectedRack,
            true,
            propsRef.current.selectedBinCode
          );
        } else {
          focusOverview();
        }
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
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerCancel);
      clearLetterSprites();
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
    controllerRef.current.focusRack(selectedRack, true, selectedBinCode);
  }, [focusSeq, selectedRack, selectedBinCode]);

  const activeAisle = getAisleForRack(focusedRack || selectedRack);
  const activeFacing = getRackFacingLabel(focusedRack || selectedRack);
  const modeSummary =
    workflowMode === 'opname'
      ? 'Opname'
      : workflowMode === 'pick'
        ? 'Daftar Ambil'
        : RACK_MAP_LAYER_LABELS[layerMode];

  return (
    <div
      data-testid="rack-map-3d-container"
      className="relative w-full h-[420px] sm:h-[500px] lg:h-[540px] rounded-xl overflow-hidden border border-[var(--color-border-strong)]/70 bg-[var(--color-bg-subtle)] select-none"
    >
      {/* Dedicated isolated WebGL mount (no sibling HUD inside this node) */}
      <div
        ref={mountRef}
        className="w-full h-full touch-none cursor-grab active:cursor-grabbing"
      />

      {/* Minimal top-left static info pill (no backdrop-blur over WebGL, no pulse dots) */}
      <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex items-start justify-between gap-2">
        <div
          aria-live="polite"
          className="rounded-lg border border-[var(--color-border-strong)]/80 bg-[var(--color-bg-surface)]/95 px-2.5 py-1.5 text-[11px] shadow-xs max-w-[260px]"
        >
          <p className="font-semibold text-[var(--color-text-primary)] leading-tight">
            {focusedRack
              ? `Rak ${focusedRack} · ${activeFacing}`
              : 'Semua Rak (1–9)'}
          </p>
          <p className="text-[10px] text-[var(--color-text-muted)] leading-tight mt-0.5">
            {focusedRack
              ? `Dilihat dari ${activeAisle.label} · Lapisan: ${modeSummary}`
              : `Seret putar, cubit zoom · Lapisan: ${modeSummary}`}
          </p>
        </div>
      </div>

      {/* Compact solid bottom dock for quick overview, aisle side, and rack selection */}
      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-[var(--color-border-strong)]/80 bg-[var(--color-bg-surface)]/95 p-1.5 shadow-sm">
          <button
            type="button"
            data-testid="rack-3d-overview-btn"
            aria-pressed={focusedRack === 0}
            onClick={() => {
              setFocusedRack(0);
              controllerRef.current?.focusOverview();
            }}
            className={`min-h-[40px] sm:min-h-[34px] shrink-0 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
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
              controllerRef.current?.focusRack(targetRack, true, selectedBinCode);
            }}
            className="min-h-[40px] sm:min-h-[34px] shrink-0 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] whitespace-nowrap"
          >
            Sisi rak
          </button>
          <div className="h-5 w-px bg-[var(--color-border-default)] shrink-0 mx-0.5" />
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
                controllerRef.current?.focusRack(num, true, null);
              }}
              className={`min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] shrink-0 rounded-lg border font-mono text-xs font-bold transition-colors ${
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
  );
};

export default RackMap3D;
