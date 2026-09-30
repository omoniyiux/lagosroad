import * as THREE from 'three';
import { GeoBuilder, hex, shade, type RGB } from './geo';

/** Body (paint, tyres, trim) and glass (windows, lamps) are separate so glass can be glossy. */
export interface VehicleGeo {
  body: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
}

/** All vehicle meshes face +z, sit on y=0, and are centred on their footprint. Local right side is -x. */

const GLASS: RGB = [0.05, 0.07, 0.09];
const BLACK: RGB = [0.04, 0.04, 0.04];
const TRIM: RGB = [0.1, 0.1, 0.1];
const TYRE: RGB = [0.05, 0.05, 0.05];
const RIM: RGB = [0.62, 0.62, 0.6];
const CHROME: RGB = [0.75, 0.75, 0.72];
const HEAD: RGB = [1, 0.97, 0.88];
const TAIL: RGB = [0.8, 0.05, 0.03];
const INDICATOR: RGB = [1, 0.55, 0.05];
const WHITE: RGB = [1, 1, 1];

export const DANFO_YELLOW = hex('#f2b705');
export const KEKE_YELLOW = hex('#f2c318');

function wheels(b: GeoBuilder, halfTrack: number, zs: number[], r: number, w: number) {
  for (const z of zs) for (const s of [-1, 1]) b.wheel(s * halfTrack, r, z, r, w, TYRE, RIM);
}

/** VW T3-style Lagos danfo: rounded yellow box, black waist stripes, open sliding door, roof rack. */
export function danfoGeometry(paint: RGB = DANFO_YELLOW, withRack = true, lite = false): VehicleGeo {
  const b = new GeoBuilder(false, lite);
  const gl = new GeoBuilder(false, lite);
  const L = 5.1, W = 2.0;
  const dust = shade(paint, 0.72);
  // body shell
  b.rbox(0, 1.22, 0, W, 1.74, L, 0.22, paint);
  b.rbox(0, 0.5, 0, W - 0.02, 0.3, L - 0.08, 0.12, dust); // dusty skirt
  // windows band (slightly proud of the body so it reads on all sides)
  gl.rbox(0, 1.66, -0.15, W + 0.02, 0.6, L - 0.9, 0.1, GLASS);
  gl.rbox(0, 1.6, L / 2 - 0.08, W - 0.18, 0.72, 0.1, 0.06, GLASS); // windscreen
  gl.rbox(0, 1.66, -L / 2 + 0.05, W - 0.3, 0.52, 0.06, 0.04, GLASS); // rear window
  // pillars between windows
  for (const z of [-1.55, -0.45, 0.65]) b.rbox(0, 1.66, z, W + 0.04, 0.62, 0.12, 0.03, paint);
  // always-open sliding door on the right (-x)
  b.box(-(W / 2 + 0.005), 1.18, 0.95, 0.02, 1.5, 1.05, [0.05, 0.045, 0.04]);
  // black waist stripes (the classic Lagos livery)
  for (const y of [1.0, 1.16]) {
    b.box(W / 2 + 0.012, y, 0, 0.01, 0.075, L - 0.4, BLACK);
    b.box(-(W / 2 + 0.012), y, -0.55, 0.01, 0.075, L - 1.5, BLACK);
    b.box(0, y, L / 2 + 0.012, W - 0.3, 0.075, 0.01, BLACK);
  }
  // bumpers, grille, lights
  b.rbox(0, 0.52, L / 2 + 0.06, W + 0.04, 0.2, 0.14, 0.05, TRIM);
  b.rbox(0, 0.52, -L / 2 - 0.06, W + 0.04, 0.2, 0.14, 0.05, TRIM);
  b.box(0, 0.86, L / 2 + 0.012, 1.1, 0.14, 0.01, BLACK);
  gl.rbox(0.72, 0.88, L / 2 + 0.02, 0.28, 0.2, 0.04, 0.03, HEAD);
  gl.rbox(-0.72, 0.88, L / 2 + 0.02, 0.28, 0.2, 0.04, 0.03, HEAD);
  gl.box(0.86, 0.66, L / 2 + 0.02, 0.12, 0.08, 0.03, INDICATOR);
  gl.box(-0.86, 0.66, L / 2 + 0.02, 0.12, 0.08, 0.03, INDICATOR);
  gl.rbox(0.82, 0.95, -L / 2 - 0.02, 0.18, 0.34, 0.04, 0.03, TAIL);
  gl.rbox(-0.82, 0.95, -L / 2 - 0.02, 0.18, 0.34, 0.04, 0.03, TAIL);
  b.box(0, 0.9, -L / 2 - 0.012, 0.5, 0.12, 0.01, [0.92, 0.9, 0.8]); // plate
  // mirrors
  for (const s of [-1, 1]) b.rbox(s * (W / 2 + 0.14), 1.55, L / 2 - 0.35, 0.08, 0.22, 0.14, 0.03, BLACK);
  // rust + wear
  b.box(W / 2 + 0.013, 0.72, -1.6, 0.01, 0.22, 0.45, [0.42, 0.22, 0.1]);
  b.box(-(W / 2 + 0.013), 0.7, 1.95, 0.01, 0.18, 0.3, [0.42, 0.22, 0.1]);
  // wheel arches
  for (const z of [L / 2 - 0.95, -L / 2 + 0.9]) for (const s of [-1, 1]) b.rbox(s * (W / 2 - 0.05), 0.5, z, 0.14, 0.62, 0.95, 0.1, BLACK);
  if (withRack) {
    for (const x of [-0.78, 0.78]) b.box(x, 2.18, -0.3, 0.05, 0.1, L - 1.4, [0.22, 0.22, 0.22]);
    for (let z = -1.8; z <= 1.2; z += 0.6) b.box(0, 2.22, z, W - 0.35, 0.04, 0.05, [0.22, 0.22, 0.22]);
  }
  wheels(b, W / 2 - 0.12, [L / 2 - 0.95, -L / 2 + 0.9], 0.36, 0.26);
  return { body: b.build(), glass: gl.build() };
}

/** Saloon car (Corolla-ish): rounded lower body, glasshouse, roof, bonnet/boot. */
export function carGeometry(paint: RGB = WHITE, lite = false): VehicleGeo {
  const b = new GeoBuilder(false, lite);
  const gl = new GeoBuilder(false, lite);
  const L = 4.5, W = 1.78;
  b.rbox(0, 0.62, 0, W, 0.58, L, 0.2, paint);
  b.rbox(0, 0.88, 1.3, W - 0.06, 0.12, 1.5, 0.08, paint); // bonnet
  b.rbox(0, 0.88, -1.6, W - 0.06, 0.12, 1.0, 0.08, paint); // boot
  gl.rbox(0, 1.13, -0.2, W - 0.16, 0.5, 2.2, 0.18, GLASS);
  b.rbox(0, 1.39, -0.25, W - 0.22, 0.06, 1.75, 0.03, paint); // roof
  for (const s of [-1, 1]) {
    b.rbox(s * (W / 2 - 0.1), 1.12, 0.85, 0.07, 0.5, 0.1, 0.02, paint); // A pillar
    b.rbox(s * (W / 2 - 0.1), 1.12, -1.25, 0.07, 0.5, 0.12, 0.02, paint); // C pillar
    b.rbox(s * (W / 2 + 0.1), 1.02, 0.7, 0.06, 0.12, 0.16, 0.02, TRIM); // mirror
    b.box(s * (W / 2 + 0.005), 0.72, -0.1, 0.01, 0.02, 2.2, TRIM); // door line
  }
  b.rbox(0, 0.42, L / 2 + 0.03, W, 0.2, 0.12, 0.05, [0.16, 0.16, 0.16]);
  b.rbox(0, 0.42, -L / 2 - 0.03, W, 0.2, 0.12, 0.05, [0.16, 0.16, 0.16]);
  b.box(0, 0.64, L / 2 + 0.012, 0.7, 0.14, 0.01, BLACK); // grille
  gl.rbox(0.58, 0.74, L / 2 - 0.01, 0.38, 0.14, 0.06, 0.03, HEAD);
  gl.rbox(-0.58, 0.74, L / 2 - 0.01, 0.38, 0.14, 0.06, 0.03, HEAD);
  gl.rbox(0.62, 0.76, -L / 2 + 0.01, 0.34, 0.14, 0.06, 0.03, TAIL);
  gl.rbox(-0.62, 0.76, -L / 2 + 0.01, 0.34, 0.14, 0.06, 0.03, TAIL);
  b.box(0, 0.62, L / 2 + 0.04, 0.5, 0.1, 0.01, CHROME);
  wheels(b, W / 2 - 0.1, [1.35, -1.35], 0.32, 0.22);
  return { body: b.build(), glass: gl.build() };
}

export function okadaGeometry(paint: RGB = hex('#b01e1e'), rider = true, riderShirt: RGB = hex('#2b5fa8')): VehicleGeo {
  const b = new GeoBuilder();
  const gl = new GeoBuilder();
  b.wheel(0, 0.32, 0.68, 0.32, 0.1, TYRE, RIM);
  b.wheel(0, 0.32, -0.62, 0.32, 0.12, TYRE, RIM);
  b.rbox(0, 0.62, 0.05, 0.14, 0.14, 1.2, 0.05, [0.12, 0.12, 0.12]); // frame
  b.rbox(0, 0.8, 0.35, 0.32, 0.22, 0.46, 0.1, paint); // tank
  b.rbox(0, 0.83, -0.25, 0.3, 0.1, 0.8, 0.05, BLACK); // long seat
  b.rbox(0, 0.5, -0.2, 0.22, 0.26, 0.5, 0.06, [0.32, 0.32, 0.34]); // engine
  b.box(0, 0.5, -0.55, 0.08, 0.08, 0.5, CHROME); // exhaust
  b.box(0, 1.02, 0.62, 0.74, 0.04, 0.04, [0.15, 0.15, 0.15]); // handlebar
  b.box(0, 0.8, 0.72, 0.08, 0.5, 0.06, CHROME); // fork
  b.rbox(0, 0.4, 0.68, 0.14, 0.06, 0.5, 0.03, paint); // front mudguard
  gl.rbox(0, 0.96, 0.78, 0.18, 0.16, 0.08, 0.05, HEAD);
  gl.box(0, 0.8, -0.68, 0.14, 0.06, 0.04, TAIL);
  b.box(0, 0.58, -0.74, 0.36, 0.04, 0.3, [0.15, 0.15, 0.15]); // rack
  if (rider) {
    const skin = hex('#5a3a26');
    const trousers: RGB = [0.14, 0.14, 0.18];
    b.rbox(0, 1.22, -0.08, 0.42, 0.6, 0.26, 0.1, riderShirt);
    b.rbox(0.16, 0.86, 0.12, 0.14, 0.14, 0.5, 0.06, trousers);
    b.rbox(-0.16, 0.86, 0.12, 0.14, 0.14, 0.5, 0.06, trousers);
    b.rbox(0.17, 0.55, 0.34, 0.12, 0.5, 0.12, 0.05, trousers);
    b.rbox(-0.17, 0.55, 0.34, 0.12, 0.5, 0.12, 0.05, trousers);
    b.rbox(0.25, 1.22, 0.28, 0.1, 0.1, 0.55, 0.05, riderShirt);
    b.rbox(-0.25, 1.22, 0.28, 0.1, 0.1, 0.55, 0.05, riderShirt);
    b.blob(0, 1.62, -0.04, 0.12, 0.14, 0.13, skin, 1);
    b.blob(0, 1.67, -0.05, 0.155, 0.13, 0.17, [0.08, 0.08, 0.08], 1); // helmet
  }
  return { body: b.build(), glass: gl.build() };
}

export function kekeGeometry(paint: RGB = KEKE_YELLOW): VehicleGeo {
  const b = new GeoBuilder();
  const gl = new GeoBuilder();
  const green = hex('#1d7a3a');
  b.wheel(0, 0.27, 1.05, 0.27, 0.12, TYRE, RIM);
  wheels(b, 0.55, [-0.8], 0.27, 0.14);
  b.rbox(0, 0.62, -0.35, 1.3, 0.62, 1.5, 0.14, paint); // rear tub
  b.box(0, 0.45, -0.35, 1.32, 0.08, 1.52, green);
  b.rbox(0, 0.72, 0.72, 0.66, 0.76, 0.86, 0.18, paint); // nose
  b.box(0, 0.8, 0.92, 0.68, 0.08, 0.6, green);
  gl.rbox(0, 1.28, 0.95, 0.94, 0.52, 0.05, 0.04, GLASS);
  b.rbox(0, 1.8, -0.1, 1.38, 0.1, 2.34, 0.04, BLACK); // canopy
  b.rbox(0, 1.72, -0.1, 1.4, 0.07, 2.36, 0.03, paint);
  for (const [x, z] of [[0.62, -1.15], [-0.62, -1.15], [0.45, 0.92], [-0.45, 0.92]]) b.box(x, 1.25, z, 0.05, 1.05, 0.05, [0.2, 0.2, 0.2]);
  b.rbox(0, 1.02, -0.6, 1.1, 0.12, 0.6, 0.04, [0.18, 0.1, 0.06]); // bench
  b.rbox(0, 1.28, -1.15, 1.2, 0.8, 0.05, 0.03, [0.12, 0.12, 0.12]); // back panel
  gl.rbox(0, 0.9, 1.16, 0.22, 0.14, 0.05, 0.04, HEAD);
  gl.box(0.55, 0.72, -1.11, 0.1, 0.12, 0.03, TAIL);
  gl.box(-0.55, 0.72, -1.11, 0.1, 0.12, 0.03, TAIL);
  return { body: b.build(), glass: gl.build() };
}

export function busGeometry(paint: RGB = hex('#1f4fa3')): VehicleGeo {
  const b = new GeoBuilder();
  const gl = new GeoBuilder();
  const L = 11, W = 2.5;
  b.rbox(0, 1.8, 0, W, 2.9, L, 0.25, paint);
  gl.rbox(0, 2.2, 0.2, W + 0.02, 0.95, L - 1.4, 0.12, GLASS);
  b.box(0, 1.45, 0, W + 0.03, 0.18, L - 0.3, WHITE);
  gl.rbox(0, 2.1, L / 2 - 0.02, W - 0.2, 1.3, 0.06, 0.05, GLASS);
  b.rbox(0, 3.3, 0, W - 0.4, 0.14, L - 2, 0.05, [0.82, 0.82, 0.82]);
  gl.rbox(0.9, 0.75, L / 2, 0.32, 0.16, 0.05, 0.03, HEAD);
  gl.rbox(-0.9, 0.75, L / 2, 0.32, 0.16, 0.05, 0.03, HEAD);
  gl.box(0.95, 0.95, -L / 2 - 0.01, 0.2, 0.34, 0.04, TAIL);
  gl.box(-0.95, 0.95, -L / 2 - 0.01, 0.2, 0.34, 0.04, TAIL);
  wheels(b, W / 2 - 0.25, [L / 2 - 2.2, -L / 2 + 2.4], 0.5, 0.3);
  return { body: b.build(), glass: gl.build() };
}

export function truckGeometry(paint: RGB = hex('#c24a1c')): VehicleGeo {
  const b = new GeoBuilder();
  const gl = new GeoBuilder();
  const L = 8, W = 2.4;
  b.rbox(0, 1.6, L / 2 - 1.1, W, 2.2, 2.1, 0.2, paint);
  gl.rbox(0, 2.05, L / 2 - 0.05, W - 0.3, 0.8, 0.06, 0.05, GLASS);
  b.box(0, 1.0, -1.1, W, 0.25, L - 2.3, [0.18, 0.18, 0.18]);
  b.rbox(0, 1.95, -1.1, W, 1.6, L - 2.4, 0.08, hex('#a88c5c')); // tarpaulin load
  b.rbox(0, 0.6, L / 2 + 0.05, W, 0.3, 0.12, 0.05, [0.2, 0.2, 0.2]);
  gl.rbox(0.9, 1.0, L / 2 + 0.01, 0.32, 0.18, 0.05, 0.03, HEAD);
  gl.rbox(-0.9, 1.0, L / 2 + 0.01, 0.32, 0.18, 0.05, 0.03, HEAD);
  gl.box(0.95, 0.9, -L / 2 - 0.01, 0.2, 0.2, 0.04, TAIL);
  gl.box(-0.95, 0.9, -L / 2 - 0.01, 0.2, 0.2, 0.04, TAIL);
  wheels(b, W / 2 - 0.25, [L / 2 - 1.2, -1.2, -L / 2 + 1.0], 0.5, 0.35);
  return { body: b.build(), glass: gl.build() };
}

/**
 * Person split into instanced parts so clothes/skin/trousers tint independently and legs can swing.
 * Legs are modelled hanging from a hip pivot at the origin (instance adds hip height).
 */
export const HIP_HEIGHT = 0.86;
export function personGeometries(): { cloth: THREE.BufferGeometry; skin: THREE.BufferGeometry; leg: THREE.BufferGeometry } {
  const c = new GeoBuilder();
  const lite = new GeoBuilder(false, true);
  c.rbox(0, 1.16, 0, 0.42, 0.62, 0.24, 0.1, WHITE); // torso / top
  lite.box(0, 0.9, 0, 0.4, 0.18, 0.25, WHITE); // waist
  lite.box(0.26, 1.14, 0, 0.11, 0.52, 0.12, WHITE); // sleeves
  lite.box(-0.26, 1.14, 0, 0.11, 0.52, 0.12, WHITE);
  for (let i = 0; i < lite.pos.length; i += 3) { c.pos.push(lite.pos[i], lite.pos[i + 1], lite.pos[i + 2]); c.nor.push(lite.nor[i], lite.nor[i + 1], lite.nor[i + 2]); c.col.push(lite.col[i], lite.col[i + 1], lite.col[i + 2]); }
  const s = new GeoBuilder();
  s.blob(0, 1.6, 0.01, 0.115, 0.135, 0.125, WHITE, 1);
  s.lite = true;
  s.rbox(0, 1.45, 0, 0.09, 0.08, 0.09, 0.03, WHITE); // neck
  s.blob(0.27, 0.84, 0.01, 0.05, 0.06, 0.05, WHITE, 0); // hands
  s.blob(-0.27, 0.84, 0.01, 0.05, 0.06, 0.05, WHITE, 0);
  const l = new GeoBuilder(false, true);
  l.rbox(0, -0.42, 0, 0.15, 0.84, 0.16, 0.06, WHITE);
  l.rbox(0, -0.83, 0.05, 0.13, 0.07, 0.26, 0.03, [0.35, 0.35, 0.35]); // shoe
  return { cloth: c.build(), skin: s.build(), leg: l.build() };
}

export function vehicleGeometry(kind: string, paint?: RGB): VehicleGeo {
  switch (kind) {
    case 'danfo': return danfoGeometry(paint);
    case 'okada': return okadaGeometry(paint);
    case 'keke': return kekeGeometry(paint);
    case 'bus': return busGeometry(paint);
    case 'truck': return truckGeometry(paint);
    default: return carGeometry(paint);
  }
}
