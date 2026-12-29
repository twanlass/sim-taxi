/**
 * How the title's letters come and go (game/titlewords.js), one letter at a time. Pure and closed-form:
 * seconds in, a pose out, so a still, a replay and the app's port agree.
 *
 * A pose is `{ y, w, h }`: how far off the road its foot is (in cap heights, below it negative) and its size
 * across and up about its foot. Rest is `REST`, gone is under the road.
 *
 * `in` is a letter's arrival, `out` its exit. **An exit is a fraction of an entrance**, and nothing waits
 * for it: Play's camera is already moving.
 *
 * - `hop`: thrown out of the road into the air, tall and thin, and lands squashed; out, it crouches, hops and falls
 *   back through. Tyler's pick, 2026-12-29, over a swell in place and letters swinging up off their backs, from
 *   "each letter pops up then out w/ a little overshoot".
 * - `classic`: the whole word up through the road and back down, as they first came (#1097).
 */
export const REST = { y: 0, w: 1, h: 1 };

const clamp01 = (t) => Math.min(1, Math.max(0, t));
export const ANIMS = {
  hop: {
    letter: 0.055,
    word: 0.12,
    length: 0.95,
    in(t) {
      const AIR = 0.42;
      if (t < AIR) {
        // A throw from a cap and a bit under the road, over the top, back to it at AIR.
        const u = t / AIR;
        const y = -1.15 * (1 - u) + 3.6 * u * (1 - u);
        const fast = Math.abs(1.15 + 3.6 * (1 - 2 * u)) / 4.75;
        return { y, w: 1 - 0.2 * fast, h: 1 + 0.3 * fast };
      }
      const s = t - AIR;
      const squash = 0.34 * Math.exp(-9 * s) * Math.cos(3 * Math.PI * 2 * s);
      return { y: 0, w: 1 + squash * 0.7, h: 1 - squash };
    },
    leave: { letter: 0.022, length: 0.38 },
    out(t) {
      // The entrance backwards (Tyler, 2026-12-29: "reverse the intro animation so they hop up then down and out"):
      // a crouch, a hop a cap and a bit high, and the fall carries on through the road.
      const CROUCH = 0.07;
      const crouch = Math.sin(clamp01(t / CROUCH) * Math.PI / 2) * 0.25;
      const u = clamp01((t - CROUCH) / (0.38 - CROUCH));
      const fast = Math.abs(5.6 - 14 * u) / 8.4 * clamp01(u / 0.12);
      const sat = crouch * (1 - clamp01(u / 0.12));
      return { y: 5.6 * u - 7 * u * u, w: 1 + sat * 0.6 - 0.2 * fast, h: 1 - sat + 0.3 * fast };
    },
  },
  classic: {
    letter: 0,
    word: 0.13,
    length: 0.7,
    in: (t) => ({ ...REST, y: -1.3 * Math.exp(-7.5 * t) * (Math.cos(9.68 * t) + 0.775 * Math.sin(9.68 * t)) }),
    leave: { letter: 0, length: 0.28 },
    out: (t) => ({ ...REST, y: -1.3 * clamp01(t / 0.28) }),
  },
};

/** One pose on the way to another. */
export const mixPose = (a, b, k) => Object.fromEntries(Object.keys(REST).map((f) => [f, a[f] + (b[f] - a[f]) * k]));
