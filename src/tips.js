// First-match tips. Pure logic: main.js shows whatever text comes back.
// Every tip appears at most once ever; `seen` holds the ids already shown.
import { BODY, MINE, RULES } from './config.js';

const WORDS = {
  keys:  { controls: 'WASD to move, mouse to aim, click to fire', dash: 'Space', mine: 'E' },
  pad:   { controls: 'Left stick moves, right stick aims, RT fires', dash: 'A', mine: 'X' },
  touch: { controls: 'Left thumb moves, right thumb aims and fires' },
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The most useful tip for this moment, or null.
 * @returns {{ id: string, text: string, urgent: boolean } | null}
 */
export function pickTip(state, events, { seen, pilot = 0, device = 'keys' }) {
  const me = state.pilots[pilot];
  const body = state.bodies[me.body];
  const w = WORDS[device] ?? WORDS.keys;
  const fresh = (id) => !seen.has(id);
  const happened = (type) => events.some((e) => e.type === type && (e.pilot === undefined || e.pilot === pilot));
  const tip = (id, text, urgent = false) => ({ id, text, urgent });
  const theirs = state.mines.filter((m) => m.owner !== pilot);

  const justSwapped = state.phase === 'swapping'
    || (state.phase === 'live' && state.swapCount > 0 && state.swapLen - state.swapT < 0.4);
  if (justSwapped && fresh('trap') && theirs.some((m) => dist(m, body) < MINE.trigger + 10)) {
    return tip('trap', body.dashCd > 0 ? 'You woke up in their trap. Run!' : `You woke up in their trap. Dash out!${device === 'touch' ? '' : ` (${w.dash})`}`, true);
  }
  if (state.phase === 'countdown') {
    return state.round === 1 && fresh('controls') ? tip('controls', w.controls) : null;
  }
  if (state.phase === 'swapping') {
    return fresh('swapped') ? tip('swapped', 'Swapped! Your colour is now in the other body') : null;
  }
  if (state.phase !== 'live') return null;

  if (happened('meltdown') || (state.meltdown && fresh('meltdown'))) {
    return fresh('meltdown') ? tip('meltdown', 'Meltdown: both bodies burn, swaps come faster') : null;
  }
  const armable = state.swapT <= 3.4 && state.swapT > MINE.arm + 0.3;
  const planted = state.mines.some((m) => m.owner === pilot && dist(m, body) < MINE.blast);
  if (fresh('plant') && armable && me.charges > 0 && !planted) {
    return tip('plant', `Drop a mine at your feet${device === 'touch' ? '' : ` (${w.mine})`}. It only hurts them`, true);
  }
  if (fresh('burn') && !fresh('plant') && state.swapCount > 1 && armable && body.dashCd <= 0) {
    return tip('burn', 'Dash first, then plant: they inherit the spent dash');
  }
  if (fresh('swap') && state.swapCount === 0 && state.swapT <= 6.6 && state.swapT > 3.6) {
    return tip('swap', 'Bodies swap soon, health and all');
  }
  if (fresh('earned') && happened('chargeEarned')) {
    return tip('earned', `Your hits earned a mine. Hold up to ${MINE.maxCharges}`);
  }
  if (fresh('clear') && state.swapT > 3.6 && theirs.some((m) => {
    const d = dist(m, body);
    return m.arm <= 0 && m.fuse < 0 && d > MINE.blast + BODY.r && d < 300;
  })) {
    return tip('clear', 'Shoot their mines to clear them');
  }
  return null;
}

/** One tip at a time, each held briefly. Call update once per tick, dt in seconds. */
export function createTips({ seen = [], onSeen = () => {} } = {}) {
  const shown = new Set(seen);
  let current = null, left = 0, gap = 0;
  return {
    get current() { return current; },
    clear() { current = null; left = gap = 0; },
    update(state, events, dt, opts = {}) {
      left -= dt;
      gap -= dt;
      if (current && left <= 0) { current = null; gap = 0.6; }
      const next = pickTip(state, events, { ...opts, seen: shown });
      if (next && (next.urgent || (!current && gap <= 0))) {
        shown.add(next.id);
        current = next;
        left = next.id === 'controls' ? RULES.countdown + 1 : 2.8;
        onSeen([...shown]);
      }
      return current;
    },
  };
}
