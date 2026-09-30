import type { DriveInput } from '../sim/vehiclePhysics';

export type Action =
  | 'accept1' | 'accept2' | 'accept3' | 'decline' | 'camera' | 'heading' | 'demand' | 'refuel'
  | 'reset' | 'pause' | 'cancel' | 'focus' | 'confirm' | 'perf';

const KEY_ACTIONS: Record<string, Action> = {
  Digit1: 'accept1', Digit2: 'accept2', Digit3: 'accept3', KeyQ: 'decline', KeyC: 'camera', KeyH: 'heading',
  KeyM: 'demand', KeyF: 'refuel', KeyR: 'reset', Escape: 'pause', KeyP: 'pause', KeyX: 'cancel', Tab: 'focus',
  Enter: 'confirm', F3: 'perf',
};

/** Keyboard + gamepad + on-screen touch controls merged into one analog drive input. */
export class Input {
  private keys = new Set<string>();
  private listeners: ((a: Action) => void)[] = [];
  touch = { left: false, right: false, gas: false, brake: false, handbrake: false };
  steer = 0;
  lookBack = false;
  enabled = true;
  private padPrev: boolean[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Tab' || e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
      if (!e.repeat && KEY_ACTIONS[e.code]) this.emit(KEY_ACTIONS[e.code]);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  onAction(fn: (a: Action) => void) {
    this.listeners.push(fn);
  }

  emit(a: Action) {
    for (const l of this.listeners) l(a);
  }

  private k(...codes: string[]) {
    return codes.some((c) => this.keys.has(c));
  }

  /** horn held (keyboard G / gamepad L-stick click / on-screen button) */
  hornButton = false;
  get horn(): boolean {
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    const pad = pads && Array.from(pads).find((p) => p && p.connected);
    return this.enabled && (this.keys.has('KeyG') || this.hornButton || !!pad?.buttons[10]?.pressed);
  }

  read(dt: number): DriveInput {
    if (!this.enabled) return { throttle: 0, brake: 0, steer: 0, handbrake: false };
    let throttle = this.k('KeyW', 'ArrowUp') || this.touch.gas ? 1 : 0;
    let brake = this.k('KeyS', 'ArrowDown') || this.touch.brake ? 1 : 0;
    let handbrake = this.k('Space') || this.touch.handbrake;
    let target = (this.k('KeyD', 'ArrowRight') || this.touch.right ? 1 : 0) - (this.k('KeyA', 'ArrowLeft') || this.touch.left ? 1 : 0);
    this.lookBack = this.k('KeyB');

    // gamepad (standard mapping)
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    const pad = pads && Array.from(pads).find((p) => p && p.connected);
    let analogSteer = false;
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      if (Math.abs(ax) > 0.12) { target = ax; analogSteer = true; }
      throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0);
      brake = Math.max(brake, pad.buttons[6]?.value ?? 0);
      handbrake = handbrake || !!pad.buttons[2]?.pressed;
      const map: [number, Action][] = [[0, 'accept1'], [1, 'decline'], [3, 'camera'], [9, 'pause'], [12, 'heading'], [13, 'refuel'], [14, 'focus']];
      for (const [b, act] of map) {
        const p = !!pad.buttons[b]?.pressed;
        if (p && !this.padPrev[b]) this.emit(act);
        this.padPrev[b] = p;
      }
    }
    // keyboard steering ramps in/out so it feels analog
    if (analogSteer) this.steer = target;
    else {
      const rate = target === 0 ? 5 : Math.sign(target) !== Math.sign(this.steer) ? 7 : 3.2;
      const d = target - this.steer;
      this.steer += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
    }
    return { throttle, brake, steer: this.steer, handbrake };
  }
}
