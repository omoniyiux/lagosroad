import * as THREE from 'three';
import { Rng } from '../core/rng';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Greyscale grain used by roads and ground (multiplied with vertex colours). */
export function noiseTexture(size = 256, seed = 1, contrast = 0.22, patches = 40): THREE.CanvasTexture {
  const [c, g] = canvas(size, size);
  const rng = new Rng(seed);
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 255 * (1 - contrast / 2 + rng.next() * contrast);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // soft darker patches (oil stains / patched tar / damp earth)
  for (let i = 0; i < patches; i++) {
    const x = rng.range(0, size), y = rng.range(0, size), r = rng.range(size / 30, size / 8);
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const a = rng.range(0.05, 0.18);
    grad.addColorStop(0, `rgba(0,0,0,${a})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export const SIGNS: [string, string, string, string][] = [
  // title, subtitle, background, text colour
  ["GOD'S TIME IS THE BEST", 'Provision Store', '#ffffff', '#c41616'],
  ['BLESSED HANDS', 'Unisex Salon', '#1c3f94', '#ffffff'],
  ['POS HERE', 'Transfer • Withdrawal • Deposit', '#ffd400', '#111111'],
  ['MAMA NKECHI', 'Provisions & Drinks', '#ffffff', '#0b5d1e'],
  ['JESUS IS LORD', 'Pharmacy & Stores', '#0e7a3c', '#ffffff'],
  ['ALHAJI BELLO & SONS', 'Building Materials', '#f4f1e8', '#1c3f94'],
  ['TOKUNBO SPARE PARTS', 'Genuine parts only', '#c41616', '#ffffff'],
  ['FAVOUR FASHION HOME', 'Tailoring & Design', '#7b2d8e', '#ffffff'],
  ['AIRTIME & DATA', 'Recharge cards sold here', '#ffcc00', '#1a1a1a'],
  ['OLUWASEUN ELECTRICALS', 'Wires • Bulbs • Sockets', '#ffffff', '#1c3f94'],
  ['CHOPS & DRINKS', 'Cold drinks available', '#e85d04', '#ffffff'],
  ['GRACE PHONE CENTRE', 'Repairs & Accessories', '#111111', '#ffd400'],
  ['ADEX BARBING SALON', 'Clean cut guaranteed', '#ffffff', '#111111'],
  ['AL-AMEEN STORES', 'Wholesale & Retail', '#0e7a3c', '#fff6d5'],
  ['DIVINE FAVOUR', 'Motor Spare Parts', '#1c3f94', '#ffd400'],
  ['PURE WATER', 'Table water sold here', '#29a3d6', '#ffffff'],
  ['BISOLA CATERING', 'Small chops • Cakes', '#f7d6e0', '#8a1538'],
  ['EMEKA & BROS', 'Electronics', '#ffffff', '#c41616'],
  ['SUPER GLO MOTORS', 'Mechanic Workshop', '#333333', '#ffffff'],
  ['OMOLOLA MEDICINE STORE', 'Drugs & Consumables', '#ffffff', '#0e7a3c'],
  ['GAS REFILL', 'Cooking gas sold here', '#1c3f94', '#ffffff'],
  ['HONEST CONTRACTORS', 'Cement • Blocks • Iron rods', '#f4f1e8', '#8a4b00'],
  ["KING'S VULCANIZER", 'Tyre repairs 24hrs', '#111111', '#ffffff'],
  ['BIG MAMA KITCHEN', 'Amala • Ewedu • Semo', '#ffd400', '#c41616'],
  ['NO FOOD FOR LAZY MAN', 'Food Canteen', '#ffffff', '#6b3500'],
  ['EXCEL COMPUTER INST.', 'Training • Printing', '#0b5394', '#ffffff'],
  ['SWEET MOTHER', 'Baby & Kids Wears', '#fce5cd', '#a61c00'],
  ['FAITH WELDING WORKS', 'Gates • Burglary proof', '#434343', '#ffd966'],
  ['ADUNNI BEAUTY WORLD', 'Cosmetics & Hair', '#c27ba0', '#ffffff'],
  ['IYA ALATA', 'Pepper • Tomatoes • Onions', '#38761d', '#ffffff'],
  ['BET CORNER', 'Sports • Lotto', '#0c343d', '#76ff03'],
  ['PHOTO STUDIO', 'Passport in 5 minutes', '#ffffff', '#351c75'],
];

export const SIGN_COLS = 4;
export const SIGN_ROWS = 8;

/** Atlas of Lagos-style shop signboards; each cell is 4:1. */
export function signAtlas(): THREE.CanvasTexture {
  const cw = 256, ch = 64;
  const [c, g] = canvas(cw * SIGN_COLS, ch * SIGN_ROWS);
  SIGNS.forEach(([title, sub, bg, fg], i) => {
    const x = (i % SIGN_COLS) * cw, y = Math.floor(i / SIGN_COLS) * ch;
    g.fillStyle = bg;
    g.fillRect(x, y, cw, ch);
    g.strokeStyle = fg;
    g.lineWidth = 3;
    g.strokeRect(x + 3, y + 3, cw - 6, ch - 6);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = 26;
    g.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
    while (g.measureText(title).width > cw - 20 && size > 12) g.font = `900 ${--size}px Impact, "Arial Black", sans-serif`;
    g.fillText(title, x + cw / 2, y + 25);
    g.font = '600 13px Arial, sans-serif';
    g.fillText(sub, x + cw / 2, y + 49);
  });
  // weathering: faint dirt streaks
  const rng = new Rng(5);
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(90,60,30,${rng.range(0.02, 0.08)})`;
    g.fillRect(rng.range(0, c.width), rng.range(0, c.height), rng.range(1, 3), rng.range(4, 20));
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** UV rect [u0,v0,u1,v1] for sign i. */
export function signUV(i: number): [number, number, number, number] {
  const col = i % SIGN_COLS, row = Math.floor(i / SIGN_COLS);
  const u0 = col / SIGN_COLS, u1 = (col + 1) / SIGN_COLS;
  const v1 = 1 - row / SIGN_ROWS, v0 = 1 - (row + 1) / SIGN_ROWS;
  return [u0, v0, u1, v1];
}

/** Chevron strip for the route ribbon. */
export function chevronTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 128);
  g.fillStyle = 'rgba(0,0,0,0)';
  g.clearRect(0, 0, 64, 128);
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.beginPath();
  g.moveTo(8, 90); g.lineTo(32, 50); g.lineTo(56, 90); g.lineTo(46, 90); g.lineTo(32, 68); g.lineTo(18, 90);
  g.closePath();
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
