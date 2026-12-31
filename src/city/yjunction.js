// The Y and the V intersections: two junctions a city where three streets meet at angles instead of
// square, in opposite corners of the map.
//
// The Y starts life as an ordinary T (a junction with one arm built over) and stays one as far as the
// grid is concerned: same (i, j), same three neighbours, same direction codes, so the router, the
// fares and the traffic model plan through it unchanged. What moves is the ground. The junction is
// pushed `Y_SHAPE.shift` down its stem, and its two side arms become arcs that leave their far junctions
// dead straight and arrive here `YJ_BEND` off the line. At 30° the three arms sit an even 120° apart, no
// two of them opposite, and the network derives the rest: lanes, turns, a light with a
// phase per arm (city/roadnet.js).
//
// Everything below is worked in the junction's own frame: `u` along the arms and `v` down the stem,
// from where the grid had the junction. The arms' centreline is an arc of `R`, and a kerb is the same curve at `R` plus or minus half the
// road. So the platforms, the paint and the lots all come off one circle and cannot disagree.
//
// The V is the same T with the same arcs, only leaving their far ends at a slant (`V_SHAPE`), which is
// what gives it a point: 50° between the arms instead of 120. It is a block deeper too, so the next
// junction down the stem is squeezed out (its cross street closed, itself a point on a long stem), the
// two blocks beside the stem become greens, and a wedge of a building stands at the tip
// (city/flatiron.js).
//
// One of each and no more, because they cost straights: a bent street has no 40-unit run left for the
// overtake. See docs/city.md "The Y intersection" and "The V intersection".
import * as THREE from 'three';
import {
  BIG_CITY, METRO, GRID_I, GRID_J, HALF_ROAD, PARK_WALK, bankShift, PITCH, SIDEWALK_EXTRA, DIR,
  dirSign, isArterialX, isArterialZ, isCityConnected, isSegmentClosed, isXAxis, leftOf,
  lineX, lineZ, nextIntersection, opposite, rightOf, riverRow, segmentKey, setBends, setClosedSegments,
} from './grid.js';
import { bakeColor, hash01 } from '../util/geo.js';
import { makeRng } from '../util/rng.js';
import { PALETTE, color, jitterColor } from '../palette.js';
import { MAT, groundMat } from './procmat.js';
import { paveWalk } from './walkslabs.js';

// `?yjunction=classic` (headless: `YJUNCTION=classic`) leaves the plain grid. The big city never has
// one: its central park is already a bent road, and nothing has been tuned with both.
const ASK = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('yjunction')
  : globalThis.process?.env?.YJUNCTION;
export const YJUNCTION_CLASSIC = ASK === 'classic' || BIG_CITY;
// `?vjunction=classic` (headless: `VJUNCTION=classic`) leaves the V out and keeps the Y.
const ASK_V = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('vjunction')
  : globalThis.process?.env?.VJUNCTION;
export const VJUNCTION_CLASSIC = ASK_V === 'classic' || YJUNCTION_CLASSIC;

/**
 * How far off its street's line each side arm arrives at the junction. 30° makes the three gaps equal,
 * which is what reads as a Y; at 25° it looked like a T somebody had leaned on. Any more and the stem
 * is too short to queue a car in: 6.8 units of lane here, 8 at 25°.
 */
export const YJ_BEND = (30 * Math.PI) / 180;

/**
 * An arm's arc, from the slant it leaves its far junction at (`lead`) to the one it arrives here at
 * (`arrive`), both off the street's line. The radius and how far down the stem the junction moves
 * (`shift`) follow.
 */
const shapeOfArms = (lead, arrive) => {
  const radius = PITCH / (Math.sin(arrive) - Math.sin(lead));
  return { lead, arrive, radius, shift: radius * (Math.cos(lead) - Math.cos(arrive)) };
};
/** The Y's arms leave dead straight. */
export const Y_SHAPE = shapeOfArms(0, YJ_BEND);
/**
 * The V's leave at a slant already, which is what makes room for a point: 50° between them where they
 * meet, and a block 67° at its tip. 28° is as much slant as still reads as the same street carrying on
 * (`OPPOSITE_TOLERANCE` in roadnet.js is 30°), so the junctions at the far ends keep two phases.
 */
export const V_SHAPE = shapeOfArms((28 * Math.PI) / 180, (65 * Math.PI) / 180);

// A plaza costs a street (the arm opposite the stem is closed to make the junction a T), so a T that a
// park already made is worth going this much further from the garage for.
const PLAZA_COST = 30;
// And one whose stem runs toward the camera puts a row of buildings between the player and the bend.
// The other way round it is the park in front, and the whole junction shows.
const HIDDEN_COST = 25;

let current = [];
/** The Y and the V in the city that is up: none, one or both. */
export const cityBends = () => current;
/** The Y in the city that is up, or null. */
export const yJunction = () => current.find((b) => b.kind === 'y') ?? null;
export const vJunction = () => current.find((b) => b.kind === 'v') ?? null;

/**
 * Pick the junctions and build their geometry: `[]`, the Y alone, or the Y and the V. No draw is spent,
 * so every generator downstream sees the stream it always saw.
 *
 * The V is only taken with a Y it can stand catty-corner from, across the river and on the other side of
 * town; of the pairs the best-scored wins. A city with no such pair keeps the Y it would have had.
 *
 * `closed` is every segment shut so far. A site that shuts more pushes them on here and tells the
 * grid, and it is only taken if the router can still get everywhere. `drawbridge` is the line it is on.
 */
export function planBends(blocks, closed, drawbridge = null) {
  if (YJUNCTION_CLASSIC) return [];
  const ys = sitesFor(blocks, 'y');
  const vs = VJUNCTION_CLASSIC ? [] : sitesFor(blocks, 'v');
  const south = (s) => s.j > riverRow();
  // Nor may either of them take the street a taxi comes down on off the drawbridge: with the far bank's
  // straight on closed there is no Mega Air at all (`stuntVerdict` in sim/traffic.js), and it lands
  // on an arc if that is what is there. A V did one or the other in 54 of 96 cities before this.
  const runway = landingStreets(drawbridge);
  const spares = (s) => ![...s.closes, ...s.arms].some((key) => runway.includes(key));
  const pairs = vs.filter(spares).flatMap((v) => ys.filter(spares)
    .filter((y) => south(y) !== south(v) && lineX(y.i) * lineX(v.i) < 0)
    .map((y) => [y, v]));
  pairs.sort((p, q) => (p[0].score + p[1].score) - (q[0].score + q[1].score));
  for (const sites of [...pairs, ...ys.map((y) => [y])]) {
    const shut = [...new Set(sites.flatMap((s) => s.closes))].filter((key) => !closed.includes(key));
    setClosedSegments([...closed, ...shut]);
    // The mid-point of a V's stem is no destination: `isCityConnected` has to be told before it is asked.
    const plans = sites.map((s) => build(s, blocks));
    // The metro has room to be choosy (see `moreBends`): no arm of the first pair ends on a lot's
    // junction either. The island keeps every site it had.
    if (METRO && plans.some((p) => Object.values(p.ends ?? {}).some(lotCorners(blocks)))) { setClosedSegments(closed); continue; }
    installBends(plans);
    if (isCityConnected()) {
      closed.push(...shut);
      return METRO ? moreBends(plans, sites, [...ys, ...vs].filter(spares), blocks, closed) : plans;
    }
    installBends([]);
    setClosedSegments(closed);
  }
  return [];
}

/** How many angled junctions the metro carries, and how many lines apart any two of them stand. */
// Four, not the six first tried: a bend spends up to six blocks (bent, joined, or left at its
// foot) that no neighbourhood kit can build on, and six of them took a third of the hood blocks.
export const METRO_BENDS = 4;
const METRO_BEND_GAP = 3;

/** Whether junction `n` is a corner of the depot's block, the drive-through's or the roadside lot's. */
function lotCorners(blocks) {
  const lots = [blocks.garageBlock, blocks.burgerBlock, blocks.roadsideBlock].filter(Boolean);
  return (n) => Boolean(n) && lots.some((b) => (n.i === b.bi || n.i === b.bi + 1) && (n.j === b.bj || n.j === b.bj + 1));
}

/**
 * The metro's other Ys and Vs (`?city=metro`). The island has room for one of each and that is
 * what `planBends` finds; a city four times the size with the same two is a grid with two
 * exceptions in it, and a corner the car slides round is the most fun a junction gets
 * ([gameplay.md](../../docs/gameplay.md)). So after the first pair, more are added one at a time:
 * each the candidate furthest from every bend already placed, so they spread across the hoods
 * rather than cluster by the depot (which is what the island's score, distance from home, would do),
 * never within `METRO_BEND_GAP` lines of another or sharing a block with one, alternating kinds
 * while both have sites, and each only if the city is still one piece with its streets closed.
 */
function moreBends(plans, placed, candidates, blocks, closed) {
  const sites = [...placed];
  const cells = (s) => [...s.upper, ...s.lower, ...(s.foot ?? [])];
  // Nor at a corner of the depot, the drive-through or the roadside lot. Each hands a car back to
  // the traffic model on the street outside, at a point worked out from a square junction's reach,
  // and a bend's mouth reaches further: the drive-through's exit arc landed 0.6 short of the lane
  // (`tools/probe.mjs`, the merge-lane checks) with a Y at the end of its street.
  const atLot = lotCorners(blocks);
  const clear = (s) => !atLot(s) && !atLot(s.mid) && sites.every((t) => Math.max(Math.abs(s.i - t.i), Math.abs(s.j - t.j)) >= METRO_BEND_GAP
    && !cells(s).some((b) => cells(t).includes(b)));
  const reach = (s) => Math.min(...sites.map((t) => Math.hypot(lineX(s.i) - lineX(t.i), lineZ(s.j) - lineZ(t.j))));
  const out = [...plans];
  const refused = new Set();
  while (out.length < METRO_BENDS) {
    const open = candidates.filter((s) => !refused.has(s) && clear(s));
    if (!open.length) break;
    const count = (kind) => sites.filter((s) => s.kind === kind).length;
    const want = count('v') < count('y') ? 'v' : 'y';
    const pool = open.some((s) => s.kind === want) ? open.filter((s) => s.kind === want) : open;
    const site = pool.reduce((best, s) => (reach(s) > reach(best) ? s : best));
    const shut = site.closes.filter((key) => !closed.includes(key));
    setClosedSegments([...closed, ...shut]);
    const plan = build(site, blocks);
    // The same rule for the junctions its arms run on to: a V skews those, and a skewed junction
    // trims the lanes arriving at it. Measured over 300 metros before this, 3 depots had their exit
    // arc land 0.597 past the end of its lane (seeds 50, 56, 216), each with a V's arm ending on the
    // depot's exit junction.
    if (Object.values(plan.ends ?? {}).some(atLot)) { refused.add(site); continue; }
    installBends([...out, plan]);
    if (isCityConnected()) {
      closed.push(...shut);
      out.push(plan);
      sites.push(site);
    } else {
      refused.add(site);
      installBends(out);
      setClosedSegments(closed);
    }
  }
  return out;
}

/** The segments straight on from each end of the drawbridge. */
function landingStreets(line) {
  if (line === null) return [];
  const row = riverRow();
  return [[row - 1, row], [row + 1, row + 2]].filter(([a, b]) => a >= 0 && b <= GRID_J)
    .map(([a, b]) => segmentKey(line, a, line, b));
}

/** Every junction a Y or a V would fit, best first. */
function sitesFor(blocks, kind) {
  const at = (bi, bj) => blocks.find((b) => b.bi === bi && b.bj === bj);
  const home = blocks.garageBlock?.bounds ?? { cx: 0, cz: 0 };
  const sites = [];
  for (let i = 1; i < GRID_I; i++) {
    for (let j = 1; j < GRID_J; j++) {
      // The boulevards keep their planted medians, and the L runs down one of them.
      if (isArterialX(j) || isArterialZ(i)) continue;
      for (let stem = 0; stem < 4; stem++) {
        const top = opposite(stem);
        const arms = [rightOf(stem), leftOf(stem)];
        if (isSegmentClosed(i, j, stem) || arms.some((d) => isSegmentClosed(i, j, d))) continue;
        // The blocks round it: `side` +1 / -1 along the arms, `row` -1 behind the junction and 0, 1 on
        // down the stem.
        const cell = (side, row) => {
          const s = dirSign(stem) > 0 ? row : -1 - row;
          const a = side > 0 ? 0 : -1;
          return isXAxis(stem) ? at(i + s, j + a) : at(i + a, j + s);
        };
        const upper = [cell(-1, -1), cell(1, -1)];
        const lower = [cell(-1, 0), cell(1, 0)];
        const x = lineX(i);
        const z = lineZ(j);
        // (Junction row j is the top of block row j: past the river, both are pushed out by the same strip.)
        const land = bankShift(j - (j <= riverRow() ? 1 : 0)) - bankShift(blocks.garageBlock?.bj ?? j);
        const far = Math.hypot(x - home.cx, z - land - home.cz);
        const hidden = dirSign(stem) > 0;
        const topKey = () => { const n = nextIntersection(top, i, j); return segmentKey(i, j, n.i, n.j); };
        const armKeys = arms.map((d) => nextIntersection(d, i, j)).map((n) => segmentKey(i, j, n.i, n.j));
        const built = (b) => b?.type === 'built';
        if (kind === 'v') {
          const site = forkSite({ i, j, stem, arms, upper, lower, foot: [cell(-1, 1), cell(1, 1)] });
          // Only ever with the stem toward the camera, so the point faces it. The other way round the
          // building at the point stood in front of the junction, and what the player saw of the V was
          // the back of it.
          if (site && hidden) sites.push({ ...site, arms: armKeys, closes: [topKey(), ...site.closes], score: far });
          continue;
        }
        if (!lower.every(built)) continue;
        const parked = isSegmentClosed(i, j, top) && upper.every((b) => b.type === 'park')
          && upper[0].districtId !== null && upper[0].districtId === upper[1].districtId
          // Not the big park's (`'central'`, city/centralpark.js): its lawns are polygons round a
          // curving road, not a district's one platform, and a Y grown out of one laid its green
          // over them (57 u² of lawn on lawn in the metro, where the two first met).
          && upper[0].districtId !== 'central';
        const plaza = !isSegmentClosed(i, j, top) && upper.every(built);
        if (!parked && !plaza) continue;
        sites.push({ kind, i, j, stem, plaza, upper, lower, arms: armKeys, closes: plaza ? [topKey()] : [],
          score: far + (plaza ? PLAZA_COST : 0) + (hidden ? HIDDEN_COST : 0) });
      }
    }
  }
  return sites.sort((a, b) => a.score - b.score || a.i - b.i || a.j - b.j || a.stem - b.stem);
}

/**
 * The V's own demands. Its point is so deep that the next junction down the stem is squeezed out: the
 * street across it is closed on both sides, and the stem runs two blocks straight from the fork to the
 * junction after. So it wants six blocks, two joined behind the point, two cut back to greens, and two
 * at the foot that only lose the street behind them.
 */
function forkSite({ i, j, stem, arms, upper, lower, foot }) {
  const mid = nextIntersection(stem, i, j);
  if (!mid || isSegmentClosed(mid.i, mid.j, stem) || !nextIntersection(stem, mid.i, mid.j)) return null;
  if (isXAxis(stem) ? isArterialZ(mid.i) : isArterialX(mid.j)) return null;
  if (isSegmentClosed(i, j, opposite(stem)) || !upper.every((b) => b?.type === 'built')) return null;
  if (!lower.every((b) => b && (b.type === 'built' || (b.type === 'park' && (b.districtId ?? null) === null)))) return null;
  // A garage's door and a burger joint's lane need the streets they open on: not the one that closes,
  // and not the stem, which is two short lanes there.
  const onStem = isXAxis(stem) ? 'x1' : 'z1';
  const opens = (n, side) => (side === onStem ? dirSign(stem) > 0 : n === 1);
  const FRONTS = { garage: ['x1'], burger: ['x1', 'z1'] };
  if (!foot.every((b, n) => b && (b.type === 'built' || b.type === 'park'
    || FRONTS[b.type]?.every((side) => opens(n, side))))) return null;
  const closes = arms.map((d) => nextIntersection(d, mid.i, mid.j)).map((n) => segmentKey(mid.i, mid.j, n.i, n.j));
  return { kind: 'v', i, j, stem, plaza: true, upper, lower, foot, mid, closes };
}

/** Kerb to grass, the same as round any park (`PARK_EDGE` in ground.js, which imports this file). */
const GREEN_IN = 0.15 + PARK_WALK;

/** Everything the rest of the city asks of a chosen site. */
function build({ kind, i, j, stem, plaza, upper, lower, closes, mid: midAt, foot: footBlocks }, blocks) {
  const { lead, arrive, radius, shift } = kind === 'v' ? V_SHAPE : Y_SHAPE;
  const slideW = radius * Math.sin(lead);
  const slideV = radius * Math.cos(lead);
  const alongX = !isXAxis(stem);          // the arms run along X
  const f = dirSign(stem);
  const ox = lineX(i);
  const oz = lineZ(j);
  const toWorld = (u, v) => (alongX ? { x: ox + u, z: oz + f * v } : { x: ox + f * v, z: oz + u });
  const toLocal = (x, z) => (alongX ? { u: x - ox, v: f * (z - oz) } : { u: z - oz, v: f * (x - ox) });
  // A block's bounds in the frame, its near edge to the arms' street first.
  const local = (b) => {
    const p = toLocal(b.x0, b.z0);
    const q = toLocal(b.x1, b.z1);
    return { u0: Math.min(p.u, q.u), u1: Math.max(p.u, q.u), v0: Math.min(p.v, q.v), v1: Math.max(p.v, q.v) };
  };
  /** `v` of the line `off` from the arms' centreline (+ away from the stem) at `u`. */
  const curve = (u, off = 0) => {
    const w = Math.max(0, PITCH - Math.abs(u));
    return slideV - Math.sqrt((radius + off) ** 2 - (w + slideW) ** 2);
  };

  const centre = toWorld(0, shift);
  const step = (d) => nextIntersection(d, i, j);
  const pos = step(alongX ? DIR.PX : DIR.PZ);
  const neg = step(alongX ? DIR.NX : DIR.NZ);
  const next = step(stem);
  // The V's stem runs on through the junction it squeezed out, which is left a point half way down.
  const foot = midAt ? nextIntersection(stem, midAt.i, midAt.j) : next;
  const stemEnd = midAt ? PITCH * 2 : PITCH;
  const midV = (shift + stemEnd) / 2;
  const mid = midAt ? { i: midAt.i, j: midAt.j, ...toWorld(0, midV) } : null;
  // Both arms bend the same way seen from above. A positive bulge curves to the right of travel and
  // every edge is laid +X / +Z, whose right is +Z / -X.
  const bulge = Math.tan((arrive - lead) / 4) * (alongX ? f : -f);
  const segs = {
    arms: [segmentKey(neg.i, neg.j, i, j), segmentKey(i, j, pos.i, pos.j)],
    stems: [segmentKey(i, j, next.i, next.j), ...(mid ? [segmentKey(mid.i, mid.j, foot.i, foot.j)] : [])],
  };

  const boxes = upper.map((b) => local(b.bounds));
  const top = { u0: boxes[0].u0, u1: boxes[1].u1, v0: Math.min(boxes[0].v0, boxes[1].v0) };
  const side = lower.map((b) => local(b.bounds));
  // A V's lower blocks run on over the closed street behind them, to the kerb of the block at the foot.
  footBlocks?.forEach((b, n) => { side[n].v1 = local(b.bounds).v0; });

  // --- Outlines. Each is a list of frame points, corners tagged with the radius to round them by;
  // `inset` pulls the whole outline in, which on the curve is only a change of radius.
  const sample = (u0, u1, off, gap0, gap1) => {
    const pts = [];
    const n = Math.max(2, Math.ceil((u1 - u0) / 0.8));
    for (let k = 1; k < n; k++) {
      const u = u0 + ((u1 - u0) * k) / n;
      if (u - u0 > gap0 && u1 - u > gap1) pts.push({ u, v: curve(u, off) });
    }
    return pts;
  };
  const upperOutline = (inset = 0, r = 0.6, nose = 1.6) => {
    const off = HALF_ROAD + inset;
    const u0 = top.u0 + inset;
    const u1 = top.u1 - inset;
    const corner = (u, v) => ({ u, v, r });
    return round([
      corner(u0, top.v0 + inset), corner(u0, curve(u0, off)),
      ...sample(u0, 0, off, r + 0.1, nose), { u: 0, v: curve(0, off), r: nose },
      ...sample(0, u1, off, nose, r + 0.1), corner(u1, curve(u1, off)), corner(u1, top.v0 + inset),
    ]).map((p) => toWorld(p.u, p.v));
  };
  const lowerOutline = (n, inset = 0, r = 0.6) => {
    const off = -HALF_ROAD - inset;
    // (Flush there: the two pavements are one.)
    const v1 = side[n].v1 + (footBlocks && inset < 1 ? inset : 0);
    const u0 = side[n].u0 + inset;
    const u1 = side[n].u1 - inset;
    const corner = (u, v) => ({ u, v, r });
    return round([
      corner(u0, v1 - inset), corner(u0, curve(u0, off)), ...sample(u0, u1, off, r + 0.1, r + 0.1),
      corner(u1, curve(u1, off)), corner(u1, v1 - inset),
    ]).map((p) => toWorld(p.u, p.v));
  };

  // The green in front: a plaza's is the old street, a park's its own lawn grown out to the point.
  const half = HALF_ROAD - 0.6;
  const green = !plaza ? null : (() => {
    const off = HALF_ROAD + GREEN_IN;
    // A V's stops short of the building at its point (city/flatiron.js).
    if (kind === 'v') {
      return round([-half, half].flatMap((u) => [{ u, v: top.v0 + 1.4, r: 1 }, { u, v: -2.6, r: 1 }])
        .map((p, k, all) => all[[0, 1, 3, 2][k]])).map((p) => toWorld(p.u, p.v));
    }
    return round([
      { u: -half, v: top.v0 + 1.4, r: 1 }, { u: -half, v: curve(-half, off), r: 0.8 },
      { u: 0, v: curve(0, off), r: 1.4 },
      { u: half, v: curve(half, off), r: 0.8 }, { u: half, v: top.v0 + 1.4, r: 1 },
    ]).map((p) => toWorld(p.u, p.v));
  })();
  // One flower bed, on the lawn at the Y's nose. The V has none: a lone mound on the bare pavement of its
  // point, and one half over the lawn's edge on each green, read as dropped there (Tyler, 2026-12-26:
  // "Rogue flower pots").
  const planting = {
    beds: kind === 'v' ? [] : [{ ...toWorld(0, curve(0, HALF_ROAD) - 2.7), radius: 0.95 }],
    spentBeds: kind === 'v' ? 3 : 0,
    trees: plaza ? [-6.6, -10.4, -14.2].map((v, k) => toWorld(k % 2 ? 1.3 : -1.3, v)) : [],
  };

  // Where a corner pin would find its kerb gone: the junction itself, and at a V the far end of each arm
  // whose pin (always on the -X-Z block, `cornerFor` in game/fares.js) is one of the blocks cut back.
  const pinless = [`${i},${j}`];
  const mouths = [];
  const traits = [];
  if (kind === 'v') {
    // The stem's mid-point has nothing crossing it, so no box to keep clear.
    traits.push([`${i},${j}`, { skewed: true, fork: true }], [`${mid.i},${mid.j}`, { radius: 0.25 }]);
    for (const e of [neg, pos]) {
      const [bi, bj] = [Math.max(0, e.i - 1), Math.max(0, e.j - 1)];
      if ([...upper, ...lower].some((b) => b.bi === bi && b.bj === bj)) pinless.push(`${e.i},${e.j}`);
      traits.push([`${e.i},${e.j}`, { skewed: true }]);
      mouths.push([`${e.i},${e.j},${stem}`, curve(PITCH - HALF_ROAD, -HALF_ROAD) - HALF_ROAD]);
    }
  }

  // Over the seam between a V's lower block and the one at the foot.
  const seam = (n, h) => {
    const p = toWorld(side[n].u0 + 0.02, side[n].v1 - 0.7);
    const q = toWorld(side[n].u1 - 0.02, side[n].v1 + 0.7);
    const geo = new THREE.BoxGeometry(Math.abs(q.x - p.x), h, Math.abs(q.z - p.z));
    geo.translate((p.x + q.x) / 2, h / 2, (p.z + q.z) / 2);
    return geo;
  };
  // The square round the flatiron's point, and what the taxi can knock over on it.
  let furniture = [];
  if (kind === 'v') {
    planting.trees.push(...SQUARE.trees.map((p) => toWorld(p.u, p.v)));
    plantGreens(planting, { side, curve, toWorld, seed: hash01(centre.x, centre.z) });
    const paved = (x, z) => { const { u, v } = toLocal(x, z); return v < curve(u, HALF_ROAD); };
    furniture = SQUARE.props.map((p) => ({ kind: p.kind, ...toWorld(p.u, p.v ?? curve(p.u, HALF_ROAD + p.in)), paved }));
  }

  const plan = {
    seam, pinless, mouths, traits,
    kind, i, j, stem, plaza, upper, lower, closes, alongX, centre, mid, bulge, segs, green, planting, furniture, radius, shift,
    /** A V's two blocks at the foot of its stem, which lose the street behind them. None for a Y. */
    footBlocks: footBlocks ?? [],
    slideW, slideV,
    ends: { neg, pos, foot }, district: plaza ? null : upper[0].districtId,
    toWorld, toLocal, curve, upperOutline, lowerOutline,
    /** The outlines of the grass `yJunctionGround` lays here, for that and for the tufts (`city/grass.js`). */
    lawns: [
      plaza ? green : upperOutline(GREEN_IN, 1.4, 1.8),
      ...(kind === 'v' ? [lowerOutline(0, GREEN_IN, 1.4), lowerOutline(1, GREEN_IN, 1.4)] : []),
    ],
    /** The world edge ('x0' | 'x1' | 'z0' | 'z1') of a platform that the arms run past, or null. */
    bentEdge(platform) {
      const low = lower.includes(platform);
      const high = upper.includes(platform)
        || (!plaza && platform === blocks.districts[upper[0].districtId]);
      if (!low && !high) return null;
      return `${alongX ? 'z' : 'x'}${(low ? f : -f) > 0 ? 0 : 1}`;
    },
    /**
     * A point on a block's bent edge, put back on the kerb the block really has: `back` in from it.
     * `edge` is the edge the point was placed on. A lower block's two side edges have not moved but
     * start later, so a point near the junction end of one slides along to where there is pavement.
     */
    onKerb(block, edge, x, z, back) {
      const bent = plan.bentEdge(block);
      const { u, v } = toLocal(x, z);
      const low = lower.includes(block);
      if (bent !== edge) {
        return low ? toWorld(u, Math.max(v, curve(u, -HALF_ROAD - back) + 1)) : { x, z };
      }
      return toWorld(u, low ? curve(u, -HALF_ROAD - back) : curve(u, HALF_ROAD + back));
    },
    fitLot: (block, lot) => fitLot(plan, block, lot, local),
    /**
     * Where a point on the drawn streets sits on the grid's: the arcs and the shortened stem unbent.
     * For code that asks which street a tap landed on (`streetAt`).
     */
    straighten(x, z) {
      const { u, v } = toLocal(x, z);
      if (Math.abs(u) >= PITCH || v <= -PITCH || v >= stemEnd) return { x, z };
      const reach = HALF_ROAD + 1;
      const c = curve(u, reach);
      // Behind the arms the shift runs out by the next street, which has not moved.
      if (v < c) return toWorld(u, -PITCH + ((v + PITCH) * (PITCH - reach)) / (PITCH + c));
      // Across an arm, by how far off its arc and not straight down the frame: a V's are 65° off square
      // where they meet, and measured down the frame a road there is 21 units wide.
      const w = PITCH - Math.abs(u) + slideW;
      const r = Math.hypot(w, slideV - v);
      const onStem = Math.abs(u) <= reach && v > shift;
      if (r - radius >= -reach && !(onStem && Math.abs(u) < Math.abs(r - radius))) {
        const along = PITCH + slideW - (radius * w) / r;
        return toWorld(Math.sign(u) * Math.max(0, along), radius - r);
      }
      if (!onStem) return { x, z };
      if (!mid) return toWorld(u, ((v - shift) * PITCH) / (PITCH - shift));
      return toWorld(u, v < midV ? ((v - shift) * PITCH) / (midV - shift)
        : PITCH + ((v - midV) * PITCH) / (stemEnd - midV));
    },
  };
  return plan;
}

/** Install the plans as the city's: from here `nodeX`/`nodeZ` and `isBentSegment` know about them. */
export function installBends(plans) {
  current = plans;
  setBends(plans.map((plan) => ({
    nodes: [
      { i: plan.i, j: plan.j, x: plan.centre.x, z: plan.centre.z },
      ...(plan.mid ? [{ ...plan.mid, mid: true }] : []),
    ],
    arms: plan.segs.arms.map((key) => [key, plan.bulge]),
    stems: plan.segs.stems,
    pinless: plan.pinless,
    mouths: plan.mouths,
    traits: plan.traits,
  })));
}

/** Round each tagged corner of an outline with an arc of its own radius. */
function round(points) {
  const out = [];
  points.forEach((p, k) => {
    if (!p.r) { out.push(p); return; }
    const a = points[(k + points.length - 1) % points.length];
    const b = points[(k + 1) % points.length];
    const toA = { u: a.u - p.u, v: a.v - p.v };
    const toB = { u: b.u - p.u, v: b.v - p.v };
    const la = Math.hypot(toA.u, toA.v);
    const lb = Math.hypot(toB.u, toB.v);
    const angle = Math.acos(Math.max(-1, Math.min(1, (toA.u * toB.u + toA.v * toB.v) / (la * lb))));
    // The tangent length, never more than reaches the neighbours: past that the outline folds.
    const t = Math.min(p.r / Math.tan(angle / 2), la * 0.95, lb * 0.95);
    const p0 = { u: p.u + (toA.u / la) * t, v: p.v + (toA.v / la) * t };
    const p1 = { u: p.u + (toB.u / lb) * t, v: p.v + (toB.v / lb) * t };
    // A quadratic through the corner: within a hundredth of the arc at these sizes.
    for (let s = 0; s <= 6; s++) {
      const q = s / 6;
      const m = 1 - q;
      out.push({
        u: m * m * p0.u + 2 * m * q * p.u + q * q * p1.u,
        v: m * m * p0.v + 2 * m * q * p.v + q * q * p1.v,
      });
    }
  });
  return out;
}

/**
 * What stands on the square, in the junction's own frame: `u` across the stem and `v` down it, both from
 * where the block's square corner would be. Trees for `city/props.js`, and the things the taxi can knock
 * over for `game/streetprops.js`. The kerb pieces are placed by `u` alone, `in` behind the kerb there.
 */
export const SQUARE = {
  // The first two stood at (7.6, 1.9), dead in front of the fences across the alley (city/fences.js).
  trees: [{ u: 6.5, v: 2.8 }, { u: -6.5, v: 2.8 }, { u: 4.9, v: 3.9 }],
  props: [
    { kind: 'cafe', u: -0.2, v: 8.1 }, { kind: 'cafe', u: 2.8, v: 6.3 }, { kind: 'cafe', u: -2.7, v: 6.0 },
    { kind: 'sandwich', u: 1.7, v: 9.7 },
    { kind: 'newsbox', u: 6.1, in: 1 }, { kind: 'newsbox', u: 7.0, in: 1 },
  ],
};

/**
 * The two greens beside a V's stem, planted: trees over most of each, thinning to nothing at the sharp
 * end. Laid out by rejection off a stream of their own, clear of the kerb and of each other.
 */
function plantGreens(planting, { side, curve, toWorld, seed }) {
  const rng = makeRng(Math.floor(seed * 1e9) + 7);
  for (const s of side) {
    const taken = [];
    for (let t = 0; t < 60 && taken.length < 6; t++) {
      const u = rng.range(s.u0 + 2.4, s.u1 - 2.4);
      const v = rng.range(s.v0, s.v1 - 2.4);
      if (v < curve(Math.min(Math.abs(u), Math.abs(u - 1.5), Math.abs(u + 1.5)), -HALF_ROAD) + 2.6) continue;
      if (taken.some((p) => Math.hypot(p.u - u, p.v - v) < 3.2)) continue;
      taken.push({ u, v });
    }
    planting.trees.push(...taken.map((p) => toWorld(p.u, p.v)));
  }
}

/** The least depth a lot is left with. `MIN_LOT` in buildings.js is 4.2. */
const LOT_DEPTH = 4.2;

/**
 * A lot on one of the two lower blocks, moved back behind the curve. Returns `{ lot, block }`: the
 * lot, and its block with the bent edge where this lot has it, so "is this side on the street" is
 * still a comparison of two numbers.
 *
 * Each column of lots steps back by as much as the curve takes at its own nearest point, so a row of
 * buildings follows the bend a building at a time. A line *between* lots moves by one amount for the
 * whole block, or two columns split at different depths would overlap.
 */
function fitLot(plan, block, lot, local) {
  if (!plan.lower.includes(block)) return { lot, block };
  const B = local(block.lotBounds);
  const L = local(lot);
  const near = (u0, u1) => plan.curve(Math.min(Math.abs(u0), Math.abs(u1)), -HALF_ROAD) + SIDEWALK_EXTRA;
  const all = near(B.u0, B.u1);
  const own = near(L.u0, L.u1);
  const EPS = 1e-6;
  const move = (v) => {
    if (v < B.v0 + EPS) return own;
    if (v > B.v1 - EPS) return B.v1;
    const to = all + ((v - B.v0) * (B.v1 - all)) / (B.v1 - B.v0);
    return Math.max(all + LOT_DEPTH, Math.min(B.v1 - LOT_DEPTH, to));
  };
  const rect = (u0, u1, v0, v1) => {
    const p = plan.toWorld(u0, v0);
    const q = plan.toWorld(u1, v1);
    return { x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), z0: Math.min(p.z, q.z), z1: Math.max(p.z, q.z) };
  };
  return {
    lot: rect(L.u0, L.u1, move(L.v0), move(L.v1)),
    block: { ...block, bent: true, lotBounds: rect(B.u0, B.u1, own, B.v1) },
  };
}

// --- Ground -------------------------------------------------------------------

const shapeOf = (poly) => new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, -p.z)));

function flat(shape, y, col, mat) {
  const geo = new THREE.ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  return groundMat(bakeColor(geo, col), mat);
}

/** Is this platform drawn by `yJunctionGround` rather than as a rectangle? */
export const ownsPlatform = (plans, platform) => plans.some((plan) => plan.bentEdge(platform) !== null);

/**
 * The three platforms round the junction: kerb, pavement and grass, the same layers at the same
 * heights as every other block's (`createGround`), off the outlines above. Colours are jittered off
 * a stream of its own so the blocks laid after these keep the tones they always had.
 */
export function yJunctionGround(plan, rng, { kerbH }) {
  const parts = [];
  const Y = kerbH + 0.01;
  const kerb = (outline) => {
    const geo = new THREE.ExtrudeGeometry(shapeOf(outline), { depth: kerbH, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    parts.push(bakeColor(geo, jitterColor(PALETTE.kerb, rng, { l: 0.02 })));
  };
  // **The metro's lawns stand 0.004 above their walk.** A lawn sits in a hole cut from the pavement
  // on the same points, so the two only touch; but the z-fight scan (util/zfight.js) reads each pair
  // of triangles that share a chord of the rounded corners as ~0.0005 u² of overlap, and sums a
  // mesh's pairs: one V comes to 0.013, under its 0.03 floor, and the metro's three to 0.04, over
  // it, with nothing drawn any differently. 0.004 is twice the scan's coplanar tolerance and a
  // thirtieth of a pixel. The island keeps the exact height its probe checks were measured at.
  const LAWN_Y = Y + (METRO ? 0.004 : 0);
  // The slabs' full depth of the walk and their joints across it (city/walkslabs.js).
  const paved = (shape, outline, depth, inside) => {
    const xs = outline.map((p) => p.x);
    const zs = outline.map((p) => p.z);
    return paveWalk(flat(shape, Y, jitterColor(PALETTE.sidewalk, rng, { l: 0.03 }), MAT.PAVING),
      { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }, depth, inside);
  };
  const lawn = plan.lawns[0];
  kerb(plan.upperOutline());
  const walk = shapeOf(plan.upperOutline(0.15, 0.45));
  walk.holes.push(new THREE.Path(lawn.map((p) => new THREE.Vector2(p.x, -p.z))));
  parts.push(paved(walk, plan.upperOutline(0.15, 0.45), PARK_WALK));
  parts.push(flat(shapeOf(lawn), LAWN_Y, jitterColor(PALETTE.park, rng, { l: 0.03 }), MAT.LAWN));
  for (const n of [0, 1]) {
    kerb(plan.lowerOutline(n));
    const pave = shapeOf(plan.lowerOutline(n, 0.15, 0.45));
    // A V's are greens, with the same walk round them as a park's.
    const grass = plan.lawns[1 + n] ?? null;
    if (grass) pave.holes.push(new THREE.Path(grass.map((p) => new THREE.Vector2(p.x, -p.z))));
    // Behind the walk is the sweep in front of the lots as they step round the bend.
    parts.push(paved(pave, plan.lowerOutline(n, 0.15, 0.45), grass ? PARK_WALK : 0.7 + SIDEWALK_EXTRA,
      grass ? null : plan.alongX ? 'x' : 'z'));
    if (grass) parts.push(flat(shapeOf(grass), LAWN_Y, jitterColor(PALETTE.park, rng, { l: 0.03 }), MAT.LAWN));
    // Its pavement runs into the block behind across the street that closed, and the round corners of
    // the two would leave a nick of road at each end of the seam: a sill just under both.
    if (plan.kind === 'v') parts.push(bakeColor(plan.seam(n, kerbH - 0.02), color('kerb')));
  }
  return parts;
}

/**
 * The arms' centre dashes, laid along the arcs. `net` says where each road's junction boxes end;
 * `linePaint(w, d, x, z, col)` is the ground's own worn line, turned here onto the tangent.
 */
export function yJunctionDashes(plan, net, linePaint, { dash, gap }) {
  const parts = [];
  const col = color('laneMark');
  for (const key of plan.segs.arms) {
    const edge = net.edges.find((e) => e.segment === key);
    const lane = edge.lanes[0];
    const back = edge.lanes[1];
    const from = edge.curve;
    // Both lanes' ends projected on the centreline: the arc's own angle is shared by all three.
    const share = (p) => {
      let best = 0;
      let d = Infinity;
      for (let s = 0; s <= from.length; s += 0.1) {
        const q = from.at(s);
        const e = Math.hypot(q.x - p.x, q.z - p.z);
        if (e < d) { d = e; best = s; }
      }
      return best;
    };
    const ends = [lane.path.at(0), lane.path.at(lane.length), back.path.at(0), back.path.at(back.length)].map(share);
    ends.sort((a, b) => a - b);
    for (let s = ends[1] + gap; s + dash < ends[2]; s += dash + gap) {
      const p = from.at(s + dash / 2);
      const t = from.tangentAt(s + dash / 2);
      const geo = linePaint(dash, 0.18, p.x, p.z, col);
      geo.translate(-p.x, 0, -p.z);
      geo.rotateY(-Math.atan2(t.z, t.x));
      geo.translate(p.x, 0, p.z);
      parts.push(geo);
    }
  }
  return parts;
}

/** A seed for the junction's own streams, off where it stands. */
export const yJunctionSeed = (plan) => Math.floor(hash01(plan.centre.x, plan.centre.z) * 1e9);
