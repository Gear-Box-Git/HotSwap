import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudio, createSwapTicker } from '../src/audio.js';
import { createMatch, step, NO_INPUT } from '../src/sim.js';
import { DT, RULES } from '../src/config.js';

const idle = [NO_INPUT, NO_INPUT];

// Just enough of an AudioContext: nodes are inert, sources end when stop() is due.
function fakeAudio({ state = 'running', resume = () => Promise.resolve() } = {}) {
  const log = { contexts: 0, starts: [], sources: new Set(), live: 0 };
  class Ctx {
    constructor() {
      log.contexts += 1; log.ctx = this;
      Object.assign(this, { state, currentTime: 0, sampleRate: 8000, destination: {} });
    }
    resume() { return resume(this); }
    suspend() { return Promise.resolve(); }
    createBuffer(c, n) { const d = new Float32Array(n); return { getChannelData: () => d }; }
  }
  const param = () => {
    const check = (v, t) => { assert.ok(Number.isFinite(v) && Number.isFinite(t) && t >= 0, `bad automation ${v} at ${t}`); };
    const p = { value: 0, first: undefined, linearRampToValueAtTime: check };
    p.setValueAtTime = (v, t) => { check(v, t); p.first ??= v; };
    p.exponentialRampToValueAtTime = (v, t) => { check(v, t); assert.ok(v > 0); };
    p.setTargetAtTime = (v, t, k) => { check(v, t); assert.ok(k > 0); };
    return p;
  };
  for (const kind of ['Gain', 'WaveShaper', 'DynamicsCompressor', 'BiquadFilter', 'StereoPanner', 'Oscillator', 'BufferSource']) {
    Ctx.prototype[`create${kind}`] = function create() {
      const n = { kind, connected: false };
      for (const k of ['gain', 'frequency', 'Q', 'pan', 'threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = param();
      n.connect = () => { if (!n.connected) { n.connected = true; log.live += 1; } };
      n.disconnect = () => { if (n.connected) { n.connected = false; log.live -= 1; } };
      n.start = (t) => { log.starts.push({ t, f: n.frequency.first }); log.sources.add(n); };
      n.stop = (t) => { n.stopAt = t; };
      return n;
    };
  }
  log.advance = (dt) => {
    log.ctx.currentTime += dt;
    for (const n of log.sources) if (n.stopAt <= log.ctx.currentTime) { log.sources.delete(n); n.onended(); }
  };
  return { Ctx, log };
}

const TICK_OVERTONE = { 3: 880 * 2.7, 2: 1050 * 2.7, 1: 1320 * 2.7 };
const ticksIn = (starts) => starts.flatMap(({ f }) => Object.keys(TICK_OVERTONE).filter((k) => TICK_OVERTONE[k] === f).map(Number));

function frame(audio, log, s, inputs = idle) {
  step(s, inputs);
  log.advance(DT);
  audio.onEvents(s, s.events, { humans: [0] });
  audio.update(s, DT);
}

test('without an AudioContext every call is a no-op', () => {
  const a = createAudio();
  const s = createMatch();
  a.setVolume({ sfx: 0.5, music: 0.5 }); a.unlock(); a.unlock();
  a.onEvents(s, s.events, { humans: [0] }); a.update(s, DT); a.update(null, DT);
  a.setPaused(true); a.setPaused(false); a.ui('move');
});

test('a throwing or refusing AudioContext is survived', async () => {
  let made = 0;
  const bad = createAudio({ AudioContextClass: class { constructor() { made += 1; throw new Error('no'); } } });
  for (let i = 0; i < 6; i++) bad.unlock();
  assert.equal(made, 3, 'gives up after three attempts');

  const { Ctx, log } = fakeAudio({ state: 'suspended', resume: () => Promise.reject(new Error('gesture needed')) });
  const a = createAudio({ AudioContextClass: Ctx });
  const s = createMatch();
  a.unlock(); a.ui('select');
  for (let i = 0; i < 60; i++) { step(s, idle); a.onEvents(s, s.events, { humans: [0] }); a.update(s, DT); }
  await Promise.resolve();
  assert.equal(log.starts.length, 0, 'nothing is queued on a stopped clock');
});

test('nothing is created before unlock', () => {
  const { Ctx, log } = fakeAudio();
  const a = createAudio({ AudioContextClass: Ctx });
  const s = createMatch();
  a.setVolume({ sfx: 1 }); a.ui('move'); a.update(s, DT); a.onEvents(s, s.events, {});
  assert.equal(log.contexts, 0);
});

test('swap ticker: 3, 2, 1 once before every swap, meltdown and new matches included', () => {
  const next = createSwapTicker();
  let s = createMatch();
  const run = (swaps) => {
    const out = [];
    let done = 0;
    while (done < swaps) {
      step(s, idle);
      const t = s.swapT;
      for (let i = 0; i < 3; i++) { // several frames per tick, or paused
        const m = next(s);
        if (m) { out.push(m); assert.ok(Math.abs(t - m) <= DT + 1e-6, `mark ${m} at ${t}`); }
      }
      if (s.events.some((e) => e.type === 'swap')) done += 1;
    }
    return out;
  };
  const expected = (n) => Array.from({ length: n }, () => [3, 2, 1]).flat();
  assert.deepEqual(run(7), expected(7));
  while (s.swapT > 1.5 || s.phase !== 'live') { step(s, idle); next(s); }
  s = createMatch(); // abandoned part-way through a countdown
  assert.deepEqual(run(1), expected(1));
});

test('swap ticker drops marks it learns about late', () => {
  const next = createSwapTicker();
  const at = (swapT) => next({ phase: 'live', round: 1, swapCount: 0, tick: 1, swapT });
  assert.equal(at(2.4), 0);
  assert.equal(at(2.4), 0);
  assert.equal(at(1.98), 2);
  assert.equal(at(0.99), 1);
  assert.equal(next({ phase: 'swapping', round: 1, swapCount: 1, tick: 2, swapT: 3 }), 0);
});

test('a played match ticks once per mark and releases its nodes', () => {
  const { Ctx, log } = fakeAudio();
  const a = createAudio({ AudioContextClass: Ctx });
  a.unlock();
  const base = log.live;
  const s = createMatch();
  let peak = 0;
  for (let i = 0; i < 60 * 40; i++) {
    const press = i % 50 < 25;
    frame(a, log, s, [
      { mx: Math.sin(i / 40), my: 0, aim: i / 30, fire: true, dash: press, mine: press },
      { mx: 0, my: Math.sin(i / 50), aim: -i / 25, fire: true, dash: !press, mine: !press },
    ]);
    if (i % 400 === 399) { // pausing must neither repeat a tick nor pile up music
      a.setPaused(true);
      log.advance(5);
      const before = log.starts.length;
      a.update(s, DT); a.onEvents(s, [{ type: 'go' }], {});
      assert.equal(log.starts.length, before);
      assert.ok(log.live <= base, 'pause clears every sound');
      a.setPaused(false);
      a.update(s, DT);
      assert.ok(log.starts.length - before < 30, 'no catch-up burst');
    }
    peak = Math.max(peak, log.live - base);
  }
  assert.ok(peak < 400, `peak ${peak} nodes`);
  const ticks = ticksIn(log.starts);
  assert.ok(ticks.length >= 3);
  ticks.forEach((m, i) => { if (ticks[i - 1] === m) assert.fail(`mark ${m} repeated`); });
  assert.ok(s.swapCount || s.round > 1, 'the match got somewhere');
  a.setPaused(true);
  log.advance(5);
  assert.equal(log.live, base);
});

test('music stays on the sim clock: every swapEnd restarts the grid', () => {
  const { Ctx, log } = fakeAudio();
  const a = createAudio({ AudioContextClass: Ctx });
  a.setVolume({ sfx: 1, music: 1 });
  a.unlock();
  const s = createMatch();
  const seconds = RULES.countdown + 3 * (RULES.swapEvery + RULES.swapFreeze);
  const counts = [];
  for (let t = 0, n = 0; t < seconds; t += DT) {
    n = log.starts.length;
    frame(a, log, s);
    if (s.phase === 'live') counts.push(log.starts.length - n);
    for (const x of log.starts.slice(n)) assert.ok(x.t >= log.ctx.currentTime - 1e-9 && x.t < log.ctx.currentTime + 4.5);
  }
  assert.ok(Math.max(...counts) < 45, `burst of ${Math.max(...counts)}`);
});
