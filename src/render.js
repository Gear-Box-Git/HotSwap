// Draws the arena, everything in it, and the in-match HUD. Reads sim state and
// never changes it; keeps only what is needed to animate (see `makeView`).
import { WORLD, BODY, GUN, MINE, RULES, DT } from './config.js';
import {
  TAU, INK, PAPER, HOT, WARM, PILOT, EMPTY, DISPLAY, BODY_FONT,
  clamp, lerp, easeOut, easeInOut, easeBack, text, textWidth, fitText, forgetTextWidths,
} from './render-theme.js';
import { paintArena, paintScorch } from './render-arena.js';
import {
  drawRobot, drawSpark, drawBullet, drawMine, drawMineGround, drawDashArc, drawTag,
} from './render-sprites.js';
import { createFx } from './render-fx.js';
import { drawHud } from './render-hud.js';

// Fractions of the swap freeze: sparks leave, then land.
const LEAVE = 0.12, LAND = 0.68;
const YOU_TIME = 1.2;
const WARN = 3; // seconds of countdown before a swap

const NOBODY = Object.freeze([]);
const DEFAULT_NAMES = Object.freeze(['P1', 'P2']);

const makeView = (id) => ({
  id, x: 0, y: 0, aim: 0, hp: BODY.hp, dashCd: 0, speed: 0,
  gait: 0, moveDir: id ? Math.PI : 0, lean: 0, recoil: 0, flash: 0, jitter: 0,
  blink: 0, blinkIn: 1 + id * 1.3, stretch: 0, stretchDir: 0, dashPop: 0, dashWas: 0, smokeIn: 0,
});

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const fx = createFx();
  const views = [makeView(0), makeView(1)];
  const hud = { swap: 1, time: 0, lag: [BODY.hp, BODY.hp], pip: [0, 0], charge: [0, 0], denied: [0, 0] };
  const you = [0, 0];          // seconds left of each pilot's YOU tag
  const trails = new WeakMap(); // bullet -> where its current straight run began
  const opts = { alpha: 1, dt: 0, humans: NOBODY, names: DEFAULT_NAMES, reducedMotion: false, shake: 1 };
  const spot = { x: 0, y: 0 }; // scratch for arcPoint

  // cssW/H: canvas box. scale/ox/oy: world -> CSS px. hudBox: the strip.
  const L = { cssW: 0, cssH: 0, dpr: 1, scale: 1, ox: 0, oy: 0, demo: false, hudBox: { x: 0, y: 0, w: 0, h: 0 } };
  let floor = null, molten = null, floorMap = null, floorScale = 0;
  let scorches = [];
  let state = null, round = 0;
  let time = 0, trauma = 0, flash = 0, heat = 0, goT = 0, meltT = 0, landed = true;
  let stale = true;

  if (typeof document !== 'undefined' && document.fonts) {
    Promise.all([document.fonts.load(`20px ${DISPLAY}`), document.fonts.load(`700 20px ${BODY_FONT}`)]).catch(() => {});
    document.fonts.addEventListener?.('loadingdone', forgetTextWidths);
  }
  // A canvas goes blank when resized, so only note the change here and act on it in draw().
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { stale = true; }).observe(canvas);

  // ---- layout -------------------------------------------------------------

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    stale = false;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    L.cssW = w; L.cssH = h; L.dpr = dpr;
    layout();
  }

  function layout() {
    const { cssW: w, cssH: h } = L;
    if (L.demo) {
      // Backdrop: fill the box, no HUD.
      L.scale = Math.max(w / WORLD.w, h / WORLD.h);
      L.ox = (w - WORLD.w * L.scale) / 2; L.oy = (h - WORLD.h * L.scale) / 2;
      return;
    }
    const tall = h > w;
    const pad = Math.min(w, h) > 560 ? 12 : 3;
    const hh = tall ? clamp(w * 0.185, 56, 96) : clamp(h * 0.125, 48, 96);
    const top = 4, gap = Math.max(5, hh * 0.1);
    L.scale = Math.max(0.05, Math.min((w - pad * 2) / WORLD.w, (h - hh - top - gap - pad) / WORLD.h));
    const aw = WORLD.w * L.scale, ah = WORLD.h * L.scale;
    const spare = h - (top + hh + gap + ah + pad);
    const y = top + Math.max(0, spare) * (tall ? 0.3 : 0.5); // leaves thumbs room on a phone held upright
    L.ox = (w - aw) / 2; L.oy = y + hh + gap;
    const hw = Math.min(w - pad * 2 - 8, Math.max(aw - 8, 520));
    const b = L.hudBox;
    b.x = (w - hw) / 2; b.y = y; b.w = hw; b.h = hh;
  }

  function screenToWorld(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const k = r.width ? L.cssW / r.width : 1; // the canvas may sit in a scaled element
    return { x: ((clientX - r.left) * k - L.ox) / L.scale, y: ((clientY - r.top) * k - L.oy) / L.scale };
  }
  function worldToScreen(x, y) {
    const r = canvas.getBoundingClientRect();
    const k = L.cssW ? r.width / L.cssW : 1;
    return { x: (x * L.scale + L.ox) * k + r.left, y: (y * L.scale + L.oy) * k + r.top };
  }

  function paintStatic(map) {
    const scale = L.scale * L.dpr;
    if (floorMap === map && floorScale === scale) return;
    floorMap = map; floorScale = scale;
    floor = paintOne(floor, map, scale, false);
    molten = paintOne(molten, map, scale, true);
  }
  function paintOne(old, map, scale, hot) {
    const c = old ?? document.createElement('canvas');
    c.width = Math.ceil(WORLD.w * scale); c.height = Math.ceil(WORLD.h * scale);
    const g = c.getContext('2d', { alpha: false });
    g.setTransform(scale, 0, 0, scale, 0, 0);
    paintArena(g, map, hot);
    for (const s of scorches) paintScorch(g, map, hot, s);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = INK; // square off edges that end part-way through a pixel
    g.fillRect(c.width - 2, 0, 2, c.height); g.fillRect(0, c.height - 2, c.width, 2);
    return c;
  }
  function scorch(x, y, r, seed) {
    const s = { x, y, r, seed };
    scorches.push(s);
    if (!floor || floorMap !== state.map) return;
    paintScorch(floor.getContext('2d'), floorMap, false, s);
    paintScorch(molten.getContext('2d'), floorMap, true, s);
  }

  // ---- keeping up with the sim --------------------------------------------

  /** Notices a new match or a new round and forgets the old one. */
  function follow(s) {
    if (s === state && s.round === round) return;
    const fresh = s !== state;
    state = s; round = s.round;
    fx.clear();
    if (scorches.length) { scorches = []; floorMap = null; }
    s.bodies.forEach((b, i) => {
      Object.assign(views[i], makeView(i), { x: b.x, y: b.y, dashWas: b.dashCd });
      hud.lag[i] = b.hp;
    });
    you[0] = you[1] = 0;
    trauma = flash = goT = meltT = 0;
    heat = s.meltdown ? 1 : 0;
    landed = true;
    if (fresh) for (const l of [hud.pip, hud.charge, hud.denied]) l[0] = l[1] = 0;
  }

  const jolt = (n) => { trauma = Math.min(1, trauma + n); };

  function onEvents(s, events) {
    follow(s);
    const calm = opts.reducedMotion;
    for (const e of events) {
      switch (e.type) {
        case 'go': goT = 0.7; you[0] = you[1] = 0.6; break;
        case 'shot':
          views[e.body].recoil = 1;
          fx.sparks(e.x + Math.cos(e.dir) * 12, e.y + Math.sin(e.dir) * 12, PAPER, 3, 260, e.dir);
          break;
        case 'bounce': fx.sparks(e.x, e.y, PILOT[e.pilot].main, 5, 240); fx.ring(e.x, e.y, 16, 0.16, PAPER); break;
        case 'spark': fx.sparks(e.x, e.y, PILOT[e.pilot].main, 6, 280); break;
        case 'dash':
          fx.dash(e.body, e.pilot, e.x, e.y);
          views[e.body].stretchDir = e.dir;
          for (let i = 0; i < 4; i++) {
            const a = e.dir + Math.PI + (i - 1.5) * 0.5;
            fx.puff(e.x, e.y + 14, Math.cos(a) * 120, Math.sin(a) * 120, 9, 0.35, '#d9826a');
          }
          break;
        case 'hit': {
          const v = views[e.body];
          v.flash = 1;
          fx.number(e.x, e.y, e.amount, e.body, e.by, e.kind === 'mine');
          if (e.kind === 'shot') {
            fx.sparks(e.x, e.y, PAPER, 7, 380, Math.atan2(e.y - v.y, e.x - v.x));
            jolt(0.16);
          } else jolt(0.35);
          break;
        }
        case 'minePlaced': fx.ring(e.x, e.y, 34, 0.25, PILOT[e.pilot].main); break;
        case 'mineDenied': hud.denied[e.pilot] = 0.5; break;
        case 'chargeEarned': hud.charge[e.pilot] = 1; break;
        case 'explosion': {
          const seed = Math.round(e.x * 3 + e.y * 7) + s.tick;
          fx.boom(e.x, e.y, e.pilot, MINE.blast, seed % 6);
          if (!calm) {
            for (let i = 0; i < 9; i++) {
              const a = (i / 9) * TAU + (seed % 5), v = 90 + (i % 3) * 60;
              fx.puff(e.x + Math.cos(a) * 34, e.y + Math.sin(a) * 34, Math.cos(a) * v, Math.sin(a) * v - 20, 13 + (i % 3) * 5, 0.5 + (i % 4) * 0.09, i % 2 ? '#5c2028' : '#e8c9a8');
            }
          }
          fx.sparks(e.x, e.y, WARM, 14, 620);
          scorch(e.x, e.y, MINE.blast * 0.72, seed);
          jolt(0.55);
          break;
        }
        case 'swap':
          landed = false;
          flash = calm ? 0 : 1;
          you[0] = you[1] = YOU_TIME;
          jolt(0.3);
          break;
        case 'meltdown': meltT = 2.4; break;
        case 'death': {
          const v = views[e.body];
          fx.boom(e.x, e.y, e.pilot, 118, v.gait % 6);
          fx.wreck(e.x, e.y, e.body, e.pilot, v.moveDir);
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * TAU;
            fx.puff(e.x, e.y, Math.cos(a) * (70 + (i % 3) * 70), Math.sin(a) * (70 + (i % 3) * 70), 14 + (i % 3) * 6, 0.8 + (i % 4) * 0.15, i % 2 ? '#5c2028' : '#e8c9a8');
          }
          fx.sparks(e.x, e.y, PILOT[e.pilot].main, 18, 760);
          scorch(e.x, e.y, 84, e.body + s.tick);
          jolt(1);
          break;
        }
        case 'roundOver': if (e.winner >= 0) hud.pip[e.winner] = 1; break;
      }
    }
  }

  function advance(s, dt, a) {
    const calm = opts.reducedMotion;
    time += dt; hud.time = time;
    trauma = Math.max(0, trauma - dt * 2.2);
    flash = Math.max(0, flash - dt / 0.13);
    goT = Math.max(0, goT - dt);
    if (s.phase !== 'swapping') meltT = Math.max(0, meltT - dt);
    heat = clamp(heat + (s.meltdown ? dt / 0.9 : -dt * 4), 0, 1);
    for (let p = 0; p < 2; p++) {
      hud.pip[p] = Math.max(0, hud.pip[p] - dt * 1.4);
      hud.charge[p] = Math.max(0, hud.charge[p] - dt * 3);
      hud.denied[p] = Math.max(0, hud.denied[p] - dt);
      if (landed && s.phase === 'live') you[p] = Math.max(0, you[p] - dt);
    }
    hud.swap = s.phase === 'swapping' ? clamp(1 - (s.phaseT - a * DT) / RULES.swapFreeze, 0, 1) : 1;

    if (!landed && hud.swap >= LAND) {
      landed = true;
      if (!calm) {
        for (const p of s.pilots) {
          const b = s.bodies[p.body];
          fx.ring(b.x, b.y, 88, 0.3, PILOT[p.id].main, 46);
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * TAU;
            fx.sparks(b.x + Math.cos(a) * 48, b.y + Math.sin(a) * 48, PILOT[p.id].main, 1, 420, a);
          }
        }
        jolt(0.35);
      }
    }

    for (const b of s.bodies) {
      const v = views[b.id];
      const moving = s.phase === 'live';
      v.x = lerp(b.px, b.x, a); v.y = lerp(b.py, b.y, a);
      // The one left standing hops about.
      if (b.alive && s.winner >= 0 && !calm && s.phase !== 'live') v.y -= Math.abs(Math.sin(time * 9)) * 9;
      v.aim = b.aim; v.hp = b.hp; v.dashCd = b.dashCd;
      const speed = moving ? Math.hypot(b.vx, b.vy) : 0;
      v.speed += (speed - v.speed) * Math.min(1, dt * 12);
      v.gait += speed * dt;
      if (speed > 40) {
        let d = (Math.atan2(b.vy, b.vx) - v.moveDir) % TAU;
        if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
        if (b.id === 0 && Math.abs(d) > Math.PI / 2) d -= Math.sign(d) * Math.PI; // treads run either way
        v.moveDir += d * Math.min(1, dt * 13);
      }
      const lean = calm || !moving ? 0 : clamp(b.vx / BODY.speed, -1.3, 1.3);
      v.lean += (lean - v.lean) * Math.min(1, dt * 10);
      v.recoil = Math.max(0, v.recoil - dt / 0.13);
      v.flash = Math.max(0, v.flash - dt / 0.15);
      v.jitter = !calm && b.alive && moving && b.hp <= 25 ? Math.sin(time * 61) * 0.9 : 0;
      v.stretch = b.dashT > 0 && !calm ? 1 : Math.max(0, v.stretch - dt * 7);
      if (v.dashWas > 0 && b.dashCd <= 0) v.dashPop = 1;
      v.dashWas = b.dashCd;
      v.dashPop = Math.max(0, v.dashPop - dt * 3.5);
      v.blinkIn -= dt;
      if (v.blinkIn < 0) v.blinkIn = 1.4 + ((time * 7.3 + b.id * 1.7) % 2.6);
      v.blink = v.blinkIn < 0.13 ? Math.sin((v.blinkIn / 0.13) * Math.PI) : 0;
      hud.lag[b.id] += (b.hp - hud.lag[b.id]) * Math.min(1, dt * 4.5);

      if (!b.alive || dt === 0 || s.phase === 'swapping') continue;
      v.smokeIn -= dt;
      if (v.smokeIn < 0 && (s.meltdown || b.hp <= 50)) {
        v.smokeIn = (s.meltdown ? 0.13 : b.hp <= 25 ? 0.12 : 0.28) * (calm ? 2 : 1);
        const w = Math.sin(time * 23 + b.id) * 14;
        const dark = b.hp <= 50 && (b.hp <= 25 || !s.meltdown || w > 0);
        fx.puff(v.x + w, v.y - 42, w * 0.8, -62, dark ? 7.5 : 6, 0.62, dark ? '#4b2028' : '#f1d9bd');
        if (b.hp <= 25 && w > 4) fx.sparks(v.x + 12, v.y - 34, WARM, 2, 170);
      }
    }
    fx.update(dt, s.bodies, s.map);
  }

  // ---- drawing ------------------------------------------------------------

  /**
   * A point on the curve pilot `p` flies along from body `from` to the other one.
   * The two pilots bow to opposite sides, so the paths never overlap.
   */
  function arcPoint(from, u) {
    const a = views[from], b = views[1 - from];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    const bow = clamp(d * 0.42, 110, 300);
    const cx = clamp((a.x + b.x) / 2 + (dy / d) * bow, 50, WORLD.w - 50);
    const cy = clamp((a.y + b.y) / 2 - (dx / d) * bow, 50, WORLD.h - 50);
    const m = 1 - u;
    spot.x = m * m * a.x + 2 * m * u * cx + u * u * b.x;
    spot.y = m * m * a.y + 2 * m * u * cy + u * u * b.y;
    return spot;
  }

  /** Numerals stencilled on the floor, beneath everything that can hurt you. */
  function floorCount(n, into) {
    const calm = opts.reducedMotion;
    const pop = calm ? 1 : lerp(1.22, 1, easeOut(clamp(into / 0.2, 0, 1)));
    const size = 470 * pop, base = WORLD.h / 2 + size * 0.36;
    ctx.font = `${size.toFixed(0)}px ${DISPLAY}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = PAPER; ctx.fillText(n, WORLD.w / 2, base);
    ctx.globalAlpha = calm ? 0.6 : lerp(0.85, 0.42, into);
    ctx.strokeStyle = PAPER; ctx.lineWidth = 9; ctx.strokeText(n, WORLD.w / 2, base);
    ctx.globalAlpha = 1;
  }

  /** The last seconds: each pilot's marks stream along the path they are about to take. */
  function tether(s, urgency) {
    const n = 15, flow = opts.reducedMotion ? 0.5 : (time * (0.9 + urgency * 1.5)) % 1;
    for (const p of s.pilots) {
      const from = s.phase === 'swapping' ? 1 - p.body : p.body;
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const u = (i + flow) / n;
          if (u < 0.05 || u > 0.95) continue;
          const { x, y } = arcPoint(from, u);
          const next = arcPoint(from, Math.min(1, u + 0.01));
          const a = Math.atan2(next.y - y, next.x - x), c = Math.cos(a), q = Math.sin(a);
          const r = 8 + urgency * 4;
          // chevrons, pointing at the body this pilot is headed for
          ctx.moveTo(x - c * r * 0.5 - q * r, y - q * r * 0.5 + c * r);
          ctx.lineTo(x + c * r * 0.5, y + q * r * 0.5);
          ctx.lineTo(x - c * r * 0.5 + q * r, y - q * r * 0.5 - c * r);
        }
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = pass ? PILOT[p.id].main : INK; ctx.lineWidth = pass ? 5 : 11;
        ctx.stroke();
      }
    }
  }

  /** Corner brackets closing on a body as the swap nears. */
  function brackets(v, left) {
    const r = 40 + 14 * (opts.reducedMotion ? 0 : left % 1) + left * 5;
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass ? PAPER : INK; ctx.lineWidth = pass ? 4.5 : 10; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1;
        ctx.moveTo(v.x + sx * r, v.y - 4 + sy * (r - 13)); ctx.lineTo(v.x + sx * r, v.y - 4 + sy * r); ctx.lineTo(v.x + sx * (r - 13), v.y - 4 + sy * r);
      }
      ctx.stroke();
    }
  }

  /** Mines under a robot are hidden by it, so say how many wait there and whose they are. */
  function mineBadges(s) {
    const size = Math.max(19, 11 / L.scale);
    for (const v of views) {
      if (!s.bodies[v.id].alive) continue;
      for (const owner of [0, 1]) {
        let n = 0;
        for (const m of s.mines) if (m.owner === owner && Math.hypot(m.x - v.x, m.y - v.y) < 46) n += 1;
        if (!n) continue;
        const w = size * 3.2, h = size * 1.45, side = owner === 0 ? -1 : 1;
        const x = clamp(v.x + side * (40 + w / 2), w / 2 + 34, WORLD.w - w / 2 - 34), y = v.y - 26;
        ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
        ctx.fillStyle = INK; ctx.fill();
        ctx.strokeStyle = PILOT[owner].main; ctx.lineWidth = 3; ctx.stroke();
        drawMine(ctx, { id: 0, owner, x: x - w * 0.27, y, arm: 0, fuse: -1 }, size / 34, 0, true);
        text(ctx, `×${n}`, x + w * 0.17, y + 1, size, PILOT[owner].main);
      }
    }
  }

  function robots(s, scale, p) {
    // Nearer robots overlap farther ones.
    const first = views[0].y <= views[1].y ? 0 : 1;
    for (let i = 0; i < 2; i++) {
      const v = views[i ? 1 - first : first], b = s.bodies[v.id];
      if (!b.alive) continue;
      const pilot = s.pilots[0].body === v.id ? 0 : 1;
      if (s.phase !== 'swapping') {
        drawDashArc(ctx, v, pilot, scale);
        drawRobot(ctx, v, pilot, scale, time);
        continue;
      }
      if (opts.reducedMotion) {
        const now = p < 0.5 ? 1 - pilot : pilot;
        drawDashArc(ctx, v, now, scale);
        drawRobot(ctx, v, now, scale, time);
        continue;
      }
      // The old pilot is in until LEAVE, nobody until LAND, then the new colour washes over.
      if (p < LEAVE) { drawDashArc(ctx, v, 1 - pilot, scale); drawRobot(ctx, v, 1 - pilot, scale, time); continue; }
      const wash = clamp((p - LAND) / (0.94 - LAND), 0, 1);
      drawDashArc(ctx, v, wash > 0 ? pilot : -1, scale);
      if (wash < 1) drawRobot(ctx, v, -1, scale, time);
      if (wash > 0) {
        ctx.save();
        ctx.beginPath(); ctx.arc(v.x, v.y - 4, 62 * scale * easeOut(wash), 0, TAU); ctx.clip();
        drawRobot(ctx, v, pilot, scale * lerp(1.22, 1, easeOut(wash)), time);
        ctx.restore();
      }
    }
  }

  function crossing(s, p) {
    if (opts.reducedMotion) { tether(s, 1); return; } // the path itself, held still
    const u = easeInOut(clamp((p - LEAVE * 0.5) / (LAND - LEAVE * 0.5), 0, 1));
    if (u <= 0 || p >= LAND) return;
    for (const pilot of s.pilots) {
      const from = 1 - pilot.body, pal = PILOT[pilot.id];
      // path ahead, dotted
      ctx.fillStyle = pal.main;
      ctx.beginPath();
      for (let i = 1; i < 18; i++) {
        const w = i / 18;
        if (w < u) continue;
        const q = arcPoint(from, w);
        ctx.moveTo(q.x + 5, q.y); ctx.arc(q.x, q.y, 5, 0, TAU);
      }
      ctx.fill();
      // tail: a ribbon that thickens towards the spark
      const tail = Math.max(0, u - 0.4 * Math.sin(Math.PI * Math.min(1, u + 0.12)) - 0.04);
      ctx.lineCap = 'round';
      for (let pass = 0; pass < 3; pass++) {
        ctx.strokeStyle = pass === 0 ? INK : pass === 1 ? pal.main : pal.light;
        for (let i = 0; i < 12; i++) {
          const a = lerp(tail, u, i / 12), b = lerp(tail, u, (i + 1) / 12);
          const q = arcPoint(from, a), x = q.x, y = q.y, e = arcPoint(from, b);
          const w = (i + 1) / 12;
          ctx.lineWidth = pass === 0 ? 30 * w + 9 : pass === 1 ? 30 * w : 12 * w;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(e.x, e.y); ctx.stroke();
        }
      }
      const ahead = arcPoint(from, Math.min(1, u + 0.02)), ax = ahead.x, ay = ahead.y;
      const here = arcPoint(from, u), a = Math.atan2(ay - here.y, ax - here.x);
      ctx.save();
      ctx.translate(here.x, here.y);
      const big = 1 + 0.35 * Math.sin(u * Math.PI);
      ctx.scale(big, big);
      drawSpark(ctx, pilot.id, 22, Math.cos(a), Math.sin(a), 0, false, time, true);
      ctx.restore();
    }
  }

  function youTags(s, p) {
    const humans = opts.humans;
    if (!humans.length || s.phase === 'roundOver' || s.phase === 'matchOver') return;
    const size = Math.max(23, 13 / L.scale);
    for (const id of humans) {
      const v = views[s.pilots[id].body];
      let show = 0, pop = 1;
      if (s.phase === 'countdown') { show = 1; pop = clamp((s.phaseLen - s.phaseT) / 0.25, 0, 1); }
      else if (s.phase === 'swapping') {
        const at = opts.reducedMotion ? 0.5 : LAND;
        if (p < at) continue;
        show = 1; pop = clamp((p - at) / 0.22, 0, 1);
      } else show = clamp(you[id] / 0.12, 0, 1);
      const top = v.y - 52;
      if (show > 0) {
        const label = humans.length > 1 ? String(opts.names[id]).toUpperCase() : 'YOU';
        const k = opts.reducedMotion ? 1 : Math.max(0.01, easeBack(pop)) * show;
        const bounce = opts.reducedMotion ? 0 : Math.abs(Math.sin(time * 7)) * 6;
        const w = textWidth(ctx, label, size) + size * 0.9, h = size * 1.5, tip = size * 0.42;
        const low = top - h - tip - 12 < 6; // against the top wall: hang below instead
        ctx.save();
        ctx.translate(clamp(v.x, w / 2 + 8, WORLD.w - w / 2 - 8), low ? v.y + 50 + h + tip * 2 : top - bounce);
        ctx.scale(k, k);
        if (low) { ctx.translate(0, -h - tip * 2); ctx.scale(1, -1); }
        drawTag(ctx, id, 0, 0, w, h, tip);
        if (low) ctx.scale(1, -1);
        text(ctx, label, 0, low ? tip + h / 2 : -tip - h / 2, size, INK);
        ctx.restore();
      } else if (s.bodies[v.id].alive) {
        // Always there in play: a small pointer over the body you are in.
        const r = Math.max(9, 5 / L.scale), y = top - 3 + (opts.reducedMotion ? 0 : Math.sin(time * 5) * 2);
        ctx.beginPath(); ctx.moveTo(v.x, y); ctx.lineTo(v.x - r, y - r * 1.1); ctx.lineTo(v.x + r, y - r * 1.1); ctx.closePath();
        ctx.lineJoin = 'round'; ctx.strokeStyle = INK; ctx.lineWidth = 7; ctx.stroke();
        ctx.fillStyle = PILOT[id].main; ctx.fill();
      }
    }
  }

  /** A few dots ahead of the gun, for people only: where a shot would go. */
  function aimDots(s) {
    if (s.phase !== 'live' && s.phase !== 'countdown') return;
    for (const id of opts.humans) {
      const v = views[s.pilots[id].body];
      if (!s.bodies[v.id].alive) continue;
      const c = Math.cos(v.aim), q = Math.sin(v.aim);
      ctx.fillStyle = PILOT[id].main; ctx.globalAlpha = 0.6;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const d = 64 + i * 22, r = 3.6 - i * 0.6;
        ctx.moveTo(v.x + c * d + r, v.y + q * d); ctx.arc(v.x + c * d, v.y + q * d, r, 0, TAU);
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function bullets(s, a) {
    for (const b of s.bullets) {
      let t = trails.get(b);
      if (!t) trails.set(b, (t = { x: b.x, y: b.y, vx: b.vx, vy: b.vy }));
      else if (t.vx !== b.vx || t.vy !== b.vy) { t.x = b.x; t.y = b.y; t.vx = b.vx; t.vy = b.vy; }
      const x = lerp(b.px, b.x, a), y = lerp(b.py, b.y, a);
      drawBullet(ctx, b.owner, x, y, b.vx, b.vy, Math.min(46, Math.hypot(x - t.x, y - t.y) + 8, (GUN.life - b.life) * GUN.speed));
    }
  }

  /** A slanted ink band across the arena; words go on top. `inOut` 0..1 is how open it is. */
  function band(y, h, open, color) {
    if (open <= 0) return;
    const H = h * open, k = 26;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-20, y - H / 2 + k * open); ctx.lineTo(WORLD.w + 20, y - H / 2 - k * open);
    ctx.lineTo(WORLD.w + 20, y + H / 2 - k * open); ctx.lineTo(-20, y + H / 2 + k * open);
    ctx.fill();
  }

  function words(s) {
    const calm = opts.reducedMotion, cx = WORLD.w / 2;
    // Keep lettering readable when the arena is tiny.
    const z = clamp(0.62 / L.scale, 1, 1.6);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, WORLD.w, WORLD.h); ctx.clip();
    if (s.phase === 'countdown') {
      const t = s.phaseLen - s.phaseT;
      const open = calm ? 1 : easeOut(clamp(t / 0.22, 0, 1)) * clamp(s.phaseT / 0.14, 0, 1);
      const y = 146 + (z - 1) * 40, slide = calm ? 0 : (1 - easeOut(clamp((t - 0.05) / 0.35, 0, 1)));
      band(y + 9, 142 * z, open, HOT); band(y, 142 * z, open, INK);
      if (open > 0.7) {
        const point = Math.max(...s.score) === s.roundsToWin - 1;
        const small = `ROUND ${s.round}${point ? (s.score[0] === s.score[1] ? '  /  LAST ONE' : '  /  MATCH POINT') : ''}`;
        text(ctx, small, cx - slide * 700, y - 38 * z, 25 * z, point ? WARM : '#d9b9a0', 'center', 0, BODY_FONT);
        text(ctx, s.map.name.toUpperCase(), cx + slide * 700, y + 17 * z, 70 * z, PAPER);
      }
    } else if (goT > 0 && s.phase === 'live') {
      const u = 1 - goT / 0.7, size = 130 * (calm ? 1 : lerp(1.5, 1, easeOut(clamp(u / 0.25, 0, 1))));
      ctx.globalAlpha = u > 0.6 ? (1 - u) / 0.4 : 1;
      text(ctx, 'GO!', cx, 190, size, PAPER, 'center', 22);
      ctx.globalAlpha = 1;
    } else if (s.phase === 'roundOver') {
      const t = RULES.roundOver - s.phaseT - 0.55;
      if (t > 0) {
        const open = calm ? 1 : easeBack(clamp(t / 0.28, 0, 1)), slide = calm ? 0 : 1 - easeOut(clamp(t / 0.35, 0, 1));
        // Stand clear of whoever is still alive.
        const alive = views.find((v) => s.bodies[v.id].alive);
        const y = alive && alive.y < 360 ? 510 : 200;
        const won = s.winner >= 0, match = won && s.score[s.winner] >= s.roundsToWin;
        const pal = won ? PILOT[s.winner] : EMPTY;
        band(y + 10, 170 * z, open, INK); band(y, 156 * z, open, pal.main);
        if (open > 0.6) {
          const big = won ? String(opts.names[s.winner]).toUpperCase() : 'DRAW';
          text(ctx, won ? (match ? 'MATCH TO' : 'ROUND TO') : 'BOTH WRECKED, NO POINT', cx + slide * 700, y - 44 * z, 25 * z, INK, 'center', 0, BODY_FONT);
          text(ctx, big, cx - slide * 700, y + 17 * z, fitText(ctx, big, 84 * z, 1050), INK);
        }
      }
    }
    if (meltT > 0 && s.phase === 'live') {
      const t = 2.4 - meltT, open = calm ? 1 : easeOut(clamp(t / 0.2, 0, 1)) * clamp(meltT / 0.2, 0, 1);
      const y = views[0].y < 210 && views[1].y < 560 || views[1].y < 210 && views[0].y < 560 ? 620 : 104;
      band(y, 92 * z, open, HOT);
      if (open > 0.7) {
        text(ctx, 'MELTDOWN', cx, y - 9 * z, 44 * z, INK);
        text(ctx, 'BOTH BODIES BURN, SWAP EVERY 5 SECONDS', cx, y + 26 * z, 19 * z, INK, 'center', 0, BODY_FONT);
      }
    }
    ctx.restore();
  }

  function draw(s, o = {}) {
    opts.alpha = clamp(o.alpha ?? 1, 0, 1);
    opts.dt = clamp(o.dt || 0, 0, 0.1);
    opts.humans = o.humans ?? NOBODY;
    opts.names = o.names ?? DEFAULT_NAMES;
    opts.reducedMotion = !!o.reducedMotion;
    opts.shake = opts.reducedMotion ? 0 : clamp(o.shake ?? 1, 0, 1);

    if (stale) resize();
    if (!L.cssW) return;
    const demo = opts.humans.length === 0;
    if (demo !== L.demo) { L.demo = demo; layout(); }
    follow(s);
    paintStatic(s.map);
    advance(s, opts.dt, opts.alpha);

    const calm = opts.reducedMotion, k = L.scale * L.dpr, p = hud.swap;
    const swapping = s.phase === 'swapping';
    const robot = 1.22 * clamp(0.5 / L.scale, 1, 1.2); // a touch larger on small screens
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = INK;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const amp = trauma * trauma * 15 * opts.shake * k;
    const ox = Math.round(L.ox * L.dpr + Math.sin(time * 71) * amp), oy = Math.round(L.oy * L.dpr + Math.sin(time * 83 + 1) * amp);
    if (heat < 1) ctx.drawImage(floor, ox, oy);
    if (heat > 0) { ctx.globalAlpha = heat; ctx.drawImage(molten, ox, oy); ctx.globalAlpha = 1; }
    ctx.setTransform(k, 0, 0, k, ox, oy);

    const left = s.phase === 'live' ? s.swapT - opts.alpha * DT : Infinity;
    const warn = left <= WARN, n = clamp(Math.ceil(left), 1, WARN);
    if (warn && !demo) floorCount(String(n), clamp(n - left, 0, 1));
    fx.drawUnder(ctx);
    if (swapping) {
      // The world stops: a paper-white frame, then everything but the pilots goes dark.
      ctx.globalAlpha = calm ? 0.35 : 0.62 * clamp((1 - p) / 0.25, 0, 1);
      ctx.fillStyle = INK; ctx.fillRect(0, 0, WORLD.w, WORLD.h);
      ctx.globalAlpha = 1;
      if (flash > 0.25) {
        ctx.fillStyle = PAPER; ctx.fillRect(0, 0, WORLD.w, WORLD.h);
        ctx.fillStyle = INK; for (const w of s.map.walls) ctx.fillRect(w.x, w.y, w.w, w.h);
      }
    }
    // Mines stay lit through the swap: which ones are at your new feet is the whole question.
    for (const m of s.mines) drawMineGround(ctx, m, time, calm);
    // Up close the swap marks would bury the fight, and the exchange is obvious anyway.
    const apart = clamp((Math.hypot(views[0].x - views[1].x, views[0].y - views[1].y) - 130) / 110, 0, 1);
    if (warn && apart > 0) { ctx.globalAlpha = apart; tether(s, 1 - left / WARN); ctx.globalAlpha = 1; }
    for (const m of s.mines) drawMine(ctx, m, robot, time, calm);
    if (!demo) aimDots(s);
    robots(s, robot, p);
    // Once a round is decided the shots left hanging in the air fade out.
    ctx.globalAlpha = s.phase === 'matchOver' ? 0 : s.phase === 'roundOver' ? clamp(1 - (RULES.roundOver - s.phaseT) / 0.4, 0, 1) : 1;
    if (ctx.globalAlpha > 0) bullets(s, opts.alpha);
    ctx.globalAlpha = 1;
    if (warn) for (const v of views) { ctx.globalAlpha = apart; brackets(v, left); ctx.globalAlpha = 1; }
    fx.drawBooms(ctx, calm);
    fx.drawOver(ctx);
    fx.drawNumbers(ctx, 11 / L.scale);
    if (swapping) crossing(s, p);
    if (s.phase === 'live' || swapping) mineBadges(s);
    if (s.phase === 'countdown' && !demo) words(s);
    youTags(s, p);
    if (s.phase !== 'countdown' && !demo) words(s);

    if (!demo) {
      ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
      drawHud(ctx, L.hudBox, s, hud, opts);
    }
  }

  resize();
  return { resize, onEvents, draw, screenToWorld, worldToScreen };
}
