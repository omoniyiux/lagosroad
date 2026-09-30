import * as THREE from 'three';
import { TRAFFIC, type TrafficType } from '../core/config';
import type { Agent } from '../sim/traffic';
import type { Ped } from '../sim/pedestrians';
import { busGeometry, carGeometry, danfoGeometry, kekeGeometry, okadaGeometry, personGeometries, truckGeometry, type VehicleGeo, HIP_HEIGHT } from './meshes';
import { hex } from './geo';
import { chevronTexture } from './textures';

const o3 = new THREE.Object3D();
const col = new THREE.Color();

const BUS_COLORS = ['#1f4fa3', '#b3261e', '#1f4fa3'];
const TRUCK_COLORS = ['#c24a1c', '#e0b000', '#2d6a4f', '#6c757d'];
const OKADA_COLORS = ['#b01e1e', '#1d3557', '#111111', '#e76f51'];

/** One InstancedMesh per traffic type; matrices/colours rewritten every frame. */
export class TrafficRenderer {
  private meshes = new Map<TrafficType, THREE.InstancedMesh>();
  private glass = new Map<TrafficType, THREE.InstancedMesh>();
  private lightsFront: THREE.InstancedMesh;
  private lightsRear: THREE.InstancedMesh;
  private carColors = TRAFFIC.carColors.map((c) => new THREE.Color(c));

  constructor(scene: THREE.Scene, max: number, shadows: boolean) {
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.35 });
    const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.85 });
    const geos: Record<TrafficType, VehicleGeo> = {
      danfo: danfoGeometry(), car: carGeometry(), okada: okadaGeometry([1, 1, 1]), keke: kekeGeometry(), bus: busGeometry([1, 1, 1]), truck: truckGeometry([1, 1, 1]),
    };
    for (const [t, g] of Object.entries(geos) as [TrafficType, VehicleGeo][]) {
      const m = new THREE.InstancedMesh(g.body, paint, max);
      m.count = 0;
      m.castShadow = shadows;
      m.frustumCulled = false;
      m.setColorAt(0, col.set(1, 1, 1));
      scene.add(m);
      this.meshes.set(t, m);
      const gm = new THREE.InstancedMesh(g.glass, glassMat, max);
      gm.count = 0;
      gm.frustumCulled = false;
      scene.add(gm);
      this.glass.set(t, gm);
    }
    const lg = new THREE.PlaneGeometry(0.35, 0.18);
    this.lightsFront = new THREE.InstancedMesh(lg, new THREE.MeshBasicMaterial({ color: 0xfff4d6, side: THREE.DoubleSide }), max * 2);
    this.lightsRear = new THREE.InstancedMesh(lg, new THREE.MeshBasicMaterial({ color: 0xff2a1a, side: THREE.DoubleSide }), max * 2);
    for (const m of [this.lightsFront, this.lightsRear]) {
      m.count = 0;
      m.frustumCulled = false;
      scene.add(m);
    }
  }

  update(agents: Agent[], night: boolean) {
    const counts = new Map<TrafficType, number>();
    let lf = 0, lr = 0;
    for (const a of agents) {
      const m = this.meshes.get(a.type)!;
      const i = counts.get(a.type) ?? 0;
      counts.set(a.type, i + 1);
      o3.position.set(a.x, 0, a.z);
      o3.rotation.set(0, a.heading, a.type === 'okada' ? (a.lat - a.targetLat) * 0.15 : 0);
      o3.scale.set(1, 1, 1);
      o3.updateMatrix();
      m.setMatrixAt(i, o3.matrix);
      this.glass.get(a.type)!.setMatrixAt(i, o3.matrix);
      switch (a.type) {
        case 'car': m.setColorAt(i, this.carColors[a.color % this.carColors.length]); break;
        case 'bus': m.setColorAt(i, col.set(BUS_COLORS[a.color % BUS_COLORS.length])); break;
        case 'truck': m.setColorAt(i, col.set(TRUCK_COLORS[a.color % TRUCK_COLORS.length])); break;
        case 'okada': m.setColorAt(i, col.set(OKADA_COLORS[a.color % OKADA_COLORS.length])); break;
        default: m.setColorAt(i, col.setRGB(1, 1, 1));
      }
      if (night) {
        const fx = Math.sin(a.heading), fz = Math.cos(a.heading);
        const rx = -fz, rz = fx;
        const half = a.cfg.length / 2 + 0.03, w = a.cfg.width / 2 - 0.3;
        const sides = a.type === 'okada' ? [0] : [-w, w];
        for (const s of sides) {
          o3.rotation.set(0, a.heading, 0);
          o3.position.set(a.x + fx * half + rx * s, 0.8, a.z + fz * half + rz * s);
          o3.updateMatrix();
          this.lightsFront.setMatrixAt(lf++, o3.matrix);
          o3.position.set(a.x - fx * half + rx * s, 0.85, a.z - fz * half + rz * s);
          o3.updateMatrix();
          this.lightsRear.setMatrixAt(lr++, o3.matrix);
        }
      }
    }
    for (const [t, gm] of this.glass) {
      gm.count = counts.get(t) ?? 0;
      gm.instanceMatrix.needsUpdate = true;
    }
    for (const [t, m] of this.meshes) {
      m.count = counts.get(t) ?? 0;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.lightsFront.count = lf;
    this.lightsRear.count = lr;
    this.lightsFront.instanceMatrix.needsUpdate = true;
    this.lightsRear.instanceMatrix.needsUpdate = true;
  }
}

// Ankara-bright and everyday clothing colours
const CLOTH = ['#d62828', '#f77f00', '#fcbf49', '#2a9d8f', '#264653', '#e9c46a', '#6a4c93', '#1982c4', '#8ac926', '#ffffff', '#3a3a3a', '#8d99ae', '#b5838d', '#006d77', '#bc6c25', '#2b2d42'].map((c) => new THREE.Color(c));
const SKIN = ['#3b2417', '#4a2e1c', '#5c3a24', '#6f4a2f'].map((c) => new THREE.Color(c));

const TROUSERS = ['#1f2430', '#2b2b2b', '#3b3a36', '#4a4f5a', '#1c3557', '#5a4632', '#6b6b6b'].map((c) => new THREE.Color(c));

export class PedRenderer {
  private cloth: THREE.InstancedMesh;
  private skin: THREE.InstancedMesh;
  private legL: THREE.InstancedMesh;
  private legR: THREE.InstancedMesh;
  private beacons: THREE.InstancedMesh;

  constructor(scene: THREE.Scene, private max: number, shadows: boolean) {
    const { cloth, skin, leg } = personGeometries();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    this.cloth = new THREE.InstancedMesh(cloth, mat, max);
    this.skin = new THREE.InstancedMesh(skin, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), max);
    this.legL = new THREE.InstancedMesh(leg, mat, max);
    this.legR = new THREE.InstancedMesh(leg, mat, max);
    for (const m of [this.cloth, this.skin, this.legL, this.legR]) {
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = shadows;
      m.setColorAt(0, col.set(1, 1, 1));
      scene.add(m);
    }
    // small green diamond above waiting job passengers
    const bg = new THREE.OctahedronGeometry(0.28);
    this.beacons = new THREE.InstancedMesh(bg, new THREE.MeshBasicMaterial({ color: 0x3ddc84, fog: false }), 8);
    this.beacons.count = 0;
    this.beacons.frustumCulled = false;
    scene.add(this.beacons);
  }

  update(peds: Ped[], time: number) {
    let n = 0, b = 0;
    o3.rotation.order = 'YXZ';
    for (const p of peds) {
      if (n >= this.max) break;
      const swing = p.moving ? Math.sin(p.phase) * 0.55 : 0;
      const bob = p.moving ? Math.abs(Math.cos(p.phase)) * 0.045 : 0;
      o3.position.set(p.x, bob, p.z);
      o3.rotation.set(p.moving ? 0.05 : 0, p.heading, 0);
      o3.scale.setScalar(p.scale);
      o3.updateMatrix();
      this.cloth.setMatrixAt(n, o3.matrix);
      this.skin.setMatrixAt(n, o3.matrix);
      this.cloth.setColorAt(n, CLOTH[p.cloth % CLOTH.length]);
      this.skin.setColorAt(n, SKIN[p.skin % SKIN.length]);
      const trouser = TROUSERS[(p.cloth * 7 + p.skin) % TROUSERS.length];
      const c = Math.cos(p.heading), sn = Math.sin(p.heading);
      for (const [mesh, side, sw] of [[this.legL, 1, swing], [this.legR, -1, -swing]] as [THREE.InstancedMesh, number, number][]) {
        const hx = 0.1 * side * p.scale;
        o3.position.set(p.x + c * hx, HIP_HEIGHT * p.scale + bob, p.z - sn * hx);
        o3.rotation.set(sw, p.heading, 0);
        o3.updateMatrix();
        mesh.setMatrixAt(n, o3.matrix);
        mesh.setColorAt(n, trouser);
      }
      if ((p.kind === 'passenger' || p.kind === 'customer') && b < 8) {
        o3.position.set(p.x, 2.4 + Math.sin(time * 3) * 0.12, p.z);
        o3.rotation.set(0, time * 2, 0);
        o3.scale.setScalar(1);
        o3.updateMatrix();
        this.beacons.setMatrixAt(b++, o3.matrix);
      }
      n++;
    }
    this.cloth.count = this.skin.count = this.legL.count = this.legR.count = n;
    this.beacons.count = b;
    for (const m of [this.cloth, this.skin, this.legL, this.legR, this.beacons]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
}

export type MarkerKind = 'pickup' | 'dropoff' | 'restaurant' | 'customer' | 'fuel' | 'exit';
const MARKER_COLORS: Record<MarkerKind, string> = { pickup: '#3ddc84', dropoff: '#4da3ff', restaurant: '#ff9f1c', customer: '#c77dff', fuel: '#ffd166', exit: '#ff5d8f' };

/** Tall translucent beams marking job targets; visible through fog. */
export class Markers {
  private pool: THREE.Group[] = [];
  private used = 0;
  private beamGeo = new THREE.CylinderGeometry(1.2, 1.2, 60, 16, 1, true);
  private ringGeo = new THREE.RingGeometry(3.2, 4, 32);
  private mats = new Map<MarkerKind, THREE.Material[]>();

  constructor(private scene: THREE.Scene) {
    for (const [k, c] of Object.entries(MARKER_COLORS) as [MarkerKind, string][]) {
      this.mats.set(k, [
        new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.28, depthWrite: false, fog: false, side: THREE.DoubleSide }),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide }),
      ]);
    }
  }

  begin() { this.used = 0; }

  add(kind: MarkerKind, x: number, z: number, time: number, emphasis = 1) {
    let g = this.pool[this.used];
    if (!g) {
      g = new THREE.Group();
      const beam = new THREE.Mesh(this.beamGeo);
      beam.position.y = 30;
      const ring = new THREE.Mesh(this.ringGeo);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.15;
      g.add(beam, ring);
      this.scene.add(g);
      this.pool.push(g);
    }
    const [beamMat, ringMat] = this.mats.get(kind)!;
    (g.children[0] as THREE.Mesh).material = beamMat;
    (g.children[1] as THREE.Mesh).material = ringMat;
    g.position.set(x, 0, z);
    const pulse = 1 + Math.sin(time * 4) * 0.08;
    g.children[1].scale.setScalar(pulse * emphasis);
    g.children[0].scale.set(emphasis, 1, emphasis);
    g.visible = true;
    this.used++;
  }

  end() {
    for (let i = this.used; i < this.pool.length; i++) this.pool[i].visible = false;
  }
}

/** Ribbon of chevrons along the next few hundred metres of the route. */
export class RouteRibbon {
  mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private tex = chevronTexture();

  constructor(scene: THREE.Scene) {
    const mat = new THREE.MeshBasicMaterial({ map: this.tex, color: 0x3ddc84, transparent: true, depthWrite: false, opacity: 0.9, fog: false });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }

  setColor(c: string) {
    (this.mesh.material as THREE.MeshBasicMaterial).color.set(c);
  }

  update(points: [number, number][], cum: number[], fromAlong: number, length: number, time: number) {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const half = 1.1, y = 0.2;
    const end = fromAlong + length;
    const samples: [number, number, number][] = [];
    for (let i = 0; i < points.length - 1; i++) {
      if (cum[i + 1] < fromAlong) continue;
      if (cum[i] > end) break;
      const a0 = Math.max(fromAlong, cum[i]), a1 = Math.min(end, cum[i + 1]);
      const seg = cum[i + 1] - cum[i] || 1e-6;
      for (const a of samples.length ? [a1] : [a0, a1]) {
        const t = (a - cum[i]) / seg;
        samples.push([points[i][0] + (points[i + 1][0] - points[i][0]) * t, points[i][1] + (points[i + 1][1] - points[i][1]) * t, a]);
      }
    }
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i], q = samples[Math.min(samples.length - 1, i + 1)], r = samples[Math.max(0, i - 1)];
      let tx = q[0] - r[0], tz = q[1] - r[1];
      const l = Math.hypot(tx, tz) || 1;
      tx /= l; tz /= l;
      const v = (p[2] - time * 6) / 2.4;
      pos.push(p[0] + tz * half, y, p[1] - tx * half, p[0] - tz * half, y, p[1] + tx * half);
      uv.push(0, v, 1, v);
      if (i > 0) {
        const k = (i - 1) * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
    this.mesh.visible = samples.length > 1;
  }
}

/** Floating arrow over the player's vehicle pointing along the route. */
export class GuideArrow {
  mesh: THREE.Mesh;
  constructor(scene: THREE.Scene) {
    const s = new THREE.Shape();
    s.moveTo(0, 1.1); s.lineTo(0.8, 0); s.lineTo(0.3, 0); s.lineTo(0.3, -0.9); s.lineTo(-0.3, -0.9); s.lineTo(-0.3, 0); s.lineTo(-0.8, 0); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: false });
    g.rotateX(Math.PI / 2);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: hexStr('#3ddc84'), transparent: true, opacity: 0.85, depthTest: false, fog: false }));
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
  }
  update(x: number, y: number, z: number, angle: number, visible: boolean, color: string) {
    this.mesh.visible = visible;
    this.mesh.position.set(x, y, z);
    this.mesh.rotation.set(0, angle, 0);
    (this.mesh.material as THREE.MeshBasicMaterial).color.set(color);
  }
}

function hexStr(c: string) {
  const [r, g, b] = hex(c);
  return new THREE.Color(r, g, b);
}
