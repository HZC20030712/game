import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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

export type SidewalkRoute = Array<[number, number]>;

export interface WorldShop {
  id: string;
  name: string;
  kind: 'respray' | 'upgrade' | 'arcade';
  x: number;
  z: number;
  radius: number;
  cost: number;
}

export interface MiamiBlock {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface MiamiMapResult {
  root: THREE.Group;
  colliders: CityCollider[];
  lanes: RoadLane[];
  sidewalks: SidewalkRoute[];
  shops: WorldShop[];
  neonMaterials: THREE.MeshStandardMaterial[];
  streetLights: THREE.MeshStandardMaterial[];
  setNight: (nightFactor: number) => void;
  dispose: () => void;
}

// Unified 4x Miami Island urban footprint (covers entire legacy core + new districts seamlessly).
const GROUND_MIN_X = -114;
const GROUND_MAX_X = 7.0;
const GROUND_MIN_Z = -114;
const GROUND_MAX_Z = 4.2;
const GROUND_W = GROUND_MAX_X - GROUND_MIN_X; // 121
const GROUND_D = GROUND_MAX_Z - GROUND_MIN_Z; // 118.2

// Major avenues (North-South, constant X) and boulevards (East-West, constant Z)
const ROAD_X = [-102, -76, -50, -26, -12, -1.6] as const;
const ROAD_Z = [-102, -76, -50, -24, -1.6] as const;

const ART_DECO_SIGNS = [
  'COLONY HOTEL',
  'PALM ROYALE',
  'OCEAN VIEW',
  'SUNSET CLUB',
  'CLEVELANDER',
  'FLAMINGO',
  'STARLIGHT',
  'CARLYLE',
];

// Vibrant 1980s Miami pastel Art Deco stucco palette
const PASTEL_PLASTER = [
  '#f4c2c8', // Miami pastel pink
  '#a9dcd2', // Art Deco mint teal
  '#f4c4a8', // Warm coral peach
  '#f2e3b6', // Sunlit buttercream
  '#aed9e6', // Biscayne sky aqua
  '#dac8e6', // Soft lavender
  '#f2ead9', // Art Deco ivory
  '#efadb3', // Flamingo blush
];

const PASTEL_TRIM = [
  '#d85a7f', // Deep flamingo rose
  '#2c8c89', // Deco turquoise
  '#d96b4b', // Sunset terracotta
  '#c9973b', // Warm Art Deco gold
  '#2f7fa3', // Ocean teal
  '#8c5ca8', // Synth orchid
  '#c86472', // Coral rose
  '#2c7a78', // Deep mint
];

const TOWER_PLASTER = [
  '#e7e3d9',
  '#d8e4e6',
  '#ebd8d4',
  '#d4dde6',
  '#e6e0cc',
  '#d4e5df',
  '#e3d8e6',
  '#e6ddd2',
];

const TOWER_GLASS = [
  '#225c6e',
  '#1f4b6e',
  '#2a6462',
  '#2e466e',
  '#205e66',
  '#264e73',
  '#354b6e',
  '#225663',
];

function seededRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function makeCanvas(w: number, h = w): CanvasRenderingContext2D {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return el.getContext('2d')!;
}

function makeTexture(ctx: CanvasRenderingContext2D): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(ctx.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

type GeometryList = THREE.BufferGeometry[];

function tintGeometry(g: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

/**
 * Generates a unified 2048x2048 road & sidewalk texture covering the ENTIRE 4x Miami island
 * (including the legacy central/west core) with crisp dark charcoal asphalt, white dashed lane
 * dividers, double-yellow centerlines, stone curbs, and zebra crosswalks — zero visual seams.
 */
function createRoadTextures(): readonly [THREE.CanvasTexture, THREE.CanvasTexture] {
  const c = makeCanvas(2048, 2048);
  const scaleX = c.canvas.width / GROUND_W;
  const scaleZ = c.canvas.height / GROUND_D;
  const rand = seededRandom(198605);

  c.save();
  c.scale(scaleX, scaleZ);
  c.translate(-GROUND_MIN_X, -GROUND_MIN_Z);

  // Sun-bleached Art Deco limestone sidewalk base across the entire island
  c.fillStyle = '#d8ccb8';
  c.fillRect(GROUND_MIN_X, GROUND_MIN_Z, GROUND_W, GROUND_D);

  // Subtle sidewalk paving tile grid
  c.strokeStyle = 'rgba(130, 118, 102, 0.24)';
  c.lineWidth = 0.04;
  c.beginPath();
  for (let x = GROUND_MIN_X; x <= GROUND_MAX_X; x += 1.4) {
    c.moveTo(x, GROUND_MIN_Z);
    c.lineTo(x, GROUND_MAX_Z);
  }
  for (let z = GROUND_MIN_Z; z <= GROUND_MAX_Z; z += 1.4) {
    c.moveTo(GROUND_MIN_X, z);
    c.lineTo(GROUND_MAX_X, z);
  }
  c.stroke();

  interface RoadSegment {
    x0: number;
    z0: number;
    x1: number;
    z1: number;
    width: number;
    lanesPerSide: number;
  }

  const segments: RoadSegment[] = [
    // North-South avenues
    { x0: -102, z0: -105.5, x1: -102, z1: 1.8, width: 6.6, lanesPerSide: 2 },
    { x0: -76, z0: -105.5, x1: -76, z1: 1.8, width: 6.6, lanesPerSide: 2 },
    { x0: -50, z0: -105.5, x1: -50, z1: 1.8, width: 6.6, lanesPerSide: 2 },
    { x0: -26, z0: -105.5, x1: -26, z1: 1.8, width: 6.6, lanesPerSide: 2 },
    { x0: -12, z0: -105.5, x1: -12, z1: 1.8, width: 5.4, lanesPerSide: 1 },
    { x0: -1.6, z0: -105.5, x1: -1.6, z1: 4.2, width: 5.4, lanesPerSide: 1 },
    // East-West boulevards
    { x0: -105.5, z0: -102, x1: 5.2, z1: -102, width: 6.6, lanesPerSide: 2 },
    { x0: -105.5, z0: -76, x1: 5.2, z1: -76, width: 6.6, lanesPerSide: 2 },
    { x0: -105.5, z0: -50, x1: 5.2, z1: -50, width: 6.6, lanesPerSide: 2 },
    { x0: -105.5, z0: -24, x1: 5.2, z1: -24, width: 6.6, lanesPerSide: 2 },
    { x0: -105.5, z0: -1.6, x1: 5.2, z1: -1.6, width: 6.4, lanesPerSide: 2 },
  ];

  const strokeSegment = (s: RoadSegment, extraWidth: number, color: string) => {
    c.strokeStyle = color;
    c.lineWidth = s.width + extraWidth;
    c.lineCap = 'square';
    c.beginPath();
    c.moveTo(s.x0, s.z0);
    c.lineTo(s.x1, s.z1);
    c.stroke();
  };

  // 1. Raised light concrete curb shoulder
  for (const s of segments) strokeSegment(s, 0.72, '#b8afa0');
  // 2. Curb shadow line
  for (const s of segments) strokeSegment(s, 0.18, '#6a6864');
  // 3. Rich dark charcoal asphalt (matches the target Miami visual standard everywhere!)
  for (const s of segments) strokeSegment(s, 0, '#2e3238');

  // A linear roughness atlas lets sunlight rake across polished wheel paths.
  const rough = makeCanvas(512);
  rough.scale(512 / GROUND_W, 512 / GROUND_D);
  rough.translate(-GROUND_MIN_X, -GROUND_MIN_Z);
  rough.fillStyle = '#ededed';
  rough.fillRect(GROUND_MIN_X, GROUND_MIN_Z, GROUND_W, GROUND_D);
  for (const s of segments) {
    const vertical = s.x0 === s.x1;
    const length = Math.hypot(s.x1 - s.x0, s.z1 - s.z0);
    const lanes = s.lanesPerSide * 2;
    const laneWidth = s.width / lanes;
    for (const ctx of [c, rough]) {
      ctx.save();
      ctx.translate(s.x0, s.z0);
      if (vertical) ctx.rotate(Math.PI / 2);
      if (ctx === rough) {
        ctx.fillStyle = '#bcbcbc';
        ctx.fillRect(0, -s.width / 2, length, s.width);
      }
      for (let lane = 0; lane < lanes; lane++) {
        const center = -s.width / 2 + (lane + 0.5) * laneWidth;
        for (const side of [-1, 1]) {
          const y = center + side * laneWidth * 0.26;
          const radius = laneWidth * 0.20;
          const band = ctx.createLinearGradient(0, y - radius, 0, y + radius);
          const color = ctx === rough ? '104,104,104' : '14,17,20';
          band.addColorStop(0, 'rgba(' + color + ',0)');
          band.addColorStop(0.5, 'rgba(' + color + (ctx === rough ? ',0.92)' : ',0.27)'));
          band.addColorStop(1, 'rgba(' + color + ',0)');
          ctx.fillStyle = band;
          ctx.fillRect(0, y - radius, length, 2 * radius);
        }
      }
      ctx.restore();
    }
  }

  // 4. Crisp road markings: double-yellow centerlines, white dashed lane dividers, edge lines, zebra crosswalks
  for (const s of segments) {
    const isVert = s.x0 === s.x1;
    const lo = isVert ? s.z0 : s.x0;
    const hi = isVert ? s.z1 : s.x1;
    const fixed = isVert ? s.x0 : s.z0;
    const halfW = s.width / 2;

    const crossings = segments
      .filter((o) => {
        const oVert = o.x0 === o.x1;
        if (oVert === isVert) return false;
        const oFixed = oVert ? o.x0 : o.z0;
        const oLo = oVert ? o.z0 : o.x0;
        const oHi = oVert ? o.z1 : o.x1;
        return oFixed >= lo - 0.5 && oFixed <= hi + 0.5 && fixed >= oLo - 0.5 && fixed <= oHi + 0.5;
      })
      .map((o) => ({ coord: o.x0 === o.x1 ? o.x0 : o.z0, halfW: o.width / 2 }));

    const fillBar = (t: number, off: number, len: number, thick: number, color: string) => {
      c.fillStyle = color;
      if (isVert) {
        c.fillRect(fixed + off - thick / 2, t, thick, len);
      } else {
        c.fillRect(t, fixed + off - thick / 2, len, thick);
      }
    };

    const nearCrossing = (t: number, pad: number) =>
      crossings.some((cr) => Math.abs(cr.coord - t) < cr.halfW + pad);

    // Double yellow centerline + crisp white dashed lane dividers + solid white shoulder lines
    for (let t = lo + 0.4; t < hi - 0.8; t += 1.6) {
      if (nearCrossing(t + 0.6, 1.85)) continue;
      // Double yellow centerlines
      fillBar(t, -0.09, 1.62, 0.075, '#e8b931');
      fillBar(t, 0.09, 1.62, 0.075, '#e8b931');
      // White edge lines
      fillBar(t, -(halfW - 0.22), 1.62, 0.07, 'rgba(240, 244, 248, 0.72)');
      fillBar(t, halfW - 0.22, 1.62, 0.07, 'rgba(240, 244, 248, 0.72)');
      // Crisp white dashed lane dividers for 4-lane boulevards
      if (s.lanesPerSide >= 2) {
        const dashOffset = halfW * 0.5;
        fillBar(t + 0.15, -dashOffset, 0.85, 0.085, 'rgba(248, 250, 252, 0.92)');
        fillBar(t + 0.15, dashOffset, 0.85, 0.085, 'rgba(248, 250, 252, 0.92)');
      }
    }

    // Bold zebra crosswalks & stop bars at every intersection
    for (const cr of crossings) {
      for (const dir of [-1, 1]) {
        const cwStart = cr.coord + dir * (cr.halfW + 0.35);
        if (cwStart < lo + 0.4 || cwStart > hi - 0.4) continue;
        const barPos = dir > 0 ? cwStart : cwStart - 1.15;
        for (let off = -(halfW - 0.55); off <= halfW - 0.55; off += 0.58) {
          fillBar(barPos, off, 1.15, 0.28, 'rgba(245, 247, 250, 0.90)');
        }
        // Stop line before crosswalk
        const stopPos = dir > 0 ? cwStart + 1.45 : cwStart - 1.62;
        fillBar(stopPos, dir > 0 ? halfW * 0.5 : -halfW * 0.5, 0.18, halfW - 0.35, 'rgba(245, 247, 250, 0.85)');
      }
    }
  }

  // Pay'n'Spray checkered garage apron at (-38, -29.5) facing Venetian Way (z = -24)
  c.fillStyle = '#363b42';
  c.fillRect(-42.5, -33.0, 9.0, 6.2);
  for (let gx = 0; gx < 10; gx++) {
    for (let gz = 0; gz < 4; gz++) {
      c.fillStyle = (gx + gz) % 2 === 0 ? '#f4f4f0' : '#25282e';
      c.fillRect(-42.0 + gx * 0.8, -32.2 + gz * 0.8, 0.8, 0.8);
    }
  }

  // Fine asphalt & sidewalk weathering grain
  for (let i = 0; i < 65000; i++) {
    c.fillStyle = i % 2 === 0 ? 'rgba(255, 248, 232, 0.055)' : 'rgba(18, 20, 24, 0.075)';
    c.fillRect(
      GROUND_MIN_X + rand() * GROUND_W,
      GROUND_MIN_Z + rand() * GROUND_D,
      0.08 + rand() * 0.12,
      0.08
    );
  }

  c.restore();
  const roughness = makeTexture(rough);
  roughness.colorSpace = THREE.NoColorSpace;
  return [makeTexture(c), roughness];
}

/**
 * 1024x1024 Pastel Art Deco hotel & storefront facade atlas (4x4 tiles) + matching emissive window/marquee atlas.
 */
function createArtDecoFacadeAtlas(): readonly [THREE.CanvasTexture, THREE.CanvasTexture] {
  const color = makeCanvas(1024, 1024);
  const lit = makeCanvas(1024, 1024);
  const rand = seededRandom(80886);

  for (let i = 0; i < 16; i++) {
    const tx = (i % 4) * 256;
    const ty = Math.floor(i / 4) * 256;
    const style = i % 8;

    color.save();
    lit.save();
    color.translate(tx, ty);
    lit.translate(tx, ty);

    lit.fillStyle = '#000000';
    lit.fillRect(0, 0, 256, 256);

    // Pastel stucco base
    color.fillStyle = PASTEL_PLASTER[style];
    color.fillRect(0, 0, 256, 256);

    // Subtle stucco plaster texture
    for (let j = 0; j < 2200; j++) {
      color.fillStyle = j % 2 === 0 ? 'rgba(255,252,244,0.12)' : 'rgba(65,50,42,0.06)';
      color.fillRect(rand() * 256, rand() * 256, 1 + rand() * 2, 1);
    }

    // Art Deco horizontal speed-stripes near roofline
    color.fillStyle = PASTEL_TRIM[style];
    color.fillRect(2, 5, 252, 6);
    color.fillRect(2, 14, 252, 3);
    color.fillStyle = '#fff8ec';
    color.fillRect(2, 11, 252, 3);

    // Upper floor windows
    const rows = (i % 2) + 2;
    const cols = 4 + (i % 2);
    for (let r = 0; r < rows; r++) {
      const top = 24 + Math.round((r * 126) / rows);
      const tall = Math.round(86 / rows);
      // Eyebrow shade shadow
      const shade = color.createLinearGradient(0, top - 2, 0, top + 8);
      shade.addColorStop(0, 'rgba(30, 25, 24, 0.26)');
      shade.addColorStop(1, 'rgba(30, 25, 24, 0)');
      color.fillStyle = shade;
      color.fillRect(0, top - 2, 256, 10);

      for (let k = 0; k < cols; k++) {
        const left = 12 + (k * 232) / cols;
        const w = 232 / cols - 10;

        // Window frame
        color.fillStyle = '#fff5e4';
        color.fillRect(left - 2, top - 2, w + 4, tall + 5);

        // Glass gradient reflecting tropical sky
        const glass = color.createLinearGradient(0, top, 0, top + tall);
        glass.addColorStop(0, '#3a6880');
        glass.addColorStop(0.5, '#68939e');
        glass.addColorStop(0.52, '#3d5a63');
        glass.addColorStop(1, '#273c42');
        color.fillStyle = glass;
        color.fillRect(left, top, w, tall);

        // Venetian blinds on half the windows
        if (rand() > 0.45) {
          color.fillStyle = '#e8dfd0';
          color.fillRect(left, top, w * 0.45, tall * 0.72);
          color.fillStyle = '#b4aa9a';
          for (let b = top; b < top + tall * 0.72; b += 3) {
            color.fillRect(left, b, w * 0.45, 1);
          }
        }

        // Mullion & sill
        color.fillStyle = '#f5ebd8';
        color.fillRect(left + w * 0.5, top, 2, tall);
        color.fillStyle = PASTEL_TRIM[style];
        color.fillRect(left - 3, top + tall + 1, w + 6, 3);

        // Night lit room interior
        if (rand() > 0.36) {
          lit.fillStyle = rand() > 0.35 ? '#ffd28a' : '#ff9ec7';
          lit.fillRect(left + 2, top + 2, w - 4, tall - 4);
        }
      }
    }

    // Art Deco Marquee band (positioned cleanly above the 3D eyebrow awning ledge)
    color.fillStyle = PASTEL_TRIM[style];
    color.fillRect(0, 158, 256, 28);
    color.fillStyle = '#fff3d4';
    color.textAlign = 'center';
    color.font = 'bold 16px Georgia, serif';
    color.fillText(ART_DECO_SIGNS[style], 128, 177, 240);

    lit.fillStyle = style % 2 === 0 ? '#ff82c4' : '#6ef3ff';
    lit.textAlign = 'center';
    lit.font = 'bold 16px Georgia, serif';
    lit.fillText(ART_DECO_SIGNS[style], 128, 177, 240);

    // Ground-floor storefronts
    color.fillStyle = '#485052';
    color.fillRect(0, 188, 256, 56);
    for (let k = 0; k < 4; k++) {
      const gx = 8 + k * 61;
      const storeGlass = color.createLinearGradient(0, 194, 0, 242);
      storeGlass.addColorStop(0, '#46747a');
      storeGlass.addColorStop(0.45, '#294347');
      storeGlass.addColorStop(1, '#4c4636');
      color.fillStyle = storeGlass;
      color.fillRect(gx, 194, 52, 46);
      color.fillStyle = '#e8dfd0';
      color.fillRect(gx, 210, 52, 2);
      lit.fillStyle = '#f5b064';
      lit.fillRect(gx + 2, 196, 48, 22);
    }

    // Base plinth
    color.fillStyle = '#b4a896';
    color.fillRect(0, 244, 256, 12);

    color.restore();
    lit.restore();
  }

  return [makeTexture(color), makeTexture(lit)] as const;
}

/**
 * 1024x1024 Downtown Miami 1980s high-rise glass & limestone curtain-wall atlas + lit office windows.
 */
function createDowntownTowerAtlas(): readonly [THREE.CanvasTexture, THREE.CanvasTexture] {
  const color = makeCanvas(1024, 1024);
  const lit = makeCanvas(1024, 1024);
  const rand = seededRandom(198412);

  for (let i = 0; i < 8; i++) {
    const tx = (i % 4) * 256;
    const ty = Math.floor(i / 4) * 512;

    color.save();
    lit.save();
    color.translate(tx, ty);
    lit.translate(tx, ty);

    lit.fillStyle = '#000000';
    lit.fillRect(0, 0, 256, 512);

    color.fillStyle = TOWER_PLASTER[i];
    color.fillRect(0, 0, 256, 512);

    const floors = 10;
    const cols = 6;
    for (let f = 0; f < floors; f++) {
      const fy = 14 + f * 46;
      // Spandrel shadow
      color.fillStyle = 'rgba(30, 40, 48, 0.22)';
      color.fillRect(4, fy - 3, 248, 4);

      for (let c = 0; c < cols; c++) {
        const cx = 10 + c * 39;
        const cw = 32;
        const ch = 28;
        const g = color.createLinearGradient(0, fy, 0, fy + ch);
        g.addColorStop(0, TOWER_GLASS[i]);
        g.addColorStop(0.55, '#598fa3');
        g.addColorStop(1, '#1b3847');
        color.fillStyle = g;
        color.fillRect(cx, fy, cw, ch);

        // Reflective diagonal sheen
        color.fillStyle = 'rgba(220, 248, 255, 0.14)';
        color.fillRect(cx + 2, fy + 2, cw * 0.35, ch - 4);

        // Lit office windows at night
        if (rand() > 0.48) {
          lit.fillStyle = rand() > 0.25 ? '#ffe0a3' : '#96f2ff';
          lit.fillRect(cx + 2, fy + 3, cw - 4, ch - 6);
        }
      }
    }

    // Ground lobby
    color.fillStyle = '#374852';
    color.fillRect(0, 474, 256, 38);
    lit.fillStyle = '#ffca80';
    lit.fillRect(14, 480, 228, 24);

    color.restore();
    lit.restore();
  }

  return [makeTexture(color), makeTexture(lit)] as const;
}

/**
 * 256x256 warm weathered timber plank texture for the Miami Beach boardwalk & ocean pier.
 */
function createBoardwalkTexture(): THREE.CanvasTexture {
  const c = makeCanvas(256, 256);
  const rand = seededRandom(7731);
  c.fillStyle = '#b9936c';
  c.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    const shade = Math.round((rand() - 0.5) * 18);
    c.fillStyle = `rgb(${185 + shade}, ${147 + shade}, ${108 + shade})`;
    c.fillRect(0, y, 256, 15);
    c.fillStyle = 'rgba(65, 44, 26, 0.45)';
    c.fillRect(0, y + 15, 256, 1);
  }
  const tex = makeTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 2);
  return tex;
}

export function buildMiamiMap(scene: THREE.Scene, _textures?: unknown): MiamiMapResult {
  const root = new THREE.Group();
  root.name = 'Miami • 1980s Coastal Metropolis';

  const colliders: CityCollider[] = [];
  const lanes: RoadLane[] = [];
  const sidewalks: SidewalkRoute[] = [];
  const shops: WorldShop[] = [
    {
      id: 'pay-n-spray',
      name: "Pay'n'Spray Garage",
      kind: 'respray',
      x: -38,
      z: -29.5,
      radius: 5.0,
      cost: 150,
    },
    {
      id: 'vice-gear',
      name: 'Vice Gear & Tuning',
      kind: 'upgrade',
      x: -63,
      z: -29.5,
      radius: 4.5,
      cost: 200,
    },
    {
      id: 'ocean-arcade',
      name: 'Ocean Drive Neon Arcade',
      kind: 'arcade',
      x: -18.5,
      z: -7.5,
      radius: 4.5,
      cost: 0,
    },
    {
      id: 'pier-arcade',
      name: 'Harbour Pier Boathouse',
      kind: 'arcade',
      x: 2.2,
      z: 5.5,
      radius: 4.5,
      cost: 0,
    },
  ];

  // Build RoadLane definitions for traffic & police AI across the 4x grid
  const nsBounds: Record<number, [number, number]> = {
    [-102]: [-102, -1.6],
    [-76]: [-102, -1.6],
    [-50]: [-102, -1.6],
    [-26]: [-102, -1.6],
    [-12]: [-102, -1.6],
    [-1.6]: [-102, 2.5],
  };
  for (const x of ROAD_X) {
    const [zMin, zMax] = nsBounds[x];
    const offset = x === -12 || x === -1.6 ? 1.35 : 1.65;
    const speedLimit = x === -26 || x === -102 ? 20 : 16;
    lanes.push({
      id: `ns-${x}-south`,
      axis: 'z',
      laneCoord: x - offset,
      dir: 1,
      min: zMin,
      max: zMax,
      speedLimit,
    });
    lanes.push({
      id: `ns-${x}-north`,
      axis: 'z',
      laneCoord: x + offset,
      dir: -1,
      min: zMin,
      max: zMax,
      speedLimit,
    });
  }

  for (const z of ROAD_Z) {
    const xMin = -102;
    const xMax = z === -1.6 ? 4.0 : 4.5;
    const offset = 1.65;
    const speedLimit = z === -1.6 || z === -24 ? 20 : 16;
    lanes.push({
      id: `ew-${z}-east`,
      axis: 'x',
      laneCoord: z + offset,
      dir: 1,
      min: xMin,
      max: xMax,
      speedLimit,
    });
    lanes.push({
      id: `ew-${z}-west`,
      axis: 'x',
      laneCoord: z - offset,
      dir: -1,
      min: xMin,
      max: xMax,
      speedLimit,
    });
  }

  // Sidewalk patrol loops for living city pedestrians across all districts
  sidewalks.push(
    // Ocean Drive South Strip (near spawn)
    [
      [-21.5, -5.8],
      [-6.5, -5.8],
      [-6.5, -19.8],
      [-21.5, -19.8],
    ],
    // Ocean Drive East Promenade
    [
      [3.0, -5.8],
      [3.0, -45.5],
      [-6.5, -45.5],
      [-6.5, -5.8],
    ],
    // Miami Beach Boardwalk (long scenic oceanfront walk)
    [
      [-104, 3.6],
      [-14, 3.6],
      [-14, 4.4],
      [-104, 4.4],
    ],
    // Midtown Pay'n'Spray Block
    [
      [-45.5, -28.2],
      [-30.5, -28.2],
      [-30.5, -45.5],
      [-45.5, -45.5],
    ],
    // Vice Gear & Collins Ave Block
    [
      [-71.5, -28.2],
      [-54.5, -28.2],
      [-54.5, -45.5],
      [-71.5, -45.5],
    ],
    // Downtown Biscayne Core Loop
    [
      [-71.5, -54.5],
      [-30.5, -54.5],
      [-30.5, -97.5],
      [-71.5, -97.5],
    ],
    // West Biscayne Boulevard Walk
    [
      [-97.5, -5.8],
      [-80.5, -5.8],
      [-80.5, -45.5],
      [-97.5, -45.5],
    ],
    // North Beach Art Deco Loop
    [
      [-97.5, -54.5],
      [-80.5, -54.5],
      [-80.5, -97.5],
      [-97.5, -97.5],
    ]
  );

  // Create shared procedural textures & materials
  const [roadTex, roadRoughness] = createRoadTextures();
  const [decoColorTex, decoLitTex] = createArtDecoFacadeAtlas();
  const [towerColorTex, towerLitTex] = createDowntownTowerAtlas();
  const woodTex = createBoardwalkTexture();
  const allTextures: THREE.Texture[] = [
    roadTex,
    roadRoughness,
    decoColorTex,
    decoLitTex,
    towerColorTex,
    towerLitTex,
    woodTex,
  ];

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughnessMap: roadRoughness,
    roughness: 1,
    metalness: 0,
  });
  const decoMat = new THREE.MeshStandardMaterial({
    map: decoColorTex,
    emissive: new THREE.Color('#ffffff'),
    emissiveMap: decoLitTex,
    emissiveIntensity: 0.06,
    roughness: 0.78,
  });
  const towerMat = new THREE.MeshStandardMaterial({
    map: towerColorTex,
    emissive: new THREE.Color('#ffffff'),
    emissiveMap: towerLitTex,
    emissiveIntensity: 0.05,
    roughness: 0.42,
    metalness: 0.28,
  });
  const solidMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.8,
  });
  const leafMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.76,
    side: THREE.DoubleSide,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    roughness: 0.88,
  });

  // 4 signature 1980s Miami Vice neon trim materials (glow vibrantly at sunset/night!)
  const neonPink = new THREE.MeshStandardMaterial({
    color: '#ff9ad2',
    emissive: new THREE.Color('#ff2e93'),
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });
  const neonCyan = new THREE.MeshStandardMaterial({
    color: '#9cf6ff',
    emissive: new THREE.Color('#00e5ff'),
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });
  const neonCoral = new THREE.MeshStandardMaterial({
    color: '#ffbfa0',
    emissive: new THREE.Color('#ff6a3d'),
    emissiveIntensity: 0.32,
    roughness: 0.3,
  });
  const neonMint = new THREE.MeshStandardMaterial({
    color: '#a8ffdf',
    emissive: new THREE.Color('#2affb2'),
    emissiveIntensity: 0.32,
    roughness: 0.3,
  });
  const streetLampMat = new THREE.MeshStandardMaterial({
    color: '#fff4d6',
    emissive: new THREE.Color('#ffbe66'),
    emissiveIntensity: 0.15,
    roughness: 0.35,
  });

  const neonMaterials: THREE.MeshStandardMaterial[] = [
    neonPink,
    neonCyan,
    neonCoral,
    neonMint,
    decoMat,
    towerMat,
  ];
  const streetLights: THREE.MeshStandardMaterial[] = [streetLampMat];
  const allMaterials: THREE.Material[] = [
    roadMat,
    decoMat,
    towerMat,
    solidMat,
    leafMat,
    woodMat,
    neonPink,
    neonCyan,
    neonCoral,
    neonMint,
    streetLampMat,
  ];

  // Geometry buckets (keeps total static Draw Calls around ~11!)
  const groundGeos: GeometryList = [];
  const decoGeos: GeometryList = [];
  const towerGeos: GeometryList = [];
  const solidGeos: GeometryList = [];
  const leafGeos: GeometryList = [];
  const woodGeos: GeometryList = [];
  const neonBuckets: GeometryList[] = [[], [], [], []];
  const lampGeos: GeometryList = [];

  const pushBox = (
    list: GeometryList,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    hex?: string
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    if (hex) tintGeometry(g, new THREE.Color(hex));
    list.push(g);
    return g;
  };

  const pushCylinder = (
    list: GeometryList,
    a: THREE.Vector3,
    b: THREE.Vector3,
    r0: number,
    r1: number,
    hex: string,
    segments = 7
  ) => {
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 0.001) return;
    const g = new THREE.CylinderGeometry(r1, r0, len, segments);
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize())
    );
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    list.push(tintGeometry(g, new THREE.Color(hex)));
  };

  // 1. Unified full-island asphalt & sidewalk ground plane (covers entire legacy core seamlessly!)
  {
    const g = new THREE.PlaneGeometry(GROUND_W, GROUND_D);
    g.rotateX(-Math.PI / 2);
    g.translate(
      (GROUND_MIN_X + GROUND_MAX_X) / 2,
      0.032,
      (GROUND_MIN_Z + GROUND_MAX_Z) / 2
    );
    groundGeos.push(g);
  }

  // Helper to add a collider
  let colliderSeq = 0;
  const addCollider = (
    x: number,
    z: number,
    w: number,
    d: number,
    height: number,
    kind: CityCollider['kind'] = 'building',
    id?: string
  ) => {
    colliders.push({
      id: id ?? `${kind}-${colliderSeq++}`,
      minX: x - w / 2,
      maxX: x + w / 2,
      minZ: z - d / 2,
      maxZ: z + d / 2,
      height,
      kind,
    });
  };

  const rand = seededRandom(198608);

  // 2. Art Deco Pastel Hotel / Storefront builder
  const addArtDecoBuilding = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    idx: number,
    forceNeonIdx?: number
  ) => {
    const style = idx % 8;
    const tile = idx % 16;
    const plaster = PASTEL_PLASTER[style];
    const trim = PASTEL_TRIM[style];
    const neonIdx = forceNeonIdx ?? idx % 4;

    addCollider(x, z, w + 0.3, d + 0.3, h, 'building');

    // Plinth & main textured body
    pushBox(solidGeos, x, 0.1, z, w + 0.36, 0.2, d + 0.36, '#c7baa7');
    const body = pushBox(decoGeos, x, h / 2 + 0.18, z, w, h, d);
    const uv = body.attributes.uv;
    for (let j = 0; j < uv.count; j++) {
      uv.setXY(
        j,
        (tile % 4 + (2 + uv.getX(j) * 252) / 256) / 4,
        (3 - Math.floor(tile / 4) + (2 + uv.getY(j) * 252) / 256) / 4
      );
    }

    // Streamline Moderne continuous eyebrow canopy (aligned to storefront top, below marquee text)
    pushBox(solidGeos, x, 0.18 + h * 0.255, z, w + 0.34, 0.12, d + 0.34, '#fff8ec');
    pushBox(solidGeos, x, 0.18 + h * 0.255 - 0.09, z, w + 0.22, 0.06, d + 0.22, trim);

    // Roof parapet + stepped Art Deco penthouse
    pushBox(solidGeos, x, h + 0.25, z, w + 0.22, 0.22, d + 0.22, plaster);
    pushBox(solidGeos, x, h + 0.38, z, w - 0.18, 0.08, d - 0.18, '#8d8b7e');
    pushBox(solidGeos, x, h + 0.78, z, w * 0.58, 0.72, d * 0.62, plaster);
    pushBox(solidGeos, x, h + 1.18, z, w * 0.62, 0.12, d * 0.66, trim);

    // Signature vertical neon fin & horizontal roofline neon strip
    const neonList = neonBuckets[neonIdx];
    pushBox(solidGeos, x - w * 0.32, h * 0.62, z + d / 2 + 0.18, 0.42, h * 0.88, 0.38, trim);
    pushBox(neonList, x - w * 0.32, h * 0.62, z + d / 2 + 0.39, 0.11, h * 0.78, 0.06);
    // Horizontal neon brow on south & east faces
    pushBox(neonList, x, h + 0.24, z + d / 2 + 0.13, w * 0.92, 0.09, 0.06);
    pushBox(neonList, x + w / 2 + 0.13, h + 0.24, z, 0.06, 0.09, d * 0.92);
  };

  // 3. Downtown 80s Miami High-Rise Tower builder
  const addDowntownTower = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    idx: number
  ) => {
    const tile = idx % 8;
    const plaster = TOWER_PLASTER[tile];
    const trim = PASTEL_TRIM[idx % 8];
    const neonList = neonBuckets[idx % 4];

    addCollider(x, z, w + 0.4, d + 0.4, h, 'building');

    // Lobby podium
    pushBox(solidGeos, x, 0.6, z, w + 0.8, 1.2, d + 0.8, '#cfc7b8');

    // Main glass-and-stucco shaft
    const shaft = pushBox(towerGeos, x, h / 2 + 0.2, z, w, h, d);
    const uv = shaft.attributes.uv;
    for (let j = 0; j < uv.count; j++) {
      const col = tile % 4;
      const row = Math.floor(tile / 4);
      uv.setXY(
        j,
        (col + (2 + uv.getX(j) * 252) / 256) / 4,
        (1 - row + (2 + uv.getY(j) * 508) / 512) / 2
      );
    }

    // Stepped 80s Miami crown + neon skyline halo
    pushBox(solidGeos, x, h + 0.45, z, w + 0.3, 0.5, d + 0.3, plaster);
    pushBox(solidGeos, x, h + 1.35, z, w * 0.68, 1.3, d * 0.68, plaster);
    pushBox(solidGeos, x, h + 2.15, z, w * 0.36, 0.85, d * 0.36, trim);

    // Glowing skyline neon bands around crown
    pushBox(neonList, x, h + 0.55, z + d / 2 + 0.18, w + 0.25, 0.14, 0.08);
    pushBox(neonList, x, h + 0.55, z - d / 2 - 0.18, w + 0.25, 0.14, 0.08);
    pushBox(neonList, x + w / 2 + 0.18, h + 0.55, z, 0.08, 0.14, d + 0.25);
    pushBox(neonList, x - w / 2 - 0.18, h + 0.55, z, 0.08, 0.14, d + 0.25);
  };

  // 4. Populate City Blocks across the entire 4x island
  // Block grid intervals between ROAD_X = [-102, -76, -50, -26, -12, -1.6] and ROAD_Z = [-102, -76, -50, -24, -1.6]
  const colBlocks: Array<[number, number]> = [
    [-97.5, -80.5], // West Biscayne
    [-71.5, -54.5], // Collins Ave
    [-45.5, -30.5], // Washington Ave
    [-21.8, -15.6], // Ocean Drive West
    [-8.4, -5.0],   // Legacy Core West strip (unified pastel Art Deco!)
    [1.8, 5.2],     // Ocean Drive East strip (unified pastel Art Deco!)
  ];
  const rowBlocks: Array<[number, number]> = [
    [-97.5, -80.5], // North Beach / Downtown North
    [-71.5, -54.5], // Downtown Core
    [-45.5, -28.5], // Midtown / Shops
    [-19.5, -6.0],  // Ocean Drive South Strip
  ];

  let bIdx = 0;
  for (let r = 0; r < rowBlocks.length; r++) {
    const [z0, z1] = rowBlocks[r];
    for (let c = 0; c < colBlocks.length; c++) {
      const [x0, x1] = colBlocks[c];
      const bw = x1 - x0;
      const bd = z1 - z0;
      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;

      // Reserve Pay'n'Spray Garage bay on block (c=2, r=2) south half
      if (c === 2 && r === 2) {
        // North half of block gets an Art Deco hotel
        addArtDecoBuilding(cx, z0 + 4.4, 11.2, 6.2, 5.8, bIdx++, 0);
        // South half: Open-bay Pay'n'Spray Garage at (-38, -29.5) facing Venetian Way (z = -24)
        // Rear wall + side walls + glowing roof canopy (center bay open for driving in!)
        pushBox(solidGeos, -38, 2.2, -33.6, 10.4, 4.4, 0.8, '#f2ead9');
        pushBox(solidGeos, -42.8, 2.2, -30.8, 0.8, 4.4, 6.2, '#a9dcd2');
        pushBox(solidGeos, -33.2, 2.2, -30.8, 0.8, 4.4, 6.2, '#a9dcd2');
        pushBox(solidGeos, -38, 4.55, -30.6, 11.2, 0.7, 6.8, '#d85a7f');
        // Vibrant Cyan & Pink neon trim on Pay'n'Spray canopy
        pushBox(neonBuckets[1], -38, 4.55, -27.15, 11.0, 0.24, 0.14);
        pushBox(neonBuckets[0], -38, 4.95, -27.15, 8.6, 0.22, 0.14);
        // Colliders for rear & side walls only (bay stays open!)
        addCollider(-38, -33.6, 10.4, 1.0, 4.4, 'building', 'pay-n-spray-back');
        addCollider(-42.8, -30.8, 1.0, 6.2, 4.4, 'building', 'pay-n-spray-left');
        addCollider(-33.2, -30.8, 1.0, 6.2, 4.4, 'building', 'pay-n-spray-right');
        continue;
      }

      // Reserve Vice Gear & Tuning shop on block (c=1, r=2) south half
      if (c === 1 && r === 2) {
        addArtDecoBuilding(cx, z0 + 4.4, 12.0, 6.4, 6.5, bIdx++, 3);
        addArtDecoBuilding(-63, -32.8, 9.6, 5.2, 4.6, bIdx++, 2);
        // Extra golden/coral neon awning over Vice Gear entrance
        pushBox(neonBuckets[2], -63, 3.6, -29.9, 8.4, 0.22, 0.16);
        continue;
      }

      // Reserve Ocean Drive Neon Arcade on block (c=3, r=3)
      if (c === 3 && r === 3) {
        addArtDecoBuilding(cx, z0 + 3.2, bw - 0.6, 5.2, 5.4, bIdx++, 1);
        addArtDecoBuilding(-18.5, -10.8, bw - 0.6, 4.6, 4.8, bIdx++, 0);
        // Double neon arcade marquee trim
        pushBox(neonBuckets[0], -18.5, 3.4, -8.3, bw - 1.0, 0.2, 0.16);
        pushBox(neonBuckets[1], -18.5, 3.8, -8.3, bw - 1.4, 0.16, 0.16);
        continue;
      }

      // Downtown High-Rise Core: NW & Central North blocks (r <= 1, c <= 2)
      const isDowntown = r <= 1 && c <= 2;
      if (isDowntown) {
        // Place 2 tall 80s Miami glass skyscrapers per wide block
        const subW = bw * 0.44;
        const subD = bd * 0.44;
        const h1 = 12.5 + rand() * 9.5;
        const h2 = 11.0 + rand() * 8.0;
        const h3 = 8.5 + rand() * 6.5;
        addDowntownTower(x0 + subW * 0.56, z0 + subD * 0.56, subW, subD, h1, bIdx++);
        addDowntownTower(x1 - subW * 0.56, z1 - subD * 0.56, subW, subD, h2, bIdx++);
        addArtDecoBuilding(x1 - subW * 0.56, z0 + subD * 0.56, subW * 0.9, subD * 0.85, h3 * 0.65, bIdx++);
        addArtDecoBuilding(x0 + subW * 0.56, z1 - subD * 0.56, subW * 0.9, subD * 0.85, 5.2 + rand() * 3.5, bIdx++);
      } else if (bw > 10) {
        // Wide Midtown / Ocean Drive block -> 2x2 pastel Art Deco hotels
        const subW = (bw - 2.2) / 2;
        const subD = (bd - 2.2) / 2;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const bx = cx + sx * (subW / 2 + 0.7);
            const bz = cz + sz * (subD / 2 + 0.7);
            const bh = 4.2 + rand() * 4.4;
            addArtDecoBuilding(bx, bz, subW, subD, bh, bIdx++);
          }
        }
      } else {
        // Narrower Ocean Drive / Legacy Core waterfront strips -> 2 pastel Art Deco hotels per block
        const subD = (bd - 2.0) / 2;
        for (const sz of [-1, 1]) {
          const bz = cz + sz * (subD / 2 + 0.65);
          const bh = 3.8 + rand() * 3.8;
          addArtDecoBuilding(cx, bz, Math.max(2.6, bw - 0.5), subD, bh, bIdx++);
        }
      }
    }
  }

  // Outer perimeter low-rise pastel Art Deco villas along West (-110) & North (-110) boulevards
  for (let z = -98; z <= -12; z += 14) {
    addArtDecoBuilding(-109.5, z, 5.2, 8.6, 3.6 + rand() * 2.6, bIdx++);
  }
  for (let x = -98; x <= -12; x += 14) {
    addArtDecoBuilding(x, -109.5, 8.6, 5.2, 3.8 + rand() * 2.8, bIdx++);
  }

  // 5. Glowing Shop Ground Beacons (visual markers for Pay'n'Spray, Vice Gear, Arcades)
  const shopNeonMap: Record<WorldShop['kind'], number> = {
    respray: 1, // Cyan
    upgrade: 2, // Coral/Gold
    arcade: 0,  // Hot Pink
  };
  for (const shop of shops) {
    const ring = new THREE.RingGeometry(shop.radius * 0.42, shop.radius * 0.52, 24);
    ring.rotateX(-Math.PI / 2);
    ring.translate(shop.x, 0.065, shop.z);
    neonBuckets[shopNeonMap[shop.kind]].push(ring);
  }

  // 6. Miami Beach Wooden Boardwalk, South Ocean Pier, Lifeguard Tower & Beach Umbrellas
  // South Boardwalk promenade (x: -106..-12, z: 2.6..4.8)
  pushBox(woodGeos, -59, 0.14, 3.7, 94, 0.24, 2.2);
  // East Boardwalk promenade along East Miami Beach (x: 6.0..7.8, z: -104..-6)
  pushBox(woodGeos, 6.9, 0.14, -55, 1.8, 0.24, 98);
  // Seawall coping along boardwalk
  pushBox(solidGeos, -59, 0.28, 2.55, 94, 0.18, 0.3, '#e2d7c5');
  pushBox(solidGeos, 5.95, 0.28, -55, 0.3, 0.18, 98, '#e2d7c5');

  // Scenic South Ocean Pier at x = -56, z = 4.8..22.5
  pushBox(woodGeos, -56, 0.42, 13.6, 4.4, 0.24, 17.6);
  // Pier pilings & railings
  for (let pz = 6.0; pz <= 22.0; pz += 3.2) {
    for (const sx of [-2.0, 2.0]) {
      pushCylinder(
        solidGeos,
        new THREE.Vector3(-56 + sx, -2.2, pz),
        new THREE.Vector3(-56 + sx, 1.25, pz),
        0.16,
        0.14,
        '#6f563d',
        6
      );
    }
    if (pz === 12.4 || pz === 18.8 || pz === 22.0) {
      // Pier warm lamp post
      pushCylinder(
        solidGeos,
        new THREE.Vector3(-54.1, 0.54, pz),
        new THREE.Vector3(-54.1, 3.2, pz),
        0.06,
        0.045,
        '#3a4448',
        6
      );
      pushBox(lampGeos, -54.1, 3.3, pz, 0.28, 0.28, 0.28);
    }
  }
  pushBox(solidGeos, -58.0, 1.15, 13.6, 0.12, 0.12, 17.6, '#d9cbb5');
  pushBox(solidGeos, -54.0, 1.15, 13.6, 0.12, 0.12, 17.6, '#d9cbb5');
  addCollider(-58.1, 13.6, 0.4, 17.6, 1.4, 'seawall', 'south-pier-west-rail');
  addCollider(-53.9, 13.6, 0.4, 17.6, 1.4, 'seawall', 'south-pier-east-rail');

  // Iconic Pastel Miami Lifeguard Tower on South Beach (-36, 7.0)
  for (const sx of [-0.9, 0.9]) {
    for (const sz of [-0.9, 0.9]) {
      pushCylinder(
        solidGeos,
        new THREE.Vector3(-36 + sx, -0.1, 7.0 + sz),
        new THREE.Vector3(-36 + sx, 1.8, 7.0 + sz),
        0.1,
        0.1,
        '#e8dfd0',
        6
      );
    }
  }
  pushBox(solidGeos, -36, 2.55, 7.0, 2.3, 1.5, 2.1, '#a9dcd2'); // Mint teal cabin
  pushBox(solidGeos, -36, 3.45, 7.0, 2.7, 0.28, 2.5, '#f48fa8'); // Pastel pink roof
  addCollider(-36, 7.0, 2.4, 2.4, 3.6, 'prop', 'lifeguard-tower');

  // Colorful Miami Beach Umbrellas & Towels along South Beach & East Beach
  const umbrellaColors = ['#ff6b9d', '#22d3ee', '#fbbf24', '#34d399', '#fb7185'];
  for (let i = 0; i < 12; i++) {
    const ux = -96 + i * 7.2;
    if (Math.abs(ux - -56) < 4.5 || Math.abs(ux - -36) < 3.5) continue;
    const uz = 6.8 + (i % 2) * 1.1;
    const col = umbrellaColors[i % umbrellaColors.length];
    pushCylinder(
      solidGeos,
      new THREE.Vector3(ux, 0, uz),
      new THREE.Vector3(ux, 1.9, uz),
      0.04,
      0.035,
      '#ece6dc',
      5
    );
    const canopy = new THREE.ConeGeometry(1.25, 0.45, 7);
    canopy.translate(ux, 1.95, uz);
    solidGeos.push(tintGeometry(canopy, new THREE.Color(col)));
    pushBox(solidGeos, ux + 0.55, 0.05, uz + 0.4, 0.75, 0.04, 1.45, col);
  }

  // 7. Signature Tropical Miami Palm Trees along Coastal Boulevards & Boardwalk
  const addPalm = (x: number, z: number, h: number) => {
    pushBox(solidGeos, x, 0.06, z, 0.72, 0.06, 0.72, '#69624e');
    const bendX = (rand() - 0.35) * 0.55;
    const bendZ = (rand() - 0.5) * 0.4;
    const base = new THREE.Vector3(x, 0.08, z);
    const mid = new THREE.Vector3(x + bendX * 0.4, h * 0.52, z + bendZ * 0.4);
    const crown = new THREE.Vector3(x + bendX, h, z + bendZ);
    pushCylinder(solidGeos, base, mid, 0.14, 0.095, '#8c785c', 6);
    pushCylinder(solidGeos, mid, crown, 0.095, 0.065, '#a19072', 6);

    for (let k = 0; k < 8; k++) {
      const angle = k * ((Math.PI * 2) / 8) + rand() * 0.25;
      const len = (0.78 + rand() * 0.3) * h * 0.48;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const pos: number[] = [];
      const idx: number[] = [];
      const leafCol = new THREE.Color().setHSL(0.25 + rand() * 0.06, 0.42, 0.26 + rand() * 0.12);
      for (let j = 0; j <= 8; j++) {
        const u = j / 8;
        const reach = len * u;
        const width = 0.22 * Math.sin(Math.PI * u) ** 0.65 * (j % 2 ? 1 : 0.68);
        const y = crown.y + 0.45 * Math.sin(Math.PI * u) - u * u * 0.52;
        const xx = crown.x + dx * reach;
        const zz = crown.z + dz * reach;
        pos.push(
          xx - dz * width,
          y - width * 0.32,
          zz + dx * width,
          xx,
          y + 0.03,
          zz,
          xx + dz * width,
          y - width * 0.32,
          zz - dx * width
        );
        if (j > 0) {
          const o = j * 3;
          idx.push(o - 3, o, o - 2, o - 2, o, o + 1, o - 2, o + 1, o - 1, o - 1, o + 1, o + 2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      leafGeos.push(tintGeometry(g, leafCol));
    }
  };

  // Palm-lined Coastal Boulevard (South & East), Ocean Drive, and Boardwalk
  for (let x = -100; x <= -12; x += 9.5) {
    addPalm(x, 2.1, 3.4 + rand() * 1.1);
    if (Math.abs(x + 26) > 4 && Math.abs(x + 50) > 4 && Math.abs(x + 76) > 4) {
      addPalm(x, -5.4, 3.2 + rand() * 0.9);
    }
  }
  for (let z = -98; z <= -8; z += 11.5) {
    addPalm(5.5, z, 3.5 + rand() * 1.1);
    if (Math.abs(z + 24) > 4 && Math.abs(z + 50) > 4 && Math.abs(z + 76) > 4) {
      addPalm(-22.2, z, 3.2 + rand() * 1.0);
      addPalm(-46.2, z, 3.2 + rand() * 1.0);
      addPalm(-72.2, z, 3.2 + rand() * 1.0);
      addPalm(-98.2, z, 3.2 + rand() * 1.0);
    }
  }

  // 8. 80s Miami Boulevard Streetlamps (glow warm amber at sunset & night)
  const addStreetLamp = (x: number, z: number, armDirX: number, armDirZ: number) => {
    const foot = new THREE.Vector3(x, 0.03, z);
    const top = new THREE.Vector3(x, 3.8, z);
    const tip = new THREE.Vector3(x + armDirX * 0.75, 4.05, z + armDirZ * 0.75);
    pushCylinder(solidGeos, foot, top, 0.065, 0.042, '#5c6666', 6);
    pushCylinder(solidGeos, top, tip, 0.04, 0.032, '#788484', 5);
    pushBox(solidGeos, tip.x, tip.y + 0.06, tip.z, 0.34, 0.12, 0.2, '#626e6e');
    pushBox(lampGeos, tip.x, tip.y - 0.02, tip.z, 0.28, 0.06, 0.16);
  };

  for (const x of [-98.3, -72.3, -46.3, -22.3, -5.0]) {
    for (const z of [-92, -64, -38, -14]) {
      addStreetLamp(x, z, -1, 0);
    }
  }
  for (const x of [-90, -64, -38, -18, 2.0]) {
    addStreetLamp(x, -5.2, 0, 1);
  }

  // 9. Merge all static geometry buckets into lean Draw Calls (~11 Draw Calls total!)
  const mergeBucket = (
    list: GeometryList,
    material: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    name: string
  ) => {
    if (!list.length) return;
    const normalized = list.map((g) => (g.index ? g.toNonIndexed() : g));
    const merged = mergeGeometries(normalized, false);
    list.forEach((g) => g.dispose());
    normalized.forEach((g) => {
      if (!list.includes(g)) g.dispose();
    });
    if (!merged) throw new Error(`MiamiMap merge failed for ${name}`);
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    root.add(mesh);
  };

  mergeBucket(groundGeos, roadMat, false, true, 'miami-roads-ground');
  mergeBucket(decoGeos, decoMat, true, true, 'miami-art-deco-facades');
  mergeBucket(towerGeos, towerMat, true, true, 'miami-downtown-towers');
  mergeBucket(solidGeos, solidMat, true, true, 'miami-architecture-trim');
  mergeBucket(leafGeos, leafMat, true, true, 'miami-palm-foliage');
  mergeBucket(woodGeos, woodMat, true, true, 'miami-boardwalk-pier');
  mergeBucket(neonBuckets[0], neonPink, false, false, 'miami-neon-pink');
  mergeBucket(neonBuckets[1], neonCyan, false, false, 'miami-neon-cyan');
  mergeBucket(neonBuckets[2], neonCoral, false, false, 'miami-neon-coral');
  mergeBucket(neonBuckets[3], neonMint, false, false, 'miami-neon-mint');
  mergeBucket(lampGeos, streetLampMat, false, false, 'miami-streetlamp-bulbs');

  scene.add(root);

  const setNight = (nightFactor: number) => {
    const n = THREE.MathUtils.clamp(nightFactor, 0, 1);
    decoMat.emissiveIntensity = 0.04 + n * 1.35;
    towerMat.emissiveIntensity = 0.03 + n * 1.25;
    const neonGlow = 0.25 + n * 2.45;
    neonPink.emissiveIntensity = neonGlow;
    neonCyan.emissiveIntensity = neonGlow;
    neonCoral.emissiveIntensity = neonGlow * 0.92;
    neonMint.emissiveIntensity = neonGlow * 0.92;
    streetLampMat.emissiveIntensity = 0.12 + n * 2.6;
  };

  const dispose = () => {
    root.removeFromParent();
    for (const child of root.children) {
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    }
    allMaterials.forEach((m) => m.dispose());
    allTextures.forEach((t) => t.dispose());
  };

  return {
    root,
    colliders,
    lanes,
    sidewalks,
    shops,
    neonMaterials,
    streetLights,
    setNight,
    dispose,
  };
}

/**
 * Backward-compatible class wrapper around `buildMiamiMap` so existing callers continue to work.
 */
export class MiamiMap {
  readonly blocks: MiamiBlock[];
  readonly result: MiamiMapResult;

  constructor(scene: THREE.Scene) {
    this.result = buildMiamiMap(scene);
    this.blocks = this.result.colliders.map((c) => ({
      minX: c.minX,
      maxX: c.maxX,
      minZ: c.minZ,
      maxZ: c.maxZ,
    }));
  }

  setNight(night: number) {
    this.result.setNight(night);
  }

  dispose() {
    this.result.dispose();
  }
}
