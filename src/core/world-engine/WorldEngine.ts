import * as THREE from 'three';
import {
  WORLD_ZONES,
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
  color: THREE.Color;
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

export class WorldEngine implements WorldEngineAPI {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private listeners = new Map<keyof WorldEngineEventMap, Set<EventListener>>();

  private rafId: number | null = null;
  private paused = false;
  private disposed = false;
  private clock = new THREE.Clock();

  // Orbit camera state
  private camYaw = 0.45;
  private camPitch = 0.62;
  private camDist = 56;
  private camTarget = new THREE.Vector3(0, 0, 2);
  private targetCamYaw = 0.45;
  private targetCamPitch = 0.62;
  private targetCamDist = 56;
  private targetCamFocus = new THREE.Vector3(0, 0, 2);

  // Pointer drag / click state
  private isDragging = false;
  private pointerDownPos = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  // Interactive zone hitboxes & portal rings
  private zoneHitMeshes: Array<{ zoneId: ZoneId; mesh: THREE.Object3D }> = [];
  private portalRings = new Map<ZoneId, THREE.Mesh>();
  private hoveredZone: ZoneId | null = null;
  private activeNearZone: ZoneId | null = null;

  // Player avatar & input
  private playerGroup: THREE.Group | null = null;
  private playerPos = new THREE.Vector3(0, 0.5, 11);
  private playerYaw = Math.PI;
  private playerWalkPhase = 0;
  private keys = new Set<string>();
  private externalMove = { x: 0, y: 0 };

  // Animated landmarks
  private crystalMesh: THREE.Mesh | null = null;
  private crystalHalo: THREE.Mesh | null = null;
  private radarMesh: THREE.Group | null = null;
  private planeGroup: THREE.Group | null = null;
  private raceCars: Array<{ mesh: THREE.Group; offset: number }> = [];
  private campfireLight: THREE.PointLight | null = null;
  private waterMesh: THREE.Mesh | null = null;

  // Simulated multiplayer crowd (InstancedMesh)
  private crowdBodies: THREE.InstancedMesh | null = null;
  private crowdVisors: THREE.InstancedMesh | null = null;
  private simAvatars: SimAvatar[] = [];
  private dummy = new THREE.Object3D();

  // Telemetry throttling
  private frameCounter = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private lastProjectionEmit = 0;

  // Bound DOM handlers
  private handleResizeBound = () => this.handleResize();
  private handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
  private handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
  private handlePointerUpBound = (e: PointerEvent) => this.onPointerUp(e);
  private handleWheelBound = (e: WheelEvent) => this.onWheel(e);
  private handleKeyDownBound = (e: KeyboardEvent) => this.onKeyDown(e);
  private handleKeyUpBound = (e: KeyboardEvent) => this.onKeyUp(e);

  async mount(
    canvas: HTMLCanvasElement,
    opts?: { quality?: 'auto' | 'high' | 'mobile'; crowdCount?: number }
  ): Promise<void> {
    const t0 = performance.now();
    this.canvas = canvas;
    this.disposed = false;
    this.paused = false;

    const isMobile =
      opts?.quality === 'mobile' ||
      (opts?.quality !== 'high' && window.innerWidth < 768);

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isMobile,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2));
    renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    if (!isMobile) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c0716');
    scene.fog = new THREE.FogExp2('#0c0716', 0.0085);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(
      44,
      (canvas.clientWidth || window.innerWidth) /
        Math.max(1, canvas.clientHeight || window.innerHeight),
      0.5,
      320
    );
    this.camera = camera;

    this.buildLights(scene, !isMobile);
    this.buildSkyStars(scene);
    this.buildIslandBase(scene);
    this.buildPlaza(scene);
    this.buildBeach(scene);
    this.buildRacing(scene);
    this.buildForest(scene);
    this.buildAirport(scene);
    this.buildPlayer(scene);
    this.buildCrowd(scene, opts?.crowdCount ?? 28, 1);

    this.bindEvents(canvas);
    this.clock.start();
    this.loop();

    this.emit('ready', {
      loadTimeMs: Math.round(performance.now() - t0),
      zoneCount: WORLD_ZONES.length,
      simulatedPlayers: this.simAvatars.length,
    });
  }

  unmount(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindEvents();
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.canvas = null;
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

  resetCamera(): void {
    this.targetCamYaw = 0.45;
    this.targetCamPitch = 0.62;
    this.targetCamDist = 56;
    this.targetCamFocus.set(0, 0, 2);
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
    this.targetCamFocus.set(zone.position[0], 1.5, zone.position[2]);
    this.targetCamDist = opts?.diveIntoFeed ? 17 : 28;
    this.targetCamPitch = opts?.diveIntoFeed ? 0.42 : 0.56;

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

  private buildLights(scene: THREE.Scene, enableShadows: boolean) {
    const hemi = new THREE.HemisphereLight('#c4b5fd', '#1e1033', 1.15);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight('#fff2d6', 1.9);
    sun.position.set(32, 54, 28);
    if (enableShadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.left = -48;
      sun.shadow.camera.right = 48;
      sun.shadow.camera.top = 48;
      sun.shadow.camera.bottom = -48;
      sun.shadow.bias = -0.0005;
    }
    scene.add(sun);

    const rim = new THREE.DirectionalLight('#ff4288', 0.65);
    rim.position.set(-35, 18, -30);
    scene.add(rim);
  }

  private buildSkyStars(scene: THREE.Scene) {
    const count = 240;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 95 + Math.random() * 60;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.45;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) + 8;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: '#e9d5ff',
      size: 0.9,
      transparent: true,
      opacity: 0.75,
    });
    scene.add(new THREE.Points(geo, mat));
  }

  private buildIslandBase(scene: THREE.Scene) {
    // Shimmering ocean disc
    const waterGeo = new THREE.CircleGeometry(110, 48);
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#111b3a',
      roughness: 0.25,
      metalness: 0.35,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = -1.2;
    scene.add(water);
    this.waterMesh = water;

    // Main floating island deck
    const deckGeo = new THREE.CylinderGeometry(42, 37, 2.2, 12);
    const deckMat = new THREE.MeshStandardMaterial({
      color: '#1f1933',
      roughness: 0.85,
    });
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.y = -1.1;
    deck.receiveShadow = true;
    scene.add(deck);

    // Connecting glowing roads from Plaza to 4 districts
    const roadMat = new THREE.MeshStandardMaterial({
      color: '#2e244a',
      roughness: 0.7,
    });
    const routes: Array<[number, number]> = [
      [-23, 17],
      [23, 17],
      [-23, -17],
      [23, -17],
    ];
    for (const [tx, tz] of routes) {
      const len = Math.hypot(tx, tz);
      const road = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, len), roadMat);
      road.position.set(tx / 2, 0.05, tz / 2);
      road.rotation.y = Math.atan2(tx, tz);
      road.receiveShadow = true;
      scene.add(road);
    }
  }

  private addZonePortal(scene: THREE.Scene, zoneId: ZoneId, color: string, pos: [number, number, number], radius: number) {
    // Glowing ground portal ring
    const ringGeo = new THREE.RingGeometry(radius - 0.55, radius, 36);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos[0], 0.18, pos[2]);
    scene.add(ring);
    this.portalRings.set(zoneId, ring);

    // Invisible raycast hitbox cylinder for effortless clicking
    const hitGeo = new THREE.CylinderGeometry(radius + 2.5, radius + 2.5, 11, 16);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hit = new THREE.Mesh(hitGeo, hitMat);
    hit.position.set(pos[0], 5, pos[2]);
    scene.add(hit);
    this.zoneHitMeshes.push({ zoneId, mesh: hit });
  }

  private buildPlaza(scene: THREE.Scene) {
    const g = new THREE.Group();
    const dais = new THREE.Mesh(
      new THREE.CylinderGeometry(8.5, 9.5, 0.5, 8),
      new THREE.MeshStandardMaterial({ color: '#2b1d45', roughness: 0.6 })
    );
    dais.position.y = 0.25;
    dais.receiveShadow = true;
    g.add(dais);

    // Floating AI Crystal Tower
    const crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(2.6, 0),
      new THREE.MeshStandardMaterial({
        color: '#ff4288',
        emissive: '#c42fed',
        emissiveIntensity: 0.85,
        roughness: 0.2,
        metalness: 0.4,
      })
    );
    crystal.position.y = 6.2;
    crystal.castShadow = true;
    g.add(crystal);
    this.crystalMesh = crystal;

    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(4.2, 0.16, 12, 36),
      new THREE.MeshBasicMaterial({ color: '#ff8ab5' })
    );
    halo.position.y = 6.2;
    halo.rotation.x = Math.PI / 3;
    g.add(halo);
    this.crystalHalo = halo;

    scene.add(g);
    this.addZonePortal(scene, 'plaza', '#ff4288', [0, 0, 0], 6.5);
  }

  private buildBeach(scene: THREE.Scene) {
    const g = new THREE.Group();
    g.position.set(-23, 0, 17);

    // Golden sand pad
    const sand = new THREE.Mesh(
      new THREE.CylinderGeometry(11.5, 12.2, 0.45, 24),
      new THREE.MeshStandardMaterial({ color: '#eab364', roughness: 0.9 })
    );
    sand.position.y = 0.15;
    sand.receiveShadow = true;
    g.add(sand);

    // Turquoise lagoon patch
    const lagoon = new THREE.Mesh(
      new THREE.CircleGeometry(5.2, 24),
      new THREE.MeshStandardMaterial({ color: '#06b6d4', roughness: 0.2, metalness: 0.2 })
    );
    lagoon.rotation.x = -Math.PI / 2;
    lagoon.position.set(-4, 0.4, 4);
    g.add(lagoon);

    // Red & white Lighthouse
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.8, 8.5, 12),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 })
    );
    tower.position.set(4.5, 4.5, -3);
    tower.castShadow = true;
    g.add(tower);

    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(1.38, 1.56, 2.2, 12),
      new THREE.MeshStandardMaterial({ color: '#ef4444' })
    );
    stripe.position.set(4.5, 4.8, -3);
    g.add(stripe);

    const dome = new THREE.Mesh(
      new THREE.ConeGeometry(1.4, 2.0, 12),
      new THREE.MeshStandardMaterial({ color: '#ef4444' })
    );
    dome.position.set(4.5, 9.7, -3);
    g.add(dome);

    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.75, 12, 12),
      new THREE.MeshBasicMaterial({ color: '#fde047' })
    );
    beacon.position.set(4.5, 8.6, -3);
    g.add(beacon);

    // Palm trees
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#92400e' });
    const leafMat = new THREE.MeshStandardMaterial({ color: '#22c55e' });
    for (const [px, pz] of [[-5, -4], [0, -6], [6, 4]]) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.35, 4.2, 6), trunkMat);
      trunk.position.set(px, 2.2, pz);
      trunk.rotation.z = 0.14;
      g.add(trunk);
      const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.6, 0), leafMat);
      crown.position.set(px - 0.3, 4.4, pz);
      crown.scale.set(1.2, 0.55, 1.2);
      g.add(crown);
    }

    scene.add(g);
    this.addZonePortal(scene, 'beach', '#f59e0b', [-23, 0, 17], 6.5);
  }

  private buildRacing(scene: THREE.Scene) {
    const g = new THREE.Group();
    g.position.set(23, 0, 17);

    // Asphalt pad
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(12.2, 12.6, 0.4, 24),
      new THREE.MeshStandardMaterial({ color: '#1e1b2e', roughness: 0.85 })
    );
    pad.position.y = 0.14;
    pad.receiveShadow = true;
    g.add(pad);

    // Racing loop ring
    const track = new THREE.Mesh(
      new THREE.RingGeometry(6.4, 10.2, 36),
      new THREE.MeshStandardMaterial({ color: '#334155', side: THREE.DoubleSide })
    );
    track.rotation.x = -Math.PI / 2;
    track.position.y = 0.36;
    g.add(track);

    // Neon start arch
    const archMat = new THREE.MeshStandardMaterial({
      color: '#c42fed',
      emissive: '#c42fed',
      emissiveIntensity: 0.9,
    });
    const pillarL = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.2, 0.6), archMat);
    pillarL.position.set(6.4, 2.6, 0);
    g.add(pillarL);
    const pillarR = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.2, 0.6), archMat);
    pillarR.position.set(10.2, 2.6, 0);
    g.add(pillarR);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.7, 0.8), archMat);
    bar.position.set(8.3, 5.1, 0);
    g.add(bar);

    // Animated mini race cars
    for (const [idx, col] of ['#ff4288', '#38bdf8'].entries()) {
      const car = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(1.2, 0.55, 2.2),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.35 })
      );
      body.position.y = 0.5;
      car.add(body);
      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.45, 1.0),
        new THREE.MeshStandardMaterial({ color: '#e2e8f0' })
      );
      cabin.position.set(0, 0.95, -0.1);
      car.add(cabin);
      g.add(car);
      this.raceCars.push({ mesh: car, offset: idx * Math.PI });
    }

    scene.add(g);
    this.addZonePortal(scene, 'racing', '#c42fed', [23, 0, 17], 7.0);
  }

  private buildForest(scene: THREE.Scene) {
    const g = new THREE.Group();
    g.position.set(-23, 0, -17);

    // Lush emerald hill
    const hill = new THREE.Mesh(
      new THREE.CylinderGeometry(11.8, 12.6, 0.6, 20),
      new THREE.MeshStandardMaterial({ color: '#14532d', roughness: 0.9 })
    );
    hill.position.y = 0.22;
    hill.receiveShadow = true;
    g.add(hill);

    // Instanced pine trees (28 trees in 2 Draw Calls!)
    const treeCount = 28;
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.3, 1.6, 6);
    const coneGeo = new THREE.ConeGeometry(1.45, 3.8, 7);
    const trunks = new THREE.InstancedMesh(
      trunkGeo,
      new THREE.MeshStandardMaterial({ color: '#78350f' }),
      treeCount
    );
    const leaves = new THREE.InstancedMesh(
      coneGeo,
      new THREE.MeshStandardMaterial({ color: '#16a34a' }),
      treeCount
    );
    for (let i = 0; i < treeCount; i++) {
      const angle = (i / treeCount) * Math.PI * 2 + (i % 3) * 0.15;
      const dist = 5.5 + (i % 4) * 1.45;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      const scale = 0.8 + (i % 3) * 0.22;
      this.dummy.position.set(x, 1.0, z);
      this.dummy.scale.set(scale, scale, scale);
      this.dummy.rotation.set(0, angle, 0);
      this.dummy.updateMatrix();
      trunks.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(x, 2.8 * scale + 0.4, z);
      this.dummy.updateMatrix();
      leaves.setMatrixAt(i, this.dummy.matrix);
    }
    g.add(trunks, leaves);

    // Cozy wooden cabin
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(3.4, 2.4, 3.0),
      new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.85 })
    );
    cabin.position.set(-2.5, 1.7, -2.5);
    cabin.castShadow = true;
    g.add(cabin);
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(2.8, 2.0, 4),
      new THREE.MeshStandardMaterial({ color: '#dc2626' })
    );
    roof.position.set(-2.5, 3.9, -2.5);
    roof.rotation.y = Math.PI / 4;
    g.add(roof);

    // Glowing campfire
    const fire = new THREE.Mesh(
      new THREE.ConeGeometry(0.65, 1.3, 6),
      new THREE.MeshBasicMaterial({ color: '#fb923c' })
    );
    fire.position.set(2.2, 1.0, 1.8);
    g.add(fire);
    const fireLight = new THREE.PointLight('#fb923c', 5, 16);
    fireLight.position.set(2.2, 2.0, 1.8);
    g.add(fireLight);
    this.campfireLight = fireLight;

    scene.add(g);
    this.addZonePortal(scene, 'forest', '#10b981', [-23, 0, -17], 6.5);
  }

  private buildAirport(scene: THREE.Scene) {
    const g = new THREE.Group();
    g.position.set(23, 0, -17);

    // Concrete apron
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(12.0, 12.6, 0.42, 24),
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.85 })
    );
    pad.position.y = 0.15;
    pad.receiveShadow = true;
    g.add(pad);

    // Runway strip
    const runway = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.12, 18),
      new THREE.MeshStandardMaterial({ color: '#0f172a' })
    );
    runway.position.set(-2, 0.4, 0);
    g.add(runway);

    // Runway lights
    const lightMat = new THREE.MeshBasicMaterial({ color: '#38bdf8' });
    for (let z = -7.5; z <= 7.5; z += 3) {
      for (const x of [-4.2, 0.2]) {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), lightMat);
        bulb.position.set(x, 0.55, z);
        g.add(bulb);
      }
    }

    // Control tower + rotating radar
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.5, 7.5, 8),
      new THREE.MeshStandardMaterial({ color: '#cbd5e1' })
    );
    shaft.position.set(5.2, 4.0, -3.5);
    shaft.castShadow = true;
    g.add(shaft);

    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(2.2, 1.5, 1.8, 8),
      new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0284c7', emissiveIntensity: 0.5 })
    );
    deck.position.set(5.2, 8.2, -3.5);
    g.add(deck);

    const radar = new THREE.Group();
    radar.position.set(5.2, 9.6, -3.5);
    const dish = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.5, 0.25),
      new THREE.MeshStandardMaterial({ color: '#f8fafc' })
    );
    radar.add(dish);
    g.add(radar);
    this.radarMesh = radar;

    // Animated circling mini plane
    const plane = new THREE.Group();
    const fuselage = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.4, 2.0, 4, 8),
      new THREE.MeshStandardMaterial({ color: '#f8fafc' })
    );
    fuselage.rotation.x = Math.PI / 2;
    plane.add(fuselage);
    const wings = new THREE.Mesh(
      new THREE.BoxGeometry(3.8, 0.14, 0.8),
      new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0ea5e9', emissiveIntensity: 0.35 })
    );
    plane.add(wings);
    plane.position.set(0, 11.5, 0);
    scene.add(plane);
    this.planeGroup = plane;

    scene.add(g);
    this.addZonePortal(scene, 'airport', '#38bdf8', [23, 0, -17], 7.0);
  }

  private buildPlayer(scene: THREE.Scene) {
    const group = new THREE.Group();

    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.62, 0.9, 6, 12),
      new THREE.MeshStandardMaterial({
        color: '#ff4288',
        emissive: '#ff4288',
        emissiveIntensity: 0.25,
        roughness: 0.35,
      })
    );
    body.position.y = 1.1;
    body.castShadow = true;
    group.add(body);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 0.38, 0.45),
      new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#38bdf8',
        emissiveIntensity: 0.7,
      })
    );
    visor.position.set(0, 1.45, 0.45);
    group.add(visor);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1.12, 24),
      new THREE.MeshBasicMaterial({
        color: '#fde047',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    group.add(ring);

    group.position.copy(this.playerPos);
    scene.add(group);
    this.playerGroup = group;
  }

  private buildCrowd(scene: THREE.Scene, count: number, seed: number) {
    if (this.crowdBodies) scene.remove(this.crowdBodies);
    if (this.crowdVisors) scene.remove(this.crowdVisors);

    const safeCount = Math.max(0, Math.min(80, count));
    this.simAvatars = [];
    if (safeCount === 0) {
      this.crowdBodies = null;
      this.crowdVisors = null;
      return;
    }

    const bodyGeo = new THREE.CapsuleGeometry(0.52, 0.75, 4, 8);
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.45 });
    const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, safeCount);

    const visorGeo = new THREE.BoxGeometry(0.7, 0.28, 0.35);
    const visorMat = new THREE.MeshBasicMaterial({ color: '#e0f2fe' });
    const visors = new THREE.InstancedMesh(visorGeo, visorMat, safeCount);

    let s = seed * 9301 + 49297;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };

    for (let i = 0; i < safeCount; i++) {
      const zone = WORLD_ZONES[i % WORLD_ZONES.length];
      const angle = rand() * Math.PI * 2;
      const dist = 3 + rand() * 8;
      const x = zone.position[0] + Math.cos(angle) * dist;
      const z = zone.position[2] + Math.sin(angle) * dist;
      const color = new THREE.Color(
        CROWD_PALETTE[i % CROWD_PALETTE.length] ?? '#38bdf8'
      );
      bodies.setColorAt(i, color);
      this.simAvatars.push({
        x,
        z,
        targetX: x,
        targetZ: z,
        speed: 2.2 + rand() * 2.2,
        yaw: rand() * Math.PI * 2,
        phase: rand() * Math.PI * 2,
        color,
      });
    }
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;

    scene.add(bodies, visors);
    this.crowdBodies = bodies;
    this.crowdVisors = visors;
  }

  private loop = () => {
    if (this.disposed || this.paused) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    this.updatePlayer(dt);
    this.updateCrowd(dt, elapsed);
    this.updateLandmarks(elapsed);
    this.updateCamera(dt);

    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);

      // Update FPS + project zone labels at ~20Hz
      this.frameCounter++;
      this.fpsAccum += dt;
      if (this.fpsAccum >= 0.5) {
        this.currentFps = Math.round(this.frameCounter / this.fpsAccum);
        this.frameCounter = 0;
        this.fpsAccum = 0;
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
      // Rotate movement relative to camera yaw
      const sin = Math.sin(this.camYaw);
      const cos = Math.cos(this.camYaw);
      const wx = mx * cos + mz * sin;
      const wz = -mx * sin + mz * cos;
      const speed = 13.5;
      this.playerPos.x += wx * speed * dt;
      this.playerPos.z += wz * speed * dt;

      // Clamp to island radius
      const dist = Math.hypot(this.playerPos.x, this.playerPos.z);
      if (dist > 38) {
        this.playerPos.x = (this.playerPos.x / dist) * 38;
        this.playerPos.z = (this.playerPos.z / dist) * 38;
      }

      this.playerYaw = Math.atan2(wx, wz);
      this.playerWalkPhase += dt * 13;
      this.playerGroup.position.set(
        this.playerPos.x,
        0.5 + Math.abs(Math.sin(this.playerWalkPhase)) * 0.25,
        this.playerPos.z
      );
      this.playerGroup.rotation.y = this.playerYaw;
    } else {
      this.playerGroup.position.set(this.playerPos.x, 0.5, this.playerPos.z);
    }

    // Proximity check for zone portals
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
    if (!this.crowdBodies || !this.crowdVisors) return;
    for (let i = 0; i < this.simAvatars.length; i++) {
      const a = this.simAvatars[i];
      const dx = a.targetX - a.x;
      const dz = a.targetZ - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.8) {
        const nextZone = WORLD_ZONES[(i + Math.floor(elapsed * 0.3)) % WORLD_ZONES.length];
        const angle = (i * 1.7 + elapsed) % (Math.PI * 2);
        a.targetX = nextZone.position[0] + Math.cos(angle) * (4 + (i % 5));
        a.targetZ = nextZone.position[2] + Math.sin(angle) * (4 + (i % 5));
      } else {
        const step = Math.min(dist, a.speed * dt);
        a.x += (dx / dist) * step;
        a.z += (dz / dist) * step;
        a.yaw = Math.atan2(dx, dz);
      }

      const bob = Math.abs(Math.sin(elapsed * 7 + a.phase)) * 0.16;
      this.dummy.position.set(a.x, 1.0 + bob, a.z);
      this.dummy.rotation.set(0, a.yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.crowdBodies.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(
        a.x + Math.sin(a.yaw) * 0.38,
        1.32 + bob,
        a.z + Math.cos(a.yaw) * 0.38
      );
      this.dummy.updateMatrix();
      this.crowdVisors.setMatrixAt(i, this.dummy.matrix);
    }
    this.crowdBodies.instanceMatrix.needsUpdate = true;
    this.crowdVisors.instanceMatrix.needsUpdate = true;
  }

  private updateLandmarks(elapsed: number) {
    if (this.crystalMesh) {
      this.crystalMesh.rotation.y = elapsed * 0.9;
      this.crystalMesh.position.y = 6.2 + Math.sin(elapsed * 2.2) * 0.45;
    }
    if (this.crystalHalo) {
      this.crystalHalo.rotation.z = elapsed * 1.1;
    }
    if (this.radarMesh) {
      this.radarMesh.rotation.y = elapsed * 2.1;
    }
    if (this.planeGroup) {
      const a = elapsed * 0.55;
      const rx = 23 + Math.cos(a) * 16;
      const rz = -17 + Math.sin(a) * 14;
      this.planeGroup.position.set(rx, 11.5 + Math.sin(elapsed * 1.8) * 0.8, rz);
      this.planeGroup.rotation.y = -a;
      this.planeGroup.rotation.z = 0.28;
    }
    for (const rc of this.raceCars) {
      const a = elapsed * 1.85 + rc.offset;
      rc.mesh.position.set(Math.cos(a) * 8.3, 0.35, Math.sin(a) * 8.3);
      rc.mesh.rotation.y = -a;
    }
    if (this.campfireLight) {
      this.campfireLight.intensity = 4.6 + Math.sin(elapsed * 14) * 1.1;
    }
    if (this.waterMesh) {
      this.waterMesh.position.y = -1.2 + Math.sin(elapsed * 1.2) * 0.08;
    }
    for (const [zoneId, ring] of this.portalRings.entries()) {
      const isHighlight = zoneId === this.hoveredZone || zoneId === this.activeNearZone;
      const s = isHighlight ? 1.06 + Math.sin(elapsed * 6) * 0.03 : 1.0;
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
      vec.set(z.position[0], 6.5, z.position[2]).project(this.camera!);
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
      drawCalls: this.renderer.info.render.calls,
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
    this.isDragging = true;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.lastPointer = { x: e.clientX, y: e.clientY };
  }

  private onPointerMove(e: PointerEvent) {
    if (this.isDragging) {
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.targetCamYaw -= dx * 0.006;
      this.targetCamPitch = Math.max(
        0.24,
        Math.min(1.22, this.targetCamPitch + dy * 0.005)
      );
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
    if (!this.isDragging) return;
    this.isDragging = false;
    const moved = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y
    );
    if (moved < 6) {
      const picked = this.pickZone(e.clientX, e.clientY);
      if (picked) {
        this.emit('enterZone', { zoneId: picked, trigger: 'click' });
      }
    }
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    this.targetCamDist = Math.max(
      22,
      Math.min(82, this.targetCamDist + e.deltaY * 0.035)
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
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private bindEvents(canvas: HTMLCanvasElement) {
    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);
    canvas.addEventListener('pointerdown', this.handlePointerDownBound);
    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    canvas.addEventListener('wheel', this.handleWheelBound, { passive: false });
  }

  private unbindEvents() {
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    this.canvas?.removeEventListener('pointerdown', this.handlePointerDownBound);
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    this.canvas?.removeEventListener('wheel', this.handleWheelBound);
  }
}
