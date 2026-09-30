import type { Stats } from '../sim/economy';
import type { WeatherKind } from './config';
import type { ProgressionState } from '../sim/progression';

export const SAVE_KEY = 'lagos-mobility-save';
export const SAVE_VERSION = 1;

export interface SaveData {
  v: number;
  savedAt: string;
  vehicleId: string;
  wallet: number;
  stats: Stats;
  fuel: number;
  clockMinutes: number;
  weather: WeatherKind;
  weatherRemaining: number;
  x: number;
  z: number;
  heading: number;
  goal: string | null;
  shift: number;
  /** added after v1 shipped; optional so older v1 saves still load */
  progression?: ProgressionState;
  muted?: boolean;
}

export interface KeyValueStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function store(): KeyValueStore | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Returns a valid save, or null (missing, corrupt or old saves never throw). */
export function loadSave(s: KeyValueStore | null = store()): { data: SaveData | null; problem?: string } {
  if (!s) return { data: null };
  let raw: string | null;
  try {
    raw = s.getItem(SAVE_KEY);
  } catch {
    return { data: null, problem: 'Browser storage is blocked, progress will not be saved.' };
  }
  if (!raw) return { data: null };
  try {
    const d = JSON.parse(raw) as SaveData;
    if (d.v !== SAVE_VERSION) return { data: null, problem: 'Your save is from an older version and could not be loaded.' };
    const nums = [d.wallet, d.fuel, d.clockMinutes, d.x, d.z, d.heading];
    if (typeof d.vehicleId !== 'string' || nums.some((n) => typeof n !== 'number' || !Number.isFinite(n)) || !d.stats) {
      return { data: null, problem: 'Your save file was damaged and has been ignored.' };
    }
    return { data: d };
  } catch {
    return { data: null, problem: 'Your save file was damaged and has been ignored.' };
  }
}

export function writeSave(d: Omit<SaveData, 'v' | 'savedAt'>, s: KeyValueStore | null = store()): boolean {
  if (!s) return false;
  try {
    s.setItem(SAVE_KEY, JSON.stringify({ ...d, v: SAVE_VERSION, savedAt: new Date().toISOString() }));
    return true;
  } catch {
    return false;
  }
}

export function clearSave(s: KeyValueStore | null = store()) {
  try {
    s?.removeItem(SAVE_KEY);
  } catch {
    /* ignore */
  }
}
