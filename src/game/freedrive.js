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
import { SPEED, DRIFT_CHAIN, HOP_LEN, HOP_MIN_V, DRIFT_LAUNCH_GRACE, MEGA_AIR_PAST, launchHop, airborneHeight } from '../sim/traffic.js';
import { deckHeightAt } from '../city/river.js';
import { GRID_I, GRID_J, LANE, lineX, lineZ, riverBanks, SLAB_MARGIN, BIG_CITY } from '../city/grid.js';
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
// `DRIFT_KICK_DEG`, kicks out at `DRIFT_CHAIN.exit` times the Loco top for `DRIFT_CHAIN.carry`
// seconds and refunds `DRIFT_CHAIN.fuel` of the tank — the same tiers, chain window and refunds as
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
 * mario kart esque power slides", then "love this so much" of the shape it took). Every taxi's drift
 * pays one kick. With the wheels on, a handbrake held on past `DRIFT_HOLD_MIN` keeps charging it, in
 * three steps shown by the sparks off the rear wheels (game/slidesparks.js), and the gas pays the step
 * it had reached. `at` is seconds of charge, and a slide
 * only lasts as long as there is sideways speed to spend. So a corner at the gas pedal's speed is worth
 * the first step, one at Loco the second, and the third takes swinging it back the other way; `margin` and `carry` multiply the kick's speed over the
 * Loco top and how long it holds. Mostly the time: a tier-1 kick is already 1.4 times Loco, and much
 * past that the next corner arrives before the player does.
 *
 * Only a car that is really going sideways charges (`DRIFT_CHARGE_SLIP`, or its nose still swinging). A
 * brake held down a straight holds its speed too, and would otherwise be a free full charge. On ice
 * (`driftIce`) that is a car whose course is still coming round to the stick (`ICE_CORNERING`).
 */
export const DRIFT_CHARGE = Object.freeze({
  at: [0.25, 0.5, 0.8], margin: [1, 1.15, 1.3, 1.5], carry: [1, 1.4, 1.9, 2.5],
});
const DRIFT_CHARGE_SLIP = 2;    // u/s sideways
// The wheels carve while they are held, too: sideways grip in u/s², against `driftHoldGrip`'s 18. A stock
// slide off a 24 u/s corner needs 16 units of road to come round, and filmed on a real street it was into
// the far wall half a second in, with the charge barely blue. At this it needs 9, which is the street.
const DRIFT_CHARGE_GRIP = 32;
const DRIFT_HOLD_MIN = 0.2;  // a pad button's quick tap is ~0.1s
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
// top (game/drawbridge.js, BARRIER_POST_H * 0.72 + BARRIER_R) and a little.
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
// The kerb lean (`?kerblean=classic` lifts the body flat): each wheel climbs on its own, so a taxi
// with one side up on the pavement sits tilted toward the road, and one nosing up the kerb pitches
// up and then settles as the rear follows. The four contact points are the drawn taxi's — half
// track 1.0 and half wheelbase 1.2 (`CAR_W`/`CAR_LEN` · 0.6 under `TAXI_SCALE` 1.18), since the
// lean is about where the tyres visibly are. The body's height is their mean, so with one side up
// it rises half a kerb, and the tilt is the difference across the track and along the wheelbase.
const KERB_TRACK = 1.0;
const KERB_BASE = 1.2;
const KERB_LEAN = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('kerblean') !== 'classic';
// The body: a circle this wide in radius, in units. The taxi is 2 across and ~4 long as drawn; at
// 1.1 the nose stops a few tenths short of a wall it meets square on, and the flanks clear it.
const BODY_R = 1.1;
// How round the seams of the field are, in units (the `k` of a polynomial smooth min/max): where a
// bridge leaves the bank, where the ring road meets the coast, between a building box and the river.
const WALL_SMOOTH = 2;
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
  drift: 1, driftHold: 1, driftIce: 1, iceTurn: ICE_TURN, iceAngle: ICE_ANGLE, driftHoldMin: DRIFT_HOLD_MIN, driftHoldGrip: 18, driftGripRamp: 0.4, driftKick: 1, kickPower: 1, kickTime: 1, uturn: 1, turnDetent: 1, bigAir: 1, bridgeGate: 1, bridgeSmash: 1, driftGrip: DRIFT_GRIP, driftTurn: DRIFT_TURN, driftMinV: DRIFT_MIN_V,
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
});

// The pad's steering where it differs from the thumb's: the Drive panel keeps one steering profile
// per stick (game/drivetune.js, `PER_INPUT`), and `FREE_TUNING` above is the touch one. Empty is a
// pad that steers exactly like the thumb. The Save button (game/tunesave.js) writes here.
export const PAD_STEER = Object.freeze({});

/** A taxi with nothing fitted: every multiplier 1 (see `gear` on `createFreeDrive`). */
const STOCK = Object.freeze({ top: 1, pull: 1, slide: false });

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
/** Air between the taxi's flank and a column's shaft when it goes by, in units. */
export const NUDGE_MARGIN = 0.05;
/**
 * Half the taxi's drawn width: the sim's `CAR_W` 1.7 under `TAXI_SCALE` 1.18 is 2.0 across. Passed as
 * the body's radius for the columns only — sideways, which is the only way the sidestep moves it.
 */
export const NUDGE_BODY = 1.0;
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

/** Signed distance from (x, z) to an axis-aligned box: negative inside. */
function boxDistance(x, z, b) {
  const qx = Math.abs(x - b.cx) - b.hx;
  const qz = Math.abs(z - b.cz) - b.hz;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
}

/**
 * One box per cluster of buildings, off a height field from `buildHeightField` (game/sightline.js).
 * Cells taller than `minH` are flood-filled into footprints, each footprint becomes its bounding box,
 * and boxes within `gap` of each other merge — so an L-shaped building is one box, two buildings with
 * a car-width alley between them are one box, and no wall has a cell's staircase on it.
 *
 * @returns `[{ cx, cz, hx, hz }]`, centre and half-extents
 */
export function buildingBoxes(field, { minH = 1.2, gap = MERGE_GAP } = {}) {
  if (!field) return [];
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
  return boxes;
}

/**
 * Where the taxi can be, as a signed distance field: `distance(x, z)` is how far (x, z) is from the
 * nearest thing it cannot drive into, negative inside one. Free space is the road corridors (which is
 * what carries it over a bridge) unioned with the open ground — inside the ring road and off the
 * river — less the building boxes. Unions are a smooth max and differences a smooth min, both over
 * `smooth()`, so every corner where two of those meet is rounded and nothing has a crease to catch
 * on. `onRoad(x, z)` is the corridors alone (the kerb lift), and `inside(x, z)` is `distance >= 0`.
 *
 * @param boxes   `[{ cx, cz, hx, hz }]` — `buildingBoxes`
 * @param smooth  () => the seams' rounding, in units
 * @param extra   () => one more `{ cx, cz, hx, hz }` box that is solid this frame, or null
 * @param posts   round things it stops on, hard-edged, `[{ x, z, r }]`
 * @param capsules things standing on the road, `[{ ax, az, bx, bz, r }]` — see `distance`
 * @param breakables walls that come down, `{ chunks: [{ cx, cz, hx, hz, alive }], bounds }` — the
 *                 graveyard's (city/graveyard.js `WALL_SMASH`). A length stands in the field while
 *                 `alive`; `breakableAt` says which one a point is up against.
 */
export function createCollider(net = cityNetwork(), boxes = [], smooth = () => WALL_SMOOTH,
  { edgeReach = edgeReachDefault(), posts = [], capsules = [], extra = () => null, breakables = null } = {}) {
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
    const banks = riverBanks();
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
    // Something that comes and goes — the drawbridge's arms — cut out of everything, road included.
    const gate = extra();
    if (gate) free = smin(free, boxDistance(x, z, gate), k);
    // The capsules (the parked cruiser at the donut shop) stand *on* the road, so they come off
    // after the corridors are unioned in — subtracted inside `ground` like a building, the corridor
    // would hand the space straight back. A capsule rather than a box, and blended over the same
    // `k`, so the car's ends are round and the crevice between it and the kerb or the façade is
    // rounded shut rather than left as a notch to wedge in (Tyler, 2026-12-02: "so if it's boxy, it
    // doesn't get stuck in like a little corner or crevice").
    for (const c of capsules) free = smin(free, capsuleDistance(x, z, c), k);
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
    const river = banks ? Math.max(banks.z0 - z, z - banks.z1) : Infinity;
    const rim = edge(x, z);
    let post = Infinity;
    for (const p of posts) post = Math.min(post, Math.hypot(x - p.x, z - p.z) - p.r);
    let cap = Infinity;
    for (const c of capsules) cap = Math.min(cap, capsuleDistance(x, z, c));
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
    onRoad: (x, z) => road(x, z) >= 0,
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
 *                  game/upgrades.js): top speed and pull, and whether the wheels charge a slide (`DRIFT_CHARGE`). Kept apart from `tune`
 *                  so the Drive panel's sliders and saved values stay the stock car's
 * @param tune      the live numbers, a `FREE_TUNING` shape (default: a fresh copy of it)
 */
export function createFreeDrive({ taxi, stick, toScreen, live, assist = true, net = cityNetwork(),
  boxes = [], posts = [], nudgePosts = [], capsules = [], locoSpeed = () => FREE_LOCO_SPEED, locoHeld = () => taxi.boost, gasHeld = () => false,
  drawbridge = () => null, breakables = null, onSmash = () => ({}), gear = () => STOCK, tune = { ...FREE_TUNING } }) {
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
  const roads = createCollider(net, boxes, () => tune.wallSmooth, { posts, capsules, extra: gateBox, breakables });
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
  // Sideways speed, + to the taxi's left: what the tyres have not yet taken back. And the swing.
  let slip = 0;
  let spin = 0;
  // Where a staged taxi was standing on the frame it was let go, or null. See `begin`.
  let unstagedAt = null;
  let wasStaged = false;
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
  let chainTier = 0;
  let chainLapse = 0;
  // How long this drift has been sliding, seconds — the grip curve's clock.
  let driftT = 0;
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
    const cap = (tune.keepMax * Math.PI) / 180;
    // The aim point: on the lane's centre, this far ahead, never nearer than a car and a half. Left of
    // the centre is a turn to the right, which is -yaw.
    const ahead = Math.max(5, Math.abs(speed) * tune.laneLook);
    const aim = axis - Math.max(-cap, Math.min(cap, Math.atan2(best.lat, ahead)));
    // The fade is for a stick turning out of the lane on purpose; hands off there is no purpose to
    // let through, and fading on the car's own heading only weakened the pull back while the nose
    // was swinging across — 0.9 units of overshoot from a three-unit start at Loco.
    const share = Math.min(1, tune.laneAssist) * (fade ? 1 - off / window : 1);
    const out = wrap(heading + wrap(aim - heading) * share);
    debug.keep = { ax: best.c.ax, az: best.c.az, bx: best.c.bx, bz: best.c.bz, lat: best.lat,
      bend: wrap(out - heading), share };
    return out;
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
    }
    unstagedAt = null;
    slip = 0;
    spin = 0;
    lean = 0;
    taxi.free = true;
  }

  function end() {
    active = false;
    taxi.freeContact = null;
    if (!taxi.free) return;
    project();
    taxi.free = false;
    taxi.kerbLift = 0;
    taxi.kerbRoll = 0;
    taxi.kerbPitch = 0;
    wheelLift.fill(0);
  }

  function update(dt) {
    // Before the gate below: a release usually lands on a frame the player does not have the wheel.
    if (wasStaged && !taxi.staged) unstagedAt = { x: taxi.x, z: taxi.z };
    wasStaged = Boolean(taxi.staged);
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
    const top = (tune.loco ?? locoSpeed()) * fitted.top;
    // The kick holds its speed for its carry, and the brake ends it.
    if (kickLeft > 0) {
      kickLeft -= dt;
      if (taxi.braking || taxi.stun > 0 || kickLeft <= 0) {
        // Run out on its own, the kick still counts for a bridge a few units on (`DRIFT_LAUNCH_GRACE`).
        kickSpentAt = taxi.braking || taxi.stun > 0 ? null : taxi.travelled;
        kickLeft = 0;
        chainLapse = DRIFT_CHAIN.window;
      }
    } else if (chainTier > 0 && !drifting && (chainLapse -= dt) <= 0) chainTier = 0;
    const assistRad = (tune.assistDeg * Math.PI) / 180;
    // Reverse: the brake held on a stopped car starts a clock, and once it runs out the brake backs
    // the car up instead. Letting go of the brake ends it — the car rolls to a stop, or the gas
    // pulls it forward, braking out of the reverse first. A stall is no bar: backing out of what it
    // hit is the point. A stun is.
    const canReverse = taxi.braking && !(taxi.stun > 0) && tune.reverseSpeed > 0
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
    const held = !reversing && ((taxi.braking && !handbrake) || taxi.stalled || taxi.stun > 0);
    const gas = Boolean(tune.gasPedal);
    const loco = !held && locoHeld();
    const want = reversing ? -tune.reverseSpeed : held ? 0 : handbrake ? v : loco ? top
      : gas ? (gasHeld() ? Math.min(tune.gasTop * fitted.top, top) : creepWant()) : tune.cruise;
    if (reversing) {
      v = v > want ? Math.max(want, v - tune.reverseAccel * dt) : Math.min(want, v + tune.brake * dt);
    } else if (v < 0) {
      // Out of reverse: by the brake's rate when the gas or the brake is down (the stick let go with
      // the brake still held), else rolling to a stop.
      v = Math.min(Math.max(want, 0), v + (want > 0 || taxi.braking ? tune.brake : Math.max(tune.roll, 1)) * dt);
    } else if (v < want) v = Math.min(want, v + (gas ? (loco ? tune.locoAccel : tune.gasAccel) : tune.accel) * fitted.pull * dt);
    else v = Math.max(want, v - (held ? tune.brake : gas ? tune.roll : tune.coast) * dt);
    if (tapDebt > 0) {
      const pay = Math.min(tapDebt, tune.brake * dt, Math.max(0, v));
      v -= pay;
      tapDebt = v > 0 ? tapDebt - pay : 0;
    }
    const backing = v < -1e-3;
    // The stick aims the tail only while the car is meant to be backing. On the gas out of a reverse
    // the car is still rolling backwards for the third of a second the brake rate takes to stop it,
    // and aiming the tail then swung the nose away from where the stick was asking it to drive off.
    const aimTail = backing && !(gas && (gasHeld() || locoHeld()));

    // --- In the air (`launchHop`): the arc is the traffic model's, paced by `taxi.travelled`, and it
    // poses the body and fires the landing. Here the car only flies on: straight, at the speed it
    // left with, deaf to the stick and the brake (a distance-paced arc on a car that stops is a car
    // parked ten units up), and over whatever is under it — the far bank's walls are below it.
    if (taxi.hopFrom != null) {
      v = Math.max(taxi.v, archV);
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
      taxi.x = x;
      taxi.z = z;
      taxi.yaw = yaw;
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
      taxi.travelled += Math.hypot(x - px, z - pz);
      project();
      return;
    }

    // --- Heading: the swing the stick asks for, capped by what the tyres can turn at this speed,
    // and reached through the swing's own inertia.
    const raw = stick();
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
    // The two turning circles (`TURN_TIGHT`, `TURN_TOP`): the circle at this speed, and the swing
    // that drives it.
    // --- The drift: started by a tap of the brake while the stick asks for a turn at speed.
    clock += dt;
    const ice = Boolean(tune.driftIce) && Boolean(tune.driftHold);
    const asking = ice && drifting && uturnLeft <= 0 ? target != null && Math.abs(iceErr) > ICE_CORNERING
      : (target != null && Math.abs(wrap(target - yaw)) > ASK_OFF) || Math.abs(spin) > ASK_SPIN;
    const hold = Boolean(tune.driftHold);
    const kickTier = () => {
      chainTier = Math.min(chainTier + 1, DRIFT_CHAIN.exit.length);
      // `kickPower` scales the kick's margin over the Loco top (0 = no faster than Loco) and
      // `kickTime` its carry (Tyler, 2026-12-05: "The drift combo kick is a little too strong in
      // joystick mode. Add to cook panel so I can tune it"; the 🎛 panel's Drift kick rows).
      const level = chargeLevel();
      charge = 0;
      kickV = top * (1 + (DRIFT_CHAIN.exit[chainTier - 1] - 1) * (tune.kickPower ?? 1) * DRIFT_CHARGE.margin[level]);
      kickLeft = DRIFT_CHAIN.carry[chainTier - 1] * (tune.kickTime ?? 1) * DRIFT_CHARGE.carry[level];
      taxi.kickCharge = level;
      v = Math.max(v, kickV);
      taxi.driftTier = chainTier;
      taxi.drifts = (taxi.drifts ?? 0) + 1;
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
      };
      const secondTap = taxi.braking && !brakeWas && tapLetGo >= 0 && clock - tapLetGo <= UTURN_WINDOW
        && Boolean(tune.uturn);
      // The second tap need not be turning (the nose has usually caught the stick by then), nor at
      // `driftMinV`: the tap really brakes now, and with the hard turn's scrub and off the gas the
      // test's hairpin came to it at 7.6 u/s from 20. It asks only what a drift ends at.
      if (!drifting && taxi.braking && tune.drift && !taxi.stun
        && (secondTap ? v >= DRIFT_END_V : entryV >= tune.driftMinV && asking)) {
        drifting = true;
        unwind = 0;
        driftT = 0;
        driftLetGo = -1;
        // The corner so far counts: "gas into a turn, at least 30 degree".
        swept = Math.abs(cornerSwept);
        tapLetGo = -1;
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
        if (onGas && tune.driftKick && swept >= (DRIFT_HOLD_KICK_DEG * Math.PI) / 180 && !taxi.stun) {
          drifting = false;
          kickTier();
        } else if (unwind > DRIFT_UNWIND) {
          drifting = false;
          chainTier = 0;
        }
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
        if (tune.driftKick && onGas && swept >= (DRIFT_KICK_DEG * Math.PI) / 180 && !taxi.stun) kickTier();
        else chainTier = 0;
      }
    }
    if (kickLeft > 0 && !held) v = Math.max(v, kickV);
    const speed = Math.max(Math.abs(v), tune.turnFloorV);
    const circle = Math.max(tune.turnTight, tune.turnTop * (speed / Math.max(top, 1e-3)) ** 2);
    // (The turn rate is the speed's size, so a reversing car steers too — and a stopped one still not.)
    const rateCap = Math.min(TURN_MAX, speed / circle) * (drifting ? tune.driftTurn : 1);
    let wantSpin = 0;
    // Letting go of the stick lets go of the detent.
    if (target == null) dropDetent('stick let go');
    if (target != null) {
      if (assist && !turnMode && !stickJudged) target = settleOn(target, assistRad);
      if (debug.corrected != null && target !== debug.corrected) debug.snapped = target;
      // Not backing up: lane assist steers toward the lane running the way the car is *going*.
      if (assist && !backing && !drifting) target = laneAssist(target, v);
      // The turn detent: a nose coming round onto a street is held on it (`DETENT`).
      // Once caught it holds for as long as the stick stays put near that street — the corner's own
      // swing counter (`cornerSwept`) runs out 0.3s after the nose settles, and letting go of the
      // catch then swung the car on to the stick (124° on a push read as 124°, held 90° for 0.4s).
      // Not under `turnSteer`, where a held push is a turn that keeps going, not a heading.
      if (!tune.turnDetent || turnMode || backing || drifting || uturnLeft > 0) {
        dropDetent(drifting ? 'drift' : uturnLeft > 0 ? 'U-turn' : backing ? 'reversing' : 'off');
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
      wantSpin = Math.max(-rateCap, Math.min(rateCap, wrap(target - yaw) * tune.turnGain));
    } else if (assist) {
      // Hands off: lane assist steers it into the lane at `laneRate`, or, off any lane, the street
      // magnet settles the heading onto a street at its own rate. Not at the stick's
      // `turnGain`: against the swing's own lag (`yawLag` 0.11s) a gain of 8 is a damping ratio of
      // ~0.55, and the first cut overshot its aim by 11° — which carried the nose out of the lane
      // window, let go of it, and ran the car diagonally onto the far kerb. 2.5 is ~0.95.
      const settleTo = settleOn(yaw, assistRad);
      if (settleTo !== yaw) debug.snapped = settleTo;
      const lane = backing || drifting ? yaw : laneAssist(yaw, v, false);
      // Where there is a lane to hold, lane assist does the settling: the magnet pulling for the
      // street's exact direction fought it to a standstill (with `settle` 3 against 2.5 the nose sat
      // 5° off the street and took four seconds to close a lane's width).
      target = debug.keep ? lane : settleTo;
      wantSpin = Math.max(-rateCap, Math.min(rateCap,
        debug.keep ? wrap(lane - yaw) * tune.laneRate : wrap(settleTo - yaw) * tune.settle));
    }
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
    let verdict = null;
    if (stunt && tune.bridgeSmash) {
      const a = stunt.angle();
      verdict = !bridge.barred || !loco || a > stunt.window.to ? null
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
          v = Math.max(v, top);
          archV = v;
          kickSpentAt = null;
          // The traffic model's own arc (sim/traffic.js, `hopKind: 'bridge'`): up the leaf at its
          // live angle, off the tip, the double flip, the slow-mo, and down past the far bank.
          const land = beyond.path.at(0).z + hinge.dir * MEGA_AIR_PAST;
          launchHop(taxi, true);
          taxi.hopKind = 'bridge';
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

    // --- Off the arch: the hop, or Big Air with a kick in hand (`ARCH_ALIGN`).
    const deck = deckHeightAt(x, z);
    if (!Number.isFinite(deck.toCrest)) archLaunched = false;
    else if (tune.bigAir && !archLaunched && uturnLeft <= 0) {
      const fast = Math.hypot(v, slip) >= HOP_MIN_V;
      const sliding = drifting && tune.driftKick && !taxi.stun
        && swept >= (DRIFT_HOLD_KICK_DEG * Math.PI) / 180 && fast;
      // ...or one the railing ended a few units back, with no kick paid since (see `wallSlideAt`).
      const scraped = !sliding && wallSlideAt != null && kickLeft <= 0 && !taxi.stun && fast
        && taxi.travelled - wallSlideAt <= DRIFT_LAUNCH_GRACE;
      const kickedAlready = kickLeft > 0 || (kickSpentAt != null && taxi.travelled - kickSpentAt <= DRIFT_LAUNCH_GRACE);
      const along = -Math.sin(yaw);
      const ahead = deck.toCrest * Math.sign(along);
      const go = sliding || scraped || (loco && v >= HOP_MIN_V && !drifting);
      const align = sliding || scraped || kickedAlready ? ARCH_ALIGN_SLIDE : ARCH_ALIGN;
      if (go && Math.abs(along) >= Math.cos(align) && ahead > 0 && ahead <= HOP_LEN / 2) {
        archLaunched = true;
        if (sliding || scraped) {
          drifting = false;
          wallSlideAt = null;
          kickTier();
        }
        const kicked = kickLeft > 0 || (kickSpentAt != null && taxi.travelled - kickSpentAt <= DRIFT_LAUNCH_GRACE);
        // The roll goes the way the car was sliding or turning as it left (see `airRollAt` in
        // sim/traffic.js), read before the squaring below zeroes both.
        const spinWay = Math.sign(slip || spin || 1);
        // Squared onto the bridge: +z is yaw −π/2.
        yaw = along > 0 ? -Math.PI / 2 : Math.PI / 2;
        spin = 0;
        slip = 0;
        if (kicked) {
          v = Math.max(v, kickV, top);
          kickSpentAt = null;
        }
        archV = v;
        // Flown on the physics at the speed it leaves with (`planBigAir`), not `taxi.v`, which this
        // frame has not written yet.
        launchHop(taxi, kicked, { v, dz: along > 0 ? 1 : -1, spin: spinWay });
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
    // The sidestep round the columns this frame, summed, for the lean.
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
          NUDGE_BODY, nudgePosts, roads.distance);
        x += n.x;
        z += n.z;
        nudgeX += n.x;
        nudgeZ += n.z;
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
        if (tune.driftKick && swept >= (DRIFT_HOLD_KICK_DEG * Math.PI) / 180) wallSlideAt = taxi.travelled;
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
      yaw = wrap(yaw + Math.max(-swing, Math.min(swing, off)));
      v = speed * dir;
      slip = 0;
    }
    // Up the kerb onto anything that is not road.
    if (KERB_LEAN) {
      // Wheel by wheel — see KERB_TRACK. Front-left, front-right, rear-left, rear-right; "right" is
      // (sin yaw, cos yaw), the traffic model's.
      const cf = Math.cos(yaw);
      const sf = -Math.sin(yaw);
      const ease = Math.min(1, KERB_RATE * dt);
      for (let k = 0; k < 4; k++) {
        const along = k < 2 ? KERB_BASE : -KERB_BASE;
        const across = k % 2 === 0 ? -KERB_TRACK : KERB_TRACK;
        const px = x + cf * along - sf * across;
        const pz = z + sf * along + cf * across;
        wheelLift[k] += ((roads.onRoad(px, pz) ? 0 : tune.kerbH) - wheelLift[k]) * ease;
      }
      const [fl, fr, rl, rr] = wheelLift;
      taxi.kerbLift = (fl + fr + rl + rr) / 4;
      // Positive roll tips the top toward the car's right, so a high left side is positive; positive
      // pitch is nose-up (traffic.js's senses for both).
      taxi.kerbRoll = Math.atan2((fl + rl) - (fr + rr), 4 * KERB_TRACK);
      taxi.kerbPitch = Math.atan2((fl + fr) - (rl + rr), 4 * KERB_BASE);
    } else {
      const lift = roads.onRoad(x, z) ? 0 : tune.kerbH;
      taxi.kerbLift += (lift - (taxi.kerbLift ?? 0)) * Math.min(1, KERB_RATE * dt);
    }

    // The nose leans the way the sidestep went: the angle between the way the car was going and the
    // way it went. Drawn only — `yaw` itself, which steers, never had it.
    let leanTo = 0;
    if (nudgeX || nudgeZ) {
      const gx = wx * dt;
      const gz = wz * dt;
      if (Math.hypot(gx, gz) > 1e-6) {
        leanTo = Math.atan2(gx * (gz + nudgeZ) - gz * (gx + nudgeX), gx * (gx + nudgeX) + gz * (gz + nudgeZ));
        // Screen yaw is atan2(-z, x), so a turn to the left in x/z is a positive yaw.
        leanTo = Math.max(-NUDGE_LEAN, Math.min(NUDGE_LEAN, -leanTo));
      }
    }
    lean += (leanTo - lean) * Math.min(1, NUDGE_LEAN_RATE * dt);
    if (Math.abs(lean) < 1e-4) lean = 0;

    taxi.x = x;
    taxi.z = z;
    taxi.yaw = wrap(yaw + lean);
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
      // On the ground: a body put down by hand is not still flying whatever arc it was on.
      taxi.hopFrom = null; taxi.hopBig = false; taxi.hopKind = null; taxi.airPlan = null; taxi.megaPlan = null; archLaunched = false;
    },
    /** Hand the car a drift kick, as if one had just paid out (the tools). */
    kick(seconds = DRIFT_CHAIN.carry[0], speed = 0) { kickLeft = seconds; kickV = speed; },
    /** The live numbers (`FREE_TUNING` shape): write to them and the next frame drives on them. */
    tune,
    drivable: roads.inside,
    /** The field itself (`distance`, `normal`), for the tools. */
    collider: roads,
    /** The last frame's steering decisions, for the debug overlay. */
    debug,
    /** The tools' view onto the stick: as `toScreen` draws it, through whichever camera steers. */
    toScreen,
  };
}
