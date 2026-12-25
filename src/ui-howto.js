// The three how-to-play pictures, drawn with the game's own robots and mines so
// what you learn here is exactly what you will see in the arena.
import { drawMine, drawRobot } from './render-sprites.js';
import { INK, PAPER, PILOT, HOT, TAU, text } from './render-theme.js';

const W = 240, H = 150;
const view = (id, x, y, extra) => ({
  id, x, y, aim: id === 0 ? 0 : Math.PI, hp: 100, gait: 0, moveDir: 0, speed: 0, lean: 0, recoil: 0,
  flash: 0, blink: 0, stretch: 0, stretchDir: 0, jitter: 0, dashCd: 0, dashPop: 0, ...extra,
});
const mine = (x, y, fuse = -1) => ({ id: 0, owner: 0, x, y, arm: 0, fuse });

function clockFace(ctx, label) {
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.arc(W / 2, 30, 19, 0, TAU); ctx.fill();
  text(ctx, label, W / 2, 30, 20, PAPER);
}

function arrow(ctx, colour, from, to, bow) {
  const mx = (from.x + to.x) / 2, my = from.y + bow * 2;
  const a = Math.atan2(to.y - my, to.x - mx), c = Math.cos(a), s = Math.sin(a);
  const head = () => {
    ctx.beginPath();
    ctx.moveTo(to.x + c * 9, to.y + s * 9);
    ctx.lineTo(to.x - c * 9 - s * 11, to.y - s * 9 + c * 11);
    ctx.lineTo(to.x - c * 9 + s * 11, to.y - s * 9 - c * 11);
    ctx.closePath();
  };
  ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
  for (const [col, w, o] of [[INK, 14, 7], [colour, 7, 0]]) {
    ctx.strokeStyle = ctx.fillStyle = col;
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.quadraticCurveTo(mx, my, to.x - c * 6, to.y - s * 6); ctx.stroke();
    head();
    if (o) { ctx.lineWidth = o; ctx.stroke(); }
    ctx.fill();
  }
}

function burst(ctx, x, y) {
  for (const [r, col] of [[73, INK], [67, HOT], [50, PILOT[0].main]]) {
    ctx.fillStyle = col;
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = (i * TAU) / 24 + 0.1, d = i % 2 ? r * 0.76 : r;
      ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.92);
    }
    ctx.closePath(); ctx.fill();
  }
}

const SCENES = {
  plant(ctx) {
    clockFace(ctx, '2');
    drawRobot(ctx, view(0, 62, 78), 0, 1.15, 0);
    drawMine(ctx, mine(62, 118), 1.1, 0, true);
    drawRobot(ctx, view(1, 184, 88), 1, 1.15, 0);
  },
  swap(ctx) {
    drawRobot(ctx, view(0, 62, 78), -1, 1.15, 0);
    drawMine(ctx, mine(62, 118), 1.1, 0, true);
    drawRobot(ctx, view(1, 184, 88), -1, 1.15, 0);
    arrow(ctx, PILOT[0].main, { x: 78, y: 40 }, { x: 166, y: 42 }, -14);
    arrow(ctx, PILOT[1].main, { x: 168, y: 122 }, { x: 88, y: 122 }, 10);
  },
  boom(ctx) {
    burst(ctx, 62, 84);
    drawRobot(ctx, view(0, 62, 80, { hp: 24 }), 1, 1.15, 0);
    drawRobot(ctx, view(1, 184, 88), 0, 1.15, 0);
  },
};

export function drawScenes(root) {
  for (const canvas of root.querySelectorAll('canvas[data-scene]')) {
    const scale = 3;
    canvas.width = W * scale; canvas.height = H * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = '#b5402c'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#a43725';
    for (let y = 0, r = 0; y < H; y += 30, r++) for (let x = r % 2 ? -30 : 0; x < W; x += 60) ctx.fillRect(x + 2, y + 2, 26, 26);
    SCENES[canvas.dataset.scene](ctx);
  }
}
