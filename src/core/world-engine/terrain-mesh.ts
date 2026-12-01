import * as THREE from 'three';
import {
  coastSdf,
  districtAt,
  fbm,
  groundHeight,
  SEA_LEVEL,
  skiSnowFactor,
  smoothstep,
  valueNoise,
  WORLD_MAX_X,
  WORLD_MAX_Z,
  WORLD_MIN_X,
  WORLD_MIN_Z,
} from './world-layout';

/**
 * Chunked terrain mesh with per-vertex biome colouring
 * (wet sand / sand / lawn / dry dirt / scrub / rock / snow) and a world-space
 * detail shader (macro variation, micro grain, animated beach swash foam).
 */

const CHUNK = 190;
const STEP = 4;

const C = {
  seabed: new THREE.Color('#c9b48a'),
  wetSand: new THREE.Color('#b69c72'),
  sand: new THREE.Color('#eadbb6'),
  lawn: new THREE.Color('#5d7a3c'),
  lawnDry: new THREE.Color('#8c8a58'),
  urban: new THREE.Color('#8c8b88'),
  urbanDust: new THREE.Color('#9a9286'),
  dirt: new THREE.Color('#8f6e4c'),
  scrub: new THREE.Color('#77744a'),
  rock: new THREE.Color('#7e776f'),
  rockDark: new THREE.Color('#5b5650'),
  snow: new THREE.Color('#e4eeff'),
};

const tmp = new THREE.Color();

function biomeColor(
  x: number,
  z: number,
  h: number,
  slope: number,
  out: THREE.Color
) {
  const n = fbm(x / 34, z / 34, 3);
  const n2 = valueNoise(x / 9, z / 9);
  if (h < SEA_LEVEL - 0.05) {
    const depth = SEA_LEVEL - h;
    out.copy(C.seabed).multiplyScalar(1 - Math.min(0.55, depth * 0.02));
    return;
  }
  const inland = -coastSdf(x, z);
  const district = districtAt(x, z);

  // Beach band
  const beachW = district === 'port' || district === 'slums' ? 8 : 34 + n * 10;
  const beach = 1 - smoothstep(beachW * 0.7, beachW, inland);

  // Ground cover by district
  if (district === 'slums' || district === 'port') {
    out.copy(C.dirt).lerp(C.lawnDry, Math.max(0, n * 0.8 + 0.15));
  } else if (district === 'hills' || district === 'island') {
    out.copy(C.lawn).lerp(C.lawnDry, Math.max(0, n * 0.9));
  } else if (
    district === 'downtown' ||
    district === 'midtown' ||
    district === 'harbour' ||
    district === 'beach' ||
    district === 'airfield'
  ) {
    // Urban lots: worn concrete & dust with patchy dry grass
    out.copy(C.urban).lerp(C.urbanDust, 0.5 + n * 0.5);
    const grass = Math.max(0, fbm(x / 22 - 4.1, z / 22 + 2.7, 2) * 1.6 - 0.25);
    out.lerp(C.lawnDry, Math.min(0.55, grass));
  } else {
    out.copy(C.lawn).lerp(C.lawnDry, 0.35 + n * 0.5);
  }

  // Mountain biomes by altitude & slope
  const alpine = smoothstep(55, 120, h + n * 18);
  if (alpine > 0) {
    tmp.copy(C.scrub).lerp(C.rock, smoothstep(90, 150, h + n * 25));
    out.lerp(tmp, alpine);
  }
  const steep = smoothstep(0.55, 0.95, slope);
  if (steep > 0) {
    tmp.copy(C.rock).lerp(C.rockDark, 0.5 + n2 * 0.5);
    out.lerp(tmp, steep);
  }
  const snowLine = 196 + n * 30;
  const snow =
    smoothstep(snowLine - 10, snowLine + 12, h) *
    (1 - smoothstep(1.0, 1.45, slope));
  const snowAll = Math.max(snow, skiSnowFactor(x, z, h) * (1 - steep * 0.5));
  if (snowAll > 0) out.lerp(C.snow, snowAll);

  if (beach > 0 && h < 6) {
    tmp
      .copy(C.sand)
      .lerp(C.wetSand, 1 - smoothstep(SEA_LEVEL + 0.05, SEA_LEVEL + 0.55, h));
    out.lerp(tmp, beach);
  }
  out.multiplyScalar(0.92 + n2 * 0.08);
}

function buildChunk(
  x0: number,
  z0: number,
  size: number
): THREE.BufferGeometry | null {
  const n = Math.round(size / STEP) + 1;
  const pos = new Float32Array(n * n * 3);
  const col = new Float32Array(n * n * 3);
  let maxH = -Infinity;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = x0 + i * STEP;
      const z = z0 + j * STEP;
      const h = groundHeight(x, z);
      maxH = Math.max(maxH, h);
      const k = (j * n + i) * 3;
      pos[k] = x;
      pos[k + 1] = h;
      pos[k + 2] = z;
    }
  }
  // Deep open-sea chunks are invisible under opaque deep water
  if (maxH < -14) return null;

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 3;
      const x = pos[k];
      const z = pos[k + 2];
      const h = pos[k + 1];
      const dx = groundHeight(x + 2, z) - groundHeight(x - 2, z);
      const dz = groundHeight(x, z + 2) - groundHeight(x, z - 2);
      const slope = Math.hypot(dx, dz) / 4;
      biomeColor(x, z, h, slope, tmp);
      col[k] = tmp.r;
      col[k + 1] = tmp.g;
      col[k + 2] = tmp.b;
    }
  }

  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  let p = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      // Alternate diagonal for less directional artefacts
      if ((i + j) % 2 === 0) {
        idx[p++] = a;
        idx[p++] = c;
        idx[p++] = b;
        idx[p++] = b;
        idx[p++] = c;
        idx[p++] = d;
      } else {
        idx[p++] = a;
        idx[p++] = c;
        idx[p++] = d;
        idx[p++] = a;
        idx[p++] = d;
        idx[p++] = b;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function makeGrainTexture(): THREE.DataTexture {
  const s = 128;
  const data = new Uint8Array(s * s * 4);
  for (let j = 0; j < s; j++) {
    for (let i = 0; i < s; i++) {
      // tileable value noise via wrapped lattice
      let v = 0;
      let amp = 0.5;
      let f = 8;
      for (let o = 0; o < 4; o++) {
        const x = (i / s) * f;
        const z = (j / s) * f;
        const ix = Math.floor(x);
        const iz = Math.floor(z);
        const tx = x - ix;
        const tz = z - iz;
        const h = (a: number, b: number) => {
          const aa = ((a % f) + f) % f;
          const bb = ((b % f) + f) % f;
          let q = (aa * 374761393 + bb * 668265263 + o * 1442695) | 0;
          q = Math.imul(q ^ (q >>> 13), 1274126177);
          return ((q ^ (q >>> 16)) >>> 0) / 4294967295;
        };
        const ux = tx * tx * (3 - 2 * tx);
        const uz = tz * tz * (3 - 2 * tz);
        const a = h(ix, iz);
        const b = h(ix + 1, iz);
        const c = h(ix, iz + 1);
        const d = h(ix + 1, iz + 1);
        v +=
          (a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz) * amp;
        amp *= 0.5;
        f *= 2;
      }
      const k = (j * s + i) * 4;
      const g = Math.round(Math.min(1, Math.max(0, v)) * 255);
      data[k] = g;
      data[k + 1] = g;
      data[k + 2] = g;
      data[k + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, s, s, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export class TerrainMesh {
  readonly root = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private readonly grain: THREE.DataTexture;
  private readonly timeUniform = { value: 0 };

  constructor() {
    this.root.name = 'terrain';
    this.grain = makeGrainTexture();
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0,
    });
    const grain = this.grain;
    const time = this.timeUniform;
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uGrain = { value: grain };
      shader.uniforms.uTime = time;
      shader.uniforms.uSea = { value: SEA_LEVEL };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vTerrainWorld;'
        )
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrainWorld;
          uniform sampler2D uGrain;
          uniform float uTime;
          uniform float uSea;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            vec2 wp = vTerrainWorld.xz;
            float macro = texture2D(uGrain, wp * 0.0042).r;
            float meso = texture2D(uGrain, wp * 0.031).r;
            float micro = texture2D(uGrain, wp * 0.21).r;
            diffuseColor.rgb *= 0.78 + 0.22 * macro;
            diffuseColor.rgb *= 0.86 + 0.18 * meso;
            diffuseColor.rgb *= 0.9 + 0.14 * micro;
            // Beach swash: foam lines running up the wet sand and retreating
            float hs = vTerrainWorld.y - uSea;
            if (hs > -0.25 && hs < 0.7) {
              float wave = sin(hs * 9.0 - uTime * 1.6 + meso * 4.0);
              float reach = 0.32 + 0.24 * sin(uTime * 0.55 + wp.x * 0.01 + wp.y * 0.013);
              float band = smoothstep(0.82, 0.98, wave) * (1.0 - smoothstep(reach - 0.1, reach + 0.05, hs));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.97, 0.98), band * 0.8);
              diffuseColor.rgb *= mix(1.0, 0.82, 1.0 - smoothstep(-0.1, reach, hs));
            }
          }`
        );
    };

    for (let z0 = WORLD_MIN_Z; z0 < WORLD_MAX_Z; z0 += CHUNK) {
      for (let x0 = WORLD_MIN_X; x0 < WORLD_MAX_X; x0 += CHUNK) {
        const geo = buildChunk(x0, z0, CHUNK);
        if (!geo) continue;
        const mesh = new THREE.Mesh(geo, this.material);
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        mesh.name = `terrain-${x0}-${z0}`;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.layers.enable(11);
        this.root.add(mesh);
      }
    }
  }

  update(time: number) {
    this.timeUniform.value = time;
  }

  dispose() {
    for (const child of this.root.children) {
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    }
    this.material.dispose();
    this.grain.dispose();
    this.root.removeFromParent();
  }
}
