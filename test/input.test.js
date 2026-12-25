import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, step, angleDiff } from '../src/sim.js';
import { assignPads, assistAim, bufferFreeze, claimSeats, createHeld, KEYS, stick } from '../src/input.js';

const deg = (d) => (d * Math.PI) / 180;
const close = (a, b, msg) => assert.ok(Math.abs(angleDiff(a, b)) < 0.02, msg ?? `${a} vs ${b}`);

function arena(foe) {
  const s = createMatch();
  s.map = { ...s.map, walls: s.map.border };
  s.phase = 'live';
  Object.assign(s.bodies[0], { x: 300, y: 360 });
  Object.assign(s.bodies[1], { x: 700, y: 360, ...foe });
  return s;
}
const settle = (mem, args, n = 30) => { let a; for (let i = 0; i < n; i++) a = assistAim(mem, args); return a; };

test('keyboard aim follows movement and snaps to a visible opponent nearby', () => {
  const s = arena({ y: 460 });
  const mem = {};
  const at = { state: s, pilot: 0, my: 0, fire: false };
  close(settle(mem, { ...at, mx: 1 }), Math.atan2(100, 400));
  close(settle(mem, { ...at, mx: -1 }), Math.PI);
  close(settle(mem, { ...at, mx: 0 }), Math.PI, 'keeps its direction at rest');
  s.map.walls = [...s.map.walls, { x: 480, y: 300, w: 40, h: 200 }];
  close(settle(mem, { ...at, mx: 1 }), 0, 'no help through walls');
});

test('holding fire keeps the aim while strafing, and the lock tracks the opponent', () => {
  const s = arena();
  const mem = {};
  settle(mem, { state: s, pilot: 0, mx: 1, my: 0, fire: false });
  for (let i = 0; i < 90; i++) { // walk far enough to leave the original cone
    s.bodies[0].y -= 3;
    assistAim(mem, { state: s, pilot: 0, mx: 0, my: -1, fire: true });
  }
  close(mem.aim, Math.atan2(270, 400));
  close(settle(mem, { state: s, pilot: 0, mx: 0, my: -1, fire: false }), deg(-90), 'letting go frees it');
});

test('after a body swap the aim starts over, facing the opponent', () => {
  const s = arena();
  const mem = {};
  close(settle(mem, { state: s, pilot: 0, mx: 1, my: 0, fire: true }), 0);
  [s.pilots[0].body, s.pilots[1].body] = [1, 0];
  close(assistAim(mem, { state: s, pilot: 0, mx: 0, my: 0, fire: true }), Math.PI);
});

test('held buttons: short taps count once, swallowed holds wait for release', () => {
  const h = createHeld();
  h.press('a'); h.release('a');
  assert.equal(h.any(['a']), true);
  assert.equal(h.any(['a']), false);
  h.press('a'); h.press('move');
  h.swallow(new Set(['move']));
  assert.equal(h.any(['a']), false);
  assert.equal(h.any(['move']), true);
  h.release('a'); h.press('a');
  assert.equal(h.any(['a']), true);
});

test('a dash pressed during the swap freeze goes off on the first live tick', () => {
  for (const release of [false, true]) {
    const s = arena();
    s.swapT = 0.05;
    const mem = {};
    let held = false, dashes = 0, freeze = 0;
    for (let i = 0; i < 80; i++) {
      if (s.phase === 'swapping') { freeze++; if (freeze === 10) held = true; if (release && freeze === 14) held = false; }
      step(s, [{ mx: 0, my: 0, aim: 0, fire: false, mine: false, dash: bufferFreeze(mem, 'dash', held, s.phase) }]);
      dashes += s.events.filter((e) => e.type === 'dash').length;
    }
    assert.equal(dashes, 1);
  }
});

test('a dash held since before the swap does not fire again after it', () => {
  const mem = {};
  for (const phase of ['live', 'live', 'swapping', 'swapping', 'live']) assert.equal(bufferFreeze(mem, 'dash', true, phase), true);
});

test('a tap on the swap tick itself is kept for the first live tick', () => {
  const mem = {};
  bufferFreeze(mem, 'dash', false, 'live');
  bufferFreeze(mem, 'dash', true, 'live'); // the sim spends this tick on the swap
  assert.equal(bufferFreeze(mem, 'dash', false, 'swapping'), false);
  assert.equal(bufferFreeze(mem, 'dash', false, 'live'), true);
  assert.equal(bufferFreeze(mem, 'dash', false, 'live'), false);
});

test('gamepads keep their player when another comes or goes', () => {
  assert.deepEqual(claimSeats([0, 1], [0]), [0, 1]);
  assert.deepEqual(claimSeats([0, 1], [0, 2]), [0, 2]);
  assert.deepEqual(claimSeats([-1, 0], [0, 1]), [1, 0]);
  assert.deepEqual(claimSeats([-1, -1], [3]), [-1, 3]);
});

test('gamepads: one is player 2 in versus, two are one each', () => {
  assert.deepEqual(assignPads('solo', 1), [0, -1]);
  assert.deepEqual(assignPads('versus', 0), [-1, -1]);
  assert.deepEqual(assignPads('versus', 1), [-1, 0]);
  assert.deepEqual(assignPads('versus', 2), [0, 1]);
});

test('stick deadzone and the versus keys do not overlap', () => {
  assert.equal(stick(0.1, 0.1).len, 0);
  assert.equal(stick(1, 0).x, 1);
  const [a, b] = KEYS.versus.map((k) => Object.values(k).flat());
  assert.equal(a.filter((c) => b.includes(c)).length, 0);
  assert.equal(new Set([...a, ...b]).size, a.length + b.length);
});
