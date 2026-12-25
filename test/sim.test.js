import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, step, bodyOf, NO_INPUT, insideWall, lineBlocked } from '../src/sim.js';
import { RULES, BODY, GUN, MINE, TICK_RATE, WORLD } from '../src/config.js';
import { MAPS } from '../src/maps.js';

const idle = [NO_INPUT, NO_INPUT];
const until = (s, pred, inputs = idle, max = 60 * 200) => {
  for (let i = 0; i < max; i++) { step(s, inputs); if (pred(s)) return i + 1; }
  throw new Error('condition never met');
};
const live = (opts) => { const s = createMatch(opts); until(s, (x) => x.phase === 'live'); return s; };
const inp = (o) => ({ ...NO_INPUT, ...o });
const place = (b, x, y) => { b.x = b.px = x; b.y = b.py = y; };

test('pilots trade bodies after 10 live seconds, health and position included', () => {
  const s = live();
  s.bodies[0].hp = 80; s.bodies[1].hp = 30;
  const [p0, p1] = [{ ...bodyOf(s, 0) }, { ...bodyOf(s, 1) }];
  const ticks = until(s, (x) => x.events.some((e) => e.type === 'swap'));
  assert.equal(ticks, RULES.swapEvery * TICK_RATE);
  assert.equal(bodyOf(s, 0).hp, 30); assert.equal(bodyOf(s, 1).hp, 80);
  assert.equal(bodyOf(s, 0).x, p1.x); assert.equal(bodyOf(s, 1).x, p0.x);
});

test('a mine at your own feet is harmless until the swap, then hits the opponent', () => {
  const s = live();
  step(s, [inp({ mine: true }), NO_INPUT]);
  assert.equal(s.mines.length, 1);
  until(s, (x) => x.phase === 'swapping');
  assert.equal(s.mines.length, 1);
  assert.equal(bodyOf(s, 0).hp, BODY.hp); assert.equal(bodyOf(s, 1).hp, BODY.hp);
  until(s, (x) => x.events.some((e) => e.type === 'explosion'));
  assert.equal(bodyOf(s, 1).hp, BODY.hp - MINE.damage);
  assert.equal(bodyOf(s, 0).hp, BODY.hp);
});

test('shots pass over the pilot who fired them and hurt the other', () => {
  const s = live();
  place(s.bodies[0], 100, 100); place(s.bodies[1], 220, 100);
  step(s, [inp({ fire: true }), NO_INPUT]);
  until(s, (x) => x.events.some((e) => e.type === 'hit'));
  assert.equal(bodyOf(s, 1).hp, BODY.hp - GUN.damage);
  assert.equal(bodyOf(s, 0).hp, BODY.hp);
});

test('gun damage earns mines, up to the cap', () => {
  const s = live();
  place(s.bodies[0], 100, 100); place(s.bodies[1], 200, 100);
  until(s, (x) => x.pilots[0].charges === MINE.startCharges + 1, [inp({ fire: true }), NO_INPUT]);
  assert.ok(s.pilots[0].stats.damage >= MINE.damagePerCharge);
  until(s, (x) => x.phase === 'roundOver', [inp({ fire: true }), NO_INPUT]);
  assert.ok(s.pilots[0].charges <= MINE.maxCharges);
});

test('holding the mine button places one mine only', () => {
  const s = live();
  s.pilots[0].charges = 3;
  for (let i = 0; i < 30; i++) step(s, [inp({ mine: true }), NO_INPUT]);
  assert.equal(s.mines.length, 1);
});

test('a spent dash stays with the body through the swap', () => {
  const s = live();
  s.swapT = 0.1;
  step(s, [inp({ dash: true, mx: 1 }), NO_INPUT]);
  until(s, (x) => x.phase === 'swapping');
  assert.ok(bodyOf(s, 1).dashCd > 1);
  assert.equal(bodyOf(s, 0).dashCd, 0);
});

test('the pilot inside a dead body loses the round', () => {
  const s = live();
  until(s, (x) => x.phase === 'swapping');
  bodyOf(s, 0).hp = 0;
  until(s, (x) => x.phase === 'roundOver');
  assert.equal(s.winner, 1);
  assert.deepEqual(s.score, [0, 1]);
});

test('an idle round still ends through meltdown, and equal health is a draw', () => {
  const s = live();
  until(s, (x) => x.phase === 'roundOver');
  assert.ok(s.meltdown);
  assert.equal(s.winner, -1);
  assert.deepEqual(s.score, [0, 0]);
});

test('the match ends at the target score', () => {
  const s = createMatch({ roundsToWin: 2 });
  for (let r = 0; r < 2; r++) {
    until(s, (x) => x.phase === 'live');
    bodyOf(s, 1).hp = 0;
    until(s, (x) => x.phase === 'roundOver');
  }
  until(s, (x) => x.phase === 'matchOver');
  assert.deepEqual(s.score, [2, 0]);
});

test('arenas are fair and spawns are clear', () => {
  for (const m of MAPS) {
    for (const w of m.walls) {
      assert.ok(m.walls.some((o) => o.x === WORLD.w - w.x - w.w && o.y === WORLD.h - w.y - w.h && o.w === w.w && o.h === w.h), m.name);
    }
    for (const p of m.spawns) assert.ok(!insideWall(m, p.x, p.y, BODY.r + 10), m.name);
    assert.ok(lineBlocked(m, m.spawns[0].x, m.spawns[0].y, m.spawns[1].x, m.spawns[1].y), `${m.name}: spawns see each other`);
  }
});

test('bodies and bullets stay inside the arena under wild input', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let m = 0; m < MAPS.length; m++) {
    const s = createMatch({ mapOffset: m });
    let inputs = idle;
    for (let i = 0; i < 60 * 60 && s.phase !== 'matchOver'; i++) {
      if (i % 12 === 0) inputs = [0, 1].map(() => ({ mx: rnd() * 2 - 1, my: rnd() * 2 - 1, aim: rnd() * 6.3, fire: rnd() < 0.7, dash: rnd() < 0.5, mine: rnd() < 0.2 }));
      step(s, inputs);
      for (const b of s.bodies) assert.ok(!insideWall(s.map, b.x, b.y, BODY.r - 1.5), `body in wall at ${b.x},${b.y}`);
      for (const b of s.bullets) assert.ok(b.x > 0 && b.x < WORLD.w && b.y > 0 && b.y < WORLD.h);
    }
  }
});

test('the same inputs give the same match', () => {
  const run = () => {
    const s = createMatch();
    for (let i = 0; i < 3000; i++) step(s, [inp({ mx: Math.sin(i / 40), my: Math.cos(i / 25), aim: i / 30, fire: true, mine: i % 90 === 0 }), inp({ mx: Math.cos(i / 33), aim: -i / 20, fire: i % 3 === 0, dash: i % 70 === 0 })]);
    return JSON.stringify(s);
  };
  assert.equal(run(), run());
});

test('a dash pressed on the swap tick lands on the first live tick', () => {
  const s = live();
  s.swapT = 1e-10;
  const held = [inp({ dash: true, mx: 1 }), NO_INPUT];
  step(s, held);
  assert.equal(s.phase, 'swapping');
  until(s, (x) => x.events.some((e) => e.type === 'dash'), held, 60);
  assert.equal(s.events.find((e) => e.type === 'dash').pilot, 0);
});

test('a trap can be walked out of without a dash, by someone quick', () => {
  const run = (delay) => {
    const s = live();
    s.swapT = 0.7;
    step(s, [inp({ mine: true }), NO_INPUT]);
    until(s, (x) => x.events.some((e) => e.type === 'swapEnd'));
    for (let i = 0; i < 60; i++) step(s, [NO_INPUT, i < delay ? NO_INPUT : inp({ my: 1 })]);
    return bodyOf(s, 1).hp;
  };
  assert.equal(run(0), BODY.hp);
  assert.equal(run(18), BODY.hp - MINE.damage);
});

test('a mine that is still arming can be shot', () => {
  const s = live();
  place(s.bodies[0], 100, 100); place(s.bodies[1], 220, 100);
  s.pilots[1].fireCd = 1;
  step(s, [NO_INPUT, inp({ mine: true, aim: Math.PI })]);
  place(s.bodies[1], 220, 250);
  step(s, [inp({ fire: true }), NO_INPUT]);
  until(s, (x) => x.events.some((e) => e.type === 'explosion'), idle, 20);
  assert.equal(s.mines.length, 0);
});
