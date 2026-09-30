import { describe, expect, it } from 'vitest';
import { passengerFare, deliveryPayout, latePenalty, surgeMultiplier, Wallet, roundMoney } from '../src/sim/economy';
import { PRICING } from '../src/core/config';

describe('economy', () => {
  const ride = PRICING.fareProfiles.ride;
  it('fares grow with distance and respect the minimum', () => {
    expect(passengerFare(ride, 0.1, 1, 1)).toBe(ride.minimum);
    expect(passengerFare(ride, 5, 10, 1)).toBeGreaterThan(passengerFare(ride, 2, 10, 1));
  });
  it('fares round to the configured step', () => {
    expect(passengerFare(ride, 3.33, 7.7, 1.15) % PRICING.roundTo).toBe(0);
    expect(roundMoney(1274)).toBe(1250);
  });
  it('surge applies and is capped', () => {
    expect(passengerFare(ride, 4, 8, 1.5)).toBeGreaterThan(passengerFare(ride, 4, 8, 1));
    expect(surgeMultiplier(10, 1, true)).toBe(PRICING.surge.max);
    expect(surgeMultiplier(0.5, 0, false)).toBe(1);
    expect(surgeMultiplier(1, 1, false)).toBeGreaterThan(1);
  });
  it('delivery payout and lateness', () => {
    expect(deliveryPayout(2, 1)).toBeGreaterThan(deliveryPayout(1, 1));
    expect(latePenalty(PRICING.delivery.lateGraceSec)).toBe(0);
    expect(latePenalty(120)).toBeGreaterThan(0);
  });
  it('wallet tracks earnings and limits fuel to what you can afford', () => {
    const w = new Wallet(2000);
    w.earn(1500, 'ride');
    expect(w.balance).toBe(3500);
    expect(w.stats.rides).toBe(1);
    const l = w.buyFuel(100);
    expect(l).toBeCloseTo(3500 / PRICING.fuelPricePerLitre, 3);
    expect(w.balance).toBeGreaterThanOrEqual(-1);
  });
});
