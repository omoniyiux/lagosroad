import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const RBOX_CACHE = new Map<string, THREE.BufferGeometry>();

export type RGB = [number, number, number];
type V3 = [number, number, number];

export function hex(c: string): RGB {
  const col = new THREE.Color(c);
  return [col.r, col.g, col.b];
}

export function shade(c: RGB, k: number): RGB {
  return [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)];
}

/**
 * Accumulates flat-shaded, vertex-coloured triangles into one BufferGeometry.
 * Used for every merged static mesh (roads, buildings, vehicles, people).
 */
export class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  withUv: boolean;
  /** lite: rounded boxes become plain boxes and wheels drop to 8 sides (for many static copies) */
  lite = false;

  constructor(withUv = false, lite = false) {
    this.withUv = withUv;
    this.lite = lite;
  }

  get triangles() {
    return this.pos.length / 9;
  }

  tri(a: V3, b: V3, c: V3, color: RGB, uvs?: [number, number][]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) {
      this.nor.push(nx, ny, nz);
      this.col.push(color[0], color[1], color[2]);
    }
    if (this.withUv) {
      if (uvs) this.uv.push(...uvs[0], ...uvs[1], ...uvs[2]);
      else this.uv.push(0, 0, 0, 0, 0, 0);
    }
  }

  /** Triangle whose face normal is forced to point along `facing` (swaps winding if needed). */
  triFacing(a: V3, b: V3, c: V3, facing: V3, color: RGB, uvs?: [number, number][]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * facing[0] + ny * facing[1] + nz * facing[2] < 0) this.tri(a, c, b, color, uvs && [uvs[0], uvs[2], uvs[1]]);
    else this.tri(a, b, c, color, uvs);
  }

  /** Quad a-b-c-d (in order around the edge) facing `facing`. */
  quad(a: V3, b: V3, c: V3, d: V3, facing: V3, color: RGB, uvs?: [number, number][]) {
    this.triFacing(a, b, c, facing, color, uvs && [uvs[0], uvs[1], uvs[2]]);
    this.triFacing(a, c, d, facing, color, uvs && [uvs[0], uvs[2], uvs[3]]);
  }

  /** Axis-aligned (then Y-rotated) box centred at (cx,cy,cz). Optional per-face colors: [+x,-x,+y,-y,+z,-z]. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: RGB | RGB[], rotY = 0) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const p = (x: number, y: number, z: number): V3 => [cx + x * c + z * s, cy + y, cz - x * s + z * c];
    const r = (x: number, y: number, z: number): V3 => [x * c + z * s, y, -x * s + z * c];
    const fc = (i: number) => (Array.isArray(color[0]) ? (color as RGB[])[i] : (color as RGB));
    this.quad(p(hx, -hy, -hz), p(hx, hy, -hz), p(hx, hy, hz), p(hx, -hy, hz), r(1, 0, 0), fc(0));
    this.quad(p(-hx, -hy, -hz), p(-hx, -hy, hz), p(-hx, hy, hz), p(-hx, hy, -hz), r(-1, 0, 0), fc(1));
    this.quad(p(-hx, hy, -hz), p(-hx, hy, hz), p(hx, hy, hz), p(hx, hy, -hz), [0, 1, 0], fc(2));
    this.quad(p(-hx, -hy, -hz), p(hx, -hy, -hz), p(hx, -hy, hz), p(-hx, -hy, hz), [0, -1, 0], fc(3));
    this.quad(p(-hx, -hy, hz), p(hx, -hy, hz), p(hx, hy, hz), p(-hx, hy, hz), r(0, 0, 1), fc(4));
    this.quad(p(-hx, -hy, -hz), p(-hx, hy, -hz), p(hx, hy, -hz), p(hx, -hy, -hz), r(0, 0, -1), fc(5));
  }

  /** Cylinder along the X axis (wheels). */
  cylX(cx: number, cy: number, cz: number, r: number, w: number, color: RGB, seg = 8) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const y0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r, y1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
      const mid = (a0 + a1) / 2;
      this.quad([cx - w / 2, cy + y0, cz + z0], [cx + w / 2, cy + y0, cz + z0], [cx + w / 2, cy + y1, cz + z1], [cx - w / 2, cy + y1, cz + z1], [0, Math.cos(mid), Math.sin(mid)], color);
      this.triFacing([cx + w / 2, cy, cz], [cx + w / 2, cy + y0, cz + z0], [cx + w / 2, cy + y1, cz + z1], [1, 0, 0], shade(color, 1.6));
      this.triFacing([cx - w / 2, cy, cz], [cx - w / 2, cy + y0, cz + z0], [cx - w / 2, cy + y1, cz + z1], [-1, 0, 0], shade(color, 1.6));
    }
  }

  /** Vertical cylinder/cone (poles, umbrellas, trunks). r1 = top radius. */
  cylY(cx: number, y0: number, cz: number, r0: number, r1: number, h: number, color: RGB, seg = 6, capTop = true) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const mid = (a0 + a1) / 2;
      const b0: V3 = [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0];
      const b1: V3 = [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0];
      const t0: V3 = [cx + Math.cos(a0) * r1, y0 + h, cz + Math.sin(a0) * r1];
      const t1: V3 = [cx + Math.cos(a1) * r1, y0 + h, cz + Math.sin(a1) * r1];
      const up = (r0 - r1) / Math.max(h, 0.01);
      if (r1 > 0.001) this.quad(b0, b1, t1, t0, [Math.cos(mid), up, Math.sin(mid)], color);
      else this.triFacing(b0, b1, t0, [Math.cos(mid), up, Math.sin(mid)], color);
      if (capTop && r1 > 0.001) this.triFacing([cx, y0 + h, cz], t0, t1, [0, 1, 0], color);
    }
  }

  /** Low-poly blob (tree canopies, heads). */
  blob(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, color: RGB, detail = 0) {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i += 3) {
      const v = (k: number): V3 => [cx + p.getX(k) * rx, cy + p.getY(k) * ry, cz + p.getZ(k) * rz];
      const a = v(i), b = v(i + 1), c = v(i + 2);
      const f: V3 = [(a[0] + b[0] + c[0]) / 3 - cx, (a[1] + b[1] + c[1]) / 3 - cy, (a[2] + b[2] + c[2]) / 3 - cz];
      this.triFacing(a, b, c, f, color);
    }
    g.dispose();
  }

  /** Append an arbitrary geometry (keeps its smooth normals) transformed by `m`, in one colour. */
  mesh(geo: THREE.BufferGeometry, m: THREE.Matrix4, color: RGB) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position, n = g.attributes.normal;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.nor.push(v.x, v.y, v.z);
      this.col.push(color[0], color[1], color[2]);
      if (this.withUv) this.uv.push(0, 0);
    }
    if (g !== geo) g.dispose();
  }

  /** Box with rounded edges and smooth shading. */
  rbox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, r: number, color: RGB, rotY = 0, rotX = 0) {
    if (this.lite && rotX === 0) { this.box(cx, cy, cz, sx, sy, sz, color, rotY); return; }
    // big panels get a smoother bevel; small trim pieces a single chamfer step
    const seg = Math.min(sx, sy, sz) > 0.35 && r > 0.08 ? 2 : 1;
    const key = `${sx.toFixed(3)}|${sy.toFixed(3)}|${sz.toFixed(3)}|${r.toFixed(3)}|${seg}`;
    let g = RBOX_CACHE.get(key);
    if (!g) RBOX_CACHE.set(key, (g = new RoundedBoxGeometry(sx, sy, sz, seg, Math.min(r, sx / 2, sy / 2, sz / 2) * 0.999)));
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rotX, rotY, 0)).setPosition(cx, cy, cz);
    this.mesh(g, m, color);
  }

  /** Smooth wheel: tyre + rim + hub, axis along X. */
  wheel(cx: number, cy: number, cz: number, r: number, w: number, tyre: RGB, rim: RGB) {
    if (this.lite) { this.cylX(cx, cy, cz, r, w, tyre, 8); return; }
    const t = new THREE.CylinderGeometry(r, r, w, 12, 1);
    const m = new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(cx, cy, cz);
    this.mesh(t, m, tyre);
    const rg = new THREE.CylinderGeometry(r * 0.58, r * 0.58, w + 0.02, 8, 1);
    this.mesh(rg, m, rim);
    t.dispose();
    rg.dispose();
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.withUv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
