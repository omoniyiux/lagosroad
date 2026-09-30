import { clamp, wrapAngle } from '../core/math';
import type { Route, RouteProgress } from './navigation';
import type { DriveInput, VehicleBody } from './vehiclePhysics';

/** Pure-pursuit driver that follows a route and stops at its end. Used by automated tests and demo mode. */
export function autopilotInput(body: VehicleBody, route: Route, prog: RouteProgress, cruise = 11, keepRight = 1.7, overtaking = false): DriveInput {
  const v = body.speed;
  const look = prog.along + 5 + Math.abs(v) * 0.7;
  let i = prog.seg;
  while (i < route.points.length - 2 && route.cum[i + 1] < look) i++;
  const seg = route.cum[i + 1] - route.cum[i] || 1e-6;
  const t = clamp((look - route.cum[i]) / seg, 0, 1);
  const [ax, az] = route.points[i], [bx, bz] = route.points[i + 1];
  const dx = (bx - ax) / seg, dz = (bz - az) / seg;
  // keep to the right-hand lane (right of travel direction = (-dz, dx)), easing to the kerb at the end
  const off = overtaking ? -2.2 : keepRight * Math.min(1, prog.remaining / 15);
  const tx = ax + (bx - ax) * t - dz * off;
  const tz = az + (bz - az) * t + dx * off;
  const desired = Math.atan2(tx - body.x, tz - body.z);
  const diff = wrapAngle(desired - body.heading);
  const steer = clamp(-diff * 2.4, -1, 1);
  let vt = cruise * (1 - Math.min(0.65, Math.abs(diff) * 0.9));
  vt = Math.min(vt, Math.sqrt(2 * 2.2 * Math.max(0, prog.remaining - 3)));
  if (prog.remaining < 4) vt = 0;
  let throttle = 0, brake = 0;
  if (vt - v > 0.3) throttle = clamp((vt - v) / 3, 0.25, 1);
  else if (v - vt > 0.8 && v > 0.6) brake = clamp((v - vt) / 4, 0.2, 1);
  return { throttle, brake, steer, handbrake: false };
}
