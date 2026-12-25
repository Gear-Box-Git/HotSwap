// Headless bot-vs-bot matches. Usage: npm run balance [-- matchesPerMapAndSeat [GUN.damage=6 ...]]
// Trailing NAME.key=value pairs try out config numbers without editing the file
// (NAME is a config group such as GUN, or a bot level such as normal).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { createMatch, step, bodyOf } from '../src/sim.js';
import { createBot, LEVELS } from '../src/bot.js';
import { MAPS } from '../src/maps.js';
import * as config from '../src/config.js';

for (const arg of process.argv.slice(3)) {
  const [, name, key, value] = arg.match(/^(\w+)\.(\w+)=([\d.]+)$/) ?? [];
  const group = config[name] ?? LEVELS[name];
  if (group?.[key] === undefined) throw new Error(`Unknown setting: ${arg}`);
  group[key] = Number(value);
}

/** Play one match; a and b are { level, options }. Returns one record per round. */
function play(a, b, seed, mapOffset) {
  const s = createMatch({ mapOffset });
  const bots = [a, b].map((c, pilot) => createBot({ pilot, seed, ...c }));
  const rounds = [];
  const fresh = () => ({ lead: 0, flips: 0, behind: [0, 0], last: null });
  let r = fresh(), ms = 0, ticks = 0;
  while (s.phase !== 'matchOver' && s.tick < 60 * 1800) {
    const t = performance.now();
    const inputs = [bots[0].think(s), bots[1].think(s)];
    ms += performance.now() - t; ticks += 2;
    step(s, inputs);
    const gap = Math.max(0, bodyOf(s, 0).hp) - Math.max(0, bodyOf(s, 1).hp);
    if (s.phase === 'live' && Math.abs(gap) >= 5) {
      const lead = Math.sign(gap);
      if (r.lead && lead !== r.lead) r.flips += 1;
      r.lead = lead;
      const loser = gap > 0 ? 1 : 0;
      r.behind[loser] = Math.max(r.behind[loser], Math.abs(gap));
    }
    for (const e of s.events) {
      if (e.type === 'hit') r.last = { kind: e.kind, tick: s.tick };
      if (e.type === 'roundOver') {
        const kind = r.last?.tick === s.tick ? (r.last.kind === 'mine' ? 'mine' : 'gun') : 'melt';
        rounds.push({ map: s.map.name, winner: s.winner, len: s.liveT, swaps: s.swapCount, kind, flips: r.flips, comeback: s.winner >= 0 && r.behind[s.winner] >= 15 });
        r = fresh();
      }
    }
  }
  return { rounds, winner: s.score[0] > s.score[1] ? 0 : 1, ms, ticks, stats: s.pilots.map((p) => p.stats) };
}

const MIRROR = ['easy', 'normal', 'hard'];
// Stands in for a first-time player: slow, loose aim, no idea about traps or dodging.
const NOVICE = { noTrap: true, name: 'novice', tune: { react: 0.4, aimErr: 0.3, lead: 0, dodge: 0, clear: 0, escapeDash: 0.2, speed: 0.95, rest: [0.3, 0.7], wake: 0.5 } };
const DUELS = [
  ['hard', 'normal'], ['normal', 'easy'], ['hard', 'easy'],
  ['normal', 'normal', { passive: true }], ['normal', 'normal', { noTrap: true }], ['normal', 'normal', { alwaysShoot: true }],
  ['easy', 'easy', NOVICE],
];

function jobs(n) {
  const list = [];
  const add = (key, a, b) => { for (let m = 0; m < MAPS.length; m++) for (let k = 0; k < n; k++) list.push({ key, a, b, seed: k * 31 + m * 7 + 1, map: m }); };
  for (const level of MIRROR) add(`mirror ${level}`, { level }, { level });
  DUELS.forEach(([x, y, options], i) => {
    add(`duel ${i} 0`, { level: x }, { level: y, options });
    add(`duel ${i} 1`, { level: y, options }, { level: x });
  });
  return list;
}

if (isMainThread) {
  const n = Number(process.argv[2]) || 40;
  const all = jobs(n), cores = Math.min(8, availableParallelism());
  const out = (await Promise.all(Array.from({ length: cores }, (_, i) => new Promise((ok, no) => {
    new Worker(new URL(import.meta.url), { argv: process.argv.slice(2), workerData: all.filter((_, k) => k % cores === i) }).on('message', ok).on('error', no);
  })))).flat();
  const pct = (list, f) => `${Math.round((100 * list.filter(f).length) / Math.max(1, list.length))}%`;
  const mean = (list, f) => list.reduce((t, x) => t + f(x), 0) / Math.max(1, list.length);
  const get = (key) => out.filter((o) => o.key === key);

  console.log(`${out.length} matches, think() ${(out.reduce((t, o) => t + o.ms, 0) / out.reduce((t, o) => t + o.ticks, 0)).toFixed(3)} ms average\n`);
  console.log('Same level against itself, per round');
  const rows = {};
  for (const level of MIRROR) {
    const rs = get(`mirror ${level}`).flatMap((o) => o.rounds);
    const lens = rs.map((r) => r.len).sort((a, b) => a - b), q = (p) => lens[Math.floor(p * (lens.length - 1))].toFixed(0);
    rows[level] = {
      rounds: rs.length, 'length p10/50/90': `${q(0.1)}/${q(0.5)}/${q(0.9)}`, swaps: mean(rs, (r) => r.swaps).toFixed(1),
      gun: pct(rs, (r) => r.kind === 'gun'), mine: pct(rs, (r) => r.kind === 'mine'), melt: pct(rs, (r) => r.kind === 'melt'),
      draws: pct(rs, (r) => r.winner < 0), 'lead flips': mean(rs, (r) => r.flips).toFixed(1),
      'won from behind': pct(rs.filter((r) => r.winner >= 0), (r) => r.comeback),
    };
    const st = get(`mirror ${level}`).flatMap((o) => o.stats), sum = (k) => st.reduce((t, x) => t + x[k], 0);
    rows[level].accuracy = `${Math.round((100 * sum('hits')) / sum('shots'))}%`;
    rows[level]['dmg/mine'] = (sum('trapDamage') / sum('mines')).toFixed(1);
  }
  console.table(rows);
  console.log('Seat 0 round win rate (fair = 50%)');
  const seat = {};
  for (const level of MIRROR) {
    const rs = get(`mirror ${level}`).flatMap((o) => o.rounds).filter((r) => r.winner >= 0);
    seat[level] = Object.fromEntries([...MAPS.map((m) => [m.name, pct(rs.filter((r) => r.map === m.name), (r) => r.winner === 0)]), ['all', pct(rs, (r) => r.winner === 0)]]);
  }
  console.table(seat);
  console.log('Duels, both seats');
  const duel = {};
  DUELS.forEach(([x, y, options], i) => {
    const list = [0, 1].flatMap((side) => get(`duel ${i} ${side}`).map((o) => ({ ...o, side })));
    const rs = list.flatMap((o) => o.rounds.map((r) => ({ ...r, side: o.side }))).filter((r) => r.winner >= 0);
    duel[`${x} v ${options ? options.name ?? Object.keys(options)[0] : y}`] = { 'match win': pct(list, (o) => o.winner === o.side), 'round win': pct(rs, (r) => r.winner === r.side) };
  });
  console.table(duel);
} else {
  parentPort.postMessage(workerData.map((j) => ({ key: j.key, ...play(j.a, j.b, j.seed, j.map) })));
}
