import type { VehicleConfig } from '../core/config';
import { formatDistance, formatDuration, formatNaira } from '../core/math';
import { hash01 } from '../core/rng';
import { stageLabel, type Job } from '../sim/jobs';
import type { TurnInstruction } from '../sim/navigation';
import type { QuestState, Tier } from '../sim/progression';

export interface HudState {
  clock: string;
  weather: string;
  zone: string;
  wallet: number;
  shiftEarned: number;
  rides: number;
  deliveries: number;
  speedKmh: number;
  fuelFrac: number;
  fuelL: number;
  vehicle: VehicleConfig;
  objective: string;
  nav: TurnInstruction | null;
  navRemaining: number | null;
  navColor: string;
  offers: Job[];
  active: Job[];
  focusId: string | null;
  now: number;
  goal: string | null;
  goalDist: number | null;
  prompt: string | null;
  demandOn: boolean;
  surge: number;
  congestion: number;
  tier: Tier;
  tierProgress: number;
  nextTier: Tier | null;
  xp: number;
  rating: number;
  streak: number;
  streakBonus: number;
  quests: QuestState[];
  muted: boolean;
}

export interface HudHandlers {
  accept(id: string): void;
  decline(id: string): void;
  cancel(id: string): void;
  focus(id: string): void;
  toggleGoal(): void;
  toggleDemand(): void;
  pause(): void;
  prompt(): void;
  camera(): void;
  mute(): void;
  horn(down: boolean): void;
}

export interface PayoutInfo {
  headline: string;
  who: string;
  kind: 'ride' | 'delivery';
  total: number;
  lines: { label: string; amount: number }[];
  stars: number;
  compliment: string | null;
  complaint: string | null;
  quote: string;
  xp: number;
  tier: Tier;
  tierProgress: number;
  streak: number;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const TURN_ICON: Record<TurnInstruction['kind'], string> = { left: '↰', right: '↱', straight: '↑', uturn: '⤺', arrive: '◎' };
const AVATAR_COLORS = ['#f59e0b', '#10b981', '#6366f1', '#ef4444', '#0ea5e9', '#d946ef', '#84cc16', '#f97316'];

/** Stable fake profile for a job's passenger / restaurant (rating + trip count), like driver apps show. */
export function profileFor(job: Job): { rating: number; count: number; color: string; initials: string } {
  const h = hash01(Number(job.id.slice(1)) * 7919 + 13);
  const name = job.kind === 'ride' ? job.who : job.restaurant!.name;
  const initials = name.replace(/^(Mr|Mrs|Aunty|Baba|Mama|Iya|Alhaji)\s+/i, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return { rating: Math.round((4.3 + h * 0.7) * 100) / 100, count: Math.floor(8 + h * h * 900), color: AVATAR_COLORS[Math.floor(h * 97) % AVATAR_COLORS.length], initials };
}

function stars(n: number, cls = '') {
  let s = '';
  for (let i = 1; i <= 5; i++) s += `<span class="star ${i <= n ? 'on' : ''} ${cls}" style="animation-delay:${0.25 + i * 0.12}s">★</span>`;
  return s;
}

export class Hud {
  root: HTMLElement;
  private top: HTMLElement;
  private questBox: HTMLElement;
  private objective: HTMLElement;
  private navBox: HTMLElement;
  private offersBox: HTMLElement;
  private activeBox: HTMLElement;
  private gauges: HTMLElement;
  private promptBox: HTMLElement;
  private toasts: HTMLElement;
  private sheet: HTMLElement;
  private celebrate: HTMLElement;
  private confetti: HTMLCanvasElement;
  private offerIds = '';
  private activeSig = '';
  private questSig = '';
  // quests start collapsed on phones (portrait) to keep the road visible
  private questsOpen = !window.matchMedia('(max-width: 700px) and (orientation: portrait)').matches;
  minimapSlot: HTMLElement;
  private goalBtn: HTMLButtonElement;
  private demandBtn: HTMLButtonElement;
  private muteBtn: HTMLButtonElement;
  private sheetTimer = 0;

  constructor(parent: HTMLElement, private h: HudHandlers) {
    this.root = el('div', 'hud');
    this.top = el('div', 'hud-top panel');
    this.questBox = el('div', 'hud-quests panel');
    this.questBox.onclick = () => { this.questsOpen = !this.questsOpen; this.questSig = ''; };
    const topLeft = el('div', 'hud-topleft');
    topLeft.append(this.top, this.questBox);
    this.objective = el('div', 'hud-objective');
    this.navBox = el('div', 'hud-nav');
    const center = el('div', 'hud-center');
    center.append(this.objective, this.navBox);
    const right = el('div', 'hud-right');
    this.minimapSlot = el('div', 'minimap-slot');
    const tools = el('div', 'hud-tools');
    this.goalBtn = el('button', 'chip', 'Heading: off') as HTMLButtonElement;
    this.goalBtn.title = 'Toggle heading to Ketu (H)';
    this.goalBtn.onclick = () => h.toggleGoal();
    this.demandBtn = el('button', 'chip', 'Busy areas') as HTMLButtonElement;
    this.demandBtn.title = 'Show where passengers and orders are (M)';
    this.demandBtn.onclick = () => h.toggleDemand();
    const camBtn = el('button', 'chip icon', '🎥') as HTMLButtonElement;
    camBtn.title = 'Camera (C)';
    camBtn.onclick = () => h.camera();
    this.muteBtn = el('button', 'chip icon', '🔊') as HTMLButtonElement;
    this.muteBtn.title = 'Sound on/off';
    this.muteBtn.onclick = () => h.mute();
    const pauseBtn = el('button', 'chip icon', '⏸') as HTMLButtonElement;
    pauseBtn.title = 'Pause (Esc)';
    pauseBtn.onclick = () => h.pause();
    tools.append(this.goalBtn, this.demandBtn, camBtn, this.muteBtn, pauseBtn);
    right.append(this.minimapSlot, tools);
    this.offersBox = el('div', 'hud-offers');
    this.activeBox = el('div', 'hud-active');
    const left = el('div', 'hud-left');
    left.append(this.activeBox, this.offersBox);
    this.gauges = el('div', 'hud-gauges panel');
    this.promptBox = el('button', 'hud-prompt');
    this.promptBox.onclick = () => h.prompt();
    this.toasts = el('div', 'toasts');
    this.sheet = el('div', 'payout-sheet');
    this.sheet.onclick = () => this.sheet.classList.remove('show');
    this.celebrate = el('div', 'celebrate');
    this.celebrate.onclick = () => this.celebrate.classList.remove('show');
    this.confetti = el('canvas', 'confetti') as HTMLCanvasElement;
    const horn = el('button', 'horn-btn', '📣') as HTMLButtonElement;
    horn.title = 'Horn (G)';
    const hornOn = (e: Event) => { e.preventDefault(); h.horn(true); };
    const hornOff = (e: Event) => { e.preventDefault(); h.horn(false); };
    horn.addEventListener('pointerdown', hornOn);
    horn.addEventListener('pointerup', hornOff);
    horn.addEventListener('pointerleave', hornOff);
    this.root.append(topLeft, center, right, left, this.gauges, horn, this.promptBox, this.toasts, this.sheet, this.celebrate, this.confetti);
    parent.append(this.root);
  }

  update(s: HudState) {
    const bar = `<div class="xpbar"><div style="width:${Math.round(s.tierProgress * 100)}%;background:${s.tier.badge}"></div></div>`;
    this.top.innerHTML = `
      <div class="wallet-row"><div class="money">${formatNaira(s.wallet)}</div>
        ${s.streak >= 2 ? `<div class="streak" title="Streak bonus +${Math.round(s.streakBonus * 100)}%">🔥 ${s.streak}<small>+${Math.round(s.streakBonus * 100)}%</small></div>` : ''}</div>
      <div class="tier-row"><span class="badge" style="background:${s.tier.badge}"></span><b>${esc(s.tier.name)}</b>
        <span class="rating">★ ${s.rating.toFixed(2)}</span>
        <span class="xp">${s.nextTier ? `${s.nextTier.xp - s.xp} XP to ${esc(s.nextTier.name)}` : 'Max tier'}</span></div>
      ${bar}
      <div class="sub">Shift <b>${formatNaira(s.shiftEarned)}</b> · ${s.rides} rides · ${s.deliveries} food</div>
      <div class="sub">${esc(s.clock)} · ${esc(s.weather)} · <span class="zone">${esc(s.zone)}</span>${s.surge > 1.01 ? ` · <span class="surge">⚡ ×${s.surge.toFixed(2)}</span>` : ''}</div>`;

    const qsig = s.quests.map((q) => `${q.id}:${q.progress}:${q.done}`).join('|') + this.questsOpen;
    if (qsig !== this.questSig) {
      this.questSig = qsig;
      const done = s.quests.filter((q) => q.done).length;
      this.questBox.innerHTML = `<div class="q-head"><b>Today's quests</b><span>${done}/${s.quests.length} ${this.questsOpen ? '▾' : '▸'}</span></div>` +
        (this.questsOpen ? s.quests.map((q) => `
          <div class="quest ${q.done ? 'done' : ''}">
            <div class="q-check">${q.done ? '✓' : ''}</div>
            <div class="q-body"><div class="q-text">${esc(q.text)}</div>
              <div class="q-bar"><div style="width:${Math.min(100, (q.progress / q.target) * 100)}%"></div></div></div>
            <div class="q-reward">+${formatNaira(q.reward)}</div>
          </div>`).join('') : '');
    }

    // header: job pills while working, objective otherwise
    const focus = s.active.find((j) => j.id === s.focusId) ?? s.active[0];
    if (focus) {
      const step = focus.state === 'DRIVING_TO_PICKUP' || focus.state === 'PASSENGER_BOARDING' || focus.state === 'DRIVING_TO_RESTAURANT' || focus.state === 'ORDER_PICKUP' ? 1 : 2;
      this.objective.innerHTML = `<span class="step">${step}/2</span> ${esc(stageLabel(focus))}<span class="pill">${formatNaira(focus.pay)} this job</span><span class="pill dim">${formatNaira(s.shiftEarned)} this shift</span>`;
    } else this.objective.textContent = s.objective;

    if (s.nav && s.navRemaining !== null) {
      const road = s.nav.kind === 'arrive' ? 'Destination' : s.nav.road ? `onto ${s.nav.road}` : '';
      this.navBox.innerHTML = `<span class="turn" style="color:${s.navColor}">${TURN_ICON[s.nav.kind]}</span>
        <span class="dist">${formatDistance(s.nav.distance)}</span><span class="road">${esc(road)}</span>
        <span class="total">${formatDistance(s.navRemaining)} left</span>`;
      this.navBox.style.display = '';
    } else this.navBox.style.display = 'none';

    this.goalBtn.textContent = s.goal ? `➜ ${s.goal}${s.goalDist !== null ? ` ${formatDistance(s.goalDist)}` : ''}` : '➜ Heading: off';
    this.goalBtn.classList.toggle('on', !!s.goal);
    this.demandBtn.classList.toggle('on', s.demandOn);
    this.muteBtn.textContent = s.muted ? '🔇' : '🔊';

    const ids = s.offers.map((o) => o.id).join(',') + (s.goal ?? '');
    if (ids !== this.offerIds) {
      this.offerIds = ids;
      this.offersBox.innerHTML = '';
      s.offers.forEach((o, i) => this.offersBox.append(this.offerCard(o, i, s)));
    }
    for (const card of Array.from(this.offersBox.children) as HTMLElement[]) {
      const o = s.offers.find((x) => x.id === card.dataset.id);
      if (!o) continue;
      const left = Math.max(0, o.offerExpiresAt - s.now);
      const frac = left / (o.offerExpiresAt - o.createdAt);
      (card.querySelector('.accept .fill') as HTMLElement).style.width = `${frac * 100}%`;
      (card.querySelector('.accept .secs') as HTMLElement).textContent = `${Math.ceil(left)}s`;
      card.classList.toggle('urgent', left < 6);
    }

    const sig = s.active.map((j) => j.id + j.state + (j.id === s.focusId ? '*' : '')).join('|');
    if (sig !== this.activeSig) {
      this.activeSig = sig;
      this.activeBox.innerHTML = '';
      for (const j of s.active) this.activeBox.append(this.activeCard(j, s));
    }
    for (const card of Array.from(this.activeBox.children) as HTMLElement[]) {
      const j = s.active.find((x) => x.id === card.dataset.id);
      const t = card.querySelector('.timer') as HTMLElement | null;
      if (!j || !t) continue;
      if (j.kind === 'delivery' && j.deadlineAt && (j.state === 'DRIVING_TO_CUSTOMER' || j.state === 'DRIVING_TO_RESTAURANT' || j.state === 'ORDER_PICKUP')) {
        const left = j.deadlineAt - s.now;
        t.textContent = left >= 0 ? `Deliver in ${formatDuration(left)}` : `LATE ${formatDuration(-left)}`;
        t.classList.toggle('late', left < 0);
      } else if (j.state === 'DRIVING_TO_PICKUP' && j.patienceUntil) {
        const left = j.patienceUntil - s.now;
        t.textContent = `Waiting · ${formatDuration(left)}`;
        t.classList.toggle('late', left < 30);
      } else if (j.state === 'ORDER_PICKUP' && j.readyAt) {
        t.textContent = j.readyAt > s.now ? `Ready in ${formatDuration(j.readyAt - s.now)}` : 'Ready';
      } else t.textContent = '';
    }

    const fuelCol = s.fuelFrac < 0.15 ? '#ff5d5d' : s.fuelFrac < 0.3 ? '#ffb347' : '#3ddc84';
    this.gauges.innerHTML = `
      <div class="speed">${Math.round(s.speedKmh)}<small>km/h</small></div>
      <div class="fuel"><div class="fuel-label">⛽ ${esc(s.vehicle.name)} · ${s.fuelL.toFixed(1)} L</div>
      <div class="fuel-bar"><div style="width:${Math.max(0, s.fuelFrac * 100)}%;background:${fuelCol}"></div></div></div>
      ${s.congestion > 0.55 ? '<div class="congestion">🚦 Heavy traffic nearby</div>' : ''}`;
    this.promptBox.style.display = s.prompt ? '' : 'none';
    if (s.prompt) this.promptBox.textContent = s.prompt;
  }

  private offerCard(o: Job, i: number, s: HudState): HTMLElement {
    const c = el('div', `card offer ${o.kind}`);
    c.dataset.id = o.id;
    const pr = profileFor(o);
    const net = o.pay - o.estFuelCost;
    const detour = o.detour === undefined || !Number.isFinite(o.detour) ? '' :
      o.detour < 350 ? `<span class="tag good">✓ On your way to ${esc(s.goal ?? '')}</span>` :
      `<span class="tag ${o.detour > 1500 ? 'bad' : 'warn'}">+${formatDistance(o.detour)} detour</span>`;
    const offMap = o.dropoff.offMap ? '<span class="tag good">★ Long trip</span>' : '';
    const surge = o.surge > 1.01 ? `<span class="tag surge">⚡ ×${o.surge.toFixed(2)}</span>` : '';
    const eta = Math.max(1, Math.round(o.pickupEta / 60));
    const who = o.kind === 'ride' ? `${esc(o.who)} <span class="muted">· ${esc(o.detail)}</span>` : `${esc(o.restaurant!.name)}`;
    const sub = o.kind === 'ride' ? `${pr.count} rides` : `${esc(o.detail)}`;
    c.innerHTML = `
      <div class="offer-top">
        <div class="avatar" style="background:${pr.color}">${o.kind === 'ride' ? pr.initials : '🍲'}</div>
        <div class="who-block"><div class="who">${who}</div><div class="meta"><span class="gold">★ ${pr.rating.toFixed(2)}</span> · ${sub}</div></div>
        <div class="eta"><b>${eta} min</b><span>${formatDistance(o.pickupDist)}</span></div>
      </div>
      <div class="price-row"><span class="kind ${o.kind === 'delivery' ? 'food' : ''}">${o.kind === 'ride' ? 'RIDE' : 'FOOD'}</span><span class="price">${formatNaira(o.pay)}</span>${surge}</div>
      <div class="route">
        <div class="stop"><span class="dot a"></span>${esc(o.pickup.label)}</div>
        <div class="stop"><span class="dot b"></span>${o.kind === 'delivery' ? `${esc(o.who)} · ` : ''}${esc(o.dropoff.label)}</div>
      </div>
      <div class="facts">${o.tripKm.toFixed(1)} km trip · ${o.kind === 'delivery' ? `deliver in ~${Math.round((o.pickupEta + o.tripMin * 60 * 1.8 + 75) / 60)} min` : `~${Math.max(1, Math.round(o.tripMin))} min`} · net ≈ ${formatNaira(net)}</div>
      <div class="tags">${detour}${offMap}</div>`;
    const btns = el('div', 'btns');
    const dec = el('button', 'decline', 'Decline') as HTMLButtonElement;
    dec.onclick = () => this.h.decline(o.id);
    const acc = el('button', 'accept', `<span class="fill"></span><span class="lbl"><kbd>${i + 1}</kbd> Accept</span><span class="secs"></span>`) as HTMLButtonElement;
    acc.onclick = () => this.h.accept(o.id);
    btns.append(dec, acc);
    c.append(btns);
    return c;
  }

  private activeCard(j: Job, s: HudState): HTMLElement {
    const c = el('div', `card active-job ${j.kind}${j.id === s.focusId ? ' focus' : ''}`);
    c.dataset.id = j.id;
    const first = j.state === 'DRIVING_TO_PICKUP' || j.state === 'DRIVING_TO_RESTAURANT' || j.state === 'ORDER_PICKUP' || j.state === 'PASSENGER_BOARDING';
    const dest = first ? j.pickup.label : j.dropoff.label;
    const pr = profileFor(j);
    c.innerHTML = `
      <div class="steps"><span class="${first ? 'cur' : 'done'}">1 ${j.kind === 'ride' ? 'Pick up' : 'Collect'}</span><span class="${first ? '' : 'cur'}">2 ${j.kind === 'ride' ? 'Drop off' : 'Deliver'}</span></div>
      <div class="offer-top small">
        <div class="avatar" style="background:${pr.color}">${j.kind === 'ride' ? pr.initials : '🍲'}</div>
        <div class="who-block"><div class="who">${esc(stageLabel(j))}</div><div class="meta">${esc(dest)}</div></div>
        <div class="eta"><b class="gold">${formatNaira(j.pay)}</b></div>
      </div>
      <div class="timer"></div>`;
    c.onclick = () => this.h.focus(j.id);
    if (j.state === 'DRIVING_TO_PICKUP' || j.state === 'DRIVING_TO_RESTAURANT') {
      const x = el('button', 'cancel', '<kbd>X</kbd> cancel') as HTMLButtonElement;
      x.onclick = (e) => { e.stopPropagation(); this.h.cancel(j.id); };
      c.append(x);
    }
    return c;
  }

  /** DoorDash/Grab-style earnings sheet: counting total, breakdown, stars, compliment, XP. */
  payout(p: PayoutInfo) {
    const lines = p.lines.filter((l) => l.amount !== 0).map((l) => `<div class="pl"><span>${esc(l.label)}</span><b class="${l.amount < 0 ? 'neg' : ''}">${l.amount < 0 ? '−' : '+'}${formatNaira(Math.abs(l.amount))}</b></div>`).join('');
    this.sheet.innerHTML = `
      <div class="ps-head">${esc(p.headline)}</div>
      <div class="ps-total"><span class="count">₦0</span></div>
      <div class="ps-stars">${stars(p.stars, 'pop')}</div>
      ${p.compliment ? `<div class="ps-badge good">🏅 ${esc(p.compliment)}</div>` : ''}${p.complaint ? `<div class="ps-badge bad">⚠ ${esc(p.complaint)}</div>` : ''}
      <div class="ps-quote">“${esc(p.quote)}” <span>— ${esc(p.who)}</span></div>
      <div class="ps-lines">${lines}</div>
      <div class="ps-xp"><span>+${p.xp} XP</span><div class="xpbar"><div style="width:${Math.round(p.tierProgress * 100)}%;background:${p.tier.badge}"></div></div><span>${esc(p.tier.name)}</span></div>
      ${p.streak >= 2 ? `<div class="ps-streak">🔥 ${p.streak}-job streak</div>` : ''}`;
    this.sheet.classList.remove('show');
    void this.sheet.offsetWidth; // restart animation
    this.sheet.classList.add('show');
    const count = this.sheet.querySelector('.count') as HTMLElement;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 900);
      count.textContent = formatNaira(p.total * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    if (p.stars >= 4) this.burst(p.stars === 5 ? 140 : 60);
    clearTimeout(this.sheetTimer);
    this.sheetTimer = window.setTimeout(() => this.sheet.classList.remove('show'), 6500);
  }

  /** Big centred celebration (tier up / quest done). */
  celebration(title: string, body: string, color: string) {
    this.celebrate.innerHTML = `<div class="cel-card"><div class="cel-badge" style="background:${color}"></div><div class="cel-title">${esc(title)}</div><div class="cel-body">${body}</div><div class="cel-tap">tap to continue</div></div>`;
    this.celebrate.classList.remove('show');
    void this.celebrate.offsetWidth;
    this.celebrate.classList.add('show');
    this.burst(220);
    window.setTimeout(() => this.celebrate.classList.remove('show'), 4200);
  }

  /** Confetti burst on a full-screen canvas. */
  burst(n: number) {
    const c = this.confetti;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = window.innerWidth * dpr;
    c.height = window.innerHeight * dpr;
    const g = c.getContext('2d')!;
    const cols = ['#f0b800', '#3ddc84', '#4da3ff', '#ff5d8f', '#ffffff', '#ff9f1c'];
    const parts = Array.from({ length: n }, () => ({
      x: c.width / 2 + (Math.random() - 0.5) * c.width * 0.3, y: c.height * 0.55,
      vx: (Math.random() - 0.5) * 14 * dpr, vy: (-10 - Math.random() * 12) * dpr, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.4,
      w: (5 + Math.random() * 6) * dpr, h: (3 + Math.random() * 4) * dpr, col: cols[Math.floor(Math.random() * cols.length)],
    }));
    const t0 = performance.now();
    const step = (t: number) => {
      g.clearRect(0, 0, c.width, c.height);
      for (const p of parts) {
        p.vy += 0.45 * dpr; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.col; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
      }
      if (t - t0 < 2600) requestAnimationFrame(step);
      else g.clearRect(0, 0, c.width, c.height);
    };
    requestAnimationFrame(step);
  }

  /** Passenger speech bubble. */
  say(who: string, text: string, mood: 'good' | 'bad' | 'info' = 'info') {
    this.toast(mood === 'info' ? 'info' : mood, `${who}: “${text}”`, '', 3200, 'speech');
  }

  toast(kind: 'good' | 'bad' | 'info', title: string, body = '', ms = 4200, extra = '') {
    const t = el('div', `toast ${kind} ${extra}`, `<b>${esc(title)}</b>${body ? `<div>${body}</div>` : ''}`);
    this.toasts.append(t);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild!.remove();
    setTimeout(() => t.classList.add('out'), ms);
    setTimeout(() => t.remove(), ms + 500);
  }

  failure(what: string, why: string, next: string) {
    this.toast('bad', what, `<div class="why">${esc(why)}</div><div class="next">→ ${esc(next)}</div>`, 7000);
  }

  setVisible(v: boolean) {
    this.root.style.display = v ? '' : 'none';
  }
}
