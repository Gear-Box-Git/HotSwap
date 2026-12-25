# Hot Swap: design and module contracts

## The game
Top-down 1v1 duel in the browser. Move, shoot, dash, drop mines. Every 10 seconds
the two players trade bodies, health and position included. First to 3 rounds.

- **Pilot** = the player: colour, score, shots, mines. **Body** = the machine:
  position, health, dash cooldown, silhouette. Only bodies are swapped.
- Your shots and mines never hurt the body you are in. A mine at your own feet is
  safe for you, and becomes a trap the moment your opponent lands in that body.
- Gun damage earns mines (max 3 held). So: wreck them early to earn mines, plant
  them around yourself late, swap, and the opponent wakes up inside your trap.
- A body's dash cooldown travels with it. Burn it just before the swap and the
  opponent cannot dash out. Dash first, then plant: a dash after planting carries
  the body out of its own trap.
- Shoot an enemy mine to clear it. After five swaps: meltdown, both bodies burn
  and swaps come every 5 seconds, so no round stalls.

The first thing a player must understand on every swap is "which one am I now?".
Colour always means pilot; shape always means body. Everything serves that.

## Look
A kiln-fired toy arena seen from above. Flat, bold, printed-poster shapes with
thick dark outlines, hard offset shadows, no glow haze, no gradients-for-depth.
- Floor brick red `#b5402c`, floor detail `#a43725`; walls ink `#2a0f14` with a
  lighter top face `#5c2028`; page around the arena `#2a0f14`.
- Pilot 0 butter yellow `#ffe066`; pilot 1 ice blue `#7fe3ff`. Paper `#fff4df` for text.
- Pilots also differ without colour: pilot 0's shots are round, pilot 1's are
  diamonds; same for their mines (round / four-pointed).
- Body 0 "Crate": square-ish robot. Body 1 "Drum": round robot. The pilot is a
  small eyed spark in the cockpit window, and tints the body's main panel.
- Display type: "Rubik Mono One"; other text: "Rubik" (Google Fonts, with fallbacks).

## Modules (plain ES modules, no dependencies, no build)
`src/config.js`, `src/maps.js`, `src/sim.js` are the source of truth; read them.
Nobody else mutates sim state. Time in the sim is 60 Hz ticks; `px,py` on bodies
and bullets are last tick's position, for interpolation with `alpha` in 0..1.

- `src/bot.js`: `createBot({ pilot, level, seed })` -> `{ think(state) -> input }`,
  level `'easy' | 'normal' | 'hard'`. Called once per tick. Deterministic by seed.
- `src/render.js`: `createRenderer(canvas)` -> `{ resize(), onEvents(state, events),
  draw(state, { alpha, dt, humans, names, reducedMotion, shake }), screenToWorld(clientX, clientY), worldToScreen(x, y) }`.
  Draws arena and in-match HUD, scaled to fit the canvas's CSS box at devicePixelRatio
  (max 2). `humans` = pilot ids controlled by people here. `names` = two strings.
- `src/audio.js`: `createAudio()` -> `{ unlock(), onEvents(state, events, { humans }),
  update(state, dt), setVolume({ sfx, music }), setPaused(bool), ui(name) }`. All sound synthesised.
- `src/input.js`: `createInput(canvas, renderer)` -> `{ setMode('solo'|'versus'),
  read(state, pilot) -> input, touchActive, drawOverlay?, reset(), destroy() }`.
- `src/main.js` + `index.html` + `styles.css`: menus, loop, pause, settings, tutorial tips.
- Input object: `{ mx, my, aim, fire, dash, mine }`; move is -1..1, aim is radians
  (NaN keeps the current aim), buttons are held state (the sim finds the edges).

## LAN play
The desktop app (`app/`, Go) serves the files embedded by `assets.go` to its own
window on localhost. Hosting also opens a second port for one guest and answers
UDP searches; nothing listens on the network otherwise.
- The host's page runs the only sim and sends the whole state every tick
  (`src/lan.js`). The guest sends inputs and plays states back one per tick, with
  a cushion that grows and shrinks with the network. No prediction: on a LAN the
  delay is a few hundredths of a second at most.
- Pages only talk to their own app, which proxies a guest to the host and refuses
  addresses outside private networks. Requests from other websites are refused.
- Both sides must run the same build, checked by a hash of the game files.
- The app quits when its last window has been closed for 8 seconds.

It must run from a static host in a sandboxed iframe: relative paths only, no
fetch to other hosts, no alert/confirm, storage wrapped in try/catch, audio only
after a user gesture.
