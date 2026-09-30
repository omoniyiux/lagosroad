import { TRAFFIC, type TrafficType, type TrafficTypeConfig } from '../core/config';
import type { Rng } from '../core/rng';
import type { RoadGraph } from '../world/roadGraph';
import type { EdgeData } from '../world/types';

export interface Agent {
  id: number;
  type: TrafficType;
  cfg: TrafficTypeConfig;
  edge: number;
  forward: boolean;
  /** distance travelled along the edge in travel direction */
  s: number;
  v: number;
  v0: number;
  aggression: number;
  lane: number;
  lat: number;
  targetLat: number;
  next: { edge: number; forward: boolean; turn: number } | null;
  x: number;
  z: number;
  heading: number;
  color: number;
  /** informal stop position (s) on the current edge, or -1 */
  stopAt: number;
  stopTimer: number;
  parked: boolean;
  waited: number;
  overtaking: number;
  holdsJunction: number;
  /** seconds at a standstill while not deliberately parked */
  stuck: number;
}

export interface TrafficContext {
  now: number;
  px: number;
  pz: number;
  /** player forward vector */
  pfx: number;
  pfz: number;
  pvx: number;
  pvz: number;
  playerLength: number;
  playerWidth: number;
  /** target agent count after time/zone/quality scaling */
  target: number;
  speedFactor: number;
  /** hard cap for this device tier */
  maxAgents?: number;
}

interface Junction {
  owner: string | null;
  until: number;
  since: number;
}

const SURFACE_SPEED = { asphalt: 1, rough: 0.85, dirt: 0.7 };
const RANK: Record<string, number> = { trunk: 6, trunk_link: 3, primary: 5, primary_link: 3, secondary: 4, secondary_link: 3, tertiary: 3, tertiary_link: 2, unclassified: 2, busway: 1 };

/** Lane-based traffic on the arterial network using the Intelligent Driver Model. */
export class TrafficSim {
  agents: Agent[] = [];
  private nextId = 1;
  private junctions = new Map<number, Junction>();
  private spawnClock = 0;
  private trafficEdges: number[];
  private junctionNodes: Uint8Array;
  private laneMap = new Map<string, Agent[]>();

  constructor(private g: RoadGraph, private rng: Rng) {
    this.trafficEdges = g.edges.map((_, i) => i).filter((i) => this.isTrafficEdge(g.edges[i], 'car'));
    this.junctionNodes = new Uint8Array(g.nodes.length);
    g.out.forEach((list, n) => {
      const count = list.filter((h) => g.edges[h.edge].traffic).length;
      if (count >= 3) this.junctionNodes[n] = 1;
    });
  }

  private isTrafficEdge(e: EdgeData, type: TrafficType): boolean {
    if (e.cls === 'busway') return type === 'bus';
    return e.traffic === 1;
  }

  // ------------------------------------------------------------- geometry

  private laneOffset(e: EdgeData, lane: number): number {
    if (e.oneway) {
      const n = Math.max(1, e.lanes);
      const w = e.width / n;
      return -e.width / 2 + w * (lane + 0.5);
    }
    const perDir = Math.max(1, Math.floor(e.lanes / 2));
    const w = e.width / 2 / perDir;
    return w * (lane + 0.5);
  }

  private lanesFor(e: EdgeData): number {
    return e.oneway ? Math.max(1, e.lanes) : Math.max(1, Math.floor(e.lanes / 2));
  }

  private place(a: Agent) {
    const L = this.g.edgeLength(a.edge);
    const p = this.g.pointAt(a.edge, a.forward ? a.s : L - a.s);
    const dx = a.forward ? p.tx : -p.tx, dz = a.forward ? p.tz : -p.tz;
    a.x = p.x + -dz * a.lat;
    a.z = p.z + dx * a.lat;
    a.heading = Math.atan2(dx, dz);
  }

  // ------------------------------------------------------------- spawning

  private pickType(e: EdgeData): TrafficType {
    let t = this.rng.weighted(TRAFFIC.mix);
    if (t === 'bus' && !(e.cls === 'trunk' || e.cls === 'primary')) t = 'danfo';
    if (t === 'truck' && !(e.cls === 'trunk' || e.cls === 'primary' || e.cls === 'secondary')) t = 'car';
    return t;
  }

  private spawn(ctx: TrafficContext, initial: boolean): boolean {
    const near = this.g.edgesNear(ctx.px, ctx.pz, TRAFFIC.activeRadius).filter((i) => this.g.edges[i].traffic);
    if (!near.length) return false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const ei = this.rng.pick(near);
      const e = this.g.edges[ei];
      const L = this.g.edgeLength(ei);
      if (L < 12) continue;
      const forward = e.oneway ? true : this.rng.chance(0.5);
      const s = this.rng.range(3, L - 3);
      const p = this.g.pointAt(ei, forward ? s : L - s);
      const d = Math.hypot(p.x - ctx.px, p.z - ctx.pz);
      const minD = initial ? 35 : TRAFFIC.spawnMin;
      if (d < minD || d > TRAFFIC.activeRadius) continue;
      // avoid popping into view right in front of the player
      const inFront = ((p.x - ctx.px) * ctx.pfx + (p.z - ctx.pz) * ctx.pfz) / d;
      if (!initial && inFront > 0.6 && d < 260) continue;
      const type = this.pickType(e);
      const cfg = TRAFFIC.types[type];
      const lanes = this.lanesFor(e);
      const lane = this.rng.int(0, lanes - 1);
      const key = `${ei}:${forward ? 1 : 0}`;
      const clash = (this.laneMap.get(key) ?? []).some((o) => Math.abs(o.s - s) < 14);
      if (clash) continue;
      const a: Agent = {
        id: this.nextId++, type, cfg, edge: ei, forward, s, v: 0, v0: 10, aggression: this.rng.range(0.85, 1.15),
        lane, lat: this.laneOffset(e, lane), targetLat: this.laneOffset(e, lane), next: null,
        x: 0, z: 0, heading: 0, color: this.rng.int(0, TRAFFIC.carColors.length - 1),
        stopAt: -1, stopTimer: 0, parked: false, waited: 0, overtaking: 0, holdsJunction: -1, stuck: 0,
      };
      if (type === 'okada') a.targetLat = a.lat = a.lat + this.rng.range(0.4, 1.2);
      a.v = e.speed * 0.6;
      this.enterEdge(a, true);
      this.place(a);
      this.agents.push(a);
      this.addToLane(a);
      return true;
    }
    return false;
  }

  private addToLane(a: Agent) {
    const key = `${a.edge}:${a.forward ? 1 : 0}`;
    let l = this.laneMap.get(key);
    if (!l) this.laneMap.set(key, (l = []));
    l.push(a);
  }

  /** Choose the next edge and maybe an informal stop on this one. */
  private enterEdge(a: Agent, fresh = false) {
    const e = this.g.edges[a.edge];
    const L = this.g.edgeLength(a.edge);
    a.stopAt = -1;
    if (!fresh || this.rng.chance(0.5)) {
      if (L > 45 && this.rng.chance(a.cfg.informalStopChance)) a.stopAt = this.rng.range(15, L - 15);
    }
    const node = a.forward ? e.b : e.a;
    const endTan = this.g.pointAt(a.edge, a.forward ? L : 0);
    const hx = a.forward ? endTan.tx : -endTan.tx, hz = a.forward ? endTan.tz : -endTan.tz;
    const opts: { edge: number; forward: boolean; w: number; turn: number }[] = [];
    for (const h of this.g.out[node]) {
      if (!h.legal) continue;
      const ne = this.g.edges[h.edge];
      if (!this.isTrafficEdge(ne, a.type)) continue;
      if (h.edge === a.edge && h.forward !== a.forward) continue; // no U-turns
      const st = this.g.pointAt(h.edge, h.forward ? 0 : this.g.edgeLength(h.edge));
      const nx = h.forward ? st.tx : -st.tx, nz = h.forward ? st.tz : -st.tz;
      const dot = Math.max(-1, Math.min(1, hx * nx + hz * nz));
      const turn = Math.acos(dot) * Math.sign(hx * nz - hz * nx);
      const straight = 1 + dot * 1.5;
      opts.push({ edge: h.edge, forward: h.forward, w: (RANK[ne.cls] ?? 1) * Math.max(0.15, straight), turn });
    }
    if (!opts.length) { a.next = null; return; }
    let r = this.rng.next() * opts.reduce((s, o) => s + o.w, 0);
    for (const o of opts) {
      r -= o.w;
      if (r <= 0) { a.next = { edge: o.edge, forward: o.forward, turn: o.turn }; return; }
    }
    const o = opts[opts.length - 1];
    a.next = { edge: o.edge, forward: o.forward, turn: o.turn };
  }

  // ------------------------------------------------------------- update

  update(dt: number, ctx: TrafficContext) {
    // despawn
    const keep: Agent[] = [];
    for (const a of this.agents) {
      const d = Math.hypot(a.x - ctx.px, a.z - ctx.pz);
      const behindOrFar = d > 60 && ((a.x - ctx.px) * ctx.pfx + (a.z - ctx.pz) * ctx.pfz) / d < 0.5;
      const gridlocked = a.stuck > 14 && (behindOrFar || d > 120);
      if (d > TRAFFIC.despawn || gridlocked || (a.next === null && a.s >= this.g.edgeLength(a.edge) - 1)) this.release(a);
      else keep.push(a);
    }
    this.agents = keep;

    // spawn towards target
    this.spawnClock -= dt;
    const initial = this.agents.length < ctx.target * 0.5 && ctx.now < 3;
    if (this.spawnClock <= 0 || initial) {
      this.spawnClock = 0.25;
      let n = initial ? 8 : 2;
      while (n-- > 0 && this.agents.length < Math.min(ctx.target, ctx.maxAgents ?? TRAFFIC.maxAgents)) if (!this.spawn(ctx, initial)) break;
    }

    // lane index rebuild
    this.laneMap.clear();
    for (const a of this.agents) this.addToLane(a);
    for (const l of this.laneMap.values()) l.sort((p, q) => p.s - q.s);

    for (const a of this.agents) this.stepAgent(a, dt, ctx);
  }

  private release(a: Agent) {
    if (a.holdsJunction >= 0) {
      const j = this.junctions.get(a.holdsJunction);
      if (j && j.owner === `${a.id}`) j.owner = null;
    }
  }

  /** Nearest obstacle ahead: returns gap (m) and its speed. */
  private leader(a: Agent, ctx: TrafficContext): { gap: number; v: number; parked: boolean; player: boolean } {
    let gap = Infinity, lv = 0, parked = false, player = false;
    const L = this.g.edgeLength(a.edge);
    const lane = this.laneMap.get(`${a.edge}:${a.forward ? 1 : 0}`) ?? [];
    const overlap = (o: Agent) => Math.abs(o.lat - a.lat) < (o.cfg.width + a.cfg.width) / 2 + 0.25;
    const squeeze = a.stuck > 10;
    for (const o of lane) {
      if (squeeze) break;
      if (o === a || o.s <= a.s || !overlap(o)) continue;
      const gg = o.s - a.s - (o.cfg.length + a.cfg.length) / 2;
      if (gg < gap) { gap = gg; lv = o.v; parked = o.parked; }
    }
    if (a.next && gap > L - a.s && !squeeze) {
      const nl = this.laneMap.get(`${a.next.edge}:${a.next.forward ? 1 : 0}`) ?? [];
      for (const o of nl) {
        if (o.s > 30) continue;
        const gg = L - a.s + o.s - (o.cfg.length + a.cfg.length) / 2;
        if (gg < gap) { gap = gg; lv = o.v; parked = o.parked; }
      }
    }
    // the player
    const fx = Math.sin(a.heading), fz = Math.cos(a.heading);
    const dx = ctx.px - a.x, dz = ctx.pz - a.z;
    const ahead = dx * fx + dz * fz;
    const side = dx * -fz + dz * fx;
    if (ahead > 0 && ahead < 40 && Math.abs(side) < (ctx.playerWidth + a.cfg.width) / 2 + 0.4) {
      const gg = ahead - (ctx.playerLength + a.cfg.length) / 2;
      if (gg < gap) { gap = gg; lv = Math.max(0, ctx.pvx * fx + ctx.pvz * fz); parked = false; player = true; }
    }
    return { gap, v: lv, parked, player };
  }

  private junctionClear(a: Agent, node: number, now: number): boolean {
    if (!this.junctionNodes[node]) return true;
    const e = this.g.edges[a.edge];
    const inKey = `${a.edge}:${a.forward ? 1 : 0}`;
    let j = this.junctions.get(node);
    if (!j) this.junctions.set(node, (j = { owner: null, until: 0, since: 0 }));
    const free = j.owner === null || now > j.until;
    // Vehicles already circulating on a roundabout have priority.
    if (e.roundabout || free || j.owner === inKey || a.waited > 4.5) {
      if (j.owner !== inKey) j.since = now;
      // a platoon may hold the junction for at most 8 s so side roads get a turn
      if (j.owner === inKey && now - j.since > 8 && !e.roundabout && a.waited < 4.5) return false;
      j.owner = inKey;
      j.until = now + 1.4;
      return true;
    }
    return false;
  }

  private stepAgent(a: Agent, dt: number, ctx: TrafficContext) {
    const e = this.g.edges[a.edge];
    const L = this.g.edgeLength(a.edge);
    const cfg = a.cfg;

    // desired speed
    let v0 = e.speed * cfg.speedFactor * a.aggression * SURFACE_SPEED[e.surface] * ctx.speedFactor;
    const toEnd = L - a.s;
    if (a.next && toEnd < 28) {
      const t = Math.abs(a.next.turn);
      if (t > 0.5) v0 = Math.min(v0, 4 + (1 - t / Math.PI) * 6);
    }
    a.v0 = v0;

    // obstacles
    const lead = this.leader(a, ctx);
    let { gap, v: lv, parked } = lead;
    // a player stopped in the lane gets driven around after a few seconds, like any parked vehicle
    if (lead.player && lv < 0.5 && a.stuck > 4) parked = true;
    // overtake a vehicle stopped informally
    if (parked && gap < 12 && a.v < 1) {
      a.waited += dt;
      if (a.waited > 1.5 && !a.parked) {
        a.overtaking = 30;
        a.targetLat = this.laneOffset(e, a.lane) - 2.4;
      }
    }
    if (a.overtaking > 0 && parked) gap = Infinity;
    // okadas filter past slow queues
    if (cfg.filters && gap < 10 && lv < 4) {
      a.targetLat = this.laneOffset(e, a.lane) + (e.width / (e.oneway ? 2 : 4)) * 0.8;
    }

    // informal stop (danfo/keke picking up)
    if (a.stopAt >= 0 && !a.parked) {
      const d = a.stopAt - a.s;
      if (d > 0 && d < 30) {
        a.targetLat = this.laneOffset(e, this.lanesFor(e) - 1) + 1.1;
        // aim to stop *at* the point: IDM keeps minGap to a leader, so offset by it
        if (d + cfg.minGap < gap) {
          gap = d + cfg.minGap;
          lv = 0;
        }
        if ((d < 1.5 && a.v < 0.8) || (d < 4 && a.v < 0.3)) {
          a.parked = true;
          a.stopTimer = this.rng.range(3.5, 8);
        }
      } else if (d <= 0) a.stopAt = -1;
    }
    if (a.parked) {
      a.v = 0;
      a.stopTimer -= dt;
      if (a.stopTimer <= 0) {
        a.parked = false;
        a.stopAt = -1;
        a.targetLat = this.laneOffset(e, a.lane);
      }
      a.lat += (a.targetLat - a.lat) * Math.min(1, dt * 1.5);
      this.place(a);
      return;
    }

    // junction: stop line before the node if not granted
    if (a.next && toEnd < 10 + a.v * 1.2) {
      const node = a.forward ? e.b : e.a;
      if (this.junctionClear(a, node, ctx.now)) a.holdsJunction = node;
      else if (toEnd - 2.5 < gap) {
        gap = Math.max(0, toEnd - 2.5);
        lv = 0;
      }
    }

    // IDM
    const v = a.v;
    const sStar = cfg.minGap + v * cfg.headway + (v * (v - lv)) / (2 * Math.sqrt(cfg.accel * cfg.decel));
    let acc = cfg.accel * (1 - Math.pow(v / Math.max(0.1, v0), 4) - (gap < Infinity ? Math.pow(Math.max(0, sStar) / Math.max(0.1, gap), 2) : 0));
    acc = Math.max(-9, Math.min(cfg.accel, acc));
    a.v = Math.max(0, v + acc * dt);
    if (a.v < 0.3 && gap < 5) a.waited += dt;
    else if (a.v > 2) a.waited = Math.max(0, a.waited - dt * 2);
    if (a.v < 0.2) a.stuck += dt;
    else if (a.v > 1.5) a.stuck = 0;

    a.s += a.v * dt;
    if (a.overtaking > 0) {
      a.overtaking -= a.v * dt;
      if (a.overtaking <= 0) a.targetLat = this.laneOffset(e, a.lane) + (a.type === 'okada' ? 0.8 : 0);
    }
    a.lat += (a.targetLat - a.lat) * Math.min(1, dt * 1.2);

    // cross into next edge
    if (a.s >= L) {
      if (!a.next) { a.s = L; a.v = 0; this.place(a); return; }
      a.s -= L;
      a.edge = a.next.edge;
      a.forward = a.next.forward;
      const ne = this.g.edges[a.edge];
      a.lane = Math.min(a.lane, this.lanesFor(ne) - 1);
      a.targetLat = this.laneOffset(ne, a.lane) + (a.type === 'okada' ? 0.8 : 0);
      a.overtaking = 0;
      a.waited = 0;
      this.enterEdge(a);
    }
    this.place(a);
  }

  /** Congestion index 0..1 around a point (share of slow agents), for UI/pricing. */
  congestionAt(x: number, z: number, r = 150): number {
    let n = 0, slow = 0;
    for (const a of this.agents) {
      if (Math.hypot(a.x - x, a.z - z) > r) continue;
      n++;
      if (a.v < a.v0 * 0.35) slow++;
    }
    return n < 6 ? 0 : slow / n;
  }

  get edgeCount() {
    return this.trafficEdges.length;
  }
}
