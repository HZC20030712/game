import * as THREE from 'three';
import type {
  CityCollider,
  RoadLane,
  SidewalkRoute,
  WorldShop,
} from './miami-map';
import {
  BRIDGE,
  type DistrictId,
  districtAt,
  fbm,
  groundHeight,
  inLegacyCore,
  inVenuePad,
  isDryLand,
  LANE_OFFSET,
  PLAY_BOUNDS,
  ROAD_EDGE,
  ROAD_HALF,
  ROAD_X_LINES,
  ROAD_Z_LINES,
  SEA_LEVEL,
  WORLD_MAX_X,
  WORLD_MAX_Z,
  WORLD_MIN_X,
  WORLD_MIN_Z,
} from './world-layout';

/**
 * Procedural open-world city: road grid draped on the terrain, sidewalks,
 * crosswalks, district-specific buildings (towers, bank, apartments, slums,
 * port, villas, resort), trees and street lights. Output mirrors the legacy
 * MiamiMapResult so traffic, police and pedestrians consume it unchanged.
 */

export interface CityRoadSegment {
  axis: 'x' | 'z';
  /** Constant coordinate of the centre line */
  line: number;
  min: number;
  max: number;
}

export interface CityGenResult {
  root: THREE.Group;
  colliders: CityCollider[];
  lanes: RoadLane[];
  sidewalks: SidewalkRoute[];
  shops: WorldShop[];
  roads: CityRoadSegment[];
  neonMaterials: THREE.MeshStandardMaterial[];
  streetLights: THREE.MeshStandardMaterial[];
  isRoad: (x: number, z: number) => boolean;
  setNight: (night: number) => void;
  dispose: () => void;
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CELL = 2;
const GW = Math.ceil((WORLD_MAX_X - WORLD_MIN_X) / CELL);
const GH = Math.ceil((WORLD_MAX_Z - WORLD_MIN_Z) / CELL);
const OCC_ROAD = 1;
const OCC_WALK = 2;
const OCC_BUILD = 3;

class Occupancy {
  readonly data = new Uint8Array(GW * GH);
  private idx(x: number, z: number): number {
    const i = Math.floor((x - WORLD_MIN_X) / CELL);
    const j = Math.floor((z - WORLD_MIN_Z) / CELL);
    if (i < 0 || j < 0 || i >= GW || j >= GH) return -1;
    return j * GW + i;
  }
  get(x: number, z: number): number {
    const k = this.idx(x, z);
    return k < 0 ? 255 : this.data[k];
  }
  fill(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    v: number,
    onlyEmpty = false
  ) {
    for (let z = minZ; z <= maxZ + 1e-6; z += CELL) {
      for (let x = minX; x <= maxX + 1e-6; x += CELL) {
        const k = this.idx(x, z);
        if (k < 0) continue;
        if (onlyEmpty && this.data[k] !== 0) continue;
        this.data[k] = Math.max(this.data[k], v);
      }
    }
  }
  free(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
    for (let z = minZ; z <= maxZ + 1e-6; z += CELL) {
      for (let x = minX; x <= maxX + 1e-6; x += CELL) {
        if (this.get(x, z) !== 0) return false;
      }
    }
    return true;
  }
}

type V3 = [number, number, number];

/** Raw triangle accumulator for one material in one spatial chunk. */
class Batch {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  quad(
    a: V3,
    b: V3,
    c: V3,
    d: V3,
    n: V3,
    uv: [number, number, number, number],
    color: THREE.Color
  ) {
    const base = this.pos.length / 3;
    // Keep the triangle winding consistent with the intended normal so
    // faces are never back-face culled (callers pass corners in any order).
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const ez = b[2] - a[2];
    const fx = c[0] - a[0];
    const fy = c[1] - a[1];
    const fz = c[2] - a[2];
    const gx = ey * fz - ez * fy;
    const gy = ez * fx - ex * fz;
    const gz = ex * fy - ey * fx;
    if (gx * n[0] + gy * n[1] + gz * n[2] < 0) {
      // Mirror the quad: a d c b
      const [u0, v0, u1, v1] = uv;
      this.pos.push(...a, ...d, ...c, ...b);
      for (let i = 0; i < 4; i++) {
        this.nrm.push(n[0], n[1], n[2]);
        this.col.push(color.r, color.g, color.b);
      }
      this.uv.push(u0, v0, u0, v1, u1, v1, u1, v0);
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      return;
    }
    this.pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) {
      this.nrm.push(n[0], n[1], n[2]);
      this.col.push(color.r, color.g, color.b);
    }
    const [u0, v0, u1, v1] = uv;
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /**
   * Axis-aligned box. Walls get UVs in "bays" (su x sv world units per texture
   * repeat) so window grids stay square on any building size.
   */
  box(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    color: THREE.Color,
    su = 1,
    sv = 1,
    top: Batch | null = this,
    topColor: THREE.Color = color,
    vOffset = 0
  ) {
    // su/sv = world size of one window bay; the texture holds 8x8 bays
    const w = (maxX - minX) / (su * TEX_BAYS);
    const d = (maxZ - minZ) / (su * TEX_BAYS);
    const v0 = vOffset;
    const v1 = vOffset + (maxY - minY) / (sv * TEX_BAYS);
    // +Z
    this.quad(
      [minX, minY, maxZ],
      [maxX, minY, maxZ],
      [maxX, maxY, maxZ],
      [minX, maxY, maxZ],
      [0, 0, 1],
      [0, v0, w, v1],
      color
    );
    // -Z
    this.quad(
      [maxX, minY, minZ],
      [minX, minY, minZ],
      [minX, maxY, minZ],
      [maxX, maxY, minZ],
      [0, 0, -1],
      [0, v0, w, v1],
      color
    );
    // +X
    this.quad(
      [maxX, minY, maxZ],
      [maxX, minY, minZ],
      [maxX, maxY, minZ],
      [maxX, maxY, maxZ],
      [1, 0, 0],
      [0, v0, d, v1],
      color
    );
    // -X
    this.quad(
      [minX, minY, minZ],
      [minX, minY, maxZ],
      [minX, maxY, maxZ],
      [minX, maxY, minZ],
      [-1, 0, 0],
      [0, v0, d, v1],
      color
    );
    if (top) {
      top.quad(
        [minX, maxY, maxZ],
        [maxX, maxY, maxZ],
        [maxX, maxY, minZ],
        [minX, maxY, minZ],
        [0, 1, 0],
        [0, 0, 1, 1],
        topColor
      );
    }
  }

  build(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

const CHUNK = 220;
type MatKey =
  | 'road'
  | 'junction'
  | 'paint'
  | 'walk'
  | 'facade'
  | 'glass'
  | 'plain'
  | 'neonPink'
  | 'neonCyan'
  | 'pool';

class BatchSet {
  private readonly map = new Map<string, { key: MatKey; batch: Batch }>();
  get(key: MatKey, x: number, z: number): Batch {
    const cx = Math.floor(x / CHUNK);
    const cz = Math.floor(z / CHUNK);
    const k = `${key}:${cx}:${cz}`;
    let e = this.map.get(k);
    if (!e) {
      e = { key, batch: new Batch() };
      this.map.set(k, e);
    }
    return e.batch;
  }
  entries() {
    return [...this.map.values()];
  }
}

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  return { c, ctx };
}

function toTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** 8x8 bays of punched windows on a white wall (tinted by vertex colour). */
function facadeTextures(rand: () => number) {
  const S = 512;
  const bay = S / 8;
  const { c, ctx } = canvas(S, S);
  const lit = canvas(S, S);
  ctx.fillStyle = '#f2efe8';
  ctx.fillRect(0, 0, S, S);
  // stucco grain
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle =
      rand() < 0.5 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.05)';
    ctx.fillRect(rand() * S, rand() * S, 2, 2);
  }
  lit.ctx.fillStyle = '#000';
  lit.ctx.fillRect(0, 0, S, S);
  for (let j = 0; j < 8; j++) {
    for (let i = 0; i < 8; i++) {
      const x = i * bay + bay * 0.2;
      const y = j * bay + bay * 0.18;
      const w = bay * 0.6;
      const h = bay * 0.58;
      // floor slab line
      ctx.fillStyle = 'rgba(0,0,0,0.10)';
      ctx.fillRect(i * bay, j * bay + bay - 3, bay, 3);
      // sill
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillRect(x - 2, y + h, w + 4, 3);
      // glass
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, '#2b3d4f');
      g.addColorStop(1, '#55728a');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      // blinds on some
      if (rand() < 0.3) {
        ctx.fillStyle = 'rgba(230,220,200,0.55)';
        ctx.fillRect(x, y, w, h * (0.3 + rand() * 0.5));
      }
      ctx.strokeStyle = 'rgba(40,40,40,0.65)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w / 2, y + h);
      ctx.stroke();
      if (rand() < 0.42) {
        const warm = rand();
        lit.ctx.fillStyle =
          warm < 0.7 ? '#ffcf8a' : warm < 0.9 ? '#fff1d0' : '#9fd7ff';
        lit.ctx.globalAlpha = 0.55 + rand() * 0.45;
        lit.ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
        lit.ctx.globalAlpha = 1;
      }
    }
  }
  return { map: toTexture(c), lit: toTexture(lit.c) };
}

/** Curtain-wall glass: 8x8 panels with mullions; random lit offices. */
function glassTextures(rand: () => number) {
  const S = 512;
  const bay = S / 8;
  const { c, ctx } = canvas(S, S);
  const lit = canvas(S, S);
  lit.ctx.fillStyle = '#000';
  lit.ctx.fillRect(0, 0, S, S);
  for (let j = 0; j < 8; j++) {
    for (let i = 0; i < 8; i++) {
      const shade = 0.78 + rand() * 0.22;
      const v = Math.round(200 * shade);
      ctx.fillStyle = `rgb(${v - 40},${v - 10},${v})`;
      ctx.fillRect(i * bay, j * bay, bay, bay);
      // sky reflection streak
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(i * bay, j * bay, bay, bay * 0.25);
      if (rand() < 0.5) {
        lit.ctx.fillStyle = rand() < 0.8 ? '#d8ecff' : '#ffe2a8';
        lit.ctx.globalAlpha = 0.5 + rand() * 0.5;
        lit.ctx.fillRect(i * bay + 3, j * bay + 4, bay - 6, bay - 10);
        lit.ctx.globalAlpha = 1;
      }
    }
  }
  ctx.strokeStyle = 'rgba(30,34,40,0.9)';
  ctx.lineWidth = 4;
  for (let k = 0; k <= 8; k++) {
    ctx.beginPath();
    ctx.moveTo(k * bay, 0);
    ctx.lineTo(k * bay, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, k * bay);
    ctx.lineTo(S, k * bay);
    ctx.stroke();
  }
  return { map: toTexture(c), lit: toTexture(lit.c) };
}

/** Asphalt with double yellow centre line and white edge lines (u across, v along). */
function roadTexture(rand: () => number, markings: boolean) {
  const W = 128;
  const H = 512;
  const { c, ctx } = canvas(W, H);
  ctx.fillStyle = '#3b3b3e';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 7000; i++) {
    const g = 40 + Math.floor(rand() * 40);
    ctx.fillStyle = `rgba(${g},${g},${g + 2},0.55)`;
    ctx.fillRect(rand() * W, rand() * H, 1.5, 1.5);
  }
  // oil stains & patches
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = `rgba(15,15,18,${0.12 + rand() * 0.15})`;
    ctx.beginPath();
    ctx.ellipse(
      W * (0.25 + rand() * 0.5),
      rand() * H,
      4 + rand() * 10,
      8 + rand() * 30,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  // tyre wear tracks
  ctx.fillStyle = 'rgba(20,20,22,0.18)';
  for (const u of [0.18, 0.32, 0.68, 0.82]) ctx.fillRect(W * u - 4, 0, 8, H);
  if (markings) {
    ctx.fillStyle = '#e2b53a';
    ctx.fillRect(W * 0.5 - 5, 0, 3, H);
    ctx.fillRect(W * 0.5 + 2, 0, 3, H);
    ctx.fillStyle = 'rgba(235,235,230,0.9)';
    ctx.fillRect(W * 0.045, 0, 3, H);
    ctx.fillRect(W * 0.955 - 3, 0, 3, H);
  }
  return toTexture(c);
}

function walkTexture(rand: () => number) {
  const S = 128;
  const { c, ctx } = canvas(S, S);
  ctx.fillStyle = '#c9c3b8';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 2500; i++) {
    ctx.fillStyle =
      rand() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.06)';
    ctx.fillRect(rand() * S, rand() * S, 2, 2);
  }
  ctx.strokeStyle = 'rgba(80,75,70,0.45)';
  ctx.lineWidth = 2;
  for (let k = 0; k <= 4; k++) {
    ctx.beginPath();
    ctx.moveTo(0, k * 32);
    ctx.lineTo(S, k * 32);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(S / 2, 0);
  ctx.lineTo(S / 2, S);
  ctx.stroke();
  return toTexture(c);
}

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

const PASTELS = [
  '#f4c2c8',
  '#a8e6cf',
  '#ffd3b6',
  '#c3b1e1',
  '#fdfd96',
  '#b5ead7',
  '#ffdac1',
  '#e2f0cb',
  '#f7cac9',
  '#92d5e6',
  '#f9e0a8',
  '#ffffff',
].map((h) => new THREE.Color(h));
const MIDTOWN = [
  '#d9c9b0',
  '#c7b299',
  '#e8dcc8',
  '#b58f73',
  '#9c6b56',
  '#d6d1c4',
  '#c4a57b',
  '#e5c6a0',
  '#a9a59b',
  '#ede4d3',
].map((h) => new THREE.Color(h));
const SLUM_WALLS = [
  '#b5856a',
  '#8f9a7c',
  '#9db2b8',
  '#c9a46b',
  '#a86f62',
  '#7f8c94',
  '#c2b49a',
  '#d29a7a',
  '#7a9a7e',
  '#b8b0a0',
].map((h) => new THREE.Color(h));
const TIN = ['#8a6f5a', '#9a9a95', '#7a5a48', '#a37c5b', '#6f7378'].map(
  (h) => new THREE.Color(h)
);
const GLASS_TINT = [
  '#6f9ec4',
  '#7fa7b8',
  '#8a9fb0',
  '#5e8cb0',
  '#9bb5c9',
  '#5d7c8c',
].map((h) => new THREE.Color(h));
const CONTAINERS = [
  '#b8332c',
  '#2c5fb8',
  '#e0a72c',
  '#2f8f5a',
  '#d9d9d9',
  '#8a3fa0',
  '#c25a2a',
].map((h) => new THREE.Color(h));
const ROOF_DARK = new THREE.Color('#5e5b57');
const ROOF_LIGHT = new THREE.Color('#bdb8ae');
const TERRACOTTA = new THREE.Color('#b8613d');
const WHITE = new THREE.Color('#ffffff');
const CONCRETE = new THREE.Color('#a8a49c');
const DARK = new THREE.Color('#2b2b2e');

function pick<T>(arr: readonly T[], r: number): T {
  return arr[Math.min(arr.length - 1, Math.floor(r * arr.length))];
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

interface DistrictStyle {
  lotW: [number, number];
  lotD: [number, number];
  gap: [number, number];
  maxSlopeDelta: number;
  rows: number;
}

const STYLES: Partial<Record<DistrictId, DistrictStyle>> = {
  downtown: {
    lotW: [18, 28],
    lotD: [18, 26],
    gap: [2, 4],
    maxSlopeDelta: 6,
    rows: 1,
  },
  midtown: {
    lotW: [11, 18],
    lotD: [12, 18],
    gap: [0.5, 2.5],
    maxSlopeDelta: 4,
    rows: 1,
  },
  beach: {
    lotW: [14, 20],
    lotD: [13, 17],
    gap: [2, 5],
    maxSlopeDelta: 3,
    rows: 1,
  },
  harbour: {
    lotW: [14, 20],
    lotD: [13, 17],
    gap: [2, 5],
    maxSlopeDelta: 3,
    rows: 1,
  },
  slums: {
    lotW: [4, 7],
    lotD: [4, 6.5],
    gap: [0.4, 1.6],
    maxSlopeDelta: 2.5,
    rows: 3,
  },
  port: {
    lotW: [24, 38],
    lotD: [16, 24],
    gap: [3, 8],
    maxSlopeDelta: 2.5,
    rows: 1,
  },
  hills: {
    lotW: [14, 18],
    lotD: [12, 15],
    gap: [10, 18],
    maxSlopeDelta: 5,
    rows: 1,
  },
  island: {
    lotW: [18, 28],
    lotD: [14, 20],
    gap: [5, 10],
    maxSlopeDelta: 5,
    rows: 1,
  },
  airfield: {
    lotW: [16, 26],
    lotD: [12, 18],
    gap: [20, 40],
    maxSlopeDelta: 3,
    rows: 1,
  },
};

const TEX_BAYS = 8; // facade/glass textures hold 8x8 window bays
const BAY_W = 3.4; // horizontal world units per window bay
const BAY_H = 3.1; // floor height

export function generateCity(seed = 1986): CityGenResult {
  const rand = mulberry32(seed);
  const occ = new Occupancy();
  const batches = new BatchSet();
  const colliders: CityCollider[] = [];
  const lanes: RoadLane[] = [];
  const sidewalks: SidewalkRoute[] = [];
  const roads: CityRoadSegment[] = [];
  const shops: WorldShop[] = [];
  let colliderId = 0;

  // ---- materials ---------------------------------------------------------
  const facadeTex = facadeTextures(rand);
  const glassTex = glassTextures(rand);
  const roadTex = roadTexture(rand, true);
  const junctionTex = roadTexture(rand, false);
  const walkTex = walkTexture(rand);

  const roadOffset = {
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  };
  const mats: Record<MatKey, THREE.MeshStandardMaterial> = {
    road: new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: 0.9,
      ...roadOffset,
    }),
    junction: new THREE.MeshStandardMaterial({
      map: junctionTex,
      roughness: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6,
    }),
    paint: new THREE.MeshStandardMaterial({
      color: '#e8e6df',
      roughness: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -8,
    }),
    walk: new THREE.MeshStandardMaterial({
      map: walkTex,
      vertexColors: true,
      roughness: 0.95,
      ...roadOffset,
    }),
    facade: new THREE.MeshStandardMaterial({
      map: facadeTex.map,
      emissiveMap: facadeTex.lit,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.02,
      vertexColors: true,
      roughness: 0.86,
    }),
    glass: new THREE.MeshStandardMaterial({
      map: glassTex.map,
      emissiveMap: glassTex.lit,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.02,
      vertexColors: true,
      roughness: 0.28,
      metalness: 0.55,
    }),
    plain: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
    }),
    neonPink: new THREE.MeshStandardMaterial({
      color: '#ff9ad2',
      emissive: new THREE.Color('#ff2e93'),
      emissiveIntensity: 0.4,
      roughness: 0.3,
    }),
    neonCyan: new THREE.MeshStandardMaterial({
      color: '#9cf6ff',
      emissive: new THREE.Color('#00e5ff'),
      emissiveIntensity: 0.4,
      roughness: 0.3,
    }),
    pool: new THREE.MeshStandardMaterial({
      color: '#33c9e0',
      emissive: new THREE.Color('#0a6f86'),
      emissiveIntensity: 0.25,
      roughness: 0.08,
      metalness: 0.1,
    }),
  };

  // ---- 1. road segments ----------------------------------------------------
  const STEP = 3;

  const roadOk = (x: number, z: number, along: 'x' | 'z'): boolean => {
    if (inLegacyCore(x, z)) return false;
    if (
      x < PLAY_BOUNDS.minX + 10 ||
      x > PLAY_BOUNDS.maxX - 10 ||
      z < PLAY_BOUNDS.minZ + 10 ||
      z > PLAY_BOUNDS.maxZ - 10
    )
      return false;
    // The bridge has its own deck between the abutments
    if (Math.abs(z - BRIDGE.z) < 8 && x > BRIDGE.x0 + 2 && x < BRIDGE.x1 + 3)
      return false;
    if (inVenuePad(x, z, 3)) return false;
    // Wide clearance so the asphalt never hangs over the sea
    for (const o of [-ROAD_EDGE, 0, ROAD_EDGE]) {
      const sx = along === 'z' ? x + o : x;
      const sz = along === 'x' ? z + o : z;
      if (!isDryLand(sx, sz)) return false;
      if (groundHeight(sx, sz) < SEA_LEVEL + 0.7) return false;
    }
    const h = groundHeight(x, z);
    if (h > 112) return false;
    const e = 2;
    const grade =
      along === 'z'
        ? Math.abs(groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e)
        : Math.abs(groundHeight(x + e, z) - groundHeight(x - e, z)) / (2 * e);
    return grade < 0.2;
  };

  const collectRuns = (axis: 'x' | 'z', line: number) => {
    // axis 'z' => road runs along z at x=line (an X line)
    const lo = axis === 'z' ? WORLD_MIN_Z : WORLD_MIN_X;
    const hi = axis === 'z' ? WORLD_MAX_Z : WORLD_MAX_X;
    let start: number | null = null;
    let last = lo;
    for (let t = lo; t <= hi; t += STEP) {
      const ok = axis === 'z' ? roadOk(line, t, 'z') : roadOk(t, line, 'x');
      if (ok) {
        if (start === null) start = t;
        last = t;
      } else if (start !== null) {
        if (last - start >= 30)
          roads.push({ axis, line, min: start, max: last });
        start = null;
      }
    }
    if (start !== null && last - start >= 30)
      roads.push({ axis, line, min: start, max: last });
  };
  for (const x of ROAD_X_LINES) collectRuns('z', x);
  for (const z of ROAD_Z_LINES) collectRuns('x', z);

  // Bridge deck counts as a road segment for lanes (geometry built in bridge.ts)
  roads.push({ axis: 'x', line: BRIDGE.z, min: BRIDGE.x0, max: BRIDGE.x1 + 2 });

  // Snap road ends onto crossing roads so traffic can turn, and join legacy streets
  const crosses = (r: CityRoadSegment, o: CityRoadSegment) =>
    r.axis !== o.axis &&
    o.line >= r.min - 8 &&
    o.line <= r.max + 8 &&
    r.line >= o.min - 8 &&
    r.line <= o.max + 8;
  for (const r of roads) {
    for (const o of roads) {
      if (!crosses(r, o)) continue;
      if (Math.abs(o.line - r.min) <= 8) r.min = Math.min(r.min, o.line);
      if (Math.abs(o.line - r.max) <= 8) r.max = Math.max(r.max, o.line);
    }
  }

  // Mark road & sidewalk occupancy
  for (const r of roads) {
    if (r.axis === 'z') {
      occ.fill(r.line - ROAD_HALF, r.min, r.line + ROAD_HALF, r.max, OCC_ROAD);
      occ.fill(r.line - ROAD_EDGE, r.min, r.line + ROAD_EDGE, r.max, OCC_WALK);
    } else {
      occ.fill(r.min, r.line - ROAD_HALF, r.max, r.line + ROAD_HALF, OCC_ROAD);
      occ.fill(r.min, r.line - ROAD_EDGE, r.max, r.line + ROAD_EDGE, OCC_WALK);
    }
  }
  // Re-assert asphalt over sidewalks where roads cross
  for (const r of roads) {
    if (r.axis === 'z')
      occ.fill(r.line - ROAD_HALF, r.min, r.line + ROAD_HALF, r.max, OCC_ROAD);
    else
      occ.fill(r.min, r.line - ROAD_HALF, r.max, r.line + ROAD_HALF, OCC_ROAD);
  }
  const roadAt = (x: number, z: number) => occ.get(x, z) === OCC_ROAD;
  const onCrossRoad = (r: CityRoadSegment, t: number): boolean => {
    for (const o of roads) {
      if (o.axis === r.axis) continue;
      if (
        Math.abs(o.line - t) < ROAD_EDGE + 0.2 &&
        r.line >= o.min - 1 &&
        r.line <= o.max + 1
      )
        return true;
    }
    return false;
  };

  // ---- 2. road geometry ----------------------------------------------------
  const roadY = (x: number, z: number) => groundHeight(x, z) + 0.07;
  const walkTint = new THREE.Color('#ffffff');

  for (const r of roads) {
    if (r.line === BRIDGE.z && r.min >= BRIDGE.x0 - 1 && r.max <= BRIDGE.x1 + 3)
      continue;
    const n = Math.max(2, Math.ceil((r.max - r.min) / 4));
    const dt = (r.max - r.min) / n;
    const lift = r.axis === 'z' ? 0 : 0.004;
    for (let i = 0; i < n; i++) {
      const t0 = r.min + i * dt;
      const t1 = t0 + dt;
      const pt = (t: number, o: number, dy = 0): V3 =>
        r.axis === 'z'
          ? [r.line + o, roadY(r.line, t) + dy + lift, t]
          : [t, roadY(t, r.line) + dy + lift, r.line + o];
      const mx = r.axis === 'z' ? r.line : (t0 + t1) / 2;
      const mz = r.axis === 'z' ? (t0 + t1) / 2 : r.line;
      const b = batches.get('road', mx, mz);
      const v0 = t0 / 16;
      const v1 = t1 / 16;
      if (r.axis === 'z') {
        // along +z: left side is -x
        b.quad(
          pt(t0, -ROAD_HALF),
          pt(t0, ROAD_HALF),
          pt(t1, ROAD_HALF),
          pt(t1, -ROAD_HALF),
          [0, 1, 0],
          [0, v0, 1, v1],
          WHITE
        );
      } else {
        b.quad(
          pt(t0, ROAD_HALF),
          pt(t0, -ROAD_HALF),
          pt(t1, -ROAD_HALF),
          pt(t1, ROAD_HALF),
          [0, 1, 0],
          [0, v0, 1, v1],
          WHITE
        );
      }
      // Sidewalks + curbs (skipped across intersections)
      const tm = (t0 + t1) / 2;
      if (onCrossRoad(r, tm)) continue;
      const wb = batches.get('walk', mx, mz);
      for (const side of [-1, 1]) {
        const a = side * ROAD_HALF;
        const c = side * ROAD_EDGE;
        const curb = 0.16;
        if (r.axis === 'z') {
          const p0 = pt(t0, side < 0 ? c : a, curb);
          const p1 = pt(t0, side < 0 ? a : c, curb);
          const p2 = pt(t1, side < 0 ? a : c, curb);
          const p3 = pt(t1, side < 0 ? c : a, curb);
          wb.quad(p0, p1, p2, p3, [0, 1, 0], [0, t0 / 4, 1, t1 / 4], walkTint);
          // curb face toward the road
          const top0 = pt(t0, a, curb);
          const top1 = pt(t1, a, curb);
          const bot0 = pt(t0, a, 0);
          const bot1 = pt(t1, a, 0);
          if (side < 0)
            wb.quad(
              bot1,
              bot0,
              top0,
              top1,
              [1, 0, 0],
              [0, 0, 1, 0.1],
              CONCRETE
            );
          else
            wb.quad(
              bot0,
              bot1,
              top1,
              top0,
              [-1, 0, 0],
              [0, 0, 1, 0.1],
              CONCRETE
            );
        } else {
          const p0 = pt(t0, side > 0 ? c : a, curb);
          const p1 = pt(t0, side > 0 ? a : c, curb);
          const p2 = pt(t1, side > 0 ? a : c, curb);
          const p3 = pt(t1, side > 0 ? c : a, curb);
          wb.quad(p0, p1, p2, p3, [0, 1, 0], [0, t0 / 4, 1, t1 / 4], walkTint);
          const top0 = pt(t0, a, curb);
          const top1 = pt(t1, a, curb);
          const bot0 = pt(t0, a, 0);
          const bot1 = pt(t1, a, 0);
          if (side > 0)
            wb.quad(
              bot1,
              bot0,
              top0,
              top1,
              [0, 0, -1],
              [0, 0, 1, 0.1],
              CONCRETE
            );
          else
            wb.quad(
              bot0,
              bot1,
              top1,
              top0,
              [0, 0, 1],
              [0, 0, 1, 0.1],
              CONCRETE
            );
        }
      }
    }
    // Lanes (legacy convention)
    const speed = r.max - r.min > 300 ? 22 : 18;
    const id = `g-${r.axis}-${r.line}-${Math.round(r.min)}`;
    if (r.axis === 'z') {
      lanes.push({
        id: `${id}-s`,
        axis: 'z',
        laneCoord: r.line - LANE_OFFSET,
        dir: 1,
        min: r.min,
        max: r.max,
        speedLimit: speed,
      });
      lanes.push({
        id: `${id}-n`,
        axis: 'z',
        laneCoord: r.line + LANE_OFFSET,
        dir: -1,
        min: r.min,
        max: r.max,
        speedLimit: speed,
      });
      for (const side of [-1, 1]) {
        const x = r.line + side * (ROAD_HALF + 0.95);
        sidewalks.push([
          [x, r.min + 6],
          [x, (r.min + r.max) / 2],
          [x, r.max - 6],
        ]);
      }
    } else {
      lanes.push({
        id: `${id}-e`,
        axis: 'x',
        laneCoord: r.line + LANE_OFFSET,
        dir: 1,
        min: r.min,
        max: r.max,
        speedLimit: speed,
      });
      lanes.push({
        id: `${id}-w`,
        axis: 'x',
        laneCoord: r.line - LANE_OFFSET,
        dir: -1,
        min: r.min,
        max: r.max,
        speedLimit: speed,
      });
      for (const side of [-1, 1]) {
        const z = r.line + side * (ROAD_HALF + 0.95);
        sidewalks.push([
          [r.min + 6, z],
          [(r.min + r.max) / 2, z],
          [r.max - 6, z],
        ]);
      }
    }
  }
  // Bridge lanes (deck geometry lives in bridge.ts)
  lanes.push({
    id: 'bridge-e',
    axis: 'x',
    laneCoord: BRIDGE.z + LANE_OFFSET,
    dir: 1,
    min: BRIDGE.x0 - 2,
    max: BRIDGE.x1 + 2,
    speedLimit: 24,
  });
  lanes.push({
    id: 'bridge-w',
    axis: 'x',
    laneCoord: BRIDGE.z - LANE_OFFSET,
    dir: -1,
    min: BRIDGE.x0 - 2,
    max: BRIDGE.x1 + 2,
    speedLimit: 24,
  });

  // Junction patches + zebra crossings
  for (const a of roads) {
    if (a.axis !== 'z') continue;
    for (const b of roads) {
      if (b.axis !== 'x') continue;
      if (
        b.line < a.min - 1 ||
        b.line > a.max + 1 ||
        a.line < b.min - 1 ||
        a.line > b.max + 1
      )
        continue;
      const x = a.line;
      const z = b.line;
      const y = roadY(x, z) + 0.01;
      const jb = batches.get('junction', x, z);
      const h = ROAD_HALF;
      jb.quad(
        [x - h, y, z + h],
        [x + h, y, z + h],
        [x + h, y, z - h],
        [x - h, y, z - h],
        [0, 1, 0],
        [0, 0, 1, 0.5],
        WHITE
      );
      const pb = batches.get('paint', x, z);
      const stripe = (cx: number, cz: number, alongX: boolean) => {
        const yy = roadY(cx, cz) + 0.02;
        const hw = alongX ? 0.28 : 1.1;
        const hd = alongX ? 1.1 : 0.28;
        pb.quad(
          [cx - hw, yy, cz + hd],
          [cx + hw, yy, cz + hd],
          [cx + hw, yy, cz - hd],
          [cx - hw, yy, cz - hd],
          [0, 1, 0],
          [0, 0, 1, 1],
          WHITE
        );
      };
      for (let k = -2; k <= 2; k++) {
        const off = k * 1.25;
        // crossings on the four approaches
        if (roadAt(x + off, z + h + 1.6)) stripe(x + off, z + h + 1.6, true);
        if (roadAt(x + off, z - h - 1.6)) stripe(x + off, z - h - 1.6, true);
        if (roadAt(x + h + 1.6, z + off)) stripe(x + h + 1.6, z + off, false);
        if (roadAt(x - h - 1.6, z + off)) stripe(x - h - 1.6, z + off, false);
      }
    }
  }

  // ---- 3. buildings ----------------------------------------------------------
  const addCollider = (
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    top: number
  ) => {
    colliders.push({
      id: `cg-${colliderId++}`,
      minX,
      maxX,
      minZ,
      maxZ,
      height: top,
      kind: 'building',
    });
  };

  const footprintHeights = (
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number
  ) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i <= 2; i++) {
      for (let j = 0; j <= 2; j++) {
        const x = minX + ((maxX - minX) * i) / 2;
        const z = minZ + ((maxZ - minZ) * j) / 2;
        if (!isDryLand(x, z)) return null;
        const h = groundHeight(x, z);
        if (h < SEA_LEVEL + 0.6) return null;
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
    }
    return { lo, hi };
  };

  const lotFree = (
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    venueMargin = 8
  ) => {
    if (
      inLegacyCore(minX, minZ, 4) ||
      inLegacyCore(maxX, maxZ, 4) ||
      inLegacyCore(minX, maxZ, 4) ||
      inLegacyCore(maxX, minZ, 4)
    )
      return false;
    for (const [x, z] of [
      [minX, minZ],
      [maxX, maxZ],
      [minX, maxZ],
      [maxX, minZ],
      [(minX + maxX) / 2, (minZ + maxZ) / 2],
    ]) {
      if (inVenuePad(x, z, venueMargin)) return false;
    }
    if (
      Math.abs((minZ + maxZ) / 2 - BRIDGE.z) < 16 &&
      maxX > BRIDGE.x0 - 10 &&
      minX < BRIDGE.x1 + 10
    )
      return false;
    return occ.free(minX - 0.6, minZ - 0.6, maxX + 0.6, maxZ + 0.6);
  };

  let bankPlaced = false;

  const placeBuilding = (
    district: DistrictId,
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    frontNormal: [number, number]
  ): boolean => {
    const fh = footprintHeights(minX, minZ, maxX, maxZ);
    if (!fh) return false;
    const style = STYLES[district];
    if (!style) return false;
    if (fh.hi - fh.lo > style.maxSlopeDelta) return false;
    if (!lotFree(minX, minZ, maxX, maxZ)) return false;
    const base = fh.lo - 0.4;
    const ground = fh.hi;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const r = rand();
    let top = ground;

    const facade = batches.get('facade', cx, cz);
    const glass = batches.get('glass', cx, cz);
    const plain = batches.get('plain', cx, cz);

    switch (district) {
      case 'downtown': {
        const w = maxX - minX;
        const d = maxZ - minZ;
        if (
          !bankPlaced &&
          w > 22 &&
          d > 18 &&
          cx > -300 &&
          cx < -180 &&
          cz < -300
        ) {
          // Bank of Solana: neoclassical HQ — the heist target
          bankPlaced = true;
          top = ground + 16;
          plain.box(minX, base, minZ, maxX, ground + 1.2, maxZ, CONCRETE); // plinth
          facade.box(
            minX + 1.5,
            ground + 1.2,
            minZ + 1.5,
            maxX - 1.5,
            top,
            maxZ - 1.5,
            new THREE.Color('#e9e2d0'),
            BAY_W * 1.4,
            BAY_H * 1.6,
            plain,
            ROOF_LIGHT
          );
          // colonnade along the front
          const [fx, fz] = frontNormal;
          const cols = 8;
          for (let k = 0; k < cols; k++) {
            const t = (k + 0.5) / cols;
            const px =
              fx !== 0
                ? fx > 0
                  ? maxX + 0.6
                  : minX - 0.6
                : minX + 2 + t * (w - 4);
            const pz =
              fz !== 0
                ? fz > 0
                  ? maxZ + 0.6
                  : minZ - 0.6
                : minZ + 2 + t * (d - 4);
            plain.box(
              px - 0.45,
              ground + 1.2,
              pz - 0.45,
              px + 0.45,
              top - 1.6,
              pz + 0.45,
              new THREE.Color('#f3eee2')
            );
          }
          // entablature + gold band
          const ex0 = fx > 0 ? maxX - 1 : fx < 0 ? minX - 1.4 : minX;
          const ex1 = fx > 0 ? maxX + 1.4 : fx < 0 ? minX + 1 : maxX;
          const ez0 = fz > 0 ? maxZ - 1 : fz < 0 ? minZ - 1.4 : minZ;
          const ez1 = fz > 0 ? maxZ + 1.4 : fz < 0 ? minZ + 1 : maxZ;
          plain.box(
            ex0,
            top - 1.6,
            ez0,
            ex1,
            top + 0.6,
            ez1,
            new THREE.Color('#efe7d4')
          );
          plain.box(
            ex0,
            top - 0.9,
            ez0,
            ex1,
            top - 0.5,
            ez1,
            new THREE.Color('#d8a93a')
          );
          shops.push({
            id: 'bank-of-solana',
            name: 'Bank of Solana',
            kind: 'upgrade',
            x: cx + fx * (w / 2 + 3),
            z: cz + fz * (d / 2 + 3),
            radius: 3.2,
            cost: 0,
          });
          break;
        }
        if (r < 0.55) {
          // Glass tower with setbacks
          const H = 45 + rand() * 95;
          const tiers = 1 + Math.floor(rand() * 3);
          let x0 = minX;
          let x1 = maxX;
          let z0 = minZ;
          let z1 = maxZ;
          let y0 = base;
          const tint = pick(GLASS_TINT, rand());
          // podium
          plain.box(
            x0 - 0.3,
            base,
            z0 - 0.3,
            x1 + 0.3,
            ground + 5,
            z1 + 0.3,
            new THREE.Color('#8c8a86'),
            1,
            1,
            plain,
            ROOF_DARK
          );
          y0 = ground + 5;
          for (let k = 0; k < tiers; k++) {
            const tierTop = ground + 5 + (H * (k + 1)) / tiers;
            glass.box(
              x0,
              y0,
              z0,
              x1,
              tierTop,
              z1,
              tint,
              BAY_W * 0.55,
              BAY_H * 0.55,
              plain,
              ROOF_DARK,
              (y0 - base) / (BAY_H * 0.55 * TEX_BAYS)
            );
            y0 = tierTop;
            const sx = (x1 - x0) * 0.14;
            const sz = (z1 - z0) * 0.14;
            x0 += sx;
            x1 -= sx;
            z0 += sz;
            z1 -= sz;
          }
          top = y0;
          // crown / antenna / helipad
          if (rand() < 0.5) {
            plain.box(
              (x0 + x1) / 2 - 0.25,
              top,
              (z0 + z1) / 2 - 0.25,
              (x0 + x1) / 2 + 0.25,
              top + 8 + rand() * 10,
              (z0 + z1) / 2 + 0.25,
              new THREE.Color('#c0c0c0')
            );
          } else {
            plain.box(
              x0 + 1,
              top,
              z0 + 1,
              x1 - 1,
              top + 0.4,
              z1 - 1,
              new THREE.Color('#3d4a3d')
            );
          }
        } else {
          const H = 18 + rand() * 26;
          top = ground + H;
          facade.box(
            minX,
            base,
            minZ,
            maxX,
            top,
            maxZ,
            pick(MIDTOWN, rand()),
            BAY_W,
            BAY_H,
            plain,
            ROOF_DARK
          );
          plain.box(
            minX + 2,
            top,
            minZ + 2,
            minX + 5,
            top + 2,
            minZ + 4,
            CONCRETE
          ); // AC units
        }
        break;
      }
      case 'midtown': {
        const H = 6 + Math.floor(rand() * 7) * BAY_H;
        top = ground + H;
        const color = pick(rand() < 0.6 ? MIDTOWN : PASTELS, rand());
        // shopfront band
        plain.box(
          minX,
          base,
          minZ,
          maxX,
          ground + 3.2,
          maxZ,
          new THREE.Color('#3a3634')
        );
        facade.box(
          minX,
          ground + 3.2,
          minZ,
          maxX,
          top,
          maxZ,
          color,
          BAY_W,
          BAY_H,
          plain,
          ROOF_LIGHT
        );
        // awning on the street side
        const [fx, fz] = frontNormal;
        const aw = pick(PASTELS, rand());
        if (fx !== 0) {
          const x = fx > 0 ? maxX : minX;
          plain.box(
            Math.min(x, x + fx * 1.4),
            ground + 2.9,
            minZ + 0.6,
            Math.max(x, x + fx * 1.4),
            ground + 3.3,
            maxZ - 0.6,
            aw
          );
        } else {
          const z = fz > 0 ? maxZ : minZ;
          plain.box(
            minX + 0.6,
            ground + 2.9,
            Math.min(z, z + fz * 1.4),
            maxX - 0.6,
            ground + 3.3,
            Math.max(z, z + fz * 1.4),
            aw
          );
        }
        if (rand() < 0.22) {
          const nb = batches.get(
            rand() < 0.5 ? 'neonPink' : 'neonCyan',
            cx,
            cz
          );
          if (fx !== 0) {
            const x = fx > 0 ? maxX + 0.08 : minX - 0.2;
            nb.box(
              x,
              ground + 3.6,
              minZ + 1.5,
              x + 0.12,
              ground + 4.1,
              maxZ - 1.5,
              WHITE
            );
          } else {
            const z = fz > 0 ? maxZ + 0.08 : minZ - 0.2;
            nb.box(
              minX + 1.5,
              ground + 3.6,
              z,
              maxX - 1.5,
              ground + 4.1,
              z + 0.12,
              WHITE
            );
          }
        }
        // water tank on some roofs
        if (rand() < 0.25)
          plain.box(
            cx - 1,
            top,
            cz - 1,
            cx + 1,
            top + 2.4,
            cz + 1,
            new THREE.Color('#7b6a58')
          );
        break;
      }
      case 'beach':
      case 'harbour': {
        const H = 9 + Math.floor(rand() * 4) * BAY_H;
        top = ground + H;
        const color = pick(PASTELS, rand());
        facade.box(
          minX,
          base,
          minZ,
          maxX,
          top,
          maxZ,
          color,
          BAY_W,
          BAY_H,
          plain,
          WHITE
        );
        // art-deco parapet fins + neon trim
        plain.box(cx - 1.2, top, minZ, cx + 1.2, top + 3.5, maxZ, WHITE);
        const nb = batches.get(rand() < 0.5 ? 'neonPink' : 'neonCyan', cx, cz);
        nb.box(
          minX - 0.1,
          top - 0.6,
          minZ - 0.1,
          maxX + 0.1,
          top - 0.35,
          maxZ + 0.1,
          WHITE
        );
        break;
      }
      case 'slums': {
        const two = rand() < 0.22;
        const H = two ? 5.4 + rand() * 0.8 : 2.6 + rand() * 1.4;
        top = ground + H;
        const wall = pick(SLUM_WALLS, rand());
        const tin = pick(TIN, rand());
        plain.box(minX, base, minZ, maxX, top, maxZ, wall, 1, 1, null);
        // overhanging tin roof
        plain.box(
          minX - 0.35,
          top,
          minZ - 0.35,
          maxX + 0.35,
          top + 0.18,
          maxZ + 0.35,
          tin
        );
        // door + window on the street side
        const [fx, fz] = frontNormal;
        if (fx !== 0) {
          const x = fx > 0 ? maxX + 0.02 : minX - 0.06;
          plain.box(
            x,
            ground,
            cz - 0.45,
            x + 0.04,
            ground + 1.9,
            cz + 0.45,
            DARK
          );
          plain.box(
            x,
            ground + 1.0,
            cz + 0.9,
            x + 0.04,
            ground + 1.8,
            cz + 1.7,
            new THREE.Color('#3d4f5c')
          );
        } else {
          const z = fz > 0 ? maxZ + 0.02 : minZ - 0.06;
          plain.box(
            cx - 0.45,
            ground,
            z,
            cx + 0.45,
            ground + 1.9,
            z + 0.04,
            DARK
          );
          plain.box(
            cx + 0.9,
            ground + 1.0,
            z,
            cx + 1.7,
            ground + 1.8,
            z + 0.04,
            new THREE.Color('#3d4f5c')
          );
        }
        break;
      }
      case 'port': {
        if (rand() < 0.45) {
          // container yard
          const cw = 2.5;
          const cl = 6.2;
          for (let x = minX + 0.5; x + cw <= maxX; x += cw + 0.4) {
            for (let z = minZ + 0.5; z + cl <= maxZ; z += cl + 1.2) {
              const stack = 1 + Math.floor(rand() * 3);
              for (let s = 0; s < stack; s++) {
                plain.box(
                  x,
                  ground + s * 2.6,
                  z,
                  x + cw,
                  ground + (s + 1) * 2.6,
                  z + cl,
                  pick(CONTAINERS, rand())
                );
              }
              top = Math.max(top, ground + stack * 2.6);
            }
          }
        } else {
          const H = 8 + rand() * 4;
          top = ground + H;
          facade.box(
            minX,
            base,
            minZ,
            maxX,
            ground + 1.2,
            maxZ,
            CONCRETE,
            BAY_W,
            BAY_H,
            null
          );
          plain.box(
            minX,
            ground + 1.2,
            minZ,
            maxX,
            top,
            maxZ,
            pick(
              [
                new THREE.Color('#8fa3ad'),
                new THREE.Color('#b8b2a6'),
                new THREE.Color('#9a6b52'),
              ],
              rand()
            ),
            1,
            1,
            plain,
            ROOF_LIGHT
          );
          // roller doors
          const [fx, fz] = frontNormal;
          for (let k = 0; k < 3; k++) {
            const t = (k + 0.5) / 3;
            if (fx !== 0) {
              const x = fx > 0 ? maxX + 0.02 : minX - 0.06;
              const z = minZ + t * (maxZ - minZ);
              plain.box(
                x,
                ground,
                z - 2,
                x + 0.04,
                ground + 5,
                z + 2,
                new THREE.Color('#6d6f70')
              );
            } else {
              const z = fz > 0 ? maxZ + 0.02 : minZ - 0.06;
              const x = minX + t * (maxX - minX);
              plain.box(
                x - 2,
                ground,
                z,
                x + 2,
                ground + 5,
                z + 0.04,
                new THREE.Color('#6d6f70')
              );
            }
          }
        }
        break;
      }
      case 'hills':
      case 'island': {
        const resort = district === 'island' && rand() < 0.5;
        if (resort) {
          const H = 12 + Math.floor(rand() * 5) * BAY_H;
          top = ground + H;
          facade.box(
            minX,
            base,
            minZ,
            maxX,
            top,
            maxZ,
            pick(PASTELS, rand()),
            BAY_W,
            BAY_H,
            plain,
            WHITE
          );
          // balcony bands
          for (let y = ground + BAY_H; y < top - 1; y += BAY_H) {
            plain.box(
              minX - 0.8,
              y,
              minZ - 0.8,
              maxX + 0.8,
              y + 0.25,
              maxZ + 0.8,
              WHITE
            );
          }
        } else {
          // villa + terracotta roof + pool
          const vw = (maxX - minX) * 0.7;
          const vd = (maxZ - minZ) * 0.65;
          const vx0 = cx - vw / 2;
          const vz0 = cz - vd / 2;
          top = ground + 6 + rand() * 2;
          facade.box(
            vx0,
            base,
            vz0,
            vx0 + vw,
            top,
            vz0 + vd,
            new THREE.Color(rand() < 0.6 ? '#f4efe4' : '#f2dcc0'),
            BAY_W * 1.3,
            BAY_H * 1.1,
            null
          );
          plain.box(
            vx0 - 0.6,
            top,
            vz0 - 0.6,
            vx0 + vw + 0.6,
            top + 0.5,
            vz0 + vd + 0.6,
            TERRACOTTA
          );
          plain.box(
            vx0 + 1,
            top + 0.5,
            vz0 + 1,
            vx0 + vw - 1,
            top + 1.6,
            vz0 + vd - 1,
            TERRACOTTA
          );
          // pool on the far side
          const [fx, fz] = frontNormal;
          const px = cx - fx * (vw / 2 + 2.6);
          const pz = cz - fz * (vd / 2 + 2.6);
          const pg = groundHeight(px, pz) + 0.05;
          plain.box(
            px - 3,
            pg - 0.05,
            pz - 2,
            px + 3,
            pg + 0.12,
            pz + 2,
            new THREE.Color('#e9e5dc')
          );
          const pool = batches.get('pool', px, pz);
          pool.quad(
            [px - 2.6, pg + 0.13, pz + 1.6],
            [px + 2.6, pg + 0.13, pz + 1.6],
            [px + 2.6, pg + 0.13, pz - 1.6],
            [px - 2.6, pg + 0.13, pz - 1.6],
            [0, 1, 0],
            [0, 0, 1, 1],
            WHITE
          );
          addCollider(vx0, vz0, vx0 + vw, vz0 + vd, top + 1.6);
          occ.fill(minX, minZ, maxX, maxZ, OCC_BUILD, true);
          return true;
        }
        break;
      }
      case 'airfield': {
        const H = 7 + rand() * 3;
        top = ground + H;
        plain.box(
          minX,
          base,
          minZ,
          maxX,
          top,
          maxZ,
          new THREE.Color('#b9b3a3'),
          1,
          1,
          plain,
          ROOF_LIGHT
        );
        break;
      }
      default:
        return false;
    }

    addCollider(minX, minZ, maxX, maxZ, top);
    occ.fill(minX, minZ, maxX, maxZ, OCC_BUILD, true);
    return true;
  };

  // Frontage pass: walk both sides of every road and fill lots
  for (const r of roads) {
    if (r.line === BRIDGE.z && r.min >= BRIDGE.x0 - 1 && r.max <= BRIDGE.x1 + 3)
      continue;
    for (const side of [-1, 1] as const) {
      let t = r.min + ROAD_EDGE + 1.5;
      while (t < r.max - ROAD_EDGE - 4) {
        const mx = r.axis === 'z' ? r.line + side * (ROAD_EDGE + 6) : t;
        const mz = r.axis === 'z' ? t : r.line + side * (ROAD_EDGE + 6);
        const district = districtAt(mx, mz);
        const style = STYLES[district];
        if (!style) {
          t += 8;
          continue;
        }
        const w = style.lotW[0] + rand() * (style.lotW[1] - style.lotW[0]);
        if (t + w > r.max - ROAD_EDGE - 1) break;
        let placedAny = false;
        let depthOffset = ROAD_EDGE + 0.8;
        for (let row = 0; row < style.rows; row++) {
          const d = style.lotD[0] + rand() * (style.lotD[1] - style.lotD[0]);
          const jitter = row > 0 ? (rand() - 0.5) * 1.5 : 0;
          const n0 = depthOffset;
          const n1 = depthOffset + d;
          let minX: number;
          let maxX: number;
          let minZ: number;
          let maxZ: number;
          if (r.axis === 'z') {
            minZ = t + jitter;
            maxZ = t + w + jitter;
            minX = side > 0 ? r.line + n0 : r.line - n1;
            maxX = side > 0 ? r.line + n1 : r.line - n0;
          } else {
            minX = t + jitter;
            maxX = t + w + jitter;
            minZ = side > 0 ? r.line + n0 : r.line - n1;
            maxZ = side > 0 ? r.line + n1 : r.line - n0;
          }
          const front: [number, number] =
            r.axis === 'z' ? [row === 0 ? -side : -side, 0] : [0, -side];
          if (placeBuilding(district, minX, minZ, maxX, maxZ, front))
            placedAny = true;
          depthOffset = n1 + (district === 'slums' ? 1.2 + rand() * 1.5 : 2);
        }
        t +=
          w +
          style.gap[0] +
          rand() * (style.gap[1] - style.gap[0]) +
          (placedAny ? 0 : 2);
      }
    }
  }

  // Infill pass: fill block interiors behind the frontage so urban districts
  // read as dense city instead of facades around empty lawns.
  const INFILL: Partial<Record<DistrictId, number>> = {
    downtown: 1,
    midtown: 0.85,
    beach: 0.6,
    harbour: 0.6,
    slums: 1,
    port: 0.7,
  };
  for (let z = WORLD_MIN_Z + 20; z < WORLD_MAX_Z - 20; z += 9) {
    for (let x = WORLD_MIN_X + 20; x < WORLD_MAX_X - 20; x += 9) {
      const jx = x + (rand() - 0.5) * 5;
      const jz = z + (rand() - 0.5) * 5;
      const district = districtAt(jx, jz);
      const p = INFILL[district];
      if (!p || rand() > p) continue;
      const style = STYLES[district];
      if (!style) continue;
      if (occ.get(jx, jz) !== 0) continue;
      const w = style.lotW[0] + rand() * (style.lotW[1] - style.lotW[0]);
      const d = style.lotD[0] + rand() * (style.lotD[1] - style.lotD[0]);
      // Face the nearest road
      let lx: number = ROAD_X_LINES[0];
      for (const l of ROAD_X_LINES)
        if (Math.abs(l - jx) < Math.abs(lx - jx)) lx = l;
      let lz: number = ROAD_Z_LINES[0];
      for (const l of ROAD_Z_LINES)
        if (Math.abs(l - jz) < Math.abs(lz - jz)) lz = l;
      const front: [number, number] =
        Math.abs(lx - jx) < Math.abs(lz - jz)
          ? [Math.sign(lx - jx) || 1, 0]
          : [0, Math.sign(lz - jz) || 1];
      placeBuilding(
        district,
        jx - w / 2,
        jz - d / 2,
        jx + w / 2,
        jz + d / 2,
        front
      );
    }
  }

  // ---- 4. instanced vegetation & street furniture ---------------------------
  const root = new THREE.Group();
  root.name = 'city-gen';
  const instanced: THREE.InstancedMesh[] = [];
  const disposables: { dispose(): void }[] = [];

  const dummy = new THREE.Object3D();
  const pinePositions: number[] = [];
  const palmPositions: number[] = [];

  // Pines: foothills & mountains up to the tree line, plus hills district
  for (let z = WORLD_MIN_Z + 20; z < -280; z += 7) {
    for (let x = WORLD_MIN_X + 20; x < WORLD_MAX_X - 20; x += 7) {
      const jx = x + (rand() - 0.5) * 6;
      const jz = z + (rand() - 0.5) * 6;
      if (!isDryLand(jx, jz)) continue;
      const h = groundHeight(jx, jz);
      if (h < 6 || h > 178) continue;
      const district = districtAt(jx, jz);
      const forest = fbm(jx / 90 + 5.1, jz / 90 - 2.3, 3);
      const wild =
        district === 'mountains' || (z < -620 && district !== 'downtown');
      const density = wild
        ? 0.35 + forest * 0.5
        : district === 'hills'
          ? 0.08 + forest * 0.15
          : 0;
      if (rand() > density) continue;
      if (occ.get(jx, jz) !== 0) continue;
      if (inVenuePad(jx, jz, -2) === 'ski' || inVenuePad(jx, jz, -6)) continue;
      const slope =
        Math.hypot(
          groundHeight(jx + 2, jz) - groundHeight(jx - 2, jz),
          groundHeight(jx, jz + 2) - groundHeight(jx, jz - 2)
        ) / 4;
      if (slope > 0.95) continue;
      pinePositions.push(jx, h, jz, 0.7 + rand() * 0.8);
    }
  }
  // Palms: beach strip, island, along avenues in midtown/beach, villas
  for (const r of roads) {
    for (let t = r.min + 10; t < r.max - 10; t += 14 + rand() * 8) {
      for (const side of [-1, 1]) {
        const x = r.axis === 'z' ? r.line + side * (ROAD_EDGE - 0.6) : t;
        const z = r.axis === 'z' ? t : r.line + side * (ROAD_EDGE - 0.6);
        const d = districtAt(x, z);
        if (d !== 'beach' && d !== 'island' && d !== 'hills' && d !== 'midtown')
          continue;
        if (d === 'midtown' && rand() < 0.6) continue;
        if (roadAt(x, z)) continue;
        palmPositions.push(
          x,
          groundHeight(x, z) + 0.15,
          z,
          0.85 + rand() * 0.4
        );
      }
    }
  }
  for (let i = 0; i < 2600; i++) {
    const x = WORLD_MIN_X + rand() * (WORLD_MAX_X - WORLD_MIN_X);
    const z = -720 + rand() * 740;
    const d = districtAt(x, z);
    if (d !== 'beach' && d !== 'island') continue;
    if (!isDryLand(x, z)) continue;
    const h = groundHeight(x, z);
    if (h < SEA_LEVEL + 0.5 || occ.get(x, z) !== 0 || inLegacyCore(x, z, 2))
      continue;
    palmPositions.push(x, h, z, 0.8 + rand() * 0.5);
  }

  // Pine mesh: trunk + 3 stacked cones
  {
    const trunk = new THREE.CylinderGeometry(0.12, 0.18, 1.6, 5);
    trunk.translate(0, 0.8, 0);
    const c1 = new THREE.ConeGeometry(1.5, 2.6, 7);
    c1.translate(0, 2.4, 0);
    const c2 = new THREE.ConeGeometry(1.15, 2.2, 7);
    c2.translate(0, 3.5, 0);
    const c3 = new THREE.ConeGeometry(0.75, 1.8, 7);
    c3.translate(0, 4.5, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: '#5a3f2b',
      roughness: 0.95,
    });
    const leafMat = new THREE.MeshStandardMaterial({
      color: '#2f5a33',
      roughness: 0.9,
    });
    const leaves = mergeSimple([c1, c2, c3]);
    const count = pinePositions.length / 4;
    const tm = new THREE.InstancedMesh(trunk, trunkMat, count);
    const lm = new THREE.InstancedMesh(leaves, leafMat, count);
    const tint = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const s = pinePositions[i * 4 + 3] * 2.1;
      dummy.position.set(
        pinePositions[i * 4],
        pinePositions[i * 4 + 1] - 0.2,
        pinePositions[i * 4 + 2]
      );
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.9 + rand() * 0.35), s);
      dummy.updateMatrix();
      tm.setMatrixAt(i, dummy.matrix);
      lm.setMatrixAt(i, dummy.matrix);
      const snow = pinePositions[i * 4 + 1] > 150 ? 0.35 : 0;
      tint.setHSL(
        0.3 + rand() * 0.06,
        0.35 + rand() * 0.15,
        0.22 + rand() * 0.08 + snow
      );
      lm.setColorAt(i, tint);
    }
    for (const m of [tm, lm]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      root.add(m);
      instanced.push(m);
    }
    disposables.push(trunk, leaves, c1, c2, c3, trunkMat, leafMat);
  }

  // Palm mesh: tapered trunk + drooping fronds
  {
    const trunk = new THREE.CylinderGeometry(0.11, 0.2, 6.2, 6, 4);
    const tp = trunk.attributes.position;
    for (let i = 0; i < tp.count; i++) {
      const y = tp.getY(i) + 3.1;
      tp.setXYZ(i, tp.getX(i) + 0.012 * y * y, y, tp.getZ(i));
    }
    trunk.computeVertexNormals();
    const fronds: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 7; k++) {
      const f = new THREE.PlaneGeometry(0.7, 3.2, 1, 4);
      const fp = f.attributes.position;
      for (let i = 0; i < fp.count; i++) {
        const y = fp.getY(i) + 1.6;
        fp.setXYZ(i, fp.getX(i), -0.09 * y * y, y);
      }
      f.rotateY((k / 7) * Math.PI * 2);
      f.translate(0.46, 6.1, 0);
      fronds.push(f);
    }
    const crown = mergeSimple(fronds);
    crown.computeVertexNormals();
    const trunkMat = new THREE.MeshStandardMaterial({
      color: '#8a6d4c',
      roughness: 0.95,
    });
    const leafMat = new THREE.MeshStandardMaterial({
      color: '#3f7a35',
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    const count = palmPositions.length / 4;
    const tm = new THREE.InstancedMesh(trunk, trunkMat, count);
    const lm = new THREE.InstancedMesh(crown, leafMat, count);
    for (let i = 0; i < count; i++) {
      const s = palmPositions[i * 4 + 3];
      dummy.position.set(
        palmPositions[i * 4],
        palmPositions[i * 4 + 1],
        palmPositions[i * 4 + 2]
      );
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      tm.setMatrixAt(i, dummy.matrix);
      lm.setMatrixAt(i, dummy.matrix);
    }
    for (const m of [tm, lm]) {
      m.castShadow = true;
      m.computeBoundingSphere();
      root.add(m);
      instanced.push(m);
    }
    disposables.push(trunk, crown, trunkMat, leafMat, ...fronds);
  }

  // Street lights on sidewalks
  const lampMat = new THREE.MeshStandardMaterial({
    color: '#fff4d6',
    emissive: new THREE.Color('#ffbe66'),
    emissiveIntensity: 0.12,
    roughness: 0.35,
  });
  {
    const lampPos: number[] = [];
    for (const r of roads) {
      let side = 1;
      for (let t = r.min + 8; t < r.max - 8; t += 26) {
        if (onCrossRoad(r, t)) continue;
        const x = r.axis === 'z' ? r.line + side * (ROAD_EDGE - 0.4) : t;
        const z = r.axis === 'z' ? t : r.line + side * (ROAD_EDGE - 0.4);
        lampPos.push(
          x,
          groundHeight(x, z) + 0.15,
          z,
          r.axis === 'z'
            ? side > 0
              ? -Math.PI / 2
              : Math.PI / 2
            : side > 0
              ? Math.PI
              : 0
        );
        side = -side;
      }
    }
    const pole = new THREE.CylinderGeometry(0.07, 0.1, 5.2, 6);
    pole.translate(0, 2.6, 0);
    const arm = new THREE.BoxGeometry(0.08, 0.08, 1.6);
    arm.translate(0, 5.1, 0.8);
    const poleGeo = mergeSimple([pole, arm]);
    const head = new THREE.BoxGeometry(0.34, 0.14, 0.6);
    head.translate(0, 5.0, 1.5);
    const poleMat = new THREE.MeshStandardMaterial({
      color: '#3a3d40',
      roughness: 0.6,
      metalness: 0.4,
    });
    const count = lampPos.length / 4;
    const pm = new THREE.InstancedMesh(poleGeo, poleMat, count);
    const hm = new THREE.InstancedMesh(head, lampMat, count);
    for (let i = 0; i < count; i++) {
      dummy.position.set(
        lampPos[i * 4],
        lampPos[i * 4 + 1],
        lampPos[i * 4 + 2]
      );
      dummy.rotation.set(0, lampPos[i * 4 + 3], 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      pm.setMatrixAt(i, dummy.matrix);
      hm.setMatrixAt(i, dummy.matrix);
    }
    pm.castShadow = true;
    for (const m of [pm, hm]) {
      m.computeBoundingSphere();
      root.add(m);
      instanced.push(m);
    }
    disposables.push(pole, arm, poleGeo, head, poleMat);
  }

  // ---- 5. build batched meshes ----------------------------------------------
  const geos: THREE.BufferGeometry[] = [];
  for (const { key, batch } of batches.entries()) {
    const g = batch.build();
    if (!g) continue;
    geos.push(g);
    const mesh = new THREE.Mesh(g, mats[key]);
    const flat =
      key === 'road' ||
      key === 'junction' ||
      key === 'paint' ||
      key === 'walk' ||
      key === 'pool';
    mesh.castShadow = !flat;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.name = `city-${key}`;
    if (flat) mesh.layers.enable(11);
    root.add(mesh);
  }

  // A few civilian services in the new districts
  shops.push(
    {
      id: 'pay-spray-midtown',
      name: "Sunset Pay 'n' Spray",
      kind: 'respray',
      x: -150 + ROAD_EDGE + 2,
      z: -190,
      radius: 3.4,
      cost: 250,
    },
    {
      id: 'garage-port',
      name: 'Dockside Tuning',
      kind: 'upgrade',
      x: -610 + ROAD_EDGE + 2,
      z: -40,
      radius: 3.4,
      cost: 800,
    }
  );

  const neonMaterials = [mats.neonPink, mats.neonCyan];
  const streetLights = [lampMat];

  const setNight = (night: number) => {
    const n = THREE.MathUtils.clamp(night, 0, 1);
    mats.facade.emissiveIntensity = 0.02 + n * 1.25;
    mats.glass.emissiveIntensity = 0.02 + n * 1.1;
    mats.pool.emissiveIntensity = 0.25 + n * 1.2;
    const neon = 0.35 + n * 2.4;
    mats.neonPink.emissiveIntensity = neon;
    mats.neonCyan.emissiveIntensity = neon;
    lampMat.emissiveIntensity = 0.12 + n * 2.6;
  };

  const dispose = () => {
    for (const g of geos) g.dispose();
    for (const m of Object.values(mats)) {
      m.map?.dispose();
      m.emissiveMap?.dispose();
      m.dispose();
    }
    lampMat.dispose();
    for (const im of instanced) im.dispose();
    for (const d of disposables) d.dispose();
    root.removeFromParent();
  };

  return {
    root,
    colliders,
    lanes,
    sidewalks,
    shops,
    roads,
    neonMaterials,
    streetLights,
    isRoad: roadAt,
    setNight,
    dispose,
  };
}

/** Merge non-indexed-compatible simple geometries (position/normal/uv only). */
function mergeSimple(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    if (g.attributes.normal)
      nrm.set(g.attributes.normal.array as Float32Array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.computeBoundingSphere();
  return out;
}
