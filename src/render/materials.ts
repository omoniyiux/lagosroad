import * as THREE from 'three';
import { Rng } from '../core/rng';

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function toTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  return t;
}

/** Weathered Lagos render/plaster: light grain, damp patches, rain streaks under the eaves, hairline cracks. */
export function plasterTexture(): THREE.CanvasTexture {
  const S = 512;
  const [c, g] = canvas(S);
  const r = new Rng(41);
  g.fillStyle = '#f2f0ea';
  g.fillRect(0, 0, S, S);
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) {
    const n = (r.next() - 0.5) * 22;
    img.data[i * 4] += n; img.data[i * 4 + 1] += n; img.data[i * 4 + 2] += n;
  }
  g.putImageData(img, 0, 0);
  // blotchy damp patches
  for (let i = 0; i < 26; i++) {
    const x = r.range(0, S), y = r.range(0, S), rad = r.range(20, 90);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(90,80,65,${r.range(0.05, 0.14)})`);
    gr.addColorStop(1, 'rgba(90,80,65,0)');
    g.fillStyle = gr;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // rain streaks from the top (texture v = up)
  for (let i = 0; i < 70; i++) {
    const x = r.range(0, S), len = r.range(40, 200), w = r.range(1, 5);
    const gr = g.createLinearGradient(x, 0, x, len);
    gr.addColorStop(0, `rgba(55,50,40,${r.range(0.08, 0.2)})`);
    gr.addColorStop(1, 'rgba(55,50,40,0)');
    g.fillStyle = gr;
    g.fillRect(x, 0, w, len);
  }
  // cracks
  g.strokeStyle = 'rgba(60,55,50,0.35)';
  g.lineWidth = 1;
  for (let i = 0; i < 9; i++) {
    let x = r.range(0, S), y = r.range(0, S);
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += r.range(-14, 14); y += r.range(4, 16); g.lineTo(x, y); }
    g.stroke();
  }
  return toTexture(c);
}

/** Asphalt with aggregate speckle, wheel-track polish, patches and cracks. */
export function asphaltTexture(): THREE.CanvasTexture {
  const S = 512;
  const [c, g] = canvas(S);
  const r = new Rng(7);
  g.fillStyle = '#8a8a8a';
  g.fillRect(0, 0, S, S);
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) {
    const speck = r.next() < 0.06 ? r.range(30, 70) : 0;
    const n = (r.next() - 0.5) * 40 + speck;
    img.data[i * 4] += n; img.data[i * 4 + 1] += n; img.data[i * 4 + 2] += n;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < 18; i++) {
    const x = r.range(0, S), y = r.range(0, S);
    g.fillStyle = `rgba(20,20,20,${r.range(0.1, 0.25)})`;
    g.beginPath();
    g.ellipse(x, y, r.range(15, 70), r.range(10, 40), r.range(0, 3), 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(25,25,25,0.22)';
  for (let i = 0; i < 6; i++) {
    let x = r.range(0, S), y = r.range(0, S);
    g.lineWidth = r.range(0.6, 1.2);
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 10; k++) { x += r.range(-9, 9); y += r.range(-9, 9); g.lineTo(x, y); }
    g.stroke();
  }
  return toTexture(c);
}

/** Red-earth / grass ground detail. */
export function groundTexture(): THREE.CanvasTexture {
  const S = 512;
  const [c, g] = canvas(S);
  const r = new Rng(19);
  g.fillStyle = '#a0a0a0';
  g.fillRect(0, 0, S, S);
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) {
    const n = (r.next() - 0.5) * 60;
    img.data[i * 4] += n; img.data[i * 4 + 1] += n; img.data[i * 4 + 2] += n;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < 400; i++) {
    g.strokeStyle = `rgba(${r.int(40, 90)},${r.int(90, 140)},${r.int(30, 60)},${r.range(0.15, 0.4)})`;
    g.lineWidth = 1;
    const x = r.range(0, S), y = r.range(0, S);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + r.range(-3, 3), y - r.range(3, 9));
    g.stroke();
  }
  return toTexture(c);
}

/**
 * MeshStandardMaterial whose map is projected from world space (box projection by dominant
 * normal axis), so merged static geometry needs no UVs. `scale` = metres per texture repeat.
 */
export function worldProjectedMaterial(params: THREE.MeshStandardMaterialParameters, map: THREE.Texture, scale: number, strength = 1): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial(params);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.wpMap = { value: map };
    shader.uniforms.wpScale = { value: 1 / scale };
    shader.uniforms.wpStrength = { value: strength };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWpPos;\nvarying vec3 vWpNormal;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWpPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWpNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D wpMap;\nuniform float wpScale;\nuniform float wpStrength;\nvarying vec3 vWpPos;\nvarying vec3 vWpNormal;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 an = abs(vWpNormal);
          vec2 wuv = an.y > 0.6 ? vWpPos.xz : (an.x > an.z ? vWpPos.zy : vWpPos.xy);
          vec3 tex = texture2D(wpMap, wuv * wpScale).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), tex * 1.15, wpStrength);
        }`,
      );
  };
  m.customProgramCacheKey = () => `wp-${scale}-${strength}`;
  return m;
}

/** Procedural sky environment for reflections (paint, glass, wet roads). */
export class SkyEnvironment {
  private pmrem: THREE.PMREMGenerator;
  private scene = new THREE.Scene();
  private mat: THREE.ShaderMaterial;
  target: THREE.WebGLRenderTarget | null = null;

  constructor(renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunColor: { value: new THREE.Color() } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sunDir; uniform vec3 sunColor; varying vec3 vDir;
        void main(){ float h = vDir.y; vec3 c = h > 0.0 ? mix(horizon, top, pow(h, 0.5)) : mix(horizon, ground, pow(-h, 0.4));
        c += sunColor * pow(max(dot(vDir, sunDir), 0.0), 64.0) * 4.0; gl_FragColor = vec4(c, 1.0); }`,
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), this.mat));
  }

  update(top: THREE.Color, horizon: THREE.Color, sunDir: THREE.Vector3, sunColor: THREE.Color, sunStrength: number): THREE.Texture {
    this.mat.uniforms.top.value.copy(top);
    this.mat.uniforms.horizon.value.copy(horizon);
    this.mat.uniforms.ground.value.copy(horizon).multiplyScalar(0.35).lerp(new THREE.Color(0.25, 0.18, 0.12), 0.5);
    this.mat.uniforms.sunDir.value.copy(sunDir);
    this.mat.uniforms.sunColor.value.copy(sunColor).multiplyScalar(sunStrength);
    this.target?.dispose();
    this.target = this.pmrem.fromScene(this.scene, 0.02);
    return this.target.texture;
  }
}
