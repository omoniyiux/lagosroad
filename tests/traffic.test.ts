import { describe, expect, it } from 'vitest';
import { loadWorld } from './helpers';
import { RoadGraph } from '../src/world/roadGraph';
import { TrafficSim, type TrafficContext } from '../src/sim/traffic';
import { PedestrianSim } from '../src/sim/pedestrians';
import { Rng } from '../src/core/rng';

const world = loadWorld();
const g = new RoadGraph(world);

function ctx(now: number, over: Partial<TrafficContext> = {}): TrafficContext {
  return { now, px: 0, pz: 0, pfx: 0, pfz: -1, pvx: 0, pvz: 0, playerLength: 4.5, playerWidth: 1.8, target: 38, speedFactor: 1, ...over };
}

describe('traffic', () => {
  it('fills up around the player and keeps agents moving for a 3-minute soak', () => {
    const t = new TrafficSim(g, new Rng(3));
    let movedSum = 0, samples = 0, maxSpeed = 0, overlaps = 0, checks = 0;
    for (let i = 0; i < 180 * 30; i++) {
      const now = i / 30;
      t.update(1 / 30, ctx(now));
      if (i % 30 === 0 && now > 5) {
        for (const a of t.agents) { movedSum += a.v; samples++; maxSpeed = Math.max(maxSpeed, a.v); }
        // same lane, overlapping bodies?
        for (const a of t.agents) for (const b of t.agents) {
          if (a.id >= b.id || a.edge !== b.edge || a.forward !== b.forward) continue;
          if (Math.abs(a.lat - b.lat) > (a.cfg.width + b.cfg.width) / 2) continue;
          checks++;
          if (Math.abs(a.s - b.s) < (a.cfg.length + b.cfg.length) / 2 - 1.5) overlaps++;
        }
      }
    }
    expect(t.agents.length).toBeGreaterThan(20);
    expect(movedSum / samples).toBeGreaterThan(2); // not gridlocked
    expect(maxSpeed).toBeLessThan(25);
    expect(overlaps / Math.max(1, checks)).toBeLessThan(0.05);
  });

  it('does not gridlock permanently over a 10-minute soak at several busy spots', () => {
    for (const [px, pz] of [[0, 0], [555, 320], [-300, -200], [-150, 520]]) {
      const t = new TrafficSim(g, new Rng(px + 7));
      let worst = 0;
      for (let i = 0; i < 600 * 20; i++) {
        t.update(1 / 20, ctx(i / 20, { px, pz }));
        if (i > 20 * 60) for (const a of t.agents) worst = Math.max(worst, a.stuck);
      }
      expect(worst).toBeLessThan(40);
    }
  });

  it('queues behind a stopped player instead of driving through', () => {
    const t = new TrafficSim(g, new Rng(9));
    for (let i = 0; i < 60; i++) t.update(1 / 30, ctx(i / 30));
    const a = t.agents.find((x) => x.v > 3 && g.edges[x.edge].len > 80)!;
    expect(a).toBeDefined();
    // put the stationary player 20 m ahead of this agent
    const fx = Math.sin(a.heading), fz = Math.cos(a.heading);
    const px = a.x + fx * 20, pz = a.z + fz * 20;
    let minDist = Infinity;
    for (let i = 0; i < 300; i++) {
      t.update(1 / 30, ctx(2 + i / 30, { px, pz, pfx: fx, pfz: fz }));
      if (!t.agents.includes(a)) break;
      const ahead = (px - a.x) * Math.sin(a.heading) + (pz - a.z) * Math.cos(a.heading);
      if (ahead > 0) minDist = Math.min(minDist, ahead);
    }
    expect(minDist).toBeGreaterThan(3); // stopped before hitting the player
  });
});

describe('pedestrians', () => {
  it('spawns walkers near the player and job peds walk to a target', () => {
    const p = new PedestrianSim(g, new Rng(1), [{ x: 10, z: 10, heading: 0, vendor: true }]);
    for (let i = 0; i < 300; i++) p.update(1 / 30, { px: 0, pz: 0, pvx: 0, pvz: 0, target: 40 });
    expect(p.peds.filter((x) => x.mode === 'walk').length).toBeGreaterThan(10);
    p.spawn('J1', 0, 0, 'passenger');
    p.walkTo('J1', 3, 4, true);
    for (let i = 0; i < 30 * 5; i++) p.update(1 / 30, { px: 0, pz: 0, pvx: 0, pvz: 0, target: 0 });
    expect(p.jobPed('J1')).toBeUndefined(); // arrived and removed (boarded)
  });
});
