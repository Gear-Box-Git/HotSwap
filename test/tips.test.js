import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, step } from '../src/sim.js';
import { pickTip, createTips } from '../src/tips.js';
import { DT, RULES } from '../src/config.js';

const live = () => { const s = createMatch(); s.phase = 'live'; return s; };
const pick = (s, seen = [], events = []) => pickTip(s, events, { seen: new Set(seen) });
const enemyMine = (x, y) => ({ id: 9, owner: 1, x, y, arm: 0, fuse: -1 });

test('controls come first, only in the first countdown', () => {
  const s = createMatch();
  assert.equal(pick(s).id, 'controls');
  assert.equal(pick(s, ['controls']), null);
  s.round = 2;
  assert.equal(pick(s), null);
});

test('the first swap is announced, later ones are not', () => {
  const s = live();
  assert.equal(pick(s), null);
  s.swapT = 5;
  assert.equal(pick(s).id, 'swap');
  s.swapCount = 1; s.swapLen = 10;
  assert.equal(pick(s), null);
});

test('planting is suggested only when it would work', () => {
  const s = live();
  s.swapT = 3;
  assert.equal(pick(s).id, 'plant');
  s.pilots[0].charges = 0;
  assert.equal(pick(s), null);
  s.pilots[0].charges = 1;
  s.swapT = 0.6;
  assert.equal(pick(s), null, 'too late to arm');
  s.swapT = 3;
  s.mines.push({ id: 1, owner: 0, x: s.bodies[0].x, y: s.bodies[0].y, arm: 0, fuse: -1 });
  assert.equal(pick(s), null, 'already planted');
});

test('waking in a trap says how to escape, by device and dash state', () => {
  const s = live();
  s.phase = 'swapping'; s.swapCount = 1;
  s.pilots[0].body = 1; s.pilots[1].body = 0;
  s.mines.push(enemyMine(s.bodies[1].x + 10, s.bodies[1].y));
  const tip = pickTip(s, [], { seen: new Set(), device: 'touch' });
  assert.equal(tip.id, 'trap');
  assert.ok(tip.urgent && tip.text.includes('Dash out!'));
  s.bodies[1].dashCd = 1;
  assert.match(pick(s).text, /Run!/);
  assert.equal(pick(s, ['trap']).id, 'swapped');
});

test('an earned mine only counts when it is mine', () => {
  const s = live();
  assert.equal(pick(s, [], [{ type: 'chargeEarned', pilot: 1 }]), null);
  assert.equal(pick(s, [], [{ type: 'chargeEarned', pilot: 0 }]).id, 'earned');
});

test('over a whole match each tip shows once, one at a time, and is reported', () => {
  let saved = [];
  const ids = [];
  const tips = createTips({ onSeen: (l) => { saved = l; } });
  const s = createMatch();
  let last = null;
  for (let i = 0; i < 60 * 30; i++) {
    for (const b of s.bodies) b.hp = 100;
    step(s, []);
    const t = tips.update(s, s.events, DT);
    if (t && t !== last) ids.push(t.id);
    last = t;
  }
  assert.deepEqual(ids, ['controls', 'swap', 'plant', 'swapped']);
  assert.deepEqual(saved, ids);
  const again = createTips({ seen: saved });
  const s2 = createMatch();
  for (let i = 0; i < 60 * (RULES.countdown + 14); i++) { step(s2, []); assert.equal(again.update(s2, s2.events, DT), null); }
});
