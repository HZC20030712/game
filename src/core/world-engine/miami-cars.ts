import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Point = { x: number; z: number };
type Block = { minX: number; maxX: number; minZ: number; maxZ: number };
type Controls = { throttle: number; steer: number; brake: boolean };
type Driver = 'parked' | 'traffic' | 'police' | 'player';
interface Car extends Point {
  yaw: number;
  vx: number;
  vz: number;
  gear: number;
  slip: number;
  damage: number;
  driver: Driver;
  police: boolean;
  waypoint: number;
  shift: number;
  steering: number;
  pitch: number;
  roll: number;
  speed: number;
}
const clamp = T.MathUtils.clamp;
const ring = [
  { x: -19.64, z: -17.64 },
  { x: -19.64, z: -24.36 },
  { x: -26.36, z: -24.36 },
  { x: -26.36, z: -17.64 },
];
const limits: Block = { minX: -30, maxX: 10, minZ: -28, maxZ: 10 };
const empty: Controls = { throttle: 0, steer: 0, brake: false };
const wheels = [-0.375, 0.375];
const axles = [-0.49, 0.53];
const palette = [
  '#ad3441',
  '#d3a758',
  '#478d9c',
  '#c4c3a8',
  '#2b454f',
  '#e4d6c0',
];

function carAt(
  x: number,
  z: number,
  yaw: number,
  driver: Driver,
  waypoint: number
): Car {
  return {
    x,
    z,
    yaw,
    driver,
    waypoint,
    police: driver === 'police',
    vx: 0,
    vz: 0,
    gear: 1,
    slip: 0,
    damage: 0,
    shift: 0,
    steering: 0,
    pitch: 0,
    roll: 0,
    speed: 0,
  };
}

// One indexed silhouette per fleet; the frame, louvers, chrome and lamps use
// per-vertex pigment. Wheel hubs face outwards across the axle.
function coachwork(body: string, police: boolean, convertible: boolean) {
  const pieces: T.BufferGeometry[] = [];
  function paint(
    g: T.BufferGeometry,
    color: string,
    x: number,
    y: number,
    z: number
  ) {
    const c = new T.Color(color);
    const rgb = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) {
      rgb[i] = c.r;
      rgb[i + 1] = c.g;
      rgb[i + 2] = c.b;
    }
    g.setAttribute('color', new T.BufferAttribute(rgb, 3));
    g.translate(x, y, z);
    pieces.push(g);
  }
  function box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    c: string
  ) {
    paint(new T.BoxGeometry(w, h, d), c, x, y, z);
  }
  function cabin(w: number, profile: number[][], color: string) {
    const sh = new T.Shape(profile.map(([z, y]) => new T.Vector2(-z, y)));
    const g = new T.ExtrudeGeometry(sh, { depth: w, bevelEnabled: false });
    g.rotateY(Math.PI / 2);
    g.translate(-w / 2, 0, 0);
    paint(g, color, 0, 0, 0);
  }
  cabin(
    0.73,
    [
      [-0.83, 0.17],
      [-0.82, 0.31],
      [-0.72, 0.37],
      [0.22, 0.39],
      [0.8, 0.31],
      [0.87, 0.23],
      [0.85, 0.16],
    ],
    body
  );
  if (convertible) {
    cabin(
      0.62,
      [
        [0.16, 0.38],
        [0.16, 0.55],
        [0.2, 0.56],
        [0.39, 0.38],
      ],
      '#455f63'
    );
    box(0.55, 0.035, 0.46, 0, 0.39, -0.075, '#472e26');
    for (const x of [-0.145, 0.145]) {
      box(0.2, 0.17, 0.06, x, 0.47, -0.21, '#956449');
      box(0.13, 0.055, 0.057, x, 0.577, -0.21, '#ab7556');
    }
    box(0.64, 0.027, 0.035, 0, 0.563, 0.178, '#c4c3b4');
  } else {
    cabin(
      0.59,
      [
        [-0.47, 0.35],
        [-0.31, 0.58],
        [0.15, 0.58],
        [0.4, 0.36],
      ],
      '#384d55'
    );
    box(0.61, 0.037, 0.47, 0, 0.588, -0.08, police ? '#dddcd5' : body);
  }
  for (const x of [-0.301, 0.301]) {
    if (!convertible) box(0.025, 0.22, 0.038, x, 0.47, -0.09, body);
    box(0.028, 0.028, 0.86, x * 1.23, 0.31, -0.03, '#d6d3c1');
    box(0.093, 0.048, 0.09, x * 1.22, 0.406, 0.22, body);
    box(0.026, 0.024, 0.084, x * 1.24, 0.345, -0.14, '#bdc2b7');
  }
  for (const z of [-0.82, 0.84]) box(0.77, 0.064, 0.055, 0, 0.18, z, '#b4b3aa');
  box(0.33, 0.08, 0.023, 0, 0.258, 0.846, '#292e2f');
  for (const z of [0.68, 0.64, 0.6])
    box(0.29, 0.009, 0.012, 0, 0.337, z, '#5d5853');
  box(0.15, 0.055, 0.013, 0, 0.248, -0.848, '#c2a665');
  if (police)
    for (const x of [-0.369, 0.369])
      box(0.012, 0.1, 0.43, x, 0.265, -0.02, '#dbd9ca');
  for (const x of wheels)
    for (const z of axles) {
      const tyre = new T.CylinderGeometry(0.137, 0.137, 0.083, 12).rotateZ(
        Math.PI / 2
      );
      paint(tyre, '#232328', x, 0.147, z);
      paint(
        new T.CylinderGeometry(0.083, 0.083, 0.013, 10).rotateZ(Math.PI / 2),
        '#b4ada2',
        x * 1.12,
        0.147,
        z
      );
    }
  for (const x of [-0.245, 0.245]) {
    box(0.17, 0.065, 0.04, x, 0.275, 0.827, '#ffe3ac');
    box(0.2, 0.062, 0.035, x, 0.268, -0.818, '#b62c29');
  }
  if (police) {
    box(0.42, 0.035, 0.11, 0, 0.627, -0.03, '#343538');
    box(0.17, 0.064, 0.1, -0.11, 0.659, -0.03, '#fa483f');
    box(0.17, 0.064, 0.1, 0.11, 0.659, -0.03, '#3176d3');
  }
  const flat = pieces.map((g) => (g.index ? g.toNonIndexed() : g));
  const result = mergeGeometries(flat, false)!;
  new Set([...flat, ...pieces]).forEach((g) => g.dispose());
  return result;
}

export class MiamiCars {
  private readonly cars: Car[] = [
    carAt(-20, -15.9, Math.PI, 'parked', 0),
    carAt(-19.64, -20.9, Math.PI, 'traffic', 1),
    carAt(-25, -24.36, -Math.PI / 2, 'traffic', 2),
    carAt(-26.36, -18.7, 0, 'traffic', 3),
    carAt(-24, -17.64, Math.PI / 2, 'traffic', 0),
    carAt(-20, -24.36, -Math.PI / 2, 'police', 2),
  ];
  private readonly root = new T.Group();
  private readonly meshes: T.Mesh[] = [];
  private readonly material = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.51,
    metalness: 0.22,
  });
  private readonly glow = new T.MeshBasicMaterial({ color: '#ffdfad' });
  private readonly lamps: T.InstancedMesh;
  private readonly matrix = new T.Object3D();
  private playerIndex = -1;
  private pressure = 0;
  private cooldown = 0;
  impact = 0;
  caught = false;
  constructor(
    scene: T.Scene,
    private readonly blocks: Block[]
  ) {
    this.cars.forEach((c, i) => {
      const mesh = new T.Mesh(
        coachwork(palette[i], c.police, i === 0),
        this.material
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.root.add(mesh);
      this.meshes.push(mesh);
    });
    this.lamps = new T.InstancedMesh(
      new T.BoxGeometry(0.164, 0.048, 0.045),
      this.glow,
      this.cars.length * 2
    );
    this.lamps.frustumCulled = false;
    this.root.add(this.lamps);
    scene.add(this.root);
    this.setNight(0);
    this.draw();
  }
  get active() {
    return this.cars[this.playerIndex] ?? null;
  }
  nearestDistance(x: number, z: number) {
    return Math.min(
      ...this.cars
        .filter((c) => !c.police)
        .map((c) => Math.hypot(c.x - x, c.z - z))
    );
  }
  enter(x: number, z: number) {
    if (this.active) return false;
    let best = 1.8;
    this.cars.forEach((c, i) => {
      const d = Math.hypot(c.x - x, c.z - z);
      if (!c.police && d < best) {
        best = d;
        this.playerIndex = i;
      }
    });
    if (!this.active) return false;
    this.cars[this.playerIndex].driver = 'player';
    return true;
  }
  private free(x: number, z: number, r: number) {
    return (
      x >= limits.minX + r &&
      x <= limits.maxX - r &&
      z >= limits.minZ + r &&
      z <= limits.maxZ - r &&
      !this.blocks.some(
        (b) =>
          x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r
      )
    );
  }
  exit(): Point | null {
    const c = this.active;
    if (!c || Math.abs(c.speed) > 2.5) return null;
    for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI, 0]) {
      const x = c.x + Math.sin(c.yaw + a) * 1.25,
        z = c.z + Math.cos(c.yaw + a) * 1.25;
      if (
        !this.free(x, z, 0.2) ||
        this.cars.some((o) => o !== c && Math.hypot(o.x - x, o.z - z) < 0.81)
      )
        continue;
      c.driver = 'parked';
      c.vx = c.vz = c.speed = 0;
      this.playerIndex = -1;
      return { x, z };
    }
    return null;
  }
  repair() {
    if (this.active) this.active.damage = 0;
  }
  setNight(n: number) {
    this.lamps.visible = n > 0.18;
    this.glow.color.setRGB(1.3 + n, 1.06 + n * 0.78, 0.68 + n * 0.54);
  }
  private ai(c: Car, player: Point, wanted: number): Controls {
    if (c.driver === 'parked') return empty;
    let goal = ring[c.waypoint];
    if (Math.hypot(goal.x - c.x, goal.z - c.z) < 1.18) {
      c.waypoint = (c.waypoint + 1) % ring.length;
      goal = ring[c.waypoint];
    }
    const chase = c.police && wanted > 0;
    if (chase) {
      const dest = this.active ?? player;
      // Use the patrol circuit until the path to the target is unobstructed.
      const d = Math.hypot(dest.x - c.x, dest.z - c.z),
        n = Math.ceil(d / 0.48);
      let clear = true;
      for (let j = 1; j < n; j++)
        if (
          !this.free(
            c.x + ((dest.x - c.x) * j) / n,
            c.z + ((dest.z - c.z) * j) / n,
            0.37
          )
        ) {
          clear = false;
          break;
        }
      if (clear) goal = dest;
    }
    const desired = Math.atan2(goal.x - c.x, goal.z - c.z);
    const delta = Math.atan2(
      Math.sin(desired - c.yaw),
      Math.cos(desired - c.yaw)
    );
    const target = (chase ? 6.3 : 2.5) / (1 + Math.abs(delta) * 1.8);
    const blocked = this.cars.some((o) => {
      if (o === c || (chase && o === this.active)) return false;
      const x = o.x - c.x,
        z = o.z - c.z,
        front = x * Math.sin(c.yaw) + z * Math.cos(c.yaw);
      return (
        front > 0 &&
        front < 1.95 &&
        Math.abs(x * Math.cos(c.yaw) - z * Math.sin(c.yaw)) < 0.52
      );
    });
    return {
      throttle: blocked ? 0 : clamp((target - c.speed) * 0.8, -0.32, 1),
      steer: clamp(delta * 2.8, -1, 1),
      brake: blocked,
    };
  }
  private drive(c: Car, dt: number, input: Controls) {
    const hx = Math.sin(c.yaw),
      hz = Math.cos(c.yaw);
    let f = c.vx * hx + c.vz * hz,
      side = c.vx * hz - c.vz * hx;
    const old = f;
    const targetGear =
      1 +
      Number(Math.abs(f) > 2.6) +
      Number(Math.abs(f) > 4.9) +
      Number(Math.abs(f) > 7.2);
    c.shift = Math.max(0, c.shift - dt);
    if (targetGear !== c.gear && !c.shift) {
      c.gear = targetGear;
      c.shift = 0.19;
    }
    const torque = (c.shift > 0 ? 0.34 : 1) * (1 - c.damage * 0.004);
    const thrust =
      input.throttle * (input.throttle * f < 0 ? 8.5 : 5.8) * torque;
    f =
      clamp(f + thrust * dt, -2.8, 9.5) *
      Math.exp(-(0.2 + 0.026 * Math.abs(f) + (input.brake ? 1.05 : 0)) * dt);
    side *= Math.exp(-(input.brake ? 1.35 : 7.7) * dt);
    c.steering += (input.steer - c.steering) * (1 - Math.exp(-8 * dt));
    const turn =
      c.steering *
      clamp(f, -3, 3) *
      (0.86 / (1 + 0.08 * Math.abs(f))) *
      (input.brake ? 1.38 : 1);
    c.yaw += turn * dt;
    c.vx = hx * f + hz * side;
    c.vz = hz * f - hx * side;
    const x = c.x + c.vx * dt,
      z = c.z + c.vz * dt;
    // Front and rear axle volumes prevent driving a long nose through a wall.
    const pass = (xx: number, zz: number) =>
      [-0.47, 0.47].every((off) =>
        this.free(xx + Math.sin(c.yaw) * off, zz + Math.cos(c.yaw) * off, 0.35)
      );
    if (pass(x, c.z)) c.x = x;
    else {
      this.hit(c, Math.abs(c.vx));
      c.vx *= -0.28;
    }
    if (pass(c.x, z)) c.z = z;
    else {
      this.hit(c, Math.abs(c.vz));
      c.vz *= -0.28;
    }
    c.speed = c.vx * Math.sin(c.yaw) + c.vz * Math.cos(c.yaw);
    c.slip = Math.abs(side) + Math.abs(turn * f) * (input.brake ? 0.16 : 0.035);
    c.roll +=
      (clamp(-turn * f * 0.016, -0.095, 0.095) - c.roll) *
      (1 - Math.exp(-7 * dt));
    c.pitch +=
      (clamp(((f - old) / dt) * 0.007, -0.07, 0.07) - c.pitch) *
      (1 - Math.exp(-6 * dt));
  }
  private hit(c: Car, velocity: number) {
    if (velocity < 0.65) return;
    c.damage = Math.min(100, c.damage + velocity * 0.85);
    if (c === this.active) this.impact = Math.max(this.impact, velocity);
  }
  update(dt: number, input: Controls, player: Point, wanted: number) {
    this.impact = 0;
    this.caught = false;
    const steps = Math.max(1, Math.ceil(Math.min(0.25, dt) * 60));
    const h = Math.max(0, Math.min(0.25, dt)) / steps;
    if (h === 0) return;
    for (let k = 0; k < steps; k++) {
      for (const c of this.cars)
        this.drive(
          c,
          h,
          c === this.active ? input : this.ai(c, player, wanted)
        );
      for (let i = 0; i < this.cars.length; i++)
        for (let j = i + 1; j < this.cars.length; j++) {
          const a = this.cars[i],
            b = this.cars[j];
          let dx = b.x - a.x,
            dz = b.z - a.z;
          if (dx * dx + dz * dz > 3.3) continue;
          // Closest overlapping axle circles provide contact normal and penetration.
          let depth = 0,
            nx = 0,
            nz = 0;
          for (const u of axles)
            for (const v of axles) {
              dx = b.x + v * Math.sin(b.yaw) - a.x - u * Math.sin(a.yaw);
              dz = b.z + v * Math.cos(b.yaw) - a.z - u * Math.cos(a.yaw);
              const d = Math.hypot(dx, dz),
                over = 0.78 - d;
              if (over > depth) {
                depth = over;
                nx = d > 1e-6 ? dx / d : 1;
                nz = d > 1e-6 ? dz / d : 0;
              }
            }
          if (!depth) continue;
          const sep = depth * 0.5;
          if (this.free(a.x - nx * sep, a.z - nz * sep, 0.38)) {
            a.x -= nx * sep;
            a.z -= nz * sep;
          }
          if (this.free(b.x + nx * sep, b.z + nz * sep, 0.38)) {
            b.x += nx * sep;
            b.z += nz * sep;
          }
          const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
          if (closing > 0) {
            const kick = closing * 0.61;
            a.vx -= kick * nx;
            a.vz -= kick * nz;
            b.vx += kick * nx;
            b.vz += kick * nz;
            this.hit(a, closing);
            this.hit(b, closing);
          }
        }
    }
    const cop = this.cars[this.cars.length - 1],
      target = this.active ?? player;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (
      wanted > 0 &&
      Math.hypot(cop.x - target.x, cop.z - target.z) < 2.05 &&
      Math.abs(this.active?.speed ?? 0) < 2.2
    )
      this.pressure += dt;
    else this.pressure = 0;
    if (this.pressure > 2.3 && !this.cooldown) {
      this.caught = true;
      this.cooldown = 8;
      this.pressure = 0;
    }
    this.draw();
  }
  private draw() {
    this.cars.forEach((c, i) => {
      const mesh = this.meshes[i];
      mesh.position.set(c.x, 0.025, c.z);
      mesh.rotation.set(c.pitch, c.yaw, c.roll, 'YXZ');
      mesh.updateMatrix();
      if (this.lamps.visible)
        for (let j = 0; j < 2; j++) {
          this.matrix.position.set(j === 0 ? -0.245 : 0.245, 0.276, 0.851);
          this.matrix.updateMatrix();
          this.matrix.matrix.premultiply(mesh.matrix);
          this.lamps.setMatrixAt(i * 2 + j, this.matrix.matrix);
        }
    });
    this.lamps.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.root.removeFromParent();
    this.meshes.forEach((m) => m.geometry.dispose());
    this.lamps.geometry.dispose();
    this.lamps.dispose();
    this.material.dispose();
    this.glow.dispose();
  }
}
