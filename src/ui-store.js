// Saved settings. Storage can be missing or throw (sandboxed iframes), so every
// touch is wrapped and the game simply runs on defaults.
const KEY = 'hotswap.v1';

const DEFAULTS = {
  sfx: 0.8, music: 0.5, shake: true, tips: true,
  reducedMotion: null, // null follows the system
  level: 'easy', seen: [],
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
    const out = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) {
      if (k in saved && (saved[k] === null ? k === 'reducedMotion' : DEFAULTS[k] === null
        ? typeof saved[k] === 'boolean' : typeof saved[k] === typeof DEFAULTS[k])) out[k] = saved[k];
    }
    if (!['easy', 'normal', 'hard'].includes(out.level)) out.level = DEFAULTS.level;
    if (!Array.isArray(out.seen)) out.seen = [];
    return out;
  } catch { return { ...DEFAULTS, seen: [] }; }
}

export function saveSettings(settings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* plays fine without */ }
}
