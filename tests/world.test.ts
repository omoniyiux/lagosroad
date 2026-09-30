import { describe, expect, it } from 'vitest';
import { loadWorld } from './helpers';
import { RoadGraph } from '../src/world/roadGraph';
import { StaticCollider } from '../src/world/collider';

const world = loadWorld();
const g = new RoadGraph(world);

describe('world data', () => {
  it('has a sizeable real road network and buildings', () => {
    const km = world.edges.reduce((s, e) => s + e.len, 0) / 1000;
    const arterialKm = world.edges.filter((e) => e.traffic).reduce((s, e) => s + e.len, 0) / 1000;
    expect(km).toBeGreaterThan(20);
    expect(arterialKm).toBeGreaterThan(8);
    expect(world.buildings.length).toBeGreaterThan(3000);
  });

  it('contains the real Ikorodu arterials', () => {
    const names = new Set(world.edges.map((e) => e.name));
    for (const n of ['Ikorodu Road', 'Sagamu Road', 'Ayangburen Road', 'Awolowo Road']) expect(names.has(n)).toBe(true);
  });

  it('every edge references valid nodes and endpoints match polyline ends', () => {
    for (const e of world.edges) {
      expect(world.nodes[e.a]).toBeDefined();
      expect(world.nodes[e.b]).toBeDefined();
      const [ax, az] = world.nodes[e.a];
      expect(Math.hypot(e.pts[0][0] - ax, e.pts[0][1] - az)).toBeLessThan(0.2);
      const [bx, bz] = world.nodes[e.b];
      const l = e.pts[e.pts.length - 1];
      expect(Math.hypot(l[0] - bx, l[1] - bz)).toBeLessThan(0.2);
    }
  });

  it('graph is connected (undirected)', () => {
    const seen = new Set([0]);
    const stack = [0];
    while (stack.length) {
      const u = stack.pop()!;
      for (const h of g.out[u]) if (!seen.has(h.to)) { seen.add(h.to); stack.push(h.to); }
    }
    expect(seen.size).toBe(world.nodes.length);
  });

  it('the Garage roundabout sits at the origin', () => {
    const n = g.nearest(0, 0, (e) => e.roundabout === 1)!;
    expect(n.dist).toBeLessThan(25);
  });

  it('has a Ketu exit on Ikorodu Road at the NW edge', () => {
    const ketu = world.meta.exits.find((e) => e.id === 'ketu')!;
    const [x, z] = world.nodes[ketu.node];
    expect(x).toBeLessThan(world.meta.bounds.minX + 5);
    expect(z).toBeLessThan(0);
  });

  it('no building overlaps an arterial centreline', () => {
    const col = new StaticCollider(world.buildings);
    for (const e of world.edges.filter((e) => e.traffic)) {
      for (let s = 0; s < e.len; s += 10) {
        const p = g.pointAt(world.edges.indexOf(e), s);
        expect(col.blocked(p.x, p.z, 0.3)).toBe(false);
      }
    }
  });
});

describe('RoadGraph', () => {
  it('nearest returns the closest edge point', () => {
    const e = world.edges.findIndex((x) => x.name === 'Sagamu Road');
    const p = g.pointAt(e, 20);
    const n = g.nearest(p.x + 1, p.z + 1)!;
    expect(n.dist).toBeLessThan(2);
  });

  it('pointAt clamps and interpolates', () => {
    const p0 = g.pointAt(0, -10);
    expect(p0.x).toBeCloseTo(world.edges[0].pts[0][0], 3);
    const L = g.edgeLength(0);
    const p1 = g.pointAt(0, L + 10);
    const last = world.edges[0].pts[world.edges[0].pts.length - 1];
    expect(p1.x).toBeCloseTo(last[0], 3);
    expect(Math.hypot(p1.tx, p1.tz)).toBeCloseTo(1, 3);
  });
});

describe('StaticCollider', () => {
  it('pushes a circle out of a building', () => {
    const col = new StaticCollider(world.buildings);
    const b = world.buildings[100];
    const cx = b.pts.reduce((s, p) => s + p[0], 0) / b.pts.length;
    const cz = b.pts.reduce((s, p) => s + p[1], 0) / b.pts.length;
    const c = col.circle(cx, cz, 1)!;
    expect(c).not.toBeNull();
    expect(c.depth).toBeGreaterThan(0);
    // stepping along the normal by depth resolves the contact
    const after = col.circle(cx + c.nx * (c.depth + 0.05), cz + c.nz * (c.depth + 0.05), 1);
    expect(after === null || after.depth < c.depth).toBe(true);
  });
});
