import { pointSegment } from '../core/math';
import type { EdgeData, RoadLoc, WorldData } from './types';

export interface HalfEdge {
  edge: number;
  /** true = travelling a -> b along the polyline. */
  forward: boolean;
  to: number;
  /** travel with the edge's legal direction */
  legal: boolean;
}

export interface NearestResult extends RoadLoc {
  dist: number;
  /** unit tangent of the edge (a->b direction) at the nearest point */
  tx: number;
  tz: number;
}

const CELL = 50;

/** Immutable road topology built from world data, with spatial lookup. */
export class RoadGraph {
  readonly nodes: [number, number][];
  readonly edges: EdgeData[];
  /** cumulative length at each polyline vertex, per edge */
  readonly cum: Float32Array[];
  /** outgoing half-edges per node (includes illegal wrong-way moves flagged legal=false) */
  readonly out: HalfEdge[][];
  private grid = new Map<string, [number, number][]>(); // cell -> [edge, segIndex]

  constructor(world: Pick<WorldData, 'nodes' | 'edges'>) {
    this.nodes = world.nodes;
    this.edges = world.edges;
    this.cum = this.edges.map((e) => {
      const c = new Float32Array(e.pts.length);
      for (let i = 1; i < e.pts.length; i++) {
        c[i] = c[i - 1] + Math.hypot(e.pts[i][0] - e.pts[i - 1][0], e.pts[i][1] - e.pts[i - 1][1]);
      }
      return c;
    });
    this.out = this.nodes.map(() => []);
    this.edges.forEach((e, i) => {
      this.out[e.a].push({ edge: i, forward: true, to: e.b, legal: true });
      this.out[e.b].push({ edge: i, forward: false, to: e.a, legal: !e.oneway });
      for (let j = 1; j < e.pts.length; j++) {
        const [ax, az] = e.pts[j - 1], [bx, bz] = e.pts[j];
        const x0 = Math.floor(Math.min(ax, bx) / CELL), x1 = Math.floor(Math.max(ax, bx) / CELL);
        const z0 = Math.floor(Math.min(az, bz) / CELL), z1 = Math.floor(Math.max(az, bz) / CELL);
        for (let x = x0; x <= x1; x++)
          for (let z = z0; z <= z1; z++) {
            const k = `${x},${z}`;
            let l = this.grid.get(k);
            if (!l) this.grid.set(k, (l = []));
            l.push([i, j]);
          }
      }
    });
  }

  edgeLength(e: number): number {
    const c = this.cum[e];
    return c[c.length - 1];
  }

  /** Position and unit tangent (a->b) at distance s along edge. */
  pointAt(e: number, s: number): { x: number; z: number; tx: number; tz: number } {
    const pts = this.edges[e].pts;
    const c = this.cum[e];
    const L = c[c.length - 1];
    s = s < 0 ? 0 : s > L ? L : s;
    let lo = 0, hi = c.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid] <= s) lo = mid; else hi = mid;
    }
    const segLen = c[hi] - c[lo] || 1e-6;
    const t = (s - c[lo]) / segLen;
    const [ax, az] = pts[lo], [bx, bz] = pts[hi];
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, tx: (bx - ax) / segLen, tz: (bz - az) / segLen };
  }

  /** Nearest point on the network within maxDist (default 200 m). */
  nearest(x: number, z: number, filter?: (e: EdgeData, i: number) => boolean, maxDist = 200): NearestResult | null {
    let best = null as NearestResult | null;
    const r = Math.ceil(maxDist / CELL);
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    // Search rings outward so typical queries stay cheap.
    for (let ring = 0; ring <= r; ring++) {
      for (let dx = -ring; dx <= ring; dx++)
        for (let dz = -ring; dz <= ring; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const list = this.grid.get(`${cx + dx},${cz + dz}`);
          if (!list) continue;
          for (const [ei, j] of list) {
            const e = this.edges[ei];
            if (filter && !filter(e, ei)) continue;
            const [ax, az] = e.pts[j - 1], [bx, bz] = e.pts[j];
            const p = pointSegment(x, z, ax, az, bx, bz);
            if (p.d > maxDist) continue;
            if (!best || p.d < best.dist) {
              const segLen = Math.hypot(bx - ax, bz - az) || 1e-6;
              best = { edge: ei, s: this.cum[ei][j - 1] + p.t * segLen, x: p.x, z: p.z, dist: p.d, tx: (bx - ax) / segLen, tz: (bz - az) / segLen };
            }
          }
        }
      // Anything found in ring k is within (k+1)*CELL; one more ring guarantees optimality.
      if (best && best.dist < ring * CELL) break;
    }
    return best;
  }

  /** Edges whose polyline passes within `radius` of (x,z). */
  edgesNear(x: number, z: number, radius: number): number[] {
    const set = new Set<number>();
    const r = Math.ceil(radius / CELL);
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let dx = -r; dx <= r; dx++)
      for (let dz = -r; dz <= r; dz++) {
        const list = this.grid.get(`${cx + dx},${cz + dz}`);
        if (list) for (const [ei] of list) set.add(ei);
      }
    return [...set];
  }

  /** Human-readable road name, e.g. "Ayangburen Road" or "a side street". */
  roadName(e: number): string {
    const ed = this.edges[e];
    if (ed.name) return ed.name;
    return ed.cls === 'residential' || ed.cls === 'living_street' ? 'side street' : 'unnamed road';
  }

  /** Number of distinct edges meeting at a node. */
  degree(n: number): number {
    return this.out[n].length;
  }
}
