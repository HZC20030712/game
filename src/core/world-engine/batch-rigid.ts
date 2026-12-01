import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Input is one rigid assembly. Independently animated objects live outside it.
export function batchRigid(root: THREE.Group, castAll = false) {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const buckets = new Map<string, { material: THREE.MeshStandardMaterial; inputs: THREE.Mesh[] }>();
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || node instanceof THREE.SkinnedMesh || node instanceof THREE.InstancedMesh ||
        node.morphTargetInfluences || node.children.length || node.animations.length) return;
    const mat = node.material;
    if (!(mat instanceof THREE.MeshStandardMaterial) || mat.transparent || !node.visible) return;
    const json = mat.toJSON() as unknown as Record<string, unknown>;
    for (const field of ['uuid', 'name', 'color', 'metadata', 'userData']) delete json[field];
    const signature = JSON.stringify([json, Object.keys(node.geometry.attributes).filter(a => a !== 'color').sort(),
      node.renderOrder, castAll || node.castShadow, castAll || node.receiveShadow]);
    let bucket = buckets.get(signature);
    if (!bucket) {
      const material = mat.clone();
      material.vertexColors = true;
      material.color.setRGB(1, 1, 1);
      bucket = { material, inputs: [] };
      buckets.set(signature, bucket);
    }
    bucket.inputs.push(node);
  });
  for (const { inputs, material } of buckets.values()) {
    const geos = inputs.map(mesh => {
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld));
      const m = mesh.material as THREE.MeshStandardMaterial;
      const old = m.vertexColors && g.getAttribute('color');
      const colors = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < colors.length / 3; i++) {
        colors[3*i] = m.color.r * (old ? old.getX(i) : 1);
        colors[3*i+1] = m.color.g * (old ? old.getY(i) : 1);
        colors[3*i+2] = m.color.b * (old ? old.getZ(i) : 1);
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return g;
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    if (!merged) { material.dispose(); continue; }
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = castAll || inputs[0].castShadow;
    mesh.receiveShadow = castAll || inputs[0].receiveShadow;
    mesh.renderOrder = inputs[0].renderOrder;
    inputs.forEach(input => input.removeFromParent());
    root.add(mesh);
  }
}

