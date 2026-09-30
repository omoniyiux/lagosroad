import type { RoadGraph } from '../world/roadGraph';
import type { EdgeData, RoadLoc } from '../world/types';

export interface RouteLeg {
  edge: number;
  forward: boolean;
  s0: number;
  s1: number;
}

export interface Route {
  legs: RouteLeg[];
  points: [number, number][];
  /** cumulative distance at each point */
  cum: number[];
  length: number;
  /** estimated driving time in seconds (free flow) */
  time: number;
}

export interface RouteOptions {
  /** allow driving against oneway at a cost multiplier (player may; traffic may not) */
  wrongWayPenalty?: number;
  /** cost multiplier per road class (e.g. busway) */
  classPenalty?: Record<string, number>;
  /** vehicle rough-road tolerance 0..1: how much bad surfaces slow you down */
  roughTolerance?: number;
}

const DEFAULTS: Required<RouteOptions> = {
  wrongWayPenalty: 6,
  classPenalty: { busway: 12 },
  roughTolerance: 0.5,
};

/** Travel time (s) of a length of edge, used as routing cost. */
export function edgeCost(e: EdgeData, meters: number, opt: Required<RouteOptions>): number {
  const surf = e.surface === 'dirt' ? 1.45 : e.surface === 'rough' ? 1.18 : 1;
  const surfFactor = 1 + (surf - 1) * (1 - opt.roughTolerance);
  return (meters / e.speed) * surfFactor * (opt.classPenalty[e.cls] ?? 1);
}

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const k = this.k, v = this.v;
    k.push(key); v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]]; [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): number {
    const k = this.k, v = this.v;
    const top = v[0];
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      k[0] = lk; v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]]; [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
}

/** A* route between two points on the road network. Returns null only if truly disconnected. */
export function findRoute(g: RoadGraph, from: RoadLoc, to: RoadLoc, options: RouteOptions = {}): Route | null {
  const opt = { ...DEFAULTS, ...options, classPenalty: { ...DEFAULTS.classPenalty, ...options.classPenalty } };
  const N = g.nodes.length;
  const START = N, GOAL = N + 1;
  const cost = new Float64Array(N + 2).fill(Infinity);
  const prevNode = new Int32Array(N + 2).fill(-1);
  const prevLeg: (RouteLeg | null)[] = new Array(N + 2).fill(null);
  const closed = new Uint8Array(N + 2);
  const [gx, gz] = [to.x, to.z];
  const maxSpeed = 16;
  const h = (n: number) => (n === GOAL ? 0 : Math.hypot(g.nodes[n][0] - gx, g.nodes[n][1] - gz) / maxSpeed);

  const fe = g.edges[from.edge];
  const flen = g.edgeLength(from.edge);
  const te = g.edges[to.edge];
  const tlen = g.edgeLength(to.edge);
  const heap = new MinHeap();

  const relax = (u: number, v: number, c: number, leg: RouteLeg) => {
    if (c < cost[v]) {
      cost[v] = c;
      prevNode[v] = u;
      prevLeg[v] = leg;
      heap.push(c + h(v), v);
    }
  };

  cost[START] = 0;
  // From the start point onto its edge's endpoints.
  relax(START, fe.b, edgeCost(fe, flen - from.s, opt), { edge: from.edge, forward: true, s0: from.s, s1: flen });
  relax(START, fe.a, edgeCost(fe, from.s, opt) * (fe.oneway ? opt.wrongWayPenalty : 1), { edge: from.edge, forward: false, s0: from.s, s1: 0 });
  // Same-edge direct move.
  if (from.edge === to.edge) {
    const fwd = to.s >= from.s;
    const c = edgeCost(fe, Math.abs(to.s - from.s), opt) * (!fwd && fe.oneway ? opt.wrongWayPenalty : 1);
    relax(START, GOAL, c, { edge: from.edge, forward: fwd, s0: from.s, s1: to.s });
  }

  while (heap.size) {
    const u = heap.pop();
    if (closed[u]) continue;
    closed[u] = 1;
    if (u === GOAL) break;
    if (u === START) continue;
    // Arriving at the goal edge from this node.
    if (u === te.a) relax(u, GOAL, cost[u] + edgeCost(te, to.s, opt), { edge: to.edge, forward: true, s0: 0, s1: to.s });
    if (u === te.b) relax(u, GOAL, cost[u] + edgeCost(te, tlen - to.s, opt) * (te.oneway ? opt.wrongWayPenalty : 1), { edge: to.edge, forward: false, s0: tlen, s1: to.s });
    for (const he of g.out[u]) {
      if (closed[he.to]) continue;
      const e = g.edges[he.edge];
      const L = g.edgeLength(he.edge);
      const c = cost[u] + edgeCost(e, L, opt) * (he.legal ? 1 : opt.wrongWayPenalty);
      relax(u, he.to, c, { edge: he.edge, forward: he.forward, s0: he.forward ? 0 : L, s1: he.forward ? L : 0 });
    }
  }
  if (cost[GOAL] === Infinity) return null;

  const legs: RouteLeg[] = [];
  for (let v = GOAL; v !== START; v = prevNode[v]) legs.push(prevLeg[v]!);
  legs.reverse();
  return buildRoute(g, legs, opt);
}

function buildRoute(g: RoadGraph, legs: RouteLeg[], opt: Required<RouteOptions>): Route {
  const points: [number, number][] = [];
  let time = 0;
  const push = (x: number, z: number) => {
    const l = points[points.length - 1];
    if (!l || Math.hypot(l[0] - x, l[1] - z) > 0.3) points.push([x, z]);
  };
  for (const leg of legs) {
    const e = g.edges[leg.edge];
    const c = g.cum[leg.edge];
    time += edgeCost(e, Math.abs(leg.s1 - leg.s0), opt);
    const p0 = g.pointAt(leg.edge, leg.s0);
    push(p0.x, p0.z);
    if (leg.s1 >= leg.s0) {
      for (let i = 0; i < c.length; i++) if (c[i] > leg.s0 && c[i] < leg.s1) push(e.pts[i][0], e.pts[i][1]);
    } else {
      for (let i = c.length - 1; i >= 0; i--) if (c[i] < leg.s0 && c[i] > leg.s1) push(e.pts[i][0], e.pts[i][1]);
    }
    const p1 = g.pointAt(leg.edge, leg.s1);
    push(p1.x, p1.z);
  }
  if (points.length === 1) points.push([points[0][0] + 0.01, points[0][1]]);
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { legs, points, cum, length: cum[cum.length - 1], time };
}

export interface RouteProgress {
  /** index of the segment the player is nearest to */
  seg: number;
  /** distance along route of nearest point */
  along: number;
  remaining: number;
  offRoute: number;
}

/** Locate a position on a route, searching near the previous segment for stability. */
export function routeProgress(r: Route, x: number, z: number, hintSeg = 0): RouteProgress {
  let best = { seg: 0, along: 0, d: Infinity };
  const lo = Math.max(0, hintSeg - 4);
  const hi = Math.min(r.points.length - 1, hintSeg + 40);
  const scan = (a: number, b: number) => {
    for (let i = a; i < b; i++) {
      const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
      const dx = bx - ax, dz = bz - az;
      const l2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - ax) * dx + (z - az) * dz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
      if (d < best.d) best = { seg: i, along: r.cum[i] + t * Math.sqrt(l2), d };
    }
  };
  scan(lo, hi);
  if (best.d > 25) scan(0, r.points.length - 1);
  return { seg: best.seg, along: best.along, remaining: r.length - best.along, offRoute: best.d };
}

export interface TurnInstruction {
  kind: 'left' | 'right' | 'straight' | 'uturn' | 'arrive';
  distance: number;
  road: string;
}

/** Next significant turn ahead of `along` on the route. */
export function nextTurn(g: RoadGraph, r: Route, along: number): TurnInstruction {
  // Walk legs to find the first leg boundary after `along` where the heading changes notably.
  let acc = 0;
  for (let i = 0; i < r.legs.length; i++) {
    const leg = r.legs[i];
    const len = Math.abs(leg.s1 - leg.s0);
    acc += len;
    if (acc <= along + 3) continue;
    const next = r.legs[i + 1];
    if (!next) break;
    const a = g.pointAt(leg.edge, leg.forward ? Math.max(0, leg.s1 - 6) : Math.min(leg.s0, leg.s1 + 6));
    const b = g.pointAt(leg.edge, leg.s1);
    const c = g.pointAt(next.edge, next.forward ? Math.min(g.edgeLength(next.edge), next.s0 + 8) : Math.max(0, next.s0 - 8));
    const h1 = Math.atan2(b.x - a.x, b.z - a.z);
    const h2 = Math.atan2(c.x - b.x, c.z - b.z);
    let d = h2 - h1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const sameRoad = g.edges[next.edge].name && g.edges[next.edge].name === g.edges[leg.edge].name;
    if (Math.abs(d) < 0.45 || (sameRoad && Math.abs(d) < 0.9)) continue;
    // Heading measured with atan2(x,z): positive d = turning towards -x from +z... resolve with cross product.
    const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    const kind = Math.abs(d) > 2.6 ? 'uturn' : cross > 0 ? 'right' : 'left';
    return { kind, distance: acc - along, road: g.roadName(next.edge) };
  }
  return { kind: 'arrive', distance: r.length - along, road: '' };
}
