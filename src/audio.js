// All sound, synthesised with Web Audio. Nothing exists until unlock() runs in
// a user gesture; without a working AudioContext every call is a quiet no-op.
//
//   effect groups -> world / ui bus -> sfx volume  -+
//   music notes   -> duck           -> music volume -+-> master -> compressor -> ceiling
//
// Ticks, riser and glissando follow the sim clock (state.swapT / phaseT), so
// they stay right across pauses. The music grid is locked to the same clock:
// 10 s is exactly 5 bars at 120 bpm and a 5 s meltdown is 3 bars at 144, so
// every swap falls on a downbeat.
import { WORLD, RULES } from './config.js';

const LOOKAHEAD = 0.2;    // seconds of music scheduled ahead of the audio clock
const PUMP_MS = 40;
const STALE = 0.6;        // no update() for this long means we are in a menu
const RISER = 1.6;
const MAX_VOICES = 40;    // sounding sfx sources
const TICK_LATE = 0.35;   // a tick noticed later than this is dropped, not played late
const MUSIC_TRIM = 0.78;  // keeps full-volume music well under the effects
const SILENT = 0.0001;

// Shortest gap between two sounds of one kind (seconds).
const GAP = {
  shot: 0.06, bounce: 0.06, spark: 0.06, hit: 0.045, explosion: 0.07, fuse: 0.09,
  denied: 0.15, charge: 0.12, dash: 0.05, roundStart: 0.5, ui: 0.03,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const vary = (amount) => 1 + (Math.random() * 2 - 1) * amount;
const panOf = (x) => (Number.isFinite(x) ? clamp((x / WORLD.w) * 2 - 1, -1, 1) * 0.7 : 0);

/**
 * Returns a function that is given the sim state every frame and answers 3, 2
 * or 1 on the frame the swap clock crosses that mark, otherwise 0.
 */
export function createSwapTicker() {
  let last = Infinity, round = -1, swaps = -1, swapT = 0, tick = 0;
  return (s) => {
    if (s.round !== round || s.swapCount !== swaps || s.swapT > swapT + 1e-6 || s.tick < tick) last = Infinity;
    ({ round, swapT, tick, swapCount: swaps } = s);
    if (s.phase !== 'live') return 0;
    const mark = Math.ceil(swapT - 1e-6);
    if (mark < 1 || mark > 3 || mark >= last) return 0;
    last = mark;
    return mark - swapT < TICK_LATE ? mark : 0;
  };
}

// --- music material -------------------------------------------------------
const ROOT = 38; // D2
const KEYS = [0, 3, -2, 5, 1, -4]; // transposition after each swap
// Even swaps are minor, odd ones major, with the melody mirrored: the tune
// changes sides when the players do.
const SCALES = [[0, 3, 5, 7, 10], [0, 2, 4, 7, 9]];
const MELT_SCALE = [0, 1, 5, 7, 10];
const LEAD = [0, , 2, , 3, , , 4, , 3, , 2, , , 4, ,];
const LEAD_SHIFT = [0, 0, 1, -1, 2];
const BASS = [[0, , , 0, , , 7, , 0, , , 12, , , 7, ,], [12, , , 0, , , 7, , 12, , 0, , , 7, , ,]];
const BASS_MELT = [0, , 0, 12, , 0, 1, , 0, , 0, 12, , 0, 13, ,];
const POTS = [, , 3, , , 1, , 4, , , 2, , , 0, , 3];
const CALM = { 0: 0, 6: 2, 12: 3, 20: 1, 26: 4 };
const keyOf = (swaps) => KEYS[swaps % KEYS.length];
const degree = (scale, d) => {
  const n = scale.length, o = Math.floor(d / n);
  return scale[d - o * n] + 12 * o;
};

export function createAudio({ AudioContextClass } = {}) {
  let ctx = null, nodes = null, noiseBuf = null, failures = 0;
  let paused = false, pendingUi = null;
  const volume = { sfx: 1, music: 1 };
  const groups = new Set();   // every sound that has not finished
  const lastAt = new Map();
  const ticker = createSwapTicker();
  let prevPhase = null, prevPhaseT = 0;
  // calm = menus and between rounds, live = locked to swapT, freeze = silent
  const music = { mode: 'calm', step: 0, next: 0, dur: 0.125, total: Infinity, swaps: 0, melt: false, pulse: false, seen: -Infinity };

  const ready = () => ctx !== null && ctx.state === 'running';

  // --- context ------------------------------------------------------------
  function build() {
    const Ctx = AudioContextClass ?? globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Ctx || failures >= 3) return;
    let c = null;
    try {
      c = new Ctx({ latencyHint: 'interactive' });
      const gain = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
      // Last resort: a curve that is straight up to 0.7 and never passes 0.95.
      const ceiling = c.createWaveShaper();
      const curve = new Float32Array(2049);
      for (let i = 0; i < curve.length; i++) {
        const x = i / 1024 - 1, a = Math.abs(x);
        curve[i] = a <= 0.7 ? x : Math.sign(x) * (0.7 + 0.25 * Math.tanh((a - 0.7) / 0.25));
      }
      ceiling.curve = curve;
      ceiling.connect(c.destination);
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -12; comp.knee.value = 8; comp.ratio.value = 12;
      comp.attack.value = 0.002; comp.release.value = 0.16;
      comp.connect(ceiling);
      const master = gain(0.62, comp);
      const sfx = gain(level(volume.sfx), master);
      const musicVol = gain(MUSIC_TRIM * level(volume.music), master);
      const n = { sfx, music: musicVol, ui: gain(1, sfx), world: gain(1, sfx), duck: gain(1, musicVol) };

      const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

      ctx = c; nodes = n; noiseBuf = buf;
      const timer = setInterval(guard(pump), PUMP_MS);
      timer?.unref?.();
      globalThis.document?.addEventListener?.('visibilitychange', guard(() => {
        // Freezing the audio clock means nothing can queue up out of sight.
        if (globalThis.document.hidden) ctx.suspend()?.catch?.(() => {});
        else wake();
      }));
    } catch {
      failures += 1;
      try { c?.close?.()?.catch?.(() => {}); } catch { /* nothing to close */ }
    }
  }

  function wake() {
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
    ctx.resume()?.then?.(guard(() => {
      const p = pendingUi;
      pendingUi = null;
      if (p && Date.now() - p.at < 400) playUi(p.name);
    }), () => {});
  }

  const level = (v) => v ** 1.5; // sliders feel even

  // --- voices -------------------------------------------------------------
  /**
   * One sound: any number of tones and noises that are panned, limited and
   * stopped together. panTo slides it there over panTime seconds. It costs
   * nothing until the first tone or noise is added.
   */
  function group({ bus = nodes.world, prio = 2, x, pan = panOf(x), panTo = pan, panTime = 0, tag = '', at = 0 } = {}) {
    const isMusic = bus === nodes.duck;
    if (!isMusic && !makeRoom(prio)) return null;
    const t0 = ctx.currentTime + at;
    const sources = new Set();
    let out = null, panner = null;
    const g = { prio, tag, bus, isMusic, start: t0, sources, tone, noise, kill };
    return g;

    function open() {
      groups.add(g);
      out = ctx.createGain();
      if ((pan === 0 && panTo === 0) || !ctx.createStereoPanner) { out.connect(bus); return; }
      panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, t0);
      if (panTo !== pan) panner.pan.linearRampToValueAtTime(panTo, t0 + panTime);
      out.connect(panner);
      panner.connect(bus);
    }

    function drop() { out.disconnect(); panner?.disconnect(); groups.delete(g); }

    function run(src, { t = 0, dur, gain, attack = 0.003, swell = false, hold = 0, filter, f0, f1, q = 1 }, first) {
      if (!out) open();
      const s = t0 + t, end = s + dur;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, s);
      if (swell) {
        env.gain.linearRampToValueAtTime(gain * 0.08, s + 0.02);
        env.gain.exponentialRampToValueAtTime(gain, end - 0.02);
        env.gain.linearRampToValueAtTime(0, end);
      } else {
        const a = Math.min(attack, dur * 0.5);
        env.gain.linearRampToValueAtTime(gain, s + a);
        if (hold > 0) env.gain.setValueAtTime(gain, s + Math.max(a, Math.min(hold, dur * 0.95)));
        env.gain.exponentialRampToValueAtTime(SILENT, end);
      }
      const chain = [src];
      if (filter) {
        const f = ctx.createBiquadFilter();
        f.type = filter; f.Q.value = q;
        f.frequency.setValueAtTime(f0, s);
        if (f1) f.frequency.exponentialRampToValueAtTime(f1, end);
        chain.push(f);
      }
      chain.push(env, out);
      for (let i = 1; i < chain.length; i++) chain[i - 1].connect(chain[i]);
      sources.add(src);
      src.onended = () => {
        for (const n of chain) if (n !== out) n.disconnect();
        sources.delete(src);
        if (!sources.size) drop();
      };
      src.start(s, ...first);
      src.stop(end + 0.01);
    }

    function tone(from, to, o) {
      const osc = ctx.createOscillator();
      osc.type = o.type ?? 'sine';
      const s = t0 + (o.t ?? 0);
      osc.frequency.setValueAtTime(from, s);
      if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, s + (o.glide ?? o.dur));
      run(osc, o, []);
      return g;
    }

    function noise(o) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf; src.loop = true;
      run(src, o, [Math.random() * 1.9]);
      return g;
    }

    function kill() {
      const now = ctx.currentTime;
      groups.delete(g);
      if (t0 > now) { // never heard: take it apart straight away
        for (const src of sources) { try { src.stop(now); } catch { /* already over */ } src.disconnect(); }
        out.disconnect(); panner?.disconnect();
        return;
      }
      out.gain.setValueAtTime(1, now);
      out.gain.linearRampToValueAtTime(0, now + 0.025);
      for (const src of sources) src.stop(now + 0.035);
    }
  }

  /** Under the voice limit, or able to take over a sound that matters no more than this one. */
  function makeRoom(prio) {
    let count = 0, victim = null;
    for (const g of groups) {
      if (g.isMusic) continue;
      count += g.sources.size;
      if (g.prio <= prio && (!victim || g.prio < victim.prio)) victim = g;
    }
    if (count < MAX_VOICES) return true;
    victim?.kill();
    return victim !== null;
  }

  const killWhere = (test) => { for (const g of [...groups]) if (test(g)) g.kill(); };
  const active = (tag) => { for (const g of groups) if (g.tag === tag) return true; return false; };

  function allowed(kind, who = '') {
    const key = kind + who, now = ctx.currentTime;
    if (now - (lastAt.get(key) ?? -Infinity) < (GAP[kind] ?? 0)) return false;
    lastAt.set(key, now);
    return true;
  }

  function duck(depth, time) {
    const g = nodes.duck.gain, now = ctx.currentTime;
    g.setTargetAtTime(depth, now, 0.015);
    g.setTargetAtTime(1, now + 0.06, time);
  }

  // --- effects ------------------------------------------------------------
  const chime = (notes, { gap, dur, gain, type = 'triangle', at = 0, prio = 3 }) => {
    const g = group({ prio, at });
    notes.forEach((n, i) => {
      g?.tone(hz(n), hz(n), { t: i * gap, dur, gain, type, filter: 'lowpass', f0: 3200, f1: 900 });
      g?.tone(hz(n + 12), hz(n + 12), { t: i * gap, dur: dur * 0.5, gain: gain * 0.3 });
    });
  };

  const effects = {
    shot(e) {
      if (!allowed('shot', e.pilot)) return;
      const v = vary(0.035), g = group({ prio: 1, x: e.x });
      if (e.pilot === 0) g?.tone(560 * v, 190 * v, { type: 'triangle', dur: 0.085, gain: 0.3 * vary(0.12) });
      else g?.tone(760 * v, 300 * v, { type: 'square', dur: 0.07, gain: 0.21 * vary(0.12), filter: 'lowpass', f0: 2400, f1: 700 });
      g?.noise({ dur: 0.03, gain: 0.1, filter: 'bandpass', f0: e.pilot === 0 ? 1500 : 2600 });
    },
    bounce(e) {
      if (!allowed('bounce')) return;
      const f = 1250 * vary(0.12);
      group({ prio: 0, x: e.x })?.tone(f, f * 0.8, { dur: 0.05, gain: 0.09 });
    },
    spark(e) {
      if (!allowed('spark')) return;
      group({ prio: 0, x: e.x })?.noise({ dur: 0.045, gain: 0.1, filter: 'bandpass', f0: 3200 * vary(0.15), f1: 1400, q: 1.5 });
    },
    hit(e, state, humans) {
      if (!allowed('hit', e.pilot)) return;
      const taken = humans.length === 1 && e.pilot === humans[0];
      const g = group({ x: e.x, prio: 2 });
      if (taken) { // a dull knock on your own hull
        g?.tone(210 * vary(0.05), 62, { dur: 0.17, gain: 0.55, type: 'triangle' });
        g?.noise({ dur: 0.09, gain: 0.34, filter: 'lowpass', f0: 1400, f1: 300 });
      } else { // a bright clay "tock" on theirs
        const f = (e.pilot === 0 ? 780 : 920) * vary(0.03);
        g?.tone(f, f * 0.72, { dur: 0.075, gain: 0.3 });
        g?.tone(f * 2.4, f * 2.1, { dur: 0.035, gain: 0.12 });
        g?.noise({ dur: 0.03, gain: 0.16, filter: 'highpass', f0: 2500 });
      }
    },
    dash(e, state, humans) {
      if (!allowed('dash', e.pilot)) return;
      const mine = humans.includes(e.pilot);
      group({ x: e.x })?.noise({ dur: 0.2, attack: 0.03, gain: mine ? 0.42 : 0.26, filter: 'bandpass', f0: 500, f1: 2200, q: 1.2 })
        .tone(170, 340, { dur: 0.14, attack: 0.02, gain: mine ? 0.16 : 0.09, type: 'triangle' });
    },
    minePlaced(e, state, humans) {
      const v = humans.includes(e.pilot) ? 1 : 0.55;
      group({ x: e.x })?.tone(150, 78, { dur: 0.12, gain: 0.45 * v })
        .tone(1150, 1150, { t: 0.05, dur: 0.05, gain: 0.13 * v, type: 'triangle' })
        .tone(1540, 1540, { t: 0.1, dur: 0.05, gain: 0.1 * v, type: 'triangle' });
    },
    mineDenied(e, state, humans) {
      if (!humans.includes(e.pilot) || !allowed('denied', e.pilot)) return;
      const o = { dur: 0.07, gain: 0.17, type: 'square', filter: 'lowpass', f0: 900 };
      group()?.tone(165, 150, o).tone(124, 112, { ...o, t: 0.08, dur: 0.1 });
    },
    chargeEarned(e, state, humans) {
      if (!humans.includes(e.pilot) || !allowed('charge', e.pilot)) return;
      const pan = humans.length > 1 ? (e.pilot ? 0.4 : -0.4) : 0;
      group({ pan })?.tone(hz(81), hz(81), { dur: 0.1, gain: 0.17, type: 'triangle' })
        .tone(hz(88), hz(88), { t: 0.07, dur: 0.2, gain: 0.17, type: 'triangle' });
    },
    mineTriggered(e, state, humans) {
      if (!allowed('fuse')) return;
      const v = humans.includes(1 - e.pilot) ? 1 : 0.7;
      const g = group({ x: e.x, tag: 'fuse', prio: 2 });
      g?.noise({ dur: 0.42, swell: true, gain: 0.22 * v, filter: 'highpass', f0: 3000, f1: 5500 });
      [0, 0.15, 0.26, 0.34].forEach((t, i) => g?.tone(1050 + i * 170, 1050 + i * 170, {
        t, dur: 0.055, gain: 0.14 * v, type: 'square', filter: 'lowpass', f0: 2800,
      }));
    },
    explosion(e) {
      if (!allowed('explosion')) return;
      group({ x: e.x, prio: 3 })?.tone(150 * vary(0.06), 34, { dur: 0.5, gain: 0.85 })
        .noise({ dur: 0.55, gain: 0.7, filter: 'lowpass', f0: 3400, f1: 130 })
        .noise({ t: 0.05, dur: 0.28, gain: 0.16, filter: 'bandpass', f0: 2100, f1: 700, q: 3 });
      duck(0.4, 0.18);
    },
    death(e) {
      const g = group({ x: e.x, prio: 3 });
      g?.tone(520, 48, { dur: 0.7, gain: 0.34, type: 'sawtooth', filter: 'lowpass', f0: 1900, f1: 200 });
      g?.tone(120, 32, { dur: 0.6, gain: 0.7 });
      g?.noise({ dur: 0.7, gain: 0.5, filter: 'bandpass', f0: 1500, f1: 160 });
      [0.12, 0.21, 0.33].forEach((t, i) => g?.tone(900 - i * 190, 620 - i * 150, { t, dur: 0.07, gain: 0.13, type: 'triangle' }));
      duck(0.25, 0.35);
    },
    roundStart() {
      if (allowed('roundStart')) chime([62, 69], { gap: 0.16, dur: 0.32, gain: 0.26 });
    },
    go() {
      group({ prio: 3 })?.tone(hz(74), hz(74), { dur: 0.42, hold: 0.1, gain: 0.3, type: 'triangle' })
        .tone(hz(81), hz(81), { dur: 0.36, hold: 0.1, gain: 0.18, type: 'triangle' })
        .tone(130, 50, { dur: 0.22, gain: 0.6 });
    },
    // The death on the same tick gets to speak first.
    roundOver(e, state, humans) {
      const o = { gap: 0.11, dur: 0.38, gain: 0.26, at: 0.45 };
      if (e.winner < 0) chime([64, 63, 64], o);
      else if (humans.length === 1 && e.winner !== humans[0]) chime([65, 62, 57], { ...o, gap: 0.17 });
      else chime([62, 66, 69, 74], o);
    },
    matchOver(e, state, humans) {
      const lost = humans.length === 1 && e.winner !== humans[0];
      chime(lost ? [62, 60, 57, 53, 50] : [62, 66, 69, 74, 69, 74, 78], { gap: lost ? 0.22 : 0.13, dur: 0.6, gain: 0.28 });
      if (!lost) [62, 69, 78].forEach((n) => group({ prio: 3, at: 0.95 })?.tone(hz(n), hz(n), { dur: 1.3, attack: 0.02, hold: 0.3, gain: 0.13, type: 'triangle' }));
    },
    meltdown() {
      const g = group({ prio: 3 });
      [0, 0.36, 0.72].forEach((t) => {
        g?.tone(208, 311, { t, dur: 0.32, attack: 0.03, hold: 0.22, gain: 0.24, type: 'sawtooth', filter: 'lowpass', f0: 1500 });
        g?.tone(211, 315, { t, dur: 0.32, attack: 0.03, hold: 0.22, gain: 0.16, type: 'square', filter: 'lowpass', f0: 1000 });
      });
    },
    swap(e, state) {
      killWhere((g) => g.tag === 'fuse' || g.tag === 'riser'); // the sim resets every fuse
      gliss(state);
    },
    swapEnd(e, state) {
      const root = ROOT + 12 + keyOf(state.swapCount);
      const g = group({ prio: 4 });
      g?.tone(190, 41, { dur: 0.42, gain: 0.95 });
      g?.noise({ dur: 0.09, gain: 0.4, filter: 'lowpass', f0: 2600, f1: 300 });
      [12, 19, 24].forEach((n) => g?.tone(hz(root + n), hz(root + n), { dur: 0.5, gain: 0.14, type: 'triangle' }));
      duck(0.35, 0.14);
    },
  };

  function swapTick(mark) {
    const f = [0, 1320, 1050, 880][mark];
    group({ prio: 4 })?.tone(f, f * 0.94, { dur: 0.1, gain: 0.34 + 0.05 * (3 - mark) })
      .tone(f * 2.7, f * 2.5, { dur: 0.03, gain: 0.13 })
      .tone(f / 4, f / 6, { dur: 0.09, gain: 0.3 });
  }

  function riser(left) {
    const from = 1 - left / RISER; // pick up part-way after a pause
    group({ prio: 4, tag: 'riser' })
      ?.noise({ dur: left, swell: true, gain: 0.22, filter: 'bandpass', f0: 400 * 9 ** from, f1: 3600, q: 1.4 })
      .tone(110 * 4 ** from, 440, { dur: left, swell: true, gain: 0.15, type: 'sawtooth', filter: 'lowpass', f0: 500, f1: 2200 });
  }

  /** Each pilot is a voice that travels, in pitch and across the stereo field, to its new body. */
  function gliss(state) {
    if (active('gliss')) return;
    const left = state.phaseT, from = 1 - left / RULES.swapFreeze;
    if (left < 0.15) return;
    const key = ROOT + 24 + keyOf(state.swapCount);
    for (const p of state.pilots) {
      const up = (p.id + state.swapCount) % 2 === 1;
      const lo = hz(key - 5), hi = hz(key + 24);
      const [a, b] = up ? [lo, hi] : [hi, lo];
      const g = group({
        prio: 4, tag: 'gliss', panTime: left,
        x: state.bodies[1 - p.body].x, panTo: panOf(state.bodies[p.body].x),
      });
      if (!g) continue;
      const o = { dur: left + 0.06, glide: left, attack: 0.03, hold: left * 0.85 };
      const start = a * (b / a) ** from;
      if (p.id === 0) g.tone(start, b, { ...o, gain: 0.34, type: 'triangle' }).tone(start * 1.006, b * 1.006, { ...o, gain: 0.14 });
      else g.tone(start, b, { ...o, gain: 0.2, type: 'sawtooth', filter: 'lowpass', f0: 1500 }).tone(start * 0.994, b * 0.994, { ...o, gain: 0.14 });
    }
  }

  function playUi(name) {
    if (!allowed('ui')) return;
    const g = () => group({ bus: nodes.ui, prio: 3 });
    const o = { type: 'triangle', gain: 0.2 };
    if (name === 'move') g()?.tone(620, 600, { ...o, dur: 0.05 });
    else if (name === 'select') g()?.tone(hz(74), hz(74), { ...o, dur: 0.09 }).tone(hz(81), hz(81), { ...o, t: 0.06, dur: 0.16 });
    else if (name === 'back') g()?.tone(hz(76), hz(76), { ...o, dur: 0.08 }).tone(hz(69), hz(69), { ...o, t: 0.06, dur: 0.14 });
    else if (name === 'pause') g()?.tone(hz(69), hz(69), { ...o, dur: 0.1 }).tone(hz(69), hz(69), { ...o, t: 0.12, dur: 0.14 });
  }

  // --- music --------------------------------------------------------------
  function setMode(mode) {
    if (music.mode === mode) return false;
    music.mode = mode;
    const now = ctx.currentTime;
    killWhere((g) => g.isMusic && (g.start > now || g.tag === 'pad'));
    if (mode === 'calm') Object.assign(music, { step: 0, next: now + 0.12, dur: 0.125, total: Infinity });
    return true;
  }

  function followSim(state) {
    const now = ctx.currentTime;
    music.seen = now;
    music.swaps = state.swapCount;
    music.melt = state.meltdown;
    music.pulse = state.phase === 'countdown';
    if (state.phase !== 'live') { setMode(state.phase === 'swapping' ? 'freeze' : 'calm'); return; }
    const entered = setMode('live');
    music.dur = 60 / (state.meltdown ? 144 : 120) / 4;
    music.total = Math.round(state.swapLen / music.dur);
    const pos = (state.swapLen - state.swapT) / music.dur; // where the sim says we are
    if (entered || Math.abs(music.step - pos) > 4 || music.next < now) {
      music.step = Math.max(0, Math.ceil(pos - 0.2));
      music.next = now + Math.max(0.004, (music.step - pos) * music.dur);
    } else {
      const want = now + (music.step - pos) * music.dur;
      if (Math.abs(want - music.next) > 0.045) music.next = Math.max(now + 0.004, want);
    }
  }

  function pump() {
    if (!ready() || paused) return;
    const now = ctx.currentTime;
    if (music.mode !== 'calm' && now - music.seen > STALE) { music.melt = false; setMode('calm'); }
    if (now - music.seen > STALE) music.pulse = false;
    if (music.mode === 'freeze' || music.mode === 'off') return;
    if (music.next < now) { // fell behind: skip what was missed, never catch up
      const missed = Math.ceil((now - music.next) / music.dur);
      music.step += missed;
      music.next += missed * music.dur;
    }
    while (music.next < now + LOOKAHEAD && music.step < music.total) {
      const at = Math.max(0, music.next - now);
      if (music.mode === 'live') liveStep(music.step, at);
      else calmStep(music.step, at);
      music.step += 1;
      music.next += music.dur;
    }
  }

  const note = (at, opts) => group({ bus: nodes.duck, pan: 0, at, ...opts });

  function pluck(at, midi, gain, pan, dur = 0.28) { // marimba-ish
    note(at, { pan }).tone(hz(midi), hz(midi), { dur, gain }).tone(hz(midi + 24), hz(midi + 24), { dur: dur * 0.25, gain: gain * 0.35 });
  }

  function kick(g, gain) { g.tone(120, 46, { dur: 0.17, glide: 0.08, gain }); }

  function calmStep(step, at) {
    const i = step % 32, key = ROOT + keyOf(music.swaps), scale = SCALES[music.swaps % 2];
    if (i === 0) {
      const pad = note(at, { tag: 'pad' });
      for (const n of [12, 19, 24 + scale[1]]) pad.tone(hz(key + n), hz(key + n), { dur: 3.95, attack: 0.9, hold: 2.2, gain: 0.028, type: 'triangle' });
    }
    if (CALM[i] !== undefined) {
      const d = CALM[i] + (step % 64 >= 32 ? 1 : 0);
      pluck(at, key + 36 + degree(scale, d), 0.05, i % 4 ? 0.3 : -0.3, 0.5);
    }
    if (music.pulse && i % 4 === 0) kick(note(at), 0.09);
  }

  function liveStep(step, at) {
    const i = step % 16, bar = Math.floor(step / 16), p = step / music.total, melt = music.melt;
    const side = music.swaps % 2, key = ROOT + keyOf(music.swaps);
    const scale = melt ? MELT_SCALE : SCALES[side];
    const layer = (from) => (melt ? 1 : clamp((p - from) / 0.12, 0, 1)); // fades each layer in

    const drums = note(at);
    const four = melt || p >= 0.6;
    if (four ? i % 4 === 0 : i === 0 || i === 6 || i === 10) kick(drums, i === 0 ? 0.2 : 0.16);
    if (i % 2 === 0 || layer(0.6)) {
      drums.noise({ dur: 0.035, gain: (i % 4 === 2 ? 0.045 : 0.024) * (i % 2 ? layer(0.6) : 1), filter: 'highpass', f0: 6000 });
    }
    const clap = layer(0.2);
    if (clap && (i === 4 || i === 12)) drums.noise({ dur: 0.09, gain: 0.09 * clap, filter: 'bandpass', f0: 1500, q: 0.8 });
    const fill = step >= music.total - 8; // tom run into the swap
    if (fill) drums.tone(150 + 22 * (8 - music.total + step), 90, { dur: 0.12, gain: 0.1 });

    const bass = (melt ? BASS_MELT : BASS[side])[i];
    if (bass !== undefined) {
      const f = hz(key + bass);
      note(at).tone(f, f, { dur: 0.2, hold: 0.06, gain: 0.15, type: 'triangle' })
        .tone(f * 2, f * 2, { dur: 0.13, gain: 0.045, type: 'sawtooth', filter: 'lowpass', f0: 900, f1: 250 });
    }

    const pots = layer(0.15), pot = POTS[side ? 15 - i : i]; // clay pots, mirrored too
    if (pots && pot !== undefined) {
      const f = hz(key + 24 + degree(scale, pot));
      note(at, { pan: pot % 2 ? 0.35 : -0.35 }).tone(f * 1.25, f, { dur: 0.09, glide: 0.03, gain: 0.07 * pots });
    }

    const lead = layer(0.38), d = LEAD[i];
    if (lead && d !== undefined) {
      const deg = (side ? 4 - d : d) + LEAD_SHIFT[bar % 5];
      pluck(at, key + 36 + degree(scale, deg), 0.075 * lead, side ? 0.3 : -0.3);
      if (melt || p > 0.78) pluck(at, key + 48 + degree(scale, deg), 0.035, side ? -0.3 : 0.3, 0.15);
    }

    const stab = layer(0.58);
    if (stab && (i === 2 || i === 10 || (melt && i === 14))) {
      const g = note(at);
      for (const n of [0, 2, 3]) {
        const f = hz(key + 24 + degree(scale, n));
        g.tone(f, f, { dur: 0.11, gain: 0.03 * stab, type: 'sawtooth', filter: 'lowpass', f0: 1800, f1: 500 });
      }
    }
  }

  // --- public -------------------------------------------------------------
  /** Sound is never worth stopping the game for. */
  function guard(fn) {
    return (...args) => { try { fn(...args); } catch { /* stay silent */ } };
  }

  return {
    /** Call from a user gesture; safe to call on every one. */
    unlock: guard(() => {
      if (!ctx) build();
      wake();
    }),

    onEvents: guard((state, events, { humans = [0] } = {}) => {
      if (!ready() || paused) return;
      for (const e of events) if (Object.hasOwn(effects, e.type)) effects[e.type](e, state, humans);
    }),

    /** Every frame. With no state (menus) the calm music carries on by itself. */
    update: guard((state) => {
      if (!ready() || paused) return;
      if (state) {
        const mark = ticker(state);
        if (mark) swapTick(mark);
        const { phase, phaseT, swapT } = state;
        // The very first roundStart is emitted before anyone is listening.
        if (phase === 'countdown' && phaseT > RULES.countdown - 0.5 && (prevPhase !== phase || phaseT > prevPhaseT)) effects.roundStart();
        prevPhase = phase; prevPhaseT = phaseT;
        if (phase === 'live' && swapT <= RISER && swapT > 0.25 && !active('riser')) riser(swapT);
        if (phase === 'swapping') gliss(state);
        else if (phase !== 'live') killWhere((g) => g.tag === 'riser' || g.tag === 'gliss');
        followSim(state);
      }
      pump();
    }),

    setVolume: guard((v = {}) => {
      for (const k of ['sfx', 'music']) {
        if (!Number.isFinite(v[k])) continue;
        volume[k] = clamp(v[k], 0, 1);
        nodes?.[k].gain.setTargetAtTime((k === 'music' ? MUSIC_TRIM : 1) * level(volume[k]), ctx.currentTime, 0.02);
      }
    }),

    /** Silences game sound and music; ui() still plays. Unpause when leaving to a menu. */
    setPaused: guard((on) => {
      if (paused === !!on) return;
      paused = !!on;
      if (!ctx) return;
      if (paused) killWhere((g) => g.bus !== nodes.ui);
      else { music.mode = 'off'; music.seen = ctx.currentTime; } // next update() or pump() starts a fresh grid
    }),

    /** 'move' | 'select' | 'back' | 'pause' */
    ui: guard((name) => {
      if (!ctx) return;
      if (ready()) playUi(name);
      else { pendingUi = { name, at: Date.now() }; wake(); }
    }),
  };
}
