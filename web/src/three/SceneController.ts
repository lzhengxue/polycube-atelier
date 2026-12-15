/**
 * 三维视口控制器（three.js 直接构建，不依赖 R3F）。
 *
 * 职责：
 *  - 精工渲染：圆角立方体 PBR 材质、环境反射、柔光/阴影、地面渐隐网格、盒线框/格点基、方向罗盘回调；
 *  - 编辑视图：逐块网格（≤64 联）+ 鼠标拾取、幽灵方块、删除/观察高亮、键盘光标（线框 + 地面投影 + 脉冲）；
 *  - 展示视图：支持 DISPLAY(kind box/lattice, wrapped)（≤ 数千格用 InstancedMesh 一次性合批），
 *    支持回放 step（仅显示前 step 块）、当前块高亮/强调、弹出动画、空位玻璃块、盒线框；
 *  - 相机：透视/正交切换、平滑取景、视角复位、自动旋转、窗口缩放；完整 dispose。
 *
 * T6 不需要直接引用本类：通过 workspace 的 showDisplay/updateDisplay/setReplayStep/... 驱动即可。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Display, DisplayPiece, EditorTool, HoverInfo, Vec3 } from '../types';
import { checkAdd, checkRemove } from '../lib/polycube';
import { EDITOR_COLOR, typeColor } from '../lib/colors';

export type ProjectionKind = 'perspective' | 'orthographic';

export interface ScenePick {
  /** 命中的编辑方块格（删除/观察用） */
  cube: Vec3 | null;
  /** 命中面的轴对齐法向 */
  normal: Vec3 | null;
  /** 命中面相邻的格（添加用） */
  adjacent: Vec3 | null;
  /** 地面命中的格（空画布时添加第一块） */
  ground: Vec3 | null;
  groundPoint: Vec3 | null;
}

export interface SceneClickEvent {
  pick: ScenePick;
  button: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface EditorSyncState {
  cubes: readonly Vec3[];
  tool: EditorTool;
  keyboardMode: boolean;
  cursor: Vec3;
}

export interface DisplaySyncState {
  step?: number | null;
  highlight?: number | null;
  dimOthers?: boolean;
}

export interface OrientationAxes {
  x: [number, number];
  y: [number, number];
  z: [number, number];
}

export interface SceneCallbacks {
  onHover?: (info: HoverInfo | null) => void;
  onClick?: (event: SceneClickEvent) => void;
  onOrientation?: (axes: OrientationAxes) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

interface BoundsInfo {
  center: THREE.Vector3;
  radius: number;
}

interface CameraTween {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  start: number;
  duration: number;
}

interface PopState {
  from: number;
  to: number;
  start: number;
  duration: number;
}

interface DisplayBuildInfo {
  pieces: DisplayPiece[];
  ranges: { start: number; count: number }[];
  positions: Vec3[];
  total: number;
}

const DEFAULT_DIR = new THREE.Vector3(0.78, -1.15, 0.86).normalize();
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const FLOOR_GAP = 0.5;
const MAX_EMPTY_INSTANCES = 900;
const MAX_EMPTY_BOX_CELLS = 1200;
const MAX_EMPTY_INSTANCES_SOFTWARE = 280;
const POP_DURATION_MS = 420;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function clampNumber(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export class SceneController {
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: SceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly persp: THREE.PerspectiveCamera;
  private readonly ortho: THREE.OrthographicCamera;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private readonly controls: OrbitControls;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly raycaster = new THREE.Raycaster();

  private projection: ProjectionKind = 'perspective';
  private width = 1;
  private height = 1;
  private aspect = 1;
  /** 软件光栅器（SwiftShader / llvmpipe）下自动降低渲染开销，硬件 GPU 保持完整精工画质。 */
  private readonly softwareRenderer: boolean;
  private pixelRatio = 1;

  private mode: 'edit' | 'display' = 'edit';
  private editorTool: EditorTool = 'add';
  private keyboardMode = false;
  private cursor: Vec3 = [0, 0, 0];
  private editorCubes: readonly Vec3[] = [];
  private editorMeshes: THREE.Mesh[] = [];
  private editorGroup = new THREE.Group();
  private hoverGroup = new THREE.Group();
  private keyboardGroup = new THREE.Group();
  private displayGroup = new THREE.Group();

  // 共享几何体 / 材质缓存
  private readonly cubeGeometry: RoundedBoxGeometry;
  private readonly emptyCubeGeometry: RoundedBoxGeometry;
  private readonly boxEdgesGeometry: THREE.EdgesGeometry;
  private readonly planeEdgesGeometry: THREE.EdgesGeometry;
  private readonly planeLineGeometry: THREE.BufferGeometry;
  private readonly editorMaterials = new Map<string, THREE.MeshPhysicalMaterial>();

  // 幽灵 / 高亮 / 键盘光标对象
  private readonly ghostMesh: THREE.Mesh;
  private readonly ghostEdges: THREE.LineSegments;
  private readonly ghostValidMat: THREE.MeshPhysicalMaterial;
  private readonly ghostEdgesMat: THREE.LineBasicMaterial;
  private readonly ghostInvalidEdgesMat: THREE.LineBasicMaterial;
  private readonly deleteMesh: THREE.Mesh;
  private readonly deleteEdges: THREE.LineSegments;
  private readonly deleteMat: THREE.MeshBasicMaterial;
  private readonly deleteEdgesMat: THREE.LineBasicMaterial;
  private readonly inspectEdges: THREE.LineSegments;
  private readonly inspectMat: THREE.LineBasicMaterial;
  private readonly cursorWire: THREE.LineSegments;
  private readonly cursorGhost: THREE.Mesh;
  private readonly cursorWireMat: THREE.LineBasicMaterial;
  private readonly floorFill: THREE.Mesh;
  private readonly floorFillMat: THREE.MeshBasicMaterial;
  private readonly floorSquare: THREE.LineSegments;
  private readonly floorSquareMat: THREE.LineBasicMaterial;
  private readonly cursorLine: THREE.LineSegments;
  private readonly cursorLineMat: THREE.LineBasicMaterial;

  // 地面 / 灯光
  private floorZ = -FLOOR_GAP;
  private readonly gridMesh: THREE.Mesh;
  private readonly gridMat: THREE.ShaderMaterial;
  private readonly shadowMesh: THREE.Mesh;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimA: THREE.PointLight;
  private readonly rimB: THREE.PointLight;

  // 展示层
  private displayBuild: DisplayBuildInfo | null = null;
  private displayRef: Display | null = null;
  private displayMesh: THREE.InstancedMesh | null = null;
  private displayState: { step: number | null; highlight: number | null; dimOthers: boolean } = {
    step: null,
    highlight: null,
    dimOthers: false,
  };
  private displayResources: { geometries: Set<THREE.BufferGeometry>; materials: Set<THREE.Material> } = {
    geometries: new Set(),
    materials: new Set(),
  };
  private displayBoundsInfo: BoundsInfo = { center: new THREE.Vector3(), radius: 4 };
  private pop: PopState | null = null;
  private readonly colorScratch = new THREE.Color();
  private readonly matrixScratch = new THREE.Matrix4();

  // 指针 / 拾取
  private pick: ScenePick | null = null;
  private lastNdc: THREE.Vector2 | null = null;
  private pointerDown: { x: number; y: number; button: number; pointerId: number } | null = null;
  private dragMoved = false;
  private dragging = false;
  private lastHoverKey = '';

  // 相机动画 / 渲染循环
  private tween: CameraTween | null = null;
  private raf = 0;
  private disposed = false;
  /** 按需渲染：仅当相机/场景/动画变化时重绘，空闲时 rAF 只做轻量状态检查（SwiftShader 下也流畅）。 */
  private dirty = true;
  private readonly lastCamPos = new THREE.Vector3(NaN, NaN, NaN);
  private readonly lastCamQuat = new THREE.Quaternion();
  private readonly lastTarget = new THREE.Vector3(NaN, NaN, NaN);
  private readonly resizeObserver: ResizeObserver | null = null;
  private lastOrientation: OrientationAxes | null = null;
  private lastOrientationAt = 0;
  private hasFramedOnce = false;

  constructor(canvas: HTMLCanvasElement, callbacks: SceneCallbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer = renderer;
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;

    // 检测软件光栅器（无硬件加速的环境，如无头 Chromium 的 SwiftShader）
    let rendererName = '';
    try {
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      rendererName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    } catch {
      rendererName = '';
    }
    this.softwareRenderer = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(rendererName);

    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = this.softwareRenderer ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    // 阴影贴图只在场景内容变化时重绘（相机运动不触发），显著提升交互流畅度。
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;

    this.scene = new THREE.Scene();

    // 环境反射（RoomEnvironment 本地生成，无外部资源）
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new RoomEnvironment();
    this.envRT = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.42;
    envScene.dispose();
    pmrem.dispose();

    // 相机（Z 轴朝上）
    this.persp = new THREE.PerspectiveCamera(34, 1, 0.1, 700);
    this.persp.up.set(0, 0, 1);
    this.persp.position.set(9.5, -14, 11.5);
    this.ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 700);
    this.ortho.up.set(0, 0, 1);
    this.ortho.position.copy(this.persp.position);
    this.camera = this.persp;

    this.controls = new OrbitControls(this.persp, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.85;
    this.controls.panSpeed = 0.75;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 2.2;
    this.controls.maxDistance = 320;
    this.controls.minPolarAngle = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.autoRotateSpeed = 0.85;
    this.controls.target.set(0, 0, 1);
    this.controls.addEventListener('start', this.onControlsStart);

    // 共享几何体
    this.cubeGeometry = new RoundedBoxGeometry(0.92, 0.92, 0.92, 4, 0.085);
    this.emptyCubeGeometry = new RoundedBoxGeometry(0.84, 0.84, 0.84, 2, 0.06);
    this.boxEdgesGeometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.035, 1.035, 1.035));
    this.planeEdgesGeometry = new THREE.EdgesGeometry(new THREE.PlaneGeometry(1.02, 1.02));
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 1], 3));
    this.planeLineGeometry = lineGeo;

    // 场景容器
    this.scene.add(this.editorGroup, this.hoverGroup, this.keyboardGroup, this.displayGroup);

    // 灯光
    this.hemiLight = new THREE.HemisphereLight(0xbfe4ff, 0x0b111b, 0.56);
    this.hemiLight.position.set(0, 0, 12);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff2df, 2.25);
    this.keyLight.position.set(10, -14, 18);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(this.softwareRenderer ? 1024 : 2048, this.softwareRenderer ? 1024 : 2048);
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.03;
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 120;
    this.scene.add(this.keyLight, this.keyLight.target);

    this.rimA = new THREE.PointLight(0x45e0c4, 80, 90, 2);
    this.rimA.position.set(-11, 9, 9);
    this.scene.add(this.rimA);
    this.rimB = new THREE.PointLight(0xffb454, 52, 90, 2);
    this.rimB.position.set(13, 10, 7);
    this.scene.add(this.rimB);

    // 地面：渐变网格（自定义 shader）+ 接触阴影
    this.gridMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uCenter: { value: new THREE.Vector2(0, 0) },
        uRadius: { value: 26 },
        uColorA: { value: new THREE.Color('#5bc8ff') },
        uColorB: { value: new THREE.Color('#4fe3c1') },
      },
      vertexShader: /* glsl */ `
        varying vec2 vXY;
        void main() {
          vXY = (modelMatrix * vec4(position, 1.0)).xy;
          gl_Position = projectionMatrix * viewMatrix * vec4(vXY, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec2 uCenter;
        uniform float uRadius;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vXY;

        float gridMask(vec2 p, float cell, float width) {
          vec2 q = p / cell;
          vec2 f = abs(fract(q - 0.5) - 0.5) * cell;
          float d = min(f.x, f.y);
          return 1.0 - smoothstep(0.0, width, d);
        }

        void main() {
          float dist = length(vXY - uCenter);
          float fade = 1.0 - smoothstep(uRadius * 0.32, uRadius, dist);
          if (fade <= 0.002) discard;
          float minor = gridMask(vXY, 1.0, 0.026);
          float major = gridMask(vXY, 5.0, 0.05);
          float glow = exp(-dist * dist / (uRadius * uRadius * 0.09));
          vec3 col = mix(uColorA, uColorB, 0.35 + 0.35 * major);
          col = mix(col, vec3(0.88, 0.96, 1.0), major * 0.22);
          float alpha = (minor * 0.15 + major * 0.32) * fade + glow * 0.05 * fade;
          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(360, 360), this.gridMat);
    this.gridMesh.position.z = -FLOOR_GAP - 0.004;
    this.gridMesh.frustumCulled = false;
    this.gridMesh.renderOrder = 2;
    this.scene.add(this.gridMesh);

    this.shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 320),
      new THREE.ShadowMaterial({ color: 0x01040a, opacity: 0.4, transparent: true, depthWrite: false }),
    );
    this.shadowMesh.position.z = -FLOOR_GAP;
    this.shadowMesh.receiveShadow = true;
    this.shadowMesh.renderOrder = 1;
    this.scene.add(this.shadowMesh);

    // ------------------------------ 编辑器视觉对象 ------------------------------
    this.ghostValidMat = new THREE.MeshPhysicalMaterial({
      color: '#54f0d9',
      emissive: '#2fe6cd',
      emissiveIntensity: 1.15,
      transparent: true,
      opacity: 0.4,
      roughness: 0.22,
      metalness: 0.1,
      clearcoat: 0.4,
      depthWrite: false,
    });
    this.ghostEdgesMat = new THREE.LineBasicMaterial({ color: '#7df6e4', transparent: true, opacity: 0.92 });
    this.ghostInvalidEdgesMat = new THREE.LineBasicMaterial({ color: '#ff7d92', transparent: true, opacity: 0.85 });
    this.deleteMat = new THREE.MeshBasicMaterial({
      color: '#ff6f86',
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    this.deleteEdgesMat = new THREE.LineBasicMaterial({ color: '#ffa1b0', transparent: true, opacity: 0.95 });
    this.inspectMat = new THREE.LineBasicMaterial({ color: '#c7f2ff', transparent: true, opacity: 0.9 });

    this.ghostMesh = new THREE.Mesh(this.cubeGeometry, this.ghostValidMat);
    this.ghostMesh.renderOrder = 5;
    this.ghostEdges = new THREE.LineSegments(this.boxEdgesGeometry, this.ghostEdgesMat);
    this.ghostEdges.renderOrder = 6;
    const ghostWrap = new THREE.Group();
    ghostWrap.add(this.ghostMesh, this.ghostEdges);
    ghostWrap.visible = false;
    ghostWrap.name = 'hover-ghost';
    this.hoverGroup.add(ghostWrap);

    this.deleteMesh = new THREE.Mesh(this.cubeGeometry, this.deleteMat);
    this.deleteMesh.scale.setScalar(1.045);
    this.deleteMesh.renderOrder = 5;
    this.deleteEdges = new THREE.LineSegments(this.boxEdgesGeometry, this.deleteEdgesMat);
    this.deleteEdges.scale.setScalar(1.02);
    this.deleteEdges.renderOrder = 6;
    const deleteWrap = new THREE.Group();
    deleteWrap.add(this.deleteMesh, this.deleteEdges);
    deleteWrap.visible = false;
    deleteWrap.name = 'hover-delete';
    this.hoverGroup.add(deleteWrap);

    this.inspectEdges = new THREE.LineSegments(this.boxEdgesGeometry, this.inspectMat);
    this.inspectEdges.visible = false;
    this.inspectEdges.name = 'hover-inspect';
    this.inspectEdges.renderOrder = 6;
    this.hoverGroup.add(this.inspectEdges);

    // 键盘光标
    this.cursorWireMat = new THREE.LineBasicMaterial({ color: '#7df6e4', transparent: true, opacity: 0.95 });
    this.cursorWire = new THREE.LineSegments(this.boxEdgesGeometry, this.cursorWireMat);
    this.cursorWire.renderOrder = 8;
    this.cursorGhost = new THREE.Mesh(this.cubeGeometry, this.ghostValidMat);
    this.cursorGhost.renderOrder = 7;
    this.floorFillMat = new THREE.MeshBasicMaterial({
      color: '#4fe3c1',
      transparent: true,
      opacity: 0.07,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.floorFill = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.98), this.floorFillMat);
    this.floorFill.renderOrder = 3;
    this.floorSquareMat = new THREE.LineBasicMaterial({ color: '#5fe9cf', transparent: true, opacity: 0.5 });
    this.floorSquare = new THREE.LineSegments(this.planeEdgesGeometry, this.floorSquareMat);
    this.floorSquare.renderOrder = 4;
    this.cursorLineMat = new THREE.LineBasicMaterial({ color: '#4fe3c1', transparent: true, opacity: 0.4 });
    this.cursorLine = new THREE.LineSegments(this.planeLineGeometry, this.cursorLineMat);
    this.cursorLine.renderOrder = 4;
    const cursorFoot = new THREE.Group();
    cursorFoot.add(this.floorFill, this.floorSquare, this.cursorLine);
    this.keyboardGroup.add(cursorFoot, this.cursorWire, this.cursorGhost);
    this.keyboardGroup.visible = false;

    // 尺寸 / 事件
    this.handleResize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      if (canvas.parentElement) this.resizeObserver.observe(canvas.parentElement);
    }
    window.addEventListener('resize', this.handleResize);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);

    this.updateLightRig({ center: new THREE.Vector3(0, 0, 1), radius: 3 });
    this.raf = requestAnimationFrame(this.tick);
  }

  /* ------------------------------------------------------------------ */
  /* 公共 API                                                            */
  /* ------------------------------------------------------------------ */

  /** 编辑视图：同步方块、工具、键盘光标；必要时重建方块网格（仅当 cubes 引用变化）。 */
  setEditorState(state: EditorSyncState): void {
    if (this.disposed) return;
    this.mode = 'edit';
    this.displayGroup.visible = false;
    this.editorGroup.visible = true;
    this.hoverGroup.visible = true;
    this.keyboardGroup.visible = state.keyboardMode;

    const cubesChanged = this.editorCubes !== state.cubes;
    this.editorCubes = state.cubes;
    this.editorTool = state.tool;
    this.keyboardMode = state.keyboardMode;
    this.cursor = [state.cursor[0], state.cursor[1], state.cursor[2]];
    this.markDirty();

    if (cubesChanged) {
      this.rebuildEditorCubes();
      this.renderer.shadowMap.needsUpdate = true;
      this.updateEditorFloor();
      this.updateLightRig(this.editorBounds());
      if (this.lastNdc) {
        this.pick = this.computePick(this.lastNdc);
        this.refreshHoverVisuals();
      }
    } else {
      this.updateEditorFloor();
    }
    this.updateKeyboardCursor();
    this.refreshHoverVisuals();
    this.notifyHover();
  }

  /** 展示视图：设置 DISPLAY；仅当 display 引用变化时重建实例化网格。 */
  setDisplay(display: Display, state: DisplaySyncState = {}): void {
    if (this.disposed) return;
    this.mode = 'display';
    this.editorGroup.visible = false;
    this.hoverGroup.visible = false;
    this.keyboardGroup.visible = false;
    this.displayGroup.visible = true;
    this.markDirty();

    const rebuild = this.displayRef !== display;
    if (rebuild) {
      this.displayRef = display;
      this.buildDisplay(display);
      this.renderer.shadowMap.needsUpdate = true;
      this.pop = null;
      this.updateLightRig(this.displayBoundsInfo);
      this.applyDisplayState(state, null);
    } else {
      this.applyDisplayState(state, this.displayState);
    }
    this.notifyHover();
  }

  /** 仅更新回放步数/高亮/渐暗（不重建显示数据）。 */
  updateDisplayState(state: DisplaySyncState): void {
    if (this.disposed || this.mode !== 'display') return;
    this.applyDisplayState(state, this.displayState);
    this.markDirty();
  }

  /** 取景当前内容（编辑骨牌或展示数据）。resetDirection=true 时回到默认等轴测方向。 */
  frameCurrent(opts: { resetDirection?: boolean; animate?: boolean } = {}): void {
    if (this.disposed) return;
    const bounds = this.mode === 'edit' ? this.editorBounds() : this.displayBoundsInfo;
    this.fitCamera(bounds, opts);
    this.hasFramedOnce = true;
  }

  resetView(): void {
    this.frameCurrent({ resetDirection: true, animate: true });
    this.markDirty();
  }

  setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled;
    this.markDirty();
  }

  setGridVisible(visible: boolean): void {
    this.gridMesh.visible = visible;
    this.shadowMesh.visible = visible;
    this.markDirty();
  }

  setProjection(kind: ProjectionKind): void {
    if (this.projection === kind || this.disposed) return;
    this.projection = kind;
    this.camera = kind === 'perspective' ? this.persp : this.ortho;
    this.camera.up.copy(Z_AXIS);
    this.controls.object = this.camera;
    this.lastCamPos.set(NaN, NaN, NaN);
    const bounds = this.mode === 'edit' ? this.editorBounds() : this.displayBoundsInfo;
    this.fitCamera(bounds, { resetDirection: false, animate: false });
    this.markDirty();
  }

  getProjection(): ProjectionKind {
    return this.projection;
  }

  /** 重新读取容器尺寸（在容器显隐变化后可手动调用）。 */
  handleResize = (): void => {
    if (this.disposed) return;
    const parent = this.canvas.parentElement;
    const w = Math.max(1, Math.floor(parent?.clientWidth ?? this.canvas.clientWidth ?? 1));
    const h = Math.max(1, Math.floor(parent?.clientHeight ?? this.canvas.clientHeight ?? 1));
    if (w === this.width && h === this.height && this.width !== 1) return;
    this.width = w;
    this.height = h;
    this.aspect = w / h;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2) * (this.softwareRenderer ? 0.82 : 1);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.needsUpdate = true;
    this.persp.aspect = this.aspect;
    this.persp.updateProjectionMatrix();
    this.ortho.left = -5 * this.aspect;
    this.ortho.right = 5 * this.aspect;
    this.ortho.top = 5;
    this.ortho.bottom = -5;
    this.ortho.updateProjectionMatrix();
    if (!this.hasFramedOnce) {
      const bounds = this.editorBounds();
      this.fitCamera(bounds, { resetDirection: true, animate: false });
      this.hasFramedOnce = true;
    }
    this.markDirty();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    this.controls.removeEventListener('start', this.onControlsStart);
    this.controls.dispose();

    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((obj) => {
      const withGeo = obj as THREE.Mesh;
      if (withGeo.geometry) geometries.add(withGeo.geometry);
      const mat = (withGeo as unknown as { material?: THREE.Material | THREE.Material[] }).material;
      if (Array.isArray(mat)) mat.forEach((m) => materials.add(m));
      else if (mat) materials.add(mat);
    });
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    this.clearDisplayResources();
    this.envRT.dispose();
    this.scene.environment = null;
    this.renderer.dispose();
    try {
      this.renderer.forceContextLoss();
    } catch {
      /* 某些环境不支持 forceContextLoss，忽略 */
    }
  }

  /* ------------------------------------------------------------------ */
  /* 编辑视图：网格 / 地面 / 光标                                          */
  /* ------------------------------------------------------------------ */

  private editorMaterialForZ(z: number, minZ: number, maxZ: number): THREE.MeshPhysicalMaterial {
    const span = Math.max(1, maxZ - minZ);
    const t = clampNumber((z - minZ) / span, 0, 1);
    // 自下而上由深青瓷过渡到冰薄荷
    const low = new THREE.Color('#1fa79a');
    const high = new THREE.Color('#5fe2cf');
    const color = low.clone().lerp(high, 0.25 + t * 0.75);
    const key = color.getHexString();
    let mat = this.editorMaterials.get(key);
    if (!mat) {
      const emissive = new THREE.Color(EDITOR_COLOR);
      mat = this.softwareRenderer
        ? (new THREE.MeshStandardMaterial({
            color,
            roughness: 0.3,
            metalness: 0.32,
            envMapIntensity: 0.95,
            emissive,
            emissiveIntensity: 0.04,
          }) as unknown as THREE.MeshPhysicalMaterial)
        : new THREE.MeshPhysicalMaterial({
            color,
            roughness: 0.27,
            metalness: 0.34,
            clearcoat: 0.62,
            clearcoatRoughness: 0.26,
            envMapIntensity: 0.95,
            emissive,
            emissiveIntensity: 0.045,
          });
      this.editorMaterials.set(key, mat);
    }
    return mat;
  }

  private rebuildEditorCubes(): void {
    for (const mesh of this.editorMeshes) {
      this.editorGroup.remove(mesh);
    }
    this.editorMeshes = [];
    const cubes = this.editorCubes;
    if (cubes.length === 0) return;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const c of cubes) {
      if (c[2] < minZ) minZ = c[2];
      if (c[2] > maxZ) maxZ = c[2];
    }
    for (const c of cubes) {
      const mesh = new THREE.Mesh(this.cubeGeometry, this.editorMaterialForZ(c[2], minZ, maxZ));
      mesh.position.set(c[0], c[1], c[2]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.cell = [c[0], c[1], c[2]] as Vec3;
      this.editorGroup.add(mesh);
      this.editorMeshes.push(mesh);
    }
  }

  private editorBounds(): BoundsInfo {
    const cubes = this.editorCubes;
    if (cubes.length === 0) {
      return { center: new THREE.Vector3(0, 0, 0.5), radius: 2.4 };
    }
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (const [x, y, z] of cubes) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    minX -= 0.5;
    minY -= 0.5;
    minZ -= 0.5;
    maxX += 0.5;
    maxY += 0.5;
    maxZ += 0.5;
    const center = new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    const radius = Math.max(1.9, 0.5 * Math.sqrt((maxX - minX) ** 2 + (maxY - minY) ** 2 + (maxZ - minZ) ** 2));
    return { center, radius };
  }

  private updateEditorFloor(): void {
    let minZ = 0;
    for (const c of this.editorCubes) if (c[2] < minZ) minZ = c[2];
    if (this.keyboardMode && this.cursor[2] < minZ) minZ = this.cursor[2];
    this.updateFloorZ(minZ - FLOOR_GAP);
  }

  private updateFloorZ(z: number): void {
    this.floorZ = z;
    this.shadowMesh.position.z = z;
    this.gridMesh.position.z = z - 0.004;
  }

  private updateKeyboardCursor(): void {
    this.dirty = true;
    const cubes = this.editorCubes;
    const cursor = this.cursor;
    const x = cursor[0];
    const y = cursor[1];
    const z = cursor[2];
    this.cursorWire.position.set(x, y, z);
    this.cursorGhost.position.set(x, y, z);

    let wireColor = '#8ff7e8';
    let validAdd = false;
    let onCube = false;
    let removable = false;
    if (this.editorTool === 'add') {
      validAdd = checkAdd(cubes, cursor).ok;
      wireColor = validAdd ? '#7df6e4' : '#ff7d92';
    } else if (this.editorTool === 'delete') {
      onCube = cubes.some((c) => c[0] === x && c[1] === y && c[2] === z);
      removable = onCube && checkRemove(cubes, cursor).ok;
      wireColor = onCube ? (removable ? '#ff8fa1' : '#c78a94') : '#8ea6bc';
    } else {
      wireColor = '#b9e9ff';
    }
    this.cursorWireMat.color.set(wireColor);
    this.cursorGhost.visible = this.editorTool === 'add' && validAdd;

    // 地面投影
    const footZ = this.floorZ + 0.012;
    this.floorFill.position.set(x, y, footZ);
    this.floorSquare.position.set(x, y, footZ + 0.004);
    const lineLen = Math.max(0.01, z - 0.5 - this.floorZ);
    this.cursorLine.position.set(x, y, footZ + 0.002);
    this.cursorLine.scale.set(1, 1, lineLen);
    const footTint = this.editorTool === 'delete' ? '#ff8fa1' : this.editorTool === 'inspect' ? '#b9e9ff' : validAdd ? '#5fe9cf' : '#ff8fa1';
    this.floorFillMat.color.set(footTint);
    this.floorSquareMat.color.set(footTint);
    this.floorFill.visible = !onCube || this.editorTool === 'delete';
  }

  /** 鼠标悬停目标（添加模式）：优先命中面相邻格；空骨牌时允许地面。 */
  private addTargetFromPick(): Vec3 | null {
    if (!this.pick) return null;
    if (this.pick.adjacent) return this.pick.adjacent;
    if (this.editorCubes.length === 0 && this.pick.ground) return this.pick.ground;
    return null;
  }

  private refreshHoverVisuals(): void {
    this.dirty = true;
    const ghostWrap = this.hoverGroup.getObjectByName('hover-ghost') as THREE.Group | undefined;
    const deleteWrap = this.hoverGroup.getObjectByName('hover-delete') as THREE.Group | undefined;
    if (ghostWrap) ghostWrap.visible = false;
    if (deleteWrap) deleteWrap.visible = false;
    this.inspectEdges.visible = false;
    if (this.mode !== 'edit' || this.dragging || !this.pick) return;
    const pick = this.pick;

    if (this.editorTool === 'add') {
      const target = this.addTargetFromPick();
      if (!target || !ghostWrap) return;
      const valid = checkAdd(this.editorCubes, target).ok;
      ghostWrap.position.set(target[0], target[1], target[2]);
      ghostWrap.visible = true;
      this.ghostMesh.visible = valid;
      this.ghostEdges.material = valid ? this.ghostEdgesMat : this.ghostInvalidEdgesMat;
    } else if (this.editorTool === 'delete') {
      if (pick.cube && deleteWrap) {
        deleteWrap.position.set(pick.cube[0], pick.cube[1], pick.cube[2]);
        deleteWrap.visible = true;
      }
    } else {
      const cell = pick.cube ?? pick.adjacent;
      if (cell) {
        this.inspectEdges.position.set(cell[0], cell[1], cell[2]);
        this.inspectEdges.visible = true;
      }
    }
  }

  private notifyHover(): void {
    let info: HoverInfo | null = null;
    if (this.mode === 'edit' && !this.dragging && this.pick) {
      if (this.editorTool === 'add') {
        const target = this.addTargetFromPick();
        if (target) info = { kind: 'add', cell: target, valid: checkAdd(this.editorCubes, target).ok };
      } else if (this.editorTool === 'delete') {
        if (this.pick.cube) {
          info = { kind: 'delete', cell: this.pick.cube, valid: checkRemove(this.editorCubes, this.pick.cube).ok };
        }
      } else {
        const cell = this.pick.cube ?? this.pick.adjacent ?? this.pick.ground;
        if (cell) info = { kind: 'inspect', cell, valid: true };
      }
    }
    const key = info ? `${info.kind}:${info.cell.join(',')}:${info.valid ? 1 : 0}` : '';
    if (key === this.lastHoverKey) return;
    this.lastHoverKey = key;
    this.callbacks.onHover?.(info);
  }

  /* ------------------------------------------------------------------ */
  /* 展示视图：DISPLAY 构建 / 回放状态 / 实例化                            */
  /* ------------------------------------------------------------------ */

  private clearDisplayResources(): void {
    for (const g of this.displayResources.geometries) g.dispose();
    for (const m of this.displayResources.materials) m.dispose();
    this.displayResources = { geometries: new Set(), materials: new Set() };
  }

  private clearDisplayGroup(): void {
    const stack = [...this.displayGroup.children];
    while (stack.length > 0) {
      const obj = stack.pop() as THREE.Object3D;
      this.displayGroup.remove(obj);
      stack.push(...obj.children);
    }
    this.clearDisplayResources();
    this.displayMesh = null;
    this.displayBuild = null;
  }

  private buildDisplay(display: Display): void {
    this.clearDisplayGroup();
    const pieces = display.pieces ?? [];
    const ranges: { start: number; count: number }[] = [];
    const positions: Vec3[] = [];
    for (const piece of pieces) {
      const start = positions.length;
      for (const cell of piece.cells) positions.push(cell);
      ranges.push({ start, count: positions.length - start });
    }
    const total = positions.length;
    this.displayBuild = { pieces, ranges, positions, total };

    // 1) 骨牌实例（按类型着色；一次合批，支持上千格）
    if (total > 0) {
      const material: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial = this.softwareRenderer
        ? new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.3,
            metalness: 0.32,
            envMapIntensity: 1.0,
          })
        : new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            roughness: 0.25,
            metalness: 0.36,
            clearcoat: 0.66,
            clearcoatRoughness: 0.26,
            envMapIntensity: 1.0,
          });
      const mesh = new THREE.InstancedMesh(this.cubeGeometry, material, total);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.renderOrder = 0;
      const matrix = new THREE.Matrix4();
      const color = new THREE.Color();
      for (let i = 0; i < total; i++) {
        const p = positions[i];
        matrix.makeTranslation(p[0], p[1], p[2]);
        mesh.setMatrixAt(i, matrix);
        color.set(typeColor(pieces[this.pieceIndexFor(i, ranges)]?.type ?? 0));
        mesh.setColorAt(i, color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.displayMesh = mesh;
      this.displayResources.materials.add(material);
      this.displayGroup.add(mesh);
    }

    // 2) 盒线框 / 空位玻璃块 / 格点基
    if (display.kind === 'box' && display.size) {
      const [lx, ly, lz] = display.size;
      const center = new THREE.Vector3((lx - 1) / 2, (ly - 1) / 2, (lz - 1) / 2);
      const boxGeo = new THREE.BoxGeometry(lx, ly, lz);
      const edges = new THREE.EdgesGeometry(boxGeo);
      boxGeo.dispose();
      const lineMat = new THREE.LineBasicMaterial({
        color: display.periodic ? '#62d6ff' : '#c4b5ff',
        transparent: true,
        opacity: 0.42,
      });
      const wire = new THREE.LineSegments(edges, lineMat);
      wire.position.copy(center);
      wire.renderOrder = 3;
      this.displayResources.geometries.add(edges);
      this.displayResources.materials.add(lineMat);
      this.displayGroup.add(wire);

      // 空位（未被任何骨牌覆盖的格）以极淡玻璃块示意盒体积；大盒跳过
      const volume = lx * ly * lz;
      if (volume <= MAX_EMPTY_BOX_CELLS) {
        const covered = new Set<string>();
        for (const piece of pieces) {
          for (const [x, y, z] of piece.cells) {
            if (x >= 0 && x < lx && y >= 0 && y < ly && z >= 0 && z < lz) covered.add(`${x},${y},${z}`);
          }
        }
        const empties: Vec3[] = [];
        const emptyCap = this.softwareRenderer ? MAX_EMPTY_INSTANCES_SOFTWARE : MAX_EMPTY_INSTANCES;
        for (let z = 0; z < lz && empties.length <= emptyCap; z++) {
          for (let y = 0; y < ly && empties.length <= emptyCap; y++) {
            for (let x = 0; x < lx && empties.length <= emptyCap; x++) {
              if (!covered.has(`${x},${y},${z}`)) empties.push([x, y, z]);
            }
          }
        }
        if (empties.length > 0 && empties.length <= emptyCap) {
          const emptyMat = new THREE.MeshBasicMaterial({
            color: '#6fd3ff',
            transparent: true,
            opacity: 0.055,
            depthWrite: false,
          });
          const emptyMesh = new THREE.InstancedMesh(this.emptyCubeGeometry, emptyMat, empties.length);
          emptyMesh.frustumCulled = false;
          emptyMesh.renderOrder = 1;
          const m = new THREE.Matrix4();
          for (let i = 0; i < empties.length; i++) {
            m.makeTranslation(empties[i][0], empties[i][1], empties[i][2]);
            emptyMesh.setMatrixAt(i, m);
          }
          emptyMesh.instanceMatrix.needsUpdate = true;
          this.displayResources.materials.add(emptyMat);
          this.displayGroup.add(emptyMesh);
        }
      }
      this.displayBoundsInfo = {
        center,
        radius: Math.max(1.8, 0.5 * Math.sqrt(lx * lx + ly * ly + lz * lz)),
      };
      this.updateFloorZ(-FLOOR_GAP);
    } else if (display.kind === 'lattice' && display.basis) {
      const basis = display.basis;
      // 行基 b1, b2, b3 张成的平行六面体 8 个顶点
      const corners: THREE.Vector3[] = [];
      const b1 = new THREE.Vector3(basis[0][0], basis[0][1], basis[0][2]);
      const b2 = new THREE.Vector3(basis[1][0], basis[1][1], basis[1][2]);
      const b3 = new THREE.Vector3(basis[2][0], basis[2][1], basis[2][2]);
      for (const u of [0, 1]) {
        for (const v of [0, 1]) {
          for (const w of [0, 1]) {
            corners.push(new THREE.Vector3().addScaledVector(b1, u).addScaledVector(b2, v).addScaledVector(b3, w));
          }
        }
      }
      const idxOf = (u: number, v: number, w: number) => u * 4 + v * 2 + w;
      const edgePairs: [number, number][] = [];
      for (const u of [0, 1]) {
        for (const v of [0, 1]) {
          edgePairs.push([idxOf(u, v, 0), idxOf(u, v, 1)]);
          edgePairs.push([idxOf(u, 0, v), idxOf(u, 1, v)]);
          edgePairs.push([idxOf(0, u, v), idxOf(1, u, v)]);
        }
      }
      const verts: number[] = [];
      for (const [a, b] of edgePairs) {
        verts.push(corners[a].x, corners[a].y, corners[a].z, corners[b].x, corners[b].y, corners[b].z);
      }
      const edgeGeo = new THREE.BufferGeometry();
      edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      const edgeMat = new THREE.LineBasicMaterial({ color: '#ffc36b', transparent: true, opacity: 0.62 });
      const edges = new THREE.LineSegments(edgeGeo, edgeMat);
      edges.renderOrder = 3;
      this.displayResources.geometries.add(edgeGeo);
      this.displayResources.materials.add(edgeMat);
      this.displayGroup.add(edges);

      // 三条基向量（自原点出发，更亮）
      const basisVerts: number[] = [
        0, 0, 0, b1.x, b1.y, b1.z,
        0, 0, 0, b2.x, b2.y, b2.z,
        0, 0, 0, b3.x, b3.y, b3.z,
      ];
      const basisGeo = new THREE.BufferGeometry();
      basisGeo.setAttribute('position', new THREE.Float32BufferAttribute(basisVerts, 3));
      const basisMat = new THREE.LineBasicMaterial({ color: '#ffe1a6', transparent: true, opacity: 0.95 });
      const basisLines = new THREE.LineSegments(basisGeo, basisMat);
      basisLines.renderOrder = 4;
      this.displayResources.geometries.add(basisGeo);
      this.displayResources.materials.add(basisMat);
      this.displayGroup.add(basisLines);

      // 包围盒
      const box = new THREE.Box3();
      for (const c of corners) box.expandByPoint(c);
      for (const p of positions) box.expandByPoint(new THREE.Vector3(p[0], p[1], p[2]));
      if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 2, 2));
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const radius = Math.max(2.4, 0.5 * Math.sqrt(size.x * size.x + size.y * size.y + size.z * size.z) + 0.6);
      this.displayBoundsInfo = { center, radius };
      let minZ = box.min.z;
      for (const p of positions) if (p[2] - 1 < minZ) minZ = p[2] - 1;
      this.updateFloorZ(Math.min(-FLOOR_GAP, minZ - FLOOR_GAP));
    } else {
      // 未知/空显示
      const box = new THREE.Box3();
      for (const p of positions) box.expandByPoint(new THREE.Vector3(p[0], p[1], p[2]));
      if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 0, 1), new THREE.Vector3(4, 4, 2));
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      this.displayBoundsInfo = {
        center,
        radius: Math.max(2.4, 0.5 * Math.sqrt(size.x * size.x + size.y * size.y + size.z * size.z) + 1),
      };
      this.updateFloorZ(-FLOOR_GAP);
    }
  }

  private pieceIndexFor(instanceIndex: number, ranges: readonly { start: number; count: number }[]): number {
    // 二分查找：total 可能上千，避免每实例线性扫描
    let lo = 0;
    let hi = ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = ranges[mid];
      if (instanceIndex < r.start) hi = mid - 1;
      else if (instanceIndex >= r.start + r.count) lo = mid + 1;
      else return mid;
    }
    return -1;
  }

  private applyDisplayState(state: DisplaySyncState, prev: { step: number | null; highlight: number | null; dimOthers: boolean } | null): void {
    const display = this.displayRef;
    const build = this.displayBuild;
    if (!display || !build || !this.displayMesh) {
      this.displayState = {
        step: state.step ?? null,
        highlight: state.highlight ?? null,
        dimOthers: state.dimOthers ?? false,
      };
      return;
    }
    const pieceCount = build.pieces.length;
    const step = state.step === undefined || state.step === null ? null : clampNumber(Math.round(state.step), 0, pieceCount);
    const visible = step === null ? pieceCount : step;

    let highlight: number | null = null;
    if (state.highlight !== undefined && state.highlight !== null) {
      if (state.highlight >= 0 && state.highlight < visible) highlight = state.highlight;
    } else if (step !== null && visible > 0) {
      highlight = visible - 1;
    }
    const dimOthers = state.dimOthers ?? false;

    // 可见实例数量：实例按 piece 顺序连续排布，直接截断 count
    let visibleCubes = 0;
    for (let p = 0; p < visible; p++) visibleCubes += build.ranges[p].count;
    if (this.displayMesh.count !== visibleCubes) {
      this.displayMesh.count = visibleCubes;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.displayMesh.visible = visibleCubes > 0;

    // 着色：当前高亮块提亮，其它块按需压暗
    const mesh = this.displayMesh;
    const color = this.colorScratch;
    const white = new THREE.Color(1, 1, 1);
    for (let p = 0; p < visible; p++) {
      const range = build.ranges[p];
      if (range.count === 0) continue;
      color.set(typeColor(build.pieces[p].type));
      if (dimOthers && p !== highlight) color.multiplyScalar(0.4);
      if (p === highlight) {
        color.lerp(white, 0.2).multiplyScalar(1.34);
      }
      for (let i = range.start; i < range.start + range.count; i++) {
        mesh.setColorAt(i, color);
      }
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    // 新出现块弹出动画（仅回放 step 递增时）
    let pop: PopState | null = null;
    if (prev && prev.step !== null && step !== null && step > prev.step && visibleCubes > 0) {
      pop = { from: prev.step, to: step, start: performance.now(), duration: POP_DURATION_MS };
    }
    if (pop) {
      this.pop = pop;
    } else if (prev) {
      // 步数回退/保持时终止旧的弹出动画并复位缩放
      if (this.pop) this.finishPop();
      this.pop = null;
    }
    this.displayState = { step, highlight, dimOthers };
  }

  private finishPop(): void {
    const pop = this.pop;
    const build = this.displayBuild;
    const mesh = this.displayMesh;
    if (!pop || !build || !mesh) return;
    for (let p = pop.from; p < pop.to && p < build.ranges.length; p++) {
      const range = build.ranges[p];
      for (let i = range.start; i < range.start + range.count; i++) {
        const pos = build.positions[i];
        this.matrixScratch.makeTranslation(pos[0], pos[1], pos[2]);
        mesh.setMatrixAt(i, this.matrixScratch);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  private stepPop(now: number): void {
    const pop = this.pop;
    const build = this.displayBuild;
    const mesh = this.displayMesh;
    if (!pop || !build || !mesh) return;
    const t = clampNumber((now - pop.start) / pop.duration, 0, 1);
    const ease = easeOutBack(t);
    const scale = 0.45 + 0.55 * ease;
    for (let p = pop.from; p < pop.to && p < build.ranges.length; p++) {
      const range = build.ranges[p];
      for (let i = range.start; i < range.start + range.count; i++) {
        const pos = build.positions[i];
        this.matrixScratch.makeScale(scale, scale, scale);
        this.matrixScratch.setPosition(pos[0], pos[1], pos[2]);
        mesh.setMatrixAt(i, this.matrixScratch);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (t >= 1) {
      this.finishPop();
      this.pop = null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* 相机                                                                */
  /* ------------------------------------------------------------------ */

  private currentDirection(): THREE.Vector3 {
    const dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-8) return DEFAULT_DIR.clone();
    return dir.normalize();
  }

  private fitCamera(bounds: BoundsInfo, opts: { resetDirection?: boolean; animate?: boolean }): void {
    const dir = opts.resetDirection ? DEFAULT_DIR.clone() : this.currentDirection();
    const target = bounds.center.clone();
    this.controls.target.copy(target);
    if (this.projection === 'perspective') {
      const vFov = THREE.MathUtils.degToRad(this.persp.fov);
      const fitH = bounds.radius / Math.sin(vFov / 2);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.aspect);
      const fitW = bounds.radius / Math.sin(hFov / 2);
      const dist = Math.max(fitH, fitW) * 1.16 + 0.6;
      const pos = target.clone().add(dir.multiplyScalar(dist));
      this.animateCamera(pos, target, opts.animate ?? true);
    } else {
      const halfH = 5;
      this.ortho.zoom = halfH / (bounds.radius * 1.2);
      this.ortho.updateProjectionMatrix();
      const pos = target.clone().add(dir.multiplyScalar(60));
      this.animateCamera(pos, target, opts.animate ?? true);
    }
  }

  private animateCamera(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean): void {
    const cam = this.camera;
    if (!animate) {
      this.tween = null;
      cam.position.copy(pos);
      this.controls.target.copy(target);
      cam.lookAt(target);
      this.controls.update();
      return;
    }
    this.tween = {
      startPos: cam.position.clone(),
      endPos: pos,
      startTarget: this.controls.target.clone(),
      endTarget: target,
      start: performance.now(),
      duration: 440,
    };
  }

  private stepTween(now: number): void {
    const tw = this.tween;
    if (!tw) return;
    const t = clampNumber((now - tw.start) / tw.duration, 0, 1);
    const e = easeInOutCubic(t);
    this.camera.position.lerpVectors(tw.startPos, tw.endPos, e);
    this.controls.target.lerpVectors(tw.startTarget, tw.endTarget, e);
    this.camera.lookAt(this.controls.target);
    if (t >= 1) {
      this.tween = null;
      this.controls.update();
    }
  }

  private updateLightRig(bounds: BoundsInfo): void {
    const c = bounds.center;
    const r = Math.max(2.2, bounds.radius);
    this.keyLight.position.set(c.x + r * 1.15, c.y - r * 1.55, c.z + r * 2.1 + 4);
    this.keyLight.target.position.copy(c);
    this.keyLight.target.updateMatrixWorld();
    const s = r * 1.5 + 3;
    const cam = this.keyLight.shadow.camera;
    cam.left = -s;
    cam.right = s;
    cam.top = s;
    cam.bottom = -s;
    cam.near = 1;
    cam.far = r * 8 + 26;
    cam.updateProjectionMatrix();
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = Math.max(0.02, r * 0.012);
    this.rimA.position.set(c.x - r * 1.8, c.y + r * 1.6, c.z + r * 1.3);
    this.rimB.position.set(c.x + r * 1.9, c.y + r * 1.5, c.z + r * 1.1);
    const k = Math.max(1, (r / 3.2) ** 2);
    this.rimA.intensity = 78 * k;
    this.rimB.intensity = 50 * k;
    this.hemiLight.position.set(c.x, c.y, c.z + r * 3);
  }

  /* ------------------------------------------------------------------ */
  /* 渲染循环 / 指针事件                                                  */
  /* ------------------------------------------------------------------ */

  private markDirty(): void {
    this.dirty = true;
  }

  private cameraOffsetChanged(): boolean {
    if (this.camera.position.distanceToSquared(this.lastCamPos) > 1e-12) return true;
    if (this.controls.target.distanceToSquared(this.lastTarget) > 1e-12) return true;
    if (1 - Math.abs(this.camera.quaternion.dot(this.lastCamQuat)) > 1e-12) return true;
    return false;
  }

  private rememberCamera(): void {
    this.lastCamPos.copy(this.camera.position);
    this.lastTarget.copy(this.controls.target);
    this.lastCamQuat.copy(this.camera.quaternion);
  }

  private tick = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    const now = performance.now();
    if (this.tween) {
      this.stepTween(now);
    } else {
      this.controls.update();
    }
    if (this.cameraOffsetChanged()) {
      this.rememberCamera();
      this.dirty = true;
    }
    if (this.pop) {
      this.stepPop(now);
      this.dirty = true;
    }
    if (this.mode === 'edit' && this.keyboardMode) {
      this.updatePulse(now);
      this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;

    // 地面网格随焦点与缩放自适应
    const dist = this.camera.position.distanceTo(this.controls.target);
    const radius = clampNumber(dist * 2.7, 13, 90);
    (this.gridMat.uniforms.uRadius.value as number) = radius;
    (this.gridMat.uniforms.uCenter.value as THREE.Vector2).set(this.controls.target.x, this.controls.target.y);
    this.updateOrientation(now);
    this.renderer.render(this.scene, this.camera);
  };

  private updatePulse(now: number): void {
    if (this.mode !== 'edit' || !this.keyboardMode) return;
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.0045);
    this.cursorWireMat.opacity = 0.62 + 0.34 * pulse;
    this.floorSquareMat.opacity = 0.32 + 0.3 * pulse;
    this.floorFillMat.opacity = 0.045 + 0.04 * pulse;
    const s = 1 + 0.035 * pulse;
    this.cursorWire.scale.set(s, s, s);
  }

  private updateOrientation(now: number): void {
    if (!this.callbacks.onOrientation) return;
    if (now - this.lastOrientationAt < 80) return;
    this.lastOrientationAt = now;
    const t = this.controls.target;
    const project = (v: Vec3): [number, number] => {
      const p0 = t.clone().project(this.camera);
      const p1 = t.clone().add(new THREE.Vector3(v[0], v[1], v[2])).project(this.camera);
      let dx = p1.x - p0.x;
      let dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-5) return [0, 0];
      // 缩短到接近单位长度，并保留 3D 投影的相对长度一半信息
      const k = 0.55 + 0.45 * Math.min(1, len);
      dx = (dx / len) * k;
      dy = -(dy / len) * k;
      return [dx, dy];
    };
    const axes: OrientationAxes = { x: project([1, 0, 0]), y: project([0, 1, 0]), z: project([0, 0, 1]) };
    const prev = this.lastOrientation;
    if (
      prev &&
      Math.abs(prev.x[0] - axes.x[0]) + Math.abs(prev.x[1] - axes.x[1]) +
        Math.abs(prev.y[0] - axes.y[0]) + Math.abs(prev.y[1] - axes.y[1]) +
        Math.abs(prev.z[0] - axes.z[0]) + Math.abs(prev.z[1] - axes.z[1]) <
        0.025
    ) {
      return;
    }
    this.lastOrientation = axes;
    this.callbacks.onOrientation(axes);
  }

  private onControlsStart = (): void => {
    this.tween = null;
  };

  private eventToNdc(clientX: number, clientY: number): THREE.Vector2 {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const y = -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    return new THREE.Vector2(x, y);
  }

  private computePick(ndc: THREE.Vector2): ScenePick {
    const pick: ScenePick = { cube: null, normal: null, adjacent: null, ground: null, groundPoint: null };
    if (this.mode !== 'edit') return pick;
    this.raycaster.setFromCamera(ndc, this.camera);
    if (this.editorMeshes.length > 0) {
      const hits = this.raycaster.intersectObjects(this.editorMeshes, false);
      if (hits.length > 0) {
        const hit = hits[0];
        const cell = hit.object.userData.cell as Vec3 | undefined;
        if (cell) {
          const n = hit.face ? hit.face.normal : new THREE.Vector3(0, 0, 1);
          const ax = Math.abs(n.x);
          const ay = Math.abs(n.y);
          const az = Math.abs(n.z);
          let snapped: Vec3;
          if (ax >= ay && ax >= az) snapped = [n.x >= 0 ? 1 : -1, 0, 0];
          else if (ay >= ax && ay >= az) snapped = [0, n.y >= 0 ? 1 : -1, 0];
          else snapped = [0, 0, n.z >= 0 ? 1 : -1];
          pick.cube = [cell[0], cell[1], cell[2]];
          pick.normal = snapped;
          pick.adjacent = [cell[0] + snapped[0], cell[1] + snapped[1], cell[2] + snapped[2]];
        }
      }
    }
    // 地面交点（数学求交，避免额外网格）
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.z) > 1e-6) {
      const t = (this.floorZ - ray.origin.z) / ray.direction.z;
      if (t > 0) {
        const px = ray.origin.x + ray.direction.x * t;
        const py = ray.origin.y + ray.direction.y * t;
        pick.groundPoint = [px, py, this.floorZ];
        pick.ground = [Math.round(px), Math.round(py), Math.round(this.floorZ + 0.5)];
      }
    }
    return pick;
  }

  private updatePickFromClient(clientX: number, clientY: number): void {
    if (this.disposed) return;
    this.lastNdc = this.eventToNdc(clientX, clientY);
    this.pick = this.computePick(this.lastNdc);
    this.refreshHoverVisuals();
    this.notifyHover();
    this.dirty = true;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.canvas.ownerDocument.activeElement !== this.canvas) {
      try {
        this.canvas.focus({ preventScroll: true });
      } catch {
        /* 忽略 focus 失败 */
      }
    }
    this.pointerDown = { x: e.clientX, y: e.clientY, button: e.button, pointerId: e.pointerId };
    this.dragMoved = false;
    this.dragging = false;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.pointerDown && e.pointerId === this.pointerDown.pointerId && !this.dragMoved) {
      if (Math.hypot(e.clientX - this.pointerDown.x, e.clientY - this.pointerDown.y) > 4) {
        this.dragMoved = true;
        this.dragging = true;
        this.refreshHoverVisuals();
        this.notifyHover();
      }
    }
    this.updatePickFromClient(e.clientX, e.clientY);
  };

  private onPointerUp = (e: PointerEvent): void => {
    const down = this.pointerDown;
    const moved = this.dragMoved;
    this.pointerDown = null;
    this.dragging = false;
    this.dragMoved = false;
    if (down && down.pointerId === e.pointerId && !moved && (e.button === 0 || e.button === 2)) {
      this.lastNdc = this.eventToNdc(e.clientX, e.clientY);
      this.pick = this.computePick(this.lastNdc);
      this.refreshHoverVisuals();
      this.callbacks.onClick?.({
        pick: this.pick,
        button: e.button,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
      });
    }
    this.notifyHover();
  };

  private onPointerLeave = (): void => {
    if (this.pointerDown) return;
    this.lastNdc = null;
    this.pick = null;
    this.refreshHoverVisuals();
    this.notifyHover();
    this.dirty = true;
  };

  private onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onContextLost?.();
  };

  private onContextRestored = (): void => {
    this.callbacks.onContextRestored?.();
  };
}
