// Offline pipeline: raw Overpass dump -> compact game world JSON.
// Usage: node scripts/build-world.mjs [raw.json] [out.json]
// Data © OpenStreetMap contributors (ODbL).
import fs from 'node:fs';
import path from 'node:path';

const RAW = process.argv[2] ?? 'data/raw/ikorodu_wide.json';
const OUT = process.argv[3] ?? 'public/world/ikorodu.json';

export const BBOX = { south: 6.606, north: 6.626, west: 3.496, east: 3.516 };
export const ORIGIN = { lat: 6.6205, lon: 3.5035 }; // Ikorodu Garage roundabout

const M_PER_DEG_LAT = 110574;
const M_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const project = (lat, lon) => [
  (lon - ORIGIN.lon) * M_PER_DEG_LON,
  -(lat - ORIGIN.lat) * M_PER_DEG_LAT,
];
const [minX, maxZ] = project(BBOX.south, BBOX.west);
const [maxX, minZ] = project(BBOX.north, BBOX.east);
const R = (v) => Math.round(v * 10) / 10;

// Road classes: width in metres for a two-way road; traffic = carries NPC traffic.
const ROAD_CLASSES = {
  trunk: { width: 8, rank: 6, speed: 16, traffic: true },
  trunk_link: { width: 6, rank: 5, speed: 11, traffic: true },
  primary: { width: 9, rank: 5, speed: 14, traffic: true },
  primary_link: { width: 6, rank: 4, speed: 11, traffic: true },
  secondary: { width: 8, rank: 4, speed: 12.5, traffic: true },
  secondary_link: { width: 6, rank: 3, speed: 10, traffic: true },
  tertiary: { width: 7, rank: 3, speed: 11, traffic: true },
  tertiary_link: { width: 6, rank: 3, speed: 10, traffic: true },
  unclassified: { width: 6, rank: 2, speed: 10, traffic: true },
  residential: { width: 5, rank: 1, speed: 8, traffic: false },
  living_street: { width: 4.5, rank: 1, speed: 6, traffic: false },
  busway: { width: 4, rank: 0, speed: 16, traffic: false },
};

// Deterministic hash -> [0,1)
function hash01(n) {
  let x = Number(BigInt.asUintN(32, BigInt(n) * 2654435761n));
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d); x ^= x >>> 15; x = Math.imul(x, 0x846ca68b); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function surfaceFor(tags, id) {
  const s = tags.surface;
  if (s === 'unpaved' || s === 'dirt' || s === 'ground' || s === 'gravel' || s === 'sand' || s === 'compacted') return 'dirt';
  if (s === 'asphalt' || s === 'paved' || s === 'concrete') {
    return tags.highway === 'residential' && hash01(id) < 0.4 ? 'rough' : 'asphalt';
  }
  const hw = tags.highway;
  if (hw === 'residential' || hw === 'living_street') {
    const h = hash01(id);
    // Many Ikorodu side streets are laterite or badly patched.
    return h < 0.42 ? 'dirt' : h < 0.78 ? 'rough' : 'asphalt';
  }
  if (hw === 'unclassified' || hw === 'tertiary') return hash01(id) < 0.35 ? 'rough' : 'asphalt';
  return 'asphalt';
}

function inBox(x, z) { return x >= minX && x <= maxX && z >= minZ && z <= maxZ; }

// Liang–Barsky segment clip; returns [t0,t1] or null.
function clipSeg(ax, az, bx, bz) {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dz = bz - az;
  const p = [-dx, dx, -dz, dz];
  const q = [ax - minX, maxX - ax, az - minZ, maxZ - az];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return null; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
    else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [t0, t1];
}

function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % pts.length];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

function distPointSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1e-9;
  let t = ((px - ax) * dx + (pz - az) * dz) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function main() {
  const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'));
  const osmNodes = new Map();
  for (const e of raw.elements) if (e.type === 'node') osmNodes.set(e.id, e);
  const ways = raw.elements.filter((e) => e.type === 'way');

  // ---------- Roads ----------
  // 1. Clip every drivable way to the bbox, producing pieces of [key, x, z] points.
  //    key is the OSM node id, or a synthetic id for boundary cut points.
  let synth = -1;
  const pts = new Map(); // key -> [x,z]
  const pieces = []; // {way, keys[]}
  for (const w of ways) {
    const t = w.tags ?? {};
    if (!ROAD_CLASSES[t.highway]) continue;
    if (t.access === 'private' || t.area === 'yes') continue;
    const ids = w.nodes.filter((n) => osmNodes.has(n));
    let cur = null;
    for (let i = 0; i < ids.length - 1; i++) {
      const a = osmNodes.get(ids[i]), b = osmNodes.get(ids[i + 1]);
      const [ax, az] = project(a.lat, a.lon), [bx, bz] = project(b.lat, b.lon);
      const c = clipSeg(ax, az, bx, bz);
      if (!c) { if (cur) { pieces.push(cur); cur = null; } continue; }
      const [t0, t1] = c;
      let ka = ids[i], kb = ids[i + 1];
      if (t0 > 0) { ka = synth--; pts.set(ka, [ax + (bx - ax) * t0, az + (bz - az) * t0]); }
      else pts.set(ka, [ax, az]);
      if (t1 < 1) { kb = synth--; pts.set(kb, [ax + (bx - ax) * t1, az + (bz - az) * t1]); }
      else pts.set(kb, [bx, bz]);
      if (!cur || cur.keys[cur.keys.length - 1] !== ka) { if (cur) pieces.push(cur); cur = { way: w, keys: [ka] }; }
      cur.keys.push(kb);
      if (t1 < 1) { pieces.push(cur); cur = null; }
    }
    if (cur) pieces.push(cur);
  }

  // 2. Junctions: keys used by >1 piece, or piece endpoints.
  const useCount = new Map();
  for (const p of pieces) for (const k of new Set(p.keys)) useCount.set(k, (useCount.get(k) ?? 0) + 1);
  const isJunction = (p, i) => i === 0 || i === p.keys.length - 1 || useCount.get(p.keys[i]) > 1;

  const nodeIndex = new Map(); // key -> node idx
  const nodes = [];
  const nodeOf = (k) => {
    if (!nodeIndex.has(k)) { nodeIndex.set(k, nodes.length); const [x, z] = pts.get(k); nodes.push({ x: R(x), z: R(z), k }); }
    return nodeIndex.get(k);
  };
  let edges = [];
  for (const p of pieces) {
    const t = p.way.tags;
    const cls = ROAD_CLASSES[t.highway];
    let oneway = 0;
    if (t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout') oneway = 1;
    else if (t.oneway === '-1') oneway = -1;
    const lanesTag = parseInt(t.lanes, 10);
    let width = cls.width;
    if (lanesTag > 0) width = Math.max(width * 0.7, lanesTag * 3.4 + (oneway ? 0.6 : 1));
    else if (oneway && (t.highway === 'trunk' || t.highway === 'secondary' || t.highway === 'primary')) width = 7.4;
    const surface = surfaceFor(t, p.way.id);
    let start = 0;
    for (let i = 1; i < p.keys.length; i++) {
      if (!isJunction(p, i)) continue;
      const seg = p.keys.slice(start, i + 1);
      start = i;
      if (seg.length < 2) continue;
      let poly = seg.map((k) => pts.get(k));
      let a = nodeOf(seg[0]), b = nodeOf(seg[seg.length - 1]);
      if (a === b && poly.length < 3) continue;
      if (oneway === -1) { poly = poly.slice().reverse(); [a, b] = [b, a]; }
      let len = 0;
      for (let j = 1; j < poly.length; j++) len += Math.hypot(poly[j][0] - poly[j - 1][0], poly[j][1] - poly[j - 1][1]);
      if (len < 0.5) continue;
      edges.push({
        a, b,
        pts: poly.map(([x, z]) => [R(x), R(z)]),
        len: R(len),
        cls: t.highway,
        name: t.name ?? t.ref ?? '',
        oneway: oneway !== 0 ? 1 : 0,
        width: R(width),
        lanes: lanesTag > 0 ? lanesTag : oneway ? 2 : t.highway === 'residential' || t.highway === 'living_street' ? 1 : 2,
        surface,
        speed: cls.speed,
        traffic: cls.traffic ? 1 : 0,
        wayId: p.way.id,
        roundabout: t.junction === 'roundabout' ? 1 : 0,
      });
    }
  }

  // 3. Keep the largest undirected connected component (busway kept only if connected).
  const adj = nodes.map(() => []);
  edges.forEach((e, i) => { adj[e.a].push(e.b); adj[e.b].push(e.a); });
  const comp = new Array(nodes.length).fill(-1);
  let best = -1, bestSize = 0, c = 0;
  for (let s = 0; s < nodes.length; s++) {
    if (comp[s] !== -1) continue;
    const stack = [s]; comp[s] = c; let size = 0;
    while (stack.length) { const u = stack.pop(); size++; for (const v of adj[u]) if (comp[v] === -1) { comp[v] = c; stack.push(v); } }
    if (size > bestSize) { bestSize = size; best = c; }
    c++;
  }
  edges = edges.filter((e) => comp[e.a] === best && comp[e.b] === best);
  const used = new Set(); edges.forEach((e) => { used.add(e.a); used.add(e.b); });
  const remap = new Map(); const finalNodes = [];
  nodes.forEach((n, i) => { if (used.has(i)) { remap.set(i, finalNodes.length); finalNodes.push(n); } });
  edges.forEach((e) => { e.a = remap.get(e.a); e.b = remap.get(e.b); });

  // Road segments spatial list for overlap tests.
  const roadSegs = [];
  for (const e of edges) for (let j = 1; j < e.pts.length; j++) roadSegs.push([e.pts[j - 1], e.pts[j], e.width / 2, e.traffic]);
  const CELL = 40;
  const segGrid = new Map();
  const cellKey = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  roadSegs.forEach((s, i) => {
    const [[ax, az], [bx, bz], hw] = s;
    const x0 = Math.floor((Math.min(ax, bx) - hw) / CELL), x1 = Math.floor((Math.max(ax, bx) + hw) / CELL);
    const z0 = Math.floor((Math.min(az, bz) - hw) / CELL), z1 = Math.floor((Math.max(az, bz) + hw) / CELL);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const k = `${x},${z}`; if (!segGrid.has(k)) segGrid.set(k, []); segGrid.get(k).push(i);
    }
  });
  const nearRoad = (x, z, margin) => {
    let bestD = Infinity, bestSeg = null;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const list = segGrid.get(`${Math.floor(x / CELL) + dx},${Math.floor(z / CELL) + dz}`);
      if (!list) continue;
      for (const i of list) {
        const [[ax, az], [bx, bz], hw] = roadSegs[i];
        const d = distPointSeg(x, z, ax, az, bx, bz) - hw - margin;
        if (d < bestD) { bestD = d; bestSeg = roadSegs[i]; }
      }
    }
    return { d: bestD, seg: bestSeg };
  };

  // ---------- Buildings ----------
  const buildings = [];
  let droppedOverlap = 0;
  for (const w of ways) {
    const t = w.tags ?? {};
    if (!t.building || w.nodes[0] !== w.nodes[w.nodes.length - 1]) continue;
    const ring = w.nodes.slice(0, -1).filter((n) => osmNodes.has(n)).map((n) => { const o = osmNodes.get(n); return project(o.lat, o.lon); });
    if (ring.length < 3) continue;
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    if (!inBox(cx, cz)) continue;
    const area = Math.abs(polyArea(ring));
    if (area < 12) continue;
    // Drop buildings that encroach onto the road ribbon (our widths are estimates).
    let bad = false;
    for (const [x, z] of ring) if (nearRoad(x, z, -0.3).d < 0) { bad = true; break; }
    if (!bad && nearRoad(cx, cz, 0).d < 0) bad = true;
    if (bad) { droppedOverlap++; continue; }
    const front = nearRoad(cx, cz, 0);
    const arterialDist = front.seg && front.seg[3] ? front.d : Infinity;
    // Ensure CCW winding in x/z (consistent extrusion normals).
    const ccw = polyArea(ring) > 0 ? ring : ring.slice().reverse();
    const lv = parseInt(t['building:levels'], 10);
    buildings.push({
      id: w.id,
      pts: ccw.map(([x, z]) => [R(x), R(z)]),
      area: Math.round(area),
      levels: lv > 0 ? lv : 0,
      kind: t.amenity ?? t.building,
      name: t.name ?? '',
      front: arterialDist < 22 ? 1 : 0,
    });
  }

  // ---------- POIs ----------
  const pois = [];
  const addPoi = (tags, lat, lon, id) => {
    const [x, z] = project(lat, lon);
    if (!inBox(x, z)) return;
    let kind = tags.highway === 'bus_stop' ? 'bus_stop' : tags.amenity ?? (tags.shop ? 'shop' : tags.building ?? 'poi');
    if (kind === 'yes') kind = 'landmark';
    if (tags.name && tags.name.trim().length < 3) return;
    if (!tags.name && !['bus_stop', 'fuel', 'fast_food', 'restaurant', 'marketplace', 'car_repair', 'bank', 'pharmacy'].includes(kind)) return;
    pois.push({ id, name: tags.name ?? '', kind, shop: tags.shop ?? '', x: R(x), z: R(z) });
  };
  for (const e of raw.elements) {
    if (e.type === 'node' && e.tags && (e.tags.amenity || e.tags.shop || e.tags.highway === 'bus_stop')) addPoi(e.tags, e.lat, e.lon, e.id);
  }
  for (const w of ways) {
    const t = w.tags ?? {};
    if (!(t.amenity || (t.building && t.name) || (t.landuse && t.name))) continue;
    const ns = w.nodes.filter((n) => osmNodes.has(n)).map((n) => osmNodes.get(n));
    if (!ns.length) continue;
    addPoi(t, ns.reduce((s, n) => s + n.lat, 0) / ns.length, ns.reduce((s, n) => s + n.lon, 0) / ns.length, w.id);
  }

  // ---------- Water & landuse ----------
  const water = [];
  const areas = [];
  for (const w of ways) {
    const t = w.tags ?? {};
    const ring = w.nodes.filter((n) => osmNodes.has(n)).map((n) => { const o = osmNodes.get(n); return project(o.lat, o.lon); });
    if (t.waterway) {
      const inside = ring.filter(([x, z]) => inBox(x, z));
      if (inside.length >= 2) water.push({ kind: t.waterway, width: t.waterway === 'drain' ? 2 : 4, pts: inside.map(([x, z]) => [R(x), R(z)]) });
    } else if ((t.landuse || t.leisure || t.natural) && w.nodes[0] === w.nodes[w.nodes.length - 1] && ring.length > 3) {
      const kind = t.landuse ?? t.leisure ?? t.natural;
      if (!['grass', 'forest', 'farmland', 'farmyard', 'retail', 'commercial', 'cemetery', 'religious', 'meadow', 'scrub', 'wood', 'park', 'pitch', 'water', 'industrial'].includes(kind)) continue;
      const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      if (!inBox(cx, cz)) continue;
      areas.push({ kind, name: t.name ?? '', pts: ring.slice(0, -1).map(([x, z]) => [R(Math.max(minX, Math.min(maxX, x))), R(Math.max(minZ, Math.min(maxZ, z)))]) });
    }
  }

  // ---------- Exits (edge-of-map gateways, used for "heading" goals) ----------
  const boundaryNodes = finalNodes.map((n, i) => ({ n, i })).filter(({ n }) => n.k < 0);
  const exitFor = (roadName, dir) => {
    const cands = boundaryNodes.filter(({ i }) => edges.some((e) => (e.a === i || e.b === i) && e.name === roadName));
    cands.sort((p, q) => (dir === 'nw' ? (p.n.x + p.n.z) - (q.n.x + q.n.z) : dir === 'n' ? p.n.z - q.n.z : (p.n.x - p.n.z) - (q.n.x - q.n.z)));
    return cands[0]?.i;
  };
  const exits = [
    { id: 'ketu', name: 'Ketu', via: 'Ikorodu Road', node: exitFor('Ikorodu Road', 'nw') },
    { id: 'sagamu', name: 'Sagamu Road / Itamaga', via: 'Sagamu Road', node: exitFor('Sagamu Road', 'n') },
  ].filter((e) => e.node !== undefined);

  const world = {
    meta: {
      name: 'Ikorodu',
      origin: ORIGIN,
      bbox: BBOX,
      bounds: { minX: R(minX), maxX: R(maxX), minZ: R(minZ), maxZ: R(maxZ) },
      attribution: '© OpenStreetMap contributors (ODbL)',
      generated: new Date().toISOString().slice(0, 10),
      exits,
    },
    nodes: finalNodes.map(({ x, z }) => [x, z]),
    edges: edges.map(({ wayId, ...e }) => e),
    buildings,
    pois,
    water,
    areas,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const json = JSON.stringify(world);
  fs.writeFileSync(OUT, json);

  const totals = {};
  for (const e of edges) totals[e.cls] = (totals[e.cls] ?? 0) + e.len;
  console.log(`nodes ${finalNodes.length}, edges ${edges.length}, buildings ${buildings.length} (dropped overlap ${droppedOverlap}), pois ${pois.length}, water ${water.length}, areas ${areas.length}`);
  console.log('road km by class', Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, +(v / 1000).toFixed(2)])));
  console.log('exits', exits.map((e) => `${e.id}@${finalNodes[e.node].x},${finalNodes[e.node].z}`).join(' '));
  console.log(`wrote ${OUT} ${(json.length / 1e6).toFixed(2)} MB`);
}

main();
