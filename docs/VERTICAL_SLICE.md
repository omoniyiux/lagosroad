# Vertical Slice — Ikorodu

> Success question: **"Can I enter Ikorodu, drive around, find a passenger,
> pick them up, navigate to their destination, drop them off, get paid, and
> continue?"**
>
> Strategic question the slice must already pose: **"I'm in Ikorodu, I need to
> get to Ketu — should I take this passenger, accept this delivery, or
> reposition?"**

Status of every item below is tracked in the [Milestone log](#milestone-log).
Nothing is marked done unless it was verified in a running build.

---

## 1. Exact scope

### Location
Central Ikorodu, Lagos State, built from real OpenStreetMap data.

| | |
|---|---|
| Bounding box | lat 6.6060 → 6.6260, lon 3.4960 → 3.5160 (≈ 2.2 km × 2.2 km) |
| World origin | Ikorodu Garage roundabout (6.6205 N, 3.5035 E) |
| Real roads included | Ikorodu Road (trunk, dual carriageway + BRT lane, exits NW **towards Ketu**), Sagamu Road, Lagos Road / Old Lagos Road, Ayangburen Road, Awolowo Road, Eruwen Road, Igbe Road, Solebo Estate Road, residential streets |
| Real landmarks/POIs | Ikorodu Garage, Oba's Palace, Town Hall, Ikorodu High Court, Trade Center, Shine Shine Plaza, banks, pharmacies, schools, churches, fuel stations, the stream through the centre |
| Traffic network (arterials) | ≈ 15 km of trunk/primary/secondary/tertiary/unclassified carriageway (+1 km BRT busway) |
| Drivable network | ≈ 68 km incl. 52 km of residential streets (all real OSM geometry, 603 nodes / 732 edges) |
| Buildings | 5,220 real OSM footprints |

### In scope (the 20 slice features)

| # | Feature | Implementation in the slice |
|---|---|---|
| 1 | 3D world | Three.js WebGL scene, chunked static geometry |
| 2 | Real road topology | OSM ways → road graph (nodes/edges, class, width, oneway, surface) |
| 3 | Basic terrain | Flat ground with earth/grass/landuse tinting; stream channel |
| 4 | Buildings | Real OSM footprints (≈5k), extruded; archetype chosen from context |
| 5 | Roadside businesses | Shopfront buildings on arterials, signboards, kiosks, umbrellas |
| 6 | Pedestrians | Instanced walkers on road edges, waiting passengers, vendors |
| 7 | Traffic | Danfo, car, okada, keke, BRT bus, truck on the arterial graph (IDM car-following, intersection yielding, danfo stops) |
| 8 | Player vehicle | Choose Danfo / Car / Okada (data-driven stats) |
| 9 | Vehicle camera | Smoothed chase camera + look-back; mouse orbit |
| 10 | Passenger requests | Offers generated from neighbourhood × time × weather demand |
| 11 | Passenger pickup | Stop near the waving passenger; they walk to the vehicle |
| 12 | Passenger destination | Route to a real road location with a named landmark |
| 13 | Passenger dropoff | Stop; passenger exits and walks away |
| 14 | Fare calculation | Configurable base + distance + time × vehicle × surge |
| 15 | Basic navigation | A* on road graph, 3D route ribbon, turn arrow, minimap |
| 16 | Basic economy | Wallet, fuel use per vehicle, refuel at real fuel stations |
| 17 | Basic HUD | Objective, earnings, fuel, speed, job cards, minimap, toasts |
| 18 | Day/night | Game clock, sun/sky/lights, time-of-day demand + traffic curves |
| 19 | Basic weather | Sunny / overcast / rain; rain affects grip, visibility, demand, traffic speed |
| 20 | Save/load | Versioned localStorage save (wallet, stats, vehicle, clock, position) |

Additionally (because the target experience depends on it):
- **Food delivery loop** (P1 promoted): restaurants → customer orders with deadlines.
- **"Heading to Ketu" mode**: the player can set a heading; every offer shows how
  much closer/further it leaves you from the Ketu exit (Ikorodu Road, NW edge).
- **Demand overlay** on the minimap so repositioning is an informed choice.

### Explicitly NOT in scope
Multiplayer, fleet management, driver hiring, full Lagos, advanced/dynamic
economy, vehicle upgrades, complex NPC personalities, accounts, payments,
infinite procedural world, audio (see compromises).

---

## 2. Architecture

**Stack:** TypeScript + Three.js + Vite, runs in desktop and mobile browsers.
Vitest for unit tests, Playwright for smoke/perf checks.

Why web/Three.js: the reference game is a web game, the target includes mobile
browsers, and a slice needs fast iteration more than a heavyweight engine.
Everything is written so the *simulation* layer (`src/sim`, `src/world/graph`)
is renderer-agnostic plain TS — if we later move to a native engine, the data
pipeline, configs and sim logic port directly.

```
 OSM (Overpass, ODbL)          data/config/*.json (hand-authored)
        │                              │
 scripts/build-world.mjs               │
        │                              │
 public/world/ikorodu.json ──► WorldData ──► RoadGraph ──► Navigation (A*)
                                   │             │
                                   │             ├──► Traffic (IDM, lanes)
                                   │             ├──► Pedestrians
                                   │             └──► JobSystem (passenger + delivery)
                                   │                        │
                                   ▼                        ▼
                             WorldRenderer            Economy ◄─ Vehicle (fuel)
                          (chunks, roads, bldgs)          │
                                   │                      ▼
             Environment (clock, sky, weather) ───►  HUD / Minimap / Menus
                                   │
                              SaveSystem (localStorage)
```

### Layers
- `scripts/` — offline data pipeline (OSM → compact world JSON). Never runs in the game.
- `src/core/` — clock, event bus, seeded RNG, config types, save system, math utils. No Three.js.
- `src/world/` — world data types, projection, road graph, spatial index, neighbourhood lookup. No Three.js.
- `src/sim/` — vehicle physics, traffic, pedestrians, jobs, economy, demand, navigation. No Three.js.
- `src/render/` — all Three.js: world meshes, vehicle/ped meshes, sky, weather FX, camera.
- `src/ui/` — DOM HUD, job cards, minimap (2D canvas), menus, touch controls.
- `src/game.ts` — composition root and main loop (fixed-step sim at 60 Hz, render per frame).

### Coordinate system
Local tangent plane around the origin: `x` = metres east, `z` = metres south
(`-z` = north), `y` = up. Equirectangular projection is exact to < 0.1 % over
2 km. Implemented once in `src/world/projection.ts` and in the build script.

### Data-driven configs (`src/data/*.json`)
`vehicles.json`, `pricing.json`, `neighbourhoods.json`, `restaurants.json`,
`traffic.json`, `environment.json`. Adding a vehicle, neighbourhood or
restaurant requires no code.

---

## 3. Systems

Each system: purpose · inputs · outputs · dependencies · state · failure modes · performance · tests.

### 3.1 World pipeline (`scripts/build-world.mjs`)
- **Purpose:** turn raw OSM into a compact, game-ready world file.
- **Inputs:** `data/raw/ikorodu_wide.json` (Overpass dump), bbox, origin.
- **Outputs:** `public/world/ikorodu.json` — road nodes/edges, buildings (footprint, levels, tags), POIs, water, landuse.
- **Deps:** Node only.
- **State:** none (pure transform, deterministic).
- **Failure modes:** missing tags (defaults per class), buildings overlapping road ribbons (culled), disconnected road islands (dropped, largest component kept).
- **Perf:** output target < 2.5 MB; runs offline.
- **Tests:** schema + invariants (graph connected, all edge endpoints exist, no building overlaps an arterial).

### 3.2 RoadGraph + Navigation (`src/world/roadGraph.ts`, `src/sim/navigation.ts`)
- **Purpose:** topology for routing, traffic lanes, job placement.
- **Inputs:** world nodes/edges. **Outputs:** A* routes (polyline + length + ETA), nearest-edge queries, road names.
- **State:** immutable graph + spatial grid.
- **Failure modes:** unreachable target (oneway traps) → router falls back to ignoring oneway with a penalty; player off-road → route from nearest edge.
- **Perf:** A* on ~3k nodes < 2 ms; reroute throttled to ≤ 2/s.
- **Tests:** shortest path correctness, oneway respect, nearest-edge.

### 3.3 Vehicle physics (`src/sim/vehiclePhysics.ts`)
- **Purpose:** believable, accessible driving.
- **Model:** bicycle model with lateral tyre slip, engine force curve, drag, rolling resistance, brake, handbrake; surface grip (asphalt / rough / dirt / wet).
- **Inputs:** throttle, brake, steer, handbrake; vehicle config; surface. **Outputs:** position, heading, velocity, fuel use.
- **Collision:** circle-vs-footprint push-out against nearby buildings (spatial grid), circle-vs-circle with traffic.
- **Failure modes:** tunnelling at high speed (sub-stepping at 60 Hz, max speed ≤ 30 m/s), getting stuck (reset-to-road key R).
- **Tests:** accelerates to top speed within bounds, brakes to stop, turns, grip reduction in rain.

### 3.4 Traffic (`src/sim/traffic.ts`)
- **Purpose:** systemic Lagos traffic on arterials.
- **Model:** agents on directed lanes (right-hand traffic); Intelligent Driver Model for following; nodes act as intersections with first-come reservation and deadlock timeout; turn choice weighted by road class; danfos make informal stops at bus stops/roadside; okadas are faster, filter with a lateral offset.
- **LOD:** only agents within the active radius (≈ 350 m) exist; spawn ring 180–350 m out of view, despawn > 420 m. Pool-based.
- **Inputs:** graph, clock (density curve), weather (speed factor), neighbourhood traffic intensity, player position.
- **Failure modes:** gridlock at a junction (reservation timeout releases), agent stuck behind player (honk/overtake timer → skip).
- **Perf:** ≤ 45 agents; O(n) per-lane sort each tick.
- **Tests:** IDM gap behaviour, agents never exceed lane speed, no two agents overlap on a lane.

### 3.5 Pedestrians (`src/sim/pedestrians.ts`)
- **Purpose:** populated streets; passenger NPCs that visibly walk.
- **Model:** walkers along road edges (sidewalk offset), idle groups/vendors at POIs; density from neighbourhood × time. Job passengers are special peds with a scripted walk to/from the vehicle door.
- **Perf:** ≤ 140 visible, one InstancedMesh per body part.

### 3.6 Job system (`src/sim/jobs.ts`)
- **Purpose:** passenger rides and food deliveries.
- **Passenger lifecycle:** OFFERED → ACCEPTED → DRIVING_TO_PICKUP → ARRIVED → PASSENGER_BOARDING → IN_TRANSIT → ARRIVED_AT_DESTINATION → PASSENGER_EXITING → COMPLETED; failures DECLINED, EXPIRED, CANCELLED (patience), FAILED.
- **Delivery lifecycle:** OFFERED → ACCEPTED → DRIVING_TO_RESTAURANT → ARRIVED → ORDER_PICKUP (waits for prep time) → DRIVING_TO_CUSTOMER → ARRIVED → DELIVERY_HANDOFF → COMPLETED (payment); failures EXPIRED, TIMEOUT (deadline), PLAYER_CANCELLED.
- **Generation:** Poisson process per neighbourhood: rate = base × passengerDemand × timeCurve(hour) × weatherMult. Pickup = random point on a road in that neighbourhood; destination sampled 300 m – 2.5 km along the graph.
- **Capacity:** vehicle config (`maxJobs`, `seats`, `canDeliver`). A danfo can stack up to 4 passengers going the same way.
- **Failure feedback:** every failure produces a toast with WHAT / WHY / WHAT NEXT.
- **Tests:** state-machine transitions, illegal transitions rejected, expiry, capacity.

### 3.7 Economy + pricing (`src/sim/economy.ts`, `src/data/pricing.json`)
- Fare = (base + perKm·km + perMin·min) × vehicleMult × surge × weatherMult, rounded to ₦50.
- Surge = f(active demand in zone / nearby supply).
- Expenses: fuel (litres/km per vehicle × ₦/litre), cancellation penalty.
- Refuel at real OSM fuel stations.
- **Tests:** fare monotonic in distance, rounding, fuel accounting.

### 3.8 Environment (`src/core/clock.ts`, `src/render/environment.ts`)
- Game clock (1 real second = 1 game minute by default, configurable).
- Sun direction/colour, sky, fog, ambient, street/shop/head lights at night.
- Weather Markov chain (sunny ↔ overcast ↔ rain) with durations from config; rain → particles, wet road look, grip × 0.72, traffic speed × 0.8, demand × 1.35.

### 3.9 UI (`src/ui/`)
- HUD: objective line, wallet, fuel, speed, clock/weather, active jobs.
- Job cards: passenger (pickup, destination, fare, distance, ETA, Ketu Δ) and delivery (restaurant, customer, payout, distance, deadline, Ketu Δ).
- Minimap (north-up, canvas): roads, route, markers, optional demand heat.
- Touch controls on coarse-pointer devices: steer pad, gas, brake, action.

### 3.10 Save system (`src/core/save.ts`)
- Versioned JSON in localStorage; autosave every 30 s and after every job; load on start (continue).
- Failure: corrupt/old save → ignored with a toast, never crashes.

---

## 4. Dependencies

| Package | Why |
|---|---|
| three | rendering |
| vite | dev server/build |
| typescript | types |
| vitest | unit tests |
| playwright | headless smoke/perf checks |

Data: © OpenStreetMap contributors, ODbL — attribution shown in the menu.

---

## 5. Milestones

| M | Content | Exit check |
|---|---|---|
| M0 | Docs, project scaffold, OSM → world pipeline, graph tests | `npm test` green; world JSON invariants pass |
| M1 | World renderer + player vehicle + camera + collisions | Drive around Ikorodu at ≥ 50 fps desktop, no console errors |
| M2 | Navigation + passenger loop + fares + economy + HUD | Scripted e2e: accept → pickup → dropoff → wallet increases |
| M3 | Traffic + pedestrians | Traffic flows on arterials, no overlap/gridlock in 5 min soak |
| M4 | Delivery loop + Ketu heading + demand overlay | Delivery completes end-to-end; offers show Ketu Δ |
| M5 | Day/night + weather + save/load + touch controls | Reload restores state; rain changes grip/demand |
| M6 | Perf + verification pass, docs update | Budget table met, acceptance criteria re-checked |

---

## 6. Acceptance criteria

1. From the menu the player picks a vehicle and spawns at Ikorodu Garage.
2. Roads match real Ikorodu topology (Ikorodu Rd / Sagamu Rd / Lagos Rd meet at the Garage roundabout).
3. Player can drive with keyboard (WASD/arrows), gamepad (basic) and touch.
4. Within 30 s of play at least one passenger offer appears.
5. Accepting routes the player to a visible waiting passenger; stopping next to them makes them walk in (no teleport).
6. Navigation (ribbon + arrow + minimap) leads to the destination; leaving the route re-routes.
7. At the destination the passenger exits and walks off; the fare is added and shown.
8. The player can immediately accept another passenger or a food delivery.
9. Every job failure shows what/why/what-next.
10. Traffic and pedestrians are present and react to the player (stop/queue).
11. Day/night and weather visibly change, and change demand/grip.
12. Reloading the page offers "Continue" with wallet, stats, vehicle, time restored.
13. No console errors during a 3-minute automated session.

---

## 7. Performance budget

| Metric | Desktop target | Mid mobile target |
|---|---|---|
| Frame rate | ≥ 60 fps | ≥ 30 fps |
| Draw calls | ≤ 250 | ≤ 150 |
| Triangles in view | ≤ 800 k | ≤ 400 k |
| Sim time / frame | ≤ 4 ms | ≤ 8 ms |
| World JSON | ≤ 2.5 MB (gzip ≤ 700 KB) | same |
| Traffic agents | ≤ 45 | ≤ 25 |
| Visible pedestrians | ≤ 140 | ≤ 70 |
| JS heap | ≤ 250 MB | ≤ 150 MB |

Strategies: static geometry merged per 256 m chunk (frustum-culled per chunk,
distance-culled beyond fog), instanced vehicles/peds/props, simulation LOD
(agents only near the player), no real-time shadows on mobile quality tier.

---

## 8. Known compromises

- **Flat terrain.** Ikorodu is low-relief; elevation data is not used yet.
- **Roads are ribbons** per OSM way with overlap-blended junction discs, not true intersection meshes. Lane markings only on arterials.
- **Building heights** are inferred (OSM rarely has `building:levels` here); archetypes are chosen from context (frontage on arterial → shop; otherwise compound house / unfinished / apartment by seeded hash).
- **Restaurants are fictional businesses** placed at real commercial frontage. Real OSM business names are used only where OSM has them.
- **Neighbourhood zones are approximate** circles anchored on real roads/landmarks, not official boundaries.
- **Traffic lives on arterials only;** residential streets have parked cars and pedestrians but no through traffic.
- **Traffic lights are not modelled** (Ikorodu junctions in the box are mostly unsignalised/roundabouts); junctions use yielding.
- **Characters are stylised low-poly** (no skeletal animation), animated procedurally.
- **No audio** in the slice.
- **Ketu is outside the map.** "Heading to Ketu" targets the Ikorodu Road exit at the NW edge of the box; driving there ends the shift with a summary.
- Vehicle physics is a tuned arcade-sim bicycle model, not a multi-body sim.

---

## Milestone log

Every entry lists what was **verified**, how, and what is still weak.
Verification tools: `npm test` (Vitest, 50 unit tests), `npm run e2e` (Playwright
driving the real game in Chromium, 24 checks), `npm run shots` (desktop + phone screenshots).

### M0 — docs, data pipeline, core sim — ✅ verified 2026-09-30
- OSM Overpass extract → `public/world/ikorodu.json` (0.95 MB). Graph is connected; Ikorodu Rd,
  Sagamu Rd, Ayangburen Rd, Awolowo Rd present; Garage roundabout within 25 m of origin; Ketu exit
  on Ikorodu Road at the NW edge; no building overlaps an arterial (unit tests).
- A* navigation: correct endpoints, hard oneway for traffic, short wrong-way hops allowed for the
  player, < 15 ms per route (measured in tests).
- Vehicle physics, fares, economy, job state machines covered by unit tests.

### M1 — world renderer, driving, camera, collisions — ✅ verified
- Chunked merged geometry (250 m chunks), OSM building extrusion with archetypes (shops with
  signboards + awnings, compound houses with walls and gates, unfinished blocks, churches,
  schools), hip/zinc/longspan roofs, water tanks, burglary-proof window bars, open drains,
  shoulders, potholes, lamps, wooden utility poles, trees/palms, kiosks, vendor umbrellas,
  filling stations, bus stops, parked danfos around the Garage/terminal, billboards.
- e2e: keyboard throttle reaches 44 km/h, brake stops the car; no console errors.
  Chase camera pulls in when a building blocks the view (implemented; checked by eye, not automated).

### M2 — navigation + passenger loop + fares + economy + HUD — ✅ verified
- e2e (real physics, autopilot driver, no teleport): offer appears < 30 s → accept → drive to
  pickup → passenger visibly walks to the door → IN_TRANSIT → drop-off → passenger walks away →
  fare paid (e.g. +₦1,200). All lifecycle states recorded in the job history.
- HUD: objective, turn-by-turn (next turn + road name), route ribbon, guide arrow, minimap
  (heading-up), wallet/shift stats, fuel, surge, failure toasts with what / why / what next.

### M3 — traffic + pedestrians — ✅ verified
- IDM car-following on lanes, junction yielding (roundabout priority), danfo/keke informal stops
  with overtaking, okada filtering, BRT buses/trucks on major roads only, spawn/despawn ring.
- Bugs found and fixed during verification: (1) danfos stopping 2 m short of their stop point
  and freezing forever → queues; (2) agents queueing forever behind a parked player → they now
  drive around; (3) out-of-view gridlocks are despawned. A 10-minute soak test at four busy
  spots now asserts no agent is stuck > 40 s.
- Pedestrians walk road sides, cross at junctions, step aside for the player, idle at shops,
  bus stops and the motor park.

### M4 — food delivery + Ketu heading + demand map — ✅ verified
- e2e: restaurant order → wait for prep (ORDER_PICKUP) → customer walks out → handoff → payout
  (late penalty/tip applied).
- "Heading: Ketu" (H): every offer shows *On your way* or *+x km detour*; Ketu-bound passengers
  (more common for danfos) pay the long-distance fare when you exit via Ikorodu Road.
  e2e: prompt at the gateway → shift summary → new shift at the Garage.
- Demand map (M): heat overlay from neighbourhood × time × weather demand.

### M5 — day/night, weather, save/load, touch — ✅ verified
- 24-min day; sky/sun/fog keyed to Lagos light; night: lamp light pools, lit shopfronts and
  windows, headlights, NPC head/tail lights. Weather Markov chain; rain = particles, wet roads,
  grip × 0.72, traffic × 0.8, demand × 1.35 surge.
- e2e: reload → Continue restores wallet, stats and vehicle. Unit tests: corrupt/old/invalid
  saves are ignored with a message, never a crash.
- Phone (iPhone-13 viewport, touch emulation): holding the on-screen GAS reaches ~49 km/h;
  layout reviewed by screenshot (one offer card at a time, pedals clear of the HUD).

### M6 — performance + verification pass — ✅ verified (with caveats)
Measured with `npm run e2e` / `npm run shots` on the development Mac (Apple GPU via Chromium/Metal):

| Metric | Budget | Measured (desktop tier) | Measured (low tier, phone viewport) |
|---|---|---|---|
| Frame rate | ≥ 60 / ≥ 30 | 60 fps (vsync-capped) | 60 fps* |
| Draw calls | ≤ 250 / ≤ 150 | 45–77 | ~40 |
| Triangles drawn | ≤ 800k / ≤ 400k | 450k–770k | ~340k |
| Sim time / frame | ≤ 4 / ≤ 8 ms | 0.3 ms | 0.3 ms* |
| Traffic agents | ≤ 45 / ≤ 25 | ≤ 46 | 25 |
| JS heap | ≤ 250 / ≤ 150 MB | ~212 MB | ~200 MB — **over mobile budget** |
| World JSON | ≤ 2.5 MB | 0.95 MB | |

\* The low tier was measured on the desktop GPU with a phone viewport — **not on a real phone**.
The whole world (1.5 M triangles) is built at load; chunks are distance-culled but not streamed,
so memory on low-end phones is the biggest open risk (see below).

### M7 — realism, fun and mobile pass — ✅ verified 2026-09-30
Design references (Mobbin): inDrive offer cards (countdown inside the Accept button), Grab Driver
numbered job stages + tiers, DoorDash Dasher "this offer / this dash" pills and payout breakdown,
Grab/Gojek compliments, TextNow/Wolt/Headway quests, Brilliant/Mimo celebrations.
- **Look:** world-projected procedural textures (weathered plaster with rain streaks, asphalt,
  ground), reflective glass layer on buildings and vehicles, sky-driven environment map, fbm cloud
  layer, bloom + MSAA (desktop tier), lower cinematic chase camera, rounded smooth-shaded vehicle
  models (T3-style danfo, saloon, okada + rider, keke, BRT bus, truck) with "lite" variants for
  parked copies, pedestrians with swinging legs.
- **Fun:** trip quality (crashes, potholes taken at speed, harsh braking) → passenger stars →
  tips; pidgin passenger reactions; payout sheet with count-up total and breakdown (fare, tip,
  late penalty, streak bonus, quest reward); streak bonus up to +25%; three daily quests with ₦
  rewards; XP tiers (Learner → Road Warrior → Garage Oga → Lagos Legend) whose perks raise offer
  rate and fares; confetti + fanfare celebrations; synthesized audio (engine per vehicle, horn `G`,
  offer chime, ka-ching, crash/pothole, rain, city ambience with sparse distant horns).
- **Mobile:** portrait and landscape phone layouts, safe-area insets, horn button, one offer at a
  time on phones, collapsible quests.
- Verified: 59 unit tests (incl. progression + trip quality), e2e 24/24; screenshots reviewed on
  desktop, iPhone-13 portrait and landscape. Desktop headless fps 55–60 with bloom/MSAA
  (budget 60 → slightly under in headless; not re-measured on a real GPU window), 95 draw calls,
  ~730k triangles, low tier ~400k triangles.
- Audio could only be verified to run without errors (headless has no speakers) — listen for it.

### Open issues / next steps
1. Test on real mid/low-end Android devices; if needed, stream chunks and drop window/fence
   detail at distance (heap is over the mobile budget today).
2. Audio (engine, horns, market ambience) — not started.
3. Traffic lights and pedestrian crossings; traffic does not yield to pedestrians.
4. No vehicle damage/repairs; crashes only slow you down (a toast warns).
5. Vehicle upgrades and buying additional vehicles (P1/P2).
6. Neighbourhood zones are hand-placed approximations; restaurants are fictional.
