/**
 * Free driving: the taxi as a body with a heading and a speed, steered straight off the stick, with
 * no lane, no queued turn and no hold line (Tyler, 2026-11-24: "what's the maximalist version that
 * just uses real physics down the taxi and no on rails stuff? Like fully responsive to the
 * joystick?"). The default under the stick; `?steer=rails` puts back the Pac-Man queue.
 *
 * **The taxi leaves the traffic model.** `taxi.free` takes it out of every simulation loop on a
 * staged car's terms (sim/traffic.js) and this module owns `x`, `z`, `yaw` and `v`. What it keeps:
 * the render pass (suspension, wheels, the bridge's pitch), the collision detector (which reads
 * exactly those four), the fare loop (which arrives by position), and — while it is plainly in a
 * lane — a place in that lane's queue, so the car behind follows it (`freeInLane` in sim/traffic.js).
 * What it gives up is the rest of the lane arithmetic: signals do not bind it, nobody yields to it,
 * and the rails' lane moves — the overtake, the U-turn, the drift — have nothing to stand on (it has its
 * own drift, U-turn and Big Air off the arches, below).
 *
 * **The stick is a heading.** Its screen direction is turned back into a ground direction through
 * the live camera, so the taxi goes where the thumb points *on screen*. Hands off, it holds its
 * heading and keeps rolling at cruise; Loco is the fast pedal and the brake is the brake.
 *
 * **It has weight.** The first cut swung the nose as fast as the stick asked and let the direction
 * of travel ease after it, and that read as "ice skating... missing all its weight and momentum"
 * (Tyler): a lag proportional to the error is a car that is *always* sliding a little. Now the body
 * carries a velocity. The tyres hold it sideways up to `LAT_GRIP` and no further, so it tracks its
 * nose until it is asked for more than they have, and only then slides; the swing itself has
 * inertia (`YAW_LAG`) and is capped by what the grip can turn at that speed, so at Loco the car
 * runs wide where at cruise it turns in; and a hard turn above cruise scrubs speed off.
 *
 * **Streets are diagonals, so the heading gets a magnet.** Every street lies ~29° off the
 * horizontal on screen, and a thumb cannot hold that to a degree: without help the taxi ground
 * along a kerb down every straight. A push within `ASSIST` of a street's direction is that street's
 * direction, and a hands-off heading that close settles onto it. Anything wider is the player's own
 * angle. `?freeassist=off` drives it raw.
 *
 * **Buildings, water and the coast stop it; kerbs do not, and nothing it slides along slows it.**
 * It drives anywhere on the island a building is not standing — pavements, plazas, parks — up the
 * kerb (`kerbLift`). The body is a circle of `bodyR` and the world is one signed distance field
 * (`createCollider`): the road corridors, unioned with the open ground (inside the ring road, off
 * the river), less one box per cluster of buildings, every seam blended round with a smooth min/max.
 * A contact pushes the body out along the field's normal and takes away only the velocity going
 * *into* the wall: what runs along it is kept whole, and the nose swings to follow it. Tyler on the
 * first wall model (a point test against the half-unit building raster, with an axis fallback and
 * a scrape that kept half the speed per second): "the car just comes to a grinding halt... it should
 * just feel like ice." The raster gave every wall a staircase edge to catch on, and every catch
 * cost speed — hence boxes, the smooth field, and no friction.
 *
 * **It still tells the city where it is.** Each frame the nearest lane running the taxi's way is
 * written to `taxi.lane`/`s`/`d`/`i`/`j`, which is what the router, the cops and the scripted trips
 * (the garage, the drive-through, the race) plan from — and what the traffic model picks the car up
 * on when one of those takes the wheel back (`taxi.free = false`).
 */
import { cityNetwork } from '../city/roadnet.js';
import { CAR_LEN, CAR_W, TRUCK_LEN, TRUCK_W, SPEED, DRIFT_CHAIN, HOP_LEN, HOP_MIN_V, DRIFT_LAUNCH_GRACE, MEGA_AIR_PAST, bridgeAir, climbStep, clearsGap, launchHop, launchRamp, airborneHeight } from '../sim/traffic.js';
import { deckHeightAt, bridgeLines, bridgeSpan, waterEdges, DECK_OVERHANG, RAIL_W } from '../city/river.js';
import { GRID_I, GRID_J, LANE, lineX, lineZ, riverBanks, riverRoadKerbs, SLAB_MARGIN, BIG_CITY, SANDBAR } from '../city/grid.js';
import { onCutCorner, shoreAt } from '../city/sandbar.js';
import { inBay } from '../city/layby.js';
import { FOG_LINE_AT, fogLineDrawn } from './edgefog.js';
import { readFogMap } from './fogline.js';
import { EDGE_FADE, SLAB_RADIUS } from '../city/ground.js';

// Top speed with Loco held, in u/s, when main.js does not pass the game's own (`boostCruise`). The
// first cut ran 15 on the theory that a thumb aims worse than a lane; Tyler: "too slow".
export const FREE_LOCO_SPEED = 18.7;
const ACCEL = 9;
const BRAKE = 24;
// Coming down from Loco to cruise, in u/s². It was 7, which with the boost's one-second tail on top
// (`locoHeld` below) kept the taxi at Loco for ~2.5s after the thumb came up — Tyler: "when you're
// holding it, it's on. When you're letting go, it's off." 30 is Loco to cruise in ~0.35s.
const COAST = 30;
// The gas pedal (`gasPedal`): with neither pedal down the car rolls to a stop at this, in u/s² —
// 18.7 to nothing in ~6s, a car off the throttle rather than one with the brake on.
const ROLL = 3;
// ...and pulling away on the gas, in u/s²: 0 to Loco's top in ~1.6s.
const GAS_ACCEL = 12;
// ...and off the gas with the stick pushed, the car creeps toward where the stick points at up to
// this, in u/s, scaled by how far the stick is pushed (Tyler, 2026-12-18: "have the taxi move a
// little so players get some feedback but gas is still required to really go"). It was 3.5, a fifth
// of the gas top; Tyler, 2026-12-22: "increase the joy stick press speed a bit. Like a slow cruise.
// Gas is still the real go". 7 is under half the gas top of 16: under `TURN_TIGHT` the nose swings
// at 7 / 2.6 = 2.7 rad/s, so the stick alone tours the block, while anything that counts as driving
// is the gas's. It reaches it at `gasAccel` and comes down to it at `roll`, so a car let off the gas with
// the stick still held settles to a creep instead of stopping; let go of the stick and it rolls to
// a stop as before. `?creep=classic` is 0, the stick alone doing nothing to a parked car.
const CREEP = 7;
// Reverse: hold the brake once the car has stopped, and after `REVERSE_DELAY` seconds it backs up,
// to `REVERSE_SPEED` u/s at `REVERSE_ACCEL` (Tyler, 2026-11-25: nosed into a building, "I can't back
// up in any way"). Half cruise, so it is for getting out of a corner and not a way to drive. The
// delay is what keeps a brake held to *stop* from rolling backwards the instant the car does.
const REVERSE_DELAY = 0.3;
const REVERSE_SPEED = 4;
const REVERSE_ACCEL = 6;
// ...and only with the stick pulled back as well (`reverseStick`; Tyler, 2026-12-03: "let's not make
// break alone do the reverse. I think we need to also be pulling backwards on the joystick"). The
// brake alone stops the car and holds it there. "Back" is the stick pointing more than this far off
// the nose — behind the car, in the ¾ views where the stick is a heading — or pulled down in Turn
// steering. Backing up, the stick aims the tail, so the same test keeps it backing: let the stick go,
// or swing it round in front of the nose, and the car rolls to a stop. `?reverse=classic` is the
// brake alone (main.js).
const REVERSE_BACK = Math.PI / 2;
// The drift (Tyler, 2026-11-25: "some drifting?"): steering at speed, a tap of the brake — the
// game's own drift gesture, a thumb sliding off the gas onto the brake and back (game/pedals, "The
// pedal slide") — breaks the rear loose. While it lasts the tyres take a sideways slide back at
// `DRIFT_GRIP` instead of `LAT_GRIP`, so turning the nose leaves the car travelling the old way and
// it goes round the corner sideways; the nose may swing `DRIFT_TURN` times as fast; and it costs
// `DRIFT_SCRUB` of speed a second. It ends when the stick stops asking for a turn for
// `DRIFT_UNWIND` seconds, when the car slows under `DRIFT_END_V`, on a wall, or on the next brake.
const DRIFT_TAP = 0.4;          // longest press that counts as a tap, seconds
const DRIFT_MIN_V = 10;         // slowest it starts at, u/s
const DRIFT_END_V = 6;
const DRIFT_GRIP = 9;           // u/s², against LAT_GRIP 46
const DRIFT_TURN = 1.4;
const DRIFT_SCRUB = 2;          // u/s²
const DRIFT_UNWIND = 0.35;
// The exit kick (Tyler, 2026-11-29: "how do we implement drift? Because that's the way that you get
// your loco back"). The game's drift pays at the end of a junction turn; a free car has no junction,
// so it pays at the end of the *slide*: a drift that unwinds on its own (the stick straightened,
// not a wall, a brake or a crawl) with the gas still down, having swung the nose at least
// `DRIFT_KICK_DEG`, kicks out at `DRIFT_KICK` times the Loco top for `DRIFT_CHAIN.carry`
// seconds and refunds `DRIFT_CHAIN.fuel` of the tank — the same carries, chain window and refunds as
// the game's, through the same `taxi.drifts` counter, so main.js's bark, gauge sparks, combo and
// flame all come for free. 45° is a street corner's worth of swing with a little to spare: a lane
// change slides some under the near-instant nose and must not pay.
const DRIFT_KICK_DEG = 45;
// The handbrake drift (`driftHold`, the default; Tyler, 2026-11-29, of the tap: "It feels finicky /
// hard to land. How do we simplify?", then "gas into a turn, at least 30 degree, tap hand brake,
// hit gas again"). The tap version failed in six places: a press over 0.4s, a release a frame
// before the stick turned, a pill not back down at the end, a stick not held straight for
// `DRIFT_UNWIND`, a swing counted only after the tap, and the slide scrubbing the nose's speed until
// it ended under `DRIFT_END_V` mid-corner. Now: the brake going down — tapped or held, any length —
// while the stick asks for a turn at speed is a handbrake; the car slides and *keeps its speed*
// while it lasts. Back on the gas, and once the nose has come round `DRIFT_HOLD_KICK_DEG` — counted
// from the start of the corner, not from the brake (`cornerSwept`) — it kicks. A brake held going
// straight is still a brake; turning while holding it starts the slide. Off the brake and off the
// gas, the slide runs on until the stick straightens for `DRIFT_UNWIND`, unpaid.
const DRIFT_HOLD_KICK_DEG = 30;
// ...but only a *held* brake (Tyler, 2026-12-21: "a short brake tap and then gas to not be a boost
// (make it easy to corner and control speed). A long brake hold (a drift) and then gas gets you a
// drift boost"). Any press used to hold the car's speed and pay a kick, so a dab to scrub speed into
// a corner kept the speed and boosted out of it. Now the pedal brakes at its full rate for its first
// `DRIFT_HOLD_MIN` seconds, and a press let go inside that is a *tap*: the slide it started ends on
// the spot, unpaid, and the car corners on its tyres. Held past it, the handbrake takes over and
// holds the speed it has left, and the gas pays as before. The slide still breaks away on the press
// rather than at the end of the window — tried first, and the near-instant nose had finished a 70°
// corner inside 0.2s, so the stick had stopped asking for a turn by the time a hold qualified and
// no drift started at all (2.2 units slid against 4.0 on plain grip). The U-turn's tap-tap is kept:
// a second press within `UTURN_WINDOW` of a tap starts the drift and the half turn at once.
/**
 * The chrome wheels' power slide (shop part `tyres`; Tyler, 2026-12-24: "maybe these tires let you do
 * mario kart esque power slides", then "love this so much" of the shape it took). Every taxi can slide, but
 * only these wheels make the slide pay a kick (`gear().kick`; Tyler, 2026-12-28). On them, a handbrake held on past `DRIFT_HOLD_MIN` keeps charging it, in
 * three steps shown by the sparks off the rear wheels (game/slidesparks.js), and the gas pays the step
 * it had reached. `at` is seconds of charge, and a slide
 * only lasts as long as there is sideways speed to spend. So a corner at the gas pedal's speed is worth
 * the first step, one at Loco the second, and the third takes swinging it back the other way. `carry`
 * multiplies how long the kick holds, and that is all a step buys (see `DRIFT_KICK`).
 *
 * Only a car that is really going sideways charges (`DRIFT_CHARGE_SLIP`, or its nose still swinging). A
 * brake held down a straight holds its speed too, and would otherwise be a free full charge. On ice
 * (`driftIce`) that is a car whose course is still coming round to the stick (`ICE_CORNERING`).
 */
export const DRIFT_CHARGE = Object.freeze({
  at: [0.25, 0.5, 0.8], carry: [1, 1.6, 2.3, 3],
});
/**
 * The kick's speed, as a multiple of the Loco top, whatever the step or the chain (Tyler, 2027-01-02:
 * "tune down the boost. It's too much and hard to steer", "make each level just increase how long the
 * effect lasts, not ramp up the velocity"). It used to climb with both, 1.4 to 2.05: 34 to 50 u/s on a
 * stock taxi. The turning circle grows with the square of the speed, so the top of that turned in over four
 * times the road Loco does; this is 1.44 times. A chain's tiers still hold it longer (`DRIFT_CHAIN.carry`).
 */
export const DRIFT_KICK = 1.2;
/**
 * The longest one drift may be held, in seconds (Tyler, same day: "have a max drift hold. Right now you can
 * drift forever lol"). Then the tires bite by themselves and pay what the slide had earned, with the thumb
 * still on the brake. That press is spent: it does not brake the kick it just set off, and it cannot start
 * another slide. Once the kick is over it is a brake again. 1.5 was the first cut; "we should force it after
 * something like 3.5s" (Tyler). A half turn (`UTURN_TIME`) starts the clock over.
 *
 * Short of that, letting go of the brake is what fires it, gas or no gas ("the boost needs to activate when
 * you let go"). It used to wait for the gas.
 */
const DRIFT_HOLD_MAX = 3.5;
const DRIFT_CHARGE_SLIP = 2;    // u/s sideways
// The wheels carve while they are held, too: sideways grip in u/s², against `driftHoldGrip`'s 18. A stock
// slide off a 24 u/s corner needs 16 units of road to come round, and filmed on a real street it was into
// the far wall half a second in, with the charge barely blue. At this it needs 9, which is the street.
const DRIFT_CHARGE_GRIP = 32;
// 0.12 rather than the 0.2 it opened at (Tyler, 2026-12-26: "activating a drift boost is a little harder
// now", then "its just much harder to hit a max air off a bridge"). Driven round corners onto both arches,
// a 0.15s press flew Big Air 81 to 97% of the time before there was a window, and never under a 0.2 one. A pad
// button's quick tap is ~0.1s, and still only brakes.
const DRIFT_HOLD_MIN = 0.12;
// The slide itself (`driftIce`, the default; Tyler, 2026-12-25: "the drift isn't a drift (the car comes
// to a stop vs like mario kart where you're sort of on ice)"). Measured on street corners before it: a
// brake held through a turn at the gas's 16 u/s was down to 9 in its first 0.2s (the tap window above
// is a full brake) and gripping again by 0.3s; a brake that went down 0.25s ahead of the stick never
// drifted at all and stopped the car dead. Now, three things:
// - **It keeps its speed.** The tap window no longer brakes a car that is sliding: what a tap owes is
//   taken after it is let go (`tapDebt`), once it is known to have been one. And a brake that landed up
//   to `DRIFT_LEAD` before the stick is the same move with the thumbs in the other order, so the speed
//   it had cost comes back, at `DRIFT_GIVE_BACK`.
// - **It is steered by its direction of travel**, not by its nose. The car's *course* comes round to
//   the stick at `iceTurn` rad/s, whatever its speed, and the nose hangs up to `iceAngle` inside it.
//   Grip in u/s² could not do that job: the 18 that slid at 16 u/s was a 14-unit radius, wider than the
//   street, and the nose snapped to the stick while the car ran on into the far wall.
// - **It lasts as long as the brake is held.** Once the course has reached the stick the tail stays out
//   by `ICE_REST`, so the corner runs on into a slide down the street, and pushing the other way
//   swings it across. A wall met at a glance (`ICE_GRAZE`) is slid along rather than ending it.
const DRIFT_LEAD = 0.45;
const DRIFT_GIVE_BACK = 45;                 // u/s²
const ICE_TURN = 2.5;                       // rad/s: a 90° corner in ~0.7s, 6.4 units round at 16 u/s
const ICE_ANGLE = 48;                       // degrees
const ICE_REST = (16 * Math.PI) / 180;
const ICE_EASE = 0.3;                       // radians from the stick's heading the course eases in over
const ICE_NOSE = 11;                        // how fast the tail swings out, per second
const ICE_SCRUB = 1;                        // u/s²
const ICE_GRAZE = 0.8;                      // share of the speed that ran along the wall: within 37° of it
// The course this far from the stick is still cornering, which is what charges the chrome wheels. The
// slide down the straight after it does not, or the third step would be free on every street.
const ICE_CORNERING = 0.1;
// ...and this far before the tail swings across to the other side: a thumb's wobble is not a new corner.
const ICE_SWAP = 0.2;
// What counts as one corner for `cornerSwept`: the nose turning the same way, without a pause of
// more than `CORNER_QUIET` seconds under `CORNER_SPIN` rad/s.
const CORNER_SPIN = 0.3;
// The U-turn (Tyler, 2026-11-29: "gas, sharp turn, tap brake, tap brake again, gas"): a second brake
// press inside a handbrake drift, within `UTURN_WINDOW` seconds of letting go of the first, swings
// the nose on round the way the corner was going until it faces back the way the car came *into*
// the corner (`cornerSwept` is how much of the half turn is already done), at the rate of a half
// turn per `UTURN_TIME`, the velocity following it — a hairpin at speed, `v · UTURN_TIME / π` in
// radius (3.8 units at 20 u/s, about one lane over, which is where a U-turn wants to land). A half
// turn measured from the second tap instead left the car facing 92° off due back after a 70°
// corner: the stick points where to go, so the corner had already spent most of a quarter. It comes out still drifting with the half turn counted,
// so back on the gas it kicks as any drift does. The lane game's handbrake turn is ~0.7s.
const UTURN_WINDOW = 0.5;
const UTURN_TIME = 0.6;
// Steering through it (Tyler, 2026-11-30: "I want some steering in it!"): the stick pushed on round
// the way the spin is going tightens it, up to `UTURN_STEER` times as fast, and pushed back against
// it widens it to as little as 1 / that — the hairpin's radius is v / rate, so at 20 u/s that is
// 2.5 to 5.7 units, landing anywhere from the near lane to the kerb beyond the far one. It still
// ends facing back the way the car came in; the stick decides where.
const UTURN_STEER = 1.5;
// The turn detent (`turnDetent`; Tyler, 2026-12-01: quick lefts and rights "oversteer and sort of do
// a partial U-turn... there isn't any friction to the turn"). With the near-instant nose, a turn
// stops wherever the stick is pointing, and a thumb that swings past the street swings the car past
// it too. So once a corner has swung `DETENT_FROM` — a real turn, never a lane change or a
// correction on a straight — a nose within `DETENT` of a street's direction is held on it, unless the
// stick asks for more than `DETENT_BREAK` past that street, which goes straight through (a U-turn,
// a diagonal off a corner). It acts on the turn's result only: the stick is read as it always was.
const DETENT_FROM = (45 * Math.PI) / 180;
const DETENT = (25 * Math.PI) / 180;
const DETENT_BREAK = (40 * Math.PI) / 180;
// The stick moving this far from where it was when the detent caught lets go of it.
const DETENT_MOVE = (12 * Math.PI) / 180;
// Off the arch (`bigAir`; Tyler, 2026-12-01: "make ... big air work"). The rails' launch, on free
// driving's terms: a taxi on the gas crossing an arched bridge within `ARCH_ALIGN` of straight
// along it leaves the deck `HOP_LEN / 2` short of the crest (so the hop's apex lands over the top,
// see sim/traffic.js), and with a drift kick in hand — or spent within `DRIFT_LAUNCH_GRACE` of travel
// — that hop is Big Air. The heading is squared onto the bridge as it leaves: the flight is a
// straight line along the road it took off from, and only a straight line along it is sure to come
// down in the street past the far bank rather than in the river or on a roof. 20° is about the
// widest a thumb is off a street once the magnet has let it go; wider is a car crossing the deck
// at an angle, which the arch does not launch.
const ARCH_ALIGN = (20 * Math.PI) / 180;
// A drift still sliding when it reaches the launch counts as the kick (Tyler, 2026-12-05: "drift
// combo isn't trigger big air when doing it over a bridge"). The arches start at the bank's
// junction, so the corner onto a bridge leaves 9 units to the launch: at 20 u/s under half a
// second to finish the slide, lift the thumb off the brake and get it back onto the gas, which is
// one thumb on two buttons. Measured on the north bank's arch, a handbrake held 0.7s or more
// through the corner reached the crest still drifting, or with the thumb still on the brake, and
// hopped flat or not at all. Now a slide that has swung far enough to pay (`DRIFT_HOLD_KICK_DEG`)
// pays at the launch and flies, and since a slide comes onto the deck with its nose still swung
// round, it is allowed `ARCH_ALIGN_SLIDE` rather than `ARCH_ALIGN` before it is squared up — and so
// is a car carrying a kick, which comes out of the corner the same way.
// Then the second half (Tyler, after the first: "Even when drifting over a bridge I get the boost
// flames just no air"): a slide swung wide out of the corner meets the bridge's end post or railing,
// which a street corner does not have (there the car runs up onto the pavement), and a wall ends a
// drift unpaid. Turned in 6 units short of the junction, 7 of 24 sampled corners onto the two arches
// lost their slide that way and hopped flat. A drift a wall ended within `DRIFT_LAUNCH_GRACE` of the
// launch now counts as one still sliding (`wallSlideAt`).
// And a kick flies on whichever pedal paid it (Tyler, 2026-12-26: "much harder to hit a max air off a
// bridge"). The arch asked for Loco, from when it was the only pedal there was, so a drift let go onto
// the plain gas lit the flame, crossed the crest at 33 u/s and stayed on the deck: corners let go in
// time to kick before the launch flew 0 of 256 on the gas against 256 of 256 on Loco. The flat hop is
// still Loco's.
// And the rocket engine needs no kick at all (`gear().archAir`; Tyler, 2026-12-29: "no drift needed; the rocket
// engine is so powerful"): Loco over the arch with one on is Big Air, thrown to the rocket's own top speed as a
// kick throws it to the kick's, so a taxi that turned onto the bridge from a stop flies the same jump.
const ARCH_ALIGN_SLIDE = (35 * Math.PI) / 180;
// The drawbridge (`bridgeGate`; Tyler, 2026-12-01: "do the draw bridge"). Free driving is off the
// lanes and deaf to the closures, so the arms are a wall: from when they start down until they are
// half way back up, the road from arm to arm is solid (`arms`/`barred` in game/drawbridge.js). The
// one way past is the rails' Mega Air: when the drawbridge's own gate says go (on the gas, the
// leaves rising through 8°–45°), a taxi lined up within `ARCH_ALIGN` reaching within
// `MEGA_AIR_REACH` of the near arm knocks it and flies the traffic model's bridge arc. Any other
// time it is the wall.
// How far short of the arm the launch reaches back, past the body's own radius: a frame at Loco is
// 0.4 units, so 1.5 is several frames' warning before the wall would have stopped it.
const MEGA_AIR_REACH = 1.5;
// The runway a bridge jump looks for (`runwayFrom`): how far past the bank it starts looking (clear of
// the arms, which are still a wall when it asks), how far on it looks, and how much road it keeps
// between the touchdown and whatever the street ends at.
const JUMP_BANK = 3.5;
const JUMP_RUNWAY = 80;
const JUMP_STOP = 4;
// The fastest a leaf rises: the peak of its smoothstep, 1.5 x 70° over the 6.8 s lift.
const LEAF_MIN_V = 4;
const LEAF_RATE = (1.5 * 70 * Math.PI) / 180 / 6.8;
// Smashing the arms (`bridgeSmash`; Tyler, 2026-12-03: "when the drawbridge is at like not its full
// tilt ... I should be able to smash through the barricade and make the jump"). The rails' window —
// on the way up, 8°–45° — was the only time the arms gave, and it lasts a couple of seconds of a
// cycle the player mostly meets with the leaves already up or coming down. Now, on the gas at speed,
// the arms give whenever the leaves are below the window's top (`STUNT_TO`, 45°), rising *or*
// falling: up the leaf and Mega Air off it while it is above `SMASH_FLAT`, or while it is lifting at
// all (it will be under the car in a moment); through the arms and straight across while it is flat —
// the arms coming down before the lift, the last of the lowering, the arms going back up. Past 45°,
// or off the gas, or slow, the arms are still the wall, and the taxi bounces off them.
const SMASH_FLAT = (2 * Math.PI) / 180;
// How high the taxi can be over the road and still go through an arm rather than over it: the arm's
// top (game/drawbridge.js, ARM_Y + BARRIER_R) and a little.
const ARM_TOP = 1.3;
/** The detent's angles, for the steering overlay (game/drivedebug.js) to draw its windows. */
export const DETENT_ANGLES = { from: DETENT_FROM, catch: DETENT, break: DETENT_BREAK, move: DETENT_MOVE };
const CORNER_QUIET = 0.3;
// The stick is asking for a turn: the heading it wants is this far off the nose, radians, or the
// nose is already swinging this fast, rad/s.
const ASK_OFF = 0.15;
const ASK_SPIN = 0.6;
// Under this the car counts as stopped, for starting the reverse clock, in u/s.
const STOPPED_V = 0.3;
// Sideways grip, in u/s² — the lateral acceleration the tyres can give before the car slides.
// 38 took 0.98s and 15.9 units to bring a quarter turn round at full Loco; 46 takes 0.83s and 13.5.
const LAT_GRIP = 46;
// ...and a catch on top of it, per second: the tyres take back this share of the slide each second
// as well as the flat `LAT_GRIP`, so a slide stops growing at `(demand − grip) / catch` instead of
// for as long as the turn asks for more than the grip has (Tyler, 2026-12-12: "a little slippery /
// drifts too much in normal turning"). Flat grip alone is all-or-nothing: below the threshold the
// car never slides, above it the slide grows the whole corner. Measured on the turn loop with
// Tyler's tuned circles (`turnTight` 0.5, `turnTop` 2, `yawLag` 0.076), a 90° turn at the gas top of
// 16 u/s peaks at 12° of slip with no catch and 0° at 10; at Loco's 24.2, 43° against 6°. Normal
// turning only: a drift and the handbrake keep their own grip.
const SLIP_CATCH = 0;
// ...and how much of it is left at Loco's top speed (Tyler, 2026-12-21, tuning it on a pad: "Can has
// some speed based multiplier? I.e. at higher speeds catch is lower?"). The catch is scaled by
// `1 + (CATCH_TOP − 1) · |v| / top`: the whole of it at a standstill, this share of it flat out, and
// a straight line between. 1 is the flat catch it was; under 1 a fast turn slides further than a
// slow one, the way a car's tyres run out at speed.
const CATCH_TOP = 1;
// How sharp the taxi can turn is two turning circles, in units of radius (Tyler, 2026-11-25, on the
// five sliders that used to share the job: "can we simplify that lol"). `TURN_TIGHT` is the tightest
// it will ever turn, which is what it does at low speed; above that the circle grows with the
// square of the speed, the way a car's grip-limited circle does, reaching `TURN_TOP` at top speed:
// `R(v) = max(TURN_TIGHT, TURN_TOP · (v / top)²)`. The nose then swings at `v / R(v)`, so:
// - a stopped car cannot pivot (Tyler: "you shouldn't be able to turn / pivot the car when standing
//   still... how easy you turn should ramp up a little w/ speed"), and steering builds in with speed;
// - at cruise the circle is ~2.9, and at full Loco 19 — the same as the five-slider model gave at
//   its tuned values (2.8 and 19.7), which this replaces: `turnMax` 3.2 rad/s, `turnRadius` 2.6, a
//   grip cap of `latGrip · 0.9 / v`, and `steerAtTop` 0.6 scaling the lot near top speed.
const TURN_TIGHT = 2.6;
const TURN_TOP = 19;
// The speed a stopped car's turn rate is paid for at, as if it were moving: 0, no pivoting. It was
// 3, which let a parked taxi spin at 1.15 rad/s. Kept as a tune for the tools; not on the panel.
const TURN_FLOOR_V = 0;
// The swing the turn may never exceed whatever the circles say, in rad/s — a backstop against a tiny
// circle at speed, not a tuning knob. And the walls' own turn (`WALL_TURN`) is faster than it.
const TURN_MAX = 4;
// How hard the swing chases the stick (rad/s per radian of error), and the swing's own inertia: the
// time constant its rate takes to build and to die, in seconds.
const TURN_GAIN = 8;
const YAW_LAG = 0.11;
// Speed a full-rate turn scrubs off above cruise, in u/s².
const TURN_SCRUB = 7;
// The heading magnet: a push this close to a street's direction is that direction, in radians.
const ASSIST = (16 * Math.PI) / 180;
// ...and free driving's default, in degrees: wider, because in the ¾ view the street magnet and road
// keeping work together, and with the tilt corrected out the streets are a clean 90° apart on the
// stick, so ±22° still leaves 46° of free heading between two streets.
const ASSIST_FREE = 22;
// ...and how fast a hands-off heading that close settles onto it, per second.
const SETTLE = 3;
// How far up the taxi rides on a pavement, and how fast it climbs, per second.
const KERB_H = 0.35;
const KERB_RATE = 12;
// ...and how fast it follows a ramp it is riding (the skate park's, `groundAt`).
const SKATE_RATE = 30;
// The kerb lean (`?kerblean=classic` lifts the body flat): each wheel climbs on its own, so a taxi
// with one side up on the pavement sits tilted toward the road, and one nosing up the kerb pitches
// up and then settles as the rear follows. The four contact points are the drawn taxi's, near
// enough: they were measured when it was drawn at 1.18, and at 1.09 (`CAR_SCALE`) its half track is
// 0.93 and half wheelbase 1.11, a lean under a degree off. The body's height is their mean, so with one side up
// it rises half a kerb, and the tilt is the difference across the track and along the wheelbase.
const KERB_TRACK = 1.0;
const KERB_BASE = 1.2;
const KERB_LEAN = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('kerblean') !== 'classic';
// The body: a circle this wide in radius, in units. The taxi is 1.9 across and ~3.7 long as drawn; at
// 1.1 the nose stops a few tenths short of a wall it meets square on, and the flanks clear it.
const BODY_R = 1.1;
// How round the seams of the field are, in units (the `k` of a polynomial smooth min/max): where a
// bridge leaves the bank, where the ring road meets the coast, between a building box and the river.
const WALL_SMOOTH = 2;
// How round the railings' corners are where a walk meets a deck (`RAIL_WALL`): enough that a body
// sliding round one is not snagged by a crease in the field, little enough that the fillet stays
// inside the railing post (0.14) rather than out over the water.
const RAIL_ROUND = 0.25;
// How far past the ring road's centreline the island's edge stops the taxi, in units (Tyler,
// 2026-12-02: "probably need to expand outer ring collision farther into the cloud fog"). It used to
// be the centreline itself, which with the corridor unioned on top put the wall at the ring road's
// outer kerb — a hard stop in plain sight, with 13.5 units of apron and the whole fade still to go.
// Now it is halfway across the fade (`EDGE_FADE`, city/ground.js) past the slab's own edge
// (`SLAB_MARGIN / 2`), where the asphalt is about half faded into the sky: the body stops in the
// haze, and the drawn nose, two units further on, is mostly gone. Its corners are the slab's own
// rounded corners grown by the same amount, so the wall follows the coast round rather than poking
// a square corner out into the sky. The big city's coasts are the harbor, the sea, the high rises
// and the north park, none of which this fits, so it keeps the old line; `?edgewall=classic` too.
export const EDGE_REACH = SLAB_MARGIN / 2 + EDGE_FADE / 2;
/**
 * Where the fog of war keeps to a line drawn by hand (`FOG_LINES`, city/blockswaps.js) the edge goes with it, this far past
 * the line: the fog has mostly closed there, so it is the fog that stops the taxi (Tyler, 2026-12-30: "does collision follow
 * the fog line?"). `EDGE_REACH` stood 11 past it on three sides, and 3 short of it by the police station, in plain sight.
 */
export const FOG_PAST = 5;
const EDGE_WALL_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('edgewall') === 'classic';
const edgeReachDefault = () => (BIG_CITY || EDGE_WALL_CLASSIC ? 0 : EDGE_REACH);
// Buildings whose footprints come within this of each other share one box, in units: an alley
// narrower than the car is a notch to catch on, not a way through.
const MERGE_GAP = 3;
// Turn steering (`turnSteer`): a full sideways push asks for this much
// heading off the nose, in radians — times TURN_GAIN it is past every rate cap, so a full push is a
// full-rate turn and a half push about half of one.
const REL_SPAN = 0.6;
// The stick's full travel, in its CSS px (game/joystick.js, KNOB_TRAVEL).
const REL_TRAVEL = 34;
// Speed kept per second of sliding along a wall: 1 is ice.
const WALL_KEEP = 1;
// A wall met at a slant turns the nose along itself, this fast in rad/s — faster than the stick can
// turn it back in (`TURN_MAX`), so a push held into a wall settles a few degrees off it and slides
// at nearly full speed instead of grinding.
const WALL_TURN = 7;
// How a contact spends speed. Projecting the velocity onto the wall would keep `cos` of the angle —
// and a nose still pointing in pays it again on every frame until it has swung round, which is the
// grinding halt over again (at 45°: ~0.35 of the speed left by the time the nose is along the wall).
// So a hit within this cosine of the wall's own direction (60°) keeps all of its speed, redirected
// along the wall, and only a squarer one gives it up, down to nothing head-on.
const WALL_GLANCE = 0.5;
// **Against a wall, the stick keeps the nose** (`wallHold`; Tyler, 2026-12-29: "I get in a state after
// certain turns where the taxi spins and keeps over correcting"). A Loco turn runs a lane or two wide,
// so it often ends against the wall beside the street it was going for, stick held dead straight. The
// wall then swung the nose off the stick (`wallTurn`) while the stick swung it back, every frame. Met
// square on that has no balance: the first degree off grew into 85°, the corner pilot took the way the
// nose had been pushed for the street it was on, and the taxi drove off sideways from a thumb that had
// not moved. So while the stick asks for a way into the wall the nose has one aim, not two: along the
// wall, whichever way the *stick* leans, or — within `WALL_SQUARE` of straight in, where the wall has
// no side to offer — the stick's own heading, held still. Straight in, with a way past within
// `WALL_REACH`, the body is slid along the wall to it at `WALL_SIDE` u/s, as the corner sidestep would
// have (`nudgeRoundCorners`), nose still on the stick. `?wallhold=classic` turns the nose as before.
const WALL_SQUARE = Math.cos((30 * Math.PI) / 180);
const WALL_REACH = 8;
const WALL_SIDE = 10;
/** The least a nose can turn while against a wall, rad/s: pinned at no speed its circle gave it 0.4. */
const WALL_NOSE = 3;
/** How far the drawn nose leans into that slide, radians. */
const WALL_LEAN = 0.15;
/** Still against it: this far past the body's radius, so a nose laid along the wall does not flicker. */
const WALL_NEAR = 0.35;
// The corner pilot, waiting for a corner to open, straightens a nose already part way round no faster than
// this, rad/s: at the stick's own rate a turn that had started flicked back 33° and then round again, which
// read as the car steering against the thumb. (Letting it go on turning instead put it into the building.)
const PILOT_GLIDE = 1;
// **Open ground is there to cut across** (`bankCut`; Tyler, 2026-12-30: "I find the new river walk corners hard
// to cut", then "There's no buildings, there's nothing. We just happen to be off the road network, and that's
// totally fine. We shouldn't be stuck to the road"). An early push whose usual aim is behind something was held
// on the road until the corner opened. Where a straight line over ground that is not road reaches the exit lane
// sooner, the pilot flies that instead: at the furthest point of the lane, back from the usual look in
// `CUT_STEP`s, that it can reach, for a street within `CUT_REACH`, once that is `CUT_FROM` off the nose. Parks,
// plazas, lawns and river banks alike: it asks what is in the way, never what the ground is. Under `CUT_GROUND`
// units of it the corner is a street corner, and is flown as ever: cutting those too made as many turns, but at
// Loco from 12 units out it swung wide. With no street to cut to and nothing solid on the stick's own line, the
// push is the player's. Over 1,216 square pushes, every turn in the phone's city, 3 to 12 units early at 16 u/s
// and Loco: held 4.1 frames a turn from 7.1, 934 made from 877, a wall touched on 77 both ways.
const CUT_STEP = 1;
const CUT_REACH = 22;
const CUT_GROUND = 2;
const CUT_FROM = (6 * Math.PI) / 180;
// **Pass assist** (`passAssist`; Tyler, 2026-12-30: "a gentle flick helps you pass around em. Today it's super
// hard to pull it off without over correcting or some really twitchy driving"). A flick to one side with a
// slower car ahead in the lane is one move: out by as much as the car needs, past it, and back. The thumb
// only asks; the taxi flies the line, so there is no second flick to time and nothing to over-correct.
// Nothing happens without the flick, or with no way past (a wall, an oncoming car): the push is then a push.
// Up to `PASS_SOFT` off the street the move starts at once; a harder push steers as always and is a flick
// only if the thumb is back within `PASS_FLICK`, so a turn is never slowed by a car being there.
const PASS_STILL = (12 * Math.PI) / 180;
const PASS_SOFT = (35 * Math.PI) / 180;
const PASS_FLICK = 0.25;
const PASS_REST = 0.05;
// A push this far off the street, held this long, takes the wheel back mid-pass.
const PASS_BREAK = (55 * Math.PI) / 180;
const PASS_BREAK_T = 0.12;
// How far ahead a car can be flicked round, centre to centre: units, and seconds of travel on top.
const PASS_SEE = 9;
const PASS_SEE_T = 0.6;
const PASS_MIN_V = 7;
const PASS_GAP = 6;
// The air between the two bodies side by side, and ahead of the passed car's nose before moving back.
const PASS_ROOM = 0.6;
const PASS_AHEAD = 1.2;
// The line is met this far ahead, seconds (`PASS_NEAR` units at least), no steeper than `PASS_LEAN`.
const PASS_LOOK = 0.4;
const PASS_NEAR = 5;
const PASS_TIGHT = 2.5;
const PASS_LEAN = (32 * Math.PI) / 180;
const PASS_GAIN = 9;
// The most sideways a corner may move the body, units (`nudgeRoundCorners`): the body's own radius,
// so a line aimed anywhere up to its centre on the corner's edge still goes by.
export const CORNER_REACH = 1.1;
// **The corner pilot** (`pilot`; Tyler, 2026-12-24: "too often you just barely miss turns and end up
// hitting the corner of a building, or you try to turn across the bridge and you're getting stuck on
// the railing... some invisible hand that's sort of like helping you make these turns"). Lane assist
// holds a straight and the turn detent catches a nose that has come round, but nothing planned the
// arc in between, so a turn asked for a beat early drove the inside flank into the corner building
// and one asked for a beat late ran wide into the far kerb or a bridge's railing. Once the stick is
// on a street `PILOT_FROM`–`PILOT_TO` off where the car is going, the pilot picks that street's lane
// nearest the car and steers for a point `PILOT_LOOK` seconds (never under `PILOT_AIM_MIN` units)
// down it — pure pursuit, so the car swings onto the lane on an arc rather than at the stick's own
// angle. While the straight line to that point would put the body through a wall, it holds the
// street it is on instead (too early: it waits for the corner to open). And where the arc is
// tighter than the car turns at its speed (too late), it scrubs to the speed that makes it, at up to
// `PILOT_BRAKE`. A drift, a U-turn, backing up, an off-street stick or no lane within `PILOT_REACH`
// is left alone. `pilot` 0 (`?pilot=classic`) turns it off; between 0 and 1 it shares the heading.
const PILOT_FROM = (30 * Math.PI) / 180;
const PILOT_TO = (135 * Math.PI) / 180;
/** The stick has to be within this of a street's direction for the pilot to read it as that street. */
const PILOT_STICK = (35 * Math.PI) / 180;
const PILOT_LOOK = 1;
const PILOT_AIM_MIN = 6;
/** Once on a turn, a stick that wanders up to this far off the street it chose keeps it. */
const PILOT_KEEP = (60 * Math.PI) / 180;
const PILOT_REACH = 14;
const PILOT_BRAKE = 22;
const PILOT_MIN_V = 3;
/** How far down the stick's own line has to be open for a blocked turn to be left to the player: seconds of travel, and at least this many units. */
const PILOT_OWN = 0.5;
// How far ahead the player's own steering is looked at before the pilot stands aside (`ownPathOpen`).
const PILOT_OWN_T = 0.8;
const PILOT_OWN_MIN = 6;
// **The pilot owns the whole turn** (Tyler, 2026-12-24, asking for lane assist off while turning).
// `PILOT_FROM` only gates *starting* one. It used to gate every frame, so the pilot let go 30° short
// of the street and lane assist (which works inside `laneWindow`, 25°) and the turn detent (which
// holds the street's exact heading) took the end of every turn between them — and the detent, holding
// a heading rather than a line, carried the swing straight past the lane: measured over 1,326 scripted
// turns on a real city, a median 3.7 units past the exit lane's centre and 557 turns made. Once its arc
// has started (`pilotTurn`), the pilot steers on to its lane until the nose is within `PILOT_DONE`
// of the street and the body within `PILOT_DONE_LAT` of the lane's line, with lane assist and the
// detent left out; then lane assist comes back over `PILOT_EASE` seconds rather than in one frame.
// A stick let go mid-turn finishes it (the car was committed to that lane, and letting go is not a
// new instruction); a stick pushed off past `PILOT_KEEP`, a drift, a U-turn or reversing ends it at
// once, and `PILOT_TURN_MAX` seconds is a backstop for a lane it cannot reach.
// **...and does less** (Tyler, 2026-12-24, on the clip from t 23.1 to 82.9: "a good bit of oversteer,
// where a simple 90° turn gets pushed into a U-turn, and the twitchy feel is being lost"). Owning the
// whole turn kept the pilot steering 1 to 1.7 s after the stick was let go, and pure pursuit to a far
// lane swung the nose 30° past the exit street and back. So (`FREE_TUNING.pilotLess` and below): it
// engages only while the stick's own line would meet a wall, lets go the moment it is clear; hands off
// within `pilotDoneDeg` (10°) of the street, leaving the line to lane assist; never asks for a heading
// past the exit street's; flies the nearest open line rather than crossing to the far lane; and a new
// push takes over on the frame it lands. The numbers behind each are in docs/gameplay.md.
// (`PILOT_DONE` and `PILOT_DONE_LAT` are the whole-turn hand-off, `?pilotless=classic`.)
const PILOT_DONE = (4 * Math.PI) / 180;
const PILOT_DONE_LAT = 0.35;
// Favour the corner: a push more than `reverseCone` off straight behind the way the car was going when
// it *started* is the side street, if one is in reach, and the heading itself is put on it. The logged
// pushes: the two meant as reversals landed 15° and 21° off straight behind (t 35.3, 75.2), the six
// meant as corners 26° to 44° (t 39.9, 77.9, 31.6, 9.6, 56.7, 41.9) — so 23°, and a push already read
// as a reversal stays one until it is `REVERSE_HYST` past the cone.
const REVERSE_HYST = (8 * Math.PI) / 180;
// A thumb that never lifts is still making new pushes (Tyler, 2026-12-26: "taxi goes the opposite
// direction I intend ... like flip flopping between normal and inverted"). `pushYaw`, what "straight
// behind" is measured from, was only set when the stick came out of centre, so a turn made by sliding
// the thumb was judged from the street the car was on *before* the last turn: going south after a
// turn off an eastbound street, a push 45° short of west read as the northbound side street, and the
// car spun right round. Lift the thumb first and the same push was a plain right turn. Now, once the
// nose is within `PUSH_SETTLED` of a new street, the push starts again from there when
// the stick has moved `PUSH_MOVED` from where it was. Not before: a push 25° past the side street is
// read as the side street, and starting again with the thumb still there took it at its word and
// swung the nose on past. (24 and not 25: the trace tool's scripted thumb moves in
// 5° steps, and an exact tie falls either way on the last bit.)
const PUSH_SETTLED = (20 * Math.PI) / 180;
const PUSH_MOVED = (24 * Math.PI) / 180;
// **One reading per push** (`onePush`; Tyler, 2026-12-29: "It's not on walls though. It's just turning in
// free space on the road ... It's back to the inverted stick issue too"). `PUSH_SETTLED` still needed the
// nose to come within 20° of a street before a thumb on the move counted as a new push, and a diagonal
// push, or the next corner started before the last was finished, never got there: the push was judged
// from a street two turns back, and the reading was taken again every frame, so the taxi came round to
// the stick, sat on it, and then swung 65° off it when a side street of that old one came into reach.
// Now a thumb that has rested (`PUSH_REST` seconds within `PUSH_STILL`) and then moves `PUSH_MOVED` is a
// new push from wherever the nose is; and once the nose has come round to a resting thumb, or the push has
// been read as a side street, that is the reading until the thumb moves. `?onepush=classic` is before.
const PUSH_REST = 0.1;
const PUSH_STILL = (8 * Math.PI) / 180;
// **A flick inside a turn** (`flick`; Tyler's screen recording, 2026-12-29: "the quick flick to the right
// then left didn't register. I was trying to follow the yellow line and trace around that curb on the
// right"). Left round the curb, right for 0.2s to open the turn out, left again: the flick swung the nose
// most of the way back to the right, and from there the second left (which landed low, 118° round the stick)
// was nearer by the right, so the taxi spun away from the turn it was in. Now a push against a turn that has
// swept `FLICK_SWEPT` is a flick: for `FLICK_SOFT` it turns the nose at `FLICK_RATE` of the full rate, and a
// thumb that comes back to within `FLICK_BACK` of where it was inside `FLICK_TIME` carries the same turn on,
// the long way round if need be. Held longer it is a push like any other. (The clip's thumb took 0.33s there
// and back.) `FLICK_SOFT` was 0.25, which was also how long a push meant for the other way felt ignored: in
// `ROLL_RIM`'s clip the thumb had given up on the street by then. At 0.1 that left gets 88° round before the
// thumb lifts, not 72°, and the first clip's flick swings 47° out and not 31°, and still comes back. The turn is remembered `FLICK_GAP` past the last push for it: the thumb crosses the dead zone
// on its way over, and lane assist has the nose for those frames.
const FLICK_SWEPT = (40 * Math.PI) / 180;
const FLICK_TIME = 0.45;
const FLICK_SOFT = 0.1;
const FLICK_RATE = 0.5;
const FLICK_GAP = 0.2;
const FLICK_BACK = (80 * Math.PI) / 180;
// **A thumb rolled round the rim leads the nose** (`thumbRoll`; Tyler's screen recording, 2026-12-30: "I
// wanted to turn to the street next to the southwest face of the taxi depot but the car continued in a 360").
// A right turn, then a push back to the left for the street, and with the taxi 50° into that left the thumb
// slid on round the rim. That put it within `FLICK_BACK` of the push before, which read as back from a flick,
// so the taxi turned round and carried the *right* on. Replayed with that thumb, it swung back on 96 of 96
// starts, and on none now. A flick cuts back across the middle; a thumb that stays `ROLL_RIM` out has not
// come back, however far round it goes. So once the turn it leads has swept `FLICK_SWEPT`, and the thumb has
// rolled `PUSH_MOVED` that way, it is that turn that carries on, past straight behind too, where the short way
// round would be the other way. A thumb that crosses the middle, or moves `ROLL_JUMP` in a frame, starts again
// by the short way.
const ROLL_RIM = REL_TRAVEL / 2;
const ROLL_JUMP = (50 * Math.PI) / 180;
const PILOT_EASE = 0.4;
// Lane assist waits out the slide of a corner (Tyler, 2026-12-26: "the car is just over correcting a
// lot ... out of turns. I do a lot of right left right to cut through blocks"). With the stick held,
// a car sliding faster than this (u/s sideways) gets no lane pull, and the pull comes back over
// `PILOT_EASE` once the slide is spent. A turn at Loco leaves the car sliding wide of the lane it is
// joining, and lane assist read that as a car off its lane: it bent the nose up to `keepMax` past the
// street to fetch it back, while the slide was already bringing it round and the thumb was often on
// its way to the next corner. Scripted right-left-rights at Loco, 153 turns: the nose more than 15°
// past the exit street on 30 before and 4 after, the median 4.7° -> 0°.
const LANE_SETTLE = 1.5;
// **Lane assist through a bent junction** (Tyler, 2026-12-24, hands off down the V's arm and into the
// depot: "the lane assist doesn't work here"). Lane assist knows lanes, and a junction box has none:
// on a grid crossroads the lane carrying on lines up with the one arriving, so holding it across the
// box was enough, but at the Y and the V the road turns *inside* the box — 36° from the V's arm into
// its stem, 46° from one of the Y's arms into the other — and in that gap no lane passed the
// direction test, `streetYaw` rounded to a grid axis 34° away from the car, and nothing steered at
// all. So with the stick let go, a car on a lane that carries on through one (`throughTurn`) is picked
// up within `THROUGH_PICK` of the box and steered along one path — the rest of its lane, the turn the
// traffic drives through the box, and the first `THROUGH_RUN` of the road beyond — aiming `laneLook`
// of travel ahead on it, as lane assist does on a straight. It is held until the car is
// `THROUGH_DONE` down the far road and square to it, and dropped the moment the stick is pushed, the
// car reverses or drifts, or it strays `keepReach` off the path. Hands off only: with the stick held
// the pilot and the detent own a junction. Measured on Tyler's city (tools/bendsweep.mjs, 120 runs
// from ±2 off the lane at 10, 16 and Loco, 110 that stayed on the ground): 86 touched a wall and 53
// got down the far street before; after, none touched one and all 110 got there, 0.28 off the lane.
const THROUGH_PICK = 30;
const THROUGH_RUN = 20;
const THROUGH_DONE = 6;
// ...and how far ahead on the path it aims, in seconds of travel: shorter than lane assist's
// `laneLook` (0.9), which on a path that bends cuts the inside — at Loco onto the V's arm, 22 units of
// look-ahead ran 2.2 off the arc and touched its kerb on 2 of 15 runs. 0.55 touched none; 0.35 came
// out further off the far lane's line (mean 0.44 against 0.34 at 0.55, 0.21 at 0.9).
const THROUGH_LOOK = 0.55;
const PILOT_TURN_MAX = 3;
// Once the nose is inside `PILOT_FROM` of the street the turn is over and what is left is closing on
// the lane's line, which pure pursuit does in about look / speed seconds: on the turn's own second of
// look a car two units off its lane at 16 u/s was still 7° off the street a second later.
const PILOT_CLOSE_LOOK = 0.5;
// **The pilot picks an opening** (Tyler, 2026-12-24: "pick an opening"). Turning onto a street with a
// car stopped in its lane drove the taxi into the back of it: the pilot only knew the one lane. Now it
// weighs three lines down the exit street — its own lane, the gap on the centreline, and the oncoming
// lane — and flies the first that is clear, its own lane first. Clear means: nothing the collider
// rejects along the way (a sample every half unit, from the car to its aim point and `PILOT_RUN` on
// down the line), and no vehicle near enough to touch the body at the moment the taxi would be there —
// every vehicle within `PILOT_SEE` is run forward at its own velocity to the taxi's arrival time at
// each sample, so an oncoming car is judged by when it will be in the way, not where it is now. A
// divided arterial offers only its own lane (the planted median is between it and the others), and so
// does a one-way street. With nothing clear it flies its own lane, as before, and the speed and the
// dodge are the player's. A line other than its own is held until the taxi is past the car it went
// round (`PILOT_PAST` clear of its tail), then the pilot eases back to its lane the way it came in,
// and lane assist (which only knows lanes running the car's way) gets it after that.
// **The pilot never drives into a wall** (Tyler's clip, 2026-12-24 t 9.4–12.7: a near-180° flick on
// the street beside the graveyard became a pilot turn, the exit lane flipped mid-turn to the street
// on the graveyard's far side, and the pilot, stick centred, drove through the graveyard wall and on
// across the lawn for two seconds). Four rules, each a hole that clip went through:
// - A push that starts more than `PILOT_TO` off the nose is a turnaround, and the pilot stays out of
//   it for as long as the stick is held (`pilotVeto`): it used to engage the moment the nose had
//   swung inside `PILOT_TO`, half way round a flick it was never asked to fly. Finishing a turnaround
//   in the street instead was weighed and is not on: at 24 u/s the car's tightest circle is wider
//   than the street, so a pilot asked to come about there can only scrub or meet the kerb.
// - The lane is latched with the turn (`pilotTurn.lane`) and only given up, ending the turn, if the car
//   ends up out of reach of it; it used to be re-picked every frame as the nearest, and a car swung
//   wide off a turnaround was nearer the street behind the graveyard.
// - Every frame of a turn under way, the arc the car will actually fly toward the aim point (the
//   circle tangent to its heading through the point) is walked `PILOT_SAFE` seconds out, and if it
//   meets anything, breakable wall included, the pilot lets go rather than hold: the straight-line test
//   that gates *starting* a turn is still the chord, which the 1,296-turn sweep kept, but once the
//   turn was under way nothing tested anything. With the stick let go, the chord to the aim point
//   must be open too, or it lets go.
// - Off the road (inside a block, through a hole in the wall) there is no lane to fly to, and the
//   pilot drops.
// The breakable wall still breaks: the player pointing the stick at it smashes it as before.
const PILOT_SAFE = 0.5;
const PILOT_OFF_ROAD = 2.5;
const PILOT_LAND = 1.25;
const PILOT_LAND_DEG = (8 * Math.PI) / 180;
const PILOT_LAND_T = 1.5;
// How far off its latched lane a turn may stray before it is given up: `PILOT_REACH` and a car's swing.
const PILOT_LATCH = 20;
const PILOT_RUN = 12;
const PILOT_SEE = 40;
const PILOT_PAST = 2.5;
// The body against a vehicle: half a drawn car a little over (1.85 and 0.93 at `CAR_SCALE`), and a margin.
const PILOT_BODY_HALF_LEN = 2.0;
const PILOT_BODY_HALF_W = 1.0;
const PILOT_CLEAR = 0.3;
// How far inside the body's own width a car alongside still counts as beside rather than ahead.
const PILOT_BESIDE = 0.2;
const PILOT_HOLD_MAX = 8;

/**
 * Every number above as one live object, which is what `update` reads — so the Drive panel
 * (game/drivetune.js) can move any of them mid-run. These are the defaults; a fresh copy goes to
 * each instance unless the caller hands one in. `cruise` is the traffic model's own `SPEED` and
 * `loco` null means "whatever main.js's `locoSpeed` says" (the game's `boostCruise`). Angles in
 * the panel's units: `assistDeg` in degrees.
 */
// Tyler's values off the Drive panel (2026-11-25), where they differ from the constants above —
// which keep the measured first cut, and what the comments beside them describe:
// - `loco` 24.2, a fixed top speed rather than following the game's own Loco top (22.1);
// - `turnTight` 3.6 and `turnTop` 6.5: the circle opens from 3.6 units at town speed to 6.5 flat
//   out, 3.7 rad/s at 24.2 u/s — just under `TURN_MAX`, so the circle and not the backstop holds it;
// - `turnGain` 30 and `yawLag` 0.01, a nose that is where the stick says almost at once;
// - `relSpan` 1.6 and `steerCurve` 3 (Turn steering only), a soft centre to a full push;
// - the street magnet off (`assistDeg` 0, `settle` 0, measured on the ground), lane assist doing
//   the holding instead;
// - `wallTurn` 2.5, gentler than the stick's own turn, and `gasAccel` 16.5;
// - `brake` 27, harder than the first cut's 24;
// - the gas pedal (`gasPedal` 1): Tyler, 2026-11-29, "make that the default" — the cruise-and-Loco
//   model went back first and comes back now with `?pedals=classic`;
// - Loco on a button of its own (Tyler, 2026-11-29: "first try a separate button for loco"): the gas
//   tops out at `gasTop` 16 and Loco takes it on to `loco` at `locoAccel`, burning the tank;
// - reverse at 8 u/s with no hold (`reverseDelay` 0): stopped with the brake held, it backs at once.
/**
 * The most lane assist bends a *held* stick, degrees (`keepHeld`): under a thumb that is steering, the
 * full `keepMax` swung the nose up to 18° past the street out of a turn to fetch a lane a few units over,
 * and back again. Hands off keeps the whole of it.
 */
const KEEP_HELD = 8;
export const FREE_TUNING = Object.freeze({
  cruise: SPEED, loco: 24.2, accel: ACCEL, brake: 27, coast: COAST,
  latGrip: LAT_GRIP, slipCatch: SLIP_CATCH, catchTop: CATCH_TOP, turnTight: 3.6, turnTop: 6.5, turnFloorV: TURN_FLOOR_V,
  turnGain: 30, yawLag: 0.01, turnScrub: TURN_SCRUB,
  relSpan: 1.6, steerCurve: 3, assistDeg: 0, settle: 0,
  wallTurn: 2.5, wallKeep: WALL_KEEP, bodyR: BODY_R, wallSmooth: WALL_SMOOTH, kerbH: KERB_H,
  // A breakable wall (the graveyard's): `smashV` u/s straight into it knocks a hole in it, 0 never;
  // the car keeps `smashKeep` of its speed going through. 9 is past cruise (8) and short of the
  // gas's top (16), so a nudge or a slide along it bounces off and a run at it on the gas does not.
  smashV: 9, smashKeep: 0.6,
  // The most a corner may sidestep the body, units (`nudgeRoundCorners`); 0 snags as before.
  cornerReach: CORNER_REACH,
  // The corner pilot's share of the heading through a turn (`PILOT_*`), 0..1; 0 is off.
  pilot: 1,
  // The pilot cuts across open ground to the street (`CUT_FROM`); 0 waits for the corner to open.
  bankCut: 1,
  // The corner pilot turns onto a parked ramp (`RAMP_ASK`); 0 steers round the truck.
  rampPilot: 1,
  // A flick round the car ahead is a whole pass (`PASS_STILL`); 0 leaves it to the thumb.
  passAssist: 1,
  // The pilot flies the whole turn (`PILOT_DONE`); 0 (`?pilotown=classic`) lets go at `PILOT_FROM`.
  pilotOwn: 1,
  // The pilot does less (`PILOT_LESS`): engage only where the stick's own line meets a wall; hand off
  // `pilotDoneDeg` off the street (and, if `pilotDoneLat` > 0, that close to the line); never swing past
  // the exit street (`pilotCap`); fly the nearest open line (`pilotNear`); and a push more than
  // `reverseCone`° off straight behind, with a side street in reach, is the side street (0 = off).
  pilotLess: 1, pilotDoneDeg: 10, pilotDoneLat: 0, pilotCap: 1, pilotNear: 1, reverseCone: 23,
  // The river's walls at the drawn railings (`RAIL_WALL`); 0 is `?bridgewall=classic`, the kerb lines.
  bridgeWall: 1,
  // The skate park ridden rather than walled (`groundAt`); 0 is `?skatewall=classic`.
  skateRide: 1,
  // Switches, as 0/1 so the panel's store keeps them with the numbers. `turnSteer`: the stick turns
  // the car (left is the car's left) rather than pointing it where the stick points on screen.
  // `invertSteer`: the stick's sideways push is mirrored, in either style (Tyler, 2026-11-25: "can
  // we try inverting the yoke? It feels like sometimes I'm pushing the opposite direction").
  turnSteer: 0, invertSteer: 0,
  // `gasPedal`: no cruise. Loco's pedal is the gas (to `loco`, at `gasAccel`), the brake is the
  // brake, and hands off the car rolls to a stop at `roll` (Tyler, 2026-11-25: "get rid of the auto
  // cruise... just have a simple gas brake... where you're fully in control of the car"). Off, it
  // is the cruise-and-Loco model: hands off holds `cruise`, Loco is a boost on top.
  gasPedal: 1, gasAccel: 16.5, roll: ROLL,
  // ...and with the gas pedal, Loco is a button of its own (main.js, `#gas` beside `#boost`): the gas
  // tops out at `gasTop`, and Loco, which burns the tank as it does on the lanes, takes the car on to
  // `loco` at `locoAccel`. Letting go of Loco with the gas still down settles back to `gasTop` at
  // `roll`, the same coast as off the throttle.
  gasTop: 16, locoAccel: 24,
  // ...and the stick alone, off the gas: a creep, up to `creep` u/s at a full push (`CREEP`).
  creep: CREEP,
  // Brake-to-reverse (`REVERSE_*`): the speed, the pull-away, and the hold before it engages.
  reverseSpeed: 8, reverseAccel: REVERSE_ACCEL, reverseDelay: 0,
  // ...and 1 for the stick having to be pulled back with the brake (`REVERSE_BACK`), 0 the brake alone.
  reverseStick: 1,
  // The drift (`DRIFT_*`): 0/1 for whether the brake starts one, how long it must be held to
  // (`DRIFT_HOLD_MIN`), the grip while sliding, how much
  // faster the nose may swing, and the slowest it starts at.
  drift: 1, driftHold: 1, driftIce: 1, iceTurn: ICE_TURN, iceAngle: ICE_ANGLE, driftHoldMin: DRIFT_HOLD_MIN, driftHoldMax: DRIFT_HOLD_MAX, driftHoldGrip: 18, driftGripRamp: 0.4, driftKick: 1, kickPower: 1, kickTime: 1, uturn: 1, turnDetent: 0, bigAir: 1, bridgeGate: 1, bridgeSmash: 1, driftGrip: DRIFT_GRIP, driftTurn: DRIFT_TURN, driftMinV: DRIFT_MIN_V,
  // The ¾ view's stick: how much of the camera's tilt a push undoes — see `screenToGround`. 0 puts
  // the streets on the stick's diagonals; 1 is the push read exactly as drawn (the first cut).
  stickCorrect: 0,
  // ...and where the street magnet's `assistDeg` is measured: 1 on the stick (`stickMagnet`), the
  // same width of thumb for every street; 0 on the ground, the first cut.
  magnetOnStick: 0,
  // Lane assist (`laneAssist`): how strongly it holds the lane, 0..1; how far ahead it aims, in
  // seconds of travel; the most it may bend the heading, degrees; how far off a lane it still
  // reaches, units; and the window round a street's direction it works in, degrees. Turned up
  // (Tyler, 2026-11-29: "turn UP lane assist") from 0.8, 15° and 2.5/s to full strength, 22° and
  // 3.5/s; `?laneassist=classic` puts the old three back (main.js, `LANE_ASSIST_CLASSIC`).
  // `laneOn` switches it off without losing the strength (the 🎛 panel's Lane assist switch).
  laneOn: 1, laneAssist: 1, laneLook: 0.9, keepMax: 22, keepReach: 6.5, laneWindow: 25,
  // ...and how hard it steers for its aim with the stick let go, rad/s per radian. 2.5 was picked
  // against a `yawLag` of 0.11 (see `update`); the shipped nose is 0.01, which leaves room for more.
  laneRate: 3.5,
  // Lane assist follows a bent junction's own path onto the road carrying on (`LANE_THROUGH`); 0 is
  // `?lanethrough=classic`, where it let go at the end of the lane.
  laneThrough: 1,
  // Lane assist waits for a corner's slide to end before it pulls on a held stick (`LANE_SETTLE`);
  // 0 is `?lanesettle=classic`, where it pulled mid-slide.
  laneSettle: 1,
  // A slide of the thumb after a turn is a new push, judged from the street the car is on now
  // (`PUSH_SETTLED`); 0 is `?pushturn=classic`, judged from the one it was on when the thumb came down.
  pushTurn: 1, wallHold: 1, onePush: 1, keepHeld: KEEP_HELD, flick: 1, thumbRoll: 1,
});

// The pad's steering where it differs from the thumb's: the Drive panel keeps one steering profile
// per stick (game/drivetune.js, `PER_INPUT`), and `FREE_TUNING` above is the touch one. Empty is a
// pad that steers exactly like the thumb. The Save button (game/tunesave.js) writes here.
export const PAD_STEER = Object.freeze({});

/** A taxi with nothing fitted: every multiplier 1 (see `gear` on `createFreeDrive`). */
const STOCK = Object.freeze({ top: 1, pull: 1, loco: 1, locoPull: 1, archAir: false, slide: false, kick: true });

/**
 * The slowest speed a full turn outruns the tyres at, in u/s, or `Infinity` if it never does below
 * `top` — the Drive panel's Grip readout. A held turn asks the tyres for `v · rate` of sideways
 * pull, the rate being the turning circles' `v / R(v)` under `TURN_MAX`, the same sum the loop
 * does; past `latGrip` the car starts to slide. (The catch then limits how far: see `SLIP_CATCH`.)
 */
export function slideOnset(tune, top) {
  for (let v = 0.5; v <= top + 1e-9; v += 0.1) {
    const circle = Math.max(tune.turnTight, tune.turnTop * (v / Math.max(top, 1e-3)) ** 2);
    if (v * Math.min(TURN_MAX, v / circle) > tune.latGrip) return v;
  }
  return Infinity;
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Distance from (x, z) to segment a→b, and how far along it the nearest point is (0..1).
 */
function toSegment(x, z, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
  return { dist: Math.hypot(x - (ax + dx * t), z - (az + dz * t)), t };
}

/** How long a chord a bent street is cut into, here and for its lanes. */
const BEND_STEP = 2.5;
/** A curve as straight pieces, `{ p, q, s0, s1 }`: itself if it is a line. */
export function pieces(curve) {
  const n = curve.kind === 'line' ? 1 : Math.max(1, Math.ceil(curve.length / BEND_STEP));
  return Array.from({ length: n }, (_, k) => {
    const s0 = (curve.length * k) / n;
    const s1 = (curve.length * (k + 1)) / n;
    return { p: curve.at(s0), q: curve.at(s1), s0, s1 };
  });
}

/**
 * The turn by which `lane`'s road carries on through a bent junction (`LANE_THROUGH`), or null.
 * Bent: the V's point, either end of its arms, or the Y (a node with a curved lane in or out, or
 * `skewed`). Carrying on: the network's one `straight` there (the V's arm into its stem reads as
 * straight at 36°), or, where it has none, the one exit on the same grid street — the Y is still the
 * grid's T with its arms bent, so from one arm the other arm is the street and the stem is a turn.
 * Neither at a plain T or crossroads, or from a stem, or from an arm's far end where it meets a cross
 * street: there the road does not carry on, it ends, and a car let go there keeps to its own lane.
 */
export function throughTurn(net, lane) {
  const node = net.nodeById.get(lane.to);
  if (!node) return null;
  const curved = (l) => l.path && l.path.kind !== 'line';
  if (!node.skewed && !node.inbound.some(curved) && !node.outbound.some(curved)) return null;
  const exits = lane.exits.map((id) => net.turnById.get(id)).filter((t) => t && t.legal);
  const straight = exits.filter((t) => t.hand === 'straight');
  let pick = straight.length === 1 ? straight[0] : null;
  if (!straight.length) {
    const d = net.dirOfLane(lane);
    const same = exits.filter((t) => net.dirOfLane(net.laneById.get(t.outLane)) === d);
    if (same.length === 1) pick = same[0];
  }
  if (!pick) return null;
  const out = net.laneById.get(pick.outLane);
  // A straight between two straight lanes needs nothing: lane assist carries a lane through its box.
  if (!out?.path || (!curved(lane) && !curved(out) && Math.abs(pick.delta) < 0.1)) return null;
  return pick;
}

/** Polynomial smooth minimum: `min(a, b)` with the crease rounded over a width of `k`. */
function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
const smax = (a, b, k) => -smin(-a, -b, k);

/** Signed distance from (x, z) to a capsule `{ ax, az, bx, bz, r }`: negative inside. */
function capsuleDistance(x, z, c) {
  return toSegment(x, z, c.ax, c.az, c.bx, c.bz).dist - c.r;
}

// **Steered round, not stopped by: the L train's columns** (Tyler, 2026-12-22: "invisibly push the
// car around them so you never hit / run through them"). They stand on the noses of the arterial's
// planted median, which is open ground the taxi drives over, and they used to have no collision at
// all, so it drove straight through 0.7 of steel. A post in the collider (the big trees' trunks)
// would stop it, but a column is the one obstacle in the city the player is not aiming at: it is in
// the middle of a straight they are driving down, and a dead stop on it ends a drift and throws a
// haptic for a thing they never saw coming. So a column is not a wall. Within `NUDGE_LOOK` of
// meeting one, the car is slid sideways off its line, at a steady rate, until its flank clears the
// column's shaft by the time it would have touched — position only: its speed, its heading and its slide
// are all left alone, so it carries on parallel to where it was going, and nothing reads as a hit.
// The clearance is the drawn half-width (`NUDGE_BODY`) off the shaft, not the collider's 1.1 circle
// off the footing: that one is round to cover the car's length, and sidestepped by it the car went
// by a whole car-width wide (Tyler, 2026-12-22: "It can clear them much closer than a car width"). The nose leans into the sidestep (`NUDGE_LEAN`) so it looks steered rather
// than shunted. `?ltrainposts=classic` drives through them.
/** How far ahead of the point it would touch a column the sidestep starts, in units. */
export const NUDGE_LOOK = 6;
// The parked ramp truck's ramp (game/ramptruck.js). Caught from `RAMP_REACH` short of the toe, which is
// the nose touching it, and up to `RAMP_CATCH` off its middle, or `RAMP_LANE_CATCH` past its lane's own centre,
// which is 2 or more off a truck half up on the pavement: a
// taxi that just drives down its lane goes up it, and one steered out by the centreline goes past.
const RAMP_REACH = 2.4;
const RAMP_CATCH = 2;
const RAMP_LANE_CATCH = 0.75;
const rampCatches = (ramp, side) => side <= RAMP_CATCH && side >= -Math.max(RAMP_CATCH, ramp.laneOff + RAMP_LANE_CATCH);
// How far back from the toe a taxi lined up on it stops seeing the truck as a wall.
const RAMP_FUNNEL = 14;
// How much of the climb it takes to get to the middle of the deck.
const RAMP_CENTRE = 0.45;
// A push down its street from this far to either side, units, is a push for the ramp, and the corner pilot
// flies the turn as if the truck were not there (`rampFor`). To it the truck was a wall: it held the turn, then
// flew the open line beside it (Tyler, 2026-12-30: "check and see if pilot is steering us around the jump
// truck"). Off the ring road onto the phone app's truck, 6 of 60 pushes got up the ramp against 25 with no
// pilot, and 30 now. The other 30 come too late or too early for the turn to fit. It is met square, so the
// corner is not cut (`bankCut`): the cut came in 60° across the toe.
const RAMP_ASK = 14;

/** Air between the taxi's flank and a column's shaft when it goes by, in units. */
export const NUDGE_MARGIN = 0.05;
/**
 * Half the taxi's drawn width, tyre to tyre. Passed as the body's radius for the columns only —
 * sideways, which is the only way the sidestep moves it. It was 1.0, half the old box
 * body's width, and the street taxi (geometry/taxi.js) is wider than that: its shell reaches 1.16
 * and its tyres 1.22 (1.26 and 1.32 when it was drawn at 1.18, and this was 1.3), so it went by
 * with its flank inside the column.
 * tools/steer.mjs holds this to the drawn mesh.
 */
export const NUDGE_BODY = 1.2;
/** The same on the shop's monster wheels, which stand out past the body. */
export const NUDGE_BODY_MONSTER = 1.44;
/** How fast the drawn nose follows the sidestep's direction, 1/s, and the most it leans, radians. */
const NUDGE_LEAN_RATE = 10;
const NUDGE_LEAN = 0.35;

/**
 * Slide a body of radius `R` at (x, z), moving along the unit `(mx, mz)` (null: standing still), off
 * its line round each of `posts` (`[{ x, z, r }]`). `step` is how far it moved this sub-step, which
 * sets how much of the sidestep it takes now; `room(x, z)` (the collider's distance) picks the side
 * for a car aimed dead at a column. Returns the offset to add, `{ x, z }` — zero when nothing is near.
 *
 * The sidestep runs at a steady rate from `NUDGE_LOOK` out to where the body would first touch: each
 * step takes `step / (ahead - C)` of what is left, so the rate stays the same all the way in. Past
 * that, or standing still inside the clearance, the body is put straight out to it.
 */
export function nudgeRoundPosts(x, z, mx, mz, step, R, posts, room = () => 0) {
  let ox = 0;
  let oz = 0;
  for (const p of posts) {
    const C = R + p.r + NUDGE_MARGIN;
    const dx = x + ox - p.x;
    const dz = z + oz - p.z;
    if (Math.abs(dx) > C + NUDGE_LOOK + 1 || Math.abs(dz) > C + NUDGE_LOOK + 1) continue;
    if (mx != null) {
      // `ahead`: how far in front of the body the column is, along the way it is going. `lat`: how far
      // off that line the body is, + to its right (`(−mz, mx)`; the taxi's left is `(−sin yaw, −cos yaw)`).
      const ahead = -(dx * mx + dz * mz);
      const lat = dz * mx - dx * mz;
      if (ahead > -C && ahead < C + NUDGE_LOOK && Math.abs(lat) < C) {
        let side = Math.sign(lat);
        // Dead on: the side with more room, and the right (the traffic's own side) on a tie.
        if (Math.abs(lat) < 1e-3) side = room(x + ox - mz * C, z + oz + mx * C) >= room(x + ox + mz * C, z + oz - mx * C) ? 1 : -1;
        const want = side * C - lat;
        const left = ahead - C;
        const take = left > step ? step / left : 1;
        ox += -mz * want * take;
        oz += mx * want * take;
      }
    }
    // Whatever the approach left, the body never ends a step inside the clearance.
    const ex = x + ox - p.x;
    const ez = z + oz - p.z;
    const d = Math.hypot(ex, ez);
    if (d < C) {
      const ux = d > 1e-6 ? ex / d : (mx != null ? -mz : 1);
      const uz = d > 1e-6 ? ez / d : (mx != null ? mx : 0);
      ox += ux * (C - d);
      oz += uz * (C - d);
    }
  }
  return { x: ox, z: oz };
}

// **Steered round, not snagged on: corners** (Tyler, 2026-12-24: "how might we use that to help the
// taxi not get stuck on building edges and bridge edges"). The columns' sidestep, pointed at the
// whole collider. A wall met square on stops the car and one met at a slant slides it (`WALL_GLANCE`),
// and both are right — but a *corner* clipped by the edge of the body is neither: the car is aimed
// past it, a few tenths of its own width short of clear, and the field's normal off a corner tip
// points straight back down its line, so it reads as a head-on hit. Measured against a box corner
// on the open road at Loco (22.1 u/s), the body's centreline 0 / 0.3 / 0.6 inside the corner's edge
// left it at 0 / 16.6 / 22.0 u/s with a wall hit each time, and the same again for the end of a long
// railing it was aimed alongside. So within `CORNER_LOOK` of where the body would first touch, if a
// sidestep of at most `cornerReach` puts its line clear of everything for `CORNER_PAST` beyond that
// point, it takes the sidestep at the columns' steady rate and goes by untouched. What decides
// "corner" is that clear line, not any shape: a long wall met at a slant has none within reach (the
// line clears it only `CORNER_PAST` further on for a slant under ~17°, and those are already
// `CORNER_GLANCE` glances), and a wall met square has none at all, so both keep the wall model
// as it was. Position only, like the columns: speed and heading are left alone. `?corners=classic`
// (`cornerReach` 0) snags as before.
/** How far ahead, past where the body's own radius would touch, a corner is looked for, units. */
export const CORNER_LOOK = 6;
/** How far past the point of contact the sidestepped line has to stay clear, units. */
export const CORNER_PAST = 4;
/** Air the sidestep leaves between the body and what it went round, units. */
export const CORNER_MARGIN = 0.05;
/**
 * Only a contact at least this square to the line is steered round, as the cosine between the line
 * and the field's normal there. 0.3 is ~17° off parallel: shallower than that the wall model slides
 * it without losing speed and nothing needs steering.
 */
const CORNER_GLANCE = 0.3;
/** The sidestep is done this far short of where the body would touch, units (see `take`). */
const CORNER_EARLY = 1;
const CORNER_STEP = 0.4;
const CORNER_SIDE_STEP = 0.1;

/**
 * The sidestep round a corner for a body of radius `R` at (x, z) moving along the unit `(mx, mz)`
 * by `step` this sub-step, in the field `f` (`createCollider`'s `{ distance, normal }`): the offset
 * to add, `{ x, z }`, zero when nothing is ahead or nothing within `reach` gets it by.
 */
export function nudgeRoundCorners(x, z, mx, mz, step, R, f, reach = CORNER_REACH) {
  const none = { x: 0, z: 0 };
  if (reach <= 0) return none;
  // Already against something (sliding along a railing, pushed out onto it last step): the wall model's.
  if (f.distance(x, z) < R + CORNER_MARGIN * 0.5) return none;
  let t = null;
  for (let a = CORNER_STEP; a <= R + CORNER_LOOK; a += CORNER_STEP) {
    if (f.distance(x + mx * a, z + mz * a) < R) { t = a; break; }
  }
  if (t == null) return none;
  const n = f.normal(x + mx * t, z + mz * t);
  if (!n || -(n.x * mx + n.z * mz) < CORNER_GLANCE) return none;
  // + is the body's right, `(−mz, mx)`, as `nudgeRoundPosts` measures it.
  const clear = (o) => {
    const ox = -mz * o;
    const oz = mx * o;
    for (let a = 0; a <= t + CORNER_PAST; a += CORNER_STEP) {
      if (f.distance(x + ox + mx * a, z + oz + mz * a) < R + CORNER_MARGIN) return false;
    }
    return true;
  };
  let want = null;
  for (let o = CORNER_SIDE_STEP; o <= reach + 1e-9 && want == null; o += CORNER_SIDE_STEP) {
    const r = clear(o);
    const l = clear(-o);
    if (r && l) {
      // Both: the side with more room.
      want = f.distance(x - mz * (o + R), z + mx * (o + R)) >= f.distance(x + mz * (o + R), z - mx * (o + R)) ? o : -o;
    } else if (r) want = o;
    else if (l) want = -o;
  }
  if (want == null) return none;
  // The same steady rate as the columns, the share of what is left that this step's travel buys —
  // but done `CORNER_EARLY` short of the contact. A corner in this field is rounded (`WALL_SMOOTH`),
  // and a sidestep timed to finish *at* the contact cuts across the curve on its way out: against a
  // bridge's end, finishing on the contact kept the speed and still scraped the curve a frame.
  const take = t - CORNER_EARLY > step ? step / (t - CORNER_EARLY) : 1;
  return { x: -mz * want * take, z: mx * want * take };
}

/** Signed distance from (x, z) to an axis-aligned box, or to the outline it carries (`poly`): negative inside. */
export function boxDistance(x, z, b) {
  if (b.poly) return polyDistance(x, z, b.poly);
  const qx = Math.abs(x - b.cx) - b.hx;
  const qz = Math.abs(z - b.cz) - b.hz;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
}

/** Signed distance from (x, z) to a closed outline, `[[x, z], ...]`, wound either way: negative inside. */
function polyDistance(x, z, poly) {
  let d = Infinity;
  let inside = false;
  for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
    const [ax, az] = poly[k];
    const [bx, bz] = poly[j];
    const ex = bx - ax;
    const ez = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez)));
    d = Math.min(d, Math.hypot(x - ax - ex * t, z - az - ez * t));
    if ((az > z) !== (bz > z) && x < (ex * (z - az)) / ez + ax) inside = !inside;
  }
  return inside ? -d : d;
}

/** How far past a building's own walls its awnings and cornice reach in the height field, and a cell. */
const OUTLINE_PAST = 1.6;
/**
 * One box per cluster of buildings, off a height field from `buildHeightField` (game/sightline.js).
 * Cells taller than `minH` are flood-filled into footprints, each footprint becomes its bounding box,
 * and boxes within `gap` of each other merge — so an L-shaped building is one box, two buildings with
 * a car-width alley between them are one box, and no wall has a cell's staircase on it.
 *
 * `outlines` are the buildings a box does not fit, each its foot as `[[x, z], ...]`: one of those stands as it is, merged
 * with nothing (the flatiron, on a corner of its box that was all pavement and café tables; Tyler, 2026-12-31: "should
 * the tri building have collision that's not a box?").
 *
 * @returns `[{ cx, cz, hx, hz, poly? }]`, centre and half-extents
 */
export function buildingBoxes(field, { minH = 1.2, gap = MERGE_GAP, outlines = [] } = {}) {
  if (!field) return [];
  const shaped = outlines.map((poly) => {
    const [xs, zs] = [0, 1].map((k) => poly.map((p) => p[k]));
    const [ax, bx, az, bz] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    return { cx: (ax + bx) / 2, cz: (az + bz) / 2, hx: (bx - ax) / 2, hz: (bz - az) / 2, poly };
  });
  const { nx, nz, cell, heights, x0, z0 } = field;
  const seen = new Uint8Array(nx * nz);
  let boxes = [];
  const stack = [];
  for (let start = 0; start < nx * nz; start++) {
    if (seen[start] || heights[start] <= minH) continue;
    let i0 = Infinity; let i1 = -Infinity; let j0 = Infinity; let j1 = -Infinity;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const c = stack.pop();
      const ci = Math.floor(c / nz);
      const cj = c % nz;
      if (ci < i0) i0 = ci; if (ci > i1) i1 = ci;
      if (cj < j0) j0 = cj; if (cj > j1) j1 = cj;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = ci + di;
        const nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
        const n = ni * nz + nj;
        if (seen[n] || heights[n] <= minH) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    boxes.push({ x0: x0 + i0 * cell, x1: x0 + (i1 + 1) * cell, z0: z0 + j0 * cell, z1: z0 + (j1 + 1) * cell });
  }
  // What an outline stands for is not a box as well.
  boxes = boxes.filter((b) => !shaped.some((s) => b.x0 > s.cx - s.hx - OUTLINE_PAST && b.x1 < s.cx + s.hx + OUTLINE_PAST
    && b.z0 > s.cz - s.hz - OUTLINE_PAST && b.z1 < s.cz + s.hz + OUTLINE_PAST));
  // Merge until nothing is within `gap` of anything else. A merge can bring a third box into range,
  // hence whole passes until one merges nothing. Each pass grows a box in place and keeps scanning
  // from it, rather than restarting the scan after every merge — that version was O(n³) over the
  // raster's footprints and held the boot up.
  for (let merged = true; merged;) {
    merged = false;
    for (let a = 0; a < boxes.length; a++) {
      const A = boxes[a];
      for (let b = boxes.length - 1; b > a; b--) {
        const B = boxes[b];
        const dx = Math.max(A.x0 - B.x1, B.x0 - A.x1, 0);
        const dz = Math.max(A.z0 - B.z1, B.z0 - A.z1, 0);
        if (dx * dx + dz * dz >= gap * gap) continue;
        A.x0 = Math.min(A.x0, B.x0); A.x1 = Math.max(A.x1, B.x1);
        A.z0 = Math.min(A.z0, B.z0); A.z1 = Math.max(A.z1, B.z1);
        boxes[b] = boxes[boxes.length - 1];
        boxes.pop();
        merged = true;
      }
    }
  }
  boxes = boxes.map((b) => ({ cx: (b.x0 + b.x1) / 2, cz: (b.z0 + b.z1) / 2, hx: (b.x1 - b.x0) / 2, hz: (b.z1 - b.z0) / 2 }));
  return [...boxes, ...shaped];
}

/**
 * Where the taxi can be, as a signed distance field: `distance(x, z)` is how far (x, z) is from the
 * nearest thing it cannot drive into, negative inside one. Free space is the road corridors (which is
 * what carries it over a bridge) unioned with the open ground — inside the ring road and off the
 * river — less the building boxes. Unions are a smooth max and differences a smooth min, both over
 * `smooth()`, so every corner where two of those meet is rounded and nothing has a crease to catch
 * on. `onRoad(x, z)` is the corridors and the banks' cut corners (the kerb lift), and `inside(x, z)` is `distance >= 0`.
 *
 * @param boxes   `[{ cx, cz, hx, hz, poly? }]` — `buildingBoxes`
 * @param smooth  () => the seams' rounding, in units
 * @param extra   () => one more `{ cx, cz, hx, hz }` box that is solid this frame, or null
 * @param posts   round things it stops on, hard-edged, `[{ x, z, r }]`
 * @param capsules things standing on the road, `[{ ax, az, bx, bz, r, wall }]` — see `distance`
 * @param breakables walls that come down, `{ chunks: [{ cx, cz, hx, hz, alive }], bounds }` — the
 *                 graveyard's (city/graveyard.js `WALL_SMASH`). A length stands in the field while
 *                 `alive`; `breakableAt` says which one a point is up against.
 */
export function createCollider(net = cityNetwork(), boxes = [], smooth = () => WALL_SMOOTH,
  { edgeReach = edgeReachDefault(), posts = [], capsules = [], extra = () => null, breakables = null,
    bridgeWall = () => true } = {}) {
  // The river where it is drawn (`RAIL_WALL`, Tyler 2026-12-24: "keep getting stuck on railings and
  // edges. the collision geo doesn't tightly map to the visual meshes"). `riverBanks()` is the
  // bridges' abutment lines (the bank roads' kerbs, without the sandbar) and a bridge's corridor is its road's half-width, but the embankment walk and
  // each deck's footway run `EMBANK_WALK` = `DECK_OVERHANG` (2.15) further out to a railing — so the
  // walls stood two units inside what the player could see, the walks were solid air, and a car
  // turning onto a bridge met a corner in the middle of the pavement. The water is now the channel
  // between the walks' railings (their inner faces, `RAIL_W / 2` off the line the rail is centred
  // on), less each deck out to its own railing's inner face (centred `RAIL_W` inside `outer`). The
  // walk and the footway are one strip round each bridge corner, as drawn.
  const water = (() => {
    const e = waterEdges();
    if (!e) return null;
    const strips = bridgeLines().map((i) => {
      const sp = bridgeSpan(i);
      return { cx: sp.cx, half: sp.outer - RAIL_W * 1.5 };
    });
    return { z0: e.z0 - RAIL_W / 2, z1: e.z1 + RAIL_W / 2, strips };
  })();
  /** Positive where the railings let the car be: off the channel, or on a deck. */
  const waterFree = (x, z) => {
    // With the sandbar the banks curve (city/sandbar.js): the edge at this x, and the gap to it taken
    // square to the bank rather than straight down z, or a slanting railing would stand off its own line.
    let d;
    if (SANDBAR) {
      const e = shoreAt(x);
      const on = shoreAt(x + 0.25);
      d = Math.max((e.z0 - RAIL_W / 2 - z) / Math.hypot(1, (on.z0 - e.z0) * 4),
        (z - e.z1 - RAIL_W / 2) / Math.hypot(1, (on.z1 - e.z1) * 4));
    } else d = Math.max(water.z0 - z, z - water.z1);
    for (const s of water.strips) d = smax(d, s.half - Math.abs(x - s.cx), RAIL_ROUND);
    return d;
  };
  // The drawbridge's pillars and the ramps up to them (`drawbridgeWalls`), some sixty capsules, measured
  // only from within `WALL_NEAR` of the lot: no road reaches further than that from its own kerb, so past
  // it they could not be the nearest thing.
  const WALL_NEAR = 8;
  const walls = capsules.filter((c) => c.wall);
  const standing = capsules.filter((c) => !c.wall);
  const wallX = walls.flatMap((c) => [c.ax, c.bx]);
  const wallZ = walls.flatMap((c) => [c.az, c.bz]);
  const wallBox = { x0: Math.min(...wallX) - WALL_NEAR, x1: Math.max(...wallX) + WALL_NEAR,
    z0: Math.min(...wallZ) - WALL_NEAR, z1: Math.max(...wallZ) + WALL_NEAR };
  // One segment a street, and a chain of short ones down the Y intersection's arcs: at a chord every
  // `BEND_STEP` the corridor's edge is the drawn kerb to within 0.02.
  const segs = net.edges.flatMap((e) => pieces(e.curve).map(({ p, q }) => (
    { ax: p.x, az: p.z, bx: q.x, bz: q.z, half: e.halfWidth })));
  const x0 = lineX(0);
  const x1 = lineX(GRID_I);
  const z0 = lineZ(0);
  const z1 = lineZ(GRID_J);
  // The island's edge as a rounded rectangle `edgeReach` out from the ring road (`EDGE_REACH`): its
  // centre, half-extents and corner radius. At 0 it is the old square-cornered ring line.
  const ecx = (x0 + x1) / 2;
  const ecz = (z0 + z1) / 2;
  const ehx = (x1 - x0) / 2 + edgeReach;
  const ehz = (z1 - z0) / 2 + edgeReach;
  const er = edgeReach > 0 ? SLAB_RADIUS + edgeReach - SLAB_MARGIN / 2 : 0;
  /** Positive inside the island's edge: how far in. */
  const edge = (x, z) => {
    if (er <= 0) return Math.min(x - x0, x1 - x, z - z0, z1 - z);
    if (fogLineDrawn()) return FOG_LINE_AT + FOG_PAST - readFogMap(x, z);
    const qx = Math.abs(x - ecx) - (ehx - er);
    const qz = Math.abs(z - ecz) - (ehz - er);
    return er - Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) - Math.min(Math.max(qx, qz), 0);
  };
  /** Positive inside a road corridor: how far in from its edge. */
  const road = (x, z) => {
    let best = -Infinity;
    for (const s of segs) {
      const d = s.half - toSegment(x, z, s.ax, s.az, s.bx, s.bz).dist;
      if (d > best) best = d;
    }
    return best;
  };
  function distance(x, z) {
    const k = smooth();
    let ground = edge(x, z);
    const railed = water && bridgeWall();
    const banks = railed ? null : riverBanks();
    if (banks) ground = smin(ground, Math.max(banks.z0 - z, z - banks.z1), k);
    let built = Infinity;
    for (const b of boxes) {
      const d = boxDistance(x, z, b);
      if (d < built) built = d;
    }
    if (built < Infinity) ground = smin(ground, built, k);
    // The posts (the big trees' trunks) go in hard, with no rounding: a smooth min against a circle
    // this small would round it away to nothing, and two trunks a car's width apart blended into
    // one would close the gap between them.
    for (const p of posts) {
      const dx = x - p.x;
      const dz = z - p.z;
      if (Math.abs(dx) > p.r + 4 || Math.abs(dz) > p.r + 4) continue;
      const d = Math.hypot(dx, dz) - p.r;
      if (d < ground) ground = d;
    }
    let free = smax(road(x, z), ground, k);
    // The railings go in after the union and only a little rounded (`RAIL_ROUND`): unioned in with
    // the corridors at `k` the corner between a walk and a deck is filleted half a unit out over the
    // water, which is a car's flank through the railing post.
    if (railed) free = smin(free, waterFree(x, z), RAIL_ROUND);
    // Something that comes and goes — the drawbridge's arms — cut out of everything, road included.
    const gate = extra();
    if (gate) free = smin(free, boxDistance(x, z, gate), k);
    // The capsules (the parked cruiser at the donut shop) stand *on* the road, so they come off
    // after the corridors are unioned in — subtracted inside `ground` like a building, the corridor
    // would hand the space straight back. A capsule rather than a box, and blended over the same
    // `k`, so the car's ends are round and the crevice between it and the kerb or the façade is
    // rounded shut rather than left as a notch to wedge in (Tyler, 2026-12-02: "so if it's boxy, it
    // doesn't get stuck in like a little corner or crevice").
    for (const c of standing) if (!c.open) free = smin(free, capsuleDistance(x, z, c), k);
    // `walls` are drawn to the line they are meant to be, so they join each other hard and the railings as
    // the railings do.
    if (x > wallBox.x0 && x < wallBox.x1 && z > wallBox.z0 && z < wallBox.z1) {
      let ramp = Infinity;
      for (const c of walls) ramp = Math.min(ramp, capsuleDistance(x, z, c));
      free = smin(free, ramp, RAIL_ROUND);
    }
    // The breakable wall, hard-edged like the posts: a smooth min over a length 0.46 thick would
    // round it away, and the edges of a hole are meant to be sharp — the car fits through it or it
    // does not.
    const wall = nearestBreakable(x, z);
    if (wall && wall.d < free) free = wall.d;
    return free;
  }
  /** The standing length of breakable wall nearest (x, z) and how far it is, or null. */
  function nearestBreakable(x, z) {
    if (!breakables) return null;
    const b = breakables.bounds;
    if (x < b.x0 - 4 || x > b.x1 + 4 || z < b.z0 - 4 || z > b.z1 + 4) return null;
    let best = null;
    let d = Infinity;
    for (const c of breakables.chunks) {
      if (!c.alive) continue;
      const e = boxDistance(x, z, c);
      if (e < d) { d = e; best = c; }
    }
    return best ? { chunk: best, d } : null;
  }
  /** The field's outward normal at (x, z), by central differences. */
  function normal(x, z) {
    const e = 0.05;
    const gx = distance(x + e, z) - distance(x - e, z);
    const gz = distance(x, z + e) - distance(x, z - e);
    const l = Math.hypot(gx, gz);
    return l > 1e-9 ? { x: gx / l, z: gz / l } : null;
  }
  /**
   * What the nearest wall at (x, z) is: `'building'`, `'wall'` (a breakable one), `'car'`, `'tree'`, `'river'` or `'edge'` (the
   * island's rim, out in the fog). The sparks want to know: a building or the channel's stone wall throws them, and
   * the rim is an invisible wall in the haze, where a shower off thin air would only point at it.
   */
  function wallKind(x, z) {
    let built = Infinity;
    for (const b of boxes) built = Math.min(built, boxDistance(x, z, b));
    const banks = riverBanks();
    const river = water && bridgeWall() ? waterFree(x, z) : banks ? Math.max(banks.z0 - z, z - banks.z1) : Infinity;
    const rim = edge(x, z);
    let post = Infinity;
    for (const p of posts) post = Math.min(post, Math.hypot(x - p.x, z - p.z) - p.r);
    let cap = Infinity;
    for (const c of capsules) {
      if (c.open) continue;
      const d = capsuleDistance(x, z, c);
      if (c.wall) built = Math.min(built, d);   // the drawbridge's pillars: stone
      else cap = Math.min(cap, d);
    }
    const wall = nearestBreakable(x, z)?.d ?? Infinity;
    if (wall <= post && wall <= built && wall <= cap && wall <= river && wall <= rim) return 'wall';
    if (cap <= post && cap <= built && cap <= river && cap <= rim) return 'car';
    if (post <= built && post <= river && post <= rim) return 'tree';
    if (built <= river && built <= rim) return 'building';
    return river <= rim ? 'river' : 'edge';
  }
  return {
    distance,
    normal,
    wallKind,
    edgeReach,
    onRoad: (x, z) => road(x, z) >= 0 || onCutCorner(x, z) || inBay(x, z),
    /** How far inside a road corridor (x, z) is; negative outside it. */
    roadDepth: (x, z) => road(x, z),
    inside: (x, z) => distance(x, z) >= 0,
    /**
     * The breakable length the body of radius `r` at (x, z) is up against, if the nearest thing it
     * is touching is one: `{ chunk, d }`, else null.
     */
    breakableAt(x, z, r) {
      const wall = nearestBreakable(x, z);
      if (!wall || wall.d >= r) return null;
      // Only if the wall is what the body is on: a length beside a pier, with the pier nearer, is not.
      return wall.d <= distance(x, z) + 1e-6 ? wall : null;
    },
    boxes,
  };
}

/**
 * The old name, for the tools: the corridors and the ground, with `solid` boxes. Kept so a probe that
 * only wants "is this drivable" does not have to know about the field.
 */
export const roadCorridors = (net = cityNetwork(), boxes = []) => createCollider(net, boxes);

/**
 * A ground direction for a screen direction: solve `s = wx·a + wz·b` for the two world axes as the
 * camera draws them. Returns a unit `{ x, z }`, or null for a degenerate projection.
 *
 * `correct` is how much of the camera's tilt to undo, 0..1. At 1 the push is read exactly as the
 * screen draws it. Below that the two axes are inverted as if the camera's vertical squash were
 * partly (at 0, wholly) taken out first — so at 0 the four streets sit on the stick's own diagonals,
 * 45° off each axis, with an even 1° of heading per 1° of thumb all the way round. At 1 the snap
 * window for a street that is drawn 28.6° off horizontal covers thumbs from 16.8° to 44.5°, so the
 * natural 45° push for it lands just outside, and the heading moves 1.83° per thumb degree near
 * horizontal against 0.55° near vertical (Tyler, 2026-11-25, "the steering controls and three-quarter
 * view are still not quite right"). The squash is solved from the two axes themselves — the factor on
 * screen y that makes them perpendicular — so nothing here knows the camera's angle.
 */
export function screenToGround(sx, sy, toScreen, correct = 1) {
  const { a, b } = stickBasis(toScreen, correct);
  const det = a.x * b.y - a.y * b.x;
  if (Math.abs(det) < 1e-9) return null;
  const wx = (sx * b.y - sy * b.x) / det;
  const wz = (a.x * sy - a.y * sx) / det;
  const l = Math.hypot(wx, wz);
  return l > 1e-9 ? { x: wx / l, z: wz / l } : null;
}

/**
 * The camera's vertical squash, from the two ground axes as drawn: the factor on screen y that
 * makes them square again. Two ways to ask, because each goes blind in one of the two views. The ¾
 * diagonal draws the axes mirror images of each other, so their *lengths* already agree and only
 * their angle carries the squash; a view turned square to the streets (the square ¾ debug view this
 * was written for, since removed) draws them along screen x and y, so they are already perpendicular
 * and only their lengths carry it. Whichever is better posed wins.
 */
export function viewSquash(toScreen) {
  const a = toScreen(1, 0);
  const b = toScreen(0, 1);
  const perp = a.x * b.x;
  const len = a.x * a.x - b.x * b.x;
  const s2 = Math.abs(perp) >= Math.abs(len)
    ? -(a.y * b.y) / perp
    : (b.y * b.y - a.y * a.y) / len;
  return Number.isFinite(s2) && s2 > 0 ? Math.sqrt(s2) : null;
}

/** The two world ground axes as the stick reads them: as drawn, less `correct` of the tilt. */
function stickBasis(toScreen, correct = 1) {
  const a = { ...toScreen(1, 0) };
  const b = { ...toScreen(0, 1) };
  const squash = viewSquash(toScreen);
  if (correct < 1 && squash != null) {
    const scale = (1 + (squash - 1) * Math.max(0, correct)) / squash;
    a.y *= scale;
    b.y *= scale;
  }
  return { a, b };
}

/**
 * The inverse of `screenToGround`: the screen direction (unit, y down) that reads back as the
 * heading `yaw` under `correct`. For a control that knows the heading it wants rather than where a
 * thumb is (the keyboard, game/keysteer.js) — `toScreen` alone is off by the tilt correction.
 */
export function headingToStick(yaw, toScreen, correct = 1) {
  const { a, b } = stickBasis(toScreen, correct);
  const wx = Math.cos(yaw);
  const wz = -Math.sin(yaw);
  const sx = wx * a.x + wz * b.x;
  const sy = wx * a.y + wz * b.y;
  const l = Math.hypot(sx, sy) || 1;
  return { x: sx / l, y: sy / l };
}

/**
 * The street a push snaps to, judged on the stick: the street axis whose stick direction (under
 * `correct`) is within `assist` of the push's own angle, or null. Measured here rather than on the
 * ground, every street gets the same width of thumb, centred on where the stick reads it — on the
 * ground the same ±16° covered ~28° of thumb at `correct` 1, lopsided round the street. At
 * `correct` 0 the two agree exactly, so this only changes anything between.
 */
export function stickMagnet(sx, sy, toScreen, correct = 1, assist = ASSIST) {
  const { a, b } = stickBasis(toScreen, correct);
  const thumb = Math.atan2(sy, sx);
  let best = null;
  let bestOff = assist;
  for (let q = 0; q < 4; q++) {
    const yaw = wrap(q * (Math.PI / 2));
    const wx = Math.cos(yaw);
    const wz = -Math.sin(yaw);
    const off = Math.abs(wrap(Math.atan2(wx * a.y + wz * b.y, wx * a.x + wz * b.x) - thumb));
    if (off <= bestOff) { bestOff = off; best = yaw; }
  }
  return best;
}

/** Pull a heading onto the nearest street axis if it is within `ASSIST` of one. */
export function magnet(yaw, assist = ASSIST) {
  const quarter = Math.PI / 2;
  const axis = Math.round(yaw / quarter) * quarter;
  return Math.abs(wrap(yaw - axis)) <= assist ? axis : yaw;
}

/**
 * @param taxi      the traffic model's taxi
 * @param stick     () => `{ dx, dy, len }` in CSS px while the stick is pushed past its dead zone, else null
 * @param toScreen  `(dx, dz) => { x, y }`, a world ground vector in screen pixels
 * @param live      () => boolean — the player has the wheel (not a scripted trip, a menu, a wreck)
 * @param assist    the heading magnet; false drives raw
 * @param boxes     the buildings, `[{ cx, cz, hx, hz }]` — `buildingBoxes` off main.js's height field
 *                  (and the skatepark's ramps, `skateSolids`)
 * @param posts     round things it stops on, `[{ x, z, r }]` — the big trees' trunks, under `?treesway=classic`
 * @param ramps     parked ramps it drives up and off, `[{ x, z, dx, dz, lip, y0, th, laneOff, window, capsule }]`: the
 *                  toe, the way it climbs, the length and height of the lip, how far the lane's centre is
 *                  to the ramp's left, and where past the lip it may land (`rampTruckLaunches`),
 *                  and the one of `capsules` that is the truck, `open` to a taxi lined up on the ramp
 * @param capsules  things on the road it stops on and slides round, `[{ ax, az, bx, bz, r }]` — the
 *                  donut shop's parked cruiser
 * @param breakables a wall that a hard enough hit goes through — the graveyard's, see `createCollider`
 *                  — and `onSmash({ chunk, x, z, dx, dz, into, r })`, called on the hit that does it,
 *                  which knocks the lengths out and answers `{ wrecked }`. A hit straight in at
 *                  `tune.smashV` or more breaks it, and the car keeps `tune.smashKeep` of its speed.
 * @param locoSpeed () => the top speed with Loco held
 * @param locoHeld  () => boolean — Loco is burning. Not `taxi.boost`, which is `isEngaged`
 *                  and stays on through the boost's one-second tail (game/boost.js, BOOST_COOLDOWN):
 *                  that tail is for the rules (a crash still counts as a boosted one), not the speed
 * @param gasHeld   () => boolean — the gas pedal is down (`gasPedal` only; Loco has its own button)
 * @param gear      () => the parts fitted at the garage, as multipliers on `tune` (`gearFor` in
 *                  game/upgrades.js): top speed and pull, whether a drift pays its kick (`kick`), and whether the wheels charge it (`DRIFT_CHARGE`). Kept apart from `tune`
 *                  so the Drive panel's sliders and saved values stay the stock car's
 * @param tune      the live numbers, a `FREE_TUNING` shape (default: a fresh copy of it)
 */
export function createFreeDrive({ taxi, stick: stickIn, toScreen, live, assist = true, net = cityNetwork(),
  boxes = [], posts = [], nudgePosts = [], capsules = [], ramps = [], locoSpeed = () => FREE_LOCO_SPEED, locoHeld = () => taxi.boost, gasHeld = () => false,
  drawbridge = () => null, breakables = null, onSmash = () => ({}), gear = () => STOCK, tune = { ...FREE_TUNING },
  groundAt = () => null,
  // How far past the ring road the island's edge stands; Fare Thieves draws it in (src/thieves/match.js).
  edgeReach,
  nearby = () => [] }) {
  // The drawbridge with its arms down is a wall across the road from arm to arm (`bridgeGate`).
  // Set while the taxi drives through arms it smashed with the leaves flat (`SMASH_FLAT`): the wall
  // is gone for it until it is past the far arm.
  let smashing = null;
  const gateBox = () => {
    const b = tune.bridgeGate ? drawbridge() : null;
    if (!b?.barred || smashing) return null;
    const a = b.arms;
    return { cx: a.cx, cz: (a.z0 + a.z1) / 2, hx: a.half, hz: (a.z1 - a.z0) / 2 };
  };
  const roads = createCollider(net, boxes, () => tune.wallSmooth, { edgeReach, posts, capsules, extra: gateBox, breakables, bridgeWall: () => Boolean(tune.bridgeWall) });
  // Every read of the stick goes through here so the drive recorder (game/driverec.js) can log the
  // raw push the frame actually steered on: `debug.raw`, cleared at the top of each `update`.
  const stick = () => (debug.raw = stickIn());
  const lanes = net.lanes.filter((l) => l.path).flatMap((lane) => {
    const d = net.dirOfLane(lane);
    const node = net.nodeById.get(lane.to);
    // One entry a lane, or one a piece of a bent one, each with the stretch of `s` it covers.
    return pieces(lane.path).map(({ p: p0, q: p1, s0, s1 }) => {
      const l = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
      return { lane, d, i: node.gi, j: node.gj, s0, s1, bent: lane.path.kind !== 'line',
        ax: p0.x, az: p0.z, bx: p1.x, bz: p1.z, tx: (p1.x - p0.x) / l, tz: (p1.z - p0.z) / l };
    });
  });
  const bends = lanes.filter((c) => c.bent);
  /**
   * The street the car is on, as the yaw of the nearest way along it to `heading`: a grid axis, or on
   * one of the Y intersection's arcs the arc's own heading where the car is. Everything that holds or
   * settles a heading asks this; rounding to a quarter turn there pulled the nose at the kerb.
   */
  function streetYaw(heading) {
    let near = null;
    let reach = LANE;
    for (const c of bends) {
      const { dist } = toSegment(x, z, c.ax, c.az, c.bx, c.bz);
      if (dist < reach) { reach = dist; near = c; }
    }
    const quarter = Math.PI / 2;
    if (!near) return Math.round(heading / quarter) * quarter;
    const along = Math.atan2(-near.tz, near.tx);
    return along + Math.round((heading - along) / quarter) * quarter;
  }
  // The paths lane assist follows through a bent junction (`LANE_THROUGH`), one for each lane that
  // carries on through one: a polyline of the lane, the turn and the road beyond, with its arc length.
  const throughs = new Map();
  for (const lane of net.lanes) {
    if (!lane.path || lane.degenerate) continue;
    const turn = throughTurn(net, lane);
    if (!turn) continue;
    const out = net.laneById.get(turn.outLane);
    const pts = [];
    const take = (path, s0, s1) => {
      const n = Math.max(1, Math.ceil((s1 - s0) / 0.5));
      for (let k = pts.length ? 1 : 0; k <= n; k += 1) pts.push(path.at(s0 + ((s1 - s0) * k) / n));
    };
    take(lane.path, 0, lane.path.length);
    const inEnd = pts.length - 1;
    take(turn.path, 0, turn.path.length);
    const outStart = pts.length - 1;
    take(out.path, 0, Math.min(THROUGH_RUN, out.path.length));
    const s = [0];
    for (let k = 1; k < pts.length; k += 1) s.push(s[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
    throughs.set(lane.id, { lane, turn, out, pts, s, inEnd: s[inEnd], outStart: s[outStart] });
  }
  const onBend = () => bends.some((c) => toSegment(x, z, c.ax, c.az, c.bx, c.bz).dist < LANE);
  const settleOn = (heading, reach) => {
    const street = streetYaw(heading);
    return Math.abs(wrap(heading - street)) <= reach ? street : heading;
  };
  let active = false;
  let x = 0;
  let z = 0;
  let yaw = 0;
  // How far the drawn nose is leaning into a sidestep round a column (`nudgeRoundPosts`), radians.
  let lean = 0;
  // Each wheel's own height up the kerb (KERB_TRACK): front-left, front-right, rear-left, rear-right.
  const wheelLift = [0, 0, 0, 0];
  // What a wheel stands on: the road, a kerb, or something the city says is higher (`groundAt`, the
  // skate park's ramps — whichever is higher, so the park's slab edge is a kerb like any other).
  // `onRamp` is set for the wheel just read: it stands on the city's own surface.
  let onRamp = false;
  const liftAt = (px, pz) => {
    const base = roads.onRoad(px, pz) ? 0 : tune.kerbH;
    const g = tune.skateRide ? groundAt(px, pz) : null;
    onRamp = g != null && g > base;
    return g == null ? base : Math.max(base, g);
  };
  // Sideways speed, + to the taxi's left: what the tyres have not yet taken back. And the swing.
  let slip = 0;
  let spin = 0;
  // Where a staged taxi was standing on the frame it was let go, or null. See `begin`.
  let unstagedAt = null;
  let wasStaged = false;
  let stagings = taxi.stagings ?? 0;
  // How long the brake has been held on a stopped (or reversing) car, in seconds. See `update`.
  let reverseClock = 0;
  // Whether a held brake may back the car up yet. Braking a car that is still rolling forward
  // disarms it until the brake or the stick lets go at a standstill (Tyler, 2026-12-03: "it
  // effectively feels like the taxi turns the opposite direction the joystick is pushing"). With
  // `reverseDelay` 0 a hard stop with the stick swung more than `REVERSE_BACK` round — braking into
  // a sharp corner, aiming at the street behind — went straight into reverse on the frame the car
  // stopped, and backing up the stick aims the *tail*, so the nose swung away from the thumb.
  let reverseArmed = true;
  /** The stick pulled back, for reverse (`REVERSE_BACK`): behind the nose, or down in Turn steering. */
  function pulledBack() {
    const raw = stick();
    if (!raw) return false;
    const p = tune.invertSteer ? { ...raw, dx: -raw.dx } : raw;
    if (tune.turnSteer) return p.dy > Math.abs(p.dx);
    const g = screenToGround(p.dx, p.dy, toScreen, tune.stickCorrect);
    return Boolean(g) && Math.abs(wrap(Math.atan2(-g.z, g.x) - taxi.yaw)) > REVERSE_BACK;
  }
  /**
   * The creep off the gas (`CREEP`), u/s: `creep` times how far the stick is pushed. None for a
   * staged taxi (a scene has it), and none for a pull back in Turn steering, where that is the
   * stick asking to reverse and a creep forward would be the opposite. In the ¾ views a push behind
   * the nose creeps forward and round, the way a car turns about.
   */
  function creepWant() {
    if (!(tune.creep > 0) || taxi.staged) return 0;
    const raw = stick();
    if (!raw) return 0;
    if (tune.turnSteer && raw.dy > Math.abs(raw.dx)) return 0;
    return tune.creep * Math.min(1, Math.hypot(raw.dx, raw.dy) / REL_TRAVEL);
  }
  // The drift: on or not, the seconds the stick has not asked for a turn, and the brake's last
  // press — when it went down, and whether it was down last frame. See `update`.
  let drifting = false;
  let unwind = 0;
  let brakeDownAt = -1;
  let brakeWas = false;
  // ...the speed when it went down (`DRIFT_HOLD_MIN`), and when a short tap mid-turn was last let go,
  // -1 for not since: the U-turn's first tap.
  let tapLetGo = -1;
  // The press this drift started on (`brakeDownAt`), -1 for one a tap cannot end (the U-turn's).
  let driftPress = -1;
  let clock = 0;
  // The slide on ice (`driftIce`): the speed at the brake's press, the speed still being given back
  // (0 for none), what a tap still owes the brake, u/s, which way the tail is out (+1 is a turn to the
  // left), and how far the course has still to come round to the stick, radians.
  let pressV = 0;
  let giveBack = 0;
  let tapDebt = 0;
  let iceDir = 0;
  let iceErr = 0;
  // The kick: how far this drift has swung the nose (radians), the kick's speed and seconds left,
  // and the chain — the last kick's tier and the seconds left to start the next drift.
  let swept = 0;
  let kickV = 0;
  let kickLeft = 0;
  // The power slide: seconds charged this drift, on the chrome wheels (`DRIFT_CHARGE`).
  let charge = 0;
  const chargeLevel = () => DRIFT_CHARGE.at.filter((at) => charge >= at).length;
  // Where the last kick ran out on its own (`taxi.travelled`), or null; and whether this crossing has
  // launched already — one crossing, one jump.
  let kickSpentAt = null;
  // Where a drift that had swung far enough to pay last ended on a wall (`taxi.travelled`), or null:
  // the bridge's own railing ends the slide that was carrying the car onto it (`ARCH_ALIGN_SLIDE`).
  let wallSlideAt = null;
  let archLaunched = false;
  // The speed it left the deck at, held through the flight.
  let archV = 0;
  // The parked ramp the taxi is on or flying off: `{ ramp, side, a }`, where on it it was caught.
  let climbing = null;
  let chainTier = 0;
  let chainLapse = 0;
  // How long this drift has been sliding, seconds — the grip curve's clock.
  let driftT = 0;
  // How long it has lasted in all (`DRIFT_HOLD_MAX`), and whether the brake still down is the press that
  // ran one out.
  let driftAge = 0;
  let pressSpent = false;
  // When a drift last kicked on the brake's release with the gas up, -1 once the gas has been touched.
  let paidLetGo = -1;
  // The U-turn: seconds of the half turn left, which way round (+1 left), and when the drift's
  // brake was last let go (-1 while it has not been).
  let uturnLeft = 0;
  let uturnDir = 1;
  // ...and the half turn's angle still to go, radians, which is what ends it now the rate can vary.
  let uturnRest = 0;
  // The turn detent: the street heading it caught (yaw), or null, and which way the corner turned.
  let detentAt = null;
  let detentSign = 1;
  // ...and where the stick was pointing when it caught (yaw).
  let detentStick = 0;
  let driftLetGo = -1;
  // This corner's swing so far, signed (radians), and how long the nose has been still.
  let cornerSwept = 0;
  let cornerQuiet = 0;
  // Whether the body was against a wall last frame, so a hit is reported once, on contact.
  let wallWas = false;
  // What the last frame decided, for the debug overlay (game/drivedebug.js): the push, its heading
  // read exactly as drawn and with the tilt correction, the street it snapped to, the lane road
  // keeping pulled toward and by how much, and the heading it finally steered for. Headings are yaw.
  const debug = { push: null, exact: null, corrected: null, snapped: null, keep: null, target: null,
    turnMode: false, assistRad: ASSIST,
    // The turn detent, for the overlay: the street it holds (yaw or null), the stick heading it
    // caught at, which way the corner turned; the street a swung corner is *waiting* to catch and how
    // far the nose is off it; and the last catch or let-go, stamped with the model's `clock`.
    detentAt: null, detentStick: null, detentSign: 1, detentArmed: null, detentOff: null, detentEvent: null,
    cornerSwept: 0 };
  function dropDetent(why) {
    if (detentAt == null) return;
    detentAt = null;
    debug.detentEvent = { why, t: clock };
  }

  /**
   * Lane assist: a car roughly lined up with a street is drawn into the lane running that way, the
   * way a car's lane-keeping does — hands off, it holds the lane and will not wander onto a kerb or
   * into a wall; with the stick, it is a subtle pull the stick can overpower (Tyler, 2026-11-25:
   * "like there is a subtle magnet that's pulling the car into the lane (so if you don't steer, it
   * won't run up onto a curb or hit a wall)").
   *
   * It aims at the lane's centre `laneLook` seconds of travel ahead — the bend is the angle to that
   * point — so it closes the gap over the same *time* at any speed. The first cut bent the heading
   * by a fixed `roadKeep` radians per unit off centre, which at Loco closed a gap in a tenth of a
   * second, far faster than the nose can swing, and weaved; and it only ran on a heading the street
   * magnet had already snapped exactly onto the street, so with the magnet at 0° it never ran.
   *
   * It works within `laneWindow` of a street's direction and fades out across it: full on the
   * street, nothing at the window's edge, so a deliberate turn passes through it. `laneAssist`
   * scales the whole pull, 0 (off) to 1 (the heading is the aim point's). Only for a lane within
   * `keepReach` of the car, measured square to it, and never more than `keepMax` of bend.
   */
  function laneAssist(heading, speed, fade = true) {
    if (!tune.laneOn || !(tune.laneAssist > 0)) return heading;
    const axis = streetYaw(heading);
    const off = Math.abs(wrap(heading - axis));
    const window = (tune.laneWindow * Math.PI) / 180;
    if (off >= window) return heading;
    const fx = Math.cos(axis);
    const fz = -Math.sin(axis);
    let best = null;
    for (const c of lanes) {
      if (fx * c.tx + fz * c.tz < 0.95) continue;
      // Square to the lane's line (left of travel is +), and how far past either end of it — through
      // a junction box the lane carrying on is still the one to keep to.
      const lat = (x - c.ax) * c.tz - (z - c.az) * c.tx;
      const len = Math.hypot(c.bx - c.ax, c.bz - c.az);
      const along = (x - c.ax) * c.tx + (z - c.az) * c.tz;
      const past = Math.max(0, -along, along - len);
      if (Math.abs(lat) > tune.keepReach || past > tune.keepReach) continue;
      const score = Math.abs(lat) + past;
      if (!best || score < best.score) best = { lat, score, c };
    }
    if (!best) return heading;
    const cap = ((fade && tune.keepHeld ? Math.min(tune.keepMax, tune.keepHeld) : tune.keepMax) * Math.PI) / 180;
    // The aim point: on the lane's centre, this far ahead, never nearer than a car and a half. Left of
    // the centre is a turn to the right, which is -yaw.
    const ahead = Math.max(5, Math.abs(speed) * tune.laneLook);
    const aim = axis - Math.max(-cap, Math.min(cap, Math.atan2(best.lat, ahead)));
    // The fade is for a stick turning out of the lane on purpose; hands off there is no purpose to
    // let through, and fading on the car's own heading only weakened the pull back while the nose
    // was swinging across — 0.9 units of overshoot from a three-unit start at Loco.
    const share = Math.min(1, tune.laneAssist) * (fade ? 1 - off / window : 1) * laneEase;
    const out = wrap(heading + wrap(aim - heading) * share);
    debug.keep = { ax: best.c.ax, az: best.c.az, bx: best.c.bx, bz: best.c.bz, lat: best.lat,
      bend: wrap(out - heading), share };
    return out;
  }

  /**
   * Hands off through a bent junction (`LANE_THROUGH`): the heading that follows the held path, or
   * null. Picks one up from a lane the car is on and lined up with, within `THROUGH_PICK` of its end.
   */
  let through = null;
  function nearestOn(path, from = 0) {
    let best = null;
    for (let k = from; k < path.pts.length - 1; k += 1) {
      const a = path.pts[k];
      const b = path.pts[k + 1];
      const seg = toSegment(x, z, a.x, a.z, b.x, b.z);
      if (!best || seg.dist < best.dist) {
        const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const tx = (b.x - a.x) / l;
        const tz = (b.z - a.z) / l;
        const along = Math.max(0, Math.min(l, (x - a.x) * tx + (z - a.z) * tz));
        best = { dist: seg.dist, k, s: path.s[k] + along, tx, tz, lat: (x - a.x) * tz - (z - a.z) * tx };
      }
    }
    return best;
  }
  function pointAt(path, s) {
    const { pts, s: ss } = path;
    // Past the end, on along its last piece: the V's stem is 5.9 units long, and an aim parked on the
    // path's last point swung a Loco car round through 160° to reach it once it had gone by.
    const end = ss.length - 1;
    if (s >= ss[end]) {
      const a = pts[end - 1];
      const b = pts[end];
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return { x: b.x + ((b.x - a.x) / l) * (s - ss[end]), z: b.z + ((b.z - a.z) / l) * (s - ss[end]) };
    }
    let k = 0;
    while (k < ss.length - 2 && ss[k + 1] < s) k += 1;
    const u = (s - ss[k]) / Math.max(1e-6, ss[k + 1] - ss[k]);
    return { x: pts[k].x + (pts[k + 1].x - pts[k].x) * u, z: pts[k].z + (pts[k + 1].z - pts[k].z) * u };
  }
  function followThrough(speed) {
    if (!tune.laneThrough || !tune.laneOn || !(tune.laneAssist > 0) || !throughs.size) { through = null; return null; }
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    if (!through) {
      // On a lane, lined up with it (within `laneWindow`), that carries on through a bent junction.
      const cos = Math.cos((tune.laneWindow * Math.PI) / 180);
      let best = null;
      for (const c of lanes) {
        if (!throughs.has(c.lane.id) || fx * c.tx + fz * c.tz < cos) continue;
        const lat = (x - c.ax) * c.tz - (z - c.az) * c.tx;
        const len = Math.hypot(c.bx - c.ax, c.bz - c.az);
        const along = (x - c.ax) * c.tx + (z - c.az) * c.tz;
        if (Math.abs(lat) > LANE * 1.5 || along < -0.5 || along > len + 0.5) continue;
        if (!best || Math.abs(lat) < Math.abs(best.lat)) best = { lat, c, s: c.s0 + Math.max(0, Math.min(len, along)) };
      }
      if (!best) return null;
      const path = throughs.get(best.c.lane.id);
      if (path.inEnd - best.s > THROUGH_PICK) return null;
      through = { id: best.c.lane.id, k: 0 };
    }
    const path = throughs.get(through.id);
    const near = path && nearestOn(path, Math.max(0, through.k - 4));
    if (!near || near.dist > tune.keepReach) { through = null; return null; }
    through.k = near.k;
    // Done: down the far road and square to it; lane assist has it from here.
    const outYaw = Math.atan2(-near.tz, near.tx);
    const last = path.s[path.s.length - 1];
    const square = Math.abs(wrap(yaw - outYaw)) < 0.15;
    if ((near.s > Math.min(path.outStart + THROUGH_DONE, last - 1) && square) || near.s >= last - 0.5) { through = null; return null; }
    const aim = pointAt(path, near.s + Math.max(5, Math.abs(speed) * THROUGH_LOOK));
    const heading = Math.atan2(-(aim.z - z), aim.x - x);
    debug.keep = { ax: x, az: z, bx: aim.x, bz: aim.z, lat: near.lat, bend: wrap(heading - yaw), share: 1, through: through.id };
    return heading;
  }

  /**
   * The corner pilot (`PILOT_*`): for a stick asking for a street the car is turning onto, the
   * heading that takes it onto that street's lane on an arc, and the most speed that arc allows —
   * `{ heading, vmax, hold }` — or null when it has nothing to say. `hold`: the arc would go through
   * a wall from here, so the heading is the street the car is on until it opens.
   */
  let pilotWant = null;
  // The turn in progress (`PILOT_DONE`): the street it chose and how long it has run, or null.
  let pilotTurn = null;
  // A turnaround flick in progress (`PILOT_SAFE`): no pilot until the stick comes back to centre.
  let pilotVeto = false;
  let stickWas = false;
  // The heading the car had when the stick was pushed, or when the last pilot turn was done; and what
  // that push has been read as (`REVERSE_HYST`): 'back', 'side' or null.
  let pushYaw = 0;
  // Where the stick was when the nose settled on a street other than `pushYaw`'s (`PUSH_SETTLED`).
  let settledStick = null;
  // Where the thumb is resting and for how long, and the side street the push was read as (`onePush`).
  let restAt = null;
  let restT = 0;
  let pushSide = 0;
  let pushPick = null;
  // The pilot is cutting across open ground (`CUT_FROM`): a river bank stays shut to it, and the cut runs on.
  let cutting = false;
  // The turn a push is for: which way round, and the stick heading that asked for it; how long a push
  // against it has been held; and the way round a thumb back from a flick is carrying on (`FLICK_TIME`).
  let turnDir = 0;
  let turnStick = null;
  let turnAge = 0;
  let flickT = 0;
  let carryOn = 0;
  // A thumb rolled round the rim (`ROLL_RIM`): where it and the nose were last frame, how far round it is
  // from the nose the way it was led there, how far it has rolled, and the way the turn it leads is going, 0 for none.
  let rollStick = null;
  let rollYaw = 0;
  let rollErr = 0;
  let rollArc = 0;
  let rolled = 0;
  // The street a push was turning for while the pilot left the steering to it (`PILOT_LESS`): let go
  // mid-swing, the pilot finishes onto it as it would a turn it had flown. Without it, a push the
  // pilot never had to touch was let go with the nose halfway round and nothing finished it — at
  // 0.6s, 477 of 1,296 scripted turns touched a wall against 403 for the pilot that flies them all
  // (405 with this).
  let pilotDeferred = null;
  // Lane assist's share coming back after a pilot turn or a slide (`LANE_SETTLE`), 0 → 1 over
  // `PILOT_EASE`; 1 when neither has run.
  let laneEase = 1;
  // Pass assist: the pass being flown, and the thumb's trip off the street that may turn out to be a flick.
  let pass = null;
  let flicked = null;
  /** Up against a wall since the last contact (`wallHold`). */
  let against = false;
  /** The stick that was pushed straight into it, or null: held until clear, so the wall's own corner does not turn the nose. */
  let squareOn = null;
  /**
   * The opening the pilot flies down the exit street (`PILOT_RUN`): an offset from lane piece `c`'s
   * line toward the centreline (0, the road's lane offset, or twice it), and what it made of each, for
   * the overlay. `want` is the exit street's yaw.
   */
  function chooseOpening(c, speed, along, look) {
    const all = nearby();
    const prev = pilotTurn?.offset ?? 0;
    // Choosing the line to start on (`pilotNear`) needs the lines even on an empty street.
    const near = tune.pilotLess && tune.pilotNear && !pilotTurn;
    if (!all.length && prev === 0 && !near) return { offset: 0, cands: null, blocker: null };
    const e = c.lane.edge;
    const lo = e.laneOffset ?? LANE;
    // Divided (the median sits between the lanes) or one-way: its own lane is the only one.
    const offsets = e.oneway || lo > LANE + 1e-6 ? [0] : [0, lo, 2 * lo];
    // Left of travel, which is toward the centreline: traffic keeps right.
    const nx = c.tz;
    const nz = -c.tx;
    const see = [];
    for (let idx = 0; idx < all.length; idx++) {
      const car = all[idx];
      if (!car || car.crashed || car === taxi) continue;
      if (Math.abs(car.x - x) > PILOT_SEE || Math.abs(car.z - z) > PILOT_SEE) continue;
      const fx = Math.cos(car.yaw);
      const fz = -Math.sin(car.yaw);
      const len = (car.len ?? (car.isTruck ? TRUCK_LEN : CAR_LEN)) / 2 + PILOT_BODY_HALF_LEN + PILOT_CLEAR;
      const w = (car.w ?? (car.isTruck ? TRUCK_W : CAR_W)) / 2 + PILOT_BODY_HALF_W + PILOT_CLEAR;
      const rx = x - car.x;
      const rz = z - car.z;
      const side0 = Math.abs(rx * fz - rz * fx);
      // Already alongside it, inside its envelope but clear of its body sideways: only a line that
      // closes on it counts, or a car being passed blocks every line from the taxi's own position, the
      // one going round it too. Not a car dead ahead in the same lane: that one blocks as before
      // (counted from beside, a car 2.3 units in front read every line that leaves its lane as clear).
      const along0 = Math.abs(rx * fx + rz * fz);
      const beside = along0 < len && side0 < w && side0 > w - PILOT_CLEAR - PILOT_BESIDE;
      see.push({ car, idx, fx, fz, v: car.v ?? 0, len, w, side0: beside ? side0 : Infinity });
    }
    const R = tune.bodyR + 0.15;
    const pace = Math.max(speed, PILOT_MIN_V);
    const cands = offsets.map((off) => {
      const ax = c.ax + nx * off + c.tx * (along + look);
      const az = c.az + nz * off + c.tz * (along + look);
      const dx = ax - x;
      const dz = az - z;
      const d = Math.hypot(dx, dz) || 1e-6;
      let blocker = null;
      let blockerIdx = null;
      let wall = false;
      let at = Infinity;
      for (let s = 0.5; s <= d + PILOT_RUN && !blocker && !wall; s += 0.5) {
        const px = s <= d ? x + (dx * s) / d : ax + c.tx * (s - d);
        const pz = s <= d ? z + (dz * s) / d : az + c.tz * (s - d);
        // The collider: not asked of its own lane, which is the turn as it always was.
        if (off !== 0 && s > 2 && roads.distance(px, pz) < R) { wall = true; at = s; break; }
        const t = s / pace;
        for (const o of see) {
          const rx = px - (o.car.x + o.fx * o.v * t);
          const rz = pz - (o.car.z + o.fz * o.v * t);
          const side = Math.abs(rx * o.fz - rz * o.fx);
          if (Math.abs(rx * o.fx + rz * o.fz) < o.len && side < o.w && side < o.side0 - 1e-3) { blocker = o.car; blockerIdx = o.idx; at = s; break; }
        }
      }
      return { off, ok: !blocker && !wall, blocker, blockerIdx, wall, at,
        line: { ax: c.ax + nx * off, az: c.az + nz * off, bx: c.bx + nx * off, bz: c.bz + nz * off } };
    });
    // Its own lane first; a line it is already on is kept while it stays clear, so the choice does not
    // flicker as the car comes round. Back to its own lane is `PILOT_PAST`'s business, not this one's.
    // With none clear: the line it is already committed to, or its own lane, and the speed and the
    // dodge are the player's. Committed matters on a tight gap: the nose swinging onto the line clips a
    // car's margin for a few frames, and dropping back to its own lane then drove into the stopped car
    // it had been threading past (-1.3 clear). Holding whichever line stayed clear *furthest* instead
    // swung it out into the oncoming lane, the one line that had never been open.
    const keep = cands.find((k) => k.off === prev && k.ok && prev !== 0);
    // Starting out, the open line nearest where the car is across the exit street (`pilotNear`): a
    // left turn crossing to the far lane is what swung the nose past the street.
    const lat = (x - c.ax) * nx + (z - c.az) * nz;
    const nearest = near ? cands.filter((k) => k.ok).sort((a, b) => Math.abs(a.off - lat) - Math.abs(b.off - lat))[0] : null;
    const pick = nearest ?? keep ?? cands.find((k) => k.ok) ?? cands.find((k) => k.off === prev) ?? cands[0];
    return { offset: pick.off, cands, blocker: pick.off === 0 ? null : cands[0].blockerIdx };
  }
  /**
   * Where the corner pilot takes the way to be shut: a wall, or the strip of riverwalk or park beside a
   * bridge (`BANK_LAND`). That strip is open ground to drive on, but it goes nowhere except the railing,
   * and a push toward the river with a bridge in reach means the bridge: read as open, the pilot stood
   * aside on a push 16 units short of one and the taxi stopped on the walk (4 of 10 of steer.mjs's turns
   * touched a wall, against none on the straight river). The line is where the old channel's railing
   * stood. Not for a car already on the strip, which is there because the player drove it there, unless the
   * pilot is flying it over (`cutAcross`): let go halfway, the push runs it into the railing.
   */
  const strip = SANDBAR ? riverRoadKerbs() : null;
  const stripAt = (px, pz, r) => strip && pz > strip.z0 + DECK_OVERHANG - r && pz < strip.z1 - DECK_OVERHANG + r
    && !bridgeLines().some((i) => { const s = bridgeSpan(i); return Math.abs(px - s.cx) < s.outer - r; });
  const shut = (px, pz, r) => roads.distance(px, pz) < r || (stripAt(px, pz, r) && (cutting || !stripAt(x, z, r)));
  /**
   * The player's own steering is safe without the pilot (`PILOT_LESS`): the path the car drives if it
   * is left to swing toward `stickYaw` at `rate` (its turn rate now) stays clear of walls and of
   * traffic for `PILOT_OWN_T` seconds. Not the straight line down the stick that the hold below asks
   * about: that line leaves the car where it is, and a car 12 units into the exit street was never on
   * it, so the pilot stood aside and let the taxi drive into the back of it.
   */
  function ownPathOpen(stickYaw, speed, rate, want = null) {
    const R = tune.bodyR + 0.15;
    const step = 0.05;
    const pace = Math.max(speed, PILOT_MIN_V);
    const cars = [];
    for (const car of nearby()) {
      if (!car || car.crashed || car === taxi) continue;
      if (Math.abs(car.x - x) > PILOT_SEE || Math.abs(car.z - z) > PILOT_SEE) continue;
      cars.push({ car, fx: Math.cos(car.yaw), fz: -Math.sin(car.yaw), v: car.v ?? 0,
        len: (car.len ?? (car.isTruck ? TRUCK_LEN : CAR_LEN)) / 2 + PILOT_BODY_HALF_LEN + PILOT_CLEAR,
        w: (car.w ?? (car.isTruck ? TRUCK_W : CAR_W)) / 2 + PILOT_BODY_HALF_W + PILOT_CLEAR });
    }
    let px = x;
    let pz = z;
    let th = yaw;
    // Walls `PILOT_OWN_T` out; traffic as far as the opening looks (a second of travel and `PILOT_RUN`):
    // a car stopped 18 units into the exit street was only in reach once the turn was over, when the
    // pilot no longer starts one.
    const carT = cars.length ? Math.max(PILOT_OWN_T, PILOT_LOOK + PILOT_RUN / pace) : PILOT_OWN_T;
    // ...and where the swing comes round (`PILOT_LAND`): on a lane's line, either way, or the pilot
    // flies it. Clear of walls is not enough on its own — at Loco the stick's own swing is wide enough
    // to come round past the oncoming lane against the far kerb, and a held stick then keeps it there
    // (lane assist is a pull the stick overpowers): 210 of 1,296 scripted turns ended off the street.
    let landed = want == null;
    const end = Math.max(carT, PILOT_LAND_T);
    for (let t = step; t <= end + 1e-9; t += step) {
      th += Math.max(-rate * step, Math.min(rate * step, wrap(stickYaw - th)));
      px += Math.cos(th) * pace * step;
      pz -= Math.sin(th) * pace * step;
      if (t <= PILOT_OWN_T + 1e-9 && shut(px, pz, R)) return false;
      if (!landed && Math.abs(wrap(th - want)) < PILOT_LAND_DEG) {
        const fx = Math.cos(want);
        const fz = -Math.sin(want);
        let near = Infinity;
        for (const c of lanes) {
          if (Math.abs(fx * c.tx + fz * c.tz) < 0.95) continue;
          near = Math.min(near, Math.abs((px - c.ax) * c.tz - (pz - c.az) * c.tx));
        }
        if (near > PILOT_LAND) return false;
        landed = true;
      }
      if (landed && t > carT) break;
      for (const o of cars) {
        const rx = px - (o.car.x + o.fx * o.v * t);
        const rz = pz - (o.car.z + o.fz * o.v * t);
        if (Math.abs(rx * o.fx + rz * o.fz) < o.len && Math.abs(rx * o.fz - rz * o.fx) < o.w) return false;
      }
    }
    return landed;
  }
  /** The straight lane the taxi is driving down, as an index, or -1. */
  function laneUnder() {
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    let at = -1;
    let near = LANE;
    for (let i = 0; i < lanes.length; i++) {
      const c = lanes[i];
      if (c.bent || fx * c.tx + fz * c.tz < 0.9) continue;
      // On through a junction box, where there is no lane, it is still the one behind or in front.
      const t = (x - c.ax) * c.tx + (z - c.az) * c.tz;
      const past = Math.max(0, -t, t - Math.hypot(c.bx - c.ax, c.bz - c.az));
      const off = Math.abs((x - c.ax) * c.tz - (z - c.az) * c.tx);
      if (past < PASS_GAP && off + past / 10 < near) { near = off + past / 10; at = i; }
    }
    return at;
  }
  /** Where `o` is down lane `c` from the taxi, and off its line, left of travel +. */
  const ahead = (o, c) => (o.x - x) * c.tx + (o.z - z) * c.tz;
  const aside = (o, c) => (o.x - c.ax) * c.tz - (o.z - c.az) * c.tx;
  const halfLen = (car) => (car.len ?? (car.isTruck ? TRUCK_LEN : CAR_LEN)) / 2;
  const halfW = (car) => (car.w ?? (car.isTruck ? TRUCK_W : CAR_W)) / 2;
  /** The nearest car in lane `c`'s own line between `from` and `to` ahead, as an index, or -1. */
  function carInLane(c, from, to) {
    const all = nearby();
    let at = -1;
    let near = to;
    for (let i = 0; i < all.length; i++) {
      const car = all[i];
      if (!car || car === taxi || car.crashed) continue;
      const a = ahead(car, c);
      if (a <= from || a >= near || Math.abs(aside(car, c)) > halfW(car) + PILOT_BODY_HALF_W) continue;
      near = a;
      at = i;
    }
    return at;
  }
  /** A pass of car `idx` down lane `li`, on `side` (+1 left), or null if the way round it is shut. */
  function planPass(li, idx, side, speed) {
    const c = lanes[li];
    const all = nearby();
    const lead = all[idx];
    const leadV = (Math.cos(lead.yaw) * c.tx - Math.sin(lead.yaw) * c.tz) * (lead.v ?? 0);
    if (speed - leadV < 1.5) return null;
    const off = aside(lead, c) + side * (halfW(lead) + PILOT_BODY_HALF_W + PASS_ROOM);
    const long = halfLen(lead) + PILOT_BODY_HALF_LEN;
    // Walked at today's speeds until it is by: walls for the first second and a half, cars all the way.
    const by = (ahead(lead, c) + long) / (speed - leadV);
    const from = aside({ x, z }, c);
    for (let t = 0; t <= by; t += 0.05) {
      const lat = from + (off - from) * Math.min(1, t / (PASS_LOOK * 1.5));
      const s = speed * t;
      const px = x + c.tx * s + c.tz * (lat - from);
      const pz = z + c.tz * s - c.tx * (lat - from);
      if (t <= 1.5 && roads.distance(px, pz) < tune.bodyR) return null;
      for (let i = 0; i < all.length; i++) {
        const car = all[i];
        if (!car || car === taxi || car.crashed || i === idx) continue;
        const cx = car.x + Math.cos(car.yaw) * (car.v ?? 0) * t - px;
        const cz = car.z - Math.sin(car.yaw) * (car.v ?? 0) * t - pz;
        if (Math.abs(cx * c.tx + cz * c.tz) < halfLen(car) + PILOT_BODY_HALF_LEN
          && Math.abs(cx * c.tz - cz * c.tx) < halfW(car) + PILOT_BODY_HALF_W) return null;
      }
    }
    return { li, idx, x: lead.x, z: lead.z, side, off, back: false, hard: 0 };
  }
  /** The car being passed, or null once it has gone or its place in the list has (as `avoidedCar`). */
  function passedCar() {
    const car = nearby()[pass.idx];
    if (!car || Math.hypot(car.x - pass.x, car.z - pass.z) > 6) return null;
    pass.x = car.x;
    pass.z = car.z;
    return car;
  }
  /** Pass assist (`PASS_STILL`): the heading of the pass under way with the thumb at `thumb`, or null. */
  function passAssist(thumb, speed, dt) {
    if (!tune.passAssist || speed < PASS_MIN_V) { pass = null; flicked = null; return null; }
    const li = pass?.li ?? flicked?.li ?? laneUnder();
    if (li < 0) { flicked = null; return null; }
    const c = lanes[li];
    const axis = Math.atan2(-c.tz, c.tx);
    const rel = thumb == null ? 0 : wrap(thumb - axis);
    const side = Math.abs(rel) < PASS_STILL ? 0 : Math.sign(rel);
    // A trip off the street: a new one only from the street, or a thumb just landed.
    let ask = 0;
    if (flicked && flicked.side !== side) {
      if (!flicked.spent && flicked.t <= PASS_FLICK && !pilotTurn && pilotDeferred == null) ask = flicked.side;
      flicked = null;
    }
    if (side) {
      if (!flicked) flicked = { li, side, t: 0, rel, spent: false };
      flicked.t += dt;
      if (!flicked.spent && flicked.t >= PASS_REST && Math.abs(rel) <= PASS_SOFT && Math.abs(rel - flicked.rel) < 0.06) ask ||= side;
      if (flicked.t > PASS_FLICK && Math.abs(rel) > PASS_SOFT) flicked.spent = true;
      flicked.rel = rel;
    }
    if (ask && !pass) {
      const idx = carInLane(c, 0, PASS_SEE + speed * PASS_SEE_T);
      if (idx >= 0) pass = planPass(li, idx, ask, speed);
      if (flicked) flicked.spent = true;
    }
    if (!pass) return null;
    pass.hard = Math.abs(rel) > PASS_BREAK ? pass.hard + dt : 0;
    if (pass.hard > PASS_BREAK_T) { pass = null; return null; }
    const lead = pass.back ? null : passedCar();
    if (!pass.back) {
      const clear = lead ? halfLen(lead) + PILOT_BODY_HALF_LEN + PASS_AHEAD : 0;
      // By it, or it has pulled away: on round the next one if that is as near, else home. A thumb still
      // held out keeps the taxi out.
      if (!lead || ahead(lead, c) < -clear || ahead(lead, c) > PASS_SEE + speed * PASS_SEE_T + 6) {
        const next = carInLane(c, -clear, PASS_SEE + speed * 0.3);
        const on = next >= 0 ? planPass(li, next, pass.side, speed) : null;
        if (on) pass = { ...on, hard: pass.hard };
        else if (side !== pass.side) pass.back = true;
      }
    }
    const to = (pass.back ? 0 : pass.off) - aside({ x, z }, c);
    if (pass.back && Math.abs(to) < 0.4 && Math.abs(wrap(yaw - axis)) < 0.1) { pass = null; return null; }
    // Quicker with the car close: out by the time the taxi is on it.
    const gap = lead ? ahead(lead, c) - halfLen(lead) - PILOT_BODY_HALF_LEN : Infinity;
    const run = Math.max(PASS_NEAR, speed * PASS_LOOK);
    const lean = Math.atan2(to, gap > -1 ? Math.min(run, Math.max(PASS_TIGHT, gap * 0.6)) : run);
    return wrap(axis + Math.max(-PASS_LEAN, Math.min(PASS_LEAN, lean)));
  }
  /** The stick's own line, `PILOT_OWN` seconds of it (`PILOT_OWN_MIN` at least), is clear of walls. */
  function ownLineOpen(stickYaw, speed) {
    const R = tune.bodyR + 0.15;
    const own = Math.max(PILOT_OWN_MIN, speed * PILOT_OWN);
    const ox = Math.cos(stickYaw);
    const oz = -Math.sin(stickYaw);
    for (let a = 0.5; a <= own; a += 0.5) if (shut(x + ox * a, z + oz * a, R)) return false;
    return true;
  }
  /** `ownLineOpen` with a river bank as the open ground it is. */
  function openGround(stickYaw, speed) {
    const own = Math.max(PILOT_OWN_MIN, speed * PILOT_OWN);
    for (let a = 0.5; a <= own; a += 0.5) if (roads.distance(x + Math.cos(stickYaw) * a, z - Math.sin(stickYaw) * a) < tune.bodyR + 0.15) return false;
    return true;
  }
  /** The nearest straight lane piece running `yaw` within `PILOT_REACH`, or null. */
  function laneToward(yaw) {
    const wx = Math.cos(yaw);
    const wz = -Math.sin(yaw);
    let best = null;
    for (let i = 0; i < lanes.length; i++) {
      const c = lanes[i];
      if (c.bent || wx * c.tx + wz * c.tz < 0.95) continue;
      const { dist } = toSegment(x, z, c.ax, c.az, c.bx, c.bz);
      if (dist > PILOT_REACH) continue;
      if (!best || dist < best.dist) best = { dist, c, i };
    }
    return best;
  }
  /**
   * Favour the corner (`REVERSE_HYST`): the stick heading `t`, or the side street it is nearer when it
   * is not clearly backward of the way the car was going when the push started and that street is
   * reachable. Ahead of the side streets it is left alone.
   */
  function favourCorner(t) {
    if (tune.onePush && settledStick != null) {
      if (pushPick === 'side') { debug.favoured = pushSide; return pushSide; }
      if (pushPick == null && Math.abs(wrap(t - yaw)) < PUSH_SETTLED) pushPick = 'stick';
      if (pushPick === 'stick') return t;
    }
    const axis = streetYaw(pushYaw);
    const rel = wrap(t - axis);
    if (Math.abs(rel) <= Math.PI / 2) { pushPick = null; return t; }
    const back = Math.abs(wrap(rel - Math.PI));
    const cone = (tune.reverseCone * Math.PI) / 180 + (pushPick === 'back' ? REVERSE_HYST : 0);
    if (back <= cone) { pushPick = 'back'; return t; }
    const side = wrap(axis + Math.sign(rel) * (Math.PI / 2));
    if (!laneToward(side)) { pushPick = null; return t; }
    pushPick = 'side';
    pushSide = side;
    debug.favoured = side;
    return side;
  }
  /** Follow the thumb round the rim, `len` out at the stick heading `t` (`ROLL_RIM`). */
  function followRoll(t, len) {
    if (!tune.thumbRoll) return;
    const moved = rollStick == null ? 0 : wrap(t - rollStick);
    rollErr += moved - wrap(yaw - rollYaw);
    rollArc += moved;
    if (rollStick == null || len < ROLL_RIM || Math.abs(moved) > ROLL_JUMP || Math.abs(rollErr) > 1.9 * Math.PI) {
      rollErr = wrap(t - yaw);
      rollArc = 0;
    }
    rollStick = t;
    rollYaw = yaw;
    rolled = cornerSwept * rollErr > 0 && Math.abs(cornerSwept) >= FLICK_SWEPT && rollArc * rollErr > 0 && Math.abs(rollArc) > PUSH_MOVED
      ? Math.sign(rollErr) : 0;
  }
  function endFlick() { turnDir = 0; turnStick = null; turnAge = 0; flickT = 0; carryOn = 0; }
  /** Follow the turn the stick heading `t` is for, and a flick against it (`FLICK_TIME`). */
  function flickTurn(t, dt) {
    if (!tune.flick) return;
    const off = wrap(t - yaw);
    if (carryOn) {
      if (Math.abs(wrap(t - turnStick)) > FLICK_BACK + PUSH_STILL || (off * carryOn > 0 && Math.abs(off) < Math.PI / 2)) carryOn = 0;
      return;
    }
    if (flickT > 0) {
      if (Math.abs(wrap(t - turnStick)) < FLICK_BACK && rolled !== -turnDir) { carryOn = turnDir; flickT = 0; return; }
      flickT += dt;
      if (flickT > FLICK_TIME) endFlick();
      return;
    }
    if (Math.abs(cornerSwept) >= FLICK_SWEPT && off * cornerSwept > 0) {
      turnDir = Math.sign(cornerSwept);
      turnStick = t;
      turnAge = 0;
    } else if (turnStick != null && off * turnDir < 0 && Math.abs(wrap(t - turnStick)) > FLICK_BACK) flickT = dt;
    else if ((turnAge += dt) > FLICK_GAP) endFlick();
  }
  /**
   * A turn under way may carry on (`PILOT_SAFE`): the arc the car will fly toward the aim point
   * (dx, dz, d from the car) is clear of everything for `PILOT_SAFE` seconds of travel, and, hands off,
   * so is the straight line to the point. Against the body itself, not the `+ 0.15` the start test
   * keeps: this one ends a turn, and a scrape along a kerb is not worth letting go of it for.
   */
  function pathClear(dx, dz, d, speed, handsOff) {
    const R = tune.bodyR;
    const alpha = wrap(Math.atan2(-dz, dx) - yaw);
    // Pure pursuit's circle through the point, tangent to the heading: curvature 2 sin α / d.
    const k = (2 * Math.sin(alpha)) / Math.max(d, 1e-6);
    const run = Math.max(3, speed * PILOT_SAFE);
    let px = x;
    let pz = z;
    let th = yaw;
    for (let s = 0.5; s <= run; s += 0.5) {
      th += k * 0.5;
      px += Math.cos(th) * 0.5;
      pz -= Math.sin(th) * 0.5;
      if (roads.distance(px, pz) < R) return false;
    }
    if (handsOff) {
      for (let a = 0.5; a < d; a += 0.5) if (roads.distance(x + (dx * a) / d, z + (dz * a) / d) < R) return false;
    }
    return true;
  }
  // The car a turn went round, as plain data — its index in `nearby()` and where it was — never the
  // car itself: `state()` structuredClones `pilotTurn`, and a live car carries its lane's path
  // closures, so a recorder keyframe taken mid-dodge threw a DataCloneError out of the frame loop.
  // The position is the guard against the index being handed to another car between frames.
  function avoidRef(idx) {
    const car = idx == null ? null : nearby()[idx];
    return car ? { idx, x: car.x, z: car.z } : null;
  }
  function avoidedCar() {
    const ref = pilotTurn?.avoid;
    const car = ref ? nearby()[ref.idx] : null;
    if (!car || Math.hypot(car.x - ref.x, car.z - ref.z) > 6) return null;
    ref.x = car.x;
    ref.z = car.z;
    return car;
  }
  function endPilotTurn() {
    if (pilotTurn) laneEase = 0;
    pilotTurn = null;
  }
  /**
   * The way over open ground (`CUT_FROM`) onto the nearest street ahead running `want`:
   * `{ x, z, heading, lane }`, or null.
   */
  function cutAcross(want, look, R) {
    const wx = Math.cos(want);
    const wz = -Math.sin(want);
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    let c = null;
    let near = CUT_REACH;
    for (const k of lanes) {
      if (k.bent || wx * k.tx + wz * k.tz < 0.95) continue;
      // The lane's line: how far off it the taxi is, and whether that is ahead of it.
      const off = (k.ax - x) * k.tz - (k.az - z) * k.tx;
      if ((off * k.tz) * fx - (off * k.tx) * fz <= 0 || Math.abs(off) >= near) continue;
      const s = (x - k.ax) * k.tx + (z - k.az) * k.tz;
      const len = Math.hypot(k.bx - k.ax, k.bz - k.az);
      if (s > len || s < -look) continue;
      near = Math.abs(off);
      c = k;
    }
    if (!c) return null;
    const along = Math.max(0, (x - c.ax) * c.tx + (z - c.az) * c.tz);
    for (let l = look - CUT_STEP; l > 0; l -= CUT_STEP) {
      const px = c.ax + c.tx * (along + l);
      const pz = c.az + c.tz * (along + l);
      const dx = px - x;
      const dz = pz - z;
      const d = Math.hypot(dx, dz);
      const heading = Math.atan2(-dz, dx);
      if (!cutting && Math.abs(wrap(heading - yaw)) < CUT_FROM) return null;
      let open = true;
      let ground = 0;
      for (let a = 0.5; a < d && open; a += 0.5) {
        const qx = x + (dx * a) / d;
        const qz = z + (dz * a) / d;
        open = roads.distance(qx, qz) >= R;
        if (roads.roadDepth(qx, qz) < 0) ground += 0.5;
      }
      if (open) return cutting || ground >= CUT_GROUND ? { x: px, z: pz, heading, lane: { ax: c.ax, az: c.az, bx: c.bx, bz: c.bz } } : null;
    }
    return null;
  }
  /** Steers the way across (`cutAcross`), or null with none. */
  function flyCut(want, stickYaw, look) {
    const cut = cutAcross(want, look, tune.bodyR + 0.15);
    if (!cut) return null;
    debug.pilot = { ax: cut.x, az: cut.z, hold: false, cut: true, lane: cut.lane };
    pilotWant = want;
    // No further round than the thumb: a push for the diagonal is a cut of its own.
    const by = wrap(cut.heading - yaw);
    const thumb = wrap(stickYaw - yaw);
    return { heading: thumb * by > 0 && Math.abs(thumb) < Math.abs(by) ? stickYaw : cut.heading, vmax: Infinity, hold: false, cut: true };
  }
  /** The parked ramp the pilot turns onto for a push down `want` (`RAMP_ASK`), or null. */
  function rampFor(want, speed) {
    if (!tune.rampPilot || !tune.bigAir || speed < HOP_MIN_V) return null;
    return ramps.find((r) => {
      const a = (x - r.x) * r.dx + (z - r.z) * r.dz;
      const side = (x - r.x) * -r.dz + (z - r.z) * r.dx;
      return Math.cos(want) * r.dx - Math.sin(want) * r.dz > 0.95 && a > -RAMP_FUNNEL && a < -RAMP_REACH && Math.abs(side) < RAMP_ASK;
    }) ?? null;
  }
  function cornerPilot(stickYaw, speed, top, dt = 0, handsOff = false, rate = TURN_MAX) {
    // Going up a parked ramp, the truck is not in the way: for this look only, so its flank is still a wall.
    const ramp = ramps.length ? rampFor(streetYaw(stickYaw), speed) : null;
    if (!ramp) return flyPilot(stickYaw, speed, top, dt, handsOff, rate, null);
    const was = ramp.capsule.open;
    ramp.capsule.open = true;
    const flown = flyPilot(stickYaw, speed, top, dt, handsOff, rate, ramp);
    ramp.capsule.open = was;
    return flown;
  }
  function flyPilot(stickYaw, speed, top, dt, handsOff, rate, ramp) {
    debug.pilot = null;
    const held = pilotWant;
    pilotWant = null;
    if (!(tune.pilot > 0) || speed < PILOT_MIN_V) { endPilotTurn(); return null; }
    // Off the road there is no lane to fly to (`PILOT_SAFE`).
    // Well off it, that is: a turn cutting the corner puts the car's centre over the pavement for a
    // moment, and dropping it there (`onRoad`) cost 80 of 1,296 scripted turns. `PILOT_OFF_ROAD` out
    // is a lawn, a plaza or a hole in a wall.
    if (pilotTurn && (tune.pilotOffRoad ?? 1) && roads.roadDepth(x, z) < -PILOT_OFF_ROAD) { endPilotTurn(); return null; }
    // The street the stick is on — or, mid-turn, the one this turn chose, for as long as the thumb
    // stays near it: a thumb drifts as the car comes round, and dropping the turn halfway left the
    // nose wherever the stick happened to be.
    let want = streetYaw(stickYaw);
    if (held != null && Math.abs(wrap(stickYaw - held)) <= PILOT_KEEP) want = held;
    else if (Math.abs(wrap(stickYaw - want)) > PILOT_STICK) { endPilotTurn(); return null; }
    if (pilotTurn && Math.abs(wrap(want - pilotTurn.want)) > 1e-6) endPilotTurn();
    if (cutting && !ramp) {
      const flown = flyCut(want, stickYaw, Math.max(PILOT_AIM_MIN, speed * PILOT_LOOK));
      if (flown) return flown;
    }
    // Turning by the way the car is *going*, not the nose: a slide already half round is half done.
    const off = Math.abs(wrap(want - yaw));
    // `PILOT_FROM` starts a turn; one already under way runs on below it (`PILOT_DONE`).
    if (off > PILOT_TO || (!pilotTurn && off < PILOT_FROM)) { endPilotTurn(); return null; }
    // The stick's own line clear, the steering is the player's (`PILOT_LESS`), turn under way or not.
    // Not mid-dodge: beside the car it is going round the stick's path reads clear, and lane assist,
    // handed the car there, pulled it straight back into the car's flank.
    const dodging = pilotTurn && pilotTurn.offset !== 0 && pilotTurn.avoid;
    if (tune.pilotLess && (tune.pilotAside ?? 1) && !handsOff && !dodging && ownPathOpen(stickYaw, speed, rate, (tune.pilotLand ?? 0) ? want : null)) {
      endPilotTurn();
      pilotDeferred = wrap(want);
      return null;
    }
    let best = null;
    if (pilotTurn?.lane != null && (tune.pilotLatch ?? 1)) {
      // Latched with the turn (`PILOT_SAFE`).
      // Off its *line*, not its piece: the piece nearest at the start is often the one ending at the
      // junction, and the line carries on through it (a squeeze 18 units up was dropped mid-gap when
      // the car got 20 units past that piece's end).
      const c = lanes[pilotTurn.lane];
      const dist = Math.abs((x - c.ax) * c.tz - (z - c.az) * c.tx);
      if (dist <= PILOT_LATCH) best = { dist, c, i: pilotTurn.lane };
      // ...unless another lane the same way is well nearer and the way to it is open: a turn begun
      // with the car still swinging can latch the street a block over (over 1,296 scripted turns a
      // strict latch lost 60 turns that way, 22 units off), while the clip's flip was to a street
      // behind the graveyard wall, which this refuses.
      const alt = laneToward(want);
      if (alt && alt.i !== pilotTurn.lane && (!best || alt.dist + 4 < best.dist)) {
        const k = alt.c;
        const along = Math.max(0, (x - k.ax) * k.tx + (z - k.az) * k.tz) + PILOT_AIM_MIN;
        const tx = k.ax + k.tx * along - x;
        const tz = k.az + k.tz * along - z;
        const d = Math.hypot(tx, tz) || 1;
        let open = true;
        for (let a = 0.5; a < d && open; a += 0.5) if (roads.distance(x + (tx * a) / d, z + (tz * a) / d) < tune.bodyR + 0.15) open = false;
        if (open) { best = alt; pilotTurn.lane = alt.i; }
      }
    } else best = laneToward(want);
    if (!best) { endPilotTurn(); return null; }
    const c0 = best.c;
    // The opening it flies (`PILOT_RUN`): its own lane, or a line beside it with a car in the way.
    const along0 = Math.max(0, (x - c0.ax) * c0.tx + (z - c0.az) * c0.tz);
    const look0 = Math.max(PILOT_AIM_MIN, speed * (pilotTurn && off < PILOT_FROM ? tune.pilotCloseLook ?? PILOT_CLOSE_LOOK : PILOT_LOOK));
    const opening = chooseOpening(c0, speed, along0, look0);
    if (pilotTurn && pilotTurn.offset !== 0 && opening.offset === pilotTurn.offset) {
      // Past the car it went round, by `PILOT_PAST` clear of its tail: back to its own lane, if that is clear.
      const avoid = avoidedCar();
      const ahead = avoid ? (avoid.x - x) * c0.tx + (avoid.z - z) * c0.tz : -Infinity;
      const own = opening.cands?.find((k) => k.off === 0);
      if (avoid && ahead < -((avoid?.len ?? (avoid?.isTruck ? TRUCK_LEN : CAR_LEN)) / 2 + PILOT_BODY_HALF_LEN + PILOT_PAST) && own?.ok) opening.offset = 0;
      else if ((pilotTurn.held = (pilotTurn.held ?? 0) + dt) > PILOT_HOLD_MAX && own?.ok) opening.offset = 0;
    }
    if (pilotTurn) {
      if (opening.offset !== 0 && pilotTurn.offset === 0) pilotTurn.avoid = avoidRef(opening.blocker);
      pilotTurn.offset = opening.offset;
    }
    const shift = opening.offset;
    const c = shift === 0 ? c0 : { ...c0, ax: c0.ax + c0.tz * shift, az: c0.az - c0.tx * shift, bx: c0.bx + c0.tz * shift, bz: c0.bz - c0.tx * shift };
    // Done: square to the street and on its own lane's line. Lane assist has it from here.
    const lat = (x - c.ax) * c.tz - (z - c.az) * c.tx;
    const doneOff = tune.pilotLess ? ((tune.pilotDoneDeg ?? 10) * Math.PI) / 180 : PILOT_DONE;
    const doneLat = tune.pilotLess ? tune.pilotDoneLat || Infinity : PILOT_DONE_LAT;
    // A line taken as the nearest (not round a car) is handed off like its own lane: lane assist moves over.
    const settled = shift === 0 || (tune.pilotLess && !pilotTurn?.avoid);
    if (pilotTurn && settled && ((off < doneOff && Math.abs(lat) < doneLat) || (pilotTurn.t += dt) > PILOT_TURN_MAX)) {
      // Done on the street: the turn detent takes it from here, exactly as if the nose had come round
      // onto it — a stick still swung past the street stays caught. Without the hand-over the corner's
      // swing counter has long run out by the time the pilot lets go, nothing arms the detent, and a
      // stick held 25° past the street swung the nose on to 106°.
      if (off < doneOff && tune.turnDetent && detentAt == null) {
        detentAt = wrap(want);
        detentSign = pilotTurn.sign;
        detentStick = stickYaw;
        debug.detentEvent = { why: 'caught', t: clock };
      }
      const finished = off < doneOff;
      // A turn flown is the new start for the push: a second corner off the same push is not a turnaround.
      if (finished) pushYaw = wrap(want);
      endPilotTurn();
      // This frame still steers for the street: the target the stick, the detent and lane assist
      // worked out above was settled before the hand-over, and taking it would kick the nose.
      return finished ? { heading: wrap(want), vmax: Infinity, hold: false } : null;
    }
    const len = Math.hypot(c.bx - c.ax, c.bz - c.az);
    // Not clamped to the piece's far end: a turn flown through (`PILOT_DONE`) runs past the end of a
    // short piece, and an aim point pinned there stopped sliding — the car flew at one fixed spot 7°
    // off the street until it reached it. The lane's line carries on through the junction.
    const along = Math.max(0, (x - c.ax) * c.tx + (z - c.az) * c.tz);
    // Nearly round (inside `PILOT_FROM`), it closes on the line over a shorter look (`PILOT_CLOSE_LOOK`).
    const look = Math.max(PILOT_AIM_MIN, speed * (pilotTurn && off < PILOT_FROM ? tune.pilotCloseLook ?? PILOT_CLOSE_LOOK : PILOT_LOOK));
    const ax = c.ax + c.tx * (along + look);
    const az = c.az + c.tz * (along + look);
    const dx = ax - x;
    const dz = az - z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-6) return null;
    // Is the way there open? The body's radius and a little, sampled every half unit. Not asked once
    // the turn is under way: its arc is already flown, and holding off now would straighten it out.
    const R = tune.bodyR + 0.15;
    let open = true;
    // The chord, not the arc it will fly. Walking pure pursuit's circle instead (it bulges outside the
    // chord, away from the corner) was tried over 1,296 scripted turns: it cut the swing past the exit
    // lane at 16 u/s from 3.6 units to 0.2, but touched a wall on 566 turns against 463 and made 34
    // fewer, mostly at town speed — pure pursuit flies *inside* its own first arc as the aim point
    // slides along the lane, so an arc that tests open clips the corner it said it would clear, and a
    // wider clearance (0.4 to 1.0) did not win the hits back. The chord's lateness is paid for by the
    // pilot now flying the turn through (`PILOT_DONE`), which brings the swing back onto the lane.
    for (let a = 0.5; a < d && !pilotTurn; a += 0.5) {
      if (shut(x + (dx * a) / d, z + (dz * a) / d, R)) { open = false; break; }
    }
    // Blocked: too early, and it waits for the corner to open. Measured on 741 scripted turns,
    // waiting only while the exit lane's line was still ahead (and turning-and-scrubbing at or past
    // it) made 18 fewer turns and hit 22 more walls than waiting whenever the way is shut: a late
    // turn's arc is shut by the far kerb, and run on, the car reaches a clear one a beat later.
    if (!open) {
      // ...unless the stick's own way is open: a turn into a park, a plaza or a forecourt is the
      // player's, and the pilot only ever stands in for a turn that would have met a wall.
      if (ownLineOpen(stickYaw, speed)) return null;
      // ...and unless it is pinned against a wall (`WALL_SQUARE`).
      if (tune.wallHold && against) return null;
      const cut = tune.bankCut && !ramp ? flyCut(want, stickYaw, look) : null;
      if (cut) return cut;
      if (tune.bankCut && !ramp && openGround(stickYaw, speed)) return null;
      debug.pilot = { ax, az, hold: true, lane: { ax: c.ax, az: c.az, bx: c.bx, bz: c.bz } };
      pilotWant = want;
      return { heading: streetYaw(yaw), vmax: Infinity, hold: true };
    }
    let heading = Math.atan2(-dz, dx);
    // Never past the exit street (`pilotCap`): pure pursuit to a lane across the street asks for more
    // than the street's own heading, and the nose went 30° past it and back.
    const turnSign = pilotTurn?.sign ?? (Math.sign(wrap(want - yaw)) || 1);
    // Not while going round a car: the line beside it can need the turn carried on past the street.
    const ownBlocked = opening.cands?.[0] && !opening.cands[0].ok;
    if (tune.pilotLess && tune.pilotCap && !ownBlocked && !pilotTurn?.avoid && wrap(heading - want) * turnSign > 0) heading = wrap(want);
    if (pilotTurn && (tune.pilotAbort ?? 1) && !pathClear(dx, dz, d, speed, handsOff)) { endPilotTurn(); return null; }
    // Pure pursuit's arc to the aim point: radius d / (2 sin α), α off the way the car is going. The
    // car's own circle at speed v is `turnTop · (v / top)²` above `turnTight` (see `circle`), so the
    // speed that turns it is `top · sqrt(r / turnTop)`.
    const alpha = Math.abs(wrap(heading - yaw));
    const r = alpha > 1e-3 ? d / (2 * Math.sin(Math.min(alpha, Math.PI / 2))) : Infinity;
    const vmax = r <= tune.turnTight ? PILOT_MIN_V : top * Math.sqrt(r / Math.max(tune.turnTop, 1e-3));
    debug.pilot = { ax, az, hold: false, r, vmax, scrub: speed > vmax, lane: { ax: c.ax, az: c.az, bx: c.bx, bz: c.bz }, owning: true,
      ...(opening.cands ? { offset: shift, cands: opening.cands.map((k) => ({ off: k.off, ok: k.ok, wall: k.wall, line: k.line,
        blocker: k.blocker ? { x: k.blocker.x, z: k.blocker.z } : null })) } : {}) };
    pilotWant = want;
    if (!pilotTurn && tune.pilotOwn) {
      pilotTurn = { want, t: 0, sign: Math.sign(wrap(want - yaw)) || 1, offset: shift, lane: best.i,
        avoid: shift !== 0 ? avoidRef(opening.cands.find((k) => k.off === 0)?.blockerIdx) : null };
    }
    return { heading, vmax, hold: false };
  }

  /**
   * The nearest way past the wall the taxi is pinned against, heading `h`: how far along the wall,
   * signed along `(−n.z, n.x)`, or 0 with none within `WALL_REACH`.
   */
  function wayPast(h, n) {
    const mx = Math.cos(h);
    const mz = -Math.sin(h);
    const R = tune.bodyR;
    const shut = [false, false];
    for (let o = 0; o <= WALL_REACH; o += 0.25) {
      for (const side of [1, -1]) {
        const k = side > 0 ? 0 : 1;
        if (shut[k]) continue;
        const ox = x - n.z * o * side + n.x * 0.1;
        const oz = z + n.x * o * side + n.z * 0.1;
        if (roads.distance(ox, oz) < R - 0.1) { shut[k] = true; continue; }
        let clear = true;
        for (let a = 0; a <= R + CORNER_PAST && clear; a += CORNER_STEP) clear = roads.distance(ox + mx * a, oz + mz * a) >= R - 0.1;
        if (clear) return o * side;
      }
    }
    return 0;
  }

  /** The lane the city should think the taxi is on: nearest, among those running its way. */
  function project() {
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    let best = null;
    let bestScore = Infinity;
    for (const c of lanes) {
      const along = fx * c.tx + fz * c.tz;
      if (along < 0.25) continue;
      const hit = toSegment(x, z, c.ax, c.az, c.bx, c.bz);
      // A lane running the taxi's way beats a nearer one it is merely crossing.
      const score = hit.dist + (1 - along) * 6;
      if (score < bestScore) { bestScore = score; best = { c, t: hit.t }; }
    }
    if (!best) return;
    taxi.lane = best.c.lane;
    taxi.s = best.c.s0 + best.t * (best.c.s1 - best.c.s0);
    taxi.d = best.c.d;
    taxi.i = best.c.i;
    taxi.j = best.c.j;
  }

  function begin() {
    active = true;
    x = taxi.x;
    z = taxi.z;
    yaw = taxi.yaw;
    // **A car just let go of a staged trip is not where its `x`/`z` say.** `releaseCar` puts it on
    // a lane by `lane`/`s` and leaves the pose for the traffic model's next update to derive — and
    // if this frame takes the car first, that update never comes. Skipping the opening is exactly
    // that: the skip releases the taxi from inside the garage, the wipe lifts, and free driving
    // picked it up at its staged spot 6.75 units back in the bay, behind a door `finish` had just
    // shut — a taxi that "never leaves the garage" (Tyler, 2026-11-25). Played through, the roll-out
    // drives the staged car out of the door first, which is why only the skip showed it. So: still
    // standing where it was released, it takes the pose of the lane it was released onto.
    if (unstagedAt && taxi.lane?.path && taxi.x === unstagedAt.x && taxi.z === unstagedAt.z) {
      const p = taxi.lane.path.at(taxi.s);
      const t = taxi.lane.path.tangentAt(taxi.s);
      x = p.x;
      z = p.z;
      yaw = Math.atan2(-t.z, t.x);
      taxi.x = x;
      taxi.z = z;
      taxi.yaw = yaw;
      taxi.freeLean = 0;
    }
    unstagedAt = null;
    slip = 0;
    spin = 0;
    lean = 0;
    taxi.free = true;
  }

  /** `keep`: the car has already been put on a lane of its own (`stagings`), so it stays on that one. */
  function end({ keep = false } = {}) {
    active = false;
    taxi.freeContact = null;
    if (!taxi.free) return;
    if (!keep) project();
    taxi.free = false;
    // A staged taxi's height is its scene's: `stageCar` zeroed the free one, and this runs after the scene has set
    // its own, so the garage's forecourt (`ride` in game/opening.js) drew the car in the road for a frame.
    if (!taxi.staged) taxi.kerbLift = 0;
    taxi.kerbRoll = 0;
    taxi.kerbPitch = 0;
    wheelLift.fill(0);
  }

  function update(dt) {
    // Before the gate below: a release usually lands on a frame the player does not have the wheel.
    if (wasStaged && !taxi.staged) unstagedAt = { x: taxi.x, z: taxi.z };
    wasStaged = Boolean(taxi.staged);
    // Picked up and put down somewhere else between two frames (the street race's cuts): the body held
    // here is where the car was, and driving on, or projecting it onto a lane, would take it back there.
    if ((taxi.stagings ?? 0) !== stagings) {
      stagings = taxi.stagings ?? 0;
      if (!taxi.staged) unstagedAt = { x: taxi.x, z: taxi.z };
      if (active) end({ keep: !taxi.staged });
    }
    debug.raw = null;
    if (!live() || taxi.crashed || taxi.staged) { if (active) end(); return; }
    if (!active) begin();
    // Everything the rails' moves and offsets left on the car: a free taxi wears none of them.
    taxi.state = 'drive';
    taxi.turn = null;
    taxi.uturn = null;
    taxi.drift = null;
    taxi.lateral = 0;
    taxi.nudge = 0;
    taxi.pass = 0;
    taxi.passing = false;
    taxi.passOffset = 0;
    taxi.passSlope = 0;
    taxi.steer = 0;
    taxi.route = [];
    taxi.parked = false;

    // --- Speed along the nose. `taxi.v` is shared with the collision detector, which scrubs it.
    let v = taxi.v;
    const fitted = gear();
    const top = (tune.loco ?? locoSpeed()) * fitted.top * fitted.loco;
    // Whether a drift pays its kick: the shop's chrome wheels are what unlocks it (`gearFor`, game/upgrades.js).
    const pays = Boolean(tune.driftKick) && fitted.kick;
    // The brake, but for a press that ran a drift out: that one leaves the kick it set off alone.
    if (!taxi.braking) pressSpent = false;
    const overheld = pressSpent && kickLeft > 0;
    const braking = taxi.braking && !overheld;
    // The kick holds its speed for its carry, and the brake ends it.
    if (kickLeft > 0) {
      kickLeft -= dt;
      if (braking || taxi.stun > 0 || kickLeft <= 0) {
        // Run out on its own, the kick still counts for a bridge a few units on (`DRIFT_LAUNCH_GRACE`).
        kickSpentAt = braking || taxi.stun > 0 ? null : taxi.travelled;
        kickLeft = 0;
        chainLapse = DRIFT_CHAIN.window;
      }
    } else if (chainTier > 0 && !drifting && (chainLapse -= dt) <= 0) chainTier = 0;
    const assistRad = (tune.assistDeg * Math.PI) / 180;
    // Reverse: the brake held on a stopped car starts a clock, and once it runs out the brake backs
    // the car up instead. Letting go of the brake ends it — the car rolls to a stop, or the gas
    // pulls it forward, braking out of the reverse first. A stall is no bar: backing out of what it
    // hit is the point. A stun is.
    const canReverse = braking && !(taxi.stun > 0) && tune.reverseSpeed > 0
      && (!tune.reverseStick || pulledBack());
    const stoppedOrBacking = v < 0 || Math.abs(v) < STOPPED_V;
    if (v >= STOPPED_V && taxi.braking) reverseArmed = false;
    else if (stoppedOrBacking && !canReverse) reverseArmed = true;
    if (canReverse && stoppedOrBacking && reverseArmed) reverseClock += dt;
    else reverseClock = 0;
    // Stopped first, then the clock: with `reverseDelay` 0 (Tyler's) a clock that has not started
    // still reads 0 >= 0, and the brake at speed slowed the car at `reverseAccel` (6) instead of
    // `brake` (27) — 22 u/s took 3.7s to stop rather than 0.8.
    const reversing = canReverse && stoppedOrBacking && reverseArmed && reverseClock >= tune.reverseDelay;
    if (reversing) taxi.stalled = false;
    // A handbrake drift (`driftHold`) holds its speed under the pedal rather than stopping.
    // Its first `driftHoldMin` seconds are a brake, so a tap still scrubs speed (`DRIFT_HOLD_MIN`) —
    // on ice they are free, and a tap pays for them once it is let go (`tapDebt`).
    const handbrake = Boolean(tune.driftHold) && drifting && (uturnLeft > 0
      || (taxi.braking && (tune.driftIce || clock - brakeDownAt >= tune.driftHoldMin)));
    const held = !reversing && ((braking && !handbrake) || taxi.stalled || taxi.stun > 0);
    const gas = Boolean(tune.gasPedal);
    const loco = !held && locoHeld();
    // For the recorder: the two pedals as this step read them (`gasHeld` is a pure read).
    debug.loco = loco;
    debug.gas = gasHeld();
    const want = reversing ? -tune.reverseSpeed : held ? 0 : handbrake ? v : loco ? top
      : gas ? (gasHeld() ? Math.min(tune.gasTop * fitted.top, top) : creepWant()) : tune.cruise;
    if (reversing) {
      v = v > want ? Math.max(want, v - tune.reverseAccel * dt) : Math.min(want, v + tune.brake * dt);
    } else if (v < 0) {
      // Out of reverse: by the brake's rate when the gas or the brake is down (the stick let go with
      // the brake still held), else rolling to a stop.
      v = Math.min(Math.max(want, 0), v + (want > 0 || taxi.braking ? tune.brake : Math.max(tune.roll, 1)) * dt);
    } else if (v < want) v = Math.min(want, v + (gas ? (loco ? tune.locoAccel : tune.gasAccel) : tune.accel) * fitted.pull * (loco ? fitted.locoPull : 1) * dt);
    else v = Math.max(want, v - (held ? tune.brake : gas ? tune.roll : tune.coast) * dt);
    if (tapDebt > 0) {
      const pay = Math.min(tapDebt, tune.brake * dt, Math.max(0, v));
      v -= pay;
      tapDebt = v > 0 ? tapDebt - pay : 0;
    }
    const backing = v < -1e-3;
    // A drift kick in hand, or just spent, flies on either pedal (see `ARCH_ALIGN_SLIDE`).
    const kickInHand = () => kickLeft > 0
      || (kickSpentAt != null && taxi.travelled - kickSpentAt <= DRIFT_LAUNCH_GRACE);
    const onPedal = loco || (kickLeft > 0 && !held) || (gas && !held && gasHeld());
    // The stick aims the tail only while the car is meant to be backing. On the gas out of a reverse
    // the car is still rolling backwards for the third of a second the brake rate takes to stop it,
    // and aiming the tail then swung the nose away from where the stick was asking it to drive off.
    const aimTail = backing && !(gas && (gasHeld() || locoHeld()));

    // --- In the air (`launchHop`): the arc is the traffic model's, paced by `taxi.travelled`, and it
    // poses the body and fires the landing. Here the car only flies on: straight, at the speed it
    // left with, deaf to the stick and the brake (a distance-paced arc on a car that stops is a car
    // parked ten units up), and over whatever is under it — the far bank's walls are below it.
    if (taxi.hopFrom != null) {
      if (taxi.hopKind === 'bridge' && taxi.stuntFree) {
        // Up the leaf on the engine and against gravity (`climbStep`), at the speed the car has
        // *along* it, so its ground speed is that by the cosine. `archV` is the surface speed until
        // the lip, where the traffic model plans the flight off it; from there it is the flight's.
        if (taxi.megaPlan) archV = v = taxi.megaPlan.vx;
        else {
          const on = (z - taxi.stuntHinge) * taxi.stuntDir > 0;
          const th = on ? (drawbridge()?.stunt?.angle() ?? 0) : 0;
          // The floor is a backstop: `clearsGap` has already said it gets to the lip.
          archV = Math.max(LEAF_MIN_V, climbStep(archV, th, dt, { top, pull: tune.locoAccel * fitted.pull * fitted.locoPull }));
          taxi.rampV = archV;
          v = archV * Math.cos(th);
        }
      } else if (taxi.hopKind === 'ramp') v = archV;
      else v = Math.max(taxi.v, archV);
      drifting = false;
      charge = 0;
      giveBack = 0;
      tapDebt = 0;
      taxi.slideLevel = 0;
      taxi.slideCharging = false;
      uturnLeft = 0;
      detentAt = null;
      spin = 0;
      slip = 0;
      const px = x;
      const pz = z;
      x += Math.cos(yaw) * v * dt;
      z -= Math.sin(yaw) * v * dt;
      if (taxi.hopKind === 'ramp' && climbing) {
        // Drawn onto the middle of the deck as it climbs, and back over its own lane in the air: the
        // truck is at the kerb, and coming down on its line put the taxi's flank up on the pavement.
        const { ramp, side, a } = climbing;
        const gone = taxi.travelled + v * dt - taxi.hopFrom;
        const run = ramp.lip - a;
        const ease = (u) => { const k = Math.min(1, Math.max(0, u)); return k * k * (3 - 2 * k); };
        const b = gone < run ? side * (1 - ease(gone / (run * RAMP_CENTRE)))
          : -ramp.laneOff * ease((gone - run) / taxi.airPlan.len);
        x = ramp.x + ramp.dx * (a + gone) - ramp.dz * b;
        z = ramp.z + ramp.dz * (a + gone) + ramp.dx * b;
        taxi.travelled += v * dt;
      }
      // Over the far arm it is over it for good; through it, low off a shallow leaf, it goes. Past it by the
      // body, as the drive below has it: a low hop comes down about the far arm, which stands at the bank now, and
      // the wall back while the car was still in it threw the car 0.6 forward.
      const gates = smashing && taxi.stuntFree && drawbridge()?.arms;
      if (gates && (smashing.dir > 0 ? z > gates.z1 + tune.bodyR : z < gates.z0 - tune.bodyR)) {
        if (airborneHeight(taxi) < ARM_TOP) drawbridge().stunt?.knock(smashing.far, { dir: smashing.dir, v, x });
        smashing = null;
      }
      taxi.x = x;
      taxi.z = z;
      taxi.yaw = yaw;
      taxi.freeLean = 0;
      taxi.v = v;
      taxi.speedFactor = v / SPEED;
      taxi.freeSlip = 0;
      taxi.freeDrift = false;
      taxi.freeWallHit = 0;
      wallWas = false;
      taxi.freeKick = kickLeft;
      taxi.freeUturn = false;
      taxi.driftTier = chainTier;
      debug.push = null;
      debug.target = null;
      debug.detentAt = null;
      debug.clock = clock;
      if (taxi.hopKind !== 'ramp') taxi.travelled += Math.hypot(x - px, z - pz);
      project();
      return;
    }

    // --- Heading: the swing the stick asks for, capped by what the tyres can turn at this speed,
    // and reached through the swing's own inertia.
    // Nobody steers a car going round on oil (game/oilslick.js): it rolls on the way it was going.
    const raw = taxi.oilYaw ? null : stick();
    // Mirrored left to right when inverted. A heading on screen mirrors about the vertical; a turn
    // swaps left for right.
    const push = raw && tune.invertSteer ? { ...raw, dx: -raw.dx } : raw;
    let target = null;
    let stickJudged = false;
    debug.push = push;
    debug.detent = false;
    debug.detentArmed = null;
    debug.detentOff = null;
    debug.exact = null;
    debug.corrected = null;
    debug.snapped = null;
    debug.keep = null;
    debug.favoured = null;
    const turnMode = Boolean(tune.turnSteer);
    if (push && turnMode) {
      const raw = Math.max(-1, Math.min(1, push.dx / REL_TRAVEL));
      // `steerCurve` above 1 softens the middle of the stick and keeps the full push; below 1 sharpens it.
      const k = Math.sign(raw) * Math.abs(raw) ** tune.steerCurve;
      // Right on the stick is a turn to the right, which is -yaw.
      // Backing up, it steers as a car's wheel does in reverse: right swings the tail right, which
      // turns the nose left.
      if (Math.abs(k) > 0.05) target = wrap(yaw - (aimTail ? -k : k) * tune.relSpan);
    } else if (push) {
      const g = screenToGround(push.dx, push.dy, toScreen, tune.stickCorrect);
      if (g) target = Math.atan2(-g.z, g.x);
      // Backing up, the stick aims the tail: push where you want to back toward, and the nose
      // swings to point the other way. The magnet below works on either, the axes being symmetric.
      if (g && aimTail) target = wrap(target + Math.PI);
      const e = screenToGround(push.dx, push.dy, toScreen, 1);
      debug.exact = e ? Math.atan2(-e.z, e.x) : null;
      debug.corrected = target;
      // (Not on a bent street, whose heading is no axis of the stick's: the ground magnet has it below.)
      if (g && assist && tune.magnetOnStick && !onBend()) {
        const snap = stickMagnet(push.dx, push.dy, toScreen, tune.stickCorrect, assistRad);
        if (snap != null) target = aimTail ? wrap(snap + Math.PI) : snap;
        stickJudged = true;
      }
    }
    // A new push: where the car was going when it landed, and it takes over from any pilot turn under
    // way on that frame (`PILOT_LESS`) — no keep for a thumb that has been lifted and put down again.
    const pushOn = target != null && !turnMode;
    if (pushOn && stickWas && tune.pushTurn && !aimTail && !drifting && uturnLeft <= 0) {
      const on = streetYaw(yaw);
      if (tune.onePush) {
        if (restAt == null || Math.abs(wrap(target - restAt)) > PUSH_STILL) { restAt = target; restT = 0; }
        restT += dt;
        if (settledStick == null) { if (restT >= PUSH_REST) settledStick = restAt; }
        else if (Math.abs(wrap(target - settledStick)) > PUSH_MOVED) {
          pushYaw = yaw;
          pushPick = null;
          // The street the last push was for, or letting go of this one finishes *that* turn (`ROLL_RIM`'s clip).
          pilotDeferred = null;
          pilotVeto = false;
          settledStick = null;
        }
      } else if (Math.abs(wrap(yaw - on)) > PUSH_SETTLED || Math.abs(wrap(on - streetYaw(pushYaw))) < Math.PI / 4) settledStick = null;
      else {
        settledStick ??= target;
        if (Math.abs(wrap(target - settledStick)) > PUSH_MOVED) {
          pushYaw = yaw;
          pushPick = null;
          pilotVeto = false;
          settledStick = null;
        }
      }
    } else { settledStick = null; restAt = null; }
    if (pushOn && !stickWas) {
      pushYaw = yaw;
      pushPick = null;
      pilotDeferred = null;
      if (tune.pilotLess && pilotTurn) { endPilotTurn(); pilotWant = null; }
    }
    stickWas = pushOn;
    const passing = !assist || turnMode || aimTail || drifting || braking || uturnLeft > 0 || taxi.stun
      ? (pass = null, flicked = null) : passAssist(pushOn ? debug.corrected ?? target : null, v, dt);
    debug.pass = pass;
    if (passing != null) {
      // The pass has the wheel: the push is spent on it, and what follows reads the next one from here.
      target = null;
      pushYaw = yaw;
      pushPick = null;
      settledStick = null;
      pilotTurn = null;
      pilotWant = null;
      pilotDeferred = null;
      through = null;
      laneEase = 0;
      endFlick();
    }
    // Not with the brake down: a brake and a flick is a handbrake turn, and the drift (and Tyler's
    // tap-or-hold rework of it) decides where that goes, not this.
    if (passing == null && pushOn && !aimTail && !drifting && !braking && uturnLeft <= 0 && tune.reverseCone > 0) {
      followRoll(target, push.len);
      flickTurn(target, dt);
      if (!carryOn) target = favourCorner(target);
    } else {
      rollStick = null;
      rolled = 0;
      if (pushOn || drifting || braking || flickT > 0 || carryOn || (turnAge += dt) > FLICK_GAP) endFlick();
    }
    // The two turning circles (`TURN_TIGHT`, `TURN_TOP`): the circle at this speed, and the swing
    // that drives it.
    // --- The drift: started by a tap of the brake while the stick asks for a turn at speed.
    clock += dt;
    const ice = Boolean(tune.driftIce) && Boolean(tune.driftHold);
    const asking = ice && drifting && uturnLeft <= 0 ? target != null && Math.abs(iceErr) > ICE_CORNERING
      : (target != null && Math.abs(wrap(target - yaw)) > ASK_OFF) || Math.abs(spin) > ASK_SPIN;
    const hold = Boolean(tune.driftHold);
    const kickTier = () => {
      chainTier = Math.min(chainTier + 1, DRIFT_CHAIN.carry.length);
      // `kickPower` scales the kick's margin over the Loco top (0 = no faster than Loco) and
      // `kickTime` its carry (Tyler, 2026-12-05: "The drift combo kick is a little too strong in
      // joystick mode. Add to cook panel so I can tune it"; the 🎛 panel's Drift kick rows).
      const level = chargeLevel();
      charge = 0;
      kickV = top * (1 + (DRIFT_KICK - 1) * (tune.kickPower ?? 1));
      kickLeft = DRIFT_CHAIN.carry[chainTier - 1] * (tune.kickTime ?? 1) * DRIFT_CHARGE.carry[level];
      taxi.kickCharge = level;
      taxi.kickPlain = !fitted.slide;
      v = Math.max(v, kickV);
      taxi.driftTier = chainTier;
      taxi.drifts = (taxi.drifts ?? 0) + 1;
    };
    // A drift finished on the gas. Without the wheels the gas still ends the slide there and then, and it is
    // counted, for the rider who asked to see one (main.js), but the car only grips and drives on.
    const payDrift = () => {
      if (pays) { kickTier(); return; }
      chainTier = 0;
      taxi.plainDrifts = (taxi.plainDrifts ?? 0) + 1;
    };
    if (taxi.braking && !brakeWas) {
      brakeDownAt = clock;
      pressV = v;
    }
    // The speed it went into the corner with, if the brake only just beat the stick to it.
    const entryV = ice && clock - brakeDownAt <= DRIFT_LEAD ? Math.max(v, pressV) : v;
    if (hold) {
      // Handbrake: on with the brake, turning, at speed; held past `driftHoldMin` and back on the gas,
      // it kicks.
      const onGas = gas ? (gasHeld() || locoHeld()) : true;
      const startUturn = () => {
        // The second tap: the half turn, the way the corner was going.
        uturnDir = Math.sign(cornerSwept || spin) || 1;
        uturnRest = Math.max(0.15 * Math.PI, Math.PI - Math.abs(cornerSwept));
        uturnLeft = (uturnRest / Math.PI) * UTURN_TIME;
        taxi.freeUturns = (taxi.freeUturns ?? 0) + 1;
        driftAge = 0;
      };
      // A drift let go of has already kicked (below), so the press after it is the half turn only if the gas
      // has not been touched since; on the gas it is the next drift of a chain.
      if (paidLetGo >= 0 && onGas) paidLetGo = -1;
      const secondTap = taxi.braking && !brakeWas && Boolean(tune.uturn)
        && ((tapLetGo >= 0 && clock - tapLetGo <= UTURN_WINDOW) || (paidLetGo >= 0 && clock - paidLetGo <= UTURN_WINDOW));
      // The second tap need not be turning (the nose has usually caught the stick by then), nor at
      // `driftMinV`: the tap really brakes now, and with the hard turn's scrub and off the gas the
      // test's hairpin came to it at 7.6 u/s from 20. It asks only what a drift ends at.
      if (!drifting && taxi.braking && !pressSpent && tune.drift && !taxi.stun
        && (secondTap ? v >= DRIFT_END_V : entryV >= tune.driftMinV && asking)) {
        drifting = true;
        unwind = 0;
        driftT = 0;
        driftAge = 0;
        driftLetGo = -1;
        // The corner so far counts: "gas into a turn, at least 30 degree".
        swept = Math.abs(cornerSwept);
        tapLetGo = -1;
        paidLetGo = -1;
        driftPress = brakeDownAt;
        iceDir = 0;
        iceErr = target != null ? wrap(target - yaw) : 0;
        giveBack = ice && !secondTap ? entryV : 0;
        if (secondTap) {
          driftPress = -1;
          startUturn();
        }
      } else if (drifting && uturnLeft <= 0 && (Math.hypot(v, slip) < DRIFT_END_V || backing)) {
        drifting = false;
        chainTier = 0;
      } else if (drifting && uturnLeft <= 0 && taxi.braking && !brakeWas && driftLetGo >= 0
        && clock - driftLetGo <= UTURN_WINDOW && tune.uturn) {
        startUturn();
      } else if (drifting && uturnLeft > 0) {
        if (uturnRest <= 1e-6) {
          // Out of it still drifting, the half turn counted and the brake's second press spent.
          uturnLeft = 0;
          swept = Math.max(swept, Math.PI);
          driftLetGo = -1;
          unwind = 0;
        }
      } else if (drifting && !taxi.braking && brakeWas && driftPress >= 0 && driftPress === brakeDownAt
        && clock - brakeDownAt < tune.driftHoldMin) {
        // A tap: just a brake. The slide ends here, unpaid, and the next press may be the U-turn's.
        drifting = false;
        tapLetGo = clock;
        // On ice the press has not braked yet; it does now, for as long as it was down.
        if (ice) tapDebt = Math.max(0, tune.brake * (clock - brakeDownAt) - Math.max(0, pressV - Math.hypot(v, slip)));
      } else if (drifting && !taxi.braking) {
        if (driftLetGo < 0) driftLetGo = clock;
        unwind = asking ? 0 : unwind + dt;
        // The release itself pays on the chrome wheels; without them, or short of the 30°, it takes the gas.
        if ((onGas || (pays && brakeWas)) && tune.driftKick && swept >= (DRIFT_HOLD_KICK_DEG * Math.PI) / 180 && !taxi.stun) {
          drifting = false;
          if (!onGas) paidLetGo = clock;
          payDrift();
        } else if (unwind > DRIFT_UNWIND) {
          drifting = false;
          chainTier = 0;
        }
      }
      // Held as long as one may be (`DRIFT_HOLD_MAX`). With neither pedal down it only ends.
      if (drifting && uturnLeft <= 0 && tune.driftHoldMax > 0 && (driftAge += dt) >= tune.driftHoldMax) {
        drifting = false;
        pressSpent = Boolean(taxi.braking);
        if ((taxi.braking || onGas) && tune.driftKick && swept >= (DRIFT_HOLD_KICK_DEG * Math.PI) / 180 && !taxi.stun) payDrift();
        else chainTier = 0;
      }
    }
    if (!hold && taxi.braking && !brakeWas) {
      // A second press ends a drift — braking is braking.
      drifting = false;
    }
    if (!hold && !taxi.braking && brakeWas && tune.drift && clock - brakeDownAt <= DRIFT_TAP
      && v >= tune.driftMinV && asking && !taxi.stun) {
      drifting = true;
      unwind = 0;
      swept = 0;
    }
    brakeWas = Boolean(taxi.braking);
    const icy = ice && drifting && uturnLeft <= 0;
    // Given back only once the press has outlasted a tap.
    if (!icy || !taxi.braking) giveBack = 0;
    else if (giveBack > 0 && clock - brakeDownAt >= tune.driftHoldMin) {
      const sp = Math.hypot(v, slip);
      const to = Math.min(giveBack, sp + DRIFT_GIVE_BACK * dt);
      if (to > sp && sp > 1e-3) { v *= to / sp; slip *= to / sp; }
      if (to >= giveBack) giveBack = 0;
    }
    if (!drifting) charge = 0;
    else if (fitted.slide && hold && taxi.braking && uturnLeft <= 0 && clock - brakeDownAt >= tune.driftHoldMin
      && (asking || (!ice && Math.abs(slip) > DRIFT_CHARGE_SLIP))) charge += dt;
    taxi.slideLevel = chargeLevel();
    taxi.slideCharging = charge > 0;
    if (drifting && !hold) {
      unwind = asking ? 0 : unwind + dt;
      if (v < DRIFT_END_V || backing) {
        drifting = false;
        chainTier = 0;
      } else if (unwind > DRIFT_UNWIND) {
        drifting = false;
        // Unwound on its own: the one ending that pays.
        const onGas = gas ? (gasHeld() || locoHeld()) : true;
        if (tune.driftKick && onGas && swept >= (DRIFT_KICK_DEG * Math.PI) / 180 && !taxi.stun) payDrift();
        else chainTier = 0;
      }
    }
    if (kickLeft > 0 && !held) v = Math.max(v, kickV);
    laneEase = Math.min(1, laneEase + dt / PILOT_EASE);
    const speed = Math.max(Math.abs(v), tune.turnFloorV);
    const circle = Math.max(tune.turnTight, tune.turnTop * (speed / Math.max(top, 1e-3)) ** 2);
    // (The turn rate is the speed's size, so a reversing car steers too — and a stopped one still not.)
    let rateCap = Math.min(TURN_MAX, speed / circle) * (drifting ? tune.driftTurn : 1);
    let wantSpin = 0;
    let pinned = null;
    let sideOn = 0;
    // Letting go of the stick lets go of the detent.
    if (target == null) dropDetent('stick let go');
    // A pilot turn under way is finished hands off, on the street it chose (`PILOT_DONE`).
    const resume = target == null && pilotTurn == null && pilotDeferred != null;
    const finishing = target == null && (pilotTurn != null || resume);
    // A push that starts more than `PILOT_TO` off the nose is a turnaround (`PILOT_SAFE`).
    // Off the heading the car had when the push *started* (`pushYaw`), at any point while it is held:
    // the clip's flick landed 133° off and only swung past 135° a frame later.
    if (target == null) pilotVeto = false;
    else if ((tune.pilotVeto ?? 1) && Math.abs(wrap(target - pushYaw)) > PILOT_TO) pilotVeto = true;
    if (finishing) target = pilotTurn ? pilotTurn.want : pilotDeferred;
    if (target == null || resume) pilotDeferred = null;
    // A push takes the car back from a junction's path (`LANE_THROUGH`).
    if (target != null) through = null;
    if (passing != null) wantSpin = Math.max(-rateCap, Math.min(rateCap, wrap(passing - yaw) * PASS_GAIN));
    else if (target != null) {
      if (assist && !turnMode && !stickJudged) target = settleOn(target, assistRad);
      if (debug.corrected != null && target !== debug.corrected) debug.snapped = target;
      // Not backing up: lane assist steers toward the lane running the way the car is *going*. Not
      // while the pilot is flying a turn either: it owns the line until the turn is done.
      if (tune.laneSettle && Math.abs(slip) > LANE_SETTLE) laneEase = 0;
      const thumb = target;
      if (against && (backing || drifting || uturnLeft > 0 || roads.distance(x, z) > tune.bodyR + WALL_NEAR)) against = false;
      if (!against || (squareOn != null && Math.abs(wrap(thumb - squareOn)) > PUSH_MOVED)) squareOn = null;
      const wallN = against ? roads.normal(x, z) : null;
      if (wallN) rateCap = Math.max(rateCap, WALL_NOSE);
      // How squarely the stick asks into the wall: 1 is straight in, 0 along it.
      const into = wallN ? -(Math.cos(thumb) * wallN.x - Math.sin(thumb) * wallN.z) : 0;
      if (assist && !backing && !drifting && !pilotTurn && into <= 0) target = laneAssist(target, v);
      // The turn detent: a nose coming round onto a street is held on it (`DETENT`).
      // Once caught it holds for as long as the stick stays put near that street — the corner's own
      // swing counter (`cornerSwept`) runs out 0.3s after the nose settles, and letting go of the
      // catch then swung the car on to the stick (124° on a push read as 124°, held 90° for 0.4s).
      // Not under `turnSteer`, where a held push is a turn that keeps going, not a heading.
      if (!tune.turnDetent || turnMode || backing || drifting || uturnLeft > 0 || pilotTurn) {
        dropDetent(drifting ? 'drift' : uturnLeft > 0 ? 'U-turn' : backing ? 'reversing' : pilotTurn ? 'pilot' : 'off');
      } else if (detentAt == null && Math.abs(cornerSwept) >= DETENT_FROM) {
        const street = streetYaw(yaw);
        debug.detentArmed = wrap(street);
        debug.detentOff = wrap(yaw - street);
        if (Math.abs(wrap(yaw - street)) < DETENT) {
          detentAt = wrap(street);
          detentSign = Math.sign(cornerSwept);
          detentStick = target;
          debug.detentEvent = { why: 'caught', t: clock };
        }
      }
      if (detentAt != null) {
        // How far the stick asks past the street, the way the corner was turning (negative is short).
        const past = wrap(target - detentAt) * detentSign;
        // A thumb that *moves* after the catch is a new instruction and is obeyed — so a held
        // detent never stiffens the straight that follows; only the overswing it caught is ignored.
        const moved = Math.abs(wrap(target - detentStick)) > DETENT_MOVE;
        if (past >= DETENT_BREAK) dropDetent('pushed past');
        else if (past <= -DETENT) dropDetent('pushed short');
        else if (moved) dropDetent('stick moved');
        else {
          target = detentAt;
          debug.detent = true;
        }
      }
      // The corner pilot steers the turn itself (`PILOT_*`), and scrubs what the arc cannot carry.
      debug.pilot = null;
      debug.stickYaw = finishing ? null : target;
      const pilot = assist && !turnMode && !backing && !drifting && uturnLeft <= 0 && !taxi.stun && !pilotVeto && !carryOn && !flickT
        ? cornerPilot(target, speed, top, dt, finishing, rateCap) : null;
      cutting = pilot?.cut ?? false;
      if (!pilot && pilotTurn) endPilotTurn();
      if (!assist || turnMode || backing || drifting || uturnLeft > 0 || taxi.stun || pilotVeto) pilotWant = null;
      if (pilot) {
        const share = Math.min(1, tune.pilot);
        target = wrap(target + wrap(pilot.heading - target) * share);
        if (Math.abs(v) > pilot.vmax) {
          const scrub = Math.min(Math.abs(v) - pilot.vmax, PILOT_BRAKE * share * dt);
          v -= Math.sign(v) * scrub;
        }
      }
      if (into > 0 && (!pilot || pilot.hold)) {
        const side = Math.sign(Math.cos(thumb) * -wallN.z - Math.sin(thumb) * wallN.x) || 1;
        if (into > WALL_SQUARE) squareOn ??= thumb;
        if (squareOn != null) { target = thumb; pinned = wallN; } else target = Math.atan2(-wallN.x * side, -wallN.z * side);
      }
      const most = tune.onePush && pilot?.hold ? Math.min(rateCap, PILOT_GLIDE) : rateCap;
      let turnBy = wrap(target - yaw);
      if (carryOn && turnBy * carryOn < 0) turnBy += carryOn * 2 * Math.PI;
      else if (rolled && turnBy * rolled < 0 && Math.abs(rollErr) > Math.PI) turnBy += rolled * 2 * Math.PI;
      const cap = flickT > 0 && flickT <= FLICK_SOFT ? most * FLICK_RATE : most;
      wantSpin = Math.max(-cap, Math.min(cap, turnBy * tune.turnGain));
    } else if (assist) {
      // Hands off: lane assist steers it into the lane at `laneRate`, or, off any lane, the street
      // magnet settles the heading onto a street at its own rate. Not at the stick's
      // `turnGain`: against the swing's own lag (`yawLag` 0.11s) a gain of 8 is a damping ratio of
      // ~0.55, and the first cut overshot its aim by 11° — which carried the nose out of the lane
      // window, let go of it, and ran the car diagonally onto the far kerb. 2.5 is ~0.95.
      const settleTo = settleOn(yaw, assistRad);
      if (settleTo !== yaw) debug.snapped = settleTo;
      const follow = backing || drifting || uturnLeft > 0 || taxi.stun ? (through = null) : followThrough(v);
      const lane = backing || drifting ? yaw : follow ?? laneAssist(yaw, v, false);
      // Where there is a lane to hold, lane assist does the settling: the magnet pulling for the
      // street's exact direction fought it to a standstill (with `settle` 3 against 2.5 the nose sat
      // 5° off the street and took four seconds to close a lane's width).
      target = debug.keep ? lane : settleTo;
      wantSpin = Math.max(-rateCap, Math.min(rateCap,
        debug.keep ? wrap(lane - yaw) * tune.laneRate : wrap(settleTo - yaw) * tune.settle));
    }
    if (target == null) debug.stickYaw = null;
    debug.target = target;
    debug.reverse = backing;
    debug.reverseClock = reverseClock;
    debug.turnMode = turnMode;
    debug.assistRad = assistRad;
    spin += (wantSpin - spin) * Math.min(1, dt / tune.yawLag);
    // The U-turn's half turn: π over `UTURN_TIME`, tightened or widened by the stick
    // (`UTURN_STEER`), and stopped exactly on the heading it was going for.
    if (uturnLeft > 0) {
      let steer = 0;
      if (target != null) steer = Math.max(-1, Math.min(1, (wrap(target - yaw) * uturnDir) / (Math.PI / 2)));
      const rate = (Math.PI / UTURN_TIME) * UTURN_STEER ** steer;
      spin = uturnDir * Math.min(rate, uturnRest / dt);
      uturnRest -= Math.abs(spin) * dt;
      uturnLeft = uturnRest / Math.PI * UTURN_TIME || 1e-6;
    }
    // On ice: the course comes round to the stick, and the nose hangs inside it.
    let course = 0;
    let iceV = 0;
    if (icy) {
      const was = Math.hypot(v, slip);
      course = yaw + Math.atan2(slip, v);
      iceErr = target == null ? 0 : wrap(target - course);
      // Square behind, either way round is as near: keep going the way it was.
      if (iceDir && Math.abs(iceErr) > 2.6) iceErr = iceDir * Math.abs(iceErr);
      if (Math.abs(iceErr) > ICE_SWAP) iceDir = Math.sign(iceErr);
      // Let go of the brake and off the gas, the tyres bite back over `driftGripRamp`.
      if (!taxi.braking) driftT += dt;
      const bite = Math.min(1, driftT / Math.max(tune.driftGripRamp, 1e-3)) ** 2;
      const rate = tune.iceTurn * (1 + bite) * Math.max(-1, Math.min(1, iceErr / ICE_EASE));
      course += Math.abs(rate * dt) > Math.abs(iceErr) ? iceErr : rate * dt;
      const most = (tune.iceAngle * Math.PI) / 180;
      const rest = target == null ? 0 : iceDir * ICE_REST * (1 - bite);
      const lead = Math.max(-most, Math.min(most, iceErr + rest));
      spin = wrap(course + lead - yaw) * Math.min(1, ICE_NOSE * dt) / dt;
      iceV = Math.max(0, was - ICE_SCRUB * dt);
    }
    const turned = spin * dt;
    yaw = wrap(yaw + turned);
    if (drifting) swept += Math.abs(turned);
    // One corner: the same way round, without the nose resting in between.
    if (Math.abs(spin) < CORNER_SPIN) cornerQuiet += dt;
    else cornerQuiet = 0;
    if (cornerQuiet > CORNER_QUIET
      || (Math.abs(spin) >= CORNER_SPIN && Math.sign(turned) * Math.sign(cornerSwept) < 0)) cornerSwept = 0;
    cornerSwept += turned;
    // Turning the nose leaves the velocity where it was: what was forward is now partly sideways.
    // (Left is +yaw; a swing to the left leaves the car sliding to its right.)
    const c = Math.cos(turned);
    const sn = Math.sin(turned);
    [v, slip] = [v * c + slip * sn, slip * c - v * sn];
    // The tyres take the sideways part back, as fast as they grip and no faster.
    if (icy) {
      v = iceV * Math.cos(course - yaw);
      slip = iceV * Math.sin(course - yaw);
    } else if (uturnLeft > 0) {
      // The hairpin carries its speed round with the nose.
      v = Math.hypot(v, slip);
      slip = 0;
    } else if (drifting && hold) {
      // A handbrake drift carves rather than scrubs: what the tyres take back from the slide goes
      // onto the nose, so the car keeps its speed round the corner with the tail out. Scrubbed
      // away as below, a 70° flick at 20 u/s left 5 u/s on the nose a quarter second later and the
      // slide ended under `DRIFT_END_V` mid-corner.
      // The friction curve (Tyler, 2026-11-29: "hand brake is too slide-y. Needs a friction curve"):
      // loose as it breaks away, then the tyres bite back, from `driftHoldGrip` to the full
      // `latGrip` over `driftGripRamp` seconds on an ease-in — so the flick swings the tail out and
      // the car hooks up again rather than sliding on across the road. A 70° flick at 20 u/s is
      // sliding sideways at 6.4 u/s half a second later, against 12.4 at a flat 18.
      // The curve's clock runs only once the brake is let go (Tyler, 2026-12-21: "when holding the
      // brake around a corner I think we need to give the taxi more slide / drift"). It used to run
      // from the press, so a brake held round a corner hooked up again 0.4s in, with the thumb still
      // on the pedal — and once a tap became a plain brake (`DRIFT_HOLD_MIN`), a quarter of the
      // grip was back before a hold even counted. Held, the rear stays at `driftHoldGrip`: the
      // handbrake is what keeps the tail out, and letting go is what hooks it up.
      if (!taxi.braking) driftT += dt;
      const bite = Math.min(1, driftT / Math.max(tune.driftGripRamp, 1e-3)) ** 2;
      const loose = fitted.slide ? Math.max(tune.driftHoldGrip, DRIFT_CHARGE_GRIP) : tune.driftHoldGrip;
      const grip = loose + (Math.max(tune.latGrip, loose) - loose) * bite;
      const sp = Math.hypot(v, slip);
      slip -= Math.sign(slip) * Math.min(Math.abs(slip), grip * dt);
      v = Math.sign(v || 1) * Math.sqrt(Math.max(0, sp * sp - slip * slip));
    } else {
      // The catch thins out with speed (`CATCH_TOP`).
      const fast = Math.min(1, Math.abs(v) / Math.max(top, 1e-3));
      const caught = tune.slipCatch * Math.max(0, 1 + ((tune.catchTop ?? 1) - 1) * fast);
      const grip = drifting ? tune.driftGrip : tune.latGrip + caught * Math.abs(slip);
      slip -= Math.sign(slip) * Math.min(Math.abs(slip), grip * dt);
    }
    if (drifting && !icy) v = Math.max(0, v - DRIFT_SCRUB * dt);
    // A hard turn above cruise costs speed.
    if (v > tune.cruise && !icy) v = Math.max(tune.cruise, v - tune.turnScrub * (spin / rateCap) ** 2 * dt);

    // --- Up the drawbridge's rising leaf: Mega Air (`MEGA_AIR_REACH`).
    const bridge = tune.bridgeGate && tune.bigAir ? drawbridge() : null;
    const stunt = bridge?.stunt;
    if (smashing) {
      // Through the arms on a flat deck: knock the far one on the way out, and the wall is back once
      // the car is past it, turned round, or the arms are up.
      const arms = bridge?.arms;
      const past = arms && (smashing.dir > 0 ? z > arms.z1 + tune.bodyR : z < arms.z0 - tune.bodyR);
      const back = arms && (smashing.dir > 0 ? z < arms.z0 - tune.bodyR - 1 : z > arms.z1 + tune.bodyR + 1);
      // Through it, not over it: a Mega Air clears the far arm by ten units, and a hop off a leaf
      // that has barely moved (sim/traffic.js `megaRamp`) comes down short of it and goes through.
      if (past && airborneHeight(taxi) < ARM_TOP) stunt?.knock(smashing.far, { dir: smashing.dir, v, x });
      if (!bridge?.barred || past || back) smashing = null;
    }
    // How much road there is straight on from `z0`, past the far bank, to come down on: a jump
    // may fly any distance, but not into a building at the end of the street (`planJump`).
    const runwayFrom = (atX, z0, dir, bankZ) => {
      const from = Math.abs(bankZ - z0);
      for (let d = from; d < from + JUMP_RUNWAY; d += 0.5) {
        if (roads.distance(atX, z0 + dir * d) < tune.bodyR) return Math.max(from + 1, d - JUMP_STOP);
      }
      return from + JUMP_RUNWAY;
    };
    let verdict = null;
    if (stunt && tune.bridgeSmash) {
      const a = stunt.angle();
      verdict = !bridge.barred || !(loco || (onPedal && kickInHand())) || a > stunt.window.to ? null
        : bridge.state?.phase === 'lifting' || a >= SMASH_FLAT ? 'go' : 'flat';
    } else if (stunt) verdict = stunt.gate({ boost: loco }) === 'go' ? 'go' : null;
    if (verdict && !smashing && v >= HOP_MIN_V && !drifting && uturnLeft <= 0) {
      const along = -Math.sin(yaw);
      const dir = Math.sign(along);
      const arms = bridge.arms;
      // How far short of the near arm the nose is, and how far off the span's middle the body.
      const gap = dir > 0 ? arms.z0 - z : z - arms.z1;
      if (Math.abs(along) >= Math.cos(ARCH_ALIGN)
        && Math.abs(x - arms.cx) < arms.half && gap > -0.5 && gap <= tune.bodyR + MEGA_AIR_REACH) {
        const laneId = bridge.laneIds[dir > 0 ? 0 : 1];
        // The arms only give to a taxi that will clear the gap: too slow for the angle the leaves are
        // at, they are the wall they are to a taxi off the gas. Nothing falls short into the river.
        if (verdict === 'go' && bridgeAir()) {
          const h0 = stunt.hingeFor(laneId);
          const rate = bridge.state?.phase === 'lifting' ? LEAF_RATE : 0;
          if (h0 && stunt.angle() > SMASH_FLAT && !clearsGap(v, (h0.z - z) * dir, stunt.angle(), stunt.leafLen,
            { top, pull: tune.locoAccel * fitted.pull * fitted.locoPull, rate })) verdict = null;
        }
        if (verdict === 'flat') {
          smashing = { dir, far: bridge.laneIds[dir > 0 ? 1 : 0] };
          stunt.knock(laneId, { dir, v, x });
        }
        const hinge = verdict === 'go' && stunt.hingeFor(laneId);
        const lane = net.laneById.get(laneId);
        const ahead = lane?.exits.map((id) => net.turnById.get(id)).find((tn) => tn.hand === 'straight');
        const beyond = ahead && net.laneById.get(ahead.outLane);
        if (hinge && beyond) {
          yaw = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
          spin = 0;
          slip = 0;
          const phys = bridgeAir();
          if (!phys) v = Math.max(v, top);
          archV = v;
          kickSpentAt = null;
          // The traffic model's own arc (sim/traffic.js, `hopKind: 'bridge'`): up the leaf at its
          // live angle, off the tip, the double flip, the slow-mo, and down past the far bank.
          const land = beyond.path.at(0).z + hinge.dir * MEGA_AIR_PAST;
          launchHop(taxi, true);
          taxi.hopKind = 'bridge';
          taxi.stuntFree = phys;
          taxi.rampV = v;
          if (phys) {
            const bank = hinge.z + hinge.dir * 2 * stunt.leafLen;
            taxi.stuntRunway = runwayFrom(x, hinge.z, hinge.dir, bank + hinge.dir * JUMP_BANK);
          }
          taxi.airPlan = null;
          taxi.megaPlan = null;
          taxi.hopLen = Math.abs(land - z);
          taxi.stuntHinge = hinge.z;
          taxi.stuntDir = hinge.dir;
          taxi.stuntLand = land;
          taxi.stuntTip = null;
          stunt.knock(laneId, { dir, v, x });
          // The wall is off until the far arm is behind it: a hop off a low leaf lands between the
          // arms, and the far one goes the way the flat smash's does.
          smashing = { dir, far: bridge.laneIds[dir > 0 ? 1 : 0] };
        }
      }
    }

    // --- Up a parked ramp truck (`RAMP_*`): square enough to it, on it, and fast enough. The truck is
    // not in the way of a taxi lined up on its ramp: the corner sidestep steps round whatever is ahead,
    // and it walked a car driving straight down its lane 0.8 out to the side before it got to the toe.
    for (const ramp of ramps) {
      const a = (x - ramp.x) * ramp.dx + (z - ramp.z) * ramp.dz;
      const side = (x - ramp.x) * -ramp.dz + (z - ramp.z) * ramp.dx;
      ramp.capsule.open = v >= HOP_MIN_V && a > -RAMP_FUNNEL && a <= 0.6 && rampCatches(ramp, side)
        && Math.cos(yaw) * ramp.dx - Math.sin(yaw) * ramp.dz >= Math.cos(ARCH_ALIGN_SLIDE);
    }
    if (ramps.length && tune.bigAir && taxi.hopFrom == null && v >= HOP_MIN_V && uturnLeft <= 0) {
      const hx = Math.cos(yaw);
      const hz = -Math.sin(yaw);
      for (const ramp of ramps) {
        const rx = x - ramp.x;
        const rz = z - ramp.z;
        const a = rx * ramp.dx + rz * ramp.dz;
        const side = rx * -ramp.dz + rz * ramp.dx;
        if (a < -RAMP_REACH || a > 0.6 || !rampCatches(ramp, side)) continue;
        if (hx * ramp.dx + hz * ramp.dz < Math.cos(ARCH_ALIGN_SLIDE)) continue;
        // A slide far enough round to pay is paid at the toe, as the arch does.
        if (drifting && tune.driftKick && !taxi.stun && swept >= (DRIFT_HOLD_KICK_DEG * Math.PI) / 180) payDrift();
        drifting = false;
        if (kickInHand()) {
          v = Math.max(v, kickV, top);
          kickSpentAt = null;
        }
        const spinWay = Math.sign(slip || spin || 1);
        yaw = Math.atan2(-ramp.dz, ramp.dx);
        spin = 0;
        slip = 0;
        archV = v;
        climbing = { ramp, side, a };
        launchRamp(taxi, { v, run: ramp.lip - a, lip: ramp.lip, y0: ramp.y0, th: ramp.th, window: ramp.window, spin: spinWay, roll: ramp.roll });
        break;
      }
    }

    // --- Off the arch: the hop, or Big Air with a kick in hand or the rocket lit (`ARCH_ALIGN`).
    const deck = deckHeightAt(x, z);
    if (!Number.isFinite(deck.toCrest)) archLaunched = false;
    else if (tune.bigAir && !archLaunched && uturnLeft <= 0) {
      const fast = Math.hypot(v, slip) >= HOP_MIN_V;
      const sliding = drifting && pays && !taxi.stun
        && swept >= (DRIFT_HOLD_KICK_DEG * Math.PI) / 180 && fast;
      // ...or one the railing ended a few units back, with no kick paid since (see `wallSlideAt`).
      const scraped = !sliding && wallSlideAt != null && kickLeft <= 0 && !taxi.stun && fast
        && taxi.travelled - wallSlideAt <= DRIFT_LAUNCH_GRACE;
      const kickedAlready = kickInHand();
      const along = -Math.sin(yaw);
      const ahead = deck.toCrest * Math.sign(along);
      const rocket = loco && Boolean(fitted.archAir);
      const go = sliding || scraped || ((loco || (onPedal && kickedAlready)) && v >= HOP_MIN_V && (!drifting || rocket));
      const align = sliding || scraped || kickedAlready || rocket ? ARCH_ALIGN_SLIDE : ARCH_ALIGN;
      if (go && Math.abs(along) >= Math.cos(align) && ahead > 0 && ahead <= HOP_LEN / 2) {
        archLaunched = true;
        if (sliding || scraped) {
          drifting = false;
          wallSlideAt = null;
          kickTier();
        }
        drifting = false;
        const kicked = kickInHand();
        const big = kicked || rocket;
        // The roll goes the way the car was sliding or turning as it left (see `airRollAt` in
        // sim/traffic.js), read before the squaring below zeroes both.
        const spinWay = Math.sign(slip || spin || 1);
        // Squared onto the bridge: +z is yaw −π/2.
        yaw = along > 0 ? -Math.PI / 2 : Math.PI / 2;
        spin = 0;
        slip = 0;
        if (big) {
          v = Math.max(v, kicked ? kickV : 0, top);
          kickSpentAt = null;
        }
        archV = v;
        // Flown on the physics at the speed it leaves with (`planBigAir`), not `taxi.v`, which this
        // frame has not written yet.
        launchHop(taxi, big, { v, dz: along > 0 ? 1 : -1, spin: spinWay });
      }
    }

    // --- Move, then push the body back out of anything it went into. Sub-stepped so a tuned-up
    // speed cannot tunnel through a thin strip of river.
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    // The taxi's left on the ground: (-sin yaw, -cos yaw).
    const lx = -Math.sin(yaw);
    const lz = -Math.cos(yaw);
    let wx = fx * v + lx * slip;
    let wz = fz * v + lz * slip;
    const R = tune.bodyR;
    const px = x;
    const pz = z;
    let speed0 = Math.hypot(wx, wz);
    const steps = Math.max(1, Math.ceil((speed0 * dt) / (R * 0.5)));
    let touched = null;
    // Where the body last met a wall, on the wall's face: the sparks come off it.
    let hitX = 0;
    let hitZ = 0;
    // The hardest the body went *into* a wall this frame, u/s — the haptic's measure of a hit.
    let impact = 0;
    // And into a breakable wall it went through, u/s, or 0.
    let smashed = 0;
    // The sidestep round the columns and the corners this frame, summed, for the lean.
    let nudgeX = 0;
    let nudgeZ = 0;
    for (let k = 0; k < steps; k++) {
      x += (wx * dt) / steps;
      z += (wz * dt) / steps;
      // Round the columns first, so a wall beside one still has the last word.
      if (nudgePosts.length) {
        const sp = Math.hypot(wx, wz);
        const moving = sp > STOPPED_V;
        const n = nudgeRoundPosts(x, z, moving ? wx / sp : null, moving ? wz / sp : null, (sp * dt) / steps,
          taxi.monster ? NUDGE_BODY_MONSTER : NUDGE_BODY, nudgePosts, roads.distance);
        x += n.x;
        z += n.z;
        nudgeX += n.x;
        nudgeZ += n.z;
      }
      // ...and round any corner it is about to clip, before the wall model meets it head-on.
      if (tune.cornerReach > 0) {
        const sp = Math.hypot(wx, wz);
        if (sp > STOPPED_V) {
          const n = nudgeRoundCorners(x, z, wx / sp, wz / sp, (sp * dt) / steps, R, roads, tune.cornerReach);
          x += n.x;
          z += n.z;
          nudgeX += n.x;
          nudgeZ += n.z;
        }
      }
      // A few passes: a push out of one wall can land in the rounded seam of the next.
      for (let pass = 0; pass < 4; pass++) {
        const d = roads.distance(x, z);
        if (d >= R) break;
        const n = roads.normal(x, z);
        if (!n) break;
        // A breakable wall met hard enough goes, and the car goes on through the hole with
        // `smashKeep` of its speed — before the push-out, so the field is re-read without it.
        const wall = tune.smashV > 0 ? roads.breakableAt(x, z, R) : null;
        const into0 = -(wx * n.x + wz * n.z);
        if (wall && into0 >= tune.smashV) {
          const sp = Math.hypot(wx, wz) || 1;
          const hit = onSmash({ chunk: wall.chunk, x, z, dx: wx / sp, dz: wz / sp, into: into0, r: R }) ?? {};
          smashed = Math.max(smashed, into0);
          const keep = hit.wrecked ? 0 : tune.smashKeep;
          wx *= keep;
          wz *= keep;
          v *= keep;
          speed0 *= keep;
          continue;
        }
        x += n.x * (R - d);
        z += n.z * (R - d);
        // Only what is going *into* the wall goes; what runs along it is kept whole.
        const into = wx * n.x + wz * n.z;
        if (into < 0) { wx -= into * n.x; wz -= into * n.z; impact = Math.max(impact, -into); }
        touched = n;
        hitX = x - n.x * R;
        hitZ = z - n.z * R;
      }
    }
    // (`touched` or not: a body slid exactly along a wall sits on the last bit of `d >= R`.)
    if (pinned) {
      const way = wayPast(debug.stickYaw ?? yaw, pinned);
      if (way) {
        const by = Math.min(WALL_SIDE * dt, Math.abs(way));
        const sx = -pinned.z * Math.sign(way);
        const sz = pinned.x * Math.sign(way);
        x += sx * by;
        z += sz * by;
        sideOn = Math.sign(sx * lx + sz * lz);
      }
    }
    const step = Math.hypot(x - px, z - pz);
    // A slide that only grazed the wall slides on along it (`ICE_GRAZE`), tail still out.
    const grazed = touched && icy && drifting && speed0 > 1e-6 && Math.hypot(wx, wz) / speed0 >= ICE_GRAZE;
    if (grazed) {
      const sp = speed0 * Math.pow(tune.wallKeep, dt);
      const off = wrap(Math.atan2(-wz, wx) - yaw);
      v = sp * Math.cos(off);
      slip = sp * Math.sin(off);
    } else if (touched) {
      uturnLeft = 0;
      // A wall ends the drift unpaid, and the chain with it — as a hit does in the game's.
      if (drifting) {
        chainTier = 0;
        if (pays && swept >= (DRIFT_HOLD_KICK_DEG * Math.PI) / 180) wallSlideAt = taxi.travelled;
      }
      drifting = false;
      // Sliding: the tuned share of the speed per second (1 is ice), carried on the nose rather than
      // left as slip for the tyres to scrub — and the nose swings to follow the wall, picking
      // whichever way along it is nearer the way the car was pointing.
      const along = speed0 > 1e-6 ? Math.hypot(wx, wz) / speed0 : 0;
      const speed = speed0 * Math.min(1, along / WALL_GLANCE) * Math.pow(tune.wallKeep, dt);
      // Backing up, it slides tail first: the tangent nearer the tail, and the tail swung onto it.
      const dir = v < 0 ? -1 : 1;
      let tx = -touched.z;
      let tz = touched.x;
      if ((tx * fx + tz * fz) * dir < 0) { tx = -tx; tz = -tz; }
      const off = wrap(Math.atan2(-tz, tx) - (dir < 0 ? yaw + Math.PI : yaw));
      // The swing scales with how much of the motion ran along the wall: all of it at a glance,
      // none head-on — or a square hit would stop the car and then turn it along the wall and
      // drive it off, whichever way the rounding picked, with the stick still pushing straight in.
      const swing = tune.wallTurn * Math.min(1, along / WALL_GLANCE) * dt;
      if (!tune.wallHold || debug.stickYaw == null || dir < 0) yaw = wrap(yaw + Math.max(-swing, Math.min(swing, off)));
      v = speed * dir;
      slip = 0;
      against = Boolean(tune.wallHold);
    }
    // Up the kerb onto anything that is not road.
    if (KERB_LEAN) {
      // Wheel by wheel — see KERB_TRACK. Front-left, front-right, rear-left, rear-right; "right" is
      // (sin yaw, cos yaw), the traffic model's.
      const cf = Math.cos(yaw);
      const sf = -Math.sin(yaw);
      const ease = Math.min(1, KERB_RATE * dt);
      const rampEase = Math.min(1, SKATE_RATE * dt);
      for (let k = 0; k < 4; k++) {
        const along = k < 2 ? KERB_BASE : -KERB_BASE;
        const across = k % 2 === 0 ? -KERB_TRACK : KERB_TRACK;
        const px = x + cf * along - sf * across;
        const pz = z + sf * along + cf * across;
        const to = liftAt(px, pz);
        // A ramp is followed, not eased onto (`SKATE_RATE`): at the kerb's 12/s the body came only
        // 0.87 of the way up a 1.6 lip at 16 u/s and read as a bump in the floor.
        wheelLift[k] += (to - wheelLift[k]) * (onRamp ? rampEase : ease);
      }
      const [fl, fr, rl, rr] = wheelLift;
      taxi.kerbLift = (fl + fr + rl + rr) / 4;
      // Positive roll tips the top toward the car's right, so a high left side is positive; positive
      // pitch is nose-up (traffic.js's senses for both).
      taxi.kerbRoll = Math.atan2((fl + rl) - (fr + rr), 4 * KERB_TRACK);
      taxi.kerbPitch = Math.atan2((fl + fr) - (rl + rr), 4 * KERB_BASE);
    } else {
      const lift = liftAt(x, z);
      taxi.kerbLift += (lift - (taxi.kerbLift ?? 0)) * Math.min(1, KERB_RATE * dt);
    }

    // The nose leans the way the sidestep went: the angle between the way the car was going and the
    // way it went. Drawn only — `yaw` itself, which steers, never had it.
    let leanTo = 0;
    // (Not while it is sliding out of a corner: the nose is still coming round, and a lean on top read as
    // the taxi correcting 10 to 18° back the other way.)
    if ((nudgeX || nudgeZ) && !(tune.wallHold && Math.abs(slip) > LANE_SETTLE)) {
      const gx = wx * dt;
      const gz = wz * dt;
      if (Math.hypot(gx, gz) > 1e-6) {
        leanTo = Math.atan2(gx * (gz + nudgeZ) - gz * (gx + nudgeX), gx * (gx + nudgeX) + gz * (gz + nudgeZ));
        // Screen yaw is atan2(-z, x), so a turn to the left in x/z is a positive yaw.
        leanTo = Math.max(-NUDGE_LEAN, Math.min(NUDGE_LEAN, -leanTo));
      }
    }
    if (sideOn) leanTo = sideOn * WALL_LEAN;
    lean += (leanTo - lean) * Math.min(1, NUDGE_LEAN_RATE * dt);
    if (Math.abs(lean) < 1e-4) lean = 0;

    taxi.x = x;
    taxi.z = z;
    const round = taxi.oilYaw ?? 0;
    taxi.yaw = wrap(yaw + lean + round);
    // ...and how much of that is the drawn lean, which the suspension's body roll leaves out
    // (sim/traffic.js FREE_ROLL): a sidestep's lean swings the nose at up to 10 rad/s, which read as
    // a full corner's roll for a 0.3-unit slide round a column or a corner.
    taxi.freeLean = lean + round;
    taxi.v = v;
    // Against the traffic model's cruise, not the tuned one: the engine note and the body roll read it.
    // Its size: backing up is not a negative engine note.
    taxi.speedFactor = Math.abs(v) / SPEED;
    // For the rubber and the screech (main.js `layRubber`): sliding sideways, and drifting.
    taxi.freeSlip = slip;
    taxi.freeDrift = drifting;
    // A wall or a building hit, on the frame of contact only (main.js turns it into a haptic): how
    // hard the body went in, u/s, or 0. Sliding on along the wall is not news.
    taxi.freeWallHit = touched && !wallWas ? impact : 0;
    // A breakable wall gone through this frame: how hard it was hit, u/s, or 0.
    taxi.freeSmash = smashed;
    wallWas = Boolean(touched);
    // The wall it is against this frame, or null (main.js throws the sparks off it): the point of
    // contact on the wall's face, the wall's normal (out of it, toward the car), what the wall is
    // (`wallKind`) and how fast the car is sliding along it, u/s.
    taxi.freeContact = touched ? {
      x: hitX, z: hitZ, nx: touched.x, nz: touched.z, kind: roads.wallKind(hitX - touched.x * 0.3, hitZ - touched.z * 0.3),
      along: Math.abs(v),
    } : null;
    // The kick, for the flame (main.js `locoFlame`): burning double-barrelled while it holds.
    taxi.freeKick = kickLeft;
    taxi.freeUturn = uturnLeft > 0;
    taxi.driftTier = chainTier;
    debug.slip = slip;
    debug.drifting = drifting;
    debug.swept = swept;
    debug.detentAt = detentAt;
    debug.detentStick = detentAt == null ? null : detentStick;
    debug.detentSign = detentSign;
    debug.cornerSwept = cornerSwept;
    debug.clock = clock;
    debug.kick = kickLeft;
    debug.uturn = uturnLeft;
    taxi.travelled += step;
    project();
  }

  return {
    update,
    active: () => active,
    /** Put the body somewhere by hand (the tools). */
    place(nx, nz, nyaw) {
      x = nx; z = nz; yaw = nyaw; slip = 0; spin = 0; lean = 0;
      // A turn the pilot was flying belonged to where the car was (`PILOT_DONE`).
      pilotTurn = null; pilotWant = null; laneEase = 1; pilotVeto = false; stickWas = false; pushPick = null; settledStick = null; pilotDeferred = null; through = null; against = false; squareOn = null; restAt = null; cutting = false; pass = null; flicked = null; rollStick = null; rolled = 0; endFlick();
      // On the ground: a body put down by hand is not still flying whatever arc it was on.
      taxi.hopFrom = null; taxi.hopBig = false; taxi.hopKind = null; taxi.airPlan = null; taxi.megaPlan = null; archLaunched = false;
    },
    /** How the body is moving over the ground, u/s: the nose's speed and the slide together. */
    velocity() {
      const v = taxi.v;
      return { x: Math.cos(yaw) * v - Math.sin(yaw) * slip, z: -Math.sin(yaw) * v - Math.cos(yaw) * slip };
    },
    /**
     * Another player's cab in the way (Fare Thieves, src/thieves/match.js): move the body by
     * (dx, dz) and give it this velocity. The model keeps its own x/z, so writing `taxi.x` from
     * outside is undone on the next frame; what is not along the nose becomes slide, and the walls
     * have the last word when the next `update` moves it.
     */
    shove(dx, dz, vx, vz) {
      x += dx; z += dz;
      taxi.x = x; taxi.z = z;
      taxi.v = Math.cos(yaw) * vx - Math.sin(yaw) * vz;
      slip = -Math.sin(yaw) * vx - Math.cos(yaw) * vz;
      drifting = false; kickLeft = 0; uturnLeft = 0;
    },
    /** Hand the car a drift kick, as if one had just paid out (the tools). */
    kick(seconds = DRIFT_CHAIN.carry[0], speed = 0) { kickLeft = seconds; kickV = speed; },
    /** The live numbers (`FREE_TUNING` shape): write to them and the next frame drives on them. */
    tune,
    drivable: roads.inside,
    /** The field itself (`distance`, `normal`), for the tools. */
    collider: roads,
    /** The drawbridge's arms as the field has them now, or null. */
    gate: gateBox,
    /** The last frame's steering decisions, for the debug overlay. */
    debug,
    /** The tools' view onto the stick: as `toScreen` draws it, through whichever camera steers. */
    toScreen,
    /** What the collider was built from besides the boxes, so the drive recorder can rebuild it. */
    inputs: { posts, nudgePosts, capsules },
    /**
     * Every piece of the model's own state, as plain data, and its way back in: the drive recorder's
     * keyframes (game/driverec.js) and tools/drivereplay.mjs, which re-runs a recording from them.
     * Nothing in the game calls either.
     */
    state: () => structuredClone({ smashing, active, x, z, yaw, lean, slip, spin, unstagedAt, wasStaged, reverseClock, reverseArmed, drifting, unwind, brakeDownAt, brakeWas, clock, swept, kickV, kickLeft, kickSpentAt, wallSlideAt, archLaunched, archV, chainTier, chainLapse, driftT, driftAge, pressSpent, paidLetGo, uturnLeft, uturnDir, uturnRest, detentAt, detentSign, detentStick, driftLetGo, cornerSwept, cornerQuiet, wallWas, pilotWant, pilotTurn, laneEase, pilotVeto, stickWas, pushYaw, pushPick, settledStick, pilotDeferred, through, against, squareOn, restAt, restT, pushSide, turnDir, turnStick, turnAge, flickT, carryOn, rollStick, rollYaw, rollErr, rollArc, rolled, cutting, pass, flicked }),
    setState(st) { smashing = st.smashing; active = st.active; x = st.x; z = st.z; yaw = st.yaw; lean = st.lean; slip = st.slip; spin = st.spin; unstagedAt = st.unstagedAt; wasStaged = st.wasStaged; reverseClock = st.reverseClock; reverseArmed = st.reverseArmed; drifting = st.drifting; unwind = st.unwind; brakeDownAt = st.brakeDownAt; brakeWas = st.brakeWas; clock = st.clock; swept = st.swept; kickV = st.kickV; kickLeft = st.kickLeft; kickSpentAt = st.kickSpentAt; wallSlideAt = st.wallSlideAt; archLaunched = st.archLaunched; archV = st.archV; chainTier = st.chainTier; chainLapse = st.chainLapse; driftT = st.driftT; driftAge = st.driftAge ?? 0; pressSpent = st.pressSpent ?? false; paidLetGo = st.paidLetGo ?? -1; uturnLeft = st.uturnLeft; uturnDir = st.uturnDir; uturnRest = st.uturnRest; detentAt = st.detentAt; detentSign = st.detentSign; detentStick = st.detentStick; driftLetGo = st.driftLetGo; cornerSwept = st.cornerSwept; cornerQuiet = st.cornerQuiet; wallWas = st.wallWas; pilotWant = st.pilotWant; pilotTurn = st.pilotTurn; laneEase = st.laneEase; pilotVeto = st.pilotVeto ?? false; stickWas = st.stickWas ?? false; pushYaw = st.pushYaw ?? 0; pushPick = st.pushPick ?? null; settledStick = st.settledStick ?? null; pilotDeferred = st.pilotDeferred ?? null; through = st.through ?? null; against = st.against ?? false; squareOn = st.squareOn ?? null; restAt = st.restAt ?? null; restT = st.restT ?? 0; pushSide = st.pushSide ?? 0; turnDir = st.turnDir ?? 0; turnStick = st.turnStick ?? null; turnAge = st.turnAge ?? 0; flickT = st.flickT ?? 0; carryOn = st.carryOn ?? 0; rollStick = st.rollStick ?? null; rollYaw = st.rollYaw ?? 0; rollErr = st.rollErr ?? 0; rollArc = st.rollArc ?? 0; rolled = st.rolled ?? 0; cutting = st.cutting ?? false; pass = st.pass ?? null; flicked = st.flicked ?? null; },
  };
}
