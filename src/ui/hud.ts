import type { VehicleConfig } from '../core/config';
import { formatDistance, formatDuration, formatNaira } from '../core/math';
import { stageLabel, type Job } from '../sim/jobs';
import type { TurnInstruction } from '../sim/navigation';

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
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const TURN_ICON: Record<TurnInstruction['kind'], string> = { left: '↰', right: '↱', straight: '↑', uturn: '⤺', arrive: '◎' };

export class Hud {
  root: HTMLElement;
  private top: HTMLElement;
  private objective: HTMLElement;
  private navBox: HTMLElement;
  private offersBox: HTMLElement;
  private activeBox: HTMLElement;
  private gauges: HTMLElement;
  private promptBox: HTMLElement;
  private toasts: HTMLElement;
  private offerIds = '';
  private activeSig = '';
  minimapSlot: HTMLElement;
  private goalBtn: HTMLButtonElement;
  private demandBtn: HTMLButtonElement;

  constructor(parent: HTMLElement, private h: HudHandlers) {
    this.root = el('div', 'hud');
    this.top = el('div', 'hud-top panel');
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
    this.demandBtn = el('button', 'chip', 'Demand map') as HTMLButtonElement;
    this.demandBtn.title = 'Show where passengers and orders are (M)';
    this.demandBtn.onclick = () => h.toggleDemand();
    const camBtn = el('button', 'chip', 'Cam') as HTMLButtonElement;
    camBtn.onclick = () => h.camera();
    const pauseBtn = el('button', 'chip', 'II') as HTMLButtonElement;
    pauseBtn.title = 'Pause (Esc)';
    pauseBtn.onclick = () => h.pause();
    tools.append(this.goalBtn, this.demandBtn, camBtn, pauseBtn);
    right.append(this.minimapSlot, tools);
    this.offersBox = el('div', 'hud-offers');
    this.activeBox = el('div', 'hud-active');
    const left = el('div', 'hud-left');
    left.append(this.activeBox, this.offersBox);
    this.gauges = el('div', 'hud-gauges panel');
    this.promptBox = el('button', 'hud-prompt');
    this.promptBox.onclick = () => h.prompt();
    this.toasts = el('div', 'toasts');
    this.root.append(this.top, center, right, left, this.gauges, this.promptBox, this.toasts);
    parent.append(this.root);
  }

  update(s: HudState) {
    this.top.innerHTML = `
      <div class="money">${formatNaira(s.wallet)}</div>
      <div class="sub">Shift <b>${formatNaira(s.shiftEarned)}</b> · ${s.rides} rides · ${s.deliveries} deliveries</div>
      <div class="sub">${esc(s.clock)} · ${esc(s.weather)} · <span class="zone">${esc(s.zone)}</span>${s.surge > 1.01 ? ` · <span class="surge">surge ×${s.surge.toFixed(2)}</span>` : ''}</div>`;
    this.objective.textContent = s.objective;
    if (s.nav && s.navRemaining !== null) {
      const road = s.nav.kind === 'arrive' ? 'Destination' : s.nav.road ? `onto ${s.nav.road}` : '';
      this.navBox.innerHTML = `<span class="turn" style="color:${s.navColor}">${TURN_ICON[s.nav.kind]}</span>
        <span class="dist">${formatDistance(s.nav.distance)}</span><span class="road">${esc(road)}</span>
        <span class="total">${formatDistance(s.navRemaining)} left</span>`;
      this.navBox.style.display = '';
    } else this.navBox.style.display = 'none';

    this.goalBtn.textContent = s.goal ? `Heading: ${s.goal}${s.goalDist !== null ? ` · ${formatDistance(s.goalDist)}` : ''}` : 'Heading: off';
    this.goalBtn.classList.toggle('on', !!s.goal);
    this.demandBtn.classList.toggle('on', s.demandOn);

    // offers (re-render only when the set changes; timers update in place)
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
      const bar = card.querySelector('.expiry') as HTMLElement;
      bar.style.width = `${(left / (o.offerExpiresAt - o.createdAt)) * 100}%`;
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
      if (j.kind === 'delivery' && j.deadlineAt) {
        const left = j.deadlineAt - s.now;
        t.textContent = left >= 0 ? `⏱ ${formatDuration(left)}` : `LATE ${formatDuration(-left)}`;
        t.classList.toggle('late', left < 0);
      } else if (j.state === 'DRIVING_TO_PICKUP' && j.patienceUntil) {
        const left = j.patienceUntil - s.now;
        t.textContent = `waits ${formatDuration(left)}`;
        t.classList.toggle('late', left < 30);
      } else if (j.state === 'ORDER_PICKUP' && j.readyAt) {
        t.textContent = j.readyAt > s.now ? `ready in ${formatDuration(j.readyAt - s.now)}` : 'ready';
      } else t.textContent = '';
    }

    const fuelCol = s.fuelFrac < 0.15 ? '#ff5d5d' : s.fuelFrac < 0.3 ? '#ffb347' : '#3ddc84';
    this.gauges.innerHTML = `
      <div class="speed">${Math.round(s.speedKmh)}<small>km/h</small></div>
      <div class="fuel"><div class="fuel-label">${esc(s.vehicle.name)} · fuel ${s.fuelL.toFixed(1)} L</div>
      <div class="fuel-bar"><div style="width:${Math.max(0, s.fuelFrac * 100)}%;background:${fuelCol}"></div></div></div>
      ${s.congestion > 0.55 ? '<div class="congestion">Heavy traffic nearby</div>' : ''}`;
    this.promptBox.style.display = s.prompt ? '' : 'none';
    if (s.prompt) this.promptBox.textContent = s.prompt;
  }

  private offerCard(o: Job, i: number, s: HudState): HTMLElement {
    const c = el('div', `card offer ${o.kind}`);
    c.dataset.id = o.id;
    const net = o.pay - o.estFuelCost;
    const detour = o.detour === undefined ? '' : !Number.isFinite(o.detour) ? '' :
      o.detour < 350 ? `<span class="tag good">On your way to ${esc(s.goal ?? '')}</span>` :
      `<span class="tag ${o.detour > 1500 ? 'bad' : 'warn'}">+${formatDistance(o.detour)} detour</span>`;
    const offMap = o.dropoff.offMap ? '<span class="tag good">Long trip</span>' : '';
    const surge = o.surge > 1.01 ? `<span class="tag surge">×${o.surge.toFixed(2)}</span>` : '';
    if (o.kind === 'ride') {
      c.innerHTML = `
        <div class="card-head"><span class="kind">RIDE</span> <span class="who">${esc(o.detail)}</span>${surge}${offMap}</div>
        <div class="row"><span class="lbl">PICKUP</span><span>${esc(o.pickup.label)} <em>· ${formatDistance(o.pickupDist)} away</em></span></div>
        <div class="row"><span class="lbl">TO</span><span>${esc(o.dropoff.label)}</span></div>
        <div class="money-row"><b>${formatNaira(o.pay)}</b><span>${o.tripKm.toFixed(1)} km · ~${Math.max(1, Math.round(o.tripMin + o.pickupEta / 60))} min · fuel ≈ ${formatNaira(o.estFuelCost)} · net ≈ ${formatNaira(net)}</span></div>
        <div class="tags">${detour}</div>`;
    } else {
      c.innerHTML = `
        <div class="card-head"><span class="kind food">FOOD</span> <span class="who">${esc(o.restaurant!.name)}</span>${surge}</div>
        <div class="row"><span class="lbl">COLLECT</span><span>${esc(o.detail)} <em>· ${formatDistance(o.pickupDist)} away</em></span></div>
        <div class="row"><span class="lbl">DELIVER</span><span>${esc(o.who)}, ${esc(o.dropoff.label)}</span></div>
        <div class="money-row"><b>${formatNaira(o.pay)}</b><span>${o.tripKm.toFixed(1)} km · deadline ~${Math.round((o.pickupEta + o.tripMin * 60 * 1.8 + 75) / 60)} min · net ≈ ${formatNaira(net)}</span></div>
        <div class="tags">${detour}</div>`;
    }
    const btns = el('div', 'btns');
    const acc = el('button', 'accept', `<kbd>${i + 1}</kbd> Accept`) as HTMLButtonElement;
    acc.onclick = () => this.h.accept(o.id);
    const dec = el('button', 'decline', i === 0 ? '<kbd>Q</kbd> ✕' : '✕') as HTMLButtonElement;
    dec.onclick = () => this.h.decline(o.id);
    btns.append(acc, dec);
    c.append(btns, el('div', 'expiry'));
    return c;
  }

  private activeCard(j: Job, s: HudState): HTMLElement {
    const c = el('div', `card active-job ${j.kind}${j.id === s.focusId ? ' focus' : ''}`);
    c.dataset.id = j.id;
    const dest = j.state === 'DRIVING_TO_PICKUP' || j.state === 'DRIVING_TO_RESTAURANT' || j.state === 'ORDER_PICKUP' || j.state === 'PASSENGER_BOARDING' ? j.pickup.label : j.dropoff.label;
    c.innerHTML = `<div class="card-head"><span class="kind ${j.kind === 'delivery' ? 'food' : ''}">${j.kind === 'ride' ? 'RIDE' : 'FOOD'}</span> <b>${esc(stageLabel(j))}</b> <span class="pay">${formatNaira(j.pay)}</span></div>
      <div class="row small">${esc(dest)}</div><div class="timer"></div>`;
    c.onclick = () => this.h.focus(j.id);
    if (j.state === 'DRIVING_TO_PICKUP' || j.state === 'DRIVING_TO_RESTAURANT') {
      const x = el('button', 'cancel', '<kbd>X</kbd> cancel') as HTMLButtonElement;
      x.onclick = (e) => { e.stopPropagation(); this.h.cancel(j.id); };
      c.append(x);
    }
    return c;
  }

  toast(kind: 'good' | 'bad' | 'info', title: string, body = '', ms = 4200) {
    const t = el('div', `toast ${kind}`, `<b>${esc(title)}</b>${body ? `<div>${body}</div>` : ''}`);
    this.toasts.append(t);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild!.remove();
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
