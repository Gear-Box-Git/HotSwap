// Menus: which screen is up, focus, keyboard and gamepad navigation. The markup
// lives in index.html; dialogs are native, so the page behind them is inert.
import { createLogo } from './ui-logo.js';
import { drawScenes } from './ui-howto.js';

const $ = (id) => document.getElementById(id);
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), summary';
const DIR = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
};

export function createUI({ settings, onChange, actions, sound }) {
  const root = document.documentElement;
  const logo = createLogo($('logo'));
  const dialogs = ['howto', 'settings', 'versus', 'lan', 'paused', 'over'].map($);
  const stack = []; // open dialogs, topmost last
  let screen = 'title';
  let guardUntil = 0;

  const top = () => stack.at(-1) ?? null;
  const scope = () => top() ?? (screen === 'title' ? $('title') : null);
  const visible = (el) => el.getClientRects().length > 0;

  function focusFirst(box) {
    const target = box.querySelector('[data-first]') ?? box.querySelector(FOCUSABLE);
    target?.focus({ preventScroll: true });
    box.querySelector('.scroll')?.scrollTo(0, 0);
  }
  function open(id) {
    const d = $(id);
    if (id === 'howto') drawScenes(d);
    if (!d.open) { stack.push(d); d.showModal(); focusFirst(d); }
  }
  function close(d = top()) {
    if (!d?.open) return;
    stack.splice(stack.indexOf(d), 1);
    d.close();
  }

  function show(next) {
    const was = screen;
    screen = next;
    root.dataset.screen = next;
    for (const d of dialogs) if (d.id !== next) close(d);
    $('title').hidden = next !== 'title';
    $('pause').hidden = next !== 'playing';
    if (next === 'paused' || next === 'over') open(next);
    if (next === 'over') guardUntil = performance.now() + 500; // mashing dash must not start a rematch
    if (next === 'title' && was !== 'title') focusFirst($('title'));
  }

  function back() {
    const d = top();
    if (!d) return;
    sound('back');
    if (d.id === 'paused') actions.resume();
    else if (d.id === 'over') { if (performance.now() > guardUntil) actions.menu(); }
    else close(d);
  }

  // ---- clicks ----
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-do]');
    if (!b) return;
    if (performance.now() < guardUntil) { e.preventDefault(); return; }
    const what = b.dataset.do;
    sound(what === 'back' || what === 'menu' ? 'back' : 'select');
    if (what === 'howto' || what === 'settings' || what === 'versus') open(what);
    else if (what === 'lan') { actions.lan(); open('lan'); }
    else if (what === 'back') close();
    else actions[what]?.();
  });
  for (const d of dialogs) {
    d.addEventListener('cancel', (e) => { e.preventDefault(); back(); });
    // Click on the backdrop closes the small, harmless dialogs.
    // It waits for the click, or that click would land on whatever is underneath.
    let began = false;
    d.addEventListener('pointerdown', (e) => { began = e.target === d; });
    d.addEventListener('click', (e) => {
      if (began && e.target === d && ['howto', 'settings', 'versus'].includes(d.id)) back();
    });
    // Browsers force a dialog shut on a second Esc, whatever cancel says.
    d.addEventListener('close', () => {
      if (d.open || !stack.includes(d)) return;
      if (d.id === 'over' || d.id === 'paused') { d.showModal(); focusFirst(d); } else stack.splice(stack.indexOf(d), 1);
    });
  }

  // Holding Esc must not pause and resume in one go.
  window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && e.repeat) e.preventDefault(); }, true);
  // With one thumb on a stick a second touch makes no click, so act on the touch itself.
  $('pause').addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') actions.pause(); });

  // ---- settings ----
  const fields = { sfx: $('set-sfx'), music: $('set-music'), shake: $('set-shake'), reducedMotion: $('set-motion'), tips: $('set-tips') };
  const paint = (el) => el.style.setProperty('--fill', `${el.value}%`);
  function syncSettings(reduced) {
    for (const k of ['sfx', 'music']) { fields[k].value = Math.round(settings[k] * 100); paint(fields[k]); }
    fields.shake.checked = settings.shake;
    fields.tips.checked = settings.tips;
    fields.reducedMotion.checked = reduced;
    for (const r of document.getElementsByName('level')) r.checked = r.value === settings.level;
  }
  for (const [k, el] of Object.entries(fields)) {
    el.addEventListener('input', () => {
      if (el.type === 'range') { settings[k] = el.value / 100; paint(el); } else settings[k] = el.checked;
      onChange(k);
    });
    el.addEventListener('change', () => sound('move'));
  }
  for (const r of document.getElementsByName('level')) {
    r.addEventListener('change', () => { settings.level = r.value; onChange('level'); sound('move'); });
  }

  // ---- directional navigation, shared by keys and gamepads ----
  /** One stop per control, and one for a whole radio group. */
  function stops(box) {
    return [...box.querySelectorAll(FOCUSABLE)].filter((el) => visible(el)
      && !(el.type === 'radio' && !el.checked));
  }
  function nudge(el, by) {
    if (el.type === 'range') {
      by > 0 ? el.stepUp() : el.stepDown();
    } else {
      const group = [...document.getElementsByName(el.name)];
      const next = group[Math.max(0, Math.min(group.length - 1, group.indexOf(el) + by))];
      if (next === el) return;
      next.checked = true;
      next.focus();
      el = next;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function navigate(dir) {
    const box = scope();
    if (!box) return;
    const list = stops(box);
    const at = list.indexOf(document.activeElement);
    if (at < 0) { focusFirst(box); return; }
    const el = list[at], sideways = dir === 'left' || dir === 'right';
    if (sideways && (el.type === 'range' || el.type === 'radio')) { nudge(el, dir === 'right' ? 1 : -1); return; }

    // Nearest control in that direction, judged by where things are on screen.
    const c = (n) => { const r = (n.type === 'radio' ? n.closest('fieldset') : n).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, r }; };
    const from = c(el);
    const sign = dir === 'right' || dir === 'down' ? 1 : -1;
    let best = null, bestCost = Infinity;
    for (const n of list) {
      if (n === el) continue;
      const to = c(n);
      const main = (sideways ? to.x - from.x : to.y - from.y) * sign;
      const cross = Math.abs(sideways ? to.y - from.y : to.x - from.x);
      if (main < 6 || (sideways && cross > 30)) continue;
      const cost = main + cross * 0.3;
      if (cost < bestCost) { best = n; bestCost = cost; }
    }
    const scroller = box.querySelector('.scroll');
    if (scroller && !sideways) {
      const r = best?.getBoundingClientRect(), s = scroller.getBoundingClientRect();
      // Long text between controls: scroll through it before jumping.
      const more = sign > 0 ? scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2 : scroller.scrollTop > 2;
      if (more && (!best || !scroller.contains(best) || r.bottom > s.bottom || r.top < s.top)) {
        scroller.scrollBy(0, sign * 90);
        if (!best || !scroller.contains(best)) return;
      }
    }
    if (best) { best.focus(); sound('move'); }
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !scope()) return;
    const typing = e.target.type === 'text';
    const dir = typing && !/^Arrow(Up|Down)$/.test(e.code) ? null : DIR[e.code];
    if (dir) { e.preventDefault(); navigate(dir); }
    else if (e.code === 'Enter' && document.activeElement?.type === 'radio') { e.preventDefault(); actions.solo(); }
  });

  // ---- gamepad ----
  const pad = { held: new Set(), dir: null, wait: 0 };
  function pollPads(list, dt) {
    const now = new Set();
    let dir = null;
    for (const p of list) {
      p.buttons.forEach((b, i) => { if (b.pressed) now.add(`${p.index}:${i}`); });
      const [x, y] = p.axes, on = (i) => p.buttons[i]?.pressed;
      if (on(12) || y < -0.6) dir = 'up';
      else if (on(13) || y > 0.6) dir = 'down';
      else if (on(14) || x < -0.6) dir = 'left';
      else if (on(15) || x > 0.6) dir = 'right';
    }
    const fresh = [...now].filter((k) => !pad.held.has(k)).map((k) => Number(k.split(':')[1]));
    pad.held = now;
    if (fresh.includes(9)) {
      if (screen === 'playing') { actions.pause(); return; }
      if (top()?.id === 'paused') { actions.resume(); return; }
    }
    if (!scope()) { pad.dir = dir; pad.wait = 0.4; return; }
    if (fresh.length) root.dataset.pad = '';
    if (dir !== pad.dir) { pad.dir = dir; pad.wait = 0.38; if (dir) { root.dataset.pad = ''; navigate(dir); } }
    else if (dir && (pad.wait -= dt) <= 0) { pad.wait = 0.12; navigate(dir); }
    if (fresh.includes(0)) {
      const el = document.activeElement;
      if (!scope().contains(el) || el === scope()) focusFirst(scope());
      else if (el.type === 'radio') actions.solo();
      else if (el.type !== 'range') el.click();
    }
    if (fresh.includes(1)) back();
  }
  for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, () => { delete root.dataset.pad; }, true);

  // ---- LAN dialog ----
  $('lan-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const peer = $('lan-peer').value.trim();
    if (peer) { sound('select'); actions.lanConnect(peer); } else $('lan-peer').focus();
  });
  $('lan').addEventListener('close', () => actions.lanClosed());
  const lan = {
    enable(role) {
      const b = $('lan-button');
      b.hidden = !role;
      if (role === 'visitor') b.textContent = 'Join the LAN game';
    },
    /** view: choose | host | join | visit. status is a line on top, for news and errors. */
    show(view, status = '') {
      $('lan').dataset.view = view;
      lan.status(status);
      if ($('lan').open) focusFirst($('lan').querySelector(`.scroll [data-view="${view}"] button`) ? $('lan').querySelector(`.scroll [data-view="${view}"]`) : $('lan'));
      else if (screen === 'title') open('lan');
    },
    status(text) { $('lan-status').textContent = text; $('lan-status').hidden = !text; },
    hosting({ addresses, port }) {
      const urls = addresses.map((a) => `http://${a}:${port}`);
      $('lan-address').textContent = urls[0] ?? 'No network found. Connect to one and try again.';
      $('lan-others').hidden = urls.length < 2;
      $('lan-others').textContent = `If that one does not open: ${urls.slice(1).join(' or ')}`;
    },
    /** games: null while the first search runs. */
    games(list) {
      $('lan-searching').textContent = !list ? 'Looking for games on this network' : list.length ? 'Games on this network' : 'No games found yet. Still looking.';
      const box = $('lan-found'), key = JSON.stringify(list ?? []);
      if (box.dataset.key === key) return;
      box.dataset.key = key;
      box.replaceChildren(...(list ?? []).map((g) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'button primary'; b.disabled = !g.same;
        b.textContent = g.same ? `Join ${g.name}` : `${g.name} (different version)`;
        b.addEventListener('click', () => { sound('select'); actions.lanConnect(g.address); });
        return b;
      }));
    },
  };

  // ---- content ----
  let tipShown = null;
  return {
    show, back, pollPads, syncSettings, lan,
    setPause({ title, restart }) { $('paused-title').textContent = title; $('restart').hidden = !restart; },
    get topDialog() { return top()?.id ?? null; },
    get screen() { return screen === 'title' && top() ? top().id : screen; },
    tick(dt, reduced) { if (screen === 'title') logo.tick(dt, reduced); },
    setPadCount(n) {
      $('pad-note').textContent = n >= 2 ? 'Two gamepads connected: one for each player.'
        : n === 1 ? 'Gamepad connected: it plays as player 2.'
          : 'Gamepads work too: one is player 2, two are one each.';
    },
    setTip(tip) {
      if (tip === tipShown) return;
      tipShown = tip;
      const box = $('tip');
      if (tip) box.textContent = tip.text;
      box.classList.toggle('on', !!tip);
    },
    /** Tips sit on the arena's bottom wall, clear of the fight. */
    placeTip(x, y, scale) {
      const box = $('tip');
      box.style.left = `${x}px`; box.style.top = `min(${y}px, 100% - 18px)`;
      box.style.fontSize = `${Math.max(12.5, Math.min(60, 18 * scale)).toFixed(1)}px`;
    },
    result({ names, score, winner, pilots, humans, level }) {
      const over = $('over');
      over.dataset.winner = winner;
      const solo = humans.length === 1;
      $('over-title').textContent = solo ? (winner === humans[0] ? 'You win' : `${names[winner]} wins`) : `${names[winner]} wins`;
      $('over-score').innerHTML = `<span class="p0">${score[0]}</span><span class="to">to</span><span class="p1">${score[1]}</span>`;
      const next = solo && winner === humans[0] && { easy: 'normal', normal: 'hard' }[level];
      $('over-next').hidden = !next;
      $('over-next').textContent = next ? `Too easy? Try ${next} from the main menu.` : '';
      $('over-n0').textContent = names[0];
      $('over-n1').textContent = names[1];
      const st = pilots.map((p) => p.stats);
      const acc = (s) => (s.shots ? Math.round((s.hits / s.shots) * 100) : 0);
      const rows = [
        ['Damage dealt', st.map((s) => Math.round(s.damage)), ''],
        ['Accuracy', st.map(acc), '%'],
        ['Mines planted', st.map((s) => s.mines), ''],
        ['Best trap', st.map((s) => Math.round(s.bestTrap)), ' hp'],
      ];
      $('over-stats').innerHTML = rows.map(([label, v, unit]) => {
        const max = Math.max(1, ...v);
        const cell = (i) => `<td class="p${i}${v[i] > v[1 - i] ? ' best' : ''}">${v[i] ? `<i style="--w:${(v[i] / max) * 100}%"></i>` : ''}<b>${v[i]}${unit}</b></td>`;
        return `<tr>${cell(0)}<th scope="row">${label}</th>${cell(1)}</tr>`;
      }).join('');
    },
  };
}
