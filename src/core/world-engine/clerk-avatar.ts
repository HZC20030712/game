import * as THREE from 'three';
import { ArticulatedHumanoid, CLERK_PALETTE } from './humanoid-mesh';

/**
 * Normal adult-proportion sculpted low-poly clerk avatar (~0.94 world units tall,
 * matching 1.22u boathouse doorway and 1.65u ground-floor street scale;
 * PS2 / 2002 GTA realistic silhouette — zero cubes, zero capsules).
 */
export class ClerkAvatar {
  readonly humanoid = new ArticulatedHumanoid(CLERK_PALETTE, 'pier-clerk');
  readonly root = this.humanoid.root;

  private readonly carriedCrate: THREE.Mesh;
  private carrying = false;

  constructor() {
    this.carriedCrate = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.2, 0.22),
      new THREE.MeshStandardMaterial({ color: '#c08a4c', roughness: 0.78, metalness: 0.04 })
    );
    this.carriedCrate.position.set(0, 0.54, 0.23);
    this.carriedCrate.castShadow = true;
    this.carriedCrate.receiveShadow = true;
    this.carriedCrate.visible = false;
    this.root.add(this.carriedCrate);
  }

  setCarrying(carrying: boolean) {
    this.carrying = carrying;
    this.carriedCrate.visible = carrying;
  }

  updateAnimation(dt: number, isWalking: boolean, simTime: number) {
    this.humanoid.updatePose(
      dt,
      isWalking,
      simTime,
      this.carrying ? 'carry' : 'normal'
    );
  }

  dispose() {
    this.carriedCrate.geometry.dispose();
    (this.carriedCrate.material as THREE.Material).dispose();
    this.humanoid.dispose();
  }
}
