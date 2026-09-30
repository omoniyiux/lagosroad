import * as THREE from 'three';
import type { BuiltWorld } from './worldBuilder';
import { SkyEnvironment } from './materials';

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;
const SKY_FRAG = `
uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunSize;
uniform float cloud; uniform float time; uniform vec3 cloudColor;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.1, 1.0);
  vec3 col = mix(horizon, top, pow(max(h, 0.0), 0.55));
  float s = max(dot(d, sunDir), 0.0);
  col += sunColor * (pow(s, 900.0 / sunSize) * 1.4 + pow(s, 12.0) * 0.18);
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.12) * 1.3 + vec2(time * 0.004, time * 0.0015);
    float n = fbm(uv);
    float cover = mix(0.62, 0.32, cloud);
    float c = smoothstep(cover, cover + 0.22, n) * smoothstep(0.0, 0.18, d.y);
    vec3 lit = cloudColor * (0.85 + 0.35 * pow(s, 4.0));
    col = mix(col, lit, c * 0.92);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

interface SkyKey { h: number; top: string; horizon: string; sun: string; sunI: number; amb: number; hemiSky: string; hemiGround: string }
// Lagos sky palette through the day (hazy, warm; humid blue-grey midday)
const KEYS: SkyKey[] = [
  { h: 0, top: '#070c18', horizon: '#2a2630', sun: '#8aa0c8', sunI: 0.25, amb: 0.42, hemiSky: '#3a4a74', hemiGround: '#3a2a1c' },
  { h: 5.2, top: '#0b1224', horizon: '#34303c', sun: '#8aa0c8', sunI: 0.25, amb: 0.42, hemiSky: '#3a4a74', hemiGround: '#3a2a1c' },
  { h: 6.2, top: '#34507a', horizon: '#e79a5c', sun: '#ffb36b', sunI: 0.9, amb: 0.45, hemiSky: '#8fa6c8', hemiGround: '#5a4030' },
  { h: 8, top: '#5d8cc0', horizon: '#d8d2c0', sun: '#ffe7c2', sunI: 2.2, amb: 0.7, hemiSky: '#bcd2ea', hemiGround: '#6b5238' },
  { h: 12.5, top: '#5a8fc6', horizon: '#d9dccf', sun: '#fff5e0', sunI: 2.8, amb: 0.8, hemiSky: '#c6dcf0', hemiGround: '#7a5e40' },
  { h: 16.5, top: '#5b88b8', horizon: '#e2d3b0', sun: '#ffe2b0', sunI: 2.3, amb: 0.7, hemiSky: '#bcd0e4', hemiGround: '#6b5238' },
  { h: 18.3, top: '#3a4f78', horizon: '#f08a4b', sun: '#ff9a55', sunI: 1.0, amb: 0.45, hemiSky: '#8a90b8', hemiGround: '#4a3325' },
  { h: 19.3, top: '#0f1830', horizon: '#3e3040', sun: '#8aa0c8', sunI: 0.25, amb: 0.45, hemiSky: '#3a4a74', hemiGround: '#3a2a1c' },
  { h: 24, top: '#070c18', horizon: '#2a2630', sun: '#8aa0c8', sunI: 0.25, amb: 0.42, hemiSky: '#3a4a74', hemiGround: '#3a2a1c' },
];

const tmpA = new THREE.Color(), tmpB = new THREE.Color();
function lerpKey(hour: number, pick: (k: SkyKey) => string, out: THREE.Color) {
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= hour) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = (hour - a.h) / (b.h - a.h || 1);
  return out.copy(tmpA.set(pick(a))).lerp(tmpB.set(pick(b)), Math.max(0, Math.min(1, t)));
}
function lerpNum(hour: number, pick: (k: SkyKey) => number) {
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= hour) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = Math.max(0, Math.min(1, (hour - a.h) / (b.h - a.h || 1)));
  return pick(a) + (pick(b) - pick(a)) * t;
}

/** Sky dome, sun/ambient lights, fog, rain particles, night lighting toggles. */
export class Environment {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fog: THREE.FogExp2;
  private sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private rain: THREE.LineSegments;
  private rainPos: Float32Array;
  private night = false;
  isNight = false;
  private skyEnv: SkyEnvironment | null;
  private envKey = '';
  private time = 0;

  constructor(private scene: THREE.Scene, private world: BuiltWorld, private shadows: boolean, renderer?: THREE.WebGLRenderer) {
    this.skyEnv = renderer ? new SkyEnvironment(renderer) : null;
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() }, sunSize: { value: 1 }, cloud: { value: 0 }, time: { value: 0 }, cloudColor: { value: new THREE.Color(1, 1, 1) } },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 24, 12), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.sun.castShadow = shadows;
    if (shadows) {
      this.sun.shadow.mapSize.set(2048, 2048);
      const s = this.sun.shadow.camera;
      s.left = -70; s.right = 70; s.top = 70; s.bottom = -70; s.near = 10; s.far = 400;
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.04;
    }
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.7);
    scene.add(this.hemi);
    this.fog = new THREE.FogExp2(0xd8d2c0, 0.0022);
    scene.fog = this.fog;

    const N = 2600;
    this.rainPos = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) this.resetDrop(i, 0, 0, 0, true);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xaab4c0, transparent: true, opacity: 0.45 }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    scene.add(this.rain);
  }

  private resetDrop(i: number, cx: number, cy: number, cz: number, anyHeight: boolean) {
    const x = cx + (Math.random() - 0.5) * 70, z = cz + (Math.random() - 0.5) * 70;
    const y = anyHeight ? cy + Math.random() * 30 - 5 : cy + 25;
    const p = this.rainPos;
    p[i * 6] = x; p[i * 6 + 1] = y; p[i * 6 + 2] = z;
    p[i * 6 + 3] = x + 0.08; p[i * 6 + 4] = y - 0.7; p[i * 6 + 5] = z + 0.04;
  }

  update(dt: number, hour: number, cloud: number, rain: number, fogFactor: number, focus: THREE.Vector3, camera: THREE.Camera) {
    const top = lerpKey(hour, (k) => k.top, new THREE.Color());
    const horizon = lerpKey(hour, (k) => k.horizon, new THREE.Color());
    const sunCol = lerpKey(hour, (k) => k.sun, new THREE.Color());
    const grey = new THREE.Color(0x8a8f96).multiplyScalar(0.3 + 0.7 * Math.min(1, lerpNum(hour, (k) => k.amb) / 0.8));
    top.lerp(grey, cloud * 0.75);
    horizon.lerp(grey.clone().multiplyScalar(1.15), cloud * 0.7);

    // sun path: rises east (+x), sets west, high in the tropics
    const t = (hour - 6.3) / 12.2;
    const elev = Math.sin(Math.max(0, Math.min(1, t)) * Math.PI);
    const az = Math.PI * t;
    const dir = new THREE.Vector3(Math.cos(az), Math.max(0.08, elev * 1.1), 0.25).normalize();
    const moon = hour < 6 || hour > 19;
    if (moon) dir.set(-0.3, 0.8, -0.2).normalize();
    this.skyMat.uniforms.top.value.copy(top);
    this.skyMat.uniforms.horizon.value.copy(horizon);
    this.skyMat.uniforms.sunDir.value.copy(dir);
    this.skyMat.uniforms.sunColor.value.copy(sunCol).multiplyScalar(moon ? 0.3 : 1 - cloud * 0.9);
    this.sky.position.copy(camera.position);
    this.time += dt;
    this.skyMat.uniforms.cloud.value = cloud;
    this.skyMat.uniforms.time.value = this.time;
    const cloudCol = new THREE.Color(1, 0.98, 0.95).lerp(grey, 0.35 + cloud * 0.4);
    if (moon) cloudCol.multiplyScalar(0.25);
    else cloudCol.lerp(sunCol, 0.25);
    this.skyMat.uniforms.cloudColor.value.copy(cloudCol);

    // reflections: rebuild the environment map when light changes noticeably
    const sunI0 = lerpNum(hour, (k) => k.sunI) * (1 - cloud * 0.55);
    const key = `${Math.round(hour * 4)}:${Math.round(cloud * 5)}`;
    if (this.skyEnv && key !== this.envKey) {
      this.envKey = key;
      this.scene.environment = this.skyEnv.update(top, horizon, dir, sunCol, moon ? 0 : sunI0 * 0.6);
    }
    this.scene.environmentIntensity = 0.25 + Math.min(1, sunI0 / 2.5) * 0.75;

    const sunI = lerpNum(hour, (k) => k.sunI) * (1 - cloud * 0.55);
    this.sun.intensity = sunI;
    this.sun.color.copy(sunCol);
    this.sun.position.copy(focus).addScaledVector(dir, 160);
    this.sun.target.position.copy(focus);
    this.sun.castShadow = this.shadows && sunI > 0.4;
    this.hemi.intensity = lerpNum(hour, (k) => k.amb) * (1 - cloud * 0.25) + 0.15;
    lerpKey(hour, (k) => k.hemiSky, this.hemi.color);
    lerpKey(hour, (k) => k.hemiGround, this.hemi.groundColor);

    this.fog.color.copy(horizon);
    this.fog.density = 0.0019 / Math.max(0.3, fogFactor);
    (this.scene.background as THREE.Color | null) ?? (this.scene.background = new THREE.Color());
    (this.scene.background as THREE.Color).copy(horizon);

    // wet roads look darker and shinier
    const road = this.world.materials.road;
    road.roughness = 0.93 - rain * 0.55;
    road.metalness = rain * 0.15;
    road.color.setScalar(1 - rain * 0.3);

    // night lighting
    const night = hour < 6.4 || hour > 18.6;
    this.isNight = night;
    if (night !== this.night) {
      this.night = night;
      for (const c of this.world.chunks) if (c.glow) c.glow.visible = night;
      for (const o of this.world.nightOnly) o.visible = night;
      this.world.materials.lamp.emissiveIntensity = night ? 2.2 : 0;
      this.world.materials.sign.emissive.setScalar(night ? 0.28 : 0);
    }

    // rain particles
    this.rain.visible = rain > 0.05;
    if (this.rain.visible) {
      (this.rain.material as THREE.LineBasicMaterial).opacity = 0.2 + rain * 0.35;
      const p = this.rainPos;
      const n = p.length / 6;
      const active = Math.floor(n * rain);
      const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      for (let i = 0; i < n; i++) {
        if (i >= active) { p[i * 6 + 1] = p[i * 6 + 4] = -100; continue; }
        const fall = 24 * dt;
        p[i * 6 + 1] -= fall;
        p[i * 6 + 4] -= fall;
        if (p[i * 6 + 1] < 0 || Math.abs(p[i * 6] - cx) > 40 || Math.abs(p[i * 6 + 2] - cz) > 40) this.resetDrop(i, cx, cy, cz, p[i * 6 + 1] < -50);
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
    }
  }
}
