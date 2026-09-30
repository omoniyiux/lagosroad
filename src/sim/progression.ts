import data from '../data/progression.json';
import type { Rng } from '../core/rng';
import { roundMoney } from './economy';

export interface Tier {
  id: string; name: string; xp: number; badge: string; offerRate: number; fareBonus: number; perk: string;
}
export interface QuestTemplate {
  id: string; kind: string; target: number; text: string; reward: number; zone?: string; needsDelivery?: boolean;
}
export interface QuestState extends QuestTemplate {
  progress: number;
  done: boolean;
}
export interface ProgressionState {
  xp: number;
  streak: number;
  bestStreak: number;
  ratings: number[];
  day: number;
  quests: QuestState[];
  dayEarned: number;
  cleanJobs: number;
}

export interface JobResult {
  kind: 'ride' | 'delivery';
  stars: number;
  km: number;
  zoneId: string | null;
  hour: number;
  rain: boolean;
  ketu: boolean;
  crashed: boolean;
  earned: number;
}

export interface JobReward {
  xp: number;
  tierUp: Tier | null;
  questsDone: QuestState[];
  questCash: number;
  streak: number;
}

export const TIERS = data.tiers as Tier[];
export const QUESTS = data.quests as QuestTemplate[];
export const TIPS = data.tips as unknown as Record<string, [number, number, number]>;

export function freshProgression(): ProgressionState {
  return { xp: 0, streak: 0, bestStreak: 0, ratings: [], day: 0, quests: [], dayEarned: 0, cleanJobs: 0 };
}

/** XP, tiers, streaks, ratings and daily quests. Pure logic; the game feeds it job results. */
export class Progression {
  constructor(public s: ProgressionState, private rng: Rng) {}

  tier(): Tier {
    let t = TIERS[0];
    for (const x of TIERS) if (this.s.xp >= x.xp) t = x;
    return t;
  }
  nextTier(): Tier | null {
    return TIERS.find((t) => t.xp > this.s.xp) ?? null;
  }
  /** 0..1 progress from current tier to the next. */
  tierProgress(): number {
    const cur = this.tier(), next = this.nextTier();
    if (!next) return 1;
    return (this.s.xp - cur.xp) / (next.xp - cur.xp);
  }
  rating(): number {
    const r = this.s.ratings;
    return r.length ? r.reduce((a, b) => a + b, 0) / r.length : 5;
  }
  streakBonus(): number {
    return Math.min(data.streak.maxBonus, Math.max(0, this.s.streak) * data.streak.bonusPerStep);
  }
  fareMultiplier(): number {
    return 1 + this.tier().fareBonus;
  }
  offerRate(): number {
    return this.tier().offerRate;
  }

  /** Roll three quests for a new game day (keeps unfinished progress if the day hasn't changed). */
  ensureDay(day: number, canDeliver: boolean) {
    if (this.s.day === day && this.s.quests.length) return false;
    this.s.day = day;
    this.s.dayEarned = 0;
    const pool = QUESTS.filter((q) => canDeliver || !q.needsDelivery);
    const picked: QuestState[] = [];
    const kinds = new Set<string>();
    for (let guard = 0; picked.length < 3 && guard < 50; guard++) {
      const q = this.rng.pick(pool);
      if (kinds.has(q.kind)) continue;
      kinds.add(q.kind);
      picked.push({ ...q, progress: 0, done: false });
    }
    this.s.quests = picked;
    return true;
  }

  tip(stars: number, fare: number): number {
    const t = TIPS[String(stars)];
    if (!t || !this.rng.chance(t[0])) return 0;
    return roundMoney(fare * this.rng.range(t[1], t[2]));
  }

  jobFailed() {
    this.s.streak = 0;
  }

  jobCompleted(r: JobResult): JobReward {
    const before = this.tier();
    this.s.streak++;
    this.s.bestStreak = Math.max(this.s.bestStreak, this.s.streak);
    this.s.ratings.push(r.stars);
    if (this.s.ratings.length > 50) this.s.ratings.shift();
    this.s.dayEarned += r.earned;
    this.s.cleanJobs = r.crashed ? 0 : this.s.cleanJobs + 1;
    const x = data.xp;
    let xp = Math.round(x.perJob + x.perStar * r.stars + x.perKm * r.km);

    const questsDone: QuestState[] = [];
    let questCash = 0;
    for (const q of this.s.quests) {
      if (q.done) continue;
      switch (q.kind) {
        case 'rides': if (r.kind === 'ride') q.progress++; break;
        case 'deliveries': if (r.kind === 'delivery') q.progress++; break;
        case 'zonePickup': if (r.kind === 'ride' && r.zoneId === q.zone) q.progress++; break;
        case 'fiveStars': if (r.stars === 5) q.progress++; break;
        case 'earn': q.progress = this.s.dayEarned; break;
        case 'rushHour': if (r.hour >= 16 && r.hour < 20) q.progress++; break;
        case 'rain': if (r.rain) q.progress++; break;
        case 'ketu': if (r.ketu) q.progress++; break;
        case 'streak': q.progress = Math.max(q.progress, this.s.streak); break;
        case 'noCrash': q.progress = this.s.cleanJobs; break;
      }
      if (q.progress >= q.target) {
        q.progress = q.target;
        q.done = true;
        questsDone.push(q);
        questCash += q.reward;
        xp += x.questBonus;
      }
    }
    this.s.xp += xp;
    const after = this.tier();
    return { xp, tierUp: after.id !== before.id ? after : null, questsDone, questCash, streak: this.s.streak };
  }
}
