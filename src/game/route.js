import { GRID_I, GRID_J, northRow, rightOf, leftOf, opposite, isXAxis, dirSign, riverRow, BANK_LAND, PITCH } from '../city/grid.js';
import { cityNetwork, gridNodeId } from '../city/roadnet.js';
import { riverCrossing } from '../city/river.js';

/**
 * Routing over the road network.
 *
 * The graph node is a **lane** — a directed half of one road — which is the same thing the old
 * `(i, j, d)` state was: "approaching this junction, travelling this way". It has to carry the
 * arrival, because the legal moves out of a junction depend on how you got there (no U-turns).
 * Treating the junction alone as the node would happily plan routes that flip direction on the
 * spot, and the car would never be able to execute them.
 *
 * What changes by moving off `(i, j, d)` is that the successors now come from `lane.exits` — the
 * turns baked into the network — instead of from direction arithmetic. A three-way junction, a
 * diagonal or a roundabout has legal moves that `(d + 1) % 4` cannot name; a lane's exits are
 * whatever the geometry says they are. At 5x5 that's 120 lanes against the old 144 states — small
 * enough that a plain rescan-the-open-set Dijkstra still beats any structured heap.
 *
 * Weights encode the road hierarchy. A fewest-blocks router (unit weights) fights the signal
 * coordination the city was tuned for: arterials run a green wave with a 64% share for their
 * axis, and the outermost roads are unsignalised. Slightly preferring those roads produces
 * routes with less time spent at reds and — because the weights sit close to 1.0 — no
 * meaningful detouring. Measured across 240 fares vs unit-weight BFS: trip time -3.9%,
 * time-stopped -13.7%, average path length essentially unchanged (see tools/router-sweep.mjs).
 *
 * The weights are ratios of expected trip-time-per-block, not raw seconds. Keeping side street
 * at 1.0 and only nudging the preferred classes below it means the router is a tie-breaker on
 * paths of equal length, not a detour finder — the difference between two 5-block routes, not
 * "add two blocks to hit the arterial." Aggressive weights (ring 0.55, arterial 0.70) were
 * tried; they dropped stopped-time further but added length that ate the win.
 */
const EDGE_COST = {
  ring: 0.90,
  arterialWith: 0.95,
  arterialAgainst: 1.00,      // 64% green helps, but reversed offsets cancel most of the wave
  side: 1.00,
  roadwork: 0.45,             // see below — measured, and not purely a claim about driving time
};

/**
 * Lanes closed for roadworks, published by game/roadwork.js when it stands a zone up.
 *
 * The taxi's router is the *only* thing here that wants them cheap. Ambient traffic gets the same
 * ids through `setClosedLanes` in sim/traffic.js, which zeroes the weight of any turn that would
 * enter them — cars route around, the taxi routes through, and the asymmetry is the vignette.
 *
 * Pushed rather than imported so route.js keeps knowing nothing about sim/ or game/.
 */
let roadworkLanes = new Set();
export function setRoadworkLanes(ids) {
  roadworkLanes = new Set(ids);
}

/**
 * Lanes the taxi genuinely **cannot** drive, published by game/drawbridge.js while a leaf is up.
 *
 * The opposite of the set above it in every sense, and the two are worth reading together. A
 * roadworks closure is soft on purpose — ambient traffic is kept out and the taxi is *tempted in*,
 * and the asymmetry is the whole vignette. A raised bridge is hard for everybody: there is no road
 * there, in the most literal way anything in this game has ever meant it.
 *
 * Enforced by skipping the lane in `search`'s successor expansion rather than by pricing it high.
 * A weight, however large, is still a number Dijkstra will pay if it has to — and on a city where
 * the bridge is the short way across, "has to" is exactly the case that comes up. Skipping means no
 * route can ever thread a raised leaf, which is what lets `main.js` re-plan on the lift and trust
 * the answer.
 */
let blockedLanes = new Set();
export function setBlockedLanes(ids) {
  blockedLanes = new Set(ids);
}

/**
 * Blocked lanes the **taxi's** router may still plan through: the drawbridge's span, from the lamps
 * starting until the jump window closes (game/drawbridge.js, `STUNT_TO`). Everybody else's router
 * skips them like any other blocked lane; the taxi's keeps the span so that a route across the river
 * still runs to the gate, where the taxi waits for the leaves to start up and jumps them on Loco.
 *
 * Keyed off the cost function rather than a flag, because that is already how this file tells the
 * taxi apart: every service router passes `serviceLaneCost`, and only the taxi plans on `laneCost`.
 */
let stuntLanes = new Set();
export function setStuntLanes(ids) {
  stuntLanes = new Set(ids);
}

/**
 * Lanes with something parked in them, published by game/fire.js while its truck stands in one
 * and by game/garbage.js while the garbage truck is taking a pile. Keyed by who published them, the
 * way `setClosedLanes` is, so one clearing its own does not reopen the other's.
 *
 * Soft, like the roadworks set and unlike the drawbridge's: the lane is there, the taxi can queue
 * behind the truck or boost round it, and a route that genuinely has no other way still takes it.
 * What it should not do is *choose* a street with a fire engine across it when the next one over is
 * free — so the lane costs a couple of blocks more than it would. Two because a detour round a
 * block is two legs; anything that costs more than that to avoid is cheaper to sit out.
 */
let hazardLanes = new Set();
const hazardBySource = new Map();
const HAZARD_COST = 2;
export function setHazardLanes(ids, source = 'fire') {
  hazardBySource.set(source, new Set(ids));
  hazardLanes = new Set([...hazardBySource.values()].flatMap((set) => [...set]));
}

/** Whether a route may use this lane at all. */
export const laneOpen = (lane) => !blockedLanes.has(lane.id);

/**
 * Cost of driving one lane. Reads the class off the lane rather than recomputing it from `(i, j,
 * d)`: the network already worked out what kind of road this is and which way its green wave
 * runs, and an editor-drawn arterial has no line index to look either up by.
 */
export function laneCost(lane) {
  // Checked before the class, because a closed street is a side street and would otherwise take the
  // 1.00 below.
  //
  // Unlike every other weight here this one is not purely a claim about trip time. An emptied road
  // genuinely is quicker — no queue, nothing to follow — so *a* discount is honest, but 0.45 is
  // larger than the time saved and is chosen to make the taxi actually meet the thing the vignette
  // built. The scale is what the rest of this comment block warns about: at ~1.0 a block, a weight
  // of `w` only wins a detour worth less than `1 - w` blocks, so anything near 0.9 is a pure
  // tie-break and the player would meet a zone by luck. 0.45 buys roughly half a block of detour.
  //
  // Fitted, not picked. Over 24 runs of 240s with the zone on its own schedule and one drop-off
  // aimed at it (tools/roadwork-pull.mjs), the share of runs where the taxi drove a closed lane:
  //
  //     weight    1.00   0.62   0.45   0.20
  //     entered    50%    88%    96%    96%
  //
  // 0.45 is the knee — 0.20 buys nothing more and only risks dragging unrelated trips. The detour it
  // costs is nil: mean planned route goes 4.23 → 4.17 legs, i.e. slightly *down*, because a cheap
  // lane shortens as many routes as it bends. Without the aimed drop-off the same weights give
  // 33% / 67% / 67% / 67%, which is the measurement that says the two mechanisms are both needed:
  // this discount cannot pull a route that was never heading that way.
  if (hazardLanes.has(lane.id)) return EDGE_COST.side + HAZARD_COST;
  if (roadworkLanes.has(lane.id)) return EDGE_COST.roadwork;
  if (lane.klass === 'ring') return EDGE_COST.ring;
  if (lane.klass === 'arterial') {
    return lane.withWave ? EDGE_COST.arterialWith : EDGE_COST.arterialAgainst;
  }
  return EDGE_COST.side;
}

/**
 * `laneCost` for every routed car that is **not** the taxi — the patrol, the robbery's cops, the
 * arrest car, the fire engine. A roadworks lane is a wall to them, not a shortcut.
 *
 * The discount above is a lure aimed at the player and nobody else, and handing it to the police
 * through the shared default was how the patrol cruiser came to drive straight through the site:
 * at 0.45 a block the closed street was the *cheapest* road in the city to every router in it, so a
 * cop with a target past the zone took it on purpose. Ambient traffic never had the problem because
 * it does not route — it rolls dice that weigh a closed lane at zero (sim/traffic.js).
 *
 * Infinity rather than a big number, for the reason `setBlockedLanes` gives: Dijkstra will pay any
 * finite price if it has to. The closed street is one segment, so both of its junctions are still
 * reachable down their other arms and nothing becomes unroutable. A route planned before the zone
 * stood up is caught at the line instead, where traffic.js refuses it.
 */
export const serviceLaneCost = (lane) => (roadworkLanes.has(lane.id) ? Infinity : laneCost(lane));

// --- Room for Big Air ------------------------------------------------------------
//
// Big Air (the drift launch off an arched span, sim/traffic.js) only fires when the route goes
// **straight on** at the far bank: the flight is 20 units and crosses that junction in the air.
// Tyler, 2026-10-22: "about 75% of the time the next turn after the bridge is an immediate right or
// left, which means the max air combo doesn't fire ... tip the scale a little bit when the route
// distance is going to be the same".
//
// Measured over every (origin, heading, destination) across 12 cities (tools/bigair-route.mjs), of
// the routes that cross an arched span, the share that go straight on at the far bank:
//
//     tilt          0     0.06    0.11    0.21    0.40
//     straight     35%    48%     69%     74%     75%
//     turns/trip  2.40   2.38    2.34    2.33    2.33
//
// Tyler's 75% was right on the nose (65% turned). Ties are the common case, not the rare one: on a
// grid most trips have several routes of the same length, and the hierarchy weights split them by
// 0.05 a block. The ceiling is 75% because the rest *have* to turn there — the destination is on
// the far bank's own street, or the trip only crosses to come back along it. 0.11 takes almost all
// of what is available while still letting an arterial's green wave outvote it once it is two
// blocks of preference rather than one. Legs per trip did not move at any tilt (4.560), and turns
// went *down*, because a route that goes straight on is a route with one fewer corner.
//
// The tilt is a discount on the one *move* "straight off an arched deck", taken off the lane past
// it, and only for the taxi's own weights (`laneCost`): a cop has no use for the room. It is below
// the cheapest step between two routes of different lengths — a block costs 0.90 at the least,
// 0.45 through roadworks — so it never buys a longer trip; it only decides between routes the
// hierarchy weights already call near enough equal. `?bigairroute=classic` takes it off.
const BIG_AIR_TILT = 0.11;
let bigAirTilt = BIG_AIR_TILT;

/** `?bigairroute=classic` routes as before; anything else tips near-ties toward Big Air. */
export function setBigAirRoute(name) {
  bigAirTilt = name === 'classic' ? 0 : BIG_AIR_TILT;
}

/** The tilt itself, for tools/bigair-route.mjs to sweep. */
export function setBigAirTilt(w) {
  bigAirTilt = w;
}

// The arched deck lanes of the current network. Keyed on the network because `createLayout`
// installs a new one each time it runs (see "createLayout() is not a pure function" in CLAUDE.md).
const deckCache = new WeakMap();
function archedDecks(net) {
  let decks = deckCache.get(net);
  if (decks) return decks;
  decks = new Set();
  const row = riverRow();
  if (row !== null) {
    for (const lane of net.lanes) {
      const a = net.nodeById.get(lane.from);
      const b = net.nodeById.get(lane.to);
      if (!a || !b || a.gi !== b.gi || riverCrossing(a.gi) !== 'fixed') continue;
      if (Math.min(a.gj, b.gj) === row && Math.max(a.gj, b.gj) === row + 1) decks.add(lane);
    }
  }
  deckCache.set(net, decks);
  return decks;
}

/** Whether `lane` is the deck of an arched span — the hump Big Air launches off. */
export const isArchedDeck = (lane) => archedDecks(cityNetwork()).has(lane);

/** The search's one non-lane state: "arrived at the origin junction, about to choose". */
const START = Symbol('start');

/**
 * Lanes the car can take out of the junction it is currently heading toward.
 *
 * Every later step is just `lane.onward`, which the network baked in straight/right/left order —
 * see `HAND_ORDER` in roadnet.js for why that order is load-bearing rather than cosmetic. The
 * first step is the only one that needs help, because the car may not be on a lane at all:
 * `tools/probe.mjs` asks about every `(i, j, d)`, including arrivals from off the map. There is
 * nothing to exclude in that case — a U-turn would leave along the very road the car did not come
 * in on, and that road's absence is what made the arrival virtual in the first place.
 */
function startExits(net, origin, inDir) {
  const inLane = net.laneByGrid(inDir, origin.gi, origin.gj);
  if (inLane) return inLane.onward;

  const straight = inDir;
  const right = rightOf(inDir);
  const left = leftOf(inDir);
  const rank = (lane) => {
    const d = net.dirOfLane(lane);
    return d === straight ? 0 : d === right ? 1 : d === left ? 2 : 3;
  };
  return origin.outbound
    .filter((lane) => !lane.degenerate && rank(lane) < 3)
    .sort((p, q) => rank(p) - rank(q));
}

/**
 * Dijkstra from `from` until `reached(lane)` says the search has arrived, as a list of directions.
 *
 * Split out of `findRoute` for `findRouteOnto` below: the two searches differ in nothing but that
 * predicate — one stops at a *junction*, the other on a particular lane into it — and a second copy
 * of the open-set loop would be a second place for the road hierarchy's weights to drift.
 */
function search(net, from, reached, cost) {
  const origin = net.nodeByGrid(from.i, from.j);
  if (!origin) return null;

  // The search starts *at* the origin junction rather than on a lane, so a car arriving from
  // off-map — a state the probe asks about and the game never reaches — still has somewhere to
  // plan from. START is that arrival; every other state is a lane.
  const dist = new Map([[START, 0]]);
  const tilt = cost === laneCost ? bigAirTilt : 0;
  const decks = tilt ? archedDecks(net) : null;
  // Already on a deck, the car's own lane is the one the START state arrived on.
  const startLane = tilt ? net.laneByGrid(from.d, origin.gi, origin.gj) : null;
  const prev = new Map([[START, null]]);
  const open = new Set([START]);

  while (open.size) {
    let cur = null;
    let curDist = Infinity;
    for (const state of open) {
      const d = dist.get(state);
      if (d < curDist) { curDist = d; cur = state; }
    }
    open.delete(cur);

    if (cur !== START && reached(cur)) {
      const out = [];
      for (let lane = cur; lane !== START; lane = prev.get(lane)) out.unshift(net.dirOfLane(lane));
      // What the route cost, in the weights it was chosen on, for a caller choosing between two
      // destinations (the depot's two ways in, game/depotrun.js). Rides on the array so every
      // existing caller is untouched.
      out.cost = curDist;
      return out;
    }

    for (const next of cur === START ? startExits(net, origin, from.d) : cur.onward) {
      // A raised bridge is not a road — see setBlockedLanes — except to the taxi on its way to jump it.
      if (!laneOpen(next) && !(cost === laneCost && stuntLanes.has(next.id))) continue;
      let nd = curDist + cost(next);
      const onto = cur === START ? startLane : cur;
      if (tilt && decks.has(onto) && net.dirOfLane(next) === net.dirOfLane(onto)) nd -= tilt;
      if (nd < (dist.get(next) ?? Infinity)) {
        dist.set(next, nd);
        prev.set(next, cur);
        open.add(next);
      }
    }
  }

  return null;
}

/**
 * @param from  {{i, j, d}} the intersection the car is heading toward, and its current heading
 * @param target {{i, j}}   intersection to reach
 * @param cost   optional (lane) -> number, overriding the built-in road-hierarchy weights.
 *               Only tools/router-sweep.mjs uses this, to compare tunings.
 * @returns array of directions to take at each successive intersection, or null if unreachable.
 *          An empty array means the car is already heading to the target.
 */
export function findRoute(from, target, cost = laneCost) {
  if (from.i === target.i && from.j === target.j) return [];

  const net = cityNetwork();
  const targetId = gridNodeId(target.i, target.j);
  if (!net.nodeById.has(targetId)) return null;

  return search(net, from, (lane) => lane.to === targetId, cost);
}

/**
 * The route that arrives at (i, j) **travelling `d`** — a route to a *lane* rather than to a
 * junction.
 *
 * Every other router in this file answers "get me to that corner", which is the right question for
 * a rider standing on one. It is the wrong question for anything that can only be reached from one
 * side: the drive-through's mouth opens off one kerbside lane (game/burgerrun.js), and a route that
 * arrives at the same junction down any of the other three drives straight past it.
 *
 * `findRouteVia` through the junction the lane leaves is the version that looks like it works and
 * does not, which is worth writing down because it is the obvious first try. Its second leg is
 * planned from the heading the first leg arrives on, and `legalExits` forbids U-turns — so a car
 * that reaches that junction travelling *along* the target lane's road in the other direction
 * cannot take the lane, and the router quietly answers with a three-leg lap that arrives at the
 * right corner from the wrong side. Measured on the burger run: about one trip in five, and the
 * failure is invisible from the outside because the taxi does exactly what a taxi does, just not the
 * thing that was asked for.
 *
 * **No empty route.** A car already on this lane still gets a way back onto it — the shortest one,
 * which is a lap of the block — because "I am already on it" and "the thing I wanted on it is
 * behind me" are the same state from here and only the caller can tell them apart.
 */
export function findRouteOnto(from, target, d, cost = laneCost) {
  const net = cityNetwork();
  const goal = net.laneByGrid(d, target.i, target.j);
  if (!goal) return null;

  return search(net, from, (lane) => lane === goal, cost);
}

// --- Routing through a waypoint ---------------------------------------------
//
// How much longer than the direct route a hand-drawn detour may be, in legs. The player drags the
// route band sideways (game/pathdrag.js) and the junction under their finger becomes a waypoint;
// this is what stops a sloppy drag — or a finger that lands behind the taxi — from answering with
// a lap of the city instead of the one-block dodge that was meant.
//
// Six because the honest unit here is "blocks of extra driving", and the gesture's whole vocabulary
// is one or two of them: pulling a straight run one block sideways costs 2 legs (out and back), a
// two-block bulge costs 4, and past that the drag has stopped describing a detour and started
// describing a different trip — which is what tapping a different fare is for. It is a *cap*, not
// a preference: anything under it is taken exactly as drawn.
export const MAX_VIA_DETOUR = 6;

/**
 * The route from `from` to `target` that passes through `via`, or null.
 *
 * Two Dijkstra runs stitched at the waypoint, exactly as `chainSeconds` bills a multi-leg trip:
 * the heading is carried across the join rather than guessed, because `legalExits` forbids
 * U-turns and the second leg planned from the wrong heading is a route the car cannot drive.
 *
 * `onto` makes the destination a lane rather than a junction, for both legs of the comparison — see
 * `findRouteOnto`. It is what lets the route band be dragged during a burger run: without it a
 * dragged waypoint re-plans to the mouth's junction and quietly drops the one thing that made the
 * route a drive-through visit rather than a drive past one.
 *
 * Null covers three different refusals and the caller wants the same thing for all of them —
 * keep the route it already had:
 *
 *   - either leg is unreachable (a waypoint inside a park district has no junction),
 *   - the detour blows `maxDetour`,
 *   - the direct route itself is unroutable, which a shipped city never is.
 */
export function findRouteVia(from, via, target, { maxDetour = MAX_VIA_DETOUR, onto = null } = {}) {
  const arrive = (at) => (onto !== null ? findRouteOnto(at, target, onto) : findRoute(at, target));

  const direct = arrive(from);
  if (direct === null) return null;

  const toVia = findRoute(from, via);
  if (toVia === null) return null;
  // An empty first leg means the car is already heading at the waypoint, so the heading it will
  // arrive on is the one it has now.
  const atVia = { i: via.i, j: via.j, d: toVia.length ? toVia[toVia.length - 1] : from.d };

  const onward = arrive(atVia);
  if (onward === null) return null;

  const route = [...toVia, ...onward];
  return route.length > direct.length + maxDetour ? null : route;
}

/**
 * The route from `from` to `target` that drives one particular street, or null. A tapped street —
 * see game/streettap.js.
 *
 * `street` is a block-long piece of road, `{ a, b }`, two neighbouring junctions with `a` the lower
 * index. It is **a lane, not a junction**, which is the whole difference from `findRouteVia`: a
 * player tapping the middle of a street is asking to drive *down* it, and routing through either of
 * its ends would happily touch the corner and turn away again without ever using the road that was
 * tapped. So each direction of the street is tried as a `findRouteOnto` to its far end, the heading
 * is carried across the join exactly as `findRouteVia` carries it, and the shorter of the two wins.
 *
 * A car already on one of the two lanes is driving the street right now, so that direction costs
 * nothing extra and answers with the direct route. The caller does not get here in that case (a
 * tap on a street the plan already uses is a no-op), but `routeTo` also plans from
 * `crossingOrigin`, which can be.
 *
 * Null for the same refusals as `findRouteVia` — either half unreachable (a street under a park, a
 * stretch of river with no bridge, a raised drawbridge), or the detour past `maxDetour`.
 */
export function findRouteAlong(from, street, target, { maxDetour = MAX_VIA_DETOUR } = {}) {
  const direct = findRoute(from, target);
  if (direct === null) return null;

  const { a, b } = street;
  const alongX = a.j === b.j;
  // Arriving at `b` travelling a → b, and arriving at `a` travelling b → a.
  const ways = alongX
    ? [[b, 0], [a, 2]]          // DIR.PX, DIR.NX
    : [[b, 1], [a, 3]];         // DIR.PZ, DIR.NZ

  let best = null;
  for (const [end, d] of ways) {
    if (from.i === end.i && from.j === end.j && from.d === d) return direct;
    const toEnd = findRouteOnto(from, end, d);
    if (toEnd === null) continue;
    const onward = findRoute({ i: end.i, j: end.j, d }, target);
    if (onward === null) continue;
    const route = [...toEnd, ...onward];
    if (!best || route.length < best.length) best = route;
  }
  return best && best.length <= direct.length + maxDetour ? best : null;
}

/**
 * Where planning must start from for a given car.
 *
 * A car in the middle of a turn has *already* committed its choice at (i, j), so planning from
 * that intersection produces a route whose first step is silently skipped — every subsequent turn
 * then lands one intersection early. Plan from where the turn is about to deposit it instead.
 */
export function planOrigin(car) {
  if (car.state === 'turn') {
    // The lane the turn is landing on runs *out* of (i, j); its far end is the junction the car
    // will next have a choice at, which is where planning has to resume.
    const net = cityNetwork();
    const lane = net.laneOutByGrid(car.dOut, car.i, car.j);
    if (lane) {
      const landing = net.nodeById.get(lane.to);
      return { i: landing.gi, j: landing.gj, d: car.dOut };
    }
  }
  return { i: car.i, j: car.j, d: car.d };
}

/**
 * A route to a waiting rider, carried on through their junction toward where they are going.
 *
 * The route used to end *at* the kerb, and that left the one junction that matters most to chance:
 * the pickup fires with the taxi already inside the box (`state === 'turn'`, see "The taxi no
 * longer parks at a pickup" in docs/gameplay.md), so the exit it took there was decided at the hold
 * line, by the same weighted dice ambient traffic rolls, with an empty route. Boosting into a
 * pickup meant finding out which way the taxi was going as it went — sometimes straight round a
 * corner into a car — and the drop-off leg was then planned from wherever the dice had sent it.
 *
 * Now the exit through the pickup is the first step of the drop-off route, so the band can show
 * it (routeline.js draws the onward steps dimmer and cuts them short, `ONWARD_LEN`) and the
 * taxi actually takes it. Re-planning at the pickup (`dispatchToDropoff` in main.js) is unchanged: it plans
 * from `planOrigin`, the junction past the turn the car has committed to, and that turn is now
 * this plan's, so the two agree.
 *
 * The onward steps are tagged on the array (`route.onward`, a count from its end) rather than kept
 * beside it: `route.shift()` eats from the front, so a count from the back stays true until the
 * pickup junction itself is consumed, and anything that empties or replaces the route takes the
 * tag with it.
 */
export function carryOn(route, target, onward, fromD) {
  if (!onward) return route;
  const more = findRoute({ i: target.i, j: target.j, d: route.at(-1) ?? fromD }, onward);
  if (!more?.length) return route;
  const out = [...route, ...more];
  out.onward = more.length;
  return out;
}

/**
 * The junction `steps` ahead of where `car` next has a choice, along its route — straight on past
 * the end of it. A chasing cop's U-turn is decided against this rather than against the junction
 * the car is about to reach: see `turnsRound`.
 */
export function junctionAhead(car, steps) {
  const from = planOrigin(car);
  let { i, j } = from;
  for (let k = 0; k < steps; k++) {
    const d = car.route?.[k] ?? car.route?.at(-1) ?? from.d;
    if (isXAxis(d)) i += dirSign(d); else j += dirSign(d);
  }
  return { i: Math.max(0, Math.min(GRID_I, i)), j: Math.max(northRow(), Math.min(GRID_J, j)) };
}

/**
 * How many legs a U-turn has to save before a chasing cop takes one — two, which is the lap round
 * the block. A leg is about what the brake, the swing and the pull-away cost, so one leg saved is
 * no better than driving on; and counted in legs rather than in road, the answer does not change as
 * the cop drives down the lane toward the window. Priced in road it broke even in the middle of the
 * lane — exactly where the window is — and the cop braked hard for a turn it was then told not to
 * take. See "It turns round in the road" in docs/traffic.md.
 */
const UTURN_LEGS = 2;

/**
 * Would a car on a lane get to `target` at least a lap sooner by turning round in the road (see
 * UTURN_SPEED in sim/traffic.js) than by driving on to the junction ahead? The route on from that
 * junction against the route from the one behind, facing the other way.
 */
export function turnsRound(car, target) {
  if (car.state !== 'drive' || !car.lane) return false;
  const from = cityNetwork().nodeById.get(car.lane.from);
  const ahead = findRoute({ i: car.i, j: car.j, d: car.d }, target);
  const round = findRoute({ i: from.gi, j: from.gj, d: opposite(car.d) }, target);
  return Boolean(round) && (!ahead || round.length + UTURN_LEGS <= ahead.length);
}

/**
 * The junction a car is crossing, if it could still be talked out of going straight over it.
 *
 * `planOrigin` above is right that a committed car cannot change its mind — but "committed" starts
 * at the hold line, and the first `leadIn` (STOP_SETBACK, 3.4) units of the arc are still straight
 * lane *in front of* the junction. The run-up is the same line whichever way the car goes on to
 * turn, so a straight-on crossing that has not reached the junction boundary can still be swapped
 * for a turn with nothing to see but the turn. Without this, a tap in that window planned from the
 * *next* junction and, when the rider was round the corner the taxi was about to pass, answered
 * with a lap: measured over 1,691 sampled taps landing in the window, half came back longer than
 * turning there would have been, by 2.4 legs each when they did. It reads to the player as the
 * router choosing to overshoot a corner the taxi was sitting right in front of.
 *
 * Null when there is nothing to reconsider — not mid-crossing, already turning, or past the
 * boundary. A route planned from here is a *proposal*: the swap happens in sim/traffic.js
 * (`lateTurn`), which can still refuse it (a left with oncoming traffic, a full exit lane).
 */
export function crossingOrigin(car) {
  if (car.state !== 'turn' || car.turn?.hand !== 'straight') return null;
  if (Math.min(car.turnT, 1) * car.turnLen >= car.leadIn) return null;
  return { i: car.i, j: car.j, d: car.d };
}

// --- How long a route takes ---------------------------------------------------
//
// The router costs a route in dimensionless weights; the fare system needs *seconds*, because a
// rider's deadline is now budgeted from the work their trip actually costs rather than being one
// flat number for everybody. These two constants are that conversion.
//
// The floor is arithmetic: a block is PITCH = 20 units and cruise is SPEED = 8.5 u/s, so a block
// at full speed is 2.353s. Nothing drives a whole trip at full speed — signals, cornering and
// queueing behind ambient traffic all take their cut — so both constants are *fitted* against
// measured trips by `tools/eta.mjs` rather than derived. Re-run it after any change to the signal
// model, the router weights or the car physics; a stale estimator makes every fare clock wrong in
// the same direction, which reads as the game being unfair rather than as a broken constant.
//
// A turn is charged separately because it is the part that doesn't scale with distance: a corner
// is taken at CORNER_SPEED (5.95, 70% of cruise) and its Bezier is longer than the 8-unit straight
// through the junction — a left is 15.4 against a straight's 11.4.
//
// Fitted by least squares over ~590 trips across 6 cities (`node tools/eta.mjs 100 6`): mean trip
// 4.81 blocks, 2.16 turns, 17.7s. Against that data the pair below scores MAE 4.30s and bias
// -0.21s — near enough unbiased, which is the property that matters, because a biased estimator
// tilts every clock in the game the same way.
//
// **Re-fitted twice while the river went in**, which is the case the instruction above was written
// for, and the second time is the more interesting one. The extra block row moved the mean trip
// 4.20 → 4.61 blocks. Then cutting the crossings from four to three moved it again, 4.61 → 4.81,
// and moved the *turns* more than the blocks: 2.07 → 2.16. That is the shape of a map you have to
// go round rather than through — a detour to a bridge is mostly corners.
//
// So a block keeps getting cheaper and a turn keeps getting dearer (3.28 → 3.11 → 2.94 and
// 1.30 → 1.38 → 1.55), which is exactly what a longer, twistier map looks like to a two-term
// estimator. Left alone the old pair carried a +0.26s bias, and a bias is the one error that
// matters here because it tilts every clock in the game the same way.
//
// **The 4.35s is not estimator slop, it is the city.** The same route driven twice differs by
// about that much depending on which signal phase the taxi meets and what it queues behind;
// worst observed miss was 26s on a 49.5s trip. No function of (blocks, turns) can do better than
// that variance, which is precisely why the deadline is `budget * pace(d)` and not `budget`:
// slack is what pays for the traffic you happen to get, and shrinking it is what makes the game
// harder.
export const SEC_PER_BLOCK = 2.94;
export const SEC_PER_TURN = 1.55;

/**
 * How many of a route's steps change direction — the turns, as opposed to going straight through.
 *
 * Counted against the heading the car arrives on, so a route whose very first step turns is
 * charged for it. This is the same distinction `car.state === 'turn'` famously does *not* make
 * (it covers going straight through a junction too); here only a real change of direction counts.
 */
export function countTurns(route, fromDir) {
  let turns = 0;
  let prev = fromDir;
  for (const d of route) {
    if (d !== prev) turns += 1;
    prev = d;
  }
  return turns;
}

/**
 * What a river crossing costs over a plain block: the sandbar's strip of land at each end of the bridge
 * (`BANK_LAND`), at the pace a block is driven. Left out, the estimate's bias went from -1.64 s to -2.32
 * and the soak's perfect player from a median of 7 fares to 4; with it they are -1.42 and 6. Nothing
 * without the sandbar.
 */
export const SEC_PER_CROSSING = (2 * BANK_LAND * SEC_PER_BLOCK) / PITCH;

/** How many times `route` crosses the river, set off from junction row `j`. */
export function countCrossings(route, j) {
  const row = riverRow();
  if (row === null) return 0;
  let at = j;
  let n = 0;
  for (const d of route) {
    if (isXAxis(d)) continue;
    const next = at + dirSign(d);
    if (Math.min(at, next) === row) n += 1;
    at = next;
  }
  return n;
}

/** Estimated seconds to drive `route`, having arrived at junction row `fromJ` on heading `fromDir`. */
export const estimateSeconds = (route, fromDir, fromJ) =>
  route.length * SEC_PER_BLOCK + countTurns(route, fromDir) * SEC_PER_TURN
  + countCrossings(route, fromJ) * SEC_PER_CROSSING;

/**
 * Estimated seconds to drive from `from` through every stop in order, or null if any leg is
 * unreachable.
 *
 * The heading is carried forward rather than guessed: the last step of one leg's route *is* the
 * direction the car arrives on, so the next leg plans from a real state. That matters because
 * `legalExits` forbids U-turns — planning the second leg from the wrong heading can cost or save a
 * whole block, and this function's whole job is to be the number a deadline is set from.
 *
 * A stop the car is already heading at returns an empty route, which costs nothing and leaves the
 * heading alone. That is correct: it is the same junction.
 */
export function chainSeconds(from, stops) {
  let at = from;
  let total = 0;
  for (const stop of stops) {
    // A stop that names its lane (the bank rider's, see `bankApproach` in game/fares.js) is billed
    // for the drive the taxi will actually be sent on, lap of the block included.
    const route = stop.onto != null ? findRouteOnto(at, stop, stop.onto) : findRoute(at, stop);
    if (route === null) return null;
    total += estimateSeconds(route, at.d, at.j);
    at = { i: stop.i, j: stop.j, d: route.length ? route[route.length - 1] : at.d };
  }
  return total;
}

/** Every intersection on the grid, as {i, j}. */
export function allIntersections() {
  const out = [];
  for (let i = 0; i <= GRID_I; i++) {
    for (let j = 0; j <= GRID_J; j++) out.push({ i, j });
  }
  return out;
}
