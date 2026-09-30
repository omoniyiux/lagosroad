import { describe, expect, it } from 'vitest';
import { VehicleBody, type DriveInput } from '../src/sim/vehiclePhysics';
import { vehicleById } from '../src/core/config';

const dry = { kind: 'asphalt' as const, weatherGrip: 1 };
const run = (b: VehicleBody, input: Partial<DriveInput>, secs: number, surf = dry) => {
  const inp: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, ...input };
  for (let t = 0; t < secs; t += 1 / 60) b.step(1 / 60, inp, surf);
};

describe('vehicle physics', () => {
  it('car accelerates to a sane top speed', () => {
    const b = new VehicleBody(vehicleById('car'));
    run(b, { throttle: 1 }, 6);
    expect(b.speed).toBeGreaterThan(12); // > 43 km/h after 6 s
    run(b, { throttle: 1 }, 40);
    expect(b.speed).toBeLessThanOrEqual(vehicleById('car').maxSpeed + 0.5);
  });

  it('danfo is slower off the line than a car', () => {
    const car = new VehicleBody(vehicleById('car'));
    const danfo = new VehicleBody(vehicleById('danfo'));
    run(car, { throttle: 1 }, 5);
    run(danfo, { throttle: 1 }, 5);
    expect(danfo.speed).toBeLessThan(car.speed);
  });

  it('brakes to a stop and does not roll backwards', () => {
    const b = new VehicleBody(vehicleById('car'));
    run(b, { throttle: 1 }, 5);
    run(b, { brake: 1 }, 0.1);
    run(b, { brake: 0.0 }, 0);
    const stopTime = (() => { let t = 0; while (b.speed > 0.05 && t < 10) { run(b, { brake: 1 }, 1 / 60); t += 1 / 60; } return t; })();
    expect(stopTime).toBeLessThan(4);
    run(b, {}, 2);
    expect(Math.abs(b.speed)).toBeLessThan(0.05);
  });

  it('reverses when holding brake at standstill', () => {
    const b = new VehicleBody(vehicleById('car'));
    run(b, { brake: 1 }, 2);
    expect(b.speed).toBeLessThan(-1);
  });

  it('steer right turns right (heading decreases, moves east when facing north)', () => {
    const b = new VehicleBody(vehicleById('car'));
    b.place(0, 0, Math.PI); // facing north (-z)
    run(b, { throttle: 0.6 }, 1.5);
    run(b, { throttle: 0.6, steer: 1 }, 1.5);
    expect(b.x).toBeGreaterThan(1);
  });

  it('rain reduces cornering grip (wider line / slide)', () => {
    const lateral = (grip: number) => {
      const b = new VehicleBody(vehicleById('car'));
      run(b, { throttle: 1 }, 5);
      let maxSlip = 0;
      for (let t = 0; t < 1.5; t += 1 / 60) {
        b.step(1 / 60, { throttle: 0.5, brake: 0, steer: 1, handbrake: false }, { kind: 'asphalt', weatherGrip: grip });
        maxSlip = Math.max(maxSlip, Math.abs(b.lateralSpeed));
      }
      return maxSlip;
    };
    expect(lateral(0.72)).toBeGreaterThan(lateral(1));
  });

  it('bad roads slow a car more than an okada', () => {
    const car = new VehicleBody(vehicleById('car'));
    const okada = new VehicleBody(vehicleById('okada'));
    expect(car.speedCap('dirt') / car.cfg.maxSpeed).toBeLessThan(okada.speedCap('dirt') / okada.cfg.maxSpeed);
  });

  it('burns fuel with distance', () => {
    const b = new VehicleBody(vehicleById('danfo'));
    const f0 = b.fuel;
    run(b, { throttle: 1 }, 30);
    expect(b.fuel).toBeLessThan(f0);
    const used = f0 - b.fuel;
    const km = b.odometer / 1000;
    expect(used / km).toBeGreaterThan(0.05);
    expect(used / km).toBeLessThan(0.3);
  });

  it('collide removes velocity into a wall', () => {
    const b = new VehicleBody(vehicleById('car'));
    b.vx = 10; b.vz = 0;
    const impact = b.collide(-1, 0);
    expect(impact).toBeCloseTo(10, 3);
    expect(b.vx).toBeLessThanOrEqual(0);
  });
});
