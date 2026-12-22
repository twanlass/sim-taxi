// The Y intersection: one junction a city where three streets meet at angles instead of square.
//
// It starts life as an ordinary T (a junction with one arm built over) and stays one as far as the
// grid is concerned: same (i, j), same three neighbours, same direction codes, so the router, the
// fares and the traffic model plan through it unchanged. What moves is the ground. The junction is
// pushed `YJ_SHIFT` down its stem, and its two side arms become arcs that leave their far junctions
// dead straight and arrive here `YJ_BEND` off the line. At 30° the three arms sit an even 120° apart, no
// two of them opposite, and the network derives the rest: lanes, turns, a light with a
// phase per arm (city/roadnet.js).
//
// Everything below is worked in the junction's own frame: `u` along the arms and `v` down the stem,
// from where the grid had the junction. The arms' centreline is `v = R - sqrt(R² - w²)`, with `w`
// how far along the arm from its far end, and a kerb is the same curve at `R` plus or minus half the
// road. So the platforms, the paint and the lots all come off one circle and cannot disagree.
//
// One a city, and no more, because it costs a straight: the street it bends has no 40-unit run left
// for the overtake, and the stem loses six units. See docs/city.md "The Y intersection".
import * as THREE from 'three';
import {
  BIG_CITY, GRID_I, GRID_J, HALF_ROAD, PITCH, SIDEWALK_EXTRA, DIR,
  dirSign, isArterialX, isArterialZ, isCityConnected, isRiverGap, isSegmentClosed, isXAxis, leftOf,
  lineX, lineZ, nextIntersection, opposite, rightOf, segmentKey, setClosedSegments, setYJunction,
} from './grid.js';
import { bakeColor, hash01 } from '../util/geo.js';
import { PALETTE, color, jitterColor } from '../palette.js';
import { MAT, groundMat } from './procmat.js';

// `?yjunction=classic` (headless: `YJUNCTION=classic`) leaves the plain grid. The big city never has
// one: its central park is already a bent road, and nothing has been tuned with both.
const ASK = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('yjunction')
  : globalThis.process?.env?.YJUNCTION;
export const YJUNCTION_CLASSIC = ASK === 'classic' || BIG_CITY;

/**
 * How far off its street's line each side arm arrives at the junction. 30° makes the three gaps equal,
 * which is what reads as a Y; at 25° it looked like a T somebody had leaned on. Any more and the stem
 * is too short to queue a car in: 6.8 units of lane here, 8 at 25°.
 */
export const YJ_BEND = (30 * Math.PI) / 180;
/** The arms' centreline radius, and how far down the stem the junction moves: both follow from the bend. */
export const YJ_RADIUS = PITCH / Math.sin(YJ_BEND);
export const YJ_SHIFT = YJ_RADIUS * (1 - Math.cos(YJ_BEND));

// A plaza costs a street (the arm opposite the stem is closed to make the junction a T), so a T that a
// park already made is worth going this much further from the garage for.
const PLAZA_COST = 30;
// And one whose stem runs toward the camera puts a row of buildings between the player and the bend.
// The other way round it is the park in front, and the whole junction shows.
const HIDDEN_COST = 25;

let current = null;
/** The Y in the city that is up, or null. */
export const yJunction = () => current;

/** Take the last city's Y out of the grid. `createLayout` calls it before anything reads a node. */
export function clearYJunction() {
  current = null;
  setYJunction(null);
}

/**
 * Pick the junction and build its geometry, or null where no junction qualifies. No draw is spent, so
 * every generator downstream sees the stream it always saw: the nearest good site to the garage wins,
 * which is also the one the player meets first.
 *
 * `closed` is every segment shut so far. A plaza Y shuts one more, so it is pushed on here and the
 * grid told, and the site is only taken if the router can still get everywhere.
 */
export function planYJunction(blocks, closed) {
  if (YJUNCTION_CLASSIC) return null;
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
        // The four blocks round it: `side` +1 / -1 along the arms, `down` +1 on the stem's side.
        const cell = (side, down) => {
          const s = down * dirSign(stem) > 0 ? 0 : -1;
          const a = side > 0 ? 0 : -1;
          return isXAxis(stem) ? at(i + s, j + a) : at(i + a, j + s);
        };
        const upper = [cell(-1, -1), cell(1, -1)];
        const lower = [cell(-1, 1), cell(1, 1)];
        if (lower.some((b) => b.type !== 'built')) continue;
        const parked = isSegmentClosed(i, j, top) && upper.every((b) => b.type === 'park')
          && upper[0].districtId !== null && upper[0].districtId === upper[1].districtId;
        const plaza = !isSegmentClosed(i, j, top) && upper.every((b) => b.type === 'built');
        if (!parked && !plaza) continue;
        const x = lineX(i);
        const z = lineZ(j);
        sites.push({ i, j, stem, plaza, upper, lower,
          score: Math.hypot(x - home.cx, z - home.cz) + (plaza ? PLAZA_COST : 0)
            + (dirSign(stem) > 0 ? HIDDEN_COST : 0) });
      }
    }
  }
  sites.sort((a, b) => a.score - b.score || a.i - b.i || a.j - b.j || a.stem - b.stem);
  for (const site of sites) {
    if (site.plaza) {
      const n = nextIntersection(opposite(site.stem), site.i, site.j);
      const key = segmentKey(site.i, site.j, n.i, n.j);
      setClosedSegments([...closed, key]);
      if (!isCityConnected()) { setClosedSegments(closed); continue; }
      closed.push(key);
    }
    return build(site, blocks);
  }
  return null;
}

/** Everything the rest of the city asks of a chosen site. */
function build({ i, j, stem, plaza, upper, lower }, blocks) {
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
    return YJ_RADIUS - Math.sqrt((YJ_RADIUS + off) ** 2 - w * w);
  };

  const centre = toWorld(0, YJ_SHIFT);
  const step = (d) => nextIntersection(d, i, j);
  const pos = step(alongX ? DIR.PX : DIR.PZ);
  const neg = step(alongX ? DIR.NX : DIR.NZ);
  const foot = step(stem);
  // Both arms bend the same way seen from above. A positive bulge curves to the right of travel and
  // every edge is laid +X / +Z, whose right is +Z / -X.
  const bulge = Math.tan(YJ_BEND / 4) * (alongX ? f : -f);
  const segs = {
    arms: [segmentKey(neg.i, neg.j, i, j), segmentKey(i, j, pos.i, pos.j)],
    stem: segmentKey(i, j, foot.i, foot.j),
  };

  const boxes = upper.map((b) => local(b.bounds));
  const top = { u0: boxes[0].u0, u1: boxes[1].u1, v0: Math.min(boxes[0].v0, boxes[1].v0) };
  const side = lower.map((b) => local(b.bounds));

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
    const { v1 } = side[n];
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
    const off = HALF_ROAD + 1.15;
    return round([
      { u: -half, v: top.v0 + 1.4, r: 1 }, { u: -half, v: curve(-half, off), r: 0.8 },
      { u: 0, v: curve(0, off), r: 1.4 },
      { u: half, v: curve(half, off), r: 0.8 }, { u: half, v: top.v0 + 1.4, r: 1 },
    ]).map((p) => toWorld(p.u, p.v));
  })();
  const planting = {
    beds: [{ ...toWorld(0, curve(0, HALF_ROAD) - 2.7), radius: 0.95 }],
    trees: plaza ? [-6.6, -10.4, -14.2].map((v, k) => toWorld(k % 2 ? 1.3 : -1.3, v)) : [],
  };

  const plan = {
    i, j, stem, plaza, upper, lower, alongX, centre, bulge, segs, green, planting,
    ends: { neg, pos, foot }, district: plaza ? null : upper[0].districtId,
    toWorld, toLocal, curve, upperOutline, lowerOutline,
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
      if (Math.abs(u) >= PITCH || Math.abs(v) >= PITCH) return { x, z };
      const c = curve(u);
      const reach = HALF_ROAD + 1;
      // Behind the arms the shift runs out by the next street, which has not moved.
      if (v < c - reach) return toWorld(u, -PITCH + ((v + PITCH) * (PITCH - reach)) / (PITCH + c - reach));
      if (v <= c + reach) return toWorld(u, v - c);
      return Math.abs(u) > HALF_ROAD + 1 || v <= YJ_SHIFT ? { x, z }
        : toWorld(u, ((v - YJ_SHIFT) * PITCH) / (PITCH - YJ_SHIFT));
    },
  };
  return plan;
}

/** Install a plan as the city's: from here `nodeX`/`nodeZ` and `isBentSegment` know about it. */
export function installYJunction(plan) {
  current = plan ?? null;
  setYJunction(plan && {
    i: plan.i, j: plan.j, x: plan.centre.x, z: plan.centre.z,
    arms: new Set(plan.segs.arms), stem: plan.segs.stem,
  });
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
export const ownsPlatform = (plan, platform) => Boolean(plan) && plan.bentEdge(platform) !== null;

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
  const lawn = plan.plaza ? plan.green : plan.upperOutline(1.15, 1.4, 1.8);
  kerb(plan.upperOutline());
  const walk = shapeOf(plan.upperOutline(0.15, 0.45));
  walk.holes.push(new THREE.Path(lawn.map((p) => new THREE.Vector2(p.x, -p.z))));
  parts.push(flat(walk, Y, jitterColor(PALETTE.sidewalk, rng, { l: 0.03 }), MAT.PAVING));
  parts.push(flat(shapeOf(lawn), Y, jitterColor(PALETTE.park, rng, { l: 0.03 }), MAT.LAWN));
  for (const n of [0, 1]) {
    kerb(plan.lowerOutline(n));
    parts.push(flat(shapeOf(plan.lowerOutline(n, 0.15, 0.45)), Y,
      jitterColor(PALETTE.sidewalk, rng, { l: 0.03 }), MAT.PAVING));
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
