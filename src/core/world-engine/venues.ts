import * as THREE from 'three';
import { batchRigid } from './batch-rigid';
import type { CityCollider } from './miami-map';
import {
  groundHeight,
  surfaceHeight,
  type VenueId,
  VENUES,
  venueById,
} from './world-layout';

/**
 * Themed game venues: each one is a landmark site on the open-world map that
 * hosts one of the platform's game zones (see WORLD_ZONES). Walking into the
 * portal ring in front of the landmark opens that zone's game feed.
 *
 *  plaza   – Downtown crystal plaza (trending / AI create)
 *  beach   – legacy harbour pier & boathouse (casual / puzzle)
 *  racing  – Neon Speedway oval with grandstand (racing / sports)
 *  forest  – Pine camp in the Sierra foothills (adventure / RPG / sim)
 *  airport – Starport runway, tower & hangars (action / strategy)
 *  ski     – Sierra Blanca ski resort with chairlift (ski / winter sports)
 */

export interface VenueBuild {
  root: THREE.Group;
  colliders: CityCollider[];
  /** Emissive materials that should glow at night. */
  neon: THREE.MeshStandardMaterial[];
  update: (dt: number, t: number, night: number) => void;
  dispose: () => void;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(
  color: string,
  opts: Partial<THREE.MeshStandardMaterialParameters> = {}
): THREE.MeshStandardMaterial {
  const key = `${color}|${JSON.stringify(opts)}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...opts });
    matCache.set(key, m);
  }
  return m;
}

function glow(color: string, emissive: string, intensity = 0.6) {
  return mat(color, {
    emissive: new THREE.Color(emissive),
    emissiveIntensity: intensity,
    roughness: 0.35,
  });
}

function box(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  m: THREE.Material,
  x: number,
  y: number,
  z: number,
  ry = 0
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y + h / 2, z);
  mesh.rotation.y = ry;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function cyl(
  parent: THREE.Object3D,
  rTop: number,
  rBot: number,
  h: number,
  m: THREE.Material,
  x: number,
  y: number,
  z: number,
  seg = 16
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(rTop, rBot, h, seg),
    m
  );
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** A-frame cabin / chalet: walls + steep gable roof, door facing +Z (rotated by ry). */
function aFrame(
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  h: number,
  ry: number,
  wall: THREE.Material,
  roof: THREE.Material
) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  box(g, w, h * 0.45, d, wall, 0, 0, 0);
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 - 0.5, 0);
  shape.lineTo(0, h * 0.65);
  shape.lineTo(w / 2 + 0.5, 0);
  shape.lineTo(-w / 2 - 0.5, 0);
  const roofGeo = new THREE.ExtrudeGeometry(shape, {
    depth: d + 1,
    bevelEnabled: false,
  });
  roofGeo.translate(0, h * 0.45, -d / 2 - 0.5);
  const r = new THREE.Mesh(roofGeo, roof);
  r.castShadow = true;
  g.add(r);
  box(g, w * 0.22, h * 0.32, 0.1, mat('#3b2a1e'), 0, 0, d / 2 + 0.02); // door
  box(
    g,
    w * 0.25,
    h * 0.14,
    0.1,
    glow('#ffd79a', '#ffb24d', 0.2),
    -w * 0.3,
    h * 0.16,
    d / 2 + 0.02
  );
  box(
    g,
    w * 0.25,
    h * 0.14,
    0.1,
    glow('#ffd79a', '#ffb24d', 0.2),
    w * 0.3,
    h * 0.16,
    d / 2 + 0.02
  );
  parent.add(g);
  return g;
}

function collider(
  id: string,
  cx: number,
  cz: number,
  hw: number,
  hd: number,
  h: number
): CityCollider {
  return {
    id,
    minX: cx - hw,
    maxX: cx + hw,
    minZ: cz - hd,
    maxZ: cz + hd,
    height: h,
    kind: 'prop',
  };
}

// ---------------------------------------------------------------------------
// Individual venues
// ---------------------------------------------------------------------------

function buildPlaza(): VenueBuild {
  const v = venueById('plaza');
  const y0 = groundHeight(v.cx, v.cz);
  const root = new THREE.Group();
  const stat = new THREE.Group();
  root.add(stat);
  const colliders: CityCollider[] = [];

  // Paved square + three glowing stepped rings
  const paving = new THREE.Mesh(
    new THREE.CircleGeometry(34, 48),
    mat('#d8cfc0', { roughness: 0.9 })
  );
  paving.rotation.x = -Math.PI / 2;
  paving.position.set(v.cx, y0 + 0.06, v.cz);
  paving.receiveShadow = true;
  stat.add(paving);
  const ringGlow = glow('#bff6ff', '#22d3ee', 0.5);
  const stone = mat('#ece6da', { roughness: 0.7 });
  for (let k = 0; k < 3; k++) {
    const r = 14 - k * 4;
    cyl(stat, r, r + 0.3, 0.45, stone, v.cx, y0 + k * 0.45, v.cz, 40);
    const edge = new THREE.Mesh(
      new THREE.TorusGeometry(r + 0.05, 0.08, 6, 48),
      ringGlow
    );
    edge.rotation.x = Math.PI / 2;
    edge.position.set(v.cx, y0 + (k + 1) * 0.45, v.cz);
    stat.add(edge);
  }
  // Four fountains with palms
  const water = glow('#7fe3f5', '#0ea5e9', 0.15);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const fx = v.cx + Math.cos(a) * 24;
    const fz = v.cz + Math.sin(a) * 24;
    cyl(stat, 3, 3.2, 0.7, stone, fx, y0, fz, 24);
    cyl(stat, 2.6, 2.6, 0.1, water, fx, y0 + 0.62, fz, 24);
    cyl(stat, 0.3, 0.4, 2.2, stone, fx, y0 + 0.7, fz, 8);
    colliders.push(collider(`plaza-fountain-${k}`, fx, fz, 3, 3, 1));
  }
  colliders.push(collider('plaza-steps', v.cx, v.cz, 8, 8, 1.4));

  // AI Genesis crystal: a floating, slowly rotating faceted spire
  const crystalMat = glow('#c4b5fd', '#8b5cf6', 0.9);
  crystalMat.transparent = true;
  crystalMat.opacity = 0.92;
  crystalMat.metalness = 0.2;
  crystalMat.roughness = 0.1;
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(3.2, 0),
    crystalMat
  );
  crystal.scale.set(1, 3.2, 1);
  crystal.position.set(v.cx, y0 + 14, v.cz);
  crystal.castShadow = true;
  root.add(crystal);
  const halo = new THREE.Mesh(
    new THREE.TorusGeometry(5.5, 0.12, 8, 64),
    ringGlow
  );
  halo.position.copy(crystal.position);
  root.add(halo);

  batchRigid(stat, true);
  return {
    root,
    colliders,
    neon: [ringGlow, crystalMat],
    update: (dt, t) => {
      crystal.rotation.y += dt * 0.35;
      crystal.position.y = y0 + 14 + Math.sin(t * 0.8) * 0.8;
      halo.position.y = crystal.position.y;
      halo.rotation.x = Math.PI / 2 + Math.sin(t * 0.6) * 0.25;
      halo.rotation.y = t * 0.4;
    },
    dispose: () => {},
  };
}

function buildRacing(): VenueBuild {
  const v = venueById('racing');
  const y0 = groundHeight(v.cx, v.cz);
  const root = new THREE.Group();
  const stat = new THREE.Group();
  root.add(stat);
  const colliders: CityCollider[] = [];

  const R = 30; // turn radius (centre line)
  const L = 50; // half straight length
  const W = 9; // track width
  // Oval ribbon (centre line param s in [0,1))
  const oval = (s: number, off: number): [number, number] => {
    const perim = 4 * L + 2 * Math.PI * R;
    let d = s * perim;
    // south straight (z = cz + R), heading -x → +x
    if (d < 2 * L) return [v.cx - L + d, v.cz + R + off];
    d -= 2 * L;
    if (d < Math.PI * R) {
      const a = Math.PI / 2 - d / R;
      return [
        v.cx + L + Math.cos(a) * (R + off),
        v.cz + Math.sin(a) * (R + off),
      ];
    }
    d -= Math.PI * R;
    if (d < 2 * L) return [v.cx + L - d, v.cz - R - off];
    d -= 2 * L;
    const a = -Math.PI / 2 - d / R;
    return [v.cx - L + Math.cos(a) * (R + off), v.cz + Math.sin(a) * (R + off)];
  };
  const N = 160;
  // Non-indexed strips so each band keeps its own flat colour
  const pos: number[] = [];
  const col: number[] = [];
  const asphalt = new THREE.Color('#2f2f33');
  const kerbR = new THREE.Color('#d7263d');
  const kerbW = new THREE.Color('#f1f1f1');
  const bands: Array<[number, number, 'kerb' | 'asphalt']> = [
    [-W / 2 - 1.2, -W / 2, 'kerb'],
    [-W / 2, W / 2, 'asphalt'],
    [W / 2, W / 2 + 1.2, 'kerb'],
  ];
  for (let i = 0; i < N; i++) {
    const s0 = i / N;
    const s1 = (i + 1) / N;
    for (const [o0, o1, kind] of bands) {
      const [ax, az] = oval(s0, o0);
      const [bx, bz] = oval(s0, o1);
      const [cx, cz] = oval(s1, o0);
      const [dx, dz] = oval(s1, o1);
      const y = y0 + 0.09;
      pos.push(
        ax,
        y,
        az,
        cx,
        y,
        cz,
        bx,
        y,
        bz,
        bx,
        y,
        bz,
        cx,
        y,
        cz,
        dx,
        y,
        dz
      );
      const color =
        kind === 'asphalt'
          ? asphalt
          : Math.floor(i / 2) % 2 === 0
            ? kerbR
            : kerbW;
      for (let k = 0; k < 6; k++) col.push(color.r, color.g, color.b);
    }
  }
  const trackGeo = new THREE.BufferGeometry();
  trackGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  trackGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  trackGeo.computeVertexNormals();
  const track = new THREE.Mesh(
    trackGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    })
  );
  track.receiveShadow = true;
  root.add(track);

  // Start/finish line
  const chequer = box(
    stat,
    0.8,
    0.02,
    W,
    mat('#ffffff'),
    v.cx,
    y0 + 0.1,
    v.cz + R
  );
  chequer.castShadow = false;

  // Neon start arch over the south straight
  const pink = glow('#ff9ad2', '#ff2e93', 0.9);
  const cyan = glow('#9cf6ff', '#00e5ff', 0.9);
  const dark = mat('#1f2430', { metalness: 0.5, roughness: 0.4 });
  for (const dz of [-W / 2 - 1.6, W / 2 + 1.6]) {
    box(stat, 1, 8, 1, dark, v.cx, y0, v.cz + R + dz);
    colliders.push(
      collider(`arch-leg-${dz}`, v.cx, v.cz + R + dz, 0.6, 0.6, 8)
    );
  }
  box(stat, 1.4, 1.6, W + 4.6, dark, v.cx, y0 + 7.2, v.cz + R);
  box(stat, 1.5, 0.25, W + 4.8, pink, v.cx, y0 + 8.6, v.cz + R);
  box(stat, 1.5, 0.25, W + 4.8, cyan, v.cx, y0 + 7.1, v.cz + R);

  // Grandstand on the north side + floodlight masts
  const stand = new THREE.Group();
  const seat = mat('#3b4252');
  for (let r = 0; r < 6; r++) {
    box(
      stand,
      70,
      0.9,
      1.6,
      r % 2 ? seat : mat('#ff4f9a'),
      0,
      r * 0.9,
      -r * 1.6
    );
  }
  box(stand, 72, 0.3, 11, mat('#e5e7eb'), 0, 7.6, -4.5);
  stand.position.set(v.cx, y0, v.cz - R - W / 2 - 4);
  stat.add(stand);
  colliders.push(
    collider('grandstand', v.cx, v.cz - R - W / 2 - 8.5, 36, 5.5, 8)
  );
  const lamp = glow('#fff7dd', '#ffd27a', 0.3);
  for (const lx of [-L - R * 0.6, L + R * 0.6]) {
    for (const lz of [-R - 10, R + 10]) {
      cyl(stat, 0.25, 0.35, 18, dark, v.cx + lx, y0, v.cz + lz, 8);
      box(stat, 3, 1.2, 1, lamp, v.cx + lx, y0 + 18, v.cz + lz);
      colliders.push(
        collider(`mast-${lx}-${lz}`, v.cx + lx, v.cz + lz, 0.5, 0.5, 18)
      );
    }
  }

  // Racing cars lapping the oval (simple neon-trimmed bodies)
  const racers: Array<{
    g: THREE.Group;
    s: number;
    speed: number;
    lane: number;
  }> = [];
  const bodies = ['#ff4fa3', '#22e5d6', '#ffd166', '#7c5cff', '#ff7a59'];
  for (let k = 0; k < bodies.length; k++) {
    const g = new THREE.Group();
    box(
      g,
      1.1,
      0.42,
      2.4,
      mat(bodies[k], { metalness: 0.5, roughness: 0.3 }),
      0,
      0.18,
      0
    );
    box(
      g,
      0.9,
      0.3,
      1.0,
      mat('#111827', { metalness: 0.4, roughness: 0.2 }),
      0,
      0.6,
      -0.15
    );
    box(g, 1.2, 0.08, 0.35, dark, 0, 0.72, -1.1);
    for (const [wx, wz] of [
      [-0.58, 0.8],
      [0.58, 0.8],
      [-0.58, -0.8],
      [0.58, -0.8],
    ]) {
      const w = cyl(g, 0.24, 0.24, 0.22, mat('#111'), wx, 0, wz, 10);
      w.rotation.z = Math.PI / 2;
      w.position.y = 0.24;
    }
    root.add(g);
    racers.push({
      g,
      s: k / bodies.length,
      speed: 0.042 + k * 0.0035,
      lane: (k % 2 ? 1 : -1) * 2,
    });
  }

  batchRigid(stat, true);
  return {
    root,
    colliders,
    neon: [pink, cyan, lamp],
    update: (dt) => {
      for (const r of racers) {
        r.s = (r.s + r.speed * dt) % 1;
        const [x, z] = oval(r.s, r.lane);
        const [nx, nz] = oval((r.s + 0.002) % 1, r.lane);
        r.g.position.set(x, y0 + 0.1, z);
        r.g.rotation.y = Math.atan2(nx - x, nz - z);
      }
    },
    dispose: () => {
      trackGeo.dispose();
      (track.material as THREE.Material).dispose();
    },
  };
}

function buildForest(): VenueBuild {
  const v = venueById('forest');
  const y0 = groundHeight(v.cx, v.cz);
  const root = new THREE.Group();
  const stat = new THREE.Group();
  root.add(stat);
  const colliders: CityCollider[] = [];
  const wood = mat('#8b5a33');
  const roof = mat('#3f5a3a');

  // Cabins around the clearing
  const cabins: Array<[number, number, number]> = [
    [-18, -14, 0.5],
    [16, -16, -0.5],
    [-22, 10, 2.3],
    [22, 12, -2.2],
  ];
  for (const [dx, dz, ry] of cabins) {
    const x = v.cx + dx;
    const z = v.cz + dz;
    aFrame(stat, x, groundHeight(x, z), z, 6, 7, 7, ry, wood, roof);
    colliders.push(collider(`cabin-${dx}`, x, z, 4.2, 4.2, 6));
  }
  // Campfire ring with log seats
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const st = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.35, 0),
      mat('#777069')
    );
    st.position.set(
      v.cx + Math.cos(a) * 1.4,
      y0 + 0.2,
      v.cz + Math.sin(a) * 1.4
    );
    stat.add(st);
  }
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    const log = cyl(
      stat,
      0.35,
      0.35,
      3.2,
      wood,
      v.cx + Math.cos(a) * 4.5,
      y0 + 0.35,
      v.cz + Math.sin(a) * 4.5,
      8
    );
    log.rotation.set(Math.PI / 2, 0, a + Math.PI / 2);
  }
  // Flag pole + banner
  cyl(
    stat,
    0.08,
    0.1,
    9,
    mat('#9ca3af', { metalness: 0.6 }),
    v.cx + 8,
    y0,
    v.cz + 18,
    6
  );
  const banner = box(
    root,
    0.05,
    1.4,
    2.4,
    glow('#34d399', '#059669', 0.3),
    v.cx + 8,
    y0 + 7.3,
    v.cz + 19.3
  );

  // Pines around the clearing
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.3, 2.4, 6);
  trunkGeo.translate(0, 1.2, 0);
  const coneGeo = new THREE.ConeGeometry(2.2, 6.5, 8);
  coneGeo.translate(0, 5.2, 0);
  const trees = 46;
  const trunks = new THREE.InstancedMesh(trunkGeo, mat('#5a3f2b'), trees);
  const cones = new THREE.InstancedMesh(coneGeo, mat('#2c5530'), trees);
  const d = new THREE.Object3D();
  for (let i = 0; i < trees; i++) {
    const a = (i / trees) * Math.PI * 2 + (i % 3) * 0.13;
    const r = 30 + (i % 5) * 4;
    const x = v.cx + Math.cos(a) * r;
    const z = v.cz + Math.sin(a) * r * 0.9;
    if (Math.hypot(x - v.x, z - v.z) < 9) continue;
    d.position.set(x, groundHeight(x, z) - 0.1, z);
    d.scale.setScalar(0.9 + ((i * 37) % 10) / 20);
    d.rotation.y = i;
    d.updateMatrix();
    trunks.setMatrixAt(i, d.matrix);
    cones.setMatrixAt(i, d.matrix);
  }
  for (const m of [trunks, cones]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.computeBoundingSphere();
    root.add(m);
  }

  // Fire: flickering emissive flames + warm point light
  const flameMat = glow('#ffb347', '#ff6a00', 2.2);
  const flames: THREE.Mesh[] = [];
  for (let k = 0; k < 3; k++) {
    const f = new THREE.Mesh(
      new THREE.ConeGeometry(0.45 - k * 0.1, 1.5 + k * 0.3, 7),
      flameMat
    );
    f.position.set(v.cx + (k - 1) * 0.25, y0 + 0.8, v.cz + (k % 2) * 0.2);
    root.add(f);
    flames.push(f);
  }
  const fireLight = new THREE.PointLight('#ff8a3d', 6, 22, 1.6);
  fireLight.position.set(v.cx, y0 + 1.6, v.cz);
  root.add(fireLight);

  batchRigid(stat, true);
  return {
    root,
    colliders,
    neon: [],
    update: (_dt, t, night) => {
      for (let k = 0; k < flames.length; k++) {
        const s =
          1 + Math.sin(t * (9 + k * 3.1)) * 0.12 + Math.sin(t * 23 + k) * 0.06;
        flames[k].scale.set(1, s, 1);
      }
      fireLight.intensity =
        (2.5 + night * 10) *
        (0.85 + Math.sin(t * 17) * 0.1 + Math.sin(t * 7.3) * 0.08);
      flameMat.emissiveIntensity = 1.6 + night * 1.6;
      banner.rotation.y = Math.sin(t * 1.7) * 0.15;
    },
    dispose: () => {
      trunkGeo.dispose();
      coneGeo.dispose();
      trunks.dispose();
      cones.dispose();
      fireLight.dispose();
    },
  };
}

function buildAirport(): VenueBuild {
  const v = venueById('airport');
  const y0 = groundHeight(v.cx, v.cz);
  const root = new THREE.Group();
  const stat = new THREE.Group();
  root.add(stat);
  const colliders: CityCollider[] = [];

  const len = v.hx * 2 - 16;
  const runway = new THREE.Mesh(
    new THREE.PlaneGeometry(len, 16),
    new THREE.MeshStandardMaterial({
      color: '#3a3b3f',
      roughness: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    })
  );
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(v.cx, y0 + 0.08, v.cz);
  runway.receiveShadow = true;
  root.add(runway);
  const paint = mat('#f2f2ee');
  for (let x = -len / 2 + 14; x < len / 2 - 14; x += 12) {
    const dash = box(stat, 6, 0.02, 0.5, paint, v.cx + x, y0 + 0.09, v.cz);
    dash.castShadow = false;
  }
  for (const end of [-1, 1]) {
    for (let k = -3; k <= 3; k++) {
      const s = box(
        stat,
        5,
        0.02,
        0.9,
        paint,
        v.cx + end * (len / 2 - 5),
        y0 + 0.09,
        v.cz + k * 1.8
      );
      s.castShadow = false;
    }
  }
  // Edge lights
  const lightMat = glow('#bfe3ff', '#3b82f6', 0.6);
  const lightGeo = new THREE.BoxGeometry(0.4, 0.3, 0.4);
  const count = Math.floor(len / 8) * 2;
  const lights = new THREE.InstancedMesh(lightGeo, lightMat, count);
  const d = new THREE.Object3D();
  let n = 0;
  for (let x = -len / 2; x <= len / 2 && n < count - 1; x += 8) {
    for (const sz of [-8.6, 8.6]) {
      d.position.set(v.cx + x, y0 + 0.15, v.cz + sz);
      d.updateMatrix();
      lights.setMatrixAt(n++, d.matrix);
    }
  }
  lights.count = n;
  root.add(lights);

  // Control tower with rotating radar
  const tx = v.x + 8;
  const tz = v.z - 52;
  const tY = groundHeight(tx, tz);
  const concrete = mat('#e4e0d6');
  cyl(stat, 2.2, 2.8, 22, concrete, tx, tY, tz, 12);
  cyl(stat, 4.2, 3.2, 4, glow('#7dd3fc', '#0ea5e9', 0.25), tx, tY + 22, tz, 12);
  cyl(stat, 4.6, 4.6, 0.6, concrete, tx, tY + 26, tz, 12);
  colliders.push(collider('tower', tx, tz, 3, 3, 27));
  const radar = new THREE.Group();
  box(
    radar,
    5,
    1.2,
    0.3,
    mat('#e5e7eb', { metalness: 0.6, roughness: 0.3 }),
    0,
    0,
    0
  );
  cyl(radar, 0.15, 0.15, 1.2, mat('#6b7280'), 0, -1.2, 0, 6);
  radar.position.set(tx, tY + 27.6, tz);
  root.add(radar);

  // Hangars (blue & white) + terminal
  const blue = mat('#2563eb', { metalness: 0.3, roughness: 0.5 });
  const white = mat('#f3f4f6', { metalness: 0.2, roughness: 0.6 });
  for (let k = 0; k < 3; k++) {
    const hx = v.cx - 70 + k * 34;
    const hz = v.cz - 30;
    const hy = groundHeight(hx, hz);
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(9, 9, 24, 20, 1, false, 0, Math.PI),
      k % 2 ? white : blue
    );
    shell.rotation.set(0, 0, Math.PI / 2);
    shell.rotation.order = 'ZYX';
    shell.rotation.set(Math.PI / 2, 0, Math.PI / 2);
    shell.position.set(hx, hy, hz);
    shell.castShadow = true;
    stat.add(shell);
    box(stat, 17.6, 7, 0.3, mat('#4b5563'), hx, hy, hz + 11.9);
    colliders.push(collider(`hangar-${k}`, hx, hz, 9, 12, 9));
  }
  const termX = v.x - 40;
  const termZ = v.z - 2;
  const termY = groundHeight(termX, termZ);
  box(stat, 30, 6, 10, white, termX, termY, termZ);
  box(
    stat,
    30.4,
    2.4,
    10.4,
    glow('#93c5fd', '#2563eb', 0.15),
    termX,
    termY + 6,
    termZ
  );
  colliders.push(collider('terminal', termX, termZ, 15, 5, 8.4));

  // Aircraft: one parked, one circling the plains
  const makePlane = (color: string) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 0.7, 14, 12),
      mat(color, { metalness: 0.3, roughness: 0.4 })
    );
    body.rotation.x = Math.PI / 2;
    g.add(body);
    const nose = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 12, 8),
      mat(color)
    );
    nose.position.z = 7;
    g.add(nose);
    const wing = new THREE.Mesh(
      new THREE.BoxGeometry(16, 0.25, 2.6),
      mat('#d1d5db', { metalness: 0.4 })
    );
    g.add(wing);
    const tail = new THREE.Mesh(
      new THREE.BoxGeometry(5, 0.2, 1.4),
      mat('#d1d5db')
    );
    tail.position.z = -6.4;
    g.add(tail);
    const fin = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 2.8, 1.8),
      mat('#ff4fa3')
    );
    fin.position.set(0, 1.4, -6.2);
    g.add(fin);
    g.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
    return g;
  };
  const parked = makePlane('#f8fafc');
  parked.position.set(v.cx + 30, y0 + 1.4, v.cz - 22);
  parked.rotation.y = Math.PI / 2;
  root.add(parked);
  colliders.push(collider('parked-plane', v.cx + 30, v.cz - 22, 7.5, 8, 3));
  const flyer = makePlane('#fde68a');
  flyer.scale.setScalar(1.3);
  root.add(flyer);

  batchRigid(stat, true);
  return {
    root,
    colliders,
    neon: [lightMat],
    update: (dt, t) => {
      radar.rotation.y += dt * 1.6;
      const a = t * 0.06;
      const rx = v.cx + Math.cos(a) * 190;
      const rz = v.cz + Math.sin(a) * 140;
      flyer.position.set(rx, y0 + 70 + Math.sin(t * 0.3) * 6, rz);
      flyer.rotation.set(0, -a, 0.35);
      flyer.rotateY(Math.PI);
    },
    dispose: () => {
      lightGeo.dispose();
      lights.dispose();
      runway.geometry.dispose();
      (runway.material as THREE.Material).dispose();
    },
  };
}

/** Lift line used by the ski resort (also exported so the engine can place skiers). */
export const SKI_LIFT = { x: -400, zBase: -792, zTop: -878 };

function buildSki(): VenueBuild {
  const v = venueById('ski');
  const y0 = groundHeight(v.cx, v.cz);
  const root = new THREE.Group();
  const stat = new THREE.Group();
  root.add(stat);
  const colliders: CityCollider[] = [];
  const timber = mat('#7a4a2a');
  const roofRed = mat('#a63d2c');

  // Base lodge (big chalet) + rental hut
  const lx = v.cx - 18;
  const lz = v.cz - 8;
  aFrame(stat, lx, groundHeight(lx, lz), lz, 14, 12, 12, 0, timber, roofRed);
  colliders.push(collider('ski-lodge', lx, lz, 8, 7, 10));
  const hx = v.cx + 22;
  const hz = v.cz - 2;
  aFrame(stat, hx, groundHeight(hx, hz), hz, 6, 6, 6, -0.3, timber, roofRed);
  colliders.push(collider('ski-rental', hx, hz, 4, 4, 5));
  // Big sign
  const signMat = glow('#e0f2fe', '#38bdf8', 0.5);
  box(stat, 12, 2, 0.4, signMat, v.cx, y0 + 4, v.cz + 16);
  for (const sx of [-5.5, 5.5]) {
    box(stat, 0.4, 4, 0.4, timber, v.cx + sx, y0, v.cz + 16);
  }

  // Chairlift: towers up the slope, cable, moving chairs
  const steel = mat('#6b7280', { metalness: 0.6, roughness: 0.4 });
  const base = new THREE.Vector3(
    SKI_LIFT.x,
    groundHeight(SKI_LIFT.x, SKI_LIFT.zBase) + 6,
    SKI_LIFT.zBase
  );
  const top = new THREE.Vector3(
    SKI_LIFT.x,
    groundHeight(SKI_LIFT.x, SKI_LIFT.zTop) + 8,
    SKI_LIFT.zTop
  );
  box(stat, 6, 5, 6, timber, base.x, base.y - 6, base.z);
  box(stat, 6, 5, 6, timber, top.x, top.y - 8, top.z);
  colliders.push(collider('lift-base', base.x, base.z, 3.2, 3.2, 6));
  const towers = 5;
  const cablePts: THREE.Vector3[] = [base.clone()];
  for (let k = 1; k <= towers; k++) {
    const f = k / (towers + 1);
    const z = THREE.MathUtils.lerp(base.z, top.z, f);
    const gy = groundHeight(SKI_LIFT.x, z);
    const straight = THREE.MathUtils.lerp(base.y, top.y, f);
    const ty = Math.max(gy + 9, straight);
    cyl(stat, 0.3, 0.45, ty - gy, steel, SKI_LIFT.x, gy, z, 8);
    box(stat, 5, 0.3, 0.4, steel, SKI_LIFT.x, ty, z);
    cablePts.push(new THREE.Vector3(SKI_LIFT.x, ty, z));
  }
  cablePts.push(top.clone());
  const cableMat = mat('#1f2937');
  for (const side of [-2.2, 2.2]) {
    for (let k = 0; k < cablePts.length - 1; k++) {
      const a = cablePts[k].clone().setX(SKI_LIFT.x + side);
      const b = cablePts[k + 1].clone().setX(SKI_LIFT.x + side);
      const len = a.distanceTo(b);
      const c = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, len, 4),
        cableMat
      );
      c.position.copy(a).add(b).multiplyScalar(0.5);
      c.lookAt(b);
      c.rotateX(Math.PI / 2);
      stat.add(c);
    }
  }
  const cablePath = new THREE.CatmullRomCurve3(cablePts, false, 'centripetal');
  const chairGeo = new THREE.BoxGeometry(1.4, 0.2, 0.7);
  chairGeo.translate(0, -1.6, 0);
  const hangerGeo = new THREE.BoxGeometry(0.06, 1.6, 0.06);
  hangerGeo.translate(0, -0.8, 0);
  const chairs = 14;
  const chairMesh = new THREE.InstancedMesh(
    chairGeo,
    mat('#dc2626'),
    chairs * 2
  );
  const hangerMesh = new THREE.InstancedMesh(hangerGeo, steel, chairs * 2);
  root.add(chairMesh, hangerMesh);

  // Groomed piste ribbons with orange marker poles
  const pistePts: THREE.Vector3[] = [];
  const pisteGeo = new THREE.BufferGeometry();
  const pp: number[] = [];
  const pi: number[] = [];
  const steps = 40;
  const pisteX = (f: number) =>
    SKI_LIFT.x - 18 + Math.sin(f * Math.PI * 2.2) * 10;
  for (let k = 0; k <= steps; k++) {
    const f = k / steps;
    const z = THREE.MathUtils.lerp(SKI_LIFT.zTop + 4, v.cz - 4, f);
    const cx = pisteX(f);
    for (const off of [-5, 5]) {
      const x = cx + off;
      pp.push(x, surfaceHeight(x, z) + 0.08, z);
    }
    pistePts.push(new THREE.Vector3(cx, surfaceHeight(cx, z), z));
    if (k < steps) {
      const a = k * 2;
      pi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  pisteGeo.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
  pisteGeo.setIndex(pi);
  pisteGeo.computeVertexNormals();
  const pisteMat = new THREE.MeshStandardMaterial({
    color: '#f2f7ff',
    roughness: 0.55,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  const piste = new THREE.Mesh(pisteGeo, pisteMat);
  piste.receiveShadow = true;
  root.add(piste);
  const poleMat = glow('#fb923c', '#f97316', 0.3);
  for (let k = 2; k < steps; k += 3) {
    const f = k / steps;
    const z = THREE.MathUtils.lerp(SKI_LIFT.zTop + 4, v.cz - 4, f);
    for (const off of [-6, 6]) {
      const x = pisteX(f) + off;
      box(stat, 0.12, 1.6, 0.12, poleMat, x, surfaceHeight(x, z), z);
    }
  }
  const pisteCurve = new THREE.CatmullRomCurve3(pistePts);

  // Skiers carving down the piste
  const skierBody = new THREE.CapsuleGeometry(0.28, 0.8, 4, 8);
  skierBody.translate(0, 0.75, 0);
  const skiGeo = new THREE.BoxGeometry(0.5, 0.05, 1.8);
  const colors = [
    '#ef4444',
    '#3b82f6',
    '#facc15',
    '#a855f7',
    '#10b981',
    '#f97316',
  ];
  const skiers: Array<{
    body: THREE.Mesh;
    skis: THREE.Mesh;
    f: number;
    speed: number;
    phase: number;
  }> = [];
  for (let k = 0; k < colors.length; k++) {
    const body = new THREE.Mesh(skierBody, mat(colors[k]));
    const skis = new THREE.Mesh(skiGeo, mat('#111827'));
    body.castShadow = true;
    root.add(body, skis);
    skiers.push({
      body,
      skis,
      f: k / colors.length,
      speed: 0.05 + k * 0.006,
      phase: k * 1.7,
    });
  }

  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const d = new THREE.Object3D();
  let liftT = 0;

  batchRigid(stat, true);
  return {
    root,
    colliders,
    neon: [signMat, poleMat],
    update: (dt, t) => {
      liftT = (liftT + dt * 0.012) % 1;
      for (let k = 0; k < chairs; k++) {
        const f = (liftT + k / chairs) % 1;
        for (let side = 0; side < 2; side++) {
          const ff = side === 0 ? f : 1 - f;
          cablePath.getPointAt(ff, tmp);
          d.position.set(SKI_LIFT.x + (side === 0 ? -2.2 : 2.2), tmp.y, tmp.z);
          d.rotation.set(0, 0, 0);
          d.updateMatrix();
          chairMesh.setMatrixAt(k * 2 + side, d.matrix);
          hangerMesh.setMatrixAt(k * 2 + side, d.matrix);
        }
      }
      chairMesh.instanceMatrix.needsUpdate = true;
      hangerMesh.instanceMatrix.needsUpdate = true;
      for (const s of skiers) {
        s.f = (s.f + s.speed * dt) % 1;
        pisteCurve.getPointAt(s.f, tmp);
        pisteCurve.getPointAt(Math.min(1, s.f + 0.01), tmp2);
        const carve = Math.sin(t * 2.2 + s.phase) * 3.2;
        const x = tmp.x + carve;
        const y = surfaceHeight(x, tmp.z);
        const heading = Math.atan2(
          tmp2.x - tmp.x + Math.cos(t * 2.2 + s.phase) * 0.5,
          tmp2.z - tmp.z
        );
        s.body.position.set(x, y + 0.05, tmp.z);
        s.body.rotation.set(0.25, heading, -Math.cos(t * 2.2 + s.phase) * 0.35);
        s.skis.position.set(x, y + 0.06, tmp.z);
        s.skis.rotation.set(0, heading, 0);
      }
    },
    dispose: () => {
      chairGeo.dispose();
      hangerGeo.dispose();
      chairMesh.dispose();
      hangerMesh.dispose();
      pisteGeo.dispose();
      pisteMat.dispose();
      skierBody.dispose();
      skiGeo.dispose();
    },
  };
}

// ---------------------------------------------------------------------------

export function buildVenues(): VenueBuild {
  const root = new THREE.Group();
  root.name = 'game-venues';
  const parts: VenueBuild[] = [
    buildPlaza(),
    buildRacing(),
    buildForest(),
    buildAirport(),
    buildSki(),
  ];
  for (const p of parts) root.add(p.root);
  return {
    root,
    colliders: parts.flatMap((p) => p.colliders),
    neon: parts.flatMap((p) => p.neon),
    update: (dt, t, night) => {
      for (const p of parts) p.update(dt, t, night);
    },
    dispose: () => {
      for (const p of parts) p.dispose();
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      for (const m of matCache.values()) m.dispose();
      matCache.clear();
      root.removeFromParent();
    },
  };
}

/** Ground height at a venue portal (rings & labels sit on it). */
export function venuePortalY(id: VenueId): number {
  const v = VENUES.find((p) => p.id === id);
  return v ? surfaceHeight(v.x, v.z) : 0;
}
