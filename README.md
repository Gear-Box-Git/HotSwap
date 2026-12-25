# Hot Swap

A 1v1 top-down duel for the browser. Move, shoot, drop mines, and every 10
seconds the two players trade bodies, health and position included.

Your own shots and mines never hurt the body you are in. So wreck your opponent
early to earn mines, plant them at your own feet, and let the swap drop your
opponent into the middle of your trap.

![The two pilots crossing into each other's bodies, one of them headed for a mine trap](docs/swap.jpg)

## Play on Windows, alone or over your network

`HotSwap.exe` is the whole game in one file, with nothing to install. It opens
in its own window using Microsoft Edge, which Windows 10 and 11 include.

For a LAN match, one player chooses **LAN game**, then **Host a game**. The other
chooses **Join a game** and picks it from the list, or types the address shown on
the host's screen. A phone or any browser on the same network can join too, by
opening that address. If Windows asks about the firewall, the host should allow
private networks.

The file is not code-signed, so Windows may show a "Windows protected your PC"
notice the first time. Choose **More info**, then **Run anyway**.

To build it yourself, on any system with Go: `tools/build-exe.sh`. The result is
`dist/HotSwap.exe`. The `test` workflow on GitHub also attaches a fresh build to each run.

## Play in a browser

```
npm start
```

Then open http://localhost:8080. It needs Node 20 or later and has no
dependencies or build step. Any static file host works too.

Play against the computer on three levels, or with two people on one device.

| | Player 1 | Player 1, sharing a keyboard | Player 2, sharing a keyboard | Gamepad | Touch |
|---|---|---|---|---|---|
| Move | WASD or arrows | WASD | Arrows | Left stick | Left thumb |
| Aim | Mouse | Follows movement | Follows movement | Right stick | Right thumb |
| Fire | Left click | F | Numpad 1 or `,` | RT or RB | Push the right stick out |
| Mine | E or right click | G | Numpad 2 or `.` | X or LB | Button |
| Dash | Space | Left Shift or H | Numpad 3 or `/` | A or LT | Button |

## Rules

- First to 3 rounds. The player in the body that dies loses the round.
- You start each round with one mine, gain one at each swap, and earn more with
  gun damage. You can hold three.
- Shoot an enemy mine to clear it.
- A body's dash cooldown stays with the body, so a spent dash becomes your
  opponent's problem. Dash first, then plant.
- After five swaps comes meltdown: both bodies burn and swaps come every 5 seconds.

If you embed the game in a sandboxed iframe without `allow-same-origin`, the host
must send `Access-Control-Allow-Origin: *`, because browsers require it for
module scripts there.

## Work on it

- `npm test` runs the game's tests, and `go test ./...` the desktop app's.
- `npm run balance` plays hundreds of computer matches and prints win rates,
  round lengths and lead changes. `npm run balance -- 40 GUN.damage=6` tries a
  number without editing it.
- Every gameplay number is in `src/config.js`, and arenas are in `src/maps.js`.
- [docs/DESIGN.md](docs/DESIGN.md) covers the design, the look and how the modules fit together.
