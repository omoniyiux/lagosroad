import { describe, expect, it } from 'vitest';
import { loadWorld } from './helpers';
import { RoadGraph } from '../src/world/roadGraph';
import { JobSystem, canTransition, type JobContext, type JobPeds, type Job } from '../src/sim/jobs';
import { Rng } from '../src/core/rng';
import { vehicleById } from '../src/core/config';

const world = loadWorld();
const g = new RoadGraph(world);

class FakePeds implements JobPeds {
  live = new Map<string, { x: number; z: number; kind: string }>();
  walks: string[] = [];
  spawn(id: string, x: number, z: number, kind: 'passenger' | 'customer' | 'staff') { this.live.set(id, { x, z, kind }); }
  walkTo(id: string) { this.walks.push(id); }
  remove(id: string) { this.live.delete(id); }
}

function setup(vehicle = 'car', seed = 7) {
  const peds = new FakePeds();
  const js = new JobSystem(g, world.pois, new Rng(seed), peds, world.meta.exits);
  const ctx: JobContext = { now: 0, hour: 8, px: 0, pz: 0, heading: 0, speed: 0, vehicle: vehicleById(vehicle), weatherDemand: 1, rain: 0 };
  return { js, peds, ctx };
}

/** Advance time (with the player parked at the given point) until predicate or timeout. */
function runUntil(js: JobSystem, ctx: JobContext, pred: () => boolean, maxSec = 120) {
  for (let t = 0; t < maxSec && !pred(); t += 0.1) {
    ctx.now += 0.1;
    js.update(0.1, ctx);
  }
}

function firstOffer(js: JobSystem, ctx: JobContext, kind: 'ride' | 'delivery'): Job {
  for (let i = 0; i < 40; i++) {
    const j = kind === 'ride' ? js.makeRideOffer(ctx) : js.makeDeliveryOffer(ctx);
    if (j) { js.offers.push(j); return j; }
  }
  throw new Error('no offer generated');
}

describe('job state machine', () => {
  it('allows the documented passenger lifecycle and rejects skips', () => {
    const flow = ['OFFERED', 'ACCEPTED', 'DRIVING_TO_PICKUP', 'ARRIVED', 'PASSENGER_BOARDING', 'IN_TRANSIT', 'ARRIVED_AT_DESTINATION', 'PASSENGER_EXITING', 'COMPLETED'] as const;
    for (let i = 0; i < flow.length - 1; i++) expect(canTransition('ride', flow[i], flow[i + 1])).toBe(true);
    expect(canTransition('ride', 'OFFERED', 'IN_TRANSIT')).toBe(false);
    expect(canTransition('ride', 'COMPLETED', 'IN_TRANSIT')).toBe(false);
    expect(canTransition('delivery', 'DRIVING_TO_RESTAURANT', 'DRIVING_TO_CUSTOMER')).toBe(false);
  });
});

describe('JobSystem', () => {
  it('generates offers over time near the player', () => {
    const { js, ctx } = setup();
    runUntil(js, ctx, () => js.offers.length > 0, 30);
    expect(js.offers.length).toBeGreaterThan(0);
    const o = js.offers[0];
    expect(o.pay).toBeGreaterThan(0);
    expect(o.pickupDist).toBeGreaterThan(0);
    expect(o.pickup.label.length).toBeGreaterThan(3);
  });

  it('completes a full ride: pickup → board → transit → drop → paid', () => {
    const { js, ctx, peds } = setup();
    const job = firstOffer(js, ctx, 'ride');
    expect(js.accept(job.id, ctx).ok).toBe(true);
    expect(job.state).toBe('DRIVING_TO_PICKUP');
    expect(peds.live.has(job.id)).toBe(true);
    // arrive at pickup and stop
    ctx.px = job.pickup.loc.x; ctx.pz = job.pickup.loc.z; ctx.speed = 0;
    js.update(0.1, ctx);
    expect(job.state).toBe('PASSENGER_BOARDING');
    runUntil(js, ctx, () => job.state === 'IN_TRANSIT', 10);
    expect(job.state).toBe('IN_TRANSIT');
    expect(peds.live.has(job.id)).toBe(false); // they are in the vehicle, not teleported
    if (job.dropoff.offMap) {
      const r = js.leaveMap(job.dropoff.offMap);
      expect(r.paid).toBe(job.pay);
    } else {
      ctx.px = job.dropoff.loc.x; ctx.pz = job.dropoff.loc.z;
      let paid = 0;
      js.events.on('completed', (e) => { paid = e.paid; });
      runUntil(js, ctx, () => job.state === 'COMPLETED', 10);
      expect(job.state).toBe('COMPLETED');
      expect(paid).toBe(job.pay);
    }
    expect(js.active.length).toBe(0);
  });

  it('boarding is interrupted if the player drives off', () => {
    const { js, ctx } = setup();
    const job = firstOffer(js, ctx, 'ride');
    js.accept(job.id, ctx);
    ctx.px = job.pickup.loc.x; ctx.pz = job.pickup.loc.z;
    js.update(0.1, ctx);
    expect(job.state).toBe('PASSENGER_BOARDING');
    ctx.speed = 6;
    js.update(0.1, ctx);
    expect(job.state).toBe('DRIVING_TO_PICKUP');
  });

  it('passenger cancels with a what/why/next explanation if you take too long', () => {
    const { js, ctx } = setup();
    const job = firstOffer(js, ctx, 'ride');
    js.accept(job.id, ctx);
    let fail: { what: string; why: string; next: string } | null = null;
    js.events.on('failed', (f) => { fail = f; });
    ctx.px = 5000; // far away
    runUntil(js, ctx, () => job.state !== 'DRIVING_TO_PICKUP', 2000);
    expect(job.state).toBe('CANCELLED');
    expect(fail).not.toBeNull();
    expect(fail!.what.length && fail!.why.length && fail!.next.length).toBeTruthy();
  });

  it('offers expire', () => {
    const { js, ctx } = setup();
    const job = firstOffer(js, ctx, 'ride');
    ctx.now = job.offerExpiresAt + 1;
    js.update(0.01, ctx);
    expect(job.state).toBe('EXPIRED');
    expect(js.offers.includes(job)).toBe(false);
  });

  it('enforces vehicle capacity: danfo cannot deliver, car takes one passenger', () => {
    const danfo = setup('danfo');
    const d = firstOffer(setup('car').js, setup('car').ctx, 'delivery');
    expect(danfo.js.capacityProblem(d, vehicleById('danfo'))).toMatch(/food/);

    const car = setup('car');
    const r1 = firstOffer(car.js, car.ctx, 'ride');
    const r2 = firstOffer(car.js, car.ctx, 'ride');
    expect(car.js.accept(r1.id, car.ctx).ok).toBe(true);
    const second = car.js.accept(r2.id, car.ctx);
    expect(second.ok).toBe(false);
    expect(second.reason).toMatch(/seat/);
  });

  it('danfo can stack several passengers', () => {
    const { js, ctx } = setup('danfo');
    for (let i = 0; i < 4; i++) {
      const o = firstOffer(js, ctx, 'ride');
      expect(js.accept(o.id, ctx).ok).toBe(true);
    }
    expect(js.active.length).toBe(4);
  });

  it('delivery: waits for food, then delivers with payout', () => {
    const { js, ctx } = setup('okada', 3);
    ctx.hour = 13;
    const job = firstOffer(js, ctx, 'delivery');
    expect(js.accept(job.id, ctx).ok).toBe(true);
    ctx.px = job.pickup.loc.x; ctx.pz = job.pickup.loc.z;
    js.update(0.1, ctx);
    expect(job.state).toBe('ORDER_PICKUP');
    runUntil(js, ctx, () => job.state === 'DRIVING_TO_CUSTOMER', 200);
    expect(job.state).toBe('DRIVING_TO_CUSTOMER');
    expect(ctx.now).toBeGreaterThanOrEqual(job.readyAt! - 0.2);
    ctx.px = job.dropoff.loc.x; ctx.pz = job.dropoff.loc.z;
    let paid = -1;
    js.events.on('completed', (e) => { paid = e.paid; });
    runUntil(js, ctx, () => job.state === 'COMPLETED', 10);
    expect(job.state).toBe('COMPLETED');
    expect(paid).toBeGreaterThan(0);
  });

  it('computes a detour against a heading goal (Ketu)', () => {
    const { js, ctx } = setup('danfo');
    ctx.goal = js.exits.get('ketu')!.loc;
    const o = firstOffer(js, ctx, 'ride');
    expect(o.detour).toBeDefined();
    expect(Number.isFinite(o.detour!)).toBe(true);
  });

  it('player cancellation applies the penalty', () => {
    const { js, ctx } = setup();
    const o = firstOffer(js, ctx, 'ride');
    js.accept(o.id, ctx);
    expect(js.cancel(o.id).ok).toBe(true);
    expect(js.takePenalty()).toBeGreaterThan(0);
    expect(js.active.length).toBe(0);
  });
});
