// Ties everything together: the fixed-step loop, screens, settings and tips.
import { DT, WORLD } from './config.js';
import { createMatch, step } from './sim.js';
import { createBot } from './bot.js';
import { createRenderer } from './render.js';
import { createAudio } from './audio.js';
import { bufferFreeze, createInput } from './input.js';
import * as net from './lan.js';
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
    rematch: () => (match.mode === 'lan' ? againLan() : start(match.mode, match.level)),
    lan: openLan, lanHost: hostLan, lanJoin: searchLan, lanVisit: () => connectLan(), lanConnect: connectLan, lanClosed,
    menu: toMenu, pause: () => pause(), resume: () => resume(),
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
  if (mode === 'versus') newMatch({ mode, humans: [0, 1], names: ['Player 1', 'Player 2'] });
  else newMatch({ mode: 'solo', level, humans: [0], names: ['You', 'Computer'] });
  begin();
}

/** Bring the current match on screen, whoever set it up. */
function begin() {
  tips.clear();
  ui.show('playing');
  input.setMode(match.mode === 'versus' ? 'versus' : 'solo');
  input.setActive(true);
  canvas.focus({ preventScroll: true });
  audio.unlock();
  audio.setPaused(false);
  renderer.resize();
}

function pause({ remote = false } = {}) {
  if (ui.screen !== 'playing' || match.state.phase === 'matchOver') return;
  const online = match.mode === 'lan';
  if (online && !remote) link.send({ t: 'pause', on: true });
  ui.setPause({ title: remote ? 'The other player paused' : 'Paused', restart: !online });
  ui.show('paused');
  input.setActive(false);
  audio.setPaused(true);
  audio.ui('pause');
}

function resume({ remote = false } = {}) {
  if (match.mode === 'lan' && !remote) link.send({ t: 'pause', on: false });
  // The other player can resume while our Settings lie on top of the pause menu.
  if (ui.screen !== 'paused') return;
  ui.show('playing');
  input.setActive(true);
  canvas.focus({ preventScroll: true });
  audio.setPaused(false);
  clock = 0;
}

function toMenu() {
  leaveLan();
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
  if (match.mode === 'lan' && !link.host) { guestTick(); return; }
  const { state, brains } = match;
  step(state, brains.map((bot, pilot) => (bot ? bot.think(state) : input.read(state, pilot))));
  if (match.mode === 'lan') link.send(net.packState(state, match.number));
  present();
}

/** Show and sound what this tick's state brought. */
function present() {
  const { state, humans, demo } = match;
  const { events } = state;
  if (events.length) {
    renderer.onEvents(state, events);
    if (!demo) audio.onEvents(state, events, { humans });
  }
  if (humans.length === 1) {
    const tip = settings.tips ? tips.update(state, events, DT, { pilot: humans[0], device: input.device }) : null;
    ui.setTip(state.phase === 'roundOver' || state.phase === 'matchOver' ? null : tip);
  }
}

// ---- LAN ---------------------------------------------------------------------
const role = net.lanRole();
let link = null;       // the connection, from the first knock to leaving
let playback = null;   // guest: states received and not yet shown
let searching = 0;     // which search is current; an old one stops when this moves on
let lanMatches = 0;

function openLan() { ui.lan.show(role === 'visitor' ? 'visit' : 'choose'); }

function leaveLan() {
  searching += 1;
  if (!link) return;
  const wasHost = link.host;
  link.leave();
  link = null;
  if (wasHost) net.closeHost();
}

function lanClosed() { if (match.mode !== 'lan') leaveLan(); }

async function hostLan() {
  leaveLan();
  const mine = searching;
  ui.lan.show('host');
  try {
    const info = await net.openHost();
    if (mine !== searching) { net.closeHost(); return; }
    ui.lan.hosting(info);
    connect({ host: true });
  } catch { if (mine === searching) ui.lan.show('choose', 'Could not open a game on this PC. Another program may be using its port.'); }
}

async function searchLan() {
  leaveLan();
  const mine = searching;
  ui.lan.games(null);
  ui.lan.show('join');
  while (mine === searching) {
    let list = [];
    try { list = await net.findGames(); } catch { /* try again */ }
    if (mine !== searching) return;
    ui.lan.games(list);
    await new Promise((r) => setTimeout(r, 1200));
  }
}

function connectLan(peer) {
  leaveLan();
  ui.lan.status('Connecting');
  connect({ host: false, peer });
}

function connect({ host, peer }) {
  const me = net.createLink({
    host, peer,
    on: {
      ready() { if (link === me && host) startLan(); },
      message(msg) { if (link === me) heard(msg); },
      closed(why) {
        if (link !== me) return;
        const wasPlaying = match.mode === 'lan';
        leaveLan();
        if (wasPlaying) toMenu();
        ui.lan.show(role === 'visitor' ? 'visit' : 'choose', why);
      },
    },
  });
  link = me;
}

/** Host only: a fresh match, or the next one. */
function startLan() {
  newMatch({ mode: 'lan', humans: [0], names: ['You', 'Opponent'], number: ++lanMatches });
  const queue = net.createInputQueue(), freeze = {};
  match.queue = queue;
  match.brains[1] = {
    think(state) {
      const i = queue.next();
      // The guest sees the swap a moment late, so catch taps that arrive during it here.
      return { ...i, dash: bufferFreeze(freeze, 'dash', i.dash, state.phase), mine: bufferFreeze(freeze, 'mine', i.mine, state.phase) };
    },
  };
  begin();
}

function againLan() { if (link?.host) startLan(); else link?.send({ t: 'again' }); }

function heard(msg) {
  if (msg.t === 'pause') {
    if (!msg.on) resume({ remote: true });
    else if (ui.screen === 'playing' && match.mode === 'lan' && match.state.phase !== 'matchOver') pause({ remote: true });
    else if (match.mode !== 'lan' || match.state.phase === 'matchOver') link.send({ t: 'pause', on: false });
  } else if (link.host) {
    if (msg.t === 'input') match.queue?.push(net.unpackInput(msg));
    else if (msg.t === 'again' && match.state.phase === 'matchOver') startLan();
  } else if (msg.t === 'state' && msg.s) {
    if (match.mode !== 'lan' || match.number !== msg.match) {
      match = { state: net.unpackState(null, msg), brains: [], doneT: 0, demo: false, mode: 'lan', humans: [1], names: ['Opponent', 'You'], number: msg.match };
      playback = net.createPlayback();
      clock = 0;
      begin();
    }
    playback.push(msg);
  }
}

function guestTick() {
  const { state } = match;
  link.send(net.packInput(input.read(state, 1)));
  const due = playback.next();
  if (!due.length) {
    // Nothing new: hold still rather than replay the last step.
    for (const b of [...state.bodies, ...state.bullets]) { b.px = b.x; b.py = b.y; }
    return;
  }
  for (const msg of due) { net.unpackState(state, msg); present(); }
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
window.addEventListener('blur', () => { if (match.mode !== 'lan') pause(); });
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

ui.lan.enable(role);
if (role === 'app') net.holdWindow();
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
