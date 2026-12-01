import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { QualityTier } from './types';
import normalUrl from './water-normal.webp?url';
import {
  coastSdf,
  groundHeight,
  heightFieldInfo,
  isDryLand,
  SEA_LEVEL,
  surfaceHeight,
} from './world-layout';

export { SEA_LEVEL };

/** Signed distance to the coastline in world units (negative on land). */
export function shoreDistance(x: number, z: number): number {
  return coastSdf(x, z);
}

/** Ground / sea-floor height (legacy name kept for callers). */
export function seabedHeight(x: number, z: number): number {
  return surfaceHeight(x, z);
}

/** Walkable / drivable land (includes the bridge deck). */
export function isDryGround(x: number, z: number): boolean {
  return isDryLand(x, z);
}

// (wave vector x, z, angular speed, amplitude). Positive time advances inland.
const SWELL = new THREE.Vector4(0.49, 1.04, 1.24, 0.14);
const CROSS_SWELL = new THREE.Vector4(-1.21, 0.86, 1.53, 0.061);
const SEGMENTS: Record<QualityTier, number> = {
  lite: 96,
  balanced: 160,
  ultra: 224,
};
/** Half-extent of the near (linear) part of the camera-following grid. */
const NEAR_HALF = 96;

function waterGeometry(quality: QualityTier): {
  geometry: THREE.PlaneGeometry;
  step: number;
} {
  const segments = SEGMENTS[quality];
  const geometry = new THREE.PlaneGeometry(2, 2, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position;
  // Dense, uniform core around the camera; quadratic stretch to the horizon.
  const expand = (v: number) =>
    v * NEAR_HALF +
    Math.sign(v) * 3200 * Math.max(0, (Math.abs(v) - 0.6) / 0.4) ** 2.4;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, expand(pos.getX(i)), 0, expand(pos.getZ(i)));
  }
  return { geometry, step: (2 * NEAR_HALF) / segments };
}

function heightTexture(): {
  tex: THREE.DataTexture;
  origin: THREE.Vector2;
  size: THREE.Vector2;
} {
  const hf = heightFieldInfo();
  const half = new Uint16Array(hf.data.length);
  for (let i = 0; i < hf.data.length; i++) {
    half[i] = THREE.DataUtils.toHalfFloat(hf.data[i]);
  }
  const tex = new THREE.DataTexture(
    half,
    hf.width,
    hf.height,
    THREE.RedFormat,
    THREE.HalfFloatType
  );
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return {
    tex,
    origin: new THREE.Vector2(hf.minX, hf.minZ),
    size: new THREE.Vector2(
      (hf.width - 1) * hf.cell,
      (hf.height - 1) * hf.cell
    ),
  };
}

const groundChunk = /* glsl */ `
  uniform sampler2D uGround;
  uniform vec2 uGroundOrigin, uGroundSize;
  float groundAt(vec2 p) {
    vec2 uv = (p - uGroundOrigin) / uGroundSize;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -46.0;
    // texel-centre correction for the (w-1)-cell grid
    vec2 texSize = vec2(textureSize(uGround, 0));
    uv = (uv * (texSize - 1.0) + 0.5) / texSize;
    return texture2D(uGround, uv).r;
  }
`;

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform vec4 swell, crossSwell;
  uniform vec2 uOffset;
  ${groundChunk}
  varying vec3 world;
  varying vec2 slope;
  varying float vGround;
  vec3 wave(vec2 p, vec4 w) {
    vec2 bend = vec2(-w.y, w.x) * 0.32;
    float across = dot(p, bend);
    float phase = dot(p, w.xy) + uTime * w.z + 0.82 * sin(across);
    return vec3(sin(phase), cos(phase) * (w.xy + 0.82 * cos(across) * bend)) * w.w;
  }
  void main() {
    vec2 p = position.xz + uOffset;
    float g = groundAt(p);
    float depth = (${SEA_LEVEL.toFixed(2)}) - g;
    vec3 motion = wave(p, swell);
    #if WATER_DETAIL > 0
      motion += wave(p, crossSwell);
    #endif
    // Bigger swell offshore, calm in the swash zone, fade where the grid is sparse
    motion *= mix(0.55, 1.9, smoothstep(2.0, 26.0, depth));
    motion *= smoothstep(-0.2, 0.9, depth);
    motion *= 1.0 - smoothstep(0.62, 0.95, max(abs(position.x), abs(position.z)) / ${(NEAR_HALF * 1.6).toFixed(1)});
    world = vec3(p.x, ${SEA_LEVEL.toFixed(2)} + motion.x, p.y);
    slope = motion.yz;
    vGround = g;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform vec3 deepColor, shallowColor, horizonColor, sunColor, sunDirection;
  uniform sampler2D ripples;
  uniform float textureReady;
  ${groundChunk}
  varying vec3 world;
  varying vec2 slope;
  varying float vGround;
  uniform sampler2D uReflectTex, uRefractTex;
  uniform mat4 reflectMatrix, refractMatrix;
  const float IOR = 1.333;
  float fresnelDielectric(float c, float eta) {
    c = clamp(c,0.0,1.0);
    float st2 = (1.0-c*c)/(eta*eta);
    if(st2 >= 1.0) return 1.0;
    float ct = sqrt(1.0-st2);
    vec2 r = vec2(c-eta*ct,eta*c-ct) / max(vec2(c+eta*ct,eta*c+ct),vec2(0.00001));
    return dot(r,r)*0.5;
  }
  float ggx(float nh,float nv,float nl,float vh,float roughness) {
    float a2 = pow(roughness,4.0);
    float d = max((1.0-nh*nh)+nh*nh*a2, 0.0000001);
    float vis = 0.5/max(nl*sqrt(nv*nv*(1.0-a2)+a2)+nv*sqrt(nl*nl*(1.0-a2)+a2),0.00001);
    return a2/(3.14159*d*d)*vis*fresnelDielectric(vh,IOR)*nl;
  }
  float hash(vec2 p) {
    vec3 q = fract(p.xyx*0.1031);
    q += dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float noise2(vec2 p) {
    vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);
  }
  float fbm(vec2 p) { return 0.67*noise2(p)+0.33*noise2(p*2.03+13.1); }
  void main() {
    vec3 viewDir = normalize(cameraPosition - world);
    float range = distance(cameraPosition, world);
    float ground = groundAt(world.xz);
    float depth = max(0.0, world.y - ground);
    vec2 tilt = -slope;
    float offshore = smoothstep(3.0, 14.0, depth);
    float longSwell = dot(world.xz, vec2(0.16, 0.29)) + 0.54 * uTime
                    + 1.2 * sin(dot(world.xz, vec2(0.08, -0.05)));
    float resolved = (1.0-smoothstep(0.35,2.8,fwidth(longSwell))) * (1.0-smoothstep(65.0,360.0,range));
    tilt -= offshore * resolved * vec2(0.021,0.043) * cos(longSwell) * (0.35+0.65*fbm(world.xz*0.05));
    #if WATER_DETAIL > 0
      vec2 uv = world.xz * 0.19 + vec2(0.018, 0.036) * uTime;
      vec2 ripple = texture2D(ripples, uv).rg * 2.0 - 1.0;
      #if WATER_DETAIL == 2
        vec2 uv2 = vec2(-world.z, world.x) * 0.33 + vec2(0.011, -0.025) * uTime;
        ripple += 0.48 * (texture2D(ripples, uv2).rg * 2.0 - 1.0);
      #endif
      tilt += ripple * 0.24 * textureReady * (1.0 - 0.80 * smoothstep(32.0, 110.0, range));
    #endif
    vec3 n = normalize(vec3(tilt.x, 1.0, tilt.y));
    vec3 V=viewDir, L=normalize(sunDirection), H=normalize(V+L);
    vec3 sigA=vec3(0.58,0.14,0.09), sigS=vec3(0.014,0.036,0.042);
    float nv=clamp(dot(n,V),0.0001,1.0);
    vec3 Tv=refract(-V,n,1.0/IOR);
    float pathLen=clamp(depth/max(-Tv.y,0.16),0.0,45.0);
    vec3 Tview=exp(-(sigA+sigS)*pathLen);
    vec4 bedClip=refractMatrix*vec4(world+Tv*pathLen,1.0);
    vec2 bedUv=bedClip.xy/max(bedClip.w,0.001)*0.5+0.5;
    vec3 bed=texture2D(uRefractTex,clamp(bedUv,0.002,0.998)).rgb;
    float softLight=1.0+0.06*(fbm(world.xz*1.2+uTime*0.09)-0.5)*exp(-depth);
    vec3 shallowMix=mix(shallowColor, deepColor, smoothstep(0.4, 9.0, depth));
    vec3 scatter=shallowMix*(1.0-Tview);
    vec3 transmission=bed*Tview*softLight+scatter;
    vec4 mirror=reflectMatrix*vec4(world,1.0);
    vec2 mirrorUV=mirror.xy/max(mirror.w,0.001)+n.xz*0.024;
    vec3 reflection=texture2D(uReflectTex,clamp(mirrorUV,0.002,0.998)).rgb;
    float farWave=smoothstep(16.0,180.0,range);
    float mss=0.003+0.00512*2.0;
    float footprint=max(length(dFdx(world.xz)),length(dFdy(world.xz)));
    float unresolved=mss*smoothstep(0.12,2.5,footprint);
    float variance=min(0.008,unresolved+0.25*(dot(dFdx(n),dFdx(n))+dot(dFdy(n),dFdy(n))));
    float narrow=sqrt(pow(mix(0.026,0.082,farWave),2.0)+variance);
    float broad=mix(0.14,0.22,farWave);
    float nh=max(dot(n,H),0.0), nl=max(dot(n,L),0.0), vh=max(dot(V,H),0.0);
    float glint=0.70*ggx(nh,nv,nl,vh,narrow)+0.30*ggx(nh,nv,nl,vh,broad);
    vec3 water=mix(transmission,reflection,clamp(fresnelDielectric(nv,IOR),0.02,0.88));
    water+=sunColor*(0.92*glint/(1.0+glint));
    water+=vec3(0.006,0.072,0.052)*smoothstep(0.04,0.19,world.y-(${SEA_LEVEL}))*pow(max(dot(-V,L),0.0),3.0);
    // Breaking surf: foam lines rolling toward the beach
    if (depth < 3.2) {
      float rollIn = sin(depth * 3.4 + uTime * 1.9 + fbm(world.xz * 0.11) * 5.0);
      float crest = smoothstep(0.72, 0.97, rollIn) * smoothstep(3.2, 0.9, depth);
      float flecks = fbm(world.xz * 3.1 + vec2(0.17, -0.08) * uTime);
      float swash = smoothstep(0.55, 0.0, depth) * (0.5 + 0.5 * sin(uTime * 0.95 + 3.0 * fbm(world.xz * 0.52)));
      float foam = clamp(crest * (0.55 + 0.6 * flecks) + swash * smoothstep(0.45, 0.8, flecks), 0.0, 1.0);
      water = mix(water, vec3(0.93, 0.96, 0.97), foam * 0.85);
    }
    water=mix(bed,water,smoothstep(0.0,0.14,depth));
    vec3 haze=horizonColor+0.045*sunColor*pow(max(dot(-V,L),0.0),22.0);
    water=mix(water,haze,smoothstep(700.0,1500.0,range));
    if(!gl_FrontFacing) {
      float c=clamp(dot(-n,V),0.0,1.0);
      vec3 ray=refract(-V,-n,IOR);
      vec3 sky=mix(horizonColor,vec3(0.085,0.34,0.52),max(ray.y,0.0))
               +sunColor*pow(max(dot(ray,L),0.0),180.0);
      vec3 bottomRay=reflect(-V,-n);
      float bottomPath=min(45.0,depth/max(0.16,-bottomRay.y));
      vec2 bottomXZ=world.xz+bottomRay.xz*bottomPath;
      vec3 submerged=deepColor+vec3(0.06,0.14,0.10)*exp(-(sigA+sigS)*bottomPath)
                     *(0.55+0.45*fbm(bottomXZ*1.6+uTime*0.12));
      water=mix(sky,submerged,fresnelDielectric(c,1.0/IOR));
      water=mix(water,deepColor,smoothstep(1.8,30.0,range));
    }
    gl_FragColor = vec4(water, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class CoastalWater {
  private readonly mirror = new Reflector(new THREE.PlaneGeometry(1, 1), {
    textureWidth: 1,
    textureHeight: 1,
    multisample: 0,
    clipBias: 0.001,
  });
  private readonly refraction = new THREE.WebGLRenderTarget(1, 1);
  private readonly size = new THREE.Vector2();
  private readonly inversePlane = new THREE.Matrix4();
  private readonly ground = heightTexture();
  private frame = 0;
  private quality: QualityTier;
  private gridStep = 1;
  private texture: THREE.Texture | null = null;
  private disposed = false;
  private readonly material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader,
    fragmentShader,
    uniforms: {
      uReflectTex: { value: this.mirror.getRenderTarget().texture },
      uRefractTex: { value: this.refraction.texture },
      reflectMatrix: { value: new THREE.Matrix4() },
      refractMatrix: { value: new THREE.Matrix4() },
      uTime: { value: 0 },
      uOffset: { value: new THREE.Vector2() },
      uGround: { value: this.ground.tex },
      uGroundOrigin: { value: this.ground.origin },
      uGroundSize: { value: this.ground.size },
      swell: { value: SWELL },
      crossSwell: { value: CROSS_SWELL },
      sunDirection: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
      sunColor: { value: new THREE.Color('#fff5e0') },
      horizonColor: { value: new THREE.Color('#9be3f5') },
      shallowColor: { value: new THREE.Color('#28d5c8') },
      deepColor: { value: new THREE.Color('#07445a') },
      ripples: { value: null },
      textureReady: { value: 0 },
    },
  });
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(quality: QualityTier) {
    this.quality = quality;
    this.mirror.rotation.x = -Math.PI / 2;
    this.mirror.position.y = SEA_LEVEL;
    this.mirror.updateMatrixWorld();
    this.inversePlane.copy(this.mirror.matrixWorld).invert();
    const { geometry, step } = waterGeometry(quality);
    this.gridStep = step;
    this.mesh = new THREE.Mesh(geometry, this.material);
    // Vertices are offset in the shader, so CPU bounds are meaningless
    this.mesh.frustumCulled = false;
    this.mesh.name = 'ocean';
    this.configureDetail();
  }

  setQuality(quality: QualityTier) {
    if (quality === this.quality) return;
    this.quality = quality;
    this.mesh.geometry.dispose();
    const { geometry, step } = waterGeometry(quality);
    this.mesh.geometry = geometry;
    this.gridStep = step;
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

  /** Keep the dense part of the grid under the camera (snapped: no swimming). */
  follow(focus: THREE.Vector3) {
    const s = this.gridStep;
    this.material.uniforms.uOffset.value.set(
      Math.round(focus.x / s) * s,
      Math.round(focus.z / s) * s
    );
  }

  setLighting(sun: THREE.DirectionalLight, golden: boolean) {
    const u = this.material.uniforms;
    u.sunDirection.value.copy(sun.position).normalize();
    u.sunColor.value.copy(sun.color);
    u.horizonColor.value.set(golden ? '#f49d6e' : '#a8e6f6');
    u.shallowColor.value.set(golden ? '#55b0a6' : '#26d6c9');
    u.deepColor.value.set(golden ? '#0d3948' : '#074359');
  }

  setTimeLighting(
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    horizonColor: THREE.Color,
    shallowColor: THREE.Color,
    deepColor: THREE.Color
  ) {
    const u = this.material.uniforms;
    u.sunDirection.value.copy(sunDir).normalize();
    u.sunColor.value.copy(sunColor);
    u.horizonColor.value.copy(horizonColor);
    u.shallowColor.value.copy(shallowColor);
    u.deepColor.value.copy(deepColor);
  }

  capture(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ) {
    this.follow(camera.position);
    const interval =
      this.quality === 'lite' ? 3 : this.quality === 'balanced' ? 2 : 1;
    if (this.frame++ % interval) return;
    renderer.getDrawingBufferSize(this.size);
    const scale = Math.min(
      0.5,
      { lite: 256, balanced: 480, ultra: 896 }[this.quality] /
        Math.max(this.size.x, this.size.y)
    );
    const w = Math.max(1, Math.round(this.size.x * scale));
    const h = Math.max(1, Math.round(this.size.y * scale));
    this.refraction.setSize(w, h);
    this.mirror.getRenderTarget().setSize(w, h);
    const target = renderer.getRenderTarget();
    const mask = camera.layers.mask;
    const shadows = renderer.shadowMap.autoUpdate;
    this.mesh.visible = false;
    try {
      camera.updateMatrixWorld();
      renderer.shadowMap.autoUpdate = false;
      if (camera.position.y > SEA_LEVEL) {
        this.mirror.onBeforeRender(
          renderer,
          scene,
          camera,
          this.mirror.geometry,
          this.mirror.material as THREE.Material,
          null!
        );
        const mirrorMat = this.mirror.material as THREE.ShaderMaterial;
        this.material.uniforms.reflectMatrix.value
          .copy(mirrorMat.uniforms.textureMatrix.value)
          .multiply(this.inversePlane);
      }
      camera.layers.set(11);
      this.material.uniforms.refractMatrix.value.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse
      );
      renderer.setRenderTarget(this.refraction);
      renderer.render(scene, camera);
    } finally {
      camera.layers.mask = mask;
      renderer.shadowMap.autoUpdate = shadows;
      renderer.setRenderTarget(target);
      this.mesh.visible = true;
    }
  }

  update(time: number) {
    this.material.uniforms.uTime.value = time;
  }

  /** Is the point open water deep enough to float a hull? */
  isWater(x: number, z: number, minDepth = 0.6): boolean {
    return groundHeight(x, z) < SEA_LEVEL - minDepth;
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
    this.mirror.geometry.dispose();
    this.mirror.dispose();
    this.refraction.dispose();
    this.mesh.geometry.dispose();
    this.ground.tex.dispose();
    this.texture?.dispose();
    this.material.dispose();
  }
}
