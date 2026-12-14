/**
 * Deterministic web, for the native port's parity tests (docs/native.md). Both flags are off unless
 * asked for, and neither changes anything the game does with them off.
 *
 * `?seedrandom=N` replaces `Math.random` with a seeded mulberry32 before any other module runs:
 * boot.js imports this module first, and an ES module graph evaluates in import order. The game's
 * own systems already draw from `makeRng` streams off `?seed`/`?run`; what is left on
 * `Math.random` is a handful of cosmetic jitters (a sound's rate, a puff's drift) and the seeds
 * themselves when nothing pins them, and a parity trace has to pin those too.
 *
 * `?fixedstep` makes every frame exactly 1/60 s of game time whatever the display does, so two
 * runs of the same seed step the same world (main.js `tick`). A headless page under SwiftShader
 * draws a frame in ~100 ms; without this its game clock would run at the wall clock's mercy.
 */
const params = new URLSearchParams(globalThis.location?.search ?? '');

export const SEED_RANDOM = params.has('seedrandom') ? (Number.parseInt(params.get('seedrandom'), 10) || 1) >>> 0 : null;
export const FIXED_STEP = params.has('fixedstep') ? 1 / 60 : 0;

if (SEED_RANDOM !== null) {
  // mulberry32, the same generator util/rng.js uses.
  let a = SEED_RANDOM;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
