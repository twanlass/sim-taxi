// The city's coordinate system. Everything else — road meshes, block footprints, traffic
// routing — derives from these numbers, so the layout stays consistent by construction rather
// than by matching magic constants in three different files.

// About five blocks a side: the whole city fits on screen at once, which is what lets the game
// use a fixed camera and unambiguous tap-to-select.
//
// **The two axes are counted separately, and they are not the same number.** `GRID_I` is the
// highest *i* line index — the roads running along Z, the columns — and `GRID_J` the highest *j*,
// the roads running along X. They came apart when the city grew a row for the river to run down
// (`city/river.js`), and the pair is deliberately named after the index rather than after the axis
// because every other name in this file already means "runs along X": `arterialX` is a set of `j`
// values and `halfRoadX(j)` is a road's extent in z. A `GRID_X` would have read as the opposite of
// what it is. `i` runs `0..GRID_I` and `j` runs `0..GRID_J`; blocks are `bi < GRID_I`, `bj < GRID_J`.
// The city is 5 × 6 blocks, 25 of them land, on an island that feathers into the sky on every side.
// `?city=big` is the 6 × 7 city (36 land blocks) with a 2 × 2 central park and a curving road
// through it (`city/centralpark.js`), and everything that grew round it: the harbor, the north
// park, the shores, the west edge's high rises and the horizon filler. That was the default from
// #483 until Tyler took it back (2026-10-16: "The bigger map is bugging me. Can we go back to the
// smaller 5x5 that had feathered out edges"). Read at module load because every count below is a
// constant the rest of the city is built from; headless tools have no `location` and take
// `CITY=big` from the environment. Without `?city=` on the URL, the ⚙️ Settings page's "Big city"
// switch decides (Tyler, 2026-12-05: "Add as a setting in settings"), stored as `bigCity` in
// game/settings.js's payload and read straight from `localStorage` here, because this module loads
// before anything that could hand it the settings object. `?city=small` (any value but `big`) beats
// a stored switch the other way.
const storedBigCity = () => {
  try { return JSON.parse(localStorage.getItem('simTaxi.settings') ?? 'null')?.bigCity === true; } catch { return false; }
};
export const BIG_CITY = typeof location !== 'undefined'
  ? (new URLSearchParams(location.search).has('city')
    ? new URLSearchParams(location.search).get('city') === 'big'
    : storedBigCity())
  : globalThis.process?.env?.CITY === 'big';
export const GRID_I = BIG_CITY ? 6 : 5;  // block columns
// The L train runs north-south, down the north-south arterial (Tyler, 2026-10-13: across the river
// rather than beside it). `?lroute=classic` keeps the old east-west line. Here rather than in
// game/ltrain.js because the river has to know: the drawbridge cannot lift under the deck, so it
// moves off the train's line (`planRiver`).
export const LTRAIN_NS = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('lroute') !== 'classic'
  : globalThis.process?.env?.LROUTE !== 'classic';
// And it does not run on to the south shore: south of the east-west arterial it is gone, and the
// line turns west there instead, out along the arterial's median and through the west edge's high
// rises (Tyler, 2026-10-14: "make a right turn and head out of town through the west side high
// rises. Doesn't make sense fading off into the ocean"). `?ltrainwest=classic` keeps the straight
// north-south line. Only means anything on a north-south line.
// Only on `?city=big`: the turn was made for the west edge's high rises to take it, and the 5 × 5
// island has none, so there the line runs straight on south into the feathered edge.
export const LTRAIN_WEST = BIG_CITY && LTRAIN_NS && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('ltrainwest') !== 'classic'
  : globalThis.process?.env?.LTRAINWEST !== 'classic');
// A row more than columns, because **one of the rows is the river** (`city/river.js`). The city is
// a block row taller than it is wide so that the water costs it neither a street nor a buildable
// block: 36 of the 42 blocks are land, a 6×6 city's worth (25 of 30, a 5×5's, on the default island).
export const GRID_J = BIG_CITY ? 7 : 6;  // block rows, one of them water
// How wide an ordinary street is (Tyler, 2026-10-17: "making the streets a little bit wider ... I
// want to see if it helps gameplay feel less cramped"). `touch` takes a street from 8 to 9;
// `?streets=classic` keeps the 8-unit one. A 10-unit `half` was tried beside it and Tyler called it
// too wide (2026-10-17: "Let's ship the default 9 units ... 10 is too wide"). The lanes widen with the road (`LANE` is a quarter of it), so the extra room lands on
// both sides of every car rather than as a stripe down the middle: the weave, the overtake and the
// turn radii all grow with it. Read at module load for the same reason as `BIG_CITY`; headless
// tools take `STREETS=`.
const STREETS = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('streets')
  : globalThis.process?.env?.STREETS) || 'touch';
export const STREET_WIDTHS = { classic: 8, touch: 9 };
/** Which of those this load is on — an unknown value falls back to the default. */
export const STREETS_KEY = STREET_WIDTHS[STREETS] ? STREETS : 'touch';
export const ROAD_W = STREET_WIDTHS[STREETS_KEY];  // full road width (two lanes)
// **The block holds its size and the pitch grows instead**, so the map is 5 units wider a
// side rather than every lot giving up what its roads gained. Taking it out of the blocks was tried
// first and broke 28 probe checks, nearly all for one reason: the lane between two junctions is
// `BLOCK` long, and a dozen along-the-lane chains were sized against 12 of it — the roadworks
// launch (BARRIER_S + HOP_LEN + STOP_SETBACK = 11.0 left no lane on 10-unit streets it could land
// on), the L train's spans, the follow-gap staging — along with the pond, the helipad's height and
// the bank's sightline band, all sized off the block. Holding the block keeps every one of those.
// **The scale pass** (Tyler, 2026-11-30: "between buildings, humans, and cars our scales are all
// over the place ... the car bigger than a facade"). Measured rather than eyeballed: the vehicles
// are oversized on purpose and everything from the lanes to the tap targets is built round them, so
// they stay. What moved is the two things sized for a much smaller car — the shops (a 2.4 ground
// storey, a 1.95 door, half the city 3.1–4 tall, fronts narrower than the taxi is long) and the
// people (3.3 tall: taller than the taxi and 1.7 doors high). `?scale2=classic` keeps the old sizes.
// (Not `?scale`, which is the render scale.)
const SCALE2 = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('scale2')
  : globalThis.process?.env?.SCALE2;
export const SCALE2_CLASSIC = SCALE2 === 'classic';

export const BLOCK = 12;             // buildable footprint between two ordinary streets
// The pavement round every block is wider than it was (Tyler, 2026-11-29: "a little more sidewalk
// size ... to allow things like this cop that's kind of in the road near the donuts, or to place
// like a hot dog stand on the sidewalks"). A building used to stand `INSET` = 0.85 off its kerb,
// which is narrower than a car is wide, so anything parked on the pavement had its flank in the
// lane. `SIDEWALK_EXTRA` is added to that on each street side, **outside** the 12-unit block, so
// the lots and every tower on them keep their size and the pitch grows instead — the same call
// #559 made for the streets and for the same reasons. The kerb-to-kerb platform (`blockBounds`) is
// therefore `BLOCK + 2 * SIDEWALK_EXTRA` across; the lots are carved from it inset by the extra
// (`lotBounds` in city/layout.js).
//
// Why the pavement and not the street: `LANE` is a quarter of `ROAD_W`, so the kerb side of a
// lane only gains a quarter of whatever the street does — a 9 → 9.5 street moves the lane's flank
// 0.125 off the kerb, which is no room for anything. `?sidewalks=classic` keeps the 0.85 walk.
//
// 0.75 from #864, and 1.15 now that the block people are out on it (Tyler, 2026-12-28: "With people
// now the sidewalks look pretty narrow. Could we increase their width a tiny bit?"): 2.0 from kerb
// to wall. `?sidewalks=0.75`, or any number, tries another width.
const SIDEWALKS = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('sidewalks')
  : globalThis.process?.env?.SIDEWALKS;
export const SIDEWALK_EXTRA = SIDEWALKS === 'classic' ? 0 : Number(SIDEWALKS) || 1.15;
/**
 * The walk round a park, kerb rim to grass. The parks had none of the wider pavement (it went to the
 * lawn), so once there were people out (#1030) their walk was the narrowest in the city: 1.0, one
 * body wide. It is 1.6 on the default width, and the old 1.0 at 0.75 extra and under.
 */
export const PARK_WALK = 1.0 + Math.max(0, SIDEWALK_EXTRA - 0.75) * 1.5;
export const PITCH = BLOCK + ROAD_W + 2 * SIDEWALK_EXTRA; // road centreline to centreline: 23.3
export const LANE = ROAD_W / 4;      // lane centre offset from the road centreline (2 at classic)
export const HALF_ROAD = ROAD_W / 2;
export const SPAN_X = GRID_I * PITCH;
// The river row is wider than a block row (Tyler, 2026-10-18: "Can we widen the river by 25%?"):
// 25% of the 12-unit channel, so 15 between the kerbs. Like the streets in #559 it **grows the map**
// rather than coming out of the lots either side, and for the same reason — the lane between two
// junctions stays at least `BLOCK` long, which the roadworks launch, the L train's spans and the
// bank's sightline band are all sized against. Only the lanes that cross the river get longer.
// `?river=classic` keeps the 12-unit channel; `?city=big` keeps it too (left as it was).
const RIVER = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('river')
  : globalThis.process?.env?.RIVER;
// The sandbar river (Tyler, 2026-12-28: "try to apply the river with island sandbar to our existing
// city"; city/sandbar.js). Between each bank road's kerb and the bridges' abutments there is a strip of
// land, `BANK_LAND` deep: the riverwalk on the north bank, a park on the south. The water swells out into
// it between the bridges, which is what gives the channel its curves and the sandbar its room, and
// narrows back to the old 15-unit channel under every deck — so a bridge, its arch, its leaf and every
// jump off one are the size they were, and only the road up to it is longer. The map grows by it.
// `?sandbar=classic` is the straight channel from kerb to kerb.
export const SANDBAR = !BIG_CITY && RIVER !== 'classic' && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('sandbar')
  : globalThis.process?.env?.SANDBAR) !== 'classic';
export const BANK_LAND = SANDBAR ? 7 : 0;
/**
 * How round a bank's corner is where the bank road meets the road to a bridge (Tyler, 2026-12-28: "can we
 * round the side walks here a bit?"). An ordinary kerb's 0.6 is held down by the building behind it, and
 * there is none here: five times that, his pick after seeing 4. It has to end short of `BANK_LAND`, where the bridge's own footway takes over.
 */
export const BANK_CORNER = SANDBAR ? 3 : 0;
export const RIVER_EXTRA = BIG_CITY || RIVER === 'classic' ? 0 : BLOCK * 0.25 + 2 * BANK_LAND;
export const SPAN_Z = GRID_J * PITCH + RIVER_EXTRA;
export const HALF_SPAN_X = SPAN_X / 2;
export const HALF_SPAN_Z = SPAN_Z / 2;
/**
 * The larger of the two, for the handful of callers that want "the whole map" rather than an axis
 * of it — the shadow camera's extent and the sun's orbit radius. Anything that clamps a *position*
 * wants the per-axis pair instead, or it lets the camera pan off the short side.
 */
export const MAX_SPAN = Math.max(SPAN_X, SPAN_Z);

/**
 * World coordinate of a road centreline. Two functions rather than one, because the city is
 * centred on the origin on both axes and the two axes no longer have the same half-span — so `x`
 * and `z` genuinely are different arithmetic now, and one `lineCoord` would silently answer for
 * the wrong one. `lineX` takes an `i`, `lineZ` takes a `j`.
 */
export const lineX = (i) => i * PITCH - HALF_SPAN_X;
export const lineZ = (j) => j * PITCH - HALF_SPAN_Z + riverShift(j);

// Every line south of the river sits `RIVER_EXTRA` further south than a uniform grid would put
// it, so the z lines are **not** evenly spaced and `(z + HALF_SPAN_Z) / PITCH` does not invert
// `lineZ`. `gridZ` undoes the shift (it maps a world z back onto the evenly spaced grid), and
// anything that rounds or floors a z into an index goes through it. A city with no river yet (a
// headless tool that never built a layout) is a uniform grid centred in the span.
let riverRowIndex = null;
const riverShift = (j) => (riverRowIndex === null ? RIVER_EXTRA / 2 : j > riverRowIndex ? RIVER_EXTRA : 0);
/** The river's centreline in z, or null — where `gridZ` switches from one side's shift to the other. */
export const riverMidZ = () => (riverRowIndex === null ? null
  : (riverRowIndex + 0.5) * PITCH - HALF_SPAN_Z + RIVER_EXTRA / 2);
export const gridZ = (z) => {
  const mid = riverMidZ();
  if (mid === null) return z - RIVER_EXTRA / 2;
  return z > mid ? z - RIVER_EXTRA : z;
};
/** The z line index nearest a world z, unclamped — the inverse of `lineZ`. */
export const lineIndexZ = (z) => Math.round((gridZ(z) + HALF_SPAN_Z) / PITCH);
/** The block row a world z falls in, unclamped (a point exactly on a line goes to the row south). */
export const rowIndexZ = (z) => Math.floor((gridZ(z) + HALF_SPAN_Z) / PITCH);

// --- Divided arterials ------------------------------------------------------
//
// An arterial is a **third wider** than an ordinary 8-unit street (8/3 wider on any width, see
// `ARTERIAL_EXTRA`), and every bit of the extra width goes
// into the middle. That is the whole trick: the two carriageways stay exactly where they would be
// on an 8-unit street relative to their own kerb, and what opens up between them is a 2.67-unit
// centre strip with nothing driving on it — a median, planted mid-block (`medianRuns` below).
//
// Measuring from the kerb rather than from the centreline is what makes this cheap. Every tuned
// number in the sim that involves the edge of the road — the pull-over that rides a car up onto
// the kerb at 1.15 off its lane centre, the 2 units of weave room, the façade line a panicking
// car must not reach — is a distance from the lane centre *outward*, and all of them survive
// untouched. The numbers that had to move are the ones measured across the middle: the overtake
// (`PASS_LATERAL` in sim/traffic.js) and the police dodge, both of which now scale with the road
// they are on rather than with a global `LANE`.
//
// It also gives the map a hierarchy you can read at a glance from a fixed camera, which is what
// the arterials were always for and which a 64% green share alone could never show.
// The strip is a fixed 8/3 rather than a third of whatever `ROAD_W` is, so wider streets
// (`?streets=`) widen the arterial's two carriageways and leave its median alone: the planted bed
// is `MEDIAN_W` either way, and a gap that grew with the road would only take more off the blocks.
export const ARTERIAL_EXTRA = 8 / 3;
export const ARTERIAL_ROAD_W = ROAD_W + ARTERIAL_EXTRA;     // 10.667 at classic
export const HALF_ARTERIAL = ARTERIAL_ROAD_W / 2;           // 5.333 at classic
/** Lane centre to its own kerb. Held constant across both road widths — see above. */
export const LANE_TO_KERB = HALF_ROAD - LANE;               // 2

// Which lines are arterials, registered the same way the closed segments and the park blocks are
// (and for the same reason): the decision belongs to `city/layout.js`, but the systems that have
// to *respect* it — the block footprints, the road network's junction radii, the ground mesh —
// have no business importing the layout to ask. Empty until a layout has been built, so a
// headless tool that never called `createLayout` measures a city of uniform 8-unit streets.
const arterialX = new Set();   // j values: roads running along X
const arterialZ = new Set();   // i values: roads running along Z

export function setArterialLines({ x = [], z = [] } = {}) {
  arterialX.clear();
  arterialZ.clear();
  for (const j of x) arterialX.add(j);
  for (const i of z) arterialZ.add(i);
}

/** Is the road running along X at line j — or along Z at line i — a main street? */
export const isArterialX = (j) => arterialX.has(j);
export const isArterialZ = (i) => arterialZ.has(i);

/** Half-width of the road running along X at line j (i.e. its extent in z). */
export const halfRoadX = (j) => (arterialX.has(j) ? HALF_ARTERIAL : HALF_ROAD);
/** Half-width of the road running along Z at line i (i.e. its extent in x). */
export const halfRoadZ = (i) => (arterialZ.has(i) ? HALF_ARTERIAL : HALF_ROAD);

/** Lane centre offset from the centreline, for those same two roads. */
export const laneOffX = (j) => halfRoadX(j) - LANE_TO_KERB;
export const laneOffZ = (i) => halfRoadZ(i) - LANE_TO_KERB;

/**
 * Lane centre offset for a car travelling direction d past intersection (i, j) — the magnitude of
 * what `laneOffsetCoord` applies. Exported because the overtake and the police rail both have to
 * size a manoeuvre across the road they are actually on, and both used the `LANE` constant.
 */
export const laneOffsetFor = (d, i, j) => (isXAxis(d) ? laneOffX(j) : laneOffZ(i));

/**
 * How far the junction box at (i, j) reaches along direction d.
 *
 * Not this road's own half-width: the *crossing* road's. A car travelling along X enters the box
 * when it reaches the near kerb line of the road running along Z, so a wide arterial makes every
 * side street that crosses it hold its cars further back — which is exactly right, and is the
 * same rule `roadnet.js` derives per-arm from the arms around a node.
 *
 * Where nothing crosses — a park closure can leave a junction with only the road you are on — the
 * box is this road's own half-width, because there is no carriageway to clear. That case used to
 * be invisible: with every street 8 units wide the two answers were the same number. They are not
 * any more, and `roadnet.js` reaches the identical conclusion from the arms it can see, which is
 * what keeps the two models equal at 1e-9 rather than adding a third documented difference.
 */
export function junctionReach(d, i, j) {
  const alongX = isXAxis(d);
  const crossOpen = alongX
    ? !(isSegmentClosed(i, j, DIR.PZ) && isSegmentClosed(i, j, DIR.NZ))
    : !(isSegmentClosed(i, j, DIR.PX) && isSegmentClosed(i, j, DIR.NX));
  if (crossOpen) return alongX ? halfRoadZ(i) : halfRoadX(j);
  return alongX ? halfRoadX(j) : halfRoadZ(i);
}

/**
 * How far the banks' strips of land (`BANK_LAND`) have pushed block row `bj` down +z, or up it. Whatever
 * scores, sorts or hashes a block by where it stands takes this off first, so a seed is the same city with
 * the sandbar or without: measured on the raw z, the parks and the garage moved and no city had a V.
 */
export const bankShift = (bj) => (riverRowIndex === null || bj === riverRowIndex ? 0
  : bj > riverRowIndex ? BANK_LAND : -BANK_LAND);

/**
 * Block (bi, bj)'s bounds as they would stand without the wider pavement (`SIDEWALK_EXTRA`) — for
 * the handful of draws in the layout that hash a *position* (which park district, which graveyard
 * pair). Hashed off the real bounds, every one of those moved with the pitch and the whole city
 * reshuffled: the same seed built a different city, which is a change to every seed rather than
 * a wider pavement. Each grid line moves by twice the extra for every line it is from the middle.
 */
export function blockBoundsUnpaved(bi, bj) {
  const b = blockBounds(bi, bj);
  const dx = 2 * SIDEWALK_EXTRA * (bi + 0.5 - GRID_I / 2);
  const dz = 2 * SIDEWALK_EXTRA * (bj + 0.5 - GRID_J / 2) + bankShift(bj);
  return { x0: b.x0 - dx + SIDEWALK_EXTRA, x1: b.x1 - dx - SIDEWALK_EXTRA,
    z0: b.z0 - dz + SIDEWALK_EXTRA, z1: b.z1 - dz - SIDEWALK_EXTRA, cx: b.cx - dx, cz: b.cz - dz };
}

/** Bounds of block (bi, bj), the buildable area between four roads. */
export function blockBounds(bi, bj) {
  const x0 = lineX(bi) + halfRoadZ(bi);
  const x1 = lineX(bi + 1) - halfRoadZ(bi + 1);
  const z0 = lineZ(bj) + halfRoadX(bj);
  const z1 = lineZ(bj + 1) - halfRoadX(bj + 1);
  return { x0, z0, x1, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
}

// --- Directions -------------------------------------------------------------
// Encoded 0..3 as +X, +Z, -X, -Z. The ordering is deliberate: turning right is (d + 1) % 4 and
// turning left is (d + 3) % 4, which removes every lookup table this would otherwise need.

export const DIR = { PX: 0, PZ: 1, NX: 2, NZ: 3 };
export const isXAxis = (d) => d === 0 || d === 2;
export const dirSign = (d) => (d === 0 || d === 1 ? 1 : -1);
export const rightOf = (d) => (d + 1) % 4;
export const leftOf = (d) => (d + 3) % 4;
export const opposite = (d) => (d + 2) % 4;

/** Yaw that points a +X-facing model along direction d. */
export const dirYaw = (d) => [0, -Math.PI / 2, Math.PI, Math.PI / 2][d];

/**
 * Lane centre for a car travelling direction d past intersection line (i, j).
 * Right-hand traffic: the lane sits on the right-hand side of the travel direction.
 */
export function laneOffsetCoord(d, i, j) {
  if (isXAxis(d)) return lineZ(j) + dirSign(d) * laneOffX(j); // z of an x-travelling lane
  return lineX(i) - dirSign(d) * laneOffZ(i);                 // x of a z-travelling lane
}

/** Point where a car travelling d enters the intersection box at (i, j). */
export function entryPoint(d, i, j) {
  const cx = lineX(i);
  const cz = lineZ(j);
  const reach = junctionReach(d, i, j);
  if (isXAxis(d)) return { x: cx - dirSign(d) * reach, z: laneOffsetCoord(d, i, j) };
  return { x: laneOffsetCoord(d, i, j), z: cz - dirSign(d) * reach };
}

/** Point where a car travelling d leaves the intersection box at (i, j). */
export function exitPoint(d, i, j) {
  const cx = lineX(i);
  const cz = lineZ(j);
  const reach = junctionReach(d, i, j);
  if (isXAxis(d)) return { x: cx + dirSign(d) * reach, z: laneOffsetCoord(d, i, j) };
  return { x: laneOffsetCoord(d, i, j), z: cz + dirSign(d) * reach };
}

/**
 * Bezier control point for a turn from `dIn` to `dOut`. For a turn this is where the two lane
 * centrelines cross, which produces a clean quarter arc; for straight-through it degenerates to
 * the midpoint, so the same curve code handles both without a special case at the call site.
 */
export function turnControl(dIn, dOut, i, j) {
  const entry = entryPoint(dIn, i, j);
  const exit = exitPoint(dOut, i, j);

  if (isXAxis(dIn) === isXAxis(dOut)) {
    return { x: (entry.x + exit.x) / 2, z: (entry.z + exit.z) / 2 };
  }
  return isXAxis(dIn)
    ? { x: exit.x, z: entry.z }
    : { x: entry.x, z: exit.z };
}

/**
 * Grid intersection nearest a world point, clamped to the map.
 *
 * The inverse of `lineX` / `lineZ`. It is what turns a finger on the road into a junction the
 * router can plan through — see `game/pathdrag.js`. Clamped rather than nulled off the edge: a
 * drag that runs past the ring road should pin to the ring, not stop answering.
 */
export function nearestJunction(x, z) {
  const near = (v, half, top) => Math.min(top, Math.max(0, Math.round((v + half) / PITCH)));
  return { i: near(x, HALF_SPAN_X, GRID_I), j: Math.min(GRID_J, Math.max(northRow(), lineIndexZ(z))) };
}

/** Intersection reached by leaving (i, j) along d, or null if it would leave the grid. */
export function nextIntersection(d, i, j) {
  const ni = i + (d === DIR.PX ? 1 : d === DIR.NX ? -1 : 0);
  const nj = j + (d === DIR.PZ ? 1 : d === DIR.NZ ? -1 : 0);
  if (ni < 0 || ni > GRID_I || nj < northRow() || nj > GRID_J) return null;
  return { i: ni, j: nj };
}

// --- Ring road --------------------------------------------------------------
//
// The outermost roads form a signal-free ring: traffic on it never stops. The four corners carry
// no lights either — they have two arms, so every movement through one is a bend, and the two
// bends sweep opposite sides of the corner without meeting. See `bakeSignals` in roadnet.js.

/**
 * 'x' or 'z' if this junction sits on a *single* ring road, null otherwise — an interior
 * junction, or a corner, where both ring roads run through and neither axis is the answer.
 */
export function ringAxisAt(i, j) {
  const onX = j <= 0 || j === GRID_J;    // road running along X; the north row's street is one too
  const onZ = i === 0 || i === GRID_I;   // road running along Z
  if (onX && onZ) return null;         // a corner: on both, so no one axis has priority
  if (onX) return 'x';
  if (onZ) return 'z';
  return null;
}

/** The four points where the ring meets itself. Two arms apiece, at a right angle. */
export const isRingCorner = (i, j) => (i === 0 || i === GRID_I) && (j <= 0 || j === GRID_J);

// Both halves of the ring are light-free: the long runs, where cross traffic yields into a gap,
// and the corners, where there is no cross traffic to yield to.
export const isUnsignalised = (i, j) => ringAxisAt(i, j) !== null || isRingCorner(i, j);

// --- Closed segments --------------------------------------------------------
//
// A park district merges two blocks into one, which means the road that used to run between them
// no longer exists. Closing it here — rather than only hiding it in the ground mesh — is what
// stops traffic driving through a park, and makes the router plan around it for free.

const closedSegments = new Set();

export const segmentKey = (i1, j1, i2, j2) => {
  const a = `${i1},${j1}`;
  const b = `${i2},${j2}`;
  return a < b ? `${a}|${b}` : `${b}|${a}`;
};

export function setClosedSegments(keys) {
  closedSegments.clear();
  for (const key of keys) closedSegments.add(key);
}

/** True if the road from (i, j) heading d has been built over. */
export function isSegmentClosed(i, j, d) {
  const next = nextIntersection(d, i, j);
  if (!next) return true;
  return closedSegments.has(segmentKey(i, j, next.i, next.j));
}

// --- The Y and V intersections ----------------------------------------------
//
// Two junctions a city stand off their lattice points, each with its two side arms bent to meet it
// (city/yjunction.js, which owns the shapes and installs them here). The indices and direction codes
// still describe it, so only code that asks *where* a junction is, or assumes a street runs straight
// between two of them, has to know: `nodeX`/`nodeZ` for the first, `isBentSegment` for the second.

const movedNodes = new Map();     // 'i,j' -> { x, z, mid }
const bentSegments = new Map();   // segment key -> bulge
const stemSegments = new Set();
const squareless = new Set();     // junctions whose corner pin would stand in a bend
const bendTraits = new Map();     // 'i,j' -> what the network has to know about that junction
const bendMouths = new Map();     // 'i,j,d' -> how much further that arm's junction reaches
/** Each bend: `{ nodes: [{ i, j, x, z, mid }], arms: [[key, bulge]], stems: [key], pinless, traits, mouths }`. */
export function setBends(bends) {
  for (const all of [movedNodes, bentSegments, stemSegments, squareless, bendTraits, bendMouths]) all.clear();
  for (const b of bends) {
    for (const n of b.nodes) movedNodes.set(`${n.i},${n.j}`, n);
    for (const [key, bulge] of b.arms) bentSegments.set(key, bulge);
    for (const key of b.stems) stemSegments.add(key);
    for (const at of b.pinless) squareless.add(at);
    for (const [at, traits] of b.traits) bendTraits.set(at, traits);
    for (const [at, reach] of b.mouths) bendMouths.set(at, reach);
  }
}
/** Is (i, j) a Y or a V, or the mid-point of a V's long stem? */
export const isYJunction = (i, j) => movedNodes.has(`${i},${j}`);
/** Where junction (i, j) stands. `lineX(i)`/`lineZ(j)` everywhere but at the Y and the V. */
export const nodeX = (i, j) => movedNodes.get(`${i},${j}`)?.x ?? lineX(i);
export const nodeZ = (i, j) => movedNodes.get(`${i},${j}`)?.z ?? lineZ(j);
/** What the road network has to be told about junction (i, j): nothing, but at the V. */
export const bendNode = (i, j) => bendTraits.get(`${i},${j}`) ?? null;
/** Does a bent street end at (i, j)? There the network knows where the lanes start, and the grid doesn't. */
export const isBendEnd = (i, j) => isYJunction(i, j) || [0, 1, 2, 3].some((d) => isBentSegment(i, j, d));
/** A corner pin (`cornerFor` in game/fares.js) at (i, j) would stand on a kerb that has moved. */
export const isCornerBent = (i, j) => squareless.has(`${i},${j}`);
const segmentFrom = (i, j, d) => {
  const next = nextIntersection(d, i, j);
  return next ? segmentKey(i, j, next.i, next.j) : null;
};
/** The bulge of the road from (i, j) heading d: 0 for every street but the arms of the Y and the V. */
export const segmentBulge = (i, j, d) => bentSegments.get(segmentFrom(i, j, d)) ?? 0;
export const isBentSegment = (i, j, d) => bentSegments.has(segmentFrom(i, j, d));
/** ...or a stem, which is straight but starts late: 7 units of lane where a block has 13. */
export const isYStem = (i, j, d) => stemSegments.has(segmentFrom(i, j, d));

// --- The planted median -----------------------------------------------------
//
// What the extra third of an arterial's width is *for*. Between two junctions the centre strip is
// a kerbed island planted end to end with flower beds; at a junction it stops, because
// that is where the turning movements cross and where the double-line paint takes over.
//
// Sized off what has to stay clear rather than off the 2.67 the widening opens up. A car in its
// lane has its inner flank at `laneOff - CAR_W/2` = 2.48 from the centreline, so 2.4 of island
// (±1.2) leaves 1.28 of asphalt shoulder either side — wide enough that the strip reads as an
// island *in* a road rather than as two roads with a gap.
export const MEDIAN_W = 2.4;
// How far short of the junction box the island stops. It has to clear the turn arcs of everything
// crossing, and leave room for the double line that stands in for the median across the junction.
export const MEDIAN_END_GAP = 1.8;
// Below this a run is a stub rather than a planter, and it reads as debris dropped in the road.
const MEDIAN_MIN_LEN = 4;

/**
 * Every stretch of planted median in the city: one per gap between junctions on every arterial,
 * skipping the roads a park district built over.
 *
 * Lives here rather than in `ground.js` because two systems have to agree on it exactly — the
 * ground mesh lays the island and `props.js` plants the trees standing on it — and because it is
 * derived from the arterial lines and the closures, both of which this module already owns.
 */
export function medianRuns() {
  const runs = [];

  const add = (axis, line, k) => {
    // `k` names the gap: between crossing lines k and k + 1.
    const i = axis === 'x' ? k : line;
    const j = axis === 'x' ? line : k;
    if (isSegmentClosed(i, j, axis === 'x' ? DIR.PX : DIR.PZ)) return;
    // A z-running arterial crossing the river is on a bridge for the whole gap, and a bridge has
    // no room for a planted island — the deck carries painted double lines instead. (A crossing
    // with no bridge is open water and has already been caught by the closure test above.)
    if (axis === 'z' && isRiverGap(k)) return;

    // `k` steps along the road's own direction of travel, so an x-running road's gaps are
    // indexed by *i* lines and measured with `lineX`, and a z-running road's by *j* lines. The
    // two used to be one expression, back when both axes had the same count and the same origin.
    const nearHalf = axis === 'x' ? halfRoadZ(k) : halfRoadX(k);
    const farHalf = axis === 'x' ? halfRoadZ(k + 1) : halfRoadX(k + 1);
    const along = axis === 'x' ? lineX : lineZ;
    // An arm of the V lands on its street at a slant, and its mouth is that much longer.
    const [d, i1, j1] = axis === 'x' ? [DIR.PX, k + 1, line] : [DIR.PZ, line, k + 1];
    const from = along(k) + nearHalf + MEDIAN_END_GAP + (bendMouths.get(`${i},${j},${d}`) ?? 0);
    const to = along(k + 1) - farHalf - MEDIAN_END_GAP - (bendMouths.get(`${i1},${j1},${opposite(d)}`) ?? 0);
    if (to - from < MEDIAN_MIN_LEN) return;

    const c = axis === 'x' ? lineZ(line) : lineX(line);
    runs.push(axis === 'x'
      ? { axis, line, k, from, to, x0: from, x1: to, z0: c - MEDIAN_W / 2, z1: c + MEDIAN_W / 2 }
      : { axis, line, k, from, to, x0: c - MEDIAN_W / 2, x1: c + MEDIAN_W / 2, z0: from, z1: to });
  };

  for (const line of arterialX) for (let k = 0; k < GRID_I; k++) add('x', line, k);
  for (const line of arterialZ) for (let k = 0; k < GRID_J; k++) add('z', line, k);
  return runs;
}

// --- Park blocks ------------------------------------------------------------
//
// Which blocks `city/layout.js` turned green, registered here for the same reason the closed
// segments are: the decision is the layout's, but the systems that have to *respect* it are the
// ones that place things on a kerb, and those have no business importing the layout to ask. A
// corner marker is the case — a courier pad on grass is a pad on a block with no address.
//
// Registered as the blocks themselves rather than as intersections: an intersection has four
// corners and only ever uses one of them (`cornerFor` in game/fares.js picks the -X-Z kerb), so
// which junctions this rules out is a question for whoever owns that flip, not for this list.

const parkBlocks = new Set();

export function setParkBlocks(cells) {
  parkBlocks.clear();
  for (const { bi, bj } of cells) parkBlocks.add(`${bi},${bj}`);
}

/**
 * True if block (bi, bj) is green.
 *
 * Empty until a layout has been built, so a headless tool that never called `createLayout` gets
 * "no parks" rather than a throw — the same way `isSegmentClosed` answers before any closure has
 * been registered.
 */
export const isParkBlock = (bi, bj) => parkBlocks.has(`${bi},${bj}`);

// --- The river --------------------------------------------------------------
//
// Which block row is water, registered here for the same reason the park blocks and the closed
// segments are: the decision belongs to `city/river.js` by way of `createLayout`, but the systems
// that have to *respect* it — the median islands, the road markings, the fare board's corner pins
// — have no business importing the layout to ask.
//
// It is a single index rather than a set of blocks because the river is a whole row by
// construction. That is not a simplification of a general case: the row *is* the river, which is
// what lets `blockBounds` describe the channel without knowing anything about water.
//
// `null` until a layout has been built, so a headless tool that never called `createLayout`
// measures a city with no river in it — the same contract `isSegmentClosed` and `isParkBlock` keep.

export function setRiverRow(row) {
  riverRowIndex = row ?? null;
}

// The central park's middle junction (the 6 × 7 city only): a network node the park road runs
// through, sitting in the middle of a lawn, so nothing should treat it as a kerb corner.
let parkwayMid = null;
export function setParkwayMid(at) { parkwayMid = at ?? null; }
/** ...and the mid-point of the V's stem, a node with a road through it and no street across. */
export const isParkwayMid = (i, j) => (parkwayMid !== null && parkwayMid.i === i && parkwayMid.j === j)
  || Boolean(movedNodes.get(`${i},${j}`)?.mid);

/**
 * A bend put in the river by hand, or null: `{ x, drop }`, where west of `x` the channel turns toward +Z,
 * runs down past the ring road and turns west again `drop` further on (city/sandbar.js draws it). Out past
 * every road and bridge, so nothing on the grid moves for it. City data, set by `createLayout`.
 */
let handBend = null;
export const setRiverBend = (bend) => { handBend = bend; };
export const riverBend = () => handBend;

/**
 * Lots put outside the ring road by hand, west of it or north (`EDGE_LOTS`, city/blockswaps.js), or an empty list. Nothing
 * on the grid moves for them. No road reaches the west ones; the north ones stand in a street grid of their own (`northRow`).
 * City data, set by `createLayout`.
 */
let handLots = [];
export const setEdgeLots = (lots) => { handLots = lots; };
export const edgeLots = () => handLots;
/**
 * The first line of roads along X: 0, or -1 in a city with a row of lots past the north ring road. Line -1 is the street
 * behind them, one pitch on, where `lineZ(-1)` already puts it. Its junctions and streets are in the network and cars drive
 * them, but `GRID_J` and every loop from 0 still mean the city proper: fares, parks and buildings stay off the row.
 */
export const northRow = () => (handLots.some((l) => l.north) ? -1 : 0);

/** The loading bay put beside the west ring road by hand (`LAY_BYS`, city/blockswaps.js), or null. It is cut from the
 *  land of the river's bend, so there is none without that. City data, set by `createLayout`. */
let handBay = null;
export const setLayBy = (bay) => { handBay = bay; };
export const layBy = () => (riverBend() ? handBay : null);

/** The block row the river runs down, or null. */
export const riverRow = () => riverRowIndex;

/** Is block (bi, bj) water? Every block in the row is, from one edge of the map to the other. */
export const isRiverBlock = (bi, bj) => riverRowIndex !== null && bj === riverRowIndex;

/**
 * Does the gap between j lines `k` and `k + 1` hold the river?
 *
 * Only a road running along **Z** can cross it — one running along X lies within a single row and
 * never meets the water — so callers pass the gap index of a z-running road. What it gates is
 * everything the ground lays *between* two junctions: the planted median and the centre-line
 * dashes both stop at the bank, because over the channel there is a bridge deck carrying its own.
 */
export const isRiverGap = (k) => riverRowIndex !== null && k === riverRowIndex;

/**
 * The channel's two edges in z — the kerb lines of the roads either side of the river row — or
 * null on a city without one.
 *
 * Derived rather than stored, so a river beside a divided arterial is automatically 1.33 narrower
 * on that side without anyone re-deriving what `blockBounds` already knows.
 */
export function riverRoadKerbs() {
  if (riverRowIndex === null) return null;
  return {
    z0: lineZ(riverRowIndex) + halfRoadX(riverRowIndex),
    z1: lineZ(riverRowIndex + 1) - halfRoadX(riverRowIndex + 1),
  };
}

/**
 * How far along the west ring road the land beside the river's bend runs, from the bank roads' kerbs: up from the north one
 * (-1) to the line of the kerb across the next street, and down from the south one.
 */
export const bendLand = (side) => (side < 0 ? riverRoadKerbs().z0 - lineZ(riverRowIndex - 1) + halfRoadX(riverRowIndex - 1) : 45);

/**
 * The two abutment lines: what a bridge spans, and where a crossing road stops being on land. The bank
 * roads' kerbs less the strip of land in front of each (`BANK_LAND`), so without a sandbar the two are
 * the same lines.
 */
export function riverBanks() {
  const kerbs = riverRoadKerbs();
  return kerbs && { z0: kerbs.z0 + BANK_LAND, z1: kerbs.z1 - BANK_LAND };
}

// --- The harbor ---------------------------------------------------------------
//
// The river's east mouth no longer runs off the coast in a walled stub. Past the ring road the
// island carries on for `HARBOR_REACH` more units, and the channel opens into a dock basin there:
// quays down both sides, gantry cranes, container yards and a moored ship (`city/harbor.js`).
//
// **East, because east is the near edge.** The camera looks down the -x-z diagonal, so +x is the
// lower right of the screen: the harbor sits in front of the city rather than behind its towers,
// and its cranes throw their height up-screen over their own yards rather than over the streets.
//
// It is all *outside* the ring road. No street, block or junction moves, so the road network, the
// routing, the fares and every probe staging see the same city they always did; the waterfront
// road is the east ring road, and its junctions already take riders. `?harbor=classic` keeps the
// old mouth. Only on `?city=big`: the 5 × 5 island's river runs out into the feathered edge. Read at
// module load for the same reason `BIG_CITY` is.
export const HARBOR = BIG_CITY && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('harbor') !== 'classic'
  : globalThis.process?.env?.HARBOR !== 'classic');
/** The island's margin past each ring road, before the fade. Owned here so the harbor can measure from it. */
export const SLAB_MARGIN = ROAD_W * 3;
/** How much further the island reaches east of the old coast to hold the harbor. */
export const HARBOR_REACH = HARBOR ? 44 : 0;
/** The old coast, measured from the origin, on either side. */
export const COAST_X = (SPAN_X + SLAB_MARGIN) / 2;
// The high rises past the west ring road (city/westedge.js, `?westedge=classic` to drop them): two
// more columns of blocks on the grid's own pitch, so the streets visibly carry on west of the map,
// barricaded off where they leave it. West, because west is the *far* edge: the camera looks down
// the -x-z diagonal, so everything out there stands up-screen of the city and no tower can stand
// between the camera and a street. Read at module load for the reason `HARBOR` is.
export const WEST_EDGE = BIG_CITY && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('westedge') !== 'classic'
  : globalThis.process?.env?.WESTEDGE !== 'classic');
/** How many block columns stand west of the ring road, and how much further west the island reaches for them. */
export const WEST_COLUMNS = WEST_EDGE ? 2 : 0;
export const WEST_REACH = WEST_COLUMNS * PITCH;
/** Where the island ends to the west and to the east. Both move now: the harbor east, the high rises west. */
export const coastWest = () => -COAST_X - WEST_REACH;
export const coastEast = () => COAST_X + HARBOR_REACH;
// The big park past the north ring road (city/northpark.js, `?northpark=classic` to drop it): how far
// its lawn runs north of the ring road's kerb before it fades. Here for the reason HARBOR_REACH is:
// the map's north edge moves with it, and the L's line has to know where that is.
export const NORTH_PARK = BIG_CITY && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('northpark') !== 'classic'
  : globalThis.process?.env?.NORTHPARK !== 'classic');
export const NORTH_PARK_DEPTH = 46;
// The corner where those two meet (city/westedge.js, `?westcorner=classic` to leave it empty): mid-rises
// north of the north ring road's stubs, and the west ring road carried on north between them and the
// park, which gives up its west strip to it (`northParkBounds`).
export const WEST_CORNER = WEST_EDGE && NORTH_PARK && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('westcorner') !== 'classic'
  : globalThis.process?.env?.WESTCORNER !== 'classic');
/**
 * How much further the island runs north for a row of lots put past the north ring road (`EDGE_LOTS`, city/blockswaps.js):
 * to the far kerb of the street behind them, where the ring road's own far kerb is without one.
 */
export const northReach = () => {
  const far = Math.min(0, ...handLots.filter((l) => l.north).map((l) => l.z0));
  return far < 0 ? lineZ(0) - halfRoadX(0) - (far - ROAD_W) : 0;
};
/** The same pair along z: the north edge and the south one, measured as z (north is negative). */
export const coastNorth = () => (NORTH_PARK
  ? lineZ(0) - halfRoadX(0) - NORTH_PARK_DEPTH
  : -(SPAN_Z + SLAB_MARGIN) / 2 - northReach());
export const coastSouth = () => (SPAN_Z + SLAB_MARGIN) / 2;
// The south shore (city/southshore.js, `?southshore=classic` for the old apron): the harbor's rocky
// shore carried on round the south end, with a strip of park between the ring road and the water.
// It needs the harbor's sea to stand in, so it is off wherever the harbor is.
export const SOUTH_SHORE = BIG_CITY && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('southshore') !== 'classic'
  : globalThis.process?.env?.SOUTHSHORE !== 'classic');
// The park shore (`?parkshore=classic`): the harbor's seawall and rocks carried straight on north
// along the north park's east edge, where they used to curl west and stop at the park's corner.
// Needs both the harbor and the north park.
export const PARK_SHORE = BIG_CITY && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('parkshore') !== 'classic'
  : globalThis.process?.env?.PARKSHORE !== 'classic');
// The channel runs on at its own width for this far past the ring road's kerb before it opens out.
// Enough for the ring bridge's footway (1.4) and a short walled run, so the river visibly *arrives*
// at the basin rather than the bridge standing in it.
const HARBOR_INLET = 9;
// The basin's half-width in z, measured from the channel's centre line: 48 across, a little over
// two blocks. It opened at 30 and Tyler asked for "moar water" — at 30 the yards were the bigger
// thing and the dock read as a wide canal. 24 still leaves the yards either side 36 deep in the
// big city (16 in classic, where the river row sits off-centre), room for the cranes' legs and a
// container block behind them.
const HARBOR_HALF = 24;

/**
 * The dock basin, or null when there is no harbor (classic, or a city with no river).
 *
 * `x0` is the basin's back wall, where the channel opens out; it runs east past the coast and
 * shoals under the island's rim just as the old mouth did. `z0`/`z1` are its two quay walls.
 * `kerbX` is the ring road's east kerb, the inland edge of everything the harbor builds.
 */
export function harborBasin() {
  if (!HARBOR) return null;
  const banks = riverBanks();
  if (!banks) return null;
  const kerbX = lineX(GRID_I) + halfRoadZ(GRID_I);
  const mid = (banks.z0 + banks.z1) / 2;
  return {
    kerbX,
    x0: kerbX + HARBOR_INLET,
    x1: coastEast(),
    z0: mid - HARBOR_HALF,
    z1: mid + HARBOR_HALF,
    mid,
  };
}

/**
 * Directions a car may leave (i, j) on — no U-turn, no leaving the map, no closed roads, and at the V
 * no doubling back round the point from one arm into the other (`HAIRPIN` in roadnet.js). On the grid
 * the two arms are one straight street, so that is the turn that isn't one.
 */
export function legalExits(dIn, i, j) {
  const out = [];
  for (const d of [dIn, rightOf(dIn), leftOf(dIn)]) {
    const bend = bendNode(i, j);
    // A hand-bent street's tight pair is a corner on the grid, so it names the two arms (city/sweep.js).
    if (bend?.tight ? bend.tight.includes(d) && bend.tight.includes(opposite(dIn))
      : d === dIn && bend?.fork && isBentSegment(i, j, d)) continue;
    if (nextIntersection(d, i, j) && !isSegmentClosed(i, j, d)) out.push(d);
  }
  return out;
}

/**
 * Can every possible taxi state route to every intersection? This is the property `findRoute`
 * must never violate — a null return would leave the player unable to dispatch a fare.
 *
 * Strong connectivity of the directed state graph would be too strict: states like (0, 0, d=+X)
 * are graph-legal but unreachable in play (a car would have had to arrive from off-map), so
 * they have no predecessors and any backward BFS from them collapses. What actually matters is
 * *forward* reachability from every state to every target intersection.
 *
 * Checked via one reverse BFS per target intersection, seeded with all four directed arrivals
 * at that target. Every directed state must be visited by every one of those searches, since
 * "state X can reach some (T, d')" is the same thing as "the reverse graph from (T, *) visits X".
 * (GRID_I+1)·(GRID_J+1) BFS runs of ~144 nodes each — under a millisecond at 5×5.
 *
 * Called from main.js so a bad park-closure combination on a random seed rerolls before the
 * meshers spend time on it. Never skip: a silent unroutable seed strands fares.
 */
export function isCityConnected() {
  // The central park's middle junction (`?city=big`) has every grid road closed round it — its road
  // only exists in the network — so it is left out of both ends of the question rather than failing
  // every city that has one.
  const top = northRow();
  const rows = GRID_J + 1 - top;
  const N = ((GRID_I + 1) * rows - (parkwayMid ? 1 : 0)) * 4;
  const key = (i, j, d) => (i * rows + j - top) * 4 + d;

  const preds = new Array(N);
  for (let i = 0; i <= GRID_I; i++) {
    for (let j = top; j <= GRID_J; j++) {
      for (let dIn = 0; dIn < 4; dIn++) {
        for (const dOut of legalExits(dIn, i, j)) {
          const n = nextIntersection(dOut, i, j);
          if (!n) continue;
          const to = key(n.i, n.j, dOut);
          (preds[to] ??= []).push(key(i, j, dIn));
        }
      }
    }
  }

  for (let ti = 0; ti <= GRID_I; ti++) {
    for (let tj = top; tj <= GRID_J; tj++) {
      if (isParkwayMid(ti, tj)) continue;
      const seen = new Uint8Array((GRID_I + 1) * rows * 4);
      const queue = [];
      for (let d = 0; d < 4; d++) {
        const k = key(ti, tj, d);
        seen[k] = 1;
        queue.push(k);
      }
      let reached = 4;
      for (let head = 0; head < queue.length; head++) {
        for (const p of preds[queue[head]] ?? []) {
          if (!seen[p]) { seen[p] = 1; reached += 1; queue.push(p); }
        }
      }
      if (reached !== N) return false;
    }
  }
  return true;
}
