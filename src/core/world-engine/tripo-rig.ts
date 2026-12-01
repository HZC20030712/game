import * as THREE from 'three';

/**
 * Minimal procedural pose/gait for the Tripo humanoid GLBs, which ship with a
 * skeleton but no animation clips (they render in a T-pose otherwise).
 * Rotations are computed in world space so we don't depend on each bone's
 * local axis convention.
 */

export interface TripoRig {
  root: THREE.Object3D;
  arms: [THREE.Object3D, THREE.Object3D] | null;
  forearms: [THREE.Object3D, THREE.Object3D] | null;
  thighs: [THREE.Object3D, THREE.Object3D] | null;
  calves: [THREE.Object3D, THREE.Object3D] | null;
  rest: Map<THREE.Object3D, THREE.Quaternion>;
}

const _p = new THREE.Quaternion();
const _r = new THREE.Quaternion();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _axis = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);

/** Rotate `bone` by `angle` around a world-space axis: L' = P⁻¹·R·P·L */
function rotateWorld(bone: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  if (!bone.parent) return;
  bone.parent.getWorldQuaternion(_p);
  _r.setFromAxisAngle(axis, angle);
  const local = _p.clone().invert().multiply(_r).multiply(_p);
  bone.quaternion.premultiply(local);
  bone.updateMatrixWorld(true);
}

function find(root: THREE.Object3D, names: string[]): THREE.Object3D | null {
  for (const n of names) {
    const o = root.getObjectByName(n);
    if (o) return o;
  }
  return null;
}

function pair(root: THREE.Object3D, l: string[], r: string[]) {
  const a = find(root, l);
  const b = find(root, r);
  return a && b ? ([a, b] as [THREE.Object3D, THREE.Object3D]) : null;
}

/** Find limbs, drop the arms from T-pose to the sides, and remember the rest pose. */
export function createTripoRig(root: THREE.Object3D): TripoRig {
  root.updateMatrixWorld(true);
  const rig: TripoRig = {
    root,
    arms: pair(
      root,
      ['L_Upperarm', 'LeftArm', 'mixamorigLeftArm'],
      ['R_Upperarm', 'RightArm', 'mixamorigRightArm']
    ),
    forearms: pair(
      root,
      ['L_Forearm', 'LeftForeArm'],
      ['R_Forearm', 'RightForeArm']
    ),
    thighs: pair(root, ['L_Thigh', 'LeftUpLeg'], ['R_Thigh', 'RightUpLeg']),
    calves: pair(root, ['L_Calf', 'LeftLeg'], ['R_Calf', 'RightLeg']),
    rest: new Map(),
  };
  // Bring splayed A-pose legs together so the character stands upright
  const align = (bone: THREE.Object3D, child: THREE.Object3D, keep: number) => {
    bone.getWorldPosition(_a);
    child.getWorldPosition(_b);
    const dir = _b.sub(_a).normalize();
    _axis.crossVectors(dir, DOWN);
    if (_axis.lengthSq() < 1e-6) return;
    _axis.normalize();
    const angle = Math.acos(THREE.MathUtils.clamp(dir.dot(DOWN), -1, 1)) - keep;
    if (angle > 0) rotateWorld(bone, _axis, angle);
  };
  const feet = pair(root, ['L_Foot', 'LeftFoot'], ['R_Foot', 'RightFoot']);
  if (rig.thighs && rig.calves) {
    for (let i = 0; i < 2; i++) align(rig.thighs[i], rig.calves[i], 0.035);
  }
  if (rig.calves && feet) {
    for (let i = 0; i < 2; i++) align(rig.calves[i], feet[i], 0);
  }

  if (rig.arms && rig.forearms) {
    for (let i = 0; i < 2; i++) {
      const arm = rig.arms[i];
      const fore = rig.forearms[i];
      arm.getWorldPosition(_a);
      fore.getWorldPosition(_b);
      const dir = _b.sub(_a).normalize();
      _axis.crossVectors(dir, DOWN);
      if (_axis.lengthSq() < 1e-6) continue;
      _axis.normalize();
      // Leave the arm slightly away from the hip
      const angle =
        Math.acos(THREE.MathUtils.clamp(dir.dot(DOWN), -1, 1)) - 0.16;
      rotateWorld(arm, _axis, angle);
    }
  }
  for (const list of [rig.arms, rig.forearms, rig.thighs, rig.calves]) {
    if (!list) continue;
    for (const b of list) rig.rest.set(b, b.quaternion.clone());
  }
  return rig;
}

/**
 * Apply a walk cycle. `phase` advances with distance; `amount` 0..1 blends from
 * standing to full stride; `sprint` widens the stride.
 */
export function animateTripoRig(
  rig: TripoRig,
  phase: number,
  amount: number,
  sprint = false
) {
  for (const [b, q] of rig.rest) b.quaternion.copy(q);
  if (amount <= 0.001) {
    rig.root.updateMatrixWorld(true);
    return;
  }
  rig.root.updateMatrixWorld(true);
  // Character's lateral (left-right) axis in world space
  _axis
    .set(1, 0, 0)
    .applyQuaternion(rig.root.getWorldQuaternion(_p))
    .normalize();
  const lateral = _axis.clone();
  const s = Math.sin(phase);
  const legAmp = (sprint ? 0.62 : 0.42) * amount;
  const armAmp = (sprint ? 0.7 : 0.42) * amount;
  if (rig.thighs) {
    rotateWorld(rig.thighs[0], lateral, s * legAmp);
    rotateWorld(rig.thighs[1], lateral, -s * legAmp);
  }
  if (rig.calves) {
    // Knees only bend backwards, on the trailing leg
    rotateWorld(rig.calves[0], lateral, -Math.max(0, -s) * legAmp * 1.3);
    rotateWorld(rig.calves[1], lateral, -Math.max(0, s) * legAmp * 1.3);
  }
  if (rig.arms) {
    rotateWorld(rig.arms[0], lateral, -s * armAmp);
    rotateWorld(rig.arms[1], lateral, s * armAmp);
  }
  if (rig.forearms) {
    rotateWorld(rig.forearms[0], lateral, -0.25 * amount);
    rotateWorld(rig.forearms[1], lateral, -0.25 * amount);
  }
}
