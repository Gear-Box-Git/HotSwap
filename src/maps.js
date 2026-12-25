// Arenas. Walls are {x,y,w,h} rectangles (top-left origin). Every arena is
// symmetrical under a half turn, so neither spawn has an advantage.
import { WORLD } from './config.js';

const mirror = (r) => ({ x: WORLD.w - r.x - r.w, y: WORLD.h - r.y - r.h, w: r.w, h: r.h });
const both = (rects) => rects.flatMap((r) => [r, mirror(r)]);

const T = 32; // border thickness
const border = [
  { x: 0, y: 0, w: WORLD.w, h: T },
  { x: 0, y: WORLD.h - T, w: WORLD.w, h: T },
  { x: 0, y: T, w: T, h: WORLD.h - 2 * T },
  { x: WORLD.w - T, y: T, w: T, h: WORLD.h - 2 * T },
];

const make = (name, half, centre = []) => ({
  name,
  border,
  blocks: [...both(half), ...centre],
  walls: [...border, ...both(half), ...centre],
  spawns: [{ x: 150, y: 360 }, { x: WORLD.w - 150, y: 360 }],
});

export const MAPS = [
  make('Kiln', [
    { x: 290, y: 150, w: 44, h: 170 },
    { x: 450, y: 520, w: 180, h: 44 },
  ], [{ x: 590, y: 310, w: 100, h: 100 }]),
  make('Crossfire', [
    { x: 260, y: 338, w: 150, h: 44 },
    { x: 480, y: 130, w: 44, h: 150 },
    { x: 480, y: 440, w: 44, h: 150 },
  ]),
  make('Pockets', [
    { x: 230, y: 180, w: 160, h: 44 },
    { x: 230, y: 180, w: 44, h: 110 },
    { x: 230, y: 500, w: 160, h: 44 },
    { x: 560, y: 32, w: 44, h: 150 },
  ], [{ x: 540, y: 338, w: 200, h: 44 }]),
];
