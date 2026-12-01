import * as THREE from 'three';

export type AnchorPurpose =
  | 'door'
  | 'berth'
  | 'stall'
  | 'queue'
  | 'bell'
  | 'windowLight';

/**
 * Unified BuildingAnchor contract:
 * NPCs and interactive systems only reference anchors by stable ID/purpose,
 * resolved dynamically from the owning building's world matrix so future
 * building moves or user-placed stalls work seamlessly.
 */
export interface BuildingAnchor {
  id: string;
  buildingId: string;
  purpose: AnchorPurpose;
  localPosition: [number, number, number];
  localYaw: number;
  capacity: number;
}

export interface ResolvedAnchor {
  anchor: BuildingAnchor;
  worldPosition: THREE.Vector3;
  worldYaw: number;
}

export class AnchorRegistry {
  private buildings = new Map<string, THREE.Object3D>();
  private anchors = new Map<string, BuildingAnchor>();
  private reservations = new Map<string, Set<string>>(); // anchorId -> Set<agentId>

  registerBuilding(buildingId: string, root: THREE.Object3D) {
    this.buildings.set(buildingId, root);
  }

  registerAnchor(anchor: BuildingAnchor) {
    this.anchors.set(anchor.id, anchor);
    if (!this.reservations.has(anchor.id)) {
      this.reservations.set(anchor.id, new Set());
    }
  }

  /**
   * Invariant 1: Removing a building immediately releases all reservations
   * tied to its anchors so no NPC can remain stuck on a vanished target.
   */
  unregisterBuilding(buildingId: string) {
    this.buildings.delete(buildingId);
    for (const [id, anchor] of this.anchors.entries()) {
      if (anchor.buildingId === buildingId) {
        this.anchors.delete(id);
        this.reservations.delete(id);
      }
    }
  }

  resolve(anchorId: string, outPos = new THREE.Vector3()): ResolvedAnchor | null {
    const anchor = this.anchors.get(anchorId);
    if (!anchor) return null;
    const root = this.buildings.get(anchor.buildingId);
    if (!root) return null;

    root.updateMatrixWorld(true);
    outPos.set(
      anchor.localPosition[0],
      anchor.localPosition[1],
      anchor.localPosition[2]
    );
    outPos.applyMatrix4(root.matrixWorld);

    const worldQuat = new THREE.Quaternion();
    root.getWorldQuaternion(worldQuat);
    const euler = new THREE.Euler().setFromQuaternion(worldQuat, 'YXZ');
    const worldYaw = euler.y + anchor.localYaw;

    return { anchor, worldPosition: outPos, worldYaw };
  }

  findByPurpose(buildingId: string, purpose: AnchorPurpose): BuildingAnchor[] {
    const list: BuildingAnchor[] = [];
    for (const anchor of this.anchors.values()) {
      if (anchor.buildingId === buildingId && anchor.purpose === purpose) {
        list.push(anchor);
      }
    }
    return list;
  }

  acquire(anchorId: string, agentId: string): boolean {
    const anchor = this.anchors.get(anchorId);
    if (!anchor) return false;
    let set = this.reservations.get(anchorId);
    if (!set) {
      set = new Set();
      this.reservations.set(anchorId, set);
    }
    if (set.has(agentId)) return true;
    if (set.size >= anchor.capacity) return false;
    set.add(agentId);
    return true;
  }

  release(anchorId: string, agentId: string) {
    this.reservations.get(anchorId)?.delete(agentId);
  }

  releaseAllForAgent(agentId: string) {
    for (const set of this.reservations.values()) {
      set.delete(agentId);
    }
  }

  getOccupancy(anchorId: string): number {
    return this.reservations.get(anchorId)?.size ?? 0;
  }

  clear() {
    this.buildings.clear();
    this.anchors.clear();
    this.reservations.clear();
  }
}

/**
 * Invariant 2: Each spawned crate carries a unique ID and can be settled
 * onto the shop shelf AT MOST ONCE, even under rapid clicks or close/reopen.
 */
export class CrateTracker {
  private nextSeq = 1;
  private activeCrates = new Set<string>();
  private settledCrates = new Set<string>();

  createCrate(): string {
    const id = `crate-${this.nextSeq++}`;
    this.activeCrates.add(id);
    return id;
  }

  settleCrate(crateId: string): boolean {
    if (!this.activeCrates.has(crateId) || this.settledCrates.has(crateId)) {
      return false;
    }
    this.activeCrates.delete(crateId);
    this.settledCrates.add(crateId);
    return true;
  }

  cancelCrate(crateId: string) {
    this.activeCrates.delete(crateId);
  }

  get settledCount(): number {
    return this.settledCrates.size;
  }

  clear() {
    this.activeCrates.clear();
    this.settledCrates.clear();
    this.nextSeq = 1;
  }
}
