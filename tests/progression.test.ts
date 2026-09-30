import { describe, expect, it } from 'vitest';
import { Progression, freshProgression, TIERS } from '../src/sim/progression';
import { TripQuality } from '../src/sim/tripQuality';
import { Rng } from '../src/core/rng';

const job = (over = {}) => ({ kind: 'ride' as const, stars: 5, km: 1.5, zoneId: 'garage', hour: 17, rain: false, ketu: false, crashed: false, earned: 1500, ...over });

describe('progression', () => {
  it('rolls three distinct quests per day and keeps them within the day', () => {
    const p = new Progression(freshProgression(), new Rng(1));
    expect(p.ensureDay(1, true)).toBe(true);
    expect(p.s.quests.length).toBe(3);
    expect(new Set(p.s.quests.map((q) => q.kind)).size).toBe(3);
    const ids = p.s.quests.map((q) => q.id).join();
    expect(p.ensureDay(1, true)).toBe(false);
    expect(p.s.quests.map((q) => q.id).join()).toBe(ids);
  });
  it('never offers delivery quests to vehicles that cannot deliver', () => {
    for (let seed = 1; seed < 40; seed++) {
      const p = new Progression(freshProgression(), new Rng(seed));
      p.ensureDay(1, false);
      expect(p.s.quests.some((q) => q.needsDelivery)).toBe(false);
    }
  });
  it('streak grows with jobs, resets on failure, and gives a capped bonus', () => {
    const p = new Progression(freshProgression(), new Rng(2));
    for (let i = 0; i < 10; i++) p.jobCompleted(job());
    expect(p.s.streak).toBe(10);
    expect(p.streakBonus()).toBeCloseTo(0.25);
    p.jobFailed();
    expect(p.s.streak).toBe(0);
    expect(p.s.bestStreak).toBe(10);
  });
  it('awards XP and promotes through tiers', () => {
    const p = new Progression(freshProgression(), new Rng(3));
    let promoted = null;
    for (let i = 0; i < 40 && !promoted; i++) promoted = p.jobCompleted(job()).tierUp;
    expect(promoted?.id).toBe(TIERS[1].id);
    expect(p.fareMultiplier()).toBeGreaterThan(1);
  });
  it('completes quests and pays their rewards once', () => {
    const p = new Progression(freshProgression(), new Rng(4));
    p.s.quests = [{ id: 'rides3', kind: 'rides', target: 3, text: '', reward: 1500, progress: 0, done: false }];
    let cash = 0;
    for (let i = 0; i < 5; i++) cash += p.jobCompleted(job()).questCash;
    expect(cash).toBe(1500);
    expect(p.s.quests[0].done).toBe(true);
  });
  it('average rating tracks recent stars', () => {
    const p = new Progression(freshProgression(), new Rng(5));
    p.jobCompleted(job({ stars: 5 }));
    p.jobCompleted(job({ stars: 3 }));
    expect(p.rating()).toBeCloseTo(4);
  });
});

describe('trip quality', () => {
  const pick = <T,>(a: readonly T[]) => a[0];
  it('a clean, quick trip earns 5 stars with a compliment', () => {
    const q = new TripQuality();
    q.start('J1');
    const v = q.finish('J1', 1.0, pick);
    expect(v.stars).toBe(5);
    expect(v.compliment).toBeTruthy();
  });
  it('crashes and potholes cost stars and produce a complaint', () => {
    const q = new TripQuality();
    q.start('J1');
    q.event(['J1'], 'crash');
    q.event(['J1'], 'crash');
    q.event(['J1'], 'pothole');
    const v = q.finish('J1', 1.3, pick);
    expect(v.stars).toBeLessThanOrEqual(3);
    expect(v.complaint).toBe('Rough driving');
  });
  it('events only affect trips that were started', () => {
    const q = new TripQuality();
    expect(q.event(['nope'], 'crash')).toBe(false);
  });
});
