import * as THREE from 'three';
import { GeoBuilder, hex, shade, type RGB } from './geo';

/** All vehicle meshes face +z, sit on y=0, and are centred on their footprint. Local right side is -x. */

const GLASS: RGB = [0.08, 0.1, 0.12];
const BLACK: RGB = [0.05, 0.05, 0.05];
const TYRE: RGB = [0.06, 0.06, 0.06];
const RIM: RGB = [0.45, 0.45, 0.45];
const CHROME: RGB = [0.62, 0.62, 0.6];
const HEAD: RGB = [1, 0.97, 0.85];
const TAIL: RGB = [0.75, 0.05, 0.03];
const WHITE: RGB = [1, 1, 1];

export const DANFO_YELLOW = hex('#f0b800');
export const KEKE_YELLOW = hex('#f2c318');

function wheels(b: GeoBuilder, halfTrack: number, zs: number[], r: number, w: number) {
  for (const z of zs) for (const s of [-1, 1]) {
    b.cylX(s * halfTrack, r, z, r, w, TYRE, 8);
    b.cylX(s * (halfTrack + w / 2 + 0.005), r, z, r * 0.55, 0.01, RIM, 6);
  }
}

export function danfoGeometry(paint: RGB = DANFO_YELLOW, withRack = true): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const L = 5.1, W = 2.0;
  const dirt = shade(paint, 0.8);
  // lower body with dusty skirt
  b.box(0, 0.62, 0, W, 0.62, L, paint);
  b.box(0, 0.36, 0, W - 0.04, 0.12, L - 0.1, dirt);
  // upper body
  b.box(0, 1.55, -0.12, W - 0.06, 1.25, L - 0.35, paint);
  // front nose slopes: simple tapered cap
  b.box(0, 1.2, L / 2 - 0.2, W - 0.02, 0.6, 0.4, paint);
  // windscreen
  b.box(0, 1.72, L / 2 - 0.29, W - 0.2, 0.62, 0.04, GLASS);
  // side windows (left +x continuous, right -x after door)
  b.box(W / 2 - 0.02, 1.72, -0.35, 0.04, 0.55, L - 1.3, GLASS);
  b.box(-(W / 2 - 0.02), 1.72, -1.05, 0.04, 0.55, 2.2, GLASS);
  b.box(0, 1.72, -L / 2 + 0.06, W - 0.3, 0.5, 0.04, GLASS);
  // the famous always-open sliding door (right side)
  b.box(-(W / 2 - 0.01), 1.2, 0.95, 0.03, 1.55, 1.05, [0.06, 0.05, 0.04]);
  // black stripes
  for (const y of [0.98, 1.14]) {
    b.box(W / 2 + 0.005, y, 0, 0.01, 0.07, L - 0.2, BLACK);
    b.box(-(W / 2 + 0.005), y, -0.5, 0.01, 0.07, L - 1.2, BLACK);
    b.box(0, y, L / 2 + 0.005, W - 0.1, 0.07, 0.01, BLACK);
  }
  // bumpers + lights
  b.box(0, 0.42, L / 2 + 0.05, W + 0.04, 0.2, 0.12, BLACK);
  b.box(0, 0.42, -L / 2 - 0.05, W + 0.04, 0.2, 0.12, BLACK);
  b.box(0.7, 0.9, L / 2 + 0.01, 0.26, 0.16, 0.04, HEAD);
  b.box(-0.7, 0.9, L / 2 + 0.01, 0.26, 0.16, 0.04, HEAD);
  b.box(0.8, 0.95, -L / 2 - 0.01, 0.16, 0.26, 0.04, TAIL);
  b.box(-0.8, 0.95, -L / 2 - 0.01, 0.16, 0.26, 0.04, TAIL);
  // rust patches
  b.box(W / 2 + 0.006, 0.6, -1.6, 0.01, 0.25, 0.45, [0.42, 0.22, 0.1]);
  b.box(-(W / 2 + 0.006), 0.55, 1.9, 0.01, 0.2, 0.3, [0.42, 0.22, 0.1]);
  if (withRack) {
    b.box(0, 2.24, -0.3, W - 0.3, 0.05, L - 1.4, [0.2, 0.2, 0.2]);
    for (const x of [-0.8, 0.8]) b.box(x, 2.3, -0.3, 0.05, 0.12, L - 1.4, [0.25, 0.25, 0.25]);
  }
  wheels(b, W / 2 - 0.2, [L / 2 - 0.95, -L / 2 + 0.9], 0.36, 0.24);
  return b.build();
}

export function carGeometry(paint: RGB = WHITE): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const L = 4.5, W = 1.78;
  b.box(0, 0.6, 0, W, 0.5, L, paint);
  b.box(0, 0.88, 1.35, W - 0.04, 0.08, 1.4, paint); // bonnet
  b.box(0, 1.1, -0.25, W - 0.14, 0.52, 2.3, GLASS); // cabin glass
  b.box(0, 1.38, -0.3, W - 0.2, 0.06, 1.9, paint); // roof
  for (const x of [-1, 1]) b.box(x * (W / 2 - 0.08), 1.1, 0.85, 0.06, 0.5, 0.1, paint); // A-pillars
  b.box(0, 0.42, L / 2 + 0.02, W, 0.18, 0.1, [0.15, 0.15, 0.15]);
  b.box(0, 0.42, -L / 2 - 0.02, W, 0.18, 0.1, [0.15, 0.15, 0.15]);
  b.box(0.6, 0.72, L / 2 + 0.01, 0.34, 0.12, 0.04, HEAD);
  b.box(-0.6, 0.72, L / 2 + 0.01, 0.34, 0.12, 0.04, HEAD);
  b.box(0.65, 0.74, -L / 2 - 0.01, 0.3, 0.12, 0.04, TAIL);
  b.box(-0.65, 0.74, -L / 2 - 0.01, 0.3, 0.12, 0.04, TAIL);
  b.box(0, 0.62, L / 2 + 0.03, 0.5, 0.12, 0.02, CHROME);
  wheels(b, W / 2 - 0.12, [1.35, -1.35], 0.32, 0.2);
  return b.build();
}

export function okadaGeometry(paint: RGB = hex('#b01e1e'), rider = true, riderShirt: RGB = hex('#2b5fa8')): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.cylX(0, 0.32, 0.68, 0.32, 0.1, TYRE, 10);
  b.cylX(0, 0.32, -0.62, 0.32, 0.12, TYRE, 10);
  b.box(0, 0.62, 0.05, 0.14, 0.14, 1.2, [0.12, 0.12, 0.12]); // frame
  b.box(0, 0.78, 0.35, 0.3, 0.2, 0.42, paint); // tank
  b.box(0, 0.82, -0.25, 0.3, 0.1, 0.8, BLACK); // long seat
  b.box(0, 0.5, -0.2, 0.2, 0.25, 0.5, [0.3, 0.3, 0.32]); // engine
  b.box(0, 1.0, 0.62, 0.72, 0.04, 0.04, [0.15, 0.15, 0.15]); // handlebar
  b.box(0, 0.8, 0.72, 0.08, 0.5, 0.06, CHROME); // fork
  b.box(0, 0.95, 0.76, 0.16, 0.14, 0.06, HEAD);
  b.box(0, 0.8, -0.68, 0.14, 0.06, 0.04, TAIL);
  b.box(0, 0.55, -0.72, 0.36, 0.04, 0.3, [0.15, 0.15, 0.15]); // rack
  if (rider) {
    const skin = hex('#5a3a26');
    b.box(0, 1.2, -0.05, 0.42, 0.62, 0.26, riderShirt);
    b.box(0.16, 0.78, 0.1, 0.13, 0.14, 0.5, [0.15, 0.15, 0.2]); // thighs
    b.box(-0.16, 0.78, 0.1, 0.13, 0.14, 0.5, [0.15, 0.15, 0.2]);
    b.box(0.25, 1.22, 0.3, 0.1, 0.1, 0.55, riderShirt); // arms forward
    b.box(-0.25, 1.22, 0.3, 0.1, 0.1, 0.55, riderShirt);
    b.blob(0, 1.62, -0.02, 0.13, 0.15, 0.14, skin);
    b.blob(0, 1.68, -0.02, 0.16, 0.12, 0.17, [0.1, 0.1, 0.1]); // helmet
  }
  return b.build();
}

export function kekeGeometry(paint: RGB = KEKE_YELLOW): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const green = hex('#1d7a3a');
  b.cylX(0, 0.27, 1.05, 0.27, 0.12, TYRE, 8);
  wheels(b, 0.55, [-0.8], 0.27, 0.14);
  b.box(0, 0.55, -0.35, 1.3, 0.5, 1.5, paint); // rear tub
  b.box(0, 0.38, -0.35, 1.32, 0.08, 1.52, green);
  b.box(0, 0.62, 0.7, 0.6, 0.62, 0.9, paint); // front nose/cabin
  b.box(0, 0.72, 0.9, 0.62, 0.08, 0.6, green);
  b.box(0, 1.25, 0.95, 0.9, 0.5, 0.04, GLASS); // windscreen
  b.box(0, 1.75, -0.1, 1.36, 0.08, 2.3, BLACK); // canopy
  b.box(0, 1.68, -0.1, 1.38, 0.06, 2.32, paint);
  for (const [x, z] of [[0.62, -1.15], [-0.62, -1.15], [0.45, 0.9], [-0.45, 0.9]]) b.box(x, 1.2, z, 0.05, 1.05, 0.05, [0.2, 0.2, 0.2]);
  b.box(0, 1.0, -0.6, 1.1, 0.12, 0.6, [0.12, 0.08, 0.06]); // bench
  b.box(0, 1.25, -1.15, 1.2, 0.8, 0.04, [0.12, 0.12, 0.12]); // back panel
  b.box(0, 0.85, 1.16, 0.2, 0.12, 0.04, HEAD);
  b.box(0.55, 0.7, -1.11, 0.1, 0.12, 0.03, TAIL);
  b.box(-0.55, 0.7, -1.11, 0.1, 0.12, 0.03, TAIL);
  return b.build();
}

export function busGeometry(paint: RGB = hex('#1f4fa3')): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const L = 11, W = 2.5;
  b.box(0, 1.75, 0, W, 2.8, L, paint);
  b.box(0, 2.15, 0.2, W + 0.02, 0.95, L - 1.2, GLASS);
  b.box(0, 1.4, 0, W + 0.02, 0.18, L - 0.2, WHITE);
  b.box(0, 2.1, L / 2 + 0.01, W - 0.2, 1.2, 0.03, GLASS);
  b.box(0, 3.2, 0, W - 0.3, 0.12, L - 1.5, [0.8, 0.8, 0.8]);
  b.box(0.9, 0.75, L / 2 + 0.01, 0.3, 0.14, 0.04, HEAD);
  b.box(-0.9, 0.75, L / 2 + 0.01, 0.3, 0.14, 0.04, HEAD);
  b.box(0.95, 0.9, -L / 2 - 0.01, 0.2, 0.3, 0.04, TAIL);
  b.box(-0.95, 0.9, -L / 2 - 0.01, 0.2, 0.3, 0.04, TAIL);
  wheels(b, W / 2 - 0.25, [L / 2 - 2.2, -L / 2 + 2.4], 0.5, 0.3);
  return b.build();
}

export function truckGeometry(paint: RGB = hex('#c24a1c')): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const L = 8, W = 2.4;
  b.box(0, 1.55, L / 2 - 1.1, W, 2.1, 2.1, paint);
  b.box(0, 2.0, L / 2 - 0.04, W - 0.3, 0.8, 0.04, GLASS);
  b.box(0, 1.0, -1.1, W, 0.25, L - 2.3, [0.18, 0.18, 0.18]);
  b.box(0, 1.9, -1.1, W, 1.6, L - 2.4, hex('#a88c5c')); // cargo (tarp/sand)
  b.box(0, 0.6, L / 2 + 0.04, W, 0.3, 0.1, [0.2, 0.2, 0.2]);
  b.box(0.9, 1.0, L / 2 + 0.01, 0.3, 0.16, 0.04, HEAD);
  b.box(-0.9, 1.0, L / 2 + 0.01, 0.3, 0.16, 0.04, HEAD);
  b.box(0.95, 0.9, -L / 2 - 0.01, 0.2, 0.2, 0.04, TAIL);
  b.box(-0.95, 0.9, -L / 2 - 0.01, 0.2, 0.2, 0.04, TAIL);
  wheels(b, W / 2 - 0.25, [L / 2 - 1.2, -1.2, -L / 2 + 1.0], 0.5, 0.35);
  return b.build();
}

/** Person split in two so clothes and skin can be tinted independently by instance colour. */
export function personGeometries(): { cloth: THREE.BufferGeometry; skin: THREE.BufferGeometry } {
  const c = new GeoBuilder();
  c.box(0, 0.42, 0, 0.34, 0.84, 0.22, WHITE); // legs / long garment
  c.box(0, 1.12, 0, 0.44, 0.6, 0.25, WHITE); // torso
  c.box(0, 0.04, 0.03, 0.34, 0.08, 0.28, [0.25, 0.25, 0.25]); // shoes
  const s = new GeoBuilder();
  s.blob(0, 1.6, 0, 0.12, 0.14, 0.13, WHITE, 0);
  s.box(0, 1.44, 0, 0.1, 0.08, 0.1, WHITE); // neck
  s.box(0.27, 1.07, 0, 0.1, 0.58, 0.12, WHITE);
  s.box(-0.27, 1.07, 0, 0.1, 0.58, 0.12, WHITE);
  return { cloth: c.build(), skin: s.build() };
}

export function vehicleGeometry(kind: string, paint?: RGB): THREE.BufferGeometry {
  switch (kind) {
    case 'danfo': return danfoGeometry(paint);
    case 'okada': return okadaGeometry(paint);
    case 'keke': return kekeGeometry(paint);
    case 'bus': return busGeometry(paint);
    case 'truck': return truckGeometry(paint);
    default: return carGeometry(paint);
  }
}
