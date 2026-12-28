import { DIR, GRID_I, GRID_J, PITCH, dirSign, isXAxis, nodeX, nodeZ } from '../city/grid.js';
import { SLAB_X, SLAB_Z } from '../city/ground.js';
import { cityNetwork } from '../city/roadnet.js';
import { SPAWN_CLEARANCE } from '../sim/traffic.js';
import { contact, touching } from '../sim/collisions.js';
import { SPOT_RANGE } from '../sim/police.js';
import {
  findRoute, findRouteOnto, planOrigin, junctionAhead, turnsRound, serviceLaneCost,
} from './route.js';
import { STAND_DOWN_RANGE, STAND_DOWN_TIMEOUT } from './robbery.js';
import { groundLineClear } from './sightline.js';

// The patrol cruiser: a police car that crosses town edge to edge, past the taxi, with its bar
// swinging gently red and blue, and comes after you if you boost in front of it.
//
// **It used to be a siren run.** A scripted car crossed the map on a rail with its bar going and
// every light on its road held green, and boosting within a block of it ended the run on the spot.
// Two rounds of feedback moved it here. The first: being busted on sight is a rule firing, not a
// chase, so the cruiser now gives chase and can be outrun. The second: a cop car blitzing through
// town with its siren on from the moment it appears is not a patrol — and a car that is always in
// pursuit mode has nothing to *change* when it spots you. So it drives as ordinary traffic with its
// bar swinging gently red and blue, and the hard strobe is what spotting you looks like. (It was
// dark at first; a playtest found it hard to spot before it had spotted you, so the swing is the
// telegraph.)
//
// **It is a car in traffic for the whole of its life**, the same kind a bank robbery brings (see
// "Cop cars in ambient traffic" in docs/traffic.md): it queues, stops at reds, yields, can be
// rammed, and — once chasing — overtakes and brake-checks. sim/police.js draws the cruiser's own
// mesh on it (`wear`), which is what makes this *the* patrol car rather than one more hatchback in
// police paint.
//
// The life of one patrol, a phase at a time:
//
//   off       waiting out a cooldown, which the difficulty ramp shortens (`setCooldownRange`)
//   patrol    crossing town, bar swinging gently red and blue: in at one edge of the map, past a
//             corner near the taxi, out at the opposite edge (see `enter`)
//   exiting   out of traffic, driving straight off the island and dissolving past the slab's
//             edge (`police.release`), then retired
//   chase     it spotted you: bar strobing, driving at you — ends caught, or lost
//   patrol    lost you: back to its bar swinging, crossing the rest of town on its way out — and
//             it can spot you again on the way (see `resume`)
//   leaving   a robbery started, or lost you under `resume: false` (`?standdown=classic`): bar
//             dark, driving off; retired once out of sight
//
// **Spotted** is the rule the old bust was: boost within SPOT_RANGE (one block) of it. What
// changed is what happens next.
//
//   - **Caught** — the cop touches the taxi (see TOUCH_SLACK). The run ends "Busted!", as it always
//     did; it just takes a cop actually getting to you now. The taxi ramming the cop on the pill is
//     not that: it is a bump, and buys RAMMED_GRACE.
//   - **Lost** — see ESCAPE_BLOCKS, or out of its sight for SIGHT_HOLD. The bar goes back to its
//     patrol swing and the cruiser carries on patrolling (`resumePatrol`).
//   - **Gone to ground** — the taxi pulls into the depot mid-chase (`hideout`). Lost, by another
//     door: the cop never saw it go in.

/**
 * The longest a patrol spends on the way *in*, in seconds, before it gives up on the corner near the
 * taxi and heads for its exit.
 *
 * A patrol is a crossing: in at one edge, past the taxi, out at the other (see `enter`). The taxi
 * keeps moving while the cop drives in, and the corner it is aimed at follows it (`cruise`), so a
 * taxi that happens to lead it around town could keep it on the in leg indefinitely. Past this it
 * carries on out. The ramp's cooldown between patrols (`difficulty.policeCooldown`, 16-30s falling
 * to 8-14s) is the other half of how often one is about.
 */
const PATROL_TIME = 25;

/**
 * How far from the taxi a patrol picks the next corner to drive to, in blocks.
 *
 * A crossing that ignored the taxi would pass it only by luck, so the in leg is routed through a
 * junction within this many blocks of it — not *at* the taxi, which would be a chase with its lights
 * off, but past it, which is where a patrol can be run into. Measured over 12 seeds with a taxi
 * rolling dice at junctions: at 2 blocks the crossing came within 40 units of it on 7, at 1 on 9.
 */
const PATROL_REACH = 1;

/**
 * How far ahead, in blocks, the taxi has to get before the cop gives up.
 *
 * Straight-line distance, two and a half blocks: 50 units, a little inside `LOST_RANGE` (56) — the
 * distance the robbery measured as "out of the picture" on a phone at play zoom — so the cop is at
 * the edge of the frame as it gives up. It was three (60) and reported as "a touch too hard": the
 * catches that decided it came *after* the tank ran out, the cop reeling in a taxi that had nearly
 * made it. The table below is why 2.5.
 *
 * Distance *between the two cars* rather than distance *driven*, on purpose. "Survive three blocks
 * of driving" would let a cop sitting on your bumper let you go, and would ask nothing of the
 * player but patience; this asks them to actually open a gap, which a boosting taxi can do and a
 * cruising one cannot.
 */
export const ESCAPE_BLOCKS = 2.5;
const ESCAPE_RANGE = ESCAPE_BLOCKS * PITCH;

/**
 * ...and for how long, in seconds. The gap has to *hold*: a taxi that pops clear and is caught
 * back up has not got away, and with the cop flooring it to close (PURSUIT_*) a single
 * frame over the line is exactly what a straight followed by a corner produces. Out of range the
 * clock runs; back inside it, it runs down at the same rate rather than resetting, so an escape
 * that was nearly made still counts for something. 2.5 at first; 1.5 alongside the shorter line.
 */
export const ESCAPE_HOLD = 1.5;

// Where those land, measured over sixteen staged chases per row with the taxi driving a route across
// town (not rolling dice at junctions — nobody plays like that, and a taxi that turns at random
// never reaches the overdrive band that is the real way out), boosting for the first N seconds of
// the chase and cruising after, a touch being the bust (TOUCH_SLACK):
//
//   | boost spent       | 3 blocks, 2.5s, lift 1.25 | 2.5 blocks, 1.5s, lift 1.15 (now)        |
//   |-------------------|---------------------------|------------------------------------------|
//   | none              | 16/16 caught              | 15/16 caught, median 7.5s                |
//   | 3s                | 3/16 lost                 | 4/16 lost                                |
//   | 5s (a third tank) | 5/16 lost                 | 8/16 lost, median 4.8s — the coin flip    |
//   | 8s                | 9/16 lost (at 1.25 & 1.5s)| 13/16 lost                               |
//   | 15s (full tank)   | 14/16 lost                | 14/16 lost, median 6.2s                  |
//
// The two full-tank catches are both at 0.6s: taxis staged boosting straight into the cop's side.
// Before the catch-up and the hold, a taxi on the pill lost the cop in a median 4.2s on 5s of boost,
// the same as on 15 — the blip that was reported. The tank decides it.

/**
 * The other way to lose it: out of the cop's sight, in seconds. The line from the cop to the taxi
 * crossing a block (`groundLineClear` in game/sightline.js, at SIGHT_Y) runs this clock; back in
 * sight it runs down at the same rate, as the escape clock does, so a glimpse across a junction does
 * not wipe out a getaway that was nearly made.
 *
 * Distance alone could not reward the thing a chase in a grid city is actually about — turning off
 * where the cop cannot see you go. A taxi a block and a half ahead round two corners was as caught
 * as one a block and a half ahead down a straight road. With this, breaking the line is a second
 * way out, and one that does not need the tank: it needs corners.
 *
 * Long enough that a cop *on your tail* never trips it. Every corner the taxi takes breaks the line
 * until the cop rounds the same one, and a cop that is going to catch the taxi anyway is still out
 * of sight for a median ~2s at some point in the chase — mostly held at a red round the corner the
 * taxi just took. Swept over sixteen staged chases per cell, as ESCAPE_HOLD's table, with the city
 * built and occluding; "across" drives a route over town, "zigzag" turns at every junction:
 *
 *   | hold      | across, off pill  | across, full tank | zigzag, off pill | zigzag, full tank |
 *   |-----------|-------------------|-------------------|------------------|-------------------|
 *   | none      | 16/16 caught      | 15/16 lost        | 16/16 caught     | 14/16 caught      |
 *   | 2.5s      | 9/16 caught       | 15/16 lost        |                  |                   |
 *   | 3.5s      | 13/16 caught      | 15/16 lost        | 9/16 caught      | 7/16 lost         |
 *   | 4.5s (now)| 14/16 caught      | 15/16 lost        | 11/16 caught     | 7/16 lost         |
 *   |  + search | 14/16 caught      | 15/16 lost        | 12/16 caught     | 9/16 lost         |
 *   | 6s        | 15/16 caught      | 15/16 lost        | 14/16 caught     | 4/16 lost         |
 *
 * The right-hand column is the point: a taxi that corners hard used to be caught on a full tank
 * whatever it did, because turning keeps it near the cop. At 2.5s a cruising taxi got away nearly
 * half the time, which ends "off the pill you get caught"; 4.5s keeps that and still pays corners.
 * The rows above it were a cop that steered at the taxi while blind; "+ search" is the cop driving
 * to where it last saw the taxi instead (`steer`), re-swept at 4.5s (3.5s: 10/16 caught off the
 * pill zigzagging, 10/16 lost on a full tank; 6s: 14/16 and 5/16), so the hold stayed.
 */
export const SIGHT_HOLD = 4.5;

/**
 * The height the sightline is drawn at: a driver's eye, a little under the cabin top (2.07). High
 * enough that a hedge, a bench or a bollard does not hide a car, low enough that a building's ground
 * floor does. Lanes are clear of the height field at any height (measured: 0 on every centreline).
 */
const SIGHT_Y = 1.6;

/**
 * The catch-up: how far behind the cop has to be before it starts flooring it, and where it is
 * flat out — `car.pursuit`, 0..1, which lifts its ceiling by PURSUIT_LIFT in sim/traffic.js.
 *
 * Reported from play without it: boost past a patrol and the chase was a blip — "Pull over!" came
 * and went and the car might never be on screen, because a cop at 21.7 u/s is slower than the pill
 * and the gap only ever grew. Close in, it drives at an ordinary chasing cop's pace, so a taxi off
 * the pill still meets the same car it always did; a block and more back, it is the fastest thing
 * on the road short of the overdrive band.
 */
const PURSUIT_FROM = 14;
const PURSUIT_FULL = 34;

/**
 * How a cop catches the taxi under `?capture=classic`: it touches it. (By default the touch has to
 * be a pin — see PIN_HOLD — and a ram at speed is a hit.) Rammed from behind or sideswiped on a pass — any
 * contact of the cop's making, and that is the arrest. A taxi that drives into the cop on the pill is
 * the exception: that is a bump (RAMMED_GRACE). Off the pill even that is the arrest.
 *
 * It used to be a meter: a cop within 8 units for a second of a stopped taxi, or two of a moving
 * one. Reported from play as the fail state being soft — a cop sitting a car length back and filling
 * a bar is not being caught, it is a timer. A chasing patrol now drives *into* the taxi rather than
 * queueing behind it (`ram`, RAM_GAP in sim/traffic.js), so the cop on your bumper is exactly the
 * thing that ends the run.
 *
 * `slack` because contact is resolved before this reads it: off boost sim/collisions.js shoves the
 * struck car out to the envelope every frame, so two cars that touched are sitting *at* it. 0.15 is
 * well under the 0.3 the ram gap drives into, and nowhere near a car passing in the next lane (the
 * envelope is 2.3; lanes are 4 apart).
 */
export const TOUCH_SLACK = 0.15;

/**
 * The longest a chase runs, in seconds, before the cop is called off anyway. A chase with neither
 * car able to reach the other — a cop stuck behind a jam, a taxi out of reach behind a closed road
 * — would otherwise hold the siren up for the rest of the run.
 */
const CHASE_MAX = 40;

/**
 * Seconds at the start of a handed-over chase in which a touch does not count and the cop does not
 * ram — see `pursueNearest`. The robbery's nearest cop can be sitting on the taxi's bumper on the
 * frame the robber gets out (the cut-offs and brake checks put it there on purpose), and a bust on
 * the very frame the chase is announced is a rule firing, not a chase: the same objection that
 * turned the old bust-on-sight into this module. A second and a half is the "Pull over!" bubble
 * going up and one boost press.
 */
const HANDOFF_GRACE = 1.5;

/**
 * The same grace after the taxi rams the cop on the pill, in seconds. A boosting hit on a cop is a
 * bump like any other car (sim/collisions.js) — HP off, the cop knocked or launched — and it is the
 * *taxi* driving into the cop, which is not the cop catching anybody. Without it the bump was a bust
 * one frame later: a boost within SPOT_RANGE spots a patrolling cop on the very frame of the hit,
 * the chase arms the touch, and the two cars are still in contact. The cop does not ram inside it
 * either, so a taxi that loses most of its speed to the hit has a moment to get going again. A cop
 * that drives into the taxi is still the arrest, and so is any touch off the pill.
 */
const RAMMED_GRACE = 1.5;

/**
 * A cop that sees the taxi running a fake siren (the shop's, game/fakesiren.js) is furious: spotted from
 * twice as far off, and for the rest of that chase both of the ways to lose it take twice as long. Being on
 * the taxi's tail when the light comes on counts as seeing it. It is what the siren costs, since on an
 * empty street it is only ever good news.
 */
const FAKE_SPOT = 2;
const FURY = 0.5;

// --- The capture model ------------------------------------------------------------------------
//
// One rule each way, the same for every cop in the game (Tyler, 2026-10-14: "hitting a cop is insta
// fail ... that sucks during the robbery where you wanna smash through roadblocks"):
//
//   - **Hitting a cop is hitting a car.** HP off by closing speed (sim/collisions.js), whoever
//     did the hitting. A fast enough hit is still the wreck; a roadblock is something to smash.
//   - **Busted is being stopped with a cop on you.** A chasing cop touching the taxi while it is
//     barely moving, for PIN_HOLD. A cop that rams a taxi still doing a speed is a hit, not a catch:
//     it costs HP, the cop drops back for RAM_BACKOFF, and it comes again.
//
// Before it there were three rules and the same blue car meant a different one in each place: a
// patrol cop's touch was "Busted!" at any speed, a boosted hit on *any* cop was the wreck whatever
// the HP (#466), and the robbery's cops could not arrest anybody at all. `?capture=classic` keeps them.
//
// The pin is deliberately not the meter this module had before contact became the catch (see
// TOUCH_SLACK): that one filled on a cop being *near* a slow taxi and read as a timer. This one
// needs the cop's bumper on the taxi *and* the taxi stuck — boxed in, rammed to a stop, nosed into
// a roadblock — and it is short.

/**
 * Under this speed, in u/s, a taxi a cop is touching is pinned. A third of ordinary cruise (8.5):
 * a taxi pulling away from a stop line is through it in well under a second, one shoved to a crawl
 * against a roadblock or held at a junction with a cop on its bumper is not.
 */
export const PIN_SPEED = 3;

/**
 * How long, in seconds, the pin has to hold. Long enough that a cop scraping past a taxi pulling out
 * of a junction is not an arrest, short enough that it is not the timer the old meter was. Unpinned,
 * the clock runs back down at the same rate, so a taxi that wriggles free for a moment is not let
 * off a pin it is about to be caught in again.
 */
export const PIN_HOLD = 0.75;

/**
 * After a ram at speed, how long the cop holds off before it may ram again, in seconds. It is also
 * stunned by the hit itself (the bump's knock, sim/collisions.js), so this is mostly the gap the
 * taxi gets to use.
 */
const RAM_BACKOFF = 1.5;

/**
 * The pin clock over a set of cops — the patrol's one, or a getaway's whole fleet (main.js).
 * `update` answers the cop that has made the arrest, or null.
 */
export function createPin(taxi) {
  let held = 0;
  return {
    get held() { return held; },
    reset() { held = 0; },
    update(dt, cops) {
      let on = null;
      if (!taxi.crashed && !taxi.staged && Math.abs(taxi.v) < PIN_SPEED) {
        for (const cop of cops) {
          if (!cop.crashed && touching(taxi, cop, TOUCH_SLACK)) { on = cop; break; }
        }
      }
      held = on ? held + dt : Math.max(0, held - dt);
      return on && held >= PIN_HOLD ? on : null;
    },
  };
}

/**
 * The ram that ends a run, read off the two cars before the cop is stopped: where they meet, the
 * normal from the cop into the taxi, and how hard the cop came in along it. main.js plays it as a
 * bump before the bust.
 */
export function ramOf(cop, taxi) {
  const seam = contact(cop, taxi);
  const rvx = Math.cos(cop.yaw) * cop.v - Math.cos(taxi.yaw) * taxi.v;
  const rvz = -Math.sin(cop.yaw) * cop.v + Math.sin(taxi.yaw) * taxi.v;
  return {
    x: seam.cx, z: seam.cz, nx: seam.nx, nz: seam.nz,
    closing: Math.max(0, rvx * seam.nx + rvz * seam.nz),
  };
}

/**
 * Pull the arresting cop up where it is. `roadblock` is the chosen stop the box-in already uses —
 * it rides the braking flag — and it is what keeps the cop from driving on into a taxi the traffic
 * model has stopped counting as a car in its lane.
 *
 * And it stops *here*, not after a braking distance. The bust freezes the taxi and flags it
 * crashed, and a crashed taxi drops out of sim/collisions.js, so nothing shoves the cop off it any
 * more: a ram arrives at up to 21 u/s, and braking from that at the ordinary rate carried the cop
 * straight through — measured over 30 staged catches, 20 ended 1.2–2.3 units deep, 2.3 being the
 * whole envelope, one car drawn on top of the other. The touch is the impact.
 */
export function holdArrest(cop) {
  cop.v = 0;
  cop.roadblock = Infinity;
  cop.pursuit = 0;
  cop.ram = false;
  cop.uturnWanted = false;
}

/**
 * @param rng      its own stream: where a patrol cruises, and the cooldowns between them
 * @param police   the cruiser's look (sim/police.js) — `wear`/`shed` the traffic car
 * @param traffic  the sim — `enterPolice`, `retirePolice`, `policeCars`
 * @param taxi     the player's car
 * @param blocked  `() => boolean` — true while a patrol may not start: a robbery is on, or its cops
 *                 are still driving off. Both share the cop fleet (see `leavePolice`)
 * @param onSpotted `(cop) => void` — the moment it lights up. main.js puts "Pull over!" over it
 * @param onCaught `(cop, ram) => void` — the run ends here: main.js plays the ram as a bump, stops
 *                 the taxi and raises "Busted!". `ram` is `{ x, z, nx, nz, closing }` — the seam,
 *                 the normal from the cop into the taxi, and the closing speed along it
 * @param capture  the capture model above: a touch at speed is a ram (`onRammed`), and the catch is
 *                 the pin. Off by default so the tools' patrol checks keep the rule they measured;
 *                 main.js turns it on unless `?capture=classic`
 * @param onRammed `(cop) => void` — under `capture`, the cop has just rammed a taxi still doing a
 *                 speed: main.js charges it as a hit (`strike` in sim/collisions.js)
 * @param resume   a cop that loses the taxi goes back on patrol (`resumePatrol`) rather than
 *                 standing down. Off by default so the tools' stand-down checks keep the rule they
 *                 measured; main.js turns it on unless `?standdown=classic`
 * @param slip     how fast the two escape clocks run up, 1 for an ordinary taxi (the chameleon paint)
 * @param onLost   `(cop) => void` — the taxi got away
 * @param onFurious `(cop) => void` — it has just seen the taxi running a fake siren (FURY)
 * @param onHid    `(cop) => void` — the taxi got away into the depot (`hideout`)
 */
export function createPatrol({
  rng, police, traffic, taxi, blocked = () => false, capture = false, resume = false, slip = () => 1,
  onSpotted = () => {}, onCaught = () => {}, onRammed = () => {}, onLost = () => {}, onFurious = () => {}, onHid = () => {},
}) {
  const pin = createPin(taxi);
  const state = {
    phase: 'off',
    /** This chase's cop has seen the taxi's fake siren — see FURY. */
    furious: false,
    /** Seconds until the next patrol comes in. The first is short: a run opens with a patrol due. */
    cooldown: rng.range(5, 12),
    cooldownRange: [16, 30],
    /** Seconds this patrol has been on its way in — see PATROL_TIME. */
    legTime: 0,
    /** 'in' — heading for a corner near the taxi — or 'out', heading for `exit`. */
    leg: 'in',
    /** Where it came onto the map and where it leaves it: junctions on opposite edges. */
    entry: null,
    exit: null,
    /** The grid direction that points off the map at `exit` — the way it drives out. */
    exitD: null,
    /** The traffic car, from the frame it enters to the frame it leaves. */
    cop: null,
    /** Seconds this chase has run. */
    elapsed: 0,
    /** Seconds left of HANDOFF_GRACE (a chase handed over from a robbery) or RAMMED_GRACE. */
    grace: 0,
    /** RAMMED_GRACE owed by a ram this frame, spent by the next `update` — see `rammed`. */
    rammedGrace: 0,
    /** The escape clock, in seconds of the taxi ESCAPE_BLOCKS clear — see ESCAPE_HOLD. */
    clear: 0,
    /** The other escape clock, in seconds of the taxi out of the cop's sight — see SIGHT_HOLD. */
    unseen: 0,
    /** Where a cop that has lost sight of the taxi is driving: where it last saw it — see `steer`. */
    searchAt: null,
    /** Seconds since it started leaving — see STAND_DOWN_TIMEOUT. */
    standingDown: 0,
    /** Tallies, for the tools. */
    patrols: 0,
    spotted: 0,
    caught: 0,
    lost: 0,
    hid: 0,
    /** Rams at speed under `capture` — hits, not catches. */
    rams: 0,
  };

  // Where the chase was last aimed. Keyed on its endpoints and left alone in between — re-planning
  // a route every frame stalls a car at its junction (see CLAUDE.md), which the robbery found out
  // the same way.
  let aimedAt = null;

  const gap = (cop) => Math.hypot(cop.x - taxi.x, cop.z - taxi.z);
  const inSight = (cop) => groundLineClear(cop.x, cop.z, taxi.x, taxi.z, SIGHT_Y);
  const clampI = (i) => Math.max(0, Math.min(GRID_I, i));
  const clampJ = (j) => Math.max(0, Math.min(GRID_J, j));
  const routeTo = (cop, target) => {
    const route = findRoute(planOrigin(cop), target, serviceLaneCost);
    if (route?.length) { cop.route = route; cop.routeConsumed = false; }
    return Boolean(route?.length);
  };

  /**
   * An exit on the edge at `edge` (an i if `acrossI`, else a j), as near `along` the other axis as
   * there is one: a junction with a street running into it from inside town, pointed off the map.
   * Not every edge junction has one — on the 6 × 7 map no street runs from (1, 6) to the ring at
   * (0, 6), for one — and a patrol sent to an exit with no exit lane never leaves: `headOut` cannot route onto
   * it, `crossOut` sends it back, and it laps that corner for good. The probe found it there on
   * one seed in eight.
   */
  function openExit(acrossI, edge, along) {
    const last = (acrossI ? GRID_J : GRID_I) - 1;
    const d = acrossI ? (edge === GRID_I ? DIR.PX : DIR.NX) : (edge === GRID_J ? DIR.PZ : DIR.NZ);
    const net = cityNetwork();
    const at = (k) => (acrossI ? { i: edge, j: k } : { i: k, j: edge });
    const from = Math.max(1, Math.min(last, along));
    for (let off = 0; off <= last; off++) {
      for (const k of off ? [from - off, from + off] : [from]) {
        if (k < 1 || k > last) continue;
        const exit = at(k);
        if (net.laneByGrid(d, exit.i, exit.j)) return { exit, exitD: d };
      }
    }
    return { exit: at(from), exitD: d };
  }

  /**
   * Come onto the map at one edge, bound for the opposite one.
   *
   * It used to come in as a robbery's cop does, off screen and as near the taxi as that allows,
   * which puts it anywhere a street runs just outside the frame — reported as the cruiser "popping
   * out mid city". A patrol is a car *passing through*: it enters on the edge of the island furthest
   * from the taxi across one axis of the map, level with the taxi on the other, and leaves by the
   * opposite edge. Level with the taxi so the crossing is one that can meet it, and `cruise` routes
   * the in leg through a corner near it; the exit is anywhere along the far side but its two
   * corners, which have no street carrying on off the island to drive out along.
   */
  function enter() {
    const acrossI = rng.chance(0.5);
    const entry = acrossI
      ? { i: taxi.i > GRID_I / 2 ? 0 : GRID_I, j: clampJ(taxi.j + rng.int(-1, 1)) }
      : { i: clampI(taxi.i + rng.int(-1, 1)), j: taxi.j > GRID_J / 2 ? 0 : GRID_J };
    const { exit, exitD } = openExit(acrossI,
      acrossI ? GRID_I - entry.i : GRID_J - entry.j,
      acrossI ? rng.int(1, GRID_J - 1) : rng.int(1, GRID_I - 1));
    // `enterPolice` ranks lanes by distance to the point it is handed and never places one in
    // frame (SPAWN_CLEARANCE), so the car arrives on a road at that edge junction or next to it.
    if (!traffic.enterPolice(1, { x: nodeX(entry.i, entry.j), z: nodeZ(entry.i, entry.j) })) { state.cooldown = 3; return; }
    const cop = traffic.policeCars[traffic.policeCars.length - 1];
    cop.patrol = true;
    cop.siren = false;
    cop.chase = 0;
    cop.route = [];
    police.wear(cop, traffic);
    police.setBar('patrol');
    state.cop = cop;
    state.phase = 'patrol';
    state.leg = 'in';
    state.legTime = 0;
    state.entry = entry;
    state.exit = exit;
    state.exitD = exitD;
    state.patrols += 1;
    cruisingTo = null;
  }

  // The corner the patrol is cruising to. Kept so a stale one can be dropped — see `cruise`.
  let cruisingTo = null;

  /**
   * The in leg: head for a corner near the taxi, and re-pick it if the taxi has since left. The re-aim is keyed on the target falling out of reach rather than done every frame
   * (see `aimedAt`), and it is not optional: a corner picked near where the taxi *was* can be a
   * six-leg route away, and the probe's patrol spent three quarters of its visit more than three
   * blocks off a taxi that simply drove on.
   */
  function cruise(cop) {
    const stale = cruisingTo && Math.max(
      Math.abs(cruisingTo.i - taxi.i), Math.abs(cruisingTo.j - taxi.j)) > PATROL_REACH + 1;
    if (cop.route?.length && !stale) return;
    // Out of road with a corner already picked is arriving at it: the in leg is done.
    if (!cop.route?.length && cruisingTo && !stale) { headOut(cop); return; }
    // The nearest of a few, by route rather than by grid: a cop heading away from a corner cannot
    // U-turn, so the first corner that merely *routes* was a six-leg lap round the far side of town
    // often enough to matter.
    let best = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      const target = {
        i: clampI(taxi.i + rng.int(-PATROL_REACH, PATROL_REACH)),
        j: clampJ(taxi.j + rng.int(-PATROL_REACH, PATROL_REACH)),
      };
      const route = findRoute(planOrigin(cop), target, serviceLaneCost);
      if (route?.length && (!best || route.length < best.route.length)) best = { target, route };
    }
    if (!best) return;
    cop.route = best.route;
    cop.routeConsumed = false;
    cruisingTo = best.target;
  }

  /** On the exit lane: the street running into the ring at `exit`, heading off the map. */
  const onExitLane = (cop) => cop.d === state.exitD && cop.i === state.exit.i && cop.j === state.exit.j;

  /**
   * The out leg: onto the street that runs into the ring at the exit, pointed off the map — a lane
   * rather than the junction (`findRouteOnto`), because a cop that reached the exit along the ring
   * has nowhere straight on to go. A car already on it has nothing to route.
   */
  function headOut(cop) {
    state.leg = 'out';
    if (onExitLane(cop)) { cop.route = []; return; }
    const route = findRouteOnto(planOrigin(cop), state.exit, state.exitD, serviceLaneCost);
    if (route?.length) { cop.route = route; cop.routeConsumed = false; }
    else routeTo(cop, state.exit);
  }

  /**
   * On the out leg: drive off the map once it sets off across the ring.
   *
   * It leaves the traffic model at its hold line, the frame its state flips to `turn` — the ring is
   * give-way, so that is the frame the ring has been judged clear — and `police.release` carries the
   * cruiser straight on, across the ring and off the asphalt, dissolving only past the slab's edge.
   * It used to dissolve *at* the exit junction, which is on the ring and in frame whenever the camera
   * is near that side of town: reported as the patrol "fading out mid city".
   */
  function crossOut(cop) {
    if (onExitLane(cop)) {
      if (cop.state === 'turn' && traffic.retirePolice(cop)) {
        police.release(state.exitD, (isXAxis(state.exitD) ? SLAB_X : SLAB_Z) / 2);
        state.cop = null;
        state.phase = 'exiting';
      }
      return;
    }
    // Out of route short of the exit lane — the router's last turn is behind it and the dice took
    // it somewhere else. Point it back.
    if (!cop.route?.length) headOut(cop);
  }

  /**
   * The junction to send a chasing cop to: the one the taxi is driving into, or — if the cop is
   * already heading into that one itself, the stern chase on the taxi's own road — the one after
   * it, along the taxi's route or, with no route, straight on. A route to the junction you are
   * already driving into is empty, and a cop with an empty route rolls the ordinary dice at the
   * junction and wanders off the taxi's tail a beat before it turns.
   */
  function aimFor(cop, quarry = sighting()) {
    const at = { i: quarry.i, j: quarry.j };
    const origin = planOrigin(cop);
    if (origin.i !== at.i || origin.j !== at.j) return at;
    if (isXAxis(quarry.d)) at.i += dirSign(quarry.d); else at.j += dirSign(quarry.d);
    return { i: clampI(at.i), j: clampJ(at.j) };
  }

  /**
   * What the cop knows about the taxi right now: the junction it is driving into, the way it means
   * to leave it, and the junction after that. Taken every frame the cop can see it, and kept as
   * `lastSeen` for the frames it cannot.
   */
  const sighting = () => ({
    i: taxi.i,
    j: taxi.j,
    d: taxi.state === 'turn' && taxi.dOut != null ? taxi.dOut : (taxi.route?.[0] ?? taxi.d),
    ahead: junctionAhead(taxi, 1),
  });

  /**
   * Where the cop last saw the taxi, and where that sends it while it cannot — see `steer`. null
   * outside a chase.
   */
  let lastSeen = null;
  /** Whether a blind cop has got to `state.searchAt`. */
  let searched = false;

  /**
   * Would turning round in the road get the cop to the taxi sooner than driving on? That is the
   * taxi that has just boosted past it the other way, and the cop U-turns after it (`uturnWanted`,
   * see UTURN_SPEED in sim/traffic.js) rather than driving on to lap the block — which is all the
   * router can offer a car facing away from its target, and reads as a cop that has not seen you.
   *
   * Asked of the router rather than of the geometry. The first cut asked whether the taxi was
   * behind the cop on the same road, heading away, and it lapsed within half a second on most
   * staged chases: a taxi boosting past turns off at the junction behind the cop, and is then on
   * another road — exactly where a real cop still turns round to follow it.
   *
   * **In legs, and only for a saving of two** — which is the lap. The second cut priced each side in
   * road (the lane left to drive plus the legs beyond, the U-turn charged a block) and flip-flopped:
   * the two sides differ by a leg as often as not, and then they break even in the middle of the
   * lane, which is exactly where the U-turn window is. The cop braked hard for the turn and was
   * told to drive on as it arrived, over and over — no U-turn, and a chase that lost a second at a
   * time to it (over the probe's 30 staged chases a full tank's median getaway fell from 6.0s to
   * 5.8s, most of it on chases that never turned round at all). A leg saved is about what the brake,
   * the swing and the pull-away cost; two is the lap, and does not change as the cop drives down
   * the lane.
   *
   * Measured on those 30 chases once the target was the junction after next: 4 turn round, each of
   * them catching the taxi sooner or keeping up with it longer, and no chase that did not turn
   * changed at all. A taxi off the pill is caught in a median 6.6s rather than 7.6s; a full tank
   * still gets away in 6.0s.
   */
  let turnRoundKey = null;
  let turnRoundAnswer = false;
  /** Chase time of the last U-turn, and how long before another — see `turnRound`. */
  let turnedAt = -Infinity;
  const UTURN_SETTLE = 4;
  function turnRound(cop) {
    if (cop.state !== 'drive' || cop.uturn || !cop.lane) return false;
    // Not twice running: a cop that has just come round and is asked to go back reads as lost.
    if (state.elapsed - turnedAt < UTURN_SETTLE) return false;
    // Where the taxi is *going*: the junction after the one it will next choose at, along its route
    // or straight on. Aimed at the next one alone, a taxi about to turn onto the cop's road behind
    // it counted as behind the cop — which turned round, and then wanted to turn back once the
    // taxi had come round the corner after it.
    const target = lastSeen?.blind ? lastSeen.ahead : junctionAhead(taxi, 1);
    const key = `${cop.lane.id}|${target.i},${target.j}`;
    if (key !== turnRoundKey) {
      turnRoundKey = key;
      turnRoundAnswer = turnsRound(cop, target);
    }
    return turnRoundAnswer;
  }

  /**
   * In sight, the cop drives at the taxi: the junction it is going into, re-aimed whenever that
   * changes. Out of sight (SIGHT_HOLD) it drives at where it **last saw** the taxi — that junction,
   * or the one after it along the way the taxi was heading if the cop is already going into it — and
   * once it has got there it has nothing left to go on, so it drops its route and takes the ordinary
   * dice at the next junction: a cop looking for you. It used to steer at where the taxi *was* the
   * whole time it was blind, which made breaking the line a timer rather than a hiding place; now a
   * taxi that turns off out of sight is not followed round the corner unless the cop guesses it.
   *
   * The plan is keyed on the sighting and left alone in between (see `aimedAt`). A blind cop
   * re-plans only to the same spot — after a U-turn, which leaves it with no route — never past it,
   * or it would turn round at the spot and drive back to it.
   */
  function steer(cop, seen) {
    // Never while it is out overtaking the taxi: the pass was only offered because this route
    // carried straight on (sim/traffic.js), and a re-aim mid-manoeuvre hands it a turn from the
    // oncoming lane. Same rule as the robbery's.
    if (seen) {
      lastSeen = sighting();
      state.searchAt = null;
      const key = `${taxi.i},${taxi.j},${taxi.route?.[0] ?? ''}`;
      if (key === aimedAt && cop.route?.length) return;
      if (cop.pass > 0) return;
      routeTo(cop, aimFor(cop));
      aimedAt = key;
      return;
    }
    const key = `blind:${lastSeen.i},${lastSeen.j},${lastSeen.d}`;
    if (key !== aimedAt) {
      if (cop.pass > 0) return;
      lastSeen.blind = true;
      state.searchAt = aimFor(cop, lastSeen);
      searched = false;
      routeTo(cop, state.searchAt);
      aimedAt = key;
      return;
    }
    if (searched || cop.route?.length || cop.pass > 0) return;
    const origin = planOrigin(cop);
    if (origin.i === state.searchAt.i && origin.j === state.searchAt.j) { searched = true; return; }
    routeTo(cop, state.searchAt);
  }

  /** Lights on, and after the taxi. */
  function spot(cop, grace = 0) {
    pin.reset();
    cop.siren = true;
    police.setBar('strobe');
    cop.chase = 1;
    cop.ram = grace <= 0;
    cop.route = [];
    state.phase = 'chase';
    state.furious = false;
    state.elapsed = 0;
    state.clear = 0;
    state.unseen = 0;
    state.grace = grace;
    state.spotted += 1;
    aimedAt = null;
    turnedAt = -Infinity;
    steer(cop, true);
    onSpotted(cop);
  }

  /**
   * Done here: bar dark, chase off, routed to the corner of the map furthest from the taxi. The
   * robbery's stand-down, for one car — see `stop` in game/robbery.js for why each line is there
   * (and why "routed out" rather than "unrouted").
   */
  function leave(cop) {
    cop.siren = false;
    police.setBar('off');
    cop.chase = 0;
    cop.pursuit = 0;
    cop.ram = false;
    cop.roadblock = 0;
    cop.uturnWanted = false;
    cop.route = [];
    routeTo(cop, { i: taxi.i > GRID_I / 2 ? 0 : GRID_I, j: taxi.j > GRID_J / 2 ? 0 : GRID_J });
    state.phase = 'leaving';
    state.standingDown = 0;
    state.searchAt = null;
    aimedAt = null;
  }

  /**
   * Lost you, and back to work: bar swinging again, the chase flags down, and on the out leg of a
   * crossing to an exit on the far side of town from the taxi — so it can run into you again, and
   * spot you if you boost near it, but it is not hunting.
   *
   * It used to stand down instead (`leave`, still what `?standdown=classic` and a robbery get): bar
   * dark, routed off to the far corner, gone once out of sight. Tyler, 2026-10-15: "it seems to be
   * like a dead patrol car" — a cop car rolling round town with its lights out reads as broken, not
   * as a cop that has given up, and the radio line it says under `?copchat=classic` was already
   * "Resuming patrol."
   *
   * Why the out leg rather than the in leg: the in leg is routed to a corner within a block of the
   * taxi (`cruise`), which straight after a loss is a cop driving back to the taxi it just lost —
   * a second chase, not a patrol. The exit is re-picked because the one it came in with can be
   * anywhere relative to where the chase left it: it carries on away from the taxi, along whichever
   * axis it is further off it, and leaves by that edge.
   */
  function resumePatrol(cop) {
    leave(cop);
    cop.route = [];
    const acrossI = Math.abs(cop.i - taxi.i) >= Math.abs(cop.j - taxi.j);
    const { exit, exitD } = acrossI
      ? openExit(true, cop.i >= taxi.i ? GRID_I : 0, cop.j)
      : openExit(false, cop.j >= taxi.j ? GRID_J : 0, cop.i);
    state.exit = exit;
    state.exitD = exitD;
    police.setBar('patrol');
    state.phase = 'patrol';
    headOut(cop);
  }

  /** The arrest: the cop pulls up on the spot and the run ends "Busted!" (main.js). */
  function catchTaxi(cop) {
    state.caught += 1;
    // Read before the stop below zeroes the cop.
    const ram = ramOf(cop, taxi);
    holdArrest(cop);
    pin.reset();
    state.phase = 'arrest';
    onCaught(cop, ram);
  }

  /** Off the road, and the cooldown to the next one starts. */
  function retire() {
    state.cop = null;
    state.phase = 'off';
    state.cooldown = rng.range(state.cooldownRange[0], state.cooldownRange[1]);
    police.shed();
  }

  /** Take the cop off the map once it is out of sight — `driveOff` in game/robbery.js, for one car. */
  function driveOff(cop, dt) {
    state.standingDown += dt;
    const bar = state.standingDown >= STAND_DOWN_TIMEOUT ? SPAWN_CLEARANCE : STAND_DOWN_RANGE;
    if (gap(cop) < bar) {
      // Out of route and still in sight: point it at the edge again, or it rolls dice.
      if (!cop.route?.length) {
        routeTo(cop, { i: cop.i > GRID_I / 2 ? 0 : GRID_I, j: cop.j > GRID_J / 2 ? 0 : GRID_J });
      }
      return;
    }
    if (traffic.retirePolice(cop)) retire();
  }

  /**
   * @param boosting  the taxi's Loco Mode is engaged — the one thing a patrol reacts to
   */
  function update(dt, { boosting = false } = {}) {
    // Owed by a ram in this frame's collision pass, and good for this frame only.
    const rammedGrace = state.rammedGrace;
    state.rammedGrace = 0;
    if (state.phase === 'off') {
      if (blocked()) return;
      state.cooldown -= dt;
      if (state.cooldown <= 0) enter();
      return;
    }

    // Driving off the island with no traffic car under it. Retired once it has dissolved.
    if (state.phase === 'exiting') {
      if (!police.state.loose || police.state.loose.done) retire();
      return;
    }

    const cop = state.cop;
    // Gone out from under us — wrecked by a ram (which is the end of the run), or the fleet cleared.
    if (!cop || (cop.crashed && !cop.flat) || !cop.police) { retire(); return; }
    // Under the monster wheels (game/rollover.js): it carries on where it left off once it is up again.
    if (cop.flat) return;
    if (state.phase === 'arrest') return;
    if (taxi.crashed) return;   // the run is ending; leave the scene as it is for the shot

    const near = gap(cop);
    const sees = boosting && near <= SPOT_RANGE * (taxi.fakeSiren ? FAKE_SPOT : 1) && !taxi.staged;

    if (state.phase === 'patrol') {
      // A robbery wants the streets: stand the patrol down rather than have a dark cop car
      // wandering through a getaway it takes no part in.
      if (blocked()) { leave(cop); return; }
      if (sees) { spot(cop, rammedGrace); return; }
      if (state.leg === 'in') {
        state.legTime += dt;
        if (state.legTime > PATROL_TIME) headOut(cop);
        else cruise(cop);
      }
      if (state.leg === 'out') crossOut(cop);
      return;
    }

    if (state.phase === 'leaving') {
      driveOff(cop, dt);
      return;
    }

    // --- chase
    state.elapsed += dt;
    if (rammedGrace > state.grace) {
      state.grace = rammedGrace;
      cop.ram = false;
    }
    const seen = inSight(cop);
    if (seen && taxi.fakeSiren && !state.furious) { state.furious = true; onFurious(cop); }
    const slips = slip() * (state.furious ? FURY : 1);
    steer(cop, seen);
    // Asked every frame, so it lapses the moment the taxi turns off. The U-turn re-plans nothing
    // itself: it leaves the cop with no route, and `steer` above picks that up next frame.
    if (cop.uturn) turnedAt = state.elapsed;
    cop.uturnWanted = turnRound(cop);
    cop.pursuit = Math.max(0, Math.min(1, (near - PURSUIT_FROM) / (PURSUIT_FULL - PURSUIT_FROM)));
    if (state.grace > 0) {
      state.grace -= dt;
      cop.ram = state.grace <= 0;
    }
    if (capture) {
      // A ram at speed is a hit: charged by main.js, and the cop backs off before it tries again.
      if (state.grace <= 0 && Math.abs(taxi.v) >= PIN_SPEED && touching(taxi, cop, TOUCH_SLACK)) {
        state.rams += 1;
        state.grace = RAM_BACKOFF;
        cop.ram = false;
        onRammed(cop);
        if (taxi.crashed) return;   // that hit was the last of the HP — the wreck, not a bust
      }
      if (pin.update(dt, state.grace <= 0 ? [cop] : []) === cop) {
        catchTaxi(cop);
        return;
      }
    } else if (state.grace <= 0 && touching(taxi, cop, TOUCH_SLACK)) {
      catchTaxi(cop);
      return;
    }
    state.clear = near > ESCAPE_RANGE ? state.clear + dt * slips : Math.max(0, state.clear - dt);
    state.unseen = seen ? Math.max(0, state.unseen - dt) : state.unseen + dt * slips;
    if (state.clear >= ESCAPE_HOLD || state.unseen >= SIGHT_HOLD || state.elapsed > CHASE_MAX) {
      state.lost += 1;
      if (resume) resumePatrol(cop);
      else leave(cop);
      onLost(cop);
    }
  }

  // What a patrol starts a run as, for `reset`.
  const freshState = { ...state };

  return {
    state,
    update,
    /**
     * Start the run over on the same page (main.js `rerun`): the cruiser off the road whatever it
     * was doing, and a fresh opening cooldown drawn the way the first one was. The cooldown range is
     * the difficulty curve's and stays as main.js last pushed it.
     */
    reset() {
      if (state.cop) traffic.retirePolice(state.cop);
      police.shed();
      pin.reset();
      aimedAt = null;
      const range = state.cooldownRange;
      Object.assign(state, freshState, { cooldownRange: range, cooldown: rng.range(5, 12) });
    },
    /**
     * How often a patrol comes round, as `[min, max]` seconds between them. Pushed in by main.js
     * off the difficulty curve; takes effect from the *next* draw, so a delivery landing does not
     * summon a cop on the spot.
     */
    setCooldownRange: ([min, max]) => { state.cooldownRange = [min, max]; },
    /**
     * Take over the nearest of `cops` as a chase: the robbery's getaway is over, the robber is out,
     * and one of the cars that was after them comes after the taxi instead (game/robbery.js,
     * `handOff`). From here it is an ordinary patrol chase — the strobe, "Pull over!", caught on a
     * touch or lost ESCAPE_BLOCKS out — which is the point: it is the rule the player already
     * knows, not a second one.
     *
     * Only a cop already inside ESCAPE_RANGE is taken. One further out has lost the taxi by this
     * module's own definition, and handing it a chase would have it give up a second and a half
     * later with a radio call about a car nobody saw. Answers the cop taken, or null.
     *
     * A cruiser still on the map from before the robbery (driving off — a robbery stands a patrol
     * down, see `blocked`) is taken off to make room: there is one cruiser mesh. By the end of a
     * getaway it has almost always gone on its own.
     */
    pursueNearest(cops) {
      if (taxi.crashed || taxi.staged || state.phase === 'chase' || state.phase === 'arrest') return null;
      let best = null;
      let bestD = ESCAPE_RANGE;
      for (const cop of cops) {
        if (cop.crashed || cop.staged || !cop.police) continue;
        const d = gap(cop);
        if (d < bestD) { best = cop; bestD = d; }
      }
      if (!best) return null;
      if (state.cop) {
        if (!traffic.retirePolice(state.cop)) return null;
        retire();
      }
      best.patrol = true;
      police.wear(best, traffic, { fade: false });
      state.cop = best;
      spot(best);
      state.grace = HANDOFF_GRACE;
      best.ram = false;
      return best;
    },
    /**
     * The taxi has just rammed `cop` on the pill — a bump, not an arrest (see RAMMED_GRACE). Called
     * from the collision pass, which runs before `update` in the same frame. Anything but the
     * patrol's own cop is ignored: a robbery's cops never bust anybody.
     */
    rammed(cop) {
      if (cop === state.cop) state.rammedGrace = RAMMED_GRACE;
    },
    /**
     * The taxi has just pulled into the depot (main.js, the frame the opening takes it off the
     * road at the driveway): a chase in progress is called off as if the taxi had got clear —
     * back on patrol (`resumePatrol`), or under `?standdown=classic` bar dark, the cruiser routed
     * away, the cooldown to the next patrol starting once it is out of sight. Nothing else is touched: a crossing patrol carries on crossing, and one that is
     * already leaving keeps leaving. The arrest is past saving — the run is over. Answers whether
     * a chase was called off.
     *
     * It does not need to be told the taxi came back out. A staged taxi cannot be spotted (`sees`),
     * and once it is released it is fair game again, the same as any taxi near a patrol.
     */
    hideout() {
      if (state.phase !== 'chase' || !state.cop) return false;
      state.hid += 1;
      const cop = state.cop;
      if (resume) resumePatrol(cop);
      else leave(cop);
      onHid(cop);
      return true;
    },
    /**
     * `cop` has spun on the taxi's oil (game/oilslick.js): out of the chase for good. Bar dark, and once it
     * has collected itself it drives off the map rather than back on patrol, so it cannot spot the taxi
     * again round the next corner. Answers whether it was this patrol's, and chasing.
     */
    spunOut(cop) {
      if (cop !== state.cop || state.phase !== 'chase') return false;
      state.lost += 1;
      pin.reset();
      leave(cop);
      onLost(cop);
      return true;
    },
    /** Is a patrol after the taxi, or has it just lost it? The robbery waits for both. */
    busy: () => state.phase === 'chase' || state.phase === 'arrest',
  };
}
