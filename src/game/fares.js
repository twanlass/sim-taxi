import * as THREE from 'three';
import {
  GRID_I, GRID_J, halfRoadX, halfRoadZ, isParkBlock, isParkwayMid, isCornerBent, isRiverBlock, lineX, lineZ, nodeX, nodeZ,
  leftOf, legalExits, nextIntersection, rightOf, METRO,
} from '../city/grid.js';
import { hoodAt } from '../city/metro.js';
import { KERB_H } from '../city/ground.js';
import { createPassengerPin, createDestinationPin, PASSENGER_HIT } from '../geometry/marker.js';
import { RIGHT, VIEW_UP } from './camera.js';
import { createPerson } from '../geometry/person.js';
import { inkAs } from './inkclass.js';
import { OBJECT_HEADS, createLookDeck } from '../geometry/people.js';
import { EJECT_REACH } from './ejector.js';
import { feetShort, nearMissOn } from './nearmiss.js';
import { taxiSideToward, taxiDoorPoint } from '../geometry/taxi.js';
import { createCurseBubble } from '../geometry/cursebubble.js';
import { createFareMarker } from './faremarker.js';
import { sightlineClear } from './sightline.js';
import { RING_R, RING_Y } from '../geometry/targetring.js';
import { PALETTE } from '../palette.js';
import { pathLook } from './routeline.js';
import { urgencyLevel, URGENCY_SEGMENTS, fareColor } from './urgency.js';
import { popEnvelope, popHighlight, POP_TIME, POP_SCALE_RIDER } from './selectpop.js';
import { chainSeconds, planOrigin } from './route.js';
import * as difficulty from './difficulty.js';
import { makeRng } from '../util/rng.js';
import { LUGGAGE_ODDS, LUGGAGE_COLORS } from '../geometry/luggage.js';
import {
  createSpecialRiders, createParty, markOf, partyPay, THRILL_TIP, THRILL_PATIENCE, PLAIN_MARK, PLAIN_HEADS,
} from './specialriders.js';
import { poseSpill, spillSeconds } from './spillrun.js';

// The fare loop: a passenger waits at an intersection under a diamond coloured by how long they'll
// keep waiting, the taxi collects them, a drop-off ring appears in that same colour, the taxi
// delivers. Any fare's timer running out ends the run.
//
// **One fare, one hue, everywhere it speaks** — the crystal, the ring at the far end of the trip
// and the band of paint between them, all off `colorOf` below. See game/urgency.js.
//
// Each fare is its own little state machine (`waiting → riding → gone`) carrying its own clock, its
// rider, its drop-off and the one marker that travels between them; up to MAX_FARES run at once.

// One deadline for the entire fare — spawned to delivered — and it does NOT restart when the
// rider gets in. Collecting them quickly is what buys the time to deliver them, which is the whole
// tension of the game.
//
// **It is budgeted from the work, not flat.** A rider's clock is
// `difficulty.fareLimit(estimated driving seconds, deliveries)`, computed once at spawn — so a
// corner-to-corner haul and a hop next door are the same *difficulty* rather than the same number
// of seconds, and the ramp tightens the margin over the run. See `budgetFor` below.
//
// A flat 60s was what shipped before, and the reason it went is worth keeping: it made trip length
// the dominant source of difficulty and none of it was under anyone's control. `tools/soak.mjs`
// named it as its own biggest noise source — "one corner-to-corner fare eats 40s against a 17s
// average, and on some seeds even a perfect player loses the very first fare". Every fairness rule
// in this file used to exist to paper over that: extras were held near the current drop-off
// because a flat clock could not pay for a distant one.
//
// FARE_SECONDS survives as the debug panel's manual override and as the value a pinned clock falls
// back to. Setting it (from the ⚙️ panel, or `setFareSeconds`) takes the budget out of the loop
// entirely, which is what you want when you are tuning something else and need the clock to hold
// still.
export const FARE_SECONDS = 60;

/**
 * Fare price = FARE_BASE + FARE_PER_BLOCK × Manhattan distance in blocks between the pickup and
 * drop-off intersections. Real taxis charge a flag drop plus a per-mile meter, and a flat rate
 * made every rider worth the same regardless of the effort — a corner-to-corner haul paid the same
 * as a one-block hop right next door. The base survives the tiniest trip (a 1-block ride still
 * pays enough to be worth taking), and the per-block slope pays a long haul for the clock it eats.
 *
 * The player no longer sees the length before choosing: the distance bar that used to advertise it
 * went with the meter, so the kerb offers a clock and a place, and what the trip turns out to be
 * worth is settled on delivery.
 *
 * Calibrated so a median-length trip (~5 blocks) pays $20 — the old flat rate — which keeps the
 * soak suite's earnings roughly where they were. Range: $8 (1 block) → $35 (10 blocks, the
 * diameter of the grid).
 */
export const FARE_BASE = 5;
export const FARE_PER_BLOCK = 3;

/**
 * What the burger costs, in dollars off the run's cash.
 *
 * The boost was free before this, and free is what made the secret a strictly-better detour for a
 * player who had already found it: the trip's only price was the clock, so any tap taken while the
 * taxi was going that way anyway was pure profit. A price is what turns that into a decision the
 * second time as well as the first.
 *
 * Ten against a fare board that pays $8 for the shortest ride and $20 for a median one (`FARE_BASE`
 * and `FARE_PER_BLOCK` above), before the combo meter multiplies it — so a burger is half a plain
 * fare and a fifth of one paid at ×2.5, which is the right way round: the tank matters most when the
 * multiplier is small and the cash matters most then too. Deliberately *not* scaled by that
 * multiplier, because the reward it buys is a flat 2.25 seconds of boost at every point in the run
 * — a price that climbed with the board would make the same purchase steadily worse for no reason
 * the player could see.
 *
 * Charged at the window, on the frame the order is handed over — the same moment the boost is
 * poured and for the same reason: what the player is paying for is the visit, and the visit ends
 * there rather than at the kerb a couple of seconds later.
 */
export const BURGER_PRICE = 10;

/**
 * What a repair at the depot costs, off the run's cash (see game/depotrun.js).
 *
 * The visit holds every clock on the board, so without a price its only cost is the drive there —
 * and a player at a fifth of their HP with time in hand got a whole car back for fifteen seconds of
 * driving. $25 is a median fare and change early on, and less than a single fare by the last shift:
 * a real decision at the start of a run, a routine one at the end. Flat, like the burger, and for
 * the burger's reason. Taken through `charge`, so an empty till pays what it has rather than
 * refusing the repair or going into debt.
 */
export const REPAIR_PRICE = 25;

/**
 * What a full tank of Loco costs at the gas station, from empty — and it is charged **pro rata**:
 * the pump takes what the tank is missing and the price is that share of this, rounded up to a
 * whole dollar (`gasPriceFor`). Tyler asked for "$15 for a full tank" (2026-11-29).
 *
 * Pro rata rather than flat, because a flat fifteen buys the same fill at a third of a tank as at
 * none and the burger's 2.25s for $10 next to it would be a joke: from empty this is 15s of boost
 * for $15, a dollar a second, against the burger's $4.44 a second. It undercuts a delivery on
 * purpose — a full tank is three fares' worth of fuel for less than one median fare — so what keeps
 * it from replacing the delivery loop is the same thing that prices the burger: the detour, on
 * whatever clock is running in the back. Like the repair, refused on a tank with nothing to fill.
 */
export const GAS_PRICE = 15;
/** The pump's price for `missing` (0..1) of a tank. Never less than a dollar. */
export const gasPriceFor = (missing) => Math.max(1, Math.ceil(GAS_PRICE * missing - 1e-9));

/** Blocks between two intersections. */
export const blockDistance = (a, b) => Math.abs(a.i - b.i) + Math.abs(a.j - b.j);

/** What a trip from `pickup` to `dropoff` is worth. */
export const priceFor = (pickup, dropoff) =>
  FARE_BASE + FARE_PER_BLOCK * blockDistance(pickup, dropoff);

/**
 * The size of the mesh pool, and so the hard ceiling on the board.
 *
 * How many of these are actually *allowed* at any moment is `difficulty.maxFares(delivered)`,
 * which climbs 1 → 2 → 3 → 4 over the run. This constant is only the pool: one slot's worth of
 * meshes (a person, two pins, a marker) and one rider-finder chip are built per unit at startup,
 * so it has to cover the ramp's ceiling and there is no reason for it to exceed it.
 *
 * The taxi has one seat, so every fare beyond the first is someone *waiting* — a clock draining on
 * the kerb while you decide who to grab. Two waiting riders is where the game turns into a
 * prioritisation puzzle: you can't take both, and the wrong pick loses one of the two clocks.
 *
 * **Three waiting is readable, which it once was not.** This constant was 3 with a comment saying
 * three waiting riders "stops being readable at play zoom before it stops being solvable". That
 * judgement was made against the old meter — a bright ~67 × 27px slab over each rider's head — and
 * it did not survive the diamond that replaced it at ~29px: `?shot=11` renders a full four-fare
 * board and the four markers sit well apart, each a distinct hue with a matching disc on the road.
 * The finding is worth more than the inheritance, so the board goes to four.
 */
export const MAX_FARES = 4;

/**
 * How many riders the player may let run out of time before the run ends. Picked over "any expiry
 * ends the run" so that clocks can be budgeted as if each rider were the one you take next — two
 * riders on the kerb late in the ramp cannot both be made, and choosing which to drop is the game.
 *
 * A rider **aboard** whose clock runs out is a strike too. It used to end the run outright, on the
 * theory that picking them up was the commitment, and in play it read as a bug: the HUD shows three
 * rings and nothing that says the rider in the cab is worth all three (Tyler, 2026-10-06). The
 * price of the rule being one rule is that grabbing a rider you cannot make is cheaper than it was —
 * a strike rather than the run — which is the lever to pull if that turns out to be exploited.
 * A VIP or a robber running out costs no strike, for their own reasons below.
 */
export const MAX_STRIKES = 3;

/**
 * The driver's star rating, which is how the strikes above are shown by default (Tyler,
 * 2026-10-09): the run opens at RATING_START and every strike takes a whole star off it, so the
 * run ends when the rating reaches RATING_START - MAX_STRIKES. It is the same three lives as the
 * rings, reskinned — the rule is still counted in `state.strikes` and nothing about which riders
 * cost one changed. What the theme buys is the reading: "your rating is too low" is an ending a
 * player already understands from every rideshare app, where "three strikes" had to be learned.
 * `?rating=off` puts the rings back (main.js).
 *
 * Packages and the burger run have no clock, so they cannot be failed and cannot cost a star.
 */
export const RATING_START = 5;
export const RATING_FLOOR = RATING_START - MAX_STRIKES;
export function ratingFor(strikes) { return RATING_START - strikes; }

/**
 * How long a shift is, in seconds of fare clock (Tyler's idea, 2026-10-19): the run is a fixed
 * length and the score is what the taxi earns in it, so every run on the table is the same size and
 * the cash on it is comparable. `?shift=classic` is the old endless run, ended only by the rating,
 * a wreck or a bust; `?shift=N` pins the length for tuning.
 *
 * Five minutes because of where runs already end on their own. The sweep's perfect players are
 * done around the ninth to twelfth fare (difficulty.md) and FARE_CYCLE puts a delivery at ~35s, so
 * an unshifted run lasts five to seven minutes. A shift longer than that changes nothing for most
 * players; at five, a player who keeps their rating finishes on the clock, and one who doesn't is
 * fired first.
 *
 * **The stars stay.** A clock alone makes every rider free to drop — the optimal shift would be to
 * grab whoever is nearest and let the rest time out — so the rating is what keeps a rider's own
 * clock worth reading. The shift is the run; the rating can still end it early.
 *
 * It counts the same seconds a fare's clock does: held while the tutorial talks (`paused`), and not
 * ticked at all while main.js holds the fare loop (the vignette, the garage, the wipe).
 */
export const SHIFT_SECONDS = 300;

// --- VIP pickups ---------------------------------------------------------------
//
// A rare, cash-rich rider layered on top of the ordinary board: a fixed-purple diamond (see
// faremarker.js) instead of the usual urgency scale, a clock cut down from the ordinary budget,
// and — the one rule that makes it pure upside — missing one never ends the run. It only costs
// the bonus, and the rider storms out of the cab (see `beginBail`) rather than taking the game
// down with them.
//
// The payout is the ordinary distance price times VIP_PAYOUT, stamped at spawn like every other
// price on the board (see spawnFare), and then times the combo meter at the drop-off like every
// other fare (see "The combo meter" below).
//
// There used to be a second, VIP-only streak on top — 3×, then 4×, then 5× for VIPs delivered
// back to back, reset by a miss. It went with the shift multiplier when run bonuses replaced both:
// the multipliers the player can see are the ones on the trip they are driving.
// Three ordinary fares is still the number that makes a detour worth taking on sight.
const VIP_MIN_DELIVERED = 1;      // never on the tutorial fare — nothing to distinguish it against yet
const VIP_COOLDOWN = 55;          // seconds between opportunities, so a VIP stays a rare event
const VIP_CHANCE = 0.16;          // chance a qualifying spawn actually becomes one
const VIP_PAYOUT = 3;

// --- Santa ---------------------------------------------------------------------
//
// The Snow Day's special rider (Tyler, 2026-11-26: "Add a Santa as a special rider pickup"). Once a
// run, on a snow day only (`santaOn`, which main.js answers from the day), a rider at an ordinary
// kerb is Santa: the coat, the beard and the toy sack (`setSanta` in geometry/person.js), under the
// same icon as anybody else. He wore the purple "!" at first, and that is for the events: "he's just a
// fun easter egg pickup" (Tyler, 2026-12-29). He pays SANTA_PAYOUT times the distance price, stamped at spawn like a VIP's,
// and is otherwise an ordinary fare — the ordinary clock, the ordinary miss. A VIP's cut clock is
// what makes a VIP a gamble; Santa is a present, and the only decision is whether to go and get him.
const SANTA_MIN_DELIVERED = 2;   // after the run is under way, never the tutorial fare
const SANTA_CHANCE = 0.35;       // per qualifying spawn, so he turns up a few rides in, not on the dot
const SANTA_PAYOUT = 3;
// Off by default (Tyler, 2026-10-21: "let's not spawn the mystery rider anymore"). Everything
// below still works — `?vip=classic` (`VIP=classic` headless) brings them back on the old odds.
const VIP_SPAWNS = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('vip') === 'classic'
  : globalThis.process?.env?.VIP === 'classic';

// --- Luggage ---------------------------------------------------------------------
//
// Some riders are going somewhere: a suitcase on the kerb beside them or a duffel in the hand
// (geometry/luggage.js; Tyler, 2026-12-05). Pure scenery — the bag changes
// neither the clock nor the pay, and goes in and comes out of the taxi with its owner. Never on the
// bank rider, a robber or Santa, who each carry their own story already. Drawn from its own stream
// (`luggageRng`) so handing out bags does not reshuffle where riders spawn. `?luggage=classic`
// (`LUGGAGE=classic` headless) leaves every rider empty-handed.
const LUGGAGE_SHARE = 0.4;
// Once its owner is getting into a car the bag shrinks away in the hand, and stays away: not in the
// ejector seat, not on the magnet, and not at the drop-off (Tyler, 2026-12-29, over a duffel floating
// a head's height behind a rider in the seat: "hide luggage when riders hop on the taxi, regardless if
// they ride inside, on a magnet, or an ejector chair. Simplifies the visuals too"). Shrunk rather than
// faded, because the ink outline is drawn round a see-through bag as firmly as round a solid one.
const STOW_SECONDS = 0.3;
const LUGGAGE_ON = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('luggage') !== 'classic'
  : globalThis.process?.env?.LUGGAGE !== 'classic';

// Riders are dealt from a deck of strangers (geometry/people.js), two of the fifty with a cactus or a
// traffic light for a head.
const LOOKS = 50;
/** Seconds each slot's hail is behind the one before it. */
const WAVE_STAGGER = 1.37;
// The share of the clock left when a rider starts to lose their temper; at nothing they are stamping.
// A quarter, which is where the marker's own ring has gone red: any earlier and a board of riders with
// half their time in hand looks angry with you.
const TEMPER_FROM = 0.25;

// --- The bank rider ---------------------------------------------------------------
//
// A rider on the bank's steps, and the only way a robbery starts (the default; `?bankfare=classic`
// keeps the drive-past). They are an ordinary fare in every respect but where they stand — the
// bank's doorstep rather than a kerb corner — and one coin, tossed when they spawn and read when
// the taxi pulls up: heads they get in like anybody else, tails the robber comes out of the door,
// shoves them over and takes their seat (game/bankjob.js). The toss is only half of it — the
// robbery's own fairness gates still have to pass at that moment (`swapReady`, game/robbery.js),
// and when they don't the rider simply gets in.
//
// Tossed at spawn rather than at arrival so it comes off this module's own seeded stream: a
// `?run=` replays the same robberies.
//
// Unmeasured. The drive-past fired whenever the taxi passed the door with the gates open — 18
// robberies in 30 autoplay runs (CALM_LEVEL in game/robbery.js) — and this fires only when the
// player takes the bank rider and the coin agrees, so expect it rarer until these are tuned.
/**
 * The bank rider waits under the purple side-quest "!" (main.js) rather than an urgency pie — they
 * are the way into the robbery, an offer more than a fare (Tyler, 2026-10-21). `?questmark=classic`
 * keeps the pie. Browser-only; headless tools get the pie.
 */
const questMark = () => typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('questmark') !== 'classic';
const BANK_MIN_DELIVERED = 2;     // the robbery's own MIN_DELIVERED: no rider at the bank before then
const BANK_COOLDOWN = 35;         // seconds after a bank rider leaves the board before the next
const BANK_CHANCE = 0.3;          // chance a qualifying spawn is the bank rider
// The coin is loaded, and it loads further every time it lets the player off (Tyler, 2026-10-14):
// even odds on the first bank rider of a run, then BANK_ROBBER_STEP more for each bank rider who got
// in and rode, up to BANK_ROBBER_MAX — a player who keeps taking the bank's fares is pushing their
// luck, and the game should say so. A robbery puts it back to even, so it does not then fire on
// every visit for the rest of the run: 50, 65, 80, 95, robbery, 50... A rider who got in because
// `swapReady` refused on tails counts as one who rode — from the player's seat, nothing happened.
// Rolled at spawn like the coin always was, so the odds are the ones standing when the rider
// appears. `?robberyodds=classic` keeps a fair coin.
const BANK_ROBBER_ODDS = 0.5;     // the coin's first toss of a run (and every toss under classic)
const BANK_ROBBER_STEP = 0.15;    // added per bank rider who rode
const BANK_ROBBER_MAX = 0.95;     // never a certainty
// For testing (Tyler, 2026-10-19): every bank rider is the robbery — the coin always comes up tails
// and the ramp above is bypassed. Set false to restore 50/65/80/95. The robbery's own fairness gates
// (`swapReady` in game/robbery.js) still apply, so a VIP on the board, a rider running out, or a
// patrol car already chasing will still let the bank rider simply get in.
const BANK_ROBBER_ALWAYS = true;

// Where the taxi has to be to collect the bank rider: on the bank's own street, level with the
// steps (Tyler, 2026-10-17; `?bankpickup=classic` for the junction's ARRIVE_RADIUS). Measured from
// where the rider stands, in the frontage's frame — `u` along the façade, `v` out across the road.
//
// The junction radius was the trouble. The bank's door is mid-block, so the junction it belongs to
// is ~10 units along the street from it (nearestJunction in game/robbery.js breaks the tie), and a
// 9.6 circle round *that* fires with the taxi on the cross street, round the corner — a block and
// a half from a robber the cut then has to frame from there.
//
// BANK_REACH_ALONG keeps the whole window on the frontage: the junction centre is 11.7 along from
// the stand, so its box starts at ~7.7 and the cross street's near lane at ~9.7. 12 units of window
// is still 38 frames at a boosting 19 u/s. BANK_REACH_ACROSS takes both lanes of the street,
// measured over twelve cities: 2.2 for the near lane, 6.2 for the far one, 8.87 on a divided
// arterial — and stops short of the street behind the bank, 12.47 out the other side.
const BANK_REACH_ALONG = 6;
const BANK_REACH_ACROSS = 10.5;

// The clock is a fraction of the run's own pace rather than a flat number, so a VIP tightens
// along the same ramp as everything else — just harder. Never below VIP_MIN_PACE, which is about
// as fast as a taxi holding Loco Mode at every chance actually gets round the map
// (`LOCO_PACE_SELF` in tools/autoplay.mjs): a VIP is meant to be the hardest drive on the board,
// not one nobody could make. `Math.ceil` rather than `Math.round` for the same reason.
//
// A VIP used to be the one rider budgeted to be served next while everyone else's clock covered
// the whole queue, and that difference was what made it hard: measured over 20 runs, budgeted
// behind the kerb it arrived with 63.9 seconds unspent, budgeted next with 8.8. Every rider is
// budgeted next now (see `budgetFor`), so what is left to set a VIP apart is this factor, and the
// fact that letting one go costs the streak rather than a strike.
const VIP_PACE_FACTOR = 0.85;
const VIP_MIN_PACE = 0.8;
const VIP_CLOCK_FLOOR = 10;

// --- The bank robbery's rider --------------------------------------------------
//
// A robber who gets into the taxi outside the bank — see `spawnRobber` below and game/robbery.js
// for what puts one there. From this file's point of view they are an ordinary fare that skipped
// the kerb: already aboard on the frame they appear, already `directed`, with a drop-off drawn at
// the far end of the map and a clock loose enough to spend on the police.
//
// Three numbers, and each of them has a different job.

// How much of the run's own pace a robber's clock gets. **Generous on purpose**: the getaway is the
// longest drive in the game and the point of it is the police, so the clock is there to pay the
// bonus rather than to threaten the trip. At 0.62 of the old slack it came to `work × 1.05` from
// the very first robbery, which left no seconds to spend on a roadblock, a detour or a ram, and
// turned the chase into something to get away from rather than something to play with. At 1.3
// over a floor of 1.6 a getaway always has at least 60% more clock than cruising would need —
// which late in the ramp, where an ordinary rider's pace is below 1, makes it the loosest clock on
// the board by a long way.
const ROBBER_PACE_FACTOR = 1.3;
// ...and never below this, however late in the run.
const ROBBER_MIN_PACE = 1.6;
const ROBBER_CLOCK_FLOOR = 20;

/**
 * How many blocks short of the furthest free corner from the bank the getaway may land.
 *
 * **A getaway runs to the far side of the map.** Every free junction is scored by block distance
 * from the bank and the drop-off is drawn from the furthest band — the furthest, or one short of
 * it, so a city's robberies do not all end on the same kerb. It was eight random darts with the
 * furthest kept (median 7 blocks, range 5 to 9 over 55 cities), which still let a getaway end
 * five blocks out; the point of the event is the chase, and a chase wants the longest road the
 * city has. `pickFarthest` uses the same predicate as every other draw, so the rules a drop-off
 * obeys (claimed corners, river, sightline, the bank's own block) are unchanged — it only stops
 * leaving the distance to chance.
 *
 * It shipped capped at four blocks for one revision, and the measurement behind that cap is worth
 * keeping because it names what a long getaway actually costs. A robbery takes the seat for the
 * length of its trip, and every rider standing on a kerb while it runs is spending a clock that
 * was budgeted without it (see `budgetFor`). The longer the getaway, the more of other people's
 * clocks it eats — and nothing about the robber's own clock touches that, because the robber's
 * clock is not the one running out. Uncapped *and* with no gate on the board's state, that took a
 * perfect player from a 13.9-fare mean on $339 down to 9.8 on $239 over 30 paired runs: an event
 * whose reward is a cash bonus made runs poorer.
 *
 * What pays for the distance now is `CALM_LEVEL` in game/robbery.js, which is the gate rather than
 * the cap: a robbery will not start while anybody on the kerb is already in trouble, so the clocks
 * a long getaway spends are ones that had room to spare. The table on that constant is the
 * measurement, and it is the one to move if this number is ever turned down again.
 *
 * Still not a floor: it is the furthest *free* band, so on a board already holding four fares and
 * a courier's two corners it is whatever is left — the honest answer there is a shorter trip, not
 * no robbery.
 */
const ROBBER_DROPOFF_SPREAD = 1;

/**
 * What a getaway pays, in dollars: a flat base stamped at spawn, and a bonus paid in full at a full
 * clock and nothing at all at an empty one. $150 for a clean getaway, $100 for one landed on the
 * last second — so the event always pays, and how much is the whole of what the player is driving
 * for.
 *
 * **This is the one price in the game that is not settled at spawn**, and the exception is the
 * point rather than an oversight. Every other fare is stamped when its trip is decided, because
 * metering during the trip "would punish traffic and reward Loco Mode for the wrong reasons" — and
 * for the robbery, rewarding Loco Mode is exactly the ask. The base is still stamped like everyone
 * else's; only the bonus reads the clock, and it reads it once, on the frame the drop-off resolves.
 *
 * **Flat rather than a multiple of the trip's distance price**, which is what it was: 1.5× a
 * five-plus-block trip on top of its own base came to about $50–75, two or three ordinary fares for
 * the one event in the game that takes the wheel, fills the streets with police and cannot be
 * declined. It read as a slightly better fare. At $100–150 it is five or six ordinary fares' worth —
 * a jackpot, which is what an event this loud should pay. Flat means the same number every time,
 * so a player can learn it — before any run bonus, which multiplies a robber's drop-off like any other.
 */
const ROBBER_PAYOUT = 100;
const ROBBER_BONUS = 50;

/**
 * The getaway has no clock (Tyler, 2026-10-23; `?robberclock=classic` keeps it). No crystal over the
 * roof, no bail, and ROBBER_BONUS paid in full: the clock it read was never one the player could
 * see clearly — the crystal launched from the bank door and then hung mid-air through the robber's
 * line, reading as a new rider — and the police are pressure enough. The ring and the route band
 * stay painted at full, the colour a fresh clock would give them. Headless tools get the default.
 */
const robberClock = () => typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('robberclock') === 'classic';

/**
 * The getaway's checkpoints: corners the taxi has to touch on the way to the drop-off, each one
 * refilling the boost tank (`'checkpoint'` in main.js). The drop-off is drawn first and exactly as
 * before — the far side of the map — and the checkpoints are drawn between it and the bank.
 *
 * **They exist to stretch the drive, and the stretch is capped**, because a longer getaway is
 * paid for out of every kerbside clock that runs while it does (see ROBBER_DROPOFF_SPREAD). Each
 * leg is at least `CHECKPOINT_MIN_LEG` blocks, so a checkpoint is a place to drive *to* rather than
 * a corner the taxi was passing anyway, and the whole chain is at most `CHECKPOINT_MAX_EXTRA`
 * blocks longer than the straight getaway per checkpoint (`CHECKPOINT_EXTRA_EACH`).
 *
 * Every leg is budgeted into the robber's one clock (`budgetFor`'s `via`), so the clock still
 * covers the driving it pays for, with the same 60% over it.
 */
export const ROBBER_CHECKPOINTS = 4;
const CHECKPOINT_MIN_LEG = 3;
// Per checkpoint: four of them is at most 12 blocks over the straight run. Five legs of three
// blocks are fifteen at the least, so a flat cap of 6 (what two checkpoints shipped with) leaves
// no chain at all on most cities.
const CHECKPOINT_EXTRA_EACH = 3;

/**
 * **The getaway is a heat chase by default** (Tyler, 2026-12-24): no checkpoints and no drop-off to
 * start with. The robber gets in hot, the HUD's heat meter runs down only while no cop can see the
 * taxi (game/robbery.js, `HEAT_COOL`), and when it is empty the drop-off appears a few blocks off —
 * `reveal` below. `?getaway=classic` keeps the four checkpoints and the far-side drop-off.
 *
 * Read live and overridable, because the headless tools have no URL: `setGetawayMode('classic')`
 * runs the checkpoint suites, and their default is the heat chase like the game's.
 */
let getawayMode = null;
export const setGetawayMode = (mode) => { getawayMode = mode; };
export const heatGetaway = () => (getawayMode ?? (typeof window !== 'undefined'
  ? new URLSearchParams(window.location.search).get('getaway') : null)) !== 'classic';

/**
 * How far from the taxi the drop-off turns up once the heat is gone, in blocks. Near enough that
 * the trip there is a short run, and far enough for the police to have a chance of seeing it: at 2-4
 * it took six seconds, and nobody was spotted again (HEAT_RESCIND in game/robbery.js).
 */
export const HIDEOUT_MIN = 3;
export const HIDEOUT_MAX = 5;

// --- The combo meter -------------------------------------------------------------
//
// How the job was driven — the combos landed on it — multiplies what the drop-off
// pays (game/combometer.js). Judged at the drop-off through the `judgeRun` hook main.js hands in, rather
// than stamped at spawn like the rest of a price: it is a fact about the driving, and the driving
// has not happened when the rider appears. Nothing on the board shows a price before the drop-off,
// so nothing has been promised that this could contradict.
//
// It replaced two multipliers: the shift's (1× to 2× over the ramp, stamped at spawn and shown
// nowhere) and the VIP's (3×, 4×, 5× back to back). Both paid for getting further; this pays for
// *how*. The Perfect Run did that first (×2 for a job more than half on Loco with no damage);
// the combo meter replaced it.

// Cadence and placement of every fare beyond the first.
//
// The spawn gap is what turns the game into a prioritisation puzzle rather than a burst event:
// after the tutorial delivery the board refills one rider at a time, so clocks land staggered by
// a few seconds. They drain out of phase and the player has to keep picking which one to serve.
// Spawning them all in the same frame gives one hard moment and then a quiet board, which is the
// wrong shape. It is `difficulty.spawnGap(delivered)`, which is `difficulty.pressure` turned into
// seconds: riders offered per rider one taxi can serve.
//
// RANGE / DELAY / MIN_CLOCK still shape the classic "second fare while carrying" hand-off: when
// someone is aboard and closing on their drop-off, the new rider appears near that drop-off so the
// pickup is a short hop.
//
// **The radius used to be a fairness patch, then a ramped knob, and is now neither.** Under a flat
// 60s clock an extra rider had to land near the current drop-off, because their clock had to cover
// the tail of that delivery plus a fresh pickup drive — measured 7-fare median → 3 at 1.5s reaction.
// Budgeted clocks pay for the distance explicitly (see `budgetFor`).
// Blocks from the bias point an extra rider may land within. Fixed: every clock pays for its own
// approach, so how far away a rider appears changes how long their clock is and not how hard it is,
// and it is not one of the difficulty dials (`difficulty.pace` and `difficulty.pressure` are).
const SPAWN_RADIUS = 3;

/**
 * **The metro's trip mix** (`?city=metro`, city/metro.js; Tyler, 2026-12-26: "mix it up! some
 * should be short, some should deliberately take you to new hoods to help you explore! longer fare
 * == more money"). Every number here is read only when `METRO` is set: the island draws its
 * drop-offs across the whole map as it always has, and its random stream is not touched.
 *
 * The island's unbiased draw is what the metro cannot keep. Measured with `node tools/metrofares.mjs`
 * (8 cities, the perfect player at cruise taking the nearest rider): an unbiased drop-off on a
 * 10 × 11 map is a median **7 blocks** against the island's 4 and runs to 18, a two-minute shift
 * holds about **2** drop-offs against the island's 2.9, and the cruise player missed the quota of
 * shift 2 in **8 cities of 8**. Riders were never the problem: a pickup is drawn within `SPAWN_RADIUS` of
 * the taxi in both cities, and was a median 3 blocks away in both.
 *
 * So the metro deals two kinds of trip, and says which is which on the kerb:
 *
 * - **A local hop**, most of the time: `localMin` to `localMax` blocks from the pickup, the
 *   distance drawn first and the corner second, so every length is as likely as every other (a
 *   plain draw over the diamond would favour its rim, which has the most corners). That is the
 *   island's trip, and it is what keeps a shift's count and the combo alive.
 * - **A cross-town fare**: a drop-off in a *different neighbourhood*, `longMin` to `longMax`
 *   blocks away, which is past the longest local hop and short of corner to corner. The
 *   neighbourhood is chosen first, weighted toward ones this run has not been to (`newHood`,
 *   then `offeredHood` for one it has been offered and did not take), so the long fares walk
 *   the player round the map rather than back and forth between two hoods. It pays `longPay`
 *   times the meter, and the rider **always carries a suitcase and nobody else carries anything**:
 *   in the metro a bag on the kerb is the tell, where on the island it is scenery (LUGGAGE_SHARE).
 *
 * `longShare` is the chance an eligible spawn is one. Eligible is narrower than it sounds, so the
 * share that turns up is far lower (0.75 here is **17%** of riders, 42 of 254): never the run's first `longAfter` riders, never a
 * VIP, the bank rider, Santa or a special rider (each has a deal of its own), never while another
 * cross-town rider is waiting or aboard (so a kerb always offers a hop beside it), and in a timed
 * shift never in the warm-up nor with under `longClock` seconds left, because a rider aboard at
 * the buzzer is lost (waves.js) and a fare that cannot be finished is not an offer.
 *
 * A cross-town fare counts **one** toward a shift's quota, like anybody. That is the choice it
 * puts to the player: it is the best money on the kerb and about two hops' worth of the clock.
 * Measured as shipped: a hop pays $11 to $23 (median $17) and costs a median 29 s from the tap to
 * the drop-off, $0.54 a second; a cross-town fare pays $44 to $66 (median $48) for a median 54 s,
 * $0.90 a second. A shift of hops alone holds a mean 3.1 drop-offs (the island's 2.9), and with
 * the suitcases taken as they come 2.3, for $62 a shift against the island's $52. So the quotas
 * (waves.js `timedQuotaFor`) are the island's: they can be made on hops, and the cruise player
 * that takes whoever is nearest reaches shift 3 in both cities.
 *
 * **And the kerb follows the taxi.** With the trips the island's length a shift still held a third
 * fewer drop-offs (1.9 against 2.9), and all of the difference was the drive *to* the rider:
 * 20.2 s against 12.6 s, the ride itself 19.0 s against 18.7 s. On the island a rider passed over is never far away,
 * because nowhere is; in the metro the two left on a kerb of three are four blocks behind after one
 * hop and across town after a cross-town fare, and with no clock of their own in a timed shift they
 * stand there for good. Three rules, all the metro's alone:
 *
 * - a rider turns up within `spawnRadius` blocks rather than SPAWN_RADIUS (the island's box of 3 is
 *   clipped by its coast on most draws; an unclipped one is a bigger neighbourhood than it sounds);
 * - while somebody is aboard, the next rider turns up round their **drop-off**, from the moment they
 *   get in, so there is always a fare where the taxi is about to be free (`spawnBias`);
 * - and in a timed shift an ordinary rider more than `stray` blocks, on either axis, from both the
 *   taxi and where it is headed has taken another cab: off the board with no event and no cost,
 *   and the kerb tops itself up where the taxi is. Six blocks is 135 units, which is 95 across
 *   the screen against a 16:9 frame's half-width of 92 at play zoom (camera.js `PLAY_ZOOM`) and a
 *   phone's 24, so nobody is seen to vanish; the fetch came down to 11.7 s. Never a special rider, a VIP or the bank's, never one the
 *   taxi has been sent for or a robo-taxi has claimed, and never where riders have clocks: there a
 *   rider left behind is a rider let go, and that is the game.
 *
 * The per-rider clocks (`?timedshift=classic`, Story) need nothing else: `budgetFor` already prices a
 * clock off the route's own seconds, so a cross-town rider's is long because the drive is.
 */
const METRO_TRIPS = {
  localMin: 2,
  localMax: 6,
  longShare: 0.75,
  longMin: 8,
  longMax: 13,
  longPay: 1.5,
  longAfter: 2,
  longClock: 50,
  newHood: 4,
  offeredHood: 2,
  bag: 'suitcase',
  spawnRadius: 2,
  stray: 5,
};
// Mutable for the reason difficulty.js's TUNING is: tools/metrofares.mjs plays the same cities with
// the cross-town fares switched off, to say what a shift of hops alone holds.
export const getMetroTrips = () => ({ ...METRO_TRIPS });
export const setMetroTrips = (patch) => Object.assign(METRO_TRIPS, patch);

/** A neighbourhood's name as the HUD would say it ("to Chinatown"), or null for no hood. */
const HOOD_LABELS = Object.freeze({
  downtown: 'Downtown', chinatown: 'Chinatown', harbor: 'the Harbor', uptown: 'Uptown',
  oldtown: 'Old Town', boardwalk: 'the Boardwalk', industrial: 'the Works', campus: 'Campus', mission: 'La Misión',
});
export const hoodLabel = (id) => HOOD_LABELS[id] ?? null;

/** The neighbourhood a junction's kerb corner stands in (the corner `cornerFor` picks), or null. */
export function hoodOfCorner(i, j) {
  if (!METRO) return null;
  const corner = cornerFor(i, j);
  return hoodAt(corner.x, corner.z);
}

// Arcade's rider race (Tyler, 2026-11-26: "fare choice feels indifferent", the loop's only
// challenge was speed). Three riders on the kerb at once, each on a different patience, and
// robo-taxis visibly racing for them (game/robotaxi.js `RACE`). Nothing about
// the price changes: the pick is made in a split second, so what decides it is how long each rider
// will wait and which ones a robot is already after (Tyler, 2026-11-26: "start simple"). With more riders than one taxi can serve, the
// ones you pass over have to be free to leave: a rider left on the kerb who was never sent for
// walks off with no strike. Sent for and missed, or given up aboard, is still a strike, so
// committing still costs something. Off under `?riders=classic` and everywhere but Arcade.
//
// How many riders the board keeps waiting, once the tutorial fare is delivered. MAX_FARES (4) is
// three on the kerb and one in the car, so this needs no bigger board.
export const RACE_WAITING = 3;
// Seconds between spawns while it tops up, so a board that just lost two riders refills one at a
// time rather than in a burst — and it does refill: the scarcity is in the race for each rider, not
// in an empty map.
const RACE_GAP = 4;
// Each race rider's clock is the ordinary budget (`budgetFor`) times a patience drawn from this
// range, so three riders up at once drain visibly differently: one impatient, one easy-going. The
// crystal over each is still the read. Floored at the curve's own clock floor.
export const RACE_PATIENCE = Object.freeze([0.6, 1.5]);
// Extra slots in the mesh pool for the race: riders a robo-taxi is carrying hold their slot for the
// ride (`steal`), as a delivered rider holds theirs while climbing out, and a late shift has four
// robo-taxis carrying up to five riders between them (an Arrow has two seats), three on the kerb and one
// in the taxi. A spawn with no free slot is skipped, never wrong.
const RACE_SPARE_SLOTS = 5;
const SECOND_FARE_DELAY = 5;         // seconds aboard before the near-the-drop-off bias applies
const SECOND_FARE_RANGE = 45;        // world units from the taxi to its drop-off
const SECOND_FARE_MIN_CLOCK = 18;    // seconds the current fare must still have

// The hand-off beat: when the next rider turns up relative to a drop-off. A delivery frees a place
// on the board, and the refill used to take it on the very frame the taxi arrived, every time, so
// the new rider popped in as a reflex of the old one leaving and the city read as a vending
// machine (Tyler, 2026-11-29). Each ride now draws one of three beats at pickup:
//
//   early  the rider appears while the taxi is still closing on the drop-off, within
//          BEAT_EARLY_ETA seconds of it, the riding fare counted as already gone;
//   on     the old behaviour, the same frame as the drop-off;
//   late   the board holds for BEAT_LATE_HOLD seconds after the drop-off before refilling.
//
// The beat only moves *when* a spawn the board was already owed lands. It never adds one: an early
// spawn stamps `lastSpawnAt`, so the drop-off finds a non-empty board behind the ordinary spawn gap
// and does not refill a second time, and the riding fare is only discounted once (`beatSpent`). An
// early spawn still has to find a free slot (four meshes, with exits pinning theirs), and when it
// cannot the drop-off refills as before. The late hold is short because on a one-rider board it is
// an empty board, and an empty board for longer than a breath reads as the game having stalled.
//
// The first drop-off of a run never draws early: that ride is the tutorial's, and the board holds
// the first fare alone until the loop has been taught (`difficulty.maxFares`). Drawn from a stream
// of its own (`beatRng`) so the beat does not reshuffle where any rider spawns.
const BEAT_WEIGHTS = { early: 0.35, on: 0.3, late: 0.35 };
const BEAT_EARLY_ETA = [1, 2.5];     // seconds out from the drop-off when the early rider appears
const BEAT_LATE_HOLD = [0.6, 1.6];   // seconds the board waits after the drop-off
// The ETA divides distance by the taxi's speed, floored so a taxi idling at a red a long way out
// does not read as arriving, and one crawling up to the kerb still counts down.
const BEAT_ETA_MIN_SPEED = 4;

// The very first fare of the run gets hard caps on *both* of its legs, independent of
// SPAWN_RADIUS: a tutorial-only guarantee that the whole loop a brand-new player is
// asked to run — find the rider, tap them, watch the taxi drive there, watch it carry on to the
// drop-off, get paid — fits inside the couple of blocks already on screen when the vignette ends.
//
// **The point is closing the loop, not making it easy.** The mechanic the player has to learn is
// that a tap dispatches the taxi and the drop-off dispatches itself, and that is only learned by
// seeing it happen end to end. A three-block hunt for the rider followed by a draw that could put
// the drop-off in the far corner spent the whole first fare — often a minute of driving — before
// the loop had closed once, and the player spent it reading a map instead of learning the rule.
// One block out and one or two back is the same lesson in a fraction of the time, and the *second*
// fare is already an ordinary one: this is a first-fare exemption, not a gentler opening.
//
// Left as their own constants rather than folded into the ramp because they aren't difficulty
// knobs — they exist once, before the ramp has moved at all, and tightening or loosening the
// fixed `SPAWN_RADIUS` must not change what the very first rider promises.
//
// Both caps are real Manhattan distances, and the drop-off's is measured from the *pickup* rather
// than from the taxi — so the whole first job spans at most three blocks of grid end to end (the
// driving is a little more, since one-ways and lights don't respect Manhattan distance). Neither
// leg can come out as zero: `pickIntersection` already refuses the taxi's own junction, and the
// drop-off draw additionally refuses the pickup's own block.
const FIRST_FARE_MAX_BLOCKS = 1;

// ...and inside that one block, **ahead**. The cap is measured from the junction the taxi is
// about to reach, and the four junctions a block from it include the one the taxi has just driven
// through — so one first rider in four stood behind the cab, and since Joystick mode made the
// player the driver (#936) that opened every run with a U-turn before anything else could be
// taught (Tyler, 2026-12-22: "put it in front of them so they can just drive naturally"). So the
// first rider is drawn off the exits the taxi can legally take at its next junction: straight on
// first, then the right turn (no oncoming traffic to cross), then the left. When none of those
// three corners is free — taken, or hidden behind a building by `cornerSeen` — it tries one more
// legal move on from each, and only then falls back to the old one-block draw. Measured over 200
// starts (40 cities × 5 traffic seeds): 34 first riders behind the cab before, 0 after, 127 dead
// ahead. `?firstpickup=classic` (`FIRSTPICKUP=classic` headless) is the
// old draw throughout.
const FIRST_PICKUP_AHEAD = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('firstpickup') !== 'classic'
  : globalThis.process?.env?.FIRSTPICKUP !== 'classic';
const FIRST_FARE_MAX_TRIP_BLOCKS = 2;

// ...and a floor under the clock those caps produce, because **a short trip budgets a short clock
// and a short clock is the tight one**. The budget is `work × pace` with a fixed reaction
// allowance inside it, so a fare's absolute margin scales with its length: 1.5s of a slow player's
// reaction, or one red light they didn't expect, is a few percent of a fifty-second haul and a
// third of a seventeen-second hop. Capping both legs of the tutorial fare without this made the
// run's *first* fare the one that killed it — measured over 40 soak runs at a 4s reaction, runs
// ending on 0 deliveries doubled from 5 to 10, which is the one failure a score-attack cannot
// have (see difficulty.md).
//
// 45s is a shade under the median first-fare clock the old three-block draw issued (47.7s over 60
// seeds), so a brand-new player gets about the time they used to get, to do a fraction of the
// driving. That is the trade the caps are for: the tutorial fare is short in *distance*, which is
// what makes the loop legible, and not short in *time*, which would only make it harder.
//
// It binds on the first fare alone. The second is an ordinary budgeted fare at ordinary length,
// so nothing here leaks into the ramp.
const FIRST_FARE_MIN_CLOCK = 45;

// A manual override on the budgeted clock, for the ⚙️ panel and the tools.
//
// Null means "budget it" — the shipped behaviour. A number pins every rider to that many seconds
// flat, which is the old model, and is what you want while tuning something the clock would
// otherwise move under you.
let fareSecondsOverride = null;
export const setFareSeconds = (s) => { fareSecondsOverride = s === null ? null : Number(s); };
export const getFareSeconds = () => fareSecondsOverride ?? FARE_SECONDS;
export const isFareClockPinned = () => fareSecondsOverride !== null;

// How close the taxi's centre must get to the target *junction centre* to count as arrived.
//
// It has to cover a taxi held at that junction's red light, which is the one place the car can
// stop and stay stopped short of the pin. The hold line puts the car's centre at
// junctionReach + STOP_SETBACK back along its lane, and the lane itself is that road's offset off
// the centreline. On two ordinary streets that is hypot(4 + 3.4, 2) = 7.67 — measured worst case
// 7.69 over 548 held-at-the-target samples in the headless sim, and at 7 it was 0.4 too far: the
// car parked on the corner, right beside the pin, with the drop refusing to resolve until the
// light turned green.
//
// **The worst case is a junction of two divided arterials**, where the hold line is 5.33 + 3.4
// back and the lane is 3.33 across: hypot(8.73, 3.33) = 9.34, which walked straight through the 9
// this used to be. 9.6 clears it by a quarter of a unit.
//
// Not larger. Queued a car back from the line is another 5.3 (MIN_GAP), which is past half the
// 20-unit block pitch — resolving there would pop the rider out mid-block with the pin still a
// visible distance away, which reads as the drop landing in the wrong place.
export const ARRIVE_RADIUS = 9.6;

// How long the rider takes to run from the kerb and hop into the taxi after pickup fires.
//
// The pickup *event* still fires the instant the taxi is inside ARRIVE_RADIUS — game logic, HUD
// and the marker's flight to the taxi all start immediately. This only defers the moment the rider
// figure physically hides, so a run-and-jump animation gets to play across it. Tuned against that
// flight's 0.65s so the clock lands on the taxi a beat before the rider disappears into it.
export const BOARD_SECONDS = 0.9;
// Where the boarding run ends and the hop lands, in world units off the taxi's flank at the middle
// of its rear door (`taxiDoorPoint`): the rider pulls up just clear of the open door's sill and
// ducks half a unit into the car, shrinking away as they go.
const DOOR_STANDOFF = 0.7;
const DOOR_REACH = 0.5;
const doorRun = { x: 0, z: 0 };
const doorIn = { x: 0, z: 0 };

// How long the delivered rider is visible for after they leave the cab. Longer than BOARD_SECONDS
// because the animation carries an extra beat — a fade after the run — so a departing rider is
// on-screen while the earnings pop is still travelling to the counter.
const EXIT_SECONDS = 1.4;

// A robber's exit stops where the run to the kerb ends (`exit` in geometry/person.js runs its hop
// and sprint over the first three quarters), and waits there for the arrest. The backstop is well
// past the longest arrest (`SCENE_MAX` in game/arrest.js) and is only there so a figure nobody
// lets go of cannot hold its board slot for good.
const EXIT_HOLD_AT = 0.75;
const EXIT_HOLD_MAX = 60;

// And how long a VIP whose clock ran out is visible for on their way off — the jump out of the
// cab, the run, the fade and the outburst bubble over all of it (geometry/cursebubble.js).
//
// Longer than a delivered rider's exit, and it is carrying more: a delivery is confirmed by a
// payout flying to the counter, and this is the only notice the player gets that a fare has just
// gone. Under about two seconds the bubble is gone before an eye that
// was on the road can travel to it. It is not longer still because the rider is running through
// live traffic while it plays.
const BAIL_SECONDS = 2.2;

// How far they get. Eight units is a bit under half a block: far enough to read as *leaving*, near
// enough that the fade still happens somewhere the player was already looking.
const BAIL_RUN = 8;

// Where the bubble floats, in world Y above the rider's own feet.
//
// The lift is in world units and the bubble is authored in screen ones, so this is the one place
// the two meet — and the conversion is the whole of why the number is not simply "head height plus
// a bit". 8.9 world units of Y is 8.9 × SCREEN_PER_WORLD_Y = 7.5 screen units up; the tail hangs
// `TAIL_DROP` = 4.5 of those back down; the figure's own 3.24-unit head tops out at 2.7 screen
// units. So the point lands about a third of a unit clear of the hair, which is where a speech
// bubble's tail belongs. At 7.6 — the first guess, made in world units and never converted — the
// tail ended level with the rider's chest, and `tools/probe.mjs` now asserts the clearance across
// all three modules rather than leaving it to a screenshot.
//
// Straight up in world Y is also straight up on *screen* — a +Y offset has no component along the
// camera's RIGHT — so the tail stays pointed at the rider wherever they are on the map. See
// geometry/cursebubble.js.
export const CURSE_LIFT = 8.9;

const NO_EVENTS = Object.freeze([]);

/**
 * Pin position for an intersection: on the pavement corner rather than in the carriageway, so it
 * never sits under a vehicle. Corners are flipped at the grid edge where there is no block.
 */
/**
 * Where a fare stands while it waits: the bank rider's doorstep (`fare.stand`), or the kerb corner
 * of its junction for everybody else. Anything aiming at a waiting rider — the camera's peek, the
 * tutorial's pointer, the tools' tap — asks this rather than `cornerFor`.
 */
export function kerbFor(fare) {
  return fare.stand ?? cornerFor(fare.target.i, fare.target.j);
}

export function cornerFor(i, j) {
  // Right on the kerb, on the corner that faces the camera.
  //
  // Two separate things were hiding the rider. The old inset of +2.2 put it *inside* a building
  // (they start 0.85 into the block). And the camera looks down the +X+Z diagonal, so the block
  // on the +X+Z side of a junction is between the viewer and anything standing on it — the rider
  // has to go on the -X-Z kerb, flipping only at the grid edge where there is no block.
  // Half a unit past the kerb, and the kerb is per-road now: a pin on the corner of a divided
  // arterial has to step back the extra 1.33 that road took out of the block, or it stands in the
  // carriageway. The two axes are asked separately — a junction of a main street and a side street
  // has a wide kerb on one and an ordinary one on the other.
  const sx = i === 0 ? 1 : -1;
  const sz = j === 0 ? 1 : -1;
  return {
    x: lineX(i) + sx * (halfRoadZ(i) + 0.5),
    z: lineZ(j) + sz * (halfRoadX(j) + 0.5),
  };
}

export const intersectionCentre = (i, j) => ({ x: nodeX(i, j), z: nodeZ(i, j) });

/**
 * Which block a corner pin at intersection (i, j) actually stands on, mirroring the sx/sz flip in
 * `cornerFor`. Only i (or j) === 0 flips its corner inward, onto the same block that i (or j) === 1
 * already claims — every other line maps to a block of its own. That aliasing is invisible in
 * `pickIntersection`'s plain (i, j) equality check: two intersections a block apart by
 * `blockDistance` can still park their pins on the same physical block near the map's origin edge.
 */
function blockFor(i, j) {
  return { bi: i === 0 ? 0 : i - 1, bj: j === 0 ? 0 : j - 1 };
}

const sameBlock = (a, b) => a.bi === b.bi && a.bj === b.bj;

/** The block a world point stands on, in `blockFor`'s indices: the one between lines bi and bi + 1. */
function blockAt(x, z) {
  let bi = 0;
  let bj = 0;
  for (let i = 1; i < GRID_I; i++) if (x > lineX(i)) bi = i;
  for (let j = 1; j < GRID_J; j++) if (z > lineZ(j)) bj = j;
  return { bi, bj };
}

/** The block a waiting rider is standing on: the bank's for the bank rider, else their corner's. */
function riderBlock(fare) {
  return fare.stand ? blockAt(fare.stand.x, fare.stand.z) : blockFor(fare.pickup.i, fare.pickup.j);
}

/**
 * Whether two intersections' corner pins stand on the same physical block.
 *
 * Exported for `game/parcels.js`, which has to keep a package's two ends apart for exactly the
 * reason a fare's are kept apart — and must not re-derive it. A plain `(i, j)` equality check is
 * blind to the aliasing `blockFor` describes: near the map's origin edge two intersections a whole
 * block apart by `blockDistance` still park their pins on the same slab, because `cornerFor` flips
 * the corner inward at `i === 0`.
 */
export const onSameBlock = (a, b) => {
  const ba = blockFor(a.i, a.j);
  const bb = blockFor(b.i, b.j);
  return ba.bi === bb.bi && ba.bj === bb.bj;
};

/**
 * Whether an intersection's corner pin would stand on a park.
 *
 * Exported for `game/parcels.js`, which uses it to keep a courier job off the grass, and written
 * here rather than there for the same reason `onSameBlock` is: which block a pin ends up on is
 * `cornerFor`'s -X-Z flip, and that flip has exactly one owner. A caller re-deriving it would get
 * the four junctions round a park right and the aliased edge ones wrong.
 *
 * A pad on a park is a delivery address on a block that has none — no door, no kerb cut, the box
 * sitting among the trees — and on a district it is worse, because a district builds *over* the
 * road that used to run between its two blocks, so the pad stands beside a street the router
 * knows is not there.
 */
export const onParkBlock = (spot) => {
  const { bi, bj } = blockFor(spot.i, spot.j);
  return isParkBlock(bi, bj);
};

/**
 * Whether an intersection's corner pin would stand on the river.
 *
 * The same shape as `onParkBlock`, through the same `blockFor` flip, and exported for the same
 * reason: which block a pin ends up on is `cornerFor`'s -X-Z choice, and that choice has one owner.
 *
 * **It is the mark, not the pin, that rules these corners out.** The embankment walk is 1.4 units
 * wide and `cornerFor` stakes its pin 0.5 past the kerb, so a rider on the river's north bank would
 * in fact be standing on pavement — but a fare's disc is `RING_R` across and reaches 1.75 further,
 * which puts most of it out over the water, and a courier's pad is not much smaller. A marker
 * floating on a river is worse than one nobody can see.
 *
 * It costs the board the row of junctions along that bank — the ones whose -X-Z corner lands in the
 * channel — which is the other half of why the city grew a row rather than flooding one: 42
 * junctions less that row is 36, exactly what a 5x5 city offered.
 */
export const onWaterBlock = (spot) => {
  const { bi, bj } = blockFor(spot.i, spot.j);
  return isRiverBlock(bi, bj);
};

// How far out from the kerb corner the visibility test samples, and on what pattern. The widest
// ground mark a corner ever wears is the fare disc at RING_R; the courier pad is a shade smaller.
// Sampled at half that reach rather than at the rim, because the rim is not the part that has to
// be visible: the far edge of *every* mark on a kerb corner disappears under its own building's
// façade — the corner stands 0.35 clear of a wall and the mark is 3.5 across — and a test that
// counted that would call the whole city hidden.
const SEEN_REACH = RING_R / 2;
// Six samples, and the seventh is left out on purpose. The up-screen diagonal — the mark's far
// corner — is **buried under its own building on 82% of the corners in the city**: the pin stands
// 0.35 clear of the façade and the mark reaches 1.75 further, so on any block with a building on
// it that sample is inside the mass. A sample that fails almost everywhere carries no information
// about the corners that are actually hidden; it would just shift the threshold by one.
const SEEN_SAMPLES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1]];
// How many of the six have to reach the camera — and the number was read off a measurement rather
// than picked. Over 720 corners in 20 cities, scored against a real raycast sweep of the whole
// mark: every corner with less than 60% of its mark visible scored **0 or 1**, and every corner
// with more than 85% visible scored **4 or more**. There is a clean gap between the two
// populations and the threshold sits in it, with a count of margin either way. Three takes 1.7
// junctions of 36 out of play and drops no corner the camera could see.
const SEEN_MIN = 3;

/**
 * Whether the camera can actually see the marker on this intersection's corner.
 *
 * Exported for `game/parcels.js` for the same reason `onParkBlock` is: it is a fact about where
 * `cornerFor` puts a pin, and that placement has one owner. Both boards draw through it, so a
 * corner a building stands in front of is simply not offered — to a rider, to a drop-off, or to
 * either end of a courier job.
 *
 * The courier is what forced it. A fare hangs a crystal at 9.65 over its rider and paints a band
 * to its drop-off, so a hidden disc still has something above the skyline speaking for it; a
 * package's pad is a mark on the ground and nothing else (geometry/marker.js removed its floating
 * head on purpose), so a pad behind a tower is a delivery with no visible destination. Applied to
 * both boards rather than the courier alone because a rider the player cannot find is the same
 * bug wearing a longer clock.
 *
 * Answers true for every corner until a city has been installed (`setCityOccluders`), which is the
 * state every headless tool that never builds one runs in.
 */
export function cornerSeen(i, j) {
  const c = cornerFor(i, j);
  let seen = 0;
  for (const [u, v] of SEEN_SAMPLES) {
    if (sightlineClear(c.x + u * SEEN_REACH, KERB_H + RING_Y, c.z + v * SEEN_REACH)) seen += 1;
  }
  return seen >= SEEN_MIN;
}

// The tappable buildings' screen silhouettes — the garage and the burger joint, which answer a tap
// on their real mass (`userData.pickable` in main.js). Each is the convex hull of its world bounding
// box's eight corners projected onto the screen plane, in the same (`RIGHT`, `VIEW_UP`) units as
// `PASSENGER_HIT`. The hull and not the screen rectangle round it: a building fills its block, the
// box is a hexagon on screen, and the rectangle's empty corners reached over the riders on the two
// junctions *beside* it — 5.8 corners a city ruled out, against 4 for the hull: each building's own
// front corner, and the one directly behind it that its sign reaches up over (2026-11-28, 5 seeds).
let tapSites = [];
// Screen units of clearance between a rider's target and a building's silhouette.
const TAP_SITE_MARGIN = 0.5;

// Convex hull of 2D points, counter-clockwise (monotone chain).
function hull2(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (const p of pts.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// Whether two convex polygons overlap: no separating axis among either one's edge normals.
function convexOverlap(a, b) {
  for (const poly of [a, b]) {
    for (let k = 0; k < poly.length; k++) {
      const p = poly[k];
      const q = poly[(k + 1) % poly.length];
      const nx = q[1] - p[1];
      const ny = p[0] - q[0];
      let aMin = Infinity; let aMax = -Infinity; let bMin = Infinity; let bMax = -Infinity;
      for (const v of a) { const d = v[0] * nx + v[1] * ny; aMin = Math.min(aMin, d); aMax = Math.max(aMax, d); }
      for (const v of b) { const d = v[0] * nx + v[1] * ny; bMin = Math.min(bMin, d); bMax = Math.max(bMax, d); }
      if (aMax <= bMin || bMax <= aMin) return false;
    }
  }
  return true;
}

/**
 * Install the buildings a tap can land on, as world `Box3`s. Called once by main.js after the city
 * is built; with none installed (every headless tool that never builds one) nothing is ruled out.
 * Call with no arguments to clear.
 */
export function setTapSites(...boxes) {
  const p = new THREE.Vector3();
  tapSites = boxes.filter(Boolean).map((box) => hull2(Array.from({ length: 8 }, (_, k) => {
    p.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
    return [p.dot(RIGHT), p.dot(VIEW_UP)];
  })));
}

/**
 * Whether a rider on this corner would put their tap target over a tappable building.
 *
 * Tyler, 2026-11-28: "Don't spawn riders at tappable buildings. It makes it hard to tap the rider vs
 * building." The picker already sorts out which one a tap *means* (the stand-in rule in
 * game/pick.js), but a rider in front of the drive-through is still one thumb aimed at two things,
 * and whichever the player wanted, half the time the other answers. So the board never makes the
 * two overlap.
 *
 * Measured in the screen plane rather than by block, because what collides is two silhouettes: the
 * corner of the building's own block is the case that was reported (the pin stands on the
 * camera-facing corner, right in front of the door), but a tall mass can also reach up-screen over
 * the corner behind it. The silhouette is the bounding box's, so it can only overstate the
 * building — which can cost a junction, never let an overlap through.
 *
 * Exported for tools/probe.mjs.
 */
export function onTapSite(i, j) {
  if (!tapSites.length) return false;
  const c = cornerFor(i, j);
  const p = new THREE.Vector3(c.x, KERB_H, c.z);
  const sx = p.dot(RIGHT);
  const sy = p.dot(VIEW_UP);
  const m = TAP_SITE_MARGIN;
  const x0 = sx - PASSENGER_HIT.halfW - m;
  const x1 = sx + PASSENGER_HIT.halfW + m;
  const y0 = sy + PASSENGER_HIT.bottom - m;
  const y1 = sy + PASSENGER_HIT.top + m;
  const rect = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return tapSites.some((site) => convexOverlap(rect, site));
}

/**
 * The meshes one fare needs. Built once per slot and reused for every fare that occupies it —
 * a fare is cheap bookkeeping, but a person, two pins, a shaft and a ring are not something to
 * rebuild every twenty seconds.
 */
function createSlot(scene, index) {
  // Everything the slot draws hangs off one identity group, so a getaway can take a whole waiting
  // rider off the board in one switch (see `concealed` in the fare loop) without fighting the many
  // places that show and hide the pieces themselves. No lights live under it — see CLAUDE.md on
  // what a hidden group does to a light.
  const root = new THREE.Group();
  // Named for the native port, which finds each slot's meshes under it (docs/native.md).
  root.name = `fareSlot${index}`;
  scene.add(root);
  const passenger = createPassengerPin(createPerson);
  const destination = createDestinationPin();

  // What this slot's rider says on the way out if they are a VIP and their clock ran out. Parented
  // to the pin's own `postGroup` rather than to the scene: it then inherits the kerb-corner
  // placement for free, and hiding the passenger group takes it with them — while staying clear of
  // the figure's own group, which yaws and shrinks through the animation and would drag a
  // camera-facing bubble round with it.
  const curse = createCurseBubble();
  passenger.postGroup.add(curse.group);

  // One clock for the whole fare, in one body: the diamond waits over the rider's head and flies to
  // the taxi when they get in. It does not restart at the hand-off, and neither does the marker.
  //
  // Scene-level rather than hung off the rider's kerb group — it has to leave that corner — so
  // hiding it is its own call rather than something the passenger group's visibility does for it.
  //
  // The bounce is staggered by slot so two fares live at once don't pulse in lockstep. A fixed
  // offset rather than a random one, because sim time drives it and shots have to reproduce.
  const marker = createFareMarker(root, index * 0.31);

  // Stamped on the roots so a click can be traced back to the fare that owns what was hit. The
  // picker already walks up parents looking for `pickable`; this rides along the same walk.
  passenger.group.userData.fareSlot = index;
  destination.group.userData.fareSlot = index;
  stampFareMarker(marker, index);

  passenger.group.visible = false;
  destination.group.visible = false;
  destination.group.name = 'fareDestination';
  root.add(inkAs(passenger.group, 'person'));
  root.add(destination.group);

  return { index, root, passenger, destination, marker, curse };
}

/**
 * Make a rider's crystal and disc a tap on that rider. They live at scene level in
 * game/faremarker.js, outside the rider's group that carries the tap quad and the figure, and
 * `waitingTargets` hands all three to the picker. Left out, a tap on the
 * crystal read as the quad's empty margin and the stand-in rule (game/pick.js) handed it to the
 * building behind; a tap on the near half of the disc met the building's apron before the quad at
 * all. Both were a tap on a rider at the burger joint sending the taxi through the drive-through.
 * Exported for tools/probe.mjs.
 */
export function stampFareMarker(marker, index) {
  // Scene-level, so they get their own stamps rather than inheriting the pin's.
  for (const root of [marker.group, marker.ring]) {
    root.userData.pickable = 'passenger';
    root.userData.fareSlot = index;
  }
}

/** A waiting fare's pick targets. See `stampFareMarker` above. */
export const waitingTargets = (slot) => [slot.passenger.group, slot.marker.group, slot.marker.ring];

/**
 * @param reserved  junctions another system has claimed and this one must not spawn on — the package
 *                  courier's two ends (game/parcels.js), wired up in main.js. Injected rather than
 *                  imported: the courier is a layer *on top* of the fare loop and the fare loop must
 *                  keep working with nothing on top of it, which a hard import would quietly end.
 *                  Read per call, since the set moves every time a package is collected.
 */
export function createFareSystem(rng, scene, {
  reserved = () => [], judgeRun = () => ({ runs: [], mult: 1 }), rating = true, god = false, risingOdds = true, alwaysRob = BANK_ROBBER_ALWAYS, forceRob = () => false, forceBank = () => false,
  // Is Santa about today (see SANTA_PAYOUT)? main.js answers it from the day; the tools leave him out.
  santaOn = () => false,
  quest = questMark,
  // Seconds, or null for no shift. Null by default so the headless tools, which play long runs to
  // measure the ramp, keep the endless loop; main.js hands in SHIFT_SECONDS.
  shift = null,
  // The day's earnings target (game/days.js), or null for a shift with none. The buzzer still ends
  // the shift either way; the target decides whether that end is the day cleared or the day failed.
  target = null,
  // Whether a bank rider may turn up at all — false on the days the bank is shut (days.js `bank`).
  bankOpen = () => true,
  // Arcade's rider race — see RACE_WAITING. Read live: the title's mode pick lands after this is
  // built, and Play again keeps the page.
  race = () => false,
  // Arcade survival's waves (game/waves.js), or null for the continuous race (`?arcade=classic`,
  // Story, the tools). Read live for the same reason `race` is. Only consulted while `race()` holds.
  waves = () => null,
  // Off duty in Arcade's timed shifts: may the bank rider turn up (game/breakevents.js), and does an
  // event or the garage have the taxi, which stops the break's countdown (waves.js `holdBreak`)?
  breakBank = () => false,
  errand = () => false,
  // The taxi's health as a 0..1 fraction, for the waves' tuner (a battered taxi eases the clocks).
  taxiHealth = () => 1,
  // A waiting rider whose clock is held — a robo-taxi has locked on to them (main.js). Read every
  // frame; true stops their countdown where it stands, false lets it run on from there.
  clockHeld = () => false,
  // The rider magnet (game/magnet.js), or null: it stands in for the run to the door and the hop out, and
  // reaches further than the corner.
  magnet = null,
  // The ejector seat (game/ejector.js), or null: they ride on the trunk, and are fired off it from further away.
  ejector = null,
  // (x, z) => whether the disco ball is near enough to dance to (game/disco.js), or null.
  dancingAt = null,
  // The hand-off beat's own stream — see BEAT_WEIGHTS. main.js hands in one off the run seed.
  beatRng = makeRng(57),
  // Who carries a bag, and which — see LUGGAGE_SHARE. main.js hands in one off the run seed.
  luggageRng = makeRng(58),
  // Who is a special rider (game/specialriders.js) — main.js hands in one off the run seed.
  specialRng = makeRng(59),
  // Who each rider is (geometry/people.js) — main.js hands in one off the run seed.
  looksRng = makeRng(60),
  // A kind to force on every eligible spawn, for the tools (undefined: the URL's `?special=`).
  forceSpecial = undefined,
} = {}) {
  const state = {
    // Active fares, newest last. At most MAX_FARES, and up to MAX_FARES - 1 of them can be
    // waiting on the kerb at once — the whole prioritisation puzzle.
    fares: [],
    elapsed: 0,
    money: 0,
    delivered: 0,
    // Riders let go on the kerb this run. See MAX_STRIKES.
    strikes: 0,
    // Seconds left on the shift, or null for the endless run (`?shift=classic`). See SHIFT_SECONDS.
    shiftLeft: shift ?? null,
    // The day's target, and whether the shift that just ended made it (null until it ends).
    target: shift === null ? null : target,
    cleared: null,
    // Spent at the garage out of this run's till. Counted back in wherever the run is *judged* (the
    // day's target, the score): a player who buys a motor has still earned the money.
    invested: 0,
    // The buzzer has gone and the last ride is being driven out: nobody new appears, and the shift
    // ends the moment the seat is empty. See `closeShift`.
    closing: false,
    // Time of the most recent spawn, so refills stagger by difficulty.spawnGap() rather than
    // bursting.
    // -Infinity so the very first spawn is unrestricted.
    lastSpawnAt: -Infinity,
    // No refill before this time: a `late` hand-off beat's hold after a drop-off (BEAT_LATE_HOLD).
    refillHold: -Infinity,
    gameOver: false,
    failTitle: 'Too Slow!',
    failReason: null,
    // Where the closing shot looks, for the one ending that has no impact to point at. A wreck and
    // a bust both happen *to the taxi*, so main.js already knows where to put the camera; a fare's
    // clock running out happens at the other end of the map, on the corner the run was driving at.
    // Set by the timeout below and read once by main.js — null until then, and on a wreck or a bust
    // for good.
    failSpot: null,
    // A shift missed by a rider who was nearly there: how far short, and where they were going
    // (game/nearmiss.js). Null for every other ending.
    nearMiss: null,
    // A timed shift missed, `{ need, got }`, and a run the police ended: what the front page is about.
    shiftMissed: null,
    busted: false,
    // Holds every fare's countdown where it stands — the opening tutorial sets it while it is
    // talking (see game/tutorial.js). Only the *clock* stops: fares still spawn, riders still
    // wave, diamonds still bob, and the city behind the bubble carries on. A player being told how
    // to pick someone up must not be spending the clock they are about to need on it — and that
    // clock is budgeted from their trip's own driving (see `budgetFor`), so it is margin sized for
    // the road, not a flat sixty seconds with slack to spare.
    //
    // `state.elapsed` deliberately keeps running: it drives the spawn stagger and the marker
    // animations, neither of which is the player's to pay for.
    paused: false,
    // Bank riders who got in and rode since the last robbery (or the start of the run). Loads the
    // coin — see BANK_ROBBER_STEP. Always 0 under `risingOdds: false`.
    bankRides: 0,
  };
  // What a run starts from, for `reset` — Play again keeps the page and starts the run over.
  const freshState = structuredClone(state);

  const slots = Array.from({ length: MAX_FARES + RACE_SPARE_SLOTS }, (_, index) => createSlot(scene, index));
  // Special riders (game/specialriders.js): who is one, and the group's extra figures per slot.
  const specials = createSpecialRiders({
    rng: specialRng, ...(forceSpecial === undefined ? {} : { forced: forceSpecial }),
  });
  const looks = createLookDeck(looksRng, LOOKS);
  const partyOf = (slot) => (slot.party ??= createParty(slot.passenger.postGroup));
  // The signs of a kerb corner's offset from its junction — which way its two kerbs run.
  const cornerSigns = (i, j) => {
    const centre = intersectionCentre(i, j);
    const corner = cornerFor(i, j);
    return { sx: Math.sign(corner.x - centre.x), sz: Math.sign(corner.z - centre.z) };
  };

  // Delivered riders that are still animating out of the taxi. Kept separate from `state.fares` so
  // an exit-in-progress does not gate the next spawn — the puzzle is over the moment a fare is
  // delivered, and the animation is only skin. Each entry pins the slot it uses until it clears,
  // so a new fare cannot land on the same slot while its previous rider is still running away.
  const exits = [];
  // Events raised between frames — a robo-taxi's `steal` — handed out by the next `update`.
  const pendingEvents = [];

  // The marker root sits on the junction so intersection-space arithmetic elsewhere still works;
  // the standing pin (and, on the destination, the ring around it) shifts out to the pavement
  // corner as a single unit, so the pole and its ring read as one object.
  const place = (pin, i, j) => {
    const centre = intersectionCentre(i, j);
    const corner = cornerFor(i, j);
    pin.group.position.set(centre.x, 0.12, centre.z);
    pin.postGroup.position.set(corner.x - centre.x, KERB_H, corner.z - centre.z);
    // The select pop rides on this group (see the update tick), so a slot handed to a new rider —
    // or to a delivered one climbing out — has to start it back at rest rather than inherit
    // whatever frame of the last pop it was left on.
    pin.postGroup.scale.setScalar(1);
    pin.group.visible = true;
  };

  /**
   * Pick an intersection that isn't the taxi's next one, and isn't already spoken for.
   *
   * `near` biases the draw to within SPAWN_RADIUS blocks of another junction — either the
   * current drop-off or the taxi's own intersection, see `spawnBias`. Drop-offs are drawn unbiased
   * — the whole point of pricing a trip by its length is that lengths differ — with one exception:
   * the run's first fare draws its drop-off near its own pickup, so the tutorial trip is a hop.
   *
   * `maxBlocks`, when given, additionally caps the draw to real Manhattan block distance from
   * `near` — the box `radius` builds is per-axis, so its corners sit up to `2 × radius` blocks out
   * on the diagonal. That slack is fine for an ordinary extra, but both legs of the very first
   * fare (see `spawnFare`) want a hard cap the box alone can't promise, especially now that the
   * taxi itself starts downtown, where `radius` can span the whole map.
   *
   * `avoidBlockOf`, when given, additionally rules out any candidate whose corner pin would land
   * on the same physical block as that intersection's own corner pin (see `blockFor`) — used to
   * keep a fare's drop-off off the same block as its own pickup, which plain (i, j) inequality
   * doesn't catch near the map's origin edge.
   */
  function pickIntersection(taxiCar, near = null, maxBlocks = null, avoidBlockOf = null) {
    const free = freeCorner(taxiCar, avoidBlockOf);

    if (near) {
      const options = [];
      // The metro's kerb is tighter (METRO_TRIPS); the tutorial fare's draws are their own caps'.
      const radius = METRO && maxBlocks === null ? METRO_TRIPS.spawnRadius : SPAWN_RADIUS;
      const lo = (v) => Math.max(0, v - radius);
      const hi = (v, top) => Math.min(top, v + radius);
      for (let i = lo(near.i); i <= hi(near.i, GRID_I); i++) {
        for (let j = lo(near.j); j <= hi(near.j, GRID_J); j++) {
          if (!free(i, j)) continue;
          if (maxBlocks !== null && blockDistance({ i, j }, near) > maxBlocks) continue;
          options.push({ i, j });
        }
      }
      if (options.length) return options[rng.int(0, options.length - 1)];
      // The metro: nothing free in the box (a park district, the river, a full kerb), so take the
      // nearest free corner rather than a dart at a map four times the size, which lands a median
      // 7 blocks off. The island's box is most of its map and keeps its darts.
      if (METRO && maxBlocks === null) {
        let best = [];
        let bestD = Infinity;
        for (let i = 0; i <= GRID_I; i++) {
          for (let j = 0; j <= GRID_J; j++) {
            if (!free(i, j)) continue;
            const d = Math.max(Math.abs(i - near.i), Math.abs(j - near.j));
            if (d < bestD) { bestD = d; best = [{ i, j }]; } else if (d === bestD) best.push({ i, j });
          }
        }
        if (best.length) return best[rng.int(0, best.length - 1)];
      }
    }

    for (let attempt = 0; attempt < 60; attempt++) {
      const i = rng.int(0, GRID_I);
      const j = rng.int(0, GRID_J);
      if (free(i, j)) return { i, j };
    }
    // Sixty random darts can miss a board this constrained — a full fare board plus the courier's
    // corners is a dozen junctions and their blocks out of thirty-six — so sweep for a free one before
    // giving up. The old code fell straight through to (0, 0), which does not consult `free` at all and
    // so was itself able to drop a rider onto a corner already spoken for: a guard with a hole in the
    // one path that runs when the guard matters most.
    for (let i = 0; i <= GRID_I; i++) {
      for (let j = 0; j <= GRID_J; j++) if (free(i, j)) return { i, j };
    }
    // Still nothing: give up the *visibility* rule before the occupancy one. A marker behind a
    // building is hard to find; two markers on one corner is a tap that answers for the wrong job.
    // This is the same ordering the courier applies to its own park filter — the rule that only
    // makes a job worse yields before the rule that makes it ambiguous.
    const held = reserved();
    const avoid = spokenFor(taxiCar);
    for (let i = 0; i <= GRID_I; i++) {
      for (let j = 0; j <= GRID_J; j++) {
        if (!avoid.some((a) => a.i === i && a.j === j)
          && !held.some((a) => (a.i === i && a.j === j) || onSameBlock({ i, j }, a))) return { i, j };
      }
    }
    // Genuinely nowhere left. Deterministic rather than random so the failure is reproducible.
    return { i: 0, j: 0 };
  }

  /**
   * The run's first pickup: a free junction one block past the taxi's next one, along an exit it
   * can legally take there — straight on, then right, then left — else one legal move further on,
   * else null. See FIRST_PICKUP_AHEAD.
   * Same `free` predicate as every other draw, so it never lands on a spoken-for or hidden corner.
   */
  function pickAhead(taxiCar) {
    const { i, j, d } = taxiCar;
    if (!Number.isInteger(d) || !Number.isInteger(i) || !Number.isInteger(j)) return null;
    const free = freeCorner(taxiCar);
    // Straight on, then right, then left — the exits a car arriving on `dIn` may legally take.
    const ways = (dIn, at) => {
      const legal = legalExits(dIn, at.i, at.j);
      return [dIn, rightOf(dIn), leftOf(dIn)].filter((e) => legal.includes(e))
        .map((e) => ({ d: e, at: nextIntersection(e, at.i, at.j) })).filter((w) => w.at);
    };
    const first = ways(d, { i, j });
    for (const w of first) if (free(w.at.i, w.at.j)) return w.at;
    // All three taken or hidden: one more move along the same rule, still never back the way the
    // taxi came. Measured over 200 starts (40 cities × 5), the first ring alone left 6 to the old
    // draw, 2 of them behind the cab.
    for (const w of first) {
      for (const v of ways(w.d, w.at)) if (free(v.at.i, v.at.j)) return v.at;
    }
    return null;
  }

  /**
   * The free junction furthest from `from` by block distance, ties broken at random — or null if
   * nothing on the board is free. Same predicate as `pickIntersection`, so it respects every rule
   * an ordinary drop-off does; it just stops leaving the distance to chance. See
   * ROBBER_DROPOFF_SPREAD.
   */
  function pickFarthest(taxiCar, from, spread = 0) {
    const free = freeCorner(taxiCar, from);
    const options = [];
    for (let i = 0; i <= GRID_I; i++) {
      for (let j = 0; j <= GRID_J; j++) {
        if (free(i, j)) options.push({ i, j, d: blockDistance({ i, j }, from) });
      }
    }
    if (!options.length) return null;
    const far = Math.max(...options.map((o) => o.d));
    const pool = options.filter((o) => o.d >= far - spread);
    const { i, j } = pool[rng.int(0, pool.length - 1)];
    return { i, j };
  }

  /**
   * Up to `n` checkpoints for a getaway from `from` to `to` — see ROBBER_CHECKPOINTS. Same `free`
   * predicate as every other draw, and off the blocks of both ends and of each other. Every leg at
   * least CHECKPOINT_MIN_LEG blocks, the chain at most CHECKPOINT_EXTRA_EACH per checkpoint longer
   * than the direct trip; a board too full to manage that gets fewer checkpoints rather than a
   * cramped chain, and none at all is an ordinary getaway.
   *
   * Drawn by random darts rather than by enumerating: four checkpoints out of ~40 corners is
   * millions of chains, and a dart that respects the leg rule as it goes lands inside a few tries.
   */
  function pickCheckpoints(taxiCar, from, to, n) {
    const free = freeCorner(taxiCar, from);
    const options = [];
    for (let i = 0; i <= GRID_I; i++) {
      for (let j = 0; j <= GRID_J; j++) {
        const at = { i, j };
        if (free(i, j) && !onSameBlock(at, to) && !(i === to.i && j === to.j)) options.push(at);
      }
    }
    const direct = blockDistance(from, to);
    for (let k = n; k > 0; k--) {
      const budget = direct + CHECKPOINT_EXTRA_EACH * k;
      for (let attempt = 0; attempt < 400; attempt++) {
        const chain = [];
        let at = from;
        let total = 0;
        for (let c = 0; c < k; c++) {
          const reach = options.filter((o) => !chain.includes(o)
            && !chain.some((x) => onSameBlock(x, o))
            && blockDistance(at, o) >= CHECKPOINT_MIN_LEG
            // Room left for every remaining leg at its minimum, and the last one home.
            && total + blockDistance(at, o) + CHECKPOINT_MIN_LEG * (k - c - 1)
              + Math.max(CHECKPOINT_MIN_LEG, blockDistance(o, to)) <= budget);
          if (!reach.length) break;
          const next = reach[rng.int(0, reach.length - 1)];
          total += blockDistance(at, next);
          chain.push(next);
          at = next;
        }
        if (chain.length === k && blockDistance(at, to) >= CHECKPOINT_MIN_LEG
          && total + blockDistance(at, to) <= budget) return chain;
      }
    }
    return [];
  }

  // The metro's trip mix (METRO_TRIPS): which neighbourhoods this run has dropped somebody in, and
  // which it has offered a cross-town fare to.
  const hoodsBeen = new Set();
  const hoodsOffered = new Set();

  /** Is the next ordinary rider allowed to be a cross-town one? See METRO_TRIPS for each rule. */
  function longOpen() {
    if (state.delivered < METRO_TRIPS.longAfter) return false;
    if (state.fares.some((f) => f.long)) return false;
    const wave = race() ? waves() : null;
    if (wave?.timed) {
      if (wave.state.wave < 2) return false;
      if (wave.state.shiftLeft !== null && wave.state.shiftLeft < METRO_TRIPS.longClock) return false;
    }
    return true;
  }

  /**
   * A local hop's drop-off: a free corner `localMin` to `localMax` blocks from the pickup, the
   * length drawn first. A length nothing is free at gives way to the nearest one that has a corner.
   * Null when the whole diamond is taken, which sends the caller back to the unbiased draw.
   */
  function pickLocal(taxiCar, spot) {
    const free = freeCorner(taxiCar, spot);
    const rings = new Map();
    for (let i = 0; i <= GRID_I; i++) {
      for (let j = 0; j <= GRID_J; j++) {
        const d = blockDistance({ i, j }, spot);
        if (d < METRO_TRIPS.localMin || d > METRO_TRIPS.localMax || !free(i, j)) continue;
        if (!rings.has(d)) rings.set(d, []);
        rings.get(d).push({ i, j });
      }
    }
    if (!rings.size) return null;
    const want = rng.int(METRO_TRIPS.localMin, METRO_TRIPS.localMax);
    const d = [...rings.keys()].sort((a, b) => Math.abs(a - want) - Math.abs(b - want) || a - b)[0];
    const ring = rings.get(d);
    return ring[rng.int(0, ring.length - 1)];
  }

  /**
   * A cross-town drop-off: the neighbourhood first, weighted toward the ones this run has not been
   * to, then a free corner in it `longMin` to `longMax` blocks from the pickup. Null when no other
   * neighbourhood has one in range, and the rider is a local one instead.
   */
  function pickLong(taxiCar, spot, fromHood) {
    const free = freeCorner(taxiCar, spot);
    const byHood = new Map();
    for (let i = 0; i <= GRID_I; i++) {
      for (let j = 0; j <= GRID_J; j++) {
        const d = blockDistance({ i, j }, spot);
        if (d < METRO_TRIPS.longMin || d > METRO_TRIPS.longMax || !free(i, j)) continue;
        const hood = hoodOfCorner(i, j);
        if (!hood || hood === fromHood) continue;
        if (!byHood.has(hood)) byHood.set(hood, []);
        byHood.get(hood).push({ i, j });
      }
    }
    if (!byHood.size) return null;
    const hoods = [...byHood.keys()].sort();
    const weight = (h) => (hoodsBeen.has(h) ? 1 : hoodsOffered.has(h) ? METRO_TRIPS.offeredHood : METRO_TRIPS.newHood);
    let roll = rng.next() * hoods.reduce((sum, h) => sum + weight(h), 0);
    let hood = hoods.at(-1);
    for (const h of hoods) { roll -= weight(h); if (roll < 0) { hood = h; break; } }
    const corners = byHood.get(hood);
    return corners[rng.int(0, corners.length - 1)];
  }

  /** The taxi's next junction (null for no taxi) and both ends of every live fare, one on its way back to a kerb included. */
  function spokenFor(taxiCar) {
    const avoid = taxiCar ? [{ i: taxiCar.i, j: taxiCar.j }] : [];
    for (const f of state.fares) {
      avoid.push(f.target);
      if (f.dropoff) avoid.push(f.dropoff);
      if (f.checkpoints) avoid.push(...f.checkpoints);
    }
    for (const e of exits) if (e.spill) avoid.push(e.spill.fare.target, e.spill.fare.dropoff);
    return avoid;
  }

  /** The predicate every drop-off and pickup draw is filtered through. */
  function freeCorner(taxiCar, avoidBlockOf = null) {
    // Every junction already spoken for, which is now both ends of every live fare: a waiting
    // rider's drop-off pin is on the map from the moment they appear, so dropping a second rider
    // (or a second drop-off) on top of it would put two markers on one kerb corner.
    const avoid = spokenFor(taxiCar);
    // ...and every junction another *system* has spoken for — the package courier's two ends
    // (game/parcels.js), through the injected `reserved` above.
    //
    // **This is the half that was missing.** The courier already refused to spawn on a fare's corner,
    // which made the rule look enforced while only one direction of it was: a package sits on its
    // corner indefinitely, so given long enough a later fare would land on top of one. Two jobs in one
    // 20-unit hit box is a tap that resolves to whichever the raycast reached first, and at play zoom
    // the player cannot see there are two.
    //
    // Blocks as well as junctions, matching what the courier does in the other direction, so the
    // invariant is symmetric and can be asserted as one: `cornerFor` flips its corner inward at
    // `i === 0`, so two intersections a whole block apart can still park their markers on one slab.
    const held = reserved();
    // ...and every block a rider is already waiting on (Tyler, 2026-11-26: "don't spawn multiple
    // riders at a single landmark/building"). Two riders on one building read as one crowd, and the
    // bank rider stands on the bank's steps rather than the corner's, so a corner pin on the same
    // block was a second figure on the same steps' kerb. Per block, not per junction: a block has
    // four corners and only the junction itself was ruled out.
    const taken = state.fares.filter((f) => f.stage === 'waiting').map(riderBlock);
    const onTaken = (i, j) => taken.some((t) => sameBlock(t, blockFor(i, j)));
    // ...and every corner the camera cannot see (`cornerSeen`). A rider behind a tower is a rider
    // the player hunts for with a clock draining, and their drop-off ring is the only thing saying
    // where the trip ends. Unlike the rest of this predicate it is a fact about the *city* rather
    // than about what is on the board, so it never changes during a run.
    // ...and every corner standing in the river (`onWaterBlock`), which is the same kind of fact
    // about the city as the sightline above it and is filtered in the same breath.
    // ...and every corner whose rider would stand over a tappable building (`onTapSite`) — the
    // garage, the burger joint — another fact about the city. It covers drop-offs as well as
    // pickups: a drop-off pin is tappable too, and in front of the drive-through it is the same
    // two-things-under-one-thumb.
    const free = (i, j) => !avoid.some((a) => a.i === i && a.j === j)
      && !held.some((a) => (a.i === i && a.j === j) || onSameBlock({ i, j }, a))
      && (!avoidBlockOf || !onSameBlock({ i, j }, avoidBlockOf))
      && !onTaken(i, j)
      && !onWaterBlock({ i, j })
      && !isParkwayMid(i, j)
      // Nor at the Y: `cornerFor`'s corner is square, and there it is out in the road or in the green.
      && !isCornerBent(i, j)
      && cornerSeen(i, j)
      && !onTapSite(i, j);
    return free;
  }

  /**
   * Junctions the *next* drop-off should prefer, if either is still free. Set once per run by
   * main.js when a construction zone goes up (see `roadwork.onPlaced`), and consumed by the very
   * next fare drawn — hence one-shot.
   *
   * The taxi cannot be steered, so meeting the zone has to be arranged rather than hoped for. The
   * router discount in route.js does most of it; this closes the gap by giving the player one trip
   * whose far end is a junction the closed street runs into, so the cheap lane is on the way rather
   * than merely nearby.
   *
   * Exactly one fare is nudged and only its *destination* moves — the pickup, the clock and the
   * price are all drawn as usual — so the economy is untouched. It cannot cascade either: a hint
   * that finds nothing free is dropped rather than retried.
   */
  let dropoffHint = null;

  /**
   * Take the hint if one of its junctions is a legal drop-off for a fare picked up at `spot`, and
   * clear it either way. Returns null when there is nothing usable, which puts the caller back on
   * the ordinary unbiased draw.
   *
   * "Legal" is the same set of rules `pickIntersection` applies: not already spoken for by another
   * fare or by the taxi's own next junction, not on the same physical block as the pickup, and not
   * on a corner the camera cannot see. A hint is a nudge toward a closed street, and a nudge is
   * not worth staking a ring somewhere the player has to hunt for it.
   */
  function takeDropoffHint(taxiCar, spot) {
    const hint = dropoffHint;
    dropoffHint = null;
    if (!hint) return null;

    const avoid = spokenFor(taxiCar);
    // On the map first. `pickIntersection` draws its own candidates from `rng.int(0, GRID_*)` and so
    // can never produce an off-grid one; a hint arrives from outside and can. Without this a bad
    // hint is honoured rather than declined, and the rider's pin is staked off the edge of the
    // city — tools/probe.mjs caught exactly that.
    const onMap = (at) => at.i >= 0 && at.i <= GRID_I && at.j >= 0 && at.j <= GRID_J;
    const usable = hint.filter((at) => onMap(at)
      && !avoid.some((a) => a.i === at.i && a.j === at.j)
      && !onSameBlock(at, spot)
      && cornerSeen(at.i, at.j)
      && !onTapSite(at.i, at.j));
    if (!usable.length) return null;
    // Whichever end is further from the pickup, so the trip runs the length of the closed street
    // rather than clipping its nearer corner.
    return usable.reduce((best, at) => (blockDistance(at, spot) > blockDistance(best, spot) ? at : best));
  }

  const carrying = () => state.fares.find((f) => f.stage === 'riding') ?? null;
  // `?steer=classic` off — see `setSteered` and game/steer.js.
  let steered = false;
  /**
   * A getaway is running: the robber is in the car. For as long as it is, every rider waiting on
   * the kerb is **off the board** — hidden, untappable, out of the HUD and the edge arrows, with
   * their clock held — and no new rider spawns. The getaway is the only job on the map.
   *
   * The clock is held *because* they are hidden: a rider the player cannot see must not be able to
   * time out and end the run, which is the rule the whole event is built on (a robbery is imposed,
   * so it cannot cost the run). It also pays for most of what the checkpoints' longer getaway was
   * costing the kerb — see docs/gameplay.md.
   */
  //
  // The street race (game/race.js) asks for the same, from the tap on the racer to the line, through
  // `setHold`: it is taken with an empty cab, and a board left running would cost a rider's clock on
  // top of the bet.
  let held = () => false;
  const concealed = () => state.fares.some((f) => f.robber && f.stage === 'riding') || held();
  // With more than one rider on the kerb the "waiting fare" the game means is the one about to
  // time out — that is who a perfect player takes next.
  //
  // Ranked by *fraction* of clock left, not by seconds. Now that clocks are budgeted, the two are
  // different questions: a rider with 30s left on a 90s haul is in more trouble than one with 25s
  // left on a 30s hop, and the second is the one you can still save. Fraction is also what the
  // diamond and the finder chip already show (`urgencyOf` → `urgencyLevel`), so ranking by
  // seconds would have the perfect player and the player's own eyes disagree about who is next.
  const waiting = () => state.fares
    .filter((f) => f.stage === 'waiting')
    .reduce((best, f) => (best === null || urgencyOf(f) < urgencyOf(best) ? f : best), null);
  // Every waiting fare, for the HUD stack that surfaces one chip per rider on the kerb.
  const waitingAll = () => (concealed() ? [] : state.fares.filter((f) => f.stage === 'waiting'));

  /**
   * Every intersection the fare loop currently has a claim on: each rider's kerb corner and, for
   * the one aboard, where they are going.
   *
   * game/roadwork.js asks so it never closes a street a rider is standing in — the taxi can drive
   * through a closure, but a pickup happening inside a construction site reads as a bug even
   * though nothing about it actually breaks.
   */
  const occupiedSpots = () => state.fares.flatMap(
    (f) => [f.target, ...(f.dropoff ? [f.dropoff] : []), ...(f.checkpoints ?? [])],
  );

  /** The fare the player is currently working: whichever one the taxi was last sent at. */
  const focus = () => state.fares.find((f) => f.directed) ?? carrying() ?? waiting() ?? null;

  // Never while one is already live on the board, and gated by its own cooldown/chance on top of
  // that — a VIP has to stay a rare thing to be a special one.
  let lastVipAt = -Infinity;
  let santaSeen = false;
  // The bank's doorstep, set by main.js (`setBankStop`) when the bank rider is on. Null otherwise —
  // the tools and `?bankfare=classic` — and then no bank rider ever spawns.
  let bankStop = null;
  let lastBankAt = -Infinity;
  /**
   * The heading the taxi has to arrive at the bank's junction on so that it drives past the steps:
   * along the frontage, from the stand toward the junction. Either lane of the street will do — both
   * are inside BANK_REACH_ACROSS — and this one is the one that *ends* at the fare's junction, which
   * `findRouteOnto` needs.
   */
  function bankApproach() {
    const c = intersectionCentre(bankStop.junction.i, bankStop.junction.j);
    const { away } = bankStop;
    const sign = Math.sign((c.x - bankStop.x) * away.x + (c.z - bankStop.z) * away.z) || 1;
    const hx = away.x * sign;
    const hz = away.z * sign;
    // +X, +Z, -X, -Z — docs/city.md#direction-encoding.
    return Math.abs(hx) > Math.abs(hz) ? (hx > 0 ? 0 : 2) : (hz > 0 ? 1 : 3);
  }
  /** Is the taxi level with the bank's steps, on the bank's street? See BANK_REACH_ALONG. */
  function atBankSteps(taxiCar) {
    const dx = taxiCar.x - bankStop.x;
    const dz = taxiCar.z - bankStop.z;
    const { away } = bankStop;
    const u = dx * away.x + dz * away.z;
    const v = dx * away.z - dz * away.x;
    return Math.abs(u) <= BANK_REACH_ALONG && Math.abs(v) <= BANK_REACH_ACROSS;
  }
  /** The chance the next bank rider's coin comes up tails. See BANK_ROBBER_STEP and BANK_ROBBER_ALWAYS. */
  const robberOdds = () => alwaysRob || forceRob() ? 1 : Math.min(BANK_ROBBER_MAX, BANK_ROBBER_ODDS + BANK_ROBBER_STEP * state.bankRides);
  /** Is the next spawn the bank rider? See BANK_CHANCE. */
  function wantsBank(taxiCar, near) {
    if (!bankStop || !bankOpen() || state.delivered < BANK_MIN_DELIVERED) return false;
    if (state.fares.some((f) => f.bank || f.robber)) return false;
    if (state.elapsed - lastBankAt < BANK_COOLDOWN) return false;
    // A "!" rider is a robbery promised, so none turns up while one could not start: one already
    // running, its cooldown, or a patrol chase (`canOffer` in game/robbery.js).
    if (bankStop.canOffer && !bankStop.canOffer()) return false;
    const { junction } = bankStop;
    // Demo mode (`forceBank`): the first spawn the bank is allowed is the bank rider, wherever the
    // taxi is, so the robbery is on the board in time to be the 3rd or 4th ride. The
    // junction tests below still hold — they keep two riders off one corner — and only ever delay
    // it a spawn, since the board turns over.
    // Off duty the break is short and the bank is its one event, so it is there from the start of it.
    const forced = forceBank() || breakBank();
    // Within reach, by the same box an ordinary spawn is drawn from...
    if (!forced && (Math.abs(junction.i - near.i) > SPAWN_RADIUS || Math.abs(junction.j - near.j) > SPAWN_RADIUS)) return false;
    // ...and not on a junction another fare, the courier or the taxi's next turn has spoken for.
    // `freeCorner`'s sightline and river tests are about the kerb corner, which is not where this
    // rider stands — the bank's front faces the camera by construction (city/bank.js).
    // In a break either could cost them all of it (a package waits until it is fetched, a taxi may be
    // parked there), so only a taxi level with the steps holds them back: it would have a robber in
    // the seat it never drove up to.
    if (breakBank()) {
      if (atBankSteps(taxiCar)) return false;
    } else if (spokenFor(taxiCar).some((a) => a.i === junction.i && a.j === junction.j)) return false;
    if (!breakBank() && reserved().some((a) => (a.i === junction.i && a.j === junction.j) || onSameBlock(junction, a))) return false;
    // ...and not onto a building a rider is already waiting at (see `freeCorner`).
    const bank = blockAt(bankStop.x, bankStop.z);
    if (state.fares.some((f) => f.stage === 'waiting' && sameBlock(riderBlock(f), bank))) return false;
    return forced || rng.chance(BANK_CHANCE);
  }

  /** Is the next spawn Santa? Once a run, on a snow day, never beside a VIP or the bank rider. */
  function wantsSanta() {
    if (santaSeen || !santaOn()) return false;
    if (state.delivered < SANTA_MIN_DELIVERED) return false;
    if (state.fares.some((f) => f.vip || f.bank || f.robber)) return false;
    return rng.chance(SANTA_CHANCE);
  }

  function wantsVip() {
    if (!VIP_SPAWNS) return false;
    if (state.delivered < VIP_MIN_DELIVERED) return false;
    if (state.fares.some((f) => f.vip)) return false;
    if (state.elapsed - lastVipAt < VIP_COOLDOWN) return false;
    return rng.chance(VIP_CHANCE);
  }

  /**
   * A VIP's clock: tighter than anyone else's, and never tighter than Loco Mode can make.
   *
   * The reaction allowance is the *same* one every other fare is charged (`difficulty`'s own, read
   * live so the ⚙️ panel keeps moving both together): the seconds it takes to notice a rider and
   * tap them are not what makes a VIP hard, and charging them twice over would make the tightest
   * fare on the board the one that punishes looking at it. What is cut is the pace.
   */
  function vipLimitFor(work) {
    const mul = Math.max(VIP_MIN_PACE, difficulty.pace(state.delivered) * VIP_PACE_FACTOR);
    const reaction = difficulty.getTuning().reactionAllowance;
    return Math.max(VIP_CLOCK_FLOOR, Math.ceil((work + reaction) * mul));
  }

  /**
   * A robber's clock: the same shape as a VIP's, with a far looser factor — see
   * ROBBER_PACE_FACTOR.
   *
   * The reaction allowance is still the ordinary one and is still charged, even though a robbery
   * needs no reaction at all — nobody has to be spotted or tapped, the rider is simply in the car.
   * Charging it anyway is what keeps the two clocks comparable: `ROBBER_PACE_FACTOR` is then a
   * number that can be read against `VIP_PACE_FACTOR` rather than one that also quietly absorbed a
   * term the other one carries.
   */
  function robberLimitFor(work) {
    const mul = Math.max(ROBBER_MIN_PACE,
      difficulty.pace(state.delivered) * ROBBER_PACE_FACTOR);
    const reaction = difficulty.getTuning().reactionAllowance;
    return Math.max(ROBBER_CLOCK_FLOOR, Math.ceil((work + reaction) * mul));
  }

  /**
   * How many seconds this rider gets: the driving their trip costs **if they are served next**,
   * times the run's current pace (`difficulty.fareLimit`).
   *
   * The chain is what the taxi is *forced* to do before it can finish this fare — and that is
   * only ever the rider already aboard. You cannot take a kerbside fare while carrying one
   * (`markDirected` refuses), and the drop-off dispatches itself, so a carried rider is a
   * commitment the new arrival has to wait behind whether the player likes it or not.
   *
   * **Other waiting riders are deliberately not in the chain**, and this is the line the whole
   * difficulty model turns on. Every rider's clock is sized for being the one you take, so two
   * riders on the kerb are two clocks that each assume the other is not being served — and late in
   * the ramp, where `difficulty.pressure` is above 1, there is no order that makes both. Choosing
   * is the game.
   *
   * It was this way once before and it was taken out, for a reason that no longer holds: any
   * expiry ended the run, so a board of two riders on served-next clocks was a countdown rather
   * than a choice, and it capped a perfect player at a median of 3–5 fares whatever else moved.
   * The fix then was to budget the *whole* queue — the fare aboard, every waiting rider by
   * urgency, then this one — which made every board servable in urgency order, and so made every
   * board servable. That is the "you can pick anyone and have plenty of time" it was reported as.
   * A rider let go on the kerb is a strike now rather than the end (`MAX_STRIKES`), so a clock that
   * can't be met is a rider you decided not to take.
   *
   * Computed once, at spawn, and never revisited. A clock that grew because the board got busier
   * would be incoherent — and it would mean the player could earn time by dithering.
   */
  function budgetFor(taxiCar, pickup, dropoff, { vip = false, via = [] } = {}) {
    const stops = [];
    // The rider aboard is a commitment, and a robber never has one: `spawnRobber` refuses outright
    // while the seat is full, which is the trigger's own rule (game/robbery.js).
    const riding = carrying();
    // A getaway still owes its checkpoints before its drop-off, so the chain has them too.
    if (riding) stops.push(...(riding.checkpoints ?? []), riding.dropoff);
    stops.push(pickup, ...via, dropoff);

    // `main.js` rerolls any city where `findRoute` fails a pair, so null is the unreachable case
    // rather than a real one. Falling back to the old flat clock keeps an unroutable fare
    // playable instead of handing it a zero.
    const work = chainSeconds(planOrigin(taxiCar), stops) ?? FARE_SECONDS;
    // A pinned clock takes the budget out of the loop entirely — see `setFareSeconds`. The work
    // is still measured, so the tools can report the pace a pinned run happens to be playing at.
    const limit = isFareClockPinned()
      ? getFareSeconds()
      : vip ? vipLimitFor(work) : difficulty.fareLimit(work, state.delivered);
    return { work, limit };
  }

  function spawnFare(taxiCar, near = null, vip = false, bank = false, santa = false) {
    const slot = slots.find((s) => !state.fares.some((f) => f.slot === s)
      && !exits.some((e) => e.slot === s));
    if (!slot) return null;

    // `lastSpawnAt` only holds -Infinity before the run's very first spawn — see its init above.
    // That is the one spawn this cap applies to; every later empty-board refill is an ordinary one
    // and gets the ramp's own radius.
    const isFirstEver = state.lastSpawnAt === -Infinity;
    // `onto` (see `bankApproach`) makes the route a lane rather than a corner — main.js's `routeTo`
    // reads it off the target — so the taxi comes down the bank's street past the steps.
    const spot = bank
      ? { i: bankStop.junction.i, j: bankStop.junction.j, ...(bankStop.tight ? { onto: bankApproach() } : {}) }
      : (isFirstEver && FIRST_PICKUP_AHEAD && pickAhead(taxiCar))
        || pickIntersection(taxiCar, near, isFirstEver ? FIRST_FARE_MAX_BLOCKS : null);
    const robberRoll = bank && rng.chance(robberOdds());
    // A special rider (game/specialriders.js): timed Arcade shifts only, and never over an event of
    // its own. Drawn off its own stream, so a special turning up does not move where anyone spawns.
    const special = !vip && !bank && !santa && race()
      ? specials.draw({ wave: waves(), first: isFirstEver, board: state.fares })
      : null;
    const fare = {
      slot,
      stage: 'waiting',
      vip,
      special,
      // A group's head count, leader included (1 for everyone else) — what the drop-off counts
      // toward the shift's quota.
      party: special === 'group' ? specials.partySize() : 1,
      // A thrill seeker's move (specialriders.js THRILL_MOVES), and whether the drop-off is still
      // theirs to name — `veiled` until the move lands or they give up (`nameDropoff`).
      thrill: special === 'thrill' ? specials.thrillMove() : null,
      veiled: false,
      // The bank rider (see BANK_CHANCE): where they stand, and the coin. `stand` goes at pickup.
      bank,
      stand: bank ? { x: bankStop.x, z: bankStop.z } : null,
      robberRoll,
      // The purple "!" is a promise that this rider is the robbery, so only a rider whose coin came
      // up tails wears it, and `swapReady` keeps the promise at the steps (`promised` in
      // game/robbery.js). It used to stand over every bank rider and the robbery's fairness gates
      // were read only on arrival, so a "!" rider whose robbery cooldown had not run out, or who
      // arrived with someone else on the kerb running low, just got in (Tyler, 2026-10-26).
      quest: robberRoll && quest(),
      santa,
      target: spot,
      // Where they were picked up. `target` moves to the drop-off at `beginRide`, so without a
      // separate copy the trip distance (and its fare) can't be measured later.
      pickup: spot,
      // Where they are going, known from the moment they appear. `target` is what the taxi is
      // being sent at right now; `dropoff` is the far end of the trip, and it stays put across
      // the hand-off at pickup.
      dropoff: null,
      blocks: 0,
      // Both filled in below, once the drop-off is drawn — the clock is budgeted from the trip,
      // so it cannot be known until the trip is.
      limit: 0,
      timeLeft: 0,
      // Estimated seconds of driving this fare was priced against, kept for the tools: the ratio
      // of it to `limit` is the pace the fare actually shipped with, and `tools/soak.mjs` reads
      // it to check the ramp is tightening.
      work: 0,
      // Arrival only resolves once the player has actually sent the taxi at this fare. Without
      // it, a taxi cruising on random turns wanders into the pin on its own — measured at 11 of
      // 40 seeds — and picks up or delivers a fare the player never directed it to.
      directed: false,
      // The select pop on the figure: `popPending` is a tap waiting to be stamped, `popAt` the sim
      // time it was stamped at, undefined once the pop has run out. The crystal over their head
      // runs its own half of the same pop. See `markDirected`.
      popPending: false,
      popAt: undefined,
      ridingFor: 0,
      value: 0,
    };
    state.fares.push(fare);

    // The trip is *decided* here even though its far end stays hidden until pickup: the price is
    // fixed from its length, so both ends have to be known now. What the player gets up front is
    // the clock, and nothing about where. The unbiased draw is deliberate — the *pickup* is biased
    // toward where the taxi can reach (see spawnBias), but a drop-off next door to every other
    // drop-off would flatten the trip lengths the fares are priced off. `spot` is also passed as
    // the block-avoid point, so the drop-off can't land on the same physical block as the pickup
    // even when the two intersections aren't identical — see `blockFor`.
    //
    // `takeDropoffHint` is the one exception, and it is deliberately narrow: at most one fare per
    // run has its far end aimed at a construction zone, and it falls straight back to the draw
    // below when neither end qualifies.
    //
    // The very first fare of the run is the one exception to the unbiased draw, and it is the
    // other half of FIRST_FARE_MAX_BLOCKS: its drop-off is drawn near the *pickup* rather than
    // near the taxi, so the trip the tutorial teaches is a short hop the player can watch all the
    // way through. Trip lengths only need to differ once there is more than one trip to compare.
    //
    // The metro deals its own two kinds of trip instead (METRO_TRIPS): a local hop, or a cross-town
    // fare to another neighbourhood. The roadworks hint and the tutorial fare come first there too.
    fare.dropoff = takeDropoffHint(taxiCar, spot);
    if (METRO && !fare.dropoff && !isFirstEver) {
      fare.hoodFrom = hoodOfCorner(spot.i, spot.j);
      const far = !vip && !bank && !santa && !special && longOpen() && rng.chance(METRO_TRIPS.longShare)
        ? pickLong(taxiCar, spot, fare.hoodFrom) : null;
      fare.long = Boolean(far);
      fare.dropoff = far ?? pickLocal(taxiCar, spot);
    }
    fare.dropoff ??= pickIntersection(
      taxiCar,
      isFirstEver ? spot : null,
      isFirstEver ? FIRST_FARE_MAX_TRIP_BLOCKS : null,
      spot,
    );
    if (METRO) {
      // Where they are from and where they are going, by neighbourhood, for whatever wants to say
      // so ("to Chinatown"): `hoodLabel` is the name.
      fare.long ??= false;
      fare.hoodFrom ??= hoodOfCorner(spot.i, spot.j);
      fare.hoodTo = hoodOfCorner(fare.dropoff.i, fare.dropoff.j);
      if (fare.long) hoodsOffered.add(fare.hoodTo);
    }
    fare.blocks = blockDistance(spot, fare.dropoff);
    // Priced by the trip's block distance, fixed here because both endpoints are already known. A
    // hidden meter that ticked while driving would punish traffic and reward Loco Mode for the
    // wrong reasons.
    //
    // A VIP's flat multiplier is stamped in at the same moment. A run bonus is not: it is read at
    // the drop-off, because it is about how the trip gets driven (see "The combo meter").
    fare.vipMultiplier = vip ? VIP_PAYOUT : santa ? SANTA_PAYOUT : 1;
    // ...and a cross-town fare in the metro pays over the meter (METRO_TRIPS.longPay).
    fare.value = Math.round(priceFor(spot, fare.dropoff) * fare.vipMultiplier * (fare.long ? METRO_TRIPS.longPay : 1));
    // A group pays per seat (specialriders.js `partyPay`).
    if (fare.party > 1) fare.value = partyPay(fare.value, fare.party);

    // The clock, last: it is budgeted from the trip that was just decided, plus whatever the taxi
    // is already committed to finishing. Both ends of the trip are now known, which is the
    // earliest this number can exist.
    const budget = budgetFor(taxiCar, spot, fare.dropoff, { vip });
    fare.work = budget.work;
    // The tutorial fare's floor, and only its own: see FIRST_FARE_MIN_CLOCK. Skipped when the
    // clock is pinned from the ⚙️ panel, which means "every rider gets exactly this" and would be
    // a lie if the first one quietly got more.
    fare.limit = isFirstEver && !isFareClockPinned()
      ? Math.max(budget.limit, FIRST_FARE_MIN_CLOCK)
      : budget.limit;
    // The race: a patience of their own (RACE_PATIENCE). Not on the tutorial fare, nor on a pinned
    // clock, which promises every rider exactly the same.
    if (race() && !isFirstEver && !isFareClockPinned() && !vip && !bank) {
      const wave = waves();
      if (wave) {
        // Survival: the wave's pace and the tuner, in place of the delivery ramp — see waves.js.
        // And the clock covers the **queue**, not just this rider: the one aboard, then everyone
        // already waiting in the order they turned up, then this one. Every rider let go is a strike
        // in survival, so a served-next clock (which assumes nobody else on the kerb is served
        // first) made the second rider on any kerb a strike in waiting — measured, a perfect player
        // was done by wave 2 in under three minutes.
        const tuning = difficulty.getTuning();
        const queue = [];
        const riding = carrying();
        if (riding) queue.push(...(riding.checkpoints ?? []), riding.dropoff);
        for (const other of state.fares) {
          if (other !== fare && other.stage === 'waiting') queue.push(other.pickup, other.dropoff);
        }
        queue.push(spot, fare.dropoff);
        const work = chainSeconds(planOrigin(taxiCar), queue) ?? budget.work;
        const { patience, limit } = wave.limitFor(work, {
          rng, reaction: tuning.reactionAllowance, floor: tuning.clockFloor,
          ceiling: tuning.clockCeiling, hp: taxiHealth(),
        });
        fare.patience = patience;
        fare.limit = limit;
      } else {
        fare.patience = rng.range(RACE_PATIENCE[0], RACE_PATIENCE[1]);
        fare.limit = Math.max(difficulty.getTuning().clockFloor, Math.round(fare.limit * fare.patience));
      }
    }
    fare.timeLeft = fare.limit;

    if (bank) {
      // On the bank's doorstep rather than a kerb corner — `spawnRobber`'s placement, which is the
      // same spot's other use.
      slot.passenger.group.position.set(fare.stand.x, 0.12, fare.stand.z);
      slot.passenger.postGroup.position.set(0, KERB_H, 0);
      slot.passenger.postGroup.scale.setScalar(1);
      slot.passenger.group.visible = true;
      lastBankAt = state.elapsed;
    } else place(slot.passenger, spot.i, spot.j);
    // Slot reuse: the previous rider on this slot may have left the figure shrunk and tumbled at
    // the end of their board() pose. Reset so the new waiter starts clean on this frame — wave()
    // would fix it on the next tick, but there is one frame between spawn and first wave.
    slot.passenger.standing?.rest?.();
    // ...and the previous rider on it may have been a robber. The mask, the cap and the sack are
    // the one piece of pooled figure state `rest()` deliberately does not clear (see `setRobber`
    // in geometry/person.js), so a spawn is the only place they can come off.
    slot.passenger.standing?.setRobber?.(false);
    // A new person every time. The thrill seeker and the celebrity are always the same two heads, so
    // the figure says who they are from as far off as the glyph over it does.
    const look = looks.next();
    slot.passenger.standing?.setLook?.({ thrill: OBJECT_HEADS.toaster, celeb: OBJECT_HEADS.tv }[special] ?? look);
    slot.passenger.standing?.setSanta?.(santa);
    if (santa) santaSeen = true;
    // Rolled for every rider so the stream advances the same however the special cases fall.
    const bagRoll = luggageRng.next();
    const bagKind = luggageRng.pick(LUGGAGE_ODDS);
    const bagColor = luggageRng.pick(LUGGAGE_COLORS);
    // In the metro the bag is the cross-town rider's tell and nobody else has one (METRO_TRIPS).
    const bagged = LUGGAGE_ON && !santa && !bank && !vip && !special
      && (METRO ? Boolean(fare.long) : bagRoll < LUGGAGE_SHARE);
    const bag = METRO ? METRO_TRIPS.bag : bagKind;
    slot.passenger.standing?.setLuggage?.(bagged ? bag : null, bagColor);
    fare.luggage = bagged ? bag : null;

    // Where they're going stays theirs until they're in the car — a pin on the far kerb as well
    // turned the board into three riders and three destinations to read at once.
    slot.destination.group.visible = false;
    // Full urgency: the clock has not started draining yet this frame, so the diamond opens on the
    // top level by construction rather than by rounding. Placed on the same kerb corner the figure
    // stands on, which is where it will launch from at pickup.
    const corner = kerbFor(fare);
    // The last argument is the one-seat step-back: a rider who arrives while someone is already in
    // the car opens *already* stepped back rather than shrinking in front of the player
    // (game/faremarker.js). Passed here rather than set on the marker afterwards because these
    // slots are pooled and the loop does not tick a fare on the frame it spawns.
    slot.marker.showAt(URGENCY_SEGMENTS, corner.x, corner.z, vip, Boolean(carrying()), fare.quest, pinOf(fare));
    // The group's friends stand beside the leader; on any other rider a slot's friends stay hidden.
    if (fare.party > 1) {
      const { sx, sz } = cornerSigns(spot.i, spot.j);
      partyOf(slot).show(fare.party - 1, sx, sz, looks.next);
    } else slot.party?.hide();

    return fare;
  }

  /**
   * A robber gets into the taxi outside the bank. Returns the fare, or null if there is nowhere to
   * put one.
   *
   * **It is an ordinary fare that skipped the kerb**, and saying it that way is the whole design:
   * everything downstream — the crystal over the roof, the ring on the road, the band of paint
   * between them, the one-seat step-back on every other rider's mark, the arrival test, the payout
   * flight — is the fare loop's, untouched. What this function does is construct a fare already in
   * the `riding` stage and already `directed`, which is the state `beginRide` would have left it in
   * a moment after a pickup. Nothing new is invented for the event; the event is the ordinary loop
   * starting from its second beat.
   *
   * Four things differ from a rider who was picked up off a kerb, and each is called out in place:
   * the clock (`robberLimitFor`), the getaway draw, the bonus that reads the clock at the drop-off
   * rather than at spawn, and what a miss costs.
   *
   * @param taxiCar the player's car — the robber gets into whatever it is doing right now
   * @param at      the junction the bank's door belongs to. It is the fare's `pickup`, so the
   *                trip's price and its budget both measure from it.
   * @param from    the world point the robber runs out of, which is the bottom of the bank's own
   *                steps (`site.door` in city/bank.js). `beginRide` would use the kerb corner of
   *                `at`; a robber coming out of the corner of the block rather than out of the
   *                building is the one thing that would give the whole event away as bookkeeping.
   */
  function spawnRobber(taxiCar, at, from, { scripted = false } = {}) {
    // One seat. The trigger already refuses while it is full (game/robbery.js) — this is the same
    // rule stated where the seat actually lives, so a future caller cannot get it wrong.
    if (carrying() || state.gameOver) return null;
    const slot = slots.find((s) => !state.fares.some((f) => f.slot === s)
      && !exits.some((e) => e.slot === s));
    if (!slot) return null;

    // The getaway: the far side of the map — see ROBBER_DROPOFF_SPREAD. Filtered through the same
    // predicate as every other drop-off: not a corner another fare or the courier has claimed, not
    // in the river, not behind a building, and not on the bank's own block. `pickIntersection` is
    // the fallback for a board with nothing free, and has its own last resorts.
    const dropoff = pickFarthest(taxiCar, at, ROBBER_DROPOFF_SPREAD)
      ?? pickIntersection(taxiCar, null, null, at);
    // ...and the corners to touch on the way, each a full tank — see ROBBER_CHECKPOINTS. None under
    // the heat chase (`heatGetaway`): there the far drop-off above only budgets the clock, and the
    // real one is drawn when the heat is gone (`reveal`).
    const hot = heatGetaway();
    const checkpoints = hot ? [] : pickCheckpoints(taxiCar, at, dropoff, ROBBER_CHECKPOINTS);

    // Its own trip and its checkpoints, nothing else: there is nobody in the seat for it to queue
    // behind — the trigger refuses while there is.
    const budget = budgetFor(taxiCar, at, dropoff, { via: checkpoints });
    const fare = {
      slot,
      stage: 'riding',
      vip: false,
      // What marks this one out in every `fare` the loop hands back. Read by the delivery branch
      // for the bonus, by the timeout branch for the miss, and by main.js for the HUD.
      robber: true,
      // No clock — see `robberClock`. The seconds stay full, so the bonus pays in full and the
      // timeout branch never sees them.
      clockless: !robberClock(),
      // The checkpoints still to touch, nearest first; `target` is the first of them until the
      // last is reached, then the drop-off. `blocks` stays the bank-to-drop-off distance.
      checkpoints,
      checkpointsTotal: checkpoints.length,
      // The heat chase: no drop-off yet, and nothing on the map to drive to. `target` stays on the
      // bank's junction as a placeholder every reader can dereference, and the arrival test skips a
      // hot fare outright — see `reveal`. `heat` is game/robbery.js's to run down.
      hot,
      heat: hot ? 1 : 0,
      target: hot ? at : (checkpoints[0] ?? dropoff),
      pickup: at,
      dropoff,
      blocks: blockDistance(at, dropoff),
      work: budget.work,
      limit: isFareClockPinned() ? budget.limit : robberLimitFor(budget.work),
      timeLeft: 0,
      // The taxi is not being *sent* anywhere by a tap, so nothing would ever set this — and
      // without it the arrival at the drop-off never resolves. It is true from the first frame for
      // the same reason it is true a frame after any other pickup: the player has a rider aboard
      // and the drop-off dispatches itself (see main.js's `'pickup'` handling).
      directed: true,
      popPending: false,
      popAt: undefined,
      ridingFor: 0,
      vipMultiplier: 1,
      value: ROBBER_PAYOUT,
      // The clock-scaled part of the payout, stamped as a ceiling here and cashed at the
      // drop-off. See ROBBER_PAYOUT.
      bonusMax: ROBBER_BONUS,
      // The run from the bank's steps into the moving cab, which is the ordinary boarding animation
      // with a door in place of a kerb corner.
      boardingFrom: { x: from.x, z: from.z },
      boarding: 0,
      // The bank job (the default; not `?robbery=classic`): the run to the cab is somebody else's (game/bankjob.js), played while the
      // world is stopped, and the figure and the crystal are handed back by `boardScripted`.
      scripted,
      ringLevel: null,
    };
    fare.timeLeft = fare.limit;
    // There is one taxi, so at most one fare may be `directed` — the invariant `markDirected`
    // exists to hold. A robber sets its own flag rather than going through that function (there is
    // no tap to acknowledge and no one-seat rule to test, the seat is already theirs), so it has to
    // clear everyone else's here. Without it a kerbside rider the player had already sent the taxi
    // at keeps their flag, and the getaway route passing within `ARRIVE_RADIUS` of that corner
    // resolves their pickup too: two riders in one seat.
    for (const other of state.fares) other.directed = false;
    state.fares.push(fare);

    // The figure, stood on the bank's own doorstep rather than on a junction corner. `place` is the
    // junction-shaped version of this and cannot express a point that is not one.
    const { passenger, destination, marker } = slot;
    passenger.group.position.set(from.x, 0.12, from.z);
    passenger.postGroup.position.set(0, KERB_H, 0);
    passenger.postGroup.scale.setScalar(1);
    passenger.group.visible = true;
    passenger.standing?.rest?.();
    // The mask, the cap and the sack. It is the only thing on the board that says this rider is
    // not an ordinary fare — their crystal is on the ordinary urgency scale on purpose, because
    // the clock is what the event is about — so it goes on *after* `rest()`, which is the call
    // that would otherwise have put the last rider's pose back and this one's kit with it.
    passenger.standing?.setSanta?.(false);
    passenger.standing?.setLuggage?.(null);
    passenger.standing?.setRobber?.(true);

    // ...and from here it is `beginRide`, beat for beat: the ring at the far end grows out of its
    // own centre, and the crystal launches off the doorstep and flies to the roof of the car. The
    // one clock, visibly changing hands, exactly as it does at a kerb.
    paintDropoff(fare, urgencyLevel(1));
    place(destination, fare.target.i, fare.target.j);
    destination.ring.setWaypoint(checkpoints.length > 0);
    destination.ring.appear();
    // Hot: no ring until there is somewhere to go.
    if (hot) destination.group.visible = false;
    // A scripted robber's crystal waits for them to be in the car: it would otherwise hang over
    // the bank's steps for the whole of a run it is not part of.
    if (!scripted && !fare.clockless) {
      marker.showAt(URGENCY_SEGMENTS, from.x, from.z, false, false);
      marker.beginTransfer();
    }

    return fare;
  }

  /**
   * The heat is gone (game/robbery.js): draw the robber's drop-off and put its ring on the map.
   *
   * A free corner `HIDEOUT_MIN`–`HIDEOUT_MAX` blocks from the taxi, off the bank's block, and of
   * those the one furthest from the nearest cop in `away` (world points), from the best three at
   * random so the same chase does not always end on the same kerb. Too full a board for that band
   * widens it, and a board with nothing free at all falls back to `pickIntersection`.
   */
  function reveal(fare, taxiCar, away = []) {
    if (!fare?.hot) return null;
    const free = freeCorner(taxiCar, fare.pickup);
    const from = { i: taxiCar.i, j: taxiCar.j };
    const options = [];
    for (let i = 0; i <= GRID_I; i++) {
      for (let j = 0; j <= GRID_J; j++) {
        if (!free(i, j)) continue;
        const d = blockDistance({ i, j }, from);
        const x = nodeX(i, j);
        const z = nodeZ(i, j);
        const room = away.length ? Math.min(...away.map((c) => Math.hypot(c.x - x, c.z - z))) : 0;
        options.push({ i, j, d, room });
      }
    }
    let pool = options.filter((o) => o.d >= HIDEOUT_MIN && o.d <= HIDEOUT_MAX);
    if (!pool.length) pool = options.filter((o) => o.d >= 1);
    pool.sort((a, b) => b.room - a.room);
    const pick = pool.length ? pool[rng.int(0, Math.min(3, pool.length) - 1)] : null;
    const dropoff = pick ? { i: pick.i, j: pick.j } : pickIntersection(taxiCar, null, null, fare.pickup);
    fare.hot = false;
    fare.heat = 0;
    fare.dropoff = dropoff;
    fare.target = dropoff;
    fare.blocks = blockDistance(fare.pickup, dropoff);
    const { destination } = fare.slot;
    place(destination, dropoff.i, dropoff.j);
    destination.ring.setWaypoint(false);
    destination.ring.appear();
    return dropoff;
  }

  /**
   * Spotted on the way to it (HEAT_RESCIND in game/robbery.js): take the drop-off off the map again.
   * The robber is hot once more, with nowhere to go until `reveal` draws a fresh corner. `heat` is left
   * where the sighting put it.
   */
  function rescind(fare) {
    if (!fare || !fare.robber || fare.hot || !state.fares.includes(fare)) return false;
    fare.hot = true;
    fare.slot.destination.group.visible = false;
    return true;
  }

  /**
   * The scripted robber is in the car (game/bankjob.js): hide the figure, end the boarding, and
   * launch the crystal from where they went in, so it flies the last metre to the roof the way an
   * ordinary rider's does from the kerb.
   */
  function boardScripted(fare, x, z) {
    if (!fare?.scripted) return;
    fare.scripted = false;
    fare.boarding = undefined;
    fare.slot.passenger.group.visible = false;
    if (fare.clockless) return;
    fare.slot.marker.showAt(URGENCY_SEGMENTS, x, z, false, false);
    fare.slot.marker.beginTransfer();
  }

  /**
   * How much time this fare has left, 1 (just spawned) down to 0.
   *
   * Every rider drains at the same rate today — one flat `fareSeconds` for all of them — so this is
   * just the clock. It exists as its own function because that is the seam: a patience mechanic
   * where some riders are pricklier than others changes what goes in here, and nothing downstream
   * of it. The diamond, the ring and the finder chips already speak in levels, not seconds.
   */
  const urgencyOf = (fare) => Math.max(0, Math.min(1, fare.timeLeft / fare.limit));

  /**
   * The colour everything belonging to this fare is painted: the crystal, the ring on the road at
   * the far end of the trip, and the band of paint the taxi is driving down to reach it.
   *
   * One function so the three can never disagree — a band arriving red at an orange disc is two
   * answers to one question, the same way an orange rider with a yellow chip was.
   */
  // A special rider's fixed hue (game/specialriders.js) wherever their colour is read: the route
  // band, the off-screen arrow, the drop-off ring.
  // A THREE.Color like fareColor's (game/farepointers.js reads `getHexString` off it), one per hue.
  const hues = new Map();
  // What stands over them: a special rider's glyph, one head for anybody else in a timed shift, and
  // null for the pie (or the VIP's question mark, or the bank's "!").
  const headsWorn = () => Boolean(PLAIN_HEADS && race() && waves()?.timed);
  const pinOf = (fare) => markOf(fare)
    ?? (headsWorn() && !fare.vip && !fare.quest ? PLAIN_MARK : null);
  const hueOf = (hex) => { if (!hues.has(hex)) hues.set(hex, new THREE.Color(hex)); return hues.get(hex); };
  // Aboard in a timed shift there is no clock to wear, so the line, the disc it runs to and the arrow keep the
  // colour of the head or glyph that stood over the rider on the kerb (Tyler, 2026-12-26: "should we match it to
  // the rider type color?"), or one yellow for everybody, as the Drop-off path row in Settings has it. Null leaves
  // the fare to its clock.
  const tripHue = (fare) => {
    if (pathLook() === 'band' || fare.stage !== 'riding' || !waves()?.timed || fare.quest || fare.santa) return null;
    return pathLook() === 'yellow' ? PALETTE.dropLine : pinOf(fare)?.colour ?? null;
  };
  const colorOf = (fare) => {
    const trip = tripHue(fare);
    if (trip) return hueOf(trip);
    const mark = markOf(fare);
    return mark ? hueOf(mark.colour) : fareColor(urgencyLevel(urgencyOf(fare)), fare.vip);
  };

  /**
   * Paint this fare's drop-off ring, if the level it is standing at has actually moved.
   *
   * Gated rather than written every frame because `setColor` touches three materials, and the
   * level only steps four times over a whole clock. `ringLevel` is reset by `beginRide`, which is
   * also the frame the ring first appears — a slot handed to a new fare must not inherit the last
   * one's level and skip its own opening paint.
   */
  function paintDropoff(fare, level) {
    if (fare.ringLevel === level) return;
    fare.ringLevel = level;
    fare.slot.destination.ring.setColor(tripHue(fare) ?? markOf(fare)?.colour ?? fareColor(level, fare.vip));
  }

  /** Settings changed how the path is drawn: the disc at the end of a ride takes its new colour at once. */
  function repaintDropoffs() {
    for (const fare of state.fares) {
      if (fare.stage !== 'riding') continue;
      const level = fare.ringLevel;
      fare.ringLevel = -1;
      paintDropoff(fare, level);
    }
  }

  function beginRide(fare) {
    // Remember where the pickup happened before we overwrite `target` with the drop-off. The
    // boarding animation needs the kerb corner as its origin so the figure can run from it.
    fare.boardingFrom = kerbFor(fare);
    fare.stand = null;
    fare.boarding = 0;
    fare.held = null;
    // A rider standing next to the taxi when they were tapped can be collected mid-pop — the pop is
    // 0.4s and the drive is usually seconds, but not always. The waiting branch that drives the
    // swell stops running here, so land the figure back at full size before it starts running.
    fare.popAt = undefined;
    fare.popPending = false;
    fare.slot.passenger.postGroup.scale.setScalar(1);
    fare.slot.passenger.standing?.highlight?.(0);

    fare.stage = 'riding';
    // Both ends were drawn at spawn; the pickup is done, so the drop-off becomes the thing the
    // taxi is being sent at.
    fare.target = fare.dropoff;
    fare.directed = false;
    fare.ridingFor = 0;
    fare.beat = drawBeat();
    fare.beatSpent = false;
    // Deliberately does not touch limit or timeLeft: the clock started when the rider appeared
    // and keeps running straight through the pickup.
    //
    // The rider stays *visible* here — the pickup event fires this frame, but they still need to
    // run to the taxi and hop in. board() in the update tick drives that and hides the marker
    // when the animation ends.
    // The drop-off is revealed now, at the junction drawn when this fare spawned. It never moves —
    // it was always going to be here, the player just could not see it yet.
    //
    // It opens in *this rider's* colour and keeps step with their clock for the whole ride. It was
    // one fixed hue for a long time (Loco Mode's yellow, then a teal outside the urgency scale) on
    // the grounds that only one drop-off is ever on the board, so a per-fare hue had nothing to
    // tell it apart from. What that argument missed is that a colour does not have to distinguish
    // to be worth reading: the deadline the player is racing is exactly the one attached to the
    // rider in the car, and the ring is the thing they are driving at.
    fare.ringLevel = null;
    // A thrill seeker keeps it to themselves until the move lands (game/specialriders.js): no ring,
    // no arrow, no arrival — `nameDropoff` does all of this below when they name it.
    if (fare.thrill) {
      fare.veiled = true;
      fare.thrillLeft = THRILL_PATIENCE;
    } else showDropoff(fare);
    // The rider is aboard, so the deadline is the car's problem now — and the marker goes with
    // them, off the kerb corner it has been waiting on and across to the roof. Nothing is created
    // or destroyed at the hand-off, which is the point: it is the same clock, visibly moving.
    fare.slot.marker.beginTransfer();
    // Into the ejector seat or off the kerb by the rider magnet, and the door stays shut. A
    // group still walks on: either part holds one.
    const takes = [ejector, magnet].find((part) => part?.on());
    if (takes && !fare.scripted && !(fare.party > 1) && fare.slot.passenger.standing) {
      fare.held = takes;
      fare.boarding = undefined;
      takes.grab(fare.slot.passenger.standing, homeOf(fare.slot));
    }
  }

  /** Put the drop-off ring down for the fare aboard. Split out of `beginRide` for `nameDropoff`. */
  function showDropoff(fare) {
    // A special rider's ring wears their hue, as their disc on the kerb did (`paintDropoff`).
    paintDropoff(fare, urgencyLevel(urgencyOf(fare)));
    place(fare.slot.destination, fare.dropoff.i, fare.dropoff.j);
    // The slot may last have carried a getaway's checkpoint.
    fare.slot.destination.ring.setWaypoint(false);
    // It grows out of its own centre rather than appearing at full size, on the same frame the kerb
    // disc pulls back into *its* one (faremarker.js, beginTransfer). Two discs switching states in
    // one frame read as two events; two moving in opposite directions read as the one thing that is
    // actually happening — this clock changing ends of the trip.
    fare.slot.destination.ring.appear();
  }

  /**
   * A thrill seeker names their drop-off: `landed` (the move they asked for — the tip goes on the
   * fare) or they gave up waiting (THRILL_PATIENCE, no tip). Raised as an event on the next update.
   */
  function nameDropoff(fare, landed) {
    if (!fare.veiled) return;
    fare.veiled = false;
    if (landed) {
      fare.tip = Math.round(fare.value * THRILL_TIP);
      fare.value += fare.tip;
    }
    showDropoff(fare);
    pendingEvents.push({ type: landed ? 'thrill-landed' : 'thrill-gave-up', fare });
  }

  /**
   * Tip the rider aboard `share` of their fare (a celebrity who got away from the photographers,
   * game/paparazzi.js). Paid at the drop-off with the rest. Answers the tip, or 0 with nobody aboard.
   */
  function tipAboard(share) {
    const fare = carrying();
    if (!fare) return 0;
    const tip = Math.round(fare.value * share);
    fare.tip = (fare.tip ?? 0) + tip;
    fare.value += tip;
    return tip;
  }

  /**
   * main.js landed a combo move (`landCombo`, keyed as game/combometer.js keys them). A thrill
   * seeker aboard who asked for it names their drop-off. Answers whether it did.
   */
  function moveLanded(key) {
    const fare = carrying();
    if (!fare?.veiled || !fare.thrill.accepts.includes(key)) return false;
    nameDropoff(fare, true);
    return true;
  }

  /** The world point a slot's figure is posed about: its kerb corner, at pavement height. */
  const homeOf = ({ passenger: { group, postGroup } }) => group.position.clone().add(postGroup.position);

  /**
   * Riders a robo-taxi (game/robotaxi.js) may take: an ordinary fare still on the kerb. Never the
   * first fare of a run (the loop is being taught), never a VIP, the bank rider or a robber — each
   * is an event of its own, and a robot driving off with one would end it with nothing to see —
   * and nobody while a getaway has the rest of the board hidden. `groups` lets in a group fare, which
   * only the Prism has the seats for.
   */
  function stealable({ groups = false } = {}) {
    if (state.gameOver || concealed() || state.delivered < 1) return [];
    return state.fares.filter((f) => f.stage === 'waiting' && !f.vip && !f.bank && !f.robber
      && !f.quest && !f.santa && !f.stand && !f.scripted && (!f.special || (groups && f.special === 'group')));
  }

  /**
   * A robo-taxi pulled up at this rider's corner first: they get in it. The fare leaves the board
   * with no strike — losing the money is the cost — and the figure runs to `car` and hops in, on
   * the taxi's own boarding animation, through `exits` like any other rider leaving a slot.
   * Surfaces as a 'stolen' event from the next `update`, so main.js handles it beside the rest.
   *
   * The rider then *rides*: the exit entry outlives the boarding, holding the slot (and the hidden
   * figure) for as long as the robot is driving them, and `robotDropoff` turns it into an ordinary
   * delivered rider's exit at their own drop-off — the same junction they would have asked the taxi
   * for, drawn when they spawned. Answers the ride (`{ fare, dropoff }`), or null if it could not.
   */
  function steal(fare, car) {
    const at = state.fares.indexOf(fare);
    if (at === -1 || fare.stage !== 'waiting') return false;
    state.fares.splice(at, 1);
    const { slot } = fare;
    const kerb = kerbFor(fare);
    slot.marker.hide();
    slot.destination.group.visible = false;
    slot.passenger.postGroup.scale.setScalar(1);
    slot.passenger.standing?.highlight?.(0);
    slot.passenger.standing?.rest?.();
    // Into the car's kerb-side flank rather than its middle, and the hop the last unit of it.
    const dx = car.x - kerb.x;
    const dz = car.z - kerb.z;
    const len = Math.hypot(dx, dz) || 1;
    const run = Math.max(0, len - 1.3) / len;
    const hop = Math.max(0, len - 0.4) / len;
    const ride = { fare, dropoff: fare.dropoff, aboard: false };
    exits.push({ slot, stolen: { rx: dx * run, rz: dz * run, ix: dx * hop, iz: dz * hop }, elapsed: 0, ride });
    pendingEvents.push({ type: 'stolen', fare });
    return ride;
  }

  /**
   * The robo-taxi has stopped at its rider's drop-off: they get out and walk to the kerb, on the
   * delivered rider's own exit (`beginExit`). Answers false if the ride is gone — a run that ended
   * clears every exit — and the robot simply carries on empty.
   */
  function robotDropoff(ride, car) {
    const at = exits.findIndex((e) => e.ride === ride);
    if (at === -1) return false;
    const { slot } = exits[at];
    exits.splice(at, 1);
    beginExit(slot, ride.dropoff, car, { own: false });
    return true;
  }

  /**
   * The robo-taxi carrying (or boarding) this ride was rammed: the rider pops out and lands on the
   * nearest free kerb corner, back on the board as an ordinary waiting fare for whoever gets there
   * first (Tyler, 2026-12-24: "We should have the rider pop out so you can steal em"). The trip is
   * the one they always had — same drop-off, same price — and `spilled` marks them for main.js,
   * which pays a Snatched! for the pickup.
   *
   * Off the board for the hop (an exit entry, `spill`), on it once they land: a rider still in the
   * air is not a rider anyone can tap or steal. Answers the fare, or null if there was nowhere free
   * to put them, in which case the ride carries on as it was.
   */
  function robotSpill(ride, car) {
    const at = exits.findIndex((e) => e.ride === ride);
    if (at === -1 || state.gameOver) return null;
    const { fare } = ride;
    // The nearest free junction to the car, by its kerb corner, and never the trip's own far end.
    // The corner the taxi is standing at counts (`null`): that is where a ram usually happens, and the
    // nearest corner is the one the player expects them to run to.
    const free = freeCorner(null, fare.dropoff);
    let spot = null;
    let best = Infinity;
    for (let i = 0; i <= GRID_I; i++) {
      for (let j = 0; j <= GRID_J; j++) {
        if (!free(i, j) || (i === fare.dropoff.i && j === fare.dropoff.j)) continue;
        const kerb = cornerFor(i, j);
        const d = Math.hypot(kerb.x - car.x, kerb.z - car.z);
        if (d < best) { best = d; spot = { i, j }; }
      }
    }
    if (!spot) return null;
    const { slot } = exits[at];
    exits.splice(at, 1);
    fare.stage = 'waiting';
    fare.target = spot;
    fare.pickup = spot;
    fare.directed = false;
    fare.spilled = true;
    fare.timeLeft = fare.limit;
    fare.blocks = blockDistance(spot, fare.dropoff);
    place(slot.passenger, spot.i, spot.j);
    slot.passenger.standing?.rest?.();
    slot.passenger.group.visible = true;
    const kerb = cornerFor(spot.i, spot.j);
    const dx = car.x - kerb.x;
    const dz = car.z - kerb.z;
    // A group comes out together, each to their own spot on this kerb.
    if (fare.party > 1) {
      const { sx, sz } = cornerSigns(spot.i, spot.j);
      partyOf(slot).show(fare.party - 1, sx, sz);
    }
    const seconds = Math.max(spillSeconds(dx, dz), fare.party > 1 ? slot.party.spillSeconds(dx, dz) : 0);
    // The somersault and the run (game/spillrun.js). Posed now, so they do not stand on the kerb for a frame.
    exits.push({ slot, spill: { fare, dx, dz, seconds }, elapsed: 0 });
    poseSpill(slot.passenger.standing, 0, dx, dz);
    if (fare.party > 1) slot.party.spill(0, dx, dz);
    return fare;
  }

  /** The spilled rider has landed: on the board, marker up, waiting. */
  function landSpill(e) {
    const { fare } = e.spill;
    e.slot.passenger.standing?.rest?.();
    e.slot.party?.rest();
    // The run ended mid-hop: nobody to wait for.
    if (state.gameOver) { e.slot.passenger.group.visible = false; e.slot.party?.hide(); return; }
    state.fares.push(fare);
    const kerb = kerbFor(fare);
    e.slot.marker.showAt(URGENCY_SEGMENTS, kerb.x, kerb.z, fare.vip, Boolean(carrying()), fare.quest,
      pinOf(fare));
    pendingEvents.push({ type: 'spilled', fare });
  }

  /** The robo-taxi carrying this ride was written off: the rider is gone with it. */
  function robotLose(ride) {
    const at = exits.findIndex((e) => e.ride === ride);
    if (at === -1) return;
    const { slot } = exits[at];
    slot.passenger.group.visible = false;
    slot.party?.hide();
    slot.passenger.standing?.rest?.();
    exits.splice(at, 1);
  }

  function clear(fare) {
    fare.held?.release(fare.slot.passenger.standing);
    fare.slot.passenger.group.visible = false;
    fare.slot.party?.hide();
    fare.slot.destination.group.visible = false;
    fare.slot.marker.hide();
    const at = state.fares.indexOf(fare);
    if (at !== -1) state.fares.splice(at, 1);
  }

  /**
   * Start the "rider gets out and walks to the sidewalk" animation.
   *
   * The passenger figure was hidden the moment they finished the boarding animation on pickup —
   * this un-hides it, drops it onto the taxi's current position, and hands the slot to `exits`
   * where its own tick will drive it home. The fare has already been removed from `state.fares`
   * by the caller, so the slot is free to be reused as soon as the animation completes.
   *
   * `own` is false for a rider leaving a robo-taxi, which has none of the taxi's parts.
   *
   * `hold` is the robber: they get to the kerb and stop there rather than fading, and this returns
   * a handle on the figure (null otherwise) that the arrest poses and lets go of — game/arrest.js.
   *
   * `own` is false for a rider leaving a robo-taxi, which has none of the taxi's parts.
   */
  function beginExit(slot, target, taxiCar, { hold = false, own = true } = {}) {
    place(slot.passenger, target.i, target.j);
    // Switched off, they drop off the back and walk from where they land.
    // With the ejector seat they go up instead.
    // Not a group, whose friends the parts don't carry, nor a rider getting out of a robo-taxi.
    const parts = own && !slot.party?.count();
    let drop = (own && magnet?.release(slot.passenger.standing, homeOf(slot))) || null;
    if (parts && !hold && ejector?.on() && slot.passenger.standing) {
      const centre = intersectionCentre(target.i, target.j);
      const corner = cornerFor(target.i, target.j);
      const inward = { x: Math.sign(corner.x - centre.x), z: Math.sign(corner.z - centre.z) };
      drop = ejector.launch(slot.passenger.standing, homeOf(slot), inward);
    } else {
      ejector?.release(slot.passenger.standing);
    }
    if (!drop) slot.passenger.standing?.rest?.();
    slot.passenger.standing?.stowLuggage?.(0);   // a trip shorter than STOW_SECONDS
    // A group's friends get out with the leader and run to their own spots on this kerb.
    if (slot.party?.count()) {
      const { sx, sz } = cornerSigns(target.i, target.j);
      slot.party.show(slot.party.count(), sx, sz);
    }
    slot.passenger.group.visible = true;
    slot.destination.group.visible = false;
    // The clock stops here: the marker has ridden all the way in on the taxi, and the figure it
    // is about to hand back to the pavement has no deadline left.
    slot.marker.hide();
    const kerb = cornerFor(target.i, target.j);
    const entry = {
      slot,
      bail: false,
      // Captured now rather than looked up each frame — the taxi is about to drive off, and the
      // rider needs to land where the drop-off happened, not where the taxi currently is.
      // `exit()` runs *from* the taxi *to* the pin's own origin, so the offset points at the car.
      run: { dx: taxiCar.x - kerb.x, dz: taxiCar.z - kerb.z },
      elapsed: 0,
      drop,
      // A robber does not walk off: they get to the kerb and stay there for the police
      // (game/arrest.js), and the handle returned below is how.
      hold: hold ? { settled: false, done: false, fade: false, since: 0 } : null,
    };
    exits.push(entry);
    if (!hold) return null;
    return {
      standing: slot.passenger.standing,
      /** Where the figure's own origin stands, in world x/z — the kerb corner. */
      x: kerb.x,
      z: kerb.z,
      /** Out of the cab and on the kerb: the pose is the caller's from here. */
      settled: () => entry.hold.settled,
      /**
       * Finished with. `fade` plays the ordinary exit's last beat — the figure fades where it
       * stands — for an arrest that never happened; without it the figure goes on this frame,
       * because the caller has just put it in a police car.
       */
      release: ({ fade = false } = {}) => {
        if (fade) { entry.hold.fade = true; entry.elapsed = EXIT_HOLD_AT * EXIT_SECONDS; }
        else entry.hold.done = true;
      },
    };
  }

  /**
   * The other way a rider leaves: a VIP whose clock ran out, getting out and going.
   *
   * The one timeout that does not end the run (see `update`), and until this existed the only thing
   * it did on screen was stop: the diamond vanished, the payout never arrived, and a player who had
   * been watching the road learned about it from a streak counter. Now the rider bails — out of the
   * cab mid-street if they were aboard, off the kerb if they never got picked up — swears about it
   * (geometry/cursebubble.js) and runs off.
   *
   * It reuses the delivered rider's `exits` list, and for the same reason that list exists: the fare
   * is already out of `state.fares` and out of the puzzle, and what is left is an animation holding
   * onto a slot until it finishes. A spawn cannot land on the slot underneath it.
   *
   * Where they run to is the one thing the two cases decide differently, and both answers are "the
   * pavement, and then along it". **Neither may be a diagonal**, which is what the first version of
   * this ran: eight units out along the line from the junction centre through the rider's own corner
   * is 5.7 units into the block on each axis, and buildings start 0.85 in — so the storm-off ended
   * with the rider standing inside a shopfront. A kerb corner is half a unit *into* the block on both
   * axes, so the only directions with pavement all the way along them are the two axes themselves.
   */
  function beginBail(fare, taxiCar, { keepDestination = false } = {}) {
    const { slot } = fare;
    fare.held?.release(slot.passenger.standing);
    let run;
    if (fare.stage === 'riding') {
      // Out of the car, wherever the car happens to be. The pin root carries the world position
      // itself — there is no junction to hang it off — and `postGroup` goes back to the origin so
      // the figure stands on the road rather than a kerb's worth above it.
      slot.passenger.group.position.set(taxiCar.x, 0.12, taxiCar.z);
      slot.passenger.postGroup.position.set(0, 0, 0);
      slot.passenger.postGroup.scale.setScalar(1);
      slot.passenger.group.visible = true;
      // Straight at the kerb corner of whatever junction the taxi is at, and no further than it:
      // that corner is the one point nearby that is guaranteed to be pavement, and overshooting it
      // is the diagonal mistake above by another route. From mid-junction it is a ~6.4-unit dash.
      const kerb = cornerFor(taxiCar.i, taxiCar.j);
      const dx = kerb.x - taxiCar.x;
      const dz = kerb.z - taxiCar.z;
      // The fallback is only reachable if the taxi is standing exactly on the corner, which the
      // road's own width rules out — a car is in the carriageway by definition.
      const len = Math.hypot(dx, dz) || 1;
      const reach = Math.min(BAIL_RUN, len);
      run = { dx: dx / len * reach, dz: dz / len * reach };
    } else {
      // They are already on the pavement, so they simply walk off along it, away from the crossing
      // road. `cornerFor`'s offset from the junction centre gives which way that is on each axis;
      // taking *one* of them keeps the rider at their own kerb's fixed distance from the road they
      // are walking beside, which is what a pavement is.
      //
      // Which axis is arbitrary and deliberately not random: both are the same 20-unit block edge,
      // and a bail has to render the same way twice for a screenshot. Alternating on the junction's
      // own parity means two riders lost on neighbouring corners do not leave in lockstep.
      const centre = intersectionCentre(fare.pickup.i, fare.pickup.j);
      const corner = cornerFor(fare.pickup.i, fare.pickup.j);
      // The bank rider walks off along the bank's frontage instead (`bankStop.away`).
      if (fare.stand && bankStop) run = { dx: bankStop.away.x * BAIL_RUN, dz: bankStop.away.z * BAIL_RUN };
      else run = (fare.pickup.i + fare.pickup.j) % 2 === 0
        ? { dx: Math.sign(corner.x - centre.x) * BAIL_RUN, dz: 0 }
        : { dx: 0, dz: Math.sign(corner.z - centre.z) * BAIL_RUN };
    }

    slot.passenger.standing?.rest?.();
    // The ring at the far end of the trip goes with the fare — there is nothing being driven at any
    // more. `keepDestination` is the run-ending timeout only: that shot holds on the rider getting
    // out, and if the trip died within sight of the corner it was owed, the ring standing beside
    // them is the other half of what happened.
    if (!keepDestination) slot.destination.group.visible = false;
    // The clock is what just ran out, so it goes now rather than riding out the animation.
    slot.marker.hide();
    slot.curse.show();
    exits.push({ slot, bail: true, run, elapsed: 0 });
  }

  function updateExits(dt) {
    for (let i = exits.length - 1; i >= 0; i--) {
      const e = exits[i];
      e.elapsed += dt;
      const t = Math.min(1, e.elapsed / (e.bail ? BAIL_SECONDS : e.stolen ? BOARD_SECONDS : EXIT_SECONDS));
      const { standing } = e.slot.passenger;
      if (e.drop) {
        if (!e.drop.step(dt)) continue;
        e.slot.passenger.group.visible = false;
        standing.rest();
        exits.splice(i, 1);
        continue;
      }
      if (e.ride?.aboard) continue;   // in the robo-taxi, out of sight, until `robotDropoff`
      if (e.spill) {
        // Popped out of a rammed robo-taxi (`robotSpill`): the somersault and the run to the kerb,
        // then onto the board.
        const { fare, dx, dz, seconds } = e.spill;
        poseSpill(standing, e.elapsed, dx, dz);
        if (fare.party > 1) e.slot.party.spill(e.elapsed, dx, dz);
        if (e.elapsed >= seconds) {
          exits.splice(i, 1);
          landSpill(e);
        }
        continue;
      }
      if (e.stolen) {
        const s = e.stolen;
        standing?.stowLuggage?.(1 - e.elapsed / STOW_SECONDS);
        standing?.board?.(t, s.rx, s.rz, s.ix, s.iz);
        if (e.slot.party?.count()) e.slot.party.board(t, s.rx, s.rz, s.ix, s.iz);
        if (t >= 1 && e.ride) {
          // In. The figure goes and the slot stays held for the ride.
          e.slot.passenger.group.visible = false;
          standing?.rest?.();
          e.ride.aboard = true;
          continue;
        }
      } else if (e.bail) {
        standing?.bail?.(t, e.run.dx, e.run.dz);
        // The bubble rides above wherever the figure has got to. `standing.group` and the bubble
        // are siblings under `postGroup`, so the figure's own local position is already the offset
        // the bubble wants — no world-space round trip, and it keeps working when the whole pin is
        // parked out on a kerb corner.
        const at = standing?.group.position;
        if (at) e.slot.curse.group.position.set(at.x, CURSE_LIFT, at.z);
        e.slot.curse.update(t);
      } else if (e.hold && !e.hold.fade) {
        // Hop and run exactly as any rider does, and stop at the kerb rather than fading there.
        // Past that the figure is the handle's holder's to pose, until it lets go. Backstopped,
        // so a caller that never does cannot hold a board slot for the rest of the run.
        const at = Math.min(t, EXIT_HOLD_AT);
        if (!e.hold.settled) standing?.exit?.(at, e.run.dx, e.run.dz);
        if (t >= EXIT_HOLD_AT) e.hold.settled = true;
        e.hold.since += dt;
        if (e.hold.since > EXIT_HOLD_MAX) e.hold.done = true;
        if (!e.hold.done) continue;
      } else {
        standing?.exit?.(t, e.run.dx, e.run.dz);
        if (e.slot.party?.count()) e.slot.party.exit(t, e.run.dx, e.run.dz);
      }
      if (t >= 1 || e.hold?.done) {
        e.slot.passenger.group.visible = false;
        e.slot.party?.hide();
        e.slot.curse.hide();
        standing?.rest?.();
        exits.splice(i, 1);
      }
    }
  }

  const distanceToTarget = (fare, taxiCar) => {
    const c = intersectionCentre(fare.target.i, fare.target.j);
    return Math.hypot(taxiCar.x - c.x, taxiCar.z - c.z);
  };

  /**
   * Should the board be topped up this frame?
   *
   * An empty board always refills — the ordinary one-fare loop. Beyond that, refills are gated on
   * the board having room *for this point in the run* (`difficulty.maxFares`, which is what holds
   * the first fare alone until the loop has been taught) and on `difficulty.spawnGap` since the
   * last spawn, so the extra clocks arrive staggered rather than in a single burst.
   *
   * Both gates tighten as the run goes on, and MAX_FARES caps the first because the mesh pool is
   * only built once.
   */
  function shouldRefill(taxiCar) {
    // The shift is over; only the rider already aboard is still being driven.
    if (state.closing) return false;
    // Nobody new turns up while a getaway runs — see `concealed`.
    if (concealed()) return false;
    // The race keeps the kerb at RACE_WAITING on its own short gap, rather than on the pressure
    // curve, which was built to ration riders for a board where every one let go was a strike —
    // and ahead of the hand-off beats, which time a lone next rider and have no say over a kerb of three.
    // Not before the first drop-off, which is a new player's lesson — unless the shift is already on.
    if (race() && (state.delivered >= 1 || waves()?.begun())) {
      // Survival sizes the kerb and the gap by wave, and holds the board for a cleared wave's
      // breather — see game/waves.js.
      const wave = waves();
      if (wave) {
        if (wave.holding(state.elapsed)) return false;
        // An empty board — nobody waiting, nobody aboard — refills at once, as the ordinary loop does.
        if (state.fares.length === 0) return true;
        if (waitingAll().length >= wave.kerb()) return false;
        return state.elapsed - state.lastSpawnAt >= wave.gap(taxiHealth());
      }
      if (waitingAll().length >= RACE_WAITING) return false;
      return state.elapsed - state.lastSpawnAt >= RACE_GAP;
    }
    // A `late` beat holding the board after a drop-off — see BEAT_WEIGHTS.
    if (state.elapsed < state.refillHold) return false;
    // An `early` beat counts the rider aboard as already gone once the taxi is nearly there, so
    // the place their drop-off is about to free is filled a moment ahead of it.
    const count = state.fares.length - (leavingSoon(taxiCar) ? 1 : 0);
    // An empty board always refills, whatever the curve says — the ordinary one-fare loop, and the
    // only spawn that ignores the stagger.
    if (count === 0) return true;
    if (count >= Math.min(MAX_FARES, difficulty.maxFares(state.delivered))) return false;
    return state.elapsed - state.lastSpawnAt >= difficulty.spawnGap(state.delivered);
  }

  /** One hand-off beat for a ride that has just begun — see BEAT_WEIGHTS. */
  function drawBeat() {
    const roll = beatRng.next();
    let kind = roll < BEAT_WEIGHTS.early ? 'early'
      : roll < BEAT_WEIGHTS.early + BEAT_WEIGHTS.on ? 'on' : 'late';
    if (kind === 'early' && state.delivered < 1) kind = 'on';
    const [lo, hi] = kind === 'early' ? BEAT_EARLY_ETA : BEAT_LATE_HOLD;
    return { kind, secs: kind === 'on' ? 0 : beatRng.range(lo, hi) };
  }

  /** The rider aboard drew an `early` beat, is headed for their drop-off, and is nearly there. */
  function leavingSoon(taxiCar) {
    const riding = carrying();
    if (!riding || riding.beatSpent || riding.beat?.kind !== 'early') return false;
    // A getaway's checkpoints come first; only the last leg ends in a drop-off. (No spawn runs
    // during one anyway — `concealed` — so this is belt and braces.)
    if (riding.hot || riding.checkpoints?.length || !taxiCar) return false;
    // The drop-off has to be the junction the taxi is driving into. A straight line to the corner
    // is no ETA when the route laps the block to come at it from the right side (one-ways, the
    // kerb it stops on): measured that way, the early rider turned up 5-6s ahead instead of 1-2.
    if (taxiCar.i !== riding.target.i || taxiCar.j !== riding.target.j) return false;
    const speed = Math.max(BEAT_ETA_MIN_SPEED, Math.abs(taxiCar.v ?? 0));
    // Measured to where the drop-off actually resolves (ARRIVE_RADIUS out), not to the corner.
    return (distanceToTarget(riding, taxiCar) - ARRIVE_RADIUS) / speed <= riding.beat.secs;
  }

  /**
   * Where to bias the next spawn. Extras only land where the taxi will actually be — otherwise a
   * rider spawned in the far corner has a 60-second clock the taxi cannot possibly reach in time,
   * which turns "prioritise" into "roll the dice".
   *
   *   Someone aboard and closing on their drop-off → bias near that drop-off (the classic
   *   two-fare hand-off, and the same fairness tax the original game paid).
   *   Otherwise → bias near the taxi's next intersection so extras are at least reachable, using
   *   the same block radius so the two paths read alike.
   */
  function spawnBias(taxiCar) {
    const riding = state.fares.find((f) => f.stage === 'riding');
    if (riding
      && riding.ridingFor >= SECOND_FARE_DELAY
      && distanceToTarget(riding, taxiCar) <= SECOND_FARE_RANGE
      && riding.timeLeft > SECOND_FARE_MIN_CLOCK) {
      return riding.target;
    }
    // The metro: round the drop-off from the moment they are aboard (METRO_TRIPS). Not a getaway's,
    // which has no drop-off to name until the police are lost.
    // Nor a thrill seeker's while it is still theirs to name: a kerb filling up round it would name it.
    if (METRO && riding && !riding.hot && !riding.veiled) return riding.dropoff ?? riding.target;
    // Around wherever the taxi is heading — the intersection it's about to reach, not the one it
    // just left, so a spawn one step ahead is still a real hop away.
    return { i: taxiCar.i, j: taxiCar.j };
  }

  /**
   * Advances every fare's clock and resolves arrivals. Returns the events that happened this
   * frame — `{type, fare}`, with type one of 'spawned' | 'pickup' | 'delivered' | 'missed' | 'failed'
   * (and the VIP's and robber's own misses) — which
   * the caller uses to drive HUD feedback. Usually empty, and more than one can land together
   * (delivering the last fare frees the board and spawns the next in the same frame).
   */
  function update(dt, taxiCar) {
    // The run is over: no board, no clocks, no spawns. The one thing that carries on is an exit
    // already in flight, and there is exactly one way to have one here — the rider whose clock just
    // ended the run, storming out of the cab across the camera's pull-in (see the timeout branch
    // below). Everything else is retired at the moment the run ends, by `crash` or by that branch,
    // so this ticks an empty list on a wreck and on a bust.
    if (state.gameOver) {
      updateExits(dt);
      return NO_EVENTS;
    }

    let events = null;
    const emit = (type, fare) => { (events ??= []).push({ type, fare }); };
    while (pendingEvents.length) { const ev = pendingEvents.shift(); emit(ev.type, ev.fare); }

    // The metro's kerb follows the taxi: whoever it has left far behind has taken another cab
    // (METRO_TRIPS.stray). Before the snapshot and the refill, so neither sees them.
    if (METRO && taxiCar && race() && waves()?.timed) {
      const riding = carrying();
      const off = (a, b) => Math.max(Math.abs(a.i - b.i), Math.abs(a.j - b.j)) > METRO_TRIPS.stray;
      for (const fare of [...state.fares]) {
        if (fare.stage !== 'waiting' || fare.directed || fare.special || fare.vip || fare.bank
          || fare.santa || fare.quest || fare.offDuty || fare.spilled || clockHeld(fare)) continue;
        if (!off(fare.pickup, taxiCar)) continue;
        if (riding && !riding.hot && !riding.veiled && !off(fare.pickup, riding.dropoff ?? riding.target)) continue;
        clear(fare);
      }
    }

    // Snapshot before refilling, for two reasons: resolving an arrival splices the fare out from
    // under the loop, and a fare spawned *this* frame must not also be ticked in it.
    const live = [...state.fares];
    // Read once for the whole frame: every waiting fare's mark answers to it — see the step-back
    // below — and `carrying()` is a scan of the board.
    const occupied = Boolean(carrying());
    const hush = concealed();
    for (const slot of slots) {
      slot.root.visible = !(hush && state.fares.some((f) => f.slot === slot && f.stage === 'waiting'));
    }

    // Refill the board at the top of the frame rather than the bottom, so a fare delivered last
    // frame has visibly cleared its ring before its slot gets handed to the next one. An empty
    // board refills at once; further slots open one at a time, staggered by difficulty.spawnGap(), so the
    // extra clocks arrive out of phase and the board turns into a prioritisation puzzle instead
    // of a single hard moment followed by a lull.
    if (shouldRefill(taxiCar)) {
      // Read before the spawn, which changes the count it is measured against.
      const early = leavingSoon(taxiCar);
      const near = spawnBias(taxiCar);
      const bank = wantsBank(taxiCar, near);
      const vip = !bank && wantsVip();
      const santa = !bank && !vip && wantsSanta();
      const spawned = spawnFare(taxiCar, near, vip, bank, santa);
      if (spawned) {
        state.lastSpawnAt = state.elapsed;
        // The rider aboard is discounted once, for this spawn and no other.
        if (early) carrying().beatSpent = true;
        if (spawned.vip) lastVipAt = state.elapsed;
        emit('spawned', spawned);
      }
    } else if (breakBank() && !concealed()) {
      // Off duty the kerb is shut (`shouldRefill`), and the bank rider is the one who still turns up.
      const near = spawnBias(taxiCar);
      if (wantsBank(taxiCar, near)) {
        const spawned = spawnFare(taxiCar, near, false, true);
        if (spawned) { spawned.offDuty = true; emit('spawned', spawned); }
      }
    }

    state.elapsed += dt;
    const shifts = race() ? waves() : null;
    if (shifts?.timed) {
      if (state.paused || errand()) shifts.holdBreak(dt, state.elapsed);
      // Nobody came for the bank rider: they go as the next shift starts, at no cost.
      else if (!shifts.holding(state.elapsed)) {
        for (const fare of live) if (fare.offDuty && fare.stage === 'waiting') clear(fare);
      }
    }

    for (const fare of live) {
      if (!state.fares.includes(fare)) continue;
      const { passenger, marker } = fare.slot;

      // Wave the waiting rider. Driven off sim time so it stays deterministic for screenshots.
      if (fare.stage === 'waiting' && passenger.standing) {
        // Hailing, unless the disco ball is going by.
        const kerb = dancingAt === null ? null : kerbFor(fare);
        if (kerb && dancingAt(kerb.x, kerb.z)) {
          passenger.standing.dance(state.elapsed + fare.slot.index * 0.13);
          passenger.dancing = true;
        } else {
          // `wave` sets the arms and leaves the chest and shins where the last dance step had them.
          if (passenger.dancing) passenger.standing.rest();
          passenger.dancing = false;
          // Out of step with one another, and out of patience as the clock runs down. Everybody hops
          // every few seconds, and a board of riders hopping on the same frame is a chorus line.
          const left = fare.timeLeft / fare.limit;
          passenger.standing.wave(state.elapsed + fare.slot.index * WAVE_STAGGER, fare.vip ? 0 : 1 - left / TEMPER_FROM);
        }
        // ...and swell them if the player has just picked them (see `markDirected`).
        //
        // On `postGroup` rather than on the figure's own group for two reasons. `wave` writes
        // `group.scale` every frame, so a pop there would be overwritten by whichever of the two
        // ran last. And postGroup's origin is the kerb corner at pavement height — which is where
        // the rider's feet are — so the swell grows them out of the ground instead of out of their
        // own waist, and they never sink through the pavement at the undershoot.
        if (fare.popPending) {
          fare.popAt = state.elapsed;
          fare.popPending = false;
        }
        let pop = 0;
        let glow = 0;
        if (fare.popAt !== undefined) {
          const since = state.elapsed - fare.popAt;
          // On the clock, not on the value: the envelope passes through 0 before its undershoot.
          if (since >= POP_TIME) fare.popAt = undefined;
          else {
            pop = popEnvelope(since);
            glow = popHighlight(since);
          }
        }
        passenger.postGroup.scale.setScalar(1 + pop * POP_SCALE_RIDER);
        // Both written every frame, so the frame a pop retires is the one that puts the figure back.
        passenger.standing.highlight(glow);
        if (fare.party > 1) {
          fare.slot.party.wave(state.elapsed);
          fare.slot.party.highlight(glow);
        }
      }
      // The drop-off is a ring on the road and holds still — nothing to tick but the beam circling
      // its rim. It used to bounce a floating head, on the grounds that the thing you are being
      // driven at should be the thing moving; the head is gone and the ring's own motion carries
      // that now, at ground level.
      if (fare.stage === 'riding') {
        fare.slot.destination.ring.update(state.elapsed);
        fare.ridingFor += dt;
        passenger.standing?.stowLuggage?.(1 - fare.ridingFor / STOW_SECONDS);
        // A thrill seeker waiting on their move runs out of patience (THRILL_PATIENCE) and names
        // the drop-off anyway, untipped. Held with the fare clocks (a pause, the tutorial).
        if (fare.veiled && !state.paused) {
          fare.thrillLeft -= dt;
          if (fare.thrillLeft <= 0) nameDropoff(fare, false);
        }
        // Boarding animation: the marker stays visible for BOARD_SECONDS after pickup while the
        // figure runs across the kerb and hops into the taxi. `boardingFrom` was captured at the
        // pickup instant; the delta to the taxi's *current* position is re-read every frame, which
        // is what lets the figure catch a car that is still moving — and it always is, since the
        // pickup fires with the taxi mid-junction and it now drives straight on to the drop-off.
        //
        // They run at the rear door on the kerb side, not at the middle of the car, and hop in
        // through it — the door (game/taxidoor.js) swings open on whichever side is latched here.
        // Latched once, on the first frame: the car is usually turning through the junction while
        // they run, and a side re-read every frame could swap doors mid-stride. The door point
        // itself *is* re-read every frame, for the same reason the taxi's position is.
        if (fare.boarding !== undefined && !fare.scripted && passenger.standing?.board) {
          // Not while the taxi is in the air: the ride has begun, but a rider sprinting across the road
          // after a car flying past overhead read as a rider floating (and did, slowed down in a
          // highlight clip). They set off from the kerb when it lands.
          if (taxiCar.hopFrom == null) fare.boarding += dt;
          const t = Math.min(1, fare.boarding / BOARD_SECONDS);
          const kerb = fare.boardingFrom;
          fare.boardingSide ??= taxiSideToward(taxiCar, kerb.x, kerb.z);
          taxiDoorPoint(taxiCar, fare.boardingSide, DOOR_STANDOFF, doorRun);
          taxiDoorPoint(taxiCar, fare.boardingSide, -DOOR_REACH, doorIn);
          passenger.standing.board(t, doorRun.x - kerb.x, doorRun.z - kerb.z,
            doorIn.x - kerb.x, doorIn.z - kerb.z);
          if (fare.party > 1) {
            fare.slot.party.board(t, doorRun.x - kerb.x, doorRun.z - kerb.z,
              doorIn.x - kerb.x, doorIn.z - kerb.z);
          }
          if (t >= 1) {
            passenger.group.visible = false;
            fare.boarding = undefined;
          }
        }
      }

      // A locked rider waits for their ride (Tyler, 2026-11-27: "make sure a robo rider that's
      // locked doesn't time out"): someone is coming for them, so walking off would read as a bug.
      // Survival's break between waves holds every clock, aboard too: it is time to get to the
      // garage or take a quest, and a rider left on the kerb would spend it for you (game/waves.js).
      const held = (fare.stage === 'waiting' && clockHeld(fare))
        // A getaway keeps its own clock through a break: it is the event, not something waiting on it.
        || (race() && !fare.robber && Boolean(waves()?.clocksHeld(state.elapsed)));
      if (!state.paused && !fare.clockless && !(hush && fare.stage === 'waiting') && !held) fare.timeLeft -= dt;

      // One clock, one body, wherever the fare currently is. The seconds never reset across the
      // hand-off and neither does the marker — see beginRide.
      //
      // The same fraction read twice: as a level, which is the colour and steps in quarters, and
      // as a fill, which is the liquid in the crystal and moves every frame.
      const left = urgencyOf(fare);
      const level = urgencyLevel(left);
      marker.setUrgency(level);
      marker.setFill(left);
      // ...and the ring at the far end of the trip steps with it, so the crystal over the roof and
      // the disc the taxi is driving at are never a level apart.
      if (fare.stage === 'riding') paintDropoff(fare, level);
      // One seat: a rider on the kerb cannot be taken while someone is in the car, so their mark
      // steps back for as long as that holds — a 75% crystal with no glow and no disc
      // (game/faremarker.js). Reconciled every frame rather than latched at the pickup,
      // because the seat empties through four different exits (a drop-off, a crash, a VIP expiring,
      // the run ending) and only one of them is a place a latch could be released.
      //
      // The fare in the car is never stepped back — its own crystal is the one riding the roof.
      marker.setBackgrounded(occupied && fare.stage === 'waiting');
      if (fare.stage === 'waiting') {
        // No target: it holds the kerb corner it was shown on.
        marker.update(state.elapsed, null, fare.timeLeft);
      } else {
        marker.update(state.elapsed, taxiCar, fare.timeLeft);
      }

      if (fare.timeLeft <= 0) {
        // A robber's clock running out does not end the run either, and the reason is the VIP's
        // reason wearing a sharper edge. A VIP is **taken on**: it appears on the kerb, the player
        // chooses to jump the queue for it, and it can stay optional-but-hard only because missing
        // one is never worse than never having seen it. A robbery is not taken on at all — it walks
        // out of a building and gets into the car because the taxi drove past, on a trigger the
        // player never pressed. An imposed event that can end a run is the one thing a score-attack
        // cannot have, so a robber who runs out of clock does exactly what a missed VIP does: gets
        // out, swears about it (geometry/cursebubble.js), and goes. The event costs the bonus and
        // the seat it was occupying, and nothing else.
        //
        if (fare.robber) {
          const missed = state.fares.indexOf(fare);
          if (missed !== -1) state.fares.splice(missed, 1);
          beginBail(fare, taxiCar);
          emit('robber-missed', fare);
          continue;
        }
        // The one place a fare's clock running out does not end the run. A VIP is pure upside —
        // missing one costs the bonus, never the game — so the board carries on
        // without them and the rest of the frame runs as usual.
        //
        // They do not simply vanish, though. The fare comes off the board here, and the *rider*
        // is handed to `beginBail`: out of the cab, a mouthful
        // about it, and gone. Splicing by hand rather than through `clear` because `clear` hides
        // the figure, which is the one thing that has to stay on screen.
        // The bank rider left waiting on the steps is an offer turned down, not a rider failed: they
        // wait under the side-quest "!" with no pie to say how long (Tyler, 2026-10-21), so running
        // out costs no strike — they walk off like a missed VIP. Once aboard they are an ordinary
        // fare with the crystal on the roof, and an ordinary strike. `?questmark=classic` keeps the
        // pie, and the strike with it.
        // Santa left on the kerb costs nothing either: he is a present, not a rider let down.
        if (fare.vip || ((fare.quest || fare.santa) && fare.stage === 'waiting')) {
          const missed = state.fares.indexOf(fare);
          if (missed !== -1) state.fares.splice(missed, 1);
          beginBail(fare, taxiCar);
          emit('vip-missed', fare);
          continue;
        }
        // The race's kerb: a rider the taxi was never sent for is one the player passed over, with
        // two others beside them — they walk off, and it costs nothing but the fare. See
        // RACE_WAITING.
        // Not in survival (game/waves.js): there every rider let go is a strike, which is the
        // survival (Tyler, 2026-12-05: "walkoffs should be strikes" — steered, nobody is ever
        // `directed`, so a free walk-off left Joystick runs nothing to lose on the kerb).
        if (race() && !waves() && fare.stage === 'waiting' && !fare.directed) {
          const missed = state.fares.indexOf(fare);
          if (missed !== -1) state.fares.splice(missed, 1);
          beginBail(fare, taxiCar);
          emit('walked', fare);
          continue;
        }
        // An ordinary rider running out, on the kerb or aboard: a strike, and the board carries on
        // exactly as it does for a missed VIP — they storm off (out of the cab, if they were in it)
        // and the taxi is freed. The third one falls through to the ending below. See MAX_STRIKES.
        // `?god` (main.js): they storm off all the same, and it is never counted.
        if (race() && !god) waves()?.struck();
        if (god || state.strikes + 1 < MAX_STRIKES) {
          if (!god) state.strikes += 1;
          const missed = state.fares.indexOf(fare);
          if (missed !== -1) state.fares.splice(missed, 1);
          beginBail(fare, taxiCar);
          emit('missed', fare);
          continue;
        }
        state.strikes += 1;
        state.gameOver = true;
        if (rating) {
          // What a rideshare app does to a driver whose rating falls too far.
          state.failTitle = 'Fired!';
          state.failReason = `Your rating fell to ${ratingFor(state.strikes).toFixed(1)} stars.`;
        } else {
          state.failReason = 'Three riders gave up on you.';
        }
        // The point the camera pulls into for the closing beat: **wherever this rider gets out**,
        // because the closing beat is now them getting out (`beginBail` below).
        //
        // For a rider who gave up on the kerb that is the corner the clock was counting down to,
        // which is what this always was — the *pavement* corner rather than the junction centre,
        // because that is where the pin and its ring actually stand (see `place`); aiming at the
        // centre puts the subject of the shot a couple of units off frame centre at the zoom
        // main.js pulls to.
        //
        // For a rider aboard it is the taxi, and that is the change: it used to be the drop-off at
        // the far end of the trip — "here is the corner you didn't reach" — with the ring standing
        // in an empty shot. The corner is not the thing that happens any more. The rider throwing
        // the door open in the middle of the road is, and a shot pointed a block away from it shows
        // a frozen taxi with nobody in it. The ring is still left standing (see `keepDestination`),
        // so when the clock runs out within sight of it — the usual way it goes, a trip that was
        // nearly made — both are in frame.
        state.failSpot = fare.stage === 'riding'
          ? { x: taxiCar.x, z: taxiCar.z }
          : kerbFor(fare);
        // Everything else on the board goes, exactly as a wreck clears it — but *this* fare's rider
        // stays. It still leaves `state.fares` on the line below, so nothing keeps ticking a clock
        // that has already run out.
        for (const other of [...state.fares]) { if (other !== fare) clear(other); }
        const expired = state.fares.indexOf(fare);
        if (expired !== -1) state.fares.splice(expired, 1);
        // Any *other* rider mid-animation freezes with the rest of the world under the banner, the
        // same way `crash` retires them. Cleared before the bail below is pushed, or it would go
        // with them.
        for (const e of exits) {
          e.slot.passenger.group.visible = false;
          e.slot.passenger.standing?.rest?.();
        }
        exits.length = 0;
        // And the rider this clock belonged to walks out on you, on exactly the animation a missed
        // VIP gets — out of the cab (or off the kerb), the outburst overhead, gone. Same event from
        // the rider's side: their clock ran out and they are done with this cab. The only thing the
        // ending changes is that the camera is already coming in on it and the run does not carry
        // on afterwards, which is why the drop-off ring is left standing rather than hidden.
        //
        // `updateExits` keeps running past `gameOver` for this (see the top of `update`), and
        // TIMEOUT_BANNER_DELAY in main.js is sized so the whole BAIL_SECONDS of it lands before the
        // retry screen covers it.
        beginBail(fare, taxiCar, { keepDestination: true });
        emit('failed', fare);
        return events;
      }

      // Proximity resolves the arrival, but only for a taxi the player actually sent here. No
      // extra confirmation tap is needed on arrival — the tap that set the route is the intent.
      // Steered (game/steer.js), there is no sending: driving through the corner is the intent.
      // The seat still holds one — a waiting rider is skipped while somebody is aboard, and the
      // first pickup of a frame fills it before the loop reaches a second rider on the same corner.
      if (!fare.directed && !(steered && (fare.stage === 'riding' || !carrying()))) continue;
      // A robber still hot has nowhere to be dropped yet — see `reveal`.
      if (fare.hot) continue;
      // Nowhere to arrive at yet: a thrill seeker has not named it (game/specialriders.js).
      if (fare.veiled) continue;
      // The bank rider is collected from the steps rather than the corner — see BANK_REACH_ALONG.
      if (fare.stage === 'waiting' && fare.stand && bankStop?.tight) {
        if (!atBankSteps(taxiCar)) continue;
      } else if (distanceToTarget(fare, taxiCar) >= ARRIVE_RADIUS
        && !(fare.stage === 'waiting' && magnet?.reaches(taxiCar, kerbFor(fare)))
        && !(fare.stage === 'riding' && !fare.robber && !fare.checkpoints?.length && ejector?.on()
          && distanceToTarget(fare, taxiCar) < EJECT_REACH)) continue;

      if (fare.stage === 'waiting') {
        // The bank rider's coin, read now: the robbery takes their seat if it came up tails and the
        // robbery's gates are open (`swapReady`). They leave the board without a strike — it was not
        // the player who let them down — and main.js starts the robbery off the 'swapped' event.
        if (fare.robberRoll && bankStop?.swapReady(fare)) {
          clear(fare);
          lastBankAt = state.elapsed;
          state.bankRides = 0;
          emit('swapped', fare);
          continue;
        }
        if (fare.bank && risingOdds) state.bankRides += 1;
        beginRide(fare);
        emit('pickup', fare);
      } else if (fare.checkpoints?.length) {
        // A getaway checkpoint: the ring hops on to the next corner (or the drop-off) and the
        // fare carries on, clock and all. main.js refills the tank and re-dispatches the route.
        fare.checkpoints.shift();
        fare.target = fare.checkpoints[0] ?? fare.dropoff;
        place(fare.slot.destination, fare.target.i, fare.target.j);
        // The white waypoint ring while there are checkpoints left, the ordinary one for the drop-off.
        fare.slot.destination.ring.setWaypoint(fare.checkpoints.length > 0);
        fare.slot.destination.ring.appear();
        emit('checkpoint', fare);
      } else {
        // Priced at spawn by the trip's block distance, so longer hauls pay more. The player does
        // not see the length before choosing — what the kerb offers is a clock, and the payout is
        // the trip's own business — so "which fare should I grab?" is a timing decision.
        // The robbery's bonus, and the only payout in this game settled at the drop-off rather
        // than at spawn. It is folded into `fare.value` before anything reads it, so the pop that
        // flies off the taxi, the counter it rolls into and the run-end card's "Cash" all say the
        // same number — the alternative was a second, smaller flight arriving from nowhere for a
        // reason the screen never explains. See ROBBER_PAYOUT.
        if (fare.bonusMax) fare.value += Math.round(fare.bonusMax * urgencyOf(fare));
        // The run bonuses, last, so they multiply everything the drop-off pays — robbery bonus
        // included — and `fare.value` stays the one number the pop, the counter and the card read.
        // `fare.runs` rides the 'delivered' event out to the pop that labels them.
        const verdict = judgeRun(fare);
        fare.runs = verdict.runs;
        fare.basePay = fare.value;
        fare.value = Math.round(fare.value * verdict.mult);
        state.money += fare.value;
        state.delivered += 1;
        // The metro's cross-town fares lean toward neighbourhoods not on this list (METRO_TRIPS).
        if (fare.hoodFrom) hoodsBeen.add(fare.hoodFrom);
        if (fare.hoodTo) hoodsBeen.add(fare.hoodTo);
        // Pull the fare out of the puzzle immediately — the board is free to refill — while
        // handing the slot's passenger figure over to the exit animation. The next spawner
        // will skip this slot until the animation is done, so nothing lands on top of it.
        const at = state.fares.indexOf(fare);
        if (at !== -1) state.fares.splice(at, 1);
        // A `late` beat holds the refill this drop-off would otherwise trigger on the next frame.
        if (fare.beat?.kind === 'late') state.refillHold = state.elapsed + fare.beat.secs;
        // A robber stays on the kerb, and the handle on the figure rides the event out to whoever
        // is going to arrest them — see `beginExit` above and game/arrest.js.
        fare.figure = beginExit(fare.slot, fare.target, taxiCar, { hold: Boolean(fare.robber) });
        emit('delivered', fare);
        // Survival counts the drop-off toward the wave and lets the tuner read how it went — the
        // share of the clock left and the combo it paid at. A cleared wave is its own event, after
        // the drop-off's, so the pop lands before the banner.
        // A getaway is an off-duty event, not a rider of the shift's.
        const wave = race() ? waves() : null;
        if (wave && !(wave.timed && fare.robber)) {
          const next = wave.delivered({
            margin: fare.limit > 0 ? fare.timeLeft / fare.limit : 0,
            mult: verdict.mult,
            elapsed: state.elapsed,
            // A group's drop-off counts once per rider (game/specialriders.js).
            count: fare.party ?? 1,
          });
          if (next !== null) emit('wave', { wave: next });
        }
      }
    }

    // Arcade's timed shift (game/waves.js SHIFT_CLOCK), after the fares for the same reason as
    // Story's clock below: a drop-off on the buzzer's own frame counts.
    const timedWave = race() && !state.gameOver ? waves() : null;
    if (timedWave?.timed && !state.paused && timedWave.tick(dt, state.elapsed) === 'buzzer') {
      const aboard = carrying();
      const outcome = timedWave.buzzer({ elapsed: state.elapsed });
      // Whatever the outcome, the kerb empties: the shift ended on them, so nobody is struck. The
      // rider aboard goes too, unpaid and uncounted (Tyler, 2026-12-26: "you should lose any rider on
      // board when the shift ends"): the taxi comes out of the fade to black empty.
      for (const fare of [...state.fares]) { if (fare.stage === 'waiting') clear(fare); }
      // Just short of the quota with the drop-off in sight, their ring stays for the shot to be about.
      const gap = aboard && outcome === 'missed' && nearMissOn() ? distanceToTarget(aboard, taxiCar) - ARRIVE_RADIUS : Infinity;
      const feet = aboard && !aboard.veiled && !aboard.hot   // neither has a ring to be short of
        ? feetShort({ need: timedWave.quota(), got: timedWave.state.cleared, seats: aboard.party ?? 1, gap }) : null;
      // Off the board either way, with whatever still showed them: a figure caught climbing in, the
      // clock over the roof, which would hang in the air as the taxi rolls on from under it.
      if (aboard) clear(aboard);
      if (feet !== null) {
        state.nearMiss = { feet, target: aboard.target, reach: ARRIVE_RADIUS };
        aboard.slot.destination.group.visible = true;
      }
      if (outcome === 'cleared') emit('wave', { wave: timedWave.state.wave, lost: aboard });
      else {
        const need = timedWave.quota();
        const got = timedWave.state.cleared;
        state.gameOver = true;
        state.shiftMissed = { need, got };
        state.failTitle = 'Shift Missed!';
        state.failReason = `${got} of the ${need} ${need === 1 ? 'rider' : 'riders'} shift ${timedWave.state.wave} needed.${feet === null ? '' : ` The last was ${feet} ft away.`}`;
        emit('shift-over', null);
      }
    }

    // The shift clock, after the fares so a drop-off on the buzzer's own frame still pays.
    if (state.shiftLeft !== null && !state.closing && !state.paused) {
      state.shiftLeft = Math.max(0, state.shiftLeft - dt);
      if (state.shiftLeft === 0) closeShift(emit);
    }
    // The seat emptied after the buzzer, by a drop-off or by a rider giving up: that was the last
    // ride, and the shift is done.
    if (state.closing && !state.gameOver && !carrying()) {
      state.gameOver = true;
      if (state.target === null) {
        state.failTitle = 'Shift Over!';
        state.failReason = `You drove ${state.delivered} ${state.delivered === 1 ? 'rider' : 'riders'} this shift.`;
      } else {
        // A day: the buzzer is a pass or a fail on the target, and only a pass banks the cash.
        state.cleared = state.money + state.invested >= state.target;
        state.failTitle = state.cleared ? 'Day Cleared!' : 'Came Up Short!';
        state.failReason = state.cleared
          ? `$${state.money + state.invested} against a $${state.target} target.`
          : `$${state.money + state.invested} of the $${state.target} you needed.`;
      }
      emit('shift-over', null);
    }

    updateExits(dt);
    return events ?? NO_EVENTS;
  }

  /**
   * The buzzer. Everyone still on the kerb leaves without a strike — the shift ended on them, they
   * did not give up on the driver — and nobody new turns up. A rider **aboard** keeps their seat
   * and their own clock, and the shift ends when they are out.
   *
   * That last ride is the point of the rule. A shift that ended on the buzzer would make every
   * pickup in its last half-minute worthless, so a player who could read the clock would stop
   * playing before the game did. With the ride honoured, any rider collected before 0:00 pays,
   * and the final seconds are a scramble for one more pickup rather than a wait for the end.
   */
  function closeShift(emit) {
    state.closing = true;
    for (const fare of [...state.fares]) { if (fare.stage === 'waiting') clear(fare); }
    emit('shift-buzzer', carrying() ?? null);
  }

  /**
   * Called when the player has routed the taxi at a fare. Refused for a rider on the kerb while
   * someone is already aboard: there is one seat, and a route that could never resolve into a
   * pickup is worse than no route at all.
   *
   * There is one taxi, so at most one fare can be `directed` at a time. Tapping a second waiting
   * rider before the taxi reaches the first re-routes the car — `routeTo` already overwrites
   * `car.route` — but without this, the first rider's `directed` flag survived the switch, and
   * `update()`'s arrival check only reads `directed` and proximity. If the new route happened to
   * pass within `ARRIVE_RADIUS` of the abandoned rider's corner, that fare resolved a pickup too:
   * two riders aboard at once, sharing the taxi's one seat. Clearing every other fare's flag here
   * is what keeps "whichever one the taxi was last sent at" (see `focus`) true of `directed` as
   * well as of the route.
   *
   * `pop` is the tap acknowledgement below, and shot mode turns it off: a staged dispatch is not a
   * gesture, and a still that happened to freeze a rider mid-swell would show them a few percent
   * large for a reason nothing in the frame explains.
   */
  function markDirected(fare = focus(), { pop = true } = {}) {
    if (!fare || !state.fares.includes(fare)) return false;
    if (fare.stage === 'waiting' && carrying()) return false;
    for (const other of state.fares) {
      if (other === fare || !other.directed) continue;
      other.directed = false;
    }
    fare.directed = true;
    // Acknowledge the tap: the rider and the crystal over their head swell and settle back
    // together (game/selectpop.js). Here rather than at the two call sites in main.js — a tap on
    // the pin and a tap on the rider-finder chip are the same instruction, and both land here only
    // once the route has actually been planned, so the pop never fires for a selection that was
    // refused.
    //
    // Waiting fares only. The drop-off is a disc on the road with nobody standing on it and its
    // crystal is over the taxi by then; the taxi dispatches itself there on the pickup frame, so
    // there is usually no tap to acknowledge in the first place.
    if (pop && fare.stage === 'waiting') {
      // Flagged rather than stamped, and stamped in the update tick — the same deferral the marker
      // makes for the same reason (see faremarker.js). It is also what keeps the two halves in
      // phase: both take their zero from the *same* `state.elapsed`, so the figure and the crystal
      // are on one curve rather than one frame apart.
      //
      // On the fare rather than on the slot: the figure is what pops, but the slot outlives this
      // rider and a pop is about this one selection.
      fare.popPending = true;
      fare.slot.marker.pop();
    }
    // Nothing else on the marker reflects this. The diamond's outline used to ink over heavier
    // for whichever waiting rider the car was on its way to, and it was pushed from here as well as
    // reconciled per frame so it landed on the same frame as the route band. The band is now the
    // whole of that answer — see geometry/diamond.js, RIM_OFFSET.
    return true;
  }

  /**
   * Answer a tap on a kerbside rider that the one-seat rule refuses.
   *
   * `markDirected` has always returned false for this and `main.js` has always returned before the
   * route was planned — correctly, the tap must not move the taxi — but it did so in **silence**,
   * and a tap that does nothing at all is indistinguishable from a tap that missed. Playtesters kept
   * trying to pick up a second rider, which is as easily a report that the game never said no as it
   * is a report that the rider looked available; this is the half that says no.
   *
   * Two marks, and they are one sentence. The tapped rider's crystal shakes — "not this one" — and
   * the drop-off's disc swells — "that one first". Pointing at the drop-off is the part that
   * teaches: it names the thing standing between the player and the rider they just asked for,
   * which the refusal on its own leaves them to work out.
   *
   * No haptic. `src/util/haptics.js` is explicit that its player-side events all fire on the input
   * being *accepted*, "because a confirming buzz on a refusal says the opposite of what the screen
   * is saying" — and the buzz that would be right here is a warning transient the native bridge
   * does not have. Adding one is a change to `HapticsBridge.swift`, not to this call site.
   *
   * @returns whether there was anything to refuse — false if the fare is gone or the seat is free,
   *          in which case the caller should be routing rather than calling this.
   */
  function refuse(fare) {
    if (!fare || !state.fares.includes(fare) || fare.stage !== 'waiting') return false;
    const riding = carrying();
    if (!riding) return false;
    fare.slot.marker.refuse();
    riding.slot.destination.ring.pulse();
    return true;
  }

  /**
   * Objects the picker may hit — every live fare's one visible marker. A waiting fare's crystal and
   * disc go in too: they are scene-level (game/faremarker.js), so the rider's group does not carry
   * them — see `waitingTargets`.
   */
  function pickables() {
    const hush = concealed();
    return state.fares.flatMap((f) => (f.stage === 'waiting'
      ? (hush ? [] : waitingTargets(f.slot))
      : [f.slot.destination.group]));
  }

  /**
   * End the run outside the ordinary fare loop — the collision and police-bust paths both use
   * this. Clears every live fare so the pins/rings vanish under the run-end banner rather than
   * being frozen on-screen next to the frozen taxi. `title` overrides the banner heading (defaults
   * to "Wrecked!") so a bust can read "Busted!" while a collision reads plainly. Idempotent: a
   * second call after game-over is already set is a no-op.
   */
  function crash(reason = "That's coming out of your paycheck.", title = 'Wrecked!') {
    if (state.gameOver) return;
    state.gameOver = true;
    state.failTitle = title;
    state.failReason = reason;
    for (const other of [...state.fares]) clear(other);
    // An exit animation in progress freezes with the rest of the world under the run-end banner.
    for (const e of exits) {
      e.slot.passenger.group.visible = false;
      e.slot.passenger.standing?.rest?.();
      e.slot.party?.hide();
    }
    exits.length = 0;
    pendingEvents.length = 0;
  }

  /**
   * Start the run over on the same page (main.js `rerun`): every slot emptied — the board, any rider
   * still bailing or climbing out, the curse over a VIP — and the state back to what the system was
   * built with. The shift is re-planned by the caller through `setShift` afterwards.
   */
  function reset() {
    for (const slot of slots) {
      slot.passenger.group.visible = false;
      slot.destination.group.visible = false;
      slot.passenger.postGroup.scale.setScalar(1);
      slot.passenger.standing?.highlight?.(0);
      slot.passenger.standing?.rest?.();
      slot.marker.hide();
      slot.curse.hide();
    }
    exits.length = 0;
    pendingEvents.length = 0;
    for (const key of Object.keys(state)) if (!(key in freshState)) delete state[key];
    Object.assign(state, structuredClone(freshState));
    dropoffHint = null;
    lastVipAt = -Infinity;
    lastBankAt = -Infinity;
    santaSeen = false;
    hoodsBeen.clear();
    hoodsOffered.clear();
    specials.reset();
    for (const slot of slots) slot.party?.hide();
    waves()?.reset();
  }

  /** Which fare owns a picked object, walking up from the hit the way the picker does. */
  function fareFor(object) {
    for (let node = object; node; node = node.parent) {
      const slot = node.userData?.fareSlot;
      if (slot !== undefined) return state.fares.find((f) => f.slot.index === slot) ?? null;
    }
    return null;
  }

  return {
    state,
    update,
    reset,
    /** Freeze/unfreeze every fare's countdown. See `paused` on the state above. */
    setPaused: (paused) => { state.paused = paused; },
    /**
     * Re-plan the shift before the run starts: the title's Story and Arcade (main.js `chooseMode`)
     * are picked after the fare loop is built. Seconds or null for the endless run, as `shift`.
     */
    setShift: (seconds, target = null) => {
      state.shiftLeft = seconds ?? null;
      state.target = seconds === null ? null : target;
    },
    /**
     * Add to the run's cash without a fare behind it — the package courier's payout
     * (game/parcels.js).
     *
     * `state.money` is the run's total, not the fare loop's: the counter rolls to it and the run-end
     * card prints it as "Cash", so courier income belongs in it. This exists so that addition is a
     * call rather than main.js reaching into another module's state to do it by hand.
     */
    credit: (amount) => { state.money += amount; },
    /**
     * Take money back out of the run's total — the burger run's counter charge (game/burgerrun.js),
     * and so far the only thing in the game that costs cash rather than time.
     *
     * **Clamped at the till, and it returns what was actually taken.** A run's cash is its score:
     * the counter prints it, the run-end card prints it as "Cash" and the score table sorts on it,
     * and none of the three has any idea what a negative total would mean. So a player who taps the
     * joint on $4 pays $4 and still gets their boost — the secret is not the place to introduce debt.
     * The caller needs the number back because the pop that flies to the counter has to say the
     * amount that left it, not the amount on the price list.
     */
    charge: (amount) => {
      const taken = Math.min(amount, state.money);
      state.money -= taken;
      return taken;
    },
    /** `charge`, for the garage: what it takes still counts toward the target and the score. */
    invest: (amount) => {
      const taken = Math.min(amount, state.money);
      state.money -= taken;
      state.invested += taken;
      return taken;
    },
    crash,
    /** A combo move landed — a thrill seeker aboard may name their drop-off. See `moveLanded`. */
    moveLanded,
    /** Tip the rider aboard a share of their fare — see `tipAboard`. */
    tipAboard,
    /** The special riders' spawn policy (game/specialriders.js), for the tools and `__taxi`. */
    specials,
    /**
     * The ⚙️ panel's ⚡ on `angry`: a rider stands on the kerb and storms off swearing, purple
     * bubble and all, exactly as a lost rider does (`beginBail`) — with no fare behind it, so
     * nothing is struck, charged or broken. Always the same corner for a given city, so the sound
     * can be tuned against one spot: the nearest usable one to the middle of the map, by the same
     * rules a spawn obeys (not in the river, not mid-parkway, not behind a building). Answers the
     * kerb's world position, or null when every slot is busy.
     */
    demoBail() {
      const slot = slots.find((s) => !state.fares.some((f) => f.slot === s)
        && !exits.some((e) => e.slot === s));
      if (!slot) return null;
      let spot = null;
      let best = Infinity;
      for (let i = 0; i <= GRID_I; i++) {
        for (let j = 0; j <= GRID_J; j++) {
          if (onWaterBlock({ i, j }) || isParkwayMid(i, j) || isCornerBent(i, j) || !cornerSeen(i, j)) continue;
          const d = Math.hypot(i - GRID_I / 2, j - GRID_J / 2);
          if (d < best - 1e-9) { best = d; spot = { i, j }; }
        }
      }
      if (!spot) return null;
      place(slot.passenger, spot.i, spot.j);
      slot.passenger.standing?.rest?.();
      slot.passenger.standing?.setRobber?.(false);
      slot.passenger.standing?.setLuggage?.(null);
      slot.destination.group.visible = false;
      beginBail({ slot, stage: 'waiting', pickup: spot, stand: null }, null);
      return kerbFor({ stand: null, target: spot });
    },
    /**
     * Put every marker's arrival animation straight into its landed state.
     *
     * **Shot mode only**, and it exists because of a real regression: a disc now grows out of its own
     * centre, which is a function of sim time — and a shot ticks this loop exactly once, so the grow
     * never advanced past its first frame and every rider's kerb disc was missing from every
     * screenshot. Nothing here touches a clock, so a staged frame is unaffected in every other way.
     */
    settleMarkers: () => {
      for (const slot of slots) {
        slot.marker.settleRing();
        slot.destination.ring?.settle();
      }
    },
    pickables,
    fareFor,
    /** The robo-taxis' side of the board — see `stealable`, `steal` and `robotDropoff`. */
    stealable,
    steal,
    /** Arcade's rider race is on — see RACE_WAITING. */
    racing: () => race(),
    /** An ordinary rider wears a head and not the pie, so whoever is in a robo-taxi does too. */
    headsWorn,
    robotDropoff,
    robotLose,
    robotSpill,
    markDirected,
    refuse,
    /** A robber gets into the taxi outside the bank — see `spawnRobber` and game/robbery.js. */
    spawnRobber,
    reveal,
    rescind,
    /**
     * Turn the bank rider on: `{ junction, x, z, away, swapReady }` — the junction they are picked
     * up at, the doorstep they stand on, the unit direction they walk off in if their clock runs
     * out, and `(fare) => boolean`, asked on arrival whether the robbery may take their seat. See
     * BANK_CHANCE.
     */
    setBankStop: (stop) => { bankStop = stop; },
    robberOdds,
    /** The bank job's robber is in — see `boardScripted`. */
    boardScripted,
    /** Is one in the car right now? The trigger's own cooldown reads it, and so does the HUD. */
    robbing: () => state.fares.some((f) => f.robber),
    /**
     * The fare the taxi has actually been sent at, if any — the one the route band belongs to.
     * At most one is ever flagged: `markDirected` clears every other fare's, because there is one
     * taxi and it can only be driving at one of them.
     */
    directed: () => state.fares.find((f) => f.directed) ?? null,
    /**
     * The job in hand: the rider the taxi has been sent at, or the one it is carrying. A pickup
     * clears `directed` for the frame before main.js dispatches the drop-off, so `directed` alone
     * would lose the job for that frame — this is what a combo needs to count (main.js `landCombo`).
     */
    job: () => state.fares.find((f) => f.directed) ?? carrying(),
    colorOf,
    repaintDropoffs,
    carrying,
    /** Who a fare is: the look of its rider, then of any friends (geometry/people.js). Empty under `?people=classic`. */
    looksOf: (fare) => [fare.slot.passenger.standing?.lookNow?.(), ...(fare.party > 1 && fare.slot.party ? fare.slot.party.looks() : [])].filter(Boolean),
    waiting,
    waitingAll,
    /** Where a rider is standing: `{ x, z }` on the kerb. */
    kerbFor,
    /** A getaway is running and the rest of the board is off the map — see `concealed`. */
    concealed,
    /** Hold the board the way a getaway does, while `fn()` says so — the street race's. */
    setHold: (fn) => { held = fn ?? (() => false); },
    /** Nobody is the taxi's errand any more — the street race taking it, on the tap. */
    undirect: () => { for (const f of state.fares) f.directed = false; },
    /** Steering mode: any rider the taxi drives past is collected, and any drop-off delivered. */
    setSteered: (on) => { steered = Boolean(on); },
    occupiedSpots,
    focus,
    slots,
    intersectionCentre,
    /** Aim the next drop-off at one of `spots`, if either is free. See `dropoffHint`. */
    aimNextDropoff: (spots) => { dropoffHint = spots?.length ? spots : null; },
  };
}
