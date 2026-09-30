import { clamp } from '../core/math';
import type { VehicleConfig } from '../core/config';
import type { Surface } from '../world/types';

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1 (also reverse when stopped)
  steer: number; // -1 (left) .. 1 (right)
  handbrake: boolean;
}

export type GroundKind = Surface | 'offroad';

export interface SurfaceInfo {
  kind: GroundKind;
  /** multiplier from weather (1 dry) */
  weatherGrip: number;
}

const G = 9.81;
const SURFACE_GRIP: Record<GroundKind, number> = { asphalt: 1, rough: 0.92, dirt: 0.78, offroad: 0.7 };
/** how much top speed a surface removes for a vehicle with roughTolerance 0 */
const SURFACE_SLOW: Record<GroundKind, number> = { asphalt: 0, rough: 0.3, dirt: 0.5, offroad: 0.6 };

/**
 * Arcade-sim vehicle: velocity lives in world space, heading follows the
 * bicycle model, and tyre grip (limited by surface/weather) pulls the velocity
 * back in line with the heading. Exceeding grip produces understeer/slides.
 */
export class VehicleBody {
  x = 0;
  z = 0;
  heading = 0; // forward = (sin h, cos h)
  vx = 0;
  vz = 0;
  steerAngle = 0;
  yawRate = 0;
  fuel: number;
  odometer = 0;
  /** true while grip is saturated (for tyre-squeal / skid FX) */
  sliding = false;
  surface: GroundKind = 'asphalt';
  /** seconds spent stopped with the brake held (reverse engages after a short pause) */
  private brakeHold = 0;

  constructor(public cfg: VehicleConfig) {
    this.fuel = cfg.tankLitres;
  }

  get forwardX() { return Math.sin(this.heading); }
  get forwardZ() { return Math.cos(this.heading); }
  /** signed speed along heading (m/s) */
  get speed() { return this.vx * this.forwardX + this.vz * this.forwardZ; }
  get lateralSpeed() { return this.vx * -this.forwardZ + this.vz * this.forwardX; }

  /** Top speed on the current surface. */
  speedCap(surface: GroundKind): number {
    return this.cfg.maxSpeed * (1 - SURFACE_SLOW[surface] * (1 - this.cfg.roughTolerance));
  }

  step(dt: number, input: DriveInput, surf: SurfaceInfo): { litres: number; meters: number } {
    const c = this.cfg;
    this.surface = surf.kind;
    const fx = this.forwardX, fz = this.forwardZ;
    const rx = -fz, rz = fx;
    let vLong = this.vx * fx + this.vz * fz;
    let vLat = this.vx * rx + this.vz * rz;
    const hasFuel = this.fuel > 0;

    // --- longitudinal ---
    const cap = this.speedCap(surf.kind);
    let force = 0;
    const throttle = hasFuel ? clamp(input.throttle, 0, 1) : 0;
    if (throttle > 0) {
      // torque falls off towards top speed
      const t = clamp(vLong / cap, 0, 1);
      force += throttle * c.engineForce * (1 - t * t * t);
      if (vLong > cap) force -= (vLong - cap) * c.mass * 1.5;
    }
    let reversing = false;
    if (input.brake > 0 && Math.abs(vLong) < 0.6) this.brakeHold += dt;
    else if (input.brake === 0) this.brakeHold = 0;
    if (input.brake > 0) {
      if (vLong > 0.6) force -= input.brake * c.brakeForce;
      else if (hasFuel && this.brakeHold > 0.35) {
        reversing = true;
        if (vLong > -5) force -= input.brake * c.engineForce * 0.45;
      }
    }
    if (input.handbrake) force -= Math.sign(vLong) * c.brakeForce * 0.5;
    // drag + rolling resistance (rolling much worse off asphalt)
    const roll = surf.kind === 'asphalt' ? 0.015 : surf.kind === 'rough' ? 0.03 : 0.05;
    force -= Math.sign(vLong) * (0.42 * vLong * vLong + roll * c.mass * G);
    if (!reversing && throttle === 0 && Math.abs(vLong) < 0.3 && input.brake === 0) {
      vLong *= 0.8; // come to rest instead of creeping
    }
    const prevSign = Math.sign(vLong);
    vLong += (force / c.mass) * dt;
    // brakes/drag should stop the car, not reverse it
    if (!reversing && throttle === 0 && prevSign !== 0 && Math.sign(vLong) !== prevSign) vLong = 0;

    // --- steering: speed-sensitive, smoothed ---
    const speedAbs = Math.abs(vLong);
    const maxSteer = c.maxSteer / (1 + speedAbs / 11);
    const target = clamp(input.steer, -1, 1) * maxSteer;
    this.steerAngle += (target - this.steerAngle) * Math.min(1, dt * 8);

    // --- yaw from bicycle model ---
    const gripMu = c.grip * SURFACE_GRIP[surf.kind] * surf.weatherGrip;
    this.yawRate = -(vLong / c.wheelbase) * Math.tan(this.steerAngle);
    if (input.handbrake && speedAbs > 3) this.yawRate *= 1.35;
    this.heading += this.yawRate * dt;

    // --- lateral: rotate velocity basis, then grip removes sideways velocity ---
    const nfx = Math.sin(this.heading), nfz = Math.cos(this.heading);
    const nrx = -nfz, nrz = nfx;
    // world velocity before grip
    let wvx = fx * vLong + rx * vLat;
    let wvz = fz * vLong + rz * vLat;
    vLong = wvx * nfx + wvz * nfz;
    vLat = wvx * nrx + wvz * nrz;
    const aMax = gripMu * G * (input.handbrake ? 0.45 : 1);
    const need = Math.abs(vLat) / dt;
    const corr = Math.min(need, aMax) * dt;
    this.sliding = need > aMax * 1.05 && speedAbs > 4;
    vLat -= Math.sign(vLat) * corr;
    // sliding scrubs speed
    if (this.sliding) vLong -= Math.sign(vLong) * Math.min(Math.abs(vLong), 1.2 * dt);

    this.vx = nfx * vLong + nrx * vLat;
    this.vz = nfz * vLong + nrz * vLat;
    const meters = Math.hypot(this.vx, this.vz) * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.odometer += meters;

    // --- fuel ---
    let litres = (meters / 1000) * c.litresPerKm * (0.55 + 0.45 * throttle) + (c.idleLitresPerMin / 60) * dt;
    litres = Math.min(litres, this.fuel);
    this.fuel -= litres;
    return { litres, meters };
  }

  /** Remove velocity into a surface normal (nx,nz), with a little bounce. Returns impact speed. */
  collide(nx: number, nz: number, restitution = 0.15): number {
    const vn = this.vx * nx + this.vz * nz;
    if (vn >= 0) return 0;
    this.vx -= (1 + restitution) * vn * nx;
    this.vz -= (1 + restitution) * vn * nz;
    // scrape friction
    this.vx *= 0.92;
    this.vz *= 0.92;
    return -vn;
  }

  place(x: number, z: number, heading: number) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.vx = this.vz = 0;
    this.steerAngle = 0;
  }
}
