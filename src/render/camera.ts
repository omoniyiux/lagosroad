import * as THREE from 'three';
import { damp } from '../core/math';

export type CameraMode = 'chase' | 'far' | 'hood';

/** Smoothed chase camera with mouse/touch orbit that springs back behind the vehicle. */
export class ChaseCamera {
  mode: CameraMode = 'chase';
  orbitYaw = 0;
  orbitPitch = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private idle = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private initialised = false;
  shake = 0;
  /** optional 2D occlusion test (x,z) -> blocked; used to pull the camera in front of buildings */
  occluded: ((x: number, z: number) => boolean) | null = null;

  constructor(public camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    dom.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return; // touch uses on-screen controls
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    window.addEventListener('pointerup', () => (this.dragging = false));
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.orbitYaw -= (e.clientX - this.lastX) * 0.006;
      this.orbitPitch = Math.max(-0.2, Math.min(0.9, this.orbitPitch + (e.clientY - this.lastY) * 0.004));
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.idle = 0;
    });
  }

  cycle() {
    this.mode = this.mode === 'chase' ? 'far' : this.mode === 'far' ? 'hood' : 'chase';
  }

  update(dt: number, x: number, z: number, heading: number, speed: number, vehicleLength: number, vehicleHeight: number, lookBack: boolean) {
    if (!this.dragging) {
      this.idle += dt;
      if (this.idle > 1.2) {
        this.orbitYaw *= 1 - damp(2.5, dt);
        this.orbitPitch *= 1 - damp(2.5, dt);
      }
    }
    const yaw = heading + this.orbitYaw + (lookBack ? Math.PI : 0);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let dist: number, height: number;
    if (this.mode === 'hood') {
      dist = -vehicleLength * 0.1;
      height = vehicleHeight * 0.85 + 0.3;
    } else {
      const k = this.mode === 'far' ? 1.7 : 1;
      dist = (vehicleLength * 1.25 + 3.6 + Math.min(3, Math.abs(speed) * 0.1)) * k;
      height = (vehicleHeight + 1.25) * k + this.orbitPitch * dist;
    }
    // pull in if a building sits between the vehicle and the camera
    if (this.occluded && this.mode !== 'hood') {
      for (let d = 2; d <= dist; d += 1) {
        if (this.occluded(x - fx * d, z - fz * d)) {
          const k = Math.max(3, d - 1.2) / dist;
          dist *= k;
          height = Math.max(vehicleHeight + 1.2, height * (0.6 + 0.4 * k));
          break;
        }
      }
    }
    const target = new THREE.Vector3(x - fx * dist, height, z - fz * dist);
    const lookAt = new THREE.Vector3(x + fx * (this.mode === 'hood' ? 20 : 6), this.mode === 'hood' ? vehicleHeight * 0.8 : vehicleHeight * 0.75, z + fz * (this.mode === 'hood' ? 20 : 5));
    if (!this.initialised) {
      this.pos.copy(target);
      this.look.copy(lookAt);
      this.initialised = true;
    }
    const k = this.mode === 'hood' ? 1 : damp(6, dt);
    this.pos.lerp(target, k);
    this.look.lerp(lookAt, this.mode === 'hood' ? 1 : damp(10, dt));
    this.camera.position.copy(this.pos);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 1.5);
    }
    this.camera.lookAt(this.look);
    const fov = 58 + Math.min(14, Math.abs(speed) * 0.4);
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * damp(3, dt);
      this.camera.updateProjectionMatrix();
    }
  }

  reset() {
    this.initialised = false;
  }
}
