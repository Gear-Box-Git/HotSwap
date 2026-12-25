import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, step, bodyOf } from '../src/sim.js';
import { createBot } from '../src/bot.js';
import { MAPS } from '../src/maps.js';
import { MINE, RULES, TICK_RATE } from '../src/config.js';

/** Play a match, calling each(state, inputs) after every tick. */
function play(levels, seed, mapOffset, each = () => {}) {
  const s = createMatch({ mapOffset });
  const bots = levels.map((level, pilot) => createBot({ pilot, level, seed }));
  while (s.phase !== 'matchOver' && s.tick < 60 * 1200) {
    const inputs = bots.map((b) => b.think(s));
    step(s, inputs);
    each(s, inputs);
  }
  assert.equal(s.phase, 'matchOver');
  return s;
}

test('every level always returns a complete, finite input', () => {
  for (const level of ['easy', 'normal', 'hard']) {
    for (let m = 0; m < MAPS.length; m++) {
      play([level, level], m + 1, m, (s, inputs) => {
        for (const i of inputs) {
          const ok = Number.isFinite(i.mx) && Number.isFinite(i.my) && Number.isFinite(i.aim) && Math.hypot(i.mx, i.my) <= 1.001
            && typeof i.fire === 'boolean' && typeof i.dash === 'boolean' && typeof i.mine === 'boolean';
          assert.ok(ok, `${level}: ${JSON.stringify(i)}`);
        }
      });
    }
  }
});

test('the same seed plays the same match, another seed does not', () => {
  const run = (seed) => JSON.stringify(play(['hard', 'normal'], seed, 0));
  assert.equal(run(5), run(5));
  assert.notEqual(run(5), run(6));
});

test('thinking does not change the match', () => {
  const s = createMatch(), bot = createBot({ pilot: 0, level: 'hard', seed: 1 });
  for (let i = 0; i < 400; i++) {
    const before = JSON.stringify(s);
    const input = bot.think(s);
    assert.equal(JSON.stringify(s), before);
    step(s, [input, undefined]);
  }
});

test('hard clearly beats easy from both seats', () => {
  let wins = 0;
  for (let k = 0; k < 12; k++) {
    const seat = k % 2, s = play(seat ? ['easy', 'hard'] : ['hard', 'easy'], k + 1, k % 3);
    wins += s.score[seat] > s.score[1 - seat] ? 1 : 0;
  }
  assert.ok(wins >= 10, `hard won ${wins} of 12`);
});

test('no bot keeps pushing without getting anywhere', () => {
  for (const level of ['easy', 'normal', 'hard']) {
    for (let m = 0; m < MAPS.length * 2; m++) {
      const from = [null, null];
      play([level, level], 20 + m, m % 3, (s, inputs) => {
        for (const p of [0, 1]) {
          const b = bodyOf(s, p), i = inputs[p];
          // Near a swap, holding still in a corner is the plan.
          if (s.phase !== 'live' || s.swapT < 4 || Math.hypot(i.mx, i.my) < 0.5 || !from[p] || Math.hypot(b.x - from[p].x, b.y - from[p].y) > 30) from[p] = { x: b.x, y: b.y, tick: s.tick };
          assert.ok(s.tick - from[p].tick < 1.5 * TICK_RATE, `${level} stuck on ${s.map.name} at ${b.x.toFixed()},${b.y.toFixed()}`);
        }
      });
    }
  }
});

test('hard often hands over a trapped body, and traps are sprung', () => {
  let swaps = 0, ready = 0, trap = 0;
  for (let k = 0; k < 6; k++) {
    const s = play(['hard', 'hard'], k + 1, k % 3, (x) => {
      if (!x.events.some((e) => e.type === 'swap')) return;
      for (const p of [0, 1]) {
        const handed = bodyOf(x, 1 - p);
        swaps += 1;
        if (x.mines.some((m) => m.owner === p && Math.hypot(m.x - handed.x, m.y - handed.y) < MINE.trigger)) ready += 1;
      }
    });
    trap += s.pilots[0].stats.trapDamage + s.pilots[1].stats.trapDamage;
  }
  assert.ok(ready / swaps > 0.4, `${ready} of ${swaps} bodies handed over inside a trap`);
  assert.ok(trap > 0);
});

test('mines are planted late in the window, not at random', () => {
  let late = 0, all = 0;
  for (let k = 0; k < 6; k++) {
    play(['normal', 'normal'], k + 1, k % 3, (s) => {
      for (const e of s.events) if (e.type === 'minePlaced') { all += 1; if (s.swapT < RULES.swapEvery * 0.35) late += 1; }
    });
  }
  assert.ok(all > 10 && late / all > 0.9, `${late} of ${all}`);
});
