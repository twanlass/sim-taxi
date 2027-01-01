import * as THREE from 'three';
import { KERB_H } from '../city/ground.js';
import { URGENCY_SEGMENTS, fareColor } from './urgency.js';
import {
  createDiamond, DIAMOND_HALF_H, MARKER_CLEARANCE, bounceOffset, BOUNCE_HEIGHT,
  kickEnvelope, KICK_TIME, KICK_SCALE, KICK_HOP, MARKER_SHAPE, PIE_SLICES,
} from '../geometry/diamond.js';
import { createQuestionMark, ROCK_ANGLE, ROCK_RATE } from '../geometry/questionmark.js';
import {
  createRiderGlyph, glyphFloat, PAY_LIFT, PAY_SCALE, TURN_RATE, TURN_ANGLE, TURN_TRAIL, TURN_LEAN, TURN_SWAY,
} from '../geometry/riderglyph.js';
import { createTargetRing, RING_Y } from '../geometry/targetring.js';
import { PALETTE } from '../palette.js';
import { RIGHT, BILLBOARD } from './camera.js';
import { markEmissive, setEmissiveScale } from './bloom.js';
import { popEnvelope, popHighlight, POP_TIME, POP_SCALE_DIAMOND } from './selectpop.js';

// The fare's clock, as a physical object: one plumbob crystal hanging point-down over whoever it
// belongs to, coloured by how close this fare is to giving up — green, yellow, orange, red.
//
// **It belongs to the fare, not to a marker.** It waits over the rider's head on the kerb, and the
// instant they get in it flies to the taxi and rides above the roof. The clock does not restart at
// the hand-off — one deadline covers spawn all the way to drop-off — and now neither does the thing
// drawing it. The rider getting into the car and the deadline moving into the car are one gesture.
//
// It replaces two objects doing that job in relay: this diamond over the rider, and a **timer ring**
// on the road around the taxi that took over at pickup. The ring was a finer instrument — a swept
// annulus draining continuously, so it read as a real clock rather than four steps — but the two
// were the same deadline in two vocabularies, and the hand-off between them was the moment a player
// had to learn that. One object that simply travels says it without teaching anything.
//
// That cost precision for a while: four levels where the ring had a continuous sweep. It is back —
// the crystal is a glass vessel and the colour is the liquid in it, draining every frame (see
// geometry/diamond.js). The four steps are still the alarm, and they still kick; the level is the
// fine hand between them. The panic pulse below five seconds came across from the ring too, so the
// end of a clock is an event and not just a shade of red.
//
// **A VIP's crystal opts out of all of it.** Fixed purple, always full — see setUrgency and
// setFill. The fixed hue is already the one thing it needs to say ("this is a VIP"), and a second
// colour language draining underneath would read as the marker disagreeing with itself.
//
// **And a VIP does not wear a crystal at all** — it wears a question mark (geometry/questionmark.js)
// in the same slot. A plumbob that never drains is still a timer-shaped thing refusing to tell the
// time; the question mark says what is actually true of a VIP, that you do not know how long you
// have. The crystal is still built and still coloured underneath, just hidden, so everything that
// reads the marker's hue or fill keeps reading it; the question mark copies the crystal's pose every
// frame, so every gesture below (bounce, kick, pulse, pop, shake) lands on it unchanged.
//
// **A disc under the rider's feet says it a second time, on the ground.** Same hue, same clock, the
// drop-off's own shape (geometry/targetring.js) — so a trip is marked the same way at both ends and
// there is nothing extra to learn. The crystal is at eye level, which is where the eye happens to
// be; the disc is on the road, which is where the taxi is actually being aimed, and it survives
// what the crystal does not — a rider behind a tower still has a mark on a plane the buildings
// mostly don't cover.
//
// It goes dark the moment they board. The kerb corner stops meaning anything then — the clock
// leaves with them, and a disc left glowing on an empty pavement would read as a second fare.
//
// Its own module under game/ rather than geometry/ because it owns a lifecycle — kerb, flight,
// taxi — and not just a mesh. geometry/diamond.js and geometry/targetring.js are the models it
// draws with.

// Height above the ground, on the kerb and over the taxi alike.
//
// One altitude for both, so the transfer reads as the marker sliding sideways rather than climbing
// into a different slot. Measured from the crystal's bottom point rather than from its middle,
// which is what keeps the headroom fixed while the shape is retuned: over a rider (who tops out a
// little over 3.3) it leaves that point 1.3 units — about 10px at play zoom — of air above their
// head, and over the taxi (which tops out at ~2.85 with its roof sign) ~1.85. Being a little
// further off the car is right anyway: the taxi is wide, and a marker tight to the roof reads as
// part of the vehicle.
//
// The plumbob's point hangs lower under its own origin than the octahedron's did, so this number
// grew with the shape and the air above a rider's head did not move.
//
// The pie adds MARKER_CLEARANCE on top (geometry/diamond.js): a short shape gets no free air from
// its own height, and Tyler asked for some space over the rider's head.
const LIFT = DIAMOND_HALF_H + 4.7 + MARKER_CLEARANCE;
/** Where the crystal's underside sits when it stands still — what a mark drawn in its place points at. */
export const MARKER_BASE = LIFT - DIAMOND_HALF_H;

/**
 * How high over its corner the crystal's top point reaches, at the top of its bounce.
 *
 * Exported because the crystal is *part of the marker's silhouette* without being part of the
 * marker: a tap on the diamond has always selected the fare under it, and the tap target that makes
 * that true is built in geometry/marker.js, which has no other way to know how far up this thing
 * goes. Derived rather than written down so retuning the shape or the hover moves the tap target
 * with it — the last two times either number changed, this reach changed with it.
 */
export const CRYSTAL_TOP = LIFT + DIAMOND_HALF_H + BOUNCE_HEIGHT;

// The flight from the kerb to the taxi. Inherited from the ring this replaces, which was tuned
// against BOARD_SECONDS = 0.9 in fares.js so the clock lands on the car a beat *before* the rider
// figure finishes climbing in — the deadline arrives, then its owner does.
const TRANSFER_TIME = 0.65;
const TRANSFER_ARC = 1.6;      // world units of extra height at the midpoint of the flight

// **The outline is one weight for the marker's whole life** — see RIM_OFFSET in geometry/diamond.js.
// It used to ink over at ≈5px against the ordinary 1.7px while the taxi was on its way to
// this rider and drop back at pickup, so a fare wore a thick black border on the kerb and a hairline
// one over the car. Two weights on one silhouette read as the marker changing shape at the hand-off
// rather than as a state, and the heavy one was a border rather than a rim. Which rider the car is
// going to is the route band's job, and it says it along the whole road instead of on one corner.

// Panic pulse. Below PULSE_BELOW_S the diamond beats — the same object the eye is already reading
// for colour, so the two cues stack ("red AND getting bigger") rather than compete. The threshold is
// in seconds, not a fraction, so it stays "five seconds left" whether fareSeconds is the shipped 60
// or something the debug panel has tuned to 20.
//
// Carried over from the timer ring at its measured amplitude and rate: 15% is a visible twitch on a
// marker this size without turning into a lunge, and ~3.5Hz reads as urgency rather than a strobe.
// It now runs on the kerb as well as in the car, which the ring never did — a rider about to give up
// is exactly as urgent as a delivery about to fail.
const PULSE_BELOW_S = 5;
const PULSE_HZ = 3.5;
const PULSE_AMPLITUDE = 0.15;

// The slice knock. The pie steps down an eighth at a time (`pieShown` in geometry/diamond.js), and
// each step is the clock losing a piece — so it knocks, a scale-only swell on the kick's envelope
// with no hop: the hop stays the level change's, which is the bigger news.
//
// **Quiet early, loud late**, indexed by how many slices are left after the step. With the rider
// rush keeping two or more riders up, seven knocks per clock at one strength would be a board that
// never stops twitching, and the early ones carry little news — a pie at 5/8 is not a problem yet.
// The last three are where a player has to act, so they grow. 0.08 is ~1.5px on the 18px pie at
// play zoom, the smallest that still reads as a beat rather than a render glitch; 0.24 is ~4px.
// The step to the last slice is the loudest because it is the last *step*: from there the final
// slice sweeps down continuously and the panic pulse takes over under five seconds.
//
// On a level-change frame (every second slice) the kick already swells the crystal, so the two take
// the larger rather than adding — one knock, not a double one.
//
// Pie only: the plumbob and the hourglass (`?plumbob=`) drain continuously and have no slices to
// lose. Off under Reduce Motion, and `?slicepulse=classic` turns it off.
const SLICE_KNOCK = [0, 0.24, 0.17, 0.12, 0.08, 0.08, 0.08, 0.08];
/** Strength of the knock for a pie stepping down to `left` slices — shared with the arrows. */
export const sliceKnockScale = (left) => SLICE_KNOCK[left] ?? 0;
const SLICE_PULSE = MARKER_SHAPE === 'pie' && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('slicepulse') !== 'classic'
  : globalThis.process?.env?.SLICEPULSE !== 'classic');
const reducedMotion = typeof window !== 'undefined'
  ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
const slicesIn = (fraction) => Math.max(0, Math.ceil(fraction * PIE_SLICES - 1e-6));

// --- Backgrounded, while a rider is aboard ----------------------------------
//
// There is one seat. `markDirected` (game/fares.js) has always refused a kerbside fare while
// carrying one, and playtesters kept tapping them anyway — so a waiting rider's mark now steps back
// for as long as the seat is full: the crystal shrinks to 75% and stops glowing and bouncing, and the
// disc under their feet goes away (geometry/targetring.js).
//
// **Quieter, never gone.** A waiting fare's clock keeps draining while you
// drive, and running one out ends the run — and `budgetFor` charges every new arrival for the whole
// waiting queue ahead of it, so which rider is closest to the edge is exactly what the player should
// be reading on the way to a drop-off. The step-back says "not yet", not "not there".
//
// The crystal was shrunk to half for a first cut, which read as a different, smaller kind of marker,
// and then kept at full size over a darkened disc, which still read as a rider you could pick up
// (Tyler, 2026-12-26). 75% sits between them, and with the disc gone the pie is the whole mark. The
// **glow** and the **bounce** go too: the bloom's spill is an order of magnitude wider than the thing
// spilling, and a thing that moves on its own is a thing asking to be pressed. The hue and the slices
// stay as they are, because they are the clock.
//
// **The bounce is damped, not stopped.** `bg` scales its amplitude, so a marker settles onto its
// rest height over the same 0.3s the glow fades in rather than freezing wherever in the cycle the
// pickup happened to land. `bounceOffset` is `abs(sin)` and bottoms out at exactly 0, so the height
// it settles to *is* the height it already touches once a cycle — the marker comes to rest at a
// place the eye has been watching it hit all along, which is what makes it read as stopping rather
// than as dropping.
//
// Two things deliberately keep moving. The **panic pulse** under five seconds: a rider about to
// give up is exactly as urgent whether or not the seat is full, and that is the one piece of news
// this must never suppress — it is also why the pulse rides the scale channel and the bounce rides
// position, so damping one cannot touch the other. And the **level-change kick**, for the same
// reason: a still marker that knocks once is a clock stepping down, which is news rather than an
// invitation.
const BACKGROUND_GLOW = 0;
export const BACKGROUND_SCALE = 0.75;   // of the crystal's size, fully backgrounded
// Seconds to cross, either way. Longer than a kick and shorter than the boarding animation, so the
// board settles into its new reading while the rider is still climbing in rather than snapping on
// the pickup frame — which already has a crystal in flight and two discs trading places. A halo
// that vanished on one frame would read as the marker being switched off rather than turned down.
const BACKGROUND_EASE = 0.3;

// --- The refused tap --------------------------------------------------------
//
// A tap on a kerbside rider while carrying used to do *nothing at all* — `main.js` returned before
// the route was planned, with no pop, no buzz and no mark on the screen, which is indistinguishable
// from tapping the sky. That is most likely what the playtest was actually showing: not players who
// could not see the rule, but players who asked the question and got no answer.
//
// So the crystal shakes. Sideways along the screen's own right (`RIGHT` in game/camera.js, which is
// the ground vector that projects horizontal under this fixed camera), damped to nothing — a head
// shake, and the one gesture on the board that is not a swell, because every swell here already
// means "yes".
//
// **Deliberately no colour.** The hue is the clock and nothing else may write it, and the highlight
// channel is the select pop's — a refusal that lit the crystal the way an accepted tap does would
// be the screen saying both things at once.
const REFUSE_TIME = 0.34;
const REFUSE_HZ = 8.5;         // ~3 shakes inside the envelope
const REFUSE_AMPLITUDE = 0.55; // world units at the first swing, ~4px at play zoom, and it is a
                               // position offset rather than a scale, so a shrunken crystal shakes
                               // proportionally further rather than proportionally less

/**
 * One fare's marker. Built once per fare slot and re-set on every spawn, the same way the rest of
 * the slot's meshes are reused.
 *
 * Scene-level rather than parented to the rider's kerb group: it has to leave that corner and fly
 * to a moving car, so it owns its own world position for its whole life.
 *
 * `phase` offsets the bounce so two fares live at once don't pulse in lockstep. It is a constant per
 * slot rather than anything random, because the bounce is driven off sim time and screenshots have
 * to be reproducible.
 */
const turn = new THREE.Quaternion();
const turnEuler = new THREE.Euler(0, 0, 0, 'ZYX');
/**
 * A glyph's turn, lean and slide at `t` (riderglyph.js, "How a glyph moves"), about its own axes under
 * the billboard, on top of wherever `mesh` has been put. `still` 0 holds it square on. Shared with the
 * heads over an occupied robo-taxi (game/robotaxi.js).
 */
export function turnGlyph(mesh, t, still = 1) {
  const at = t * TURN_RATE;
  const trail = Math.sin(at - TURN_TRAIL) * still;
  turnEuler.set(0, Math.sin(at) * TURN_ANGLE * still, -trail * TURN_LEAN);
  mesh.quaternion.multiplyQuaternions(BILLBOARD, turn.setFromEuler(turnEuler));
  mesh.position.addScaledVector(RIGHT, trail * TURN_SWAY);
}

export function createFareMarker(scene, phase = 0) {
  const diamond = createDiamond(fareColor(URGENCY_SEGMENTS));
  // Raycast, and a tap target for the rider (game/fares.js tags this group and the disc below). It
  // used to opt out, on the grounds that the rider's hit quad already covers this airspace — but the
  // picker's stand-in rule (game/pick.js) asks what is *drawn* under the finger, and with the
  // crystal invisible to the ray a tap on it with a building behind went to the building. Reported
  // as a tap on a rider at the burger joint sending the taxi through the drive-through.
  const mystery = createQuestionMark(fareColor(URGENCY_SEGMENTS, true));
  mystery.mesh.visible = false;

  const group = new THREE.Group();
  group.visible = false;
  // Names for the native port (docs/native.md).
  group.name = 'fareMarker';
  diamond.mesh.name = 'crystal';
  mystery.mesh.name = 'mystery';
  group.add(diamond.mesh);
  // Added before `markEmissive` below, which walks the group once at construction.
  group.add(mystery.mesh);

  // A special rider's glyph (geometry/riderglyph.js, game/specialriders.js) stands in the same slot
  // the question mark does, posed the same way. Built the first time a slot needs that kind, and
  // kept: the marker is pooled, so each slot ends up holding at most one of each.
  const glyphs = new Map();
  let glyph = null;
  function glyphFor(kind, colour, tag = null) {
    if (!glyphs.has(kind)) {
      const g = createRiderGlyph(kind, colour);
      g.mesh.name = `glyph-${kind}`;
      g.mesh.visible = false;
      group.add(g.mesh);
      // Late joiners to the glow pass: `markEmissive` below walked the group at construction.
      markEmissive(g.mesh, 'crystal');
      glyphs.set(kind, g);
      // What a group pays, over their heads, on the kerb only. A child, so it floats, turns, fades and
      // rides the frame edge with them. After the glow pass has walked the heads: the tag is print.
      if (tag) {
        g.tag = createRiderGlyph(tag, PALETTE.specialPay);
        g.tag.mesh.name = `tag-${tag}`;
        g.tag.mesh.position.y = PAY_LIFT;
        g.tag.mesh.scale.setScalar(PAY_SCALE);
        g.mesh.add(g.tag.mesh);
      }
    }
    return glyphs.get(kind);
  }

  // The question mark's rock, about world Y on top of the billboard turn.
  const rock = new THREE.Quaternion();
  const WORLD_Y = new THREE.Vector3(0, 1, 0);
  /** How far off its resting height the mark hangs: a glyph floats, the pie and the question mark bounce. */
  const hover = (t) => (glyph?.mesh.visible ? glyphFloat(t) : bounceOffset(t));
  /** Put the question mark (or a glyph) where the crystal is, at the same size, facing the camera. */
  function poseMystery(elapsed) {
    const shown = mystery.mesh.visible ? mystery.mesh : glyph?.mesh.visible ? glyph.mesh : null;
    if (!shown) return;
    shown.position.copy(diamond.mesh.position);
    shown.scale.copy(diamond.mesh.scale);
    if (shown !== mystery.mesh) {
      // The step-back stills it, as it does the bob.
      turnGlyph(shown, elapsed + phase, 1 - bg);
      return;
    }
    rock.setFromAxisAngle(WORLD_Y, Math.sin((elapsed + phase) * ROCK_RATE) * ROCK_ANGLE);
    shown.quaternion.multiplyQuaternions(rock, BILLBOARD);
  }

  scene.add(group);

  // The disc under the rider's feet. Its own scene-level group rather than a child of the one
  // above: that one flies to the taxi, and this one stays on the pavement until it is switched off.
  const ring = createTargetRing(fareColor(URGENCY_SEGMENTS));
  ring.group.visible = false;
  scene.add(ring.group);

  // Both halves of the mark glow — see game/bloom.js. Marked once here rather than per fare because
  // these are **pooled**: `game/fares.js` builds MAX_FARES of them at startup and shows and hides
  // them, so the draw list is filled once and `visible` does the rest for free.
  //
  // Neither needed a material change: the crystal is a Lambert with an emissive (which is what the
  // pass reads for a lit material) and the disc is `unlitMaterial` (whose colour *is* the light).
  // What they did need is the pass re-reading them every frame — **their hue is the clock**, and a
  // copy taken at construction would bloom the wrong urgency for the whole run.
  //
  // Both are deliberately the two lowest intensities in `BLOOM_INTENSITY`. A read-out that
  // saturates toward white has stopped reporting its number, and these two report the one number
  // the player is actually racing.
  markEmissive(group, 'crystal');
  markEmissive(ring.group, 'ring');

  const anchor = new THREE.Vector3();
  const from = new THREE.Vector3();
  // Where the off-screen pointer has slid the crystal to, on top of its anchor (game/farepointers.js,
  // the edge pie): a waiting rider out of frame keeps their own 3D pie on the frame edge, and it
  // glides back over their head as they come in. Zero whenever the rider is in view, and always
  // zero once they are aboard.
  const shift = new THREE.Vector3();

  let level = URGENCY_SEGMENTS;
  // A VIP marker never speaks the urgency scale — see setUrgency and showAt below.
  let vipMarked = false;
  // A special rider's fixed hue (game/specialriders.js), or null. Locks the crystal and disc out of
  // the urgency scale the way `vipMarked` does — and the disc wears it.
  let fixedHue = null;
  // ...unless the glyph is an ordinary rider's single head (specialriders.js PLAIN_MARK), whose hue is
  // fixed too but gives way to a robo-taxi's claim.
  let plain = false;
  // A robo-taxi has locked on to this rider (Arcade's rider race): the disc wears the robot's cyan
  // instead of the clock's hue, and the crystal keeps the clock. One mark that changes colour rather
  // than a second ring stacked round it (Tyler, 2026-11-26: "duplicative").
  let claimed = false;
  // Sim times, or null when nothing is running. Both are stamped inside update() off the same clock
  // the bounce reads: a frozen shot has to render the same frame every time, and stamping them at
  // the call site would tie the animation to the order the calls happen in.
  let kickAt = null;
  let kickPending = false;
  let popAt = null;
  let popPending = false;
  let transferAt = null;
  let transferPending = false;
  let refuseAt = null;
  let refusePending = false;
  // The slice knock: how many slices the pie last showed, and the knock it set off. `knocks` counts
  // every one, so the off-screen arrow standing in for this marker can tell a new one from the last.
  let slices = PIE_SLICES;
  let knockAt = null;
  let knockPending = false;
  let knockScale = 0;
  let knocks = 0;
  // The step-back, and where it is heading. `bg` is eased toward `bgTarget` in `update`; `showAt`
  // snaps it, so a rider who appears while the seat is already full opens backgrounded rather than
  // shrinking in front of the player as their first act.
  let bg = 0;
  let bgTarget = 0;
  // How far the mark has faded for distance on the frame edge (`setShift`), 0 solid.
  let fade = 0;
  function setFade(next) {
    if (next === fade) return;
    fade = next;
    diamond.setOpacity(1 - fade);
    mystery.setOpacity(1 - fade);
    for (const g of glyphs.values()) { g.setOpacity(1 - fade); g.tag?.setOpacity(1 - fade); }
    applyBackground();
  }

  /**
   * Push the current step-back to the disc's going away and the glow on both halves of the mark. The
   * crystal's size is the third part, and lives with the rest of its scale in `update`.
   *
   * One function because they have to move together. Written unconditionally
   * on every frame the marker is visible rather than only while `bg` is moving: both setters are a
   * compare-and-return on the common path, and unconditional is one less way to leave a rider the
   * player can now take sitting there with no glow on them.
   */
  function applyBackground() {
    ring.setAway(bg);
    // Both groups, and both are already marked — the crystal (with its outline hull) and the disc's
    // three layers. `setEmissiveScale` folds into the pass's intensity, so 0 leaves the draw list
    // through `material.visible` rather than drawing black. See game/bloom.js.
    const glow = THREE.MathUtils.lerp(1, BACKGROUND_GLOW, bg);
    // A mark faded for distance gives up its halo as well.
    setEmissiveScale(group, glow * (1 - fade));
    setEmissiveScale(ring.group, glow);
  }
  // `update` is handed sim time, not a delta — every animation in this file is a function of the
  // clock, which is what keeps a frozen shot reproducible. The ease is the one thing here that is
  // *rate*-shaped rather than envelope-shaped (it can be interrupted and reversed halfway), so it
  // takes its own delta off the same clock. null until the first frame, and reset by `showAt`, so
  // a slot coming back from the pool never integrates a run's worth of elapsed time in one step.
  let lastElapsed = null;

  /**
   * Paint the diamond in this level's colour, kicking it if the level actually moved.
   *
   * Called every frame the fare is live, so the common path is a compare and a return. The kick is
   * what makes a level change an *event*: the hue snaps between four steps and the player is usually
   * looking at the road, so without motion the change happens off the corner of the eye and the news
   * arrives late.
   */
  function setUrgency(next) {
    if (next === level) return;
    level = next;
    // A VIP's crystal and disc stay their fixed purple rather than cycling the ordinary green-to-red
    // scale — one colour language per marker, not two fighting for the same rider. The panic pulse
    // (a shared scale cue, not a colour) still carries urgency for it.
    if (vipMarked || fixedHue) return;
    const colour = fareColor(next);
    // A claimed rider's pie and disc are the robot's cyan, whatever the clock says (`setClaimed`).
    if (!claimed) {
      diamond.setColor(colour);
      ring.setColor(colour);
    }
    kickPending = true;
  }

  /**
   * How much of the clock is left, 0..1 — the level the liquid in the crystal stands at.
   *
   * Every frame, and continuous, where `setUrgency` is four steps. Straight through to the model
   * with no easing: this *is* the clock, and a lag between the seconds and the level is the one
   * thing a countdown may not have.
   */
  function setFill(fraction) {
    // A VIP's crystal doesn't drain either — see setUrgency. It stays the solid, full purple gem
    // it opened as for its whole life on the board; the panic pulse carries urgency for it instead.
    if (vipMarked || fixedHue) return;
    diamond.setFill(fraction);
    const now = slicesIn(fraction);
    if (slices !== null && now < slices && now > 0 && SLICE_PULSE && !reducedMotion?.matches) {
      knockPending = true;
      knockScale = sliceKnockScale(now);
      knocks += 1;
    }
    slices = now;
  }

  return {
    group,
    // The crystal itself, so a test can read colour and position back the way a player reads them
    // off the screen rather than trusting the arguments it passed in.
    mesh: diamond.mesh,
    // The outline hull, at one fixed weight wherever the marker is (see the header). Named rather
    // than reached for by child index — the crystal grew a second wall underneath it and a test
    // walking `mesh.children[0]` silently started reading the far wall instead.
    rim: diamond.rim,
    // Likewise the disc on the ground, which has to agree with the crystal on every frame.
    ring: ring.group,
    /**
     * Whether the kerb disc is mid-exit — it pulls back into its own centre at the hand-off rather
     * than switching off, so `ring.visible` stays true for RING_SHRINK_TIME after `beginTransfer`.
     * Exposed for `tools/probe.mjs`, which asserts the hand-off as one disc leaving while the other
     * arrives; reading `visible` alone would call a shrinking disc "still on the kerb".
     */
    ringLeaving: () => ring.isLeaving(),
    /**
     * A robo-taxi has (or no longer has) this rider locked — the disc and the pie go cyan (Tyler,
     * 2026-11-27: "let's make the pie teal as well"). The pie keeps draining, so the clock still
     * reads off its slices; only its urgency hue gives way. See `claimed`.
     */
    setClaimed(on) {
      if (on === claimed || vipMarked || (fixedHue && !plain)) return;
      claimed = on;
      const colour = on ? PALETTE.roboGlow : fixedHue ?? fareColor(level);
      ring.setColor(colour);
      glyph?.setColor(colour);
      diamond.setColor(colour);
    },
    /** Put the kerb disc straight into its arrived state — shot mode. See targetring.js. */
    settleRing: () => ring.settle(),
    isVip: () => vipMarked,
    /** The VIP's question mark, shown in the crystal's place — for the headless tools. */
    mystery: mystery.mesh,
    /** The special rider's glyph mesh while one is shown, else null — for the headless tools. */
    glyphMesh: () => (glyph?.mesh.visible ? glyph.mesh : null),
    setUrgency,
    setFill,
    /** What the crystal is showing, for tools with no GL context to read it back from. */
    getFill: () => diamond.getFill(),
    /** Whether anything stands over the rider: false for the bank's, who waits under the HUD's "!". */
    hasIcon: () => diamond.mesh.visible || mystery.mesh.visible || Boolean(glyph?.mesh.visible),
    /** Whether the level-change kick is mid-flight — for the headless tools. */
    isKicking: () => kickPending || kickAt !== null,
    /** Likewise the slice knock. */
    isKnocking: () => knockPending || knockAt !== null,
    /** Slices left on the pie, and how many knocks it has given — for the off-screen arrow. */
    slicesLeft: () => slices ?? PIE_SLICES,
    knockCount: () => knocks,
    /** Likewise the select pop. */
    isPopping: () => popPending || popAt !== null,
    /**
     * The player has just picked this fare: swell and settle back.
     *
     * Pushed from `markDirected` (game/fares.js) rather than reconciled per frame, because it is an
     * acknowledgement of a gesture and not a state — there is nothing to reconcile against, and a
     * second tap on a rider the taxi is already on its way to has to pop again or it reads as the
     * tap having been swallowed.
     *
     * Stamped on the sim clock inside `update` like the kick, so a frozen shot renders the same
     * frame every time whatever order the calls happened in.
     *
     * Scale only, deliberately: the level-change kick hops as well as swells, and that lift is its
     * signature. A pop that also left the ground would read as the clock having stepped on the
     * frame the player tapped, which is the one piece of news the marker must not invent.
     */
    pop() { popPending = true; },
    /** Whether the marker is between the kerb and the taxi. */
    isTransferring: () => transferPending || transferAt !== null,

    /**
     * Step this fare's mark back behind the one in the car, or bring it forward again.
     *
     * Pushed from the fare loop every frame (game/fares.js) rather than latched at the pickup,
     * because it is a *state* — "is the seat full" — and a fare can enter it either way round: a
     * rider already on the kerb when someone else gets in, or a rider spawning while one is aboard.
     * Reconciling it per frame is also what makes it correct across a drop-off, a run ending and a
     * VIP expiring, none of which go through a common exit.
     */
    setBackgrounded(on) { bgTarget = on ? 1 : 0; },
    /** How far back this mark currently stands, 0..1 — for the headless tools. */
    getBackgrounded: () => bg,

    /**
     * The player tapped this rider while carrying someone: shake the crystal.
     *
     * The other half of the answer is on the drop-off's disc, which swells at the same moment
     * (`refuse` in game/fares.js) — this one says "not this", that one says "that". Neither is a
     * state, so both are pushed rather than reconciled: a second refused tap on the same rider has
     * to shake again or it reads as the tap having been swallowed, which is the whole complaint.
     */
    refuse() { refusePending = true; },

    /**
     * Show the marker over a rider who has just appeared, at their kerb corner.
     *
     * `backgrounded` is passed rather than left to the caller's next `setBackgrounded`, because
     * these markers are **pooled**: the slot this rider is opening on may have spent the last fare
     * stepped back behind someone in the car, and a target inherited across a spawn is the same
     * class of bug as an inherited pop or an inherited kick — both of which this function already
     * clears below. It also has to be known *now* rather than a frame later: the fare loop
     * snapshots its live list before it refills, so a marker shown here is not updated until the
     * next frame, and shot mode never gets one.
     */
    showAt(nextLevel, x, z, vip = false, backgrounded = false, quest = false, special = null) {
      // Straight to the opening colour with no kick: a marker that pops the moment it appears is
      // announcing a change that hasn't happened. A VIP opens straight into its fixed purple
      // instead of the urgency scale's top level — see setUrgency.
      level = nextLevel;
      vipMarked = vip;
      claimed = false;
      // `special` is `{ glyph, colour }` (game/specialriders.js `markOf`): the glyph stands in the
      // crystal's slot and both it and the disc wear the fixed hue, for the life of the fare.
      fixedHue = special?.colour ?? null;
      plain = Boolean(special?.plain);
      const openColour = fixedHue ?? fareColor(nextLevel, vip);
      diamond.setColor(openColour);
      ring.setColor(openColour);
      if (glyph) glyph.mesh.visible = false;
      glyph = special ? glyphFor(special.glyph, special.colour, special.tag) : null;
      if (glyph) {
        glyph.setColor(special.colour);
        glyph.mesh.visible = true;
        if (glyph.tag) glyph.tag.mesh.visible = true;
      }
      // One or the other, never both — see the header. Neither for a `quest` rider (the bank's):
      // main.js stands the purple side-quest "!" over them instead, and the crystal turns up only
      // when it has a trip to time, at `beginTransfer`.
      diamond.mesh.visible = !vip && !quest && !glyph;
      mystery.mesh.visible = vip;
      // Full, whatever the level says. A rider appears with their whole clock, and the first tick
      // is a frame away — a crystal that drew empty for that frame would flash the wrong news. A
      // VIP's crystal stays at this fill forever — see setFill — so this is also where it settles.
      diamond.setFill(1);
      kickAt = null;
      kickPending = false;
      // Null rather than a full pie: the first fill after a spawn seeds it without knocking, so a
      // fare that opens part-drained (one that starts in the car) does not announce a step it never
      // took.
      slices = null;
      knockAt = null;
      knockPending = false;
      // Slot reuse: the previous fare on this slot may have been tapped in the last half second of
      // its life, and a fresh rider opening mid-swell would announce a tap that never happened.
      popAt = null;
      popPending = false;
      // `update` only puts the light back on a frame it runs, and a marker hidden mid-flash never
      // gets one.
      diamond.setHighlight(0);
      mystery.setHighlight(0);
      glyph?.setHighlight(0);
      transferAt = null;
      transferPending = false;
      refuseAt = null;
      refusePending = false;
      // Snapped, not eased: a rider appearing while the seat is full opens at their backgrounded
      // size. Shrinking in front of the player would announce a change that happened before they
      // arrived.
      bgTarget = backgrounded ? 1 : 0;
      bg = bgTarget;
      applyBackground();
      lastElapsed = null;
      anchor.set(x, LIFT, z);
      shift.set(0, 0, 0);
      setFade(0);
      group.scale.setScalar(1);
      group.position.copy(anchor);
      // Same corner, on the pavement: the rider stands in the middle of their own disc. It grows
      // out of its own centre rather than switching on — see targetring.js.
      ring.group.position.set(x, KERB_H + RING_Y, z);
      ring.appear();
      diamond.mesh.scale.setScalar(THREE.MathUtils.lerp(1, BACKGROUND_SCALE, bg));
      // Damped by the step-back here too — `update` owns this channel but does not run on the frame
      // a fare spawns (the loop snapshots its live list before it refills), and shot mode ticks the
      // loop exactly once, so a rider appearing while the seat is full would render one frame, or
      // one screenshot, mid-hop.
      diamond.mesh.position.set(0, hover(phase) * (1 - bg), 0);
      poseMystery(0);
      group.visible = true;
    },

    /**
     * The rider is in: fly to wherever `update` is aiming from now on.
     *
     * Nothing about the crystal changes at the hand-off but where it is — same colour, same fill,
     * same outline. The heavy selection rim used to come off here, and its going was the one thing
     * that made the transfer read as two markers rather than one travelling.
     */
    /** The crystal's resting point over its corner, before any edge shift. Read-only. */
    anchorPoint: () => anchor,

    /**
     * Slide the crystal off its anchor by a world offset — the edge pie (game/farepointers.js).
     * Applied at once as well as on every `update`, so a frame on which the fare loop is held
     * (the tutorial, the vignette) still draws it where the pointer put it. Ignored mid-transfer.
     * `scale` grows the whole marker about its own centre while it rides the edge, and `faded` makes
     * it see-through, 0 to 1: a far rider's mark is fainter as well as smaller.
     */
    setShift(x, y, z, scale = 1, faded = 0) {
      if (transferAt !== null || transferPending) return;
      setFade(faded);
      shift.set(x, y, z);
      group.scale.setScalar(scale);
      group.position.copy(anchor).add(shift);
    },

    beginTransfer() {
      transferPending = true;
      if (glyph?.tag) glyph.tag.mesh.visible = false;
      setFade(0);
      shift.set(0, 0, 0);
      group.scale.setScalar(1);
      // A quest rider's crystal was hidden on the kerb; the clock it carries is real from here.
      // A special rider's glyph rides to the roof in the crystal's place, as the question mark does.
      if (!mystery.mesh.visible && !glyph?.mesh.visible) diamond.mesh.visible = true;
      // The kerb corner is no longer where this fare is, so the disc pulls back into its own centre
      // as the drop-off's grows out of *its* one (fares.js, beginRide). Switching one off on the
      // frame the other switched on read as two unrelated events; two discs moving in opposite
      // directions read as one clock changing hands, which is what is actually happening.
      ring.vanish();
    },

    hide() {
      group.visible = false;
      setFade(0);
      shift.set(0, 0, 0);
      group.scale.setScalar(1);
      refuseAt = null;
      refusePending = false;
      lastElapsed = null;
      // Instant. `hide` is a slot being handed on or a run ending, neither of which is a gesture —
      // and an animated exit here would be driven by an `update` that is no longer being called.
      ring.hideNow();
      transferAt = null;
      transferPending = false;
    },

    /**
     * @param elapsed     sim time, which every animation here is a function of
     * @param target      what to hover over — omitted while the rider waits, so it stays on its
     *                    kerb corner; the taxi once they are aboard
     * @param secondsLeft on the fare's clock, for the panic pulse
     */
    update(elapsed, target = null, secondsLeft = Infinity) {
      if (!group.visible) return;

      // The step-back, eased on its own delta — see `lastElapsed`. Written through to the disc
      // every frame rather than only while it is moving: `setAway` is a compare-and-return on the
      // common path, and unconditional is one less way to leave a disc dark under a rider the
      // player can now take.
      const dt = lastElapsed === null ? 0 : Math.max(0, elapsed - lastElapsed);
      lastElapsed = elapsed;
      if (bg !== bgTarget) {
        const step = dt / BACKGROUND_EASE;
        bg = bgTarget > bg ? Math.min(bgTarget, bg + step) : Math.max(bgTarget, bg - step);
      }
      applyBackground();

      // The beam circling the disc, while there is a disc to circle — it goes dark with the ring
      // itself at the hand-off (see beginTransfer), so there is nothing left to spin in the car.
      if (ring.group.visible) ring.update(elapsed);

      if (target) anchor.set(target.x, LIFT, target.z);

      if (transferPending) {
        from.copy(group.position);
        transferAt = elapsed;
        transferPending = false;
      }

      if (transferAt !== null) {
        const t = Math.min(1, (elapsed - transferAt) / TRANSFER_TIME);
        const eased = 1 - (1 - t) ** 3;
        group.position.lerpVectors(from, anchor, eased);
        // Lofted over the middle of the flight, so the clock arcs across to the car instead of
        // sliding along the pavement.
        group.position.y += Math.sin(eased * Math.PI) * TRANSFER_ARC;
        if (t >= 1) transferAt = null;
      } else {
        group.position.copy(anchor).add(shift);
      }

      if (kickPending) {
        kickAt = elapsed;
        kickPending = false;
      }
      let kick = 0;
      if (kickAt !== null) {
        const since = elapsed - kickAt;
        // Retired on the clock, not on the value: the envelope is 0 at both ends, so clearing when
        // it reads 0 killed every kick on its own first frame.
        if (since >= KICK_TIME) kickAt = null;
        else kick = kickEnvelope(since);
      }

      if (knockPending) {
        knockAt = elapsed;
        knockPending = false;
      }
      let knock = 0;
      if (knockAt !== null) {
        const since = elapsed - knockAt;
        if (since >= KICK_TIME) knockAt = null;
        else knock = kickEnvelope(since) * knockScale;
      }

      if (popPending) {
        popAt = elapsed;
        popPending = false;
      }
      let pop = 0;
      let glow = 0;
      if (popAt !== null) {
        const since = elapsed - popAt;
        // Retired on the clock rather than on the value, same as the kick above — the envelope
        // passes through 0 on its way to the undershoot, and clearing there would cut the settle off.
        if (since >= POP_TIME) popAt = null;
        else {
          pop = popEnvelope(since);
          glow = popHighlight(since);
        }
      }
      // Written every frame rather than only while a pop is live: the frame the pop retires is the
      // one that has to put the light back, and unconditional is one less way to leave a crystal
      // burning.
      diamond.setHighlight(glow);
      mystery.setHighlight(glow);
      glyph?.setHighlight(glow);

      if (refusePending) {
        refuseAt = elapsed;
        refusePending = false;
      }
      let shake = 0;
      if (refuseAt !== null) {
        const since = elapsed - refuseAt;
        // On the clock like every other envelope here: a damped sine passes through zero three
        // times inside its own run, so clearing on the value would kill the shake on its first
        // crossing and leave a single flick.
        if (since >= REFUSE_TIME) refuseAt = null;
        else {
          shake = Math.sin(since * REFUSE_HZ * Math.PI * 2)
            * REFUSE_AMPLITUDE * (1 - since / REFUSE_TIME);
        }
      }

      const pulse = secondsLeft <= PULSE_BELOW_S
        ? PULSE_AMPLITUDE * (0.5 + 0.5 * Math.sin(elapsed * PULSE_HZ * Math.PI * 2))
        : 0;

      // `RIGHT` is in the ground plane (y = 0), so the shake never fights the bounce for the
      // vertical channel — the crystal keeps hopping while it is being shaken.
      //
      // The bounce is damped by the step-back and the kick's hop is not: see BACKGROUND_GLOW. A
      // backgrounded marker sits still and can still knock.
      diamond.mesh.position.set(
        RIGHT.x * shake,
        hover(elapsed + phase) * (1 - bg) + kick * KICK_HOP,
        RIGHT.z * shake,
      );
      // The kick, the pulse and the pop share the scale channel and simply add: a level change
      // landing inside the last five seconds should read as a knock on top of a beating marker, not
      // replace it, and a tap on that same rider has to answer over both.
      //
      // The step-back multiplies the sum rather than joining it, so a backgrounded rider still
      // kicks, pulses and pops in the same proportion to the crystal the gesture is on.
      //
      // The slice knock is the exception: it lands on the kick's own frame every second slice, so
      // the two take the larger rather than adding (see SLICE_KNOCK).
      const knockOrKick = Math.max(kick * KICK_SCALE, knock);
      diamond.mesh.scale.setScalar((1 + knockOrKick + pulse + pop * POP_SCALE_DIAMOND)
        * THREE.MathUtils.lerp(1, BACKGROUND_SCALE, bg));
      poseMystery(elapsed);
    },
  };
}
