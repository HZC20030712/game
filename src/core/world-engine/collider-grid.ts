import type { CityCollider } from './miami-map';

/**
 * Uniform-grid spatial index over axis-aligned building colliders.
 * Queries return only colliders whose cells overlap the query rectangle, so
 * per-frame collision checks stay cheap with thousands of buildings.
 */
export class ColliderGrid {
  private readonly cells = new Map<number, CityCollider[]>();
  private readonly stamp = new WeakMap<CityCollider, number>();
  private query = 0;
  private readonly out: CityCollider[] = [];

  constructor(
    readonly colliders: readonly CityCollider[],
    private readonly cell = 24
  ) {
    for (const c of colliders) {
      const i0 = Math.floor(c.minX / cell);
      const i1 = Math.floor(c.maxX / cell);
      const j0 = Math.floor(c.minZ / cell);
      const j1 = Math.floor(c.maxZ / cell);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = this.key(i, j);
          let list = this.cells.get(k);
          if (!list) {
            list = [];
            this.cells.set(k, list);
          }
          list.push(c);
        }
      }
    }
  }

  private key(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }

  /** Colliders overlapping [x-r, x+r] × [z-r, z+r]. The returned array is reused. */
  near(x: number, z: number, r: number): readonly CityCollider[] {
    return this.rect(x - r, z - r, x + r, z + r);
  }

  rect(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number
  ): readonly CityCollider[] {
    const out = this.out;
    out.length = 0;
    const q = ++this.query;
    const i0 = Math.floor(minX / this.cell);
    const i1 = Math.floor(maxX / this.cell);
    const j0 = Math.floor(minZ / this.cell);
    const j1 = Math.floor(maxZ / this.cell);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const list = this.cells.get(this.key(i, j));
        if (!list) continue;
        for (const c of list) {
          if (this.stamp.get(c) === q) continue;
          this.stamp.set(c, q);
          if (c.maxX < minX || c.minX > maxX || c.maxZ < minZ || c.minZ > maxZ)
            continue;
          out.push(c);
        }
      }
    }
    return out;
  }

  /** True if the point (inflated by r) is inside any collider taller than minHeight. */
  blocked(x: number, z: number, r: number, minHeight = 0): boolean {
    for (const b of this.near(x, z, r)) {
      if (b.height < minHeight) continue;
      if (
        x > b.minX - r &&
        x < b.maxX + r &&
        z > b.minZ - r &&
        z < b.maxZ + r
      ) {
        return true;
      }
    }
    return false;
  }
}
