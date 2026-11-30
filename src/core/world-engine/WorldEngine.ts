import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { batchRigid } from './batch-rigid';
import { buildCoastalLand, CoastalWater, isDryGround } from './coastal-water';
import {
  WORLD_ZONES,
  type LightingPreset,
  type QualityTier,
  type WorldEngineAPI,
  type WorldEngineEventMap,
  type ZoneId,
  type ZoneScreenProjection,
} from './types';

type EventListener = (payload: never) => void;

interface SimAvatar {
  x: number;
  z: number;
  targetX: number;
  targetZ: number;
  speed: number;
  yaw: number;
  phase: number;
}

interface TrafficCar {
  mesh: THREE.Object3D;
  axis: 'x' | 'z';
  lanePos: number;
  dir: 1 | -1;
  pos: number;
  min: number;
  max: number;
  speed: number;
}

const CROWD_PALETTE = [
  '#ff4288',
  '#c42fed',
  '#38bdf8',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#a78bfa',
  '#22d3ee',
];

const CELL = 3.2;
const gridPos = (gx: number, gz: number): [number, number] => [
  (gx - 2.5) * CELL,
  (gz - 2.5) * CELL,
];

function detectAutoQuality(): QualityTier {
  if (typeof window === 'undefined') return 'balanced';
  const isMobile =
    window.innerWidth < 768 ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency || 4;
  if (isMobile) return cores >= 6 ? 'balanced' : 'lite';
  return cores >= 6 ? 'ultra' : 'balanced';
}

export class WorldEngine implements WorldEngineAPI {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private listeners = new Map<keyof WorldEngineEventMap, Set<EventListener>>();

  private quality: QualityTier = 'ultra';
  private lighting: LightingPreset = 'daylight';
  private rafId: number | null = null;
  private paused = false;
  private disposed = false;
  private clock = new THREE.Clock();
  private simTime = 0;
  private frameSamples: number[] = [];
  private p95Ms = 0;
  private paletteTextures = new Map<string, THREE.Texture>();

  // Lights & sky references for live lighting preset switching
  private hemiLight: THREE.HemisphereLight | null = null;
  private sunLight: THREE.DirectionalLight | null = null;
  private fillLight: THREE.DirectionalLight | null = null;
  private skyMat: THREE.ShaderMaterial | null = null;
  private ocean: CoastalWater | null = null;

  // Free 3D Orbit Camera state
  private camYaw = 0.78;
  private camPitch = 0.6;
  private camDist = 27.5;
  private camTarget = new THREE.Vector3(0.4, 0.8, 0.4);
  private targetCamYaw = 0.78;
  private targetCamPitch = 0.6;
  private targetCamDist = 27.5;
  private targetCamFocus = new THREE.Vector3(0.4, 0.8, 0.4);

  // Pointer interaction state
  private dragMode: 'none' | 'orbit' | 'pan' = 'none';
  private pointerDownPos = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  // Interactive zones
  private zoneHitMeshes: Array<{ zoneId: ZoneId; mesh: THREE.Object3D }> = [];
  private portalRings = new Map<ZoneId, THREE.Mesh>();
  private hoveredZone: ZoneId | null = null;
  private activeNearZone: ZoneId | null = null;

  // GLB loader cache
  private gltfLoader = new GLTFLoader();
  private modelCache = new Map<string, THREE.Group>();

  // Player avatar & live animated props
  private playerGroup: THREE.Group | null = null;
  private playerPos = new THREE.Vector3(-1.6, 0.08, 4.4);
  private playerYaw = Math.PI;
  private playerWalkPhase = 0;
  private keys = new Set<string>();
  private externalMove = { x: 0, y: 0 };
  private trafficCars: TrafficCar[] = [];
  private boats: THREE.Object3D[] = [];

  // Simulated multiplayer crowd (InstancedMesh)
  private crowdBodies: THREE.InstancedMesh | null = null;
  private crowdHeads: THREE.InstancedMesh | null = null;
  private simAvatars: SimAvatar[] = [];
  private dummy = new THREE.Object3D();

  // Telemetry & Auto-PerformanceGuard
  private frameCounter = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private lowFpsStreak = 0;
  private manualQualityLocked = false;
  private lastProjectionEmit = 0;

  // Bound DOM handlers
  private handleResizeBound = () => this.handleResize();
  private handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
  private handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
  private handlePointerUpBound = (e: PointerEvent) => this.onPointerUp(e);
  private handleWheelBound = (e: WheelEvent) => this.onWheel(e);
  private handleContextMenuBound = (e: MouseEvent) => e.preventDefault();
  private handleKeyDownBound = (e: KeyboardEvent) => this.onKeyDown(e);
  private handleKeyUpBound = (e: KeyboardEvent) => this.onKeyUp(e);

  async mount(
    canvas: HTMLCanvasElement,
    opts?: {
      quality?: 'auto' | QualityTier;
      lighting?: LightingPreset;
      crowdCount?: number;
    }
  ): Promise<void> {
    const t0 = performance.now();
    this.canvas = canvas;
    this.disposed = false;
    this.paused = false;

    this.quality =
      !opts?.quality || opts.quality === 'auto'
        ? detectAutoQuality()
        : opts.quality;
    this.lighting = opts?.lighting ?? 'daylight';

    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.quality !== 'lite',
      powerPreference: 'high-performance',
    });
    renderer.setSize(w, h, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2('#6fb7d1', 0.0055);
    this.scene = scene;

    // Subtle crisp IBL reflections for skyscraper glass
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.35;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(40, w / Math.max(1, h), 0.3, 280);
    this.camera = camera;
    this.resetCamera();
    this.camDist = this.targetCamDist;

    // Setup optional EffectComposer for Ultra subtle sun-glint Bloom
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.18, 0.55, 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.bloomPass = bloom;

    this.buildSkyDome(scene);
    this.buildLights(scene);
    this.buildCoastalGroundAndOcean(scene);
    this.buildZonePortals(scene);
    this.buildPlayer(scene);
    this.buildCrowd(scene, opts?.crowdCount ?? 28, 1);

    this.applyQualitySettings();
    this.applyLightingPreset();

    this.bindEvents(canvas);
    this.simTime = 0;
    this.clock.start();
    this.loop();

    await this.buildMergedCityFromGlbs(scene);
    if (this.disposed) return;

    this.emit('ready', {
      loadTimeMs: Math.round(performance.now() - t0),
      zoneCount: WORLD_ZONES.length,
      simulatedPlayers: this.simAvatars.length,
      quality: this.quality,
    });
  }

  unmount(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindEvents();
    this.ocean?.dispose();
    this.ocean = null;
    this.composer?.dispose();
    this.composer = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.canvas = null;
    this.modelCache.clear();
    this.paletteTextures.clear();
    this.trafficCars = [];
    this.boats = [];
    this.zoneHitMeshes = [];
    this.portalRings.clear();
  }

  setQuality(quality: QualityTier, reason: 'manual' | 'auto' = 'manual'): void {
    if (reason === 'manual') this.manualQualityLocked = true;
    if (this.quality === quality) return;
    this.quality = quality;
    this.applyQualitySettings();
    this.emit('qualityChanged', { quality, reason });
  }

  setLighting(preset: LightingPreset): void {
    this.lighting = preset;
    this.applyLightingPreset();
  }

  pause(): void {
    this.paused = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (this.disposed || !this.paused) return;
    this.paused = false;
    this.resetCamera();
    this.clock.getDelta();
    this.loop();
  }

  setCrowdCount(count: number, seed = 1): void {
    if (!this.scene) return;
    this.buildCrowd(this.scene, count, seed);
  }

  private overviewDistance() {
    const aspect = this.camera?.aspect ?? 1;
    return THREE.MathUtils.clamp(38 / Math.min(1, aspect), 38, 86);
  }

  resetCamera(): void {
    this.targetCamYaw = 0.78;
    this.targetCamPitch = 0.6;
    this.targetCamDist = this.overviewDistance();
    this.targetCamFocus.set(0.4, 0.8, 0.4);
  }

  setMoveInput(vector: { x: number; y: number }): void {
    this.externalMove = vector;
  }

  async flyToZone(
    zoneId: ZoneId,
    opts?: { diveIntoFeed?: boolean }
  ): Promise<void> {
    const zone = WORLD_ZONES.find((z) => z.id === zoneId);
    if (!zone) return;
    this.targetCamFocus.set(zone.position[0], 1.2, zone.position[2]);
    this.targetCamDist = opts?.diveIntoFeed ? 10.5 : 17;
    this.targetCamPitch = opts?.diveIntoFeed ? 0.38 : 0.56;

    await new Promise<void>((resolve) =>
      setTimeout(resolve, opts?.diveIntoFeed ? 420 : 350)
    );
  }

  on<K extends keyof WorldEngineEventMap>(
    event: K,
    listener: (payload: WorldEngineEventMap[K]) => void
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const fn = listener as EventListener;
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }

  private emit<K extends keyof WorldEngineEventMap>(
    event: K,
    payload: WorldEngineEventMap[K]
  ) {
    this.listeners.get(event)?.forEach((fn) => {
      (fn as (p: WorldEngineEventMap[K]) => void)(payload);
    });
  }

  private applyQualitySettings() {
    if (!this.renderer || !this.sunLight) return;
    this.ocean?.setQuality(this.quality);
    const dprCap =
      this.quality === 'ultra' ? 2 : this.quality === 'balanced' ? 1.5 : 1;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.renderer.setPixelRatio(dpr);

    const w = this.canvas?.clientWidth || window.innerWidth;
    const h = this.canvas?.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(dpr);
    this.composer?.setSize(w, h);

    if (this.quality === 'lite') {
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
    } else {
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      const mapSize = this.quality === 'ultra' ? 4096 : 1024;
      if (this.sunLight.shadow.mapSize.width !== mapSize) {
        this.sunLight.shadow.mapSize.set(mapSize, mapSize);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  private applyLightingPreset() {
    if (!this.scene || !this.hemiLight || !this.sunLight || !this.fillLight) return;

    if (this.lighting === 'golden') {
      this.hemiLight.color.set('#ffd7aa');
      this.hemiLight.groundColor.set('#3b2838');
      this.hemiLight.intensity = 0.48;
      this.sunLight.color.set('#ffae5c');
      this.sunLight.intensity = 3.6;
      this.sunLight.position.set(-34, 16, -20);
      this.fillLight.color.set('#818cf8');
      this.fillLight.intensity = 0.45;
      this.scene.fog = new THREE.FogExp2('#c98772', 0.005);
      this.skyMat?.uniforms.uTopColor.value.set('#282559');
      this.skyMat?.uniforms.uHorizonColor.value.set('#f49d6e');
      if (this.bloomPass) this.bloomPass.strength = 0.28;
    } else {
      this.hemiLight.color.set('#cfe8ff');
      this.hemiLight.groundColor.set('#443c35');
      this.hemiLight.intensity = 0.46;
      this.sunLight.color.set('#fff5e0');
      this.sunLight.intensity = 3.25;
      this.sunLight.position.set(-28, 30, -16);
      this.fillLight.color.set('#60a5fa');
      this.fillLight.intensity = 0.35;
      this.scene.fog = new THREE.FogExp2('#6fb7d1', 0.0045);
      this.skyMat?.uniforms.uTopColor.value.set('#2c7fb8');
      this.skyMat?.uniforms.uHorizonColor.value.set('#b8e3f2');
      if (this.bloomPass) this.bloomPass.strength = 0.15;
    }
    this.ocean?.setLighting(this.sunLight, this.lighting === 'golden');
  }

  private buildSkyDome(scene: THREE.Scene) {
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color('#2c7fb8') },
        uHorizonColor: { value: new THREE.Color('#b8e3f2') },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          float t = pow(clamp(h, 0.0, 1.0), 0.55);
          gl_FragColor = vec4(mix(uHorizonColor, uTopColor, t), 1.0);
        }
      `,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(180, 24, 16), skyMat);
    scene.add(dome);
    this.skyMat = skyMat;
  }

  private buildLights(scene: THREE.Scene) {
    const hemi = new THREE.HemisphereLight('#cfe8ff', '#443c35', 0.46);
    scene.add(hemi);
    this.hemiLight = hemi;

    const sun = new THREE.DirectionalLight('#fff5e0', 3.25);
    sun.position.set(-28, 30, -16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -26;
    sun.shadow.camera.right = 26;
    sun.shadow.camera.top = 26;
    sun.shadow.camera.bottom = -26;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 110;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.02;
    scene.add(sun);
    this.sunLight = sun;

    const fill = new THREE.DirectionalLight('#60a5fa', 0.35);
    fill.position.set(22, 14, 24);
    scene.add(fill);
    this.fillLight = fill;
  }

  private buildCoastalGroundAndOcean(scene: THREE.Scene) {
    // ── High-res PBR Procedural City Ground (Albedo + Roughness/Bump) ──
    const size = 2048;
    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const ctx = albedoCanvas.getContext('2d')!;

    // Urban concrete sidewalk base
    ctx.fillStyle = '#8d9299';
    ctx.fillRect(0, 0, size, size);

    // Micro concrete/sand noise grain
    for (let i = 0; i < 24000; i++) {
      const x = (i * 1973) % size;
      const y = (i * 3571) % size;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(x, y, 3, 3);
    }

    // Crisp sidewalk tile grid
    ctx.strokeStyle = 'rgba(0,0,0,0.1)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= size; i += 48) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }

    // Northwest Lush Park Lawn with diagonal walking paths
    ctx.fillStyle = '#4a7f42';
    ctx.fillRect(380, 380, 480, 480);
    ctx.strokeStyle = '#c9bda8';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(410, 410);
    ctx.lineTo(830, 830);
    ctx.moveTo(830, 410);
    ctx.lineTo(410, 830);
    ctx.stroke();

    // Rich Asphalt Road Markings under the cross-avenues (zebra crosswalks + double yellow)
    const roadX = 950;
    const roadY = 950;
    ctx.fillStyle = '#363b42';
    ctx.fillRect(420, roadY - 68, 920, 136);
    ctx.fillRect(roadX - 68, 420, 136, 920);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(420, roadY - 3); ctx.lineTo(roadX - 85, roadY - 3);
    ctx.moveTo(420, roadY + 3); ctx.lineTo(roadX - 85, roadY + 3);
    ctx.moveTo(roadX + 85, roadY - 3); ctx.lineTo(1320, roadY - 3);
    ctx.moveTo(roadX + 85, roadY + 3); ctx.lineTo(1320, roadY + 3);
    ctx.stroke();

    // Zebra crosswalk stripes
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let s = -48; s <= 48; s += 18) {
      ctx.fillRect(roadX - 82, roadY + s - 4, 24, 9);
      ctx.fillRect(roadX + 58, roadY + s - 4, 24, 9);
      ctx.fillRect(roadX + s - 4, roadY - 82, 9, 24);
      ctx.fillRect(roadX + s - 4, roadY + 58, 9, 24);
    }

    const landGeometry = buildCoastalLand(ctx);
    const albedoTex = new THREE.CanvasTexture(albedoCanvas);
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.anisotropy = 8;

    const land = new THREE.Mesh(
      landGeometry,
      new THREE.MeshStandardMaterial({
        map: albedoTex,
        bumpMap: albedoTex,
        bumpScale: 0.04,
        roughness: 0.86,
        metalness: 0.04,
      })
    );
    land.receiveShadow = true;
    scene.add(land);

    this.ocean = new CoastalWater(this.quality);
    scene.add(this.ocean.mesh);
  }

  private buildZonePortals(scene: THREE.Scene) {
    for (const z of WORLD_ZONES) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(z.triggerRadius - 0.28, z.triggerRadius, 32),
        new THREE.MeshBasicMaterial({
          color: z.accentColor,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.72,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(z.position[0], 0.09, z.position[2]);
      scene.add(ring);
      this.portalRings.set(z.id, ring);

      const hit = new THREE.Mesh(
        new THREE.CylinderGeometry(z.triggerRadius, z.triggerRadius, 8, 14),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(z.position[0], 4, z.position[2]);
      scene.add(hit);
      this.zoneHitMeshes.push({ zoneId: z.id, mesh: hit });
    }
  }

  private async loadModel(file: string): Promise<THREE.Group> {
    const cached = this.modelCache.get(file);
    if (cached) return cached.clone(true);
    const gltf = await this.gltfLoader.loadAsync(`/models/city-v1/${file}`);
    // Kenney embeds the same palette in many files. Only intern byte-identical
    // images with identical sampling and UV transforms.
    const parser = gltf.parser;
    for (const [index, def] of (parser.json.textures ?? []).entries()) {
      const view = parser.json.images?.[def.source]?.bufferView;
      if (view === undefined || !globalThis.crypto?.subtle) continue;
      const buffer = await parser.getDependency('bufferView', view);
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
      const tex: THREE.Texture = await parser.getDependency('texture', index);
      const imageKey = Array.from(bytes).join('.');
      gltf.scene.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mat = obj.material;
        if (!(mat instanceof THREE.MeshStandardMaterial) || mat.map?.source !== tex.source) return;
        const map = mat.map;
        const config = map.toJSON({ textures: {}, images: {} }) as unknown as Record<string, unknown>;
        for (const key of ['uuid', 'image', 'name', 'metadata']) delete config[key];
        const key = imageKey + JSON.stringify(config);
        const shared = this.paletteTextures.get(key);
        if (shared) mat.map = shared;
        else this.paletteTextures.set(key, map);
      });
    }
    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
        if (mat && mat.color) {
          // Detect bluish glass/window materials & boost PBR mirror-like skyscraper reflections!
          const hsl = { h: 0, s: 0, l: 0 };
          mat.color.getHSL(hsl);
          const isGlass = hsl.h > 0.48 && hsl.h < 0.68 && hsl.s > 0.18;
          if (isGlass) {
            mat.roughness = 0.12;
            mat.metalness = 0.45;
            mat.envMapIntensity = 1.85;
          } else {
            mat.roughness = Math.max(0.68, mat.roughness ?? 0.78);
            mat.metalness = Math.min(0.12, mat.metalness ?? 0.05);
          }
        }
      }
    });
    this.modelCache.set(file, gltf.scene);
    return gltf.scene.clone(true);
  }

  private async buildMergedCityFromGlbs(scene: THREE.Scene) {
    // Stage all static city objects into a temporary root, then merge by material!
    const staticRoot = new THREE.Group();

    const addStatic = async (
      file: string,
      x: number,
      z: number,
      scale = 1,
      rotY = 0,
      y = 0,
      tintHex?: string
    ) => {
      const m = await this.loadModel(file);
      if (tintHex) {
        const tint = new THREE.Color(tintHex);
        m.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            if (mesh.material && !Array.isArray(mesh.material)) {
              const cloned = mesh.material.clone() as THREE.MeshStandardMaterial;
              // Keep window glass crisp blue while tinting concrete/stone walls
              const hsl = { h: 0, s: 0, l: 0 };
              cloned.color.getHSL(hsl);
              const isGlass = hsl.h > 0.48 && hsl.h < 0.68 && hsl.s > 0.18;
              if (!isGlass) cloned.color.multiply(tint);
              mesh.material = cloned;
            }
          }
        });
      }
      m.position.set(x, y, z);
      m.scale.setScalar(scale);
      m.rotation.y = rotY;
      staticRoot.add(m);
    };

    // Seawall & Pier + Beach Umbrellas (also merged!)
    const seawallMat = new THREE.MeshStandardMaterial({ color: '#9ca3af', roughness: 0.8 });
    const seawallS = new THREE.Mesh(new THREE.BoxGeometry(19.6, 0.28, 0.45), seawallMat);
    seawallS.position.set(-1.5, 0.14, 5.1);
    staticRoot.add(seawallS);

    const seawallE = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.28, 17.5), seawallMat);
    seawallE.position.set(6.4, 0.14, -3.5);
    staticRoot.add(seawallE);

    const pierDeck = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.18, 8.4),
      new THREE.MeshStandardMaterial({ color: '#a47d59', roughness: 0.84 })
    );
    pierDeck.position.set(-1.6, 0.15, 10.0);
    staticRoot.add(pierDeck);
    const pileGeometry = new THREE.CylinderGeometry(0.08, 0.10, 1.7, 6);
    for (const z of [10.5, 12.2, 13.9]) {
      for (const x of [-2.30, -0.90]) {
        const pile = new THREE.Mesh(pileGeometry, pierDeck.material);
        pile.position.set(x, -0.62, z);
        staticRoot.add(pile);
      }
    }

    const umbrellaColors = ['#ec4899', '#38bdf8', '#facc15', '#f97316', '#ffffff'];
    const poleMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.4 });
    const umbrellaMats = umbrellaColors.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.65 })
    );
    const umbrellaCoords: Array<[number, number]> = [
      [-5.5, 8.2], [-4.4, 8.8], [0.8, 8.1], [2.4, 8.6], [4.3, 8.2],
      [5.5, 9.0], [8.8, 4.5], [9.2, 1.8], [8.9, -1.2], [9.4, -4.0],
    ];
    for (const [i, [ux, uz]] of umbrellaCoords.entries()) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.65, 6), poleMat);
      pole.position.set(ux, 0.32, uz);
      staticRoot.add(pole);
      const top = new THREE.Mesh(
        new THREE.ConeGeometry(0.42, 0.22, 8),
        umbrellaMats[i % umbrellaMats.length]
      );
      top.position.set(ux, 0.65, uz);
      staticRoot.add(top);
    }

    const tasks: Promise<void>[] = [];
    // Roads
    for (let i = 0; i <= 4; i++) {
      const [rx, rz] = gridPos(i, 2);
      tasks.push(
        addStatic(
          i === 2
            ? 'city-kit-roads__road-crossroad.glb'
            : 'city-kit-roads__road-straight.glb',
          rx,
          rz,
          3.2,
          i === 2 ? 0 : Math.PI / 2,
          0.02
        )
      );
      if (i !== 2) {
        const [vx, vz] = gridPos(2, i);
        tasks.push(addStatic('city-kit-roads__road-straight.glb', vx, vz, 3.2, 0, 0.02));
      }
    }

    // 21 Skyscrapers & Commercial/Residential Blocks
    const buildings: Array<[string, number, number, number, number, string?]> = [
      ['city-kit-commercial__building-skyscraper-b.glb', -1, 0, 1.85, 0, '#d9b99b'],
      ['city-kit-commercial__building-m.glb', -1, 1, 1.75, Math.PI / 2, '#c8d4e0'],
      ['city-kit-commercial__building-g.glb', -1, 3, 1.7, 0, '#d8c2a8'],
      ['city-kit-commercial__building-skyscraper-c.glb', 0, -1, 1.85, Math.PI / 2, '#cbd5e1'],
      ['city-kit-commercial__building-l.glb', 1, -1, 1.8, 0, '#e0c4a8'],
      ['city-kit-commercial__building-n.glb', 3, -1, 1.55, Math.PI, '#b8c8d8'],
      ['city-kit-commercial__building-skyscraper-d.glb', 0, 0, 1.95, 0, '#d6b48e'],
      ['city-kit-commercial__building-skyscraper-b.glb', 1, 0, 1.95, Math.PI / 2, '#e2e8f0'],
      ['city-kit-commercial__building-skyscraper-c.glb', 3, 0, 2.0, 0, '#9eb7cc'],
      ['city-kit-commercial__building-n.glb', 4, 0, 1.55, Math.PI, '#d6c1a7'],
      ['city-kit-commercial__building-l.glb', 0, 1, 1.85, Math.PI / 2, '#c9b09a'],
      ['city-kit-commercial__building-skyscraper-e.glb', 1, 1, 1.9, 0, '#dbe6f0'],
      ['city-kit-commercial__building-skyscraper-a.glb', 3, 1, 2.05, -Math.PI / 2, '#8faac2'],
      ['city-kit-commercial__building-m.glb', 4, 1, 1.85, 0, '#e3ccb2'],
      ['city-kit-suburban__building-type-b.glb', 0, 3, 1.75, 0, '#e5d4c0'],
      ['city-kit-commercial__building-j.glb', 1, 3, 1.55, 0, '#cfd8e3'],
      ['city-kit-commercial__building-i.glb', 3, 3, 1.75, Math.PI / 2, '#dcc3a5'],
      ['city-kit-commercial__building-g.glb', 4, 3, 1.8, 0, '#c2d1de'],
      ['city-kit-suburban__building-type-d.glb', 0, 4, 1.65, Math.PI / 2, '#f0dfd0'],
      ['city-kit-commercial__building-e.glb', 1, 4, 1.65, 0, '#d5c7b8'],
      ['city-kit-commercial__building-b.glb', 3, 4, 1.7, 0, '#c8d6e2'],
    ];
    for (const [file, gx, gz, sc, rot, tint] of buildings) {
      const [x, z] = gridPos(gx, gz);
      tasks.push(addStatic(file, x, z, sc, rot, 0.02, tint));
    }

    // Flora
    const flora: Array<[string, number, number, number]> = [
      ['nature-kit__tree_oak.glb', -7.2, -7.2, 1.5],
      ['nature-kit__tree_detailed.glb', -5.4, -7.8, 1.55],
      ['nature-kit__tree_pineRoundA.glb', -7.8, -5.0, 1.6],
      ['nature-kit__tree_oak.glb', -3.0, -3.5, 1.3],
      ['nature-kit__tree_detailed.glb', 0.2, -3.4, 1.35],
      ['nature-kit__tree_oak.glb', 3.4, -3.4, 1.3],
      ['nature-kit__tree_detailed.glb', -3.0, 3.0, 1.25],
      ['nature-kit__tree_oak.glb', 0.2, 3.0, 1.25],
      ['nature-kit__tree_detailed.glb', 3.4, 3.0, 1.25],
      ['nature-kit__tree_palmTall.glb', -6.5, 6.2, 1.45],
      ['nature-kit__tree_palmShort.glb', -4.2, 6.5, 1.45],
      ['nature-kit__tree_palmTall.glb', 1.2, 6.4, 1.45],
      ['nature-kit__tree_palmShort.glb', 3.6, 6.2, 1.45],
      ['nature-kit__tree_palmTall.glb', 5.8, 6.5, 1.45],
      ['nature-kit__tree_palmTall.glb', 7.4, 3.2, 1.45],
      ['nature-kit__tree_palmShort.glb', 7.6, 0.4, 1.45],
      ['nature-kit__tree_palmTall.glb', 7.4, -2.5, 1.45],
      ['nature-kit__tree_palmShort.glb', 7.5, -5.4, 1.45],
    ];
    for (const [i, [file, x, z, sc]] of flora.entries()) {
      tasks.push(addStatic(file, x, z, sc, i * 1.1, 0.02));
    }

    await Promise.all(tasks);
    if (this.disposed) return;

    batchRigid(staticRoot, true);
    scene.add(staticRoot);

    // Dynamic animated traffic cars & boats (kept separate from static batch)
    const carDefs: Array<[string, 'x' | 'z', number, 1 | -1, number, number]> = [
      ['car-kit__taxi.glb', 'x', -1.25, 1, -5.5, 2.6],
      ['car-kit__sedan.glb', 'x', -1.25, 1, 1.2, 2.3],
      ['car-kit__suv-luxury.glb', 'x', -1.95, -1, 4.5, 2.5],
      ['car-kit__sedan-sports.glb', 'z', -1.25, 1, -4.5, 3.0],
      ['car-kit__delivery.glb', 'z', -1.95, -1, 2.0, 2.1],
      ['car-kit__taxi.glb', 'z', -1.25, 1, 1.8, 2.4],
    ];
    for (const [file, axis, lanePos, dir, startPos, speed] of carDefs) {
      const mesh = await this.loadModel(file);
      batchRigid(mesh);
      mesh.scale.setScalar(0.48);
      mesh.rotation.y =
        axis === 'x'
          ? dir === 1
            ? Math.PI / 2
            : -Math.PI / 2
          : dir === 1
            ? 0
            : Math.PI;
      scene.add(mesh);
      this.trafficCars.push({
        mesh,
        axis,
        lanePos,
        dir,
        pos: startPos,
        min: -8.2,
        max: 5.5,
        speed,
      });
    }

    const boatDefs: Array<[string, number, number, number]> = [
      ['watercraft-kit__boat-sail-a.glb', 0.55, 14.1, 0.10],
      ['watercraft-kit__boat-speed-a.glb', -7.8, 14.4, 1.9],
      ['watercraft-kit__boat-sail-a.glb', 14.7, -2.5, -0.8],
    ];
    for (const [file, x, z, rot] of boatDefs) {
      const mesh = await this.loadModel(file);
      batchRigid(mesh);
      mesh.position.set(x, 0, z);
      mesh.scale.setScalar(0.75);
      mesh.rotation.y = rot;
      scene.add(mesh);
      this.ocean?.floatBoat(mesh, this.simTime);
      this.boats.push(mesh);
    }
  }

  private buildPlayer(scene: THREE.Scene) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.26, 0.42, 6, 10),
      new THREE.MeshStandardMaterial({
        color: '#ff4288',
        emissive: '#ff4288',
        emissiveIntensity: 0.25,
      })
    );
    body.position.y = 0.5;
    body.castShadow = true;
    group.add(body);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.16, 0.2),
      new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#38bdf8',
        emissiveIntensity: 0.7,
      })
    );
    visor.position.set(0, 0.68, 0.18);
    group.add(visor);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.56, 20),
      new THREE.MeshBasicMaterial({ color: '#fde047', side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    group.add(ring);

    group.position.copy(this.playerPos);
    scene.add(group);
    this.playerGroup = group;
  }

  private buildCrowd(scene: THREE.Scene, count: number, seed: number) {
    if (this.crowdBodies) scene.remove(this.crowdBodies);
    if (this.crowdHeads) scene.remove(this.crowdHeads);

    const safeCount = Math.max(0, Math.min(80, count));
    this.simAvatars = [];
    if (safeCount === 0) {
      this.crowdBodies = null;
      this.crowdHeads = null;
      return;
    }

    const bodies = new THREE.InstancedMesh(
      new THREE.CapsuleGeometry(0.2, 0.34, 4, 8),
      new THREE.MeshStandardMaterial({ roughness: 0.5 }),
      safeCount
    );
    const heads = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.16, 8, 8),
      new THREE.MeshStandardMaterial({ color: '#fde68a', roughness: 0.6 }),
      safeCount
    );

    let s = seed * 9301 + 49297;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };

    for (let i = 0; i < safeCount; i++) {
      const zone = WORLD_ZONES[i % WORLD_ZONES.length];
      const angle = rand() * Math.PI * 2;
      const dist = 1.2 + rand() * (zone.id === 'beach' ? 0.55 : 3.5);
      const x = zone.position[0] + Math.cos(angle) * dist;
      const z = zone.position[2] + Math.sin(angle) * dist;
      bodies.setColorAt(
        i,
        new THREE.Color(CROWD_PALETTE[i % CROWD_PALETTE.length] ?? '#38bdf8')
      );
      this.simAvatars.push({
        x,
        z,
        targetX: x,
        targetZ: z,
        speed: 1.1 + rand() * 1.1,
        yaw: rand() * Math.PI * 2,
        phase: rand() * Math.PI * 2,
      });
    }
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;

    scene.add(bodies, heads);
    this.crowdBodies = bodies;
    this.crowdHeads = heads;
  }

  private loop = () => {
    if (this.disposed || this.paused) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    this.simTime += dt;
    const elapsed = this.simTime;
    this.frameSamples.push(rawDt * 1000);
    if (this.frameSamples.length > 120) this.frameSamples.shift();

    this.ocean?.update(elapsed);

    this.updatePlayer(dt);
    this.updateCrowd(dt, elapsed);
    this.updateTrafficAndBoats(dt, elapsed);
    this.updateCamera(dt);

    if (this.renderer && this.scene && this.camera) {
      if (this.quality === 'ultra' && this.composer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      this.frameCounter++;
      this.fpsAccum += rawDt;
      if (this.fpsAccum >= 0.5) {
        this.currentFps = Math.round(this.frameCounter / this.fpsAccum);
        const samples = [...this.frameSamples].sort((a, b) => a - b);
        this.p95Ms = samples[Math.ceil(samples.length * 0.95) - 1];
        this.frameCounter = 0;
        this.fpsAccum = 0;

        // Auto-PerformanceGuard: step down if sustained < 28 FPS on un-locked device
        if (!this.manualQualityLocked && this.currentFps < 28) {
          this.lowFpsStreak++;
          if (this.lowFpsStreak >= 6) {
            this.lowFpsStreak = 0;
            if (this.quality === 'ultra') this.setQuality('balanced', 'auto');
            else if (this.quality === 'balanced') this.setQuality('lite', 'auto');
          }
        } else {
          this.lowFpsStreak = 0;
        }
      }

      if (elapsed - this.lastProjectionEmit >= 0.05) {
        this.lastProjectionEmit = elapsed;
        this.emitProjections();
      }
    }
  };

  private updatePlayer(dt: number) {
    if (!this.playerGroup) return;
    let mx = this.externalMove.x;
    let mz = this.externalMove.y;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;

    const len = Math.hypot(mx, mz);
    if (len > 0.01) {
      mx /= len;
      mz /= len;
      const sin = Math.sin(this.camYaw);
      const cos = Math.cos(this.camYaw);
      const wx = mx * cos + mz * sin;
      const wz = -mx * sin + mz * cos;
      const speed = 6.5;
      const nextX = THREE.MathUtils.clamp(this.playerPos.x + wx * speed * dt, -10, 10);
      const nextZ = THREE.MathUtils.clamp(this.playerPos.z + wz * speed * dt, -9, 10);
      if (isDryGround(nextX, this.playerPos.z)) this.playerPos.x = nextX;
      if (isDryGround(this.playerPos.x, nextZ)) this.playerPos.z = nextZ;

      this.playerYaw = Math.atan2(wx, wz);
      this.playerWalkPhase += dt * 14;
      this.playerGroup.position.set(
        this.playerPos.x,
        0.08 + Math.abs(Math.sin(this.playerWalkPhase)) * 0.14,
        this.playerPos.z
      );
      this.playerGroup.rotation.y = this.playerYaw;
    } else {
      this.playerGroup.position.set(this.playerPos.x, 0.08, this.playerPos.z);
    }

    let nearest: ZoneId | null = null;
    for (const z of WORLD_ZONES) {
      const d = Math.hypot(
        this.playerPos.x - z.position[0],
        this.playerPos.z - z.position[2]
      );
      if (d <= z.triggerRadius) {
        nearest = z.id;
        break;
      }
    }
    if (nearest !== this.activeNearZone) {
      this.activeNearZone = nearest;
      this.emit('nearZone', { zoneId: nearest });
    }
  }

  private updateCrowd(dt: number, elapsed: number) {
    if (!this.crowdBodies || !this.crowdHeads) return;
    for (let i = 0; i < this.simAvatars.length; i++) {
      const a = this.simAvatars[i];
      const dx = a.targetX - a.x;
      const dz = a.targetZ - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.5) {
        const nextZone = WORLD_ZONES[(i + Math.floor(elapsed * 0.25)) % WORLD_ZONES.length];
        const angle = (i * 1.9 + elapsed) % (Math.PI * 2);
        const radius = nextZone.id === 'beach' ? 1.6 : 1.5 + (i % 3);
        a.targetX = nextZone.position[0] + Math.cos(angle) * radius;
        a.targetZ = nextZone.position[2] + Math.sin(angle) * radius;
      } else {
        const step = Math.min(dist, a.speed * dt);
        a.x += (dx / dist) * step;
        a.z += (dz / dist) * step;
        a.yaw = Math.atan2(dx, dz);
      }

      const bob = Math.abs(Math.sin(elapsed * 7 + a.phase)) * 0.08;
      this.dummy.position.set(a.x, 0.4 + bob, a.z);
      this.dummy.rotation.set(0, a.yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.crowdBodies.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(a.x, 0.72 + bob, a.z);
      this.dummy.updateMatrix();
      this.crowdHeads.setMatrixAt(i, this.dummy.matrix);
    }
    this.crowdBodies.instanceMatrix.needsUpdate = true;
    this.crowdHeads.instanceMatrix.needsUpdate = true;
  }

  private updateTrafficAndBoats(dt: number, elapsed: number) {
    for (const car of this.trafficCars) {
      car.pos += car.dir * car.speed * dt;
      if (car.pos > car.max) car.pos = car.min;
      if (car.pos < car.min) car.pos = car.max;
      if (car.axis === 'x') {
        car.mesh.position.set(car.pos, 0.05, car.lanePos);
      } else {
        car.mesh.position.set(car.lanePos, 0.05, car.pos);
      }
    }
    for (const boat of this.boats) this.ocean?.floatBoat(boat, elapsed);
    for (const [zoneId, ring] of this.portalRings.entries()) {
      const isHighlight = zoneId === this.hoveredZone || zoneId === this.activeNearZone;
      const s = isHighlight ? 1.08 + Math.sin(elapsed * 6) * 0.04 : 1.0;
      ring.scale.set(s, s, 1);
    }
  }

  private updateCamera(dt: number) {
    if (!this.camera) return;
    const lerpFactor = 1 - Math.exp(-8 * dt);
    this.camYaw += (this.targetCamYaw - this.camYaw) * lerpFactor;
    this.camPitch += (this.targetCamPitch - this.camPitch) * lerpFactor;
    this.camDist += (this.targetCamDist - this.camDist) * lerpFactor;
    this.camTarget.lerp(this.targetCamFocus, lerpFactor);

    const cx =
      this.camTarget.x +
      Math.sin(this.camYaw) * Math.cos(this.camPitch) * this.camDist;
    const cy = this.camTarget.y + Math.sin(this.camPitch) * this.camDist;
    const cz =
      this.camTarget.z +
      Math.cos(this.camYaw) * Math.cos(this.camPitch) * this.camDist;

    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.camTarget);
  }

  private emitProjections() {
    if (!this.camera || !this.canvas || !this.renderer) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const vec = new THREE.Vector3();
    const zones: ZoneScreenProjection[] = WORLD_ZONES.map((z) => {
      vec.set(z.position[0], z.labelHeight, z.position[2]).project(this.camera!);
      return {
        id: z.id,
        x: (vec.x * 0.5 + 0.5) * w,
        y: (-vec.y * 0.5 + 0.5) * h,
        visible: vec.z < 1,
      };
    });
    this.emit('projections', {
      zones,
      fps: this.currentFps,
      p95Ms: this.p95Ms,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    });
  }

  private pickZone(clientX: number, clientY: number): ZoneId | null {
    if (!this.canvas || !this.camera) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(
      this.zoneHitMeshes.map((z) => z.mesh),
      false
    );
    if (hits.length === 0) return null;
    const matched = this.zoneHitMeshes.find((z) => z.mesh === hits[0].object);
    return matched?.zoneId ?? null;
  }

  private onPointerDown(e: PointerEvent) {
    this.dragMode = e.button === 2 || e.shiftKey ? 'pan' : 'orbit';
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.lastPointer = { x: e.clientX, y: e.clientY };
  }

  private onPointerMove(e: PointerEvent) {
    if (this.dragMode !== 'none') {
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };

      if (this.dragMode === 'orbit') {
        this.targetCamYaw -= dx * 0.0065;
        this.targetCamPitch = Math.max(
          0.22,
          Math.min(1.32, this.targetCamPitch + dy * 0.0055)
        );
      } else {
        const panScale = this.camDist * 0.0014;
        const sin = Math.sin(this.camYaw);
        const cos = Math.cos(this.camYaw);
        this.targetCamFocus.x = Math.max(
          -12,
          Math.min(12, this.targetCamFocus.x - (dx * cos + dy * sin) * panScale)
        );
        this.targetCamFocus.z = Math.max(
          -12,
          Math.min(12, this.targetCamFocus.z - (-dx * sin + dy * cos) * panScale)
        );
      }
      return;
    }

    const picked = this.pickZone(e.clientX, e.clientY);
    if (picked !== this.hoveredZone) {
      this.hoveredZone = picked;
      if (this.canvas) {
        this.canvas.style.cursor = picked ? 'pointer' : 'grab';
      }
      this.emit('hoverZone', { zoneId: picked });
    }
  }

  private onPointerUp(e: PointerEvent) {
    if (this.dragMode === 'none') return;
    const wasOrbit = this.dragMode === 'orbit';
    this.dragMode = 'none';
    const moved = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y
    );
    if (wasOrbit && moved < 6) {
      const picked = this.pickZone(e.clientX, e.clientY);
      if (picked) {
        this.emit('enterZone', { zoneId: picked, trigger: 'click' });
      }
    }
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    this.targetCamDist = Math.max(
      9,
      Math.min(this.overviewDistance() + 10, this.targetCamDist + e.deltaY * 0.025)
    );
  }

  private onKeyDown(e: KeyboardEvent) {
    if (
      ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
        e.code
      )
    ) {
      this.keys.add(e.code);
    }
  }

  private onKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.code);
  }

  private handleResize() {
    if (!this.canvas || !this.renderer || !this.camera) return;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const atOverviewDistance = this.targetCamDist === this.overviewDistance();
    this.camera.aspect = w / Math.max(1, h);
    if (atOverviewDistance) this.targetCamDist = this.overviewDistance();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
  }

  private bindEvents(canvas: HTMLCanvasElement) {
    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);
    canvas.addEventListener('pointerdown', this.handlePointerDownBound);
    canvas.addEventListener('contextmenu', this.handleContextMenuBound);
    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    canvas.addEventListener('wheel', this.handleWheelBound, { passive: false });
  }

  private unbindEvents() {
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    this.canvas?.removeEventListener('pointerdown', this.handlePointerDownBound);
    this.canvas?.removeEventListener('contextmenu', this.handleContextMenuBound);
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    this.canvas?.removeEventListener('wheel', this.handleWheelBound);
  }
}
