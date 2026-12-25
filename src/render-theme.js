// Colours, type and small drawing helpers shared by the render-*.js modules.
export const TAU = Math.PI * 2;

export const INK = '#2a0f14';
export const PAPER = '#fff4df';
export const HOT = '#ff5a2a';
export const WARM = '#ff9d52';
export const METAL = '#ecd6b8';
export const METAL_DARK = '#a98873';
export const SHADOW = 'rgba(42,15,20,0.42)';

// Index = pilot id; EMPTY is a body nobody is driving (mid-swap).
export const PILOT = [
  { main: '#ffe066', shade: '#e3a52b', light: '#fff6c9' },
  { main: '#7fe3ff', shade: '#3a9fce', light: '#e2f9ff' },
];
export const EMPTY = { main: '#cdb7a0', shade: '#94796a', light: '#e6d6c2' };

export const DISPLAY = '"Rubik Mono One", "Arial Black", Impact, sans-serif';
export const BODY_FONT = 'Rubik, "Segoe UI", system-ui, sans-serif';

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const easeOut = (t) => 1 - (1 - t) ** 3;
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
/** Overshoots past 1 and settles; for things that pop in. */
export const easeBack = (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

/** Small seeded generator, so decoration is the same on every redraw. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Adds a rounded rectangle to the current path. */
export function addRound(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  addRound(ctx, x, y, w, h, r);
}

/** The pilot's sign, used for pips, shots and tags: 0 is a disc, 1 a diamond. */
export function sign(ctx, pilot, x, y, r) {
  ctx.beginPath();
  if (pilot === 0) ctx.arc(x, y, r, 0, TAU);
  else {
    const d = r * 1.22;
    ctx.moveTo(x + d, y); ctx.lineTo(x, y + d); ctx.lineTo(x - d, y); ctx.lineTo(x, y - d);
    ctx.closePath();
  }
}

// The display face is monospaced, which leaves a hole between words; close it up.
const tidy = (str, font) => (font === DISPLAY ? str.replaceAll(' ', '\u2005') : str);

// Text widths are measured once at 100px and scaled from there.
const widths = new Map();
export const forgetTextWidths = () => widths.clear();
export function textWidth(ctx, str, size, font = DISPLAY) {
  const key = font + str;
  let w = widths.get(key);
  if (w === undefined) {
    if (widths.size > 400) widths.clear();
    const was = ctx.font;
    ctx.font = `${font === DISPLAY ? '' : '700 '}100px ${font}`;
    w = ctx.measureText(tidy(str, font)).width;
    ctx.font = was;
    widths.set(key, w);
  }
  return (w * size) / 100;
}

/** Largest size up to `size` at which `str` fits in maxW. */
export const fitText = (ctx, str, size, maxW, font) =>
  Math.min(size, (size * maxW) / Math.max(1, textWidth(ctx, str, size, font)));

export function text(ctx, str, x, y, size, fill, align = 'center', outline = 0, font = DISPLAY) {
  ctx.font = `${font === DISPLAY ? '' : '700 '}${size.toFixed(1)}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  const base = y + size * 0.36; // y is the middle of the capitals
  str = tidy(str, font);
  if (outline) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = outline;
    ctx.lineJoin = 'round';
    ctx.strokeText(str, x, base);
  }
  ctx.fillStyle = fill;
  ctx.fillText(str, x, base);
}
