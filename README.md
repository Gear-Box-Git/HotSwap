# Hot Swap

A 1v1 top-down duel for the browser. Move, shoot, drop mines, and every 10
seconds the two players trade bodies, health and position included.

Your own shots and mines never hurt the body you are in. So wreck your opponent
early to earn mines, plant them at your own feet, and let the swap drop your
opponent into the middle of your trap.

![The two pilots crossing into each other's bodies, one of them headed for a mine trap](docs/swap.jpg)

## Play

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

- `npm test` runs the tests.
- `npm run balance` plays hundreds of computer matches and prints win rates,
  round lengths and lead changes. `npm run balance -- 40 GUN.damage=6` tries a
  number without editing it.
- Every gameplay number is in `src/config.js`, and arenas are in `src/maps.js`.
- [docs/DESIGN.md](docs/DESIGN.md) covers the design, the look and how the modules fit together.
