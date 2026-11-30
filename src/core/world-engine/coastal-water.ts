import * as THREE from 'three';
import type { QualityTier } from './types';
import normalUrl from './water-normal.webp?url';

const SEA_LEVEL = -0.32;
const LAND_SIZE = 34;
const LAND_CENTER = -2.5;

// Signed distance in world units. Negative values are on the island.
function shoreDistance(x: number, z: number) {
  const qx =
    Math.abs(x + 1.4 + 0.65 * Math.sin(0.44 * z) + 0.34 * Math.cos(0.72 * z)) -
    8.8;
  const qz =
    Math.abs(z + 1.6 + 0.73 * Math.cos(0.49 * x) - 0.37 * Math.sin(0.83 * x)) -
    8.8;
  return (
    Math.hypot(Math.max(0, qx), Math.max(0, qz)) +
    Math.min(Math.max(qx, qz), 0) -
    4.1
  );
}

export function isDryGround(x: number, z: number) {
  return shoreDistance(x, z) < -0.8;
}

export function buildCoastalLand(ctx: CanvasRenderingContext2D) {
  // Bake the dry beach and the darker tidal strip into the existing city map.
  const mask = document.createElement('canvas');
  mask.width = mask.height = 384;
  const paint = mask.getContext('2d')!;
  const pixels = paint.createImageData(mask.width, mask.height);
  for (let j = 0; j < mask.height; j++) {
    for (let i = 0; i < mask.width; i++) {
      const x = LAND_CENTER + ((i + 0.5) / mask.width - 0.5) * LAND_SIZE;
      const z = LAND_CENTER + ((j + 0.5) / mask.height - 0.5) * LAND_SIZE;
      const d = shoreDistance(x, z);
      const beach = THREE.MathUtils.smoothstep(
        Math.max(x - 6.6, z - 5.5),
        0,
        0.65
      );
      const wet = THREE.MathUtils.smoothstep(d, -0.85, 0.28);
      const grain = 3 * Math.sin(i * 17.3 + j * 73.9);
      const index = (j * mask.width + i) * 4;
      pixels.data[index] = 224 - 53 * wet + grain;
      pixels.data[index + 1] = 205 - 49 * wet + grain;
      pixels.data[index + 2] = 169 - 39 * wet + grain;
      pixels.data[index + 3] =
        255 * Math.max(beach, THREE.MathUtils.smoothstep(d, -1.8, -1.2));
    }
  }
  paint.putImageData(pixels, 0, 0);
  ctx.drawImage(mask, 0, 0, ctx.canvas.width, ctx.canvas.height);

  const geometry = new THREE.PlaneGeometry(LAND_SIZE, LAND_SIZE, 84, 84);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(LAND_CENTER, 0, LAND_CENTER);
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const d = shoreDistance(pos.getX(i), pos.getZ(i));
    pos.setY(i, THREE.MathUtils.clamp(SEA_LEVEL - d * 0.38, -1.6, 0));
  }
  geometry.computeVertexNormals();
  return geometry;
}

// (wave vector x, z, angular speed, amplitude). Positive time advances inland.
const SWELL = new THREE.Vector4(0.49, 1.04, 1.24, 0.14);
const CROSS_SWELL = new THREE.Vector4(-1.21, 0.86, 1.53, 0.061);
const SEGMENTS = { lite: 64, balanced: 104, ultra: 148 };

function waterGeometry(quality: QualityTier) {
  const segments = SEGMENTS[quality];
  const geometry = new THREE.PlaneGeometry(2, 2, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position;
  const shore = new Float32Array(pos.count);
  // Concentrate vertices in the navigable harbour, then stretch to the horizon.
  const expand = (v: number) =>
    v * 25 + Math.sign(v) * 115 * Math.max(0, (Math.abs(v) - 0.72) / 0.28) ** 2;
  for (let i = 0; i < pos.count; i++) {
    const x = expand(pos.getX(i));
    const z = expand(pos.getZ(i));
    pos.setXYZ(i, x, SEA_LEVEL, z);
    shore[i] = shoreDistance(x, z);
  }
  geometry.setAttribute('shore', new THREE.BufferAttribute(shore, 1));
  return geometry;
}

const vertexShader = `
  uniform float uTime;
  uniform vec4 swell, crossSwell;
  attribute float shore;
  varying vec3 world;
  varying vec2 slope;
  varying float coast;
  // Return height and analytic x/z slopes of the same bent wave front.
  vec3 wave(vec2 p, vec4 w) {
    vec2 bend = vec2(-w.y, w.x) * 0.32;
    float across = dot(p, bend);
    float phase = dot(p, w.xy) + uTime * w.z + 0.82 * sin(across);
    return vec3(sin(phase), cos(phase) * (w.xy + 0.82 * cos(across) * bend)) * w.w;
  }
  void main() {
    vec3 motion = wave(position.xz, swell);
    #if WATER_DETAIL > 0
      motion += wave(position.xz, crossSwell);
    #endif
    // Fade waves before the stretched outer grid can undersample them.
    motion *= 1.0 - smoothstep(17.0, 32.0, max(abs(position.x), abs(position.z)));
    world = position + vec3(0.0, motion.x, 0.0);
    slope = motion.yz;
    coast = shore;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const fragmentShader = `
  uniform float uTime;
  uniform vec3 deepColor, shallowColor, horizonColor, sunColor, sunDirection;
  uniform sampler2D ripples;
  uniform float textureReady;
  varying vec3 world;
  varying vec2 slope;
  varying float coast;
  void main() {
    vec3 viewDir = normalize(cameraPosition - world);
    float range = distance(cameraPosition, world);
    vec2 tilt = -slope;
    float offshore = smoothstep(16.0, 30.0, max(abs(world.x), abs(world.z)));
    float longSwell = dot(world.xz, vec2(0.16, 0.29)) + 0.54 * uTime
                    + 1.2 * sin(dot(world.xz, vec2(0.08, -0.05)));
    tilt -= offshore * vec2(0.021, 0.043) * cos(longSwell);
    #if WATER_DETAIL > 0
      vec2 uv = world.xz * 0.19 + vec2(0.018, 0.036) * uTime;
      vec2 ripple = texture2D(ripples, uv).rg * 2.0 - 1.0;
      #if WATER_DETAIL == 2
        vec2 uv2 = vec2(-world.z, world.x) * 0.33 + vec2(0.011, -0.025) * uTime;
        ripple += 0.48 * (texture2D(ripples, uv2).rg * 2.0 - 1.0);
      #endif
      tilt += ripple * 0.24 * textureReady * (1.0 - 0.80 * smoothstep(26.0, 82.0, range));
    #endif
    vec3 n = normalize(vec3(tilt.x, 1.0, tilt.y));
    float depth = smoothstep(-0.7, 8.5, coast);
    vec3 water = mix(shallowColor, deepColor, depth);
    water *= 0.92 + 0.62 * dot(n.xz, sunDirection.xz);
    float fresnel = 0.035 + 0.64 * pow(1.0 - max(dot(n, viewDir), 0.0), 4.0);
    water = mix(water, horizonColor, fresnel);
    float highlight = max(0.0, dot(n, normalize(viewDir + sunDirection)));
    water += sunColor * (0.055 * pow(highlight, 22.0) + 0.36 * pow(highlight, 115.0));

    // The sand falls by 0.38 units per unit offshore. Crest height moves the waterline.
    if (coast < 2.0) {
      float wetDistance = coast + (world.y - (${SEA_LEVEL})) / 0.38;
      float folds = sin(dot(world.xz, vec2(2.8, -1.7)) + 0.6 * uTime)
                  + 0.55 * sin(dot(world.xz, vec2(-3.9, 4.8)));
      float edge = 1.0 - smoothstep(0.035, 0.18, abs(wetDistance - 0.085 + 0.038 * folds));
      float breaker = 1.0 - smoothstep(0.04, 0.22, abs(wetDistance - 0.75 + 0.28 * sin(1.2 * uTime + coast + 0.34 * folds)));
      float foam = edge * (0.62 + 0.14 * folds) + breaker * smoothstep(0.1, 1.35, folds) * 0.48;
      water = mix(water, vec3(0.75, 0.91, 0.87), clamp(foam, 0.0, 0.90));
    }
    gl_FragColor = vec4(water, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class CoastalWater {
  private quality: QualityTier;
  private texture: THREE.Texture | null = null;
  private disposed = false;
  private readonly material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uTime: { value: 0 },
      swell: { value: SWELL },
      crossSwell: { value: CROSS_SWELL },
      sunDirection: { value: new THREE.Vector3() },
      sunColor: { value: new THREE.Color() },
      horizonColor: { value: new THREE.Color() },
      shallowColor: { value: new THREE.Color() },
      deepColor: { value: new THREE.Color() },
      ripples: { value: null },
      textureReady: { value: 0 },
    },
  });
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(quality: QualityTier) {
    this.quality = quality;
    this.mesh = new THREE.Mesh(waterGeometry(quality), this.material);
    this.configureDetail();
  }

  setQuality(quality: QualityTier) {
    if (quality === this.quality) return;
    this.quality = quality;
    this.mesh.geometry.dispose();
    this.mesh.geometry = waterGeometry(quality);
    this.configureDetail();
  }

  private configureDetail() {
    this.material.defines.WATER_DETAIL = { lite: 0, balanced: 1, ultra: 2 }[
      this.quality
    ];
    this.material.needsUpdate = true;
    if (this.quality === 'lite') {
      this.material.uniforms.ripples.value = null;
      this.material.uniforms.textureReady.value = 0;
      this.texture?.dispose();
      this.texture = null;
      return;
    }
    if (this.texture) return;
    this.texture = new THREE.TextureLoader().load(normalUrl, (tex) => {
      if (this.disposed || tex !== this.texture) return;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      this.material.uniforms.ripples.value = tex;
      this.material.uniforms.textureReady.value = 1;
    });
  }

  setLighting(sun: THREE.DirectionalLight, golden: boolean) {
    const u = this.material.uniforms;
    u.sunDirection.value.copy(sun.position).normalize();
    u.sunColor.value.copy(sun.color);
    u.horizonColor.value.set(golden ? '#ffbc93' : '#b5dfee');
    u.shallowColor.value.set(golden ? '#78ab9c' : '#62c6b7');
    u.deepColor.value.set(golden ? '#1c5366' : '#12677e');
  }

  update(time: number) {
    this.material.uniforms.uTime.value = time;
  }

  floatBoat(mesh: THREE.Object3D, time: number) {
    const { x, z } = mesh.position;
    let height = SEA_LEVEL;
    let dx = 0;
    let dz = 0;
    const count = this.quality === 'lite' ? 1 : 2;
    for (let i = 0; i < count; i++) {
      const w = i === 0 ? SWELL : CROSS_SWELL;
      const bend = 0.32 * (-w.y * x + w.x * z);
      const phase = x * w.x + z * w.y + time * w.z + 0.82 * Math.sin(bend);
      const gradient = w.w * Math.cos(phase);
      height += w.w * Math.sin(phase);
      dx += gradient * (w.x - 0.82 * 0.32 * w.y * Math.cos(bend));
      dz += gradient * (w.y + 0.82 * 0.32 * w.x * Math.cos(bend));
    }
    // YXZ keeps the mooring heading while pitching and rolling in boat space.
    const yaw = mesh.rotation.y;
    mesh.position.y = height - 0.055;
    mesh.rotation.set(
      -Math.atan(dx * Math.sin(yaw) + dz * Math.cos(yaw)),
      yaw,
      Math.atan(dx * Math.cos(yaw) - dz * Math.sin(yaw)),
      'YXZ'
    );
  }

  dispose() {
    this.disposed = true;
    this.mesh.geometry.dispose();
    this.texture?.dispose();
    this.material.dispose();
  }
}
