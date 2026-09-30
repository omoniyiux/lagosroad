# Lagos Mobility — Ikorodu vertical slice

A 3D Lagos mobility sim in the browser. Drive a danfo, car, okada or keke around
**real Ikorodu roads** (OpenStreetMap), pick up passengers, run food orders, fight
the traffic, buy fuel, get paid, and decide on every trip:

> *I'm in Ikorodu, I need to get to Ketu — should I take this passenger, accept this delivery, or reposition?*

Turn on **Heading: Ketu** (`H`) and every offer tells you whether it is *on your way* or a
*+x km detour*. Open the **demand map** (`M`) to see where work is right now.

## Run it

```bash
npm install
npm run dev          # http://localhost:5173  (add ?q=low for the mobile tier)
```

| Command | What it does |
|---|---|
| `npm test` | 50 unit tests (graph, routing, physics, jobs, economy, traffic soak, saves) |
| `npm run e2e` | Plays the game in headless Chromium: ride + delivery loops with real physics, Ketu exit, night/rain, save/load, perf (24 checks) |
| `npm run shots` | Desktop + phone screenshots into `shots/` and a mobile-tier perf sample |
| `npm run build` | Type-check + production build into `dist/` |
| `npm run fetch-osm && npm run world` | Re-download OSM data and rebuild `public/world/ikorodu.json` |

## Controls

| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Drive | `W A S D` / arrows (`S` at a stop = reverse) | stick, RT / LT | ◀ ▶, GAS, BRAKE |
| Handbrake / look back | `Space` / `B` | X | |
| Accept / decline offer | `1 2 3` / `Q` | A / B | tap card |
| Cancel job / switch job | `X` / `Tab` | | tap card |
| Heading to Ketu, demand map | `H`, `M` | d-pad | chips |
| Refuel, back to road, camera | `F`, `R`, `C` (or drag mouse) | Y = camera | |
| Horn | `G` | L-stick click | 📣 |
| Pause (autosaves) | `Esc` | Start | ‖ |

## What's in the slice

- **World**: 2.2 × 2.2 km of central Ikorodu — Ikorodu Garage roundabout, Ikorodu Road
  (dual carriageway + BRT lane, exit towards Ketu), Sagamu Road, Lagos Road, Ayangburen Road,
  Awolowo Road, 52 km of side streets (laterite, patched and paved), 5,220 real building
  footprints, the stream, real banks/schools/churches/fuel stations/bus terminal.
- **Lagos detail**: shopfronts with signboards and awnings, compound walls with steel gates,
  zinc/longspan roofs, unfinished blocks, open gutters, potholes, utility poles, vendors under
  umbrellas, kiosks, danfos parked around the Garage, billboards.
- **Traffic**: danfos (roadside passenger stops), cars, okadas (filter through queues), kekes,
  BRT buses, trucks; IDM car-following, junction yielding, overtaking of stopped vehicles.
- **Jobs**: passenger rides (danfo stacks up to 4, keke 3) and food deliveries with
  restaurants, prep time, deadlines, tips, late penalties, cancellations with explanations.
- **Economy**: configurable fares with surge (rush hour, rain, night), fuel consumption per
  vehicle, filling stations, roadside jerrycan rescue.
- **Environment**: day/night cycle, sunny/overcast/rain weather affecting grip, traffic and demand.
- **Save/load**: autosave to localStorage; *Continue* on the title screen.
- **Driver career**: passenger stars from how you drive (slow down for potholes!), tips, pidgin
  reactions, payout sheet, streak bonuses, daily quests, tiers (Learner → Lagos Legend) with perks.
- **Sound**: synthesized engine, horn (`G`), chimes, ka-ching, rain and city ambience.

Everything gameplay-related is data in `src/data/*.json` (vehicles, pricing, neighbourhoods,
restaurants, passengers, traffic, environment).

## Code map

```
scripts/        OSM → world pipeline, e2e + screenshot tools
public/world/   generated world data (ODbL)
src/core/       clock, config, rng, save, events, math (no Three.js)
src/world/      world types, road graph, collider (no Three.js)
src/sim/        physics, navigation, traffic, pedestrians, jobs, economy, demand, weather (no Three.js)
src/render/     Three.js: world builder, meshes, actors, environment, camera
src/ui/         HUD, minimap, menus, input
src/game.ts     composition root + main loop
docs/           vision, vertical-slice spec, milestone log with verified results
```

See [`docs/VERTICAL_SLICE.md`](docs/VERTICAL_SLICE.md) for scope, architecture, budgets,
known compromises and the verified milestone log.

## Credits & licensing

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).
Restaurants, shop names and characters are fictional.
