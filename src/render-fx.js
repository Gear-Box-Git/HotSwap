// Short-lived effects: particles, explosions, dash streaks, damage numbers.
// Fixed-size pools, so a busy fight allocates nothing per frame.
import { MINE } from './config.js';
import { TAU, INK, PAPER, HOT, WARM, METAL, METAL_DARK, PILOT, clamp, lerp, easeOut, text } from './render-theme.js';

const PUFF = 1, STREAK = 2, CHUNK = 3, RING = 4;

const pool = (n, make) => Array.from({ length: n }, make);
const particle = () => ({
  kind: 0, x: 0, y: 0, vx: 0, vy: 0, t: 0, life: 1, size: 1, grow: 0, drag: 0, rot: 0, spin: 0, color: PAPER, shape: 0,
});

export function createFx() {
  const parts = pool(420, particle);
  const booms = pool(10, () => ({ on: false, x: 0, y: 0, t: 0, pilot: 0, r: 1, turn: 0 }));
  const dashes = pool(4, () => ({ on: false, body: 0, pilot: 0, x0: 0, y0: 0, x1: 0, y1: 0, t: 0, held: false }));
  const numbers = pool(12, () => ({ on: false, x: 0, y: 0, t: 0, n: 0, body: 0, by: 0, trap: false }));
  let next = 0;

  function clear() {
    for (const p of parts) p.kind = 0;
    for (const l of [booms, dashes, numbers]) for (const e of l) e.on = false;
  }

  function add(kind, x, y, vx, vy, life, size, color) {
    // Skip over wreckage that is meant to stay; overwrite anything else.
    let p;
    for (let i = 0; i < 40; i++) {
      p = parts[next]; next = (next + 1) % parts.length;
      if (p.kind !== CHUNK) break;
    }
    p.kind = kind; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.t = 0; p.life = life; p.size = size; p.color = color;
    p.grow = 0; p.drag = 3; p.rot = 0; p.spin = 0; p.shape = 0;
    return p;
  }

  const spread = (a, w) => a + (Math.random() - 0.5) * w;

  function sparks(x, y, color, n, speed, dir = NaN) {
    for (let i = 0; i < n; i++) {
      const a = Number.isFinite(dir) ? spread(dir, 1.5) : Math.random() * TAU;
      const v = speed * (0.4 + Math.random() * 0.8);
      add(STREAK, x, y, Math.cos(a) * v, Math.sin(a) * v, 0.14 + Math.random() * 0.16, 3 + Math.random() * 2, color).drag = 5;
    }
  }
  function puff(x, y, vx, vy, size, life, color) {
    const p = add(PUFF, x, y, vx, vy, life, size, color);
    p.drag = 1.6; p.grow = 0.5;
    return p;
  }
  /** `from` is the radius it starts at, so a ring can open around something without covering it. */
  function ring(x, y, size, life, color, from = 0) { add(RING, x, y, 0, 0, life, size, color).grow = from; }

  function boom(x, y, pilot, r, turn) {
    const b = booms.reduce((m, e) => (!e.on ? e : m.on && e.t > m.t ? e : m));
    b.on = true; b.x = x; b.y = y; b.t = 0; b.pilot = pilot; b.r = r; b.turn = turn;
  }

  function wreck(x, y, bodyId, pilot, dir) {
    const pal = PILOT[pilot];
    const cols = [pal.main, pal.main, pal.shade, pal.main, METAL, METAL_DARK, pal.shade, METAL, pal.main, INK, METAL_DARK];
    for (let i = 0; i < cols.length; i++) {
      const a = (i / cols.length) * TAU + Math.random() * 0.5 + dir, v = 130 + Math.random() * 330;
      const p = add(CHUNK, x + Math.cos(a) * 10, y + Math.sin(a) * 10, Math.cos(a) * v, Math.sin(a) * v, 1e9, 8 + Math.random() * 7, cols[i]);
      p.drag = 3.6; p.rot = Math.random() * TAU; p.spin = (Math.random() - 0.5) * 22;
      p.shape = i % 4 === 3 ? 3 : bodyId === 0 ? i % 2 : 2 - (i % 2) * 2;
    }
  }

  function dash(body, pilot, x, y) {
    const d = dashes.reduce((m, e) => (!e.on ? e : m.on && e.t > m.t ? e : m));
    d.on = true; d.body = body; d.pilot = pilot; d.x0 = d.x1 = x; d.y0 = d.y1 = y; d.t = 0; d.held = true;
  }

  function number(x, y, amount, body, by, trap) {
    // Quick hits on one body add up in a single number instead of a pile of sevens.
    let e = trap ? null : numbers.find((q) => q.on && !q.trap && q.body === body && q.by === by && q.t < 0.45);
    if (e) e.n += amount;
    else {
      e = numbers.reduce((m, q) => (!q.on ? q : m.on && q.t > m.t ? q : m));
      e.n = amount;
    }
    e.on = true; e.x = x; e.y = y; e.t = 0; e.body = body; e.by = by; e.trap = trap;
  }

  function update(dt, bodies, map) {
    for (const p of parts) {
      if (!p.kind) continue;
      p.t += dt;
      if (p.t >= p.life) { p.kind = 0; continue; }
      if (p.kind === RING) continue;
      if (p.vx === 0 && p.vy === 0) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy *= k; p.spin *= k;
      p.rot += p.spin * dt;
      if (p.kind === CHUNK) {
        if (Math.abs(p.vx) + Math.abs(p.vy) < 6) { p.vx = p.vy = 0; continue; }
        if (solid(map, p.x + p.vx * dt, p.y)) p.vx *= -0.5;
        if (solid(map, p.x, p.y + p.vy * dt)) p.vy *= -0.5;
      }
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
    for (const b of booms) if (b.on && (b.t += dt) > 0.55) b.on = false;
    for (const n of numbers) if (n.on && (n.t += dt) > 0.8) n.on = false;
    for (const d of dashes) {
      if (!d.on) continue;
      const b = bodies[d.body];
      if (d.held) { d.x1 = b.x; d.y1 = b.y; if (b.dashT <= 0) d.held = false; }
      else if ((d.t += dt) > 0.24) d.on = false;
    }
  }

  function solid(map, x, y) {
    for (const w of map.walls) if (x > w.x - 6 && x < w.x + w.w + 6 && y > w.y - 6 && y < w.y + w.h + 6) return true;
    return false;
  }

  /** Things lying on the floor or streaking along it, under the robots. */
  function drawUnder(ctx) {
    ctx.lineJoin = 'round';
    for (const d of dashes) {
      if (!d.on) continue;
      const dx = d.x1 - d.x0, dy = d.y1 - d.y0, len = Math.hypot(dx, dy);
      if (len < 4) continue;
      const nx = -dy / len, ny = dx / len, f = 1 - d.t / 0.24, from = 1 - f;
      ctx.fillStyle = PILOT[d.pilot].main;
      ctx.beginPath();
      for (let i = -1; i <= 1; i++) {
        const o = i * 15, w = (i ? 4.5 : 8) * f, s = from + (i ? 0.22 : 0) * f;
        const ax = d.x0 + dx * s + nx * o, ay = d.y0 + dy * s + ny * o, bx = d.x1 + nx * o, by = d.y1 + ny * o;
        ctx.moveTo(ax, ay); ctx.lineTo(bx + nx * w, by + ny * w); ctx.lineTo(bx - nx * w, by - ny * w); ctx.closePath();
      }
      ctx.fill();
    }
    ctx.strokeStyle = INK; ctx.lineWidth = 3.5;
    for (const p of parts) {
      if (p.kind !== CHUNK) continue;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      const s = p.size;
      ctx.beginPath();
      if (p.shape === 0) { ctx.moveTo(-s, -s * 0.7); ctx.lineTo(s * 0.8, -s * 0.8); ctx.lineTo(s, s * 0.5); ctx.lineTo(-s * 0.2, s * 0.8); }
      else if (p.shape === 1) { ctx.moveTo(-s, -s * 0.5); ctx.lineTo(s, -s * 0.3); ctx.lineTo(-s * 0.3, s * 0.9); }
      else if (p.shape === 2) { ctx.arc(0, 0, s, 0, Math.PI * 1.1); }
      else ctx.arc(0, 0, s * 0.62, 0, TAU);
      ctx.closePath();
      ctx.fillStyle = p.color; ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  function drawOver(ctx) {
    ctx.lineCap = 'round';
    for (const p of parts) {
      if (!p.kind || p.kind === CHUNK) continue;
      const u = p.t / p.life;
      if (p.kind === PUFF) {
        const r = p.size * (1 + p.grow * u) * (u < 0.15 ? u / 0.15 : 1 - ((u - 0.15) / 0.85) ** 2);
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0, r), 0, TAU); ctx.fill();
      } else if (p.kind === STREAK) {
        ctx.strokeStyle = p.color; ctx.lineWidth = p.size * (1 - u);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045); ctx.stroke();
      } else {
        const r = lerp(p.grow, p.size, easeOut(u));
        ctx.strokeStyle = p.color; ctx.lineWidth = Math.max(0.5, (p.size - p.grow) * 0.22 * (1 - u));
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.stroke();
      }
    }
  }

  function star(ctx, r, inner, n, turn) {
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = turn + (i * Math.PI) / n;
      const d = i % 2 ? r * inner : r * (i % 4 ? 1 : 0.8);
      ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
    }
    ctx.closePath();
  }

  function drawBooms(ctx, reduced) {
    for (const b of booms) {
      if (!b.on) continue;
      const u = b.t / 0.55, pal = PILOT[b.pilot];
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.lineJoin = 'round';
      if (reduced) {
        ctx.globalAlpha = 1 - u;
        star(ctx, b.r, 0.7, 11, b.turn); ctx.fillStyle = WARM; ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 6; ctx.stroke();
      } else if (b.t < 0.05) {
        ctx.fillStyle = PAPER; ctx.strokeStyle = INK; ctx.lineWidth = 10;
        ctx.beginPath(); ctx.arc(0, 0, b.r * 0.8, 0, TAU); ctx.fill(); ctx.stroke();
      } else if (u < 0.62) {
        const k = easeOut(clamp((u - 0.05) / 0.35, 0, 1));
        const gone = clamp((u - 0.3) / 0.32, 0, 1); // hole eating the star from the inside
        const R = b.r * (0.72 + 0.42 * k);
        ctx.beginPath();
        star(ctx, R, 0.7, 11, b.turn);
        ctx.strokeStyle = INK; ctx.lineWidth = 9 * (1 - gone * 0.6); ctx.stroke();
        star(ctx, R, 0.7, 11, b.turn);
        ctx.moveTo(R * gone * 0.92, 0); ctx.arc(0, 0, R * gone * 0.92, 0, TAU);
        ctx.fillStyle = HOT; ctx.fill('evenodd');
        if (gone < 0.5) {
          star(ctx, R * 0.72, 0.66, 9, b.turn + 0.3);
          ctx.moveTo(R * gone * 0.92, 0); ctx.arc(0, 0, R * gone * 0.92, 0, TAU);
          ctx.fillStyle = pal.main; ctx.fill('evenodd');
          if (gone < 0.1) { star(ctx, R * 0.42, 0.6, 8, b.turn); ctx.fillStyle = PAPER; ctx.fill(); }
        }
      }
      if (u > 0.1) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = pal.main; ctx.lineWidth = Math.max(0.5, 9 * (1 - u));
        ctx.beginPath(); ctx.arc(0, 0, reduced ? MINE.blast : b.r * (0.9 + 0.35 * easeOut(u)), 0, TAU); ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawNumbers(ctx, minSize) {
    for (const n of numbers) {
      if (!n.on) continue;
      const u = n.t / 0.8, size = Math.max(minSize, n.trap ? 27 : 18) * (n.t < 0.08 ? 1.35 : 1);
      ctx.globalAlpha = u > 0.75 ? (1 - u) * 4 : 1;
      text(ctx, String(Math.round(n.n)), n.x + 34, n.y - 26 - 22 * easeOut(u), size, n.trap ? WARM : PAPER, 'center', size * 0.3);
      ctx.globalAlpha = 1;
    }
  }

  return { clear, sparks, puff, ring, boom, wreck, dash, number, update, drawUnder, drawOver, drawBooms, drawNumbers };
}
