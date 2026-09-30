import type { Rng } from '../core/rng';
import type { RoadGraph } from '../world/roadGraph';
import type { JobPeds } from './jobs';

export type PedMode = 'walk' | 'idle' | 'job';

export interface Ped {
  key: string;
  mode: PedMode;
  x: number;
  z: number;
  heading: number;
  speed: number;
  /** walking along road edge */
  edge: number;
  forward: boolean;
  s: number;
  side: number;
  off: number;
  targetOff: number;
  /** job/idle target */
  tx: number;
  tz: number;
  removeOnArrive: boolean;
  kind: 'plain' | 'passenger' | 'customer' | 'staff' | 'vendor';
  cloth: number;
  skin: number;
  scale: number;
  phase: number;
  moving: boolean;
  wave: boolean;
}

export interface IdleSpot {
  x: number;
  z: number;
  /** facing direction */
  heading: number;
  vendor: boolean;
}

export interface PedContext {
  px: number;
  pz: number;
  pvx: number;
  pvz: number;
  target: number;
}

const SPAWN_MIN = 25, ACTIVE = 150, DESPAWN = 175;

/** Pedestrians: walkers along road sides, idle people/vendors, and job NPCs that visibly walk to vehicles. */
export class PedestrianSim implements JobPeds {
  peds: Ped[] = [];
  private jobPeds = new Map<string, Ped>();
  private idleActive = new Map<number, Ped>();
  private walkable: Uint8Array;
  private spawnClock = 0;
  private uid = 0;

  constructor(private g: RoadGraph, private rng: Rng, private idleSpots: IdleSpot[]) {
    this.walkable = Uint8Array.from(g.edges, (e) => (e.cls !== 'busway' && e.cls !== 'trunk_link' ? 1 : 0));
  }

  private make(kind: Ped['kind'], mode: PedMode, x: number, z: number): Ped {
    return {
      key: `p${this.uid++}`, mode, x, z, heading: this.rng.range(0, Math.PI * 2), speed: this.rng.range(1.05, 1.5),
      edge: 0, forward: true, s: 0, side: 1, off: 0, targetOff: 0, tx: x, tz: z, removeOnArrive: false,
      kind, cloth: this.rng.int(0, 15), skin: this.rng.int(0, 3), scale: this.rng.range(0.92, 1.08), phase: this.rng.range(0, 6.28),
      moving: mode !== 'idle', wave: false,
    };
  }

  // ----------------------------------------------------------- JobPeds

  spawn(id: string, x: number, z: number, kind: 'passenger' | 'customer' | 'staff') {
    this.remove(id);
    const p = this.make(kind, 'job', x, z);
    p.moving = false;
    p.wave = kind === 'passenger';
    this.jobPeds.set(id, p);
    this.peds.push(p);
  }

  walkTo(id: string, x: number, z: number, removeOnArrive: boolean) {
    const p = this.jobPeds.get(id);
    if (!p) return;
    p.tx = x;
    p.tz = z;
    p.removeOnArrive = removeOnArrive;
    p.moving = true;
    p.wave = false;
  }

  remove(id: string) {
    const p = this.jobPeds.get(id);
    if (!p) return;
    this.jobPeds.delete(id);
    this.peds = this.peds.filter((q) => q !== p);
  }

  jobPed(id: string): Ped | undefined {
    return this.jobPeds.get(id);
  }

  // ----------------------------------------------------------- update

  update(dt: number, ctx: PedContext) {
    // despawn far walkers/idlers (job peds persist)
    this.peds = this.peds.filter((p) => {
      if (p.mode === 'job') return true;
      const far = Math.hypot(p.x - ctx.px, p.z - ctx.pz) > DESPAWN;
      if (far && p.mode === 'idle') {
        for (const [k, v] of this.idleActive) if (v === p) this.idleActive.delete(k);
      }
      return !far;
    });

    this.spawnClock -= dt;
    if (this.spawnClock <= 0) {
      this.spawnClock = 0.2;
      const walkers = this.peds.filter((p) => p.mode === 'walk').length;
      if (walkers < ctx.target) this.spawnWalker(ctx);
      this.refreshIdle(ctx);
    }

    for (const p of this.peds) {
      if (p.mode === 'walk') this.stepWalker(p, dt, ctx);
      else if (p.mode === 'job') this.stepToward(p, dt);
      else p.phase += dt * 0.5;
    }
  }

  private spawnWalker(ctx: PedContext) {
    const near = this.g.edgesNear(ctx.px, ctx.pz, ACTIVE).filter((i) => this.walkable[i]);
    if (!near.length) return;
    const ei = this.rng.pick(near);
    const L = this.g.edgeLength(ei);
    const s = this.rng.range(0, L);
    const p0 = this.g.pointAt(ei, s);
    const d = Math.hypot(p0.x - ctx.px, p0.z - ctx.pz);
    if (d < SPAWN_MIN || d > ACTIVE) return;
    const p = this.make('plain', 'walk', p0.x, p0.z);
    p.edge = ei;
    p.forward = this.rng.chance(0.5);
    p.s = p.forward ? s : L - s;
    p.side = this.rng.chance(0.5) ? 1 : -1;
    const e = this.g.edges[ei];
    p.off = p.targetOff = e.width / 2 + this.rng.range(0.8, 2.0);
    this.placeWalker(p);
    this.peds.push(p);
  }

  private refreshIdle(ctx: PedContext) {
    // idle spots within range get one person each (vendors or people waiting)
    for (let i = 0; i < this.idleSpots.length; i++) {
      const sp = this.idleSpots[i];
      const d = Math.hypot(sp.x - ctx.px, sp.z - ctx.pz);
      if (d < ACTIVE && d > 12 && !this.idleActive.has(i)) {
        const p = this.make(sp.vendor ? 'vendor' : 'plain', 'idle', sp.x, sp.z);
        p.heading = sp.heading + this.rng.range(-0.6, 0.6);
        this.idleActive.set(i, p);
        this.peds.push(p);
      }
    }
  }

  private placeWalker(p: Ped) {
    const L = this.g.edgeLength(p.edge);
    const pt = this.g.pointAt(p.edge, p.forward ? p.s : L - p.s);
    const dx = p.forward ? pt.tx : -pt.tx, dz = p.forward ? pt.tz : -pt.tz;
    const lat = p.off * p.side;
    p.x = pt.x + -dz * lat;
    p.z = pt.z + dx * lat;
    p.heading = Math.atan2(dx, dz) + (p.targetOff !== p.off ? Math.sign(p.targetOff - p.off) * p.side * -0.9 : 0);
  }

  private stepWalker(p: Ped, dt: number, ctx: PedContext) {
    // step aside for the player's vehicle
    const dx = ctx.px - p.x, dz = ctx.pz - p.z;
    const d = Math.hypot(dx, dz);
    const pspeed = Math.hypot(ctx.pvx, ctx.pvz);
    let speed = p.speed;
    const e = this.g.edges[p.edge];
    const curb = e.width / 2 + 1.2;
    if (d < 7 && pspeed > 1) {
      p.targetOff = Math.max(p.targetOff, curb + 2.2);
      speed *= 0.4;
    }
    p.off += Math.sign(p.targetOff - p.off) * Math.min(Math.abs(p.targetOff - p.off), dt * 1.6);
    p.s += speed * dt;
    p.phase += dt * speed * 5.5;
    const L = this.g.edgeLength(p.edge);
    if (p.s >= L) {
      const node = p.forward ? e.b : e.a;
      const opts = this.g.out[node].filter((h) => this.walkable[h.edge] && !(h.edge === p.edge && h.forward !== p.forward));
      if (!opts.length) { p.forward = !p.forward; p.s = 0; }
      else {
        const h = this.rng.pick(opts);
        p.edge = h.edge;
        p.forward = h.forward;
        p.s = 0;
        const ne = this.g.edges[p.edge];
        // occasionally cross the road at a junction
        if (this.rng.chance(0.25)) p.side = -p.side;
        p.off = p.targetOff = ne.width / 2 + this.rng.range(0.8, 2.0);
      }
    }
    this.placeWalker(p);
  }

  private stepToward(p: Ped, dt: number) {
    if (!p.moving) { p.phase += dt * (p.wave ? 6 : 0.5); return; }
    const dx = p.tx - p.x, dz = p.tz - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.25) {
      p.moving = false;
      if (p.removeOnArrive) {
        for (const [k, v] of this.jobPeds) if (v === p) this.jobPeds.delete(k);
        this.peds = this.peds.filter((q) => q !== p);
      }
      return;
    }
    const step = Math.min(d, 1.5 * dt);
    p.x += (dx / d) * step;
    p.z += (dz / d) * step;
    p.heading = Math.atan2(dx, dz);
    p.phase += dt * 8;
  }
}
