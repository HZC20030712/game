import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Final colour-grading pass: replaces OutputPass at the end of the composer.
 * Input is linear HDR; output is display-ready sRGB.
 *
 * Look target: early-2000s Miami crime-game palette with a modern film
 * finish: warm white balance, filmic ACES shoulder, punchy saturation,
 * gentle S-curve, lifted (slightly cool) blacks, vignette and fine grain.
 */
const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uExposure: { value: 1.0 },
    uWhiteBalance: { value: new THREE.Vector3(1.12, 1.0, 0.84) },
    uSaturation: { value: 1.18 },
    uCurve: { value: 0.28 },
    uLift: { value: new THREE.Vector3(0.035, 0.03, 0.045) },
    uHighlightTint: { value: new THREE.Vector3(1.035, 1.0, 0.93) },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.035 },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uExposure;
    uniform vec3 uWhiteBalance;
    uniform float uSaturation;
    uniform float uCurve;
    uniform vec3 uLift;
    uniform vec3 uHighlightTint;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uTime;
    uniform vec2 uResolution;
    varying vec2 vUv;

    // Narkowicz ACES fit (same shoulder family as three's ACESFilmic)
    vec3 acesFit(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    vec3 linearToSrgb(vec3 c) {
      return mix(
        c * 12.92,
        1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055,
        step(vec3(0.0031308), c)
      );
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;

      col *= uExposure * uWhiteBalance;
      col = acesFit(col * 0.8);
      col = linearToSrgb(col);

      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, uSaturation);
      col = clamp(col, 0.0, 1.0);
      col = mix(col, col * col * (3.0 - 2.0 * col), uCurve);
      col *= mix(vec3(1.0), uHighlightTint, smoothstep(0.45, 1.0, l));
      col = col * (1.0 - uLift) + uLift;

      vec2 aspect = vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
      float d = length((vUv - 0.5) * aspect);
      col *= mix(1.0, smoothstep(1.05, 0.3, d), uVignette);

      float g = hash12(vUv * uResolution + fract(uTime * 7.31) * 97.0) - 0.5;
      col += g * uGrain * (1.0 - 0.6 * l);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

const WB_DAY = new THREE.Vector3(1.1, 1.0, 0.86);
const WB_GOLDEN = new THREE.Vector3(1.15, 0.99, 0.8);
const WB_NIGHT = new THREE.Vector3(0.96, 0.96, 1.1);

export class GradePass extends ShaderPass {
  constructor() {
    super(GradeShader);
  }

  setSize(width: number, height: number) {
    this.uniforms.uResolution.value.set(width, height);
  }

  /**
   * Drive the grade from the day/night cycle.
   * @param night 0 = day, 1 = full night
   * @param sunset 0..1 golden-hour strength
   */
  setTimeGrade(exposure: number, night: number, sunset: number, time: number) {
    const u = this.uniforms;
    u.uExposure.value = exposure;
    u.uTime.value = time;
    // Day: warm. Golden hour: warmer. Night: cool sodium/neon balance.
    const wb = u.uWhiteBalance.value as THREE.Vector3;
    wb.copy(WB_DAY);
    wb.lerp(WB_GOLDEN, sunset * (1 - night));
    wb.lerp(WB_NIGHT, night);
    u.uSaturation.value = 1.16 + 0.08 * sunset;
    u.uVignette.value = 0.3 + 0.12 * night;
  }
}
