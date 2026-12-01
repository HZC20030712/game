/**
 * World layout & terrain height model for the open-world city.
 *
 * Units: 1 world unit ≈ 1.75 m (a pedestrian is 1.0 tall).
 * Axes: +X east, +Z south. The legacy harbour pier/boathouse sits at the
 * origin, which is the SE corner of the mainland; the city grows north-west,
 * mountains rise in the far north and an island lies east across a strait,
 * reached by a cable-stayed bridge.
 *
 * This module is renderer-agnostic (no three.js import) so it can be baked and
 * inspected from Node for debugging.
 */

export const SEA_LEVEL = -0.32;

/** Baked terrain extent (outside is open sea floor). */
export const WORLD_MIN_X = -1150;
export const WORLD_MAX_X = 560;
export const WORLD_MIN_Z = -1250;
export const WORLD_MAX_Z = 260;

/** Playable bounds (cars / player clamp). */
export const PLAY_BOUNDS = {
  minX: -1060,
  maxX: 470,
  minZ: -1160,
  maxZ: 150,
};

// ---------------------------------------------------------------------------
// Districts
// ---------------------------------------------------------------------------

export type DistrictId =
  | 'harbour' // legacy pier corner near origin (kept flat)
  | 'beach' // Ocean Drive art-deco strip + sand
  | 'downtown' // skyscrapers, bank HQ
  | 'midtown' // mid-rise commercial / apartments
  | 'slums' // dense shacks, dirt lanes
  | 'port' // industrial docks, containers, cranes
  | 'hills' // villas with pools
  | 'mountains' // wilderness, rock & snow
  | 'island' // resort island across the bridge
  | 'airfield' // western plain with the Starport runway
  | 'sea';

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const DISTRICT_RECTS: Record<
  Exclude<DistrictId, 'sea' | 'mountains' | 'island'>,
  Rect
> = {
  harbour: { minX: -70, maxX: 20, minZ: -46, maxZ: 20 },
  beach: { minX: -84, maxX: 20, minZ: -680, maxZ: 20 },
  downtown: { minX: -400, maxX: -170, minZ: -520, maxZ: -270 },
  midtown: { minX: -400, maxX: -84, minZ: -270, maxZ: -40 },
  slums: { minX: -660, maxX: -400, minZ: -280, maxZ: -40 },
  port: { minX: -820, maxX: -560, minZ: -70, maxZ: 12 },
  hills: { minX: -760, maxX: -400, minZ: -640, maxZ: -280 },
  airfield: { minX: -880, maxX: -660, minZ: -270, maxZ: -80 },
};

// ---------------------------------------------------------------------------
// Game venues: themed landmark sites that host the platform's game zones.
// Walking into a venue's portal ring opens that zone's game feed.
// ---------------------------------------------------------------------------

export type VenueId =
  | 'plaza'
  | 'beach'
  | 'racing'
  | 'forest'
  | 'airport'
  | 'ski';

export interface VenuePad {
  id: VenueId;
  /** Portal ring position (venue entrance) */
  x: number;
  z: number;
  /** Flattened pad (centre + half extents) */
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  /** Blend distance beyond the pad edge */
  blend: number;
  /** Fixed pad height, or null to use the natural height at the centre */
  y: number | null;
}

export const VENUES: VenuePad[] = [
  // Downtown central plaza with the AI crystal tower
  {
    id: 'plaza',
    x: -285,
    z: -372,
    cx: -285,
    cz: -395,
    hx: 36,
    hz: 36,
    blend: 30,
    y: null,
  },
  // Legacy harbour pier / boathouse (already flat, no pad)
  {
    id: 'beach',
    x: 2.2,
    z: 8.2,
    cx: 2.2,
    cz: 8.2,
    hx: 0,
    hz: 0,
    blend: 0,
    y: 0,
  },
  // Neon speedway in south Midtown
  {
    id: 'racing',
    x: -250,
    z: -112,
    cx: -250,
    cz: -150,
    hx: 84,
    hz: 46,
    blend: 34,
    y: null,
  },
  // Pine camp in the Sierra foothills
  {
    id: 'forest',
    x: -262,
    z: -652,
    cx: -262,
    cz: -682,
    hx: 46,
    hz: 40,
    blend: 40,
    y: null,
  },
  // Starport: runway along X on the western plain
  {
    id: 'airport',
    x: -700,
    z: -150,
    cx: -770,
    cz: -180,
    hx: 112,
    hz: 44,
    blend: 40,
    y: null,
  },
  // Sierra Blanca ski resort: base lodge, pistes climb north
  {
    id: 'ski',
    x: -420,
    z: -748,
    cx: -420,
    cz: -770,
    hx: 44,
    hz: 30,
    blend: 46,
    y: null,
  },
];

export function venueById(id: VenueId): VenuePad {
  const v = VENUES.find((p) => p.id === id);
  if (!v) throw new Error(`unknown venue ${id}`);
  return v;
}

function padDistance(p: VenuePad, x: number, z: number): number {
  const qx = Math.abs(x - p.cx) - p.hx;
  const qz = Math.abs(z - p.cz) - p.hz;
  return (
    Math.hypot(Math.max(0, qx), Math.max(0, qz)) + Math.min(Math.max(qx, qz), 0)
  );
}

/** True if (x,z) is inside a venue pad (+margin): city generator keeps it clear. */
export function inVenuePad(x: number, z: number, margin = 0): VenueId | null {
  for (const p of VENUES) {
    if (p.hx <= 0) continue;
    if (padDistance(p, x, z) < margin) return p.id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Road grid (axis-aligned so traffic lanes stay simple). The legacy Ocean
// Drive core keeps its own hand-built streets inside LEGACY_RECT; these lines
// continue them outward across the whole map.
// ---------------------------------------------------------------------------

export const ROAD_X_LINES = [
  -1.6, -26, -50, -76, -102, -150, -205, -260, -315, -370, -430, -490, -550,
  -610, -670, -730, -800, -860, 205, 262, 320,
] as const;
export const ROAD_Z_LINES = [
  -1.6, -24, -50, -76, -102, -160, -220, -275, -330, -385, -440, -495, -550,
  -610, -670,
] as const;
/** Lane offset from the road centre line (matches the legacy streets). */
export const LANE_OFFSET = 1.65;
/** Asphalt half width. */
export const ROAD_HALF = 3.7;
/** Asphalt + sidewalk half width. */
export const ROAD_EDGE = 5.6;
export const LEGACY_RECT: Rect = { minX: -106, maxX: 14, minZ: -106, maxZ: 14 };

export function inLegacyCore(x: number, z: number, pad = 0): boolean {
  return inRect(LEGACY_RECT, x, z, pad);
}

function nearestLine(lines: readonly number[], v: number): number {
  let best = lines[0];
  for (const l of lines) if (Math.abs(l - v) < Math.abs(best - v)) best = l;
  return best;
}

let evaluatingRoads = false;

const padHeights = new Map<VenueId, number>();
let evaluatingPads = false;

export const ISLAND_CENTER = { x: 262, z: -330 };
export const ISLAND_RADIUS = 136;

/** Bridge: runs along X at constant Z from Ocean Drive to the island ring road. */
export const BRIDGE = {
  z: -330,
  x0: -18, // west abutment (just east of the x=-26 avenue)
  x1: 156, // east abutment (island ring road)
  halfWidth: 6.2,
  midY: 13.5,
  towers: [24, 104] as const,
};

function inRect(r: Rect, x: number, z: number, pad = 0): boolean {
  return (
    x >= r.minX - pad &&
    x <= r.maxX + pad &&
    z >= r.minZ - pad &&
    z <= r.maxZ + pad
  );
}

// ---------------------------------------------------------------------------
// Noise (deterministic value noise + fbm / ridged)
// ---------------------------------------------------------------------------

function hash2(ix: number, iz: number): number {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

export function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return (a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz) * 2 - 1;
}

export function fbm(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq + i * 17.3, z * freq - i * 9.1) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function ridged(x: number, z: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  let prev = 1;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(valueNoise(x * freq + i * 31.7, z * freq + i * 11.9));
    n *= n;
    sum += n * amp * prev;
    prev = n;
    norm += amp;
    amp *= 0.52;
    freq *= 2.1;
  }
  return sum / norm;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// ---------------------------------------------------------------------------
// Coastline signed distance (negative = land)
// ---------------------------------------------------------------------------

/**
 * Mainland: a giant rounded box whose SE corner is exactly the legacy island
 * corner (so the preserved harbour pier stays on the waterline). Large-scale
 * coastline wiggle fades in away from that corner.
 */
function mainlandSdf(x: number, z: number): number {
  const fadeE = smoothstep(-90, -260, z);
  const fadeS = smoothstep(-110, -280, x);
  const wigE =
    fadeE *
    (95 * fbm(z / 210 + 4.2, 1.7, 3) + 9 * Math.sin(z * 0.031 + 2.1) - 8);
  const wigS =
    fadeS *
    (80 * fbm(x / 200 - 2.6, 8.3, 3) + 7 * Math.sin(x * 0.037 + 0.4) - 6);
  const cx = -446.5;
  const cz = -571.75;
  const hx = 453.5;
  const hz = 578.25;
  const qx =
    Math.abs(
      x - cx + 0.85 * Math.sin(0.16 * z) + 0.42 * Math.cos(0.31 * z) - wigE
    ) - hx;
  const qz =
    Math.abs(
      z - cz + 0.88 * Math.cos(0.17 * x) - 0.44 * Math.sin(0.29 * x) - wigS
    ) - hz;
  let d =
    Math.hypot(Math.max(0, qx), Math.max(0, qz)) +
    Math.min(Math.max(qx, qz), 0) -
    4.5;

  // Industrial port basin carved into the south coast
  const pbx = Math.abs(x + 690) - 70;
  const pbz = Math.abs(z + 6) - 44;
  const portBasin =
    Math.hypot(Math.max(0, pbx), Math.max(0, pbz)) +
    Math.min(Math.max(pbx, pbz), 0) -
    6;
  d = Math.max(d, -portBasin);

  // Coral Bay marina inlet on the east coast
  const bay = Math.hypot((x - 14) * 0.8, z + 600) - 64;
  d = Math.max(d, -bay);
  return d;
}

function islandSdf(x: number, z: number): number {
  const dx = x - ISLAND_CENTER.x;
  const dz = z - ISLAND_CENTER.z;
  const r = Math.hypot(dx, dz);
  const a = Math.atan2(dz, dx);
  const R =
    ISLAND_RADIUS +
    13 * Math.sin(3 * a + 0.6) +
    8 * Math.sin(5 * a + 2.2) +
    5 * Math.sin(9 * a + 1.1);
  return r - R;
}

export function coastSdf(x: number, z: number): number {
  return Math.min(mainlandSdf(x, z), islandSdf(x, z));
}

// ---------------------------------------------------------------------------
// Raw analytic height
// ---------------------------------------------------------------------------

function seaFloor(d: number): number {
  return Math.max(-46, SEA_LEVEL - d * 0.36);
}

/** Inland height for the mainland (before beach blend). */
function mainlandInland(x: number, z: number): number {
  // Gentle rise toward the north-west (city sits on rolling ground)
  const rise = 0.011 * Math.max(0, -(x + z) - 60);
  // Rolling city hills (low frequency so draped roads stay drivable)
  const roll = 4.2 * fbm(x / 240 + 3.1, z / 240 - 7.4, 3);
  let h = 1.1 + rise + Math.max(-1.2, roll);

  // Downtown plateau: flatten a bit so towers sit nicely
  const dt = DISTRICT_RECTS.downtown;
  const inDt =
    smoothstep(-60, 0, x - dt.minX) *
    smoothstep(-60, 0, dt.maxX - x) *
    smoothstep(-60, 0, z - dt.minZ) *
    smoothstep(-60, 0, dt.maxZ - z);
  h = lerp(h, 9.5 + 1.5 * fbm(x / 400, z / 400, 2), inDt * 0.8);

  // Slums & port lowlands
  const sl = DISTRICT_RECTS.slums;
  const inSl =
    smoothstep(-70, 10, x - sl.minX) *
    smoothstep(-70, 10, sl.maxX - x) *
    smoothstep(-70, 10, z - sl.minZ) *
    smoothstep(-70, 10, sl.maxZ - z);
  h = lerp(h, 2.4 + 1.6 * fbm(x / 90, z / 90, 3), inSl * 0.85);
  const pt = DISTRICT_RECTS.port;
  const inPt =
    smoothstep(-40, 0, x - pt.minX) *
    smoothstep(-40, 0, pt.maxX - x) *
    smoothstep(-60, 0, z - pt.minZ);
  h = lerp(h, 1.2, inPt);

  // Coral Heights: villa hills in the west
  const hd = Math.hypot((x + 590) / 230, (z + 470) / 200);
  h += 46 * Math.exp(-hd * hd * 1.4) * (0.75 + 0.25 * fbm(x / 70, z / 70, 3));

  // Northern range: foothills -> snowy peaks
  const north = smoothstep(-560, -860, z);
  if (north > 0) {
    const r = ridged(x / 210 + 11.7, z / 210 - 3.3, 5);
    const massif = 60 + 205 * r;
    const peakBias = 1 + 0.35 * Math.exp(-(((x + 420) / 260) ** 2));
    h += north * north * massif * peakBias;
    h += north * 14 * fbm(x / 40, z / 40, 3);
  }
  return h;
}

function islandInland(x: number, z: number): number {
  const dx = x - (ISLAND_CENTER.x + 18);
  const dz = z - (ISLAND_CENTER.z - 22);
  const hill = 34 * Math.exp(-(dx * dx + dz * dz) / (2 * 62 * 62));
  return 1.2 + hill + 2.2 * fbm(x / 60, z / 60, 3);
}

/** Analytic ground height (no bridge). Slow-ish: prefer the baked field. */
export function rawGroundHeight(x: number, z: number): number {
  const dMain = mainlandSdf(x, z);
  const dIsl = islandSdf(x, z);
  const d = Math.min(dMain, dIsl);
  if (d >= 0) return seaFloor(d);

  const c = -d; // inland distance
  const onIsland = dIsl < dMain;

  // Legacy harbour corner: perfectly flat at y=0 like the original island.
  const legacy = !onIsland
    ? smoothstep(-176, -124, x) * smoothstep(-176, -124, z)
    : 0;

  // Beach ramp: wet sand -> dry sand -> blend into inland
  const beachH = SEA_LEVEL + Math.min(c, 30) * 0.055;
  const inland = onIsland ? islandInland(x, z) : mainlandInland(x, z);
  const beachBlend = smoothstep(14, 42, c);
  let h = lerp(beachH, Math.max(beachH, inland), beachBlend);

  if (legacy > 0) {
    const legacyH = Math.min(0, SEA_LEVEL + c * 0.4);
    h = lerp(h, legacyH, legacy);
  }

  // Venue pads: flatten to a single height so landmarks sit cleanly
  if (!evaluatingPads) {
    for (const p of VENUES) {
      if (p.hx <= 0) continue;
      const pd = padDistance(p, x, z);
      if (pd > p.blend) continue;
      let py = p.y ?? padHeights.get(p.id);
      if (py === undefined) {
        evaluatingPads = true;
        py = Math.max(0.8, rawGroundHeight(p.cx, p.cz));
        evaluatingPads = false;
        padHeights.set(p.id, py);
      }
      h = lerp(h, py, 1 - smoothstep(0, p.blend, pd));
    }
  }

  // Road beds: remove cross-slope so streets stay level side to side
  if (!evaluatingRoads && c > 6 && !inRect(LEGACY_RECT, x, z, 4)) {
    const lx = nearestLine(ROAD_X_LINES, x);
    const lz = nearestLine(ROAD_Z_LINES, z);
    const dx = Math.abs(x - lx);
    const dz = Math.abs(z - lz);
    const d = Math.min(dx, dz);
    if (d < ROAD_EDGE + 8) {
      evaluatingRoads = true;
      const centre = dx < dz ? rawGroundHeight(lx, z) : rawGroundHeight(x, lz);
      evaluatingRoads = false;
      if (centre > SEA_LEVEL + 0.4 && centre < 125) {
        h = lerp(h, centre, 1 - smoothstep(ROAD_EDGE, ROAD_EDGE + 8, d));
      }
    }
  }

  // Bridge embankments: raise ground to the deck where the bridge meets land
  const bz = Math.abs(z - BRIDGE.z);
  if (bz < BRIDGE.halfWidth + 10 && x > BRIDGE.x0 - 2 && x < BRIDGE.x1 + 2) {
    const deck = bridgeDeckY(x);
    const w = 1 - smoothstep(BRIDGE.halfWidth, BRIDGE.halfWidth + 10, bz);
    h = Math.max(h, lerp(h, deck - 0.05, w * smoothstep(0, 3, c)));
  }
  return h;
}

// ---------------------------------------------------------------------------
// Bridge deck profile
// ---------------------------------------------------------------------------

let bridgeEndW = 1.5;
let bridgeEndE = 1.5;

export function bridgeDeckY(x: number): number {
  const t = (x - BRIDGE.x0) / (BRIDGE.x1 - BRIDGE.x0);
  if (t <= 0) return bridgeEndW;
  if (t >= 1) return bridgeEndE;
  // Climb over the first/last 26% then a gentle crown across the span
  const up = smoothstep(0, 0.26, t);
  const down = smoothstep(1, 0.74, t);
  const ramp = Math.min(up, down);
  const ends = lerp(bridgeEndW, bridgeEndE, t);
  const crown = 1 - (2 * t - 1) ** 2;
  return lerp(ends, BRIDGE.midY + crown * 1.2, ramp);
}

export function isOnBridgeDeck(x: number, z: number): boolean {
  return (
    Math.abs(z - BRIDGE.z) <= BRIDGE.halfWidth &&
    x >= BRIDGE.x0 &&
    x <= BRIDGE.x1
  );
}

// ---------------------------------------------------------------------------
// Baked height field
// ---------------------------------------------------------------------------

export const HF_CELL = 2;
const HF_W = Math.round((WORLD_MAX_X - WORLD_MIN_X) / HF_CELL) + 1;
const HF_H = Math.round((WORLD_MAX_Z - WORLD_MIN_Z) / HF_CELL) + 1;
let hfData: Float32Array | null = null;

export function bakeHeightField(): Float32Array {
  if (hfData) return hfData;
  // Abutment heights from raw ground just beyond each end (without bridge)
  bridgeEndW = Math.max(0.6, rawGroundNoBridge(BRIDGE.x0 - 1, BRIDGE.z));
  bridgeEndE = Math.max(0.6, rawGroundNoBridge(BRIDGE.x1 + 1, BRIDGE.z));
  const data = new Float32Array(HF_W * HF_H);
  for (let j = 0; j < HF_H; j++) {
    const z = WORLD_MIN_Z + j * HF_CELL;
    for (let i = 0; i < HF_W; i++) {
      const x = WORLD_MIN_X + i * HF_CELL;
      data[j * HF_W + i] = rawGroundHeight(x, z);
    }
  }
  hfData = data;
  return data;
}

function rawGroundNoBridge(x: number, z: number): number {
  const saveW = bridgeEndW;
  const saveE = bridgeEndE;
  // Evaluate away from the embankment influence
  const h = rawGroundHeight(x, z + BRIDGE.halfWidth + 12);
  bridgeEndW = saveW;
  bridgeEndE = saveE;
  return h;
}

export function heightFieldInfo() {
  return {
    width: HF_W,
    height: HF_H,
    cell: HF_CELL,
    minX: WORLD_MIN_X,
    minZ: WORLD_MIN_Z,
    data: bakeHeightField(),
  };
}

/** Terrain ground height (bilinear on the baked field). */
export function groundHeight(x: number, z: number): number {
  const data = hfData ?? bakeHeightField();
  const fx = (x - WORLD_MIN_X) / HF_CELL;
  const fz = (z - WORLD_MIN_Z) / HF_CELL;
  if (fx < 0 || fz < 0 || fx >= HF_W - 1 || fz >= HF_H - 1) {
    return seaFloor(Math.max(1, coastSdf(x, z)));
  }
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const k = j * HF_W + i;
  const a = data[k];
  const b = data[k + 1];
  const c = data[k + HF_W];
  const d = data[k + HF_W + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}

/** Drivable / walkable surface height including the bridge deck. */
export function surfaceHeight(x: number, z: number): number {
  const g = groundHeight(x, z);
  if (isOnBridgeDeck(x, z)) return Math.max(g, bridgeDeckY(x));
  return g;
}

/** Slope magnitude (rise/run) of the surface at a point. */
export function surfaceSlope(x: number, z: number, e = 1.0): number {
  const dx = surfaceHeight(x + e, z) - surfaceHeight(x - e, z);
  const dz = surfaceHeight(x, z + e) - surfaceHeight(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

/** True if a point is standing on land or the bridge (not in the sea). */
export function isDryLand(x: number, z: number): boolean {
  if (isOnBridgeDeck(x, z)) return true;
  return groundHeight(x, z) > SEA_LEVEL + 0.18;
}

export function districtAt(x: number, z: number): DistrictId {
  if (groundHeight(x, z) <= SEA_LEVEL && !isOnBridgeDeck(x, z)) return 'sea';
  if (islandSdf(x, z) < 4) return 'island';
  const R = DISTRICT_RECTS;
  if (inRect(R.harbour, x, z)) return 'harbour';
  if (inRect(R.beach, x, z)) return 'beach';
  if (inRect(R.port, x, z)) return 'port';
  if (inRect(R.downtown, x, z)) return 'downtown';
  if (inRect(R.slums, x, z)) return 'slums';
  if (inRect(R.midtown, x, z)) return 'midtown';
  if (inRect(R.hills, x, z)) return 'hills';
  if (inRect(R.airfield, x, z)) return 'airfield';
  if (z < -640) return 'mountains';
  return 'midtown';
}

/** Ski resort snowfield: snow cover reaches down to the base lodge here. */
export const SKI_FIELD = { x: -420, z: -850, radius: 150, baseY: 92 };

export function skiSnowFactor(x: number, z: number, h: number): number {
  const d = Math.hypot(x - SKI_FIELD.x, (z - SKI_FIELD.z) * 0.8);
  return (
    (1 - smoothstep(SKI_FIELD.radius * 0.6, SKI_FIELD.radius, d)) *
    smoothstep(SKI_FIELD.baseY - 4, SKI_FIELD.baseY + 6, h)
  );
}

/** Readable district names for HUD (original, fictional). */
export const DISTRICT_NAMES: Record<DistrictId, { en: string; zh: string }> = {
  harbour: { en: 'Old Harbour', zh: '老港码头' },
  beach: { en: 'Ocean Drive', zh: '海洋大道' },
  downtown: { en: 'Downtown Solana', zh: '索拉纳市中心' },
  midtown: { en: 'Midtown', zh: '中城' },
  slums: { en: 'Tin Flats', zh: '铁皮滩' },
  port: { en: 'Cargo Port', zh: '货运港' },
  hills: { en: 'Coral Heights', zh: '珊瑚高地' },
  mountains: { en: 'Sierra Blanca', zh: '白岭山脉' },
  island: { en: 'Palmera Key', zh: '棕榈岛' },
  airfield: { en: 'Starport Plains', zh: '星港平原' },
  sea: { en: 'Open Sea', zh: '外海' },
};
