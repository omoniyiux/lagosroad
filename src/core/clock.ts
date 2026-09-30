/** Game clock. Time is stored as total game minutes since day 1 00:00. */
export class GameClock {
  totalMinutes: number;
  scale: number; // game minutes per real second
  paused = false;

  constructor(startHour: number, scale: number) {
    this.totalMinutes = startHour * 60;
    this.scale = scale;
  }
  tick(realDt: number): void {
    if (!this.paused) this.totalMinutes += realDt * this.scale;
  }
  /** Fractional hour of the day, 0..24. */
  get hour(): number {
    return (this.totalMinutes / 60) % 24;
  }
  get day(): number {
    return Math.floor(this.totalMinutes / 1440) + 1;
  }
  get label(): string {
    const m = Math.floor(this.totalMinutes % 1440);
    const h = Math.floor(m / 60);
    const mm = String(m % 60).padStart(2, '0');
    const h12 = ((h + 11) % 12) + 1;
    return `${h12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
  }
  /** 0 at night, 1 in full daylight (smooth around 6:00 and 18:30). */
  get daylight(): number {
    const h = this.hour;
    const up = smooth(5.6, 7.0, h);
    const down = 1 - smooth(18.0, 19.3, h);
    return Math.min(up, down);
  }
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Sample a 24-entry hourly curve with linear interpolation. */
export function sampleHourly(curve: readonly number[], hour: number): number {
  const h0 = Math.floor(hour) % 24;
  const h1 = (h0 + 1) % 24;
  const t = hour - Math.floor(hour);
  return curve[h0] * (1 - t) + curve[h1] * t;
}
