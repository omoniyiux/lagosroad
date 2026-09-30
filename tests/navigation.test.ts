import { describe, expect, it } from 'vitest';
import { loadWorld } from './helpers';
import { RoadGraph } from '../src/world/roadGraph';
import { findRoute, routeProgress, nextTurn } from '../src/sim/navigation';

const world = loadWorld();
const g = new RoadGraph(world);
const loc = (x: number, z: number) => g.nearest(x, z, (e) => e.cls !== 'busway')!;

describe('navigation', () => {
  it('routes from the Garage to Ayangburen (Oba\'s Palace)', () => {
    const r = findRoute(g, loc(0, 0), loc(-196, 531))!;
    expect(r).not.toBeNull();
    const straight = Math.hypot(-196, 531);
    expect(r.length).toBeGreaterThan(straight * 0.95);
    expect(r.length).toBeLessThan(straight * 2.2);
    expect(r.time).toBeGreaterThan(0);
  });

  it('route polyline starts and ends at the requested points', () => {
    const a = loc(300, 900), b = loc(-500, -200);
    const r = findRoute(g, a, b)!;
    expect(Math.hypot(r.points[0][0] - a.x, r.points[0][1] - a.z)).toBeLessThan(0.5);
    const l = r.points[r.points.length - 1];
    expect(Math.hypot(l[0] - b.x, l[1] - b.z)).toBeLessThan(0.5);
    expect(r.cum[r.cum.length - 1]).toBeCloseTo(r.length, 3);
  });

  it('traffic routing (hard oneway) never drives against a oneway edge', () => {
    // Travel the wrong way along a oneway edge: route must not simply reverse it.
    const idx = world.edges.findIndex((e) => e.oneway && e.len > 80 && e.cls === 'trunk');
    const e = world.edges[idx];
    const from = { edge: idx, s: e.len - 10, ...g.pointAt(idx, e.len - 10) };
    const to = { edge: idx, s: 10, ...g.pointAt(idx, 10) };
    const r = findRoute(g, from, to, { wrongWayPenalty: 1e6 })!;
    expect(r.length).toBeGreaterThan(e.len - 20 + 1);
    const illegal = r.legs.some((l) => world.edges[l.edge].oneway && !l.forward && Math.abs(l.s1 - l.s0) > 1);
    expect(illegal).toBe(false);
  });

  it('player routing may take a short wrong-way hop instead of a huge loop', () => {
    const idx = world.edges.findIndex((e) => e.oneway && e.len > 80 && e.cls === 'trunk');
    const e = world.edges[idx];
    const from = { edge: idx, s: 30, ...g.pointAt(idx, 30) };
    const to = { edge: idx, s: 20, ...g.pointAt(idx, 20) };
    const r = findRoute(g, from, to)!;
    expect(r.length).toBeLessThan(e.len);
  });

  it('routeProgress tracks along and off-route distance', () => {
    const r = findRoute(g, loc(0, 0), loc(-196, 531))!;
    const mid = Math.floor(r.points.length / 2);
    const [x, z] = r.points[mid];
    const p = routeProgress(r, x + 3, z);
    expect(p.offRoute).toBeLessThan(3.5);
    expect(p.along).toBeGreaterThan(0);
    expect(p.remaining).toBeLessThan(r.length);
  });

  it('nextTurn yields an instruction', () => {
    const r = findRoute(g, loc(0, 0), loc(400, 780))!;
    const t = nextTurn(g, r, 0);
    expect(['left', 'right', 'straight', 'uturn', 'arrive']).toContain(t.kind);
    expect(t.distance).toBeGreaterThanOrEqual(0);
  });

  it('A* is fast enough for per-offer use', () => {
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) findRoute(g, loc(-800, -350), loc(1000, 1200));
    expect((performance.now() - t0) / 50).toBeLessThan(15);
  });
});
