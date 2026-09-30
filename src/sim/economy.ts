import { PRICING, type FareProfile } from '../core/config';

export interface Stats {
  rides: number;
  deliveries: number;
  failed: number;
  earned: number;
  fuelSpent: number;
  penalties: number;
  distanceKm: number;
}

export function roundMoney(n: number): number {
  const r = PRICING.roundTo;
  return Math.max(0, Math.round(n / r) * r);
}

/** Passenger fare: (base + km + minutes) × surge, never below the profile minimum. */
export function passengerFare(p: FareProfile, km: number, minutes: number, surge: number): number {
  const raw = (p.base + p.perKm * km + p.perMin * minutes) * surge;
  return roundMoney(Math.max(p.minimum, raw));
}

export function deliveryPayout(km: number, surge: number): number {
  const d = PRICING.delivery;
  return roundMoney((d.base + d.perKm * km) * surge);
}

/** Money deducted for lateness (grace period first). */
export function latePenalty(lateSec: number): number {
  const d = PRICING.delivery;
  return roundMoney(Math.max(0, lateSec - d.lateGraceSec) * d.latePenaltyPerSec);
}

/** Surge from time-of-day demand, rain and night. */
export function surgeMultiplier(timeDemand: number, rain: number, night: boolean): number {
  const s = PRICING.surge;
  const m = 1 + Math.max(0, timeDemand - 1) * 0.5 + rain * s.rainBonus + (night ? s.nightBonus : 0);
  return Math.min(s.max, Math.round(m * 20) / 20);
}

export function fuelCost(litres: number): number {
  return litres * PRICING.fuelPricePerLitre;
}

export class Wallet {
  balance: number;
  stats: Stats = { rides: 0, deliveries: 0, failed: 0, earned: 0, fuelSpent: 0, penalties: 0, distanceKm: 0 };
  /** fuel consumed but not yet paid for is tracked through the tank; money moves only at the pump */
  constructor(balance = PRICING.startingWallet) {
    this.balance = balance;
  }
  earn(n: number, kind: 'ride' | 'delivery') {
    this.balance += n;
    this.stats.earned += n;
    if (kind === 'ride') this.stats.rides++;
    else this.stats.deliveries++;
  }
  /** Extra income (tips, bonuses, quest rewards) that doesn't count as a job. */
  bonus(n: number) {
    this.balance += n;
    this.stats.earned += n;
  }
  penalise(n: number) {
    this.balance -= n;
    this.stats.penalties += n;
  }
  /** Buy up to `litres`; limited by money. Returns litres bought. */
  buyFuel(litres: number): number {
    const price = PRICING.fuelPricePerLitre;
    const affordable = Math.max(0, this.balance) / price;
    const l = Math.min(litres, affordable);
    const cost = Math.round(l * price);
    this.balance -= cost;
    this.stats.fuelSpent += cost;
    return l;
  }
}
