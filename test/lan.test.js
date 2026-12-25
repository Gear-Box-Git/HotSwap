import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, step } from '../src/sim.js';
import { createBot } from '../src/bot.js';
import { createInputQueue, createPlayback, packInput, packState, unpackInput, unpackState } from '../src/lan.js';

const tap = (o) => ({ mx: 0, my: 0, aim: 0, fire: false, dash: false, mine: false, ...o });

test('a match sent tick by tick looks the same on the other side', () => {
  const s = createMatch({ mapOffset: 1 }), bots = [0, 1].map((pilot) => createBot({ pilot, level: 'normal', seed: 3 }));
  let far = null, biggest = 0;
  for (let i = 0; i < 60 * 60; i++) {
    step(s, bots.map((b) => b.think(s)));
    const text = packState(s, 1);
    biggest = Math.max(biggest, text.length);
    const before = far?.bullets.map((b) => [b.id, b]);
    far = unpackState(far, JSON.parse(text));
    for (const [id, b] of before ?? []) { const now = far.bullets.find((x) => x.id === id); if (now) assert.equal(now, b); }
    assert.equal(far.map, s.map);
    assert.equal(far.phase, s.phase);
    assert.deepEqual(far.score, s.score);
    assert.equal(far.events.length, s.events.length);
    assert.equal(far.mines.length, s.mines.length);
    for (const k of [0, 1]) {
      assert.ok(Math.abs(far.bodies[k].x - s.bodies[k].x) < 0.001);
      assert.equal(far.pilots[k].body, s.pilots[k].body);
    }
  }
  assert.ok(biggest < 8000, `${biggest} bytes`);
});

test('inputs survive the trip, and nonsense is made harmless', () => {
  const i = tap({ mx: 0.5, my: -1, aim: NaN, dash: true });
  assert.deepEqual(unpackInput(JSON.parse(JSON.stringify(packInput(i)))), i);
  assert.deepEqual(unpackInput({ i: ['x', 99, null, 'y'] }), tap({ my: 1, aim: NaN }));
  assert.deepEqual(unpackInput({}), tap({ aim: NaN }));
});

test('a burst of inputs is squeezed without losing a tap', () => {
  const q = createInputQueue();
  for (let k = 0; k < 12; k++) q.push(tap({ mx: k / 12, dash: k === 3 }));
  assert.equal(q.next().dash, true);
  let n = 0;
  while (q.next().mx !== 11 / 12) assert.ok(++n < 5);
});

test('a silent guest repeats briefly, then lets go', () => {
  const q = createInputQueue();
  q.push(tap({ mx: 1, fire: true }));
  q.next();
  assert.equal(q.next().fire, true);
  for (let k = 0; k < 30; k++) q.next();
  assert.deepEqual([q.next().fire, q.next().mx], [false, 0]);
});

test('playback keeps every state in order and works off a backlog', () => {
  const p = createPlayback(), out = [];
  let sent = 0;
  for (let t = 0; t < 1200; t++) {
    if (t < 100 || t > 130) p.push(sent++);
    if (t === 130) for (let k = 0; k < 31; k++) p.push(sent++); // a stall, then everything at once
    out.push(...p.next());
  }
  assert.deepEqual(out, out.map((_, k) => k));
  assert.ok(sent - out.length <= 2, `${sent - out.length} still waiting`);
});
