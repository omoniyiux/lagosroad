import type { WorldData } from '../world/types';

export interface MapMarker {
  x: number;
  z: number;
  color: string;
  label?: string;
  ring?: boolean;
}

const SCALE = 0.6; // offscreen px per metre

/** Heading-up minimap with pre-rendered road layer, route, markers and optional demand heat. */
export class Minimap {
  canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement;
  private heat: HTMLCanvasElement | null = null;
  private b: WorldData['meta']['bounds'];
  size: number;
  /** metres shown across the minimap */
  range = 420;

  constructor(parent: HTMLElement, world: WorldData) {
    this.b = world.meta.bounds;
    this.size = window.matchMedia('(max-width: 700px)').matches ? 132 : 190;
    this.canvas = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.canvas.height = this.size * dpr;
    this.canvas.style.width = this.canvas.style.height = `${this.size}px`;
    this.canvas.className = 'minimap';
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    parent.append(this.canvas);
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.range = Math.max(200, Math.min(1400, this.range * (e.deltaY > 0 ? 1.15 : 0.87)));
    });

    const w = Math.ceil((this.b.maxX - this.b.minX) * SCALE), h = Math.ceil((this.b.maxZ - this.b.minZ) * SCALE);
    this.base = document.createElement('canvas');
    this.base.width = w;
    this.base.height = h;
    const g = this.base.getContext('2d')!;
    g.fillStyle = '#26221d';
    g.fillRect(0, 0, w, h);
    const P = (x: number, z: number): [number, number] => [(x - this.b.minX) * SCALE, (z - this.b.minZ) * SCALE];
    g.fillStyle = 'rgba(160,140,120,0.22)';
    for (const bd of world.buildings) {
      g.beginPath();
      bd.pts.forEach(([x, z], i) => (i ? g.lineTo(...P(x, z)) : g.moveTo(...P(x, z))));
      g.fill();
    }
    g.strokeStyle = '#3f7fa8';
    g.lineWidth = 2;
    for (const wtr of world.water) {
      g.beginPath();
      wtr.pts.forEach(([x, z], i) => (i ? g.lineTo(...P(x, z)) : g.moveTo(...P(x, z))));
      g.stroke();
    }
    g.lineCap = g.lineJoin = 'round';
    const order = [...world.edges].sort((a, b) => a.traffic - b.traffic);
    for (const e of order) {
      g.strokeStyle = e.cls === 'busway' ? '#6a3b35' : e.traffic ? '#e8d9a8' : e.surface === 'dirt' ? '#8a6448' : '#8d8a84';
      g.lineWidth = Math.max(1.2, e.width * SCALE * (e.traffic ? 1.1 : 0.9));
      g.beginPath();
      e.pts.forEach(([x, z], i) => (i ? g.lineTo(...P(x, z)) : g.moveTo(...P(x, z))));
      g.stroke();
    }
  }

  /** Pre-render the demand heat layer (value fn -> 0..~1.5). */
  setHeat(fn: (x: number, z: number) => number) {
    const cell = 60;
    const w = Math.ceil((this.b.maxX - this.b.minX) / cell), h = Math.ceil((this.b.maxZ - this.b.minZ) / cell);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    const img = g.createImageData(w, h);
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++) {
        const v = Math.max(0, Math.min(1, fn(this.b.minX + (i + 0.5) * cell, this.b.minZ + (j + 0.5) * cell) / 1.3));
        const k = (j * w + i) * 4;
        img.data[k] = 255;
        img.data[k + 1] = Math.round(220 - v * 190);
        img.data[k + 2] = 40;
        img.data[k + 3] = Math.round(v * 150);
      }
    g.putImageData(img, 0, 0);
    this.heat = c;
  }

  draw(px: number, pz: number, heading: number, route: [number, number][] | null, routeColor: string, markers: MapMarker[], showHeat: boolean, exits: MapMarker[]) {
    const g = this.ctx, S = this.size;
    const k = S / this.range; // screen px per metre
    g.save();
    g.clearRect(0, 0, S, S);
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = '#1b1814';
    g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2);
    // heading-up: forward (sin h, cos h) must point to screen up (0,-1)
    g.rotate(Math.PI + heading);
    g.scale(k, k);
    g.translate(-px, -pz);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.base, this.b.minX, this.b.minZ, this.base.width / SCALE, this.base.height / SCALE);
    if (showHeat && this.heat) {
      g.imageSmoothingEnabled = true;
      g.drawImage(this.heat, this.b.minX, this.b.minZ, this.b.maxX - this.b.minX, this.b.maxZ - this.b.minZ);
    }
    if (route && route.length > 1) {
      g.strokeStyle = routeColor;
      g.lineWidth = 5 / k;
      g.lineJoin = g.lineCap = 'round';
      g.beginPath();
      route.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
      g.stroke();
    }
    g.restore();

    // markers drawn unrotated so labels stay upright; clamp to the rim when off-map
    const rot = (x: number, z: number): [number, number] => {
      const dx = (x - px) * k, dz = (z - pz) * k;
      const a = Math.PI + heading;
      const c = Math.cos(a), s = Math.sin(a);
      return [dx * c - dz * s, dx * s + dz * c];
    };
    const drawMarker = (m: MapMarker) => {
      let [sx, sy] = rot(m.x, m.z);
      const r = Math.hypot(sx, sy), max = S / 2 - 9;
      const clamped = r > max;
      if (clamped) { sx *= max / r; sy *= max / r; }
      g.fillStyle = m.color;
      g.strokeStyle = '#111';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(S / 2 + sx, S / 2 + sy, clamped ? 5 : 6, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      if (m.label) {
        g.font = '600 10px system-ui, sans-serif';
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        g.fillText(m.label, S / 2 + sx, S / 2 + sy - 9);
      }
    };
    for (const m of exits) drawMarker(m);
    for (const m of markers) drawMarker(m);

    // player arrow
    g.save();
    g.translate(S / 2, S / 2);
    g.fillStyle = '#f0b800';
    g.strokeStyle = '#111';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, -9); g.lineTo(6.5, 7); g.lineTo(0, 3.5); g.lineTo(-6.5, 7); g.closePath();
    g.fill();
    g.stroke();
    g.restore();
    // north indicator
    const [nx, ny] = rot(px, pz - 1e4);
    const nl = Math.hypot(nx, ny) || 1;
    g.fillStyle = '#fff';
    g.font = '700 11px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText('N', S / 2 + (nx / nl) * (S / 2 - 10), S / 2 + (ny / nl) * (S / 2 - 10) + 4);
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2 - 1.5, 0, Math.PI * 2);
    g.stroke();
  }
}
