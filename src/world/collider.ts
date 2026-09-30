import type { BuildingData } from './types';

const CELL = 24;

export interface Contact {
  nx: number;
  nz: number;
  depth: number;
}

/** Static 2D collision against building footprints (circle vs polygon). */
export class StaticCollider {
  private grid = new Map<number, number[]>();
  private polys: Float32Array[] = [];

  constructor(buildings: BuildingData[]) {
    buildings.forEach((b, i) => {
      const flat = new Float32Array(b.pts.length * 2);
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      b.pts.forEach(([x, z], j) => {
        flat[j * 2] = x;
        flat[j * 2 + 1] = z;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      });
      this.polys.push(flat);
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
        for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
          const k = key(cx, cz);
          let l = this.grid.get(k);
          if (!l) this.grid.set(k, (l = []));
          l.push(i);
        }
    });
  }

  /** Extra static circles (props, parked cars): stored as tiny polygons. */
  addBox(cx: number, cz: number, hx: number, hz: number, rot: number) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const corners = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([x, z]) => [cx + x * c + z * s, cz - x * s + z * c]);
    // ensure CCW (area > 0 in x/z)
    const flat = new Float32Array(8);
    corners.forEach(([x, z], j) => { flat[j * 2] = x; flat[j * 2 + 1] = z; });
    if (area(flat) < 0) flat.set([corners[3][0], corners[3][1], corners[2][0], corners[2][1], corners[1][0], corners[1][1], corners[0][0], corners[0][1]]);
    const i = this.polys.length;
    this.polys.push(flat);
    const r = Math.max(hx, hz);
    for (let gx = Math.floor((cx - r) / CELL); gx <= Math.floor((cx + r) / CELL); gx++)
      for (let gz = Math.floor((cz - r) / CELL); gz <= Math.floor((cz + r) / CELL); gz++) {
        const k = key(gx, gz);
        let l = this.grid.get(k);
        if (!l) this.grid.set(k, (l = []));
        l.push(i);
      }
  }

  /** Deepest contact for a circle, or null. Normal points out of the obstacle. */
  circle(x: number, z: number, r: number): Contact | null {
    let best: Contact | null = null;
    const seen = new Set<number>();
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++)
      for (let cz = Math.floor((z - r) / CELL); cz <= Math.floor((z + r) / CELL); cz++) {
        const l = this.grid.get(key(cx, cz));
        if (!l) continue;
        for (const i of l) {
          if (seen.has(i)) continue;
          seen.add(i);
          const c = circlePoly(this.polys[i], x, z, r);
          if (c && (!best || c.depth > best.depth)) best = c;
        }
      }
    return best;
  }

  /** True if a point is inside any obstacle (used for spawn checks). */
  blocked(x: number, z: number, r = 0.5): boolean {
    return this.circle(x, z, r) !== null;
  }
}

function key(x: number, z: number) {
  return (x + 2048) * 4096 + (z + 2048);
}

function area(p: Float32Array) {
  let a = 0;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
  }
  return a / 2;
}

function circlePoly(p: Float32Array, x: number, z: number, r: number): Contact | null {
  const n = p.length / 2;
  let inside = false;
  let bestD = Infinity, bx = 0, bz = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    const dx = xi - xj, dz = zi - zj;
    const l2 = dx * dx + dz * dz || 1e-9;
    let t = ((x - xj) * dx + (z - zj) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = xj + t * dx, qz = zj + t * dz;
    const d = Math.hypot(x - qx, z - qz);
    if (d < bestD) { bestD = d; bx = qx; bz = qz; }
  }
  if (!inside && bestD >= r) return null;
  let nx = x - bx, nz = z - bz;
  const len = Math.hypot(nx, nz) || 1e-6;
  nx /= len; nz /= len;
  if (inside) { nx = -nx; nz = -nz; }
  return { nx, nz, depth: inside ? r + bestD : r - bestD };
}
