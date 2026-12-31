// Big hits (Tyler, 2026-12-31: "Let's make our taxi world interactions much more dramatic: mailbox:
// throw up more mail, more dust vfx; trees: sway more, throw off more leaves; etc").
//
// One switch for all of it, read by every module that throws something when the taxi goes through it.
// `?bighits=classic` (`BIGHITS=classic` headless) is each hit as it was before.
//
// Two rules the numbers follow. **It scales with the speed of the hit** (`hitForce`): a box nudged over at
// walking pace that erupted like one taken at the Loco top would make the big ones ordinary. And **it goes
// up**: the taxi is over the thing it hit within a tenth of a second and the dust is on the ground, so what
// is thrown has to clear the roof (1.2) to be seen at all.
export const BIG_HITS = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('bighits')
  : globalThis.process?.env?.BIGHITS) !== 'classic';

/** How hard a hit at `v` u/s is: 0.35 at a crawl, 1 at the gas top (16), 1.25 at the Loco top. */
export const hitForce = (v) => Math.min(1.25, Math.max(0.35, Math.abs(v ?? 0) / 16));
