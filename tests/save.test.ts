import { describe, expect, it } from 'vitest';
import { loadSave, writeSave, clearSave, SAVE_KEY, type KeyValueStore } from '../src/core/save';

class MemStore implements KeyValueStore {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
const sample = {
  vehicleId: 'car', wallet: 7450, stats: { rides: 1, deliveries: 1, failed: 0, earned: 2450, fuelSpent: 0, penalties: 0, distanceKm: 3.2 },
  fuel: 40, clockMinutes: 600, weather: 'rain' as const, weatherRemaining: 20, x: 1, z: 2, heading: 0.5, goal: 'ketu', shift: 2,
};

describe('save system', () => {
  it('round-trips a save', () => {
    const s = new MemStore();
    expect(writeSave(sample, s)).toBe(true);
    const { data } = loadSave(s);
    expect(data?.wallet).toBe(7450);
    expect(data?.stats.rides).toBe(1);
    expect(data?.goal).toBe('ketu');
  });
  it('ignores corrupt JSON with an explanation instead of throwing', () => {
    const s = new MemStore();
    s.setItem(SAVE_KEY, '{not json');
    const r = loadSave(s);
    expect(r.data).toBeNull();
    expect(r.problem).toMatch(/damaged/);
  });
  it('rejects old versions and invalid fields', () => {
    const s = new MemStore();
    s.setItem(SAVE_KEY, JSON.stringify({ ...sample, v: 0 }));
    expect(loadSave(s).problem).toMatch(/older version/);
    s.setItem(SAVE_KEY, JSON.stringify({ ...sample, v: 1, wallet: 'lots' }));
    expect(loadSave(s).data).toBeNull();
  });
  it('handles missing storage and clear', () => {
    expect(loadSave(null).data).toBeNull();
    const s = new MemStore();
    writeSave(sample, s);
    clearSave(s);
    expect(loadSave(s).data).toBeNull();
  });
});
