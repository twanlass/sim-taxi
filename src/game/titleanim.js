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
 * - `hop`: thrown out of the road into the air, tall and thin, and lands squashed; out, it crouches and drops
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
    leave: { letter: 0.018, length: 0.22 },
    out(t) {
      const crouch = Math.sin(clamp01(t / 0.09) * Math.PI / 2) * 0.28;
      const go = clamp01((t - 0.08) / 0.14);
      return { y: -1.4 * go * go, w: 1 + crouch * 0.6 * (1 - go), h: 1 - crouch * (1 - go) };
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
