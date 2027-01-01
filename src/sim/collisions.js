import {
  CAR_LEN, TRUCK_LEN, CIRCLE_R, circleOffsetOf, isLongBody, knockCar, shoveCar, KNOCK_TRAVEL,
  onDriftLaunch, hopProgress, DRIFT_LAUNCH_CLEAR, airborneHeight, onRamp,
} from './traffic.js';
import { TAXI_TAILPIPE_BACK } from '../geometry/taxi.js';
import { armored } from '../game/upgrades.js';

// Collision detection between the taxi and ambient cars. Deliberately narrow: only the taxi is
// checked — ambient-vs-ambient is kept apart by the lane bookkeeping and following-distance rules,
// so a global pairwise sweep would only ever fire on false positives (a car queued behind another
// at MIN_GAP is *almost* touching by design).
//
// Contact is resolved all the time; it is only *charged* while boosting. Outside Loco Mode the
// taxi drives itself by the same rules as everything else, and those rules are not tight against
// this envelope: the perfect-player harness (tools/autoplay.mjs, which never boosts) grazed a car
// once every ~100s over 56 simulated minutes — 34 contacts, every one in a junction, 23 of them two
// turn arcs brushing, at 5–12 u/s of closing speed, which `bumpDamage` would price at 17–25 HP.
// Charging those is a wreck every five minutes the player did nothing to cause. So off boost a
// contact is a shove and nothing else. Unresolved, the same contacts drove on through each other to
// 2.29 units deep; shoved, the worst is 0.20, with deliveries identical run for run. Bodies cannot
// pass through each other (a car knocked spinning into the taxi's path, a cop boxing it in after
// the cooldown lapses), and the only crash the player can have is one they pressed the button for.
//
// Bodies are approximated as a pair of circles per car, offset ±CAR_LEN/4 along the yaw axis.
// A full OBB SAT test would be more accurate at odd angles, but cars are axis-aligned almost all
// the time and the two-circle proxy is a few lines instead of a helper file.
//
// Radius 0.68·CAR_W puts the summed envelope at 2.31 units, comfortably wider than the 1.87 that
// 0.55 gave — at 0.55 cars glided through each other at odd angles and the mode produced almost
// no impacts at all.
//
// What that envelope catches has changed. It was tuned when a boosting taxi drove the road
// centreline: leaders sat 2 units to one side and oncoming traffic 2 to the other, so 2.31
// overlapped *every* straight-road encounter and Loco Mode was less a skill than a lottery over
// which car you died on. The taxi now weaves inside its own lane (see SWERVE_* in traffic.js) and
// tailgates at BOOST_GAP, so same-road traffic clears: a leader is ≥4.5 back, oncoming is a lane
// away at ~3.5 even at the weave's peak. What is left is what the player can read and avoid —
// cross traffic in a junction being run, and cars turning across the taxi's path. Measured over
// 18 minutes of continuous boosting, that took the crash rate from one every 9.7s to one every
// 25.1s. Ambient-vs-ambient never runs through here, so the width is safe for lane-following
// queues (MIN_GAP still gives ~1 unit of longitudinal clearance).
//
// Both constants now live in `traffic.js`. Not because they belong there — this is where they are
// used — but because the overtake has to *steer by* them, and this file already imports from that
// one. Two copies is two numbers that drift, and the copy that drifts is the one nobody runs: this
// detector would go on firing at its own width while the manoeuvre aimed itself at the other.

// --- Hit points ---------------------------------------------------------------
//
// The taxi can take a few hits before one wrecks it. `taxi.hp` is opt-in: main.js arms it at the
// start of a run, and a taxi without one keeps the old rule that the first contact is the wreck.
// That is deliberate — tools/lab.mjs and tools/probe.mjs measure Loco Mode by *when it first
// touches something*, and every number they have written down is in that currency.
//
// Damage is priced off the closing speed rather than a flat count, so the same button is riskier
// the harder it is leant on. Worked through against the speeds that actually happen, at 100 HP:
//   rear-ending a car at boost cruise (~19 against 8.5, closing ~10.5)   → 24, four of those
//   T-boning cross traffic at boost cruise (closing ~21)                   → 37, three
//   anything in the overdrive band (closing 30+)                           → 49–55, two
// so a clumsy tailgate is forgiven a few times and a red light run flat out is not.
export const TAXI_HP = 100;
const BUMP_BASE = 10;
const BUMP_PER_UNIT = 1.3;       // HP per u/s of closing speed
const BUMP_MIN = 12;
const BUMP_MAX = 60;
export const bumpDamage = (closing) =>
  Math.round(Math.max(BUMP_MIN, Math.min(BUMP_MAX, BUMP_BASE + closing * BUMP_PER_UNIT)));

// --- What kind of hit (Tyler, 2026-12-02: "a side swipe or glance vs a T-bone or rear end") ---
//
// Closing speed alone prices a mirror-clip on an oncoming car as a head-on: both are 30 u/s of
// closing at boost cruise, so both cost 49 HP. What separates them is how much of that closing is
// spent *into* the other car — along the contact normal — and how much slides past. So the hit is
// priced off `impact = closing · f²`, where f = |relative velocity · normal| / closing. Squared so a
// glance is cheap and a square hit is untouched. Measured off `penetration` against staged pairs
// (boost cruise 21.5 against 8.5 oncoming, 19 against 8.5 same way and crossing):
//   rear-end, dead centre          f 1.00   closing 10.5 → impact 10.5   24 HP (unchanged)
//   T-bone, anywhere on the door   f 0.90–1.00   20.8 → 17–21           32–37 (was 37)
//   head-on                        f 1.00   30.0 → 30.0                 49 (unchanged)
//   oncoming, half a car overlap   f 0.71   30.0 → 15                   30 (was 49)
//   oncoming, mirror clip          f 0.48   30.0 → 6.9                  19 (was 49)
//   overtake sideswipe, clip       f 0.49   10.5 → 2.5                   7 (was 24)
// The two-circle normal leans toward the struck car's axis on a square T-bone (see `bump`), which
// would be a reason not to trust it here — but it leans *along the relative velocity* there, since
// the crossing car's own speed is in it, so f stays 0.9+ wherever the nose lands.
//
// And a small hit is small. BUMP_MIN = 12 made a 2 u/s parking nudge cost as much as a 7 u/s one,
// which tap mode never felt — off the pill nothing is charged, and on it the taxi is never slow —
// but in Joystick mode the gas pill *is* Loco, so every nudge on the gas paid it. The base fades in
// over the first SOFT_IMPACT of impact instead, from GLANCE_MIN, and meets the old line there.
// `?hits=classic` prices off closing speed with the flat floor, as above.
const GLANCE_MIN = 4;
const SOFT_IMPACT = 6;           // u/s of impact by which the full BUMP_BASE applies
export const hitImpact = (closing, along) => (closing > 1e-6 ? along * along / closing : 0);
export const impactDamage = (impact) =>
  Math.round(Math.max(GLANCE_MIN, Math.min(BUMP_MAX,
    BUMP_BASE * Math.min(1, impact / SOFT_IMPACT) + impact * BUMP_PER_UNIT)));
// Under this much impact the hit is a glance and the taxi drives on at BUMP_KEEP rather than
// stopping dead (the bump stop, below). A rear-end at boost cruise is 10.5 and still stops it; the
// glances in the table above all come in under it.
const GLANCE_STALL = 8;          // u/s of impact

// A robo-taxi costs the taxi next to nothing (Tyler, 2026-12-31: "taxi should take minimal damage from ramming
// robos"): ramming them is how a shift with robo-taxis is won (game/shiftplan.js `streetFor`), and at 24 to 37 a hit
// three of them were the run.
export const ROBO_DAMAGE = 4;

// What a survivable hit does to the two cars. The taxi keeps under half its speed — enough that it
// visibly *hit* something, not so much that the pill is dead under the thumb.
//
// There used to be a grace period after a hit, and a rule that a car still reeling from one could
// not be touched. Both were there so the same contact was not charged every frame, and both did
// it by switching the collision off — so the taxi drove straight through a car it had just
// tapped. Contact is now resolved every frame and only *charged* once (REHIT, below).
const BUMP_KEEP = 0.45;
const STRUCK_STUN = 1.4;         // s a side-struck car sits on its brakes (sim/traffic.js `stun`)
// Headings closer than this (cosine) with the struck car in front is a rear-end, and the car is
// launched down its lane at LAUNCH × the taxi's arrival speed rather than stunned.
const REAR_END = 0.7;
const LAUNCH = 0.9;
// The shove, in u/s along the line between the two centres, and the slew in rad/s. Both capped
// again inside `knockCar`. The taxi's own recoil is a fraction of it and deliberately small: the
// player's car flying about is the player losing the road, which is a worse feeling than a dent.
const SHOVE_BASE = 2.5;
const SHOVE_PER_UNIT = 0.3;
const STRUCK_SPIN_BASE = 1.6;
const STRUCK_SPIN_PER_UNIT = 0.1;
const TAXI_RECOIL = 0.25;
const TAXI_SPIN = 0.9;
// A box truck outweighs the taxi, so a hit on one is shared out the other way round: everything
// the struck vehicle takes (the knock, the slew, a rear-end's launch) is divided by this, and
// everything the taxi takes (its recoil, its spin, the speed it loses) is multiplied by it. A
// rear-ended truck is launched at 0.36 of the taxi's speed while the taxi keeps 0.18 — still the
// taxi slower than the thing it hit, which is what separates the two, so it cannot be hit again
// the moment the contact lapses. Recoil and spin come out under KNOCK_MAX_V / KNOCK_MAX_SPIN.
const TRUCK_MASS = 2.5;
// While the taxi stays leaning on something — a truck or a car, boosting or not — it is held to this
// much over the other body's own speed along the contact rather than bulldozing it down the road.
// Anything is pushed at a crawl (`lean`, below).
const PUSH_V = 1.5;                // u/s
// Below this much of the taxi's heading along the contact normal it is a scrape down the side, not
// a push, and the taxi keeps its speed: dividing by a sliver of a cosine would stop it dead.
const LEAN_MIN = 0.3;

// The bump stop (Tyler, 2026-11-07; `?bumpstop=classic` is the rule above it). Keeping 45% and
// driving on meant the taxi, which always drives itself forward, went straight back into whatever
// it had just hit: off the pill a push at PUSH_V that drags the struck car around like a trolley,
// on it a fresh charge every REHIT for as long as the thumb stayed down. So a hit the *taxi*
// delivers stops it where it is — the recoil still bounces it back off the car, which is what
// keeps it from sitting nose-to-door — and drops the pill, and it stays stalled (`taxi.stalled`,
// which sim/traffic.js holds on the brake) until the player presses Loco again — or, since
// 2026-12-05, until half a second has passed with the pedal still down (`resumeAfterBump` in
// main.js). A hit the taxi
// *takes* (a truck running into its flank) still leaves it driving, and so does ramming a cop: the
// robbery's roadblocks are there to be smashed through, and a taxi stalled against a chasing cop
// is "Busted!" under the capture model the frame its boost tail would have run out.

// The ram bar's plow (Tyler, 2026-12-26: "bump cars etc more out of your way"). A car the taxi meets
// nose first is thrown sideways off the taxi's line instead of being hit and stopped against: the taxi
// keeps PLOW_KEEP of its speed and Loco stays down, and for PLOW_CLEAR the two are only kept apart, as
// with a punched car, so the taxi drives through the gap. PLOW_SIDE is how far off the line it is thrown,
// and where its slide is stopped: the last of the way to the 2.31 where two bodies clear each other is the
// taxi's own push, and the shop fronts are 3.6 from the
// middle of the lane. Left to slide, with the taxi's own push on top, it ended 3.5 off and half inside one.
// With nowhere to go on either side it is a plain hit. A crossing car is side on, so it takes its own half length more. It still costs the hit. A
// truck stops the taxi as ever: it takes a harder knock, and there is no shoving it a car's width.
const PLOW_MIN = 4;                // u/s of closing: under it, it is a nudge
const PLOW_NOSE = 0.5;             // cosine of the contact off the taxi's nose
const PLOW_KEEP = 0.8;
const PLOW_CLEAR = 0.7;            // s
const PLOW_SIDE = 2.2;             // units
const PLOW_SIDE_ACROSS = 3.2;
const PLOW_LEAST = 1;              // units moved, however far off the line it already was
const PLOW_STUN = 1.6;             // s
const BAR_SHOVE = 1.6;             // any other hit's shove, with the bar on

// --- The monster wheels ---
//
// The shop's monster wheels drive over a car met nose first instead of hitting it (Tyler, 2026-12-27): the
// car is `crashed` out of the traffic as a crushed one is, and game/rollover.js flattens it and dresses the
// climb. It costs no HP. **What keeps traffic dangerous is speed**: a car takes ROLL_KEEP of the taxi's off
// it, and under ROLL_MIN there is not enough left to climb the next, which then knocks and stops the taxi as any
// hit does. So one car is free, the second in a row usually is, and a queue at a red is a wall.
// What drives into the taxi's side or tail was never under its wheels and knocks it the same way, but no car costs it
// HP however they meet (`charge`). Trucks are too tall at any speed, and cost what they always did.
export const ROLL_MIN = 12;          // u/s
export const ROLL_KEEP = 0.68;
const ROLL_NOSE = 0.6;             // cosine of the contact off the taxi's nose

// A truck is 5.6 long against a car's 3.4, and the two circles used to sit at the car's offsets
// on it too — which left 0.7 of cab and 0.7 of cargo box at either end that nothing tested, and
// the taxi drove through them. Its circles go out to its own length, and it gets a third in the
// middle so the pair does not leave a waist. The offset lives in traffic.js (`circleOffsetOf`) so
// the boosting taxi's tailgate steers by the same circles this tests.
function carCircles(car) {
  const off = circleOffsetOf(car);
  const fx = Math.cos(car.yaw) * off;
  const fz = -Math.sin(car.yaw) * off;
  const circles = [
    { x: car.x + fx, z: car.z + fz },
    { x: car.x - fx, z: car.z - fz },
  ];
  if (isLongBody(car)) circles.push({ x: car.x, z: car.z });
  return circles;
}

// The deepest overlapping pair of circles between the two bodies, as a depth, the unit normal
// pointing from `a` into `b`, and the contact point (cx, cz) — the middle of the overlap between
// those two circles, which is where the bodies are actually touching — or null if they do not.
// The point matters for the effects: the midpoint of the two cars' *centres* sits in the middle of
// one of them on a T-bone, a unit and a half from the door that took the hit. Exported for tools/lab.mjs.
export function penetration(a, b) {
  const reach = CIRCLE_R * 2;
  let best = null;
  for (const p of carCircles(a)) {
    for (const q of carCircles(b)) {
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= reach * reach) continue;
      const d = Math.sqrt(d2);
      const depth = reach - d;
      if (best && depth <= best.depth) continue;
      const nx = d > 1e-6 ? dx / d : Math.cos(a.yaw);
      const nz = d > 1e-6 ? dz / d : -Math.sin(a.yaw);
      const reachIn = CIRCLE_R - depth / 2;
      best = { depth, nx, nz, cx: p.x + nx * reachIn, cz: p.z + nz * reachIn };
    }
  }
  return best;
}

/**
 * Are the two bodies in contact, allowing `slack` of daylight between them? Not `penetration`,
 * because contact here is *resolved* every frame — off boost the struck car is shoved out by exactly
 * its depth — so by the time anything after `update` asks, two cars that touched are sitting exactly
 * at the envelope and `penetration` answers null. game/patrol.js asks this, after the fact, to decide
 * whether a cop has got to the taxi.
 */
export function touching(a, b, slack = 0) {
  const reach = CIRCLE_R * 2 + slack;
  for (const p of carCircles(a)) {
    for (const q of carCircles(b)) {
      if ((q.x - p.x) ** 2 + (q.z - p.z) ** 2 < reach * reach) return true;
    }
  }
  return false;
}

/**
 * Where two bodies that are touching (or nearly) meet: the middle of the gap between their nearest
 * pair of circles, and the unit normal from `a` towards `b` along it. `penetration` answers null
 * for two cars sitting exactly at the envelope, which is where resolved contact leaves them, so the
 * patrol's ram (game/patrol.js) asks this instead to put the bump's effects on the seam.
 */
export function contact(a, b) {
  let best = null;
  for (const p of carCircles(a)) {
    for (const q of carCircles(b)) {
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const d = Math.hypot(dx, dz);
      if (best && d >= best.d) continue;
      const nx = d > 1e-6 ? dx / d : Math.cos(a.yaw);
      const nz = d > 1e-6 ? dz / d : -Math.sin(a.yaw);
      best = { d, nx, nz, cx: (p.x + q.x) / 2, cz: (p.z + q.z) / 2 };
    }
  }
  return best;
}

// How long two bodies have to be apart before touching again counts as a new hit. Contact is one
// hit however long it lasts — a taxi bulldozing a car down the road pays for the impact, not for
// every frame of the shove — and a separation shorter than this is the same contact flickering.
const REHIT = 0.35;          // s

// --- Crushin' It -------------------------------------------------------------------
//
// Big Air coming down on a car (Tyler, 2026-10-20: "we should treat it like a super special move",
// then "make the car you land on explode. Taxi takes no damage and continues"). It used to be the
// overdrive band's head-on — the taxi arrives at the kick's ~31 u/s, so closing was 30+ and the
// landing was 49–55 HP or the wreck. Now only the car underneath is wrecked: it is `crashed` here,
// which takes it out of the sim for good, and main.js blows it up and consumes its shell
// (game/vanish.js) so the road is clear behind the taxi. The taxi is not touched — no HP, no
// speed lost, no knock — and the combo meter gets a step on top of Big Air's.
// `?crush=classic` charges the landing as a hit again.
//
// A first cut (the "Pancake") squashed the car flat and let it pop back up; Tyler wanted the bang.
//
// "Landing on" is the descent of the drift launch — collisions are only tested at all below
// DRIFT_LAUNCH_CLEAR, so in practice the last ~5% of the arc — plus CRUSH_AFTER of road past the
// touchdown, because the body that is 0.3 units short of the taxi's landing point on the frame the
// arc ends is under it, not in front of it. A car length: at 31 u/s that is 0.11s, and anything
// met further on is the taxi driving into it, which is still a hit.
//
// Trucks and guests count too (Tyler, 2026-11-07: Mega Air came down on the garbage truck and
// it "did not explode"). The first cut left out trucks — "its box stands 2.7 tall, and the taxi
// coming down on it is a car flying into a wall" — and anything drawn by somebody else's mesh (the
// patrol cruiser, the racer, the garbage truck, the fire engine), on the grounds that its owner
// would be left holding a car the sim had dropped. The second reason had stopped being true: a
// lethal hit already wrecks every one of them through the same `wreckShell`/`guestWreck` path, and
// each owner already lets go of a `crashed` car (garbage.js, fire.js, race.js, sim/police.js). And
// the first read as a bug from the player's chair: the move is "land on it and it blows up", and
// the biggest thing on the road was the one thing it would not blow up. Only a staged car (a cut
// scene's) is left out.
const CRUSH_AFTER = CAR_LEN;
let crushOn = true;

// The splash (Tyler, 2026-10-25: "if there is a car within ... a taxi's length-and-a-half distance
// in either direction, it also blows up those cars as well. Just make it super extra and fun").
// Every car whose centre is within CRUSH_SPLASH of the crushed car's goes up with it, in any
// direction — the car queued behind, the one alongside in the other lane, a cop waiting at the
// light. One and a half of the *drawn* taxi (3.71 units, not CAR_LEN's 3.4; see TAXI_TAILPIPE_BACK),
// so 6.0: the next lane over is 4 away on a side street and 3.3 + 3.3 across an arterial's median
// is 6.7, so it reaches across a street but not across a divided road, and a queue at a red sits
// at MIN_GAP (5.3) centre to centre, so it takes the car behind and not the one behind that.
//
// One ring, measured from the car the taxi landed on, rather than a chain where each car blown up
// sets off its own neighbours: a chain of that kind takes a whole queue at a red, and every car it
// takes leaves the fleet for the rest of the run.
//
// The splash takes exactly what the landing does (`crushable`): trucks, guests and cops included,
// staged cars not.
//
// The cars are `crashed` on the frame of the crush, so they stop dead and nothing — the taxi
// included — can hit them, and handed to the listener nearest first. When each one goes up is
// main.js's business (the staggered pops). `?crushsplash=classic` crushes the one car.
export const CRUSH_SPLASH = 3 * TAXI_TAILPIPE_BACK;
let splashOn = true;

/** `?crush=classic` makes a Big Air landing on a car an ordinary hit again. */
export function setCrush(name) {
  crushOn = name !== 'classic';
}

/** `?crushsplash=classic` crushes only the car the taxi came down on. */
export function setCrushSplash(name) {
  splashOn = name !== 'classic';
}

/** Whether the taxi is coming down on whatever it touches, rather than driving into it. */
export function crushing(taxi) {
  if (!crushOn) return false;
  if (onDriftLaunch(taxi)) return hopProgress(taxi) > 0.5;
  return taxi.slamAt != null && taxi.travelled - taxi.slamAt < CRUSH_AFTER;
}

/** Whether `car` can be crushed, or caught in a crush's splash: anything but a staged car. */
export const crushable = (car) => !car.staged && !car.isTaxi && !car.crashed;

/**
 * @param lethalPolice  a charged hit on a police car empties the taxi's HP on the spot, so it is
 *   the wreck rather than a bump (#466). Only under `?capture=classic` now: the capture model
 *   (game/patrol.js) prices a cop like any other car, because the robbery's roadblocks are there to
 *   be smashed through and a fatal cop made that the one thing a getaway could not ask for. Off by
 *   default so the tools that measure first contact (tools/lab.mjs) and the
 *   probe's bump checks keep their currency. Only the
 *   *charged* path — a contact off the pill is still a shove, and a cop catching a taxi that is
 *   not boosting is still the arrest under it (game/patrol.js).
 * @param bumpStop  a hit the taxi delivers stops it dead and sets `taxi.stalled` (see BUMP_STOP
 *   below). Off by default for the same reason as `lethalPolice`: every tool that counts bumps off
 *   a held pill measures in the currency of a taxi that keeps driving. main.js turns it on.
 */
export function createCollisions(cars, taxi, {
  lethalPolice = false, bumpStop = false, hitType = false, room = () => true,
} = {}) {
  const listeners = [];
  const bumpListeners = [];
  const onImpact = (cb) => { listeners.push(cb); };
  const onBump = (cb) => { bumpListeners.push(cb); };
  const rollListeners = [];
  const onRoll = (cb) => { rollListeners.push(cb); };
  const crushListeners = [];
  const onCrush = (cb) => { crushListeners.push(cb); };
  const emit = (event) => { for (const cb of listeners) cb(event); };
  // Sim seconds, and when each car last touched the taxi on that clock.
  let clock = 0;
  const lastTouch = new Map();
  // The car a bump stop parked the taxi against. Pressing Loco to drive on puts BOOST_KICK on the
  // taxi in one frame with its nose still on that car, and to the clock above it is long past
  // REHIT — so the press was a second full charge at ~10 u/s of closing, and on a taxi the first hit
  // had left low it was the wreck (Tyler, 2026-11-07: "I hit loco and hit it again. It immediately
  // was wrecked"). It is leaned on rather than charged until the two have come apart once.
  let stalledOn = null;
  // Each car the ram bar has plowed: until when, and the line it is being cleared off.
  const plowed = new Map();

  function update(dt = 1 / 60) {
    clock += dt;
    // A crashed taxi is done for good, and so is anything it has already hit.
    if (taxi.crashed) return;
    for (const [car, p] of plowed) {
      if (p.until <= clock) plowed.delete(car);
      else if (car.knock && (car.x - p.x) * p.nx + (car.z - p.z) * p.nz >= p.far) car.knock.vx = car.knock.vz = 0;
    }
    // A new taxi still flashing in (game/extralife.js) shoves what it touches and is charged for none of it.
    const armed = taxi.boost && !taxi.untouchable;
    // A staged taxi is being driven by a cut scene (the depot, the drive-through) that owns its
    // position — over kerbs, across the apron — and nothing it passes is a contact. main.js already
    // forces `boost` off while staged, so this only has to close the unarmed path. It must not
    // close the armed one: tools/probe.mjs stages the taxi *with* boost on to place a hit by hand,
    // and so does shot mode's wreck.
    if (!armed && taxi.staged) return;
    // Up on the drift launch the taxi is flying over the far bank's junction, and what crosses it
    // underneath is under it rather than in its way. Only the climb and the drop are low enough to
    // hit anything — see DRIFT_LAUNCH_CLEAR.
    // The bridge jump's arc is not a sine (it rides the leaf first), so ask the sim how high it is.
    if (onDriftLaunch(taxi) && airborneHeight(taxi) > DRIFT_LAUNCH_CLEAR) return;
    // On the ramp truck's ramp the taxi is off the road, and the lane going round is clear of them.
    if (onRamp(taxi)) return;

    let stillOn = false;
    for (const other of cars) {
      if (other === taxi) continue;
      if (other.crashed) continue;
      // Cheap broad phase before the circle-vs-circle work — wide enough for a truck.
      const reach = (CAR_LEN + TRUCK_LEN) / 2 + CIRCLE_R;
      if (Math.abs(other.x - taxi.x) > reach || Math.abs(other.z - taxi.z) > reach) continue;
      const pen = penetration(taxi, other);
      if (!pen) continue;
      if (other === stalledOn) stillOn = true;

      // Come down on it from Big Air: wreck it, armed or not — the drift launch flies at full
      // power however the pill is held, so `boost` says nothing about how hard this landed.
      if (crushing(taxi) && crushable(other)) {
        crush(other, pen);
        continue;
      }

      // Off boost: push it clear and charge nothing (see the header). Not recorded in `lastTouch`
      // either, so a press of the button while already touching is a fresh hit rather than a
      // continuation of one the taxi never paid for. A staged car belongs to its cut scene.
      // A car the boxing glove has just punched (game/streetparts.js) is on its way out of the
      // taxi's line: kept apart while it goes, but never charged, and never `lean`ed on, which would
      // stop the taxi dead against a car it is meant to be sailing past.
      if (other.gloved) {
        shoveCar(other, pen.nx * pen.depth, pen.nz * pen.depth);
        continue;
      }
      // And one the ram bar has just plowed, until it has had time to get clear.
      if (plowed.has(other)) {
        shoveCar(other, pen.nx * pen.depth, pen.nz * pen.depth);
        lastTouch.set(other, clock);
        continue;
      }
      // Before the boost is asked about: what takes the monster wheels over a car is speed, and a drift kick or a
      // plain run-up has plenty with `boost` off (Tyler, 2026-12-28: "drift boost doesn't flatten cars").
      if (rolls(other, pen)) {
        const speed = taxi.v;
        other.crashed = true;
        other.v = 0;
        taxi.v *= ROLL_KEEP;
        for (const cb of rollListeners) cb({ x: pen.cx, z: pen.cz, speed, taxi, other });
        continue;
      }
      if (!armed) {
        // Met while it was flashing: a car it is still against when that ends is one it has already hit, or the first
        // frame after the last flash charged it in full.
        if (taxi.untouchable) lastTouch.set(other, clock);
        if (!other.staged) {
          shoveCar(other, pen.nx * pen.depth, pen.nz * pen.depth);
          lean(other, pen);
        }
        continue;
      }

      const touched = lastTouch.get(other);
      lastTouch.set(other, clock);
      const fresh = (touched === undefined || clock - touched > REHIT) && other !== stalledOn;

      // Still leaning on something it has already paid for: push it out of the way and carry on.
      // Every frame of contact does this, which is what stops the taxi ever passing through a car.
      if (!fresh && taxi.hp != null) {
        shoveCar(other, pen.nx * pen.depth, pen.nz * pen.depth);
        lean(other, pen);
        continue;
      }

      if (charge(other, pen)) return;   // one impact per frame is plenty — the taxi is done anyway.
    }
    // Apart, and driving again: the next touch on that car is a hit like any other.
    if (!stillOn && !taxi.stalled) stalledOn = null;
  }

  /**
   * Charge a contact: a bump that costs HP by closing speed, or — out of HP, or with no HP armed —
   * the wreck. Answers whether it was the wreck. `update` runs it for a boosting taxi; `strike`
   * below for a hit the taxi takes from a cop while off the pill.
   */
  function charge(other, pen) {
    const px = (taxi.x + other.x) / 2;
    const pz = (taxi.z + other.z) / 2;
    // Read before the two lines below zero it. Everything the crash throws downfield is sized
    // off how fast the taxi arrived — the fireball's drift, the shards, the tyres, both shells
    // and the smoke collar (see util/carry.js) — and once `taxi.v` is zeroed there is nothing
    // left in the world to recover it from: the listener runs after the fact and both cars are
    // out of the sim by then.
    const speed = taxi.v;
    // Closing speed, not the taxi's own: a car driving away from the bumper is a nudge, one
    // crossing in front of it is not. Read here rather than inside the bump path because the
    // wreck needs it too — it is what decides whether the driver goes through the windscreen
    // (game/ejection.js), and both speeds are zeroed below.
    const rvx = Math.cos(taxi.yaw) * taxi.v - Math.cos(other.yaw) * other.v;
    const rvz = -Math.sin(taxi.yaw) * taxi.v + Math.sin(other.yaw) * other.v;
    const closing = Math.hypot(rvx, rvz);
    // Off the contact normal: the part of the closing speed spent into the other car (see GLANCE_*).
    const impact = hitType ? hitImpact(closing, Math.abs(rvx * pen.nx + rvz * pen.nz)) : closing;

    if (taxi.hp != null) {
      // `?god` (main.js sets `taxi.god`): the hit lands as a bump and costs nothing.
      // Nor does a car cost the monster wheels anything, met at any angle or speed (Tyler, 2026-12-27: "got wrecked by
      // a car even though I had monster tires"). A truck still does.
      const damage = taxi.god || (taxi.monster && !other.isTruck) ? 0 : lethalPolice && other.police ? taxi.hp
        // The ram bar (game/upgrades.js) takes its share here, so every hit on a car is priced by it.
        
        : armored(Math.min(other.robo ? ROBO_DAMAGE : Infinity, hitType ? impactDamage(impact) : bumpDamage(closing)),
          taxi.armor ?? 0);
      taxi.hp = Math.max(0, taxi.hp - damage);
      if (taxi.hp > 0) {
        bump(other, closing, damage, pen.cx, pen.cz, pen, impact);
        return false;
      }
      // Out of hit points: this one is the wreck, through exactly the path it always was.
    }

    // Both cars are wrecked. `crashed` is what takes a car out of the simulation entirely —
    // every loop in traffic.js skips it — so neither body drives, queues or is queued behind
    // again. main.js detonates each one and leaves both shells lying in the road, then ends the
    // run. (Every hit before this one is a bump — see `bump` below.)
    taxi.crashed = true;
    taxi.boost = false;
    taxi.v = 0;
    other.crashed = true;
    other.v = 0;

    emit({ x: px, z: pz, speed, closing, taxi, other });
    return true;
  }

  /**
   * A chasing cop has rammed the taxi at speed (game/patrol.js, under the capture model) and that
   * is a hit like any other: HP off by closing speed, the bump's knock and its effects, or the wreck
   * if it was the last of the HP. Off the pill `update` only ever shoves, and by the time the patrol
   * asks, the shove has already left the two bodies at the envelope — so the seam comes from
   * `contact` when `penetration` has nothing. Recorded in `lastTouch` so the same contact is not
   * charged again by a boost press a frame later. Answers whether it was the wreck.
   */
  function strike(other) {
    if (taxi.crashed || other.crashed || taxi.untouchable) return false;
    lastTouch.set(other, clock);
    const pen = penetration(taxi, other) ?? { depth: 0, ...contact(taxi, other) };
    return charge(other, pen);
  }

  // Contact resolution moves only the other body, so on its own it is frictionless: the taxi drove
  // on at whatever its own model asked for and the car went along on its nose as a render offset,
  // for as long as the taxi kept driving. Head-on in an overtake that was 8–14 units at full boost
  // with an oncoming car stuck to the bumper and nothing charged after the first hit (measured on
  // the passing lab's road, 26 of 40 stagings), and a car the taxi does not count as its leader —
  // knocked into its lane, crossing a junction — is shoved the same way off boost. So the taxi
  // pays for the push: whatever it brings along the contact normal is held to what the other body
  // is doing along it, plus PUSH_V. Along the normal, not the other's own speed — an oncoming truck
  // has plenty of `v` and all of it is pointing at the taxi.
  function lean(other, pen) {
    const along = Math.cos(other.yaw) * pen.nx - Math.sin(other.yaw) * pen.nz;
    const into = Math.cos(taxi.yaw) * pen.nx - Math.sin(taxi.yaw) * pen.nz;
    if (into < LEAN_MIN) return;
    taxi.v = Math.min(taxi.v, (Math.max(0, along * other.v) + PUSH_V) / into);
  }

  /** Whether the taxi goes up and over `other` rather than into it. */
  function rolls(other, pen) {
    // A cop running scared is the taxi's to pop (game/spook.js).
    if (!taxi.monster || taxi.untouchable || other.isTruck || other.spooked || !crushable(other)) return false;
    // Drifting, it is going sideways as well (`freeSlip`, game/freedrive.js), and a car it slides into goes under too.
    const slip = taxi.freeSlip ?? 0;
    const speed = Math.hypot(taxi.v, slip);
    if (taxi.v < 0 || speed < ROLL_MIN) return false;
    const nose = Math.cos(taxi.yaw) * pen.nx - Math.sin(taxi.yaw) * pen.nz;
    const side = -Math.sin(taxi.yaw) * pen.nx - Math.cos(taxi.yaw) * pen.nz;
    return Math.max(nose, (nose * taxi.v + side * slip) / speed) > ROLL_NOSE;
  }

  function crush(other, pen) {
    const speed = taxi.v;
    other.crashed = true;
    other.v = 0;
    const airborne = onDriftLaunch(taxi);
    // Everything in the splash, nearest first. Crashed here, so the loop in `update` skips them.
    const splash = [];
    if (splashOn) {
      for (const car of cars) {
        if (car === other || !crushable(car)) continue;
        const dist = Math.hypot(car.x - other.x, car.z - other.z);
        if (dist > CRUSH_SPLASH) continue;
        splash.push({ car, dist });
      }
      splash.sort((a, b) => a.dist - b.dist);
      for (const { car } of splash) {
        car.crashed = true;
        car.v = 0;
      }
    }
    for (const cb of crushListeners) {
      cb({ x: pen.cx, z: pen.cz, speed, taxi, other, airborne, splash });
    }
  }

  /** Throw `other` sideways out of the taxi's line, to whichever side it is on or going. False if there is no room. */
  function plow(other, closing) {
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    const side = (other.x - taxi.x) * -fz + (other.z - taxi.z) * fx;
    const on = Math.cos(other.yaw) * fx - Math.sin(other.yaw) * fz;
    const over = Math.cos(other.yaw) * -fz - Math.sin(other.yaw) * fx;
    // Square in front goes right, to the kerb: left is the oncoming lane.
    let dir = Math.abs(side) > 0.6 ? Math.sign(side) : Math.abs(other.v * over) > 2 ? Math.sign(other.v * over) : 1;
    const lined = Math.abs(on) > REAR_END;
    const want = lined ? PLOW_SIDE : PLOW_SIDE_ACROSS;
    const goes = (d) => Math.max(PLOW_LEAST, want - side * d);
    const open = (d) => room(other.x - fz * d * (goes(d) + 0.9), other.z + fx * d * (goes(d) + 0.9));
    if (!open(dir)) dir = -dir;
    if (!open(dir)) return false;
    const v = goes(dir) * KNOCK_TRAVEL * Math.min(1, closing / 8);
    if (on < REAR_END) other.v = 0;
    // Less of a spin along the road: a car slewed across it needs half a unit more to be clear of the taxi.
    const spin = dir * (STRUCK_SPIN_BASE + closing * STRUCK_SPIN_PER_UNIT) * (lined ? 0.4 : 1);
    knockCar(other, -fz * dir * v, fx * dir * v, spin, PLOW_STUN, v);
    plowed.set(other, { until: clock + PLOW_CLEAR, x: taxi.x, z: taxi.z, nx: -fz * dir, nz: fx * dir, far: want });
    return true;
  }

  function bump(other, closing, damage, px, pz, pen, impact = closing) {
    // Shoved along the contact normal, which gives every angle of hit the answer it wants without
    // a case per angle: a rear-end pushes the car on down its lane, a T-bone pushes it sideways
    // off its line.
    const { nx, nz } = pen;
    // Who hit whom: the taxi, if it was bringing more of the closing speed along the normal than the
    // other car was. Read before either speed is touched below. game/patrol.js needs it — the taxi
    // ramming a cop is a bump, a cop ramming the taxi is the arrest.
    const taxiIn = (Math.cos(taxi.yaw) * nx - Math.sin(taxi.yaw) * nz) * taxi.v;
    const otherIn = -(Math.cos(other.yaw) * nx - Math.sin(other.yaw) * nz) * other.v;
    const taxiStruck = taxiIn >= otherIn;
    shoveCar(other, nx * pen.depth, nz * pen.depth);
    // Which side of the taxi's line the car was on, as in main.js's wreck: struck on its left it is
    // turned right, and the taxi recoils the other way.
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    const side = Math.sign(fx * (other.z - taxi.z) - fz * (other.x - taxi.x)) || 1;
    const speed = taxi.v;
    // A rear-end is two cars pointing the same way with the struck one in front — read off the
    // headings, not the contact normal, because the normal comes from whichever pair of circles is
    // deepest and leans toward the struck car's own axis whenever the taxi's nose lands near one
    // of its circles: a square T-bone measured 0.82 "along" by the normal. A car hit from behind
    // is *launched* — it takes the taxi's speed and pulls away, which is what separates the two
    // and gives a rear-end its kick — and is not stunned, because a car stopped dead in front of a
    // boosting taxi would be hit again the moment the contact lapsed. A car hit in the side is the
    // one that spins and sits.
    const ofx = Math.cos(other.yaw);
    const ofz = -Math.sin(other.yaw);
    const rearEnd = fx * ofx + fz * ofz > REAR_END
      && (other.x - taxi.x) * ofx + (other.z - taxi.z) * ofz > 0;
    const square = Math.max(0, nx * ofx + nz * ofz);
    const mass = other.isTruck ? TRUCK_MASS : 1;
    const bar = Boolean(taxi.armor);
    const plows = bar && taxiStruck && !other.isTruck && closing >= PLOW_MIN && fx * nx + fz * nz > PLOW_NOSE
      && plow(other, closing);
    if (rearEnd && !plows) other.v = Math.max(other.v, speed * LAUNCH / mass);
    const shove = (SHOVE_BASE + closing * SHOVE_PER_UNIT) * (bar ? BAR_SHOVE : 1);
    // The launch already carries a rear-ended car down its lane, so only the sideways part of the
    // normal is left for the knock to throw — shoving it forward as well would double the push.
    const lx = rearEnd ? nx - ofx * square : nx;
    const lz = rearEnd ? nz - ofz * square : nz;
    if (!plows) {
      knockCar(other, lx * shove / mass, lz * shove / mass,
        side * (STRUCK_SPIN_BASE + closing * STRUCK_SPIN_PER_UNIT) * (rearEnd ? 0.4 : 1) / mass,
        rearEnd ? 0 : STRUCK_STUN);
      // The bar's extra shove is the other car's: the taxi is thrown back no harder than it was.
      const recoil = shove / (bar ? BAR_SHOVE : 1) * TAXI_RECOIL * mass;
      knockCar(taxi, -nx * recoil, -nz * recoil, -side * TAXI_SPIN * mass);
    }
    // Disarmed on the spot as well, so nothing else this frame's loop reaches is charged — main.js
    // drops the pill itself from its bump listener, and the next frame's `taxi.boost` follows it.
    const stalled = bumpStop && !plows && taxiStruck && !other.police && !(hitType && impact < GLANCE_STALL);
    if (stalled) {
      stalledOn = other;
      taxi.v = 0;
      taxi.stalled = true;
      taxi.boost = false;
    } else {
      taxi.v *= plows ? PLOW_KEEP : BUMP_KEEP / mass;
    }
    for (const cb of bumpListeners) {
      cb({ x: px, z: pz, speed, closing, damage, hp: taxi.hp, taxi, other, nx, nz, rearEnd, taxiStruck,
        stalled });
    }
  }

  return { update, strike, onImpact, onBump, onCrush, onRoll };
}
