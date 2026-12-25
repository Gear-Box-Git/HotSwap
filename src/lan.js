// A match between two PCs. The host's page runs the only simulation; the guest
// sends inputs and draws what comes back. The desktop app relays the messages.
// The parts that need no browser are pure functions, tested in node.
import { MAPS } from './maps.js';
import { NO_INPUT } from './sim.js';

const round = (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);

/** The whole match as text. The arena travels as an index, the rest as it is. */
export function packState(state, match) {
  return JSON.stringify({ t: 'state', match, map: MAPS.indexOf(state.map), s: { ...state, map: undefined } }, round);
}

/** Merge a received state into `into`, keeping object identities the renderer tracks. */
export function unpackState(into, msg) {
  const { bodies, pilots, bullets, mines, ...rest } = msg.s;
  const target = into ?? { bodies: [{}, {}], pilots: [{}, {}], bullets: [], mines: [] };
  Object.assign(target, rest);
  target.map = MAPS[msg.map] ?? MAPS[0];
  bodies.forEach((b, i) => Object.assign(target.bodies[i], b));
  pilots.forEach((p, i) => Object.assign(target.pilots[i], p));
  const reuse = (old, next) => {
    const known = new Map(old.map((o) => [o.id, o]));
    return next.map((n) => Object.assign(known.get(n.id) ?? {}, n));
  };
  target.bullets = reuse(target.bullets, bullets);
  target.mines = reuse(target.mines, mines);
  return target;
}

export function packInput(i) {
  return { t: 'input', i: [i.mx, i.my, Number.isFinite(i.aim) ? i.aim : null, (i.fire ? 1 : 0) | (i.dash ? 2 : 0) | (i.mine ? 4 : 0)] };
}

const unit = (v) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
export function unpackInput(msg) {
  const [mx, my, aim, b] = Array.isArray(msg.i) ? msg.i : [];
  return { mx: unit(mx), my: unit(my), aim: Number.isFinite(aim) ? aim : NaN, fire: !!(b & 1), dash: !!(b & 2), mine: !!(b & 4) };
}

const MAX_WAITING = 4, SILENT_TICKS = 20;

/** The guest's inputs, one per tick. A burst is squeezed without losing a tap. */
export function createInputQueue() {
  let waiting = [], last = NO_INPUT, silent = 0;
  return {
    push(i) { waiting.push(i); },
    next() {
      if (!waiting.length) {
        // A short gap repeats what was held; a long one lets go of everything.
        if (++silent > SILENT_TICKS) last = { ...NO_INPUT, aim: NaN };
        return last;
      }
      silent = 0;
      let i = waiting.shift();
      while (waiting.length >= MAX_WAITING) {
        const n = waiting.shift();
        i = { ...n, fire: i.fire || n.fire, dash: i.dash || n.dash, mine: i.mine || n.mine };
      }
      return (last = i);
    },
  };
}

/**
 * Received states, played back one per tick. The cushion finds its own size: a
 * late packet leaves one more waiting, and anything still unused after a second is spent.
 */
export function createPlayback() {
  let waiting = [], low = Infinity, ticks = 0;
  return {
    push(s) { waiting.push(s); },
    clear() { waiting = []; low = Infinity; ticks = 0; },
    /** The states to show this tick, oldest first; usually one. */
    next() {
      let n = Math.min(1, waiting.length);
      if (waiting.length > 15) n = waiting.length - 2;
      low = Math.min(low, waiting.length - n);
      if (++ticks >= 60) {
        if (low > 0) n += 1;
        low = Infinity; ticks = 0;
      }
      return waiting.splice(0, n);
    },
  };
}

/** 'app' in the desktop app's own window, 'visitor' in a browser that opened the host's address, or null. */
export const lanRole = () => {
  const r = document.documentElement.dataset.lan;
  return r === 'app' || r === 'visitor' ? r : null;
};

/** Keep the desktop app alive while this window is. */
export function holdWindow() {
  const ws = new WebSocket(`ws://${location.host}/lan/window`);
  ws.onclose = () => setTimeout(holdWindow, 2000);
}

/**
 * One connection. `on` gets: ready() when both sides are in and agree on the
 * version, message(msg), and closed(why) once, only if it was not us who left.
 */
export function createLink({ host, peer = '', on }) {
  const build = document.documentElement.dataset.build ?? '';
  const ws = new WebSocket(`ws://${location.host}/lan/ws${peer ? `?peer=${encodeURIComponent(peer)}` : ''}`);
  let opened = false, ready = false, over = false;
  const end = (why) => {
    if (over) return;
    over = true;
    ws.close();
    if (why) on.closed(why);
  };
  const send = (msg) => { if (ws.readyState === 1) ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); };
  ws.onopen = () => { opened = true; };
  ws.onclose = () => end(ready ? 'The connection was lost.' : opened ? 'The other player closed the game.' : 'Could not connect. Check the address, and that the host is still waiting.');
  ws.onmessage = (e) => {
    if (over) return;
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.t === 'full') end('That game already has two players.');
    else if (msg.t === 'peer') { if (msg.on) send({ t: 'hello', build }); else end('The other player left.'); }
    else if (msg.t === 'hello') {
      if (msg.build !== build) end('You two have different versions of Hot Swap. Use the same file on both PCs.');
      else { ready = true; on.ready(); }
    } else if (ready) on.message(msg);
  };
  return { host, send, leave: () => end(null) };
}

const post = async (path) => {
  const r = await fetch(path, { method: 'POST' });
  if (!r.ok) throw new Error(await r.text());
  return r;
};
export const openHost = async () => (await post('./lan/host')).json();
export const closeHost = () => post('./lan/stop').catch(() => {});
export const findGames = async () => (await fetch('./lan/find')).json();
