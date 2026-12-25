// The whole match as plain data plus one pure-ish step function. No DOM, no
// clock, no randomness: the same inputs always give the same match.
//
// Two ideas carry the game:
//   pilot = the player (score, mines, bullets, colour). Never changes hands.
//   body  = the machine (position, health, dash cooldown, shape). Swapped.
// Shots and mines belong to the pilot who made them and pass over whichever
// body that pilot is in, so a mine at your own feet is harmless until the swap.
import { DT, RULES, BODY, GUN, MINE } from './config.js';
import { MAPS } from './maps.js';

export const NO_INPUT = Object.freeze({ mx: 0, my: 0, aim: 0, fire: false, dash: false, mine: false });

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function createMatch({ mapOffset = 0, roundsToWin = RULES.roundsToWin } = {}) {
  const s = {
    tick: 0,
    roundsToWin,
    mapOffset,
    round: 0,
    score: [0, 0],
    phase: 'countdown', // countdown | live | swapping | roundOver | matchOver
    phaseT: 0,          // seconds left in the current phase (not used by live/matchOver)
    events: [],
    nextId: 1,
  };
  startRound(s);
  return s;
}

function startRound(s) {
  s.round += 1;
  s.map = MAPS[(s.mapOffset + s.round - 1) % MAPS.length];
  s.phase = 'countdown';
  s.phaseT = s.phaseLen = s.round === 1 ? RULES.countdown : RULES.countdownNext;
  s.swapT = RULES.swapEvery;
  s.swapLen = RULES.swapEvery;
  s.swapCount = 0;
  s.meltdown = false;
  s.liveT = 0;
  s.winner = null; // pilot id, or -1 for a draw
  s.bullets = [];
  s.mines = [];
  s.bodies = s.map.spawns.map((p, id) => ({
    id, x: p.x, y: p.y, px: p.x, py: p.y, vx: 0, vy: 0,
    aim: id === 0 ? 0 : Math.PI,
    hp: BODY.hp, dashT: 0, dashCd: 0, dashX: 0, dashY: 0, alive: true,
  }));
  const oldPilots = s.pilots;
  s.pilots = [0, 1].map((id) => ({
    id, body: id, fireCd: 0, charges: MINE.startCharges, chargeProgress: 0,
    dashHeld: oldPilots?.[id].dashHeld ?? false,
    mineHeld: oldPilots?.[id].mineHeld ?? false,
    stats: oldPilots?.[id].stats ?? { damage: 0, trapDamage: 0, shots: 0, hits: 0, mines: 0, bestTrap: 0 },
  }));
  s.events.push({ type: 'roundStart', round: s.round });
}

export const bodyOf = (s, pilot) => s.bodies[s.pilots[pilot].body];
export const pilotOf = (s, body) => (s.pilots[0].body === body ? 0 : 1);

/** Advance one tick. inputs = [pilot0Input, pilot1Input]; s.events holds what happened. */
export function step(s, inputs) {
  const wasFrozen = s.phase === 'swapping';
  s.events = [];
  s.tick += 1;
  for (const b of s.bodies) { b.px = b.x; b.py = b.y; }
  for (const b of s.bullets) { b.px = b.x; b.py = b.y; }

  switch (s.phase) {
    case 'countdown':
      turnBodies(s, inputs);
      if (tickPhase(s)) { s.phase = 'live'; s.events.push({ type: 'go' }); }
      break;
    case 'live':
      stepLive(s, inputs);
      break;
    case 'swapping':
      if (tickPhase(s)) { s.phase = 'live'; s.events.push({ type: 'swapEnd' }); }
      break;
    case 'roundOver':
      if (tickPhase(s)) {
        if (Math.max(...s.score) >= s.roundsToWin) {
          s.phase = 'matchOver';
          s.events.push({ type: 'matchOver', winner: s.score[0] > s.score[1] ? 0 : 1 });
        } else startRound(s);
      }
      break;
  }
  for (const p of s.pilots) {
    const inp = inputs[p.id] ?? NO_INPUT;
    // Nothing can act during the freeze, so a press made then (or on the swap
    // tick itself) stays unspent and lands on the first live tick if still held.
    const frozen = wasFrozen || s.phase === 'swapping';
    p.dashHeld = !!inp.dash && (p.dashHeld || !frozen);
    p.mineHeld = !!inp.mine && (p.mineHeld || !frozen);
  }
  return s;
}

function tickPhase(s) {
  s.phaseT -= DT;
  return s.phaseT <= 1e-9;
}

function turnBodies(s, inputs) {
  for (const p of s.pilots) {
    const aim = inputs[p.id]?.aim;
    if (Number.isFinite(aim)) s.bodies[p.body].aim = aim;
  }
}

function stepLive(s, inputs) {
  // The swap resolves before anything else this tick, so a hit on the same
  // tick always lands on the new pilot.
  s.swapT -= DT;
  if (s.swapT <= 1e-9) { swap(s); return; }

  s.liveT += DT;
  turnBodies(s, inputs);
  for (const p of s.pilots) control(s, p, inputs[p.id] ?? NO_INPUT);
  for (const b of s.bodies) moveBody(s, b);
  separateBodies(s);
  stepBullets(s);
  stepMines(s);

  if (s.meltdown) for (const b of s.bodies) b.hp -= RULES.meltdownBurn * DT;
  settleDeaths(s);
}

function swap(s) {
  const [a, b] = s.pilots;
  [a.body, b.body] = [b.body, a.body];
  s.swapCount += 1;
  if (s.swapCount === RULES.swapsBeforeMeltdown) {
    s.meltdown = true;
    s.events.push({ type: 'meltdown' });
  }
  s.swapLen = s.meltdown ? RULES.meltdownSwapEvery : RULES.swapEvery;
  s.swapT = s.swapLen;
  for (const p of s.pilots) p.charges = Math.min(MINE.maxCharges, p.charges + MINE.chargePerSwap);
  // The new pilot gets the same warning from every mine, however it was placed.
  for (const m of s.mines) m.fuse = -1;
  // Bodies are handed over at rest, wherever the old pilot was rushing to.
  for (const body of s.bodies) { body.vx = body.vy = 0; body.dashT = 0; }
  s.phase = 'swapping';
  s.phaseT = RULES.swapFreeze;
  s.events.push({ type: 'swap', count: s.swapCount });
}

function control(s, p, inp) {
  const b = s.bodies[p.body];
  let mx = Number.isFinite(inp.mx) ? inp.mx : 0;
  let my = Number.isFinite(inp.my) ? inp.my : 0;
  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }

  if (inp.dash && !p.dashHeld && b.dashCd <= 0) {
    const dir = len > 0.1 ? Math.atan2(my, mx) : b.aim;
    b.dashX = Math.cos(dir); b.dashY = Math.sin(dir);
    b.dashT = BODY.dashTime;
    b.dashCd = BODY.dashCooldown;
    s.events.push({ type: 'dash', pilot: p.id, body: b.id, x: b.x, y: b.y, dir });
  }
  b.dashCd = Math.max(0, b.dashCd - DT);

  if (b.dashT > 0) {
    b.dashT -= DT;
    b.vx = b.dashX * BODY.dashSpeed; b.vy = b.dashY * BODY.dashSpeed;
    if (b.dashT <= 0) { b.vx *= 0.35; b.vy *= 0.35; }
  } else {
    const k = 1 - Math.exp(-BODY.accel * DT);
    b.vx += (mx * BODY.speed - b.vx) * k;
    b.vy += (my * BODY.speed - b.vy) * k;
  }

  p.fireCd = Math.max(0, p.fireCd - DT);
  if (inp.fire && p.fireCd <= 0) {
    p.fireCd = GUN.cooldown;
    p.stats.shots += 1;
    const c = Math.cos(b.aim), n = Math.sin(b.aim), off = BODY.r + 4;
    // Start from the centre if the muzzle is inside a wall, so walls can't be shot through.
    const blocked = lineBlocked(s.map, b.x, b.y, b.x + c * off, b.y + n * off, GUN.r);
    const x = blocked ? b.x : b.x + c * off, y = blocked ? b.y : b.y + n * off;
    s.bullets.push({
      id: s.nextId++, owner: p.id, x, y, px: x, py: y,
      vx: c * GUN.speed, vy: n * GUN.speed, life: GUN.life, bounces: GUN.bounces,
    });
    s.events.push({ type: 'shot', pilot: p.id, body: b.id, x, y, dir: b.aim });
  }

  if (inp.mine && !p.mineHeld) {
    const owned = s.mines.filter((m) => m.owner === p.id).length;
    if (p.charges > 0 && owned < MINE.maxOwned) {
      p.charges -= 1;
      p.stats.mines += 1;
      s.mines.push({ id: s.nextId++, owner: p.id, x: b.x, y: b.y, arm: MINE.arm, fuse: -1 });
      s.events.push({ type: 'minePlaced', pilot: p.id, x: b.x, y: b.y });
    } else s.events.push({ type: 'mineDenied', pilot: p.id });
  }
}

function moveBody(s, b) {
  // Substeps keep a dash from skipping past a wall corner.
  const n = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * DT / 8));
  for (let i = 0; i < n; i++) {
    b.x += b.vx * DT / n;
    b.y += b.vy * DT / n;
    pushOutOfWalls(s.map, b);
  }
}

function pushOutOfWalls(map, b) {
  for (const w of map.walls) {
    const cx = clamp(b.x, w.x, w.x + w.w), cy = clamp(b.y, w.y, w.y + w.h);
    let dx = b.x - cx, dy = b.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= BODY.r * BODY.r) continue;
    if (d2 > 1e-9) {
      const d = Math.sqrt(d2);
      dx /= d; dy /= d;
      b.x = cx + dx * BODY.r; b.y = cy + dy * BODY.r;
    } else { // centre inside the wall: leave by the nearest face
      const faces = [[b.x - w.x, -1, 0], [w.x + w.w - b.x, 1, 0], [b.y - w.y, 0, -1], [w.y + w.h - b.y, 0, 1]];
      const [depth, fx, fy] = faces.reduce((m, f) => (f[0] < m[0] ? f : m));
      dx = fx; dy = fy;
      b.x += fx * (depth + BODY.r); b.y += fy * (depth + BODY.r);
    }
    const into = b.vx * dx + b.vy * dy;
    if (into < 0) { b.vx -= into * dx; b.vy -= into * dy; }
  }
}

function separateBodies(s) {
  const [a, b] = s.bodies;
  let dx = b.x - a.x, dy = b.y - a.y;
  let d = Math.hypot(dx, dy);
  if (d >= BODY.r * 2) return;
  if (d < 1e-6) { dx = 1; dy = 0; d = 1; }
  const push = (BODY.r * 2 - Math.min(d, BODY.r * 2)) / 2;
  dx /= d; dy /= d;
  a.x -= dx * push; a.y -= dy * push;
  b.x += dx * push; b.y += dy * push;
  pushOutOfWalls(s.map, a); pushOutOfWalls(s.map, b);
}

function damage(s, victimPilot, amount, kind, x, y) {
  const attacker = 1 - victimPilot;
  const p = s.pilots[attacker], v = s.bodies[s.pilots[victimPilot].body];
  const dealt = Math.min(amount, Math.max(0, v.hp));
  v.hp -= amount;
  p.stats.damage += dealt;
  if (kind === 'mine') p.stats.trapDamage += dealt;
  // Only gunfire earns mines; otherwise one good trap would pay for the next.
  if (kind === 'shot') {
    p.chargeProgress += dealt;
    while (p.chargeProgress >= MINE.damagePerCharge) {
      p.chargeProgress -= MINE.damagePerCharge;
      if (p.charges < MINE.maxCharges) {
        p.charges += 1;
        s.events.push({ type: 'chargeEarned', pilot: attacker });
      }
    }
  }
  s.events.push({ type: 'hit', kind, pilot: victimPilot, body: v.id, by: attacker, amount: dealt, x, y });
}

function stepBullets(s) {
  const keep = [];
  for (const b of s.bullets) {
    if (stepBullet(s, b)) keep.push(b);
  }
  s.bullets = keep;
}

function stepBullet(s, b) {
  b.life -= DT;
  if (b.life <= 0) return false;
  const n = 2; // substeps
  for (let i = 0; i < n; i++) {
    b.x += b.vx * DT / n;
    let hitX = insideWall(s.map, b.x, b.y, GUN.r);
    if (hitX) { b.x -= b.vx * DT / n; }
    b.y += b.vy * DT / n;
    let hitY = insideWall(s.map, b.x, b.y, GUN.r);
    if (hitY) { b.y -= b.vy * DT / n; }
    if (hitX || hitY) {
      if (b.bounces <= 0) { s.events.push({ type: 'spark', pilot: b.owner, x: b.x, y: b.y }); return false; }
      b.bounces -= 1;
      if (hitX) b.vx = -b.vx;
      if (hitY) b.vy = -b.vy;
      s.events.push({ type: 'bounce', pilot: b.owner, x: b.x, y: b.y });
    }
    // Shooting an enemy mine sets it off: that is how you clear one safely.
    for (const m of s.mines) {
      if (m.owner !== b.owner && near(m, b, MINE.r + GUN.r)) {
        m.fuse = 0;
        s.events.push({ type: 'spark', pilot: b.owner, x: b.x, y: b.y });
        return false;
      }
    }
    const victim = bodyOf(s, 1 - b.owner);
    if (near(victim, b, BODY.r + GUN.r)) {
      const v = Math.hypot(b.vx, b.vy) || 1;
      victim.vx += (b.vx / v) * GUN.knock; victim.vy += (b.vy / v) * GUN.knock;
      s.pilots[b.owner].stats.hits += 1;
      damage(s, 1 - b.owner, GUN.damage, 'shot', b.x, b.y);
      return false;
    }
  }
  return true;
}

function stepMines(s) {
  const keep = [];
  const trap = [0, 0];
  for (const m of s.mines) {
    const target = bodyOf(s, 1 - m.owner);
    if (m.arm > 0 && m.fuse < 0) { m.arm = Math.max(0, m.arm - DT); keep.push(m); continue; }
    if (m.fuse < 0) {
      if (near(m, target, MINE.trigger)) {
        m.fuse = MINE.fuse;
        s.events.push({ type: 'mineTriggered', pilot: m.owner, x: m.x, y: m.y });
      }
      keep.push(m);
      continue;
    }
    m.fuse = Math.max(0, m.fuse - DT);
    if (m.fuse > 0) { keep.push(m); continue; }
    s.events.push({ type: 'explosion', pilot: m.owner, x: m.x, y: m.y });
    if (near(m, target, MINE.blast)) {
      const before = target.hp;
      damage(s, 1 - m.owner, MINE.damage, 'mine', target.x, target.y);
      trap[m.owner] += Math.max(0, before) - Math.max(0, target.hp);
    }
  }
  s.mines = keep;
  trap.forEach((t, i) => { const st = s.pilots[i].stats; st.bestTrap = Math.max(st.bestTrap, t); });
}

function settleDeaths(s) {
  const dead = s.bodies.filter((b) => b.hp <= 0);
  if (!dead.length) return;
  for (const b of dead) {
    b.alive = false; b.hp = 0;
    s.events.push({ type: 'death', body: b.id, pilot: pilotOf(s, b.id), x: b.x, y: b.y });
  }
  s.winner = dead.length === 2 ? -1 : 1 - pilotOf(s, dead[0].id);
  if (s.winner >= 0) s.score[s.winner] += 1;
  s.phase = 'roundOver';
  s.phaseT = RULES.roundOver;
  s.events.push({ type: 'roundOver', winner: s.winner });
}

const near = (a, b, d) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < d * d;

/** True if a circle of radius r at (x,y) overlaps any wall. */
export function insideWall(map, x, y, r = 0) {
  for (const w of map.walls) {
    const dx = x - clamp(x, w.x, w.x + w.w), dy = y - clamp(y, w.y, w.y + w.h);
    if (dx * dx + dy * dy < r * r || (dx === 0 && dy === 0)) return true;
  }
  return false;
}

/** True if the segment crosses any wall grown by pad. */
export function lineBlocked(map, x1, y1, x2, y2, pad = 0) {
  const dx = x2 - x1, dy = y2 - y1;
  for (const w of map.walls) {
    let t0 = 0, t1 = 1, hit = true;
    for (const [p, d, lo, hi] of [[x1, dx, w.x - pad, w.x + w.w + pad], [y1, dy, w.y - pad, w.y + w.h + pad]]) {
      if (Math.abs(d) < 1e-9) { if (p <= lo || p >= hi) { hit = false; break; } continue; }
      const a = (lo - p) / d, b = (hi - p) / d;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 >= t1) { hit = false; break; }
    }
    if (hit) return true;
  }
  return false;
}

/** Signed smallest difference between two angles. */
export function angleDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
