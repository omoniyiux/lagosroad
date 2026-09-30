import * as THREE from 'three';
import { hash01, Rng } from '../core/rng';
import type { RoadGraph } from '../world/roadGraph';
import type { StaticCollider } from '../world/collider';
import type { BuildingData, EdgeData, WorldData } from '../world/types';
import type { IdleSpot } from '../sim/pedestrians';
import { GeoBuilder, hex, shade, type RGB } from './geo';
import { signAtlas, signUV, SIGNS } from './textures';
import { asphaltTexture, groundTexture, plasterTexture, worldProjectedMaterial } from './materials';
import { carGeometry, danfoGeometry } from './meshes';

type V3 = [number, number, number];

const CHUNK = 250;

const WALLS = ['#e8dcc0', '#e7b98f', '#a9c4d6', '#b9cfa3', '#efefe8', '#d9a441', '#c9c3b5', '#e3b3b3', '#cfd98a', '#8fb8de', '#f0e2b6', '#d8cfc4'].map(hex);
const ROOFS = ['#7a4a2a', '#6e4630', '#8d8a82', '#b8bcbf', '#9e2b25', '#2c5d8a', '#2f6b3a', '#a0522d', '#5b5b5b'].map(hex);
const SHOP_PAINT = ['#1c3f94', '#c41616', '#0e7a3c', '#ffd400', '#e85d04', '#7b2d8e', '#29a3d6', '#ffffff'].map(hex);
const UMBRELLA = ['#d62828', '#f77f00', '#fcbf49', '#2a9d8f', '#1d3557', '#e63946', '#ffffff', '#6a994e'].map(hex);
const CAR_COLORS = ['#d8d8d8', '#1d1f24', '#8a8f96', '#6b1e1e', '#223a5e', '#f2f2ef', '#3d4a3a', '#b8a27a'].map(hex);

const ROAD_Y: Record<string, number> = { residential: 0.03, living_street: 0.03, unclassified: 0.04, tertiary: 0.045, tertiary_link: 0.045, secondary: 0.05, secondary_link: 0.05, primary: 0.055, primary_link: 0.055, trunk: 0.06, trunk_link: 0.058, busway: 0.062 };
const RANK: Record<string, number> = { trunk: 7, busway: 6.5, primary: 6, trunk_link: 5.5, secondary: 5, primary_link: 5, tertiary: 4, secondary_link: 4, tertiary_link: 3.5, unclassified: 3, residential: 2, living_street: 1 };

function roadColor(e: EdgeData, h: number): RGB {
  if (e.cls === 'busway') return [0.42, 0.24, 0.2];
  if (e.surface === 'dirt') return shade([0.6, 0.36, 0.22], 0.85 + h * 0.25);
  if (e.surface === 'rough') return shade([0.36, 0.34, 0.32], 0.9 + h * 0.2);
  return shade([0.25, 0.25, 0.26], 0.9 + h * 0.2);
}

interface ChunkBuilders {
  cx: number;
  cz: number;
  road: GeoBuilder;
  bld: GeoBuilder;
  sign: GeoBuilder;
  glow: GeoBuilder;
  glass: GeoBuilder;
}

export interface Chunk {
  center: THREE.Vector3;
  group: THREE.Group;
  glow: THREE.Mesh | null;
}

export interface FuelStation {
  x: number;
  z: number;
  name: string;
}

export interface BuiltWorld {
  root: THREE.Group;
  chunks: Chunk[];
  idleSpots: IdleSpot[];
  fuelStations: FuelStation[];
  potholes: { x: number; z: number; r: number }[];
  materials: {
    road: THREE.MeshStandardMaterial;
    building: THREE.MeshStandardMaterial;
    sign: THREE.MeshStandardMaterial;
    glow: THREE.MeshBasicMaterial;
    lamp: THREE.MeshStandardMaterial;
    water: THREE.MeshStandardMaterial;
    glass: THREE.MeshStandardMaterial;
  };
  nightOnly: THREE.Object3D[];
  stats: { triangles: number; buildings: number; props: number };
}

/** Converts world data into chunked, merged Three.js geometry plus instanced props. */
export function buildWorld(world: WorldData, g: RoadGraph, collider: StaticCollider, quality: 'high' | 'low'): BuiltWorld {
  const root = new THREE.Group();
  root.name = 'world';
  const rng = new Rng(20240611);
  const chunkMap = new Map<string, ChunkBuilders>();
  const chunkOf = (x: number, z: number): ChunkBuilders => {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const k = `${cx},${cz}`;
    let c = chunkMap.get(k);
    if (!c) chunkMap.set(k, (c = { cx, cz, road: new GeoBuilder(true), bld: new GeoBuilder(), sign: new GeoBuilder(true), glow: new GeoBuilder(), glass: new GeoBuilder() }));
    return c;
  };

  const materials = {
    road: worldProjectedMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 }, asphaltTexture(), 7, 0.85),
    building: worldProjectedMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }, plasterTexture(), 4, 0.9),
    glass: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.75, envMapIntensity: 1.2 }),
    sign: new THREE.MeshStandardMaterial({ map: signAtlas(), roughness: 0.75, emissive: new THREE.Color(0, 0, 0) }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    lamp: new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: new THREE.Color(1, 0.8, 0.45), emissiveIntensity: 0 }),
    water: new THREE.MeshStandardMaterial({ color: 0x4a5a3a, roughness: 0.25, metalness: 0.1 }),
  };
  materials.sign.emissiveMap = materials.sign.map;
  const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  const vehiclePaint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.35 });
  const vehicleGlass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.85 });

  let triangles = 0;
  const { minX, maxX, minZ, maxZ } = world.meta.bounds;

  // ------------------------------------------------------------ ground
  {
    const margin = 600;
    const N = 96;
    const b = new GeoBuilder(true);
    const x0 = minX - margin, z0 = minZ - margin, w = maxX - minX + margin * 2, d = maxZ - minZ + margin * 2;
    const vn = (x: number, z: number) => valueNoise(x / 140, z / 140) * 0.65 + valueNoise(x / 45 + 7, z / 45) * 0.35;
    const colAt = (x: number, z: number): RGB => {
      const n = vn(x, z);
      const earth: RGB = [0.5, 0.31, 0.2], dust: RGB = [0.45, 0.38, 0.3], grass: RGB = [0.3, 0.42, 0.2];
      const m = n < 0.35 ? mix(earth, dust, n / 0.35) : mix(dust, grass, Math.min(1, (n - 0.35) / 0.3));
      return m;
    };
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const xa = x0 + (w * i) / N, xb = x0 + (w * (i + 1)) / N, za = z0 + (d * j) / N, zb = z0 + (d * (j + 1)) / N;
        const c = colAt((xa + xb) / 2, (za + zb) / 2);
        b.quad([xa, 0, za], [xb, 0, za], [xb, 0, zb], [xa, 0, zb], [0, 1, 0], c, [[xa / 30, za / 30], [xb / 30, za / 30], [xb / 30, zb / 30], [xa / 30, zb / 30]]);
      }
    const mesh = new THREE.Mesh(b.build(), worldProjectedMaterial({ vertexColors: true, roughness: 1 }, groundTexture(), 9, 0.9));
    mesh.receiveShadow = true;
    mesh.name = 'ground';
    root.add(mesh);
    triangles += b.triangles;
  }

  // ------------------------------------------------------------ landuse areas + water
  {
    const b = new GeoBuilder();
    const AREA_COL: Record<string, RGB> = {
      grass: [0.36, 0.5, 0.24], meadow: [0.4, 0.5, 0.26], park: [0.33, 0.5, 0.25], pitch: [0.35, 0.52, 0.25],
      forest: [0.2, 0.36, 0.16], wood: [0.2, 0.36, 0.16], scrub: [0.35, 0.42, 0.22], farmland: [0.45, 0.48, 0.25], farmyard: [0.5, 0.45, 0.3],
      retail: [0.5, 0.46, 0.4], commercial: [0.5, 0.46, 0.4], industrial: [0.46, 0.44, 0.42], cemetery: [0.34, 0.45, 0.26], religious: [0.48, 0.47, 0.38], water: [0.3, 0.36, 0.3],
    };
    for (const a of world.areas) {
      const col = AREA_COL[a.kind] ?? [0.45, 0.45, 0.35];
      const contour = a.pts.map(([x, z]) => new THREE.Vector2(x, z));
      if (contour.length < 3) continue;
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const [i, j, k] of tris) {
        b.triFacing([a.pts[i][0], 0.012, a.pts[i][1]], [a.pts[j][0], 0.012, a.pts[j][1]], [a.pts[k][0], 0.012, a.pts[k][1]], [0, 1, 0], col);
      }
    }
    const areaMesh = new THREE.Mesh(b.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    areaMesh.receiveShadow = true;
    root.add(areaMesh);
    triangles += b.triangles;

    const wb = new GeoBuilder();
    const bank = new GeoBuilder();
    for (const w of world.water) {
      ribbon(wb, w.pts, w.width, 0.035, [1, 1, 1]);
      ribbon(bank, w.pts, w.width + 3, 0.02, [0.3, 0.42, 0.2]);
    }
    const water = new THREE.Mesh(wb.build(), materials.water);
    water.receiveShadow = true;
    const banks = new THREE.Mesh(bank.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    root.add(water, banks);
  }

  // ------------------------------------------------------------ roads
  const potholes: { x: number; z: number; r: number }[] = [];
  world.edges.forEach((e, i) => {
    const h = hash01(i * 31 + 7);
    const y = ROAD_Y[e.cls] ?? 0.03;
    const col = roadColor(e, h);
    const pts = e.pts;
    const { left, right } = offsets(pts, e.width / 2);
    let acc = 0;
    for (let j = 1; j < pts.length; j++) {
      const segLen = Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]);
      const c = chunkOf((pts[j][0] + pts[j - 1][0]) / 2, (pts[j][1] + pts[j - 1][1]) / 2);
      const v0 = acc / 5, v1 = (acc + segLen) / 5;
      c.road.quad(
        [left[j - 1][0], y, left[j - 1][1]], [right[j - 1][0], y, right[j - 1][1]], [right[j][0], y, right[j][1]], [left[j][0], y, left[j][1]],
        [0, 1, 0], col, [[0, v0], [e.width / 5, v0], [e.width / 5, v1], [0, v1]],
      );
      acc += segLen;
    }
    // patched asphalt + potholes on rough roads
    if (e.surface !== 'asphalt' || (e.cls === 'unclassified' && h < 0.5)) {
      const count = Math.floor((e.len / 35) * (e.surface === 'dirt' ? 0.7 : 1));
      for (let k = 0; k < count; k++) {
        const s = rng.range(4, Math.max(5, e.len - 4));
        const p = g.pointAt(i, s);
        const lat = rng.range(-e.width / 2 + 0.8, e.width / 2 - 0.8);
        const px = p.x + -p.tz * lat, pz = p.z + p.tx * lat;
        const r = rng.range(0.35, 0.9);
        const c = chunkOf(px, pz);
        disc(c.road, px, y + 0.004, pz, r, e.surface === 'dirt' ? [0.36, 0.22, 0.14] : [0.12, 0.12, 0.12], 7);
        if (rng.chance(0.55)) potholes.push({ x: px, z: pz, r });
        else disc(c.road, px + 1.2, y + 0.003, pz, r * 1.8, shade(col, 0.7), 6); // tar patch
      }
    }
    // lane markings on paved arterials
    const marked = e.traffic && e.surface === 'asphalt' && e.len > 50 && !e.roundabout;
    if (marked) {
      const markCol: RGB = [0.78, 0.76, 0.66];
      const lines: number[] = [];
      if (!e.oneway) lines.push(0);
      else for (let l = 1; l < e.lanes; l++) lines.push(-e.width / 2 + (e.width / e.lanes) * l);
      for (const off of lines) {
        for (let s = 16; s < e.len - 16; s += 9) dash(g, i, s, s + 3.2, off, 0.13, y + 0.006, markCol, chunkOf);
      }
      if (e.cls === 'trunk' || e.cls === 'primary') {
        for (const off of [-e.width / 2 + 0.3, e.width / 2 - 0.3]) dash(g, i, 16, e.len - 16, off, 0.12, y + 0.006, markCol, chunkOf);
      }
    }
    // shoulders + open concrete drains along arterials (suppressed where they would cross another road)
    if (e.traffic && e.len > 20) {
      const clear = (x: number, z: number) => {
        const o = g.nearest(x, z, (_, k) => k !== i, 14);
        return !o || o.dist > g.edges[o.edge].width / 2 + 0.6;
      };
      for (const side of [-1, 1]) roadsideDrain(g, i, e.width / 2, side, chunkOf, clear);
    }
  });
  // junction discs to hide seams
  world.nodes.forEach(([x, z], n) => {
    let r = 0, y = 0, best = -1, bestRank = -1;
    for (const h of g.out[n]) {
      const e = g.edges[h.edge];
      r = Math.max(r, e.width / 2);
      y = Math.max(y, ROAD_Y[e.cls] ?? 0.03);
      if ((RANK[e.cls] ?? 0) > bestRank) { bestRank = RANK[e.cls] ?? 0; best = h.edge; }
    }
    if (best < 0) return;
    disc(chunkOf(x, z).road, x, y + 0.002, z, r * 1.02, roadColor(g.edges[best], hash01(best * 31 + 7)), 12);
  });
  // roundabout island at the Garage
  {
    const ring = world.edges.filter((e) => e.roundabout);
    if (ring.length) {
      let sx = 0, sz = 0, n = 0;
      for (const e of ring) for (const p of e.pts) { sx += p[0]; sz += p[1]; n++; }
      const cx = sx / n, cz = sz / n;
      let rad = 0;
      for (const e of ring) for (const p of e.pts) rad += Math.hypot(p[0] - cx, p[1] - cz);
      rad = rad / n - ring[0].width / 2 - 0.4;
      if (rad > 2) {
        const c = chunkOf(cx, cz);
        disc(c.bld, cx, 0.2, cz, rad, [0.33, 0.48, 0.24], 20);
        ringWall(c.bld, cx, cz, rad, 0.22, [0.85, 0.85, 0.8], 20);
        c.bld.cylY(cx, 0.2, cz, 0.6, 0.5, 3.2, [0.8, 0.78, 0.72], 8);
        c.bld.box(cx, 3.6, cz, 1.6, 0.8, 0.2, [0.1, 0.4, 0.2]);
        collider.addBox(cx, cz, rad * 0.7, rad * 0.7, 0);
      }
    }
  }

  // ------------------------------------------------------------ buildings
  const roadGrid = new OccupancyGrid(minX, minZ, maxX, maxZ, 2);
  for (const e of world.edges) roadGrid.markPolyline(e.pts, e.width / 2 + 1.0);
  const fenceGrid = new OccupancyGrid(minX, minZ, maxX, maxZ, 1.5);
  const fenceCtx: FenceContext = { roadGrid, fenceGrid, collider, enabled: quality === 'high' };
  const idleSpots: IdleSpot[] = [];
  const umbrellas: { x: number; z: number; color: RGB }[] = [];
  const kiosks: { x: number; z: number; rot: number; color: RGB }[] = [];
  const arterialNear = (x: number, z: number) => g.nearest(x, z, (e) => e.traffic === 1, 40);
  for (const bd of world.buildings) {
    const c = chunkOf(bd.pts[0][0], bd.pts[0][1]);
    const res = buildBuilding(bd, c, arterialNear, rng, fenceCtx);
    if (res.frontSpot) {
      const { x, z, nx, nz } = res.frontSpot;
      const roadHere = g.nearest(x + nx * 2.2, z + nz * 2.2, undefined, 30);
      const clearOfRoad = !roadHere || roadHere.dist > g.edges[roadHere.edge].width / 2 + 0.9;
      if (clearOfRoad && !collider.blocked(x + nx * 2.2, z + nz * 2.2, 0.8)) {
        const roll = hash01(bd.id * 13 + 5);
        if (roll < 0.34) {
          umbrellas.push({ x: x + nx * 2.2, z: z + nz * 2.2, color: UMBRELLA[Math.floor(roll * 1000) % UMBRELLA.length] });
          idleSpots.push({ x: x + nx * 1.4, z: z + nz * 1.4, heading: Math.atan2(nx, nz), vendor: true });
        } else if (roll < 0.44) {
          const rot = Math.atan2(nx, nz);
          kiosks.push({ x: x + nx * 2.3, z: z + nz * 2.3, rot, color: SHOP_PAINT[Math.floor(roll * 997) % SHOP_PAINT.length] });
          collider.addBox(x + nx * 2.3, z + nz * 2.3, 1.0, 0.8, rot);
        } else if (roll < 0.6) {
          idleSpots.push({ x: x + nx * 1.3, z: z + nz * 1.3, heading: Math.atan2(nx, nz), vendor: false });
        }
      }
    }
  }

  // ------------------------------------------------------------ POIs: bus stops, fuel, danfo park, billboards
  const fuelStations: FuelStation[] = [];
  const parkedDanfos: { x: number; z: number; rot: number }[] = [];
  for (const poi of world.pois) {
    const n = g.nearest(poi.x, poi.z, (e) => e.cls !== 'busway', 60);
    if (!n) continue;
    const e = g.edges[n.edge];
    const side = (poi.x - n.x) * -n.tz + (poi.z - n.z) * n.tx >= 0 ? 1 : -1;
    const nx = -n.tz * side, nz = n.tx * side;
    const rot = Math.atan2(n.tx, n.tz);
    if (poi.kind === 'bus_stop') {
      const off = e.width / 2 + (e.traffic ? 2.6 : 1.8);
      const x = n.x + nx * off, z = n.z + nz * off;
      const c = chunkOf(x, z);
      for (const [a, b2] of [[-1.6, -0.5], [1.6, -0.5], [-1.6, 0.6], [1.6, 0.6]]) {
        c.bld.box(x + Math.cos(rot) * a + nx * b2, 1.2, z - Math.sin(rot) * a + nz * b2, 0.08, 2.4, 0.08, [0.3, 0.3, 0.3]);
      }
      c.bld.box(x, 2.45, z, 3.8, 0.1, 1.6, [0.15, 0.35, 0.65], rot);
      c.bld.box(x, 0.5, z + nz * 0.2, 3, 0.08, 0.4, [0.6, 0.6, 0.6], rot);
      for (let k = 0; k < 4; k++) idleSpots.push({ x: x + Math.cos(rot) * rng.range(-2, 2) - nx * 0.5, z: z - Math.sin(rot) * rng.range(-2, 2) - nz * 0.5, heading: Math.atan2(-nx, -nz), vendor: false });
    } else if (poi.kind === 'fuel') {
      const off = e.width / 2 + 9;
      const x = n.x + nx * off, z = n.z + nz * off;
      const c = chunkOf(x, z);
      const brand = [[0.85, 0.1, 0.1], [0.1, 0.35, 0.75], [0.95, 0.75, 0.1]][Math.floor(hash01(poi.id) * 3)] as RGB;
      for (const [a, b2] of [[-5, -3], [5, -3], [-5, 3], [5, 3]]) {
        c.bld.box(x + Math.cos(rot) * a + nx * b2, 2.3, z - Math.sin(rot) * a + nz * b2, 0.35, 4.6, 0.35, [0.85, 0.85, 0.85]);
      }
      c.bld.box(x, 4.8, z, 13, 0.6, 8.5, [0.92, 0.92, 0.9], rot);
      c.bld.box(x, 4.8, z, 13.05, 0.35, 8.55, brand, rot);
      for (const a of [-2.5, 2.5]) {
        c.bld.box(x + Math.cos(rot) * a, 0.8, z - Math.sin(rot) * a, 0.7, 1.6, 0.5, brand, rot);
        collider.addBox(x + Math.cos(rot) * a, z - Math.sin(rot) * a, 0.45, 0.35, rot);
      }
      for (const [a, b2] of [[-5, -3], [5, -3], [-5, 3], [5, 3]]) collider.addBox(x + Math.cos(rot) * a + nx * b2, z - Math.sin(rot) * a + nz * b2, 0.25, 0.25, 0);
      fuelStations.push({ x: n.x + nx * (e.width / 2 + 4), z: n.z + nz * (e.width / 2 + 4), name: poi.name || 'Filling station' });
      idleSpots.push({ x: x + nx * 1, z: z + nz * 1, heading: rot, vendor: false });
    } else if (poi.kind === 'bus_station') {
      // motor park: rows of parked danfos
      for (let k = 0; k < 40 && parkedDanfos.length < 16; k++) {
        const px = poi.x + rng.range(-35, 35), pz = poi.z + rng.range(-35, 35);
        const road = g.nearest(px, pz, undefined, 40);
        if (road && road.dist < g.edges[road.edge].width / 2 + 3) continue;
        if (collider.blocked(px, pz, 3)) continue;
        if (parkedDanfos.some((d) => Math.hypot(d.x - px, d.z - pz) < 5)) continue;
        parkedDanfos.push({ x: px, z: pz, rot });
        collider.addBox(px, pz, 1.0, 2.55, rot);
      }
      for (let k = 0; k < 10; k++) idleSpots.push({ x: poi.x + rng.range(-25, 25), z: poi.z + rng.range(-25, 25), heading: rng.range(0, 6.28), vendor: k < 3 });
    }
  }
  // danfos waiting informally at the roadside around the Garage
  for (const ei of g.edgesNear(0, 0, 160)) {
    const e = g.edges[ei];
    if (!e.traffic || e.roundabout || e.len < 40) continue;
    for (let s = 12; s < e.len - 12 && parkedDanfos.length < 30; s += 14) {
      if (!rng.chance(0.3)) continue;
      const p = g.pointAt(ei, s);
      const off = e.width / 2 + 1.3;
      const x = p.x + -p.tz * off, z = p.z + p.tx * off;
      if (collider.blocked(x, z, 1.2) || parkedDanfos.some((d) => Math.hypot(d.x - x, d.z - z) < 6)) continue;
      const rot = Math.atan2(p.tx, p.tz);
      parkedDanfos.push({ x, z, rot });
      collider.addBox(x, z, 1.0, 2.55, rot);
    }
  }
  // billboards along Ikorodu Road / Sagamu Road / Lagos Road
  const billboardEdges = world.edges.map((e, i) => ({ e, i })).filter(({ e }) => (e.cls === 'trunk' || e.cls === 'primary') && e.len > 60);
  for (let k = 0; k < 9 && billboardEdges.length; k++) {
    const { e, i } = rng.pick(billboardEdges);
    const p = g.pointAt(i, rng.range(20, e.len - 20));
    const side = rng.chance(0.5) ? 1 : -1;
    const off = e.width / 2 + 4.5;
    const x = p.x + -p.tz * off * side, z = p.z + p.tx * off * side;
    if (collider.blocked(x, z, 2)) continue;
    const rot = Math.atan2(p.tx, p.tz) + Math.PI / 2;
    const c = chunkOf(x, z);
    for (const a of [-2.4, 2.4]) c.bld.box(x + Math.cos(rot) * a, 3, z - Math.sin(rot) * a, 0.25, 6, 0.25, [0.35, 0.35, 0.35]);
    c.bld.box(x, 7, z, 7.4, 2.6, 0.2, [0.2, 0.2, 0.2], rot);
    const [u0, v0, u1, v1] = signUV(Math.floor(rng.range(0, SIGNS.length)));
    for (const face of [1, -1]) {
      const fx = Math.sin(rot) * 0.11 * face, fz = Math.cos(rot) * 0.11 * face;
      const ax = Math.cos(rot) * 3.6, az = -Math.sin(rot) * 3.6;
      const p0: V3 = [x - ax + fx, 5.8, z - az + fz], p1: V3 = [x + ax + fx, 5.8, z + az + fz], p2: V3 = [x + ax + fx, 8.2, z + az + fz], p3: V3 = [x - ax + fx, 8.2, z - az + fz];
      const uvs: [number, number][] = face > 0 ? [[u0, v0], [u1, v0], [u1, v1], [u0, v1]] : [[u1, v0], [u0, v0], [u0, v1], [u1, v1]];
      c.sign.quad(p0, p1, p2, p3, [Math.sin(rot) * face, 0, Math.cos(rot) * face], [1, 1, 1], uvs);
    }
    collider.addBox(x, z, 0.3, 0.3, 0);
  }

  // ------------------------------------------------------------ chunk meshes
  const chunks: Chunk[] = [];
  for (const cb of chunkMap.values()) {
    const group = new THREE.Group();
    const center = new THREE.Vector3((cb.cx + 0.5) * CHUNK, 0, (cb.cz + 0.5) * CHUNK);
    if (cb.road.triangles) {
      const m = new THREE.Mesh(cb.road.build(), materials.road);
      m.receiveShadow = true;
      group.add(m);
    }
    if (cb.bld.triangles) {
      const m = new THREE.Mesh(cb.bld.build(), materials.building);
      m.castShadow = quality === 'high';
      m.receiveShadow = true;
      group.add(m);
    }
    if (cb.sign.triangles) group.add(new THREE.Mesh(cb.sign.build(), materials.sign));
    if (cb.glass.triangles) group.add(new THREE.Mesh(cb.glass.build(), materials.glass));
    let glow: THREE.Mesh | null = null;
    if (cb.glow.triangles) {
      glow = new THREE.Mesh(cb.glow.build(), materials.glow);
      glow.visible = false;
      group.add(glow);
    }
    triangles += cb.road.triangles + cb.bld.triangles + cb.sign.triangles;
    root.add(group);
    chunks.push({ center, group, glow });
  }

  // ------------------------------------------------------------ instanced props
  let props = 0;
  const nightOnly: THREE.Object3D[] = [];
  const addInstanced = (geo: THREE.BufferGeometry, items: { x: number; z: number; rot?: number; s?: number; color?: RGB; tilt?: number }[], castShadow = false, mat: THREE.Material = propMat) => {
    if (!items.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, items.length);
    const o = new THREE.Object3D();
    const col = new THREE.Color();
    items.forEach((it, k) => {
      o.position.set(it.x, 0, it.z);
      o.rotation.set(it.tilt ?? 0, it.rot ?? 0, 0);
      o.scale.setScalar(it.s ?? 1);
      o.updateMatrix();
      m.setMatrixAt(k, o.matrix);
      if (it.color) m.setColorAt(k, col.setRGB(it.color[0], it.color[1], it.color[2]));
    });
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    m.castShadow = castShadow && quality === 'high';
    m.receiveShadow = true;
    root.add(m);
    props += items.length;
    triangles += (geo.attributes.position.count / 3) * items.length;
    return m;
  };

  // street lamps along arterials, utility poles along side streets
  const lamps: { x: number; z: number; rot: number }[] = [];
  const poles: { x: number; z: number; rot: number; tilt: number }[] = [];
  world.edges.forEach((e, i) => {
    if (e.cls === 'busway') return;
    const spacing = e.traffic ? 42 : 36;
    let side = hash01(i) < 0.5 ? 1 : -1;
    for (let s = spacing / 2; s < e.len - 6; s += spacing) {
      const p = g.pointAt(i, s);
      const off = e.width / 2 + (e.traffic ? 2.3 : 1.4);
      const x = p.x + -p.tz * off * side, z = p.z + p.tx * off * side;
      if (collider.blocked(x, z, 0.4)) continue;
      const rot = Math.atan2(-p.tz * side, p.tx * side);
      if (e.traffic) { lamps.push({ x, z, rot }); side = -side; }
      else poles.push({ x, z, rot: Math.atan2(p.tx, p.tz), tilt: rng.range(-0.06, 0.06) });
    }
  });
  {
    const pole = new GeoBuilder();
    pole.cylY(0, 0, 0, 0.09, 0.07, 7.5, [0.45, 0.45, 0.46], 6);
    pole.box(0.9, 7.4, 0, 1.8, 0.08, 0.08, [0.45, 0.45, 0.46]);
    addInstanced(pole.build(), lamps.map((l) => ({ ...l, rot: l.rot - Math.PI / 2 })), true);
    const head = new GeoBuilder();
    head.box(1.7, 7.3, 0, 0.6, 0.12, 0.28, [1, 1, 1]);
    addInstanced(head.build(), lamps.map((l) => ({ ...l, rot: l.rot - Math.PI / 2 })), false, materials.lamp);
    // warm pools of light under each lamp (night only, additive, no real lights needed)
    const pool = new THREE.CircleGeometry(7, 20);
    pool.rotateX(-Math.PI / 2);
    pool.translate(1.7, 0.09, 0);
    const poolMat = new THREE.MeshBasicMaterial({ color: 0xffb35c, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false });
    const pools = addInstanced(pool, lamps.map((l) => ({ ...l, rot: l.rot - Math.PI / 2 })), false, poolMat);
    if (pools) { pools.receiveShadow = false; pools.visible = false; nightOnly.push(pools); }
    const wood = new GeoBuilder();
    wood.cylY(0, 0, 0, 0.12, 0.1, 8, [0.32, 0.24, 0.17], 5);
    wood.box(0, 7.5, 0, 1.6, 0.1, 0.1, [0.3, 0.22, 0.16]);
    wood.box(0, 7.1, 0, 0.35, 0.45, 0.3, [0.5, 0.5, 0.52]); // transformer-ish box
    addInstanced(wood.build(), poles.filter((_, k) => k % 3 !== 0).map((p) => ({ ...p })), true);
    const plain = new GeoBuilder();
    plain.cylY(0, 0, 0, 0.12, 0.1, 8, [0.32, 0.24, 0.17], 5);
    plain.box(0, 7.5, 0, 1.6, 0.1, 0.1, [0.3, 0.22, 0.16]);
    addInstanced(plain.build(), poles.filter((_, k) => k % 3 === 0), true);
  }

  // trees
  {
    const broad: { x: number; z: number; rot: number; s: number }[] = [];
    const palms: { x: number; z: number; rot: number; s: number }[] = [];
    const inGreen = (x: number, z: number) => world.areas.some((a) => (a.kind === 'grass' || a.kind === 'forest' || a.kind === 'farmland' || a.kind === 'cemetery' || a.kind === 'scrub') && pointInPoly(x, z, a.pts));
    const step = quality === 'high' ? 16 : 24;
    for (let x = minX; x < maxX; x += step)
      for (let z = minZ; z < maxZ; z += step) {
        const px = x + rng.range(0, step), pz = z + rng.range(0, step);
        const green = inGreen(px, pz);
        if (!rng.chance(green ? 0.55 : 0.07)) continue;
        if (collider.blocked(px, pz, 2.2)) continue;
        const road = g.nearest(px, pz, undefined, 30);
        if (road && road.dist < g.edges[road.edge].width / 2 + 2.2) continue;
        (rng.chance(0.28) ? palms : broad).push({ x: px, z: pz, rot: rng.range(0, 6.28), s: rng.range(0.75, 1.25) });
      }
    const t = new GeoBuilder();
    t.cylY(0, 0, 0, 0.28, 0.2, 3.2, [0.3, 0.23, 0.16], 5);
    t.blob(0, 4.6, 0, 3.0, 2.2, 3.0, [0.2, 0.4, 0.16]);
    t.blob(1.2, 5.5, 0.6, 1.8, 1.4, 1.8, [0.25, 0.46, 0.18]);
    addInstanced(t.build(), broad, true);
    const p = new GeoBuilder();
    p.cylY(0, 0, 0, 0.22, 0.16, 8, [0.42, 0.36, 0.28], 5);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      const tipX = Math.cos(a) * 3.2, tipZ = Math.sin(a) * 3.2;
      p.triFacing([0, 8.1, 0], [tipX + Math.sin(a) * 0.6, 7.0, tipZ - Math.cos(a) * 0.6], [tipX - Math.sin(a) * 0.6, 7.0, tipZ + Math.cos(a) * 0.6], [0, 1, 0], [0.22, 0.42, 0.14]);
      p.triFacing([0, 8.1, 0], [tipX - Math.sin(a) * 0.6, 7.0, tipZ + Math.cos(a) * 0.6], [tipX + Math.sin(a) * 0.6, 7.0, tipZ - Math.cos(a) * 0.6], [0, -1, 0], [0.18, 0.34, 0.12]);
    }
    addInstanced(p.build(), palms, true);
    for (const tr of [...broad, ...palms]) collider.addBox(tr.x, tr.z, 0.3, 0.3, 0);
  }

  // umbrellas, kiosks, parked vehicles
  {
    const u = new GeoBuilder();
    u.cylY(0, 0, 0, 0.04, 0.04, 2.3, [0.85, 0.85, 0.85], 4);
    u.cylY(0, 2.0, 0, 1.4, 0.05, 0.55, [1, 1, 1], 8, false);
    u.box(0.4, 0.45, 0.3, 1.0, 0.9, 0.6, [0.55, 0.42, 0.3]); // vendor table
    addInstanced(u.build(), umbrellas.map((x) => ({ ...x })), true);
    const k = new GeoBuilder();
    k.box(0, 1.15, 0, 2.0, 2.3, 1.6, [1, 1, 1]);
    k.box(0, 1.2, 0.81, 1.5, 0.9, 0.02, [0.15, 0.12, 0.1]);
    k.box(0, 2.35, 0.2, 2.3, 0.08, 2.1, [0.5, 0.5, 0.5]);
    addInstanced(k.build(), kiosks, true);
    const dg = danfoGeometry(undefined, true, true);
    addInstanced(dg.body, parkedDanfos, true);
    addInstanced(dg.glass, parkedDanfos, false, vehicleGlass);
    const cars: { x: number; z: number; rot: number; color: RGB }[] = [];
    world.edges.forEach((e, i) => {
      if (e.traffic || e.cls === 'busway') return;
      for (let s = 10; s < e.len - 10; s += 26) {
        if (hash01(i * 101 + Math.floor(s)) > 0.12) continue;
        const p = g.pointAt(i, s);
        const side = hash01(i * 7 + Math.floor(s)) < 0.5 ? 1 : -1;
        const off = e.width / 2 + 0.6;
        const x = p.x + -p.tz * off * side, z = p.z + p.tx * off * side;
        if (collider.blocked(x, z, 1.1)) continue;
        const rot = Math.atan2(p.tx, p.tz) + (hash01(i + Math.floor(s)) < 0.5 ? 0 : Math.PI);
        cars.push({ x, z, rot, color: CAR_COLORS[Math.floor(hash01(i * 3 + Math.floor(s)) * CAR_COLORS.length)] });
        collider.addBox(x, z, 0.9, 2.25, rot);
      }
    });
    const cg = carGeometry(undefined, true);
    addInstanced(cg.body, cars, true, vehiclePaint);
    addInstanced(cg.glass, cars, false, vehicleGlass);
  }

  return { root, chunks, idleSpots, fuelStations, potholes, materials, nightOnly, stats: { triangles: Math.round(triangles), buildings: world.buildings.length, props } };
}

// ================================================================ building

function buildBuilding(
  bd: BuildingData,
  c: ChunkBuilders,
  arterialNear: (x: number, z: number) => { x: number; z: number; edge: number } | null,
  rng: Rng,
  fence: FenceContext,
): { glow: boolean; frontSpot?: { x: number; z: number; nx: number; nz: number } } {
  const h0 = hash01(bd.id), h1 = hash01(bd.id * 3 + 1), h2 = hash01(bd.id * 7 + 2), h3 = hash01(bd.id * 11 + 3);
  const pts = bd.pts;
  const n = pts.length;
  let cx = 0, cz = 0;
  for (const [x, z] of pts) { cx += x; cz += z; }
  cx /= n; cz /= n;
  const isChurch = bd.kind === 'church' || bd.kind === 'place_of_worship';
  const isSchool = bd.kind === 'school';
  const front = bd.front === 1;
  const unfinished = !front && !isChurch && !isSchool && h3 < 0.09;

  let levels = bd.levels;
  if (!levels) {
    if (front) levels = h0 < 0.5 ? 1 : h0 < 0.85 ? 2 : 3;
    else if (bd.area > 450) levels = h0 < 0.5 ? 2 : 3;
    else if (bd.area < 55) levels = 1;
    else levels = h0 < 0.66 ? 1 : h0 < 0.94 ? 2 : 3;
  }
  const floorH = 3.0;
  let H = levels * floorH + 0.3;
  if (isChurch) H = Math.max(H, 7.5);

  let wall: RGB = WALLS[Math.floor(h1 * WALLS.length)];
  if (unfinished) wall = [0.55, 0.54, 0.51];
  if (isChurch) wall = [0.93, 0.92, 0.88];
  if (isSchool) wall = [0.92, 0.86, 0.62];
  wall = shade(wall, 0.84 + h2 * 0.16);
  const plinth = mix(wall, [0.5, 0.3, 0.2], 0.55);
  const glass: RGB = h2 < 0.6 ? [0.13, 0.15, 0.17] : [0.33, 0.24, 0.16];

  // which wall faces the road (for shopfronts)
  let frontWall = -1;
  let roadDir: [number, number] | null = null;
  if (front) {
    const r = arterialNear(cx, cz);
    if (r) {
      const dx = r.x - cx, dz = r.z - cz, dl = Math.hypot(dx, dz) || 1;
      roadDir = [dx / dl, dz / dl];
      let best = -Infinity;
      for (let i = 0; i < n; i++) {
        const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n];
        const len = Math.hypot(x2 - x1, z2 - z1);
        const nx = (z2 - z1) / (len || 1), nz = -(x2 - x1) / (len || 1);
        const score = (nx * roadDir[0] + nz * roadDir[1]) * Math.min(len, 8);
        if (score > best) { best = score; frontWall = i; }
      }
    }
  }

  let glow = false;
  let frontSpot: { x: number; z: number; nx: number; nz: number } | undefined;
  for (let i = 0; i < n; i++) {
    const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 0.05) continue;
    const nx = (z2 - z1) / len, nz = -(x2 - x1) / len; // outward for CCW rings
    const out: V3 = [nx, 0, nz];
    // plinth + wall
    c.bld.quad([x1, 0, z1], [x2, 0, z2], [x2, 0.55, z2], [x1, 0.55, z1], out, plinth);
    c.bld.quad([x1, 0.55, z1], [x2, 0.55, z2], [x2, H, z2], [x1, H, z1], out, wall);
    if (unfinished) {
      // exposed columns at corners
      c.bld.box(x1, H / 2 + 0.6, z1, 0.3, H + 1.2, 0.3, [0.6, 0.59, 0.56]);
      continue;
    }
    const ux = (x2 - x1) / len, uz = (z2 - z1) / len;
    const isFront = i === frontWall;
    // shop front at ground level
    let startFloor = 0;
    if (isFront && len > 2.5) {
      startFloor = 1;
      const inset = 0.3;
      const w0 = inset, w1 = len - inset;
      const o = 0.04;
      const P = (t: number, y: number, oo = o): V3 => [x1 + ux * t + nx * oo, y, z1 + uz * t + nz * oo];
      const shutter: RGB = h3 < 0.5 ? [0.45, 0.47, 0.48] : [0.2, 0.18, 0.16];
      c.bld.quad(P(w0, 0.1), P(w1, 0.1), P(w1, 2.6), P(w0, 2.6), out, shutter);
      // sign board
      const sw = Math.min(len - 0.4, 7);
      const s0 = (len - sw) / 2;
      const sidx = Math.floor(h2 * SIGNS.length) % SIGNS.length;
      const [u0, v0, u1, v1] = signUV(sidx);
      // viewer outside a CCW ring sees +u running right-to-left, so the text runs from the far end
      c.sign.quad(P(s0, 2.7, 0.09), P(s0 + sw, 2.7, 0.09), P(s0 + sw, 2.7 + sw / 4.2, 0.09), P(s0, 2.7 + sw / 4.2, 0.09), out, [1, 1, 1], [[u1, v0], [u0, v0], [u0, v1], [u1, v1]]);
      if (h1 < 0.55) {
        c.glow.quad(P(w0, 0.2, 0.06), P(w1, 0.2, 0.06), P(w1, 2.4, 0.06), P(w0, 2.4, 0.06), out, [0.62, 0.46, 0.26]);
        glow = true;
      }
      // awning
      c.bld.quad(P(0, 2.65, 0), P(len, 2.65, 0), P(len, 2.55, 1.1), P(0, 2.55, 1.1), [0, 1, 0], SHOP_PAINT[Math.floor(h3 * SHOP_PAINT.length)]);
      frontSpot = { x: x1 + ux * len / 2, z: z1 + uz * len / 2, nx, nz };
      if (H < 3.8) H = Math.max(H, 3.6);
    }
    // windows
    if (len < 2.2) continue;
    const bays = Math.max(1, Math.floor(len / 3.3));
    for (let f = startFloor; f < levels; f++) {
      for (let k = 0; k < bays; k++) {
        const t = (len / bays) * (k + 0.5);
        const ww = Math.min(1.2, len / bays - 0.6);
        if (ww < 0.5) continue;
        const y0 = f * floorH + 1.0, y1 = y0 + 1.25;
        if (y1 > H - 0.2) continue;
        const P = (tt: number, y: number, oo: number): V3 => [x1 + ux * tt + nx * oo, y, z1 + uz * tt + nz * oo];
        c.bld.quad(P(t - ww / 2 - 0.08, y0 - 0.08, 0.02), P(t + ww / 2 + 0.08, y0 - 0.08, 0.02), P(t + ww / 2 + 0.08, y1 + 0.08, 0.02), P(t - ww / 2 - 0.08, y1 + 0.08, 0.02), out, shade(wall, 1.12));
        (h2 < 0.6 ? c.glass : c.bld).quad(P(t - ww / 2, y0, 0.03), P(t + ww / 2, y0, 0.03), P(t + ww / 2, y1, 0.03), P(t - ww / 2, y1, 0.03), out, glass);
        // burglary-proof bars
        for (let b = 1; b < 4; b++) {
          const bt = t - ww / 2 + (ww * b) / 4;
          c.bld.quad(P(bt - 0.025, y0, 0.045), P(bt + 0.025, y0, 0.045), P(bt + 0.025, y1, 0.045), P(bt - 0.025, y1, 0.045), out, [0.18, 0.18, 0.18]);
        }
        if (rng.chance(0.28)) {
          c.glow.quad(P(t - ww / 2, y0, 0.035), P(t + ww / 2, y0, 0.035), P(t + ww / 2, y1, 0.035), P(t - ww / 2, y1, 0.035), out, [0.58, 0.45, 0.28]);
          glow = true;
        }
      }
    }
  }

  // roof
  const rect = n === 4 && isRectish(pts);
  const roofCol = ROOFS[Math.floor(h3 * ROOFS.length)];
  if (unfinished) {
    flatTop(c.bld, pts, H, [0.5, 0.49, 0.46]);
  } else if (rect && !(front && levels > 2) && bd.area < 900) {
    hipRoof(c.bld, pts, H, cx, cz, roofCol, isChurch ? 0.9 : 0.42);
  } else {
    flatTop(c.bld, pts, H, h0 < 0.5 ? [0.6, 0.58, 0.54] : shade(roofCol, 0.9));
    // parapet
    for (let i = 0; i < n; i++) {
      const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n];
      const len = Math.hypot(x2 - x1, z2 - z1) || 1;
      const nx = (z2 - z1) / len, nz = -(x2 - x1) / len;
      c.bld.quad([x1, H, z1], [x2, H, z2], [x2, H + 0.5, z2], [x1, H + 0.5, z1], [nx, 0, nz], wall);
      // tanks on some flat roofs
    }
    if (h1 > 0.6 && bd.area > 60) c.bld.cylY(cx, H, cz, 0.7, 0.7, 1.4, h2 < 0.5 ? [0.1, 0.1, 0.1] : [0.2, 0.35, 0.6], 8); // water tank
  }
  if (!front && !isChurch && !isSchool && !unfinished && bd.area < 700 && h2 > 0.2) compoundWall(bd, c, fence, h0, cx, cz);
  return { glow, frontSpot };
}

interface FenceContext {
  roadGrid: OccupancyGrid;
  fenceGrid: OccupancyGrid;
  collider: StaticCollider;
  enabled: boolean;
}

const FENCE_COLS: RGB[] = [[0.78, 0.76, 0.7], [0.7, 0.68, 0.64], [0.85, 0.8, 0.68], [0.62, 0.6, 0.57], [0.8, 0.72, 0.6]];

/** Lagos compound wall: oriented box around the house, with a steel gate on the side nearest a road. */
function compoundWall(bd: BuildingData, c: ChunkBuilders, f: FenceContext, h: number, cx: number, cz: number) {
  if (!f.enabled) return;
  const pts = bd.pts;
  // orientation from the longest edge
  let best = 0, ux = 1, uz = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % pts.length];
    const l = Math.hypot(x2 - x1, z2 - z1);
    if (l > best) { best = l; ux = (x2 - x1) / l; uz = (z2 - z1) / l; }
  }
  const vx = -uz, vz = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, z] of pts) {
    const u = (x - cx) * ux + (z - cz) * uz, v = (x - cx) * vx + (z - cz) * vz;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const m = 1.8 + h * 1.5;
  u0 -= m; u1 += m; v0 -= m; v1 += m;
  const W = (u: number, v: number): [number, number] => [cx + ux * u + vx * v, cz + uz * u + vz * v];
  const corners = [W(u0, v0), W(u1, v0), W(u1, v1), W(u0, v1)];
  const wallH = 1.9, thick = 0.2;
  const col = FENCE_COLS[Math.floor(h * 97) % FENCE_COLS.length];
  // gate goes on the side whose midpoint is closest to a road
  let gateSide = -1, gateD = Infinity;
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
    const d = f.roadGrid.distanceHint((ax + bx) / 2, (az + bz) / 2, 12);
    if (d < gateD) { gateD = d; gateSide = i; }
  }
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(2, Math.ceil(len / 1.5));
    let bad = 0;
    for (let k = 0; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
      if (f.roadGrid.test(x, z) || f.fenceGrid.test(x, z) || f.collider.blocked(x, z, 0.3)) bad++;
    }
    if (bad > 0) continue;
    for (let k = 0; k <= n; k++) f.fenceGrid.mark(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, 0.8);
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    const wallSeg = (t0: number, t1: number, colr: RGB, hh: number) => {
      const p0x = ax + dx * t0, p0z = az + dz * t0, p1x = ax + dx * t1, p1z = az + dz * t1;
      c.bld.box((p0x + p1x) / 2, hh / 2, (p0z + p1z) / 2, thick, hh, t1 - t0, colr, Math.atan2(dx, dz));
    };
    if (i === gateSide && len > 5) {
      const g0 = len / 2 - 1.6, g1 = len / 2 + 1.6;
      wallSeg(0, g0, col, wallH);
      wallSeg(g1, len, col, wallH);
      wallSeg(g0, g1, h < 0.5 ? [0.15, 0.2, 0.3] : [0.35, 0.12, 0.1], wallH + 0.1); // steel gate
      for (const t of [g0, g1]) c.bld.box(ax + dx * t, (wallH + 0.4) / 2, az + dz * t, 0.45, wallH + 0.4, 0.45, shade(col, 0.9));
    } else wallSeg(0, len, col, wallH);
    f.collider.addBox((ax + bx) / 2, (az + bz) / 2, thick / 2 + 0.05, len / 2, Math.atan2(dx, dz));
  }
}

/** Coarse boolean raster used for placement tests. */
class OccupancyGrid {
  private w: number;
  private h: number;
  private cells: Uint8Array;
  constructor(private x0: number, private z0: number, x1: number, z1: number, private cell: number) {
    this.w = Math.ceil((x1 - x0) / cell) + 1;
    this.h = Math.ceil((z1 - z0) / cell) + 1;
    this.cells = new Uint8Array(this.w * this.h);
  }
  mark(x: number, z: number, r: number) {
    const c = this.cell;
    for (let i = Math.floor((x - r - this.x0) / c); i <= Math.floor((x + r - this.x0) / c); i++)
      for (let j = Math.floor((z - r - this.z0) / c); j <= Math.floor((z + r - this.z0) / c); j++)
        if (i >= 0 && j >= 0 && i < this.w && j < this.h) this.cells[j * this.w + i] = 1;
  }
  markPolyline(pts: [number, number][], r: number) {
    for (let k = 1; k < pts.length; k++) {
      const [ax, az] = pts[k - 1], [bx, bz] = pts[k];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (this.cell * 0.5)));
      for (let t = 0; t <= n; t++) this.mark(ax + ((bx - ax) * t) / n, az + ((bz - az) * t) / n, r);
    }
  }
  test(x: number, z: number): boolean {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return true;
    return this.cells[j * this.w + i] === 1;
  }
  /** Approximate distance to the nearest marked cell (ring search, capped). */
  distanceHint(x: number, z: number, maxCells: number): number {
    const ci = Math.floor((x - this.x0) / this.cell), cj = Math.floor((z - this.z0) / this.cell);
    for (let r = 0; r <= maxCells; r++)
      for (let i = ci - r; i <= ci + r; i++)
        for (let j = cj - r; j <= cj + r; j++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
          if (i >= 0 && j >= 0 && i < this.w && j < this.h && this.cells[j * this.w + i]) return r * this.cell;
        }
    return Infinity;
  }
}

function isRectish(pts: [number, number][]): boolean {
  for (let i = 0; i < 4; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % 4], [cx, cz] = pts[(i + 2) % 4];
    const ux = bx - ax, uz = bz - az, vx = cx - bx, vz = cz - bz;
    const d = Math.abs(ux * vx + uz * vz) / ((Math.hypot(ux, uz) * Math.hypot(vx, vz)) || 1);
    if (d > 0.2) return false;
  }
  return true;
}

function flatTop(b: GeoBuilder, pts: [number, number][], y: number, col: RGB) {
  const contour = pts.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const [i, j, k] of tris) b.triFacing([pts[i][0], y, pts[i][1]], [pts[j][0], y, pts[j][1]], [pts[k][0], y, pts[k][1]], [0, 1, 0], col);
}

function hipRoof(b: GeoBuilder, pts: [number, number][], H: number, cx: number, cz: number, col: RGB, pitch: number) {
  // eaves overhang
  const c = pts.map(([x, z]) => {
    const dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz) || 1;
    return [x + (dx / l) * 0.45, z + (dz / l) * 0.45] as [number, number];
  });
  const e0 = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]);
  const e1 = Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]);
  const k = e0 >= e1 ? 0 : 1; // long edge starts at c[k]
  const A = c[k], B = c[(k + 1) % 4], C = c[(k + 2) % 4], D = c[(k + 3) % 4];
  const L = Math.max(e0, e1), S = Math.min(e0, e1);
  const ux = (B[0] - A[0]) / L, uz = (B[1] - A[1]) / L;
  const half = S / 2;
  const ridgeH = H + half * pitch;
  const mAD = [(A[0] + D[0]) / 2, (A[1] + D[1]) / 2], mBC = [(B[0] + C[0]) / 2, (B[1] + C[1]) / 2];
  const inset = Math.min(half, L / 2);
  const ra: V3 = [mAD[0] + ux * inset, ridgeH, mAD[1] + uz * inset];
  const rb: V3 = [mBC[0] - ux * inset, ridgeH, mBC[1] - uz * inset];
  const P = (p: [number, number]): V3 => [p[0], H, p[1]];
  const face = (pp: V3[]): V3 => {
    let fx = 0, fz = 0;
    for (const p of pp) { fx += p[0]; fz += p[2]; }
    fx = fx / pp.length - cx; fz = fz / pp.length - cz;
    const l = Math.hypot(fx, fz) || 1;
    return [fx / l, 1.2, fz / l];
  };
  const dark = shade(col, 0.82);
  b.quad(P(A), P(B), rb, ra, face([P(A), P(B), rb, ra]), col);
  b.quad(P(C), P(D), ra, rb, face([P(C), P(D), ra, rb]), dark);
  b.triFacing(P(B), P(C), rb, face([P(B), P(C), rb]), shade(col, 0.92));
  b.triFacing(P(D), P(A), ra, face([P(D), P(A), ra]), shade(col, 0.88));
  // underside so eaves are not see-through
  b.quad(P(A), P(B), P(C), P(D), [0, -1, 0], shade(col, 0.5));
}

// ================================================================ helpers

function offsets(pts: [number, number][], half: number) {
  const left: [number, number][] = [], right: [number, number][] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    let scale = 1;
    if (i > 0 && i < pts.length - 1) {
      const d1x = p[0] - a[0], d1z = p[1] - a[1], d2x = b[0] - p[0], d2z = b[1] - p[1];
      const l1 = Math.hypot(d1x, d1z) || 1, l2 = Math.hypot(d2x, d2z) || 1;
      const cos = (d1x * d2x + d1z * d2z) / (l1 * l2);
      scale = Math.min(2, 1 / Math.sqrt(Math.max(0.25, (1 + cos) / 2)));
    }
    // right = (-tz, tx)
    right.push([p[0] - tz * half * scale, p[1] + tx * half * scale]);
    left.push([p[0] + tz * half * scale, p[1] - tx * half * scale]);
  }
  return { left, right };
}

function ribbon(b: GeoBuilder, pts: [number, number][], width: number, y: number, col: RGB) {
  const { left, right } = offsets(pts, width / 2);
  for (let j = 1; j < pts.length; j++) {
    b.quad([left[j - 1][0], y, left[j - 1][1]], [right[j - 1][0], y, right[j - 1][1]], [right[j][0], y, right[j][1]], [left[j][0], y, left[j][1]], [0, 1, 0], col);
  }
}

function disc(b: GeoBuilder, x: number, y: number, z: number, r: number, col: RGB, seg: number) {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const uv: [number, number][] | undefined = b.withUv ? [[x / 5, z / 5], [(x + Math.cos(a0) * r) / 5, (z + Math.sin(a0) * r) / 5], [(x + Math.cos(a1) * r) / 5, (z + Math.sin(a1) * r) / 5]] : undefined;
    b.triFacing([x, y, z], [x + Math.cos(a0) * r, y, z + Math.sin(a0) * r], [x + Math.cos(a1) * r, y, z + Math.sin(a1) * r], [0, 1, 0], col, uv);
  }
}

function ringWall(b: GeoBuilder, x: number, z: number, r: number, h: number, col: RGB, seg: number) {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const p0: V3 = [x + Math.cos(a0) * r, 0, z + Math.sin(a0) * r], p1: V3 = [x + Math.cos(a1) * r, 0, z + Math.sin(a1) * r];
    const mid = (a0 + a1) / 2;
    b.quad(p0, p1, [p1[0], h, p1[2]], [p0[0], h, p0[2]], [Math.cos(mid), 0, Math.sin(mid)], col);
  }
}

type ChunkGetter = (x: number, z: number) => ChunkBuilders;

/** Earth shoulder + open concrete gutter with raised lips along one side of an edge. */
function roadsideDrain(g: RoadGraph, e: number, half: number, side: number, chunkOf: ChunkGetter, keep: (x: number, z: number) => boolean) {
  const L = g.edgeLength(e);
  const step = 6;
  const sh0 = half, sh1 = half + 1.1, d0 = sh1, d1 = sh1 + 0.75, lipW = 0.14, lipH = 0.16;
  const lipCol: RGB = [0.58, 0.56, 0.52];
  for (let s = 8; s < L - 8; s += step) {
    const sb = Math.min(L - 8, s + step);
    const a = g.pointAt(e, s), b = g.pointAt(e, sb);
    const P = (p: { x: number; z: number; tx: number; tz: number }, o: number, y: number): V3 => [p.x + -p.tz * o * side, y, p.z + p.tx * o * side];
    const mid = P(g.pointAt(e, (s + sb) / 2), (sh0 + d1) / 2, 0);
    if (!keep(mid[0], mid[2]) || !keep(P(a, d1, 0)[0], P(a, d1, 0)[2])) continue;
    const c = chunkOf(a.x, a.z);
    const uv: [number, number][] = [[0, s / 5], [0.3, s / 5], [0.3, sb / 5], [0, sb / 5]];
    c.road.quad(P(a, sh0, 0.02), P(a, sh1, 0.02), P(b, sh1, 0.02), P(b, sh0, 0.02), [0, 1, 0], [0.5, 0.36, 0.25], uv);
    c.road.quad(P(a, d0, 0.018), P(a, d1, 0.018), P(b, d1, 0.018), P(b, d0, 0.018), [0, 1, 0], [0.07, 0.07, 0.06], uv);
    const nx = -a.tz * side, nz = a.tx * side;
    for (const o of [d0 - lipW, d1]) {
      c.road.quad(P(a, o, lipH), P(a, o + lipW, lipH), P(b, o + lipW, lipH), P(b, o, lipH), [0, 1, 0], lipCol, [[0, 0], [0.1, 0], [0.1, 1], [0, 1]]);
      c.road.quad(P(a, o, 0), P(b, o, 0), P(b, o, lipH), P(a, o, lipH), [-nx, 0, -nz], shade(lipCol, 0.8), [[0, 0], [1, 0], [1, 0.1], [0, 0.1]]);
      c.road.quad(P(a, o + lipW, 0), P(b, o + lipW, 0), P(b, o + lipW, lipH), P(a, o + lipW, lipH), [nx, 0, nz], shade(lipCol, 0.8), [[0, 0], [1, 0], [1, 0.1], [0, 0.1]]);
    }
  }
}

function dash(g: RoadGraph, e: number, s0: number, s1: number, off: number, w: number, y: number, col: RGB, chunkOf: ChunkGetter) {
  const step = 6;
  for (let s = s0; s < s1; s += step) {
    const sb = Math.min(s1, s + step);
    const a = g.pointAt(e, s), b = g.pointAt(e, sb);
    const P = (p: { x: number; z: number; tx: number; tz: number }, o: number): V3 => [p.x + -p.tz * o, y, p.z + p.tx * o];
    chunkOf(a.x, a.z).road.quad(P(a, off - w / 2), P(a, off + w / 2), P(b, off + w / 2), P(b, off - w / 2), [0, 1, 0], col, [[0, 0], [0.05, 0], [0.05, 0.5], [0, 0.5]]);
  }
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function pointInPoly(x: number, z: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function valueNoise(x: number, z: number): number {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const h = (a: number, b: number) => hash01(a * 73856093 ^ b * 19349663);
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = h(xi, zi), b = h(xi + 1, zi), c = h(xi, zi + 1), d = h(xi + 1, zi + 1);
  const u = s(xf), v = s(zf);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}
