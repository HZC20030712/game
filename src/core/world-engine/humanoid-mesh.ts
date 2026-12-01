import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type HumanoidOutfitStyle =
  | 'linen-suit'
  | 'hawaiian'
  | 'vice-blazer'
  | 'leather'
  | 'beach'
  | 'police'
  | 'casual';

export type HumanoidHairStyle =
  | 'slicked'
  | 'bob'
  | 'afro'
  | 'pompadour'
  | 'cap'
  | 'police-cap';

export type HumanoidPoseMode =
  | 'normal'
  | 'sprint'
  | 'carry'
  | 'phone'
  | 'punch1'
  | 'punch2'
  | 'punch3'
  | 'react'
  | 'flee'
  | 'knockdown';

export interface HumanoidPalette {
  skin: string;
  hair: string;
  jacket: string;
  shirt: string;
  pants: string;
  shoes: string;
  sole?: string;
  belt?: string;
  sunglasses?: string;
  accent?: string;
  outfitStyle?: HumanoidOutfitStyle;
  hairStyle?: HumanoidHairStyle;
  apron?: string;
  cap?: string;
}

/**
 * Shared rig pivot coordinates (in local humanoid units, ground at y = 0).
 * Exported so instanced pedestrian crowds can animate limbs without magic numbers.
 */
export const HUMANOID_RIG_OFFSETS = {
  shoulderX: 0.144,
  shoulderY: 0.752,
  hipX: 0.066,
  hipY: 0.46,
  height: 1.0,
} as const;

/**
 * High-contrast 80s Miami Vice / Ocean Drive palettes with varied hairstyles & outfits.
 */
export const URBAN_PED_PALETTES: HumanoidPalette[] = [
  // 1. Iconic Miami Vice white linen blazer + pastel teal tee + aviators + slicked hair
  {
    skin: '#e6b894',
    hair: '#221b17',
    jacket: '#f4f1ea',
    shirt: '#14b8a6',
    pants: '#eae5da',
    shoes: '#f8fafc',
    sole: '#d6d3cb',
    belt: '#3f2e21',
    sunglasses: '#0c1220',
    accent: '#2dd4bf',
    outfitStyle: 'linen-suit',
    hairStyle: 'slicked',
  },
  // 2. Tommy-style tropical Hawaiian shirt + cream chinos + pompadour + aviators
  {
    skin: '#e4b48f',
    hair: '#1f1916',
    jacket: '#0ea5e9',
    shirt: '#fef3c7',
    pants: '#dfd2bc',
    shoes: '#f1f5f9',
    sole: '#94a3b8',
    belt: '#4a3525',
    sunglasses: '#0f172a',
    accent: '#ff6b6b',
    outfitStyle: 'hawaiian',
    hairStyle: 'pompadour',
  },
  // 3. Flamingo pastel pink blazer + crisp white tee + charcoal slacks + stylish bob
  {
    skin: '#e8be9c',
    hair: '#3a2318',
    jacket: '#f48fb1',
    shirt: '#ffffff',
    pants: '#222834',
    shoes: '#1a1d24',
    sole: '#e2e8f0',
    belt: '#18181b',
    sunglasses: '#0f172a',
    accent: '#fce7f3',
    outfitStyle: 'vice-blazer',
    hairStyle: 'bob',
  },
  // 4. Midnight leather jacket + crimson tee + dark denim + slicked hair
  {
    skin: '#eabfa0',
    hair: '#181615',
    jacket: '#1e222b',
    shirt: '#ef4444',
    pants: '#24344d',
    shoes: '#17171a',
    sole: '#334155',
    belt: '#111113',
    sunglasses: '#090d16',
    accent: '#94a3b8',
    outfitStyle: 'leather',
    hairStyle: 'slicked',
  },
  // 5. Beach attire — sunset coral tank/open shirt + turquoise shorts + afro
  {
    skin: '#b87d56',
    hair: '#161312',
    jacket: '#fb7185',
    shirt: '#fef08a',
    pants: '#14b8a6',
    shoes: '#f8fafc',
    sole: '#fb7185',
    belt: '#78350f',
    sunglasses: '#0f172a',
    accent: '#fde047',
    outfitStyle: 'beach',
    hairStyle: 'afro',
  },
  // 6. Sleek charcoal tailored suit + crisp white shirt + tie (also instancing base)
  {
    skin: '#e7bc9a',
    hair: '#1c1a19',
    jacket: '#252b36',
    shirt: '#f8fafc',
    pants: '#1d222b',
    shoes: '#16181d',
    sole: '#2e333d',
    belt: '#0f1115',
    sunglasses: '#0f172a',
    accent: '#e11d48',
    outfitStyle: 'linen-suit',
    hairStyle: 'slicked',
  },
  // 7. Coral Hawaiian shirt + dark navy trousers + sporty cap
  {
    skin: '#d9a47e',
    hair: '#1e1916',
    jacket: '#ff6b6b',
    shirt: '#fff7ed',
    pants: '#1e293b',
    shoes: '#f8fafc',
    sole: '#cbd5e1',
    belt: '#292524',
    cap: '#0f766e',
    accent: '#2dd4bf',
    outfitStyle: 'hawaiian',
    hairStyle: 'cap',
  },
  // 8. Pastel mint vice blazer + cream tee + stone slacks + bob
  {
    skin: '#e6b896',
    hair: '#5c3c24',
    jacket: '#6ee7b7',
    shirt: '#ffffff',
    pants: '#d6d0c4',
    shoes: '#f8fafc',
    sole: '#94a3b8',
    belt: '#3b2b20',
    sunglasses: '#111827',
    accent: '#f472b6',
    outfitStyle: 'vice-blazer',
    hairStyle: 'bob',
  },
];

export const MIAMI_PED_PALETTES = URBAN_PED_PALETTES;

/**
 * Crisp 80s Miami Police Officer uniform: navy shirt, gold chest badge,
 * dark utility belt, navy trousers, black boots, peaked officer cap, aviators.
 */
export const POLICE_PALETTE: HumanoidPalette = {
  skin: '#e5b895',
  hair: '#1b1816',
  jacket: '#1b3556',
  shirt: '#142944',
  pants: '#15253d',
  shoes: '#14161a',
  sole: '#24272e',
  belt: '#111317',
  sunglasses: '#070a12',
  accent: '#f5b82e', // gold police badge & cap emblem
  cap: '#152842',
  outfitStyle: 'police',
  hairStyle: 'police-cap',
};

/**
 * High-contrast 80s Miami jacket tint colors for InstancedMesh pedestrian crowds.
 */
export const MIAMI_INSTANCE_COLORS: readonly string[] = [
  '#f4f1ea', // white linen
  '#ff6f7d', // flamingo coral
  '#22d3ee', // electric cyan
  '#f48fb1', // pastel pink
  '#14b8a6', // miami teal
  '#fbbf24', // sunset gold
  '#a78bfa', // vice lavender
  '#1e293b', // midnight navy
  '#6ee7b7', // pastel mint
  '#fb7185', // hibiscus rose
];

export const CLERK_PALETTE: HumanoidPalette = {
  skin: '#e7bc9a',
  hair: '#241e1a',
  jacket: '#f1ede4',
  shirt: '#ffffff',
  pants: '#1e2c3a',
  shoes: '#34251c',
  sole: '#e5e0d5',
  belt: '#241a14',
  apron: '#0d9488',
  cap: '#1d3654',
  outfitStyle: 'casual',
  hairStyle: 'cap',
};

/**
 * Unbleached linen, a petrol-blue knit and oxblood leather under coastal sunlight.
 */
export const PLAYER_PALETTE: HumanoidPalette = {
  skin: '#e8be9e',
  hair: '#1a1614',
  jacket: '#b7a789',
  shirt: '#285459',
  pants: '#393b3b',
  shoes: '#4b3029',
  sole: '#302c28',
  belt: '#48332b',
  sunglasses: '#070b14',
  accent: '#ac7d66',
  outfitStyle: 'vice-blazer',
  hairStyle: 'slicked',
};

// ── Shared Grounded Contact Shadow Texture (1 tiny canvas shared across all humanoids) ──
let sharedContactShadowTex: THREE.CanvasTexture | null = null;
let sharedContactShadowGeo: THREE.PlaneGeometry | null = null;

function getContactShadowResources(): {
  geometry: THREE.PlaneGeometry;
  texture: THREE.CanvasTexture;
} {
  if (!sharedContactShadowGeo) {
    sharedContactShadowGeo = new THREE.PlaneGeometry(0.62, 0.62);
    sharedContactShadowGeo.rotateX(-Math.PI / 2);
  }
  if (!sharedContactShadowTex) {
    const size = 64;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createRadialGradient(
          size / 2,
          size / 2,
          size * 0.06,
          size / 2,
          size / 2,
          size * 0.48
        );
        grad.addColorStop(0, 'rgba(8, 12, 22, 0.46)');
        grad.addColorStop(0.55, 'rgba(8, 12, 22, 0.22)');
        grad.addColorStop(1, 'rgba(8, 12, 22, 0.0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);
      }
      sharedContactShadowTex = new THREE.CanvasTexture(canvas);
    } else {
      const data = new Uint8Array(size * size * 4);
      sharedContactShadowTex = new THREE.DataTexture(data, size, size) as unknown as THREE.CanvasTexture;
    }
    sharedContactShadowTex.needsUpdate = true;
  }
  return { geometry: sharedContactShadowGeo, texture: sharedContactShadowTex };
}

/**
 * Create a lightweight grounded contact shadow disc mesh placed just above y = 0.
 */
export function createContactShadowMesh(): THREE.Mesh {
  const { geometry, texture } = getContactShadowResources();
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.y = 0.012;
  mesh.renderOrder = 1;
  mesh.name = 'humanoid-contact-shadow';
  return mesh;
}

/**
 * Bake rich vertex colors with subtle vertical ambient-occlusion & top-light shading
 * so contoured low-poly fabrics and skin look sculpted and grounded up close
 * without adding draw calls or textures.
 */
function bakeShadedColor(
  geo: THREE.BufferGeometry,
  hex: string,
  bottomShade = 0.86,
  topShade = 1.06
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal') {
      g.deleteAttribute(attr);
    }
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  g.computeBoundingBox();

  const bb = g.boundingBox!;
  const minY = bb.min.y;
  const spanY = Math.max(0.001, bb.max.y - minY);

  const base = new THREE.Color(hex);
  const pos = g.attributes.position;
  const norm = g.attributes.normal;
  const count = pos.count;
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - minY) / spanY));
    const ny = norm ? norm.getY(i) : 0;
    const shade = THREE.MathUtils.lerp(bottomShade, topShade, t) + ny * 0.04;
    colors[i * 3] = Math.min(1, Math.max(0, base.r * shade));
    colors[i * 3 + 1] = Math.min(1, Math.max(0, base.g * shade));
    colors[i * 3 + 2] = Math.min(1, Math.max(0, base.b * shade));
  }

  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.dispose();
  return g;
}

function makeTransformed(
  geo: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = 1,
  sz = 1,
  rotX = 0,
  rotY = 0,
  rotZ = 0
): THREE.BufferGeometry {
  if (sx !== 1 || sy !== 1 || sz !== 1) geo.scale(sx, sy, sz);
  if (rotX !== 0) geo.rotateX(rotX);
  if (rotY !== 0) geo.rotateY(rotY);
  if (rotZ !== 0) geo.rotateZ(rotZ);
  if (x !== 0 || y !== 0 || z !== 0) geo.translate(x, y, z);
  return geo;
}

/**
 * Sculpted oval head with distinct tapered jawline, subtle brow/cheekbone volume,
 * and nose bridge — eliminates the generic "ball on a stick" look.
 */
function buildSculptedHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.072, 14, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Elongate head slightly vertically, narrow slightly on sides
    x *= 0.86;
    y *= 1.15;
    z *= 0.94;

    // Taper lower jaw & chin into an athletic humanoid jawline
    if (y < 0) {
      const jawT = Math.min(1, Math.abs(y) / 0.082);
      x *= 1 - jawT * 0.28;
      if (z > 0) {
        // Subtle defined chin forward
        z += jawT * 0.008 * Math.max(0, 1 - Math.abs(x) / 0.05);
      }
    }

    // Subtle nose bridge on front centerline
    if (z > 0.045 && y > -0.025 && y < 0.025 && Math.abs(x) < 0.018) {
      const noseFactor = (1 - Math.abs(x) / 0.018) * (1 - Math.abs(y) / 0.025);
      z += noseFactor * 0.012;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds sculpted, smooth-shaded, contoured 80s Miami athletic adult humanoid parts
 * (~1.00 world unit tall, continuous LatheGeometry torso/arms/legs with zero crude
 * primitive seams, lapels/belt/badges/sunglasses/varied hairstyles).
 * Preserves 5-part InstancedMesh compatibility.
 */
export interface SculptedHumanoidParts {
  torsoHead: THREE.BufferGeometry; // origin at ground (0,0,0) — merged torso + head (legacy/single)
  torsoOnly: THREE.BufferGeometry; // origin at ground (0,0,0) — jacket/shirt/pelvis only (safe for instance color tinting)
  head: THREE.BufferGeometry;      // origin at ground (0,0,0) — neck/head/face/hair/sunglasses (keep untinted!)
  leftArm: THREE.BufferGeometry;   // origin at left shoulder pivot
  rightArm: THREE.BufferGeometry;  // origin at right shoulder pivot
  leftLeg: THREE.BufferGeometry;   // origin at left hip pivot
  rightLeg: THREE.BufferGeometry;  // origin at right hip pivot
}

export function createSculptedHumanoidParts(
  palette: HumanoidPalette,
  useWhiteJacketForInstancing = false
): SculptedHumanoidParts {
  const jacketHex = useWhiteJacketForInstancing ? '#ffffff' : palette.jacket;
  const beltHex = palette.belt ?? '#18181b';
  const soleHex = palette.sole ?? '#e2e8f0';
  const style: HumanoidOutfitStyle = palette.outfitStyle ?? 'linen-suit';
  const hairStyle: HumanoidHairStyle = palette.hairStyle ?? (palette.cap ? 'cap' : 'slicked');
  const shortSleeve =
    style === 'hawaiian' || style === 'casual' || style === 'beach' || style === 'police';
  const isShorts = style === 'beach';

  // ── 1. Contoured Torso + Pelvis + Belt + Lapels (separable from Head for instanced color tinting) ──
  const torsoPieces: THREE.BufferGeometry[] = [];
  const headPieces: THREE.BufferGeometry[] = [];

  // Continuous sculpted pelvis -> waist (overlaps hip sockets & torso hem cleanly — zero waist gap)
  const pelvisProfile = [
    new THREE.Vector2(0.096, 0.0),
    new THREE.Vector2(0.108, 0.055),
    new THREE.Vector2(0.104, 0.115),
    new THREE.Vector2(0.096, 0.135),
  ];
  torsoPieces.push(
    bakeShadedColor(
      makeTransformed(new THREE.LatheGeometry(pelvisProfile, 12), 0, 0.415, 0, 1.07, 1, 0.67),
      palette.pants,
      0.82,
      1.0
    )
  );

  // Crisp belt + metallic buckle
  torsoPieces.push(
    bakeShadedColor(
      makeTransformed(
        new THREE.CylinderGeometry(0.104, 0.104, 0.028, 12),
        0,
        0.522,
        0,
        1.08,
        1,
        0.68
      ),
      beltHex,
      0.78,
      1.02
    )
  );
  torsoPieces.push(
    bakeShadedColor(
      makeTransformed(new THREE.BoxGeometry(0.036, 0.024, 0.016), 0, 0.522, 0.069),
      style === 'police' ? '#e2e8f0' : '#d4af37',
      0.9,
      1.15
    )
  );

  // Continuous athletic V-tapered Torso (smooth rounded shoulder slope, overlapped hem)
  const torsoProfile = [
    new THREE.Vector2(0.102, 0.0),   // overlapped jacket hem
    new THREE.Vector2(0.098, 0.055), // athletic waist
    new THREE.Vector2(0.118, 0.145), // ribcage
    new THREE.Vector2(0.136, 0.232), // chest
    new THREE.Vector2(0.134, 0.264), // smooth shoulder round
    new THREE.Vector2(0.102, 0.298), // trapezius slope
    new THREE.Vector2(0.048, 0.312), // collar base
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 14);
  if (style === 'vice-blazer') {
    // Leave ease across the shoulder blades and let the split jacket tail hang
    // over the waistband. The back silhouette stays legible from the chase camera.
    const positions = torsoGeo.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const y = positions.getY(i);
      const z = positions.getZ(i);
      const back = Math.max(0, -z / 0.136);
      const skirt = Math.max(0, 1 - y / 0.145);
      const vent = Math.exp(-Math.abs(x) * 80);
      positions.setXYZ(i, x * (1 + 0.10 * skirt), y - skirt * (0.042 - 0.019 * back * vent),
        z - back * (0.011 + 0.008 * skirt) * (1 - vent));
    }
    torsoGeo.computeVertexNormals();
  }
  torsoPieces.push(
    bakeShadedColor(makeTransformed(torsoGeo, 0, 0.506, 0, 1.08, 1, 0.65), jacketHex, 0.84, 1.07)
  );

  // Inner shirt V-panel + crisp blazer lapels / shirt collar
  torsoPieces.push(
    bakeShadedColor(
      makeTransformed(
        new THREE.CylinderGeometry(0.048, 0.018, 0.18, 8),
        0,
        0.708,
        0.074,
        1.04,
        1,
        0.26
      ),
      palette.shirt,
      0.88,
      1.08
    )
  );

  // Sculpted blazer lapels (left & right) for linen-suit / vice-blazer / leather
  if (style === 'linen-suit' || style === 'vice-blazer' || style === 'leather') {
    const lapelColor = useWhiteJacketForInstancing ? '#f1f5f9' : jacketHex;
    for (const side of [-1, 1] as const) {
      torsoPieces.push(
        bakeShadedColor(
          makeTransformed(
            new THREE.BoxGeometry(0.032, 0.155, 0.016),
            side * 0.042,
            0.705,
            0.079,
            1,
            1,
            1,
            0,
            0,
            side * 0.18
          ),
          lapelColor,
          0.92,
          1.12
        )
      );
    }
    // Pocket square or tie accent
    if (palette.accent && !useWhiteJacketForInstancing) {
      if (style === 'linen-suit') {
        // Slim tie
        torsoPieces.push(
          bakeShadedColor(
            makeTransformed(new THREE.BoxGeometry(0.018, 0.14, 0.01), 0, 0.695, 0.084),
            palette.accent,
            0.85,
            1.1
          )
        );
      } else {
        // 80s pocket square on left chest
        torsoPieces.push(
          bakeShadedColor(
            makeTransformed(new THREE.BoxGeometry(0.026, 0.014, 0.012), 0.068, 0.72, 0.081),
            palette.accent,
            0.95,
            1.12
          )
        );
      }
    }
  }

  // Hawaiian shirt tropical accent bands & collar
  if (style === 'hawaiian' && palette.accent && !useWhiteJacketForInstancing) {
    torsoPieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.CylinderGeometry(0.132, 0.116, 0.048, 12),
          0,
          0.665,
          0,
          1.1,
          1,
          0.602
        ),
        palette.accent,
        0.88,
        1.08
      )
    );
    torsoPieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.CylinderGeometry(0.104, 0.098, 0.032, 12),
          0,
          0.575,
          0,
          1.1,
          1,
          0.602
        ),
        palette.shirt,
        0.88,
        1.06
      )
    );
  }

  // Miami Police uniform details: gold badge, shoulder epaulets, utility pouches
  if (style === 'police' && !useWhiteJacketForInstancing) {
    // Gold star/shield badge on left chest
    torsoPieces.push(
      bakeShadedColor(
        makeTransformed(new THREE.CylinderGeometry(0.016, 0.014, 0.01, 6), 0.062, 0.725, 0.082, 1, 1, 1, Math.PI / 2),
        palette.accent ?? '#f5b82e',
        0.95,
        1.2
      )
    );
    // Shoulder epaulets
    for (const side of [-1, 1] as const) {
      torsoPieces.push(
        bakeShadedColor(
          makeTransformed(new THREE.BoxGeometry(0.055, 0.012, 0.028), side * 0.105, 0.795, 0.004, 1, 1, 1, 0, 0, -side * 0.16),
          '#0f1e33',
          0.85,
          1.05
        )
      );
      // Utility belt pouches
      torsoPieces.push(
        bakeShadedColor(
          makeTransformed(new THREE.BoxGeometry(0.032, 0.036, 0.026), side * 0.095, 0.52, 0.045),
          '#0f1116',
          0.8,
          1.02
        )
      );
    }
  }

  // Optional harbor clerk apron
  if (palette.apron) {
    torsoPieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.CylinderGeometry(0.112, 0.118, 0.245, 12, 1, false, -0.95, 1.9),
          0,
          0.575,
          0.012,
          1.08,
          1,
          0.62
        ),
        palette.apron,
        0.85,
        1.06
      )
    );
  }

  // Clean contoured neck (into headPieces so instanced jacket tint never dyes skin!)
  headPieces.push(
    bakeShadedColor(
      makeTransformed(new THREE.CylinderGeometry(0.031, 0.04, 0.072, 10), 0, 0.83, 0.004),
      palette.skin,
      0.86,
      1.04
    )
  );

  // Sculpted Head with distinct jawline & nose bridge
  headPieces.push(
    bakeShadedColor(
      makeTransformed(buildSculptedHeadGeometry(), 0, 0.912, 0.008),
      palette.skin,
      0.88,
      1.06
    )
  );

  // Ears (subtle silhouette detail up close)
  for (const side of [-1, 1] as const) {
    headPieces.push(
      bakeShadedColor(
        makeTransformed(new THREE.SphereGeometry(0.014, 6, 6), side * 0.062, 0.91, 0.002, 0.55, 1.15, 0.8),
        palette.skin,
        0.84,
        1.0
      )
    );
  }

  // Eyes OR Crisp 80s Aviator Sunglasses
  if (palette.sunglasses) {
    // Dual sculpted aviator lenses + brow bridge
    for (const side of [-1, 1] as const) {
      headPieces.push(
        bakeShadedColor(
          makeTransformed(new THREE.BoxGeometry(0.042, 0.025, 0.018), side * 0.026, 0.918, 0.066, 1, 1, 1, 0, side * 0.12, 0),
          palette.sunglasses,
          0.75,
          1.25
        )
      );
    }
    headPieces.push(
      bakeShadedColor(
        makeTransformed(new THREE.BoxGeometry(0.026, 0.007, 0.016), 0, 0.926, 0.068),
        '#cbd5e1',
        0.95,
        1.2
      )
    );
  } else {
    // Subtle dark eyes + brows when not wearing sunglasses
    for (const side of [-1, 1] as const) {
      headPieces.push(
        bakeShadedColor(
          makeTransformed(new THREE.SphereGeometry(0.008, 6, 6), side * 0.024, 0.92, 0.065),
          '#18181b',
          0.8,
          1.0
        )
      );
    }
  }

  // ── Varied 80s Miami Hairstyles & Caps ──
  if (hairStyle === 'slicked') {
    const hairGeo = new THREE.SphereGeometry(0.075, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58);
    headPieces.push(
      bakeShadedColor(
        makeTransformed(hairGeo, 0, 0.924, -0.008, 0.92, 1.12, 1.04, -0.24, 0, 0),
        palette.hair,
        0.82,
        1.08
      )
    );
  } else if (hairStyle === 'pompadour') {
    const baseHair = new THREE.SphereGeometry(0.075, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56);
    headPieces.push(
      bakeShadedColor(
        makeTransformed(baseHair, 0, 0.924, -0.006, 0.92, 1.12, 1.04, -0.2, 0, 0),
        palette.hair,
        0.82,
        1.06
      )
    );
    // High retro front wave
    headPieces.push(
      bakeShadedColor(
        makeTransformed(new THREE.SphereGeometry(0.048, 10, 8), 0, 0.985, 0.024, 1.15, 0.72, 1.25, -0.18, 0, 0),
        palette.hair,
        0.86,
        1.12
      )
    );
  } else if (hairStyle === 'bob') {
    const crown = new THREE.SphereGeometry(0.078, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62);
    headPieces.push(
      bakeShadedColor(
        makeTransformed(crown, 0, 0.926, -0.005, 0.98, 1.12, 1.04, -0.15, 0, 0),
        palette.hair,
        0.82,
        1.08
      )
    );
    // Side/back bob curtains framing jaw
    headPieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.CylinderGeometry(0.072, 0.078, 0.095, 12, 1, false, Math.PI * 0.22, Math.PI * 1.56),
          0,
          0.885,
          -0.006,
          0.98,
          1,
          0.98
        ),
        palette.hair,
        0.8,
        1.04
      )
    );
  } else if (hairStyle === 'afro') {
    headPieces.push(
      bakeShadedColor(
        makeTransformed(new THREE.SphereGeometry(0.098, 12, 10), 0, 0.955, -0.012, 1.06, 0.96, 1.04),
        palette.hair,
        0.78,
        1.08
      )
    );
  } else if (hairStyle === 'cap' || hairStyle === 'police-cap') {
    // Base hair at back/sides under cap
    const underHair = new THREE.SphereGeometry(0.074, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52);
    headPieces.push(
      bakeShadedColor(
        makeTransformed(underHair, 0, 0.92, -0.008, 0.9, 1.06, 1.0, -0.25, 0, 0),
        palette.hair,
        0.8,
        1.0
      )
    );
    const capColor = palette.cap ?? '#1d3654';
    const isPoliceCap = hairStyle === 'police-cap';
    // Cap crown (peaked wider crown for Miami Police)
    headPieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.CylinderGeometry(isPoliceCap ? 0.084 : 0.068, 0.073, isPoliceCap ? 0.048 : 0.042, 12),
          0,
          0.978,
          0.002,
          0.98,
          1,
          1.08
        ),
        capColor,
        0.86,
        1.08
      )
    );
    // Cap visor bill
    headPieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.CylinderGeometry(0.066, 0.07, 0.013, 10, 1, false, -0.9, 1.8),
          0,
          0.956,
          0.054,
          1,
          1,
          1.22
        ),
        isPoliceCap ? '#0f131a' : capColor,
        0.82,
        1.08
      )
    );
    if (isPoliceCap) {
      // Gold officer emblem on front of cap
      headPieces.push(
        bakeShadedColor(
          makeTransformed(new THREE.BoxGeometry(0.024, 0.022, 0.012), 0, 0.978, 0.076),
          palette.accent ?? '#f5b82e',
          0.95,
          1.22
        )
      );
    }
  }

  const torsoOnly = mergeGeometries(torsoPieces, false)!;
  const head = mergeGeometries(headPieces, false)!;
  const torsoHead = mergeGeometries([torsoOnly, head], false)!;
  torsoPieces.forEach((g) => g.dispose());
  headPieces.forEach((g) => g.dispose());

  // ── 2. Continuous Contoured Arms with Smooth Rounded Deltoid & Natural Elbow Bend ──
  const buildArmGeo = (side: -1 | 1) => {
    const pieces: THREE.BufferGeometry[] = [];
    const forearmHex = shortSleeve ? palette.skin : jacketHex;

    // Seamless rounded shoulder deltoid -> bicep -> elbow taper (blends smoothly into torso)
    const upperProfile = [
      new THREE.Vector2(0.027, -0.175), // elbow
      new THREE.Vector2(0.034, -0.095), // mid bicep
      new THREE.Vector2(0.043, -0.022), // rounded deltoid cap
      new THREE.Vector2(0.04, 0.012),   // shoulder socket overlap
      new THREE.Vector2(0.022, 0.03),   // top dome
      new THREE.Vector2(0.001, 0.034),
    ];
    pieces.push(
      bakeShadedColor(
        makeTransformed(new THREE.LatheGeometry(upperProfile, 10), side * 0.002, 0, 0),
        jacketHex,
        0.84,
        1.06
      )
    );

    // Subtle sleeve cuff ring for crisp detail
    if (!shortSleeve) {
      pieces.push(
        bakeShadedColor(
          makeTransformed(
            new THREE.CylinderGeometry(0.024, 0.022, 0.018, 8),
            side * 0.004,
            -0.302,
            0.026,
            1,
            1,
            1,
            -0.16
          ),
          palette.shirt,
          0.9,
          1.08
        )
      );
    }

    // Continuous forearm with natural forward elbow bend (-0.16 rad)
    const forearmProfile = [
      new THREE.Vector2(0.019, -0.145), // wrist
      new THREE.Vector2(0.024, -0.065), // mid forearm
      new THREE.Vector2(0.028, 0.005),  // elbow blend
      new THREE.Vector2(0.018, 0.016),
    ];
    pieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.LatheGeometry(forearmProfile, 10),
          side * 0.004,
          -0.165,
          0.004,
          1,
          1,
          1,
          -0.16
        ),
        forearmHex,
        0.86,
        1.06
      )
    );

    // Sculpted athletic hand/fist
    pieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.SphereGeometry(0.023, 8, 6),
          side * 0.002,
          -0.328,
          0.03,
          0.8,
          1.22,
          0.82
        ),
        palette.skin,
        0.88,
        1.06
      )
    );

    const merged = mergeGeometries(pieces, false)!;
    pieces.forEach((g) => g.dispose());
    return merged;
  };

  // ── 3. Continuous Contoured Legs + Crisp Sneakers/Shoes (pivoted at hip 0,0,0) ──
  const buildLegGeo = () => {
    const pieces: THREE.BufferGeometry[] = [];

    if (isShorts) {
      // Upper shorts leg
      const shortsProfile = [
        new THREE.Vector2(0.041, -0.195), // shorts hem
        new THREE.Vector2(0.048, -0.08),
        new THREE.Vector2(0.05, 0.0),
      ];
      pieces.push(
        bakeShadedColor(new THREE.LatheGeometry(shortsProfile, 10), palette.pants, 0.84, 1.04)
      );
      // Exposed tanned lower leg (knee -> calf -> ankle)
      const calfProfile = [
        new THREE.Vector2(0.026, -0.415), // ankle
        new THREE.Vector2(0.035, -0.31),  // calf bulge
        new THREE.Vector2(0.034, -0.215), // knee
        new THREE.Vector2(0.038, -0.185),
      ];
      pieces.push(
        bakeShadedColor(new THREE.LatheGeometry(calfProfile, 10), palette.skin, 0.86, 1.06)
      );
    } else {
      // Seamless full-length tailored trouser (hip -> thigh -> knee -> calf -> cuff)
      const legProfile = [
        new THREE.Vector2(0.031, -0.415), // trouser cuff
        new THREE.Vector2(0.037, -0.315), // calf contour
        new THREE.Vector2(0.039, -0.22),  // knee
        new THREE.Vector2(0.047, -0.105), // thigh
        new THREE.Vector2(0.049, 0.0),    // hip socket
      ];
      pieces.push(
        bakeShadedColor(
          makeTransformed(new THREE.LatheGeometry(legProfile, 10), 0, 0, 0, 0.96, 1, 1.04),
          palette.pants,
          0.8,
          1.05
        )
      );
    }

    // Crisp sneaker / loafer upper
    pieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.SphereGeometry(0.039, 10, 6),
          0,
          -0.432,
          0.03,
          0.84,
          0.54,
          1.76
        ),
        palette.shoes,
        0.84,
        1.08
      )
    );

    // Contrasting sneaker sole trim (huge readability polish up close!)
    pieces.push(
      bakeShadedColor(
        makeTransformed(
          new THREE.BoxGeometry(0.062, 0.015, 0.132),
          0,
          -0.449,
          0.03
        ),
        soleHex,
        0.88,
        1.06
      )
    );

    const merged = mergeGeometries(pieces, false)!;
    pieces.forEach((g) => g.dispose());
    return merged;
  };

  return {
    torsoHead,
    torsoOnly,
    head,
    leftArm: buildArmGeo(-1),
    rightArm: buildArmGeo(1),
    leftLeg: buildLegGeo(),
    rightLeg: buildLegGeo(),
  };
}

/**
 * Single-draw-call sculpted realistic humanoid mesh for lightweight background/queue
 * characters (1 Draw Call, crisp athletic silhouette + grounded contact shadow).
 */
export function createSingleMeshHumanoid(
  palette: HumanoidPalette,
  name = 'humanoid-single'
): THREE.Mesh {
  const parts = createSculptedHumanoidParts(palette, false);
  parts.leftArm.translate(-HUMANOID_RIG_OFFSETS.shoulderX, HUMANOID_RIG_OFFSETS.shoulderY, 0);
  parts.rightArm.rotateX(-0.72);
  parts.rightArm.translate(HUMANOID_RIG_OFFSETS.shoulderX, HUMANOID_RIG_OFFSETS.shoulderY, 0);
  parts.leftLeg.translate(-HUMANOID_RIG_OFFSETS.hipX, HUMANOID_RIG_OFFSETS.hipY, 0);
  parts.rightLeg.translate(HUMANOID_RIG_OFFSETS.hipX, HUMANOID_RIG_OFFSETS.hipY, 0);

  const merged = mergeGeometries(
    [parts.torsoHead, parts.leftArm, parts.rightArm, parts.leftLeg, parts.rightLeg],
    false
  )!;
  parts.torsoHead.dispose();
  parts.torsoOnly.dispose();
  parts.head.dispose();
  parts.leftArm.dispose();
  parts.rightArm.dispose();
  parts.leftLeg.dispose();
  parts.rightLeg.dispose();

  const mesh = new THREE.Mesh(
    merged,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.08,
    })
  );
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.add(createContactShadowMesh());
  return mesh;
}

/**
 * Reusable articulated sleek low-poly human character
 * (5 body meshes + 1 grounded contact shadow disc).
 * Smooth, weighty animations: stride, sprint lean, torso twist, 3-hit punch follow-through,
 * react, flee, and grounded idle breathing.
 */
export class ArticulatedHumanoid {
  readonly root = new THREE.Group();
  readonly torsoMesh: THREE.Mesh;
  readonly leftArm: THREE.Mesh;
  readonly rightArm: THREE.Mesh;
  readonly leftLeg: THREE.Mesh;
  readonly rightLeg: THREE.Mesh;
  readonly contactShadow: THREE.Mesh;

  private readonly material: THREE.MeshStandardMaterial;
  private readonly body = new THREE.Group();
  private walkPhase = 0;

  constructor(palette: HumanoidPalette, name = 'humanoid') {
    this.root.name = name;
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.08,
    });

    const parts = createSculptedHumanoidParts(palette, false);
    parts.torsoOnly.dispose();
    parts.head.dispose();

    this.torsoMesh = new THREE.Mesh(parts.torsoHead, this.material);
    this.torsoMesh.castShadow = true;
    this.torsoMesh.receiveShadow = true;

    this.leftArm = new THREE.Mesh(parts.leftArm, this.material);
    this.leftArm.position.set(-HUMANOID_RIG_OFFSETS.shoulderX, HUMANOID_RIG_OFFSETS.shoulderY, 0);
    this.leftArm.castShadow = true;

    this.rightArm = new THREE.Mesh(parts.rightArm, this.material);
    this.rightArm.position.set(HUMANOID_RIG_OFFSETS.shoulderX, HUMANOID_RIG_OFFSETS.shoulderY, 0);
    this.rightArm.castShadow = true;

    this.leftLeg = new THREE.Mesh(parts.leftLeg, this.material);
    this.leftLeg.position.set(-HUMANOID_RIG_OFFSETS.hipX, HUMANOID_RIG_OFFSETS.hipY, 0);
    this.leftLeg.castShadow = true;

    this.rightLeg = new THREE.Mesh(parts.rightLeg, this.material);
    this.rightLeg.position.set(HUMANOID_RIG_OFFSETS.hipX, HUMANOID_RIG_OFFSETS.hipY, 0);
    this.rightLeg.castShadow = true;

    this.contactShadow = createContactShadowMesh();

    this.root.add(this.contactShadow, this.body);
    this.body.add(
      this.torsoMesh,
      this.leftArm,
      this.rightArm,
      this.leftLeg,
      this.rightLeg
    );
  }

  updatePose(
    dt: number,
    isWalking: boolean,
    simTime: number,
    mode: HumanoidPoseMode = 'normal',
    actionProgress = 0
  ) {
    const relax = Math.min(1, dt * 12);
    this.body.position.y = 0;
    this.leftLeg.scale.y = 1;
    this.rightLeg.scale.y = 1;

    // ── Combat & Reaction Overrides ──
    if (mode === 'punch1' || mode === 'punch2' || mode === 'punch3') {
      const p = Math.max(0, Math.min(1, actionProgress));
      // Weighty strike curve: snappy windup -> explosive extension -> follow-through
      const strike = Math.sin(Math.pow(p, 0.72) * Math.PI);
      const isLeft = mode === 'punch2';
      const isHeavy = mode === 'punch3';

      this.torsoMesh.rotation.y = (isLeft ? 0.48 : -0.52) * strike * (isHeavy ? 1.25 : 1);
      this.torsoMesh.rotation.x = (isHeavy ? 0.24 : 0.14) * strike;
      this.torsoMesh.rotation.z = (isLeft ? -0.08 : 0.08) * strike;
      this.torsoMesh.position.y = 0.018 * strike;

      if (isLeft) {
        this.leftArm.rotation.x = -1.72 * strike;
        this.leftArm.rotation.z = -0.28 * strike;
        this.rightArm.rotation.x = -0.62 * strike;
        this.rightArm.rotation.z = 0.14;
      } else {
        this.rightArm.rotation.x = (isHeavy ? -2.02 : -1.68) * strike;
        this.rightArm.rotation.z = (isHeavy ? 0.36 : 0.22) * strike;
        this.leftArm.rotation.x = -0.62 * strike;
        this.leftArm.rotation.z = -0.14;
      }

      // Grounded fighting stance
      this.leftLeg.rotation.x = -0.32 * strike;
      this.rightLeg.rotation.x = 0.36 * strike;
      return;
    }

    if (mode === 'react') {
      const p = Math.max(0, Math.min(1, actionProgress));
      const recoil = Math.sin(p * Math.PI);
      this.torsoMesh.rotation.x = -0.4 * recoil;
      this.torsoMesh.rotation.y = 0.3 * recoil;
      this.torsoMesh.rotation.z = 0.12 * recoil;
      this.leftArm.rotation.x = -1.48 * recoil;
      this.rightArm.rotation.x = -1.36 * recoil;
      this.leftArm.rotation.z = -0.58 * recoil;
      this.rightArm.rotation.z = 0.58 * recoil;
      this.leftLeg.rotation.x = 0.26 * recoil;
      this.rightLeg.rotation.x = -0.22 * recoil;
      return;
    }

    if (mode === 'knockdown') {
      this.torsoMesh.rotation.x += (-0.54 - this.torsoMesh.rotation.x) * relax;
      this.torsoMesh.rotation.y *= 1 - relax;
      this.torsoMesh.rotation.z *= 1 - relax;
      this.leftArm.rotation.x += (-1.22 - this.leftArm.rotation.x) * relax;
      this.rightArm.rotation.x += (-1.12 - this.rightArm.rotation.x) * relax;
      this.leftArm.rotation.z += (-0.65 - this.leftArm.rotation.z) * relax;
      this.rightArm.rotation.z += (0.65 - this.rightArm.rotation.z) * relax;
      return;
    }

    const isFast = mode === 'sprint' || mode === 'flee';

    if (isWalking) {
      const cadence = isFast ? 14.2 : 9.6;
      const legAmp = isFast ? 0.88 : 0.58;
      const armAmp = isFast ? 0.96 : 0.66;

      this.walkPhase += dt * cadence;
      const swing = Math.sin(this.walkPhase);

      this.leftLeg.rotation.x = swing * legAmp;
      this.rightLeg.rotation.x = -swing * legAmp;
      // Shorten the recovering leg at mid-swing. A complete cycle transfers
      // support twice and preserves full leg length at both foot strikes.
      const recovery = Math.cos(this.walkPhase);
      const compression = isFast ? 0.17 : 0.09;
      this.leftLeg.scale.y -= Math.max(0, -recovery) * compression;
      this.rightLeg.scale.y -= Math.max(0, recovery) * compression;

      // Subtle weighty bounce, athletic sprint forward lean, and natural torso counter-twist
      this.torsoMesh.position.y = 0;
      const targetLean = isFast ? 0.17 : 0.045;
      this.torsoMesh.rotation.x += (targetLean - this.torsoMesh.rotation.x) * relax;
      this.torsoMesh.rotation.y += (-swing * (isFast ? 0.14 : 0.08) - this.torsoMesh.rotation.y) * relax;
      this.torsoMesh.rotation.z += (swing * 0.035 - this.torsoMesh.rotation.z) * relax;

      this.leftArm.rotation.z += (-0.06 - this.leftArm.rotation.z) * relax;
      this.rightArm.rotation.z += (0.06 - this.rightArm.rotation.z) * relax;

      if (mode === 'carry') {
        this.leftArm.rotation.x = -1.02 + swing * 0.06;
        this.rightArm.rotation.x = -1.02 - swing * 0.06;
      } else if (mode === 'phone') {
        this.leftArm.rotation.x = -swing * 0.58;
        this.rightArm.rotation.x = -0.88;
      } else if (mode === 'flee') {
        this.leftArm.rotation.x = -0.85 - swing * 0.72;
        this.rightArm.rotation.x = -0.85 + swing * 0.72;
      } else {
        this.leftArm.rotation.x = -swing * armAmp;
        this.rightArm.rotation.x = swing * armAmp;
      }
    } else {
      // Smooth grounded idle breathing + relaxed athletic posture
      this.leftLeg.rotation.x *= 1 - relax;
      this.rightLeg.rotation.x *= 1 - relax;
      this.torsoMesh.rotation.x *= 1 - relax;
      this.torsoMesh.rotation.y *= 1 - relax;
      this.torsoMesh.rotation.z += (Math.sin(simTime * 1.1) * 0.015 - this.torsoMesh.rotation.z) * relax;
      this.torsoMesh.position.y = Math.sin(simTime * 2.2) * 0.007;

      this.leftArm.rotation.z += (-0.05 - this.leftArm.rotation.z) * relax;
      this.rightArm.rotation.z += (0.05 - this.rightArm.rotation.z) * relax;

      const targetL = mode === 'carry' ? -1.02 : -0.06;
      const targetR = mode === 'carry' ? -1.02 : mode === 'phone' ? -0.88 : -0.06;
      this.leftArm.rotation.x += (targetL - this.leftArm.rotation.x) * relax;
      this.rightArm.rotation.x += (targetR - this.rightArm.rotation.x) * relax;
    }
    this.body.position.y = -Math.min(this.soleHeight(this.leftLeg), this.soleHeight(this.rightLeg));
  }

  private soleHeight(leg: THREE.Mesh) {
    // Lowest heel/toe of the box sole after rotation about the hip.
    const angle = leg.rotation.x;
    const z = angle >= 0 ? 0.096 : -0.036;
    return leg.position.y - 0.4565 * leg.scale.y * Math.cos(angle) - z * Math.sin(angle);
  }

  dispose() {
    this.torsoMesh.geometry.dispose();
    this.leftArm.geometry.dispose();
    this.rightArm.geometry.dispose();
    this.leftLeg.geometry.dispose();
    this.rightLeg.geometry.dispose();
    this.material.dispose();
    (this.contactShadow.material as THREE.Material).dispose();
  }
}
