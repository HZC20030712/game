import * as THREE from 'three';

export type TimePhase = 'dawn' | 'morning' | 'noon' | 'sunset' | 'dusk' | 'night';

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
}

export interface DayNightState {
  timeOfDay: number;
  formattedTime: string;
  phase: TimePhase;
  nightFactor: number;
  sunsetFactor: number;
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
  fogColor: THREE.Color;
  fogNear: number;
  fogFar: number;
  shallowWater: THREE.Color;
  deepWater: THREE.Color;
  nightFactor: number;
  sunsetFactor: number;
}

const KEYFRAMES: LightingKeyframe[] = [
  {
    hour: 0.0,
    zenith: new THREE.Color('#060b1f'),
    midSky: new THREE.Color('#101738'),
    horizon: new THREE.Color('#231842'),
    sunColor: new THREE.Color('#8ea8ff'),
    sunIntensity: 0.42,
    hemiSky: new THREE.Color('#2e3866'),
    hemiGround: new THREE.Color('#141224'),
    hemiIntensity: 0.55,
    ambientIntensity: 0.32,
    fogColor: new THREE.Color('#161430'),
    fogNear: 95,
    fogFar: 320,
    shallowWater: new THREE.Color('#12445c'),
    deepWater: new THREE.Color('#051526'),
    nightFactor: 1.0,
    sunsetFactor: 0.0,
  },
  {
    hour: 5.5,
    zenith: new THREE.Color('#141c44'),
    midSky: new THREE.Color('#3c2d5e'),
    horizon: new THREE.Color('#9c4c6b'),
    sunColor: new THREE.Color('#ff9d78'),
    sunIntensity: 0.72,
    hemiSky: new THREE.Color('#6a588a'),
    hemiGround: new THREE.Color('#2c2436'),
    hemiIntensity: 0.65,
    ambientIntensity: 0.35,
    fogColor: new THREE.Color('#6c4260'),
    fogNear: 100,
    fogFar: 340,
    shallowWater: new THREE.Color('#2c6a7a'),
    deepWater: new THREE.Color('#0a2438'),
    nightFactor: 0.65,
    sunsetFactor: 0.55,
  },
  {
    hour: 6.75,
    zenith: new THREE.Color('#2f64a8'),
    midSky: new THREE.Color('#8699c9'),
    horizon: new THREE.Color('#ff997a'),
    sunColor: new THREE.Color('#ffc48f'),
    sunIntensity: 1.55,
    hemiSky: new THREE.Color('#a8c7eb'),
    hemiGround: new THREE.Color('#705a4d'),
    hemiIntensity: 0.9,
    ambientIntensity: 0.42,
    fogColor: new THREE.Color('#f0b69b'),
    fogNear: 120,
    fogFar: 420,
    shallowWater: new THREE.Color('#42b8b3'),
    deepWater: new THREE.Color('#0c3b52'),
    nightFactor: 0.15,
    sunsetFactor: 0.7,
  },
  {
    hour: 10.5,
    zenith: new THREE.Color('#2284d6'),
    midSky: new THREE.Color('#5fb8eb'),
    horizon: new THREE.Color('#b6eaf7'),
    sunColor: new THREE.Color('#fff5e2'),
    sunIntensity: 2.35,
    hemiSky: new THREE.Color('#a8e2ff'),
    hemiGround: new THREE.Color('#8c7b65'),
    hemiIntensity: 1.15,
    ambientIntensity: 0.5,
    fogColor: new THREE.Color('#bfeaf5'),
    fogNear: 145,
    fogFar: 480,
    shallowWater: new THREE.Color('#26d6c9'),
    deepWater: new THREE.Color('#074359'),
    nightFactor: 0.0,
    sunsetFactor: 0.0,
  },
  {
    hour: 14.0,
    zenith: new THREE.Color('#1975cc'),
    midSky: new THREE.Color('#57b3eb'),
    horizon: new THREE.Color('#bcecf8'),
    sunColor: new THREE.Color('#fff9ed'),
    sunIntensity: 2.45,
    hemiSky: new THREE.Color('#b0e6ff'),
    hemiGround: new THREE.Color('#8f7e68'),
    hemiIntensity: 1.2,
    ambientIntensity: 0.52,
    fogColor: new THREE.Color('#c4eef8'),
    fogNear: 150,
    fogFar: 500,
    shallowWater: new THREE.Color('#22dccd'),
    deepWater: new THREE.Color('#064057'),
    nightFactor: 0.0,
    sunsetFactor: 0.0,
  },
  {
    hour: 17.5,
    zenith: new THREE.Color('#355fa3'),
    midSky: new THREE.Color('#bd7b8c'),
    horizon: new THREE.Color('#ff9663'),
    sunColor: new THREE.Color('#ffad6b'),
    sunIntensity: 1.75,
    hemiSky: new THREE.Color('#f0a698'),
    hemiGround: new THREE.Color('#6b4d47'),
    hemiIntensity: 0.92,
    ambientIntensity: 0.44,
    fogColor: new THREE.Color('#eb9e7c'),
    fogNear: 115,
    fogFar: 400,
    shallowWater: new THREE.Color('#4eb5ab'),
    deepWater: new THREE.Color('#0f384a'),
    nightFactor: 0.18,
    sunsetFactor: 0.85,
  },
  {
    hour: 18.5,
    zenith: new THREE.Color('#262259'),
    midSky: new THREE.Color('#8a3875'),
    horizon: new THREE.Color('#ff577f'),
    sunColor: new THREE.Color('#ff6e54'),
    sunIntensity: 1.15,
    hemiSky: new THREE.Color('#cf6992'),
    hemiGround: new THREE.Color('#3c243d'),
    hemiIntensity: 0.78,
    ambientIntensity: 0.38,
    fogColor: new THREE.Color('#a64a72'),
    fogNear: 100,
    fogFar: 350,
    shallowWater: new THREE.Color('#3f7b8c'),
    deepWater: new THREE.Color('#0d223b'),
    nightFactor: 0.58,
    sunsetFactor: 1.0,
  },
  {
    hour: 20.0,
    zenith: new THREE.Color('#0f1436'),
    midSky: new THREE.Color('#2c1c4f'),
    horizon: new THREE.Color('#5c275c'),
    sunColor: new THREE.Color('#9c8cff'),
    sunIntensity: 0.52,
    hemiSky: new THREE.Color('#473b75'),
    hemiGround: new THREE.Color('#1c152e'),
    hemiIntensity: 0.62,
    ambientIntensity: 0.34,
    fogColor: new THREE.Color('#261a40'),
    fogNear: 95,
    fogFar: 325,
    shallowWater: new THREE.Color('#184c66'),
    deepWater: new THREE.Color('#06172b'),
    nightFactor: 0.92,
    sunsetFactor: 0.25,
  },
  {
    hour: 24.0,
    zenith: new THREE.Color('#060b1f'),
    midSky: new THREE.Color('#101738'),
    horizon: new THREE.Color('#231842'),
    sunColor: new THREE.Color('#8ea8ff'),
    sunIntensity: 0.42,
    hemiSky: new THREE.Color('#2e3866'),
    hemiGround: new THREE.Color('#141224'),
    hemiIntensity: 0.55,
    ambientIntensity: 0.32,
    fogColor: new THREE.Color('#161430'),
    fogNear: 95,
    fogFar: 320,
    shallowWater: new THREE.Color('#12445c'),
    deepWater: new THREE.Color('#051526'),
    nightFactor: 1.0,
    sunsetFactor: 0.0,
  },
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
  private skyDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> | null = null;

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
    const sunsetFactor = THREE.MathUtils.lerp(a.sunsetFactor, b.sunsetFactor, t);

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
      const elev = Math.max(0.14, Math.sin(solarAngle));
      const azim = Math.cos(solarAngle);
      this.tmpSunDir.set(azim * 0.85, elev, 0.36).normalize();
    } else {
      // Gentle moonlight angle from SE so night shadows stay readable & cinematic
      const nightProgress = hour >= 19.25 ? (hour - 19.25) / 10.5 : (hour + 4.75) / 10.5;
      const moonAngle = nightProgress * Math.PI;
      this.tmpSunDir.set(Math.cos(moonAngle) * 0.6, Math.max(0.35, Math.sin(moonAngle) * 0.8), 0.45).normalize();
    }

    // Center sun light around the expanded island midpoint (-50, 0, -45)
    targets.sunLight.position.set(
      -50 + this.tmpSunDir.x * orbitRadius,
      this.tmpSunDir.y * orbitRadius,
      -45 + this.tmpSunDir.z * orbitRadius
    );
    targets.sunLight.color.copy(this.tmpSunColor);
    targets.sunLight.intensity = THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, t);

    targets.hemiLight.color.copy(this.tmpHemiSky);
    targets.hemiLight.groundColor.copy(this.tmpHemiGround);
    targets.hemiLight.intensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, t);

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
    if (skyMat instanceof THREE.ShaderMaterial && skyMat.uniforms.uZenithColor) {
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
