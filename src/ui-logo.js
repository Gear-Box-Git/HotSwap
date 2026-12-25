// The title: HOT and SWAP are two bodies, the colours are two pilots riding in
// the windows of the O and the A. Every few seconds the pilots trade words.
// Drawn as paths, so it looks right even when web fonts are blocked.
const NS = 'http://www.w3.org/2000/svg';
const COLOURS = ['#ffe066', '#7fe3ff'];
const INK = '#2a0f14';

// Each letter: width, path on a 120-tall grid. Holes use the even-odd rule.
const circle = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const LETTERS = {
  H: [100, 'M0 0H36V40H64V0H100V120H64V78H36V120H0Z'],
  O: [120, `M26 0H94L120 26V94L94 120H26L0 94V26Z${circle(60, 60, 28)}`],
  T: [100, 'M0 0H100V40H68V120H32V40H0Z'],
  S: [98, 'M16 0H98V36H38V42H82L98 58V104L82 120H0V84H60V78H16L0 62V16Z'],
  W: [146, 'M0 0H35V80H56V22H90V80H111V0H146V104L130 120H16L0 104Z'],
  A: [112, `M22 0H90L112 22V120H74V96H38V120H0V22Z${circle(56, 50, 25)}`],
  P: [102, 'M0 0H84L102 18V68L84 86H37V120H0ZM37 33V54H66V33Z'],
};
const GAP = 8;
const WORDS = { HOT: ['H', 'O', 'T'], SWAP: ['S', 'W', 'A', 'P'] };
const WINDOW = { HOT: ['O', 60, 60], SWAP: ['A', 56, 50] };
const LIFT = [0, 7, -3, 5]; // letters sit a little unevenly, like set type

function layoutWord(word) {
  let x = 0, path = '', win = null;
  WORDS[word].forEach((ch, i) => {
    const [w, d] = LETTERS[ch];
    // Shift absolute coordinates; arcs (lower case) are relative already.
    path += d.replace(/([MLHV])([-\d. ]+)/g, (_, c, nums) => {
      const n = nums.trim().split(/\s+/).map(Number);
      if (c === 'H') return `H${n[0] + x}`;
      if (c === 'V') return `V${n[0] + LIFT[i]}`;
      return `${c}${n[0] + x} ${n[1] + LIFT[i]}`;
    });
    if (ch === WINDOW[word][0]) win = { x: x + WINDOW[word][1], y: WINDOW[word][2] + LIFT[i] };
    x += w + GAP;
  });
  return { path, win, w: x - GAP };
}

const make = (tag, attrs, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  parent?.append(n);
  return n;
};

export function createLogo(host) {
  const svg = make('svg', { class: 'logo-art', 'aria-hidden': 'true', focusable: 'false' }, host);
  const words = Object.keys(WORDS).map((word, i) => {
    const l = layoutWord(word);
    const g = make('g', {}, svg);
    make('path', { d: l.path, fill: INK, stroke: INK, 'stroke-width': 20, 'stroke-linejoin': 'round', transform: 'translate(9 11)' }, g);
    make('path', { d: l.path, fill: INK, stroke: INK, 'stroke-width': 20, 'stroke-linejoin': 'round' }, g);
    make('circle', { cx: l.win.x, cy: l.win.y, r: 30, fill: INK }, g);
    const base = make('path', { d: l.path, 'fill-rule': 'evenodd', fill: COLOURS[i] }, g);
    const clip = make('clipPath', { id: `flood-${i}` }, svg);
    const hole = make('circle', { cx: l.win.x, cy: l.win.y, r: 0 }, clip);
    const flood = make('path', { d: l.path, 'fill-rule': 'evenodd', 'clip-path': `url(#flood-${i})` }, g);
    return { ...l, g, base, flood, hole, x: 0, y: 0 };
  });
  const sparks = COLOURS.map((c, i) => {
    const g = make('g', {}, svg);
    const shape = i === 0
      ? make('circle', { r: 20, fill: c, stroke: INK, 'stroke-width': 5 }, g)
      : make('path', { d: 'M0 -24L24 0L0 24L-24 0Z', fill: c, stroke: INK, 'stroke-width': 5, 'stroke-linejoin': 'round' }, g);
    const eyes = make('g', { fill: INK }, g);
    make('ellipse', { cx: -6, cy: -1, rx: 3, ry: 5 }, eyes);
    make('ellipse', { cx: 6, cy: -1, rx: 3, ry: 5 }, eyes);
    return { g, shape, eyes };
  });

  const compact = matchMedia('(max-height: 480px)');
  function layout() {
    const [hot, swap] = words;
    if (compact.matches) {
      swap.x = hot.w + 40; swap.y = 0;
      svg.setAttribute('viewBox', `-14 -18 ${swap.x + swap.w + 38} 168`);
    } else {
      hot.x = 0; swap.x = 0; swap.y = 148;
      svg.setAttribute('viewBox', `-14 -18 ${swap.w + 38} 316`);
    }
    for (const w of words) w.g.setAttribute('transform', `translate(${w.x} ${w.y})`);
  }
  compact.addEventListener?.('change', () => { layout(); rest(); });

  const HOLD = 4.2, FLY = 0.75, FLOOD = 0.45, CYCLE = HOLD + FLY + FLOOD;
  let t = 1.4, swapped = false; // the first trade comes early enough to be noticed
  const home = (i, sw) => {
    const w = words[sw ? 1 - i : i];
    return { x: w.x + w.win.x, y: w.y + w.win.y };
  };
  function place(i, x, y, s = 1, look = 0) {
    sparks[i].g.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${s.toFixed(3)})`);
    sparks[i].eyes.setAttribute('transform', `translate(${look.toFixed(1)} 0)`);
  }
  function rest() {
    words.forEach((w, i) => {
      w.base.setAttribute('fill', COLOURS[swapped ? 1 - i : i]);
      w.hole.setAttribute('r', 0);
    });
    [0, 1].forEach((i) => { const p = home(i, swapped); place(i, p.x, p.y); });
  }
  layout();
  rest();

  return {
    /** Advance the animation; does nothing when motion is reduced. */
    tick(dt, reduced) {
      if (reduced) { if (t !== 0) { t = 0; swapped = false; rest(); } return; }
      t += dt;
      if (t < HOLD) {
        const look = Math.sin(t * 1.7) * 5;
        const blink = t % 2.1 < 0.1 ? 0.2 : 1;
        [0, 1].forEach((i) => {
          const p = home(i, swapped);
          place(i, p.x, p.y, 1, look);
          sparks[i].eyes.setAttribute('transform', `translate(${look.toFixed(1)} 0) scale(1 ${blink})`);
        });
      } else if (t < HOLD + FLY) {
        const k = (t - HOLD) / FLY, e = k * k * (3 - 2 * k);
        [0, 1].forEach((i) => {
          const a = home(i, swapped), b = home(i, !swapped);
          const dx = b.x - a.x, dy = b.y - a.y, bow = Math.sin(e * Math.PI) * 0.38;
          place(i, a.x + dx * e - dy * bow, a.y + dy * e + dx * bow, 1 + Math.sin(k * Math.PI) * 0.55, Math.sign(dx) * 5);
        });
      } else if (t < CYCLE) {
        const k = (t - HOLD - FLY) / FLOOD;
        [0, 1].forEach((i) => {
          const p = home(i, !swapped);
          place(i, p.x, p.y, 1 + Math.sin(k * Math.PI) * -0.12);
        });
        words.forEach((w, i) => {
          w.flood.setAttribute('fill', COLOURS[swapped ? i : 1 - i]);
          w.hole.setAttribute('r', (28 + k * w.w).toFixed(1));
          w.g.setAttribute('transform', `translate(${w.x} ${w.y + Math.sin(k * Math.PI) * 6})`);
        });
      } else {
        t = 0;
        swapped = !swapped;
        layout();
        rest();
      }
    },
  };
}
