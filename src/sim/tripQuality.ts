/** Per-job driving quality: potholes, crashes and harsh braking cost the passenger's stars. */
export interface TripScore {
  score: number;
  crashes: number;
  potholes: number;
  brakes: number;
}

export interface TripVerdict {
  stars: number;
  compliment: string | null;
  complaint: string | null;
}

const COMPLIMENTS_SMOOTH = ['Smooth ride', 'Safe driver', 'Calm in traffic'];

export class TripQuality {
  private trips = new Map<string, TripScore>();

  start(id: string) {
    if (!this.trips.has(id)) this.trips.set(id, { score: 5, crashes: 0, potholes: 0, brakes: 0 });
  }
  has(id: string) {
    return this.trips.has(id);
  }
  get(id: string) {
    return this.trips.get(id);
  }
  /** Apply an event to every trip currently carrying someone/something. Returns true if any trip was affected. */
  event(ids: string[], kind: 'crash' | 'pothole' | 'brake', severity = 1): boolean {
    let any = false;
    for (const id of ids) {
      const t = this.trips.get(id);
      if (!t) continue;
      any = true;
      if (kind === 'crash') { t.crashes++; t.score -= 0.8 * severity; }
      else if (kind === 'pothole') { t.potholes++; t.score -= Math.min(0.3 * severity, Math.max(0, 1.6 - (5 - t.score))); }
      else { t.brakes++; t.score -= 0.12 * severity; }
    }
    return any;
  }

  /** Close a trip. `timeRatio` = actual / estimated trip time (1 = on estimate). */
  finish(id: string, timeRatio: number, pick: <T>(a: readonly T[]) => T): TripVerdict {
    const t = this.trips.get(id) ?? { score: 5, crashes: 0, potholes: 0, brakes: 0 };
    this.trips.delete(id);
    let score = t.score;
    if (timeRatio > 2) score -= 1;
    else if (timeRatio > 1.5) score -= 0.5;
    else if (timeRatio < 1.05) score += 0.3;
    const stars = Math.max(1, Math.min(5, Math.round(score)));
    let compliment: string | null = null;
    let complaint: string | null = null;
    if (stars === 5) compliment = timeRatio < 1.05 ? 'Knows the roads' : t.potholes + t.crashes + t.brakes === 0 ? pick(COMPLIMENTS_SMOOTH) : 'Friendly driver';
    if (stars <= 3) complaint = t.crashes ? 'Rough driving' : t.potholes > 1 ? 'Too many potholes' : timeRatio > 1.5 ? 'Took too long' : 'Bumpy ride';
    return { stars, compliment, complaint };
  }

  drop(id: string) {
    this.trips.delete(id);
  }
}
