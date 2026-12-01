import { ColliderGrid } from './collider-grid';
import type {
  CityCollider,
  RoadLane,
  VehicleControls,
  VehicleManager,
  VehicleState,
} from './vehicle-physics';

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type CrimeType = 'carjack' | 'assault' | 'hit_and_run' | 'police_ram';

export interface WantedSnapshot {
  stars: number; // 0..5
  heat: number; // 0..500
  evasionProgress: number; // 0..1 (1 = escaped & cleared)
  isEvading: boolean; // true when stars > 0 and out of police LOS
  isSirenActive: boolean; // true when stars >= 1 and police pursuing
  nearestPoliceDist: number; // world units (Infinity if none)
  activePursuers: number; // 0..4
  lastCrime: CrimeType | null;
}

export interface WantedSystemOptions {
  onWantedChanged?: (
    newStars: number,
    oldStars: number,
    crime: CrimeType | null
  ) => void;
}

export interface PursuitTarget {
  x: number;
  z: number;
  vx?: number;
  vz?: number;
}

// ---------------------------------------------------------------------------
// Crime Heat & Star Thresholds
// ---------------------------------------------------------------------------

const CRIME_HEAT: Record<CrimeType, number> = {
  carjack: 52,
  assault: 55,
  hit_and_run: 78,
  police_ram: 95,
};

const STAR_THRESHOLDS = [0, 40, 115, 215, 330, 445]; // index = star count (0..5)

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

// ---------------------------------------------------------------------------
// WantedSystem (0-5 Stars + Heat Cooldown + Pay'n'Spray Clear)
// ---------------------------------------------------------------------------

export class WantedSystem {
  private stars = 0;
  private heat = 0;
  private evasionProgress = 0;
  private isEvading = false;
  private isSirenActive = false;
  private nearestPoliceDist = Infinity;
  private activePursuers = 0;
  private lastCrime: CrimeType | null = null;
  private readonly onWantedChanged?: WantedSystemOptions['onWantedChanged'];

  constructor(opts: WantedSystemOptions = {}) {
    this.onWantedChanged = opts.onWantedChanged;
  }

  getStars(): number {
    return this.stars;
  }

  reportCrime(crime: CrimeType): number {
    const oldStars = this.stars;
    const gain = CRIME_HEAT[crime] ?? 50;
    this.heat = clamp(this.heat + gain, 0, 500);
    this.lastCrime = crime;
    this.evasionProgress = 0;
    this.isEvading = false;

    // Police ram immediately escalates to at least 2 stars
    if (crime === 'police_ram' && this.heat < STAR_THRESHOLDS[2]) {
      this.heat = STAR_THRESHOLDS[2];
    }

    const newStars = this.computeStarsFromHeat(this.heat);
    this.stars = newStars;
    if (newStars !== oldStars) {
      this.onWantedChanged?.(newStars, oldStars, crime);
    }
    return this.stars;
  }

  clearWanted(): void {
    const oldStars = this.stars;
    this.stars = 0;
    this.heat = 0;
    this.evasionProgress = 0;
    this.isEvading = false;
    this.isSirenActive = false;
    this.activePursuers = 0;
    this.lastCrime = null;
    if (oldStars !== 0) {
      this.onWantedChanged?.(0, oldStars, null);
    }
  }

  /**
   * Step wanted evasion timer based on whether police currently have line-of-sight.
   */
  update(
    rawDt: number,
    hasLineOfSight: boolean,
    sirenMeta?: {
      isSirenActive: boolean;
      nearestPoliceDist: number;
      activePursuers: number;
    }
  ): WantedSnapshot {
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0.001, 0.05);

    if (sirenMeta) {
      this.isSirenActive = sirenMeta.isSirenActive;
      this.nearestPoliceDist = sirenMeta.nearestPoliceDist;
      this.activePursuers = sirenMeta.activePursuers;
    }

    if (this.stars > 0) {
      if (hasLineOfSight) {
        this.isEvading = false;
        this.evasionProgress = Math.max(0, this.evasionProgress - dt * 0.45);
      } else {
        this.isEvading = true;
        // Higher stars take slightly longer to shake off
        const evasionDuration = 11 + this.stars * 3.5;
        this.evasionProgress = Math.min(
          1,
          this.evasionProgress + dt / evasionDuration
        );
        if (this.evasionProgress >= 1) {
          this.clearWanted();
        }
      }
    } else {
      this.isEvading = false;
      this.evasionProgress = 0;
      this.isSirenActive = false;
      this.activePursuers = 0;
    }

    return this.getSnapshot();
  }

  getSnapshot(): WantedSnapshot {
    return {
      stars: this.stars,
      heat: Math.round(this.heat),
      evasionProgress: this.evasionProgress,
      isEvading: this.isEvading,
      isSirenActive: this.isSirenActive,
      nearestPoliceDist: this.nearestPoliceDist,
      activePursuers: this.activePursuers,
      lastCrime: this.lastCrime,
    };
  }

  private computeStarsFromHeat(heat: number): number {
    for (let s = 5; s >= 1; s--) {
      if (heat >= STAR_THRESHOLDS[s]) return s;
    }
    return 0;
  }
}

// ---------------------------------------------------------------------------
// 2D Segment vs AABB Helpers (for LOS & Feeler Obstacle Avoidance)
// ---------------------------------------------------------------------------

function segmentIntersectsAABB(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  box: CityCollider
): boolean {
  let tmin = 0;
  let tmax = 1;
  const dx = x1 - x0;
  const dz = z1 - z0;

  if (Math.abs(dx) < 1e-8) {
    if (x0 < box.minX || x0 > box.maxX) return false;
  } else {
    let t1 = (box.minX - x0) / dx;
    let t2 = (box.maxX - x0) / dx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }

  if (Math.abs(dz) < 1e-8) {
    if (z0 < box.minZ || z0 > box.maxZ) return false;
  } else {
    let t1 = (box.minZ - z0) / dz;
    let t2 = (box.maxZ - z0) / dz;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// PolicePursuitAI
// ---------------------------------------------------------------------------

interface PursuerMemory {
  stuckTimer: number;
  reverseTimer: number;
  reverseSteer: number;
  repositionCooldown: number;
}

export class PolicePursuitAI {
  private readonly memory = new Map<string, PursuerMemory>();
  private colliders: CityCollider[];
  private grid: ColliderGrid;
  private lanes: RoadLane[];

  constructor(
    private readonly vehicleManager: VehicleManager,
    private readonly wanted: WantedSystem,
    opts: { colliders?: CityCollider[]; lanes?: RoadLane[] } = {}
  ) {
    this.colliders = opts.colliders ?? [];
    this.grid = new ColliderGrid(this.colliders);
    this.lanes = opts.lanes ?? [];
  }

  setColliders(colliders: CityCollider[]) {
    this.colliders = colliders;
    this.grid = new ColliderGrid(colliders);
  }

  setLanes(lanes: RoadLane[]) {
    this.lanes = lanes;
  }

  /**
   * Dispatch 1-4 police cruisers when wanted stars >= 1, steer them toward the player
   * using the VehicleManager's weighty physics, and return the updated WantedSnapshot.
   */
  update(rawDt: number, target: PursuitTarget): WantedSnapshot {
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0.001, 0.05);
    const stars = this.wanted.getStars();
    const policeIds = this.vehicleManager.getPoliceVehicleIds();

    if (stars <= 0 || policeIds.length === 0) {
      // Release all police cruisers back to calm patrol
      for (const id of policeIds) {
        this.vehicleManager.setAIControls(id, null);
        this.vehicleManager.setPoliceLightsActive(id, false);
      }
      return this.wanted.update(dt, false, {
        isSirenActive: false,
        nearestPoliceDist: this.computeNearestPoliceDist(policeIds, target),
        activePursuers: 0,
      });
    }

    // Sort available (non-player-driven) police cruisers by distance to player
    const available: Array<{ id: string; state: VehicleState; dist: number }> =
      [];
    for (const id of policeIds) {
      const st = this.vehicleManager.getVehicleById(id);
      if (!st || st.isPlayerControlled) continue;
      const dist = Math.hypot(st.x - target.x, st.z - target.z);
      available.push({ id, state: st, dist });
    }
    available.sort((a, b) => a.dist - b.dist);

    const desiredPursuers = Math.min(4, Math.max(1, stars), available.length);
    let hasLineOfSight = false;
    let nearestDist = Infinity;

    for (let i = 0; i < available.length; i++) {
      const { id, state, dist } = available[i];
      if (dist < nearestDist) nearestDist = dist;

      if (i >= desiredPursuers) {
        // Excess cruisers stay on normal patrol
        this.vehicleManager.setAIControls(id, null);
        this.vehicleManager.setPoliceLightsActive(id, false);
        continue;
      }

      // Active pursuer!
      this.vehicleManager.setPoliceLightsActive(id, true);

      let mem = this.memory.get(id);
      if (!mem) {
        mem = {
          stuckTimer: 0,
          reverseTimer: 0,
          reverseSteer: 1,
          repositionCooldown: 0,
        };
        this.memory.set(id, mem);
      }
      if (mem.repositionCooldown > 0) mem.repositionCooldown -= dt;

      // If a dispatched cruiser is way across the 4x city, bring it onto a road lane 26-44u away
      if (dist > 76 && mem.repositionCooldown <= 0 && this.lanes.length > 0) {
        this.repositionCruiserNearTarget(id, target);
        mem.repositionCooldown = 6.0;
      }

      // Check Line-Of-Sight to player (within 36 units and unobstructed by buildings)
      if (
        dist < 36 &&
        this.hasUnobstructedLOS(state.x, state.z, target.x, target.z)
      ) {
        hasLineOfSight = true;
      }

      // Compute weighty pursuit driving controls
      const controls = this.computePursuitControls(
        state,
        target,
        dist,
        stars,
        mem,
        dt,
        i
      );
      this.vehicleManager.setAIControls(id, controls);
    }

    return this.wanted.update(dt, hasLineOfSight, {
      isSirenActive: desiredPursuers > 0,
      nearestPoliceDist: nearestDist,
      activePursuers: desiredPursuers,
    });
  }

  private computePursuitControls(
    cruiser: VehicleState,
    target: PursuitTarget,
    dist: number,
    stars: number,
    mem: PursuerMemory,
    dt: number,
    slotIndex: number
  ): VehicleControls {
    // Stuck recovery (reverse & turn out of building corner)
    if (cruiser.speed < 0.7 && dist > 5.0) {
      mem.stuckTimer += dt;
      if (mem.stuckTimer > 1.25) {
        mem.reverseTimer = 0.9;
        mem.reverseSteer = slotIndex % 2 === 0 ? 1 : -1;
        mem.stuckTimer = 0;
      }
    } else {
      mem.stuckTimer = Math.max(0, mem.stuckTimer - dt * 2);
    }

    if (mem.reverseTimer > 0) {
      mem.reverseTimer -= dt;
      return {
        throttle: 0,
        brake: 0.85,
        steer: mem.reverseSteer,
        handbrake: false,
      };
    }

    // Predictive intercept point (lead target velocity slightly, flank slightly per cruiser slot)
    const leadTime = clamp(dist / 16, 0, 1.4);
    const flankAngle = (slotIndex - 0.5) * 0.45;
    const flankOffset = dist < 14 ? 2.2 : 0;
    const aimX =
      target.x +
      (target.vx ?? 0) * leadTime +
      Math.cos(flankAngle) * flankOffset;
    const aimZ =
      target.z +
      (target.vz ?? 0) * leadTime +
      Math.sin(flankAngle) * flankOffset;

    const desiredHeading = Math.atan2(aimX - cruiser.x, aimZ - cruiser.z);
    let angleDiff = normalizeAngle(desiredHeading - cruiser.heading);

    // 3-feeler collision avoidance against buildings/seawalls
    const feelerDist = clamp(4.2 + cruiser.speed * 0.42, 4.2, 10.5);
    const centerBlocked = this.isFeelerBlocked(
      cruiser.x,
      cruiser.z,
      cruiser.heading,
      feelerDist
    );
    const leftBlocked = this.isFeelerBlocked(
      cruiser.x,
      cruiser.z,
      cruiser.heading + 0.52,
      feelerDist * 0.82
    );
    const rightBlocked = this.isFeelerBlocked(
      cruiser.x,
      cruiser.z,
      cruiser.heading - 0.52,
      feelerDist * 0.82
    );

    if (centerBlocked) {
      if (!leftBlocked && rightBlocked) {
        angleDiff = 1.05; // steer hard left
      } else if (!rightBlocked && leftBlocked) {
        angleDiff = -1.05; // steer hard right
      } else {
        angleDiff = angleDiff >= 0 ? 1.15 : -1.15;
      }
    } else if (leftBlocked && !rightBlocked) {
      angleDiff = Math.min(angleDiff, -0.55);
    } else if (rightBlocked && !leftBlocked) {
      angleDiff = Math.max(angleDiff, 0.55);
    }

    const steer = clamp(angleDiff * 1.65, -1, 1);

    // Aggressive speed scales with wanted stars
    const maxChaseSpeed = 11.5 + stars * 1.55;
    const sharpTurn = Math.abs(angleDiff) > 1.15;
    const handbrake = sharpTurn && cruiser.speed > 6.5;

    // Brake if very close and moving fast, or entering sharp hairpin
    if (dist < 4.5 && cruiser.speed > 5.5) {
      return { throttle: 0, brake: 0.7, steer, handbrake: false };
    }
    if (centerBlocked && cruiser.speed > 7.0) {
      return { throttle: 0.1, brake: 0.65, steer, handbrake: false };
    }

    const throttle =
      cruiser.forwardSpeed < maxChaseSpeed ? (sharpTurn ? 0.48 : 0.92) : 0.25;

    return {
      throttle,
      brake: 0,
      steer,
      handbrake,
    };
  }

  private isFeelerBlocked(
    x: number,
    z: number,
    heading: number,
    length: number
  ): boolean {
    const x1 = x + Math.sin(heading) * length;
    const z1 = z + Math.cos(heading) * length;
    for (const box of this.grid.rect(
      Math.min(x, x1),
      Math.min(z, z1),
      Math.max(x, x1),
      Math.max(z, z1)
    )) {
      if (box.height < 0.8) continue;
      if (segmentIntersectsAABB(x, z, x1, z1, box)) return true;
    }
    return false;
  }

  private hasUnobstructedLOS(
    x0: number,
    z0: number,
    x1: number,
    z1: number
  ): boolean {
    for (const box of this.grid.rect(
      Math.min(x0, x1),
      Math.min(z0, z1),
      Math.max(x0, x1),
      Math.max(z0, z1)
    )) {
      if (box.kind !== 'building' || box.height < 1.5) continue;
      if (segmentIntersectsAABB(x0, z0, x1, z1, box)) return false;
    }
    return true;
  }

  private repositionCruiserNearTarget(carId: string, target: PursuitTarget) {
    let bestX = target.x - 32;
    let bestZ = target.z;
    let bestHeading = Math.PI / 2;
    let bestScore = Infinity;

    for (const lane of this.lanes) {
      const sampleCoord = clamp(
        lane.axis === 'x' ? target.x : target.z,
        lane.min + 4,
        lane.max - 4
      );
      for (const delta of [-32, 32, -26, 26]) {
        const c = clamp(sampleCoord + delta, lane.min + 3, lane.max - 3);
        const sx = lane.axis === 'x' ? c : lane.laneCoord;
        const sz = lane.axis === 'x' ? lane.laneCoord : c;
        const d = Math.hypot(sx - target.x, sz - target.z);
        if (d < 22 || d > 50) continue;
        const score = Math.abs(d - 34);
        if (score < bestScore) {
          bestScore = score;
          bestX = sx;
          bestZ = sz;
          bestHeading = Math.atan2(target.x - sx, target.z - sz);
        }
      }
    }

    this.vehicleManager.repositionVehicle(carId, bestX, bestZ, bestHeading);
  }

  private computeNearestPoliceDist(
    policeIds: string[],
    target: PursuitTarget
  ): number {
    let best = Infinity;
    for (const id of policeIds) {
      const st = this.vehicleManager.getVehicleById(id);
      if (!st || st.isPlayerControlled) continue;
      const d = Math.hypot(st.x - target.x, st.z - target.z);
      if (d < best) best = d;
    }
    return best;
  }
}
