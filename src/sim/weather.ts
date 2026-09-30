import { ENV, type WeatherEffect, type WeatherKind } from '../core/config';
import type { Rng } from '../core/rng';

/** Markov-chain weather with smooth blending of gameplay effects. */
export class WeatherSystem {
  kind: WeatherKind;
  prev: WeatherKind;
  /** game minutes left in current state */
  remaining: number;
  /** 0..1 blend from prev to kind */
  blend = 1;

  constructor(private rng: Rng, start: WeatherKind = 'sunny') {
    this.kind = this.prev = start;
    this.remaining = this.duration(start);
  }

  private duration(k: WeatherKind) {
    const s = ENV.weather.states[k];
    return this.rng.range(s.minMin, s.maxMin);
  }

  /** Advance by game minutes. Returns true when the state changed. */
  update(gameMinutes: number): boolean {
    this.blend = Math.min(1, this.blend + gameMinutes / 12);
    this.remaining -= gameMinutes;
    if (this.remaining > 0) return false;
    const next = ENV.weather.states[this.kind].next as Record<WeatherKind, number>;
    this.set(this.rng.weighted(next));
    return true;
  }

  set(k: WeatherKind, durationMin?: number) {
    this.prev = this.kind;
    this.kind = k;
    this.blend = this.prev === k ? 1 : 0;
    this.remaining = durationMin ?? this.duration(k);
  }

  get effect(): WeatherEffect {
    const a = ENV.weather.effects[this.prev], b = ENV.weather.effects[this.kind];
    const t = this.blend;
    return {
      grip: a.grip + (b.grip - a.grip) * t,
      trafficSpeed: a.trafficSpeed + (b.trafficSpeed - a.trafficSpeed) * t,
      demand: a.demand + (b.demand - a.demand) * t,
      fog: a.fog + (b.fog - a.fog) * t,
    };
  }

  /** 0..1 rain intensity for visuals and wet-road look. */
  get rain(): number {
    const r = (k: WeatherKind) => (k === 'rain' ? 1 : 0);
    return r(this.prev) + (r(this.kind) - r(this.prev)) * this.blend;
  }

  get cloud(): number {
    const c = (k: WeatherKind) => (k === 'sunny' ? 0 : k === 'overcast' ? 0.7 : 1);
    return c(this.prev) + (c(this.kind) - c(this.prev)) * this.blend;
  }
}
