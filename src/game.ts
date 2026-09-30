import * as THREE from 'three';
import { ENV, HOODS, PRICING, TRAFFIC, vehicleById, type VehicleConfig, type WeatherKind } from './core/config';
import { GameClock } from './core/clock';
import { clamp, damp, formatDistance, formatNaira } from './core/math';
import { Rng } from './core/rng';
import { clearSave, loadSave, writeSave, type SaveData } from './core/save';
import { autopilotInput } from './sim/autopilot';
import { timeMultiplier, zoneAt, passengerDemandAt, deliveryDemandAt } from './sim/demand';
import { surgeMultiplier, Wallet } from './sim/economy';
import { JobSystem, stageLabel, type Job, type JobContext, type Place } from './sim/jobs';
import { findRoute, nextTurn, routeProgress, type Route, type RouteProgress } from './sim/navigation';
import { PedestrianSim } from './sim/pedestrians';
import { TrafficSim } from './sim/traffic';
import { VehicleBody, type DriveInput, type GroundKind } from './sim/vehiclePhysics';
import { WeatherSystem } from './sim/weather';
import { StaticCollider } from './world/collider';
import { RoadGraph } from './world/roadGraph';
import type { RoadLoc, WorldData } from './world/types';
import { GuideArrow, Markers, PedRenderer, RouteRibbon, TrafficRenderer, type MarkerKind } from './render/actors';
import { ChaseCamera } from './render/camera';
import { Environment } from './render/environment';
import { vehicleGeometry } from './render/meshes';
import { buildWorld, type BuiltWorld, type FuelStation } from './render/worldBuilder';
import { Hud } from './ui/hud';
import { Input, type Action } from './ui/input';
import { Menus, touchControls } from './ui/menu';
import { Minimap, type MapMarker } from './ui/minimap';

type Mode = 'menu' | 'play' | 'pause' | 'summary';

const MARKER_COLOR: Record<MarkerKind, string> = { pickup: '#3ddc84', dropoff: '#4da3ff', restaurant: '#ff9f1c', customer: '#c77dff', fuel: '#ffd166', exit: '#ff5d8f' };
const WEATHER_LABEL: Record<WeatherKind, string> = { sunny: 'Sunny', overcast: 'Overcast', rain: 'Rain' };
const FIXED_DT = 1 / 60;

interface NavTarget {
  key: string;
  place: Place;
  kind: MarkerKind;
}

export class Game {
  // --- three
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  chase: ChaseCamera;
  env: Environment;
  built: BuiltWorld;
  private trafficR: TrafficRenderer;
  private pedR: PedRenderer;
  private markers: Markers;
  private ribbon: RouteRibbon;
  private arrow: GuideArrow;
  private playerMesh: THREE.Group | null = null;
  private headlight: THREE.SpotLight;
  // --- sim
  graph: RoadGraph;
  collider: StaticCollider;
  rng = new Rng(Date.now() & 0xffff);
  clock = new GameClock(ENV.startHour, ENV.gameMinutesPerRealSecond);
  weather: WeatherSystem;
  wallet = new Wallet();
  body!: VehicleBody;
  vehicle!: VehicleConfig;
  jobs: JobSystem;
  traffic: TrafficSim;
  peds: PedestrianSim;
  // --- ui
  hud: Hud;
  minimap: Minimap;
  menus: Menus;
  input = new Input();
  // --- state
  mode: Mode = 'menu';
  quality: 'high' | 'low';
  now = 0;
  route: Route | null = null;
  private routeKey = '';
  private routeProg: RouteProgress | null = null;
  private lastRouteAt = -10;
  focusId: string | null = null;
  goal: string | null = null;
  demandOn = false;
  autopilot = false;
  /** debug: simulation speed multiplier */
  timeScale = 1;
  private apBlocked = 0;
  private apOvertake = 0;
  private acc = 0;
  private lastT = 0;
  private hudClock = 0;
  private saveClock = 0;
  private heatClock = 0;
  private shiftStart = { earned: 0, rides: 0, deliveries: 0, fuelSpent: 0, penalties: 0, failed: 0, minutes: 0, odo: 0 };
  private shift = 1;
  private potholeCooldown = 0;
  private bumpCooldown = 0;
  private exitPrompt: string | null = null;
  private outOfFuelWarned = false;
  private perfBox: HTMLElement | null = null;
  private frameTimes: number[] = [];
  private simTimes: number[] = [];
  private prevSpeed = 0;
  errors: string[] = [];
  /** recent finished jobs (for debugging / automated checks) */
  completedLog: { id: string; kind: string; paid: number; history: string[] }[] = [];

  constructor(public world: WorldData, private container: HTMLElement) {
    const params = new URLSearchParams(location.search);
    const coarse = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 700;
    this.quality = (params.get('q') as 'high' | 'low') ?? (coarse ? 'low' : 'high');

    this.renderer = new THREE.WebGLRenderer({ antialias: this.quality === 'high', powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality === 'high' ? 1.75 : 1));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = this.quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.append(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 1200);
    this.chase = new ChaseCamera(this.camera, this.renderer.domElement);
    window.addEventListener('resize', () => this.resize());

    this.graph = new RoadGraph(world);
    this.collider = new StaticCollider(world.buildings);
    const buildingsOnly = new StaticCollider(world.buildings);
    this.chase.occluded = (x, z) => buildingsOnly.blocked(x, z, 0.4);
    this.built = buildWorld(world, this.graph, this.collider, this.quality);
    this.scene.add(this.built.root);
    this.env = new Environment(this.scene, this.built, this.quality === 'high');
    this.weather = new WeatherSystem(this.rng, 'sunny');

    const maxAgents = TRAFFIC.maxAgents;
    this.trafficR = new TrafficRenderer(this.scene, maxAgents, this.quality === 'high');
    this.pedR = new PedRenderer(this.scene, 220, false);
    this.markers = new Markers(this.scene);
    this.ribbon = new RouteRibbon(this.scene);
    this.arrow = new GuideArrow(this.scene);
    this.headlight = new THREE.SpotLight(0xfff1d0, 0, 80, 0.6, 0.45, 1);
    this.scene.add(this.headlight, this.headlight.target);

    this.peds = new PedestrianSim(this.graph, this.rng, this.built.idleSpots);
    this.traffic = new TrafficSim(this.graph, this.rng);
    this.jobs = new JobSystem(this.graph, world.pois, this.rng, this.peds, world.meta.exits);
    this.wireJobs();

    const ui = document.createElement('div');
    ui.className = 'ui';
    container.append(ui);
    this.hud = new Hud(ui, {
      accept: (id) => this.accept(id),
      decline: (id) => this.jobs.decline(id),
      cancel: (id) => this.cancelJob(id),
      focus: (id) => (this.focusId = id),
      toggleGoal: () => this.toggleGoal(),
      toggleDemand: () => this.toggleDemand(),
      pause: () => this.pause(),
      prompt: () => this.onAction('confirm'),
      camera: () => this.chase.cycle(),
    });
    this.minimap = new Minimap(this.hud.minimapSlot, world);
    this.menus = new Menus(ui);
    if (coarse) touchControls(ui, this.input.touch);
    this.input.onAction((a) => this.onAction(a));
    this.hud.setVisible(false);
  }

  // ================================================================ lifecycle

  showTitle(problem?: string) {
    this.mode = 'menu';
    this.hud.setVisible(false);
    const { data, problem: p } = loadSave();
    this.menus.title(data, this.world.meta.attribution, () => data && this.startFromSave(data), () => this.menus.vehicleSelect((id) => this.newShift(id), () => this.showTitle()), problem ?? p);
  }

  newShift(vehicleId: string, keepMoney = false) {
    if (!keepMoney) {
      clearSave();
      this.wallet = new Wallet();
      this.clock.totalMinutes = ENV.startHour * 60;
      this.weather.set('sunny');
      this.shift = 1;
    }
    this.setVehicle(vehicleId);
    this.spawnAtGarage();
    this.body.fuel = this.vehicle.tankLitres;
    this.beginPlay();
  }

  startFromSave(d: SaveData) {
    this.wallet = new Wallet(d.wallet);
    this.wallet.stats = { ...d.stats };
    this.clock.totalMinutes = d.clockMinutes;
    this.weather.set(d.weather, d.weatherRemaining);
    this.weather.blend = 1;
    this.shift = d.shift;
    this.goal = d.goal;
    this.setVehicle(d.vehicleId);
    this.body.place(d.x, d.z, d.heading);
    if (this.collider.blocked(d.x, d.z, 1)) this.snapToRoad();
    this.body.fuel = clamp(d.fuel, 0, this.vehicle.tankLitres);
    this.beginPlay();
    this.hud.toast('info', 'Welcome back', `Day ${this.clock.day}, ${this.clock.label}. Wallet ${formatNaira(this.wallet.balance)}.`);
  }

  private beginPlay() {
    this.menus.close();
    this.mode = 'play';
    this.hud.setVisible(true);
    this.chase.reset();
    this.markShiftStart();
    this.jobs.offers = [];
    this.route = null;
    this.routeKey = '';
    this.traffic.agents = [];
    this.save();
    this.refreshHeat();
    if (!this.lastT) requestAnimationFrame((t) => this.frame(t));
  }

  private markShiftStart() {
    const s = this.wallet.stats;
    this.shiftStart = { earned: s.earned, rides: s.rides, deliveries: s.deliveries, fuelSpent: s.fuelSpent, penalties: s.penalties, failed: s.failed, minutes: this.clock.totalMinutes, odo: this.body.odometer };
  }

  private setVehicle(id: string) {
    this.vehicle = vehicleById(id);
    this.body = new VehicleBody(this.vehicle);
    if (this.playerMesh) this.scene.remove(this.playerMesh);
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
    const paint = this.vehicle.mesh === 'car' ? ([0.85, 0.85, 0.83] as [number, number, number]) : undefined;
    const mesh = new THREE.Mesh(vehicleGeometry(this.vehicle.mesh, paint), mat);
    mesh.castShadow = this.quality === 'high';
    g.add(mesh);
    this.playerMesh = g;
    this.scene.add(g);
  }

  private spawnAtGarage() {
    const n = this.graph.nearest(10, 60, (e) => e.traffic === 1 && !e.roundabout && e.len > 40, 300)!;
    const e = this.graph.edges[n.edge];
    const s = Math.min(this.graph.edgeLength(n.edge) - 5, Math.max(5, n.s));
    const p = this.graph.pointAt(n.edge, s);
    const off = e.oneway ? 0 : e.width / 4;
    this.body.place(p.x + -p.tz * off, p.z + p.tx * off, Math.atan2(p.tx, p.tz));
  }

  private snapToRoad() {
    const n = this.graph.nearest(this.body.x, this.body.z, (e) => e.cls !== 'busway', 400);
    if (!n) return;
    const e = this.graph.edges[n.edge];
    const fwd = Math.sin(this.body.heading) * n.tx + Math.cos(this.body.heading) * n.tz >= 0 || e.oneway === 1;
    const tx = fwd ? n.tx : -n.tx, tz = fwd ? n.tz : -n.tz;
    const off = e.oneway ? 0 : e.width / 4;
    this.body.place(n.x + -tz * off, n.z + tx * off, Math.atan2(tx, tz));
  }

  save() {
    if (!this.body) return;
    writeSave({
      vehicleId: this.vehicle.id, wallet: this.wallet.balance, stats: this.wallet.stats, fuel: this.body.fuel,
      clockMinutes: this.clock.totalMinutes, weather: this.weather.kind, weatherRemaining: this.weather.remaining,
      x: this.body.x, z: this.body.z, heading: this.body.heading, goal: this.goal, shift: this.shift,
    });
  }

  pause() {
    if (this.mode !== 'play') return;
    this.mode = 'pause';
    this.save();
    this.menus.pause(
      () => { this.menus.close(); this.mode = 'play'; },
      () => { this.save(); this.showTitle(); },
      () => {
        if (this.jobs.active.length) {
          this.menus.close();
          this.mode = 'play';
          this.hud.failure("Can't change vehicle now", 'You have active jobs.', 'Finish or cancel them first (X).');
          return;
        }
        this.menus.vehicleSelect((id) => { this.newShift(id, true); }, () => this.pause());
      },
      `Day ${this.clock.day} · ${this.clock.label} · autosaved`,
    );
  }

  private resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  // ================================================================ jobs + actions

  private wireJobs() {
    const ev = this.jobs.events;
    ev.on('accepted', (j) => {
      this.focusId = j.id;
      this.hud.toast('info', j.kind === 'ride' ? `Going to pick up ${j.who}` : `Head to ${j.restaurant!.name}`, j.pickup.label);
    });
    ev.on('stage', ({ message }) => this.hud.toast('info', message));
    ev.on('completed', ({ job, paid, breakdown }) => {
      this.wallet.earn(paid, job.kind);
      this.completedLog.push({ id: job.id, kind: job.kind, paid, history: [...job.history] });
      this.hud.toast('good', `+${formatNaira(paid)}  ${job.kind === 'ride' ? `${job.who} dropped off` : `${job.who} got their food`}`, breakdown);
      if (this.focusId === job.id) this.focusId = null;
      this.save();
    });
    ev.on('failed', (f) => {
      this.wallet.stats.failed++;
      this.hud.failure(f.what, f.why, f.next);
      if (this.focusId === f.job.id) this.focusId = null;
    });
  }

  private ctx(): JobContext {
    const goalPlace = this.goal ? this.jobs.exits.get(this.goal) : null;
    return {
      now: this.now, hour: this.clock.hour, px: this.body.x, pz: this.body.z, heading: this.body.heading, speed: this.body.speed,
      vehicle: this.vehicle, weatherDemand: this.weather.effect.demand, rain: this.weather.rain, goal: goalPlace?.loc ?? null,
    };
  }

  accept(id: string) {
    const r = this.jobs.accept(id, this.ctx());
    if (!r.ok) this.hud.failure("Can't accept that job", r.reason ?? '', 'Decline it or finish a current job first.');
  }

  private cancelJob(id: string) {
    const r = this.jobs.cancel(id);
    if (!r.ok) this.hud.toast('info', r.reason ?? 'Cannot cancel');
  }

  private toggleGoal() {
    this.goal = this.goal ? null : 'ketu';
    if (this.goal) {
      const c = this.ctx();
      const from = this.jobs.playerLoc(c);
      if (from && c.goal) for (const o of this.jobs.offers) o.detour = this.jobs.detour(from, o, c.goal, this.vehicle);
      this.hud.toast('info', 'Heading to Ketu', 'Drive out via Ikorodu Road (north-west). Offers now show whether they are on your way.');
    } else for (const o of this.jobs.offers) o.detour = undefined;
  }

  private toggleDemand() {
    this.demandOn = !this.demandOn;
    if (this.demandOn) {
      this.refreshHeat();
      this.hud.toast('info', 'Demand map on', 'Hotter = more passengers and orders right now. Park in a hot zone to get offers faster.');
    }
  }

  private refreshHeat() {
    const h = this.clock.hour, w = this.weather.effect.demand;
    this.minimap.setHeat((x, z) => (passengerDemandAt(x, z, h, w) * 0.65 + (this.vehicle.canDeliver ? deliveryDemandAt(x, z, h, w) * 0.35 : 0)));
  }

  private onAction(a: Action) {
    if (a === 'perf') { this.togglePerf(); return; }
    if (this.mode === 'pause' && a === 'pause') { this.menus.close(); this.mode = 'play'; return; }
    if (this.mode !== 'play') return;
    switch (a) {
      case 'accept1': case 'accept2': case 'accept3': {
        const o = this.jobs.offers[Number(a.slice(-1)) - 1];
        if (o) this.accept(o.id);
        break;
      }
      case 'decline': if (this.jobs.offers[0]) this.jobs.decline(this.jobs.offers[0].id); break;
      case 'camera': this.chase.cycle(); break;
      case 'heading': this.toggleGoal(); break;
      case 'demand': this.toggleDemand(); break;
      case 'refuel': this.tryRefuel(); break;
      case 'reset': this.resetVehicle(); break;
      case 'pause': this.pause(); break;
      case 'cancel': {
        const j = this.jobs.active.find((x) => x.id === this.focusId) ?? this.jobs.active[0];
        if (j) this.cancelJob(j.id);
        break;
      }
      case 'focus': {
        if (!this.jobs.active.length) break;
        const i = this.jobs.active.findIndex((j) => j.id === this.focusId);
        this.focusId = this.jobs.active[(i + 1) % this.jobs.active.length].id;
        break;
      }
      case 'confirm': this.confirmPrompt(); break;
    }
  }

  private nearestFuel(maxD: number): FuelStation | null {
    let best: FuelStation | null = null, bd = maxD;
    for (const f of this.built.fuelStations) {
      const d = Math.hypot(f.x - this.body.x, f.z - this.body.z);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  private tryRefuel() {
    const st = this.nearestFuel(18);
    if (!st) {
      if (this.body.fuel <= 0.05) this.rescueFuel();
      else this.hud.toast('info', 'No filling station here', 'Refuel at a filling station (yellow marker on the minimap).');
      return;
    }
    if (Math.abs(this.body.speed) > 1) { this.hud.toast('info', 'Stop at the pump first'); return; }
    const need = this.vehicle.tankLitres - this.body.fuel;
    if (need < 0.2) { this.hud.toast('info', 'Tank is already full'); return; }
    const got = this.wallet.buyFuel(need);
    if (got <= 0.01) { this.hud.failure('Not enough money for fuel', `Fuel is ${formatNaira(PRICING.fuelPricePerLitre)}/L.`, 'Take a short job first — you still have some fuel.'); return; }
    this.body.fuel += got;
    this.hud.toast('good', `Filled ${got.toFixed(1)} L at ${st.name}`, `Paid ${formatNaira(got * PRICING.fuelPricePerLitre)}`);
    this.outOfFuelWarned = false;
    this.save();
  }

  /** Out of fuel away from a station: a roadside vendor brings a jerrycan at double price (can go into debt). */
  private rescueFuel() {
    const litres = Math.min(5, this.vehicle.tankLitres);
    const cost = Math.round(litres * PRICING.fuelPricePerLitre * 2);
    this.wallet.balance -= cost;
    this.wallet.stats.fuelSpent += cost;
    this.body.fuel += litres;
    this.hud.toast('info', `Jerrycan delivered: ${litres} L for ${formatNaira(cost)}`, 'Roadside fuel costs double. Head to a filling station.');
  }

  private resetVehicle() {
    if (Math.abs(this.body.speed) > 3) { this.hud.toast('info', 'Slow down to reset'); return; }
    this.snapToRoad();
    this.hud.toast('info', 'Back on the road');
  }

  private confirmPrompt() {
    if (this.exitPrompt === 'ketu') this.leaveToKetu();
    else if (this.nearestFuel(18)) this.tryRefuel();
  }

  private leaveToKetu() {
    const res = this.jobs.leaveMap('ketu');
    const lines = [
      `You drove out of Ikorodu on Ikorodu Road towards Ketu.`,
      res.paid ? `Ketu passengers paid <b>${formatNaira(res.paid)}</b>.` : 'No passengers were going your way this time.',
      res.failed ? `<span class="bad">${res.failed} unfinished job${res.failed > 1 ? 's' : ''} abandoned.</span>` : '',
      ...this.shiftLines(),
      `<span class="muted">Ketu, Ojota and the mainland are the next slices of the map. Your money carries over.</span>`,
    ].filter(Boolean);
    this.mode = 'summary';
    this.shift++;
    this.menus.summary('Reached the Ketu road', lines, 'Start a new shift in Ikorodu', () => {
      this.spawnAtGarage();
      this.goal = null;
      this.beginPlay();
    });
  }

  private shiftLines(): string[] {
    const s = this.wallet.stats, st = this.shiftStart;
    const mins = this.clock.totalMinutes - st.minutes;
    return [
      `Shift earnings <b>${formatNaira(s.earned - st.earned)}</b> · ${s.rides - st.rides} rides · ${s.deliveries - st.deliveries} deliveries`,
      `Fuel bought ${formatNaira(s.fuelSpent - st.fuelSpent)} · penalties ${formatNaira(s.penalties - st.penalties)} · failed jobs ${s.failed - st.failed}`,
      `Driven ${formatDistance(this.body.odometer - st.odo)} in ${Math.round(mins / 60 * 10) / 10} game hours · wallet ${formatNaira(this.wallet.balance)}`,
    ];
  }

  // ================================================================ main loop

  private frame(t: number) {
    requestAnimationFrame((tt) => this.frame(tt));
    const dt = Math.min(0.1, this.lastT ? (t - this.lastT) / 1000 : 1 / 60);
    this.lastT = t;
    this.frameTimes.push(dt);
    if (this.frameTimes.length > 120) this.frameTimes.shift();
    try {
      const s0 = performance.now();
      if (this.mode === 'play') this.simulate(Math.min(0.1, dt * this.timeScale));
      this.simTimes.push(performance.now() - s0);
      if (this.simTimes.length > 120) this.simTimes.shift();
      if (this.body) this.render(dt);
    } catch (err) {
      const msg = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
      if (this.errors.length < 20) this.errors.push(msg);
      console.error(err);
    }
  }

  private simulate(dt: number) {
    this.now += dt;
    const prevMinutes = this.clock.totalMinutes;
    this.clock.tick(dt);
    if (this.weather.update(this.clock.totalMinutes - prevMinutes)) {
      this.hud.toast('info', this.weather.kind === 'rain' ? 'Rain is starting' : this.weather.kind === 'overcast' ? 'Clouds rolling in' : 'The sun is out', this.weather.kind === 'rain' ? 'Roads are slippery, traffic slows, fares surge.' : '');
    }
    const eff = this.weather.effect;

    // --- player physics (fixed step)
    // autopilot: if blocked (throttling but not moving, far from the stop) swing out to overtake for a few seconds
    if (this.autopilot && this.routeProg) {
      const blocked = Math.abs(this.body.speed) < 0.5 && this.routeProg.remaining > 12;
      this.apBlocked = blocked ? this.apBlocked + dt : 0;
      if (this.apBlocked > 3) { this.apOvertake = 5; this.apBlocked = 0; }
      this.apOvertake = Math.max(0, this.apOvertake - dt);
    }
    const drive = this.autopilot && this.route && this.routeProg
      ? autopilotInput(this.body, this.route, this.routeProg, 11, this.vehicle.mesh === 'okada' ? 1 : 1.7, this.apOvertake > 0)
      : this.input.read(dt);
    this.input.enabled = !this.autopilot;
    this.acc += dt;
    while (this.acc >= FIXED_DT) {
      this.acc -= FIXED_DT;
      this.physicsStep(drive, eff.grip);
    }
    this.wallet.stats.distanceKm = this.body.odometer / 1000;

    // --- world sims
    const zone = zoneAt(this.body.x, this.body.z);
    const hour = this.clock.hour;
    const qf = this.quality === 'high' ? 1 : 0.65;
    const fx = Math.sin(this.body.heading), fz = Math.cos(this.body.heading);
    this.traffic.update(dt, {
      now: this.now, px: this.body.x, pz: this.body.z, pfx: fx, pfz: fz, pvx: this.body.vx, pvz: this.body.vz,
      playerLength: this.vehicle.length, playerWidth: this.vehicle.width,
      target: Math.round(TRAFFIC.baseAgents * timeMultiplier('traffic', hour) * (0.6 + 0.8 * zone.traffic) * qf),
      speedFactor: eff.trafficSpeed,
      maxAgents: this.quality === 'high' ? TRAFFIC.maxAgents : 25,
    });
    const night = hour < 6 || hour > 20;
    this.peds.update(dt, { px: this.body.x, pz: this.body.z, pvx: this.body.vx, pvz: this.body.vz, target: Math.min(this.quality === 'high' ? 140 : 70, Math.round(75 * timeMultiplier('pedestrians', hour) * (0.35 + zone.pedestrians) * qf * (night ? 0.5 : 1))) });

    // --- jobs + economy
    this.jobs.update(dt, this.ctx());
    const pen = this.jobs.takePenalty();
    if (pen) this.wallet.penalise(pen);
    if (this.focusId && !this.jobs.active.some((j) => j.id === this.focusId)) this.focusId = null;

    this.updateNavigation();
    this.updatePrompts();

    if (this.body.fuel <= 0.01 && !this.outOfFuelWarned) {
      this.outOfFuelWarned = true;
      this.hud.failure('Out of fuel', 'Your tank is empty.', 'Press F to buy a roadside jerrycan (double price), then refuel at a filling station.');
    }

    this.saveClock += dt;
    if (this.saveClock > 30) { this.saveClock = 0; this.save(); }
    this.heatClock += dt;
    if (this.heatClock > 20 && this.demandOn) { this.heatClock = 0; this.refreshHeat(); }
  }

  private physicsStep(drive: DriveInput, weatherGrip: number) {
    const b = this.body;
    const n = this.graph.nearest(b.x, b.z, undefined, 16);
    let ground: GroundKind = 'offroad';
    if (n && n.dist <= this.graph.edges[n.edge].width / 2 + 0.4) ground = this.graph.edges[n.edge].surface;
    b.step(FIXED_DT, drive, { kind: ground, weatherGrip });

    // potholes
    this.potholeCooldown -= FIXED_DT;
    if (this.potholeCooldown <= 0 && Math.abs(b.speed) > 4) {
      for (const p of this.built.potholes) {
        if (Math.abs(p.x - b.x) > 3 || Math.abs(p.z - b.z) > 3) continue;
        if (Math.hypot(p.x - b.x, p.z - b.z) < p.r + this.vehicle.width * 0.4) {
          const loss = 0.12 * (1 - this.vehicle.roughTolerance * 0.6);
          b.vx *= 1 - loss;
          b.vz *= 1 - loss;
          this.chase.shake = Math.min(0.5, 0.15 + Math.abs(b.speed) * 0.02);
          this.potholeCooldown = 0.6;
          break;
        }
      }
    }

    // collisions: vehicle as a chain of circles
    const L = this.vehicle.length, W = this.vehicle.width;
    const r = W / 2;
    const count = Math.max(1, Math.round(L / W));
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    let impact = 0;
    for (let k = 0; k < count; k++) {
      const off = count === 1 ? 0 : -L / 2 + r + ((L - 2 * r) * k) / (count - 1);
      const cx = b.x + fx * off, cz = b.z + fz * off;
      const c = this.collider.circle(cx, cz, r);
      if (c) {
        b.x += c.nx * c.depth;
        b.z += c.nz * c.depth;
        impact = Math.max(impact, b.collide(c.nx, c.nz));
      }
      for (const a of this.traffic.agents) {
        if (Math.abs(a.x - cx) > 14 || Math.abs(a.z - cz) > 14) continue;
        const ar = a.cfg.width / 2;
        const an = Math.max(1, Math.round(a.cfg.length / a.cfg.width));
        const afx = Math.sin(a.heading), afz = Math.cos(a.heading);
        for (let m = 0; m < an; m++) {
          const aoff = an === 1 ? 0 : -a.cfg.length / 2 + ar + ((a.cfg.length - 2 * ar) * m) / (an - 1);
          const ax = a.x + afx * aoff, az = a.z + afz * aoff;
          const d = Math.hypot(cx - ax, cz - az);
          const min = r + ar;
          if (d < min && d > 1e-4) {
            const nx = (cx - ax) / d, nz = (cz - az) / d;
            b.x += nx * (min - d);
            b.z += nz * (min - d);
            impact = Math.max(impact, b.collide(nx, nz, 0.25));
          }
        }
      }
    }
    // soft map boundary
    const bd = this.world.meta.bounds;
    const m = 5;
    if (b.x < bd.minX + m) { b.x = bd.minX + m; b.collide(1, 0); }
    if (b.x > bd.maxX - m) { b.x = bd.maxX - m; b.collide(-1, 0); }
    if (b.z < bd.minZ + m) { b.z = bd.minZ + m; b.collide(0, 1); }
    if (b.z > bd.maxZ - m) { b.z = bd.maxZ - m; b.collide(0, -1); }

    this.bumpCooldown -= FIXED_DT;
    if (impact > 3.5) {
      this.chase.shake = Math.min(0.8, impact * 0.08);
      if (this.bumpCooldown <= 0 && impact > 6) {
        this.bumpCooldown = 4;
        this.hud.toast('bad', 'Ouch! Careful', 'Crashes slow you down and passengers hate them.');
      }
    }
  }

  private navTarget(): NavTarget | null {
    const act = this.jobs.active;
    let job: Job | undefined = act.find((j) => j.id === this.focusId);
    if (!job && act.length) {
      let bd = Infinity;
      for (const j of act) {
        const p = this.jobs.target(j);
        if (!p) continue;
        const d = Math.hypot(p.loc.x - this.body.x, p.loc.z - this.body.z);
        if (d < bd) { bd = d; job = j; }
      }
    }
    if (job) {
      const place = this.jobs.target(job);
      if (place) {
        const toPickup = place === job.pickup;
        const kind: MarkerKind = job.kind === 'ride' ? (toPickup ? 'pickup' : 'dropoff') : toPickup ? 'restaurant' : 'customer';
        const target = place.offMap ? this.jobs.exits.get(place.offMap)! : place;
        return { key: `${job.id}:${toPickup ? 'p' : 'd'}`, place: target, kind: place.offMap ? 'exit' : kind };
      }
    }
    if (this.goal) {
      const ex = this.jobs.exits.get(this.goal);
      if (ex) return { key: `goal:${this.goal}`, place: ex, kind: 'exit' };
    }
    if (this.body.fuel / this.vehicle.tankLitres < 0.15) {
      const f = this.nearestFuel(5000);
      if (f) {
        const n = this.graph.nearest(f.x, f.z)!;
        return { key: `fuel:${f.name}`, place: { loc: n, curbX: f.x, curbZ: f.z, label: f.name, zone: '' }, kind: 'fuel' };
      }
    }
    return null;
  }

  private updateNavigation() {
    const t = this.navTarget();
    if (!t) { this.route = null; this.routeKey = ''; this.routeProg = null; return; }
    const needNew = t.key !== this.routeKey || !this.route || (this.routeProg && this.routeProg.offRoute > 22 && this.now - this.lastRouteAt > 0.8) || this.now - this.lastRouteAt > 12;
    if (needNew) {
      const from = this.graph.nearest(this.body.x, this.body.z, (e) => e.cls !== 'busway', 400);
      if (from) {
        const r = findRoute(this.graph, from as RoadLoc, t.place.loc, { roughTolerance: this.vehicle.roughTolerance });
        if (r) {
          this.route = r;
          this.routeKey = t.key;
          this.lastRouteAt = this.now;
          this.routeProg = null;
        }
      }
    }
    if (this.route) this.routeProg = routeProgress(this.route, this.body.x, this.body.z, this.routeProg?.seg ?? 0);
  }

  private updatePrompts() {
    this.exitPrompt = null;
    const ketu = this.jobs.exits.get('ketu');
    if (ketu && Math.hypot(ketu.loc.x - this.body.x, ketu.loc.z - this.body.z) < 35) this.exitPrompt = 'ketu';
    const sagamu = this.jobs.exits.get('sagamu');
    if (sagamu && Math.hypot(sagamu.loc.x - this.body.x, sagamu.loc.z - this.body.z) < 25) this.exitPrompt = 'sagamu';
  }

  private promptText(): string | null {
    if (this.exitPrompt === 'ketu') {
      const riders = this.jobs.active.filter((j) => j.dropoff.offMap === 'ketu').length;
      return `Continue to Ketu? ${riders ? `${riders} passenger${riders > 1 ? 's' : ''} going to Ketu will pay. ` : ''}Ends this shift — [Enter] / tap`;
    }
    if (this.exitPrompt === 'sagamu') return 'Sagamu Road continues north — outside this slice of the map.';
    const f = this.nearestFuel(18);
    if (f) {
      const need = this.vehicle.tankLitres - this.body.fuel;
      if (need > 0.3) return `${f.name}: [F] fill ${need.toFixed(1)} L for ${formatNaira(need * PRICING.fuelPricePerLitre)}`;
    }
    if (this.body.fuel <= 0.01) return 'Out of fuel — [F] buy a roadside jerrycan (double price)';
    return null;
  }

  // ================================================================ render

  private render(dt: number) {
    const b = this.body;
    const eff = this.weather.effect;
    // player mesh with a little body roll / pitch
    if (this.playerMesh) {
      const accel = (b.speed - this.prevSpeed) / Math.max(dt, 1e-3);
      this.prevSpeed = b.speed;
      const g = this.playerMesh;
      g.position.set(b.x, 0, b.z);
      const bumpy = b.surface === 'asphalt' ? 0 : b.surface === 'rough' ? 0.015 : 0.03;
      g.position.y = Math.abs(b.speed) > 1 ? (Math.random() - 0.5) * bumpy * Math.min(1, Math.abs(b.speed) / 8) : 0;
      const lean = this.vehicle.mesh === 'okada' ? clamp(b.yawRate * b.speed * 0.06, -0.45, 0.45) : clamp(-b.yawRate * b.speed * 0.012, -0.06, 0.06);
      const pitch = clamp(-accel * 0.004, -0.04, 0.04);
      g.rotation.set(0, b.heading, 0);
      const child = g.children[0];
      child.rotation.x += (pitch - child.rotation.x) * damp(6, dt);
      child.rotation.z += (lean - child.rotation.z) * damp(6, dt);
    }
    this.chase.update(dt, b.x, b.z, b.heading, b.speed, this.vehicle.length, this.vehicle.height, this.input.lookBack);

    const focus = new THREE.Vector3(b.x, 0, b.z);
    this.env.update(dt, this.clock.hour, this.weather.cloud, this.weather.rain, eff.fog, focus, this.camera);
    const night = this.env.isNight;
    this.headlight.intensity = night ? 140 : 0;
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    this.headlight.position.set(b.x + fx * this.vehicle.length * 0.5, 1.0, b.z + fz * this.vehicle.length * 0.5);
    this.headlight.target.position.set(b.x + fx * 25, 0, b.z + fz * 25);

    // chunk culling by distance
    const cam = this.camera.position;
    const far = 520 * Math.max(0.5, eff.fog);
    for (const c of this.built.chunks) c.group.visible = Math.hypot(c.center.x - cam.x, c.center.z - cam.z) < far + 180;

    this.trafficR.update(this.traffic.agents, night);
    this.pedR.update(this.peds.peds, this.now);

    // markers + route
    this.markers.begin();
    const mapMarkers: MapMarker[] = [];
    const t = this.navTarget();
    for (const j of this.jobs.active) {
      const p = this.jobs.target(j);
      if (!p) continue;
      const toPickup = p === j.pickup;
      const kind: MarkerKind = p.offMap ? 'exit' : j.kind === 'ride' ? (toPickup ? 'pickup' : 'dropoff') : toPickup ? 'restaurant' : 'customer';
      const pl = p.offMap ? this.jobs.exits.get(p.offMap)! : p;
      this.markers.add(kind, pl.loc.x, pl.loc.z, this.now, t && t.place === pl ? 1.15 : 0.8);
      mapMarkers.push({ x: pl.loc.x, z: pl.loc.z, color: MARKER_COLOR[kind] });
    }
    if (this.mode === 'play') {
      for (const f of this.built.fuelStations) mapMarkers.push({ x: f.x, z: f.z, color: MARKER_COLOR.fuel });
      if (t?.kind === 'exit' || t?.kind === 'fuel') this.markers.add(t.kind, t.place.loc.x, t.place.loc.z, this.now, 1.1);
    }
    this.markers.end();
    const navColor = t ? MARKER_COLOR[t.kind] : '#3ddc84';
    if (this.route && this.routeProg) {
      this.ribbon.setColor(navColor);
      this.ribbon.update(this.route.points, this.route.cum, this.routeProg.along + 3, 180, this.now);
      // guide arrow toward the route ~20 m ahead
      const look = this.routeProg.along + 20;
      let i = this.routeProg.seg;
      while (i < this.route.points.length - 2 && this.route.cum[i + 1] < look) i++;
      const [px, pz] = this.route.points[Math.min(i + 1, this.route.points.length - 1)];
      const ang = Math.atan2(px - b.x, pz - b.z);
      this.arrow.update(b.x, this.vehicle.height + 1.6, b.z, ang, this.mode === 'play' && this.chase.mode !== 'hood', navColor);
    } else {
      this.ribbon.mesh.visible = false;
      this.arrow.update(0, 0, 0, 0, false, navColor);
    }

    this.renderer.render(this.scene, this.camera);

    // HUD at ~12 Hz
    this.hudClock += dt;
    if (this.mode === 'play' && this.hudClock > 0.08) {
      this.hudClock = 0;
      this.updateHud(t, navColor, mapMarkers);
    }
    if (this.perfBox) this.updatePerf();
  }

  private updateHud(t: NavTarget | null, navColor: string, mapMarkers: MapMarker[]) {
    const b = this.body;
    const zone = zoneAt(b.x, b.z);
    const s = this.wallet.stats;
    let objective = this.goal ? 'Heading to Ketu — accept jobs that are on your way' : 'Cruise around — ride and food requests will pop up';
    const focusJob = this.jobs.active.find((j) => j.id === this.focusId) ?? (t && this.jobs.active.find((j) => t.key.startsWith(j.id + ':')));
    if (focusJob) objective = `${stageLabel(focusJob)} · ${(this.jobs.target(focusJob)?.label ?? '')}`;
    else if (t?.kind === 'fuel') objective = `Low fuel — head to ${t.place.label}`;
    if (!this.jobs.active.length && !this.goal && this.jobs.offers.length === 0 && zone.passengerDemand < 0.5) objective = 'Quiet here. Open the demand map (M) and reposition to a busier area';
    const ketu = this.jobs.exits.get('ketu');
    const hour = this.clock.hour;
    const surge = surgeMultiplier(timeMultiplier('passenger', hour, zone.zone), this.weather.rain, hour < 5.5 || hour > 20.5);
    this.hud.update({
      clock: this.clock.label, weather: WEATHER_LABEL[this.weather.kind], zone: zone.name,
      wallet: this.wallet.balance, shiftEarned: s.earned - this.shiftStart.earned, rides: s.rides - this.shiftStart.rides, deliveries: s.deliveries - this.shiftStart.deliveries,
      speedKmh: Math.abs(b.speed) * 3.6, fuelFrac: b.fuel / this.vehicle.tankLitres, fuelL: b.fuel, vehicle: this.vehicle,
      objective, nav: this.route && this.routeProg ? nextTurn(this.graph, this.route, this.routeProg.along) : null,
      navRemaining: this.routeProg?.remaining ?? null, navColor,
      offers: this.jobs.offers, active: this.jobs.active, focusId: this.focusId ?? (focusJob ? focusJob.id : null), now: this.now,
      goal: this.goal ? 'Ketu' : null, goalDist: this.goal && ketu ? Math.hypot(ketu.loc.x - b.x, ketu.loc.z - b.z) : null,
      prompt: this.promptText(), demandOn: this.demandOn, surge, congestion: this.traffic.congestionAt(b.x, b.z),
    });
    const exits: MapMarker[] = [];
    for (const [id, p] of this.jobs.exits) exits.push({ x: p.loc.x, z: p.loc.z, color: id === 'ketu' ? MARKER_COLOR.exit : '#999', label: id === 'ketu' ? 'Ketu' : 'Sagamu' });
    this.minimap.draw(b.x, b.z, b.heading, this.route?.points ?? null, navColor, mapMarkers, this.demandOn, exits);
  }

  // ================================================================ perf + debug

  private togglePerf() {
    if (this.perfBox) { this.perfBox.remove(); this.perfBox = null; return; }
    this.perfBox = document.createElement('div');
    this.perfBox.className = 'perf';
    this.container.append(this.perfBox);
  }

  perf() {
    const ft = this.frameTimes.length ? this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length : 0;
    const st = this.simTimes.length ? this.simTimes.reduce((a, b) => a + b, 0) / this.simTimes.length : 0;
    const info = this.renderer.info.render;
    return {
      fps: ft ? 1 / ft : 0, simMs: st, drawCalls: info.calls, triangles: info.triangles,
      agents: this.traffic.agents.length, peds: this.peds.peds.length, worldTriangles: this.built.stats.triangles,
      heapMB: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ? Math.round((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1e6) : null,
      quality: this.quality,
    };
  }

  private updatePerf() {
    const p = this.perf();
    this.perfBox!.textContent = `${p.fps.toFixed(0)} fps · sim ${p.simMs.toFixed(2)} ms · ${p.drawCalls} calls · ${(p.triangles / 1000).toFixed(0)}k tris · ${p.agents} cars · ${p.peds} peds · ${p.quality}`;
  }

  /** Debug hooks for automated verification (window.__game). */
  debugApi() {
    return {
      state: () => ({
        mode: this.mode, x: this.body?.x, z: this.body?.z, speed: this.body?.speed, fuel: this.body?.fuel, wallet: this.wallet.balance, stats: { ...this.wallet.stats },
        offers: this.jobs.offers.map((o) => ({ id: o.id, kind: o.kind, pay: o.pay, detour: o.detour, pickup: o.pickup.label, dropoff: o.dropoff.label, offMap: o.dropoff.offMap ?? null })),
        active: this.jobs.active.map((j) => ({ id: j.id, kind: j.kind, state: j.state, history: [...j.history] })),
        completed: this.completedLog.slice(-10),
        hour: this.clock.hour, weather: this.weather.kind, route: this.route ? this.route.length : null, errors: this.errors, vehicle: this.vehicle?.id,
      }),
      perf: () => this.perf(),
      newShift: (v: string) => this.newShift(v),
      accept: (i = 0) => { const o = this.jobs.offers[i]; if (o) this.accept(o.id); return o?.id ?? null; },
      autopilot: (on: boolean) => { this.autopilot = on; },
      setTimeScale: (k: number) => { this.timeScale = k; },
      offers: () => this.jobs.offers.length,
      setHour: (h: number) => { this.clock.totalMinutes = Math.floor(this.clock.totalMinutes / 1440) * 1440 + h * 60; },
      setWeather: (k: WeatherKind) => { this.weather.set(k); this.weather.blend = 1; },
      toggleGoal: () => this.toggleGoal(),
      teleport: (x: number, z: number, heading = 0) => { this.body.place(x, z, heading); this.snapToRoad(); this.chase.reset(); },
      pause: () => this.pause(),
      save: () => this.save(),
      hoods: HOODS.zones.map((z) => z.name),
    };
  }
}
