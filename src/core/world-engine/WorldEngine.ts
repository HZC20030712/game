import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { AudioSynth } from './audio-synth';
import { batchRigid } from './batch-rigid';
import { buildBridge, type BridgeBuild } from './bridge';
import { generateCity, type CityGenResult } from './city-gen';
import { ColliderGrid } from './collider-grid';
import {
  CoastalWater,
  isDryGround,
  seabedHeight,
  shoreDistance,
} from './coastal-water';
import { TerrainMesh } from './terrain-mesh';
import { animateTripoRig, createTripoRig, type TripoRig } from './tripo-rig';
import { buildVenues, type VenueBuild } from './venues';
import {
  isOnBridgeDeck,
  PLAY_BOUNDS,
  SEA_LEVEL,
  surfaceHeight,
} from './world-layout';
import { CombatEconomySystem, type CombatTargetPed } from './combat-economy';
import { GradePass } from './grade-pass';
import {
  DayNightCycle,
  type DayNightState,
  type DayNightTargets,
} from './day-night';
import { PointerGestureRecognizer } from './gestures';
import {
  ArticulatedHumanoid,
  createSculptedHumanoidParts,
  MIAMI_INSTANCE_COLORS,
  MIAMI_PED_PALETTES,
  PLAYER_PALETTE,
  type HumanoidPoseMode,
} from './humanoid-mesh';
import {
  buildMiamiMap,
  type CityCollider,
  type MiamiMapResult,
  type SidewalkRoute,
  type WorldShop,
} from './miami-map';
import {
  PolicePursuitAI,
  WantedSystem,
  type WantedSnapshot,
} from './police-ai';
import { StreetTextureLibrary } from './street-textures';
import {
  WORLD_ZONES,
  type BoathouseDetailMode,
  type GameSignDescriptor,
  type GtaHudSnapshot,
  type LightingPreset,
  type MinimapBlip,
  type PedBubbleProjection,
  type QualityTier,
  type TextureMemoryReport,
  type WorldEngineAPI,
  type WorldEngineEventMap,
  type ZoneId,
  type ZoneScreenProjection,
} from './types';
import { VehicleManager, type VehicleControls } from './vehicle-physics';
import { WaterfrontDistrict, type PickableTarget } from './waterfront-district';

type EventListener = (payload: never) => void;

type PedBehaviorState = 'walk' | 'flee' | 'react' | 'down';

interface SimPedestrian {
  id: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  routeIdx: number;
  waypointIdx: number;
  dir: 1 | -1;
  speed: number;
  yaw: number;
  phase: number;
  phonePose: boolean;
  hp: number;
  state: PedBehaviorState;
  stateTimer: number;
  bubbleText?: string;
}

const PED_BUBBLES = [
  'Miami Vice vibes!',
  'Watch the paint!',
  'Ocean Drive is packed tonight',
  'Check out the Pier Arcade!',
  'Nice ride!',
  'Biscayne breeze feels great',
];

const FALLBACK_SIDEWALKS: SidewalkRoute[] = [
  [
    [-20, -24],
    [-20, -48],
    [-46, -48],
    [-46, -24],
  ],
  [
    [-12, -10],
    [-12, -32],
    [-32, -32],
    [-32, -10],
  ],
];

const PLAYER_SPAWN = { x: -14.0, y: 0.08, z: -22.8, yaw: 0.22 };
const PLAYER_RADIUS = 0.34;
const JUMP_VELOCITY = 5.4;
const GRAVITY = 16.5;
const MAX_WALK_GRADE = 1.4;

const MSAA_SAMPLES: Record<QualityTier, number> = {
  ultra: 4,
  balanced: 2,
  lite: 0,
};

function detectAutoQuality(): QualityTier {
  if (typeof window === 'undefined') return 'balanced';
  const isMobile =
    window.innerWidth < 768 ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency || 4;
  if (isMobile) return cores >= 6 ? 'balanced' : 'lite';
  return cores >= 6 ? 'ultra' : 'balanced';
}

function zoneGroundY(x: number, z: number): number {
  return Math.max(0, surfaceHeight(x, z));
}

function wrapAngleDiff(target: number, current: number): number {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class WorldEngine implements WorldEngineAPI {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gradePass: GradePass | null = null;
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

  // Lighting & environment
  private hemiLight: THREE.HemisphereLight | null = null;
  private sunLight: THREE.DirectionalLight | null = null;
  private ambientLight: THREE.AmbientLight | null = null;
  private skyMesh: THREE.Mesh<
    THREE.SphereGeometry,
    THREE.ShaderMaterial
  > | null = null;
  private ocean: CoastalWater | null = null;
  private streetTextures: StreetTextureLibrary | null = null;
  private waterfront: WaterfrontDistrict | null = null;
  private pendingBoathouseGame: GameSignDescriptor | null = null;
  private focusedBuildingId: string | null = null;

  // Unified 4x Miami core subsystems
  private miamiMap: MiamiMapResult | null = null;
  private terrain: TerrainMesh | null = null;
  private city: CityGenResult | null = null;
  private bridge: BridgeBuild | null = null;
  private venues: VenueBuild | null = null;
  /** Legacy core + generated city + venue colliders */
  private allColliders: CityCollider[] = [];
  private colliderGrid: ColliderGrid | null = null;
  private venueNight = 0;
  private dayNight: DayNightCycle | null = null;
  private dayNightState: DayNightState = {
    timeOfDay: 10.5,
    formattedTime: '10:30',
    phase: 'morning',
    nightFactor: 0,
    sunsetFactor: 0,
    exposure: 1,
  };
  private vehicles: VehicleManager | null = null;
  private wanted: WantedSystem | null = null;
  private policeAI: PolicePursuitAI | null = null;
  private wantedSnapshot: WantedSnapshot = {
    stars: 0,
    heat: 0,
    evasionProgress: 0,
    isEvading: false,
    isSirenActive: false,
    nearestPoliceDist: Infinity,
    activePursuers: 0,
    lastCrime: null,
  };
  private combat: CombatEconomySystem | null = null;
  private audio = new AudioSynth();

  // GTA Third-Person Over-the-Shoulder Camera state
  private camYaw = Math.PI;
  private camPitch = 0.24;
  private camDist = 4.6;
  private camTarget = new THREE.Vector3(PLAYER_SPAWN.x, 1.15, PLAYER_SPAWN.z);
  private targetCamYaw = Math.PI;
  private targetCamPitch = 0.24;
  private targetCamDist = 4.6;
  private targetCamFocus = new THREE.Vector3(
    PLAYER_SPAWN.x,
    1.15,
    PLAYER_SPAWN.z
  );
  private lastOrbitTime = -10;
  private manualCameraOverride = false;
  private currentFov = 46;
  private cameraShake = 0;

  // Pointer gestures & raycasting
  private gestures: PointerGestureRecognizer;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  // Interactive zones & boats
  private zoneHitMeshes: Array<{ zoneId: ZoneId; mesh: THREE.Object3D }> = [];
  private portalRingsMesh: THREE.InstancedMesh | null = null;
  private hoveredZone: ZoneId | null = null;
  private activeNearZone: ZoneId | null = null;
  private gltfLoader = new GLTFLoader();
  private modelCache = new Map<string, THREE.Group>();
  private boats: THREE.Object3D[] = [];

  // Player avatar & movement
  private playerHumanoid: ArticulatedHumanoid | null = null;
  private playerGroup: THREE.Group | null = null;
  private customPlayerModel: THREE.Group | null = null;
  private customCompanionDog: THREE.Group | null = null;
  private playerRig: TripoRig | null = null;
  private playerGaitBlend = 0;
  private customHeroNpcs: Array<{
    group: THREE.Group;
    baseX: number;
    baseZ: number;
    zMin: number;
    zMax: number;
    dir: 1 | -1;
    speed: number;
    phase: number;
    rig: TripoRig | null;
  }> = [];
  private playerPos = new THREE.Vector3(
    PLAYER_SPAWN.x,
    PLAYER_SPAWN.y,
    PLAYER_SPAWN.z
  );
  private playerYaw = 0;
  private playerJumpVel = 0;
  private playerGrounded = true;
  private keys = new Set<string>();
  private externalMove = { x: 0, y: 0 };

  // Living city pedestrians (6 sculpted InstancedMeshes = 6 Draw Calls; untinted head)
  private crowdTorso: THREE.InstancedMesh | null = null;
  private crowdHead: THREE.InstancedMesh | null = null;
  private crowdLeftArm: THREE.InstancedMesh | null = null;
  private crowdRightArm: THREE.InstancedMesh | null = null;
  private crowdLeftLeg: THREE.InstancedMesh | null = null;
  private crowdRightLeg: THREE.InstancedMesh | null = null;
  private simPeds: SimPedestrian[] = [];
  private dummy = new THREE.Object3D();
  private limbDummy = new THREE.Object3D();

  // Telemetry & HUD throttle
  private frameCounter = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private lowFpsStreak = 0;
  private manualQualityLocked = false;
  private sceneDrawCalls = 0;
  private sceneTriangles = 0;
  private lastProjectionEmit = 0;
  private lastHudEmit = 0;
  private lastHudSnapshot: GtaHudSnapshot | null = null;

  // Bound DOM handlers
  private readonly blurInput = () => {
    this.keys.clear();
    this.externalMove = { x: 0, y: 0 };
  };
  private handleResizeBound = () => this.handleResize();
  private handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
  private handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
  private handlePointerUpBound = (e: PointerEvent) => this.onPointerUp(e);
  private handlePointerCancelBound = (e: PointerEvent) =>
    this.onPointerCancel(e);
  private handleWheelBound = (e: WheelEvent) => this.onWheel(e);
  private handleContextMenuBound = (e: MouseEvent) => e.preventDefault();
  private handleKeyDownBound = (e: KeyboardEvent) => this.onKeyDown(e);
  private handleKeyUpBound = (e: KeyboardEvent) => this.onKeyUp(e);

  constructor() {
    this.gestures = new PointerGestureRecognizer({
      onOrbit: (dx, dy) => {
        this.lastOrbitTime = this.simTime;
        this.manualCameraOverride = false;
        this.targetCamYaw -= dx * 0.0062;
        this.targetCamPitch = THREE.MathUtils.clamp(
          this.targetCamPitch + dy * 0.0048,
          0.06,
          1.15
        );
      },
      onPan: () => {
        // Keep GTA over-the-shoulder camera anchored on the player/car
      },
      onPinchZoom: (deltaDist) => {
        this.targetCamDist = THREE.MathUtils.clamp(
          this.targetCamDist - deltaDist * 0.04,
          3.2,
          14.0
        );
      },
      onTap: (x, y) => this.handleTap(x, y),
      onHover: (x, y) => this.handleHover(x, y),
    });
  }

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
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#b8e3f2', 120, 380);
    this.scene = scene;

    // Subtle crisp IBL reflections for glass & sports cars
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    // Driven per time-of-day by DayNightCycle (keyframe envIntensity)
    scene.environmentIntensity = 0.12;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      46,
      w / Math.max(1, h),
      0.14,
      4200
    );
    this.camera = camera;

    // Post-processing (all tiers): HDR scene -> [bloom, Ultra only] -> grade.
    // Lite keeps the grade too so auto-downgrades don't change the look.
    // MSAA render target: the canvas' own antialias flag does not apply to
    // composer targets, so without samples the graded tiers were aliased.
    const composerTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: MSAA_SAMPLES[this.quality],
    });
    const composer = new EffectComposer(renderer, composerTarget);
    const renderPass = new RenderPass(scene, camera);
    const origRenderPass = renderPass.render.bind(renderPass);
    renderPass.render = (...args) => {
      origRenderPass(...args);
      this.sceneDrawCalls = renderer.info.render.calls;
      this.sceneTriangles = renderer.info.render.triangles;
    };
    composer.addPass(renderPass);
    // Threshold above sunlit albedo so only real highlights (neon, lamps,
    // sun glints) bloom; daytime facades no longer haze over.
    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.08, 0.4, 1.0);
    composer.addPass(bloom);
    const grade = new GradePass();
    composer.addPass(grade);
    this.composer = composer;
    this.bloomPass = bloom;
    this.gradePass = grade;

    // 1. Lights & 24h Day/Night Cycle + Sky Dome
    this.buildLights(scene);
    this.dayNight = new DayNightCycle({
      startHour: this.lighting === 'golden' ? 18.25 : 10.5,
      hoursPerSecond: 0.045,
    });
    this.skyMesh = this.dayNight.createSkyDome();
    scene.add(this.skyMesh);

    // 2. Expanded 4x Coastal Ground & Turquoise Ocean
    this.buildCoastalGroundAndOcean(scene);

    // 3. Unified 4x 80s Miami Metropolis (single unified material/texture pipeline!)
    this.miamiMap = buildMiamiMap(scene);

    // 3b. Open world: generated districts, Palmera Key bridge, game venues
    this.city = generateCity();
    scene.add(this.city.root);
    this.bridge = buildBridge();
    scene.add(this.bridge.root);
    this.venues = buildVenues();
    scene.add(this.venues.root);
    this.allColliders = [
      ...this.miamiMap.colliders,
      ...this.city.colliders,
      ...this.venues.colliders,
    ];
    this.colliderGrid = new ColliderGrid(this.allColliders);
    const allLanes = [...this.miamiMap.lanes, ...this.city.lanes];
    const allShops = [...this.miamiMap.shops, ...this.city.shops];

    // 4. Preserved SE Waterfront Pier Boathouse (D1 game portal) + Zone Portals
    this.buildWaterfrontDistrict(scene);
    this.buildZonePortals(scene);

    // 5. Player Avatar on Ocean Drive sidewalk facing sunlit boulevard & beach
    this.playerPos.set(PLAYER_SPAWN.x, PLAYER_SPAWN.y, PLAYER_SPAWN.z);
    this.playerYaw = PLAYER_SPAWN.yaw;
    this.buildPlayer(scene);

    // 6. Combat & Cash Economy System
    this.combat = new CombatEconomySystem(scene, { startingCash: 250 });
    this.combat.setShops(allShops);
    this.combat.seedStreetStashes([
      { x: -16.5, z: -15.5, amount: 75 },
      { x: -24.0, z: -26.5, amount: 100 },
      { x: -36.5, z: -28.0, amount: 120 },
      { x: -49.5, z: -42.0, amount: 150 },
      { x: -62.0, z: -28.0, amount: 100 },
      { x: -18.5, z: -9.5, amount: 80 },
    ]);

    // 7. Wanted System & Vehicle Physics + Police Pursuit AI
    this.wanted = new WantedSystem({
      onWantedChanged: (newStars, oldStars) => {
        if (newStars > oldStars) {
          this.audio.playWantedUp();
          this.combat?.showToast(
            `★`.repeat(newStars) + ` WANTED LEVEL ${newStars}`
          );
        } else if (newStars === 0 && oldStars > 0) {
          this.combat?.showToast('Wanted Level Cleared!');
        }
      },
    });

    this.vehicles = new VehicleManager(scene, {
      colliders: this.allColliders,
      lanes: allLanes,
      isDryGround,
      heightAt: surfaceHeight,
      worldBounds: PLAY_BOUNDS,
      totalCars: 22,
      policeCount: 4,
      heroSpawnHint: { x: -14.8, z: -21.5 },
      onCollision: (intensity, _pos, vehicleId, otherId) => {
        const active = this.vehicles?.getActiveVehicle();
        if (active && (active.id === vehicleId || active.id === otherId)) {
          if (intensity > 0.12) {
            this.audio.playCollision(intensity);
            this.cameraShake = Math.min(
              0.45,
              this.cameraShake + intensity * 0.3
            );
          }
        }
      },
      onPoliceRam: (intensity) => {
        this.wanted?.reportCrime('police_ram');
        this.audio.playCollision(Math.max(0.4, intensity));
        this.cameraShake = Math.min(0.5, this.cameraShake + 0.25);
      },
    });

    this.policeAI = new PolicePursuitAI(this.vehicles, this.wanted, {
      colliders: this.allColliders,
      lanes: allLanes,
    });

    // 8. Living Miami Pedestrians on 4x Sidewalks
    this.buildCrowd(scene, opts?.crowdCount ?? 44, 1);

    // Sync initial lighting & quality
    this.applyQualitySettings();
    this.dayNightState = this.dayNight.setTimeOfDay(
      this.lighting === 'golden' ? 18.25 : 10.5,
      this.getDayNightTargets()
    );
    this.snapCameraBehindPlayer();

    this.bindEvents(canvas);
    this.simTime = 0;
    this.clock.start();
    this.loop();

    // Async load GLB vehicles + ocean boats + custom Tripo characters without blocking initial frame
    await Promise.all([
      this.vehicles.init(),
      this.loadOceanBoats(scene),
      this.loadCustomTripoCharacters(scene),
    ]);
    if (this.disposed) return;

    this.emit('ready', {
      loadTimeMs: Math.round(performance.now() - t0),
      zoneCount: WORLD_ZONES.length,
      simulatedPlayers: this.simPeds.length,
      quality: this.quality,
    });
    this.emitHud(true);
  }

  unmount(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindEvents();
    this.audio.dispose();
    this.gestures.reset();
    this.vehicles?.dispose();
    this.vehicles = null;
    this.policeAI = null;
    this.wanted = null;
    this.combat?.dispose();
    this.combat = null;
    this.dayNight?.dispose();
    this.dayNight = null;
    this.miamiMap?.dispose();
    this.miamiMap = null;
    this.city?.dispose();
    this.city = null;
    this.bridge?.dispose();
    this.bridge = null;
    this.venues?.dispose();
    this.venues = null;
    this.terrain?.dispose();
    this.terrain = null;
    this.allColliders = [];
    this.colliderGrid = null;
    this.disposeCrowd();
    this.playerHumanoid?.dispose();
    this.playerHumanoid = null;
    this.customPlayerModel = null;
    this.customCompanionDog?.removeFromParent();
    this.customCompanionDog = null;
    for (const npc of this.customHeroNpcs) npc.group.removeFromParent();
    this.customHeroNpcs = [];
    this.playerRig = null;
    this.waterfront?.dispose();
    this.waterfront = null;
    this.streetTextures?.dispose();
    this.streetTextures = null;
    this.ocean?.dispose();
    this.ocean = null;
    this.composer?.dispose();
    this.composer = null;
    this.gradePass = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.canvas = null;
    this.modelCache.clear();
    this.boats = [];
    this.zoneHitMeshes = [];
    if (this.portalRingsMesh) {
      this.portalRingsMesh.geometry.dispose();
      (this.portalRingsMesh.material as THREE.Material).dispose();
      this.portalRingsMesh = null;
    }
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
    this.setTimeOfDay(preset === 'golden' ? 18.25 : 10.5);
  }

  pause(): void {
    this.blurInput();
    this.audio.suspend();
    this.paused = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (this.disposed || !this.paused) return;
    this.paused = false;
    this.audio.resume();
    this.clock.getDelta();
    this.loop();
  }

  setCrowdCount(count: number, seed = 1): void {
    if (!this.scene) return;
    this.buildCrowd(this.scene, count, seed);
  }

  resetCamera(): void {
    this.manualCameraOverride = false;
    this.setFocusedBuilding(null);
    this.snapCameraBehindPlayer();
  }

  focusStreetCorner(): void {
    this.manualCameraOverride = true;
    this.targetCamFocus.set(-1.1, 1.0, 6.2);
    this.targetCamYaw = Math.PI + 0.16;
    this.targetCamPitch = 0.18;
    this.targetCamDist = 6.9;
  }

  focusBoathouse(): void {
    this.manualCameraOverride = true;
    this.targetCamFocus.set(0.15, 1.05, 6.95);
    this.targetCamYaw = -0.92;
    this.targetCamPitch = 0.24;
    this.targetCamDist = 5.8;
    this.setFocusedBuilding('boathouse-01');
  }

  setBoathouseGame(desc: GameSignDescriptor | null): void {
    this.pendingBoathouseGame = desc;
    this.waterfront?.setGameSignDescriptor(desc);
  }

  setBoathouseDetailMode(mode: BoathouseDetailMode): void {
    this.waterfront?.setDetailMode(mode);
  }

  setBoathouseOpen(open: boolean): void {
    this.waterfront?.setOpen(open);
  }

  ringPierBell(): { accepted: boolean; message: string } {
    if (!this.waterfront) {
      return { accepted: false, message: 'Pier not loaded yet' };
    }
    return this.waterfront.ringBell();
  }

  getTextureMemoryReport(): TextureMemoryReport {
    const base = this.streetTextures?.getMemoryReport() ?? {
      totalDownloadBytes: 0,
      totalGpuBytes: 0,
      entries: [],
    };
    const signEntry = this.waterfront?.getSignMemoryEntry();
    if (!signEntry) return base;
    return {
      totalDownloadBytes: base.totalDownloadBytes + signEntry.downloadBytes,
      totalGpuBytes: base.totalGpuBytes + signEntry.gpuBytes,
      entries: [...base.entries, signEntry],
    };
  }

  getSimTime(): number {
    return this.simTime;
  }

  setMoveInput(vector: { x: number; y: number }): void {
    this.externalMove = vector;
  }

  // ── GTA Actions & Debug API ──

  triggerCarjack(): boolean {
    if (this.paused || !this.vehicles) return false;
    this.audio.unlock();
    const active = this.vehicles.getActiveVehicle();
    if (active) {
      const exit = this.vehicles.exitVehicle();
      if (exit) {
        this.playerPos.set(exit.x, 0.08, exit.z);
        this.playerYaw = exit.heading;
        this.playerJumpVel = 0;
        this.playerGrounded = true;
        if (this.playerGroup) {
          this.playerGroup.visible = true;
          this.playerGroup.position.copy(this.playerPos);
          this.playerGroup.rotation.y = this.playerYaw;
        }
        this.audio.playCarDoor();
        this.manualCameraOverride = false;
        this.emitHud(true);
        return true;
      }
      return false;
    }

    const nearest = this.vehicles.findNearestCar(
      { x: this.playerPos.x, z: this.playerPos.z },
      4.2
    );
    if (!nearest) {
      this.combat?.showToast('No vehicle nearby');
      this.emitHud(true);
      return false;
    }

    const entered = this.vehicles.enterVehicle(nearest.id);
    if (!entered) return false;

    this.audio.playCarDoor();
    if (this.playerGroup) this.playerGroup.visible = false;
    this.playerPos.set(entered.state.x, 0.08, entered.state.z);
    this.playerYaw = entered.state.heading;
    this.manualCameraOverride = false;
    this.lastOrbitTime = -10;

    if (entered.wasOccupied || entered.state.isPolice) {
      this.wanted?.reportCrime('carjack');
      this.combat?.showToast(`Hijacked ${entered.state.label}!`);
    } else {
      this.combat?.showToast(`Driving ${entered.state.label}`);
    }
    this.emitHud(true);
    return true;
  }

  triggerPunch(): boolean {
    if (this.paused || !this.combat) return false;
    if (this.vehicles?.getActiveVehicle()) return false;
    this.audio.unlock();

    const targets: CombatTargetPed[] = this.simPeds
      .filter((p) => p.state !== 'down')
      .map((p) => ({
        id: p.id,
        x: p.x,
        z: p.z,
        hp: p.hp,
        isDown: p.state === 'down',
        onHit: (info) => {
          p.hp = Math.max(0, p.hp - info.damage);
          p.vx = info.knockbackX * 5.2;
          p.vz = info.knockbackZ * 5.2;
          if (info.defeated || p.hp <= 0) {
            p.state = 'down';
            p.stateTimer = 8.0;
          } else {
            p.state = 'react';
            p.stateTimer = 0.55;
          }
          // Alert nearby pedestrians to flee
          for (const other of this.simPeds) {
            if (other.id === p.id || other.state === 'down') continue;
            if (Math.hypot(other.x - p.x, other.z - p.z) < 7.5) {
              other.state = 'flee';
              other.stateTimer = 5.0;
            }
          }
        },
      }));

    const result = this.combat.triggerPunch(
      this.playerPos.x,
      this.playerPos.z,
      this.playerYaw,
      targets,
      {
        onCrime: () => {
          this.wanted?.reportCrime('assault');
        },
        onPunchSfx: (hit) => {
          this.audio.playPunch(hit);
          if (hit) {
            this.cameraShake = Math.min(0.22, this.cameraShake + 0.12);
          }
        },
      }
    );

    this.emitHud(true);
    return result.performed;
  }

  triggerInteract(): boolean {
    if (this.paused) return false;
    this.audio.unlock();

    if (this.combat) {
      const snap = this.combat.getSnapshot();
      if (snap.nearbyShop) {
        const res = this.combat.interactWithNearbyShop({
          onRespray: () => {
            const active = this.vehicles?.getActiveVehicle();
            this.wanted?.clearWanted();
            if (active) {
              this.vehicles?.resprayActiveCar();
            } else {
              this.combat?.heal(100);
            }
            return true;
          },
          onUpgrade: () => {
            // Upgrade effects applied automatically via combat.getSprintMultiplier() / melee damage
          },
          onLaunchArcade: (shop) => {
            const zoneId: ZoneId =
              shop.id === 'pier-arcade' ? 'beach' : 'racing';
            this.emit('enterZone', { zoneId, trigger: 'arcade' });
          },
          onCashSfx: () => this.audio.playCash(),
          onRespraySfx: () => this.audio.playRespray(),
        });
        this.emitHud(true);
        return res.success;
      }
    }

    if (this.activeNearZone) {
      this.emit('enterZone', { zoneId: this.activeNearZone, trigger: 'walk' });
      return true;
    }

    return false;
  }

  cycleTimeOfDay(): void {
    if (!this.dayNight) return;
    this.dayNightState = this.dayNight.cyclePreset(this.getDayNightTargets());
    this.emitHud(true);
  }

  setTimeOfDay(hour: number): void {
    if (!this.dayNight) return;
    this.dayNightState = this.dayNight.setTimeOfDay(
      hour,
      this.getDayNightTargets()
    );
    this.emitHud(true);
  }

  toggleMute(): boolean {
    this.audio.unlock();
    const muted = this.audio.toggleMute();
    this.emitHud(true);
    return muted;
  }

  toggleMusic(): boolean {
    this.audio.unlock();
    const enabled = this.audio.toggleMusic();
    this.emitHud(true);
    return enabled;
  }

  addCash(amount: number): void {
    this.combat?.addCash(amount, `+$${Math.round(amount)}`);
    this.audio.playCash();
    this.emitHud(true);
  }

  getHudState(): GtaHudSnapshot {
    return this.buildHudSnapshot();
  }

  async flyToZone(
    zoneId: ZoneId,
    opts?: { diveIntoFeed?: boolean }
  ): Promise<void> {
    const zone = WORLD_ZONES.find((z) => z.id === zoneId);
    if (!zone) return;
    this.manualCameraOverride = true;
    this.targetCamFocus.set(
      zone.position[0],
      zoneGroundY(zone.position[0], zone.position[2]) + 1.2,
      zone.position[2]
    );
    this.targetCamDist = opts?.diveIntoFeed ? 10.5 : 17;
    this.targetCamPitch = opts?.diveIntoFeed ? 0.38 : 0.56;

    await new Promise<void>((resolve) =>
      setTimeout(resolve, opts?.diveIntoFeed ? 360 : 280)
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

  private getDayNightTargets(): DayNightTargets {
    return {
      scene: this.scene!,
      sunLight: this.sunLight!,
      hemiLight: this.hemiLight!,
      ambientLight: this.ambientLight ?? undefined,
      skyMaterial: this.skyMesh?.material,
      ocean: this.ocean,
      neonMaterials: this.miamiMap?.neonMaterials,
      streetLights: this.miamiMap?.streetLights,
      focus: this.playerPos,
      onNightFactor: (night) => {
        this.miamiMap?.setNight(night);
        this.city?.setNight(night);
        if (this.bridge) {
          this.bridge.lampMaterial.emissiveIntensity = 0.12 + night * 2.6;
          this.bridge.cableMaterial.emissiveIntensity = night * 0.45;
        }
        if (this.venues) {
          for (const m of this.venues.neon) {
            m.emissiveIntensity = 0.35 + night * 1.6;
          }
        }
        this.venueNight = night;
        this.vehicles?.setNightFactor(night);
        if (this.bloomPass) {
          this.bloomPass.strength = 0.06 + night * 0.34;
        }
      },
    };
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
    if (this.bloomPass) this.bloomPass.enabled = this.quality === 'ultra';
    if (this.composer) {
      const samples = MSAA_SAMPLES[this.quality];
      for (const rt of [
        this.composer.renderTarget1,
        this.composer.renderTarget2,
      ]) {
        if (rt.samples !== samples) {
          rt.samples = samples;
          rt.dispose();
        }
      }
    }

    if (this.quality === 'lite') {
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
    } else {
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      const mapSize = this.quality === 'ultra' ? 2048 : 1024;
      if (this.sunLight.shadow.mapSize.width !== mapSize) {
        this.sunLight.shadow.mapSize.set(mapSize, mapSize);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  private buildLights(scene: THREE.Scene) {
    const hemi = new THREE.HemisphereLight('#cfe8ff', '#443c35', 0.65);
    scene.add(hemi);
    this.hemiLight = hemi;

    const ambient = new THREE.AmbientLight('#ffffff', 0.22);
    scene.add(ambient);
    this.ambientLight = ambient;

    const sun = new THREE.DirectionalLight('#fff5e0', 3.0);
    sun.position.set(-28, 42, -16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -42;
    sun.shadow.camera.right = 42;
    sun.shadow.camera.top = 42;
    sun.shadow.camera.bottom = -42;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 160;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    scene.add(sun);
    scene.add(sun.target);
    this.sunLight = sun;
  }

  private buildCoastalGroundAndOcean(scene: THREE.Scene) {
    // Whole-world heightfield terrain (mountains, snow, beaches, island)
    this.terrain = new TerrainMesh();
    scene.add(this.terrain.root);
    scene.traverse((o) => {
      if (o instanceof THREE.Light) o.layers.enable(11);
    });
    this.ocean = new CoastalWater(this.quality);
    scene.add(this.ocean.mesh);
  }

  private buildWaterfrontDistrict(scene: THREE.Scene) {
    this.streetTextures = new StreetTextureLibrary();
    this.waterfront = new WaterfrontDistrict(this.streetTextures, (snap) => {
      this.emit('boathouseState', snap);
    });
    if (this.pendingBoathouseGame) {
      this.waterfront.setGameSignDescriptor(this.pendingBoathouseGame);
    }
    scene.add(this.waterfront.root);
    this.emit('boathouseState', this.waterfront.getStateSnapshot());
  }

  private buildZonePortals(scene: THREE.Scene) {
    const ringGeo = new THREE.RingGeometry(0.9, 1.0, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
    });
    const instancedRings = new THREE.InstancedMesh(
      ringGeo,
      ringMat,
      WORLD_ZONES.length
    );

    WORLD_ZONES.forEach((z, idx) => {
      this.dummy.position.set(
        z.position[0],
        zoneGroundY(z.position[0], z.position[2]) + 0.12,
        z.position[2]
      );
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(z.triggerRadius, 1, z.triggerRadius);
      this.dummy.updateMatrix();
      instancedRings.setMatrixAt(idx, this.dummy.matrix);
      instancedRings.setColorAt(idx, new THREE.Color(z.accentColor));

      const hit = new THREE.Mesh(
        new THREE.CylinderGeometry(z.triggerRadius, z.triggerRadius, 8, 12),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(
        z.position[0],
        zoneGroundY(z.position[0], z.position[2]) + 4,
        z.position[2]
      );
      scene.add(hit);
      this.zoneHitMeshes.push({ zoneId: z.id, mesh: hit });
    });

    instancedRings.instanceMatrix.needsUpdate = true;
    if (instancedRings.instanceColor) {
      instancedRings.instanceColor.needsUpdate = true;
    }
    scene.add(instancedRings);
    this.portalRingsMesh = instancedRings;
  }

  private async loadModel(file: string): Promise<THREE.Group> {
    const cached = this.modelCache.get(file);
    if (cached) return cached.clone(true);
    const gltf = await this.gltfLoader.loadAsync(`/models/city-v1/${file}`);
    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    this.modelCache.set(file, gltf.scene);
    return gltf.scene.clone(true);
  }

  private async loadOceanBoats(scene: THREE.Scene) {
    const boatDefs: Array<[string, number, number, number]> = [
      ['watercraft-kit__boat-sail-a.glb', 0.55, 16.5, 0.1],
      ['watercraft-kit__boat-speed-a.glb', -22.0, 22.0, 1.85],
      ['watercraft-kit__boat-sail-a.glb', -68.0, 26.5, -0.45],
      ['watercraft-kit__boat-speed-a.glb', 19.5, -18.0, -1.1],
    ];
    for (const [file, x, z, rot] of boatDefs) {
      try {
        const mesh = await this.loadModel(file);
        if (this.disposed) return;
        batchRigid(mesh);
        mesh.position.set(x, 0, z);
        mesh.scale.setScalar(0.85);
        mesh.rotation.y = rot;
        scene.add(mesh);
        this.ocean?.floatBoat(mesh, this.simTime);
        this.boats.push(mesh);
      } catch {
        // Non-critical ambient prop
      }
    }
  }

  private buildPlayer(scene: THREE.Scene) {
    const humanoid = new ArticulatedHumanoid(PLAYER_PALETTE, 'player-avatar');
    this.playerHumanoid = humanoid;

    humanoid.root.position.copy(this.playerPos);
    humanoid.root.rotation.y = this.playerYaw;
    scene.add(humanoid.root);
    this.playerGroup = humanoid.root;
  }

  /**
   * Load the user's custom Tripo PBR GLB characters (`civilian.glb` & `sword_dog.glb`):
   * - Upgrades the player avatar + 3 Ocean Drive hero NPCs to `civilian.glb`
   * - Spawns `sword_dog.glb` as a loyal companion trotting beside the player
   */
  private async loadCustomTripoCharacters(scene: THREE.Scene) {
    const normalizeCharacter = (
      raw: THREE.Group,
      targetHeight: number,
      alignThinAxisToZ = true
    ): THREE.Group => {
      const wrapper = new THREE.Group();
      // SkeletonUtils rebinds skinned meshes to the cloned bones; a plain
      // clone() leaves them bound to the original (never-added) skeleton, so
      // the character rendered at the world origin instead of on the player.
      const clone = cloneSkinned(raw);
      clone.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.castShadow = true;
          node.receiveShadow = true;
        }
      });
      clone.updateMatrixWorld(true);
      const b0 = new THREE.Box3().setFromObject(clone);
      const s0 = b0.getSize(new THREE.Vector3());
      // If character shoulders/arms span Z (thin along X), rotate 90deg so face points +Z
      if (alignThinAxisToZ && s0.z > s0.x * 1.4) {
        clone.rotation.y = Math.PI / 2;
        clone.updateMatrixWorld(true);
      }
      const b1 = new THREE.Box3().setFromObject(clone);
      const s1 = b1.getSize(new THREE.Vector3());
      const scale = s1.y > 1e-4 ? targetHeight / s1.y : 1;
      clone.scale.multiplyScalar(scale);
      clone.updateMatrixWorld(true);

      const b2 = new THREE.Box3().setFromObject(clone);
      const center = b2.getCenter(new THREE.Vector3());
      clone.position.x -= center.x;
      clone.position.z -= center.z;
      clone.position.y -= b2.min.y;
      wrapper.add(clone);
      return wrapper;
    };

    try {
      const civGltf = await this.gltfLoader.loadAsync(
        '/models/custom/civilian.glb'
      );
      if (this.disposed) return;

      // 1) Upgrade player visual to custom Tripo civilian.glb
      if (this.playerGroup && this.playerHumanoid) {
        this.playerHumanoid.torsoMesh.visible = false;
        this.playerHumanoid.leftArm.visible = false;
        this.playerHumanoid.rightArm.visible = false;
        this.playerHumanoid.leftLeg.visible = false;
        this.playerHumanoid.rightLeg.visible = false;

        const playerModel = normalizeCharacter(civGltf.scene, 1.08, true);
        this.playerGroup.add(playerModel);
        this.customPlayerModel = playerModel;
        this.playerRig = createTripoRig(playerModel);
      }

      // 2) Spawn 3 high-detail Tripo civilian NPCs strolling along Ocean Drive
      const spots: Array<[number, number, number, number, 1 | -1]> = [
        [-16.4, -18.5, -34, -8, 1],
        [-11.2, -16.5, -34, -8, -1],
        [-16.4, -10.5, -32, -4, 1],
      ];
      for (let i = 0; i < spots.length; i++) {
        const [x, z, zMin, zMax, dir] = spots[i];
        const npcGroup = normalizeCharacter(
          civGltf.scene,
          1.04 + (i % 2) * 0.04,
          true
        );
        npcGroup.position.set(x, 0.08, z);
        npcGroup.rotation.y = dir > 0 ? 0 : Math.PI;
        scene.add(npcGroup);
        const rig = createTripoRig(npcGroup);
        this.customHeroNpcs.push({
          rig,
          group: npcGroup,
          baseX: x,
          baseZ: z,
          zMin,
          zMax,
          dir,
          speed: 1.05 + i * 0.14,
          phase: i * 1.9,
        });
      }
    } catch {
      // Fallback gracefully to procedural humanoid
    }

    try {
      const dogGltf = await this.gltfLoader.loadAsync(
        '/models/custom/sword_dog.glb'
      );
      if (this.disposed) return;

      const dogGroup = normalizeCharacter(dogGltf.scene, 0.78, false);
      dogGroup.position.set(
        this.playerPos.x + 1.15,
        0.08,
        this.playerPos.z + 0.65
      );
      dogGroup.rotation.y = this.playerYaw;
      scene.add(dogGroup);
      this.customCompanionDog = dogGroup;
    } catch {
      // Optional companion
    }
  }

  private disposeCrowd() {
    const meshes = [
      this.crowdTorso,
      this.crowdHead,
      this.crowdLeftArm,
      this.crowdRightArm,
      this.crowdLeftLeg,
      this.crowdRightLeg,
    ];
    for (const m of meshes) {
      if (!m) continue;
      m.removeFromParent();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.crowdTorso = null;
    this.crowdHead = null;
    this.crowdLeftArm = null;
    this.crowdRightArm = null;
    this.crowdLeftLeg = null;
    this.crowdRightLeg = null;
  }

  private buildCrowd(scene: THREE.Scene, count: number, seed: number) {
    this.disposeCrowd();

    const safeCount = Math.max(0, Math.min(80, count));
    this.simPeds = [];
    if (safeCount === 0) return;

    const routes =
      this.miamiMap && this.miamiMap.sidewalks.length > 0
        ? this.miamiMap.sidewalks
        : FALLBACK_SIDEWALKS;

    const parts = createSculptedHumanoidParts(MIAMI_PED_PALETTES[0], true);
    const pedMat = () =>
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.72,
        metalness: 0.04,
      });

    const torso = new THREE.InstancedMesh(parts.torsoOnly, pedMat(), safeCount);
    const head = new THREE.InstancedMesh(parts.head, pedMat(), safeCount);
    const leftArm = new THREE.InstancedMesh(parts.leftArm, pedMat(), safeCount);
    const rightArm = new THREE.InstancedMesh(
      parts.rightArm,
      pedMat(),
      safeCount
    );
    const leftLeg = new THREE.InstancedMesh(parts.leftLeg, pedMat(), safeCount);
    const rightLeg = new THREE.InstancedMesh(
      parts.rightLeg,
      pedMat(),
      safeCount
    );

    for (const m of [torso, head, leftArm, rightArm, leftLeg, rightLeg]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
    }

    let s = seed * 9301 + 49297;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };

    const neutralColor = new THREE.Color('#ffffff');
    for (let i = 0; i < safeCount; i++) {
      const routeIdx = i % routes.length;
      const route = routes[routeIdx];
      const wpIdx = Math.floor(rand() * route.length);
      const nextWp = (wpIdx + 1) % route.length;
      const t = rand();
      // Place first 2 pedestrians close to Ocean Drive player spawn so combat is immediately testable!
      let x =
        THREE.MathUtils.lerp(route[wpIdx][0], route[nextWp][0], t) +
        (rand() - 0.5) * 0.4;
      let z =
        THREE.MathUtils.lerp(route[wpIdx][1], route[nextWp][1], t) +
        (rand() - 0.5) * 0.4;
      if (i === 0) {
        x = PLAYER_SPAWN.x + 1.6;
        z = PLAYER_SPAWN.z + 1.4;
      } else if (i === 1) {
        x = PLAYER_SPAWN.x - 1.9;
        z = PLAYER_SPAWN.z + 2.2;
      }

      const outfitColor = new THREE.Color(
        MIAMI_INSTANCE_COLORS[i % MIAMI_INSTANCE_COLORS.length] ?? '#ff6b9d'
      );
      torso.setColorAt(i, outfitColor);
      leftArm.setColorAt(i, outfitColor);
      rightArm.setColorAt(i, outfitColor);
      leftLeg.setColorAt(i, neutralColor);
      rightLeg.setColorAt(i, neutralColor);

      this.simPeds.push({
        id: `ped-${i}`,
        x,
        z,
        vx: 0,
        vz: 0,
        routeIdx,
        waypointIdx: nextWp,
        dir: i % 2 === 0 ? 1 : -1,
        speed: 1.05 + rand() * 0.55,
        yaw: rand() * Math.PI * 2,
        phase: rand() * Math.PI * 2,
        phonePose: i % 5 === 1,
        hp: 60,
        state: 'walk',
        stateTimer: 0,
        bubbleText: i < PED_BUBBLES.length ? PED_BUBBLES[i] : undefined,
      });
    }

    for (const m of [torso, leftArm, rightArm, leftLeg, rightLeg]) {
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }

    scene.add(torso, head, leftArm, rightArm, leftLeg, rightLeg);
    this.crowdTorso = torso;
    this.crowdHead = head;
    this.crowdLeftArm = leftArm;
    this.crowdRightArm = rightArm;
    this.crowdLeftLeg = leftLeg;
    this.crowdRightLeg = rightLeg;
  }

  private setFocusedBuilding(buildingId: string | null) {
    if (this.focusedBuildingId === buildingId) return;
    this.focusedBuildingId = buildingId;
    this.waterfront?.setBoathouseFocused(buildingId === 'boathouse-01');
    this.emit('focusBuilding', { buildingId });
  }

  private snapCameraBehindPlayer() {
    this.targetCamYaw = this.playerYaw + Math.PI;
    this.targetCamPitch = 0.24;
    this.targetCamDist = 4.6;
    this.targetCamFocus.set(
      this.playerPos.x,
      this.playerPos.y + 1.07,
      this.playerPos.z
    );
    this.camYaw = this.targetCamYaw;
    this.camPitch = this.targetCamPitch;
    this.camDist = this.targetCamDist;
    this.camTarget.copy(this.targetCamFocus);
  }

  // ── Main Simulation Loop ──

  private loop = () => {
    if (this.disposed || this.paused) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    this.simTime += dt;
    const elapsed = this.simTime;

    this.frameSamples.push(rawDt * 1000);
    if (this.frameSamples.length > 120) this.frameSamples.shift();

    // 1. Ocean waves & 24h Day/Night cycle
    this.ocean?.update(elapsed);
    this.terrain?.update(elapsed);
    this.venues?.update(dt, elapsed, this.venueNight);
    if (this.dayNight && this.scene && this.sunLight && this.hemiLight) {
      // Sun orbits the player (focus), keeping the shadow frustum centred
      this.dayNightState = this.dayNight.update(dt, this.getDayNightTargets());
    }

    // 2. Gather driving / walking input
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const handbrake = this.keys.has('Space');
    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    const vehicleControls: VehicleControls = {
      throttle: up ? 1 : 0,
      brake: down ? 1 : 0,
      // Steering convention from vehicle-physics.ts: +1 = left, -1 = right
      steer: (left ? 1 : 0) - (right ? 1 : 0),
      handbrake,
    };

    const activeCarBefore = this.vehicles?.getActiveVehicle() ?? null;
    this.vehicles?.update(
      dt,
      activeCarBefore ? vehicleControls : undefined,
      activeCarBefore ? undefined : { x: this.playerPos.x, z: this.playerPos.z }
    );

    const activeCar = this.vehicles?.getActiveVehicle() ?? null;
    let isWalking = false;

    if (activeCar) {
      this.playerPos.set(activeCar.x, 0.08, activeCar.z);
      this.playerYaw = activeCar.heading;
      if (this.playerGroup) this.playerGroup.visible = false;
    } else {
      isWalking = this.updatePlayerOnFoot(dt, sprinting);
    }

    // 3. Police Pursuit AI & Wanted Level
    if (this.policeAI) {
      this.wantedSnapshot = this.policeAI.update(dt, {
        x: this.playerPos.x,
        z: this.playerPos.z,
        vx: activeCar?.vx ?? 0,
        vz: activeCar?.vz ?? 0,
      });
    }

    // 4. Combat & Cash Economy pickups/timers
    if (this.combat) {
      this.combat.update(
        dt,
        elapsed,
        this.playerPos.x,
        this.playerPos.z,
        !!activeCar,
        {
          onCashCollected: () => {
            this.audio.playCash();
          },
        }
      );
    }

    // 5. Living Pedestrians (sidewalks, fleeing cars, combat reactions)
    this.updateCrowd(dt, elapsed, activeCar);

    // 6. Floating boats & Zone portals
    this.updateBoatsAndPortals(elapsed);

    // 7. Procedural Audio Synth
    const oceanDist = Math.max(
      0,
      -shoreDistance(this.playerPos.x, this.playerPos.z)
    );
    const oceanProximity = THREE.MathUtils.clamp(1 - oceanDist / 35, 0, 1);
    this.audio.update({
      dt,
      simTime: elapsed,
      inVehicle: !!activeCar,
      rpm: activeCar?.rpm ?? 800,
      gear: activeCar?.gear ?? 1,
      throttle: activeCar ? vehicleControls.throttle : 0,
      speed: activeCar?.speed ?? 0,
      driftIntensity: activeCar?.driftIntensity ?? 0,
      wantedStars: this.wantedSnapshot.stars,
      policeDistance: this.wantedSnapshot.nearestPoliceDist,
      oceanProximity,
      isWalking,
      isSprinting: isWalking && sprinting,
    });

    // 8. GTA Third-Person Over-the-Shoulder Camera
    this.updateCamera(dt, activeCar);

    if (this.camera) {
      this.waterfront?.update(dt, elapsed, this.camera.position, this.ocean);
    }

    // 9. Render Scene
    if (this.renderer && this.scene && this.camera) {
      this.skyMesh?.position.copy(this.camera.position);
      this.ocean?.capture(this.renderer, this.scene, this.camera);
      if (this.composer) {
        if (this.gradePass) {
          const s = this.dayNightState;
          this.gradePass.setTimeGrade(
            s.exposure,
            s.nightFactor,
            s.sunsetFactor,
            elapsed
          );
        }
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
        this.sceneDrawCalls = this.renderer.info.render.calls;
        this.sceneTriangles = this.renderer.info.render.triangles;
      }

      // Telemetry & Auto-PerformanceGuard (rawDt)
      this.frameCounter++;
      this.fpsAccum += rawDt;
      if (this.fpsAccum >= 0.5) {
        this.currentFps = Math.round(this.frameCounter / this.fpsAccum);
        const samples = [...this.frameSamples].sort((a, b) => a - b);
        this.p95Ms =
          samples[Math.max(0, Math.ceil(samples.length * 0.95) - 1)] ?? 0;
        this.frameCounter = 0;
        this.fpsAccum = 0;

        if (!this.manualQualityLocked && this.currentFps < 28) {
          this.lowFpsStreak++;
          if (this.lowFpsStreak >= 6) {
            this.lowFpsStreak = 0;
            if (this.quality === 'ultra') this.setQuality('balanced', 'auto');
            else if (this.quality === 'balanced')
              this.setQuality('lite', 'auto');
          }
        } else {
          this.lowFpsStreak = 0;
        }
      }

      if (elapsed - this.lastProjectionEmit >= 0.08) {
        this.lastProjectionEmit = elapsed;
        this.emitProjections();
      }

      if (elapsed - this.lastHudEmit >= 0.08) {
        this.lastHudEmit = elapsed;
        this.emitHud(false);
      }
    }
  };

  private isWalkable(
    x: number,
    z: number,
    fromX = this.playerPos.x,
    fromZ = this.playerPos.z
  ): boolean {
    if (!isDryGround(x, z)) return false;
    // Too steep to climb on foot (cliffs, mountain faces)
    const here = surfaceHeight(fromX, fromZ);
    const there = surfaceHeight(x, z);
    const run = Math.hypot(x - fromX, z - fromZ);
    if (run > 1e-4 && (there - here) / run > MAX_WALK_GRADE) return false;
    // Don't step off the bridge deck into the void
    if (
      isOnBridgeDeck(fromX, fromZ) &&
      !isOnBridgeDeck(x, z) &&
      there < here - 2
    ) {
      return false;
    }
    if (this.colliderGrid) {
      return !this.colliderGrid.blocked(x, z, PLAYER_RADIUS);
    }
    return true;
  }

  private updatePlayerOnFoot(dt: number, sprinting: boolean): boolean {
    if (!this.playerGroup) return false;
    this.playerGroup.visible = true;

    let mx = this.externalMove.x;
    let mz = this.externalMove.y;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;

    const len = Math.hypot(mx, mz);
    const isWalking = len > 0.01;
    if (isWalking) {
      this.manualCameraOverride = false;
      mx /= len;
      mz /= len;
      const sin = Math.sin(this.camYaw);
      const cos = Math.cos(this.camYaw);
      const wx = mx * cos + mz * sin;
      const wz = -mx * sin + mz * cos;
      const sprintMult = this.combat?.getSprintMultiplier() ?? 1;
      const speed = sprinting ? 6.4 * sprintMult : 3.5;

      const nextX = THREE.MathUtils.clamp(
        this.playerPos.x + wx * speed * dt,
        -122,
        10.8
      );
      const nextZ = THREE.MathUtils.clamp(
        this.playerPos.z + wz * speed * dt,
        -122,
        10.2
      );
      if (this.isWalkable(nextX, this.playerPos.z)) this.playerPos.x = nextX;
      if (this.isWalkable(this.playerPos.x, nextZ)) this.playerPos.z = nextZ;

      const desiredYaw = Math.atan2(wx, wz);
      this.playerYaw +=
        wrapAngleDiff(desiredYaw, this.playerYaw) * (1 - Math.exp(-14 * dt));
      this.playerGroup.rotation.y = this.playerYaw;
    }

    // Ground following + jump physics
    const floorY = surfaceHeight(this.playerPos.x, this.playerPos.z) + 0.08;
    if (!this.playerGrounded) {
      this.playerPos.y += this.playerJumpVel * dt;
      this.playerJumpVel -= GRAVITY * dt;
      if (this.playerPos.y <= floorY) {
        this.playerPos.y = floorY;
        this.playerJumpVel = 0;
        this.playerGrounded = true;
      }
    } else if (this.playerPos.y > floorY + 0.6) {
      // Walked off a ledge: fall
      this.playerGrounded = false;
      this.playerJumpVel = 0;
    } else {
      this.playerPos.y = floorY;
    }

    this.playerGroup.position.copy(this.playerPos);

    // Choose humanoid pose mode (punch combo > sprint > normal)
    const combatSnap = this.combat?.getSnapshot();
    let poseMode: HumanoidPoseMode =
      sprinting && isWalking ? 'sprint' : 'normal';
    let actionProgress = 0;
    if (combatSnap && combatSnap.activePunchStep > 0) {
      poseMode =
        combatSnap.activePunchStep === 1
          ? 'punch1'
          : combatSnap.activePunchStep === 2
            ? 'punch2'
            : 'punch3';
      actionProgress = combatSnap.activePunchProgress;
    }
    this.playerHumanoid?.updatePose(
      dt,
      isWalking,
      this.simTime,
      poseMode,
      actionProgress
    );

    // Subtle gait animation for custom Tripo PBR player model
    if (this.customPlayerModel) {
      if (isWalking) {
        const freq = sprinting ? 13 : 9.5;
        this.customPlayerModel.position.y =
          Math.abs(Math.sin(this.simTime * freq)) * 0.045;
        this.customPlayerModel.rotation.z =
          Math.sin(this.simTime * freq) * 0.035;
        this.customPlayerModel.rotation.x = sprinting ? 0.08 : 0.03;
      } else {
        this.customPlayerModel.position.y *= Math.max(0, 1 - dt * 10);
      }
      if (this.playerRig) {
        this.playerGaitBlend +=
          ((isWalking ? 1 : 0) - this.playerGaitBlend) *
          (1 - Math.exp(-10 * dt));
        animateTripoRig(
          this.playerRig,
          this.simTime * (sprinting ? 13 : 9.5) * 0.5,
          this.playerGaitBlend,
          sprinting
        );
      }
      if (!isWalking) {
        this.customPlayerModel.rotation.z *= Math.max(0, 1 - dt * 10);
        this.customPlayerModel.rotation.x *= Math.max(0, 1 - dt * 10);
      }
    }

    // Update loyal 刀盾狗 companion + Ocean Drive Tripo hero NPCs
    if (this.customCompanionDog) {
      const targetX = this.playerPos.x + Math.cos(this.playerYaw) * 1.15;
      const targetZ = this.playerPos.z - Math.sin(this.playerYaw) * 1.15;
      const dx = targetX - this.customCompanionDog.position.x;
      const dz = targetZ - this.customCompanionDog.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.35) {
        const moveSpeed = Math.min(5.2, 2.2 + dist * 0.9);
        const step = Math.min(dist, moveSpeed * dt);
        this.customCompanionDog.position.x += (dx / dist) * step;
        this.customCompanionDog.position.z += (dz / dist) * step;
        this.customCompanionDog.position.y =
          surfaceHeight(
            this.customCompanionDog.position.x,
            this.customCompanionDog.position.z
          ) +
          0.08 +
          Math.abs(Math.sin(this.simTime * 12)) * 0.06;
        this.customCompanionDog.rotation.y = Math.atan2(dx, dz);
      } else {
        this.customCompanionDog.position.y =
          surfaceHeight(
            this.customCompanionDog.position.x,
            this.customCompanionDog.position.z
          ) +
          0.08 +
          Math.sin(this.simTime * 3) * 0.012;
      }
    }

    for (const npc of this.customHeroNpcs) {
      npc.group.position.z += npc.dir * npc.speed * dt;
      if (npc.group.position.z > npc.zMax) {
        npc.dir = -1;
      } else if (npc.group.position.z < npc.zMin) {
        npc.dir = 1;
      }
      npc.group.rotation.y = npc.dir > 0 ? 0 : Math.PI;
      npc.group.position.y =
        0.08 + Math.abs(Math.sin(this.simTime * 8.5 + npc.phase)) * 0.032;
      if (npc.rig) {
        animateTripoRig(npc.rig, this.simTime * 4.25 + npc.phase, 1);
      }
    }

    // Check D1 landmark zone proximity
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

    return isWalking;
  }

  private updateCrowd(
    dt: number,
    elapsed: number,
    activeCar: ReturnType<VehicleManager['getActiveVehicle']>
  ) {
    if (
      !this.crowdTorso ||
      !this.crowdLeftArm ||
      !this.crowdRightArm ||
      !this.crowdLeftLeg ||
      !this.crowdRightLeg
    ) {
      return;
    }

    const routes =
      this.miamiMap && this.miamiMap.sidewalks.length > 0
        ? this.miamiMap.sidewalks
        : FALLBACK_SIDEWALKS;

    for (let i = 0; i < this.simPeds.length; i++) {
      const a = this.simPeds[i];

      // Knockback velocity damping
      if (Math.hypot(a.vx, a.vz) > 0.05) {
        const nx = a.x + a.vx * dt;
        const nz = a.z + a.vz * dt;
        if (this.isWalkable(nx, nz, a.x, a.z)) {
          a.x = nx;
          a.z = nz;
        }
        const damp = Math.exp(-7 * dt);
        a.vx *= damp;
        a.vz *= damp;
      }

      // Car proximity flee / hit-and-run
      if (activeCar && a.state !== 'down') {
        const cdx = a.x - activeCar.x;
        const cdz = a.z - activeCar.z;
        const cdist = Math.hypot(cdx, cdz);
        if (cdist < 1.45 && activeCar.speed > 3.2) {
          a.state = 'down';
          a.stateTimer = 8.0;
          a.hp = 0;
          const inv = cdist > 0.01 ? 1 / cdist : 1;
          a.vx = cdx * inv * 6.5;
          a.vz = cdz * inv * 6.5;
          this.wanted?.reportCrime('hit_and_run');
          this.combat?.spawnCashPickup(a.x, a.z);
          this.audio.playCollision(0.45);
        } else if (cdist < 5.5 && activeCar.speed > 2.0) {
          a.state = 'flee';
          a.stateTimer = Math.max(a.stateTimer, 3.5);
        }
      }

      let strideSpeed = a.speed;
      let isMoving = true;

      if (a.state === 'down') {
        isMoving = false;
        a.stateTimer -= dt;
        if (a.stateTimer <= 0) {
          a.state = 'walk';
          a.hp = 60;
        }
      } else if (a.state === 'react') {
        isMoving = false;
        a.stateTimer -= dt;
        if (a.stateTimer <= 0) {
          a.state = 'flee';
          a.stateTimer = 5.0;
        }
      } else if (a.state === 'flee') {
        a.stateTimer -= dt;
        const fdx = a.x - this.playerPos.x;
        const fdz = a.z - this.playerPos.z;
        const fdist = Math.hypot(fdx, fdz) || 1;
        strideSpeed = a.speed * 2.15;
        const nx = a.x + (fdx / fdist) * strideSpeed * dt;
        const nz = a.z + (fdz / fdist) * strideSpeed * dt;
        if (this.isWalkable(nx, a.z, a.x, a.z)) a.x = nx;
        if (this.isWalkable(a.x, nz, a.x, a.z)) a.z = nz;
        a.yaw = Math.atan2(fdx, fdz);
        if (a.stateTimer <= 0) a.state = 'walk';
      } else {
        // Patrol sidewalk route
        const route = routes[a.routeIdx % routes.length];
        const [tx, tz] = route[a.waypointIdx % route.length];
        const dx = tx - a.x;
        const dz = tz - a.z;
        const dist = Math.hypot(dx, dz);

        if (dist < 0.35) {
          let next = a.waypointIdx + a.dir;
          if (next >= route.length || next < 0) {
            a.dir = (a.dir * -1) as 1 | -1;
            next = a.waypointIdx + a.dir;
          }
          a.waypointIdx = Math.max(0, Math.min(route.length - 1, next));
        } else {
          const step = Math.min(dist, a.speed * dt);
          a.x += (dx / dist) * step;
          a.z += (dz / dist) * step;
          a.yaw = Math.atan2(dx, dz);
        }
      }

      const stridePhase = elapsed * (5.2 + strideSpeed * 2.2) + a.phase;
      const swing = isMoving ? Math.sin(stridePhase) * 0.56 : 0;
      const bob = isMoving ? Math.abs(Math.sin(stridePhase)) * 0.024 : 0;
      const groundY = surfaceHeight(a.x, a.z);
      const baseY = groundY + (a.state === 'down' ? 0.16 : 0.08);
      const pitchDown = a.state === 'down' ? Math.PI / 2 : 0;

      // Torso + Untinted Head
      this.dummy.position.set(a.x, baseY + bob, a.z);
      this.dummy.rotation.set(pitchDown, a.yaw, 0, 'YXZ');
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.crowdTorso.setMatrixAt(i, this.dummy.matrix);
      this.crowdHead?.setMatrixAt(i, this.dummy.matrix);

      const sinY = Math.sin(a.yaw);
      const cosY = Math.cos(a.yaw);
      const placeLimb = (
        mesh: THREE.InstancedMesh,
        lx: number,
        ly: number,
        rotX: number
      ) => {
        if (a.state === 'down') {
          this.limbDummy.position.set(a.x, groundY + 0.16, a.z);
          this.limbDummy.rotation.set(Math.PI / 2, a.yaw, 0, 'YXZ');
          this.limbDummy.scale.set(0.001, 0.001, 0.001);
        } else {
          const wx = a.x + lx * cosY;
          const wz = a.z - lx * sinY;
          this.limbDummy.position.set(wx, baseY + ly + bob, wz);
          this.limbDummy.rotation.set(rotX, a.yaw, 0, 'YXZ');
          this.limbDummy.scale.set(1, 1, 1);
        }
        this.limbDummy.updateMatrix();
        mesh.setMatrixAt(i, this.limbDummy.matrix);
      };

      const armSwing = a.state === 'flee' ? -2.2 + swing * 0.6 : -swing * 0.65;
      placeLimb(this.crowdLeftArm, -0.165, 0.7, armSwing);
      placeLimb(
        this.crowdRightArm,
        0.165,
        0.7,
        a.state === 'flee'
          ? -2.2 - swing * 0.6
          : a.phonePose
            ? -0.88
            : swing * 0.65
      );
      placeLimb(this.crowdLeftLeg, -0.064, 0.43, swing);
      placeLimb(this.crowdRightLeg, 0.064, 0.43, -swing);
    }

    this.crowdTorso.instanceMatrix.needsUpdate = true;
    if (this.crowdHead) this.crowdHead.instanceMatrix.needsUpdate = true;
    this.crowdLeftArm.instanceMatrix.needsUpdate = true;
    this.crowdRightArm.instanceMatrix.needsUpdate = true;
    this.crowdLeftLeg.instanceMatrix.needsUpdate = true;
    this.crowdRightLeg.instanceMatrix.needsUpdate = true;
  }

  private updateBoatsAndPortals(elapsed: number) {
    for (const boat of this.boats) {
      this.ocean?.floatBoat(boat, elapsed);
    }
    if (this.portalRingsMesh) {
      for (let i = 0; i < WORLD_ZONES.length; i++) {
        const z = WORLD_ZONES[i];
        const isHighlight =
          z.id === this.hoveredZone || z.id === this.activeNearZone;
        const s =
          z.triggerRadius *
          (isHighlight ? 1.08 + Math.sin(elapsed * 6) * 0.04 : 1.0);
        this.dummy.position.set(
          z.position[0],
          zoneGroundY(z.position[0], z.position[2]) + 0.12,
          z.position[2]
        );
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(s, 1, s);
        this.dummy.updateMatrix();
        this.portalRingsMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.portalRingsMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private updateCamera(
    dt: number,
    activeCar: ReturnType<VehicleManager['getActiveVehicle']>
  ) {
    if (!this.camera) return;

    if (!this.manualCameraOverride) {
      if (activeCar) {
        // Dynamic GTA driving camera: behind car + speed distance lag + FOV boost
        const speedNorm = THREE.MathUtils.clamp(activeCar.speedKmh / 150, 0, 1);
        this.targetCamFocus.set(activeCar.x, activeCar.y + 1.05, activeCar.z);
        this.targetCamDist = 5.6 + speedNorm * 2.2;
        this.targetCamPitch = 0.2 + speedNorm * 0.06;

        // Auto-recenter behind car when moving and not recently orbiting
        if (
          this.simTime - this.lastOrbitTime > 1.4 &&
          activeCar.forwardSpeed > 0.6
        ) {
          const desiredYaw = activeCar.heading + Math.PI;
          this.targetCamYaw +=
            wrapAngleDiff(desiredYaw, this.targetCamYaw) *
            (1 - Math.exp(-3.8 * dt));
        }

        const targetFov = 48 + speedNorm * 12;
        if (Math.abs(targetFov - this.currentFov) > 0.05) {
          this.currentFov +=
            (targetFov - this.currentFov) * (1 - Math.exp(-5 * dt));
          this.camera.fov = this.currentFov;
          this.camera.updateProjectionMatrix();
        }
      } else {
        // Over-the-shoulder GTA on-foot follow camera
        const shoulderRightX = Math.cos(this.camYaw) * 0.38;
        const shoulderRightZ = -Math.sin(this.camYaw) * 0.38;
        this.targetCamFocus.set(
          this.playerPos.x + shoulderRightX,
          this.playerPos.y + 1.12,
          this.playerPos.z + shoulderRightZ
        );
        this.targetCamDist = THREE.MathUtils.clamp(
          this.targetCamDist,
          3.4,
          7.5
        );

        const targetFov = 46;
        if (Math.abs(targetFov - this.currentFov) > 0.05) {
          this.currentFov +=
            (targetFov - this.currentFov) * (1 - Math.exp(-6 * dt));
          this.camera.fov = this.currentFov;
          this.camera.updateProjectionMatrix();
        }
      }
    }

    const lerpFactor = 1 - Math.exp(-9 * dt);
    this.camYaw += wrapAngleDiff(this.targetCamYaw, this.camYaw) * lerpFactor;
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

    this.camera.position.set(
      cx,
      Math.max(cy, seabedHeight(cx, cz) + 0.45, SEA_LEVEL + 0.35),
      cz
    );

    // Building occlusion sweep so camera never clips inside facades
    const colliders = this.colliderGrid?.rect(
      Math.min(this.camTarget.x, cx) - 1,
      Math.min(this.camTarget.z, cz) - 1,
      Math.max(this.camTarget.x, cx) + 1,
      Math.max(this.camTarget.z, cz) + 1
    );
    if (colliders && colliders.length > 0) {
      for (let i = 1; i <= 16; i++) {
        const t = i / 16;
        const sx = this.camTarget.x + (cx - this.camTarget.x) * t;
        const sz = this.camTarget.z + (cz - this.camTarget.z) * t;
        let hit = false;
        for (let c = 0; c < colliders.length; c++) {
          const b = colliders[c];
          if (
            b.height > 1.8 &&
            sx > b.minX - 0.12 &&
            sx < b.maxX + 0.12 &&
            sz > b.minZ - 0.12 &&
            sz < b.maxZ + 0.12
          ) {
            hit = true;
            break;
          }
        }
        if (hit) {
          this.camera.position.lerpVectors(
            this.camTarget,
            this.camera.position,
            Math.max(0.18, (i - 1) / 16)
          );
          break;
        }
      }
    }

    // Subtle impact camera shake
    if (this.cameraShake > 0.002) {
      this.camera.position.x += (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.y += (Math.random() - 0.5) * this.cameraShake * 0.7;
      this.cameraShake *= Math.exp(-10 * dt);
    } else {
      this.cameraShake = 0;
    }

    this.camera.lookAt(this.camTarget);
  }

  private buildHudSnapshot(): GtaHudSnapshot {
    const activeCar = this.vehicles?.getActiveVehicle() ?? null;
    const combatSnap = this.combat?.getSnapshot();
    const nearbyCar = !activeCar
      ? (this.vehicles?.findNearestCar(
          { x: this.playerPos.x, z: this.playerPos.z },
          4.2
        ) ?? null)
      : null;

    const nearbyShop: WorldShop | null = combatSnap?.nearbyShop ?? null;

    // Contextual bottom-center prompt
    let contextPrompt: string | null = null;
    if (nearbyShop) {
      const costText = nearbyShop.cost > 0 ? ` ($${nearbyShop.cost})` : '';
      contextPrompt = `Press E · ${nearbyShop.name}${costText}`;
    } else if (activeCar) {
      contextPrompt = `Press F · Exit ${activeCar.label} · Space Drift`;
    } else if (nearbyCar) {
      contextPrompt = `Press F · Steal ${nearbyCar.label}`;
    } else if (this.activeNearZone) {
      const z = WORLD_ZONES.find((item) => item.id === this.activeNearZone);
      if (z) contextPrompt = `Press E / Enter · ${z.labelZh} Arcade`;
    }

    // Minimap blips (vehicles, police, shops, zones)
    const blips: MinimapBlip[] = [];
    const vehicleStates = this.vehicles?.getVehicleStates() ?? [];
    for (let i = 0; i < vehicleStates.length; i++) {
      const v = vehicleStates[i];
      if (v.isPlayerControlled) continue;
      blips.push({
        id: v.id,
        x: v.x,
        z: v.z,
        kind: v.isPolice ? 'police' : 'car',
      });
    }
    const shops = this.miamiMap?.shops ?? [];
    for (let i = 0; i < shops.length; i++) {
      const s = shops[i];
      blips.push({
        id: s.id,
        x: s.x,
        z: s.z,
        kind: s.kind,
        label: s.name,
      });
    }
    for (let i = 0; i < WORLD_ZONES.length; i++) {
      const z = WORLD_ZONES[i];
      blips.push({
        id: `zone-${z.id}`,
        x: z.position[0],
        z: z.position[2],
        kind: 'zone',
        label: z.labelEn,
      });
    }

    return {
      playerX: this.playerPos.x,
      playerZ: this.playerPos.z,
      playerYaw: this.playerYaw,
      cash: combatSnap?.cash ?? 250,
      health: combatSnap?.health ?? 100,
      maxHealth: combatSnap?.maxHealth ?? 100,
      upgrades: combatSnap?.upgrades ?? {
        sprintLevel: 0,
        meleeLevel: 0,
        armorLevel: 0,
      },
      wantedStars: this.wantedSnapshot.stars,
      wantedHeat: this.wantedSnapshot.heat,
      isEvading: this.wantedSnapshot.isEvading,
      evasionProgress: this.wantedSnapshot.evasionProgress,
      isSirenActive: this.wantedSnapshot.isSirenActive,
      activePursuers: this.wantedSnapshot.activePursuers,
      inVehicle: !!activeCar,
      vehicleLabel: activeCar?.label ?? '',
      speedKmh: Math.round(activeCar?.speedKmh ?? 0),
      gear: activeCar?.gear ?? 1,
      rpm: Math.round(activeCar?.rpm ?? 800),
      isDrifting: activeCar?.isDrifting ?? false,
      driftIntensity: activeCar?.driftIntensity ?? 0,
      vehicleHealth: Math.round(activeCar?.health ?? 100),
      timeOfDay: this.dayNightState.timeOfDay,
      formattedTime: this.dayNightState.formattedTime,
      timePhase: this.dayNightState.phase,
      muted: this.audio.isMuted(),
      musicEnabled: this.audio.isMusicEnabled(),
      nearbyCarId: nearbyCar?.id ?? null,
      nearbyCarLabel: nearbyCar?.label ?? null,
      nearbyShop,
      nearbyZoneId: this.activeNearZone,
      contextPrompt,
      toast: combatSnap?.lastToast ?? '',
      blips,
      fps: this.currentFps,
      p95Ms: this.p95Ms,
      drawCalls: this.sceneDrawCalls,
      triangles: this.sceneTriangles,
      simTime: this.simTime,
    };
  }

  private emitHud(force: boolean) {
    const snap = this.buildHudSnapshot();
    if (!force && this.lastHudSnapshot && this.paused) return;
    this.lastHudSnapshot = snap;
    this.emit('hud', snap);
  }

  private emitProjections() {
    if (!this.camera || !this.canvas || !this.renderer) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const vec = new THREE.Vector3();
    const zones: ZoneScreenProjection[] = WORLD_ZONES.map((z) => {
      vec
        .set(
          z.position[0],
          zoneGroundY(z.position[0], z.position[2]) + z.labelHeight,
          z.position[2]
        )
        .project(this.camera!);
      return {
        id: z.id,
        x: (vec.x * 0.5 + 0.5) * w,
        y: (-vec.y * 0.5 + 0.5) * h,
        visible: vec.z < 1,
      };
    });

    const pedBubbles: PedBubbleProjection[] = [];
    for (let i = 0; i < this.simPeds.length; i++) {
      const a = this.simPeds[i];
      if (!a.bubbleText || a.state === 'down') continue;
      vec.set(a.x, 1.32, a.z);
      const camDist = this.camera.position.distanceTo(vec);
      if (camDist > 16) continue;
      vec.project(this.camera);
      const sx = (vec.x * 0.5 + 0.5) * w;
      const sy = (-vec.y * 0.5 + 0.5) * h;
      const inView =
        vec.z < 1 && sx > 40 && sx < w - 40 && sy > 60 && sy < h - 60;
      if (inView) {
        pedBubbles.push({
          id: a.id,
          text: a.bubbleText,
          x: sx,
          y: sy,
          visible: true,
        });
      }
    }

    this.emit('projections', {
      zones,
      pedBubbles,
      fps: this.currentFps,
      p95Ms: this.p95Ms,
      drawCalls: this.sceneDrawCalls,
      triangles: this.sceneTriangles,
      simTime: this.simTime,
    });
  }

  // ── Picking & Input Handling ──

  private setRayFromClient(clientX: number, clientY: number): boolean {
    if (!this.canvas || !this.camera) return false;
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    return true;
  }

  private pickWaterfrontTarget(
    clientX: number,
    clientY: number
  ): PickableTarget | null {
    if (!this.waterfront || !this.setRayFromClient(clientX, clientY)) {
      return null;
    }
    const pickables = this.waterfront.pickables;
    const hits = this.raycaster.intersectObjects(
      pickables.map((p) => p.mesh),
      false
    );
    if (hits.length === 0) return null;
    return pickables.find((p) => p.mesh === hits[0].object) ?? null;
  }

  private pickZone(clientX: number, clientY: number): ZoneId | null {
    if (!this.setRayFromClient(clientX, clientY)) return null;
    const hits = this.raycaster.intersectObjects(
      this.zoneHitMeshes.map((z) => z.mesh),
      false
    );
    if (hits.length === 0) return null;
    const matched = this.zoneHitMeshes.find((z) => z.mesh === hits[0].object);
    return matched?.zoneId ?? null;
  }

  private handleHover(clientX: number, clientY: number) {
    const wfHit = this.pickWaterfrontTarget(clientX, clientY);
    const picked = wfHit ? null : this.pickZone(clientX, clientY);
    if (this.canvas) {
      this.canvas.style.cursor = wfHit || picked ? 'pointer' : 'crosshair';
    }
    if (picked !== this.hoveredZone) {
      this.hoveredZone = picked;
      this.emit('hoverZone', { zoneId: picked });
    }
  }

  private handleTap(clientX: number, clientY: number) {
    this.audio.unlock();
    const wfHit = this.pickWaterfrontTarget(clientX, clientY);
    if (wfHit) {
      if (wfHit.kind === 'bell') {
        this.ringPierBell();
        return;
      }
      if (wfHit.kind === 'game-sign') {
        this.emit('enterZone', {
          zoneId: wfHit.zoneId ?? 'beach',
          trigger: 'sign',
        });
        return;
      }
      if (wfHit.kind === 'boathouse') {
        this.focusBoathouse();
        return;
      }
    }

    // Left-click on foot = melee punch combo!
    if (!this.vehicles?.getActiveVehicle()) {
      this.triggerPunch();
    }
  }

  private toPointerSample(e: PointerEvent) {
    return {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      button: e.button,
      shiftKey: e.shiftKey,
      timestampMs: e.timeStamp || performance.now(),
    };
  }

  private onPointerDown(e: PointerEvent) {
    this.audio.unlock();
    this.gestures.handleDown(this.toPointerSample(e));
  }

  private onPointerMove(e: PointerEvent) {
    this.gestures.handleMove(this.toPointerSample(e));
  }

  private onPointerUp(e: PointerEvent) {
    this.gestures.handleUp(this.toPointerSample(e));
  }

  private onPointerCancel(e: PointerEvent) {
    this.gestures.handleCancel(e.pointerId, e.timeStamp || performance.now());
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    this.targetCamDist = THREE.MathUtils.clamp(
      this.targetCamDist + e.deltaY * 0.008,
      3.2,
      14.0
    );
  }

  private onKeyDown(e: KeyboardEvent) {
    if (
      this.paused ||
      (e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)))
    ) {
      return;
    }

    const handledCodes = [
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ShiftLeft',
      'ShiftRight',
      'Space',
      'KeyF',
      'KeyJ',
      'KeyE',
      'KeyT',
      'KeyM',
    ];
    if (!handledCodes.includes(e.code)) return;

    e.preventDefault();
    this.audio.unlock();
    this.keys.add(e.code);

    if (e.repeat) return;

    if (e.code === 'KeyF') {
      this.triggerCarjack();
    } else if (e.code === 'KeyJ') {
      this.triggerPunch();
    } else if (e.code === 'KeyE') {
      this.triggerInteract();
    } else if (e.code === 'KeyT') {
      this.cycleTimeOfDay();
    } else if (e.code === 'KeyM') {
      this.toggleMute();
    } else if (
      e.code === 'Space' &&
      !this.vehicles?.getActiveVehicle() &&
      this.playerGrounded
    ) {
      this.playerGrounded = false;
      this.playerJumpVel = JUMP_VELOCITY;
    }
  }

  private onKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.code);
  }

  private handleResize() {
    if (!this.canvas || !this.renderer || !this.camera) return;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
  }

  private bindEvents(canvas: HTMLCanvasElement) {
    window.addEventListener('blur', this.blurInput);
    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);
    canvas.addEventListener('pointerdown', this.handlePointerDownBound);
    canvas.addEventListener('contextmenu', this.handleContextMenuBound);
    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    window.addEventListener('pointercancel', this.handlePointerCancelBound);
    canvas.addEventListener('wheel', this.handleWheelBound, { passive: false });
  }

  private unbindEvents() {
    window.removeEventListener('blur', this.blurInput);
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    this.canvas?.removeEventListener(
      'pointerdown',
      this.handlePointerDownBound
    );
    this.canvas?.removeEventListener(
      'contextmenu',
      this.handleContextMenuBound
    );
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    window.removeEventListener('pointercancel', this.handlePointerCancelBound);
    this.canvas?.removeEventListener('wheel', this.handleWheelBound);
  }
}
