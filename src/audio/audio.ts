/**
 * Procedural game audio (Web Audio API, no asset files): engine, horn, UI chimes, cash, crash,
 * pothole, rain and a city ambience bed whose density follows the neighbourhood.
 * Browsers only allow audio after a user gesture, so call unlock() from a click/tap.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineOsc!: OscillatorNode;
  private engineOsc2!: OscillatorNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private ambGain!: GainNode;
  private rainGain!: GainNode;
  private hornGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private nextAmbientHorn = 4;
  private t = 0;
  muted = false;

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  unlock() {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.build();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private build() {
    const c = this.ctx!;
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    const comp = c.createDynamicsCompressor();
    this.master.connect(comp).connect(c.destination);

    // white noise buffer shared by ambience, rain and impacts
    this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // engine: two detuned saws through a lowpass
    this.engineGain = c.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = c.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 400;
    this.engineOsc = c.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = c.createOscillator();
    this.engineOsc2.type = 'square';
    this.engineOsc2.detune.value = -1200;
    this.engineOsc.connect(this.engineFilter);
    this.engineOsc2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();

    // city bed: filtered noise loop
    this.ambGain = c.createGain();
    this.ambGain.gain.value = 0;
    const amb = c.createBufferSource();
    amb.buffer = this.noiseBuf;
    amb.loop = true;
    const ambF = c.createBiquadFilter();
    ambF.type = 'bandpass';
    ambF.frequency.value = 500;
    ambF.Q.value = 0.4;
    amb.connect(ambF).connect(this.ambGain).connect(this.master);
    amb.start();

    // rain: brighter noise loop
    this.rainGain = c.createGain();
    this.rainGain.gain.value = 0;
    const rain = c.createBufferSource();
    rain.buffer = this.noiseBuf;
    rain.loop = true;
    const rainF = c.createBiquadFilter();
    rainF.type = 'highpass';
    rainF.frequency.value = 1800;
    rain.connect(rainF).connect(this.rainGain).connect(this.master);
    rain.start();

    // horn: two squares, gated
    this.hornGain = c.createGain();
    this.hornGain.gain.value = 0;
    const hf = c.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 2200;
    for (const f of [392, 494]) {
      const o = c.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(hf);
      o.start();
    }
    hf.connect(this.hornGain).connect(this.master);
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }

  /** Per-frame update. kind tunes the engine note (danfo low and rough, okada buzzy). */
  update(dt: number, p: { speed: number; throttle: number; kind: string; ambience: number; rain: number; horn: boolean }) {
    if (!this.ctx) return;
    const c = this.ctx, now = c.currentTime;
    this.t += dt;
    const base = p.kind === 'okada' ? 70 : p.kind === 'keke' ? 55 : p.kind === 'danfo' ? 38 : 48;
    // fake gear changes: rpm rises within each gear band
    const v = Math.abs(p.speed);
    const gear = Math.min(4, Math.floor(v / 7));
    const rpm = 0.25 + ((v - gear * 7) / 7) * 0.6 + p.throttle * 0.25;
    const f = base * (1 + rpm * (p.kind === 'okada' ? 2.2 : 1.6));
    this.engineOsc.frequency.setTargetAtTime(f, now, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(f, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(250 + p.throttle * 900 + v * 25, now, 0.08);
    this.engineGain.gain.setTargetAtTime(0.05 + p.throttle * 0.07 + Math.min(0.05, v * 0.003), now, 0.08);
    this.ambGain.gain.setTargetAtTime(0.02 + p.ambience * 0.05, now, 0.5);
    this.rainGain.gain.setTargetAtTime(p.rain * 0.12, now, 0.8);
    this.hornGain.gain.setTargetAtTime(p.horn ? 0.12 : 0, now, 0.015);

    // distant horns: sparse, denser in busy areas (never constant)
    this.nextAmbientHorn -= dt;
    if (this.nextAmbientHorn <= 0) {
      this.nextAmbientHorn = 3 + Math.random() * (14 - p.ambience * 9);
      if (Math.random() < 0.4 + p.ambience * 0.5) this.distantHorn();
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, glideTo?: number) {
    const c = this.ctx!;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  private noise(dur: number, vol: number, freq: number, type: BiquadFilterType = 'lowpass', delay = 0) {
    const c = this.ctx!;
    const t0 = c.currentTime + delay;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t0, Math.random());
    s.stop(t0 + dur + 0.05);
  }

  private distantHorn() {
    const f = 300 + Math.random() * 250;
    const n = Math.random() < 0.5 ? 1 : 2;
    for (let i = 0; i < n; i++) this.tone(f, 0.25 + Math.random() * 0.2, 'square', 0.012, i * 0.35);
  }

  offer() {
    if (!this.ctx) return;
    this.tone(880, 0.18, 'sine', 0.18);
    this.tone(1320, 0.28, 'sine', 0.15, 0.12);
  }
  accept() {
    if (!this.ctx) return;
    this.tone(660, 0.12, 'triangle', 0.15);
    this.tone(990, 0.2, 'triangle', 0.15, 0.08);
  }
  cash() {
    if (!this.ctx) return;
    this.noise(0.08, 0.25, 3000, 'highpass');
    this.tone(1568, 0.5, 'sine', 0.16, 0.05);
    this.tone(2093, 0.6, 'sine', 0.14, 0.12);
    this.tone(2637, 0.7, 'sine', 0.1, 0.2);
  }
  fanfare() {
    if (!this.ctx) return;
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.4, 'triangle', 0.16, i * 0.11));
  }
  fail() {
    if (!this.ctx) return;
    this.tone(330, 0.35, 'sawtooth', 0.08, 0, 180);
  }
  crash(strength: number) {
    if (!this.ctx) return;
    this.noise(0.35, Math.min(0.6, 0.15 + strength * 0.05), 600);
    this.tone(90, 0.3, 'sine', Math.min(0.4, strength * 0.05), 0, 40);
  }
  thud() {
    if (!this.ctx) return;
    this.tone(70, 0.18, 'sine', 0.3, 0, 45);
    this.noise(0.12, 0.12, 300);
  }
  click() {
    if (!this.ctx) return;
    this.tone(1200, 0.05, 'square', 0.04);
  }
}
