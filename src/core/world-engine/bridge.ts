import * as THREE from 'three';
import { BRIDGE, bridgeDeckY, groundHeight, LANE_OFFSET } from './world-layout';

/**
 * Palmera Key Bridge: a cable-stayed crossing from Ocean Drive to the island.
 * Deck follows bridgeDeckY(); two H-pylons carry fans of stay cables; piers
 * drop to the sea floor. Built as a handful of merged meshes.
 */

export interface BridgeBuild {
  root: THREE.Group;
  lampMaterial: THREE.MeshStandardMaterial;
  cableMaterial: THREE.MeshStandardMaterial;
  dispose: () => void;
}

type Quad = [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];

class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];

  quad([a, b, c, d]: Quad, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
    const n = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(d, a))
      .normalize();
    for (const [p, u, v] of [
      [a, u0, v0],
      [b, u1, v0],
      [c, u1, v1],
      [a, u0, v0],
      [c, u1, v1],
      [d, u0, v1],
    ] as const) {
      this.pos.push(p.x, p.y, p.z);
      this.nrm.push(n.x, n.y, n.z);
      this.uv.push(u, v);
    }
  }

  box(min: THREE.Vector3, max: THREE.Vector3) {
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const [x0, y0, z0] = [min.x, min.y, min.z];
    const [x1, y1, z1] = [max.x, max.y, max.z];
    this.quad([V(x0, y0, z1), V(x1, y0, z1), V(x1, y1, z1), V(x0, y1, z1)]);
    this.quad([V(x1, y0, z0), V(x0, y0, z0), V(x0, y1, z0), V(x1, y1, z0)]);
    this.quad([V(x1, y0, z1), V(x1, y0, z0), V(x1, y1, z0), V(x1, y1, z1)]);
    this.quad([V(x0, y0, z0), V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0)]);
    this.quad([V(x0, y1, z1), V(x1, y1, z1), V(x1, y1, z0), V(x0, y1, z0)]);
    this.quad([V(x0, y0, z0), V(x1, y0, z0), V(x1, y0, z1), V(x0, y0, z1)]);
  }

  /** Thin square beam between two points (for cables). */
  beam(a: THREE.Vector3, b: THREE.Vector3, r: number) {
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const side = new THREE.Vector3().crossVectors(
      dir,
      new THREE.Vector3(0, 0, 1)
    );
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize().multiplyScalar(r);
    const up = new THREE.Vector3()
      .crossVectors(side, dir)
      .normalize()
      .multiplyScalar(r);
    const corners = [
      side.clone().add(up),
      side.clone().sub(up),
      side.clone().negate().sub(up),
      side.clone().negate().add(up),
    ];
    for (let i = 0; i < 4; i++) {
      const c0 = corners[i];
      const c1 = corners[(i + 1) % 4];
      this.quad([
        a.clone().add(c0),
        a.clone().add(c1),
        b.clone().add(c1),
        b.clone().add(c0),
      ]);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    return g;
  }
}

function deckTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  ctx.fillStyle = '#3d3d40';
  ctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 3000; i++) {
    const g = 45 + Math.random() * 35;
    ctx.fillStyle = `rgba(${g},${g},${g},0.5)`;
    ctx.fillRect(Math.random() * 128, Math.random() * 256, 1.5, 1.5);
  }
  // Two lanes per direction + double yellow
  const W = 128;
  ctx.fillStyle = '#e2b53a';
  ctx.fillRect(W / 2 - 4, 0, 3, 256);
  ctx.fillRect(W / 2 + 1, 0, 3, 256);
  ctx.fillStyle = 'rgba(240,240,235,0.9)';
  for (let y = 0; y < 256; y += 64) {
    ctx.fillRect(W * 0.27, y, 3, 34);
    ctx.fillRect(W * 0.73 - 3, y, 3, 34);
  }
  ctx.fillRect(W * 0.06, 0, 3, 256);
  ctx.fillRect(W * 0.94 - 3, 0, 3, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function buildBridge(): BridgeBuild {
  const root = new THREE.Group();
  root.name = 'palmera-key-bridge';
  const hw = BRIDGE.halfWidth;
  const z0 = BRIDGE.z - hw;
  const z1 = BRIDGE.z + hw;
  const step = 3;

  const deck = new Builder();
  const concrete = new Builder();
  const steel = new Builder();
  const cables = new Builder();

  // Deck surface + girder skirt + parapets
  for (let x = BRIDGE.x0; x < BRIDGE.x1; x += step) {
    const xa = x;
    const xb = Math.min(BRIDGE.x1, x + step);
    const ya = bridgeDeckY(xa) + 0.06;
    const yb = bridgeDeckY(xb) + 0.06;
    const V = (px: number, py: number, pz: number) =>
      new THREE.Vector3(px, py, pz);
    // Texture u across (z), v along (x)
    deck.quad(
      [V(xa, ya, z1), V(xa, ya, z0), V(xb, yb, z0), V(xb, yb, z1)],
      0,
      xa / 14,
      1,
      xb / 14
    );
    // Box girder sides & soffit
    const gd = 1.6;
    concrete.quad([
      V(xa, ya - gd, z1 + 0.3),
      V(xb, yb - gd, z1 + 0.3),
      V(xb, yb, z1 + 0.3),
      V(xa, ya, z1 + 0.3),
    ]);
    concrete.quad([
      V(xb, yb - gd, z0 - 0.3),
      V(xa, ya - gd, z0 - 0.3),
      V(xa, ya, z0 - 0.3),
      V(xb, yb, z0 - 0.3),
    ]);
    concrete.quad([
      V(xa, ya - gd, z0 - 0.3),
      V(xb, yb - gd, z0 - 0.3),
      V(xb, yb - gd, z1 + 0.3),
      V(xa, ya - gd, z1 + 0.3),
    ]);
    // Parapet walls with a steel top rail
    for (const [zi, zo] of [
      [z1, z1 + 0.3],
      [z0 - 0.3, z0],
    ] as const) {
      concrete.quad([
        V(xa, ya, zo),
        V(xb, yb, zo),
        V(xb, yb + 0.75, zo),
        V(xa, ya + 0.75, zo),
      ]);
      concrete.quad([
        V(xb, yb, zi),
        V(xa, ya, zi),
        V(xa, ya + 0.75, zi),
        V(xb, yb + 0.75, zi),
      ]);
      concrete.quad([
        V(xa, ya + 0.75, zo),
        V(xb, yb + 0.75, zo),
        V(xb, yb + 0.75, zi),
        V(xa, ya + 0.75, zi),
      ]);
      steel.beam(
        V(xa, ya + 1.15, (zi + zo) / 2),
        V(xb, yb + 1.15, (zi + zo) / 2),
        0.05
      );
    }
  }

  // Piers down to the sea floor (skip near the pylons, which have their own feet)
  for (let x = BRIDGE.x0 + 18; x < BRIDGE.x1 - 6; x += 20) {
    if (BRIDGE.towers.some((t) => Math.abs(t - x) < 10)) continue;
    const top = bridgeDeckY(x) - 1.5;
    const bottom = Math.min(groundHeight(x, BRIDGE.z) - 1, top - 1);
    if (top - bottom < 1.5) continue;
    for (const pz of [BRIDGE.z - hw * 0.55, BRIDGE.z + hw * 0.55]) {
      concrete.box(
        new THREE.Vector3(x - 0.9, bottom, pz - 0.9),
        new THREE.Vector3(x + 0.9, top, pz + 0.9)
      );
    }
    concrete.box(
      new THREE.Vector3(x - 1.1, top - 1.2, z0),
      new THREE.Vector3(x + 1.1, top, z1)
    );
  }

  // H-pylons + stay cables
  const pylonTop = 62;
  for (const tx of BRIDGE.towers) {
    const deckY = bridgeDeckY(tx);
    const foot = Math.min(groundHeight(tx, BRIDGE.z) - 1, deckY - 4);
    const topY = deckY + pylonTop;
    for (const lz of [z0 - 1.6, z1 + 1.6]) {
      // Legs taper slightly inward toward the top
      const inward = lz < BRIDGE.z ? 1 : -1;
      concrete.box(
        new THREE.Vector3(tx - 1.6, foot, lz - 1.2),
        new THREE.Vector3(tx + 1.6, deckY + pylonTop * 0.55, lz + 1.2)
      );
      concrete.box(
        new THREE.Vector3(
          tx - 1.2,
          deckY + pylonTop * 0.55,
          lz - 0.9 + inward * 0.8
        ),
        new THREE.Vector3(tx + 1.2, topY, lz + 0.9 + inward * 0.8)
      );
    }
    // Cross beams below the deck, mid-height and crown
    for (const y of [deckY - 2.2, deckY + pylonTop * 0.55, topY - 2.5]) {
      concrete.box(
        new THREE.Vector3(tx - 1.3, y - 1, z0 - 2.4),
        new THREE.Vector3(tx + 1.3, y + 1, z1 + 2.4)
      );
    }
    // Aircraft warning light cap
    steel.box(
      new THREE.Vector3(tx - 0.5, topY, BRIDGE.z - 0.5),
      new THREE.Vector3(tx + 0.5, topY + 0.8, BRIDGE.z + 0.5)
    );
    // Fans of cables (both sides, both directions)
    for (const lz of [z0 - 0.9, z1 + 0.9]) {
      for (let k = 1; k <= 9; k++) {
        for (const dir of [-1, 1]) {
          const ax = tx + dir * k * 6.2;
          if (ax < BRIDGE.x0 + 4 || ax > BRIDGE.x1 - 4) continue;
          const anchor = new THREE.Vector3(ax, bridgeDeckY(ax) + 0.9, lz);
          const head = new THREE.Vector3(
            tx + dir * 0.6,
            topY - 3 - k * 2.4,
            lz
          );
          cables.beam(anchor, head, 0.07);
        }
      }
    }
  }

  // Deck lamp posts (shared lamp material is driven by the night cycle)
  const lampHeads = new Builder();
  for (let x = BRIDGE.x0 + 6; x < BRIDGE.x1 - 4; x += 16) {
    const y = bridgeDeckY(x);
    for (const [lz, arm] of [
      [z0 - 0.15, 1.4],
      [z1 + 0.15, -1.4],
    ] as const) {
      steel.box(
        new THREE.Vector3(x - 0.08, y + 0.75, lz - 0.08),
        new THREE.Vector3(x + 0.08, y + 7, lz + 0.08)
      );
      steel.beam(
        new THREE.Vector3(x, y + 6.9, lz),
        new THREE.Vector3(x, y + 6.9, lz + arm),
        0.06
      );
      lampHeads.box(
        new THREE.Vector3(x - 0.3, y + 6.7, lz + arm - 0.35),
        new THREE.Vector3(x + 0.3, y + 6.85, lz + arm + 0.35)
      );
    }
  }

  // Deck, girder and parapet quads are built with mixed winding: render both
  // sides (three.js flips the normal on back faces) so no span is culled.
  const deckMat = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide,
    map: deckTexture(),
    roughness: 0.88,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide,
    color: '#d8d3c8',
    roughness: 0.82,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide,
    color: '#59616a',
    roughness: 0.45,
    metalness: 0.6,
  });
  const cableMaterial = new THREE.MeshStandardMaterial({
    color: '#f3efe6',
    emissive: new THREE.Color('#ffd27a'),
    emissiveIntensity: 0,
    roughness: 0.4,
    metalness: 0.3,
  });
  const lampMaterial = new THREE.MeshStandardMaterial({
    color: '#fff4d6',
    emissive: new THREE.Color('#ffbe66'),
    emissiveIntensity: 0.12,
  });

  const geos: THREE.BufferGeometry[] = [];
  for (const [b, mat, cast, refract] of [
    [deck, deckMat, false, true],
    [concrete, concreteMat, true, true],
    [steel, steelMat, true, false],
    [cables, cableMaterial, false, false],
    [lampHeads, lampMaterial, false, false],
  ] as const) {
    const g = b.build();
    geos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    if (refract) m.layers.enable(11);
    root.add(m);
  }

  return {
    root,
    lampMaterial,
    cableMaterial,
    dispose: () => {
      for (const g of geos) g.dispose();
      deckMat.map?.dispose();
      for (const m of [
        deckMat,
        concreteMat,
        steelMat,
        cableMaterial,
        lampMaterial,
      ])
        m.dispose();
      root.removeFromParent();
    },
  };
}

/** Lane offsets used on the bridge (matches the generic grid). */
export const BRIDGE_LANES = {
  east: BRIDGE.z + LANE_OFFSET,
  west: BRIDGE.z - LANE_OFFSET,
};
