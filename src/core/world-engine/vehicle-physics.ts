import { ColliderGrid } from './collider-grid';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { batchRigid } from './batch-rigid';

// ---------------------------------------------------------------------------
// Public Types (structurally identical to miami-map.ts exports)
// ---------------------------------------------------------------------------

export interface CityCollider {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  kind: 'building' | 'seawall' | 'prop';
}

export interface RoadLane {
  id: string;
  axis: 'x' | 'z';
  laneCoord: number;
  dir: 1 | -1;
  min: number;
  max: number;
  speedLimit: number;
}

export type VehicleGear = 'R' | 1 | 2 | 3 | 4 | 5;

export type VehicleArchetype =
  | 'sports'
  | 'convertible'
  | 'taxi'
  | 'sedan'
  | 'suv'
  | 'delivery'
  | 'police';

/**
 * Driving input for a vehicle.
 * Steering sign convention (Three.js right-handed Y-up, heading 0 = +Z):
 *  - steer > 0 (+1): turn LEFT  (increases heading toward +X)
 *  - steer < 0 (-1): turn RIGHT (decreases heading toward -X)
 */
export interface VehicleControls {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. +1 (left)
  handbrake: boolean;
}

export interface VehicleState {
  id: string;
  archetype: VehicleArchetype;
  label: string;
  x: number;
  y: number;
  z: number;
  position: { x: number; y: number; z: number };
  heading: number;
  vx: number;
  vz: number;
  velocity: { vx: number; vz: number };
  speed: number;
  speedKmh: number;
  forwardSpeed: number;
  lateralSpeed: number;
  steerAngle: number;
  angularVelocity: number;
  gear: VehicleGear;
  rpm: number;
  isDrifting: boolean;
  driftIntensity: number;
  health: number;
  pitch: number;
  roll: number;
  isPolice: boolean;
  isPlayerControlled: boolean;
  colorHex: string;
  halfWidth: number;
  halfLength: number;
  isBraking: boolean;
  throttle: number;
  handbrake: boolean;
}

export type CollisionCallback = (
  intensity: number,
  pos: { x: number; y: number; z: number },
  vehicleId: string,
  otherId: string
) => void;

export interface WorldBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface VehicleManagerOptions {
  colliders?: CityCollider[];
  lanes?: RoadLane[];
  worldBounds?: WorldBounds;
  isDryGround?: (x: number, z: number) => boolean;
  /** Drivable surface height (terrain + bridge deck). */
  heightAt?: (x: number, z: number) => number;
  onCollision?: CollisionCallback;
  onPoliceRam?: (intensity: number, policeId: string) => void;
  totalCars?: number;
  policeCount?: number;
  heroSpawnHint?: { x: number; z: number };
}

// ---------------------------------------------------------------------------
// 80s Miami Palette & Archetype Specs
// ---------------------------------------------------------------------------

export const MIAMI_CAR_COLORS = [
  '#ff4fa3', // Vice Flamingo Pink
  '#22e5d6', // Ocean Drive Teal
  '#ff7a59', // Sunset Coral
  '#ffd166', // Malibu Gold
  '#f4f1ea', // Miami Pearl White
  '#7c5cff', // Neon Violet
  '#38bdf8', // Biscayne Sky Blue
  '#ff3b5c', // Cherry Red
  '#5eead4', // Pastel Mint
  '#f97316', // Tangerine Dream
] as const;

interface ArchetypeSpec {
  label: string;
  glbFile: string | null; // null = procedural convertible
  scale: number;
  mass: number;
  topSpeed: number; // world units / s
  engineAccel: number; // base forward accel
  brakeDecel: number;
  reverseTopSpeed: number;
  baseGrip: number; // lateral tire damping
  driftGrip: number; // handbrake / oversteer lateral damping
  maxSteerAngle: number;
  turnRate: number;
  halfWidth: number;
  halfLength: number;
  bodyHeight: number;
  defaultColors: string[];
}

const ARCHETYPE_SPECS: Record<VehicleArchetype, ArchetypeSpec> = {
  sports: {
    label: 'BMW M-Series',
    glbFile: 'custom/bmw.glb',
    scale: 2.18,
    mass: 1220,
    topSpeed: 19.5,
    engineAccel: 14.5,
    brakeDecel: 22.0,
    reverseTopSpeed: 6.2,
    baseGrip: 9.2,
    driftGrip: 2.35,
    maxSteerAngle: 0.56,
    turnRate: 2.85,
    halfWidth: 0.48,
    halfLength: 1.09,
    bodyHeight: 0.84,
    defaultColors: ['#ff4fa3', '#22e5d6', '#ff3b5c', '#ffd166'],
  },
  convertible: {
    label: 'BMW Coupe',
    glbFile: 'custom/bmw.glb',
    scale: 2.18,
    mass: 1180,
    topSpeed: 18.8,
    engineAccel: 13.8,
    brakeDecel: 21.0,
    reverseTopSpeed: 6.0,
    baseGrip: 8.8,
    driftGrip: 2.2,
    maxSteerAngle: 0.58,
    turnRate: 2.95,
    halfWidth: 0.48,
    halfLength: 1.09,
    bodyHeight: 0.84,
    defaultColors: ['#ff7a59', '#ff4fa3', '#22e5d6', '#f4f1ea'],
  },
  police: {
    label: 'VCPD Police',
    glbFile: 'custom/police.glb',
    scale: 2.24,
    mass: 1480,
    topSpeed: 20.2,
    engineAccel: 14.8,
    brakeDecel: 22.5,
    reverseTopSpeed: 6.5,
    baseGrip: 9.4,
    driftGrip: 2.5,
    maxSteerAngle: 0.56,
    turnRate: 2.9,
    halfWidth: 0.48,
    halfLength: 1.12,
    bodyHeight: 0.92,
    defaultColors: ['#1b2330'],
  },
  taxi: {
    label: 'Kaufman Cab',
    glbFile: 'city-v1/car-kit__taxi.glb',
    scale: 0.56,
    mass: 1420,
    topSpeed: 15.8,
    engineAccel: 11.4,
    brakeDecel: 19.0,
    reverseTopSpeed: 5.5,
    baseGrip: 8.2,
    driftGrip: 2.5,
    maxSteerAngle: 0.54,
    turnRate: 2.6,
    halfWidth: 0.47,
    halfLength: 1.02,
    bodyHeight: 0.8,
    defaultColors: ['#f5c518'],
  },
  sedan: {
    label: 'BMW Cruiser',
    glbFile: 'custom/bmw.glb',
    scale: 2.15,
    mass: 1380,
    topSpeed: 16.0,
    engineAccel: 11.6,
    brakeDecel: 19.5,
    reverseTopSpeed: 5.6,
    baseGrip: 8.4,
    driftGrip: 2.45,
    maxSteerAngle: 0.54,
    turnRate: 2.65,
    halfWidth: 0.47,
    halfLength: 1.08,
    bodyHeight: 0.82,
    defaultColors: ['#5eead4', '#38bdf8', '#f4f1ea', '#7c5cff'],
  },
  suv: {
    label: 'Miami 4WD',
    glbFile: 'custom/suv4wd.glb',
    scale: 2.28,
    mass: 1880,
    topSpeed: 15.2,
    engineAccel: 10.8,
    brakeDecel: 17.5,
    reverseTopSpeed: 5.0,
    baseGrip: 7.8,
    driftGrip: 2.9,
    maxSteerAngle: 0.5,
    turnRate: 2.35,
    halfWidth: 0.56,
    halfLength: 1.14,
    bodyHeight: 0.98,
    defaultColors: ['#f4f1ea', '#22e5d6', '#ff7a59', '#38bdf8'],
  },
  delivery: {
    label: '4WD Utility',
    glbFile: 'custom/suv4wd.glb',
    scale: 2.28,
    mass: 2050,
    topSpeed: 14.2,
    engineAccel: 9.8,
    brakeDecel: 16.5,
    reverseTopSpeed: 4.8,
    baseGrip: 7.4,
    driftGrip: 3.1,
    maxSteerAngle: 0.48,
    turnRate: 2.15,
    halfWidth: 0.56,
    halfLength: 1.14,
    bodyHeight: 0.98,
    defaultColors: ['#f4f1ea', '#ffd166', '#ff7a59'],
  },
};

// 5-speed automatic transmission gear bands (fraction of topSpeed) & torque multipliers
const GEAR_UPSHIFT_FRAC = [0, 0.22, 0.42, 0.63, 0.83, 1.05];
const GEAR_DOWNSHIFT_FRAC = [0, 0.0, 0.16, 0.35, 0.55, 0.74];
const GEAR_TORQUE_MULT = [1.35, 1.52, 1.24, 1.0, 0.82, 0.68];

const KMH_SCALE = 9.5; // 19.5 u/s -> ~185 km/h
/** Gravity in world units (1 u ≈ 1.75 m). */
const SLOPE_GRAVITY = 5.6;
/** Steeper than this (rise/run) is undrivable. */
const MAX_DRIVE_GRADE = 0.85;

const DEFAULT_WORLD_BOUNDS: WorldBounds = {
  minX: -122,
  maxX: 11,
  minZ: -122,
  maxZ: 10.5,
};

const EMPTY_CONTROLS: VehicleControls = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
};

// ---------------------------------------------------------------------------
// Internal Vehicle Record
// ---------------------------------------------------------------------------

interface InternalVehicle {
  id: string;
  archetype: VehicleArchetype;
  spec: ArchetypeSpec;
  state: VehicleState;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  visualGroup: THREE.Group;
  // Exact local-space bounding box of visualGroup for flush light & lightbar placement
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };
  // Police lightbar meshes (only on police cruisers)
  lightbarGroup?: THREE.Group;
  lightbarRed?: THREE.Mesh;
  lightbarBlue?: THREE.Mesh;
  lightbarRedMat?: THREE.MeshBasicMaterial;
  lightbarBlueMat?: THREE.MeshBasicMaterial;
  sirenLightsActive: boolean;
  // Physics internal
  shiftTimer: number;
  prevForwardSpeed: number;
  prevRearLeftX: number;
  prevRearLeftZ: number;
  prevRearRightX: number;
  prevRearRightZ: number;
  hadSkidPrev: boolean;
  collisionCooldown: number;
  // Terrain following
  prevX?: number;
  prevZ?: number;
  groundPitch?: number;
  groundRoll?: number;
  // Traffic / AI state
  laneIndex: number;
  isParked: boolean;
  aiOverride: VehicleControls | null;
  stuckTimer: number;
  reverseEscapeTimer: number;
}

// ---------------------------------------------------------------------------
// Tire Skid Mark Ring Buffer (1 single draw call for the whole city)
// ---------------------------------------------------------------------------

class SkidMarkPool {
  private readonly maxQuads: number;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  readonly mesh: THREE.Mesh;
  private cursor = 0;

  constructor(maxQuads = 420) {
    this.maxQuads = maxQuads;
    // 2 triangles = 6 vertices per quad
    this.positions = new Float32Array(maxQuads * 6 * 3);
    this.colors = new Float32Array(maxQuads * 6 * 3);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.positions, 3).setUsage(
        THREE.DynamicDrawUsage
      )
    );
    this.geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage)
    );
    this.material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  addSegment(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    width: number,
    intensity: number,
    groundY = 0
  ) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.04 || len > 3.5) return;

    const nx = (-dz / len) * (width * 0.5);
    const nz = (dx / len) * (width * 0.5);
    const y = groundY + 0.028;

    const ax = x0 + nx;
    const az = z0 + nz;
    const bx = x0 - nx;
    const bz = z0 - nz;
    const cx = x1 + nx;
    const cz = z1 + nz;
    const dx2 = x1 - nx;
    const dz2 = z1 - nz;

    const base = this.cursor * 18;
    const p = this.positions;
    // Tri 1: a, b, c
    p[base + 0] = ax;
    p[base + 1] = y;
    p[base + 2] = az;
    p[base + 3] = bx;
    p[base + 4] = y;
    p[base + 5] = bz;
    p[base + 6] = cx;
    p[base + 7] = y;
    p[base + 8] = cz;
    // Tri 2: b, d, c
    p[base + 9] = bx;
    p[base + 10] = y;
    p[base + 11] = bz;
    p[base + 12] = dx2;
    p[base + 13] = y;
    p[base + 14] = dz2;
    p[base + 15] = cx;
    p[base + 16] = y;
    p[base + 17] = cz;

    // Darker rubber with stronger drift intensity
    const shade = THREE.MathUtils.clamp(0.18 - intensity * 0.13, 0.04, 0.2);
    const c = this.colors;
    for (let i = 0; i < 18; i++) {
      c[base + i] = shade;
    }

    this.cursor = (this.cursor + 1) % this.maxQuads;
    (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate =
      true;
    (this.geometry.attributes.color as THREE.BufferAttribute).needsUpdate =
      true;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------
// Procedural 80s Miami Convertible & Fallback Body Builder (batched)
// ---------------------------------------------------------------------------

function buildProceduralCarMesh(
  colorHex: string,
  archetype: VehicleArchetype
): THREE.Group {
  const group = new THREE.Group();
  const isConvertible = archetype === 'convertible';
  const isPolice = archetype === 'police';
  const isTall = archetype === 'suv' || archetype === 'delivery';

  const pieces: THREE.BufferGeometry[] = [];
  const pushPainted = (
    geo: THREE.BufferGeometry,
    hex: string,
    x: number,
    y: number,
    z: number
  ) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const col = new THREE.Color(hex);
    const count = g.attributes.position.count;
    const rgb = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      rgb[i * 3] = col.r;
      rgb[i * 3 + 1] = col.g;
      rgb[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    g.translate(x, y, z);
    pieces.push(g);
    if (g !== geo) geo.dispose();
  };

  const w = isTall ? 0.96 : 0.88;
  const len = isTall ? 2.1 : 1.96;

  // Lower chassis wedge
  pushPainted(new THREE.BoxGeometry(w, 0.3, len), colorHex, 0, 0.28, 0);
  // Front hood slope
  pushPainted(
    new THREE.BoxGeometry(w * 0.94, 0.12, len * 0.36),
    colorHex,
    0,
    0.44,
    len * 0.25
  );
  // Chrome bumpers
  pushPainted(
    new THREE.BoxGeometry(w * 1.03, 0.08, 0.08),
    '#d4d4d8',
    0,
    0.2,
    len * 0.5
  );
  pushPainted(
    new THREE.BoxGeometry(w * 1.03, 0.08, 0.08),
    '#d4d4d8',
    0,
    0.2,
    -len * 0.5
  );
  // Grille
  pushPainted(
    new THREE.BoxGeometry(w * 0.52, 0.1, 0.05),
    '#1e242b',
    0,
    0.29,
    len * 0.5
  );

  if (isConvertible) {
    // Raked windshield frame + tan leather seats
    pushPainted(
      new THREE.BoxGeometry(w * 0.86, 0.22, 0.06),
      '#628395',
      0,
      0.55,
      0.22
    );
    pushPainted(
      new THREE.BoxGeometry(w * 0.88, 0.04, 0.07),
      '#e4e4e7',
      0,
      0.67,
      0.22
    );
    pushPainted(
      new THREE.BoxGeometry(w * 0.78, 0.06, 0.74),
      '#3d251e',
      0,
      0.44,
      -0.14
    );
    for (const sx of [-0.21, 0.21]) {
      pushPainted(
        new THREE.BoxGeometry(0.28, 0.22, 0.09),
        '#c68b59',
        sx,
        0.54,
        -0.36
      );
      pushPainted(
        new THREE.BoxGeometry(0.18, 0.08, 0.08),
        '#d4a373',
        sx,
        0.68,
        -0.36
      );
    }
  } else {
    const cabinH = isTall ? 0.42 : 0.28;
    const cabinLen = isTall ? len * 0.62 : len * 0.46;
    const cabinZ = isTall ? -0.12 : -0.08;
    // Cabin glass block + roof panel
    pushPainted(
      new THREE.BoxGeometry(w * 0.84, cabinH, cabinLen),
      '#324856',
      0,
      0.43 + cabinH * 0.5,
      cabinZ
    );
    pushPainted(
      new THREE.BoxGeometry(w * 0.86, 0.05, cabinLen * 0.86),
      isPolice ? '#f1f5f9' : colorHex,
      0,
      0.44 + cabinH,
      cabinZ
    );
    if (isPolice) {
      // White police doors
      for (const sx of [-w * 0.505, w * 0.505]) {
        pushPainted(
          new THREE.BoxGeometry(0.02, 0.24, 0.78),
          '#f1f5f9',
          sx,
          0.3,
          -0.04
        );
      }
    }
  }

  // 4 wheels with retro silver rims
  for (const wx of [-w * 0.5, w * 0.5]) {
    for (const wz of [-len * 0.31, len * 0.31]) {
      const tire = new THREE.CylinderGeometry(0.17, 0.17, 0.11, 12).rotateZ(
        Math.PI / 2
      );
      pushPainted(tire, '#1f2024', wx, 0.17, wz);
      const rim = new THREE.CylinderGeometry(0.1, 0.1, 0.02, 10).rotateZ(
        Math.PI / 2
      );
      pushPainted(rim, '#cbd5e1', wx * 1.1, 0.17, wz);
    }
  }

  const merged = mergeGeometries(pieces, false);
  pieces.forEach((g) => g.dispose());
  if (merged) {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.28,
    });
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/**
 * Build a custom Tripo PBR GLB car: preserves its authentic PBR textures,
 * auto-rotates so the long axis aligns with +Z (forward), normalizes length
 * to `targetLength`, centers X/Z, and plants wheels flush on y = 0.
 */
function buildCustomPbrGlbCar(
  template: THREE.Group,
  targetLength: number
): THREE.Group {
  const wrapper = new THREE.Group();
  const clone = template.clone(true);
  clone.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  clone.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(clone);
  const rawSize = rawBox.getSize(new THREE.Vector3());

  // Align longest horizontal dimension with Z axis (vehicle forward/back)
  if (rawSize.x > rawSize.z * 1.15) {
    clone.rotation.y = Math.PI / 2;
    clone.updateMatrixWorld(true);
  }

  const alignedBox = new THREE.Box3().setFromObject(clone);
  const alignedSize = alignedBox.getSize(new THREE.Vector3());
  const scaleFactor = alignedSize.z > 1e-4 ? targetLength / alignedSize.z : 1;
  clone.scale.multiplyScalar(scaleFactor);
  clone.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(clone);
  const center = scaledBox.getCenter(new THREE.Vector3());
  clone.position.x -= center.x;
  clone.position.z -= center.z;
  clone.position.y -= scaledBox.min.y;

  wrapper.add(clone);
  return wrapper;
}

/**
 * Tint a cloned GLB car model's painted body meshes (skipping dark tires, glass, chrome)
 * and merge its meshes into 1-2 draw calls with batchRigid.
 */
function buildTintedGlbCar(
  template: THREE.Group,
  scale: number,
  colorHex: string,
  isPolice: boolean
): THREE.Group {
  const clone = template.clone(true);
  const targetColor = new THREE.Color(colorHex);
  const policeWhite = new THREE.Color('#eef2f6');
  const hsl = { h: 0, s: 0, l: 0 };

  clone.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.castShadow = true;
    node.receiveShadow = true;
    const origMat = node.material;
    if (!(origMat instanceof THREE.MeshStandardMaterial)) return;
    const mat = origMat.clone();
    node.material = mat;

    const name = `${node.name} ${mat.name}`.toLowerCase();
    mat.color.getHSL(hsl);

    const isWheelOrTire =
      name.includes('wheel') ||
      name.includes('tire') ||
      name.includes('tyre') ||
      name.includes('rim') ||
      hsl.l < 0.16;
    const isWindow =
      name.includes('window') ||
      name.includes('glass') ||
      name.includes('windshield');
    const isLight =
      name.includes('light') ||
      name.includes('lamp') ||
      name.includes('head') ||
      name.includes('tail');

    if (isWindow) {
      mat.roughness = 0.14;
      mat.metalness = 0.72;
    } else if (
      !isWheelOrTire &&
      !isLight &&
      (hsl.s > 0.14 || name.includes('body') || name.includes('paint'))
    ) {
      if (isPolice) {
        // Dark interceptor body with crisp contrast
        mat.color.copy(name.includes('roof') ? policeWhite : targetColor);
      } else {
        mat.color.copy(targetColor);
      }
      mat.roughness = 0.34;
      mat.metalness = 0.28;
    }
  });

  clone.scale.setScalar(scale);
  batchRigid(clone, true);
  return clone;
}

// ---------------------------------------------------------------------------
// Utility Math Helpers
// ---------------------------------------------------------------------------

function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Resolve circle (cx, cz, radius) vs AABB collider.
 * Returns push vector { dx, dz, nx, nz, pen } or null if no overlap.
 */
function circleVsAABB(
  cx: number,
  cz: number,
  radius: number,
  box: CityCollider
): { dx: number; dz: number; nx: number; nz: number; pen: number } | null {
  const closestX = clamp(cx, box.minX, box.maxX);
  const closestZ = clamp(cz, box.minZ, box.maxZ);
  let dx = cx - closestX;
  let dz = cz - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= radius * radius) return null;

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const pen = radius - dist;
    const nx = dx / dist;
    const nz = dz / dist;
    return { dx: nx * pen, dz: nz * pen, nx, nz, pen };
  }

  // Circle center is inside AABB — push out along shallowest face
  const left = cx - box.minX;
  const right = box.maxX - cx;
  const top = cz - box.minZ;
  const bottom = box.maxZ - cz;
  const m = Math.min(left, right, top, bottom);
  if (m === left)
    return { dx: -(left + radius), dz: 0, nx: -1, nz: 0, pen: left + radius };
  if (m === right)
    return { dx: right + radius, dz: 0, nx: 1, nz: 0, pen: right + radius };
  if (m === top)
    return { dx: 0, dz: -(top + radius), nx: 0, nz: -1, pen: top + radius };
  return { dx: 0, dz: bottom + radius, nx: 0, nz: 1, pen: bottom + radius };
}

// ---------------------------------------------------------------------------
// VehicleManager
// ---------------------------------------------------------------------------

export class VehicleManager {
  readonly root = new THREE.Group();
  private readonly gltfLoader = new GLTFLoader();
  private readonly glbCache = new Map<string, THREE.Group>();
  private readonly vehicles: InternalVehicle[] = [];
  private readonly vehicleById = new Map<string, InternalVehicle>();
  private readonly skidPool = new SkidMarkPool(440);

  // Shared instanced lights (2 draw calls total for all vehicles!)
  private headlightMesh: THREE.InstancedMesh | null = null;
  private headlightMat = new THREE.MeshBasicMaterial({ color: '#fff3cc' });
  private brakelightMesh: THREE.InstancedMesh | null = null;
  private brakelightMat = new THREE.MeshBasicMaterial({ color: '#ff2438' });
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();

  private colliders: CityCollider[];
  private grid: ColliderGrid;
  private lanes: RoadLane[];
  private worldBounds: WorldBounds;
  private isDryGround?: (x: number, z: number) => boolean;
  private heightAt?: (x: number, z: number) => number;
  private onCollision?: CollisionCallback;
  private onPoliceRam?: (intensity: number, policeId: string) => void;

  private activeVehicleId: string | null = null;
  private nightFactor = 0;
  private lightbarClock = 0;
  private initialized = false;
  private disposed = false;

  private readonly totalCars: number;
  private readonly policeCount: number;
  private readonly heroSpawnHint: { x: number; z: number };

  constructor(
    private readonly scene: THREE.Scene,
    opts: VehicleManagerOptions = {}
  ) {
    this.colliders = opts.colliders ?? [];
    this.grid = new ColliderGrid(this.colliders);
    this.lanes = opts.lanes ?? [];
    this.worldBounds = opts.worldBounds ?? DEFAULT_WORLD_BOUNDS;
    this.isDryGround = opts.isDryGround;
    this.heightAt = opts.heightAt;
    this.onCollision = opts.onCollision;
    this.onPoliceRam = opts.onPoliceRam;
    this.totalCars = clamp(opts.totalCars ?? 16, 8, 22);
    this.policeCount = clamp(opts.policeCount ?? 4, 2, 5);
    this.heroSpawnHint = opts.heroSpawnHint ?? { x: -12, z: -8 };

    this.root.name = 'vehicle-manager-root';
    this.root.add(this.skidPool.mesh);
    this.scene.add(this.root);
  }

  /**
   * Load GLB car templates (with graceful procedural fallback) and spawn the 80s Miami fleet.
   */
  async init(): Promise<void> {
    if (this.initialized || this.disposed) return;
    this.initialized = true;

    const filesToLoad = [
      'custom/bmw.glb',
      'custom/police.glb',
      'custom/suv4wd.glb',
      'city-v1/car-kit__taxi.glb',
    ];

    await Promise.all(
      filesToLoad.map(async (file) => {
        try {
          const gltf = await this.gltfLoader.loadAsync(`/models/${file}`);
          if (!this.disposed) {
            this.glbCache.set(file, gltf.scene);
          }
        } catch {
          // Graceful fallback to procedural car mesh if GLB unavailable
        }
      })
    );

    if (this.disposed) return;
    this.spawnFleet();
    this.createSharedLightMeshes();
    this.syncVisuals(0);
  }

  setColliders(colliders: CityCollider[]) {
    this.colliders = colliders;
    this.grid = new ColliderGrid(colliders);
  }

  setLanes(lanes: RoadLane[]) {
    this.lanes = lanes;
  }

  setNightFactor(night: number) {
    this.nightFactor = clamp(night, 0, 1);
    const c = new THREE.Color().setRGB(
      THREE.MathUtils.lerp(0.82, 1.0, this.nightFactor),
      THREE.MathUtils.lerp(0.76, 0.94, this.nightFactor),
      THREE.MathUtils.lerp(0.62, 0.78, this.nightFactor)
    );
    this.headlightMat.color.copy(c);
  }

  // -------------------------------------------------------------------------
  // Fleet Spawning
  // -------------------------------------------------------------------------

  private spawnFleet() {
    // Archetype mix: 4 police cruisers + 12 diverse 80s Miami cars = 16 total
    const nonPoliceArchetypes: VehicleArchetype[] = [
      'convertible', // Hero car 0 (parked near spawn!)
      'sports', // Hero car 1
      'sports',
      'taxi',
      'sedan',
      'suv',
      'convertible',
      'taxi',
      'sports',
      'sedan',
      'delivery',
      'suv',
      'sedan',
      'sports',
      'taxi',
      'suv',
      'delivery',
    ];

    const laneCount = this.lanes.length;
    const civilianCount = Math.max(4, this.totalCars - this.policeCount);

    // 1) Spawn civilian / hero Miami cars
    for (let i = 0; i < civilianCount; i++) {
      const archetype = nonPoliceArchetypes[i % nonPoliceArchetypes.length];
      const spec = ARCHETYPE_SPECS[archetype];
      const colorHex =
        archetype === 'taxi'
          ? '#f5c518'
          : MIAMI_CAR_COLORS[i % MIAMI_CAR_COLORS.length];

      let x = this.heroSpawnHint.x + i * 3.5;
      let z = this.heroSpawnHint.z;
      let heading = 0;
      let laneIndex = -1;
      let isParked = false;

      if (laneCount > 0) {
        if (i === 0) {
          // Place hero Ocean Spider convertible on the closest lane to spawn, parked and ready!
          laneIndex = this.findNearestLaneIndex(
            this.heroSpawnHint.x,
            this.heroSpawnHint.z
          );
          const lane = this.lanes[laneIndex];
          const t = clamp(
            lane.axis === 'x' ? this.heroSpawnHint.x : this.heroSpawnHint.z,
            lane.min + 4,
            lane.max - 4
          );
          x = lane.axis === 'x' ? t : lane.laneCoord;
          z = lane.axis === 'x' ? lane.laneCoord : t;
          heading = this.laneHeading(lane);
          isParked = true;
        } else {
          laneIndex = (i * 3) % laneCount;
          const lane = this.lanes[laneIndex];
          const frac = ((i * 0.37) % 0.76) + 0.12;
          const coord = THREE.MathUtils.lerp(lane.min + 3, lane.max - 3, frac);
          x = lane.axis === 'x' ? coord : lane.laneCoord;
          z = lane.axis === 'x' ? lane.laneCoord : coord;
          heading = this.laneHeading(lane);
        }
      }

      // Ensure spawn is clear of colliders and other cars
      const safe = this.findSafeSpawn(x, z, heading);
      this.createVehicle(
        `car-${i + 1}`,
        archetype,
        spec,
        colorHex,
        safe.x,
        safe.z,
        heading,
        laneIndex,
        isParked
      );
    }

    // 2) Spawn VCPD Police Cruisers
    const policeSpec = ARCHETYPE_SPECS.police;
    for (let p = 0; p < this.policeCount; p++) {
      let x = -30 - p * 14;
      let z = -20 - p * 10;
      let heading = Math.PI / 2;
      let laneIndex = -1;

      if (laneCount > 0) {
        laneIndex =
          (p * Math.max(1, Math.floor(laneCount / this.policeCount)) + 1) %
          laneCount;
        const lane = this.lanes[laneIndex];
        const frac = 0.25 + ((p * 0.23) % 0.55);
        const coord = THREE.MathUtils.lerp(lane.min + 4, lane.max - 4, frac);
        x = lane.axis === 'x' ? coord : lane.laneCoord;
        z = lane.axis === 'x' ? lane.laneCoord : coord;
        heading = this.laneHeading(lane);
      }

      const safe = this.findSafeSpawn(x, z, heading);
      this.createVehicle(
        `police-${p + 1}`,
        'police',
        policeSpec,
        '#1b2330',
        safe.x,
        safe.z,
        heading,
        laneIndex,
        false
      );
    }
  }

  private createVehicle(
    id: string,
    archetype: VehicleArchetype,
    spec: ArchetypeSpec,
    colorHex: string,
    x: number,
    z: number,
    heading: number,
    laneIndex: number,
    isParked: boolean
  ) {
    const root = new THREE.Group();
    root.name = `vehicle-${id}`;
    root.position.set(x, 0, z);
    root.rotation.y = heading;

    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const visualGroup = this.buildVehicleVisual(archetype, spec, colorHex);
    const bounds = this.measureVisualBounds(visualGroup, spec);
    bodyGroup.add(visualGroup);

    const isPolice = archetype === 'police';
    let lightbarGroup: THREE.Group | undefined;
    let lightbarRed: THREE.Mesh | undefined;
    let lightbarBlue: THREE.Mesh | undefined;
    let lightbarRedMat: THREE.MeshBasicMaterial | undefined;
    let lightbarBlueMat: THREE.MeshBasicMaterial | undefined;

    if (isPolice) {
      lightbarGroup = new THREE.Group();
      const roofY = bounds.maxY;
      const barBase = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.035, 0.12),
        new THREE.MeshStandardMaterial({ color: '#22262e', roughness: 0.5 })
      );
      barBase.position.set(0, roofY + 0.015, -0.04);
      lightbarGroup.add(barBase);

      lightbarRedMat = new THREE.MeshBasicMaterial({ color: '#551118' });
      lightbarBlueMat = new THREE.MeshBasicMaterial({ color: '#112255' });
      const lampGeo = new THREE.BoxGeometry(0.17, 0.065, 0.11);

      lightbarRed = new THREE.Mesh(lampGeo, lightbarRedMat);
      lightbarRed.position.set(-0.11, roofY + 0.055, -0.04);
      lightbarGroup.add(lightbarRed);

      lightbarBlue = new THREE.Mesh(lampGeo, lightbarBlueMat);
      lightbarBlue.position.set(0.11, roofY + 0.055, -0.04);
      lightbarGroup.add(lightbarBlue);

      bodyGroup.add(lightbarGroup);
    }

    this.root.add(root);

    const halfWidth = Math.max(0.32, (bounds.maxX - bounds.minX) * 0.5);
    const halfLength = Math.max(0.65, (bounds.maxZ - bounds.minZ) * 0.5);

    const state: VehicleState = {
      id,
      archetype,
      label: spec.label,
      x,
      y: 0,
      z,
      position: { x, y: 0, z },
      heading,
      vx: 0,
      vz: 0,
      velocity: { vx: 0, vz: 0 },
      speed: 0,
      speedKmh: 0,
      forwardSpeed: 0,
      lateralSpeed: 0,
      steerAngle: 0,
      angularVelocity: 0,
      gear: 1,
      rpm: 850,
      isDrifting: false,
      driftIntensity: 0,
      health: 100,
      pitch: 0,
      roll: 0,
      isPolice,
      isPlayerControlled: false,
      colorHex,
      halfWidth,
      halfLength,
      isBraking: false,
      throttle: 0,
      handbrake: false,
    };

    const record: InternalVehicle = {
      id,
      archetype,
      spec,
      state,
      root,
      bodyGroup,
      visualGroup,
      bounds,
      lightbarGroup,
      lightbarRed,
      lightbarBlue,
      lightbarRedMat,
      lightbarBlueMat,
      sirenLightsActive: false,
      shiftTimer: 0,
      prevForwardSpeed: 0,
      prevRearLeftX: x,
      prevRearLeftZ: z,
      prevRearRightX: x,
      prevRearRightZ: z,
      hadSkidPrev: false,
      collisionCooldown: 0,
      laneIndex,
      isParked,
      aiOverride: null,
      stuckTimer: 0,
      reverseEscapeTimer: 0,
    };

    this.vehicles.push(record);
    this.vehicleById.set(id, record);
  }

  private buildVehicleVisual(
    archetype: VehicleArchetype,
    spec: ArchetypeSpec,
    colorHex: string
  ): THREE.Group {
    if (spec.glbFile) {
      const template = this.glbCache.get(spec.glbFile);
      if (template) {
        if (spec.glbFile.startsWith('custom/')) {
          return buildCustomPbrGlbCar(template, spec.scale);
        }
        return buildTintedGlbCar(
          template,
          spec.scale,
          colorHex,
          archetype === 'police'
        );
      }
    }
    return buildProceduralCarMesh(colorHex, archetype);
  }

  private measureVisualBounds(visualGroup: THREE.Group, spec: ArchetypeSpec) {
    visualGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(visualGroup);
    if (box.isEmpty()) {
      return {
        minX: -spec.halfWidth,
        maxX: spec.halfWidth,
        minY: 0,
        maxY: spec.bodyHeight,
        minZ: -spec.halfLength,
        maxZ: spec.halfLength,
      };
    }
    return {
      minX: box.min.x,
      maxX: box.max.x,
      minY: box.min.y,
      maxY: box.max.y,
      minZ: box.min.z,
      maxZ: box.max.z,
    };
  }

  private createSharedLightMeshes() {
    const count = this.vehicles.length * 2;
    if (count === 0) return;

    const headGeo = new THREE.BoxGeometry(0.13, 0.055, 0.03);
    this.headlightMesh = new THREE.InstancedMesh(
      headGeo,
      this.headlightMat,
      count
    );
    this.headlightMesh.frustumCulled = false;
    this.root.add(this.headlightMesh);

    const brakeGeo = new THREE.BoxGeometry(0.15, 0.055, 0.03);
    this.brakelightMesh = new THREE.InstancedMesh(
      brakeGeo,
      this.brakelightMat,
      count
    );
    this.brakelightMesh.frustumCulled = false;
    this.root.add(this.brakelightMesh);
  }

  // -------------------------------------------------------------------------
  // Public Interaction APIs (Carjacking, Respray, AI Hooks)
  // -------------------------------------------------------------------------

  findNearestCar(
    pos: { x: number; z: number },
    radius = 4.6
  ): VehicleState | null {
    let best: InternalVehicle | null = null;
    let bestDistSq = radius * radius;
    for (const v of this.vehicles) {
      if (v.state.isPlayerControlled) continue;
      const dx = v.state.x - pos.x;
      const dz = v.state.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = v;
      }
    }
    return best ? best.state : null;
  }

  enterVehicle(
    carId: string
  ): { state: VehicleState; wasOccupied: boolean } | null {
    const target = this.vehicleById.get(carId);
    if (!target) return null;

    if (this.activeVehicleId && this.activeVehicleId !== carId) {
      const prev = this.vehicleById.get(this.activeVehicleId);
      if (prev) prev.state.isPlayerControlled = false;
    }

    const wasOccupied = !target.isParked;
    target.state.isPlayerControlled = true;
    target.isParked = false;
    target.aiOverride = null;
    this.activeVehicleId = carId;
    return { state: target.state, wasOccupied };
  }

  exitVehicle(): { x: number; y: number; z: number; heading: number } | null {
    if (!this.activeVehicleId) return null;
    const active = this.vehicleById.get(this.activeVehicleId);
    this.activeVehicleId = null;
    if (!active) return null;

    active.state.isPlayerControlled = false;
    active.isParked = true; // Parked after player hops out
    active.state.isBraking = false;
    active.state.handbrake = false;

    const h = active.state.heading;
    const fwdX = Math.sin(h);
    const fwdZ = Math.cos(h);
    const leftX = Math.cos(h);
    const leftZ = -Math.sin(h);

    // Try driver-side (left), then passenger-side (right), then behind car
    const candidates = [
      {
        x: active.state.x + leftX * (active.spec.halfWidth + 0.9),
        z: active.state.z + leftZ * (active.spec.halfWidth + 0.9),
      },
      {
        x: active.state.x - leftX * (active.spec.halfWidth + 0.9),
        z: active.state.z - leftZ * (active.spec.halfWidth + 0.9),
      },
      {
        x: active.state.x - fwdX * (active.spec.halfLength + 1.0),
        z: active.state.z - fwdZ * (active.spec.halfLength + 1.0),
      },
      {
        x: active.state.x + fwdX * (active.spec.halfLength + 1.0),
        z: active.state.z + fwdZ * (active.spec.halfLength + 1.0),
      },
    ];

    for (const c of candidates) {
      if (!this.isPointBlocked(c.x, c.z, 0.42)) {
        return { x: c.x, y: 0, z: c.z, heading: h };
      }
    }

    return {
      x: active.state.x + leftX * 1.2,
      y: 0,
      z: active.state.z + leftZ * 1.2,
      heading: h,
    };
  }

  resprayActiveCar(
    colorHex?: string
  ): { colorHex: string; health: number } | null {
    if (!this.activeVehicleId) return null;
    const active = this.vehicleById.get(this.activeVehicleId);
    if (!active) return null;

    let nextColor = colorHex;
    if (!nextColor) {
      const choices = MIAMI_CAR_COLORS.filter(
        (c) => c !== active.state.colorHex
      );
      nextColor =
        choices[Math.floor(Math.random() * choices.length)] ?? '#22e5d6';
    }

    active.state.colorHex = nextColor;
    active.state.health = 100;

    // Rebuild visual with fresh paint color & batchRigid
    this.disposeGroup(active.visualGroup);
    active.bodyGroup.remove(active.visualGroup);
    active.visualGroup = this.buildVehicleVisual(
      active.archetype,
      active.spec,
      nextColor
    );
    active.bounds = this.measureVisualBounds(active.visualGroup, active.spec);
    active.bodyGroup.add(active.visualGroup);

    return { colorHex: nextColor, health: active.state.health };
  }

  getActiveVehicle(): VehicleState | null {
    if (!this.activeVehicleId) return null;
    return this.vehicleById.get(this.activeVehicleId)?.state ?? null;
  }

  getVehicleById(id: string): VehicleState | null {
    return this.vehicleById.get(id)?.state ?? null;
  }

  getVehicleStates(): VehicleState[] {
    return this.vehicles.map((v) => v.state);
  }

  getPoliceVehicleIds(): string[] {
    return this.vehicles.filter((v) => v.state.isPolice).map((v) => v.id);
  }

  setAIControls(carId: string, controls: VehicleControls | null) {
    const v = this.vehicleById.get(carId);
    if (!v || v.state.isPlayerControlled) return;
    v.aiOverride = controls;
    if (controls) v.isParked = false;
  }

  setPoliceLightsActive(carId: string, active: boolean) {
    const v = this.vehicleById.get(carId);
    if (!v || !v.state.isPolice) return;
    v.sirenLightsActive = active;
  }

  repositionVehicle(carId: string, x: number, z: number, heading: number) {
    const v = this.vehicleById.get(carId);
    if (!v || v.state.isPlayerControlled) return;
    v.state.x = x;
    v.state.z = z;
    v.state.position.x = x;
    v.state.position.z = z;
    v.state.heading = heading;
    v.state.vx = Math.sin(heading) * 4.0;
    v.state.vz = Math.cos(heading) * 4.0;
    v.state.velocity.vx = v.state.vx;
    v.state.velocity.vz = v.state.vz;
    v.hadSkidPrev = false;
    v.stuckTimer = 0;
  }

  // -------------------------------------------------------------------------
  // Main Simulation Step
  // -------------------------------------------------------------------------

  update(
    rawDt: number,
    playerControls: VehicleControls = EMPTY_CONTROLS,
    playerOnFootPos?: { x: number; z: number } | null
  ) {
    if (this.disposed) return;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0.001, 0.05);
    this.lightbarClock += dt;

    // 1) Step individual vehicle dynamics
    for (const v of this.vehicles) {
      if (v.collisionCooldown > 0)
        v.collisionCooldown = Math.max(0, v.collisionCooldown - dt);

      let controls: VehicleControls;
      if (v.state.isPlayerControlled) {
        controls = playerControls;
      } else if (v.aiOverride) {
        controls = v.aiOverride;
      } else if (v.isParked) {
        controls = { throttle: 0, brake: 0.7, steer: 0, handbrake: true };
      } else {
        controls = this.computeTrafficControls(v, dt, playerOnFootPos);
      }

      this.stepVehiclePhysics(v, controls, dt);
      this.resolveWorldCollisions(v);
    }

    // 2) Pairwise car-vs-car collisions
    this.resolveCarVsCarCollisions();

    // 3) Sync Three.js transforms, suspension pitch/roll, lights & skid marks
    this.syncVisuals(dt);
  }

  // -------------------------------------------------------------------------
  // Weighty GTA Vehicle Physics
  // -------------------------------------------------------------------------

  private stepVehiclePhysics(
    v: InternalVehicle,
    controls: VehicleControls,
    dt: number
  ) {
    const s = v.state;
    const spec = v.spec;

    const throttle = clamp(controls.throttle, 0, 1);
    const brake = clamp(controls.brake, 0, 1);
    const steerInput = clamp(controls.steer, -1, 1);
    const handbrake = Boolean(controls.handbrake);

    const preSin = Math.sin(s.heading);
    const preCos = Math.cos(s.heading);
    const preForwardSpeed = s.vx * preSin + s.vz * preCos;
    const speed = Math.hypot(s.vx, s.vz);

    // Speed-sensitive steering
    const speedSens = 1 / (1 + 0.048 * speed);
    const targetSteer = steerInput * spec.maxSteerAngle * speedSens;
    const steerLerp = clamp(dt * 12.0, 0, 1);
    s.steerAngle += (targetSteer - s.steerAngle) * steerLerp;

    // Yaw rate from steering + handbrake tail kick (rotate chassis BEFORE projecting velocity so turning induces genuine lateral slip!)
    const dirSign = preForwardSpeed >= -0.15 ? 1 : -1;
    const speedTurnFactor = clamp(speed / 2.0, 0, 1);
    const driftBoost = handbrake && speed > 2.2 ? 1.65 : 1.0;
    const targetYawRate =
      (s.steerAngle / spec.maxSteerAngle) *
      spec.turnRate *
      speedTurnFactor *
      dirSign *
      driftBoost;

    const yawResponse = handbrake ? 7.0 : 9.5;
    s.angularVelocity +=
      (targetYawRate - s.angularVelocity) * clamp(dt * yawResponse, 0, 1);
    s.heading = normalizeAngle(s.heading + s.angularVelocity * dt);

    // Project world velocity onto the NEW chassis heading (creates real slip angle & sideways momentum!)
    const newSin = Math.sin(s.heading);
    const newCos = Math.cos(s.heading);
    const fwdX = newSin;
    const fwdZ = newCos;
    const leftX = newCos;
    const leftZ = -newSin;

    let forwardSpeed = s.vx * fwdX + s.vz * fwdZ;
    let lateralSpeed = s.vx * leftX + s.vz * leftZ;

    // Automatic 5-speed transmission + reverse logic
    if (v.shiftTimer > 0) v.shiftTimer = Math.max(0, v.shiftTimer - dt);

    const speedRatio = clamp(Math.abs(forwardSpeed) / spec.topSpeed, 0, 1.2);
    let gear = s.gear;

    if (
      forwardSpeed < -0.35 ||
      (forwardSpeed <= 0.45 && brake > 0.12 && throttle < 0.05)
    ) {
      gear = 'R';
    } else {
      if (gear === 'R') gear = 1;
      let gNum = gear as number;
      if (gNum < 5 && speedRatio > GEAR_UPSHIFT_FRAC[gNum] && throttle > 0.1) {
        gNum += 1;
        v.shiftTimer = 0.14;
      } else if (gNum > 1 && speedRatio < GEAR_DOWNSHIFT_FRAC[gNum]) {
        gNum -= 1;
      }
      gear = gNum as VehicleGear;
    }
    s.gear = gear;

    // Engine / brake longitudinal force
    const gearIdx = gear === 'R' ? 0 : gear;
    const torqueMult = GEAR_TORQUE_MULT[gearIdx];
    const shiftCut = v.shiftTimer > 0 ? 0.35 : 1.0;

    let driveAccel = 0;
    let isBraking = false;

    if (gear === 'R') {
      if (brake > 0.05) {
        // Reversing
        if (forwardSpeed > -spec.reverseTopSpeed) {
          driveAccel = -spec.engineAccel * 0.65 * brake;
        }
        isBraking = true;
      } else if (throttle > 0.05) {
        // Braking out of reverse
        driveAccel = spec.brakeDecel * throttle;
        isBraking = true;
      }
    } else {
      if (throttle > 0.05) {
        const speedFalloff = clamp(
          1 - (forwardSpeed / spec.topSpeed) * 0.72,
          0.15,
          1.0
        );
        driveAccel +=
          spec.engineAccel * torqueMult * shiftCut * speedFalloff * throttle;
      }
      if (brake > 0.05 && forwardSpeed > 0.15) {
        driveAccel -= spec.brakeDecel * brake;
        isBraking = true;
      }
    }

    if (handbrake) {
      // Rear-wheel lock: moderate decel when coasting, lighter drag when power-sliding with throttle
      const hbSign = forwardSpeed >= 0 ? 1 : -1;
      const hbDecel = throttle > 0.2 ? 3.8 : 8.5;
      driveAccel -= hbSign * Math.min(Math.abs(forwardSpeed) / dt, hbDecel);
      isBraking = true;
    }

    // Gravity along the slope: cars crawl uphill and run away downhill
    if (this.heightAt) {
      const hf = this.heightAt(s.x + fwdX * 1.2, s.z + fwdZ * 1.2);
      const hb = this.heightAt(s.x - fwdX * 1.2, s.z - fwdZ * 1.2);
      const grade = clamp((hf - hb) / 2.4, -1.2, 1.2);
      driveAccel -= SLOPE_GRAVITY * grade;
    }

    // Rolling resistance + quadratic aerodynamic drag
    const drag =
      -forwardSpeed * 0.28 - forwardSpeed * Math.abs(forwardSpeed) * 0.014;
    forwardSpeed += (driveAccel + drag) * dt;

    // Stop creep at very low speed when no input
    if (throttle < 0.02 && brake < 0.02 && Math.abs(forwardSpeed) < 0.12) {
      forwardSpeed = 0;
    }

    // Lateral tire friction vs drift slip
    const absLat = Math.abs(lateralSpeed);
    const oversteerSlip = absLat > 1.8 && speed > 5.5;
    const grip = handbrake
      ? Math.min(spec.driftGrip * 0.72, 1.75)
      : oversteerSlip
        ? THREE.MathUtils.lerp(
            spec.baseGrip,
            spec.driftGrip * 1.25,
            clamp((absLat - 1.8) / 3.0, 0, 1)
          )
        : spec.baseGrip;

    // Lateral damping (exponential decay is unconditionally stable at any dt)
    lateralSpeed *= Math.exp(-grip * dt);
    if (Math.abs(lateralSpeed) < 0.02) lateralSpeed = 0;

    // Reconstruct world velocity along new heading
    s.vx = fwdX * forwardSpeed + leftX * lateralSpeed;
    s.vz = fwdZ * forwardSpeed + leftZ * lateralSpeed;

    // Integrate position
    v.prevX = s.x;
    v.prevZ = s.z;
    s.x += s.vx * dt;
    s.z += s.vz * dt;

    // Guard NaN
    if (!Number.isFinite(s.x) || !Number.isFinite(s.z)) {
      s.x = this.heroSpawnHint.x;
      s.z = this.heroSpawnHint.z;
      s.vx = 0;
      s.vz = 0;
      s.angularVelocity = 0;
    }

    // Recompute derived telemetry
    const newSpeed = Math.hypot(s.vx, s.vz);
    s.forwardSpeed = forwardSpeed;
    s.lateralSpeed = lateralSpeed;
    s.speed = newSpeed;
    s.speedKmh = Math.round(newSpeed * KMH_SCALE);
    s.isBraking = isBraking;
    s.throttle = throttle;
    s.handbrake = handbrake;

    // Drift intensity (0..1)
    const slipAngle = Math.atan2(
      Math.abs(lateralSpeed),
      Math.max(Math.abs(forwardSpeed), 0.7)
    );
    const hbBonus =
      handbrake && newSpeed > 2.2
        ? Math.abs(s.angularVelocity) > 0.25
          ? 0.38
          : 0.18
        : 0;
    const rawDrift =
      newSpeed > 2.0
        ? clamp(
            (Math.abs(lateralSpeed) - 0.55) / 2.7 +
              hbBonus +
              (slipAngle > 0.22 ? 0.24 : 0),
            0,
            1
          )
        : 0;
    s.driftIntensity += (rawDrift - s.driftIntensity) * clamp(dt * 11, 0, 1);
    s.isDrifting = s.driftIntensity > 0.25 && newSpeed > 2.0;

    // Realistic RPM curve (800..7200) with gear-shift drop
    const lowFrac = gear === 'R' ? 0 : GEAR_DOWNSHIFT_FRAC[gear];
    const highFrac = gear === 'R' ? 0.38 : GEAR_UPSHIFT_FRAC[gear];
    const gearSpan = Math.max(0.12, highFrac - lowFrac);
    const inGearT = clamp(
      (Math.abs(forwardSpeed) / spec.topSpeed - lowFrac) / gearSpan,
      0,
      1
    );
    let targetRpm = 850 + inGearT * 5950 + throttle * 450;
    if (v.shiftTimer > 0) targetRpm *= 0.72;
    targetRpm = clamp(targetRpm, 800, 7200);
    s.rpm += (targetRpm - s.rpm) * clamp(dt * 12, 0, 1);

    // Suspension body pitch (squat on accel, nose dive on brake) & body roll in turns
    const longAccel = (forwardSpeed - v.prevForwardSpeed) / dt;
    v.prevForwardSpeed = forwardSpeed;
    const latAccel = forwardSpeed * s.angularVelocity;

    // Negative rotation.x pitches nose UP (squat on accel) in Three.js when facing +Z
    const targetPitch = clamp(-longAccel * 0.0042, -0.075, 0.085);
    // Body rolls outward in turns
    const targetRoll = clamp(-latAccel * 0.0048, -0.105, 0.105);
    s.pitch += (targetPitch - s.pitch) * clamp(dt * 9.5, 0, 1);
    s.roll += (targetRoll - s.roll) * clamp(dt * 8.5, 0, 1);

    s.position.x = s.x;
    s.position.y = s.y;
    s.position.z = s.z;
    s.velocity.vx = s.vx;
    s.velocity.vz = s.vz;
  }

  // -------------------------------------------------------------------------
  // Real Collisions (OBB / Multi-Circle vs CityCollider[] & World Bounds)
  // -------------------------------------------------------------------------

  private resolveWorldCollisions(v: InternalVehicle) {
    const s = v.state;
    const spec = v.spec;
    const sinH = Math.sin(s.heading);
    const cosH = Math.cos(s.heading);
    const radius = spec.halfWidth * 0.94;
    const offset = Math.max(0.15, spec.halfLength - radius * 0.85);

    // Front, center, rear circles along oriented car body
    const offsets = [offset, -offset, 0];

    for (const box of [...this.grid.near(s.x, s.z, spec.halfLength + 1)]) {
      // Quick broadphase AABB reject
      const margin = spec.halfLength + 0.6;
      if (
        s.x < box.minX - margin ||
        s.x > box.maxX + margin ||
        s.z < box.minZ - margin ||
        s.z > box.maxZ + margin
      ) {
        continue;
      }

      for (const off of offsets) {
        const cx = s.x + sinH * off;
        const cz = s.z + cosH * off;
        const hit = circleVsAABB(cx, cz, radius, box);
        if (!hit) continue;

        // Separate car from building/seawall
        s.x += hit.dx;
        s.z += hit.dz;

        const vn = s.vx * hit.nx + s.vz * hit.nz;
        if (vn < 0) {
          const restitution = 0.28;
          const j = -(1 + restitution) * vn;
          s.vx += hit.nx * j;
          s.vz += hit.nz * j;

          // Tangential scrape friction
          const tx = -hit.nz;
          const tz = hit.nx;
          const vt = s.vx * tx + s.vz * tz;
          s.vx -= tx * vt * 0.14;
          s.vz -= tz * vt * 0.14;

          // Off-center corner hit induces realistic spin
          if (off !== 0) {
            const cross = sinH * off * hit.nz - cosH * off * hit.nx;
            s.angularVelocity += clamp(cross * -vn * 0.14, -2.5, 2.5);
          }

          const impactSpeed = -vn;
          if (impactSpeed > 1.3 && v.collisionCooldown <= 0) {
            const intensity = clamp((impactSpeed - 1.3) / 13.0, 0.05, 1.0);
            s.health = Math.max(5, s.health - intensity * 16);
            v.collisionCooldown = 0.18;
            this.onCollision?.(
              intensity,
              { x: cx - hit.nx * radius, y: 0.4, z: cz - hit.nz * radius },
              v.id,
              box.id
            );
          }
        }
      }
    }

    // Clamp to island dry bounds so cars never fall off the map
    const b = this.worldBounds;
    const pad = spec.halfLength;
    let bouncedBound = false;
    if (s.x < b.minX + pad) {
      s.x = b.minX + pad;
      if (s.vx < 0) s.vx = -s.vx * 0.3;
      bouncedBound = true;
    } else if (s.x > b.maxX - pad) {
      s.x = b.maxX - pad;
      if (s.vx > 0) s.vx = -s.vx * 0.3;
      bouncedBound = true;
    }
    if (s.z < b.minZ + pad) {
      s.z = b.minZ + pad;
      if (s.vz < 0) s.vz = -s.vz * 0.3;
      bouncedBound = true;
    } else if (s.z > b.maxZ - pad) {
      s.z = b.maxZ - pad;
      if (s.vz > 0) s.vz = -s.vz * 0.3;
      bouncedBound = true;
    }

    // Shoreline & cliffs act like a soft wall: undo the step and bounce back
    if (!bouncedBound && v.prevX !== undefined && v.prevZ !== undefined) {
      const wet = this.isDryGround ? !this.isDryGround(s.x, s.z) : false;
      let cliff = false;
      if (!wet && this.heightAt) {
        const run = Math.hypot(s.x - v.prevX, s.z - v.prevZ);
        if (run > 1e-4) {
          const rise =
            this.heightAt(s.x, s.z) - this.heightAt(v.prevX, v.prevZ);
          cliff = rise / run > MAX_DRIVE_GRADE;
        }
      }
      if (wet || cliff) {
        s.x = v.prevX;
        s.z = v.prevZ;
        s.vx *= -0.25;
        s.vz *= -0.25;
      }
    }

    s.position.x = s.x;
    s.position.z = s.z;
    s.velocity.vx = s.vx;
    s.velocity.vz = s.vz;
  }

  private resolveCarVsCarCollisions() {
    const n = this.vehicles.length;
    for (let i = 0; i < n; i++) {
      const a = this.vehicles[i];
      const sa = a.state;
      const ra = (a.spec.halfWidth + a.spec.halfLength) * 0.48;

      for (let j = i + 1; j < n; j++) {
        const b = this.vehicles[j];
        const sb = b.state;
        const rb = (b.spec.halfWidth + b.spec.halfLength) * 0.48;

        const dx = sb.x - sa.x;
        const dz = sb.z - sa.z;
        const minDist = ra + rb;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist || distSq < 1e-6) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;

        const invMassA = 1 / a.spec.mass;
        const invMassB = 1 / b.spec.mass;
        const invSum = invMassA + invMassB;

        // Positional separation weighted by mass
        sa.x -= nx * overlap * (invMassA / invSum);
        sa.z -= nz * overlap * (invMassA / invSum);
        sb.x += nx * overlap * (invMassB / invSum);
        sb.z += nz * overlap * (invMassB / invSum);

        // Relative velocity along contact normal
        const rvx = sb.vx - sa.vx;
        const rvz = sb.vz - sa.vz;
        const velAlongNormal = rvx * nx + rvz * nz;

        if (velAlongNormal < 0) {
          const restitution = 0.34;
          const impulse = (-(1 + restitution) * velAlongNormal) / invSum;

          sa.vx -= impulse * invMassA * nx;
          sa.vz -= impulse * invMassA * nz;
          sb.vx += impulse * invMassB * nx;
          sb.vz += impulse * invMassB * nz;

          // Wake parked car slightly if bumped
          if (a.isParked && Math.abs(velAlongNormal) > 2.0) a.isParked = false;
          if (b.isParked && Math.abs(velAlongNormal) > 2.0) b.isParked = false;

          const impactSpeed = -velAlongNormal;
          if (
            impactSpeed > 1.4 &&
            (a.collisionCooldown <= 0 || b.collisionCooldown <= 0)
          ) {
            const intensity = clamp((impactSpeed - 1.4) / 12.0, 0.06, 1.0);
            sa.health = Math.max(5, sa.health - intensity * 12);
            sb.health = Math.max(5, sb.health - intensity * 12);
            a.collisionCooldown = 0.2;
            b.collisionCooldown = 0.2;

            const midPos = {
              x: (sa.x + sb.x) * 0.5,
              y: 0.45,
              z: (sa.z + sb.z) * 0.5,
            };
            this.onCollision?.(intensity, midPos, a.id, b.id);

            // Detect player ramming a police cruiser
            if (sa.isPlayerControlled && sb.isPolice) {
              this.onPoliceRam?.(intensity, b.id);
            } else if (sb.isPlayerControlled && sa.isPolice) {
              this.onPoliceRam?.(intensity, a.id);
            }
          }
        }

        sa.position.x = sa.x;
        sa.position.z = sa.z;
        sb.position.x = sb.x;
        sb.position.z = sb.z;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Ambient Traffic AI along RoadLane[]
  // -------------------------------------------------------------------------

  private computeTrafficControls(
    v: InternalVehicle,
    dt: number,
    playerOnFootPos?: { x: number; z: number } | null
  ): VehicleControls {
    if (this.lanes.length === 0) return EMPTY_CONTROLS;

    const s = v.state;
    if (v.laneIndex < 0 || v.laneIndex >= this.lanes.length) {
      v.laneIndex = this.findNearestLaneIndex(s.x, s.z);
    }
    const lane = this.lanes[v.laneIndex];

    // Check if reached end of current lane -> transition to next connected lane
    const posAlong = lane.axis === 'x' ? s.x : s.z;
    const atEnd =
      lane.dir === 1 ? posAlong >= lane.max - 2.6 : posAlong <= lane.min + 2.6;
    if (atEnd) {
      v.laneIndex = this.pickNextLane(v.laneIndex, s.x, s.z);
    }

    const activeLane = this.lanes[v.laneIndex];
    const lookAhead = 5.5;
    let targetX: number;
    let targetZ: number;
    if (activeLane.axis === 'x') {
      targetX = clamp(
        s.x + activeLane.dir * lookAhead,
        activeLane.min,
        activeLane.max
      );
      targetZ = activeLane.laneCoord;
    } else {
      targetX = activeLane.laneCoord;
      targetZ = clamp(
        s.z + activeLane.dir * lookAhead,
        activeLane.min,
        activeLane.max
      );
    }

    // Stuck recovery
    if (s.speed < 0.45) {
      v.stuckTimer += dt;
      if (v.stuckTimer > 2.2) {
        v.reverseEscapeTimer = 0.85;
        v.stuckTimer = 0;
      }
    } else {
      v.stuckTimer = 0;
    }

    if (v.reverseEscapeTimer > 0) {
      v.reverseEscapeTimer -= dt;
      return { throttle: 0, brake: 0.75, steer: 0.7, handbrake: false };
    }

    // Steer toward lookahead target
    const dx = targetX - s.x;
    const dz = targetZ - s.z;
    const desiredHeading = Math.atan2(dx, dz);
    const angleDiff = normalizeAngle(desiredHeading - s.heading);
    const steer = clamp(angleDiff * 1.9, -1, 1);

    // Check for car or player directly ahead in cone -> yield smoothly
    const sinH = Math.sin(s.heading);
    const cosH = Math.cos(s.heading);
    let obstacleAhead = false;

    for (const other of this.vehicles) {
      if (other.id === v.id) continue;
      const ox = other.state.x - s.x;
      const oz = other.state.z - s.z;
      const fwdDist = ox * sinH + oz * cosH;
      const sideDist = Math.abs(ox * cosH - oz * sinH);
      if (fwdDist > 0.6 && fwdDist < 5.2 && sideDist < 1.35) {
        obstacleAhead = true;
        break;
      }
    }

    if (!obstacleAhead && playerOnFootPos) {
      const px = playerOnFootPos.x - s.x;
      const pz = playerOnFootPos.z - s.z;
      const fwdDist = px * sinH + pz * cosH;
      const sideDist = Math.abs(px * cosH - pz * sinH);
      if (fwdDist > 0.5 && fwdDist < 4.4 && sideDist < 1.2) {
        obstacleAhead = true;
      }
    }

    if (obstacleAhead) {
      return { throttle: 0, brake: 0.85, steer: steer * 0.4, handbrake: false };
    }

    const cruiseSpeed = clamp(activeLane.speedLimit || 6.0, 3.8, 7.8);
    const cornerSlow = Math.abs(angleDiff) > 0.45 ? 0.6 : 1.0;
    const targetSpeed = cruiseSpeed * cornerSlow;

    if (s.forwardSpeed < targetSpeed) {
      return { throttle: 0.52, brake: 0, steer, handbrake: false };
    }
    return { throttle: 0, brake: 0.15, steer, handbrake: false };
  }

  private laneHeading(lane: RoadLane): number {
    if (lane.axis === 'x') return lane.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
    return lane.dir === 1 ? 0 : Math.PI;
  }

  private findNearestLaneIndex(x: number, z: number): number {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < this.lanes.length; i++) {
      const l = this.lanes[i];
      const d =
        l.axis === 'x'
          ? Math.abs(z - l.laneCoord) + Math.max(0, l.min - x, x - l.max)
          : Math.abs(x - l.laneCoord) + Math.max(0, l.min - z, z - l.max);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private pickNextLane(currentIdx: number, x: number, z: number): number {
    const cur = this.lanes[currentIdx];
    let bestIdx = (currentIdx + 1) % this.lanes.length;
    let bestScore = Infinity;

    for (let i = 0; i < this.lanes.length; i++) {
      if (i === currentIdx) continue;
      const l = this.lanes[i];
      // Prefer perpendicular lanes or opposite lane near our current position
      const dist =
        l.axis === 'x'
          ? Math.abs(z - l.laneCoord) + Math.max(0, l.min - x, x - l.max)
          : Math.abs(x - l.laneCoord) + Math.max(0, l.min - z, z - l.max);
      const axisBonus = l.axis !== cur.axis ? -3.0 : 0;
      const score = dist + axisBonus;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private findSafeSpawn(
    x: number,
    z: number,
    heading: number
  ): { x: number; z: number } {
    let sx = clamp(x, this.worldBounds.minX + 2, this.worldBounds.maxX - 2);
    let sz = clamp(z, this.worldBounds.minZ + 2, this.worldBounds.maxZ - 2);
    const fwdX = Math.sin(heading);
    const fwdZ = Math.cos(heading);

    for (let attempt = 0; attempt < 6; attempt++) {
      if (
        !this.isPointBlocked(sx, sz, 1.15) &&
        !this.isNearOtherVehicle(sx, sz, 2.8)
      ) {
        return { x: sx, z: sz };
      }
      sx += fwdX * 3.2;
      sz += fwdZ * 3.2;
    }
    return { x: sx, z: sz };
  }

  private isPointBlocked(x: number, z: number, radius: number): boolean {
    for (const box of this.grid.near(x, z, radius + 0.5)) {
      if (circleVsAABB(x, z, radius, box)) return true;
    }
    return false;
  }

  private isNearOtherVehicle(x: number, z: number, minDist: number): boolean {
    const d2 = minDist * minDist;
    for (const v of this.vehicles) {
      const dx = v.state.x - x;
      const dz = v.state.z - z;
      if (dx * dx + dz * dz < d2) return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Visual Sync (Transforms, Suspension, Lights, Police Lightbars, Skid Marks)
  // -------------------------------------------------------------------------

  private syncVisuals(_dt: number) {
    const flashPhase = Math.floor(this.lightbarClock * 9.0) % 2;
    const headScale = this.nightFactor > 0.15 ? 1.0 : 0.72;

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      const s = v.state;

      if (this.heightAt) {
        const hx = Math.sin(s.heading);
        const hz = Math.cos(s.heading);
        const L = v.spec.halfLength * 0.9;
        const W = v.spec.halfWidth * 0.95;
        const hF = this.heightAt(s.x + hx * L, s.z + hz * L);
        const hB = this.heightAt(s.x - hx * L, s.z - hz * L);
        const hL = this.heightAt(s.x + hz * W, s.z - hx * W);
        const hR = this.heightAt(s.x - hz * W, s.z + hx * W);
        const targetPitch = -Math.atan2(hF - hB, 2 * L);
        const targetRoll = Math.atan2(hL - hR, 2 * W);
        const k = clamp(_dt * 14, 0, 1);
        v.groundPitch =
          (v.groundPitch ?? targetPitch) +
          (targetPitch - (v.groundPitch ?? targetPitch)) * k;
        v.groundRoll =
          (v.groundRoll ?? targetRoll) +
          (targetRoll - (v.groundRoll ?? targetRoll)) * k;
        s.y = Math.max((hF + hB) * 0.5, (hL + hR) * 0.5);
      }
      v.root.position.set(s.x, s.y, s.z);
      v.root.rotation.set(
        v.groundPitch ?? 0,
        s.heading,
        v.groundRoll ?? 0,
        'YXZ'
      );
      v.bodyGroup.rotation.x = s.pitch;
      v.bodyGroup.rotation.z = s.roll;
      v.root.updateMatrixWorld(true);

      // Update police flashing red/blue lightbar
      if (v.state.isPolice && v.lightbarRedMat && v.lightbarBlueMat) {
        if (v.sirenLightsActive) {
          v.lightbarRedMat.color.set(flashPhase === 0 ? '#ff1e38' : '#3d0c14');
          v.lightbarBlueMat.color.set(flashPhase === 1 ? '#1e88ff' : '#0c1c3d');
        } else {
          v.lightbarRedMat.color.set('#551118');
          v.lightbarBlueMat.color.set('#112255');
        }
      }

      // Update shared instanced headlights & brake lights flush against measured bumper bounds
      const b = v.bounds;
      const halfX = (b.maxX - b.minX) * 0.5;
      const centerX = (b.minX + b.maxX) * 0.5;
      const lightSpread = halfX * 0.62;
      const lampY = b.minY + (b.maxY - b.minY) * 0.36;
      const frontZ = b.maxZ + 0.008;
      const rearZ = b.minZ - 0.008;

      v.bodyGroup.matrixWorld.decompose(
        this.tmpVec,
        this.tmpQuat,
        this.tmpScale
      );

      if (this.headlightMesh) {
        for (let side = 0; side < 2; side++) {
          const sign = side === 0 ? -1 : 1;
          this.tmpVec
            .set(centerX + lightSpread * sign, lampY, frontZ)
            .applyMatrix4(v.bodyGroup.matrixWorld);
          this.tmpScale.setScalar(headScale);
          this.tmpMat.compose(this.tmpVec, this.tmpQuat, this.tmpScale);
          this.headlightMesh.setMatrixAt(i * 2 + side, this.tmpMat);
        }
      }

      if (this.brakelightMesh) {
        const brakeScale = s.isBraking
          ? 1.12
          : this.nightFactor > 0.2
            ? 0.72
            : 0.001;
        for (let side = 0; side < 2; side++) {
          const sign = side === 0 ? -1 : 1;
          this.tmpVec
            .set(centerX + lightSpread * sign, lampY, rearZ)
            .applyMatrix4(v.bodyGroup.matrixWorld);
          this.tmpScale.setScalar(brakeScale);
          this.tmpMat.compose(this.tmpVec, this.tmpQuat, this.tmpScale);
          this.brakelightMesh.setMatrixAt(i * 2 + side, this.tmpMat);
        }
      }

      // Emit twin rear-wheel skid marks when drifting
      const sinH = Math.sin(s.heading);
      const cosH = Math.cos(s.heading);
      const leftX = cosH;
      const leftZ = -sinH;
      const rearAxleOffset = b.minZ * 0.62;
      const wheelTrack = halfX * 0.78;
      const rlX = s.x + sinH * rearAxleOffset + leftX * wheelTrack;
      const rlZ = s.z + cosH * rearAxleOffset + leftZ * wheelTrack;
      const rrX = s.x + sinH * rearAxleOffset - leftX * wheelTrack;
      const rrZ = s.z + cosH * rearAxleOffset - leftZ * wheelTrack;

      if (s.driftIntensity > 0.25 && s.speed > 2.0) {
        if (v.hadSkidPrev) {
          this.skidPool.addSegment(
            v.prevRearLeftX,
            v.prevRearLeftZ,
            rlX,
            rlZ,
            0.14,
            s.driftIntensity,
            s.y
          );
          this.skidPool.addSegment(
            v.prevRearRightX,
            v.prevRearRightZ,
            rrX,
            rrZ,
            0.14,
            s.driftIntensity,
            s.y
          );
        }
        v.hadSkidPrev = true;
      } else {
        v.hadSkidPrev = false;
      }
      v.prevRearLeftX = rlX;
      v.prevRearLeftZ = rlZ;
      v.prevRearRightX = rrX;
      v.prevRearRightZ = rrZ;
    }

    if (this.headlightMesh)
      this.headlightMesh.instanceMatrix.needsUpdate = true;
    if (this.brakelightMesh)
      this.brakelightMesh.instanceMatrix.needsUpdate = true;
  }

  // -------------------------------------------------------------------------
  // Cleanup
  // -------------------------------------------------------------------------

  private disposeGroup(group: THREE.Group) {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material)
          ? obj.material
          : [obj.material];
        mats.forEach((m) => m?.dispose?.());
      }
    });
  }

  dispose() {
    this.disposed = true;
    for (const v of this.vehicles) {
      this.disposeGroup(v.root);
    }
    this.vehicles.length = 0;
    this.vehicleById.clear();

    if (this.headlightMesh) {
      this.headlightMesh.geometry.dispose();
      this.headlightMesh = null;
    }
    if (this.brakelightMesh) {
      this.brakelightMesh.geometry.dispose();
      this.brakelightMesh = null;
    }
    this.headlightMat.dispose();
    this.brakelightMat.dispose();
    this.skidPool.dispose();
    this.scene.remove(this.root);
  }
}
