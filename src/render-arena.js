// The parts of the arena that do not move, painted once per round into an
// offscreen canvas: floor, markings, walls, and the scorch marks left by mines.
import { WORLD } from './config.js';
import { TAU, INK, rng } from './render-theme.js';

const T = 32;
const COOL = {
  floor: '#b5402c', detail: '#a43725', chip: '#c04a33', shadow: '#84291c',
  top: '#5c2028', edge: '#7d333c', seam: '#43161d', scorch: '#7b2519', mark: '#a03422',
};
const MOLTEN = {
  floor: '#7c211f', detail: '#66191b', chip: '#8c2a22', shadow: '#4d1015',
  top: '#8f2c20', edge: '#ff6a26', seam: '#5a1717', scorch: '#4a1014', mark: '#66191b',
};
const LAVA = '#f0602a';

export function paintArena(ctx, map, molten) {
  const c = molten ? MOLTEN : COOL;
  const { w: W, h: H } = WORLD;
  ctx.fillStyle = c.floor;
  ctx.fillRect(0, 0, W, H);
  paintFloor(ctx, c, molten);
  paintMarkings(ctx, map, c);
  paintShadows(ctx, map, c);
  paintWalls(ctx, map, c, molten);
}

function paintFloor(ctx, c, molten) {
  const rand = rng(7);
  const bw = 128, bh = 64;
  const rows = Math.ceil(WORLD.h / bh), cols = Math.ceil(WORLD.w / bw) + 1;
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const x = q * bw - (r % 2 ? bw / 2 : 0) + 0, y = r * bh + 8, k = rand();
      if (k < 0.1) { ctx.fillStyle = c.detail; ctx.fillRect(x, y, bw, bh); }
      else if (k < 0.17) { ctx.fillStyle = c.chip; ctx.fillRect(x, y, bw, bh); }
    }
  }
  ctx.strokeStyle = c.detail;
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let r = 0; r <= rows; r++) {
    const y = r * bh + 8;
    ctx.moveTo(0, y); ctx.lineTo(WORLD.w, y);
    for (let q = 0; q < cols; q++) {
      const x = q * bw - (r % 2 ? bw / 2 : 0);
      ctx.moveTo(x, y); ctx.lineTo(x, y + bh);
    }
  }
  ctx.stroke();
  // Little firing chips, so the big flat areas have some grain.
  ctx.fillStyle = c.detail;
  for (let i = 0; i < 46; i++) {
    const x = rand() * WORLD.w, y = rand() * WORLD.h, s = 4 + rand() * 6;
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + s, y + s * 0.4); ctx.lineTo(x + s * 0.3, y + s);
    ctx.fill();
  }
  if (!molten) return;
  // Mortar that has melted: runs of brick edges, kept to a jagged few.
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const runs = [];
  for (let i = 0; i < 11; i++) {
    let r = 1 + Math.floor(rand() * (rows - 2)), q = 1 + Math.floor(rand() * (cols - 3));
    let x = q * bw - (r % 2 ? bw / 2 : 0), y = r * bh + 8;
    const pts = [[x, y]];
    const n = 3 + Math.floor(rand() * 4);
    for (let j = 0; j < n; j++) {
      if (j % 2) { x += (rand() < 0.5 ? -1 : 1) * bw / 2; }
      else { const s = rand() < 0.5 ? -0.55 : 0.55; y += s * bh; x += (rand() - 0.5) * 16; }
      pts.push([x, y]);
    }
    runs.push(pts);
  }
  for (const [col, lw] of [['#4d1015', 13], [LAVA, 5]]) {
    ctx.strokeStyle = col; ctx.lineWidth = lw;
    ctx.beginPath();
    for (const pts of runs) pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
}

function paintMarkings(ctx, map, c) {
  const cx = WORLD.w / 2, cy = WORLD.h / 2;
  ctx.strokeStyle = c.mark; ctx.fillStyle = c.mark;
  ctx.lineWidth = 18; ctx.lineCap = 'butt';
  // Two arrows chasing each other: the game's sign, painted round the centre.
  const R = 172;
  for (const a of [0.25, 0.25 + Math.PI]) {
    ctx.beginPath(); ctx.arc(cx, cy, R, a, a + 2.35); ctx.stroke();
    const e = a + 2.35;
    ctx.save();
    ctx.translate(cx + Math.cos(e) * R, cy + Math.sin(e) * R);
    ctx.rotate(e + Math.PI / 2);
    ctx.beginPath(); ctx.moveTo(-4, -28); ctx.lineTo(36, 0); ctx.lineTo(-4, 28); ctx.fill();
    ctx.restore();
  }
  ctx.lineWidth = 9;
  for (const p of map.spawns) {
    ctx.beginPath(); ctx.arc(p.x, p.y, 50, 0, TAU); ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const a = i * TAU / 4;
      ctx.beginPath();
      ctx.moveTo(p.x + Math.cos(a) * 50, p.y + Math.sin(a) * 50);
      ctx.lineTo(p.x + Math.cos(a) * 68, p.y + Math.sin(a) * 68);
      ctx.stroke();
    }
  }
}

function paintShadows(ctx, map, c) {
  const dx = 12, dy = 14;
  ctx.fillStyle = c.shadow;
  ctx.beginPath();
  for (const { x, y, w, h } of map.blocks) {
    ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w + dx, y + dy);
    ctx.lineTo(x + w + dx, y + h + dy); ctx.lineTo(x + dx, y + h + dy); ctx.lineTo(x, y + h);
    ctx.closePath();
  }
  ctx.rect(T, T, WORLD.w - 2 * T, dy);
  ctx.rect(T, T, dx, WORLD.h - 2 * T);
  ctx.fill();
}

function paintWalls(ctx, map, c, molten) {
  const { w: W, h: H } = WORLD;
  ctx.fillStyle = INK;
  for (const w of map.walls) ctx.fillRect(w.x, w.y, w.w, w.h);
  // Top faces stop short of the lower edge, which leaves the wall's dark front showing.
  ctx.fillStyle = c.top;
  ctx.beginPath();
  ctx.rect(5, 5, W - 10, H - 10);
  ctx.rect(T - 5, T - 13, W - 2 * T + 10, H - 2 * T + 18);
  ctx.fill('evenodd');
  for (const b of map.blocks) ctx.fillRect(b.x + 5, b.y + 5, b.w - 10, b.h - 19);
  // Seams between the bricks on top.
  ctx.fillStyle = c.seam;
  for (let x = 64; x < W - 20; x += 64) { ctx.fillRect(x - 2, 5, 4, T - 18); ctx.fillRect(x - 34, H - T + 5, 4, T - 10); }
  for (let y = 60; y < H - 30; y += 60) { ctx.fillRect(5, y, T - 10, 4); ctx.fillRect(W - T + 5, y, T - 10, 4); }
  for (const b of map.blocks) {
    const n = Math.round((b.w > b.h ? b.w : b.h) / 50);
    for (let i = 1; i < n; i++) {
      if (b.w > b.h) ctx.fillRect(b.x + (b.w * i) / n - 2, b.y + 5, 4, b.h - 19);
      else ctx.fillRect(b.x + 5, b.y + ((b.h - 14) * i) / n - 2, b.w - 10, 4);
    }
    if (b.w === b.h) kilnMouth(ctx, b, c, molten);
  }
  ctx.fillStyle = c.edge;
  for (const b of map.blocks) {
    if (map.blocks.some((o) => o !== b && o.x === b.x && o.y === b.y && o.w > b.w)) continue;
    ctx.fillRect(b.x + 5, b.y + 5, b.w - 10, 4);
  }
  ctx.fillRect(T - 5, T - 17, W - 2 * T + 10, 4);
  ctx.fillRect(T - 5, H - T + 5, W - 2 * T + 10, 4);
}

/** The square block in the middle of the Kiln map: a round furnace lid. */
function kilnMouth(ctx, b, c, molten) {
  const x = b.x + b.w / 2, y = b.y + b.h / 2 - 5;
  ctx.fillStyle = c.top; ctx.fillRect(b.x + 5, b.y + 5, b.w - 10, b.h - 19);
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(x, y, 31, 0, TAU); ctx.fill();
  ctx.fillStyle = molten ? LAVA : '#d9512c'; ctx.beginPath(); ctx.arc(x, y, 24, 0, TAU); ctx.fill();
  ctx.fillStyle = INK;
  for (const o of [-14, -3, 8]) ctx.fillRect(x - 26, y + o, 52, 6);
}

/** A burnt star on the floor. Clipped so it never climbs the walls. */
export function paintScorch(ctx, map, molten, { x, y, r, seed }) {
  const c = molten ? MOLTEN : COOL;
  const rand = rng(seed * 977 + 13);
  ctx.save();
  ctx.beginPath();
  ctx.rect(T, T, WORLD.w - 2 * T, WORLD.h - 2 * T);
  ctx.clip();
  for (const b of map.blocks) {
    ctx.beginPath();
    ctx.rect(0, 0, WORLD.w, WORLD.h);
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip('evenodd');
  }
  ctx.fillStyle = c.scorch;
  ctx.beginPath();
  const n = 22, turn = rand() * TAU;
  for (let i = 0; i < n; i++) {
    const a = turn + (i / n) * TAU, d = r * (i % 2 ? 0.5 + rand() * 0.1 : 0.72 + rand() * 0.32);
    ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  ctx.fill();
  ctx.fillStyle = c.floor;
  ctx.beginPath(); ctx.arc(x + 3, y + 3, r * 0.2, 0, TAU); ctx.fill();
  ctx.restore();
}
