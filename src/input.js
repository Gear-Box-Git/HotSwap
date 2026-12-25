// Keyboard, mouse, gamepad and touch, turned into one input object per pilot.
// The aiming maths and the held/stale bookkeeping are pure so node can test them.
import { BODY, DT } from './config.js';
import { angleDiff, lineBlocked } from './sim.js';

export const KEYS = {
  solo: [{
    left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'],
    fire: ['KeyF', 'KeyJ'], dash: ['Space', 'ShiftLeft', 'ShiftRight'], mine: ['KeyE', 'KeyG', 'KeyK'],
  }],
  versus: [{
    left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'],
    fire: ['KeyF'], dash: ['ShiftLeft', 'KeyH'], mine: ['KeyG'],
  }, {
    left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'],
    fire: ['Numpad1', 'Comma'], dash: ['Numpad3', 'Slash'], mine: ['Numpad2', 'Period'],
  }],
};
const MOVES = new Set(['left', 'right', 'up', 'down']);

export const PAD = { fire: [7, 5], dash: [6, 0], mine: [2, 4] };
const PAD_ACTIONS = [...PAD.fire, ...PAD.dash, ...PAD.mine];

const ASSIST_CONE = (35 * Math.PI) / 180;
const TURN_RATE = 22; // rad/s, for aim without a pointing device

/** Which pad drives which pilot: one pad is player 2's, two pads are one each. */
export function assignPads(mode, count) {
  if (mode === 'solo') return [count ? 0 : -1, -1];
  return count >= 2 ? [0, 1] : [-1, count ? 0 : -1];
}

/**
 * Seats during a match hold gamepad indices. A pad keeps its player when another
 * comes or goes; a new pad only takes a seat that is empty or whose pad is gone.
 */
export function claimSeats(seats, present) {
  const out = [...seats];
  for (const index of present) {
    if (out.includes(index)) continue;
    const free = [1, 0].find((i) => out[i] < 0 || !present.includes(out[i]));
    if (free !== undefined) out[free] = index;
  }
  return out;
}

/** Radial deadzone, rescaled so movement still starts from zero. */
export function stick(x = 0, y = 0, dead = 0.22) {
  const len = Math.hypot(x, y);
  if (len < dead) return { x: 0, y: 0, len: 0 };
  const out = Math.min(1, (len - dead) / (0.95 - dead));
  return { x: (x / len) * out, y: (y / len) * out, len: out };
}

/**
 * Aim without a mouse. `mem` is the pilot's memory: { body, round, base, aim }.
 * Aim follows movement; holding fire locks the base direction so you can strafe;
 * a visible opponent inside the cone pulls the aim onto them and carries the lock along.
 */
export function assistAim(mem, { state, pilot, mx, my, fire, dt = DT }) {
  const me = state.bodies[state.pilots[pilot].body];
  const foe = state.bodies[state.pilots[1 - pilot].body];
  const toFoe = Math.atan2(foe.y - me.y, foe.x - me.x);
  if (mem.body !== me.id || mem.round !== state.round) {
    // A new body looks from a new place, so the old direction means nothing. Face the opponent.
    mem.body = me.id;
    mem.round = state.round;
    mem.base = mem.aim = toFoe;
  }
  const moving = Math.hypot(mx, my) > 0.2;
  if (moving && !fire) mem.base = Math.atan2(my, mx);

  let want = mem.base;
  if (Math.abs(angleDiff(mem.base, toFoe)) <= ASSIST_CONE
    && !lineBlocked(state.map, me.x, me.y, foe.x, foe.y, 4)) {
    want = toFoe;
    if (fire) mem.base = toFoe;
  }
  const d = angleDiff(mem.aim, want), max = TURN_RATE * dt;
  mem.aim = Math.abs(d) <= max ? want : mem.aim + Math.sign(d) * max;
  return mem.aim;
}

/** Held state with two extras: a tap shorter than a tick still counts, and stale holds are ignored. */
export function createHeld() {
  const down = new Set(), tapped = new Set(), stale = new Set();
  return {
    down,
    press(k) { if (!down.has(k)) { down.add(k); tapped.add(k); } },
    release(k) { down.delete(k); stale.delete(k); },
    any(list) {
      let on = false;
      for (const k of list) {
        const tap = tapped.delete(k);
        if (!stale.has(k) && (tap || down.has(k))) on = true;
      }
      return on;
    },
    /** Ignore what is held now until it is let go. `keep` lists keys that stay live. */
    swallow(keep = new Set()) {
      tapped.clear();
      for (const k of down) if (!keep.has(k)) stale.add(k);
    },
    clear() { down.clear(); tapped.clear(); stale.clear(); },
  };
}

/**
 * The world holds still during a swap, and the sim only sees a press as an edge.
 * Hold presses made during the freeze back so they land on the first live tick.
 */
export function bufferFreeze(mem, name, held, phase) {
  const m = (mem[name] ??= { raw: false, out: false, want: false });
  const pressed = held && !m.raw;
  m.raw = held;
  const crossed = phase === 'swapping' && m.phase === 'live' && m.edge; // pressed on the swap tick itself
  m.phase = phase; m.edge = pressed;
  if (phase === 'swapping') {
    if (pressed || crossed) m.want = true;
    m.out = m.out && held && !pressed && !m.want;
    return m.out;
  }
  m.out = held || (m.want && phase === 'live');
  m.want = false;
  return m.out;
}

const readPads = () => {
  try {
    return [...(navigator.getGamepads?.() ?? [])]
      .filter((p) => p && p.connected && p.axes.length >= 4 && p.buttons.length >= 8);
  } catch { return []; }
};

const STICK_R = 52, FIRE_AT = 0.5, AIM_AT = 0.2;

export function createInput(canvas, renderer) {
  let mode = 'solo', active = false, device = 'keys', aimBy = 'keys';
  const keys = createHeld(), mouse = createHeld();
  const pointer = { x: 0, y: 0, seen: false };
  const padHeld = new Map(); // gamepad index -> held
  const pads = { list: [], seats: [-1, -1] };
  let mem = [{}, {}];

  const used = new Set();
  const moveKeys = new Set();
  for (const set of [...KEYS.solo, ...KEYS.versus]) {
    for (const [name, codes] of Object.entries(set)) {
      for (const c of codes) { used.add(c); if (MOVES.has(name)) moveKeys.add(c); }
    }
  }

  // ---- touch overlay ----
  const el = (cls, parent, tag = 'div') => {
    const n = document.createElement(tag);
    n.className = cls;
    parent.append(n);
    return n;
  };
  const overlay = el('touch', canvas.parentNode);
  overlay.setAttribute('aria-hidden', 'true');
  const makeStick = (side) => {
    const base = el(`stick stick-${side}`, overlay);
    return { base, knob: el('stick-knob', base), id: null, x: 0, y: 0, ox: 0, oy: 0 };
  };
  const sticks = { left: makeStick('left'), right: makeStick('right') };
  const makeButton = (name, label, art) => {
    const b = el(`touch-button touch-${name}`, overlay);
    b.innerHTML = `<svg viewBox="0 0 32 32" width="28" height="28">${art}</svg><span>${label}</span>`;
    return { el: b, name, id: null };
  };
  const buttons = [
    makeButton('dash', 'Dash', '<path d="M5 7l9 9-9 9M16 7l9 9-9 9" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>'),
    makeButton('mine', 'Mine', '<circle cx="16" cy="16" r="9" fill="currentColor"/><path d="M16 2v28M2 16h28M6 6l20 20M26 6L6 26" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="16" cy="16" r="3.5" fill="#ffe066"/>'),
  ];
  const touchHeld = createHeld();
  /** The buttons say whether they will do anything: mines held, dash recharging. */
  function showStock(state, pilot) {
    const p = state.pilots[pilot];
    const dash = Math.ceil((state.bodies[p.body].dashCd / BODY.dashCooldown) * 20) * 5;
    for (const [b, empty, text] of [[buttons[0], dash, 'Dash'], [buttons[1], p.charges ? 0 : 100, `Mine ${p.charges}`]]) {
      if (b.empty === empty && b.text === text) continue;
      b.empty = empty; b.text = text;
      b.el.style.setProperty('--empty', `${empty}%`);
      b.el.classList.toggle('spent', empty > 0);
      b.el.lastChild.textContent = text;
    }
  }

  function setDevice(d) {
    if (device === d) return;
    device = d;
    syncOverlay();
  }
  function syncOverlay() {
    overlay.classList.toggle('on', active && mode === 'solo' && device === 'touch');
  }

  function dropStick(s) {
    s.id = null; s.x = s.y = 0;
    if (s.base.classList.contains('held')) s.base.classList.replace('held', 'used');
    s.base.style.left = s.base.style.top = '';
    s.knob.style.transform = '';
  }

  function stickMove(s, e) {
    let dx = e.clientX - s.ox, dy = e.clientY - s.oy;
    const d = Math.hypot(dx, dy);
    if (d > STICK_R) {
      // The base trails a thumb that wanders, so reversing is always one short move away.
      const over = 1 - STICK_R / d;
      if (d > STICK_R * 1.5) {
        s.ox += dx * (1 - (STICK_R * 1.5) / d); s.oy += dy * (1 - (STICK_R * 1.5) / d);
        s.base.style.left = `${s.ox}px`; s.base.style.top = `${s.oy}px`;
      }
      dx -= dx * over; dy -= dy * over;
    }
    s.x = dx / STICK_R; s.y = dy / STICK_R;
    s.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  // ---- listeners ----
  const offs = [];
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    offs.push(() => target.removeEventListener(type, fn, opts));
  };

  on(window, 'keydown', (e) => {
    if (!used.has(e.code)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (active) e.preventDefault(); // Space and arrows scroll, / opens find
    if (e.repeat) return;
    keys.press(e.code);
    if (active) {
      setDevice('keys');
      if (KEYS.solo[0].fire.includes(e.code)) aimBy = 'keys';
    }
  });
  on(window, 'keyup', (e) => {
    keys.release(e.code);
    if (e.key === 'Meta') keys.clear(); // macOS sends no keyup for keys let go while Cmd is down
  });
  on(window, 'blur', clearAll);

  // A second mouse button does not raise its own pointerdown, so read the bitmask.
  const mouseButtons = (e) => {
    for (const [bit, name] of [[1, 'fire'], [2, 'mine']]) {
      if (e.buttons & bit) mouse.press(name); else mouse.release(name);
    }
  };
  on(window, 'pointermove', (e) => {
    if (e.pointerType === 'touch') {
      for (const s of Object.values(sticks)) if (s.id === e.pointerId) stickMove(s, e);
      return;
    }
    if (pointer.seen && Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > 0.5) {
      aimBy = 'mouse';
      if (active) setDevice('keys');
    }
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.seen = true;
    if (active && mouse.down.size) mouseButtons(e); // only presses that began on the arena
  });
  on(canvas, 'pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    if (!active) return;
    e.preventDefault();
    if (e.pointerType === 'touch') {
      setDevice('touch');
      aimBy = 'touch';
      const s = e.clientX < window.innerWidth / 2 ? sticks.left : sticks.right;
      if (s.id !== null) return;
      s.id = e.pointerId; s.ox = e.clientX; s.oy = e.clientY;
      s.base.classList.remove('used');
      s.base.classList.add('held');
      s.base.style.left = `${s.ox}px`; s.base.style.top = `${s.oy}px`;
      stickMove(s, e);
      return;
    }
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.seen = true;
    aimBy = 'mouse';
    setDevice('keys');
    mouseButtons(e);
  });
  const lift = (e) => {
    if (e.pointerType !== 'touch') { mouseButtons(e); return; }
    for (const s of Object.values(sticks)) if (s.id === e.pointerId) dropStick(s);
    for (const b of buttons) {
      if (b.id !== e.pointerId) continue;
      b.id = null;
      b.el.classList.remove('held');
      touchHeld.release(b.name);
    }
  };
  on(window, 'pointerup', lift);
  on(window, 'pointercancel', lift);
  for (const b of buttons) {
    on(b.el, 'pointerdown', (e) => {
      e.preventDefault();
      if (b.id !== null) return;
      b.id = e.pointerId;
      b.el.classList.add('held');
      touchHeld.press(b.name);
    });
  }
  const stop = (e) => { if (active) e.preventDefault(); };
  for (const target of [canvas, overlay]) {
    on(target, 'contextmenu', (e) => e.preventDefault());
    for (const t of ['touchstart', 'touchmove', 'touchend', 'wheel', 'gesturestart', 'dblclick']) {
      on(target, t, stop, { passive: false });
    }
  }

  function clearAll() {
    keys.clear(); mouse.clear(); touchHeld.clear();
    Object.values(sticks).forEach(dropStick);
    for (const b of buttons) { b.id = null; b.el.classList.remove('held'); }
  }

  // ---- gamepads ----
  function pollPads() {
    pads.list = readPads();
    for (const p of pads.list) {
      let h = padHeld.get(p.index);
      if (!h) padHeld.set(p.index, (h = createHeld()));
      for (const i of PAD_ACTIONS) {
        const b = p.buttons[i];
        if (b && (b.pressed || b.value > 0.4)) h.press(i); else h.release(i);
      }
    }
    return pads.list;
  }

  function read(state, pilot) {
    if (mode === 'solo' || pilot === 0) pollPads();
    const k = KEYS[mode][mode === 'solo' ? 0 : pilot];
    const m = mem[pilot];
    let mx = 0, my = 0, aim = NaN, fire = false, dash = false, mine = false;

    mx = Number(keys.any(k.right)) - Number(keys.any(k.left));
    my = Number(keys.any(k.down)) - Number(keys.any(k.up));
    fire = keys.any(k.fire); dash = keys.any(k.dash); mine = keys.any(k.mine);
    let direct = null; // an explicit aim, from whichever device gives one

    if (mode === 'versus') pads.seats = claimSeats(pads.seats, pads.list.map((p) => p.index));
    const pad = mode === 'solo' ? pads.list[0] : pads.list.find((p) => p.index === pads.seats[pilot]);
    if (pad) {
      const h = padHeld.get(pad.index);
      const l = stick(pad.axes[0], pad.axes[1]), r = stick(pad.axes[2], pad.axes[3], 0.3);
      const pf = h.any(PAD.fire), pd = h.any(PAD.dash), pm = h.any(PAD.mine);
      if (l.len || r.len || pf || pd || pm) {
        if (mode === 'solo') { setDevice('pad'); aimBy = 'pad'; }
        if (l.len) { mx = l.x; my = l.y; }
        if (r.len) direct = Math.atan2(r.y, r.x);
        fire ||= pf; dash ||= pd; mine ||= pm;
      }
    }

    if (mode === 'solo') {
      if (device === 'touch') showStock(state, pilot);
      const { left, right } = sticks;
      if (left.id !== null) {
        const l = stick(left.x, left.y, 0.12);
        mx = l.x; my = l.y;
      }
      const push = Math.hypot(right.x, right.y);
      if (push > AIM_AT) {
        direct = Math.atan2(right.y, right.x);
        fire ||= push > FIRE_AT;
      }
      dash = touchHeld.any(['dash']) || dash;
      mine = touchHeld.any(['mine']) || mine;
      fire = mouse.any(['fire']) || fire;
      mine = mouse.any(['mine']) || mine;
      if (direct === null && aimBy === 'mouse' && pointer.seen) {
        // Always from the body the pilot is in now, so a swap re-aims at once.
        const at = renderer.screenToWorld(pointer.x, pointer.y);
        const b = state.bodies[state.pilots[pilot].body];
        const dx = at.x - b.x, dy = at.y - b.y;
        aim = Math.hypot(dx, dy) > 3 ? Math.atan2(dy, dx) : NaN;
      }
    }

    // Keep the assist's memory current even while something else is aiming.
    const helped = assistAim(m, { state, pilot, mx, my, fire });
    if (direct !== null) { aim = direct; m.base = m.aim = direct; }
    else if (!(mode === 'solo' && aimBy === 'mouse' && pointer.seen)) aim = helped;

    return {
      mx, my, aim, fire,
      dash: bufferFreeze(m, 'dash', dash, state.phase),
      mine: bufferFreeze(m, 'mine', mine, state.phase),
    };
  }

  return {
    read,
    pads: readPads,
    clear: clearAll,
    setMode(next) {
      mode = next; mem = [{}, {}];
      const list = readPads();
      pads.seats = assignPads(mode, list.length).map((i) => list[i]?.index ?? -1);
      syncOverlay();
    },
    /** Only an active game captures keys, clicks and touches. */
    setActive(next) { active = next; this.reset(); syncOverlay(); },
    preferTouch() { setDevice('touch'); aimBy = 'touch'; },
    /** Forget half-finished presses so a click on a menu never fires a shot. */
    reset() {
      keys.swallow(moveKeys);
      mouse.swallow();
      touchHeld.clear();
      Object.values(sticks).forEach(dropStick);
      for (const b of buttons) { b.id = null; b.el.classList.remove('held'); }
      pollPads();
      for (const h of padHeld.values()) h.swallow();
      for (const m of mem) { m.dash = m.mine = undefined; }
    },
    get device() { return device; },
    get touchActive() { return device === 'touch'; },
    destroy() { offs.forEach((f) => f()); overlay.remove(); },
  };
}
