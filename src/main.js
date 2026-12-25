// Ties everything together: the fixed-step loop, screens, settings and tips.
import { DT, WORLD } from './config.js';
import { createMatch, step } from './sim.js';
import { createBot } from './bot.js';
import { createRenderer } from './render.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';
import { createTips } from './tips.js';
import { createUI } from './ui.js';
import { loadSettings, saveSettings } from './ui-store.js';

const MAX_CATCH_UP = 0.1;  // seconds of sim per frame at most; a long stall is dropped
const OVER_DELAY = 0.8;    // let the last frame land before the result card
const DEMO_REST = 2.5;

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas);
const audio = createAudio();
const input = createInput(canvas, renderer);
const settings = loadSettings();
const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');
const coarse = matchMedia('(pointer: coarse)');

const reduced = () => settings.reducedMotion ?? systemMotion.matches;

let match = null;  // { state, brains, humans, names, mode, level, demo, doneT }
let matches = Math.floor(Math.random() * 3); // which arena comes first
let clock = 0;     // unspent frame time

const tips = createTips({
  seen: settings.seen,
  onSeen: (seen) => { settings.seen = seen; saveSettings(settings); },
});

const ui = createUI({
  settings,
  onChange(key) { saveSettings(settings); applySettings(key); },
  sound: (name) => { audio.unlock(); audio.ui(name); },
  actions: {
    solo: () => start('solo', settings.level),
    duel: () => start('versus'),
    rematch: () => start(match.mode, match.level),
    menu: toMenu, pause, resume,
  },
});

function applySettings() {
  audio.setVolume({ sfx: settings.sfx, music: settings.music });
  document.documentElement.dataset.motion = reduced() ? 'reduced' : 'full';
  ui.syncSettings(reduced());
}

function newMatch(extra) {
  const seed = (Math.random() * 2 ** 31) | 0;
  const state = createMatch({ mapOffset: matches++ % 3 });
  const brains = [0, 1].map((pilot) => (extra.humans.includes(pilot) ? null
    : createBot({ pilot, level: extra.level ?? 'normal', seed: seed + pilot })));
  match = { state, brains, doneT: 0, demo: false, ...extra };
  clock = 0;
  renderer.onEvents(state, state.events);
}

function startDemo() {
  newMatch({ humans: [], names: ['Yellow', 'Blue'], mode: 'demo', level: 'normal', demo: true });
}

function start(mode = 'solo', level = settings.level) {
  const solo = mode !== 'versus';
  newMatch(solo
    ? { mode: 'solo', level, humans: [0], names: ['You', 'Computer'] }
    : { mode: 'versus', humans: [0, 1], names: ['Player 1', 'Player 2'] });
  tips.clear();
  ui.show('playing');
  input.setMode(solo ? 'solo' : 'versus');
  input.setActive(true);
  canvas.focus({ preventScroll: true });
  audio.unlock();
  audio.setPaused(false);
  renderer.resize();
}

function pause() {
  if (ui.screen !== 'playing' || match.state.phase === 'matchOver') return;
  ui.show('paused');
  input.setActive(false);
  audio.setPaused(true);
  audio.ui('pause');
}

function resume() {
  if (ui.screen !== 'paused') return;
  ui.show('playing');
  input.setActive(true);
  canvas.focus({ preventScroll: true });
  audio.setPaused(false);
  clock = 0;
}

function toMenu() {
  input.setActive(false);
  ui.setTip(null);
  startDemo();
  ui.show('title');
  audio.setPaused(false);
}

function finish() {
  input.setActive(false);
  ui.setTip(null);
  const { state, names, humans, level } = match;
  ui.result({ names, humans, level, score: state.score, winner: state.score[0] > state.score[1] ? 0 : 1, pilots: state.pilots });
  ui.show('over');
}

function tick() {
  const { state, brains, humans, demo } = match;
  step(state, brains.map((bot, pilot) => (bot ? bot.think(state) : input.read(state, pilot))));
  const { events } = state;
  if (events.length) {
    renderer.onEvents(state, events);
    if (!demo) audio.onEvents(state, events, { humans });
  }
  if (match.mode === 'solo') {
    const tip = settings.tips ? tips.update(state, events, DT, { pilot: 0, device: input.device }) : null;
    ui.setTip(state.phase === 'roundOver' || state.phase === 'matchOver' ? null : tip);
  }
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(MAX_CATCH_UP, Math.max(0, (now - last) / 1000));
  last = now;

  const pads = input.pads();
  if (pads.length !== frame.pads) {
    if (pads.length < frame.pads) pause(); // someone's gamepad dropped out
    frame.pads = pads.length;
    ui.setPadCount(pads.length);
  }
  ui.pollPads(pads, dt);

  const running = ui.screen !== 'paused';
  if (running) {
    clock += dt;
    while (clock >= DT) { clock -= DT; tick(); }
    if (match.state.phase === 'matchOver') {
      match.doneT += dt;
      if (match.demo) { if (match.doneT > DEMO_REST) startDemo(); }
      else if (ui.screen === 'playing' && match.doneT > OVER_DELAY) finish();
    }
  }
  const calm = reduced();
  renderer.draw(match.state, {
    alpha: clock / DT, dt: running ? dt : 0, humans: match.humans, names: match.names,
    reducedMotion: calm, shake: settings.shake && !calm ? 1 : 0,
  });
  if (frame.demo !== match.demo) { frame.demo = match.demo; placeTip(); } // the arena sits differently behind the menu
  audio.update(match.demo || ui.screen === 'over' ? null : match.state, dt);
  ui.tick(dt, calm);
}
frame.pads = -1;

function resize() {
  renderer.resize();
  placeTip();
}

function placeTip() {
  const a = renderer.worldToScreen(0, WORLD.h), b = renderer.worldToScreen(WORLD.w, WORLD.h);
  const scale = (b.x - a.x) / WORLD.w;
  ui.placeTip((a.x + b.x) / 2, a.y - 16 * scale, scale);
}

window.addEventListener('resize', resize);
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
window.addEventListener('keydown', (e) => {
  if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
    if (ui.screen === 'playing') { e.preventDefault(); pause(); }
    else if (ui.topDialog === 'paused' && e.code === 'KeyP') resume();
  }
});
for (const type of ['pointerdown', 'keydown', 'touchend']) {
  window.addEventListener(type, () => audio.unlock(), { capture: true, passive: true });
}
systemMotion.addEventListener?.('change', applySettings);

if (coarse.matches) input.preferTouch();
applySettings();
startDemo();
ui.show('title');
resize();
// Browsers refuse focus to an embedded page nobody has touched yet; the first arrow key sets it instead.
if (document.hasFocus()) document.querySelector('[data-first]')?.focus({ preventScroll: true, focusVisible: false });
requestAnimationFrame(frame);

window.__hotswap = {
  get state() { return match.state; },
  get screen() { return ui.screen; },
  start,
};
