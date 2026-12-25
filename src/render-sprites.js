// The moving cast: robots, the pilots inside them, shots and mines. Everything
// is drawn around its own origin in world units; nothing here keeps state.
import { BODY, MINE } from './config.js';
import {
  TAU, INK, PAPER, HOT, METAL, METAL_DARK, SHADOW, PILOT, EMPTY,
  clamp, roundRect, addRound,
} from './render-theme.js';

const LINE = 4;

/**
 * A robot. `v` is the renderer's view of a body: id, x, y, aim, hp, gait, moveDir,
 * lean, recoil, flash, blink, stretch, stretchDir, jitter. pilot -1 = nobody in it.
 */
export function drawRobot(ctx, v, pilot, scale, time) {
  const pal = pilot < 0 ? EMPTY : PILOT[pilot];
  const box = v.id === 0;
  ctx.save();
  ctx.translate(v.x, v.y);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.fillStyle = SHADOW;
  if (box) roundRect(ctx, -15, -12, 45, 42, 8);
  else { ctx.beginPath(); ctx.arc(8, 9, 24, 0, TAU); }
  ctx.fill();

  if (v.stretch > 0.01) {
    ctx.rotate(v.stretchDir);
    ctx.scale(1 + v.stretch * 0.28, 1 - v.stretch * 0.2);
    ctx.rotate(-v.stretchDir);
  }
  if (box) treads(ctx, v); else feet(ctx, v);

  const gunBehind = Math.sin(v.aim) < -0.25;
  if (gunBehind) gun(ctx, v, box, pal);

  ctx.save();
  const kick = v.recoil * 3.5;
  const bob = Math.abs(Math.sin(v.gait * 0.055)) * Math.min(1, v.speed / 120) * 2.2;
  ctx.translate(-Math.cos(v.aim) * kick + v.jitter, -Math.sin(v.aim) * kick - bob);
  ctx.transform(1, 0, -v.lean * 0.2, 1, 0, 0);
  ctx.rotate(v.lean * 0.07);
  const white = v.flash > 0.45;
  if (box) crateHull(ctx, v, pal, white); else drumHull(ctx, v, pal, white);
  cockpit(ctx, v, pilot, box, time);
  damageMarks(ctx, v, box);
  ctx.restore();

  if (!gunBehind) gun(ctx, v, box, pal);
  ctx.restore();
}

function treads(ctx, v) {
  ctx.save();
  ctx.translate(0, 3);
  ctx.rotate(v.moveDir);
  const roll = ((v.gait * 0.8) % 9 + 9) % 9;
  for (const side of [-1, 1]) {
    roundRect(ctx, -25, side * 18 - 8, 50, 16, 6);
    ctx.fillStyle = INK; ctx.fill();
    ctx.strokeStyle = METAL_DARK; ctx.lineWidth = 3; ctx.lineCap = 'butt';
    ctx.beginPath();
    for (let x = -21 + roll; x < 22; x += 9) { ctx.moveTo(x, side * 18 - 5.5); ctx.lineTo(x, side * 18 + 5.5); }
    ctx.stroke();
  }
  ctx.restore();
}

function feet(ctx, v) {
  const c = Math.cos(v.moveDir), s = Math.sin(v.moveDir);
  const step = Math.min(1, v.speed / 90);
  ctx.lineWidth = LINE; ctx.strokeStyle = INK; ctx.fillStyle = METAL_DARK;
  for (const side of [-1, 1]) {
    const swing = Math.sin(v.gait * 0.055 + (side > 0 ? Math.PI : 0)) * 13 * step;
    ctx.beginPath();
    ctx.ellipse(side * 12 + c * swing, 14 + s * swing * 0.8, 8.5, 7, 0, 0, TAU);
    ctx.fill(); ctx.stroke();
  }
}

function gun(ctx, v, box, pal) {
  ctx.save();
  ctx.translate(0, 3);
  ctx.rotate(v.aim);
  ctx.translate(-v.recoil * 8, 0);
  ctx.strokeStyle = INK; ctx.lineWidth = LINE;
  ctx.fillStyle = METAL;
  if (box) {
    ctx.beginPath(); ctx.rect(14, -5.5, 18, 11); ctx.fill(); ctx.stroke();
    ctx.fillStyle = pal.shade;
    ctx.beginPath(); ctx.rect(30, -8.5, 9, 17); ctx.fill(); ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(14, -7); ctx.lineTo(31, -4.5); ctx.lineTo(31, 4.5); ctx.lineTo(14, 7);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = pal.shade;
    ctx.beginPath(); ctx.arc(34, 0, 7.5, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(37, 0, 3, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

function crateHull(ctx, v, pal, white) {
  // Aerial, whipping against the lean.
  ctx.strokeStyle = INK; ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.moveTo(14, -26); ctx.lineTo(15 - v.lean * 7, -36); ctx.stroke();
  ctx.fillStyle = white ? PAPER : HOT; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.rect(11.5 - v.lean * 7, -41, 7, 7); ctx.fill(); ctx.stroke();

  roundRect(ctx, -23, -28, 46, 43, 6);
  ctx.fillStyle = white ? PAPER : pal.main; ctx.fill();
  if (!white) {
    ctx.fillStyle = pal.shade;
    roundRect(ctx, -23, 3, 46, 12, 5); ctx.fill();
    ctx.fillStyle = pal.light; ctx.fillRect(-18, -25.5, 36, 3.5);
  }
  ctx.strokeStyle = INK; ctx.lineWidth = LINE;
  roundRect(ctx, -23, -28, 46, 43, 6); ctx.stroke();
  // Slats on the front: it is a crate, after all.
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-22, 3.5); ctx.lineTo(22, 3.5);
  ctx.moveTo(-9, 4); ctx.lineTo(-9, 14); ctx.moveTo(9, 4); ctx.lineTo(9, 14);
  ctx.stroke();
}

function drumHull(ctx, v, pal, white) {
  ctx.strokeStyle = INK; ctx.lineWidth = LINE; ctx.fillStyle = METAL;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * 23, -5, 6, 0, TAU); ctx.fill(); ctx.stroke(); }
  ctx.fillStyle = white ? PAPER : pal.main;
  ctx.beginPath(); ctx.arc(0, -6, 24, 0, TAU); ctx.fill();
  if (!white) {
    ctx.fillStyle = pal.shade;
    ctx.beginPath(); ctx.arc(0, -6, 24, 0.12 * Math.PI, 0.88 * Math.PI);
    ctx.quadraticCurveTo(0, 14, Math.cos(0.12 * Math.PI) * 24, Math.sin(0.12 * Math.PI) * 24 - 6);
    ctx.fill();
    ctx.strokeStyle = pal.light; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(0, -6, 19.5, 1.15 * Math.PI, 1.7 * Math.PI); ctx.stroke();
  }
  ctx.strokeStyle = INK; ctx.lineWidth = LINE;
  ctx.beginPath(); ctx.arc(0, -6, 24, 0, TAU); ctx.stroke();
  // A stubby cap in place of the crate's aerial.
  ctx.fillStyle = white ? PAPER : HOT; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(-v.lean * 3, -30, 7, 4.5, 0, 0, TAU); ctx.fill(); ctx.stroke();
}

function cockpit(ctx, v, pilot, box, time) {
  const lx = Math.cos(v.aim), ly = Math.sin(v.aim);
  ctx.fillStyle = INK;
  if (box) roundRect(ctx, -16, -21, 32, 22, 5);
  else { ctx.beginPath(); ctx.ellipse(0, -8, 16.5, 14, 0, 0, TAU); }
  ctx.fill();
  if (pilot < 0) {
    // Nobody home: an empty socket.
    ctx.strokeStyle = METAL_DARK; ctx.lineWidth = 3;
    ctx.beginPath();
    for (const s of [-6, 6]) {
      ctx.moveTo(s - 2.5, -12.5); ctx.lineTo(s + 2.5, -7.5); ctx.moveTo(s + 2.5, -12.5); ctx.lineTo(s - 2.5, -7.5);
    }
    ctx.stroke();
    return;
  }
  const panic = v.hp <= 25;
  ctx.save();
  const wob = panic ? Math.sin(time * 38 + v.id) * 1.3 : 0;
  ctx.translate(lx * 2.6 + wob, -9 + ly * 1.6);
  drawSpark(ctx, pilot, 10, lx, ly, v.blink, panic, time, false);
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,244,223,0.55)'; ctx.lineWidth = 2.2;
  ctx.beginPath();
  if (box) { ctx.moveTo(-12, -13); ctx.lineTo(-12, -17); ctx.lineTo(-7, -17); }
  else ctx.arc(0, -8, 13, 1.12 * Math.PI, 1.32 * Math.PI);
  ctx.stroke();
}

/** The pilot: a scrap of living flame. Pilot 0 is round, pilot 1 is cut like a diamond. */
export function drawSpark(ctx, pilot, r, lx, ly, blink, panic, time, outlined) {
  const pal = PILOT[pilot];
  ctx.beginPath();
  if (pilot === 0) {
    const f = Math.sin(time * 9) * 0.1;
    ctx.arc(0, 0, r, -0.32 * Math.PI, 1.32 * Math.PI);
    ctx.lineTo(-r * 0.3, -r * (1.32 + f)); ctx.lineTo(0, -r * 0.98); ctx.lineTo(r * 0.38, -r * (1.42 - f));
  } else {
    const d = r * (1.28 + Math.sin(time * 9) * 0.05);
    ctx.moveTo(0, -d * 1.02);
    ctx.quadraticCurveTo(r * 0.62, -r * 0.62, d, 0); ctx.quadraticCurveTo(r * 0.62, r * 0.62, 0, d * 0.92);
    ctx.quadraticCurveTo(-r * 0.62, r * 0.62, -d, 0); ctx.quadraticCurveTo(-r * 0.62, -r * 0.62, 0, -d * 1.02);
  }
  ctx.closePath();
  if (outlined) { ctx.strokeStyle = INK; ctx.lineWidth = r * 0.5; ctx.lineJoin = 'round'; ctx.stroke(); }
  ctx.fillStyle = outlined ? pal.main : pal.light;
  ctx.fill();
  const ex = lx * r * 0.3, ey = ly * r * 0.26;
  if (panic) {
    for (const s of [-1, 1]) {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = r * 0.17;
      ctx.beginPath(); ctx.arc(s * r * 0.43, -r * 0.2, r * 0.36, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = INK;
      ctx.beginPath(); ctx.arc(s * r * 0.43 + lx * r * 0.13, -r * 0.2 + ly * r * 0.13, r * 0.13, 0, TAU); ctx.fill();
    }
    ctx.beginPath(); ctx.ellipse(0, r * 0.52, r * 0.24, r * (0.24 + 0.08 * Math.sin(time * 30)), 0, 0, TAU); ctx.fill();
    return;
  }
  ctx.fillStyle = INK;
  const open = clamp(1 - blink, 0.12, 1);
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.ellipse(s * r * 0.38 + ex, ey - r * 0.04, r * 0.2, r * 0.4 * open, 0, 0, TAU); ctx.fill();
  }
}

const CRACKS = [ // two for the crate, two for the drum
  [[-23, -14], [-17, -10], [-19, -4], [-12, 1], [-15, 8]], [[23, -20], [17, -23], [12, -20], [8, -27]],
  [[-20, -19], [-16, -14], [-19, -8], [-14, 3], [-17, 9]], [[13, 14], [11, 7], [17, 4], [16, -3], [23, -5]],
];
function crack(ctx, pts) {
  ctx.beginPath();
  for (const p of pts) ctx.lineTo(p[0], p[1]);
  ctx.stroke();
}

function damageMarks(ctx, v, box) {
  if (v.hp > 75) return;
  ctx.strokeStyle = INK; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
  crack(ctx, CRACKS[box ? 0 : 2]);
  if (v.hp > 50) return;
  crack(ctx, CRACKS[box ? 1 : 3]);
  // A riveted patch over the worst dent.
  ctx.save();
  ctx.translate(box ? 14 : 9, box ? 8 : 11); ctx.rotate(-0.25);
  ctx.fillStyle = METAL; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.rect(-7, -5, 14, 10); ctx.fill(); ctx.stroke();
  ctx.fillStyle = INK; ctx.fillRect(-5, -1, 2.4, 2.4); ctx.fillRect(2.6, -1, 2.4, 2.4);
  ctx.restore();
  if (v.hp > 25) return;
  // A corner torn off, and the glass gone.
  ctx.fillStyle = INK;
  ctx.beginPath();
  if (box) { ctx.moveTo(-25, -30); ctx.lineTo(-8, -30); ctx.lineTo(-13, -23); ctx.lineTo(-18, -22); ctx.lineTo(-20, -15); ctx.lineTo(-25, -13); }
  else { ctx.moveTo(9, -30); ctx.lineTo(12, -22); ctx.lineTo(18, -21); ctx.lineTo(19, -13); ctx.lineTo(25, -12); ctx.arc(0, -6, 26, -0.25, -1.15, true); }
  ctx.fill();
  ctx.strokeStyle = PAPER; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(15, -4); ctx.lineTo(9, -7); ctx.lineTo(10, -12); ctx.moveTo(9, -7); ctx.lineTo(6, -2); ctx.stroke();
}

/** Simple outline of a body, used for HUD icons, rings and wreck pieces. */
export function bodyIcon(ctx, bodyId, x, y, r) {
  ctx.beginPath();
  if (bodyId === 0) addRound(ctx, x - r * 0.92, y - r * 0.92, r * 1.84, r * 1.84, r * 0.35);
  else ctx.arc(x, y, r, 0, TAU);
}

export function drawBullet(ctx, owner, x, y, vx, vy, tail) {
  const pal = PILOT[owner];
  const v = Math.hypot(vx, vy) || 1;
  const c = vx / v, s = vy / v;
  ctx.save();
  ctx.translate(x, y);
  ctx.transform(c, s, -s, c, 0, 0);
  ctx.lineJoin = 'round';
  if (tail > 6) {
    ctx.fillStyle = pal.shade;
    ctx.beginPath(); ctx.moveTo(0, -6.5); ctx.lineTo(-tail, 0); ctx.lineTo(0, 6.5); ctx.fill();
  }
  ctx.strokeStyle = INK; ctx.lineWidth = 6;
  ctx.fillStyle = pal.main;
  ctx.beginPath();
  if (owner === 0) ctx.arc(0, 0, 7.5, 0, TAU);
  else { ctx.moveTo(13, 0); ctx.lineTo(0, 8); ctx.lineTo(-13, 0); ctx.lineTo(0, -8); ctx.closePath(); }
  ctx.stroke(); ctx.fill();
  ctx.fillStyle = pal.light;
  ctx.beginPath();
  if (owner === 0) ctx.arc(2, 0, 3.4, 0, TAU);
  else { ctx.moveTo(8, 0); ctx.lineTo(1, 3.5); ctx.lineTo(-5, 0); ctx.lineTo(1, -3.5); }
  ctx.fill();
  ctx.restore();
}

export function mineShape(ctx, owner, r) {
  ctx.beginPath();
  if (owner === 0) { ctx.arc(0, 0, r, 0, TAU); return; }
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8, d = i % 2 ? r * 0.66 : r * 1.35;
    ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  ctx.closePath();
}

/** Floor marks that belong under everything: trigger ring, or the blast once lit. */
export function drawMineGround(ctx, m, time, reduced) {
  const pal = PILOT[m.owner];
  if (m.arm > 0) return;
  if (m.fuse < 0) {
    ctx.strokeStyle = pal.main; ctx.globalAlpha = 0.85; ctx.lineWidth = 3.5;
    ctx.setLineDash(DASH);
    ctx.lineDashOffset = reduced ? 0 : -time * 9;
    ctx.beginPath(); ctx.arc(m.x, m.y, MINE.trigger, 0, TAU); ctx.stroke();
    ctx.setLineDash(SOLID);
    ctx.globalAlpha = 1;
    return;
  }
  const t = 1 - clamp(m.fuse / MINE.fuse, 0, 1);
  ctx.globalAlpha = 0.34; ctx.fillStyle = HOT;
  ctx.beginPath(); ctx.arc(m.x, m.y, MINE.blast, 0, TAU); ctx.fill();
  ctx.globalAlpha = 0.6;
  ctx.beginPath(); ctx.arc(m.x, m.y, Math.max(0, MINE.blast * t), 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 9; ctx.strokeStyle = INK;
  ctx.beginPath(); ctx.arc(m.x, m.y, MINE.blast, 0, TAU); ctx.stroke();
  ctx.lineWidth = 4.5; ctx.strokeStyle = pal.main; ctx.stroke();
}
const DASH = [9, 9], SOLID = [];

export function drawMine(ctx, m, scale, time, reduced) {
  const pal = PILOT[m.owner];
  const arming = m.arm > 0, lit = m.fuse >= 0;
  ctx.save();
  ctx.translate(m.x, m.y);
  const age = arming ? 1 - m.arm / MINE.arm : 1;
  let s = scale;
  if (lit && !reduced) s *= 1.12 + 0.14 * Math.sin(time * 50);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  if (arming) {
    // Not live yet: a hollow outline that fills like a dial.
    mineShape(ctx, m.owner, MINE.r - 1);
    ctx.fillStyle = INK; ctx.globalAlpha = 0.5; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.main; ctx.lineWidth = 3; ctx.setLineDash(ARMING); ctx.stroke(); ctx.setLineDash(SOLID);
    ctx.fillStyle = pal.main;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 8, -Math.PI / 2, -Math.PI / 2 + age * TAU); ctx.fill();
    ctx.restore();
    return;
  }
  ctx.translate(4, 5); mineShape(ctx, m.owner, MINE.r + 1); ctx.fillStyle = SHADOW; ctx.fill(); ctx.translate(-4, -5);
  mineShape(ctx, m.owner, MINE.r);
  ctx.strokeStyle = INK; ctx.lineWidth = 8; ctx.stroke();
  ctx.fillStyle = lit ? (Math.sin(time * 50) > 0 && !reduced ? PAPER : HOT) : pal.main; ctx.fill();
  mineShape(ctx, m.owner, MINE.r * 0.58);
  ctx.fillStyle = INK; ctx.fill();
  const on = lit || reduced || (time * 1.4 + m.id * 0.37) % 1 < 0.5;
  ctx.fillStyle = on ? (lit ? PAPER : HOT) : '#7a2a22';
  ctx.beginPath(); ctx.arc(0, 0, 4.2, 0, TAU); ctx.fill();
  ctx.restore();
}
const ARMING = [6, 5];

/** Dash readiness: an arc hugging the underside of the body. */
export function drawDashArc(ctx, v, pilot, scale) {
  const from = 0.22 * Math.PI, len = 0.56 * Math.PI, r = 38 * scale;
  const ready = 1 - clamp(v.dashCd / BODY.dashCooldown, 0, 1);
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK; ctx.lineWidth = 8.5;
  ctx.beginPath(); ctx.arc(v.x, v.y, r, from, from + len); ctx.stroke();
  if (ready < 0.02) return;
  ctx.strokeStyle = ready >= 1 ? (pilot < 0 ? EMPTY.main : PILOT[pilot].main) : METAL_DARK;
  ctx.lineWidth = 4 + v.dashPop * 3;
  ctx.beginPath(); ctx.arc(v.x, v.y, r, from + len * (1 - ready), from + len); ctx.stroke();
}

/** A tag with a pointer, used for YOU. (x, y) is the tip. */
export function drawTag(ctx, pilot, x, y, w, h, tip) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - tip, y - tip);
  ctx.lineTo(x - w / 2, y - tip); ctx.lineTo(x - w / 2, y - tip - h);
  ctx.lineTo(x + w / 2, y - tip - h); ctx.lineTo(x + w / 2, y - tip); ctx.lineTo(x + tip, y - tip);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK; ctx.lineWidth = h * 0.3; ctx.stroke();
  ctx.fillStyle = PILOT[pilot].main; ctx.fill();
}

