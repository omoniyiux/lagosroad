import { HOODS, type Zone, type ZoneStats } from '../core/config';
import { sampleHourly } from '../core/clock';

export interface ZoneSample extends ZoneStats {
  zone: Zone | null;
  name: string;
}

const KEYS: (keyof ZoneStats)[] = ['density', 'traffic', 'pedestrians', 'passengerDemand', 'deliveryDemand', 'restaurants', 'roadQuality'];

/** Neighbourhood stats at a point: strongest zone blended over the default by falloff. */
export function zoneAt(x: number, z: number): ZoneSample {
  let best: Zone | null = null;
  let bestW = 0;
  for (const zn of HOODS.zones) {
    const w = 1 - Math.hypot(x - zn.x, z - zn.z) / zn.r;
    if (w > bestW) { bestW = w; best = zn; }
  }
  const d = HOODS.default;
  const out = { zone: best, name: best && bestW > 0.15 ? best.name : d.name } as ZoneSample;
  const t = Math.min(1, bestW * 2.2); // full strength over the inner ~55% of the radius
  for (const k of KEYS) out[k] = best ? d[k] + (best[k] - d[k]) * t : d[k];
  return out;
}

/** Time-of-day multipliers, with a bump for a zone's own peak hours. */
export function timeMultiplier(kind: 'passenger' | 'delivery' | 'traffic' | 'pedestrians', hour: number, zone?: Zone | null): number {
  let m = sampleHourly(HOODS.timeOfDay[kind], hour);
  if (zone?.peakHours && kind !== 'pedestrians') {
    const [a0, a1, b0, b1] = zone.peakHours;
    if ((hour >= a0 && hour < a1) || (hour >= b0 && hour < b1)) m *= 1.2;
  }
  return m;
}

/** Relative passenger demand at a point right now (≈0..2). Drives offer placement and the heat overlay. */
export function passengerDemandAt(x: number, z: number, hour: number, weatherDemand: number): number {
  const s = zoneAt(x, z);
  return s.passengerDemand * timeMultiplier('passenger', hour, s.zone) * weatherDemand;
}

export function deliveryDemandAt(x: number, z: number, hour: number, weatherDemand: number): number {
  const s = zoneAt(x, z);
  return s.deliveryDemand * timeMultiplier('delivery', hour, s.zone) * weatherDemand;
}
