import * as THREE from 'three';

export type TimePhase =
  | 'dawn'
  | 'morning'
  | 'noon'
  | 'sunset'
  | 'dusk'
  | 'night';

export interface DayNightOceanTarget {
  setTimeLighting?: (
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    horizonColor: THREE.Color,
    shallowColor: THREE.Color,
    deepColor: THREE.Color
  ) => void;
  setLighting?: (sun: THREE.DirectionalLight, golden: boolean) => void;
}

export interface DayNightTargets {
  scene: THREE.Scene;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  ambientLight?: THREE.AmbientLight;
  skyMaterial?: THREE.ShaderMaterial | THREE.MeshBasicMaterial;
  ocean?: DayNightOceanTarget | null;
  neonMaterials?: THREE.MeshStandardMaterial[];
  streetLights?: THREE.MeshStandardMaterial[];
  onNightFactor?: (night: number) => void;
  /** World point the sun orbits/aims at (usually the player) */
  focus?: THREE.Vector3;
}

export interface DayNightState {
  timeOfDay: number;
  formattedTime: string;
  phase: TimePhase;
  nightFactor: number;
  sunsetFactor: number;
  /** Grade-pass exposure for this time of day */
  exposure: number;
}

interface LightingKeyframe {
  hour: number;
  zenith: THREE.Color;
  midSky: THREE.Color;
  horizon: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  ambientIntensity: number;
  /** scene.environmentIntensity (RoomEnvironment IBL) */
  envIntensity: number;
  /** Linear exposure applied by the grade pass */
  exposure: number;
  fogColor: THREE.Color;
  fogNear: number;
  fogFar: number;
  shallowWater: THREE.Color;
  deepWater: THREE.Color;
  nightFactor: number;
  sunsetFactor: number;
}

// Vice City–style grading targets. Fill light (hemi/ambient/IBL) is kept
// deliberately low so the sun reads as the key light and shadows stay deep;
// overall brightness is restored in the grade pass via `exposure`.
type KeyframeSpec = Omit<
  LightingKeyframe,
  | 'zenith'
  | 'midSky'
  | 'horizon'
  | 'sunColor'
  | 'hemiSky'
  | 'hemiGround'
  | 'fogColor'
  | 'shallowWater'
  | 'deepWater'
> & {
  zenith: string;
  midSky: string;
  horizon: string;
  sunColor: string;
  hemiSky: string;
  hemiGround: string;
  fogColor: string;
  shallowWater: string;
  deepWater: string;
};

function keyframe(k: KeyframeSpec): LightingKeyframe {
  return {
    ...k,
    zenith: new THREE.Color(k.zenith),
    midSky: new THREE.Color(k.midSky),
    horizon: new THREE.Color(k.horizon),
    sunColor: new THREE.Color(k.sunColor),
    hemiSky: new THREE.Color(k.hemiSky),
    hemiGround: new THREE.Color(k.hemiGround),
    fogColor: new THREE.Color(k.fogColor),
    shallowWater: new THREE.Color(k.shallowWater),
    deepWater: new THREE.Color(k.deepWater),
  };
}

const NIGHT_KEYFRAME: Omit<KeyframeSpec, 'hour'> = {
  zenith: '#04071a',
  midSky: '#0c1131',
  horizon: '#2a1645',
  sunColor: '#7f95e8',
  sunIntensity: 0.32,
  hemiSky: '#2f3a78',
  hemiGround: '#100c1c',
  hemiIntensity: 0.34,
  ambientIntensity: 0.03,
  envIntensity: 0.03,
  exposure: 1.82,
  fogColor: '#17132e',
  fogNear: 104,
  fogFar: 621,
  shallowWater: '#12445c',
  deepWater: '#051526',
  nightFactor: 1.0,
  sunsetFactor: 0.0,
};

const KEYFRAMES: LightingKeyframe[] = [
  keyframe({ hour: 0.0, ...NIGHT_KEYFRAME }),
  keyframe({
    hour: 5.5,
    zenith: '#141c44',
    midSky: '#3c2d5e',
    horizon: '#c0607a',
    sunColor: '#ff9d78',
    sunIntensity: 0.9,
    hemiSky: '#6a588a',
    hemiGround: '#2c2436',
    hemiIntensity: 0.38,
    ambientIntensity: 0.03,
    envIntensity: 0.05,
    exposure: 1.63,
    fogColor: '#7a4a66',
    fogNear: 117,
    fogFar: 667,
    shallowWater: '#2c6a7a',
    deepWater: '#0a2438',
    nightFactor: 0.65,
    sunsetFactor: 0.55,
  }),
  keyframe({
    hour: 6.75,
    zenith: '#2a5aa0',
    midSky: '#7f8fc4',
    horizon: '#ffa078',
    sunColor: '#ffc08a',
    sunIntensity: 2.3,
    hemiSky: '#9fb8de',
    hemiGround: '#6a5244',
    hemiIntensity: 0.42,
    ambientIntensity: 0.02,
    envIntensity: 0.08,
    exposure: 1.4,
    fogColor: '#e8b096',
    fogNear: 143,
    fogFar: 782,
    shallowWater: '#42b8b3',
    deepWater: '#0c3b52',
    nightFactor: 0.15,
    sunsetFactor: 0.7,
  }),
  keyframe({
    hour: 10.5,
    zenith: '#0c58b4',
    midSky: '#3a8fd6',
    horizon: '#b8d8e4',
    sunColor: '#fff0d6',
    sunIntensity: 3.2,
    hemiSky: '#8cc4f0',
    hemiGround: '#7a6650',
    hemiIntensity: 0.72,
    ambientIntensity: 0.0,
    envIntensity: 0.16,
    exposure: 1.35,
    fogColor: '#b4d2de',
    fogNear: 182,
    fogFar: 989,
    shallowWater: '#26d6c9',
    deepWater: '#074359',
    nightFactor: 0.0,
    sunsetFactor: 0.0,
  }),
  keyframe({
    hour: 14.0,
    zenith: '#0a55b0',
    midSky: '#388dd6',
    horizon: '#c0dce8',
    sunColor: '#fff2dc',
    sunIntensity: 3.3,
    hemiSky: '#90c8f2',
    hemiGround: '#7d6852',
    hemiIntensity: 0.72,
    ambientIntensity: 0.0,
    envIntensity: 0.16,
    exposure: 1.35,
    fogColor: '#bad6e0',
    fogNear: 195,
    fogFar: 1012,
    shallowWater: '#22dccd',
    deepWater: '#064057',
    nightFactor: 0.0,
    sunsetFactor: 0.0,
  }),
  keyframe({
    hour: 17.5,
    zenith: '#2e5a9e',
    midSky: '#b0788a',
    horizon: '#ff9a5c',
    sunColor: '#ffaa60',
    sunIntensity: 2.7,
    hemiSky: '#e8a294',
    hemiGround: '#5e4038',
    hemiIntensity: 0.55,
    ambientIntensity: 0.02,
    envIntensity: 0.11,
    exposure: 1.38,
    fogColor: '#e09a74',
    fogNear: 130,
    fogFar: 805,
    shallowWater: '#4eb5ab',
    deepWater: '#0f384a',
    nightFactor: 0.18,
    sunsetFactor: 0.85,
  }),
  keyframe({
    hour: 18.5,
    zenith: '#221e55',
    midSky: '#85306f',
    horizon: '#ff5a78',
    sunColor: '#ff6a4e',
    sunIntensity: 1.6,
    hemiSky: '#c46890',
    hemiGround: '#34203a',
    hemiIntensity: 0.4,
    ambientIntensity: 0.03,
    envIntensity: 0.06,
    exposure: 1.49,
    fogColor: '#9c4670',
    fogNear: 117,
    fogFar: 713,
    shallowWater: '#3f7b8c',
    deepWater: '#0d223b',
    nightFactor: 0.58,
    sunsetFactor: 1.0,
  }),
  keyframe({
    hour: 20.0,
    zenith: '#0b1032',
    midSky: '#2a1a4d',
    horizon: '#5a2658',
    sunColor: '#8f82f0',
    sunIntensity: 0.42,
    hemiSky: '#3c3470',
    hemiGround: '#16102a',
    hemiIntensity: 0.35,
    ambientIntensity: 0.03,
    envIntensity: 0.04,
    exposure: 1.72,
    fogColor: '#221636',
    fogNear: 104,
    fogFar: 644,
    shallowWater: '#184c66',
    deepWater: '#06172b',
    nightFactor: 0.92,
    sunsetFactor: 0.25,
  }),
  keyframe({ hour: 24.0, ...NIGHT_KEYFRAME }),
];

const SKY_VERTEX_SHADER = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT_SHADER = `
  uniform vec3 uZenithColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uNightFactor;
  varying vec3 vWorldDir;

  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  void main() {
    vec3 d = normalize(vWorldDir);
    float h = clamp(d.y, 0.0, 1.0);

    vec3 low = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
    vec3 col = mix(low, uZenithColor, smoothstep(0.22, 0.85, h));

    // Sun halo & soft solar disc
    float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
    float halo = pow(sunDot, 12.0) * 0.28 * (1.0 - 0.65 * uNightFactor);
    float disc = smoothstep(0.9965, 0.9992, sunDot) * (1.0 - 0.5 * uNightFactor);
    col += uSunColor * (halo + disc * 1.1);

    // Subtle stars at night above horizon
    if (uNightFactor > 0.25 && h > 0.08) {
      vec3 cell = floor(d * 190.0);
      float star = smoothstep(0.994, 0.999, hash3(cell));
      col += vec3(0.85, 0.92, 1.0) * star * uNightFactor * smoothstep(0.08, 0.35, h) * 0.85;
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const PRESET_HOURS = [10.5, 18.25, 22.5, 6.5] as const;

export class DayNightCycle {
  private timeOfDay: number;
  private hoursPerSecond: number;
  private skyDome: THREE.Mesh<
    THREE.SphereGeometry,
    THREE.ShaderMaterial
  > | null = null;

  private readonly tmpZenith = new THREE.Color();
  private readonly tmpMid = new THREE.Color();
  private readonly tmpHorizon = new THREE.Color();
  private readonly tmpSunColor = new THREE.Color();
  private readonly tmpHemiSky = new THREE.Color();
  private readonly tmpHemiGround = new THREE.Color();
  private readonly tmpFog = new THREE.Color();
  private readonly tmpShallow = new THREE.Color();
  private readonly tmpDeep = new THREE.Color();
  private readonly tmpSunDir = new THREE.Vector3();

  private lastState: DayNightState;

  constructor(opts?: { startHour?: number; hoursPerSecond?: number }) {
    this.timeOfDay = this.wrapHour(opts?.startHour ?? 10.5);
    // Default: 1 full 24h Miami day in ~8 real minutes (0.05 hr/sec)
    this.hoursPerSecond = opts?.hoursPerSecond ?? 0.05;
    this.lastState = this.computeState(this.timeOfDay);
  }

  private wrapHour(hour: number): number {
    return ((hour % 24) + 24) % 24;
  }

  private getPhase(hour: number): TimePhase {
    if (hour >= 5.2 && hour < 7.5) return 'dawn';
    if (hour >= 7.5 && hour < 11.5) return 'morning';
    if (hour >= 11.5 && hour < 16.75) return 'noon';
    if (hour >= 16.75 && hour < 19.1) return 'sunset';
    if (hour >= 19.1 && hour < 20.5) return 'dusk';
    return 'night';
  }

  private formatClock(hour: number): string {
    const h = Math.floor(hour) % 24;
    const m = Math.floor((hour - Math.floor(hour)) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  private sampleKeyframes(hour: number) {
    let a = KEYFRAMES[0];
    let b = KEYFRAMES[KEYFRAMES.length - 1];
    for (let i = 0; i < KEYFRAMES.length - 1; i++) {
      if (hour >= KEYFRAMES[i].hour && hour <= KEYFRAMES[i + 1].hour) {
        a = KEYFRAMES[i];
        b = KEYFRAMES[i + 1];
        break;
      }
    }
    const span = Math.max(0.0001, b.hour - a.hour);
    const t = THREE.MathUtils.smoothstep((hour - a.hour) / span, 0, 1);
    return { a, b, t };
  }

  private computeState(hour: number): DayNightState {
    const { a, b, t } = this.sampleKeyframes(hour);
    return {
      timeOfDay: hour,
      formattedTime: this.formatClock(hour),
      phase: this.getPhase(hour),
      nightFactor: THREE.MathUtils.lerp(a.nightFactor, b.nightFactor, t),
      sunsetFactor: THREE.MathUtils.lerp(a.sunsetFactor, b.sunsetFactor, t),
      exposure: THREE.MathUtils.lerp(a.exposure, b.exposure, t),
    };
  }

  createSkyDome(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
    if (this.skyDome) return this.skyDome;
    const geo = new THREE.SphereGeometry(620, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: {
        uZenithColor: { value: new THREE.Color('#2284d6') },
        uMidColor: { value: new THREE.Color('#5fb8eb') },
        uHorizonColor: { value: new THREE.Color('#b6eaf7') },
        uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
        uSunColor: { value: new THREE.Color('#fff5e2') },
        uNightFactor: { value: 0 },
      },
    });
    this.skyDome = new THREE.Mesh(geo, mat);
    this.skyDome.name = 'miami-sky-dome';
    this.skyDome.renderOrder = -10;
    return this.skyDome;
  }

  setSpeed(hoursPerSecond: number): void {
    this.hoursPerSecond = Math.max(0, hoursPerSecond);
  }

  setTimeOfDay(hour: number, targets?: DayNightTargets): DayNightState {
    this.timeOfDay = this.wrapHour(hour);
    if (targets) {
      return this.apply(targets);
    }
    this.lastState = this.computeState(this.timeOfDay);
    return this.lastState;
  }

  cyclePreset(targets?: DayNightTargets): DayNightState {
    // Jump to the next signature Miami time preset (Morning -> Sunset -> Neon Night -> Dawn)
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < PRESET_HOURS.length; i++) {
      const diff = Math.abs(this.timeOfDay - PRESET_HOURS[i]);
      const d = Math.min(diff, 24 - diff);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const nextHour = PRESET_HOURS[(bestIdx + 1) % PRESET_HOURS.length];
    return this.setTimeOfDay(nextHour, targets);
  }

  getState(): DayNightState {
    return this.lastState;
  }

  update(dt: number, targets: DayNightTargets): DayNightState {
    this.timeOfDay = this.wrapHour(this.timeOfDay + dt * this.hoursPerSecond);
    return this.apply(targets);
  }

  private apply(targets: DayNightTargets): DayNightState {
    const hour = this.timeOfDay;
    const { a, b, t } = this.sampleKeyframes(hour);

    const nightFactor = THREE.MathUtils.lerp(a.nightFactor, b.nightFactor, t);
    const sunsetFactor = THREE.MathUtils.lerp(
      a.sunsetFactor,
      b.sunsetFactor,
      t
    );

    this.tmpZenith.lerpColors(a.zenith, b.zenith, t);
    this.tmpMid.lerpColors(a.midSky, b.midSky, t);
    this.tmpHorizon.lerpColors(a.horizon, b.horizon, t);
    this.tmpSunColor.lerpColors(a.sunColor, b.sunColor, t);
    this.tmpHemiSky.lerpColors(a.hemiSky, b.hemiSky, t);
    this.tmpHemiGround.lerpColors(a.hemiGround, b.hemiGround, t);
    this.tmpFog.lerpColors(a.fogColor, b.fogColor, t);
    this.tmpShallow.lerpColors(a.shallowWater, b.shallowWater, t);
    this.tmpDeep.lerpColors(a.deepWater, b.deepWater, t);

    // Solar / lunar orbital arc over the Miami coast
    // 6:00 rises in east (+X), 12:30 high overhead, 19:00 sets in west (-X)
    const isNightArc = hour < 5.75 || hour > 19.25;
    const solarAngle = ((hour - 6.0) / 13.0) * Math.PI; // 0 at sunrise, PI at sunset
    const orbitRadius = 115;

    if (!isNightArc) {
      // Low-slung Miami sun: peaks around 45° so shadows stay long and the
      // key light rakes across facades instead of flattening them from above.
      const elev = 0.14 + 0.42 * Math.max(0, Math.sin(solarAngle));
      const azim = Math.cos(solarAngle);
      this.tmpSunDir.set(azim * 0.85, elev, 0.55).normalize();
    } else {
      // Gentle moonlight angle from SE so night shadows stay readable & cinematic
      const nightProgress =
        hour >= 19.25 ? (hour - 19.25) / 10.5 : (hour + 4.75) / 10.5;
      const moonAngle = nightProgress * Math.PI;
      this.tmpSunDir
        .set(
          Math.cos(moonAngle) * 0.6,
          Math.max(0.35, Math.sin(moonAngle) * 0.8),
          0.45
        )
        .normalize();
    }

    // Orbit around the focus point (player) so the light direction stays
    // constant while walking; fall back to the island midpoint.
    const fx = targets.focus?.x ?? -50;
    const fz = targets.focus?.z ?? -45;
    targets.sunLight.position.set(
      fx + this.tmpSunDir.x * orbitRadius,
      this.tmpSunDir.y * orbitRadius,
      fz + this.tmpSunDir.z * orbitRadius
    );
    targets.sunLight.target.position.set(fx, 0, fz);
    targets.sunLight.target.updateMatrixWorld();
    targets.scene.environmentIntensity = THREE.MathUtils.lerp(
      a.envIntensity,
      b.envIntensity,
      t
    );
    targets.sunLight.color.copy(this.tmpSunColor);
    targets.sunLight.intensity = THREE.MathUtils.lerp(
      a.sunIntensity,
      b.sunIntensity,
      t
    );

    targets.hemiLight.color.copy(this.tmpHemiSky);
    targets.hemiLight.groundColor.copy(this.tmpHemiGround);
    targets.hemiLight.intensity = THREE.MathUtils.lerp(
      a.hemiIntensity,
      b.hemiIntensity,
      t
    );

    if (targets.ambientLight) {
      targets.ambientLight.intensity = THREE.MathUtils.lerp(
        a.ambientIntensity,
        b.ambientIntensity,
        t
      );
    }

    // Scene background & coastal atmospheric fog
    if (targets.scene.background instanceof THREE.Color) {
      targets.scene.background.copy(this.tmpHorizon);
    } else {
      targets.scene.background = this.tmpHorizon.clone();
    }
    if (targets.scene.fog instanceof THREE.Fog) {
      targets.scene.fog.color.copy(this.tmpFog);
      targets.scene.fog.near = THREE.MathUtils.lerp(a.fogNear, b.fogNear, t);
      targets.scene.fog.far = THREE.MathUtils.lerp(a.fogFar, b.fogFar, t);
    } else if (targets.scene.fog instanceof THREE.FogExp2) {
      targets.scene.fog.color.copy(this.tmpFog);
    }

    // Sky dome shader uniforms
    const skyMat = targets.skyMaterial ?? this.skyDome?.material;
    if (
      skyMat instanceof THREE.ShaderMaterial &&
      skyMat.uniforms.uZenithColor
    ) {
      skyMat.uniforms.uZenithColor.value.copy(this.tmpZenith);
      skyMat.uniforms.uMidColor.value.copy(this.tmpMid);
      skyMat.uniforms.uHorizonColor.value.copy(this.tmpHorizon);
      skyMat.uniforms.uSunDir.value.copy(this.tmpSunDir);
      skyMat.uniforms.uSunColor.value.copy(this.tmpSunColor);
      skyMat.uniforms.uNightFactor.value = nightFactor;
    } else if (skyMat instanceof THREE.MeshBasicMaterial) {
      skyMat.color.copy(this.tmpHorizon);
    }

    // Ocean lighting sync
    if (targets.ocean) {
      if (targets.ocean.setTimeLighting) {
        targets.ocean.setTimeLighting(
          this.tmpSunDir,
          this.tmpSunColor,
          this.tmpHorizon,
          this.tmpShallow,
          this.tmpDeep
        );
      } else if (targets.ocean.setLighting) {
        targets.ocean.setLighting(targets.sunLight, sunsetFactor > 0.45);
      }
    }

    // Neon trims & streetlamps glow vibrantly at sunset/dusk/night!
    const neonBoost = Math.max(nightFactor, sunsetFactor * 0.72);
    if (targets.neonMaterials) {
      for (let i = 0; i < targets.neonMaterials.length; i++) {
        const mat = targets.neonMaterials[i];
        // Window emissive maps vs pure neon trims
        const isWindowMap = Boolean(mat.emissiveMap);
        mat.emissiveIntensity = isWindowMap
          ? 0.04 + neonBoost * 1.35
          : 0.28 + neonBoost * 2.45;
      }
    }
    if (targets.streetLights) {
      for (const lamp of targets.streetLights) {
        lamp.emissiveIntensity = 0.12 + neonBoost * 2.65;
      }
    }
    if (targets.onNightFactor) {
      targets.onNightFactor(neonBoost);
    }

    this.lastState = {
      timeOfDay: hour,
      formattedTime: this.formatClock(hour),
      phase: this.getPhase(hour),
      nightFactor,
      sunsetFactor,
      exposure: THREE.MathUtils.lerp(a.exposure, b.exposure, t),
    };
    return this.lastState;
  }

  dispose(): void {
    if (this.skyDome) {
      this.skyDome.removeFromParent();
      this.skyDome.geometry.dispose();
      this.skyDome.material.dispose();
      this.skyDome = null;
    }
  }
}
