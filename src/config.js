// Every gameplay number lives here. Distances are world units, times are seconds.
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const WORLD = { w: 1280, h: 720 };

export const RULES = {
  roundsToWin: 3,
  countdown: 2.4,        // before the first round goes live
  countdownNext: 1.6,    // before the later ones
  swapEvery: 10,         // live seconds between swaps
  swapFreeze: 0.75,      // world holds still while the pilots cross over
  swapsBeforeMeltdown: 5,
  meltdownSwapEvery: 5,
  meltdownBurn: 4,       // hp per second, both bodies
  roundOver: 1.9,
};

export const BODY = {
  r: 24, hp: 100, speed: 270, accel: 14, // accel: how quickly velocity follows the stick (1/s)
  dashSpeed: 900, dashTime: 0.16, dashCooldown: 1.8,
};

export const GUN = { damage: 5, cooldown: 0.28, speed: 640, r: 6, life: 1.7, bounces: 1, knock: 60 };

export const MINE = {
  damage: 26, r: 15, arm: 0.5, trigger: 58, fuse: 0.6, blast: 118,
  maxOwned: 5,
  startCharges: 1, maxCharges: 3, chargePerSwap: 1,
  damagePerCharge: 18,   // damage a pilot must deal to earn one more mine
};
