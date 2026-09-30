import { VEHICLES, PRICING, type VehicleConfig } from '../core/config';
import { formatNaira } from '../core/math';
import type { SaveData } from '../core/save';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function overlay(parent: HTMLElement, html: string, cls = ''): HTMLElement {
  const o = document.createElement('div');
  o.className = `overlay ${cls}`;
  o.innerHTML = `<div class="overlay-inner">${html}</div>`;
  parent.append(o);
  return o;
}

const CONTROLS = `
  <div class="controls-help">
    <div><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / arrows — drive (S at a stop = reverse)</div>
    <div><kbd>Space</kbd> handbrake · <kbd>B</kbd> look back · <kbd>C</kbd> camera · drag mouse to look</div>
    <div><kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> accept offer · <kbd>Q</kbd> decline · <kbd>X</kbd> cancel job · <kbd>Tab</kbd> switch job</div>
    <div><kbd>H</kbd> heading to Ketu · <kbd>M</kbd> demand map · <kbd>F</kbd> refuel · <kbd>R</kbd> back to road · <kbd>Esc</kbd> pause</div>
    <div class="muted">Gamepad: stick steer, RT/LT gas/brake, A accept, B decline, Y camera. Touch: on-screen pedals.</div>
  </div>`;

function statBars(v: VehicleConfig) {
  const bar = (label: string, val: number) => `<div class="stat"><span>${label}</span><div class="bar"><div style="width:${Math.round(Math.max(0.05, Math.min(1, val)) * 100)}%"></div></div></div>`;
  const kmPerL = 1 / v.litresPerKm;
  return bar('Top speed', v.maxSpeed / 30) + bar('Acceleration', v.engineForce / v.mass / 6) + bar('Bad roads', v.roughTolerance) + bar('Seats', v.maxPassengers / 4) + bar('Fuel economy', kmPerL / 36);
}

export class Menus {
  private current: HTMLElement | null = null;
  constructor(private parent: HTMLElement) {}

  close() {
    this.current?.remove();
    this.current = null;
  }

  title(save: SaveData | null, attribution: string, onContinue: () => void, onNew: () => void, problem?: string) {
    this.close();
    const o = overlay(this.parent, `
      <div class="brand"><span class="danfo-stripe"></span><h1>LAGOS MOBILITY</h1><div class="sub">Ikorodu · vertical slice</div></div>
      <p class="pitch">Real Ikorodu roads. Pick up passengers, run food orders, beat the traffic, get paid. Decide every trip: take this passenger, accept this delivery — or reposition?</p>
      ${problem ? `<p class="warn">${esc(problem)}</p>` : ''}
      <div class="menu-buttons">
        ${save ? `<button class="primary" data-a="continue">Continue — ${esc(save.vehicleId)} · ${formatNaira(save.wallet)} · day ${Math.floor(save.clockMinutes / 1440) + 1}</button>` : ''}
        <button class="${save ? '' : 'primary'}" data-a="new">New shift</button>
      </div>
      ${CONTROLS}
      <div class="attrib">Map data ${esc(attribution)} · Restaurants and shop names are fictional.</div>`, 'title');
    o.querySelector('[data-a="continue"]')?.addEventListener('click', onContinue);
    o.querySelector('[data-a="new"]')!.addEventListener('click', onNew);
    this.current = o;
  }

  vehicleSelect(onPick: (id: string) => void, onBack: () => void) {
    this.close();
    const cards = VEHICLES.map((v) => `
      <button class="vehicle-card" data-id="${v.id}">
        <div class="vname">${esc(v.name)}</div>
        <div class="vblurb">${esc(v.blurb)}</div>
        ${statBars(v)}
        <div class="vmeta">${v.maxPassengers} passenger${v.maxPassengers > 1 ? 's' : ''} · ${v.canDeliver ? 'food orders ✓' : 'no food orders'} · ${(1 / v.litresPerKm).toFixed(0)} km/L</div>
      </button>`).join('');
    const o = overlay(this.parent, `
      <h2>Choose your vehicle</h2>
      <p class="muted">You start at Ikorodu Garage with ${formatNaira(PRICING.startingWallet)} and a full tank. Fuel is ${formatNaira(PRICING.fuelPricePerLitre)}/L.</p>
      <div class="vehicle-grid">${cards}</div>
      <button class="link" data-a="back">← back</button>`, 'select');
    o.querySelectorAll<HTMLButtonElement>('.vehicle-card').forEach((b) => b.addEventListener('click', () => onPick(b.dataset.id!)));
    o.querySelector('[data-a="back"]')!.addEventListener('click', onBack);
    this.current = o;
  }

  pause(onResume: () => void, onQuit: () => void, onSwitchVehicle: () => void, extra: string) {
    this.close();
    const o = overlay(this.parent, `
      <h2>Paused</h2>
      <div class="menu-buttons">
        <button class="primary" data-a="resume">Resume</button>
        <button data-a="vehicle">Change vehicle (keeps your money)</button>
        <button data-a="quit">Save &amp; quit to menu</button>
      </div>
      <div class="muted">${extra}</div>
      ${CONTROLS}`, 'pause');
    o.querySelector('[data-a="resume"]')!.addEventListener('click', onResume);
    o.querySelector('[data-a="quit"]')!.addEventListener('click', onQuit);
    o.querySelector('[data-a="vehicle"]')!.addEventListener('click', onSwitchVehicle);
    this.current = o;
  }

  summary(title: string, lines: string[], button: string, onDone: () => void) {
    this.close();
    const o = overlay(this.parent, `
      <h2>${esc(title)}</h2>
      <div class="summary">${lines.map((l) => `<div>${l}</div>`).join('')}</div>
      <div class="menu-buttons"><button class="primary" data-a="done">${esc(button)}</button></div>`, 'summary');
    o.querySelector('[data-a="done"]')!.addEventListener('click', onDone);
    this.current = o;
  }

  loading(text: string) {
    this.close();
    this.current = overlay(this.parent, `<div class="loading"><span class="danfo-stripe"></span><div>${esc(text)}</div></div>`, 'title');
  }

  get open() {
    return this.current !== null;
  }
}

/** On-screen pedals and steering for touch devices. */
export function touchControls(parent: HTMLElement, state: { left: boolean; right: boolean; gas: boolean; brake: boolean; handbrake: boolean }) {
  const wrap = document.createElement('div');
  wrap.className = 'touch';
  wrap.innerHTML = `
    <div class="tc-left"><button data-k="left">◀</button><button data-k="right">▶</button></div>
    <div class="tc-right"><button data-k="brake" class="brake">BRAKE</button><button data-k="gas" class="gas">GAS</button></div>`;
  wrap.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
    const k = b.dataset.k as keyof typeof state;
    const on = (e: Event) => { e.preventDefault(); state[k] = true; b.classList.add('down'); };
    const off = (e: Event) => { e.preventDefault(); state[k] = false; b.classList.remove('down'); };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    b.addEventListener('pointerleave', off);
  });
  parent.append(wrap);
  return wrap;
}
