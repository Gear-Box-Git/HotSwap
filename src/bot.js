// The computer opponent. It sees only what a person could: enemy movement
// arrives late (react), aim wobbles (aimErr) and turns at a finite rate, and
// bullets are noticed only once they have been in the air for a moment.
//
// The plan for each window between swaps:
//   fight  press the attack; gun damage earns mines
//   trap   late on, stop chipping (that body is about to be mine), tuck into a
//          spot that is hard to leave, plant, burn the dash, hand it over
//   escape get out from under enemy mines, dash first if there is one
import { WORLD, RULES, BODY, GUN, MINE, DT } from './config.js';
import { bodyOf, angleDiff } from './sim.js';

export const LEVELS = {
  easy: {
    react: 0.38, aimErr: 0.4, turn: 4.5, lead: 0.25, burst: [0.35, 0.7], rest: [0.7, 1.4], speed: 0.78,
    dodge: 0.25, dashDodge: 0, think: 0.16, wake: 0.3, trap: 0.3, maxTrap: 1, burn: 0.15,
    stopAt: 2.2, clear: 0.2, plant: 1.5, bank: 0, escapeDash: 0.4, cover: 0,
  },
  normal: {
    react: 0.24, aimErr: 0.17, turn: 8, lead: 0.7, burst: [0.5, 1.1], rest: [0.3, 0.65], speed: 1,
    dodge: 0.55, dashDodge: 0.25, think: 0.1, wake: 0.1, trap: 0.85, maxTrap: 3, burn: 0.85,
    stopAt: 3, clear: 0.6, plant: 1.1, bank: 0.35, escapeDash: 0.85, cover: 0.8,
  },
  hard: {
    react: 0.13, aimErr: 0.055, turn: 13, lead: 1, burst: [1.2, 2.4], rest: [0.05, 0.15], speed: 1,
    dodge: 1, dashDodge: 0.6, think: 0.07, wake: 0.02, trap: 1, maxTrap: 3, burn: 0.95,
    stopAt: 3, clear: 0.95, plant: 0.7, bank: 0.7, escapeDash: 1, cover: 1,
  },
};

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const DIRS = Array.from({ length: 16 }, (_, i) => [Math.cos((i / 16) * TAU), Math.sin((i / 16) * TAU)]);

// ---------------------------------------------------------------- navigation

const X0 = 56, Y0 = 56, COLS = 49, ROWS = 26, N = COLS * ROWS;
const SX = (WORLD.w - 2 * X0) / (COLS - 1), SY = (WORLD.h - 2 * Y0) / (ROWS - 1);
const cellX = (i) => X0 + (i % COLS) * SX;
const cellY = (i) => Y0 + Math.floor(i / COLS) * SY;
const NEIGH = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const navCache = new WeakMap();

/** True if nothing solid lies within pad of the segment (walls grown as boxes). */
function clear(map, x1, y1, x2, y2, pad) {
  const dx = x2 - x1, dy = y2 - y1;
  for (const w of map.walls) {
    let t0 = 0, t1 = 1;
    const lx = w.x - pad, hx = w.x + w.w + pad, ly = w.y - pad, hy = w.y + w.h + pad;
    if (Math.abs(dx) < 1e-9) { if (x1 <= lx || x1 >= hx) continue; } else {
      const a = (lx - x1) / dx, b = (hx - x1) / dx;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 >= t1) continue;
    }
    if (Math.abs(dy) < 1e-9) { if (y1 <= ly || y1 >= hy) continue; } else {
      const a = (ly - y1) / dy, b = (hy - y1) / dy;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 >= t1) continue;
    }
    return false;
  }
  return true;
}

const openAt = (map, x, y, r) => map.walls.every((w) => {
  const dx = x - clamp(x, w.x, w.x + w.w), dy = y - clamp(y, w.y, w.y + w.h);
  return dx * dx + dy * dy >= r * r && (dx !== 0 || dy !== 0);
});

function navFor(map) {
  let nav = navCache.get(map);
  if (nav) return nav;
  const free = new Uint8Array(N), hold = new Float32Array(N), cells = [];
  for (let i = 0; i < N; i++) free[i] = openAt(map, cellX(i), cellY(i), BODY.r) ? 1 : 0;
  // hold: how hard a cell is to leave, 0 (open floor) to 1 (walled in).
  for (let i = 0; i < N; i++) {
    if (!free[i]) continue;
    cells.push(i);
    let shut = 0;
    for (const [dx, dy] of DIRS) if (!clear(map, cellX(i), cellY(i), cellX(i) + dx * 110, cellY(i) + dy * 110, BODY.r - 2)) shut++;
    hold[i] = shut / DIRS.length;
  }
  nav = { free, hold, cells, g: new Float32Array(N), from: new Int16Array(N), done: new Uint8Array(N), heapF: new Float32Array(N * 8), heapI: new Int16Array(N * 8) };
  navCache.set(map, nav);
  return nav;
}

function cellAt(nav, x, y) {
  const c = clamp(Math.round((x - X0) / SX), 0, COLS - 1), r = clamp(Math.round((y - Y0) / SY), 0, ROWS - 1);
  let best = r * COLS + c, bestD = Infinity;
  if (nav.free[best]) return best;
  for (let rr = Math.max(0, r - 3); rr <= Math.min(ROWS - 1, r + 3); rr++) {
    for (let cc = Math.max(0, c - 3); cc <= Math.min(COLS - 1, c + 3); cc++) {
      const i = rr * COLS + cc;
      if (!nav.free[i]) continue;
      const d = (cellX(i) - x) ** 2 + (cellY(i) - y) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  return best;
}

/** A* over the grid; enemy mines make cells expensive. Returns points to visit. */
function findPath(map, x, y, tx, ty, danger) {
  const nav = navFor(map), { free, g, from, done, heapF, heapI } = nav;
  const start = cellAt(nav, x, y), goal = cellAt(nav, tx, ty);
  g.fill(Infinity); done.fill(0);
  const gx = goal % COLS, gy = Math.floor(goal / COLS);
  const h = (i) => { const a = Math.abs((i % COLS) - gx), b = Math.abs(Math.floor(i / COLS) - gy); return Math.max(a, b) + 0.414 * Math.min(a, b); };
  let size = 0;
  const push = (f, i) => {
    let k = size++;
    while (k > 0) { const p = (k - 1) >> 1; if (heapF[p] <= f) break; heapF[k] = heapF[p]; heapI[k] = heapI[p]; k = p; }
    heapF[k] = f; heapI[k] = i;
  };
  const pop = () => {
    const top = heapI[0], f = heapF[--size], i = heapI[size];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= size) break;
      if (c + 1 < size && heapF[c + 1] < heapF[c]) c++;
      if (heapF[c] >= f) break;
      heapF[k] = heapF[c]; heapI[k] = heapI[c]; k = c;
    }
    heapF[k] = f; heapI[k] = i;
    return top;
  };
  g[start] = 0; from[start] = -1; push(h(start), start);
  while (size > 0) {
    const i = pop();
    if (i === goal) break;
    if (done[i]) continue;
    done[i] = 1;
    const cx = i % COLS, cy = Math.floor(i / COLS);
    for (const [dx, dy] of NEIGH) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const j = ny * COLS + nx;
      if (!free[j] || done[j]) continue;
      if (dx && dy && (!free[cy * COLS + nx] || !free[ny * COLS + cx])) continue;
      let cost = dx && dy ? 1.414 : 1;
      for (const m of danger) if ((cellX(j) - m.x) ** 2 + (cellY(j) - m.y) ** 2 < 75 * 75) cost += 14;
      const ng = g[i] + cost;
      if (ng < g[j]) { g[j] = ng; from[j] = i; push(ng + h(j), j); }
    }
  }
  const path = [];
  if (g[goal] < Infinity) for (let i = goal; i !== -1; i = from[i]) path.push({ x: cellX(i), y: cellY(i) });
  return path.reverse();
}

// ----------------------------------------------------------------- shooting

/** Bank a shot off one wall face: returns the point to aim at, or null. */
function bankPoint(map, x, y, tx, ty) {
  const r = GUN.r;
  let best = null, bestLen = GUN.speed * GUN.life * 0.75;
  for (const w of map.walls) {
    for (let f = 0; f < 4; f++) {
      const vert = f < 2;
      const at = f === 0 ? w.x - r : f === 1 ? w.x + w.w + r : f === 2 ? w.y - r : w.y + w.h + r;
      const side = f % 2 ? 1 : -1;
      const p = vert ? x : y, q = vert ? tx : ty;
      if ((p - at) * side <= 4 || (q - at) * side <= 4) continue;
      const t = (at - p) / ((2 * at - q) - p);
      const hx = vert ? at : x + (tx - x) * t, hy = vert ? y + (ty - y) * t : at;
      if (vert ? hy < w.y + 8 || hy > w.y + w.h - 8 : hx < w.x + 8 || hx > w.x + w.w - 8) continue;
      const len = Math.hypot(hx - x, hy - y) + Math.hypot(tx - hx, ty - hy);
      if (len >= bestLen) continue;
      const nx = vert ? hx + side * 3 : hx, ny = vert ? hy : hy + side * 3;
      if (!clear(map, x, y, nx, ny, r) || !clear(map, nx, ny, tx, ty, r)) continue;
      best = { x: hx, y: hy, len }; bestLen = len;
    }
  }
  return best;
}

// ---------------------------------------------------------------------- bot

/**
 * options (for balance probes): passive (no shots before meltdown), noTrap,
 * alwaysShoot (never holds fire late in the window), tune (overrides level numbers).
 */
export function createBot({ pilot, level = 'normal', seed = 1, options = {} }) {
  const L = { ...(LEVELS[level] ?? LEVELS.normal), ...options.tune };
  let r0 = (Math.imul(seed | 0, 2654435761) ^ Math.imul(pilot + 1, 40503)) | 0;
  const rnd = () => {
    r0 = (r0 + 0x6d2b79f5) | 0;
    let t = Math.imul(r0 ^ (r0 >>> 15), 1 | r0);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const span = ([a, b]) => a + (b - a) * rnd();

  let round = -1, swaps = -1, lastTick = -1;
  let clock, seen, aim, wobble, wobbleTo, wobbleT, fireT, resting, dirX, dirY, steerT;
  let goal, goalT, path, pathT, plan, wakeT, bank, bankT, stuckT, stuckX, stuckY, escapeDash, clearing, dodging, dashNext, burnt, hiding;

  function newWindow(s) {
    const me = bodyOf(s, pilot);
    swaps = s.swapCount;
    seen = [];
    aim = me.aim;
    goal = null; goalT = 0; path = []; pathT = 0;
    bank = null; bankT = 0;
    wakeT = swaps ? L.wake * (0.6 + 0.8 * rnd()) : 0;
    dirX = dirY = 0; steerT = 0;
    stuckT = 0; stuckX = me.x; stuckY = me.y;
    fireT = span(L.burst); resting = false;
    escapeDash = rnd() < L.escapeDash;
    clearing = rnd() < L.clear;
    dodging = rnd() < L.dodge;
    hiding = rnd() < L.cover;
    dashNext = 0; burnt = false;
    plan = {
      trap: !options.noTrap && rnd() < L.trap,
      burn: !options.noTrap && rnd() < L.burn,
      max: 1 + Math.floor(rnd() * L.maxTrap * 1.35),
      start: MINE.arm + L.plant + rnd() * 0.5, burnAt: 0.35 + rnd() * 0.45,
      stopAt: L.stopAt + (rnd() - 0.5) * 0.8,
      spot: null, placed: 0, nextT: 0,
    };
    plan.max = Math.min(plan.max, L.maxTrap);
  }

  function reset(s) {
    round = s.round; clock = 0;
    wobble = 0; wobbleTo = 0; wobbleT = 0;
    newWindow(s);
  }

  /** Who loses if nobody lands another hit in meltdown? >0 good for me. */
  function burnOutlook(s, mine, theirs) {
    const t = Math.min(mine, theirs) / RULES.meltdownBurn;
    if (Math.abs(mine - theirs) < 0.5) return 0;
    const flips = t < s.swapT ? 0 : 1 + Math.floor((t - s.swapT) / RULES.meltdownSwapEvery);
    const iHoldLow = (mine < theirs) === (flips % 2 === 0);
    return iHoldLow ? -1 : 1;
  }

  const dps = GUN.damage / GUN.cooldown * (level === 'hard' ? 0.42 : level === 'normal' ? 0.3 : 0.15);

  function wantsToShoot(s, me, foe) {
    if (options.passive && !s.meltdown) return false;
    if (options.alwaysShoot) return true;
    const canKill = foe.hp <= dps * s.swapT * 1.25 + GUN.damage;
    if (canKill) return true;
    if (s.meltdown) {
      const now = burnOutlook(s, me.hp, foe.hp), then = burnOutlook(s, me.hp, foe.hp - dps * s.swapT * 0.7);
      return now < 0 || then >= now;
    }
    return s.swapT > plan.stopAt;
  }

  function pickTrapSpot(s, me, foe) {
    const nav = navFor(s.map);
    let best = null, bestV = -Infinity;
    const reach = Math.max(120, (s.swapT - 1.1) * BODY.speed * 0.8);
    for (const i of nav.cells) {
      const x = cellX(i), y = cellY(i), d = Math.hypot(x - me.x, y - me.y);
      if (d > reach) continue;
      let v = nav.hold[i] * 3 - d / 260;
      if (v <= bestV) continue;
      if (Math.hypot(x - foe.x, y - foe.y) < 200) v -= 1;
      for (const m of s.mines) if (m.owner !== pilot && Math.hypot(x - m.x, y - m.y) < 130) v -= 3;
      if (v > bestV && !clear(s.map, x, y, foe.x, foe.y, 4)) v += 0.7;
      else v += 0;
      if (v > bestV) { bestV = v; best = { x, y }; }
    }
    return best;
  }

  function pickFightGoal(s, me, foe, danger, shoot) {
    const nav = navFor(s.map);
    const shy = hiding && me.hp < foe.hp - 12 && me.hp < 60; // outlast the clock, then hand it over
    const range = shy ? 430 : level === 'hard' ? 230 : 270;
    let best = null, bestV = -Infinity;
    for (let k = 0; k < 14; k++) {
      const a = rnd() * TAU, d = 60 + rnd() * 260;
      const around = k < 9 ? me : foe;
      const i = cellAt(nav, around.x + Math.cos(a) * d, around.y + Math.sin(a) * d);
      const x = cellX(i), y = cellY(i);
      const fd = Math.hypot(x - foe.x, y - foe.y), md = Math.hypot(x - me.x, y - me.y);
      let v = -Math.abs(fd - range) / 160 - md / 700 - nav.hold[i] * 0.9 + rnd() * 0.35;
      if (md < 70) v -= 0.5;
      const sees = clear(s.map, x, y, foe.x, foe.y, GUN.r);
      v += sees === (shoot && !shy) ? 1.1 : 0;
      for (const m of danger) if (Math.hypot(x - m.x, y - m.y) < 110) v -= 2;
      if (v > bestV) { bestV = v; best = { x, y }; }
    }
    return best;
  }

  /** Choose a heading: follow (wx,wy), but keep clear of bullets, mines and walls. */
  function steer(s, me, wx, wy, danger, threats, stay) {
    let best = [0, 0], bestV = -Infinity;
    const wl = Math.hypot(wx, wy);
    for (let k = -1; k < DIRS.length; k++) {
      const dx = k < 0 ? 0 : DIRS[k][0], dy = k < 0 ? 0 : DIRS[k][1];
      let v = wl > 0 ? (dx * wx + dy * wy) / wl : k < 0 ? 0.6 : 0;
      v += (dx * dirX + dy * dirY) * 0.22;
      if (k >= 0 && !clear(s.map, me.x, me.y, me.x + dx * 34, me.y + dy * 34, BODY.r - 3)) v -= stay ? 0.2 : 0.9;
      const sp = BODY.speed * L.speed;
      for (const b of threats) {
        // Closest approach between the bullet and this heading, velocity blended for accel.
        const vx = dx * sp * 0.8 + me.vx * 0.2, vy = dy * sp * 0.8 + me.vy * 0.2;
        const rx = b.x - me.x, ry = b.y - me.y, qx = b.vx - vx, qy = b.vy - vy;
        const t = clamp(-(rx * qx + ry * qy) / (qx * qx + qy * qy), 0, 0.6);
        const miss = Math.hypot(rx + qx * t, ry + qy * t);
        if (miss < 46) v -= (stay ? 0.5 : 1.3) * (1 - miss / 60);
      }
      for (const m of danger) {
        const d0 = Math.hypot(me.x - m.x, me.y - m.y), d1 = Math.hypot(me.x + dx * 50 - m.x, me.y + dy * 50 - m.y);
        if (d1 < MINE.trigger + 22 && d1 < d0) v -= 2.5;
        if (m.fuse >= 0 && d0 < MINE.blast + 12) v += (d1 - d0) / 25;
      }
      if (v > bestV) { bestV = v; best = [dx, dy]; }
    }
    return best;
  }

  /** Best way out from under mines: the direction that leaves the most blasts. */
  function wayOut(s, me, danger, dist) {
    let best = null, bestV = -Infinity;
    for (const [dx, dy] of DIRS) {
      let go = 0;
      while (go < dist && clear(s.map, me.x, me.y, me.x + dx * (go + 16), me.y + dy * (go + 16), BODY.r - 4)) go += 16;
      const x = me.x + dx * go, y = me.y + dy * go;
      let v = 0;
      for (const m of danger) {
        const d = Math.hypot(x - m.x, y - m.y);
        v += Math.min(d, MINE.blast + 14) / 20 + (d > MINE.blast ? 4 : 0);
      }
      if (v > bestV) { bestV = v; best = [dx, dy]; }
    }
    return best;
  }

  const idle = (a) => ({ mx: 0, my: 0, aim: a, fire: false, dash: false, mine: false });

  function think(s) {
    if (s.round !== round || s.tick < lastTick) reset(s);
    lastTick = s.tick;
    const me = bodyOf(s, pilot), foeNow = bodyOf(s, 1 - pilot);
    if (s.swapCount !== swaps) newWindow(s);
    if (s.phase !== 'live') {
      if (s.phase !== 'countdown') { aim = me.aim; return idle(aim); }
      const d = angleDiff(aim, Math.atan2(foeNow.y - me.y, foeNow.x - me.x));
      aim += clamp(d * 0.1, -L.turn * DT * 0.4, L.turn * DT * 0.4);
      return idle(aim);
    }
    clock += DT;
    if (wakeT > 0) { wakeT -= DT; return idle(aim); }

    // What the eyes report: the enemy as it was `react` seconds ago, carried forward.
    seen.push({ x: foeNow.x, y: foeNow.y, vx: foeNow.vx, vy: foeNow.vy });
    if (seen.length > Math.round(L.react / DT) + 1) seen.shift();
    const old = seen[0], late = (seen.length - 1) * DT;
    const ov = Math.hypot(old.vx, old.vy), cap = ov > BODY.speed ? BODY.speed / ov : 1;
    const foe = { x: old.x + old.vx * cap * late * L.lead, y: old.y + old.vy * cap * late * L.lead, vx: old.vx * cap, vy: old.vy * cap, hp: foeNow.hp };

    const danger = s.mines.filter((m) => m.owner !== pilot);
    const under = danger.filter((m) => Math.hypot(m.x - me.x, m.y - me.y) < (m.fuse >= 0 ? MINE.blast + 6 : MINE.trigger + 16));
    const threats = dodging
      ? s.bullets.filter((b) => b.owner !== pilot && GUN.life - b.life > L.react && Math.hypot(b.x - me.x, b.y - me.y) < 300) : [];

    const shoot = wantsToShoot(s, me, foe);
    const pilotState = s.pilots[pilot];
    let mode = 'fight';
    const winningBurn = s.meltdown && burnOutlook(s, me.hp, foe.hp) > 0;
    const finishing = foe.hp <= dps * s.swapT * 0.9 && !winningBurn;
    if (under.length) mode = 'escape';
    else if (plan.trap && !finishing && s.swapT < plan.start + 1.5 && (pilotState.charges > 0 || plan.placed)) mode = 'trap';

    // ---- where to go
    let mx = 0, my = 0, dash = false, mine = false, stay = false;
    if (mode === 'escape') {
      const canDash = escapeDash && me.dashCd <= 0;
      if (steerT <= 0 || dirX === 0 && dirY === 0) { [dirX, dirY] = wayOut(s, me, under, canDash ? 150 : 100); steerT = 0.12; }
      mx = dirX; my = dirY;
      dash = canDash;
      goalT = 0;
    } else {
      if (mode === 'trap') {
        if (!plan.spot) { plan.spot = pickTrapSpot(s, me, foe) ?? { x: me.x, y: me.y }; path = []; pathT = 0; }
        goal = plan.spot;
        const at = Math.hypot(goal.x - me.x, goal.y - me.y);
        stay = at < 26;
        const quota = Math.min(plan.max, L.maxTrap);
        if (s.swapT < plan.start && s.swapT > 0.1 && plan.placed < quota && pilotState.charges > 0 && clock >= plan.nextT && (at < 30 || s.swapT < MINE.arm + 0.25)) {
          mine = true; plan.placed += 1; plan.nextT = clock + 0.16 + rnd() * 0.14;
        }
      } else {
        goalT -= DT;
        if (!goal || goalT <= 0 || Math.hypot(goal.x - me.x, goal.y - me.y) < 26) {
          goal = pickFightGoal(s, me, foe, danger, shoot);
          goalT = 0.7 + rnd() * 0.8; pathT = 0;
        }
      }
      pathT -= DT;
      if (pathT <= 0) { path = findPath(s.map, me.x, me.y, goal.x, goal.y, danger); pathT = 0.45 + rnd() * 0.2; }
      steerT -= DT;
      if (steerT <= 0) {
        steerT = L.think;
        // Head for the furthest path point in a straight line, checking a few.
        let tx = goal.x, ty = goal.y;
        for (let k = path.length - 1; k >= 0; k = k > 8 ? k - 4 : k - 1) {
          tx = path[k].x; ty = path[k].y;
          if (clear(s.map, me.x, me.y, tx, ty, BODY.r - 3)) break;
        }
        let wx = tx - me.x, wy = ty - me.y;
        if (stay && Math.hypot(wx, wy) < 14) wx = wy = 0;
        [dirX, dirY] = steer(s, me, wx, wy, danger, threats, stay);
      }
      mx = dirX * L.speed; my = dirY * L.speed;
      if (stay) { const d = Math.hypot(goal.x - me.x, goal.y - me.y); mx *= Math.min(1, d / 20 + 0.25); my *= Math.min(1, d / 20 + 0.25); }

      // A dash to get off the line of fire, if there is nothing better to save it for.
      if (threats.length && me.dashCd <= 0 && clock > dashNext && s.swapT > 0.5 && mode === 'fight') {
        const hot = threats.some((b) => {
          const v = Math.hypot(b.vx, b.vy), rx = me.x - b.x, ry = me.y - b.y;
          const along = (rx * b.vx + ry * b.vy) / v;
          return along > 0 && along < 130 && Math.abs(rx * b.vy - ry * b.vx) / v < 26;
        });
        if (hot) { dashNext = clock + 0.8; dash = rnd() < L.dashDodge && (dirX !== 0 || dirY !== 0); }
      }
    }
    if (mode === 'escape') steerT -= DT;

    // Late: spend the dash so the next pilot does not have it. Into a wall, to stay put.
    if (plan.burn && s.swapT < plan.burnAt && me.dashCd <= 0 && mode !== 'escape') {
      let wall = null, wallD = Infinity;
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        for (let d = 0; d < 60; d += 12) {
          if (!clear(s.map, me.x, me.y, me.x + dx * (d + 12), me.y + dy * (d + 12), BODY.r - 2)) { if (d < wallD) { wallD = d; wall = [dx, dy]; } break; }
        }
      }
      if (wall || !plan.placed) { if (wall) [mx, my] = wall; dash = true; burnt = true; }
    }
    // Then stand still, so the body does not carry anyone out of the trap.
    if (burnt && plan.placed && mode !== 'escape' && !dash) mx = my = 0;

    // Not moving although it wants to: choose again.
    stuckT += DT;
    if (stuckT > 0.4) {
      if (!stay && mode === 'fight' && Math.hypot(me.x - stuckX, me.y - stuckY) < 14) { goal = null; pathT = 0; steerT = 0; dirX = dirY = 0; }
      stuckT = 0; stuckX = me.x; stuckY = me.y;
    }

    // ---- where to point, and whether to pull the trigger
    const dist = Math.hypot(foe.x - me.x, foe.y - me.y);
    const flight = dist / GUN.speed * L.lead;
    let tx = foe.x + foe.vx * flight, ty = foe.y + foe.vy * flight, want = shoot;
    let sees = clear(s.map, me.x, me.y, foe.x, foe.y, GUN.r);
    let tolerance = Math.atan2(BODY.r + 12, dist) + 0.03;

    // Mines worth clearing: near me, or around the body I am about to receive.
    if (clearing && danger.length && !(finishing && sees)) {
      let target = null, targetD = 520;
      for (const m of danger) {
        if (m.arm > 0 || m.fuse >= 0) continue;
        const d = Math.hypot(m.x - me.x, m.y - me.y);
        const dueForMe = s.swapT < 3.5 && Math.hypot(m.x - foe.x, m.y - foe.y) < 170;
        if ((dueForMe || d < 230) && d < targetD && clear(s.map, me.x, me.y, m.x, m.y, GUN.r)) { target = m; targetD = d; }
      }
      if (target && !(options.passive && !s.meltdown)) { tx = target.x; ty = target.y; want = true; sees = true; tolerance = Math.atan2(MINE.r + 4, targetD) + 0.02; }
    }

    if (!sees && want && L.bank) {
      bankT -= DT;
      if (bankT <= 0) { bankT = 0.35; bank = rnd() < L.bank ? bankPoint(s.map, me.x, me.y, foe.x, foe.y) : null; }
      if (bank) { tx = bank.x; ty = bank.y; sees = true; tolerance = 0.05; }
    } else { bank = null; bankT = 0; }

    wobbleT -= DT;
    if (wobbleT <= 0) { wobbleT = 0.18 + rnd() * 0.25; wobbleTo = (rnd() + rnd() + rnd() - 1.5) * 1.35 * L.aimErr; }
    wobble += (wobbleTo - wobble) * 0.12;
    const off = angleDiff(aim, Math.atan2(ty - me.y, tx - me.x) + wobble);
    aim += clamp(off * 0.3, -L.turn * DT, L.turn * DT);

    fireT -= DT;
    if (fireT <= 0) { resting = !resting; fireT = span(resting ? L.rest : L.burst); }
    const fire = want && sees && !resting && Math.abs(off) < tolerance + L.aimErr * 0.5;

    return { mx, my, aim, fire, dash, mine };
  }

  return { think };
}
