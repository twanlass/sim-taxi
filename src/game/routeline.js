import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { setEmissiveMaterial } from './bloom.js';
import {
  ROAD_W, HALF_ROAD, isYJunction, isBendEnd, isXAxis, dirSign, nodeX, nodeZ, laneOffsetCoord, entryPoint, exitPoint, turnControl,
  nextIntersection, riverBanks,
} from '../city/grid.js';
import { deckHeightAt } from '../city/river.js';
import { cityNetwork } from '../city/roadnet.js';
import { turnPosition } from '../sim/traffic.js';
import { DECK_SEGMENTS } from '../geometry/bridge.js';
import { GRADE_UNIFORMS } from './colorgrade.js';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { abs, attribute, clamp, cos, exp, float, floor, fract, fwidth, max, min, mix, pow, sign, sin, smoothstep, sqrt, step, varying, vec3 } from 'three/tsl';
import { GPU } from '../util/gpu.js';
import { liveUniforms } from '../util/gpunodes.js';

/**
 * Draws the taxi's planned route as a band of paint laid down the lane it will drive.
 *
 * Without it the player has no way to tell whether their tap registered or which way the taxi
 * intends to go — the car just keeps driving and you find out at the next junction. Flight Control
 * makes the drawn path the entire interface, and the same reasoning applies here.
 *
 * It was a 2px hairline down the road *centreline* first, and that was wrong twice over. A route
 * on the centreline sits between the two lanes, so it never says which side of the road the taxi
 * is on — and the line was filleted against the taxi's own position, so the corner radius at the
 * next junction shrank as the car closed on it and the path visibly re-shaped every few metres.
 *
 * Now it follows the same lane centreline and the same junction arcs the car itself drives, at
 * lane width. Nothing ahead of the car depends on where the car is, so the band only ever gets
 * *shorter* from behind — it never re-shapes.
 *
 * A soft pulse of brightness rolls along the band toward the destination, so a glance tells you
 * which way the taxi is about to go without reading the road layout — a stationary wash of colour
 * reads as "a route exists", not "this is the direction of it". It rides the same `vDist`/`uLength`
 * fade already computed for the head and tail, so it never brightens past either end of the band.
 *
 * **The band is painted in the clock it is spending** (`setColor`, driven from `main.js` off the
 * fare the taxi is currently sent at). It was the taxi's own yellow for a long time, on the
 * grounds that the band belongs to the car rather than to the road — but the car is not the news.
 * A route only ever exists because a fare is draining somewhere at the end of it, and the band is
 * the longest, most visible object on the screen: it runs across half the city on a road the eye
 * is already following. Carrying the urgency there means the answer to "how much trouble am I in"
 * is on the way to the answer for "where am I going", instead of on a 29px crystal the player has
 * to look away to read. `PALETTE.routeLine` is still the fallback for a route with no fare behind
 * it — the recovery re-route, and a route drawn by hand from the debug panel.
 */

// The taxi drives one lane, so the band covers one lane: ROAD_W is both lanes.
//
// Not the full lane, though: 0.85 of one reads as "in the lane" rather than "the whole lane".
//
// That width does *not* clear the inside of a right turn, whatever this comment used to say. The
// arc is the car's quadratic, not a circle, and a quadratic with two equal legs L is tightest at its
// apex at L/√2: 1.59 on a side street against a half-width of 1.91 (2.49 under a grab), and
// tighter still where an arterial meets a side street and the legs are unequal. The inside edge folded over itself at every right turn in
// the city, and since the band is additive, the two layers of the fold read as a speckled seam
// down the corner — reported as z-fighting. `cutLoops` takes the fold out of the inside edge, and
// `tools/zfight.mjs` checks every turn for one.
const WIDTH = (ROAD_W / 2) * 0.85;
const HALF_WIDTH = WIDTH / 2;

// Both ends fade rather than stopping at an edge. A hard end at the taxi reads as a second object
// butted against the car; a hard end at the destination reads as a wall across the road.
//
// The head end holds off entirely first. The band is what the taxi is about to drive over, not
// something it is dragging, and paint emerging from under the bumper reads as the latter — so
// nothing is drawn for the first HEAD_GAP units. The taxi's nose is (CAR_LEN / 2) * TAXI_SCALE ≈
// 1.85 units ahead of its centre, which the path measures from, so 4 leaves a clear couple of units
// of bare road in front of the car before the fade even starts.
// Exported because `game/pathdrag.js` refuses a grab inside it: nothing is drawn here, and a band
// you cannot see is not one the player can have meant to take hold of.
export const HEAD_GAP = 4;
const FADE_HEAD = 6;
const FADE_TAIL = 10;

// Above the road paint (MARK_Y = 0.02) and below the cars (ROAD_Y = 0.04). Unlike the fare rings
// this is depth-tested, so traffic drives *over* the band instead of the band painting across
// every car it passes under — at 2px that didn't matter, at lane width it does.
// It is also exactly the rain mirror's clip (CLIP_Y in game/rain.js), which is why main.js keeps the
// band out of that pass: left in, it flickered in and out of every wet street's reflection.
const Y = 0.03;
// Exported for the probe: anything flat laid on the road has to stay a paint layer under it.
export const ROUTE_Y = Y;
// Exported because the drop-off's filled circle matches it: the band and the disc are the same
// statement ("this is the job") in two places, and they have to sit at the same weight over the
// road or one of them reads as louder than the other.
export const ROUTE_OPACITY = 0.38;

/**
 * How the band combines with the road under it. `additive` is the default: the road is dark and a
 * flat `normal` wash over it flattens the markings and kerbs the band crosses, where adding light
 * keeps them showing through. The rest stay switchable because which one reads best is a judgement
 * call about the whole frame — the ⚙️ panel switches between them live.
 *
 * The shader writes premultiplied colour, so `screen` and `additive` are alpha-weighted rather
 * than blowing out at full strength. `multiply` is the exception and shapes its own output: it
 * needs `mix(white, colour, alpha)` against a `dst * src` blend, since premultiplied black at low
 * alpha would just paint a hole.
 */
export const ROUTE_BLENDS = {
  normal: { blending: THREE.NormalBlending },
  additive: { blending: THREE.AdditiveBlending },
  screen: {
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcColorFactor,
  },
  multiply: {
    blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.SrcColorFactor,
  },
};
export const ROUTE_BLEND_DEFAULT = 'additive';

// Junction arcs are sampled, straights are not — the fade is computed per fragment from a
// distance-along-the-path varying, so a 20-unit straight needs no interior vertices at all.
//
// **That stopped being true over the river, and the exception is worth stating rather than
// discovering.** The claim above holds while the only per-vertex data is `aDist`, which is linear
// along a straight and therefore interpolates exactly. Y is not: an arched deck is a `sin^2` hump,
// and a quad with vertices only at its two ends is a flat chord under it. Worse, the ends are the
// *exact* places the arch is zero — a junction arm is trimmed to the crossing road's half-width, so
// a bridge lane starts at `riverBanks().z0` and ends at `.z1`, and `deckHeightAt` returns 0.0 at
// both. The band is depth-tested on purpose (see `Y` below), so the chord did not merely look flat,
// it was swallowed by the deck and the route vanished mid-river.
//
// So straights are still not sampled, except across the channel, where `densifyOverWater` splits
// them. See it for why the split planes are fixed in the world.
const TURN_STEPS = 10;
const MAX_STEPS = 32;      // routed junctions; the longest route across a 5×5 is well under this
// Interior points a river crossing adds: the plane at each end is already a path point.
const DECK_STEPS = DECK_SEGMENTS - 1;
// Sized so that *every* step could be a crossing. Working out how many crossings a route can
// actually contain is the kind of cleverness that is right until the map changes, and the whole
// array is 47 KB at the generous size. Overrunning it is silent — writes past the end of a
// `Float32Array` are dropped, so the symptom is the far end of long routes going missing with
// nothing logged.
const MAX_POINTS = MAX_STEPS * (TURN_STEPS + DECK_STEPS + 1) + TURN_STEPS + 4;

const along = (d, p) => (isXAxis(d) ? p.x : p.z);

/** Point on the lane for direction d past junction (i, j), at travel-axis coordinate s. */
function lanePoint(d, i, j, s) {
  const lane = laneOffsetCoord(d, i, j);
  return isXAxis(d) ? { x: s, z: lane } : { x: lane, z: s };
}

const bezier = (a, c, b, t) => {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    z: u * u * a.z + 2 * u * t * c.z + t * t * b.z,
  };
};

/**
 * Split any segment that crosses the channel at the deck's own facet boundaries.
 *
 * Without this the band has no vertices between the two abutments and cannot ride the arch at all
 * — see the note beside `TURN_STEPS`. The height itself is applied later, per vertex, in the
 * emitter; all this does is make sure there are vertices for it to be applied to.
 *
 * **The split planes are fixed in the world**, at fractions of the bank-to-bank span, and that is
 * load-bearing rather than incidental. The file's whole contract is that nothing ahead of the car
 * re-shapes as the car advances (see the header), so a subdivision measured as "every two units
 * from the head of the path" would slide the mid-span facets a little every frame and the hump
 * would crawl. Pinned to the banks, the points are the same points on every frame of the crossing
 * and the segment behind the car simply gets shorter.
 *
 * `DECK_SEGMENTS` rather than a count of its own: the deck is lofted in ten, and a ribbon whose
 * facet boundaries fall between the deck's own beats against it as the camera moves.
 *
 * Segments that do not reach the water are returned untouched, which is nearly all of them — and
 * the drawbridge, being flat, gets subdivided into ten collinear pieces and looks exactly as it did.
 * That is deliberate: a rule that asked "is this span arched" would have to be re-asked the day a
 * flat span is arched or an arched one flattened, and ten redundant points cost nothing.
 */
function densifyOverWater(pts) {
  const banks = riverBanks();
  if (!banks || pts.length < 2) return pts;
  const span = banks.z1 - banks.z0;

  const out = [pts[0]];
  out.onward = pts.onward;
  if (pts.stopAlong !== undefined) out.stopAlong = pts.stopAlong;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1];
    const b = pts[k];
    const dz = b.z - a.z;
    // Only a run *along* z can cross the channel. A bank road runs along x at a constant z outside
    // the banks, so it never trips this, and no other segment can be over the water: every
    // crossing without a bridge is a closed segment the router will not plan through.
    if (Math.abs(dz) > 1e-6) {
      const step = dz > 0 ? 1 : -1;
      const first = dz > 0 ? 1 : DECK_STEPS;
      for (let n = first; n >= 1 && n <= DECK_STEPS; n += step) {
        const z = banks.z0 + (span * n) / DECK_SEGMENTS;
        const t = (z - a.z) / dz;
        // Strictly between, so a plane landing on an existing point does not duplicate it.
        if (t <= 1e-6 || t >= 1 - 1e-6) continue;
        out.push({ x: a.x + (b.x - a.x) * t, z });
      }
    }
    out.push(b);
  }
  return out;
}

/**
 * The deck's height as it is *built*: straight between its facet planes. The painted line has a point every
 * LINE_STEP, so it is not only on the planes the way the band is, and the true curve runs under the facets near
 * each foot of the hump: the line sank into the deck there and came out broken at both ends of the bridge.
 */
export function deckFacetAt(x, z) {
  const banks = riverBanks();
  if (!banks || z <= banks.z0 || z >= banks.z1) return deckHeightAt(x, z).y;
  const facet = (banks.z1 - banks.z0) / DECK_SEGMENTS;
  const n = Math.min(DECK_SEGMENTS - 1, Math.floor((z - banks.z0) / facet));
  const t = (z - banks.z0) / facet - n;
  return deckHeightAt(x, banks.z0 + n * facet).y * (1 - t) + deckHeightAt(x, banks.z0 + (n + 1) * facet).y * t;
}

/**
 * How far off the drawn centreline a destination point may sit and still be recognised as a point
 * *on* this route.
 *
 * Measured rather than guessed, and the measurement is 0.0: the drive-through's mouth is the start
 * of an arc whose radius is exactly `LANE_TO_KERB`, so it lands on the kerbside lane's centreline
 * to the last bit of the float (city/burgerjoint.js). The tolerance is not there for that — it is
 * there so a point the band does *not* run over leaves the band alone rather than snapping it to
 * whichever bend happens to pass within a lane of it. A metre is comfortably under the width of the
 * road, which is the nearest another lane of this route can ever come.
 */
const END_ON_PATH = 1.0;

/**
 * Cut the tail of a drawn path at `end`, a point on the lane it finishes on.
 *
 * Scanned from the far end backwards, because a route may cross its own destination lane earlier —
 * a taxi that has just driven past the drive-through is sent round the block and comes back down
 * the lane it started on (`findRouteOnto` in game/route.js) — and it is the *last* time the band
 * runs over the point that ends the trip.
 *
 * Leaves the path untouched when the point is not on it at all. That is a live case rather than a
 * defensive one: the band is drawn every frame, including the frames between the taxi passing the
 * mouth and the run noticing and re-planning, and a band that kept its whole route is a much better
 * wrong answer than one snapped back to the car.
 */
function trimToEnd(pts, end) {
  for (let k = pts.length - 2; k >= 0; k--) {
    const a = pts[k];
    const b = pts[k + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-9) continue;
    const t = ((end.x - a.x) * dx + (end.z - a.z) * dz) / len2;
    if (t < 0 || t > 1) continue;
    const x = a.x + dx * t;
    const z = a.z + dz * t;
    if (Math.hypot(x - end.x, z - end.z) > END_ON_PATH) continue;
    pts.length = k + 1;
    // Not when the cut lands on the vertex it follows: a zero-length last segment is two coincident
    // points, and `mitreOffsets` divides by the segment direction.
    if (Math.hypot(x - a.x, z - a.z) > 1e-4) pts.push({ x, z });
    return pts;
  }
  return pts;
}

/**
 * The lane centreline the taxi will actually drive, from where it is now to its destination.
 *
 * Exported for `tools/probe.mjs`: "does the drawn path stay in the lane" and "does the part ahead
 * of the car stay put as the car advances" are both plain assertions on this array.
 *
 * **A destination is usually a junction, and once in the game it is not.** `pendingTarget.endAt`
 * is an optional world point the trip actually ends at, carried on the target object rather than
 * passed in, so that every caller — the band, the drag's hit test, shot mode — gets the same path
 * without any of them having to know which kind of trip is running. The drive-through's mouth is
 * the one that sets it (game/burgerrun.js): its route ends on a *lane*, and the junction that lane
 * runs to is 13.7 units past the driveway the player tapped — three-quarters of a block of band
 * pointing down the road at nothing.
 */
export function routePath(car, route, { onward = true } = {}) {
  const pts = lanePath(car, route);
  const end = car.pendingTarget?.endAt;
  if (end) return trimToEnd(pts, end);
  return lookAhead(pts, onward ? ONWARD_LEN : 0);
}

/**
 * How far the band carries on past a waiting rider's kerb, measured from the middle of their
 * junction, and how bright that stretch is against the trip itself.
 *
 * A route to a rider used to stop dead at the kerb, so which way the taxi left the junction was
 * news to the player at the moment it happened — boosting into a pickup, it could swing round the
 * corner straight into a car. The route now carries on toward the drop-off (`carryOn` in game/route.js),
 * and this is how much of that the band shows.
 *
 * **A stub, not the whole leg**, because the whole leg is the drop-off. Where a rider is going stays
 * hidden until they board, on purpose (docs/gameplay.md, "Neither how far nor where"), and a band
 * running all the way there would hand it over from the kerb. 18 units is the exit through the
 * pickup junction (6 to 8 from its middle, depending on the turn) plus most of the block beyond: it
 * answers "which way out" and gives away a direction, never a destination. The last FADE_TAIL of it
 * is the band's ordinary tail fade.
 *
 * Dimmer, because the stop is still the news. The band is the clock's colour and the drive to the
 * kerb is what the clock is spending; past the kerb is only a promise about what comes next.
 */
export const ONWARD_LEN = 18;
const ONWARD_DIM = 0.5;
// The dim is eased in across the middle of the junction rather than stepped, centred on the point
// the taxi passes as the pickup fires.
const ONWARD_EASE = 2;

/**
 * Cut a path that carries on past a pickup (`lanePath` flags the point it passes the kerb with
 * `stop`) to `extra` units beyond that point, and record where the stop falls as `path.stopAlong`
 * for the shader. A path with no stop on it comes back as it went in.
 *
 * A route still tagged with onward steps but with no stop left on the path is a taxi that has
 * already crossed the kerb and not been re-planned yet — the frames between the pickup junction
 * being consumed and the pickup firing — so the stop is the head of the band.
 */
function lookAhead(pts, extra) {
  let k = pts.findIndex((p) => p.stop);
  if (k < 0) {
    if (!pts.onward) return pts;
    k = 0;
  }
  let acc = 0;
  for (let n = 1; n <= k; n++) acc += Math.hypot(pts[n].x - pts[n - 1].x, pts[n].z - pts[n - 1].z);
  const stopAlong = acc;
  const limit = stopAlong + extra;
  for (let n = k + 1; n < pts.length; n++) {
    const seg = Math.hypot(pts[n].x - pts[n - 1].x, pts[n].z - pts[n - 1].z);
    if (acc + seg >= limit) {
      const t = seg > 1e-9 ? (limit - acc) / seg : 0;
      const a = pts[n - 1];
      const b = pts[n];
      pts.length = n;
      if (t > 1e-4) pts.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      break;
    }
    acc += seg;
  }
  pts.stopAlong = stopAlong;
  return pts;
}

/**
 * Spacing of the points laid down a *curved* lane — the central park's S-bend, the one road in the
 * city that is not a straight. The grid arithmetic below (`entryPoint`/`exitPoint`) only knows
 * straights, so it drew the bend as two chords: 12 and 13 units of straight band cutting across a
 * lawn the taxi was visibly driving round. 1 unit puts ~13 points down each half of the bend; the
 * bend's tightest radius is ~20, so the chord sits at most 1/(8·20) = 0.006 off the curve.
 *
 * Fixed in the lane's own arc length, not counted from the car: points that slide with the car
 * re-shape the band ahead of it every frame (the probe's "never re-shapes ahead").
 */
const CURVE_STEP = 1;
/**
 * And down the Y intersection's arcs (city/yjunction.js), which are more than twice as open: 45 units
 * of radius, so a 2.5-unit chord is 0.017 off. At a point a unit the band folded over itself where a
 * right turn runs straight onto one, its inside edge cut back past the arc's first few points.
 */
const WIDE_STEP = 2.5;
const WIDE_RADIUS = 40;

const isCurved = (lane) => !!lane && !lane.degenerate && lane.edge.curve.kind !== 'line';

/** Points down a curved lane strictly after arc length `from`, up to and including its end. */
function pushCurve(push, lane, from = 0) {
  const step = lane.path.radius > WIDE_RADIUS ? WIDE_STEP : CURVE_STEP;
  for (let s = (Math.floor(from / step) + 1) * step; s < lane.length - 1e-3; s += step) {
    push(lane.path.at(s));
  }
  push(lane.path.at(lane.length));
}

/** The whole route, junction to junction — `routePath` above, before any trim. */
function lanePath(car, route) {
  const pts = [];
  const push = (p) => {
    const last = pts[pts.length - 1];
    if (last && Math.abs(last.x - p.x) < 1e-4 && Math.abs(last.z - p.z) < 1e-4) return;
    pts.push({ x: p.x, z: p.z });
  };
  // Straight-run points only: never step backwards along the direction of travel. A car can sit
  // fractionally past the entry point of the junction it is heading for (the same case that has
  // no `distToLine > 0` guard on the stop decision), and pushing the entry point then would kink
  // the band back through the car.
  const pushAhead = (p, d) => {
    const last = pts[pts.length - 1];
    if (last && (along(d, p) - along(d, last)) * dirSign(d) < 0.01) return;
    push(p);
  };

  let i = car.i;
  let j = car.j;
  let d = car.d;
  const net = cityNetwork();

  if (car.state === 'turn' && car.entry && car.control && car.exit) {
    // Mid-junction: pick the arc up where the car is on it. `car.i/j` still name the junction it
    // is turning *at*, and its routed step is already consumed, so the remaining route applies
    // from the junction after this one.
    //
    // `car.turnT` is a fraction of `car.turnLen`, which is the hold line's straight run-up
    // (`car.leadIn`, the crosswalk clearance `STOP_SETBACK` sits back from the junction boundary)
    // *plus* the arc — not a fraction of the arc alone. The render transform below in traffic.js
    // splits on that; this used to skip straight to `bezier(..., car.turnT)`, which treated the
    // run-up as already-curved distance and jumped the drawn band forward by a whole `STOP_SETBACK`
    // (~3.4 units) the instant a car committed to a turn. Invisible on the old static band, it
    // showed up as a pop once the pulse animation rode on top of it.
    const travelled = Math.min(car.turnT, 1) * car.turnLen;
    if (travelled < car.leadIn) {
      const t = travelled / car.leadIn;
      push({
        x: car.hold.x + (car.entry.x - car.hold.x) * t,
        z: car.hold.z + (car.entry.z - car.hold.z) * t,
      });
      push(car.entry);
      for (let s = 0; s <= TURN_STEPS; s++) push(turnPosition(car, s / TURN_STEPS));
    } else {
      const t0 = (travelled - car.leadIn) / (car.turnLen - car.leadIn);
      for (let s = 0; s <= TURN_STEPS; s++) {
        const t = t0 + (1 - t0) * (s / TURN_STEPS);
        push(turnPosition(car, t));
      }
    }
    const after = nextIntersection(car.dOut, i, j);
    if (!after) return pts;
    d = car.dOut;
    i = after.i;
    j = after.j;
    const onto = net?.laneByGrid(d, i, j);
    if (isCurved(onto)) pushCurve(push, onto);
  } else {
    // The lane point, not `car.x/car.z`: the taxi weaves inside its lane in Loco Mode, and the
    // band belongs to the lane rather than to that manoeuvre.
    // Straight off the lane the car is on. `car.s` is arc length along that lane now, not a
    // world coordinate, so it can only be resolved by the lane that owns it.
    push(car.lane.path.at(car.s));
    if (isCurved(car.lane)) pushCurve(push, car.lane, car.s);
  }

  const steps = route ?? [];
  // The junction the trip's own stop is at, when the route carries on past it (`carryOn` in
  // game/route.js): the step out of it is the first of the onward ones. Negative once that junction is
  // behind the car, or when nothing carries on.
  const stopAt = steps.onward ? steps.length - steps.onward : -1;
  // `pts.onward` tells `lookAhead` the route was tagged even when no point on it is the stop.
  if (steps.onward) pts.onward = true;
  const markStop = () => { pts[pts.length - 1].stop = true; };
  for (let k = 0; k < steps.length && k < MAX_STEPS; k++) {
    const dOut = steps[k];
    const entry = entryPoint(d, i, j);
    const exit = exitPoint(dOut, i, j);

    // Either side of a curved lane, and at the junctions one runs into, the grid's points are not where the lane meets the junction
    // (the bend arrives at an angle), so the crossing is the network's own turn — the curve the
    // car drives — and the lane after it is laid down point by point.
    const inLane = net?.laneByGrid(d, i, j);
    const outLane = net?.laneOutByGrid(dOut, i, j);
    if (isCurved(inLane) || isCurved(outLane) || isBendEnd(i, j)) {
      const turn = inLane && outLane && net.turnById.get(`${inLane.id}>${outLane.id}`);
      if (turn) {
        for (let s = 0; s <= TURN_STEPS; s++) {
          push(turn.path.at((turn.length * s) / TURN_STEPS));
          if (k === stopAt && s === TURN_STEPS / 2) markStop();
        }
        if (isCurved(outLane)) pushCurve(push, outLane);
        const next = nextIntersection(dOut, i, j);
        if (!next) return densifyOverWater(pts);
        d = dOut;
        i = next.i;
        j = next.j;
        continue;
      }
    }

    pushAhead(entry, d);
    if (dOut === d) {
      // Through the middle of the junction explicitly when it is the stop, so there is a point to
      // flag at the place the band would otherwise have ended. Collinear, so it changes nothing.
      if (k === stopAt) { push(lanePoint(d, i, j, isXAxis(d) ? nodeX(i, j) : nodeZ(i, j))); markStop(); }
      push(exit);
    } else {
      // The same quadratic the car drives: control point where the two lane centrelines cross,
      // so the band leaves and rejoins each lane exactly tangent to it.
      const control = turnControl(d, dOut, i, j);
      for (let s = 1; s <= TURN_STEPS; s++) {
        push(bezier(entry, control, exit, s / TURN_STEPS));
        if (k === stopAt && s === TURN_STEPS / 2) markStop();
      }
    }

    const next = nextIntersection(dOut, i, j);
    if (!next) return densifyOverWater(pts);
    d = dOut;
    i = next.i;
    j = next.j;
  }

  // The destination. Stop in the middle of the junction, still in lane — that is where the taxi
  // comes to rest, and running the band out to the far side would point past the pin.
  const onto = isYJunction(i, j) ? net?.laneByGrid(d, i, j) : null;
  if (onto) {
    // The Y stands off the grid, so its middle is read off the lane that arrives there.
    const lane = onto;
    const t = lane.path.tangentAt(lane.length);
    const p = lane.path.at(lane.length);
    push(p);
    push({ x: p.x + t.x * HALF_ROAD, z: p.z + t.z * HALF_ROAD });
    return densifyOverWater(pts);
  }
  pushAhead(entryPoint(d, i, j), d);
  pushAhead(lanePoint(d, i, j, isXAxis(d) ? nodeX(i, j) : nodeZ(i, j)), d);
  return densifyOverWater(pts);
}

/**
 * Nearest point on `path` to a world (x, z), as `{ dist, along, x, z, total }`.
 *
 * `along` is arc length from the head of the path, which is the same scale the shader's `vDist`
 * fade and its grab glow are measured in — so one call answers both "did the finger land on the
 * band" and "where on the band did it land", and the highlight can be centred on the exact point
 * that was touched rather than on the nearest vertex.
 *
 * Exported for `game/pathdrag.js` and asserted in `tools/probe.mjs`: a hit test that is generous
 * by a metre in the wrong direction is a gesture that fires when the player meant to pan.
 */
export function nearestOnPath(path, x, z) {
  let best = null;
  let acc = 0;
  for (let k = 0; k < path.length - 1; k++) {
    const a = path[k];
    const b = path[k + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    const seg = Math.sqrt(len2);
    const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
    const px = a.x + t * dx;
    const pz = a.z + t * dz;
    const dist = Math.hypot(x - px, z - pz);
    if (!best || dist < best.dist) best = { dist, along: acc + t * seg, x: px, z: pz };
    acc += seg;
  }
  if (!best) return null;
  best.total = acc;
  return best;
}

/**
 * The point a given arc length along `path`, and the path's total length — the inverse of
 * `nearestOnPath`'s `along`. Shot mode's only use for it is staging a grab that has no finger
 * behind it; `fraction` is where along the band to put one.
 */
export function pointAlongPath(path, fraction) {
  let total = 0;
  for (let k = 1; k < path.length; k++) {
    total += Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z);
  }
  const want = total * fraction;
  let acc = 0;
  for (let k = 1; k < path.length; k++) {
    const seg = Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z);
    if (acc + seg >= want && seg > 1e-9) {
      const t = (want - acc) / seg;
      return {
        x: path[k - 1].x + (path[k].x - path[k - 1].x) * t,
        z: path[k - 1].z + (path[k].z - path[k - 1].z) * t,
        along: want,
        total,
      };
    }
    acc += seg;
  }
  const last = path[path.length - 1];
  return { x: last.x, z: last.z, along: total, total };
}

/**
 * How far along the path, in multiples of the band's half-width, an edge can run before it comes
 * back across itself. A fold on the inside of a bend spans at most the bend's own length, about
 * π half-widths for one that is tight enough to fold at all; past that, two stretches of edge that
 * cross are a route lapping its own street, which is two passes of paint and has to stay that way.
 */
const LOOP_REACH = 4;

/** Where segments pq and rs cross, strictly inside both; null if they do not. */
function crossing(p, q, r, s) {
  const dx1 = q.x - p.x;
  const dz1 = q.z - p.z;
  const dx2 = s.x - r.x;
  const dz2 = s.z - r.z;
  const den = dx1 * dz2 - dz1 * dx2;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((r.x - p.x) * dz2 - (r.z - p.z) * dx2) / den;
  const u = ((r.x - p.x) * dz1 - (r.z - p.z) * dx1) / den;
  if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) return null;
  return { x: p.x + dx1 * t, z: p.z + dz1 * t };
}

/**
 * Cut the loop out of one edge where it runs back over itself, in place.
 *
 * An offset curve tighter than its offset distance does not just pinch, it turns inside out: the
 * edge runs backwards round a small loop (a swallowtail) before coming out the far side, and every
 * quad in that loop lies over its neighbours. The edge a stroke of paint that wide would really
 * leave is the offset with the loop cut away at the point it crosses itself — so every point inside
 * the loop is moved onto that crossing. The quads there become fans off one point, with nothing
 * left to overlap, and the outside edge is untouched.
 */
function cutLoops(path, offs, along, halfWidth) {
  const n = path.length;
  const at = (k) => ({ x: path[k].x + offs[k].x, z: path[k].z + offs[k].z });
  for (let a = 0; a < n - 2; a++) {
    let b = a + 2;
    while (b < n - 1 && along[b] - along[a + 1] < LOOP_REACH * halfWidth) b++;
    // The furthest crossing first, so one cut takes the whole loop.
    for (b -= 1; b > a + 1; b--) {
      const x = crossing(at(a), at(a + 1), at(b), at(b + 1));
      if (!x) continue;
      for (let k = a + 1; k <= b; k++) offs[k] = { x: x.x - path[k].x, z: x.z - path[k].z };
      a = b - 1;
      break;
    }
  }
  // A bend one short segment long can leave the edge doubling straight back on itself, a spike that
  // misses crossing anything by a hair (0.005 of a unit, on the way out of the V's arm). The point it
  // overshoots to moves back to the one it returns to.
  for (let k = 1; k < n - 1; k++) {
    const [p, q] = [at(k), at(k + 1)];
    const back = (q.x - p.x) * (path[k + 1].x - path[k].x) + (q.z - p.z) * (path[k + 1].z - path[k].z);
    if (back < -1e-9) offs[k] = { x: q.x - path[k].x, z: q.z - path[k].z };
  }
}

/**
 * The band's two edges at each path point, as offsets from it: `pos` on the side of the outgoing
 * segment's left normal, `neg` on the other.
 *
 * Both start along the mitre of the two adjacent segments, so the band keeps a constant width
 * around a bend instead of gapping on the outside of every join. On the inside of a bend tighter
 * than the half-width that edge loops back over itself (see `WIDTH`), and `cutLoops` takes the loop
 * out.
 */
function bandOffsets(path, halfWidth) {
  const mitres = mitreOffsets(path, halfWidth);
  const pos = mitres.map((m) => ({ x: m.x, z: m.z }));
  const neg = mitres.map((m) => ({ x: -m.x, z: -m.z }));
  const along = [0];
  for (let k = 1; k < path.length; k++) {
    along.push(along[k - 1] + Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z));
  }
  cutLoops(path, pos, along, halfWidth);
  cutLoops(path, neg, along, halfWidth);
  return pos.map((p, k) => ({ pos: p, neg: neg[k] }));
}

// Where `cutLoops` has gathered the inside edge onto one point its length is zero; a floor keeps the
// shader's divide finite there.
const MIN_PINCH = 1e-3;

/**
 * The band as triangles: two per path segment, each corner `{ k, o }` — the path point it hangs
 * off and its offset from it.
 *
 * Each segment is a quad between two rungs, and which diagonal splits it is chosen per quad. Where
 * a loop has been cut out of the inside edge (`cutLoops`), the edge turns a sharp corner, and the
 * quad on that corner can be concave: split across its reflex corner, its two triangles overlap,
 * which is a fold in all but name. The other diagonal splits it into two that do not.
 *
 * Exported for `tools/zfight.mjs`, which builds the band through every turn in the city and fails
 * on any two of these triangles overlapping — so it tests the triangles that actually draw.
 */
export function bandTriangles(path, halfWidth) {
  const offsets = bandOffsets(path, halfWidth);
  const at = (k, o) => ({ x: path[k].x + o.x, z: path[k].z + o.z });
  const area = (p, q, r) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  const tris = [];
  for (let k = 0; k < path.length - 1; k++) {
    // `side` is which edge a vertex is on, +1 or -1, for the chevrons' across-the-band coordinate.
    const A = { k, o: offsets[k].pos, side: 1 };
    const B = { k: k + 1, o: offsets[k + 1].pos, side: 1 };
    const C = { k: k + 1, o: offsets[k + 1].neg, side: -1 };
    const D = { k, o: offsets[k].neg, side: -1 };
    const [a, b, c, d] = [A, B, C, D].map((v) => at(v.k, v.o));
    // `pinch`: how long this quad is along the vertex's own edge, against its longer edge. Round a
    // bend the quad is a trapezoid, and distance interpolated flat over its two triangles kinks at
    // the diagonal, which broke the candy cane's stripes into teeth (Tyler, 2026-12-24: "looks funny
    // around a corner"). Weighted by this in the shader (vDistQ / vPinch) distance is constant along
    // every line from the inside edge to the outside one, so a stripe crosses the bend unbroken.
    const inner = Math.hypot(b.x - a.x, b.z - a.z);
    const outer = Math.hypot(c.x - d.x, c.z - d.z);
    const longest = Math.max(inner, outer, 1e-6);
    A.pinch = B.pinch = Math.max(inner / longest, MIN_PINCH);
    C.pinch = D.pinch = Math.max(outer / longest, MIN_PINCH);
    // Split along AC when both halves agree in sign — the quad is convex there — and along BD
    // otherwise.
    if (area(a, b, c) * area(a, c, d) >= 0) tris.push([A, B, C], [A, C, D]);
    else tris.push([A, B, D], [B, C, D]);
  }
  return tris;
}

/**
 * Half-width offset at each path point, along the mitre of its two adjacent segments, so the
 * band keeps a constant width around a bend instead of gapping on the outside of every join.
 */
function mitreOffsets(path, halfWidth) {
  const dirs = [];
  for (let k = 0; k < path.length - 1; k++) {
    const dx = path[k + 1].x - path[k].x;
    const dz = path[k + 1].z - path[k].z;
    const len = Math.hypot(dx, dz) || 1;
    dirs.push({ x: dx / len, z: dz / len });
  }
  if (!dirs.length) dirs.push({ x: 1, z: 0 });

  const offsets = [];
  for (let k = 0; k < path.length; k++) {
    const into = dirs[Math.min(Math.max(k - 1, 0), dirs.length - 1)];
    const outOf = dirs[Math.min(k, dirs.length - 1)];

    const nx = -outOf.z;                 // normal of the outgoing segment
    const nz = outOf.x;

    let tx = into.x + outOf.x;
    let tz = into.z + outOf.z;
    const tLen = Math.hypot(tx, tz);
    if (tLen < 1e-4) {                   // doubled back on itself; there is no meaningful mitre
      offsets.push({ x: nx * halfWidth, z: nz * halfWidth });
      continue;
    }
    tx /= tLen;
    tz /= tLen;

    const mx = -tz;
    const mz = tx;
    const denom = mx * nx + mz * nz;
    // A near-zero denominator is an almost-reversed join, where the true mitre runs to infinity.
    // Fall back to a butt join rather than firing a spike across the map.
    const scale = Math.abs(denom) > 0.25 ? halfWidth / denom : halfWidth;
    offsets.push({ x: mx * scale, z: mz * scale });
  }

  return offsets;
}

// The pulse rolls from the car toward the destination — the direction of travel — one crest every
// PULSE_PERIOD units, at PULSE_SPEED units per second. PULSE_SHARPNESS narrows the crest: 1 is a
// full sine wave (no dark trough between crests at this spacing), higher values pinch it into a
// soft travelling glow with real road between crests. PULSE_BOOST caps how much brighter the crest
// gets over the plain band — kept well under the chevrons' old 0.9 so the motion reads as ambient
// rather than as a marker in its own right.
const PULSE_PERIOD = 10;
const PULSE_SPEED = 3;
const PULSE_SHARPNESS = 4;
const PULSE_BOOST = 0.5;

// Chevrons: arrowheads flowing down the band toward the destination (`setChevrons`; Tyler,
// 2026-12-03: "It's hard to tell where the destination is as the path has no direction"). The pulse
// above says which way, but only to someone who watches it roll; a chevron says it in a still frame.
// On for Joystick mode's ride guide, which is the band the player has to read while steering;
// `?routedir=classic` leaves it plain. Shader-only: the band already carries its distance along, and
// one more attribute (`aSide`, -1 to 1 across it) is all an arrowhead needs. Each one is a stripe
// across the band swept back at its edges by CHEVRON_SWEEP, so it points along the route; one every
// CHEVRON_PERIOD units, CHEVRON_WIDTH of a period thick, moving at CHEVRON_SPEED.
const CHEVRON_PERIOD = 4.5;
const CHEVRON_SWEEP = 1.3;
const CHEVRON_WIDTH = 0.28;
const CHEVRON_SPEED = 4;
// A lift of the band's own paint rather than a stroke of white: at 0.85, mixed toward white with
// the pulse, they read as a bright second object laid over the band (Tyler, 2026-12-03: "too bright
// / contrasted"). 0.3 of alpha, a quarter of it toward white.
const CHEVRON_BOOST = 0.3;
const CHEVRON_WHITEN = 0.25;

// Candy cane: Santa's band (`setCandy`; Tyler, 2026-12-24: "lets make the path marker a striped
// candy cane"). Red and white stripes slanted across the band, CANDY_PERIOD units of road per red +
// white pair, the slant CANDY_SLANT units along per half-width across so they read as a cane's
// spiral and not as a ladder. They roll toward the destination at CANDY_SPEED, the same direction
// cue the pulse and the chevrons give, so both stand down while it is on (a white arrowhead across a
// white stripe is invisible, and across a red one it is a pink smudge; the pulse's crest bleached
// whole red stripes: Tyler, 2026-12-24, "the glint washed out some of the stripes"). CANDY_EDGE is the
// stripe edge's softness, in fractions of a period: enough to stop it crawling at play zoom (one
// world unit is ~7.7px), not so much it goes pink in between.
//
// The band's ordinary 0.38 alpha is a tint, and a candy cane is not a tint: at that weight the red
// over dark asphalt read as rust. It is also blended `normal` rather than added (see `setCandy`).
// CANDY_ALPHA multiplies the envelope (capped at 1), so the ends
// still fade, the sweep still rolls out and the grab still lifts it.
const CANDY_PERIOD = 3.2;
const CANDY_SLANT = 1.2;
const CANDY_SPEED = 2;
const CANDY_EDGE = 0.05;
const CANDY_ALPHA = 2.1;
const CANDY_RED = new THREE.Color(PALETTE.candyRed);
const CANDY_WHITE = new THREE.Color(PALETTE.candyWhite);
const glslVec3 = (c) => `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`;

// The painted line: the taxi's band as one brush line down the lane (`createRouteLine`'s `paint`; Tyler,
// 2026-12-26: "a painted line on the road? maybe about 3 to 4 widths of the road lines today? maybe give
// it a drawn wiggle?"). A centre dash is 0.18 wide (city/ground.js), so `LINE.width` is four of them, and
// `wiggle` is how far it wanders off the lane's middle, in world units.
//
// The wiggle is in the geometry and not the shader: a wide band's `aSide` is pulled off centre where its
// inside edge is cut on a right turn (`cutLoops`), and a thin line drawn down the middle of it jumped there.
// Three waves with no common period, so no stretch repeats, and measured from the *destination*, so the
// line stays put on the road while the car eats it from behind. LINE_STEP is a tenth of the longest wave.
/**
 * How a ride's path is drawn, one of `DROP_PATHS` in game/settings.js: `paper` is the torn strip (`PAPER`),
 * `rider` and `yellow` the painted line in the rider's colour or one yellow, `band` the lane-wide band. `?pathline=` holds one (`classic` is the band)
 * over the Settings row, which main.js hands on through `setPathLook`.
 */
const PATH_PARAM = new URLSearchParams(globalThis.window?.location?.search ?? '').get('pathline');
export const PATH_FORCED = { classic: 'band', band: 'band', yellow: 'yellow', rider: 'rider', paper: 'paper' }[PATH_PARAM] ?? null;
let look = PATH_FORCED ?? 'paper';
export const pathLook = () => look;
export const setPathLook = (id) => { look = PATH_FORCED ?? id; };
/** The look as `createRouteLine`'s `paint` and `setPaint` take it: `paper`, `line`, or false for the band. */
export const pathPaint = () => (look === 'band' ? false : look === 'paper' ? 'paper' : 'line');
export const LINE = { width: 0.18 * 4, wiggle: 0.55 };
const LINE_STEP = 0.7;
const LINE_ALPHA = 0.92;
// Clear of the bumper, which is 2 units ahead of the car's middle.
const LINE_GAP = 2.9;
// How much of a path's end `bendTo` looks for the disc in: the bend, and a junction before it.
const BEND_REACH = 24;
const wiggleAt = (s) => LINE.wiggle * (0.6 * Math.sin(s * 0.62) + 0.35 * Math.sin(s * 1.13 + 1.7) + 0.25 * Math.sin(s * 0.29 + 4));

// The torn paper: a thin strip of yellow newspaper that comes apart into scraps toward the drop-off (Tyler,
// 2026-12-29, picking "8. Falls apart" off the design canvas: "prototype this").
//
// All of it is in the shader, on a plain ribbon `half` wide either side. The path is cut into cells `pitch`
// long, counted from the *destination*, and each holds one scrap: so a scrap never leaves its place on the
// road. What changes as the taxi comes is how much of its cell it fills. Scraps grow, straighten and close up
// until they are the strip, which is `strip` of the way ahead; the rest falls apart. The way ahead is the
// distance left but never more than `reach`, about what a phone shows, so a long ride still falls apart on
// screen instead of beyond it. `half` holds the widest scrap at its steepest tilt, with its shadow.
export const PAPER = {
  half: 0.95, pitch: 2.2, strip: 0.2, reach: 56, wide: 0.45, narrow: 0.32, least: 0.34, tilt: 1.1, rim: 0.05, shadow: 0.38,
  // The frame's tone curve lifts a flat yellow to lemon (measured: #F5C130 drew as 255, 245, 28); at 0.64 of
  // itself it lands on the yellow the HUD's paper wears.
  tone: 0.64,
};
const PAPER_RIM = new THREE.Color(PALETTE.paperRouteRim);

/** `path` as a hand would draw it: resampled every LINE_STEP from its far end and pushed off its own line. */
export function wigglePath(path) {
  const out = [];
  let from = 0;         // arc length from the far end, at the start of this segment
  let next = 0;
  for (let k = path.length - 1; k > 0; k--) {
    const a = path[k];
    const b = path[k - 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-6) continue;
    for (; next < from + len; next += LINE_STEP) {
      const t = (next - from) / len;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, s: next });
    }
    from += len;
  }
  out.push({ ...path[0], s: from });
  const drawn = out.map((p, k) => {
    const a = out[Math.max(k - 1, 0)];
    const b = out[Math.min(k + 1, out.length - 1)];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    // Straight into the disc: the wave starts from nothing at the far end.
    const off = wiggleAt(p.s) * Math.min(1, p.s / 4);
    return { x: p.x - ((b.z - a.z) / len) * off, z: p.z + ((b.x - a.x) / len) * off };
  }).reverse().slice(-MAX_POINTS + 1);
  if (path.stopAlong !== undefined) drawn.stopAlong = path.stopAlong;
  return drawn;
}

/**
 * `path` carried off the lane and on to `to`, stopping `short` of it: the drop-off's disc is on the pavement
 * corner, and a crisp line that ended in the middle of the junction pointed at nothing.
 *
 * Cut where the end of it first crosses the rim, bend or no bend. At the Y and the V the lane itself runs past
 * the disc, and cutting only the bend left the line a whole straight short (9.8 units, on a tenth of trips).
 */
export function bendTo(path, to, short) {
  let back = 0;
  let k = path.length - 1;
  while (k > 0 && back < 7) { back += Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z); k--; }
  const end = path[path.length - 1];
  const seg = Math.hypot(path[k + 1].x - path[k].x, path[k + 1].z - path[k].z) || 1;
  const t = Math.min(1, Math.max(0, (back - 7) / seg));
  const a = { x: path[k].x + (path[k + 1].x - path[k].x) * t, z: path[k].z + (path[k + 1].z - path[k].z) * t };
  const out = path.slice(0, k + 1);
  for (let n = 0; n <= 12; n++) {
    const p = bezier(a, { x: (a.x + 2 * end.x) / 3, z: (a.z + 2 * end.z) / 3 }, to, n / 12);
    out.push(p);
  }
  // Only the last stretch: a lap can pass the same corner earlier on.
  let m = out.length - 1;
  for (let left = 0; m > 0 && left < BEND_REACH; m--) left += Math.hypot(out[m].x - out[m - 1].x, out[m].z - out[m - 1].z);
  for (; m < out.length - 1; m++) {
    const p = out[m];
    const dx = out[m + 1].x - p.x;
    const dz = out[m + 1].z - p.z;
    const fx = p.x - to.x;
    const fz = p.z - to.z;
    if (Math.hypot(fx, fz) <= short) return out.slice(0, m + 1);
    const qa = dx * dx + dz * dz;
    const qb = fx * dx + fz * dz;
    const root = qb * qb - qa * (fx * fx + fz * fz - short * short);
    if (qa < 1e-12 || root < 0) continue;
    const u = (-qb - Math.sqrt(root)) / qa;
    if (u < 0 || u > 1) continue;
    return [...out.slice(0, m + 1), { x: p.x + dx * u, z: p.z + dz * u }];
  }
  return out;
}

// A freshly routed band sweeps in from the car rather than appearing whole — the same reasoning
// as the pulse: a static object popping into existence reads as "the UI updated", not "the taxi is
// headed there now". A fixed *speed* rather than a fixed duration is what makes it read as one
// consistent motion regardless of the route: a fare next door and one across the map both sweep at
// the same pace, so the far one just keeps going a little longer rather than visibly rushing to
// catch up. No easing on top of it — the head fade already hides the first few units of the sweep,
// so the constant rate is all that's ever visible, and it stays that one rate the whole way out.
//
// Up to a point: ROLLOUT_MAX caps how long any sweep may take, and a route too long to finish
// inside it sweeps faster instead. At a pure 110 u/s a fare across the map took ~2s to arrive, and
// with the taxi off screen the tapped rider sat unanswered for most of that — the tap read as
// nothing happening. The cap only engages past ROLLOUT_SPEED * ROLLOUT_MAX (~40 units, two
// blocks), so nearby fares keep the steady pace. The speed is latched when the sweep starts, since
// `total` shrinks as the taxi drives and a live recompute would slow the edge mid-sweep.
const ROLLOUT_SPEED = 110;
const ROLLOUT_MAX = 0.35;

// --- The grab flourish ------------------------------------------------------
//
// A finger landing on the band has to be answered *on the band*, and answered before anything has
// moved — the player is being told "this is a handle" at the moment they have not yet pulled it.
// So the whole response is a lift of what is already there rather than a new object: the paint
// brightens, thickens slightly, and blooms under the finger.
//
// Three parts, and each is doing a different job:
//
// - `GRAB_LIFT` brightens the *whole* band. This is the part that says the object you grabbed is
//   the route, all of it, and not the stretch of tarmac you happen to be touching.
// - `GRAB_FOCUS` blooms on top of that at the finger. This is the part that says *where*, and it
//   is what makes the band feel pinned there rather than merely switched on.
// - `GRAB_WIDEN` thickens the paint. Brightness alone reads as a state change; a band that also
//   swells reads as something taking weight.
//
// The bloom is a Gaussian rather than a disc, `GRAB_GLOW` units either side. About 11 because it
// wants to be a couple of car lengths of road — wide enough to survive the band bending under it
// at a junction, narrow enough that it is plainly a point on the route and not the route itself.
const GRAB_LIFT = 0.30;
const GRAB_FOCUS = 0.50;
const GRAB_GLOW = 11;
const GRAB_WIDEN = 0.30;
// Both widths the band is ever drawn at, for the fold check in `tools/zfight.mjs`.
export const BAND_HALF_WIDTHS = [HALF_WIDTH, HALF_WIDTH * (1 + GRAB_WIDEN)];
// How far the bloom pushes toward white. Measured down from 0.45: at that value the core went
// fully white over an additive blend and the band lost its colour exactly where the player was
// looking — that colour is the fare's clock (see `setColor`), and washing it out at the point of
// contact is the one place it must not go. 0.30 is a hot version of whatever hue the band is
// wearing rather than a white; it was measured against the taxi yellow the band used to be, and
// it survived the move to the urgency scale because it is a lift rather than a colour of its own.
const GRAB_WHITEN = 0.30;

// Snaps on and settles off. A grab has to feel instant or it reads as lag on the one gesture whose
// whole promise is that the path answers your finger; letting go is not news in the same way, so
// the band eases back rather than dropping.
const GRAB_RISE = 0.06;
const GRAB_FALL = 0.18;

/**
 * `halfWidth` is the band's half-width in world units: lane width by default (the taxi's, the
 * racer's), and a thin line for the robo-taxis' (main.js, ROBO_LINE_HALF).
 */
let bandCount = 0;
export function createRouteLine(scene, { halfWidth = HALF_WIDTH, paint: painted = false } = {}) {
  let paint = painted;
  // Two triangles per segment of the path.
  const positions = new Float32Array(MAX_POINTS * 6 * 3);
  const dists = new Float32Array(MAX_POINTS * 6);
  const sides = new Float32Array(MAX_POINTS * 6);
  const pinches = new Float32Array(MAX_POINTS * 6);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aDist', new THREE.BufferAttribute(dists, 1));
  geometry.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
  geometry.setAttribute('aPinch', new THREE.BufferAttribute(pinches, 1));

  // The fade is per-fragment off a distance-along-the-path varying rather than per-vertex alpha:
  // vertex alpha would need the path re-tessellated at both fade boundaries every frame (and
  // `instanceColor`-style, a 4-component colour attribute takes a different code path anyway),
  // whereas one float per vertex interpolates the length of a 20-unit straight for free.
  const glsl = new THREE.ShaderMaterial({
    uniforms: {
      ...GRADE_UNIFORMS,
      uColor: { value: new THREE.Color(PALETTE.routeLine) },
      uOpacity: { value: ROUTE_OPACITY },
      uLength: { value: 1 },
      uHeadGap: { value: HEAD_GAP },
      uFadeHead: { value: FADE_HEAD },
      uFadeTail: { value: FADE_TAIL },
      uMultiply: { value: 0 },
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uGrab: { value: 0 },
      uGrabDist: { value: 0 },
      uStop: { value: 1e9 },
      uChevron: { value: 0 },
      uCandy: { value: 0 },
      uPaint: { value: 0 },
      uPaper: { value: 0 },
    },
    vertexShader: /* glsl */`
      attribute float aDist;
      attribute float aSide;
      attribute float aPinch;
      varying float vDistQ;
      varying float vPinch;
      varying float vSide;
      void main() {
        vDistQ = aDist * aPinch;
        vPinch = aPinch;
        vSide = aSide;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    // `colorspace_fragment` is not optional: a ShaderMaterial gets none of the built-in chunks,
    // and without it `uColor` renders linear — visibly darker than every MeshBasicMaterial marker
    // beside it, and out of step with the disc this band runs into, which is an ordinary
    // MeshBasicMaterial in the same hue. It runs *before* the premultiply, because premultiplied
    // colour is not in a colour space any more and converting it is wrong by however much alpha
    // isn't 1.
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uLength;
      uniform float uHeadGap;
      uniform float uFadeHead;
      uniform float uFadeTail;
      uniform float uMultiply;
      uniform float uTime;
      uniform float uReveal;
      uniform float uGrab;
      uniform float uGrabDist;
      uniform float uStop;
      uniform float uChevron;
      uniform float uCandy;
      uniform float uPaint;
      uniform float uPaper;
      varying float vDistQ;
      varying float vPinch;
      varying float vSide;
      #include <colorgrade_pars_fragment>
      const float PULSE_PERIOD = ${PULSE_PERIOD.toFixed(4)};
      const float PULSE_SPEED = ${PULSE_SPEED.toFixed(4)};
      const float PULSE_SHARPNESS = ${PULSE_SHARPNESS.toFixed(4)};
      const float PULSE_BOOST = ${PULSE_BOOST.toFixed(4)};
      const float CHEVRON_PERIOD = ${CHEVRON_PERIOD.toFixed(4)};
      const float CHEVRON_SWEEP = ${CHEVRON_SWEEP.toFixed(4)};
      const float CHEVRON_WIDTH = ${CHEVRON_WIDTH.toFixed(4)};
      const float CHEVRON_SPEED = ${CHEVRON_SPEED.toFixed(4)};
      const float CHEVRON_BOOST = ${CHEVRON_BOOST.toFixed(4)};
      const float CHEVRON_WHITEN = ${CHEVRON_WHITEN.toFixed(4)};
      const float CANDY_PERIOD = ${CANDY_PERIOD.toFixed(4)};
      const float CANDY_SLANT = ${CANDY_SLANT.toFixed(4)};
      const float CANDY_SPEED = ${CANDY_SPEED.toFixed(4)};
      const float CANDY_EDGE = ${CANDY_EDGE.toFixed(4)};
      const float CANDY_ALPHA = ${CANDY_ALPHA.toFixed(4)};
      const vec3 CANDY_RED = ${glslVec3(CANDY_RED)};
      const vec3 CANDY_WHITE = ${glslVec3(CANDY_WHITE)};
      const float GRAB_LIFT = ${GRAB_LIFT.toFixed(4)};
      const float GRAB_FOCUS = ${GRAB_FOCUS.toFixed(4)};
      const float GRAB_GLOW = ${GRAB_GLOW.toFixed(4)};
      const float GRAB_WHITEN = ${GRAB_WHITEN.toFixed(4)};
      const float ONWARD_DIM = ${ONWARD_DIM.toFixed(4)};
      const float ONWARD_EASE = ${ONWARD_EASE.toFixed(4)};
      const float TAU = 6.2831853;
      void main() {
        float vDist = vDistQ / vPinch;   // see pinch in bandTriangles
        float head = smoothstep(uHeadGap, uHeadGap + uFadeHead, vDist);
        float tail = smoothstep(0.0, uFadeTail, uLength - vDist);
        // The rollout sweep: a second, animated tail-style edge that grows from the car out to the
        // destination when a route is freshly picked, using the same fade width as the real tail so
        // the leading edge of the sweep looks exactly like the trailing edge it will settle into.
        // Once uReveal passes uLength this is 1 everywhere and has no effect on the steady state.
        float reveal = smoothstep(0.0, uFadeTail, uReveal - vDist);

        // The grab: a lift over the whole band plus a bloom under the finger. Inside the same
        // head/tail envelope as everything else, so a highlight can no more spill past the ends of
        // the route than the pulse can.
        float focus = exp(-pow((vDist - uGrabDist) / GRAB_GLOW, 2.0));
        float held = uGrab * (GRAB_LIFT + GRAB_FOCUS * focus);

        // Past the stop the band is a look-ahead rather than the trip — see ONWARD_LEN. uStop is
        // far off the end of the band on any route that does not carry on past one.
        float onward = mix(1.0, ONWARD_DIM, smoothstep(uStop - ONWARD_EASE, uStop + ONWARD_EASE, vDist));

        float envelope = uOpacity * (1.0 + held) * head * tail * reveal * onward;
        envelope *= mix(1.0, CANDY_ALPHA, uCandy);

        // Position relative to the *destination* end, not the car end. vDist is measured from the
        // car, so it (and uLength) both shrink every frame the taxi drives — using it directly
        // would make the pulse appear to roll faster or slower with the taxi's own speed. The
        // destination end of the path doesn't move, so anchoring the phase there decouples the
        // animation from the taxi entirely; only uTime drives it.
        float travel = vDist - uLength;

        // A raised cosine rather than a hard-edged band: a soft crest that rises and falls reads as
        // a pulse of motion, where a sharp line reads as a marker sitting still and blinking.
        float theta = TAU * fract((travel - uTime * PULSE_SPEED) / PULSE_PERIOD);
        float pulse = pow(max(0.0, 0.5 + 0.5 * cos(theta)), PULSE_SHARPNESS);
        // The pulse only brightens the band, never darkens it or exceeds full alpha, and fades out
        // with the same head/tail envelope as the band itself so none rolls past its ends.
        // Not under the candy cane: a crest is wider than a stripe and lifts toward white, so each one
        // bleached the red it was passing over. Its stripes already roll.
        float boost = pulse * envelope * PULSE_BOOST * (1.0 - uCandy);

        // Chevrons: edges swept back behind the middle, so each stripe points at the destination.
        float cp = fract((travel + abs(vSide) * CHEVRON_SWEEP - uTime * CHEVRON_SPEED) / CHEVRON_PERIOD);
        float chev = smoothstep(0.0, 0.06, cp) * (1.0 - smoothstep(CHEVRON_WIDTH, CHEVRON_WIDTH + 0.06, cp));
        float chevLift = uChevron * (1.0 - uCandy) * chev * envelope * CHEVRON_BOOST;

        // Candy cane: a soft-edged square wave across the slanted stripes, white in the first half.
        // Multiplied into uColor, which main.js holds at white for Santa, so the bloom pass, which
        // scales uColor by its intensity, dims the stripes along with everything else.
        float sp = fract((travel + vSide * CANDY_SLANT - uTime * CANDY_SPEED) / CANDY_PERIOD);
        float white = smoothstep(0.0, CANDY_EDGE, sp) * (1.0 - smoothstep(0.5, 0.5 + CANDY_EDGE, sp));
        vec3 paint = mix(uColor, uColor * mix(CANDY_RED, CANDY_WHITE, white), uCandy);

        // Clamped: the lift and the pulse crest can both be on the same fragment, and together they
        // run past 1. Premultiplying an alpha over 1 paints a colour brighter than the paint.
        float a = min(1.0, envelope + boost + chevLift);
        vec3 rgb = mix(paint, vec3(1.0), min(1.0, boost + chevLift * CHEVRON_WHITEN + uGrab * focus * GRAB_WHITEN));
        gl_FragColor = vec4(rgb, a);
        if (uPaint > 0.0) {
          // The painted line: crisp round ends, an edge that is not ruled and paint worn off in flecks,
          // all of it held to the road by measuring from the destination. The sweep is the brush.
          float end = min(vDist - uHeadGap, min(uLength, uReveal) - vDist) / uPaint;
          float rough = 0.09 * sin(travel * 5.1) + 0.07 * sin(travel * 9.7 + vSide * 2.0);
          float inEnd = clamp(end, 0.0, 1.0);
          float wide = sqrt(inEnd * (2.0 - inEnd));
          float edge = (0.88 + rough) * wide;
          float cover = step(0.0, end) * (1.0 - smoothstep(edge - 0.12, edge, abs(vSide)));
          vec2 cell = floor(vec2(travel * 4.0, vSide * uPaint * 4.0));
          float fleck = step(0.93, fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453));
          gl_FragColor = vec4(uColor, cover * (1.0 - 0.3 * fleck) * ${LINE_ALPHA.toFixed(3)} * onward);
          a = gl_FragColor.a;
        }
        if (uPaper > 0.0) {
          // The torn paper: see PAPER. t is the distance back from the destination, y across the road.
          float t = uLength - vDist;
          float y = vSide * uPaper;
          float cell = floor(t / ${PAPER.pitch.toFixed(3)});
          float mid = (cell + 0.5) * ${PAPER.pitch.toFixed(3)};
          vec3 r = fract(sin(cell * vec3(12.9898, 39.346, 73.156) + vec3(1.3, 4.1, 7.7)) * 43758.5453);
          float ahead = clamp((uLength - mid - uHeadGap) / max(min(uLength, ${PAPER.reach.toFixed(1)}) - uHeadGap, 0.1), 0.0, 1.0);
          float apart = clamp((ahead - ${PAPER.strip.toFixed(3)}) / ${(1 - PAPER.strip).toFixed(3)}, 0.0, 1.0);
          float torn = smoothstep(0.0, 0.07, apart);
          float halfLen = max(${PAPER.least.toFixed(3)}, ${(PAPER.pitch / 2 - 0.14).toFixed(3)} * pow(1.0 - apart, 1.15)) + 0.35 * (1.0 - torn);
          float halfWide = mix(${PAPER.wide.toFixed(3)}, ${PAPER.narrow.toFixed(3)}, apart) * (1.0 + (r.x - 0.5) * 0.25 * torn);
          float turn = (r.y - 0.5) * (0.12 + ${PAPER.tilt.toFixed(3)} * apart) * torn;
          float px = t - mid - (r.z - 0.5) * max(0.0, ${(PAPER.pitch / 2).toFixed(3)} - halfLen - 0.1);
          float py = y - (r.x - 0.5) * 0.35 * min(1.0, apart * 2.0);
          vec2 q = vec2(px * cos(turn) + py * sin(turn), py * cos(turn) - px * sin(turn));
          float ragLong = 0.03 * sin(t * 5.3 + sign(q.y) * 1.9) + 0.025 * sin(t * 12.7 + sign(q.y) * 4.0);
          float ragEnd = 0.05 * sin(y * 9.0 + r.z * 6.0) + 0.03 * sin(y * 23.0 + r.y * 6.0);
          float d = max(abs(q.x) - halfLen + ragEnd, abs(q.y) - halfWide + ragLong);
          d = max(d, max(uHeadGap - vDist, vDist - uReveal) + ragEnd);
          float aa = clamp(fwidth(y), 0.01, 0.12);
          float sheet = 1.0 - smoothstep(-aa * 0.5, aa * 0.5, d);
          float face = 1.0 - smoothstep(-aa * 0.5, aa * 0.5, d + ${PAPER.rim.toFixed(3)});
          float shade = (1.0 - smoothstep(-0.02, 0.16, d)) * ${PAPER.shadow.toFixed(3)} * (1.0 - sheet);
          a = (sheet + shade) * onward;
          gl_FragColor = vec4(mix(${glslVec3(PAPER_RIM)}, uColor, face) * ${PAPER.tone.toFixed(3)} * sheet / max(sheet + shade, 1e-3), a);
        }
        #include <colorspace_fragment>
        #include <colorgrade_fragment>
        gl_FragColor = uMultiply > 0.5
          ? vec4(mix(vec3(1.0), gl_FragColor.rgb, a), 1.0)
          : vec4(gl_FragColor.rgb * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
  });
  const material = GPU ? routeNodeMaterial(glsl.uniforms) : glsl;

  let blendName = ROUTE_BLEND_DEFAULT;

  /**
   * Paint the band. Called every frame the band is drawn, so the common path is a `Color.copy`
   * onto the uniform's own instance — never a swap, since three uploads the object it was handed
   * at compile time.
   */
  function setColor(value) {
    material.uniforms.uColor.value.set(value);
  }

  /** Switch how the band combines with the road. Unknown names fall back to `normal`. */
  function setBlend(name) {
    blendName = ROUTE_BLENDS[name] ? name : ROUTE_BLEND_DEFAULT;
    applyBlend();
    material.needsUpdate = true;
  }

  /**
   * Candy cane on or off. It is painted `normal` whatever the band's own mode is: added to a sunlit
   * road the red came out salmon. No `needsUpdate`: blending is draw state under both renderers, and
   * a rebuild would be a shader compile on the frame Santa gets in.
   */
  function setCandy(on) {
    const value = on ? 1 : 0;
    if (material.uniforms.uCandy.value === value) return;
    material.uniforms.uCandy.value = value;
    applyBlend();
  }

  /** `line`, `paper` or false for the band. Live: the geometry is rebuilt every frame either way. */
  function setPaint(kind) {
    if (paint === kind) return;
    paint = kind;
    applyBlend();
  }

  function applyBlend() {
    const candy = material.uniforms.uCandy.value > 0.5;
    const line = paint && !candy;
    material.uniforms.uPaint.value = line && paint !== 'paper' ? LINE.width / 2 : 0;
    material.uniforms.uPaper.value = line && paint === 'paper' ? PAPER.half : 0;
    const mode = candy || line ? ROUTE_BLENDS.normal : ROUTE_BLENDS[blendName];
    // Reset every factor first: three only reads blendSrc/blendDst under CustomBlending, but a
    // leftover pair would apply again the moment another custom mode is picked.
    material.blending = mode.blending;
    material.blendSrc = mode.blendSrc ?? THREE.SrcAlphaFactor;
    material.blendDst = mode.blendDst ?? THREE.OneMinusSrcAlphaFactor;
    material.uniforms.uMultiply.value = !candy && !line && blendName === 'multiply' ? 1 : 0;
  }
  setBlend(ROUTE_BLEND_DEFAULT);

  const mesh = new THREE.Mesh(geometry, material);
  // Named for the native port, which rewrites this geometry by name (docs/native.md): the taxi's
  // band first, then the rival's and the robo-taxis'.
  mesh.name = bandCount ? `route-band-${bandCount}` : 'route-line';
  bandCount += 1;
  mesh.renderOrder = 4;   // under the fare rings (7-9)
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);

  // The band glows a little — see game/bloom.js. It takes the escape hatch rather than the ordinary
  // `markEmissive`, and it is the reason that hatch exists: this is a hand-written `ShaderMaterial`
  // with neither a `color` nor an `emissive`, so nothing generic can say what it contributes as
  // light. A clone of it is the only material that reproduces what the band actually draws — the
  // reveal sweep, the head gap and the two end fades all live in that shader, and a plain stand-in
  // would bloom a hard-ended stripe where the band tapers away.
  //
  // `uColor` is the light, and `sync` is what carries the fare's hue across every frame: the band
  // is repainted as the clock runs down, exactly like the crystal it runs into.
  const bloomMaterial = glsl.clone();
  setEmissiveMaterial(mesh, bloomMaterial, 'path', (bloom, live, intensity) => {
    for (const name of Object.keys(live.uniforms)) {
      const from = live.uniforms[name].value;
      const to = bloom.uniforms[name];
      if (!to) continue;
      to.value = from?.isColor || from?.isVector2 ? to.value.copy(from) : from;
    }
    bloom.uniforms.uColor.value.multiplyScalar(intensity);
    // The blend mode is a live setting (`setBlend`), and a multiply band writes *darker* than the
    // road — which is not light by any reading. Held at the pass's own additive accumulate instead.
    bloom.blending = THREE.NormalBlending;
  });

  // Identity of the route currently sweeping in, so a route that is merely being redrawn this
  // frame (the common case — every frame, as the car advances) doesn't replay the rollout, while
  // a genuinely new one (the player tapped a fare, or a pickup redirected to the drop-off) does.
  // `pendingTarget` is a fresh object every time `routeTo()` runs and stable between those calls,
  // so identity is all this needs — no route contents to compare.
  let revealTarget = null;
  let revealElapsed = 0;
  let revealSpeed = 0; // 0 = not yet latched for this sweep

  // How hard the band is being held, and where. `grabWant` is the instruction (0 or 1) and `grab`
  // is what is drawn — eased, so nothing about the flourish steps.
  let grabWant = 0;
  let grab = 0;
  let grabAt = 0;

  /**
   * Take hold of the band, or let go of it.
   *
   * @param held true while a finger is down on it
   * @param at   arc length from the head of the path, from `nearestOnPath`. Left where it was when
   *             omitted, so releasing fades the bloom out where it stood rather than sliding it to
   *             the head of the band on the way.
   */
  function setGrab(held, at = null) {
    grabWant = held ? 1 : 0;
    if (at !== null) grabAt = at;
  }

  /**
   * Run the rollout sweep again over the route that is already up.
   *
   * The sweep is normally keyed on `pendingTarget`'s identity, which is exactly right for every
   * re-plan the game does on its own: the drawbridge coming down and a drag's per-frame re-stitch
   * both pass the *same* target object precisely so the band doesn't restart its draw on every
   * frame of a gesture. The double-tap reset (game/pathdrag.js) passes the same object too, and it
   * is the one re-plan that wants the animation anyway — the destination is unchanged, but the way
   * there has just been thrown away and re-laid, and a band that silently snaps into a different
   * shape under a finger reads as a glitch rather than as an answer.
   *
   * Deliberately not spelled as "pass a new target to force it": target identity is what tells
   * `main.js` the taxi is being aimed somewhere else, and it is read by the burger run and the
   * courier too. This is a statement about the *drawing*, so it lives here.
   */
  function replaySweep() {
    revealElapsed = 0;
    revealSpeed = 0;
  }

  /**
   * `path`, when given, is drawn as it stands instead of being walked out of `car`'s live lane and
   * `route` — the steered ride's fixed suggestion (`steerGuide` in main.js). `car` then only
   * carries the `pendingTarget` the sweep keys off.
   */
  function update(car, route, dt = 0, fixedPath = null, to = null) {
    material.uniforms.uTime.value += dt;

    // Exponential-ish approach on a per-frame fraction rather than a tween with a start time: the
    // grab has no fixed duration — it lasts as long as the finger does.
    const rate = grabWant > grab ? GRAB_RISE : GRAB_FALL;
    grab += (grabWant - grab) * Math.min(1, dt / rate);
    material.uniforms.uGrab.value = grab;
    material.uniforms.uGrabDist.value = grabAt;

    if (car.pendingTarget !== revealTarget) {
      revealTarget = car.pendingTarget;
      revealElapsed = 0;
      revealSpeed = 0;
    }
    // Always folded in, including the frame a new target starts on — a shot mode frame is a
    // single call with dt=999 standing in for "let it settle", and that dt has to count even
    // though this is also the frame the target just changed on, or the sweep never advances.
    revealElapsed += dt;

    let path = fixedPath ?? routePath(car, route);
    if (path.length < 2) { mesh.visible = false; return; }
    const paper = material.uniforms.uPaper.value > 0;
    const line = paper || material.uniforms.uPaint.value > 0;
    if (line) {
      if (to) path = bendTo(path, to, to.r ?? 0);
      path = densifyOverWater(paper ? path : wigglePath(path));
      if (path.length < 2) { mesh.visible = false; return; }
    }

    // Arc length at each point, so the shader can fade against real distance rather than against
    // vertex index — an eight-step arc and a 20-unit straight are one vertex step apart either way.
    const s = [0];
    for (let k = 1; k < path.length; k++) {
      s.push(s[k - 1] + Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z));
    }
    const total = s[s.length - 1];
    if (total < 0.01) { mesh.visible = false; return; }
    material.uniforms.uStop.value = path.stopAlong ?? 1e9;

    // A one-block hop (PITCH is 20) is barely longer than the gap and the two fades put together.
    // Scale all three down in proportion rather than letting them overlap into a band that never
    // reaches full opacity anywhere — or, worse, one the head gap swallows whole.
    const squeeze = Math.min(1, (total * 0.9) / (HEAD_GAP + FADE_HEAD + FADE_TAIL));
    material.uniforms.uLength.value = total;
    material.uniforms.uHeadGap.value = line ? LINE_GAP : HEAD_GAP * squeeze;
    material.uniforms.uFadeHead.value = FADE_HEAD * squeeze;
    material.uniforms.uFadeTail.value = FADE_TAIL * squeeze;

    // Sweeps out past the far end (by the tail's own fade width) rather than stopping exactly at
    // `total`, so the reveal edge fully clears the destination and leaves no soft seam sitting
    // partway down the band once the animation settles.
    const cap = total + FADE_TAIL * squeeze;
    if (revealSpeed === 0) revealSpeed = Math.max(ROLLOUT_SPEED, cap / ROLLOUT_MAX);
    material.uniforms.uReveal.value = Math.min(cap, revealSpeed * revealElapsed);

    // Offset each point along its mitre rather than offsetting each segment independently.
    // Independent segments leave a wedge of empty road on the outside of every join — invisible
    // at 90° corners because the corner was the notch, but obvious across a ten-step arc.
    // Thickens under a grab. Rebuilt every frame anyway, so this costs nothing beyond the multiply
    // — and the mitre keeps the swell even around a bend, which a fixed offset would not.
    const tris = bandTriangles(path, (paper ? PAPER.half : line ? LINE.width / 2 : halfWidth) * (1 + GRAB_WIDEN * grab));

    let v = 0;
    let n = 0;
    // **The band rides the bridge decks.** `Y` is a height above the *road*, and three of the
    // city's spans arch 1.1 units above it — a band laid flat cut straight through the hump and
    // came out the other side, which is the one place in the city where the paint stops being on
    // the tarmac it is describing.
    //
    // Sampled at the offset vertex rather than at the centreline, so both edges of the band sit on
    // the deck: the two are up to a metre apart across, and a deck that pitched in x would tilt
    // the band if only the middle were measured. `deckHeightAt` is zero everywhere but a span, so
    // this costs a rectangle test per vertex on a route that never goes near the river.
    const push = (p, o, dist) => {
      const x = p.x + o.x;
      const z = p.z + o.z;
      positions[v++] = x;
      positions[v++] = Y + (line ? deckFacetAt(x, z) : deckHeightAt(x, z).y);
      positions[v++] = z;
      dists[n++] = dist;
    };

    for (const tri of tris) {
      for (const { k, o, side, pinch } of tri) { sides[n] = side; pinches[n] = pinch; push(path[k], o, s[k]); }
    }

    geometry.setDrawRange(0, n);
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aDist.needsUpdate = true;
    geometry.attributes.aSide.needsUpdate = true;
    geometry.attributes.aPinch.needsUpdate = true;
    geometry.computeBoundingSphere();
    mesh.visible = n > 0;
  }

  return {
    mesh,
    update,
    setBlend,
    setColor,
    /** What the band is painted right now, for tools with no GL context to read it back from. */
    color: () => material.uniforms.uColor.value,
    setGrab,
    replaySweep,
    blend: () => blendName,
    hide: () => { mesh.visible = false; },
    /** Arrowheads flowing toward the destination, on or off (`CHEVRON_*`). */
    setChevrons: (on) => { material.uniforms.uChevron.value = on ? 1 : 0; },
    setPaint,
    /** Red and white candy cane stripes for Santa's trip (`CANDY_*`); paint the band white with it. */
    setCandy,
    /** How strongly the band is laid down — the street racer's ghost route wears a fainter one. */
    setOpacity: (v) => { material.uniforms.uOpacity.value = v; },
  };
}

/**
 * The band's material under WebGPURenderer: the fragment shader above as nodes, reading the same
 * `uniforms` bag (util/gpunodes.js), so `setColor`, `update` and the rest write to both alike.
 *
 * What three does here that the GLSL did by hand: the colour-space encode, the grade (the base
 * class's output, game/gpufog.js) and the premultiply. Not carried over: the `multiply` blend's
 * own output (`uMultiply`), which no shipped setting selects.
 */
function routeNodeMaterial(uniforms) {
  const material = new MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, premultipliedAlpha: true, side: THREE.DoubleSide, fog: false,
  });
  material.uniforms = uniforms;
  const u = liveUniforms(uniforms, (name) => name.startsWith('u'));
  const pinch = attribute('aPinch', 'float');
  const dist = varying(attribute('aDist', 'float').mul(pinch)).div(varying(pinch)).toVar();
  const side = varying(attribute('aSide', 'float'));

  const head = smoothstep(u.uHeadGap, u.uHeadGap.add(u.uFadeHead), dist);
  const tail = smoothstep(0.0, u.uFadeTail, u.uLength.sub(dist));
  const reveal = smoothstep(0.0, u.uFadeTail, u.uReveal.sub(dist));
  const off = dist.sub(u.uGrabDist).div(GRAB_GLOW);
  const focus = exp(off.mul(off).negate()).toVar();
  const held = u.uGrab.mul(focus.mul(GRAB_FOCUS).add(GRAB_LIFT));
  const onward = mix(1.0, ONWARD_DIM, smoothstep(u.uStop.sub(ONWARD_EASE), u.uStop.add(ONWARD_EASE), dist));
  const envelope = u.uOpacity.mul(held.add(1)).mul(head).mul(tail).mul(reveal).mul(onward)
    .mul(mix(1.0, CANDY_ALPHA, u.uCandy)).toVar();
  const theta = fract(dist.sub(u.uLength).sub(u.uTime.mul(PULSE_SPEED)).div(PULSE_PERIOD)).mul(2 * Math.PI);
  const pulseBoost = pow(max(0.0, cos(theta).mul(0.5).add(0.5)), PULSE_SHARPNESS).mul(envelope).mul(PULSE_BOOST).mul(float(1).sub(u.uCandy));
  const cp = fract(dist.sub(u.uLength).add(abs(side).mul(CHEVRON_SWEEP)).sub(u.uTime.mul(CHEVRON_SPEED)).div(CHEVRON_PERIOD));
  const chev = smoothstep(0.0, 0.06, cp).mul(float(1).sub(smoothstep(CHEVRON_WIDTH, CHEVRON_WIDTH + 0.06, cp)));
  const boost = pulseBoost.toVar();
  const chevLift = u.uChevron.mul(float(1).sub(u.uCandy)).mul(chev).mul(envelope).mul(CHEVRON_BOOST).toVar();
  const sp = fract(dist.sub(u.uLength).add(side.mul(CANDY_SLANT)).sub(u.uTime.mul(CANDY_SPEED)).div(CANDY_PERIOD));
  const white = smoothstep(0.0, CANDY_EDGE, sp).mul(float(1).sub(smoothstep(0.5, 0.5 + CANDY_EDGE, sp)));
  const candy = mix(vec3(CANDY_RED.r, CANDY_RED.g, CANDY_RED.b), vec3(CANDY_WHITE.r, CANDY_WHITE.g, CANDY_WHITE.b), white);
  const paint = mix(u.uColor, u.uColor.mul(candy), u.uCandy);

  const plainColor = mix(paint, vec3(1), min(1.0, boost.add(chevLift.mul(CHEVRON_WHITEN)).add(u.uGrab.mul(focus).mul(GRAB_WHITEN))));
  const plainAlpha = min(float(1), envelope.add(boost).add(chevLift));

  // The painted line (`uPaint` in the GLSL above).
  const lay = max(u.uPaint, 1e-3);
  const travel = dist.sub(u.uLength);
  const end = min(dist.sub(u.uHeadGap), min(u.uLength, u.uReveal).sub(dist)).div(lay).toVar();
  const rough = sin(travel.mul(5.1)).mul(0.09).add(sin(travel.mul(9.7).add(side.mul(2))).mul(0.07));
  const inEnd = min(max(end, 0), 1);
  const edge = rough.add(0.88).mul(sqrt(inEnd.mul(float(2).sub(inEnd))));
  const cover = step(0.0, end).mul(float(1).sub(smoothstep(edge.sub(0.12), edge, abs(side))));
  const fleck = step(0.93, fract(sin(floor(travel.mul(4)).mul(12.9898).add(floor(side.mul(lay).mul(4)).mul(78.233))).mul(43758.5453)));
  const isLine = step(1e-4, u.uPaint);

  // The torn paper (`uPaper` in the GLSL above).
  const t = u.uLength.sub(dist).toVar();
  const y = side.mul(u.uPaper).toVar();
  const cell = floor(t.div(PAPER.pitch)).toVar();
  const mid = cell.add(0.5).mul(PAPER.pitch).toVar();
  const r = fract(sin(vec3(12.9898, 39.346, 73.156).mul(cell).add(vec3(1.3, 4.1, 7.7))).mul(43758.5453)).toVar();
  const ahead = clamp(u.uLength.sub(mid).sub(u.uHeadGap).div(max(min(u.uLength, PAPER.reach).sub(u.uHeadGap), 0.1)), 0, 1);
  const apart = clamp(ahead.sub(PAPER.strip).div(1 - PAPER.strip), 0, 1).toVar();
  const torn = smoothstep(0.0, 0.07, apart).toVar();
  const halfLen = max(PAPER.least, pow(float(1).sub(apart), 1.15).mul(PAPER.pitch / 2 - 0.14)).add(float(1).sub(torn).mul(0.35)).toVar();
  const halfWide = mix(PAPER.wide, PAPER.narrow, apart).mul(r.x.sub(0.5).mul(0.25).mul(torn).add(1));
  const turn = r.y.sub(0.5).mul(apart.mul(PAPER.tilt).add(0.12)).mul(torn).toVar();
  const px = t.sub(mid).sub(r.z.sub(0.5).mul(max(0, float(PAPER.pitch / 2 - 0.1).sub(halfLen)))).toVar();
  const py = y.sub(r.x.sub(0.5).mul(0.35).mul(min(1, apart.mul(2)))).toVar();
  const qx = px.mul(cos(turn)).add(py.mul(sin(turn)));
  const qy = py.mul(cos(turn)).sub(px.mul(sin(turn))).toVar();
  const ragLong = sin(t.mul(5.3).add(sign(qy).mul(1.9))).mul(0.03).add(sin(t.mul(12.7).add(sign(qy).mul(4))).mul(0.025));
  const ragEnd = sin(y.mul(9).add(r.z.mul(6))).mul(0.05).add(sin(y.mul(23).add(r.y.mul(6))).mul(0.03)).toVar();
  const inScrap = max(abs(qx).sub(halfLen).add(ragEnd), abs(qy).sub(halfWide).add(ragLong));
  const d = max(inScrap, max(u.uHeadGap.sub(dist), dist.sub(u.uReveal)).add(ragEnd)).toVar();
  const aa = clamp(fwidth(y), 0.01, 0.12).mul(0.5).toVar();
  const sheet = float(1).sub(smoothstep(aa.negate(), aa, d)).toVar();
  const face = float(1).sub(smoothstep(aa.negate(), aa, d.add(PAPER.rim)));
  const shade = float(1).sub(smoothstep(-0.02, 0.16, d)).mul(PAPER.shadow).mul(float(1).sub(sheet)).toVar();
  const paperColor = mix(vec3(PAPER_RIM.r, PAPER_RIM.g, PAPER_RIM.b), u.uColor, face).mul(PAPER.tone).mul(sheet).div(max(sheet.add(shade), 1e-3));
  const isPaper = step(1e-4, u.uPaper);

  material.colorNode = mix(mix(plainColor, u.uColor, isLine), paperColor, isPaper);
  material.opacityNode = mix(mix(plainAlpha, cover.mul(float(1).sub(fleck.mul(0.3))).mul(LINE_ALPHA).mul(onward), isLine),
    sheet.add(shade).mul(onward), isPaper);
  return material;
}
