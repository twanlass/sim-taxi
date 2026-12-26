import * as THREE from 'three';
import { HALF_SPAN_X, HALF_SPAN_Z, HARBOR_REACH, WEST_REACH } from '../city/grid.js';

// Classic 3/4 sim camera: a fixed orthographic view looking down a diagonal. Orthographic rather
// than perspective is what makes it read as a city *sim* — parallel lines stay parallel, so
// blocks at the far edge look the same size as blocks under the cursor.

// Exported because anything that has to *face* this camera needs the same number. The view never
// rotates — only the target and the zoom move — so a billboard is a constant orientation computed
// once from this, not a per-frame lookAt.
export const VIEW_DIR = new THREE.Vector3(1, 0.92, 1).normalize();
// How far back the camera stands from its target. Exported because view-space *depth* is measured
// from here — the haze in `scene.js` is a band placed around this standoff, and stated relative to
// it rather than from zero.
export const DISTANCE = 400;

// The frustum half-height the game actually plays at, in world units — the vertical world span is
// exactly twice this. `main.js` passes it (a shot's `?zoom=` overrides), and `scene.js` tunes the
// haze against it, so it lives here rather than as a literal in each.
export const PLAY_ZOOM = 52;

// What one world unit measures on a phone at play zoom, in CSS px: the 390×844 portrait iPhone
// `tools/shoot.mjs` stands in for, whose 844px of height spans `2 * PLAY_ZOOM` units. 8.1, against
// the ~7.7 the desktop-era comments quote. A pinch moves it; this is the frame the game is judged in.
export const PHONE_PX_PER_UNIT = 844 / (2 * PLAY_ZOOM);

// **The black outline every on-screen marker wears, in CSS px — the one number for all of them.**
// The DOM marks draw it at exactly this width: the off-screen arrows (game/farepointers.js, a
// non-scaling SVG stroke), the taxi's triangle (game/taximarker.js) and the speech tags' disc and
// pointer — the purple "!" and the white "…" (index.html, through `--marker-outline` on the root).
// The world marks convert it at `PHONE_PX_PER_UNIT`, so they match at play zoom and grow and shrink
// with a pinch as any part of the world does: the pie over the rider (geometry/diamond.js, an
// inverted hull) and the VIP's outburst (geometry/cursebubble.js). The taxi's triangle shipped at
// 2.5 and the outburst at 0.26 units (2.1px) beside everything else's 1.5, and the triangle read
// visibly heavier than the arrow next to it (Tyler, 2026-11-26: "make sure all on screen markers
// have the same border outline thickness"). Measured as the width of the black band you can see: a
// stroke straddles its edge but paints over the fill, so its whole width shows; a hull's whole
// offset shows outside the shape. The arrow drew 3.3 before this was pulled out (a 3-unit stroke in
// a 32-unit viewBox at 35px); at that weight the pie's ring took it from 18px across to 25 and was
// the loudest thing on the marker, so both came down to 1.5 (Tyler, 2026-10-20).
export const MARKER_OUTLINE_PX = 1.5;

const Y_AXIS = new THREE.Vector3(0, 1, 0);

// Screen right is world (+X, -Z) for this view direction; screen up is (-X, -Z).
//
// Both are exported because they are the ground plane's screen basis, and anything that wants to move
// a thing in the *world* toward somewhere on the **screen** has to come through them. The courier's
// pickup does (game/parcels.js): the collected box slides off toward the corner the HUD chip lives in,
// which is `UP − RIGHT`. That the answer comes out as exactly −X is not a licence to type −X — the
// view never rotates, so one world direction is one screen direction, and this is the arithmetic that
// would have to be redone if the azimuth ever moved.
export const RIGHT = new THREE.Vector3(1, 0, -1).normalize();
export const UP = new THREE.Vector3(-1, 0, -1).normalize();

// --- The screen plane ---------------------------------------------------------------------------
//
// `RIGHT` and `UP` above are the *ground plane's* screen basis — where a thing standing on the road
// has to move to travel across the frame. These three are the screen plane itself: the camera's own
// axes, which is what anything drawn *flat against the frame* is authored in.
//
// The camera never rotates, so all of it is a constant computed once rather than a per-frame
// billboard. Used by the comic outburst a VIP leaves behind (geometry/cursebubble.js), and by the
// tap targets on the fare markers (geometry/marker.js), which are quads in this plane precisely so
// that the pixels a marker answers to are the pixels it covers.

/** Screen up in world space: the camera's Y axis. Mostly world +Y, tilted back along the diagonal. */
export const VIEW_UP = new THREE.Vector3().crossVectors(VIEW_DIR, RIGHT).normalize();

/** The orientation that puts a mesh's local XY plane flat against the screen: +X right, +Y up. */
export const BILLBOARD = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(RIGHT, VIEW_UP, VIEW_DIR),
);

// How much of a world-Y offset survives as screen height — `VIEW_UP.y`, 0.838 at this elevation.
// Anything positioning a screen-plane object relative to something in the world is working in two
// spaces at once, and this is the conversion between them. It is also why a straight world-Y lift
// moves a billboard *straight* up the screen: +Y has no component along `RIGHT`.
export const SCREEN_PER_WORLD_Y = VIEW_UP.y;

// A one-shot pan — a tap on a rider-finder chip — as opposed to the two follow-cams, which chase a
// car. Different problem, different curve. Exponential smoothing has no ease *in*: it leaves at its
// highest speed on the very first frame, which is right when you are closing a gap that keeps
// reopening, and reads as most of a snap when you start from a dead stop.
//
// A pan's destination is usually a point that isn't moving, which is the other half of why this
// curve suits it. The one exception is a peek's ride home (see peekAt), which travels on the same
// tween but re-aims at the taxi every frame — a fixed-duration move over a target that drifts a few
// units, rather than a chase after one that never stops.
//
// Duration is driven by distance so a hop to the next block and a cross-town pan both travel at a
// legible speed, clamped at both ends: under the floor a short pan is a snap again, and over the
// ceiling the player is watching the camera travel with a fare's clock draining.
const GLIDE_SPEED = 150;        // world units per second, averaged over the move
const GLIDE_MIN_TIME = 0.32;
const GLIDE_MAX_TIME = 0.75;
// Below this the camera is already there and a tween would only add a frame of nothing.
const GLIDE_EPSILON = 0.05;

// How long a peek sits on the rider before setting off back to the taxi. Long enough to read who
// is waiting and which corner they're on — the whole reason the camera went there — and short
// enough that it never feels like the player is being *shown* something on a clock that is
// draining. Measured against the pan either side of it: at 0.32-0.75s a leg, a beat much under
// this reads as the camera arriving and immediately changing its mind.
const PEEK_HOLD = 0.9;

// --- Loco Mode's push-in ----------------------------------------------------
// The frame tightens by a few percent while Loco Mode is held. An orthographic camera has no field
// of view to widen, so the whole of "the lens reacts" here is the frustum: everything on screen
// grows by 1 / LOCO_PUNCH and the city crowds in, which is the ortho equivalent of the push-in a
// perspective rig would get for free.
//
// **It opened at 0.93 and 0.93 was invisible**, which is worth writing down because the arithmetic
// that picked it is the arithmetic that hid it. 7% spread over a 1.4s ease is 0.05% of the frame per
// frame — under the threshold anything reads as motion at all, and it was competing with a whole
// city already sliding past under a boosting follow-cam. Verified in a real browser at 390×844
// rather than argued about: the push-in was arriving in full and simply could not be seen. 0.84 at
// rate 5 was visible and still read as gentle. This is the third setting and the first that reads
// as a *lunge*, which is what the mode is for.
//
// The depth and PUNCH_IN_RATE below are one decision, not two — 24% dribbled out over a second is
// back to a frame that drifts, and 24% in a single frame is a cut. Neither number means anything
// without the other.
//
// What bounds the depth is look-ahead. The follow's lead is a *fraction of the frame* (see
// LEAD_FRACTION), so a tighter frame buys fewer world units of road ahead by exactly the same 24%.
// Measured at the boost top on a portrait phone: **136 world units of road ahead become 103**,
// against the GHOST_RADIUS of 46 at which a hidden car lights its outline (game/carghosts.js) and
// the PITCH of 20 between junctions. Still more than twice the warning radius and five junctions of
// road, but this is the constant with a floor under it rather than a preference — past about 0.6
// the frame edge closes on the distance the outlines are warning at, and the mode starts hiding
// what it is about to hit.
export const LOCO_PUNCH = 0.76;

// How long the button has to stay down before the frame answers it. **A tap must not move the
// camera.** Releasing mid-spend is a designed input — a short tap costs a short slice of fuel — so
// the pill gets jabbed constantly, and a camera keyed on the press popped the frame on every one of
// them. Keyed on the hold instead, a tap is over before this elapses and the frame never moves.
//
// It is also dead time between the press and the reaction, and the reaction got quick enough for
// that wait to be the slowest part of it — so 0.3 came down to 0.25, which is still twice a
// touchscreen tap (80-120ms is typical, 200ms is a slow one) and leaves the press that *means* Loco
// Mode — the one the player is still leaning on as the taxi starts pulling — comfortably past it.
// Below about 0.2 this stops being a gesture test and starts being a race, and the deeper the
// push-in gets the more a false trigger costs.
export const LOCO_PUNCH_HOLD = 0.25;

// In hard, out on the car's own clock. **The rate is half of whether this is visible at all** — a
// push-in is a change of scale, and the eye reads the *speed* of one far more readily than its
// size, which is how the first version managed to arrive in full and still go unnoticed. At 9 it is
// 63% there in 0.11s and done inside 0.35s, so the whole move lands under the wheelie and the flame
// rather than arriving after them, which is the beat it belongs to.
//
// **What stops that being a cut is that it still spans frames.** The steepest frame at 60fps covers
// 14% of the move — seven or so frames of travel, which the eye tracks as a move rather than a jump
// — and that fraction is what `tools/probe.mjs` asserts, since it is the claim that survives the
// next retune. A cut is one frame covering the lot.
//
// The way out is a third of that, and it is not a matter of taste: it has to outlast the momentum
// window (BOOST_COOLDOWN, 1s in game/boost.js) that the taxi spends coasting its speed cap back
// down. At 3 the frame is ~95% open at the second, so the width comes back as the speed does. Any
// quicker and the frame is back at full while the car is still doing 30, which reads as the mode
// ending early.
const PUNCH_IN_RATE = 9;
const PUNCH_OUT_RATE = 3;
// Below this the ease is finished: snapped to the target so a resting frame is bit-for-bit the
// plain one — an exponential never actually arrives, and a frustum left 0.01% tight for the rest of
// the run is a repaint every frame forever — and so `punchZoom` stops repainting. The snap itself
// has to be invisible, which is what sets the size: 5e-4 of the push-in is 0.026 world units at
// PLAY_ZOOM, a twentieth of a pixel on a phone, and it lands about a second into either direction.
const PUNCH_EPSILON = 5e-4;

// Smootherstep. Zero *velocity* and zero *acceleration* at both ends, where plain smoothstep only
// zeroes velocity — with a move this short the kink at the start of a smoothstep is still visible
// as a flick, and the whole point of the pan is that the eye can ride it all the way across.
const smootherstep = (k) => k * k * k * (k * (k * 6 - 15) + 10);

// --- Leading the car -------------------------------------------------------
// A follow-cam centred on the taxi spends half the frame on road already driven. Under Loco Mode
// that is the expensive half: the mode exists to cover ground, and the player was paying for it by
// swiping ahead by hand — mid-boost, which is the one moment panning is the wrong gesture. So the
// follows aim *past* the car, and the car settles into the trailing quadrant: heading north-west it
// sits south-east of centre with the north-west of the map opened up in front of it.
//
// The offset is stated in **screen** space and converted back, which is the whole reason this isn't
// three lines. A fixed world-space lead — what the passing lab uses, where the road runs due east
// and nothing else is possible — buys wildly different amounts of visibility per heading here, for
// two compounding reasons:
//
//   - the view is a diagonal, so a world direction's screen bearing is not its map bearing, and a
//     ground step up-screen is foreshortened to VIEW_DIR.y = 0.55 of one across it;
//   - the frustum is sized by *height*, so in portrait the frame is roughly 2:1 the other way and
//     there is twice as much room to give away up-screen as sideways.
//
// Multiplied out, the same world lead is worth ~4x more of the frame going one way than the other.
// Framing on the screen fraction instead puts the car at the same place in the picture whichever
// way it is pointed, on a phone and on a desktop, and the world distance falls out of that.
// Was 0.3 — bumped so Loco Mode's push-in reads as covering *more* ground, not just tighter
// ground: at the boost top it seats the taxi 42.5% of the way to the trailing edge instead of 30%,
// which is what buys the extra road ahead cited above. Still well clear of the frame — see "the
// framing seats the taxi" checks in tools/probe.mjs, which fail long before this reaches a value
// that would throw the car off the back of the picture.
const LEAD_FRACTION = 0.425;    // of the half-frame measured along the heading — see frameLead
// How fast the offset itself eases, on top of whatever rate the follow is closing at. Slower than
// either follow on purpose: the lead swings through 90° at every corner, and at the follow's own
// rate that lands as a shove sideways at the exact moment the player is reading a new street. At
// 2.4 the frame opens into the turn over about half a second, trailing the car through it.
const LEAD_RATE = 2.4;

// **And the follow's own trail is paid back.** An exponential follow *trails* whatever it is
// chasing: aiming at a point moving at v and closing
// `1 - exp(-dt * rate)` of the gap per frame settles v / rate behind it, permanently. That is 5.8
// units at the Loco Mode top on BOOST_FOLLOW_SMOOTHING, and it points backwards along exactly the
// axis this is trying to open up — before any of this the boosting taxi sat 6% of the half-frame
// *past* centre, so the follow was showing less of the road ahead than a static frame would have.
//
// The two follows also run at 1.5 and 3.2, so the same speed trailed them by different amounts and
// the framing shifted on the Loco Mode press — the one frame the player is certain to be watching.
// Cancelling the trail is what makes LEAD_FRACTION a fact about the picture rather than an opening
// bid: both follows then seat the car at the same place, and the constant means what it says.
// Steady-state, so it is only exact at a constant speed; it rides the same ease as the lead itself,
// which is what keeps a hard stop from snapping the frame back.

// A ground vector's screen offset is (v·RIGHT, (v·UP) * sin(elevation)) — RIGHT lies in the ground
// plane so it keeps its full length, UP is the ground plane's share of a tilted screen-up. And
// because VIEW_DIR is a unit vector, its y component *is* that sine: 0.5453 at the fixed 33°.
const SIN_ELEV = VIEW_DIR.y;

// How much view-space **depth** one world unit of screen *height* is worth, over the ground plane.
//
// It is a single number because of a coincidence this projection hands over for free: `RIGHT` is
// exactly perpendicular to `VIEW_DIR` — (1,0,-1)·(1,0.92,1) is 0 before either is normalised — so
// moving across the screen changes nothing about how far away a point is. Depth over the ground is
// therefore a function of **screen height alone**, and anything keyed on it (the haze in scene.js)
// comes out as a clean vertical gradient rather than something that leans with the diagonal.
//
// The derivation: a ground step of `u` along UP is foreshortened to `u * SIN_ELEV` of screen height
// and moves `u * -UP·VIEW_DIR` further from the camera, so the ratio is the second over the first.
// 1.537 at this view direction — the frame's 52-unit half-height is 80 units of depth.
export const DEPTH_PER_SCREEN_UNIT = -UP.dot(VIEW_DIR) / SIN_ELEV;

/**
 * Where to aim, relative to the car, to seat it `LEAD_FRACTION` of a half-frame into the quadrant
 * behind it. `(dirX, dirZ)` is the heading on the ground — any length, it is normalised here — and
 * `gain` scales the whole thing from 0 (centred) to 1.
 *
 * Derivation, because the closed form below looks like it has lost a step. With `(sx, sy)` the
 * screen offset of one world unit along the heading, the unit screen bearing is `(sx, sy) / m` and
 * the distance from centre to the frame edge along it is `m / hypot(sx/halfW, sy/halfH)` — an
 * ellipse inscribed in the frame rather than the rectangle itself, which is kink-free as the
 * heading sweeps a corner and agrees with the rectangle on both axes anyway. Wanting
 * `LEAD_FRACTION` of that, in world units, is that over `m` — and the `m` cancels.
 *
 * Exported so `tools/probe.mjs` can check the framing it produces against a real frustum rather
 * than against a number copied out of here.
 */
export function frameLead(dirX, dirZ, gain, halfW, halfH) {
  const len = Math.hypot(dirX, dirZ);
  if (len < 1e-6 || gain <= 0) return { x: 0, z: 0 };
  const ux = dirX / len;
  const uz = dirZ / len;
  const sx = ux * RIGHT.x + uz * RIGHT.z;
  const sy = (ux * UP.x + uz * UP.z) * SIN_ELEV;
  // RIGHT and UP span the ground plane and SIN_ELEV is non-zero, so sx and sy cannot both vanish.
  const dist = (LEAD_FRACTION * gain) / Math.hypot(sx / halfW, sy / halfH);
  return { x: ux * dist, z: uz * dist };
}

/**
 * The **ground** point to aim at so that `(x, y, z)` lands in the middle of the frame.
 *
 * The camera's target is a point on the ground, and the ground is where almost everything this
 * game frames actually is — a rider on a kerb, a junction, a wreck. A garage door is not: its
 * middle is two metres up, and a camera aimed at the ground under it puts the subject a third of
 * the way up the screen. The opening vignette is the one caller.
 *
 * The conversion is one number. A world unit of *height* is `sqrt(1 - VIEW_DIR.y²)` of screen-up,
 * and a ground unit along `UP` is `VIEW_DIR.y` of it, so a point at height `y` sits
 * `y * sqrt(1 - Vy²) / Vy` further up the screen than the ground beneath it — and that ratio is
 * `DEPTH_PER_SCREEN_UNIT` exactly, not by coincidence: `-UP·VIEW_DIR` *is* the length of
 * VIEW_DIR's horizontal part, which is `sqrt(1 - Vy²)`. Pushing the target the same distance along
 * `UP` puts the subject back in the middle.
 */
export function aimAtHeight(x, y, z) {
  const shift = DEPTH_PER_SCREEN_UNIT * y;
  return { x: x + UP.x * shift, z: z + UP.z * shift };
}

/**
 * @param fit  () => a multiplier on the frustum for the viewport's shape — 1 everywhere but a phone
 *             held sideways, where main.js keeps the portrait phone's pixels per unit rather than
 *             fitting `zoom` units into 390px of height (`landscapeFit`)
 */
/**
 * The city camera's own numbers in free driving, which the Drive panel (game/drivetune.js) writes to
 * (Tyler, 2026-11-25: "add some camera controls for 3/4 view (i want to zoom in a bit)"), with his
 * tuned values:
 * - `zoom`: magnification over the play zoom — 1.6 shows 1/1.6 as much city, bigger. Applied through
 *   `fit` rather than `state.zoom`, which a wreck, a shot and the opening own;
 * - `follow`: 0/1, whether the camera stays on the taxi while it is driven freely. Off, it does what
 *   the game always did: follows on a phone, and on a desktop only under Loco or a pan's momentum —
 *   and the gas pedal is not Loco, so on a desktop the taxi drove out of the frame;
 * - `lead`: how far the frame looks ahead of the taxi along its travel, as a share of the game's own
 *   lead (`followAim` in main.js).
 * Read live through main.js.
 */
export const QUARTER_VIEW = Object.freeze({ zoom: 1.6, follow: 1, lead: 1.5 });

export function createCityCamera(aspect, { zoom = 46, target = [0, 0], fit = () => 1 } = {}) {
  let followMargin = 0;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1400);
  // The same camera with the shake left out, for screen-space markers that should hold still while
  // the picture jolts (the taxi's triangle, game/taximarker.js). Never rendered through; apply()
  // keeps it in step before the jitter goes on.
  const steady = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1400);
  const state = {
    zoom,                       // the *base* half-height of the view frustum, in world units
    target: new THREE.Vector3(target[0], 0, target[1]),
    // Current shake magnitude, in world units. Non-zero means apply() jitters camera.position by
    // ±this on each axis before lookAt. Decayed each frame from main.js via updateShake().
    shake: 0,
    // Loco Mode's push-in, as a multiplier on the base zoom: 1 at rest, LOCO_PUNCH held down.
    // Kept separate from `zoom` rather than folded into it because the two are owned by different
    // things — `zoom` is where the camera is standing (a wreck pulls it in, a shot pins it) and this
    // is a transient on top. Folding them would make releasing the button a guess at what the base
    // had drifted to in the meantime.
    punch: 1,
    // Swing about world Y off the fixed diagonal, in radians. Zero for the whole of play — every
    // constant above (BILLBOARD, RIGHT, UP, the sightline's RISE) is the arithmetic of yaw 0 — and
    // set only by the crash replay (game/replay.js), which hides everything those constants serve
    // for the few seconds it holds the camera and hands back at zero.
    yaw: 0,
    // How high the camera stands, in radians off the ground, or null for the fixed view's own
    // (~33°). Set only by the highlight reel (game/highlights.js), through `cutTo`, for a low angle.
    pitch: null,
  };

  // The half-height the frustum is actually built from. Everything that converts between world
  // units and the frame — the projection, the lead's half-frame, world-units-per-pixel out in
  // main.js — has to come through here rather than read `state.zoom`, or it measures a frame the
  // renderer isn't drawing.
  const viewZoom = () => state.zoom * state.punch * fit();

  // In-flight glide, or null when idle. Held here rather than on `state` because nothing outside
  // reads it — the getters below are the whole interface.
  //
  // One field covers the plain pan *and* the multi-leg move a peek is (out, hold, back), so every
  // existing handover drops a peek exactly as it drops a pan: a drag, a boost chase and a wreck
  // focus all clear this one variable and nothing is left half-sequenced behind them.
  let glide = null;

  // The live lead offset. Eased rather than written, so the follow reads a continuous offset
  // through a corner — see LEAD_RATE. Only `followXZ` steps it, so a follow that stops leaves the
  // offset where it stood, exactly as it leaves the target: nothing here snaps back on the way out.
  const lead = { x: 0, z: 0 };

  /**
   * Ease the lead toward what `aim` asks for, or back to centred when nothing is aiming. `aim` is
   * `{ x, z, gain, speed }`: a heading on the ground, a 0-1 strength — which callers drive off
   * speed, so a taxi held at a red sits centred and one at the Loco Mode top gets the full offset —
   * and the speed itself, which pays back the follow's own trail (see above).
   */
  function stepLead(aim, dt, smoothing, aspectRatio) {
    const halfH = viewZoom();
    const want = aim
      ? frameLead(aim.x, aim.z, aim.gain ?? 1, halfH * aspectRatio, halfH)
      : { x: 0, z: 0 };
    // The trail is along the heading, like the lead, so it is added into it rather than applied
    // separately — one eased vector carries both and there is one place the framing is decided.
    const len = aim ? Math.hypot(aim.x, aim.z) : 0;
    if (len > 1e-6 && aim.speed > 0 && smoothing > 0) {
      const trail = aim.speed / smoothing;
      want.x += (aim.x / len) * trail;
      want.z += (aim.z / len) * trail;
    }
    const k = 1 - Math.exp(-dt * LEAD_RATE);
    lead.x += (want.x - lead.x) * k;
    lead.z += (want.z - lead.z) * k;
  }

  /**
   * Arm one leg. `dur` comes from the distance at this instant even when `track` will move the
   * destination later — a taxi cannot outrun the camera over three quarters of a second, so the
   * duration stays a fair read on how far there is to go.
   */
  function armGlide(toX, toZ, { track = null, hold = 0, next = null, onArrive = null, onLand = null } = {}) {
    const fromX = state.target.x;
    const fromZ = state.target.z;
    const clampedX = THREE.MathUtils.clamp(toX, -HALF_SPAN_X, HALF_SPAN_X);
    const clampedZ = THREE.MathUtils.clamp(toZ, -HALF_SPAN_Z, HALF_SPAN_Z);
    const dist = Math.hypot(clampedX - fromX, clampedZ - fromZ);
    glide = {
      fromX, fromZ, toX: clampedX, toZ: clampedZ, t: 0,
      // Zero when the camera is already standing on the destination: the travel is skipped and
      // whatever follows it — a peek's beat, its arrival callback — still happens.
      dur: dist < GLIDE_EPSILON ? 0 : THREE.MathUtils.clamp(dist / GLIDE_SPEED,
        GLIDE_MIN_TIME, GLIDE_MAX_TIME),
      track, hold, next, onArrive, onLand,
    };
    return dist;
  }

  /**
   * A leg that follows a point which is still moving — the ride home. Shared by a peek's return
   * leg and by the taxi-finder chip, which is the same move without the trip out: the destination
   * is re-read every frame, so it lands *on* the car and already travelling at its speed rather
   * than on the patch of road the car was standing on when the leg was armed.
   */
  function armChase(getTarget, onArrive) {
    const to = getTarget();
    armGlide(to.x, to.z, { track: getTarget, onArrive });
  }

  const viewDir = new THREE.Vector3();
  function apply(aspectRatio) {
    const halfH = viewZoom();
    const halfW = halfH * aspectRatio;
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.updateProjectionMatrix();

    if (state.yaw) viewDir.copy(VIEW_DIR).applyAxisAngle(Y_AXIS, state.yaw);
    else viewDir.copy(VIEW_DIR);
    if (state.pitch !== null) {
      const flat = Math.cos(state.pitch) / Math.hypot(viewDir.x, viewDir.z);
      viewDir.set(viewDir.x * flat, Math.sin(state.pitch), viewDir.z * flat);
    }
    camera.position.copy(state.target).addScaledVector(viewDir, DISTANCE);
    steady.left = camera.left;
    steady.right = camera.right;
    steady.top = camera.top;
    steady.bottom = camera.bottom;
    steady.updateProjectionMatrix();
    steady.position.copy(camera.position);
    steady.lookAt(state.target);
    steady.updateMatrixWorld();
    if (state.shake > 0.001) {
      camera.position.x += (Math.random() * 2 - 1) * state.shake;
      camera.position.y += (Math.random() * 2 - 1) * state.shake;
      camera.position.z += (Math.random() * 2 - 1) * state.shake;
    }
    camera.lookAt(state.target);
  }

  apply(aspect);

  return {
    camera,
    steady,
    state,
    resize: (aspectRatio) => apply(aspectRatio),
    update: (aspectRatio) => apply(aspectRatio),
    /**
     * The frustum half-height being drawn — the base zoom with Loco Mode's push-in already in it.
     * Anything sizing itself against the frame reads this rather than `state.zoom`: the two differ
     * by up to 7% for as long as the button is down, and that is exactly when the taxi is moving
     * fastest and a marker sized off the wrong one drifts furthest from what it is marking.
     */
    viewZoom,
    /**
     * Put the camera somewhere outright — target, zoom and swing — with no ease. A cut, not a move:
     * the crash replay's jump cuts are this, and it cancels a glide for the same reason every
     * other claim on the framing does.
     */
    cutTo(x, z, zoom, yaw, aspectRatio, pitch = null) {
      glide = null;
      state.pitch = pitch;
      state.target.set(x, 0, z);
      state.zoom = zoom;
      state.yaw = yaw;
      apply(aspectRatio);
    },
    /**
     * Ease the push-in toward `on` and repaint if it moved. Returns true on the frames it did, and
     * is a no-op once settled — so main.js can call it unconditionally, next to `updateShake`,
     * which it is the same shape as and for the same reason: it changes the picture without owning
     * where the camera is *pointed*, so it composes with whichever claim owns the target that frame
     * instead of joining the priority list.
     */
    punchZoom(on, dt, aspectRatio) {
      const want = on ? LOCO_PUNCH : 1;
      if (Math.abs(want - state.punch) < PUNCH_EPSILON) {
        state.punch = want;
        return false;
      }
      const rate = on ? PUNCH_IN_RATE : PUNCH_OUT_RATE;
      state.punch += (want - state.punch) * (1 - Math.exp(-dt * rate));
      apply(aspectRatio);
      return true;
    },
    /**
     * Kick a new shake, in world units of amplitude. Takes the max of the existing shake and the
     * new value so a bigger impact can override a still-decaying smaller one, but a tiny
     * secondary hit can't cancel the big one.
     */
    kickShake(amplitude) {
      state.shake = Math.max(state.shake, amplitude);
    },
    /**
     * Decay the shake and repaint the camera. Called every frame from main.js so a running shake
     * refreshes independent of any pan/follow. Exponential decay reads as a natural fall-off
     * rather than a hard cut, and the low-threshold snap-to-zero avoids repainting forever.
     */
    updateShake(dt, aspectRatio) {
      if (state.shake <= 0.001) return;
      state.shake *= Math.exp(-dt * 5);
      if (state.shake < 0.01) state.shake = 0;
      apply(aspectRatio);
    },
    /**
     * Ease the camera target toward `(x, z)`. Framerate-independent: `smoothing` is a per-second
     * rate, so `1 - exp(-dt * smoothing)` is the fraction closed each frame. Higher = snappier.
     * Callers hold their own gate on when to follow (e.g. only while boost is active); this just
     * does the one step and leaves the state alone otherwise, so releasing the gate stops the
     * chase without any rubber-band back.
     *
     * Pass `aim` — `{ x, z, gain, speed }`, a ground heading, a 0-1 strength and the car's speed —
     * to frame the road ahead instead of the car itself; see LEAD_FRACTION. Omitting it doesn't
     * merely skip the offset, it eases any standing one back to zero, so a caller that wants the
     * car dead centre (the tutorial, pointing at it) gets that by saying nothing.
     */
    followXZ(x, z, dt, smoothing = 3.2, aspectRatio, aim = null) {
      glide = null;             // a chase outranks a pan; see cancelGlide
      stepLead(aim, dt, smoothing, aspectRatio);
      const t = 1 - Math.exp(-dt * smoothing);
      state.target.x += (x + lead.x - state.target.x) * t;
      state.target.z += (z + lead.z - state.target.z) * t;
      state.target.x = THREE.MathUtils.clamp(state.target.x, -HALF_SPAN_X - followMargin, HALF_SPAN_X + followMargin);
      state.target.z = THREE.MathUtils.clamp(state.target.z, -HALF_SPAN_Z - followMargin, HALF_SPAN_Z + followMargin);
      apply(aspectRatio);
    },
    /**
     * How far past the ring road a chase may carry the camera, in units. 0 by default: a taxi on the
     * lanes never leaves the ring. A free-driven one can run on into the fog (`EDGE_REACH` in
     * game/freedrive.js), and a camera held at the ring line would let it drive off the screen.
     */
    setFollowMargin(m) { followMargin = Math.max(0, m); },
    /**
     * Ease target and zoom toward a fixed focus point — for cinematic beats like the wreck close-up
     * where both the framing *and* the zoom level need to change together. Same rate on both so a
     * caller can just keep calling it every frame and know they'll converge in step.
     */
    focusOn(x, z, targetZoom, dt, aspectRatio, smoothing = 2.4) {
      glide = null;             // as followXZ: whoever is easing the camera now owns it
      const t = 1 - Math.exp(-dt * smoothing);
      state.target.x += (x - state.target.x) * t;
      state.target.z += (z - state.target.z) * t;
      state.zoom += (targetZoom - state.zoom) * t;
      apply(aspectRatio);
    },
    /**
     * Ease the zoom alone, leaving the target to whichever claim owns it this frame. The bank
     * job's way home (game/bankjob.js): its cut pulled the camera in, and the follow that takes the
     * framing back only ever moves the target, so the zoom has to be walked back beside it.
     */
    easeZoom(targetZoom, dt, aspectRatio, smoothing = 3) {
      state.zoom += (targetZoom - state.zoom) * (1 - Math.exp(-dt * smoothing));
      apply(aspectRatio);
    },
    /**
     * Start an eased pan to `(x, z)` — see GLIDE_SPEED above for why this is a fixed-duration
     * tween rather than the exponential ease the follows use. The start point is wherever the
     * camera is *now*, so a second call mid-flight redirects from there rather than snapping back
     * to the first call's origin — and its duration comes from that shorter remaining distance.
     */
    glideTo(x, z) {
      // Nothing after the travel, so the epsilon case is simply idle: the camera is already there
      // and a tween would only add a frame of nothing.
      if (armGlide(x, z) < GLIDE_EPSILON) glide = null;
    },
    /**
     * Look at `(x, z)` for a beat, then come back to whatever `getReturn()` is pointing at by
     * then — the rider-finder chip's whole camera move, out and home.
     *
     * The pan out exists because the rider may be off-screen entirely; the trip home exists
     * because *leaving* the camera on them costs the player the same hunt in reverse. They tapped
     * a chip, not a map: the answer they wanted was "who is waiting, and where", and once they
     * have it the framing belongs back on the car they are driving. Without this leg the player
     * pays for the convenience by dragging the map back by hand, which is slower than the pan
     * saved and lands them somewhere approximate.
     *
     * The return destination is re-read every frame rather than fixed when the leg starts: the
     * taxi has been driving the whole time, and a fixed aim would land on the patch of road it
     * left. Tracking it means the last frame sits exactly on the car *and* is already moving at
     * the car's speed, so a follow-cam picking the framing up from here has no gap to close and
     * nothing snaps.
     *
     * `onArrive` fires only if the whole sequence runs to its end. Anything that outranks a pan —
     * a finger on the map, a boost chase, a wreck — drops the peek where it stands and the
     * callback never comes, which is what keeps "the camera is back on the taxi" a fact rather
     * than an assumption.
     */
    peekAt(x, z, getReturn, onArrive, { onLook = null, hold = PEEK_HOLD } = {}) {
      // `onLook` fires once the camera is standing on the point, before the beat: the street race
      // puts its finish down then, so the player sees it arrive rather than finding it already there.
      armGlide(x, z, {
        hold,
        onLand: onLook,
        next: () => armChase(getReturn, onArrive),
      });
    },
    /**
     * Ride to a point that is moving, and hand the framing over when you get there — the
     * taxi-finder chip's whole camera move (see game/taxifinder.js), and the same leg a peek comes
     * home on.
     *
     * Same curve and the same distance-driven duration as `glideTo`, because it is the same kind of
     * move: the player has asked to be taken somewhere, not to be teleported. What the tracking
     * buys is the landing — `getTarget` is re-read every frame, so a car that has driven half a
     * block during the pan is still exactly under the camera when it stops, and the camera is
     * already moving at the car's speed when a follow-cam picks it up. `onArrive` fires only if the
     * move runs out; anything that outranks a pan drops it where it stands, as ever.
     */
    chaseTo(getTarget, onArrive) {
      armChase(getTarget, onArrive);
    },
    /**
     * Abandon a glide where it stands. The player grabbing the map mid-pan has to win immediately —
     * a tween still writing the target every frame would drag the city back out from under their
     * finger. Deliberately leaves the camera where it got to, like every other handover here.
     */
    cancelGlide() { glide = null; },
    isGliding: () => glide !== null,
    /**
     * The live follow lead, in world units — how far past the taxi the camera is currently aiming.
     * A copy, because it is eased in place every frame and a handed-out reference would alias it.
     */
    leadOffset: () => ({ x: lead.x, z: lead.z }),
    /**
     * Step a running glide. Returns true on every frame it moved the camera, including the frame it
     * lands on, so a caller can tell "the pan owns this frame" from "nothing to do". A no-op when
     * idle, which is what lets main.js call it unconditionally.
     */
    updateGlide(dt, aspectRatio) {
      if (!glide) return false;

      // The travel. Skipped entirely on a zero-length leg — see armGlide — which is what lets a
      // peek fired while the camera is already on the rider still hold the beat and still come
      // home.
      if (glide.t < glide.dur) {
        glide.t = Math.min(glide.t + dt, glide.dur);
        // Re-aimed before the ease is applied, not after, so the frame that lands is computed
        // against where the target is *now*. See peekAt.
        if (glide.track) {
          const to = glide.track();
          glide.toX = THREE.MathUtils.clamp(to.x, -HALF_SPAN_X, HALF_SPAN_X);
          glide.toZ = THREE.MathUtils.clamp(to.z, -HALF_SPAN_Z, HALF_SPAN_Z);
        }
        const e = smootherstep(glide.t / glide.dur);
        state.target.x = glide.fromX + (glide.toX - glide.fromX) * e;
        state.target.z = glide.fromZ + (glide.toZ - glide.fromZ) * e;
        apply(aspectRatio);
        // Retired on the clock, not on the distance left: smootherstep's tail is flat, so a
        // "close enough" test would cut the last few frames — the gentlest part of the whole move.
        // The landing frame falls through to the stages below, so a plain pan retires on it as it
        // always did; a peek's beat starts counting on the frame after, at its full length.
        if (glide.t < glide.dur || glide.hold > 0) return true;
      }

      // Landed: the travel is over (or there was none).
      if (glide.onLand) {
        const landed = glide.onLand;
        glide.onLand = null;
        landed();
      }

      // The beat. Nothing moves — the camera just sits on the rider — so this is the one stage
      // that owns the frame without repainting anything.
      // A tracked stop (a tour's robo-taxi) keeps following what it landed on through the beat;
      // a peek's rider is a fixed point, so for it this stage paints nothing, as it always did.
      if (glide.hold > 0) {
        glide.hold -= dt;
        if (glide.track) {
          const to = glide.track();
          state.target.x = THREE.MathUtils.clamp(to.x, -HALF_SPAN_X, HALF_SPAN_X);
          state.target.z = THREE.MathUtils.clamp(to.z, -HALF_SPAN_Z, HALF_SPAN_Z);
          apply(aspectRatio);
        }
        return true;
      }

      // Whatever comes after: for a peek, the ride home. Cleared first so the leg `next` arms
      // isn't overwritten by this one retiring.
      const { next, onArrive } = glide;
      glide = null;
      if (next) next();
      else onArrive?.();
      return true;
    },
  };
}

// A press has to smear a few pixels before it counts as a drag. Below this it is still a tap, and
// the camera must not creep — on a phone every selection lands with 2-4px of finger travel, and a
// camera that answers all of it means the map slides a little every time you pick a fare.
const PAN_SLOP = 8;

// Panning stops with a corner of the city centred. Further than that and the whole map can be
// pushed off screen, which on a phone is unrecoverable without a landmark to steer back by.
// Per axis, because the map is no longer square: one number here lets the camera pan off the
// short side and stops it short of the long one.
const PAN_LIMIT_Z = HALF_SPAN_Z;
// East is further, by the harbor's reach past the old coast: it is all scenery past the ring road,
// and on a phone in portrait the yard and the ship are off the edge without it.
const PAN_LIMIT_EAST = HALF_SPAN_X + HARBOR_REACH * 0.7;
// And west, by half the high rises' reach (city/westedge.js): enough to look up at the skyline, which
// stands up-screen of its own ground, without being able to push the streets off the frame.
const PAN_LIMIT_WEST = HALF_SPAN_X + WEST_REACH * 0.5;

/**
 * Drag to pan, tap to pick.
 *
 * The camera was fixed on purpose — with the whole city in frame there is nothing to pan *to*, and
 * a pointerdown bound to dragging is exactly what fought tap-to-select in `city-lab`. A phone
 * breaks the premise: in portrait the frustum is sized by height, so the city runs off both sides
 * and half the fares spawn where you cannot see, let alone tap them.
 *
 * So panning is back, but gated on the slop above rather than on pointerdown, and it reports
 * whether the gesture became a drag so the picker can ignore the click that follows one. Callers
 * can pass `isEnabled` to disable panning on wide viewports where the whole city already fits —
 * kept as a live check so a resize re-enables it without a reload.
 *
 * `onPan` fires once per gesture, on the frame it crosses the slop. It is how the opening
 * follow-cam knows the player has taken the framing over — a swipe is the player saying they want
 * to look somewhere, and nothing should drag them back off it.
 */
export function attachDragPan(controller, domElement, getAspect, isEnabled = () => true,
  onPan = () => {}) {
  let drag = null;
  let panned = false;
  let clearPanned = null;

  function panBy(right, up) {
    // A finger on the map beats a pan already in flight. The drag's own press has already
    // cancelled it (see pointerdown); this covers every other caller of panBy.
    controller.cancelGlide();
    const target = controller.state.target;
    target.addScaledVector(RIGHT, right).addScaledVector(UP, up);
    target.x = THREE.MathUtils.clamp(target.x, -PAN_LIMIT_WEST, PAN_LIMIT_EAST);
    target.z = THREE.MathUtils.clamp(target.z, -PAN_LIMIT_Z, PAN_LIMIT_Z);
    controller.update(getAspect());
  }

  domElement.addEventListener('pointerdown', (event) => {
    // Single finger only. A second touch belongs to a pinch, and feeding it into the same
    // drag makes the map jump to wherever that finger landed.
    if (!event.isPrimary) return;
    if (!isEnabled()) return;
    // A finger on the map stops a glide on *touch*, not only once it becomes a drag. The picker
    // raycasts on `click`, which lands after the finger lifts — ~100ms of tap later — and a glide
    // peaks near 2000px/s on a phone, so a rider tapped mid-pan had moved a couple of hundred pixels
    // out from under the finger by then. That is the fare-pointer arrow's own pan: the rider comes
    // into frame early in it, the player taps them at once, and the tap missed every time and had to
    // be made again. Freezing here makes the pick answer the frame the player was looking at.
    controller.cancelGlide();
    clearTimeout(clearPanned);
    drag = { x: event.clientX, y: event.clientY, moved: 0 };
    panned = false;
    domElement.setPointerCapture(event.pointerId);
  });

  const release = () => {
    drag = null;
    // `panned` has to survive the click the browser synthesises right after this release — that's
    // the whole point, so a drag ending over a fare doesn't also route the taxi at it. But past that
    // one click it was only ever cleared by the *next* pointerdown on this element, and a tap that
    // lands somewhere else fixed on top of the canvas (the tutorial bubble, a rider-finder chip)
    // never sends this element one. That left `didPan()` reporting a swipe from minutes ago as
    // still in progress, and every later tap on those elements got silently read as the tail of a
    // drag and ignored — including the tap meant to dismiss the tutorial. Queued as a fresh task
    // rather than cleared here: pointerup -> click dispatch synchronously in the same task, so the
    // one click this is protecting still sees `panned` true; anything after that is a new tap.
    if (panned) clearPanned = setTimeout(() => { panned = false; }, 0);
  };
  domElement.addEventListener('pointerup', release);
  domElement.addEventListener('pointercancel', release);

  domElement.addEventListener('pointermove', (event) => {
    if (!drag || !event.isPrimary) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.moved += Math.hypot(dx, dy);
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.moved < PAN_SLOP) return;

    // First frame past the slop is the moment the gesture becomes a drag; `panned` is reset on
    // every pointerdown, so this is once per gesture rather than once per move event.
    if (!panned) onPan();
    panned = true;
    // World units per pixel falls straight out of the orthographic frustum: its height is
    // exactly 2 * the drawn zoom, whatever the aspect ratio — the *drawn* one, so a drag during
    // Loco Mode's push-in still travels with the finger. Vertical isn't drag-the-map: swipe up pans
    // the camera up (revealing what's above), swipe down pans it down — on a phone this reads
    // as "scroll to see more" rather than shoving the ground around.
    const scale = (controller.viewZoom() * 2) / domElement.clientHeight;
    panBy(-dx * scale, dy * scale);
  });

  return {
    /**
     * True if the gesture that just ended was a drag. Stays true until the next pointerdown, which
     * is long enough to cover the `click` the browser synthesises after a mouse drag — a drag that
     * ends over a fare must not also route the taxi at it.
     */
    didPan: () => panned,
    panBy,
  };
}

/** Pan with WASD/arrows, zoom on the wheel. Pans along screen axes, not world axes. */
export function attachCameraControls(controller, domElement, getAspect) {
  const keys = new Set();
  const PAN_SPEED = 60;
  const MIN_ZOOM = 14;
  const MAX_ZOOM = 150;

  const onKey = (down) => (event) => {
    const code = event.code;
    if (!/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(code)) return;
    down ? keys.add(code) : keys.delete(code);
    if (code.startsWith('Arrow')) event.preventDefault();
  };

  window.addEventListener('keydown', onKey(true));
  window.addEventListener('keyup', onKey(false));
  window.addEventListener('blur', () => keys.clear());

  domElement.addEventListener('wheel', (event) => {
    event.preventDefault();
    const factor = Math.exp(event.deltaY * 0.0012);
    controller.state.zoom = THREE.MathUtils.clamp(controller.state.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    controller.update(getAspect());
  }, { passive: false });

  // Drag to pan, in the same screen-relative frame as the keys.
  let dragging = null;
  domElement.addEventListener('pointerdown', (event) => {
    dragging = { x: event.clientX, y: event.clientY };
    domElement.setPointerCapture(event.pointerId);
  });
  domElement.addEventListener('pointerup', () => { dragging = null; });
  domElement.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const dx = event.clientX - dragging.x;
    const dy = event.clientY - dragging.y;
    dragging = { x: event.clientX, y: event.clientY };

    const scale = (controller.state.zoom * 2) / domElement.clientHeight;
    panBy(-dx * scale, -dy * scale);
  });

  function panBy(right, up) {
    controller.state.target.addScaledVector(RIGHT, right);
    controller.state.target.addScaledVector(UP, up);
  }

  return function updateControls(dt) {
    let right = 0;
    let up = 0;
    if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) up += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) up -= 1;

    if (right || up) {
      const speed = PAN_SPEED * dt * (controller.state.zoom / 46);
      panBy(right * speed, up * speed);
    }
    controller.update(getAspect());
  };
}
