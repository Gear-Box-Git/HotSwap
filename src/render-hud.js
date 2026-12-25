// The strip above the arena. Colour is the pilot, the little square or round
// icon is the body, so when bodies trade the bars visibly change sides.
import { BODY, MINE } from './config.js';
import {
  TAU, INK, PAPER, HOT, WARM, METAL_DARK, PILOT, EMPTY, clamp, lerp, easeInOut,
  roundRect, sign, text, textWidth, fitText, BODY_FONT,
} from './render-theme.js';
import { bodyIcon, mineShape } from './render-sprites.js';

const SLOT = '#4a1c26';

/** r = {x, y, w, h} in CSS px. `hud` is view state kept by the renderer. */
export function drawHud(ctx, r, s, hud, o) {
  const k = r.h / 64;
  const cx = r.x + r.w / 2;
  const R = r.h * 0.56;
  const panel = r.w / 2 - R - 12 * k;
  for (let p = 0; p < 2; p++) panelFor(ctx, r, s, hud, o, p, panel, k);
  bars(ctx, r, s, hud, o, panel, k);
  timer(ctx, cx, r.y + r.h * 0.66, R, s, hud, o, k);
}

const slotX = (r, p, d) => (p ? r.x + r.w - d : r.x + d); // d = distance from the outer edge

function panelFor(ctx, r, s, hud, o, p, panel, k) {
  const pal = PILOT[p];
  const pilot = s.pilots[p];
  const y1 = r.y + 12 * k, y3 = r.y + 53.5 * k;

  // Score pips, nearest the clock.
  const pr = 5.6 * k, gap = 17 * k;
  const n = s.roundsToWin;
  const pipsW = n * gap;
  for (let i = 0; i < n; i++) {
    const x = slotX(r, p, panel - (n - 1 - i) * gap - pr * 1.3);
    const won = i < s.score[p];
    const pop = won && i === s.score[p] - 1 ? hud.pip[p] : 0;
    sign(ctx, p, x, y1, pr * (1 + pop * 0.9));
    ctx.fillStyle = won ? pal.main : SLOT; ctx.fill();
    ctx.strokeStyle = won ? PAPER : METAL_DARK; ctx.lineWidth = won ? 0 : 1.6 * k;
    if (!won) ctx.stroke();
  }

  const label = String(o.names[p]);
  const size = fitText(ctx, label, Math.max(12, 15 * k), panel - pipsW - 8 * k, BODY_FONT);
  text(ctx, label, slotX(r, p, 0), y1, size, pal.main, p ? 'right' : 'left', 0, BODY_FONT);

  // Mines in hand, then how close the next one is.
  const shake = hud.denied[p] > 0 && !o.reducedMotion ? Math.sin(hud.denied[p] * 60) * 3 * k * hud.denied[p] : 0;
  const mr = 6 * k;
  for (let i = 0; i < MINE.maxCharges; i++) {
    const have = i < pilot.charges;
    ctx.save();
    ctx.translate(slotX(r, p, (35 + i * 19) * k) + shake, y3);
    const pop = have && i === pilot.charges - 1 ? hud.charge[p] : 0;
    ctx.scale(1 + pop * 0.8, 1 + pop * 0.8);
    mineShape(ctx, p, mr);
    if (have) {
      ctx.fillStyle = pal.main; ctx.fill();
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(0, 0, mr * 0.42, 0, TAU); ctx.fill();
    } else {
      ctx.strokeStyle = hud.denied[p] > 0 ? HOT : METAL_DARK; ctx.lineWidth = 1.6 * k; ctx.stroke();
    }
    ctx.restore();
  }
  const full = pilot.charges >= MINE.maxCharges;
  const bx = 35 * k + MINE.maxCharges * 19 * k - 4 * k, bw = Math.min(64 * k, panel - bx);
  if (bw > 12) {
    const x0 = slotX(r, p, bx), h = 6 * k;
    ctx.fillStyle = SLOT;
    ctx.fillRect(p ? x0 - bw : x0, y3 - h / 2, bw, h);
    const f = full ? 1 : pilot.chargeProgress / MINE.damagePerCharge;
    ctx.fillStyle = full ? METAL_DARK : pal.main;
    ctx.fillRect(p ? x0 - bw * f : x0, y3 - h / 2, bw * f, h);
  }
  // Which way the bar runs is mirrored, so mark the wells for both bars here.
  const bh = 20 * k, y2 = r.y + 32.5 * k, wx = slotX(r, p, 27 * k), ww = panel - 27 * k;
  roundRect(ctx, p ? wx - ww : wx, y2 - bh / 2, ww, bh, 4 * k);
  ctx.fillStyle = SLOT; ctx.fill();
}

function bars(ctx, r, s, hud, o, panel, k) {
  const y2 = r.y + 32.5 * k, bh = 20 * k, ww = panel - 27 * k;
  // Draw the round body second: when they cross, one rides over the other.
  for (let id = 0; id < 2; id++) {
    const b = s.bodies[id], now = s.pilots[0].body === id ? 0 : 1;
    let from = now, u = 1;
    if (hud.swap < 1) { from = 1 - now; u = easeInOut(clamp((hud.swap - 0.1) / 0.6, 0, 1)); }
    const crossing = from !== now && u < 1;
    let alpha = 1;
    if (o.reducedMotion && crossing) { alpha = Math.abs(u - 0.5) * 2; u = u < 0.5 ? 0 : 1; }
    const lift = crossing ? Math.sin(u * Math.PI) * (id ? 1 : -1) * 15 * k : 0;
    const pal = crossing && u > 0 ? (o.reducedMotion ? PILOT[u < 0.5 ? from : now] : EMPTY) : PILOT[u < 0.5 ? from : now];
    const f = clamp(b.hp / BODY.hp, 0, 1), lag = clamp(hud.lag[id] / BODY.hp, f, 1);
    const left = (p, w) => (p ? r.x + r.w - 27 * k - w : r.x + 27 * k);
    ctx.globalAlpha = alpha;
    const y = y2 + lift;
    if (lag > f + 0.004) {
      const w = ww * lag;
      roundRect(ctx, lerp(left(from, w), left(now, w), u), y - bh / 2, w, bh, 4 * k);
      ctx.fillStyle = PAPER; ctx.fill();
    }
    const w = ww * f, low = b.hp <= 25 && b.alive;
    if (w > 0.5) {
      roundRect(ctx, lerp(left(from, w), left(now, w), u), y - bh / 2, w, bh, 4 * k);
      ctx.fillStyle = low && (o.reducedMotion || hud.time % 0.4 < 0.2) ? HOT : pal.main; ctx.fill();
      if (crossing && !o.reducedMotion) { ctx.strokeStyle = INK; ctx.lineWidth = 3 * k; ctx.stroke(); }
    }
    const ix = lerp(slotX(r, from, 11 * k), slotX(r, now, 11 * k), u);
    bodyIcon(ctx, id, ix, y, 9 * k);
    ctx.fillStyle = pal.main; ctx.fill();
    bodyIcon(ctx, id, ix, y, 4 * k);
    ctx.fillStyle = INK; ctx.fill();
    // The number sits on the fill while there is room, and beside it when there is not.
    const str = String(Math.ceil(b.hp)), size = Math.max(11, 13 * k), tw = textWidth(ctx, str, size);
    const inside = w > tw + 12 * k, p = u < 0.5 ? from : now;
    if (crossing) {
      if (inside) text(ctx, str, lerp(left(from, w), left(now, w), u) + w / 2, y, size, INK);
    } else {
      text(ctx, str, slotX(r, p, 27 * k + (inside ? 6 * k : w + 6 * k)), y, size, inside ? INK : PAPER, p ? 'right' : 'left');
    }
    ctx.globalAlpha = 1;
  }
}

function timer(ctx, x, y, R, s, hud, o, k) {
  const swapping = s.phase === 'swapping', live = s.phase === 'live';
  const left = Math.max(0, s.swapT), n = Math.ceil(left - 1e-6);
  const close = live && left <= 3;
  const beat = close && !o.reducedMotion ? 1 - (n - left) : 0; // 1 at the top of each second
  const scale = close ? 1.05 + 0.13 * beat ** 3 : 1;
  ctx.save();
  ctx.translate(x, y); ctx.scale(scale, scale);
  if (close && !o.reducedMotion) ctx.rotate(Math.sin(hud.time * 45) * 0.02 * (4 - n));
  ctx.beginPath(); ctx.arc(0, 0, R + 4 * k, 0, TAU); ctx.fillStyle = INK; ctx.fill();
  const face = swapping ? PAPER : close ? HOT : left <= 5 && live ? '#8f2c20' : '#5c2028';
  ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fillStyle = face; ctx.fill();

  if (swapping) {
    arrows(ctx, R * 0.56, o.reducedMotion ? 0 : -easeInOut(clamp(hud.swap, 0, 1)) * Math.PI);
    ctx.restore();
    return;
  }
  // One notch per second left, burning down clockwise.
  const len = Math.round(s.swapLen), step = TAU / len, rr = R * 0.86;
  ctx.lineWidth = R * 0.16; ctx.lineCap = 'butt';
  for (let i = 0; i < len; i++) {
    const a0 = -Math.PI / 2 + i * step + 0.05, a1 = a0 + step - 0.1;
    const f = clamp(left - (len - 1 - i), 0, 1);
    if (f < 1) { ctx.strokeStyle = INK; ctx.beginPath(); ctx.arc(0, 0, rr, a0, a1); ctx.stroke(); }
    if (f > 0) {
      ctx.strokeStyle = close ? PAPER : left <= 5 ? WARM : PAPER;
      ctx.beginPath(); ctx.arc(0, 0, rr, a1 - (a1 - a0) * f, a1); ctx.stroke();
    }
  }
  const str = String(n), size = Math.min(R * 0.92, (R * 1.25 * R) / textWidth(ctx, str, R));
  text(ctx, str, 0, -R * 0.08, size, close ? INK : PAPER);
  text(ctx, 'SWAP', 0, R * 0.47, Math.max(7.5, R * 0.23), close ? INK : left <= 5 && live ? WARM : '#d9b9a0', 'center', 0, BODY_FONT);
  ctx.restore();
}

/** Two arrows chasing each other, one in each pilot's colour. */
export function arrows(ctx, r, turn) {
  ctx.save();
  ctx.rotate(turn);
  ctx.lineCap = 'butt';
  for (let p = 0; p < 2; p++) {
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = ctx.fillStyle = pass ? PILOT[p].main : INK;
      ctx.lineWidth = r * (pass ? 0.34 : 0.62);
      ctx.beginPath(); ctx.arc(0, 0, r, p * Math.PI + 0.25, p * Math.PI + 2.2); ctx.stroke();
      const e = p * Math.PI + 2.2;
      ctx.save();
      ctx.translate(Math.cos(e) * r, Math.sin(e) * r); ctx.rotate(e + Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(-r * 0.05, -r * 0.5); ctx.lineTo(r * 0.66, 0); ctx.lineTo(-r * 0.05, r * 0.5); ctx.closePath();
      if (!pass) { ctx.lineWidth = r * 0.28; ctx.lineJoin = 'round'; ctx.stroke(); }
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}
