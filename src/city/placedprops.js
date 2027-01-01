import { placedPropsOf } from './blockswaps.js';
import { KERB_H } from './ground.js';

// What there is to smash that a hand put on the map, or took off it (`PLACED_PROPS`, city/blockswaps.js; Tyler,
// 2026-12-31: "Add support to our ?dev editor to place destructibles"). The tool that writes it is game/propplace.js.
//
// It goes over the planners' answers rather than into them: a planner that knew would deal its other spots
// differently, and one hydrant put down would move the rest. So each says what it always did, and `settle` takes out
// what is gone and adds what was put down.

/** The kinds game/streetprops.js builds. The other two are the hydrants and the fences, each a system of its own. */
export const STREET_KINDS = ['mailbox', 'cart', 'newsbox', 'sandwich', 'cafe', 'bench'];

/** How near a spot in `gone` has to be to the thing it names: the rows are rounded to a hundredth. */
const SAME = 0.05;

/** What a planner's entry is, and its middle: a fence is two ends, and a hydrant does not say what it is. */
export function spotOf(p, kind = p.kind ?? (p.x0 === undefined ? 'hydrant' : 'fence')) {
  return kind === 'fence' ? { kind, x: (p.x0 + p.x1) / 2, z: (p.z0 + p.z1) / 2 } : { kind, x: p.x, z: p.z };
}

/**
 * A row of `add` as the entry its own system builds from. Everything faces +X at 0 degrees and turns the way
 * three's Y does, so 90 is up the map (-Z); a bench alone faces +Z at 0. A fence runs along X at 0 and along Z at 90.
 * `more` is a fence's length, a newspaper box's colour (0 red, 1 blue) or the name of a café table's umbrella's.
 *
 * @param floor  (x, z) => the ground there, for what flies off it
 */
export function placedPlan([kind, x, z, degrees = 0, more], floor) {
  const turn = (degrees * Math.PI) / 180;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  if (kind === 'hydrant') return { x, z, nx: Math.round(c), nz: -Math.round(s) };
  if (kind === 'fence') {
    const [hx, hz] = degrees % 180 ? [0, more / 2] : [more / 2, 0];
    return { name: `placed-${x}-${z}`, x0: x - hx, z0: z - hz, x1: x + hx, z1: z + hz, y: KERB_H + 0.01 };
  }
  return {
    kind, x, z, turn, paved: true, floor,
    ...(kind === 'newsbox' ? { coat: more ?? 0 } : {}), ...(kind === 'cafe' && more ? { canopy: more } : {}),
  };
}

/**
 * @param seed   the city's
 * @param floor  as `placedPlan`'s
 */
export function createPlacedProps(seed, floor = () => KERB_H + 0.01) {
  const { add, gone } = placedPropsOf(seed);
  const took = (kind, x, z) => gone.some(([k, gx, gz]) => k === kind && Math.hypot(gx - x, gz - z) < SAME);
  const dropped = [];
  return {
    add,
    floor,
    /** What the planners said and is not standing, `[{ kind, x, z, plan }]`: Edit mode can put it back. */
    dropped,
    took,
    /** `plan` as it stands: less what is gone, and with what was put down of these `kinds`, last. */
    settle(kinds, plan, on = true) {
      // The boxes' colours go by turns down the list, so they are dealt before anything comes out of it.
      let box = 0;
      const kept = plan.map((p) => (p.kind === 'newsbox' ? { ...p, coat: box++ % 2 } : p)).filter((p) => {
        const at = spotOf(p);
        if (!took(at.kind, at.x, at.z)) return true;
        dropped.push({ ...at, plan: p });
        return false;
      });
      return on ? [...kept, ...add.filter(([kind]) => kinds.includes(kind)).map((row) => ({ ...placedPlan(row, floor), row }))] : kept;
    },
    /** What the people on the pavement walk round. */
    points: () => add.flatMap(([kind, x, z, degrees, len]) => {
      if (kind !== 'fence') return [{ x, z, r: kind === 'hydrant' ? 0.45 : 0.9 }];
      const n = Math.ceil(len);
      return Array.from({ length: n + 1 }, (_, k) => {
        const s = -len / 2 + (len * k) / n;
        return degrees % 180 ? { x, z: z + s, r: 0.4 } : { x: x + s, z, r: 0.4 };
      });
    }),
  };
}
