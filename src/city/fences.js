import { KERB_H, onLawn } from './ground.js';
import { courtRect } from './blacktop.js';
import { pondNear } from './pond.js';
import { BENCH_LEN } from './props.js';
import { buildHeightField, fieldHeight } from '../game/sightline.js';

// Where the wooden fences stand. What they are made of and how they come apart is game/fencesmash.js.
//
// They are there to be driven through (Tyler, 2026-12-27: "visually is just fun to smash through"),
// and each one is across a way through, so there is a reason to do it more than once ("there's one of
// the Y intersections that has the cafe building on the corner, and you can kind of sneak between the
// buildings"):
//
// - **The alley behind the café** (the V's little flatiron, city/yjunction.js): one across each way
//   out past its two back corners, and one across the far end where the alley meets the street. Coming
//   or going, a taxi goes through two.
// - **The basketball court**, down the sideline away from the camera, so the court is in front of it
//   and nobody is hidden behind it.
//
// Planned without a draw, off what the city already built, so no tree or tower moves for them.

/** `?fences=classic` (headless `FENCES=classic`): none of them. */
export const FENCES_MODE = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('fences')
  : globalThis.process?.env?.FENCES) === 'classic' ? 'classic' : 'on';

/** Off the flatiron's middle to the two ways out: just inside its back corners (`BACK_W` / 2 = 5.3). */
const SLOT_U = 5.35;
/** The flatiron's back wall, and a hair of daylight (`BACK_V` in city/flatiron.js is -1.6). */
const SLOT_V1 = -1.68;
/** Anything taller than this on the field is a wall the fence ends at. */
const WALL_H = 1.2;
/** From the slab's edge to the fence, behind the boom box where there is one. */
const COURT_OUT = 1.15;
/** What a fence keeps off: a trunk's middle, and any other thing on the lawn. */
const TRUNK_CLEAR = 0.45;
const CLEAR = 0.15;
/** The shortest run worth building: about four boards. */
export const MIN_RUN = 2.2;

/**
 * Every fence in the city: `[{ name, x0, z0, x1, z1, y }]`, each a straight run along one axis.
 *
 * @param layout  the blocks, for `bends`
 * @param props   `createProps`'s answer: the court and what stands round it
 * @param walls   the buildings' mesh, which is what the alley's fences reach between
 */
export function planFences(layout, props, walls) {
  if (FENCES_MODE === 'classic') return [];
  const out = [];
  const fork = (layout.bends ?? []).find((b) => b.kind === 'v');
  if (fork && walls) out.push(...alleyFences(fork, buildHeightField(walls)));
  if (props.court) out.push(...courtFences(props));
  return out.filter((f) => Math.hypot(f.x1 - f.x0, f.z1 - f.z0) >= MIN_RUN)
    .map((f) => ({ ...f, y: KERB_H + 0.01 }));
}

function alleyFences(fork, field) {
  const tall = (u, v) => { const p = fork.toWorld(u, v); return fieldHeight(field, p.x, p.z) > WALL_H; };
  const run = (name, u0, v0, u1, v1) => {
    const p = fork.toWorld(u0, v0);
    const q = fork.toWorld(u1, v1);
    return { name, x0: p.x, z0: p.z, x1: q.x, z1: q.z };
  };
  const out = [];
  for (const s of [-1, 1]) {
    // Back from the flatiron to the front of the building across from it.
    let v = SLOT_V1;
    while (v > -9 && !tall(s * (SLOT_U + 1.2), v)) v -= 0.1;
    if (v > -9) out.push(run(`alley-${s < 0 ? 'a' : 'b'}`, s * SLOT_U, v, s * SLOT_U, SLOT_V1));
  }
  // The far end, wall to wall, level with where the alley's two buildings start.
  for (let v = -20; v < -8; v += 0.1) {
    if (!tall(-7, v) || !tall(7, v)) continue;
    const at = v + 0.5;
    const reach = (s) => { let u = 0; while (u < 9 && !tall(s * u, at)) u += 0.1; return s * u; };
    out.push(run('alley-end', reach(-1), at, reach(1), at));
    break;
  }
  return out;
}

function courtFences({ court, boombox, pond, benches, crowns }) {
  // The sideline away from the camera, which looks from +X+Z: the one at the smaller x or z.
  const slab = courtRect(court);
  const alongX = court.axis === 'x';
  const lawn = court.plot.bounds;
  const across = (p) => (alongX ? p.z : p.x);
  const along = (p) => (alongX ? p.x : p.z);
  let line = (alongX ? slab.z0 : slab.x0) - COURT_OUT;
  // A court pushed up against its walk brings the fence in with it, to the edge of the grass.
  const mid = { x: court.x, z: court.z };
  const inside = (l) => onLawn(lawn, alongX ? mid.x : l, alongX ? l : mid.z, 0.1);
  while (!inside(line) && line < (alongX ? slab.z0 : slab.x0) - 0.2) line += 0.05;
  if (!inside(line)) return [];

  const lo = alongX ? slab.x0 : slab.z0;
  const hi = alongX ? slab.x1 : slab.z1;
  const blocked = (s) => {
    const p = alongX ? { x: s, z: line } : { x: line, z: s };
    if (!onLawn(lawn, p.x, p.z, 0.1)) return true;
    if (pond && pondNear(pond, { x0: p.x - 0.3, x1: p.x + 0.3, z0: p.z - 0.3, z1: p.z + 0.3 })) return true;
    if (crowns.some((c) => Math.hypot(c.tx - p.x, c.tz - p.z) < TRUNK_CLEAR)) return true;
    if (boombox && Math.abs(across(boombox) - line) < 0.21 + CLEAR && Math.abs(along(boombox) - s) < 0.65 + CLEAR) return true;
    return benches.some((b) => {
      const flat = Math.abs(Math.cos(b.yaw)) > 0.5;
      return Math.abs(b.x - p.x) < (flat ? BENCH_LEN / 2 : 0.34) + CLEAR
        && Math.abs(b.z - p.z) < (flat ? 0.34 : BENCH_LEN / 2) + CLEAR;
    });
  };
  const runs = [];
  let from = null;
  for (let s = lo; s <= hi + 1e-6; s += 0.1) {
    if (!blocked(s)) { from ??= s; continue; }
    if (from !== null) runs.push([from, s - 0.1]);
    from = null;
  }
  if (from !== null) runs.push([from, hi]);
  return runs.map(([a, b], k) => ({
    name: `court-${k}`,
    x0: alongX ? a : line, x1: alongX ? b : line, z0: alongX ? line : a, z1: alongX ? line : b,
  }));
}
