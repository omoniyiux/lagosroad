import { PRICING, RESTAURANTS, CUSTOMER_NAMES, FOODS, type RestaurantConfig, type VehicleConfig } from '../core/config';
import passengerData from '../data/passengers.json';
import { Rng } from '../core/rng';
import { EventBus } from '../core/events';
import type { RoadGraph } from '../world/roadGraph';
import type { PoiData, RoadLoc } from '../world/types';
import { findRoute, type Route } from './navigation';
import { zoneAt, timeMultiplier, passengerDemandAt, deliveryDemandAt } from './demand';
import { passengerFare, deliveryPayout, latePenalty, surgeMultiplier, roundMoney, fuelCost } from './economy';

// ---------------------------------------------------------------- states

export type RideState =
  | 'OFFERED' | 'ACCEPTED' | 'DRIVING_TO_PICKUP' | 'ARRIVED' | 'PASSENGER_BOARDING' | 'IN_TRANSIT'
  | 'ARRIVED_AT_DESTINATION' | 'PASSENGER_EXITING' | 'COMPLETED'
  | 'DECLINED' | 'EXPIRED' | 'CANCELLED' | 'NO_SHOW' | 'FAILED';

export type DeliveryState =
  | 'OFFERED' | 'ACCEPTED' | 'DRIVING_TO_RESTAURANT' | 'ARRIVED_AT_RESTAURANT' | 'ORDER_PICKUP'
  | 'DRIVING_TO_CUSTOMER' | 'ARRIVED_AT_CUSTOMER' | 'DELIVERY_HANDOFF' | 'COMPLETED'
  | 'DECLINED' | 'EXPIRED' | 'TIMEOUT' | 'PLAYER_CANCELLED' | 'ORDER_CANCELLED';

export type JobState = RideState | DeliveryState;

const RIDE_FLOW: Record<RideState, RideState[]> = {
  OFFERED: ['ACCEPTED', 'DECLINED', 'EXPIRED'],
  ACCEPTED: ['DRIVING_TO_PICKUP'],
  DRIVING_TO_PICKUP: ['ARRIVED', 'CANCELLED', 'FAILED'],
  ARRIVED: ['PASSENGER_BOARDING', 'NO_SHOW'],
  PASSENGER_BOARDING: ['IN_TRANSIT', 'DRIVING_TO_PICKUP', 'CANCELLED'],
  IN_TRANSIT: ['ARRIVED_AT_DESTINATION', 'FAILED'],
  ARRIVED_AT_DESTINATION: ['PASSENGER_EXITING'],
  PASSENGER_EXITING: ['COMPLETED'],
  COMPLETED: [], DECLINED: [], EXPIRED: [], CANCELLED: [], NO_SHOW: [], FAILED: [],
};

const DELIVERY_FLOW: Record<DeliveryState, DeliveryState[]> = {
  OFFERED: ['ACCEPTED', 'DECLINED', 'EXPIRED'],
  ACCEPTED: ['DRIVING_TO_RESTAURANT'],
  DRIVING_TO_RESTAURANT: ['ARRIVED_AT_RESTAURANT', 'PLAYER_CANCELLED', 'ORDER_CANCELLED'],
  ARRIVED_AT_RESTAURANT: ['ORDER_PICKUP'],
  ORDER_PICKUP: ['DRIVING_TO_CUSTOMER', 'DRIVING_TO_RESTAURANT'],
  DRIVING_TO_CUSTOMER: ['ARRIVED_AT_CUSTOMER', 'TIMEOUT'],
  ARRIVED_AT_CUSTOMER: ['DELIVERY_HANDOFF'],
  DELIVERY_HANDOFF: ['COMPLETED', 'DRIVING_TO_CUSTOMER'],
  COMPLETED: [], DECLINED: [], EXPIRED: [], TIMEOUT: [], PLAYER_CANCELLED: [], ORDER_CANCELLED: [],
};

export function canTransition(kind: JobKind, from: JobState, to: JobState): boolean {
  const flow = (kind === 'ride' ? RIDE_FLOW : DELIVERY_FLOW) as Record<string, string[]>;
  return flow[from]?.includes(to) ?? false;
}

const TERMINAL = new Set<JobState>(['COMPLETED', 'DECLINED', 'EXPIRED', 'CANCELLED', 'NO_SHOW', 'FAILED', 'TIMEOUT', 'PLAYER_CANCELLED', 'ORDER_CANCELLED']);
export const isTerminal = (s: JobState) => TERMINAL.has(s);

// ---------------------------------------------------------------- data

export type JobKind = 'ride' | 'delivery';

export interface Place {
  loc: RoadLoc;
  /** where the NPC stands (road side) */
  curbX: number;
  curbZ: number;
  label: string;
  zone: string;
  /** off-map destination id (e.g. 'ketu') */
  offMap?: string;
}

export interface PassengerType {
  id: string; label: string; weight: number; boardSec: number; patience: number; luggage: boolean;
}
const PASSENGER_TYPES = passengerData.types as PassengerType[];
const PASSENGER_NAMES = passengerData.names;

export interface Job {
  id: string;
  kind: JobKind;
  state: JobState;
  /** real seconds */
  createdAt: number;
  offerExpiresAt: number;
  pickup: Place; // passenger pickup, or restaurant
  dropoff: Place; // destination, or customer
  who: string; // passenger or customer name
  detail: string; // passenger type or food
  restaurant?: RestaurantConfig;
  ptype?: PassengerType;
  pay: number;
  surge: number;
  tripKm: number;
  tripMin: number;
  /** estimates when offered */
  pickupDist: number;
  pickupEta: number;
  estFuelCost: number;
  /** Detour vs driving straight to the heading goal (m), if a goal is set. */
  detour?: number;
  acceptedAt?: number;
  patienceUntil?: number;
  readyAt?: number;
  deadlineAt?: number;
  timer: number;
  /** every state this job has been in, in order */
  history: JobState[];
  late?: number;
  tip?: number;
}

export interface FailureInfo {
  job: Job;
  what: string;
  why: string;
  next: string;
}

export type JobEvents = {
  offer: Job;
  accepted: Job;
  stage: { job: Job; message: string };
  completed: { job: Job; paid: number; breakdown: string };
  failed: FailureInfo;
  info: string;
};

export interface JobContext {
  now: number;
  hour: number;
  px: number;
  pz: number;
  heading: number;
  speed: number;
  vehicle: VehicleConfig;
  weatherDemand: number;
  rain: number;
  /** player's heading goal (e.g. Ketu exit), if set */
  goal?: RoadLoc | null;
  /** progression perks: fare multiplier and offer-rate multiplier */
  fareMultiplier?: number;
  offerRate?: number;
}

/** Interface the pedestrian sim implements so passengers visibly walk. */
export interface JobPeds {
  spawn(id: string, x: number, z: number, kind: 'passenger' | 'customer' | 'staff'): void;
  walkTo(id: string, x: number, z: number, removeOnArrive: boolean): void;
  remove(id: string): void;
}

export interface JobSystemOptions {
  maxOffers: number;
  offerLifetime: number;
  /** mean seconds between offers at demand 1.0 */
  offerInterval: number;
  stopRadius: number;
  stopSpeed: number;
}

const DEFAULT_OPTIONS: JobSystemOptions = { maxOffers: 3, offerLifetime: 28, offerInterval: 9, stopRadius: 13, stopSpeed: 1.6 };

// ---------------------------------------------------------------- system

export class JobSystem {
  readonly events = new EventBus<JobEvents>();
  offers: Job[] = [];
  active: Job[] = [];
  private nextId = 1;
  private offerClock = 2; // first offer quickly
  private opts: JobSystemOptions;
  private restaurantPlaces = new Map<string, Place>();
  readonly exits: Map<string, Place> = new Map();

  constructor(
    private g: RoadGraph,
    private pois: PoiData[],
    private rng: Rng,
    private peds: JobPeds,
    exits: { id: string; name: string; via: string; node: number }[],
    opts: Partial<JobSystemOptions> = {},
  ) {
    this.opts = { ...DEFAULT_OPTIONS, ...opts };
    for (const r of RESTAURANTS) {
      const p = this.placeAt(r.x, r.z, 1);
      if (p) this.restaurantPlaces.set(r.id, { ...p, label: `${r.name}, ${p.label.split(',')[0]}` });
    }
    for (const ex of exits) {
      const [x, z] = g.nodes[ex.node];
      const p = this.placeAt(x, z, 0);
      if (p) this.exits.set(ex.id, { ...p, label: `${ex.name} (via ${ex.via})`, zone: ex.name, offMap: ex.id });
    }
  }

  restaurantPlace(id: string) {
    return this.restaurantPlaces.get(id);
  }

  // ------------------------------------------------ placement helpers

  /** Snap a point to the road network and build a Place with a readable label. */
  placeAt(x: number, z: number, side: number = this.rng.chance(0.5) ? 1 : -1): Place | null {
    const n = this.g.nearest(x, z, (e) => e.cls !== 'busway' && e.cls !== 'trunk_link', 120);
    if (!n) return null;
    const e = this.g.edges[n.edge];
    const s = Math.min(Math.max(n.s, 4), Math.max(4, this.g.edgeLength(n.edge) - 4));
    const p = this.g.pointAt(n.edge, s);
    const sideSign = side === 0 ? 1 : side;
    const off = e.width / 2 + 1.3;
    const curbX = p.x + -p.tz * off * sideSign;
    const curbZ = p.z + p.tx * off * sideSign;
    return { loc: { edge: n.edge, s, x: p.x, z: p.z }, curbX, curbZ, label: this.labelFor(p.x, p.z, n.edge), zone: zoneAt(p.x, p.z).name };
  }

  labelFor(x: number, z: number, edge: number): string {
    const road = this.g.roadName(edge);
    let best: PoiData | null = null;
    let bd = 140;
    for (const poi of this.pois) {
      if (!poi.name) continue;
      const d = Math.hypot(poi.x - x, poi.z - z);
      if (d < bd) { bd = d; best = poi; }
    }
    const named = road === 'side street' || road === 'unnamed road' ? this.nearestNamedRoad(x, z) : null;
    const roadLabel = road === 'side street' || road === 'unnamed road' ? (named ? `${road} off ${named}` : `${road}`) : road;
    return best ? `${roadLabel}, near ${best.name}` : `${roadLabel}, ${zoneAt(x, z).name}`;
  }

  private nearestNamedRoad(x: number, z: number): string | null {
    const n = this.g.nearest(x, z, (e) => !!e.name && e.cls !== 'busway', 250);
    return n ? this.g.edges[n.edge].name : null;
  }

  private randomPlaceNear(x: number, z: number, minR: number, maxR: number, weight: (x: number, z: number) => number, tries = 7): Place | null {
    let best: Place | null = null;
    let bestW = -1;
    for (let i = 0; i < tries; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(minR, maxR);
      const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
      const p = this.placeAt(cx, cz);
      if (!p) continue;
      const w = weight(p.loc.x, p.loc.z) * this.rng.range(0.6, 1.4);
      if (w > bestW) { bestW = w; best = p; }
    }
    return best;
  }

  route(from: RoadLoc, to: RoadLoc, vehicle?: VehicleConfig): Route | null {
    return findRoute(this.g, from, to, { roughTolerance: vehicle?.roughTolerance ?? 0.5 });
  }

  playerLoc(ctx: JobContext): RoadLoc | null {
    const n = this.g.nearest(ctx.px, ctx.pz, (e) => e.cls !== 'busway', 300);
    return n;
  }

  // ------------------------------------------------ offers

  private surge(ctx: JobContext, x: number, z: number): number {
    const zs = zoneAt(x, z);
    const night = ctx.hour < 5.5 || ctx.hour > 20.5;
    return surgeMultiplier(timeMultiplier('passenger', ctx.hour, zs.zone), ctx.rain, night);
  }

  makeRideOffer(ctx: JobContext): Job | null {
    const hour = ctx.hour;
    const pickup = this.randomPlaceNear(ctx.px, ctx.pz, 60, 750, (x, z) => passengerDemandAt(x, z, hour, 1));
    if (!pickup) return null;
    const ketu = PRICING.offMapTrips.ketu;
    const ketuShare = ctx.vehicle.id === 'danfo' ? ketu.share * 2.5 : ketu.share;
    let dropoff: Place | null = null;
    if (this.exits.has('ketu') && this.rng.chance(ketuShare)) dropoff = this.exits.get('ketu')!;
    else dropoff = this.randomPlaceNear(pickup.loc.x, pickup.loc.z, 350, 1900, (x, z) => zoneAt(x, z).density);
    if (!dropoff) return null;
    const trip = this.route(pickup.loc, dropoff.loc, ctx.vehicle);
    if (!trip || trip.length < 250) return null;
    const ptype = this.pickPassengerType();
    let km = trip.length / 1000, min = trip.time / 60;
    if (dropoff.offMap === 'ketu') { km += ketu.extraKm; min += ketu.extraMin; }
    const surge = this.surge(ctx, pickup.loc.x, pickup.loc.z);
    const pay = roundMoney(passengerFare(PRICING.fareProfiles[ctx.vehicle.fareProfile], km, min, surge) * (ctx.fareMultiplier ?? 1));
    return this.finishOffer(ctx, 'ride', pickup, dropoff, trip, surge, pay, this.rng.pick(PASSENGER_NAMES), ptype.label, { ptype });
  }

  makeDeliveryOffer(ctx: JobContext): Job | null {
    const hour = ctx.hour;
    const open = RESTAURANTS.filter((r) => {
      const [o, c] = r.open;
      return hour >= o && hour < c && this.restaurantPlaces.has(r.id);
    });
    const cands = open
      .map((r) => ({ r, d: Math.hypot(r.x - ctx.px, r.z - ctx.pz) }))
      .filter((c) => c.d < 1500);
    if (!cands.length) return null;
    const weights: Record<string, number> = {};
    for (const c of cands) weights[c.r.id] = c.r.popularity * (1.6 - c.d / 1500);
    const rid = this.rng.weighted(weights);
    const restaurant = cands.find((c) => c.r.id === rid)!.r;
    const rp = this.restaurantPlaces.get(restaurant.id)!;
    const customer = this.randomPlaceNear(rp.loc.x, rp.loc.z, 300, 1600, (x, z) => deliveryDemandAt(x, z, hour, 1));
    if (!customer) return null;
    const trip = this.route(rp.loc, customer.loc, ctx.vehicle);
    if (!trip || trip.length < 250) return null;
    const surge = this.surge(ctx, rp.loc.x, rp.loc.z);
    const pay = roundMoney(deliveryPayout(trip.length / 1000, surge) * (ctx.fareMultiplier ?? 1));
    const job = this.finishOffer(ctx, 'delivery', rp, customer, trip, surge, pay, this.rng.pick(CUSTOMER_NAMES), this.rng.pick(FOODS), { restaurant });
    return job;
  }

  private pickPassengerType(): PassengerType {
    const w: Record<string, number> = {};
    for (const t of PASSENGER_TYPES) w[t.id] = t.weight;
    const id = this.rng.weighted(w);
    return PASSENGER_TYPES.find((t) => t.id === id)!;
  }

  private finishOffer(ctx: JobContext, kind: JobKind, pickup: Place, dropoff: Place, trip: Route, surge: number, pay: number, who: string, detail: string, extra: Partial<Job>): Job | null {
    const from = this.playerLoc(ctx);
    if (!from) return null;
    const toPickup = this.route(from, pickup.loc, ctx.vehicle);
    if (!toPickup) return null;
    const totalKm = (toPickup.length + trip.length) / 1000;
    const job: Job = {
      id: `J${this.nextId++}`,
      kind,
      state: 'OFFERED',
      createdAt: ctx.now,
      offerExpiresAt: ctx.now + this.opts.offerLifetime,
      pickup,
      dropoff,
      who,
      detail,
      pay,
      surge,
      tripKm: trip.length / 1000,
      tripMin: trip.time / 60,
      pickupDist: toPickup.length,
      pickupEta: toPickup.time,
      estFuelCost: roundMoney(fuelCost(totalKm * ctx.vehicle.litresPerKm)),
      timer: 0,
      history: ['OFFERED'],
      ...extra,
    };
    if (ctx.goal) job.detour = this.detour(from, job, ctx.goal, ctx.vehicle);
    return job;
  }

  /** Extra metres this job adds compared with driving straight to the goal. */
  detour(from: RoadLoc, job: Job, goal: RoadLoc, vehicle?: VehicleConfig): number {
    const direct = this.route(from, goal, vehicle);
    const a = this.route(from, job.pickup.loc, vehicle);
    const b = this.route(job.pickup.loc, job.dropoff.loc, vehicle);
    const c = job.dropoff.offMap ? { length: 0 } : this.route(job.dropoff.loc, goal, vehicle);
    if (!direct || !a || !b || !c) return Infinity;
    return a.length + b.length + c.length - direct.length;
  }

  // ------------------------------------------------ player actions

  /** Explain why the player can't take a job, or null if they can. */
  capacityProblem(job: Job, vehicle: VehicleConfig): string | null {
    if (job.kind === 'delivery' && !vehicle.canDeliver) return `A ${vehicle.name} can't take food orders. Switch to a car or okada for deliveries.`;
    if (this.active.length >= vehicle.maxJobs) return `You already have ${this.active.length} active job${this.active.length > 1 ? 's' : ''} — the ${vehicle.name} limit. Finish one first.`;
    if (job.kind === 'ride') {
      const riders = this.active.filter((j) => j.kind === 'ride').length;
      if (riders >= vehicle.maxPassengers) return `No free seat: a ${vehicle.name} takes ${vehicle.maxPassengers} passenger${vehicle.maxPassengers > 1 ? 's' : ''} at a time.`;
    }
    return null;
  }

  accept(id: string, ctx: JobContext): { ok: boolean; reason?: string } {
    const job = this.offers.find((o) => o.id === id);
    if (!job) return { ok: false, reason: 'That offer is no longer available.' };
    const problem = this.capacityProblem(job, ctx.vehicle);
    if (problem) return { ok: false, reason: problem };
    this.offers = this.offers.filter((o) => o !== job);
    this.set(job, 'ACCEPTED');
    job.acceptedAt = ctx.now;
    if (job.kind === 'ride') {
      const pt = job.ptype!;
      job.patienceUntil = ctx.now + (job.pickupEta * 2.2 + 60) * pt.patience;
      this.set(job, 'DRIVING_TO_PICKUP');
      this.peds.spawn(job.id, job.pickup.curbX, job.pickup.curbZ, 'passenger');
    } else {
      const r = job.restaurant!;
      job.readyAt = ctx.now + this.rng.range(r.prepSec[0], r.prepSec[1]);
      const ready = Math.max(job.pickupEta, job.readyAt - ctx.now);
      job.deadlineAt = ctx.now + ready + job.tripMin * 60 * 1.8 + 75;
      this.set(job, 'DRIVING_TO_RESTAURANT');
    }
    this.active.push(job);
    this.events.emit('accepted', job);
    return { ok: true };
  }

  decline(id: string) {
    const job = this.offers.find((o) => o.id === id);
    if (!job) return;
    this.set(job, 'DECLINED');
    this.offers = this.offers.filter((o) => o !== job);
  }

  /** Player cancels an active job. Only allowed before the passenger/food is on board. */
  cancel(id: string): { ok: boolean; reason?: string } {
    const job = this.active.find((j) => j.id === id);
    if (!job) return { ok: false, reason: 'No such job.' };
    const cancellable = job.state === 'DRIVING_TO_PICKUP' || job.state === 'DRIVING_TO_RESTAURANT';
    if (!cancellable) return { ok: false, reason: job.kind === 'ride' ? 'The passenger is already on board — drop them at their destination.' : 'You already have the food — deliver it.' };
    this.set(job, job.kind === 'ride' ? 'CANCELLED' : 'PLAYER_CANCELLED');
    this.finishFail(job, {
      what: `You cancelled ${job.kind === 'ride' ? `${job.who}'s ride` : `the ${job.restaurant!.name} order`}.`,
      why: `Cancelling after accepting costs a ₦${PRICING.cancelPenalty} penalty.`,
      next: 'Only accept jobs you can reach — check the pickup distance on the card.',
    }, PRICING.cancelPenalty);
    this.active = this.active.filter((j) => j !== job);
    return { ok: true };
  }

  // ------------------------------------------------ simulation

  /** Drops expired offers, generates new ones, advances active jobs. Returns penalties to apply. */
  update(dt: number, ctx: JobContext): { earned: { job: Job; amount: number }[]; penalties: number } {
    const result = { earned: [] as { job: Job; amount: number }[], penalties: 0 };
    // expire offers
    for (const o of this.offers) if (ctx.now > o.offerExpiresAt) this.set(o, 'EXPIRED');
    this.offers = this.offers.filter((o) => o.state === 'OFFERED');

    // generate
    this.offerClock -= dt;
    if (this.offerClock <= 0) {
      const zs = zoneAt(ctx.px, ctx.pz);
      const demand = Math.max(0.25, ((zs.passengerDemand * timeMultiplier('passenger', ctx.hour, zs.zone) + zs.deliveryDemand * timeMultiplier('delivery', ctx.hour, zs.zone)) / 2) * ctx.weatherDemand);
      this.offerClock = (this.opts.offerInterval / (demand * (ctx.offerRate ?? 1))) * this.rng.range(0.6, 1.4);
      if (this.offers.length < this.opts.maxOffers) {
        const deliveryShare = ctx.vehicle.canDeliver ? 0.4 * (timeMultiplier('delivery', ctx.hour) / Math.max(0.2, timeMultiplier('passenger', ctx.hour))) : 0;
        const wantDelivery = this.rng.chance(Math.min(0.7, deliveryShare));
        const job = wantDelivery ? this.makeDeliveryOffer(ctx) ?? this.makeRideOffer(ctx) : this.makeRideOffer(ctx);
        if (job) {
          this.offers.push(job);
          this.events.emit('offer', job);
        } else this.offerClock = Math.min(this.offerClock, 1); // placement failed: retry soon
      }
    }

    // advance active jobs
    for (const job of this.active) {
      if (job.kind === 'ride') this.updateRide(job, dt, ctx, result);
      else this.updateDelivery(job, dt, ctx, result);
    }
    this.active = this.active.filter((j) => !isTerminal(j.state));
    return result;
  }

  private near(place: Place, ctx: JobContext): boolean {
    return Math.hypot(ctx.px - place.loc.x, ctx.pz - place.loc.z) < this.opts.stopRadius && Math.abs(ctx.speed) < this.opts.stopSpeed;
  }

  private door(ctx: JobContext): [number, number] {
    const rx = -Math.cos(ctx.heading), rz = Math.sin(ctx.heading);
    const off = ctx.vehicle.width / 2 + 0.4;
    return [ctx.px + rx * off, ctx.pz + rz * off];
  }

  private updateRide(job: Job, dt: number, ctx: JobContext, result: { earned: { job: Job; amount: number }[]; penalties: number }) {
    const pt = job.ptype!;
    switch (job.state) {
      case 'DRIVING_TO_PICKUP': {
        if (ctx.now > job.patienceUntil!) {
          this.set(job, 'CANCELLED');
          this.peds.walkTo(job.id, job.pickup.curbX + 12, job.pickup.curbZ, true);
          this.finishFail(job, {
            what: `${job.who} cancelled the ride.`,
            why: `They waited too long at ${job.pickup.label}.`,
            next: 'Accept pickups that are closer, or avoid stacking jobs in heavy traffic.',
          }, 0);
          return;
        }
        if (this.near(job.pickup, ctx)) {
          this.set(job, 'ARRIVED');
          this.set(job, 'PASSENGER_BOARDING');
          job.timer = 1.6 + pt.boardSec;
          const [dx, dz] = this.door(ctx);
          this.peds.walkTo(job.id, dx, dz, false);
          this.events.emit('stage', { job, message: `${job.who} is getting in…` });
        }
        break;
      }
      case 'PASSENGER_BOARDING': {
        if (Math.abs(ctx.speed) > 2.5 || Math.hypot(ctx.px - job.pickup.loc.x, ctx.pz - job.pickup.loc.z) > 18) {
          this.set(job, 'DRIVING_TO_PICKUP');
          this.peds.walkTo(job.id, job.pickup.curbX, job.pickup.curbZ, false);
          this.events.emit('stage', { job, message: `You moved off before ${job.who} got in. Stop and wait for them.` });
          break;
        }
        const [dx, dz] = this.door(ctx);
        this.peds.walkTo(job.id, dx, dz, false);
        job.timer -= dt;
        if (job.timer <= 0) {
          this.peds.remove(job.id);
          this.set(job, 'IN_TRANSIT');
          this.events.emit('stage', { job, message: `${job.who} is on board → ${job.dropoff.label}` });
        }
        break;
      }
      case 'IN_TRANSIT': {
        // Off-map trips complete via the exit gateway (see completeOffMap).
        if (!job.dropoff.offMap && this.near(job.dropoff, ctx)) {
          this.set(job, 'ARRIVED_AT_DESTINATION');
          this.set(job, 'PASSENGER_EXITING');
          job.timer = 1.2 + pt.boardSec * 0.6;
          const [dx, dz] = this.door(ctx);
          this.peds.spawn(job.id, dx, dz, 'passenger');
          this.peds.walkTo(job.id, job.dropoff.curbX + (job.dropoff.curbX - job.dropoff.loc.x) * 3, job.dropoff.curbZ + (job.dropoff.curbZ - job.dropoff.loc.z) * 3, true);
        }
        break;
      }
      case 'PASSENGER_EXITING': {
        job.timer -= dt;
        if (job.timer <= 0) this.complete(job, job.pay, 'Fare', result);
        break;
      }
    }
  }

  private updateDelivery(job: Job, dt: number, ctx: JobContext, result: { earned: { job: Job; amount: number }[]; penalties: number }) {
    switch (job.state) {
      case 'DRIVING_TO_RESTAURANT':
        if (this.near(job.pickup, ctx)) {
          this.set(job, 'ARRIVED_AT_RESTAURANT');
          this.set(job, 'ORDER_PICKUP');
          this.peds.spawn(job.id, job.pickup.curbX, job.pickup.curbZ, 'staff');
        }
        break;
      case 'ORDER_PICKUP': {
        if (Math.hypot(ctx.px - job.pickup.loc.x, ctx.pz - job.pickup.loc.z) > 20) {
          this.set(job, 'DRIVING_TO_RESTAURANT');
          this.peds.remove(job.id);
          this.events.emit('stage', { job, message: `You left ${job.restaurant!.name} without the order.` });
          break;
        }
        const wait = job.readyAt! - ctx.now;
        if (wait > 0) {
          job.timer -= dt;
          if (job.timer <= 0) {
            job.timer = 8;
            this.events.emit('stage', { job, message: `Order not ready yet — about ${Math.ceil(wait)}s. ${job.restaurant!.name} is packing it.` });
          }
        } else {
          const [dx, dz] = this.door(ctx);
          this.peds.walkTo(job.id, dx, dz, true);
          this.set(job, 'DRIVING_TO_CUSTOMER');
          this.events.emit('stage', { job, message: `Picked up ${job.detail}. Deliver to ${job.who}.` });
        }
        break;
      }
      case 'DRIVING_TO_CUSTOMER': {
        const late = ctx.now - job.deadlineAt!;
        if (late > 180) {
          this.set(job, 'TIMEOUT');
          this.finishFail(job, {
            what: `${job.who} cancelled the order.`,
            why: `It was more than 3 minutes past the delivery deadline.`,
            next: 'Check the deadline on the card before stacking deliveries with rides.',
          }, 0);
          return;
        }
        const d = Math.hypot(ctx.px - job.dropoff.loc.x, ctx.pz - job.dropoff.loc.z);
        if (d < 70 && job.timer >= 0) {
          job.timer = -1; // customer comes out once
          this.peds.spawn(job.id, job.dropoff.curbX + (job.dropoff.curbX - job.dropoff.loc.x) * 4, job.dropoff.curbZ + (job.dropoff.curbZ - job.dropoff.loc.z) * 4, 'customer');
          this.peds.walkTo(job.id, job.dropoff.curbX, job.dropoff.curbZ, false);
        }
        if (this.near(job.dropoff, ctx)) {
          this.set(job, 'ARRIVED_AT_CUSTOMER');
          this.set(job, 'DELIVERY_HANDOFF');
          job.timer = 2.2;
          const [dx, dz] = this.door(ctx);
          this.peds.walkTo(job.id, dx, dz, false);
        }
        break;
      }
      case 'DELIVERY_HANDOFF': {
        if (Math.abs(ctx.speed) > 2.5) {
          this.set(job, 'DRIVING_TO_CUSTOMER');
          this.events.emit('stage', { job, message: `Stop so ${job.who} can collect the food.` });
          break;
        }
        job.timer -= dt;
        if (job.timer <= 0) {
          const late = Math.max(0, ctx.now - job.deadlineAt!);
          job.late = late;
          const penalty = latePenalty(late);
          job.tip = late === 0 && this.rng.chance(PRICING.delivery.tipChance) ? roundMoney(this.rng.range(PRICING.delivery.tipMin, PRICING.delivery.tipMax)) : 0;
          this.peds.walkTo(job.id, job.dropoff.curbX + (job.dropoff.curbX - job.dropoff.loc.x) * 4, job.dropoff.curbZ + (job.dropoff.curbZ - job.dropoff.loc.z) * 4, true);
          const paid = Math.max(0, job.pay - penalty) + job.tip;
          const parts = [`Payout ₦${job.pay.toLocaleString()}`];
          if (penalty) parts.push(`late −₦${penalty.toLocaleString()}`);
          if (job.tip) parts.push(`tip +₦${job.tip.toLocaleString()}`);
          this.complete(job, paid, parts.join(', '), result);
        }
        break;
      }
    }
  }

  /** Called when the player leaves the map via an exit. Pays off-map riders, fails the rest. */
  leaveMap(exitId: string): { paid: number; failed: number } {
    let paid = 0, failed = 0;
    const earned: { job: Job; amount: number }[] = [];
    for (const job of [...this.active]) {
      if (job.kind === 'ride' && job.state === 'IN_TRANSIT' && job.dropoff.offMap === exitId) {
        this.set(job, 'ARRIVED_AT_DESTINATION');
        this.set(job, 'PASSENGER_EXITING');
        this.complete(job, job.pay, 'Fare', { earned });
        paid += job.pay;
      } else {
        const onBoard = job.state === 'IN_TRANSIT' || job.state === 'DRIVING_TO_CUSTOMER';
        this.set(job, job.kind === 'ride' ? (onBoard ? 'FAILED' : 'CANCELLED') : onBoard ? 'TIMEOUT' : 'PLAYER_CANCELLED');
        this.finishFail(job, { what: `${job.who}'s job was abandoned.`, why: 'You left Ikorodu with it unfinished.', next: 'Finish local jobs before heading out.' }, 0);
        failed++;
      }
    }
    this.active = this.active.filter((j) => !isTerminal(j.state));
    return { paid, failed };
  }

  private complete(job: Job, amount: number, breakdown: string, result: { earned: { job: Job; amount: number }[] }) {
    this.set(job, 'COMPLETED');
    result.earned.push({ job, amount });
    this.events.emit('completed', { job, paid: amount, breakdown });
  }

  private finishFail(job: Job, info: Omit<FailureInfo, 'job'>, penalty: number) {
    if (penalty) this.pendingPenalty += penalty;
    this.peds.remove(job.id);
    this.events.emit('failed', { job, ...info });
  }

  pendingPenalty = 0;

  /** Consume penalties raised by cancellations since last call. */
  takePenalty(): number {
    const p = this.pendingPenalty;
    this.pendingPenalty = 0;
    return p;
  }

  private set(job: Job, to: JobState) {
    if (!canTransition(job.kind, job.state, to)) throw new Error(`Illegal ${job.kind} transition ${job.state} → ${to}`);
    job.state = to;
    job.history.push(to);
  }

  /** The place the player should drive to next for a job. */
  target(job: Job): Place | null {
    switch (job.state) {
      case 'DRIVING_TO_PICKUP': case 'PASSENGER_BOARDING': case 'DRIVING_TO_RESTAURANT': case 'ORDER_PICKUP': return job.pickup;
      case 'IN_TRANSIT': case 'PASSENGER_EXITING': case 'DRIVING_TO_CUSTOMER': case 'DELIVERY_HANDOFF': return job.dropoff;
      default: return null;
    }
  }
}

export function stageLabel(job: Job): string {
  switch (job.state) {
    case 'DRIVING_TO_PICKUP': return `Pick up ${job.who}`;
    case 'PASSENGER_BOARDING': return `${job.who} boarding`;
    case 'IN_TRANSIT': return `Drop ${job.who}`;
    case 'PASSENGER_EXITING': return `${job.who} getting out`;
    case 'DRIVING_TO_RESTAURANT': return `Collect order at ${job.restaurant!.name}`;
    case 'ORDER_PICKUP': return `Waiting for order`;
    case 'DRIVING_TO_CUSTOMER': return `Deliver to ${job.who}`;
    case 'DELIVERY_HANDOFF': return `Handing over to ${job.who}`;
    default: return job.state;
  }
}
