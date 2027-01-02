import { DIR } from '../city/grid.js';
import { APRON_Y } from '../city/burgerjoint.js';
import { CAR_LEN, SPEED, releaseCar, stageCar } from '../sim/traffic.js';

// The drive-through: which ambient cars pull into the burger joint, what they do while they are in
// there, and how they get back onto the road.
//
// The building and the lane it runs on are `city/burgerjoint.js`; this is only the behaviour. The
// split is the same one `city/garage.js` and `game/opening.js` have, and so is the mechanism —
// **a car in the lot is out of the traffic model entirely**. It has to be: a drive-through lane is
// not anywhere on the road network and a car sitting at a window cannot be expressed as a lane
// coordinate. `stageCar` in sim/traffic.js is that split (out of every simulation loop, still in
// the render pass), which is what lets a car in here keep its own suspension, its brake lights and
// its indicators while something else decides where it is.
//
// Two consequences of that worth knowing before changing anything here:
//
//   - A staged car is invisible to the lane bookkeeping the *instant* it is staged, so the traffic
//     behind it stops seeing it while it is still physically swinging off the carriageway. That is
//     safe only because the turn-in is quick: the entry arc is 3.1 units and a car takes it at
//     about 5 u/s, so it is off the road inside 0.4s, and a follower held at `MIN_GAP` (5.3) cannot
//     close that in the time available. Slowing a car down *before* it turns in — which is what a
//     real driver does — would need a hook inside the traffic model, not a module out here.
//   - Nothing in here can crash into anything. `sim/collisions.js` only ever tests the *taxi*, and
//     only while it is boosting, so a car crossing the kerb is not checked against ambient traffic
//     at all. The gap check before the exit (`mergeClear`) is therefore what stops a car pulling
//     out through another one, and not a safety net under it.
//
// **PROTOTYPE.** Cars only, and never a cop — see `eligible`. A box truck at a drive-through is a good joke and a
// bad fit: it is 5.6 long against a 2-unit turn radius, and it would ride the kerb through both
// arcs.
//
// --- ...and the player's taxi, when it is sent -------------------------------
//
// The taxi is never swept in by the roll above — the whole lot is scenery it drives past — but it
// can be *sent*, by tapping the joint (game/burgerrun.js, which owns the route and the reward). That
// arrives here as `inviteTaxi`, and everything downstream of the mouth is deliberately the same code
// the ambient cars run: the same queue, the same limits, the same two kerb shoves, the same gap check
// before the exit. A second lot loop written for one car is a second lot loop to keep true.
//
// Three things the invitation does change, each of them where it lands below:
//
//   - **the lot is held for it.** From the tap until the taxi is back on the road no new ambient car
//     is taken, so the queue in front of it drains rather than growing while it drives over. Without
//     that the player can be sent away from a full lot by three cars that turned in during the ten
//     seconds the trip took, which is a refusal they cannot see coming and did nothing to earn.
//   - **it does not roll.** A tap is the decision; `ENTER_CHANCE` and `FED_COOLDOWN` are how *ambient*
//     traffic decides, and neither has any business answering the player.
//   - **it is timed to the speaker.** See `TAXI_ORDER_DWELL`.

/**
 * Share of the cars passing the mouth of the lane that pull into it.
 *
 * High for a restaurant and about right for a *toy* one: the lane is scenery, and scenery nobody
 * ever catches running is scenery that may as well not be there. What it is actually tuned against
 * is how much of the time there is a car in the lot at all, measured over 24 minutes of traffic per
 * density — a run played between 12 and 22 cars (`carsStart`/`carsEnd` in game/difficulty.js) in the
 * 5 × 6 city these were measured in; the 6 × 7 plays 16 to 30 over ~1.35x the street:
 *
 *     12 cars   1.3 pull in/min   a car in the lot 28% of the time
 *     18 cars   1.5 pull in/min                    34%
 *     24 cars   2.2 pull in/min                    46%
 *
 * So a player who drives past sees it running about a third of the time early and about half of it
 * late, and never sees a queue standing out into the road.
 */
const ENTER_CHANCE = 0.4;
/**
 * How long a car that has just been served will drive past without stopping again.
 *
 * Not politeness — geometry. The lane goes out onto the road that runs down the joint's *other*
 * side, which meets the road the mouth is on at the block's own corner: a car that leaves and turns
 * left is back at the driveway one junction later. Measured over thirty minutes of traffic, the
 * median gap between a car leaving the lot and pulling into it again was **3.1 seconds**, and 64 of
 * 71 repeat visits were inside half a minute. That is one car doing laps of a burger joint, in
 * front of a player who can see the whole block at once.
 *
 * Forty seconds is enough road to break the loop and nothing like enough to be a rule about
 * appetite. Blocking those laps also removes the passes they were making, so `ENTER_CHANCE` above
 * carries the rate instead — see the note there.
 */
const FED_COOLDOWN = 40;
/**
 * How many cars fit in the lot at once, and how close they stand.
 *
 * Tighter than the road's own `MIN_GAP` (5.3) on purpose: that number is a *following* distance,
 * chosen so a car at cruise can stop behind the one in front. A drive-through queue is stationary
 * or crawling, and a real one is nose to tail. 4.2 leaves 0.8 of a unit of daylight between two
 * 3.4-long cars.
 *
 * Three is what the lane holds between the two kerbs at that spacing — 15.4 units of path from the
 * mouth to the exit against 8.4 of queue — and the ceiling matters rather more here than it looks:
 * a fourth car would be held at the *mouth*, which is on the carriageway, and a stationary staged
 * car on a road is invisible to every other car on it (see the note at the top).
 */
const CAPACITY = 3;
const GAP = CAR_LEN + 0.8;

// The approach window, as distance along the lane the mouth is on. A car is rolled for once, when it first
// comes inside `DECIDE_AHEAD` of the driveway, and taken on the frame it reaches it — one roll per
// approach rather than one per frame, which is the whole reason `decided` exists.
const DECIDE_AHEAD = 6;
const CATCH = 1.0;
/** How far off the lane centre a car may be and still count as on it — the weave, mostly. */
const LANE_TOL = 1.3;
// A free-driven taxi's turn in (`onTheLot`): how close to the path, and over which stretch of it
// around the entrance kerb (`enterS`), in units. The kerb is where "up onto the curb" starts, and a
// unit short of it is the front wheels at the dropped kerb; past it the lot is already a queue.
const FREE_ON_LOT = 1.6;
const FREE_KERB_BEFORE = 1;
const FREE_KERB_AFTER = 3;

// Speeds through the lot, in u/s.
const ENTRY_V = 4.6;      // round the turn in off the road
const LANE_V = 3.0;       // between the windows: a crawl, which is what a queue moves at
const EXIT_V = 6.0;       // pulling out, so the car arrives on the lane at something like traffic speed
const ACCEL = 4.5;
const BRAKE = 7.0;
/**
 * The speed a car is allowed to enter the lot at.
 *
 * It arrives at whatever the road was doing — up to `SPEED`, 8.5 — and a 2-unit radius is not a
 * corner you take at 8.5. There is no way to shed it beforehand (see the note at the top about the
 * lane bookkeeping), so it comes off in one step at the driveway, which the pitch spring and the
 * brake lights both pick up on their own: a car braking hard to make a turn-in it left slightly
 * late, which is exactly what it is.
 */
const ENTRY_CAP = 5.2;

// How long a car sits at each stop, before jitter. The board is the shorter of the two because a
// queue that stalls at the *front* moves; one that stalls at the back is a car parked in a lane.
const ORDER_DWELL = 2.6;
const PICKUP_DWELL = 3.8;
const DWELL_JITTER = 1.1;

/**
 * ...and what the player waits: 2.6s to order and 2s at the window.
 *
 * Sized to the speaker. The visit plays one clip (`driveThru` in game/sfx.js, 9.25s) from the frame
 * the lot takes the taxi to the frame it hands it back, and the visit is what has to fit the clip
 * rather than the other way round: the clip is a conversation, and cut short it ends mid-sentence.
 * Plus `DRIVE_THRU_TAIL` (2s) of quiet after it before the car is back on the road. The driving part of
 * the lot is 7.0s with the lane empty (measured: 8.43s held end to end at the old 0.6 + 1.0), so
 * the two stops share the rest. The order is the ambient cars' board dwell and the window
 * takes the rest. `tools/probe.mjs` holds the visit to the clip plus the tail.
 *
 * Measured against the 9.25s clip (Tyler's "Dub Burger" take, 2026-10-26), counting from the frame
 * the lot takes the taxi: at the board 1.78 to 4.37, at the window from 6.32. The order part ends
 * on "Yeah" at 4.11, so the car pulls off as the speaker stops listening; "Cash or Bitcoin?" lands
 * on the roll up to the window, "Here ya go" at 7.7 while it is stopped there, and "Later" at 8.65
 * as it pulls away. 2s rather than the 1.65 that would put the visit exactly on clip + tail: at
 * 1.65 the car is already moving under "Here ya go". The visit comes out at 11.6s, inside the
 * probe's half second. The 12.93s clip before it had the window at 5.5s.
 *
 * It used to be 0.6 + 1.0, sized as a clock the player is paying mid-fare and long enough only to
 * read as a stop. The fare clocks still run through it, so this is 3.2s dearer than it was.
 *
 * No jitter on either. A secret the player is going to go back for should cost the same every time,
 * and a jittered stop would drift the speaker off the window.
 */
const TAXI_ORDER_DWELL = 2.6;
const TAXI_PICKUP_DWELL = 2.0;

// The gap a car wants on the road before it pulls out, as a box on the lane it is joining rather
// than a radius around the merge point — see `mergeClear` in game/opening.js, which is the same
// check for the same manoeuvre (a right turn into the near lane) and carries the reasoning. The
// numbers are that one's, less a little behind: a car leaving a lot accelerates from a standstill
// where the taxi leaving the garage is already rolling.
const MERGE_LATERAL = 2.6;
const MERGE_BEHIND = 10;
const MERGE_AHEAD = 4;
/** ...and how long it will wait for one. Traffic is not obliged to leave a gap. */
const HOLD_MAX = 8;

// The two kerb crossings, as a window of arc length either side of the lip. Wider than the ramp
// mesh (1.6 units) because it is describing a 3.4-unit car crossing it, not the slab — the same
// argument `DROP_FROM`/`DROP_TO` make in game/opening.js.
const KERB_BEFORE = 0.4;
const KERB_AFTER = 1.3;
// Into `pitchV`, in rad/s. Two impulses rather than a canned animation: the pitch spring in
// traffic.js is underdamped, so one shove buys a dip, a rebound and a settle. Half of what the
// taxi gets coming out of the garage, because these are dropped kerbs taken at half the speed.
const KERB_PITCH = 0.45;

/** The unit vector a lane of direction `d` runs along. */
const laneVec = (d) => ({
  x: d === DIR.PX ? 1 : d === DIR.NX ? -1 : 0,
  z: d === DIR.PZ ? 1 : d === DIR.NZ ? -1 : 0,
});
/**
 * How far short of a lot's mouth a car on the mouth's lane is, along the lane's own direction
 * (`site.approach.d`); negative once past it. The burger joint's mouth is on a −X lane and the gas
 * station's on a +X one.
 */
export function shortOfMouth(site, car) {
  const v = laneVec(site.approach.d);
  return (site.entry.x - car.x) * v.x + (site.entry.z - car.z) * v.z;
}

const smoothstep = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));

/**
 * @param site  the joint's geometry — see `burgerSite` in city/burgerjoint.js. Anything else laid
 *              out the same way drives the same: the gas station's pump lane (`gasStationSite`) is
 *              one, and names its own `stops` — one, at the pump — where the joint has two.
 * @param cars  every vehicle, for the roll at the mouth and the gap check at the exit
 * @param rng   the run's generator: who pulls in and how long they sit is part of the situation,
 *              not part of the map
 * @param enterChance  share of passing cars that pull in — `ENTER_CHANCE` for the joint
 * @param dwells  seconds at each stop: `{ ambient: [...], taxi: [...] }`, one per stop. The joint's
 *                are the speaker's numbers above.
 * @param serveOnArrival  mark the taxi's ticket served on the frame it *stands* at the last stop
 *                        rather than when it leaves it — a pump pours while the car waits, where a
 *                        window hands the order over at the end of its wait.
 * @param rush  how fast the lot runs for the taxi, or null for the ambient cars' own pace: `{ cap, lane,
 *              exit, accel, brake, behind, ahead }`, the first two replacing `ENTRY_CAP` and `LANE_V`, the
 *              last two the gap it wants on the road. Whoever is in front hurries too: a promise of three seconds
 *              is not worth much from behind a car with four left at the pump. See game/gasboost.js.
 */
export function createDriveThru({
  site, cars, rng, enterChance = ENTER_CHANCE,
  dwells = { ambient: [ORDER_DWELL, PICKUP_DWELL], taxi: [TAXI_ORDER_DWELL, TAXI_PICKUP_DWELL] },
  serveOnArrival = false, rush = null,
}) {
  // The lane every car drives, and — on a site that has one — the same lane the other way
  // (`site.reverse`), which only a free-driven taxi that pulled in over the far kerb is put on. One
  // car wide, so a car on `back` has the lot to itself: it is taken only when the queue is empty, and
  // the taxi's ticket keeps ambient cars out until it leaves.
  const main = {
    path: site.path, enterS: site.enterS, exitS: site.exitS, holdS: site.holdS, merge: site.merge,
    stops: site.stops ?? [site.orderS, site.pickupS],
  };
  const back = site.reverse ?? null;
  const { stops, enterS, holdS } = main;
  const lastStop = stops[stops.length - 1];

  /** Cars in the lot, front of the queue first. */
  const queue = [];
  /** One roll per approach: car -> did it want a burger. Pruned as cars leave the window. */
  const decided = new Map();
  /** ...and car -> the clock reading it last left the lot at. See `FED_COOLDOWN`. */
  const fed = new Map();
  let served = 0;
  let clock = 0;
  /**
   * The player's visit, or null. One at a time — there is one taxi — and it is the *caller's* object
   * rather than this module's: `inviteTaxi` hands it back and game/burgerrun.js reads it every frame.
   * Everything on it is written here and nowhere else.
   */
  let ticket = null;
  /**
   * The pace for the taxi's visit: the visit's own where it brought one (`admit`, `express`), or the lot's.
   * `{ ...rush, dwell }` with `dwell` the one stop it makes, at the last window.
   */
  const haste = () => ticket?.visit ?? rush;
  /** Kept empty of ambient cars though nobody has been invited yet: an event is on offer here (`hold`). */
  let held = false;

  /**
   * Where on the path a free-driven car is, if it is coming in over the entrance kerb: within
   * `FREE_ON_LOT` of the path somewhere from `FREE_KERB_BEFORE` short of the kerb to `FREE_KERB_AFTER`
   * past it, and pointing along it. Only the entrance — a car that got onto the lot some other way
   * (over the pavement from the side) is not a car in the queue.
   *
   * A ticket with a `willing` (the burger joint's, game/burgerhat.js) is asked instead of assumed, and may make its mind up
   * anywhere from the kerb to the menu board (`past`).
   */
  function onTheLot(car, { path, enterS } = main, past = FREE_KERB_AFTER) {
    if (car.staged || car.crashed) return null;
    let best = null;
    for (let s = Math.max(0, enterS - FREE_KERB_BEFORE); s <= enterS + past; s += 0.1) {
      const p = path.at(s);
      const d = Math.hypot(p.x - car.x, p.z - car.z);
      if (!best || d < best.d) best = { s, d };
    }
    if (!best || best.d > FREE_ON_LOT) return null;
    const t = path.tangentAt(best.s);
    return Math.cos(car.yaw) * t.x - Math.sin(car.yaw) * t.z > 0.5 ? best.s : null;
  }

  const inV = laneVec(site.approach.d);
  /** Is this car on the mouth's own lane, in the right direction, and driveable? */
  const atTheMouth = (car) => !car.isTruck && !car.crashed && !car.staged
    && car.state === 'drive' && car.d === site.approach.d
    && Math.abs((car.x - site.entry.x) * inV.z - (car.z - site.entry.z) * inV.x) < LANE_TOL;

  // Never a cop, either. A patrol cruiser is an ordinary car in traffic (sim/police.js), so the roll
  // used to take one like any other — including mid-chase, strobing, which then sat in the queue
  // for its order while the taxi it was after drove off. A cop pulled into the lot also stops
  // being a lane car, and game/patrol.js and `leavePolice` both expect theirs on a road.
  // Nor a guest (`enterGuest`: the fire engine, the street racer): each is driven by a module of its
  // own that expects it on the road, and the racer, tailing the taxi past the burger joint, was
  // pulled into the queue and sat there waiting for a burger mid-offer.
  const eligible = (car) => !car.isTaxi && !car.police && !car.guest && atTheMouth(car);

  /** Has this one just been through? */
  const fedRecently = (car) => clock - (fed.get(car) ?? -Infinity) < FED_COOLDOWN;

  /** Is there room on the lane the car is about to land on? */
  const mergeClear = ({ merge }, { behind, ahead } = { behind: MERGE_BEHIND, ahead: MERGE_AHEAD }) => {
    const outV = laneVec(merge.d);
    return !cars.some((car) => {
      if (car.crashed || car.staged) return false;
      const dx = car.x - merge.point.x;
      const dz = car.z - merge.point.z;
      const along = dx * outV.x + dz * outV.z;
      return Math.abs(dx * outV.z - dz * outV.x) < MERGE_LATERAL && along > -behind && along < ahead;
    });
  };

  // Clamped: a car past its last stop (the shot's one pulling out) asks for one beyond the list.
  const dwellFor = (index, taxi = false) => {
    const list = taxi ? dwells.taxi : dwells.ambient;
    const base = list[Math.min(index, list.length - 1)];
    return taxi ? base : base + rng.range(0, DWELL_JITTER);
  };

  /**
   * How high the body rides at this point on the path: up on the lot's asphalt between the two
   * kerbs, down on the road either side of them. `APRON_Y` is the joint's own surface height, taken
   * from the module that lays it rather than recomputed here — the two have to be the same number
   * or the cars float over their own lane.
   */
  function liftAt(s, { enterS, exitS }) {
    const up = smoothstep((s - (enterS - KERB_BEFORE)) / (KERB_BEFORE + KERB_AFTER));
    const down = smoothstep((s - (exitS - KERB_AFTER)) / (KERB_BEFORE + KERB_AFTER));
    return APRON_Y * (up - down);
  }

  /** Cruise speed for this part of the path — the arcs are corners and the lot is a car park. */
  const cruiseAt = (s, { enterS, holdS }, taxi) => {
    const rush = haste();
    // An ambient car in a hurry still pulls out at its own pace: it is landing among cars at theirs.
    if (rush && ticket && (taxi || s < holdS)) return s < holdS ? rush.lane : rush.exit;
    if (s < enterS) return ENTRY_V;
    if (s < holdS) return LANE_V;
    return EXIT_V;
  };

  /** Where on the path a car standing at `s` is, and which way it is pointing. */
  const poseAt = (s, { path } = main) => {
    const p = path.at(s);
    const t = path.tangentAt(s);
    return { x: p.x, z: p.z, yaw: Math.atan2(-t.z, t.x) };
  };

  function take(car, s0, forTicket = null, way = main) {
    const rush = haste();
    const v = Math.min(car.v, rush && forTicket ? rush.cap : ENTRY_CAP);
    const pose = poseAt(s0, way);
    // Staged *at* its pose rather than at the origin: `stageCar` primes the steering and wheel
    // differencers off the yaw it is handed, and a car staged pointing east and then placed
    // pointing north slams its front wheels lock to lock on the frame it turns in.
    stageCar(car, pose.x, pose.z, pose.yaw);
    // `stageCar` zeroes the speed and its differencer both. Restore them together: left at 0,
    // the next render frame reads a whole entry speed's worth of acceleration out of one frame
    // and stands the car on its back bumper.
    car.v = v;
    car.prevV = v;
    car.stageSignal = 'right';
    queue.push({ car, way, s: s0, v, next: 0, wait: 0, dwell: dwellFor(0, Boolean(forTicket)),
      held: 0, mounted: false, dropped: false, ticket: forTicket });
    if (forTicket) forTicket.stage = 'inlot';
  }

  /** Everything a staged car needs written for it, since it is out of every loop that would. */
  function place(entry, dt) {
    const { car, way } = entry;
    const { path, enterS, exitS, holdS } = way;
    const p = path.at(entry.s);
    const t = path.tangentAt(entry.s);
    car.x = p.x;
    car.z = p.z;
    car.yaw = Math.atan2(-t.z, t.x);
    car.v = entry.v;
    car.travelled += entry.v * dt;
    // What the idle bob is scaled by. Written here because the loop that maintains it is one of
    // the ones a staged car skips.
    car.speedFactor = entry.v / SPEED;
    car.kerbLift = liftAt(entry.s, way);
    // Indicating on the way in and on the way out, and nothing in between: a car crossing a lot is
    // not signalling a turn, and a blinker held for the whole visit reads as a fault.
    car.stageSignal = entry.s < enterS || entry.s >= holdS ? 'right' : null;

    // Up the dropped kerb on the way in and down the other on the way out, with the shove into the
    // pitch spring that makes each of them a kerb rather than a ramp in the air.
    if (!entry.mounted && entry.s > enterS) {
      entry.mounted = true;
      car.pitchV += KERB_PITCH;
    }
    if (!entry.dropped && entry.s > exitS) {
      entry.dropped = true;
      car.pitchV -= KERB_PITCH;
    }
  }

  function update(dt) {
    clock += dt;
    const rush = haste();

    // --- Is there room for one more? ----------------------------------------
    // Both intakes below ask this, and the taxi's asks it about a lot that is being *held* for it:
    // a live ticket stops any ambient car being taken from the tap onward, so whatever is in the
    // queue when the player sets off is the worst it can get.
    const room = () => queue.length < CAPACITY
      // ...and only if the back of the queue has cleared the mouth, or the car turns in on top of
      // one that has not moved up yet.
      && (!queue.length || queue[queue.length - 1].s >= GAP);

    // --- Take the player in, if they were sent ------------------------------
    // Before the ambient roll, so a car arriving on the same frame cannot take the last place in a
    // lot that is being held for the taxi.
    // A free-driven taxi (`free` on the ticket) is not caught on the lane: driving past the mouth is
    // driving past (Tyler, 2026-12-02: "I just drove straight past the burger joint and got sucked
    // into it"). It is taken once it has turned in through the entrance and is coming over the kerb
    // onto the lot (`onTheLot`).
    if (ticket?.stage === 'invited' && ticket.free && (!ticket.willing || ticket.willing())) {
      const s0 = onTheLot(ticket.car, main, ticket.willing ? stops[0] - enterS - 0.5 : undefined);
      if (s0 != null && queue.length < CAPACITY && (!queue.length || queue[queue.length - 1].s >= s0 + GAP)) {
        take(ticket.car, s0, ticket);
      } else if (back && s0 == null && !queue.length) {
        // In over the far kerb (Joystick mode, 2026-12-22): the lane driven the other way.
        const s1 = onTheLot(ticket.car, back);
        if (s1 != null) take(ticket.car, s1, ticket, back);
      }
    }
    if (ticket?.stage === 'invited' && !ticket.free && atTheMouth(ticket.car)) {
      const ahead = shortOfMouth(site, ticket.car);
      if (ahead <= DECIDE_AHEAD && ahead > -CATCH) {
        ticket.approached = true;
        if (ahead <= 0 && room()) take(ticket.car, -ahead, ticket);
      } else if (ticket.approached && ahead <= -CATCH) {
        // Past the mouth and still on the road: a full lot, or a taxi weaving wide enough at the
        // driveway that `atTheMouth` lost it for the two frames that mattered. Reported rather than
        // retried here — the lot has no idea how to send a car round the block, and the module that
        // does is the one that asked (game/burgerrun.js).
        ticket.missed = true;
        ticket = null;
      }
    }

    // --- Take on whoever wants a burger -------------------------------------
    // ...unless the lot is being held for the player, in which case nobody is taken and every roll
    // in flight is dropped: a car that was rolled a burger while the taxi was on its way must not
    // still be holding that coin flip when it comes past again a minute later.
    if (ticket || held) decided.clear();
    for (const car of cars) {
      if (ticket || held) break;
      if (!eligible(car)) { decided.delete(car); continue; }
      const ahead = shortOfMouth(site, car);
      if (ahead > DECIDE_AHEAD || ahead < -CATCH) { decided.delete(car); continue; }
      if (!decided.has(car)) decided.set(car, !fedRecently(car) && rng.chance(enterChance));
      if (ahead > 0) continue;

      const wants = decided.get(car);
      decided.delete(car);
      if (!wants) continue;
      if (!room()) continue;
      // `ahead` is negative here: how far past the driveway the car got this frame. The entry arc
      // leaves tangent to the lane, so that overshoot is the same distance along the path.
      take(car, -ahead);
    }

    // --- Drive the lot ------------------------------------------------------
    // Front of the queue first, so each car has its leader's settled position to measure against.
    for (let index = 0; index < queue.length; index++) {
      const entry = queue[index];
      const { path, stops, holdS } = entry.way;
      const taxi = Boolean(entry.ticket);
      const brake = rush && ticket ? rush.brake : BRAKE;
      const accel = rush && ticket ? rush.accel : ACCEL;
      // In the taxi's way with nothing left to do but stand there: off it goes.
      if (rush && ticket && !taxi) entry.dwell = 0;

      // A wreck in the lot stays where it is. Only the taxi can be one — ambient cars in here are
      // out of the collision test entirely (see the top of this file) — and it is how a run that
      // ends while the player is at the window looks: the car stops, and the queue behind it holds,
      // because the limit each of them takes from its leader is the leader's own `s`.
      if (entry.car.crashed) {
        entry.v = 0;
        entry.car.v = 0;
        continue;
      }

      // How far this car may get this frame, from whichever of the three things is nearest: the
      // stop it has not finished with, the kerb it is waiting to cross, or the car in front.
      let limit = path.total;
      if (entry.next < stops.length) {
        limit = stops[entry.next];
      } else if (entry.s < holdS) {
        // Past the last window and up to the kerb. The question closes at the line, exactly as it
        // would in traffic: a car half way round the last arc is committed.
        if (!mergeClear(entry.way, rush && taxi ? rush : undefined) && entry.held < HOLD_MAX) {
          entry.held += dt;
          limit = holdS;
        }
      }
      const leader = queue[index - 1];
      if (leader) limit = Math.min(limit, leader.s - GAP);

      // Brake to a stop *on* the limit rather than at it: the speed a car may be doing with `room`
      // left is the speed it can still shed in that distance. Which is also what makes a queue
      // shuffle forward the way one does — each car's cap is set by where the car ahead of it got
      // to, so the whole line eases rather than lurching.
      const room = Math.max(0, limit - entry.s);
      // ...except that the end of the path is not a stop to a taxi in a hurry: it goes out onto the road
      // rolling, where an ambient car all but stands at the end of the arc and pulls away from there.
      const rolling = rush && taxi && limit === path.total;
      const cap = Math.min(cruiseAt(entry.s, entry.way, taxi), rolling ? Infinity : Math.sqrt(2 * brake * room));
      entry.v = cap < entry.v
        ? Math.max(cap, entry.v - brake * dt)
        : Math.min(cap, entry.v + accel * dt);
      entry.s = Math.min(limit, entry.s + entry.v * dt);

      // Sitting at a window. Keyed on being *at* the stop and stopped, not on the clock, so a car
      // held back by the one in front does not serve its own dwell from the middle of the lane.
      if (entry.next < stops.length && entry.s >= stops[entry.next] - 0.06 && entry.v < 0.25) {
        if ((serveOnArrival || entry.ticket?.visit) && entry.ticket && entry.next === stops.length - 1) entry.ticket.served = true;
        entry.wait += dt;
        if (entry.wait >= entry.dwell) {
          entry.next += 1;
          entry.wait = 0;
          entry.dwell = entry.next < stops.length
            ? dwellFor(entry.next, Boolean(entry.ticket))
            : 0;
          if (entry.next >= stops.length) {
            served += 1;
            // Handed their order. This is the moment the reward is paid rather than the handover at
            // the kerb a couple of seconds later: what the player is being paid *for* is the visit,
            // and the visit ends at the window. See game/burgerrun.js.
            if (entry.ticket) entry.ticket.served = true;
          }
        }
      }

      place(entry, dt);
    }

    // --- Hand the front of the queue back to traffic -------------------------
    // Only ever the front car, and only once it has run out of path. `releaseCar` fails when the
    // lane it wants is not in the network, which the site filter rules out — but if it ever does,
    // the car simply stays at the merge point and tries again next frame rather than being dropped
    // on nothing.
    while (queue.length && queue[0].s >= queue[0].way.path.total) {
      const entry = queue[0];
      const { merge } = entry.way;
      const v = entry.v;
      if (!releaseCar(entry.car, merge.d, merge.i, merge.j, merge.back)) break;
      // Speed survives the handover: a car that arrives on the lane at a standstill has visibly
      // been teleported there.
      entry.car.v = v;
      entry.car.prevV = v;
      // The taxi is not put on the cooldown: `FED_COOLDOWN` is there to stop *ambient* traffic doing
      // laps of a restaurant in front of the player, and the player doing laps of one is a choice
      // they are paying a fare's clock for. It also releases the lot, which has been held since the
      // tap — and the ticket goes with it, because a ticket is one visit.
      if (entry.ticket) {
        entry.ticket.stage = 'out';
        if (ticket === entry.ticket) ticket = null;
      } else {
        fed.set(entry.car, clock);
      }
      queue.shift();
    }
  }

  /**
   * Fill the lot, for the review framings.
   *
   * Shot mode ticks the world once and freezes it, so a drive-through left to fill itself is a
   * drive-through photographed empty — the same problem the helicopter, the flock and the roadworks
   * all have, and the same answer they use. Cars are taken from wherever they happen to be, which
   * is what "staged" means: the point of the shot is the lot, not the road the car came off.
   *
   * Places them at the window, at the board, and one behind, and sets each one's clocks so a
   * screenshot catches a queue rather than three cars that have all just arrived.
   */
  function settle() {
    // One pulling out, one at the window and one queued behind it — rather than one at each stop,
    // which does not fit: on the narrowest block the board and the window are 3.2 apart and two
    // cars need 4.2. That is a fact about the lot rather than about the shot, and the live queue
    // meets it the same way, by waiting short of the board until the window clears.
    const at = [
      { s: holdS - 1.2, next: stops.length },
      { s: lastStop, next: stops.length - 1 },
      { s: lastStop - GAP, next: Math.max(0, stops.length - 2) },
    ];
    for (const spot of at) {
      // Never behind the mouth: the entry arc is on the carriageway, and a car parked there for a
      // screenshot is a car parked in the road.
      if (spot.s < enterS || queue.length >= CAPACITY) break;
      // Any car that is on a road and not the player's. Unlike the live path this does not care
      // which road or which way — a still has no continuity to keep.
      const car = cars.find((c) => !c.isTaxi && !c.isTruck && !c.police && !c.guest && !c.crashed
        && !c.staged && c.state === 'drive');
      if (!car) break;
      const pose = poseAt(spot.s);
      stageCar(car, pose.x, pose.z, pose.yaw);
      queue.push({ car, way: main, s: spot.s, v: 0, next: spot.next, wait: 0, dwell: dwellFor(spot.next),
        held: 0, mounted: true, dropped: false });
    }
    // One frame's worth of placement, with no time passing: enough to write every transform.
    for (const entry of queue) place(entry, 0);
  }

  /**
   * The player is on their way: hold the lot, and take the taxi in when it reaches the mouth.
   *
   * Returns the ticket, which is the whole of the conversation between here and game/burgerrun.js —
   * polled every frame rather than delivered as callbacks, because every field on it is a *state*
   * the caller has to be able to read late (a frame the run was paused on, a `?shot=` render) rather
   * than an event it has to be awake for:
   *
   *     stage       'invited' → 'inlot' → 'out'
   *     approached  has the taxi come inside the decision window yet
   *     served      handed its order at the window — the frame the reward is paid
   *     missed      it went past. The ticket is dead; take another one to try again.
   *
   * Replacing a live ticket is legal and is what a second tap does: the old one is dropped where it
   * stands. Only an *invited* one can be dropped, though — a taxi already in the lot is being driven
   * by this module, and there is nowhere to put it down between the two kerbs.
   */
  function inviteTaxi(car, { free = false, willing = null } = {}) {
    if (ticket?.stage === 'inlot') return ticket;
    ticket = { car, stage: 'invited', approached: false, served: false, missed: false, free, willing };
    return ticket;
  }

  /** Straight to the last window, for as long as the visit says. */
  function hurry(entry) {
    entry.next = Math.max(entry.next, stops.length - 1);
    if (entry.next === stops.length - 1) entry.dwell = entry.ticket.visit.dwell;
  }

  /**
   * Put the taxi in the lot from wherever it is, just off the road: the lunch rush's cut (main.js), made
   * under black. Whoever is still in the lane is moved along to make room, which nobody can see.
   */
  function admit(car, visit) {
    if (ticket?.stage === 'inlot') return express(visit);
    ticket = { car, stage: 'invited', approached: true, served: false, missed: false, free: false, visit };
    const s0 = enterS - KERB_BEFORE;
    let floor = s0 + GAP;
    for (let k = queue.length - 1; k >= 0; k--, floor += GAP) queue[k].s = Math.min(main.path.total, Math.max(queue[k].s, floor));
    take(car, s0, ticket);
    hurry(queue[queue.length - 1]);
    return ticket;
  }
  /** The taxi is in already, having driven in: the rest of its visit goes at `visit`'s pace. */
  function express(visit) {
    ticket.visit = visit;
    ticket.served = false;
    for (const entry of queue) if (entry.ticket === ticket) hurry(entry);
    return ticket;
  }

  /** Give the lot back to the traffic. A visit already under way finishes; nothing else does. */
  function dismissTaxi() {
    if (ticket?.stage === 'invited') ticket = null;
  }

  return {
    update,
    settle,
    inviteTaxi,
    dismissTaxi,
    admit,
    express,
    /** Take no more ambient cars while `on`: the lunch rush is offered, and the taxi is wanted in here. */
    hold(on) { held = on; },
    /**
     * For the ⚙️ panel and the probe: who is in the lot, how many have been through it, the module's
     * own clock — which is the cheapest way to tell from a live page that this is being ticked at
     * all, given the lot is empty most of the time by design — and whether the player is expected.
     */
    state: { queue, served: () => served, clock: () => clock, ticket: () => ticket },
  };
}
