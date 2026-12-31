// Seeded randomness. Every bit of procedural variation in the project draws from here so that
// a given seed always rebuilds the exact same world — which is what makes screenshot-to-screenshot
// comparison meaningful while iterating on the art.

export function mulberry32(seed) {
  let a = seed >>> 0;
  const next = function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** Where the stream has got to: `mulberry32(next.state())` carries on from here. */
  next.state = () => a;
  return next;
}

/** Small helper wrapper with the sampling shapes we reach for constantly. */
export function makeRng(seed) {
  const next = mulberry32(seed);
  return {
    next,
    /** A second stream that will draw what this one is about to, and spends nothing from it. */
    fork: () => makeRng(next.state()),
    /** Uniform in [min, max). */
    range: (min, max) => min + next() * (max - min),
    /** Integer in [min, max]. */
    int: (min, max) => Math.floor(min + next() * (max - min + 1)),
    /** Roughly gaussian via averaging — keeps variation clustered around the middle. */
    gauss: () => (next() + next() + next()) / 3,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    /** true with probability p. */
    chance: (p) => next() < p,
    /** Symmetric jitter around 0. */
    jitter: (amount) => (next() * 2 - 1) * amount,
  };
}

// ---------------------------------------------------------------------------
// Value noise, seeded. Enough for rolling terrain; not worth pulling in
// a simplex implementation for hills this gentle.
// ---------------------------------------------------------------------------

function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);

export function valueNoise2D(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;

  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);

  const u = smooth(xf);
  const v = smooth(yf);

  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
