import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY_EULER_ORDER, bakeColor, propMaterial } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { stampGhostMask } from './ghostoutline.js';
import { alsoWarmAs } from '../util/warmvariants.js';
import { SCALE2_CLASSIC } from '../city/grid.js';
import { LUGGAGE_KINDS, HAND_HELD, luggageGeometry } from './luggage.js';
import { addShadowProxy } from '../game/shadowproxy.js';
import { createBlockBody } from './blockperson.js';
import { ANKLE, ROBBER, SANTA, standardLook } from './people.js';
import * as moves from './blockmoves.js';

let warmedFade = false;

/**
 * `?people=classic` for the figure this file used to be all of: nine plain boxes in one shape. By
 * default a person is a **block person** (geometry/people.js, geometry/blockperson.js): the same
 * boxes with hands, shoes, eyes that blink, a body type, and shoulders that turn against their hips.
 *
 * Both live behind `createPerson`. The joints below are meshes in the old figure and bones in the
 * new, under the same names, so every pose that writes limb angles works on either; the moves a
 * rider makes all day (hailing, running, standing, walking) have a new version that only the new
 * figure has the joints for.
 */
export const PEOPLE_CLASSIC = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('people')
  : globalThis.process?.env?.PEOPLE) === 'classic';

// A blocky figure: a rider hailing a cab and running to it, and — same rig, different colours —
// a road worker standing in a closed street until the taxi comes at them.
//
// Scale is a deliberate lie: a person next to a 3.4-unit car should be about 1.3 units tall,
// which is two pixels at play zoom. This is a bit over 3, so the figure reads as a person.
//
// The lie got smaller in the scale pass (city/grid.js, `SCALE2_CLASSIC`): at 3.3 the figure stood
// 1.34 of the taxi's height and 1.7 of a shop door, and as tall as the smallest shops in the city.
// `PERSON_SCALE` takes it to 2.72 — 1.1 of the taxi, against ~1.2 for a real person beside a real
// sedan, and still ~18pt on a phone at play zoom. It is applied by one `rig` group between the
// figure's `group` and its parts, so every constant below stays in the figure's own units and the
// poses are untouched; what leaves the figure's frame (`PERSON_TOP_Y`, `handAt`, `dribbleBall`,
// a pose's `lift`, a crouch paid back on `group`) is multiplied out on the way.
export const PERSON_SCALE = SCALE2_CLASSIC ? 1 : 0.82;

// Torso + head + hair are one merged mesh sharing a single material; the four limbs are separate
// so the running animation can pivot each one at its hip or shoulder. The right arm's raised
// hail-a-cab pose was the original reason for that separation — running just made it apply to the
// other three limbs too.
//
// Each limb is two boxes with a knee or an elbow between them. Not for realism — the figure is
// ~24px tall at play zoom — but a run on straight sticks reads as a pair of compasses walking, and
// a bend that lifts the trailing foot and carries the arms crooked is most of what makes it read
// as a *run*.

const SKIN = '#E8B78C';
const HAIR = '#4A3A2E';
const LEGS = '#3C3A45';
// How far a tapped rider's figure is lit at the peak of a select pop (game/selectpop.js). A white
// emissive lift on top of the vertex colours the meshes already carry, so every part of them —
// jacket, skin, trousers — brightens together and the figure reads as *lit* rather than as
// repainted. Their own colours are how one rider is told from another on a busy board, and a tap
// must not disturb that.
//
// Measured against the figure rather than guessed: the rider is *already* pale — a light shirt over
// dark trousers — so it takes very little to send them over. At 0.45 the peak clipped them to a
// featureless white blob with the raised arm swallowed into the torso, which reads as a sprite
// failing to load. At 0.3 the shirt and trousers stay separable through the flash and the figure
// still visibly lights up, which is the whole ask.
export const HIGHLIGHT_EMISSIVE = 0.3;

// --- The robber's kit ---------------------------------------------------------
//
// A bank robbery (game/robbery.js) puts a rider in the taxi who has to read as *not an ordinary
// fare* from the moment they come down the steps. The marker over their head cannot do it — a
// robber's crystal is on the ordinary urgency scale on purpose, because the clock is the whole
// drama — so it falls to the figure.
//
// It is **additive and switchable**, not a second person. The slots in game/fares.js are pooled:
// one figure per slot, built once and handed to every fare that occupies it, so a robber cannot be
// a differently-coloured `createPerson`. Nor can the base figure be recoloured for one — its torso,
// head and hair are merged into a single mesh with the colours baked into the vertices, so tinting
// the jacket tints the face with it. Three extra boxes that start hidden sidestep both.
//
// What the three are, and why each earns its place at a figure that is ~24px tall at play zoom:
//
//   - **The mask**, which is what was asked for and does most of the work. A band right across the
//     head at eye level rather than a patch on one face: the figure yaws — it scans the street
//     while it waits and turns as it runs — so a mask on the front alone is a mask the camera sees
//     for part of a turn and loses for the rest.
//   - **A cap** over the hair, because a dark band on a head with ordinary hair over it reads at
//     this size as a shadow. Two dark courses stacked read as a disguise.
//   - **A jacket**, a box a hair larger than the torso and pulled over it. This one was added
//     after looking at the first build: a mask and a cap on a figure still wearing the board's pale
//     shirt reads as *a man in a hat*, because at 24px the torso is the largest thing on the
//     figure and it was still saying "ordinary fare" louder than the head was saying anything. It
//     has to be a box over the top rather than a repaint, because the torso, the head and the hair
//     are merged into one mesh with their colours in the vertices — tinting the jacket tints the
//     face with it.
//   - **The sleeves**, which are the one part that *is* a repaint: an arm is its own mesh in one
//     flat colour, so `material.color` multiplies it dark with nothing else on that mesh to spoil.
//     `highlight()` writes `emissive` and `setOpacity()` writes `opacity`, so neither collides.
//     The legs need nothing — they are already the board's dark trouser colour.
//   - **A sack**, hung off the left hand, which is the only part that says *why*. It swings with
//     the arm for free: it is parented to the limb, and a limb pivots at its shoulder.
const MASK = '#1A1A1E';
const CAP = '#23232A';
const JACKET = '#2B2E38';
/** What an arm's own colour is multiplied by. Dark enough to match the jacket over any `body`. */
const SLEEVE_TINT = 0.28;
const SACK = '#DDD6C0';
/** Eye level on a 0.62 head centred at 2.75. */
const MASK_Y = 2.82;
const MASK_H = 0.17;
/** Proud of the 0.62 head on both axes, so the band is never coplanar with the face it sits on. */
const MASK_W = 0.68;

const SHOULDER_Y = 2.25;
const HIP_Y = 1.15;
const LEG_LEN = 1.15;
const ARM_LEN = 1.0;
// The joint sits halfway down each limb. The lower half is a shade narrower than the upper and
// reaches `JOINT_LAP` back up inside it, so a bent joint closes over instead of opening a notch —
// and narrower rather than the same width, because two boxes overlapping with one shared side
// plane is a coplanar tie and shimmers.
const THIGH_LEN = LEG_LEN / 2;
const SHIN_LEN = LEG_LEN - THIGH_LEN;
const UPPER_ARM_LEN = ARM_LEN / 2;
const FOREARM_LEN = ARM_LEN - UPPER_ARM_LEN;
const JOINT_LAP = 0.08;

// The hair slab, hoisted out of `box()` below only so the top of the head can be exported.
const HAIR_Y = 3.14;
const HAIR_H = 0.2;

/**
 * Where a bare-headed figure tops out — anything that has to leave headroom over one measures from
 * here rather than guessing. A hard hat adds another 0.39 on top of it, and nothing needs to clear
 * that: the only figures wearing one are the road crew, who never carry a marker.
 */
export const PERSON_TOP_Y = (HAIR_Y + HAIR_H / 2) * PERSON_SCALE;

// The dive clear of the taxi (`dive`, game/scatter.js). Pitched a little short of flat so the face
// is not buried in the grass; lifted by half the torso's depth (0.6) so the chest lies on it.
const DIVE_PITCH = 1.45;
const DIVE_LIE_Y = 0.3 * PERSON_SCALE;
const DIVE_HOP = 0.5 * PERSON_SCALE;
const DIVE_HIP = HIP_Y * PERSON_SCALE;
/** How far the hips are over the feet, standing: where the rider magnet holds a figure (game/magnet.js). */
export const PERSON_HIP = HIP_Y * PERSON_SCALE;
/** How far past the feet the head lands, lying down — what a dive covers beyond its own run. */
export const DIVE_REACH = (HAIR_Y + HAIR_H / 2) * PERSON_SCALE * Math.sin(DIVE_PITCH);
/** How far ahead of where they lay the feet end up once the figure is back on them. */
export const DIVE_RISE_SHIFT = DIVE_HIP * Math.sin(DIVE_PITCH);

// --- Shooting around (game/hoopers.js) -----------------------------------------
//
// The two poses a player on the basketball court is in, written as pure functions of their phase so
// the ball can be put *in the hands that are holding it*: game/hoopers.js asks `handAt` where a
// hand is for the same angles the rig is wearing, rather than keeping a second copy of the arm's
// geometry that would drift from this one.

/** Where the right shoulder is; the left is its mirror in x. */
const SHOULDER_X = 0.72;

/**
 * Where a hand ends up, in the figure's own frame (+Z forward), for an arm at `rx` about X and `rz`
 * about Z with the elbow bent `elbow` about X. `side` is +1 for the right arm and −1 for the left,
 * whose Z angle is mirrored with it. Three's default 'XYZ' order applies Z to the arm first, then
 * X — which is the order this unrolls; the forearm's bend is applied in the arm's own frame before
 * either.
 */
export function handAt(rx, rz, side, out = { x: 0, y: 0, z: 0 }, elbow = 0) {
  const sz = Math.sin(rz * side);
  const cz = Math.cos(rz * side);
  // The hand in the upper arm's frame: down to the elbow, then down the bent forearm.
  const ly = -UPPER_ARM_LEN - FOREARM_LEN * Math.cos(elbow);
  const lz = -FOREARM_LEN * Math.sin(elbow);
  out.x = (side * SHOULDER_X - ly * sz) * PERSON_SCALE;
  out.y = (SHOULDER_Y + ly * cz * Math.cos(rx) - lz * Math.sin(rx)) * PERSON_SCALE;
  out.z = (ly * cz * Math.sin(rx) + lz * Math.cos(rx)) * PERSON_SCALE;
  return out;
}

/**
 * The dribble, at `bounce` 0..1 through one bounce (0 and 1 are the ball at the top, in the hand).
 * The right hand pushes down as the ball leaves it and comes back up to meet it — the arm and the
 * ball are one cycle, so they cannot drift apart.
 *
 * Most of the push is the forearm: the elbow opens from crooked to nearly straight on the way down,
 * and the upper arm only follows a little. At the top the hand sits within 0.06 of where the old
 * straight arm put it (rx −0.85), which is what `dribbleBall`'s `top` was measured against.
 */
export function dribblePose(bounce) {
  const push = (1 - Math.cos(bounce * Math.PI * 2)) / 2;
  return { rx: -0.5 + 0.2 * push, rz: 0.15, elbow: -0.6 + 0.45 * push };
}

/** Where the ball is in the figure's frame on a dribble: off the right hand, in front of the feet. */
export function dribbleBall(bounce, radius, out = { x: 0, y: 0, z: 0 }) {
  const top = 1.32 * PERSON_SCALE;
  out.x = 0.86 * PERSON_SCALE;
  out.y = radius + (top - radius) * Math.abs(Math.cos(bounce * Math.PI));
  out.z = 0.72 * PERSON_SCALE;
  return out;
}

/** The phases of a jump shot, as fractions of it: the gather, the jump, and the release at its top. */
export const SHOT_GATHER = 0.35;
export const SHOT_JUMP_END = 0.65;
export const SHOT_RELEASE = 0.5;
const SHOT_HOP = 0.55;

/**
 * The jump shot, at `k` 0..1 across the whole action: both arms come up from the dribble to a set
 * point over the forehead while the figure dips, then it jumps and the arms extend, and the ball
 * leaves at the top (`SHOT_RELEASE`). The arms hold their follow-through after landing and drop.
 * `lift` is the body's height off the ground.
 */
export function shotPose(k) {
  const ease = (t) => t * t * (3 - 2 * t);
  let rx;
  let lift;
  let elbow;
  if (k < SHOT_GATHER) {
    // Up to the set point with the elbows crooked, the ball in front of the forehead. Folding them
    // further pulls the hands back toward the face, and the ball with them: at −1.2 the ball's
    // back was 0.16 *inside* the head. At −0.6 the set point lands within 0.04 of where the old
    // straight arms put it.
    const t = ease(k / SHOT_GATHER);
    rx = -0.6 - 1.35 * t;
    elbow = -0.6;
    lift = -0.15 * t;
  } else if (k < SHOT_JUMP_END) {
    // The elbows open as the body rises, and are straight by the release at the top.
    const t = (k - SHOT_GATHER) / (SHOT_JUMP_END - SHOT_GATHER);
    const extend = ease(Math.min(1, t * 1.6));
    rx = -1.95 - 0.95 * extend;
    elbow = -0.6 + 0.5 * extend;
    lift = Math.sin(t * Math.PI) * SHOT_HOP;
  } else {
    const t = (k - SHOT_JUMP_END) / (1 - SHOT_JUMP_END);
    const drop = ease(Math.max(0, (t - 0.35) / 0.65));
    rx = -2.9 + 2.4 * drop;
    elbow = -0.1 - 0.25 * drop;
    lift = 0;
  }
  // Hands drawn in toward each other so the ball sits between them rather than in the air between
  // two arms held shoulder-width apart.
  return { rx, rz: -0.42, elbow, lift: lift * PERSON_SCALE };
}

// Scratch for `plantFoot`.
const ik = new THREE.Vector3();
const ikM = new THREE.Matrix4();

/**
 * Every pose that writes limb angles, over whatever joints it is given: the old figure's meshes or
 * the new one's bones. `F.runCycle` replaces the run, which all of the running moves share.
 *
 * `tip` scales the lean each running pose puts on the whole figure. It was meant to be forward and
 * never was: a negative turn about X tips the head back, and on the default Euler order it tips
 * sideways as well for anyone not running due south. The old figure keeps it (1); the new one folds
 * at the waist instead (0), and leans into a hop the right way round (`hopTip`).
 */
function createPoses(F) {
  const {
    group, rig, chest, legL, legR, shinL, shinR, armL, armR, foreL, foreR, setOpacity,
    tip = 1, hopTip = 1,
  } = F;

  /** Knee and elbow bends in one call, so no pose can forget to set one and inherit the last. */
  function bend(kneeL, kneeR, elbowL, elbowR) {
    shinL.rotation.set(kneeL, 0, 0);
    shinR.rotation.set(kneeR, 0, 0);
    foreL.rotation.set(elbowL, 0, 0);
    foreR.rotation.set(elbowR, 0, 0);
  }

  /**
   * The thigh angle that lowers the hips by `drop` with the feet still flat under them: the thigh
   * swings forward by it and the knee folds by twice it, so the shin comes back to the same angle
   * off vertical and the two halves together stand `LEG_LEN · cos` tall.
   */
  function crouch(drop) {
    return Math.acos(Math.max(-1, Math.min(1, 1 - drop / LEG_LEN)));
  }

  /**
   * One frame of the run cycle, returning the body bob that goes with it.
   *
   * The three animations that run — boarding, exiting, and a worker getting out of the taxi's way
   * — differ only in where they run *to*, so the cadence itself lives here. It was copied
   * verbatim between board() and exit() before there was a third caller to keep in step.
   */
  function runCycle(cadence) {
    if (F.runCycle) return F.runCycle(cadence);
    const legSwing = Math.sin(cadence) * 0.95;
    const armSwing = Math.sin(cadence) * 0.7;

    // Legs and arms cycle in opposition; opposite arm to opposite leg.
    legL.rotation.set(legSwing, 0, 0);
    legR.rotation.set(-legSwing, 0, 0);
    armL.rotation.set(-armSwing, 0, 0);
    armR.rotation.set(armSwing, 0, 0);

    // A knee folds while its thigh is swinging *forward* — the recovery stroke, foot coming up
    // behind — and is nearly straight while the leg is planted and pushing back. The thigh's
    // forward velocity is `-cos` of the cadence for the left leg (forward is negative x) and `+cos`
    // for the right. Elbows are carried crooked throughout, a runner's arms, closing a little more
    // as each one comes forward.
    const c = Math.cos(cadence);
    bend(0.2 + Math.max(0, -c) * 1.1, 0.2 + Math.max(0, c) * 1.1,
      -0.9 - Math.max(0, armSwing) * 0.4, -0.9 - Math.max(0, -armSwing) * 0.4);

    // Slight forward lean, so the run has weight.
    group.rotation.x = -0.22 * tip;
    return Math.abs(Math.sin(cadence)) * 0.18;
  }

  /**
   * Hailing: right arm up and swinging, feet planted.
   *
   * Replaces an earlier hop-in-place. Bouncing read as impatience or idling; a raised, waving arm
   * says specifically "I want that taxi", which is the one thing the figure exists to communicate.
   */
  function wave(t) {
    // Left arm and legs stay at rest; the whole point of the wave is that only the raised right
    // arm moves. Reset them so boarding → waiting on a slot reuse doesn't leave a running pose.
    legL.rotation.set(0, 0, 0);
    legR.rotation.set(0, 0, 0);
    armL.rotation.set(0, 0, 0);
    group.position.set(0, 0, 0);
    group.rotation.x = 0;
    group.scale.setScalar(1);

    // The upper arm holds up and sways a little; the forearm does the waving, about the elbow,
    // which is how a hand actually flags something down. Same overall reach as the old one-piece
    // arm (2.15 ± 0.3 at the hand), split across the two joints.
    const w = Math.sin(t * 7);
    armR.rotation.set(0, 0, 1.95 + w * 0.12);
    bend(0, 0, -0.15, 0);
    foreR.rotation.z = 0.25 + w * 0.4;
    group.rotation.y = Math.sin(t * 0.9) * 0.25;   // slight turn, as if scanning for a cab
  }

  /**
   * Boarding: run from the kerb to the taxi's open door and hop in through it.
   *
   * `t` is 0..1 across the whole animation. `dx`/`dz` are the horizontal offset from the rider's
   * starting world position to where the run ends — just outside the door (`taxiDoorPoint` in
   * geometry/taxi.js) — and `inX`/`inZ` to where the hop lands, just inside it. The character's
   * local +Z is treated as forward — leg swing on `rotation.x` moves them along that axis, so the
   * group is yawed to point +Z at where they are headed and the limbs cycle in body-local space.
   *
   * It used to run at the middle of the car and leap over the roof (a 1.6 arc with a 15% overshoot),
   * which stopped making sense the day the cab grew a door: the figure has to go in where the door
   * is open, and through a door is a low hop, not a vault.
   */
  function board(t, dx, dz, inX, inZ) {
    const RUN_END = 0.7;
    const running = t < RUN_END;

    if (running) {
      // Face the door. atan2(dx, dz) so (dx=0, dz=+1) → yaw 0, i.e. local +Z aligns with it.
      group.rotation.y = Math.atan2(dx, dz);
      const stride = t / RUN_END;
      // Fast cadence — this is a sprint from a standing wave, not a stroll.
      const bob = runCycle(t * 22);
      group.position.set(dx * stride, bob, dz * stride);
    } else {
      const jump = (t - RUN_END) / (1 - RUN_END);
      // Turned square to the opening for the hop, whatever angle the run came in at.
      group.rotation.y = Math.atan2(inX - dx, inZ - dz);
      // A low hop over the sill: the door's bottom edge is ~0.6 up through TAXI_SCALE.
      const arcY = Math.sin(jump * Math.PI) * 0.5 + jump * 0.5;

      // Tuck: knees pulled up and folded under, arms swung back for a hop-in.
      legL.rotation.set(-1.35, 0, 0);
      legR.rotation.set(-1.35, 0, 0);
      armL.rotation.set(0.6, 0, 0);
      armR.rotation.set(0.6, 0, 0);
      bend(1.5, 1.5, -0.5, -0.5);
      group.rotation.x = -0.4 * hopTip;
      group.position.set(dx + (inX - dx) * jump, arcY, dz + (inZ - dz) * jump);

      // Shrink toward vanish as they duck into the cabin — a scale-down + hop reads as "in".
      group.scale.setScalar(1 - jump * 0.7);
    }
  }

  /**
   * A sprint somebody else is steering: one frame of the run cycle with the position and heading
   * left to the caller, which is what `board` and `flee` cannot offer — both run in a straight
   * line from the figure's own origin. The bank job's robber (game/bankjob.js) runs a bent path
   * down the steps, past a bystander and on to the cab. Returns the body bob, for the caller to
   * add to its own height.
   *
   * `shove` 0..1 throws the right arm straight out in front — the free hand, since the sack is in
   * the left — over whatever the run cycle had it doing.
   */
  function run(cadence, shove = 0) {
    const bob = runCycle(cadence);
    if (shove > 0) {
      armR.rotation.set(-1.45 * shove + armR.rotation.x * (1 - shove), 0, 0);
      foreR.rotation.set(-0.15 * shove + foreR.rotation.x * (1 - shove), 0, 0);
    }
    group.scale.setScalar(1);
    return bob;
  }

  /**
   * The hop in through the open door, on its own: `board`'s last beat, from wherever the caller's
   * run left the figure. `k` runs 0..1; (fromX, fromZ) and (inX, inZ) are in the figure's local
   * frame, the same as `board`'s.
   */
  function hopIn(k, fromX, fromZ, inX, inZ) {
    const jump = Math.max(0, Math.min(1, k));
    group.rotation.y = Math.atan2(inX - fromX, inZ - fromZ);
    legL.rotation.set(-1.35, 0, 0);
    legR.rotation.set(-1.35, 0, 0);
    armL.rotation.set(0.6, 0, 0);
    armR.rotation.set(0.6, 0, 0);
    bend(1.5, 1.5, -0.5, -0.5);
    group.rotation.x = -0.4 * hopTip;
    group.position.set(fromX + (inX - fromX) * jump, Math.sin(jump * Math.PI) * 0.5 + jump * 0.5,
      fromZ + (inZ - fromZ) * jump);
    group.scale.setScalar(1 - jump * 0.7);
  }

  /**
   * Exiting: hop out of the taxi, run to the kerb, then fade out.
   *
   * The mirror of `board`. `t` is 0..1 across the whole animation. `dx`/`dz` are the horizontal
   * offset from the rider's local origin (parked at the kerb corner) to the taxi they climb out of,
   * so at `t = 0` the figure is on top of the car and at the run's end they are back at the origin.
   */
  function exit(t, dx, dz) {
    const HOP_END = 0.25;      // brief arc out of the cabin onto the road
    const RUN_END = 0.75;      // sprint from the taxi to the kerb
    // Face away from the taxi — the person walks toward the kerb origin, so local +Z is (-dx,-dz).
    group.rotation.y = Math.atan2(-dx, -dz);

    if (t < HOP_END) {
      // The over-the-roof hop `board` used to make, played backwards: `jump` runs 1→0, so the slide
      // goes 1.15→1.0, the arc comes from 0.9 back down through the sine to 0, the tuck relaxes and
      // the scale goes 0.3→1.0. Boarding goes in through the door now; getting out still comes off
      // the roof, as there is no door swing on the way out.
      const jump = 1 - t / HOP_END;
      const slide = 1 + 0.15 * jump;
      const arcY = Math.sin(jump * Math.PI) * 1.6 + jump * 0.9;
      legL.rotation.set(-1.35 * jump, 0, 0);
      legR.rotation.set(-1.35 * jump, 0, 0);
      armL.rotation.set(0.6 * jump, 0, 0);
      armR.rotation.set(0.6 * jump, 0, 0);
      bend(1.5 * jump, 1.5 * jump, -0.5 * jump, -0.5 * jump);
      group.rotation.x = -0.4 * hopTip * jump;
      group.position.set(dx * slide, arcY, dz * slide);
      group.scale.setScalar(1 - jump * 0.7);
      setOpacity(1);
    } else if (t < RUN_END) {
      // Straight sprint from the car back to the kerb, cycling arms and legs in opposition — same
      // shape as board(), just running the position from (dx, dz) → (0, 0) instead of the reverse.
      const stride = 1 - (t - HOP_END) / (RUN_END - HOP_END);
      const bob = runCycle(t * 22);
      group.position.set(dx * stride, bob, dz * stride);
      group.scale.setScalar(1);
      setOpacity(1);
    } else {
      // On the kerb, settling out of the run and fading. Opacity does the vanish, not scale — a
      // shrink here would read as sinking into the pavement, but a fade reads as "on their way".
      const fade = (t - RUN_END) / (1 - RUN_END);
      legL.rotation.set(0, 0, 0);
      legR.rotation.set(0, 0, 0);
      armL.rotation.set(0, 0, 0);
      armR.rotation.set(0, 0, 0);
      bend(0, 0, 0, 0);
      group.rotation.x = 0;
      group.position.set(0, 0, 0);
      group.scale.setScalar(1);
      setOpacity(Math.max(0, 1 - fade));
    }
  }

  /**
   * Bailing: out of the cab (or off the kerb), and gone.
   *
   * A VIP whose clock runs out does not get delivered and does not end the run — they leave, which
   * is the only way the player finds out it happened (see `beginBail` in game/fares.js). `t` is
   * 0..1 across the whole animation; `dx`/`dz` are where they run *to*, relative to wherever they
   * were standing when the clock hit zero.
   *
   * The hop is `exit`'s, played from the same tuck so a rider leaving a moving taxi looks like a
   * rider leaving a taxi however they came to be doing it. Everything after it is different on
   * purpose: no settling at the kerb and no turning back, a quicker cadence than a delivered
   * rider's, and the run carries on *through* the fade — a delivered fare arrives somewhere, and
   * this one is only leaving.
   */
  function bail(t, dx, dz) {
    const HOP_END = 0.22;
    const FADE_FROM = 0.72;
    group.rotation.y = Math.atan2(dx, dz);

    if (t < HOP_END) {
      // `exit`'s hop verbatim, minus the slide: they land on the spot rather than short of it,
      // because the spot is the middle of the road and there is nothing to land beside.
      const jump = 1 - t / HOP_END;
      legL.rotation.set(-1.35 * jump, 0, 0);
      legR.rotation.set(-1.35 * jump, 0, 0);
      armL.rotation.set(0.6 * jump, 0, 0);
      armR.rotation.set(0.6 * jump, 0, 0);
      bend(1.5 * jump, 1.5 * jump, -0.5 * jump, -0.5 * jump);
      group.rotation.x = -0.4 * hopTip * jump;
      group.position.set(0, Math.sin(jump * Math.PI) * 1.6 + jump * 0.9, 0);
      group.scale.setScalar(1 - jump * 0.7);
      setOpacity(1);
      return;
    }

    // One straight sprint from there to the end, fading over the last stretch of it rather than
    // stopping to fade. The stride runs a little past 1 so the last visible frame is still moving.
    const stride = (t - HOP_END) / (1 - HOP_END) * 1.12;
    // 26 against the boarding sprint's 22: this is the one run in the game that is a storm-off.
    const bob = runCycle(t * 26);
    group.position.set(dx * stride, bob, dz * stride);
    group.scale.setScalar(1);
    setOpacity(t < FADE_FROM ? 1 : Math.max(0, 1 - (t - FADE_FROM) / (1 - FADE_FROM)));
  }

  /**
   * Standing about on a job: a slow weight shift and one arm working.
   *
   * Deliberately low-frequency. A crew that read as *busy* would compete with the traffic for the
   * player's attention, and this is scenery — the thing that has to carry is the orange, not the
   * animation. `phase` offsets one worker from the next so a pair doesn't sway in lockstep, the
   * same reason every ambient car carries its own bob phase.
   */
  function idle(t, phase = 0) {
    const s = t * 0.8 + phase;
    legL.rotation.set(0, 0, 0);
    legR.rotation.set(0, 0, 0);
    // The working arm swings around a raised rest position rather than through vertical, so it
    // reads as holding something. Straight through vertical is the hail wave, which means
    // "I want that taxi" — the one thing a worker must not be saying.
    armR.rotation.set(-0.5 + Math.sin(s * 2.1) * 0.3, 0, 0.22);
    armL.rotation.set(0, 0, -0.1);
    // The working forearm crooked as if gripping a shovel, the idle one just off straight, and one
    // knee softening in time with the sway so the weight shift is in the legs and not only the yaw.
    bend(0.08 + Math.max(0, Math.sin(s * 0.55)) * 0.22, 0.08 + Math.max(0, -Math.sin(s * 0.55)) * 0.22,
      -0.2, -0.7 + Math.sin(s * 2.1) * 0.2);
    group.rotation.x = 0;
    group.rotation.y = Math.sin(s * 0.55) * 0.35;
    group.position.set(0, Math.sin(s * 1.3) * 0.03, 0);
    group.scale.setScalar(1);
  }

  /**
   * Getting out of the way: sprint from where they were standing to (dx, dz), then stand there
   * looking back at the road they just left.
   *
   * `t` runs 0..1 and does not loop — a worker who has moved has moved. The turn to look back is
   * why the standing pose is here rather than being `rest()`: `rest()` puts the figure back at
   * its origin, which is the spot they just ran off.
   */
  function flee(t, dx, dz) {
    const RUN_END = 0.8;
    if (t < RUN_END) {
      group.rotation.y = Math.atan2(dx, dz);
      const stride = t / RUN_END;
      // A shade faster than a rider's cadence. They are not catching a cab, they are being missed.
      const bob = runCycle(t * 25);
      group.position.set(dx * stride, bob, dz * stride);
    } else {
      const settle = Math.min(1, (t - RUN_END) / (1 - RUN_END));
      legL.rotation.set(0, 0, 0);
      legR.rotation.set(0, 0, 0);
      armL.rotation.set(0, 0, -0.35);
      armR.rotation.set(0, 0, 0.35);   // hands out, the universal "what was that"
      bend(0.12, 0.12, -0.5, -0.5);    // palms forward, knees soft
      group.rotation.x = -0.22 * tip * (1 - settle);
      group.rotation.y = Math.atan2(dx, dz) + Math.PI * settle;
      group.position.set(dx, 0, dz);
    }
    group.scale.setScalar(1);
  }

  /**
   * Hands up: the robber on the kerb at the drop-off, with the police circling (game/arrest.js).
   *
   * `dx`/`dz` is what to face — the middle of the junction the cars are going round — and `t` is
   * seconds, for a nervous shuffle: the body turns a little after whichever way the noise is
   * coming from and the raised arms tremble. Both arms go straight up past the head; the sack
   * stays in the left hand, because a bag held up over a mask is the whole joke of the pose.
   */
  function surrender(t, dx, dz) {
    legL.rotation.set(0, 0, 0);
    legR.rotation.set(0, 0, 0);
    // Elbows a little bent, hands nearer the head than the shoulders: a hands-up held under duress
    // rather than a cheer. The hands land where the old straight arms put them (2.75 rad).
    armR.rotation.set(0, 0, 2.45 + Math.sin(t * 13) * 0.06);
    armL.rotation.set(0, 0, -2.45 - Math.sin(t * 11 + 1) * 0.06);
    bend(0.1, 0.1, 0, 0);
    foreR.rotation.z = 0.55;
    foreL.rotation.z = -0.55;
    group.rotation.x = 0;
    group.rotation.y = Math.atan2(dx, dz) + Math.sin(t * 1.7) * 0.45;
    group.position.set(0, Math.abs(Math.sin(t * 5)) * 0.04, 0);
    group.scale.setScalar(1);
    setOpacity(1);
  }

  /**
   * The dribble, standing or on the move. `bounce` is the ball's phase (see `dribblePose`) and
   * `cadence` the jog's, or null for dribbling on the spot. The legs jog at half the run's swing:
   * this is a player working the ball round the key, not a rider sprinting for a cab.
   */
  function dribble(bounce, cadence = null) {
    const arm = dribblePose(bounce);
    armR.rotation.set(arm.rx, 0, arm.rz);
    if (cadence === null) {
      // A low stance: a crouch (see `crouch`) of 0.05, the off arm out with its elbow crooked to
      // guard the ball.
      const sink = crouch(0.05);
      legL.rotation.set(-sink, 0, 0);
      legR.rotation.set(-sink, 0, 0);
      armL.rotation.set(-0.3, 0, -0.18);
      bend(2 * sink, 2 * sink, -0.7, arm.elbow);
      group.rotation.x = -0.08 * tip;
      group.position.set(0, -0.05, 0);
    } else {
      const swing = Math.sin(cadence);
      const c = Math.cos(cadence);
      legL.rotation.set(swing * 0.6, 0, 0);
      legR.rotation.set(-swing * 0.6, 0, 0);
      armL.rotation.set(-0.3 - swing * 0.4, 0, -0.18);
      // The run cycle's knee timing at about two thirds of its fold: a jog, not a sprint.
      bend(0.15 + Math.max(0, -c) * 0.7, 0.15 + Math.max(0, c) * 0.7, -0.7, arm.elbow);
      group.rotation.x = -0.14 * tip;
      group.position.set(0, Math.abs(swing) * 0.09, 0);
    }
    group.rotation.y = 0;
    group.scale.setScalar(1);
  }

  /** The jump shot at `k` 0..1 — see `shotPose`. */
  function shoot(k) {
    const pose = shotPose(k);
    armR.rotation.set(pose.rx, 0, pose.rz);
    armL.rotation.set(pose.rx, 0, -pose.rz);
    // Toes pointed through the air, feet planted either side of it. On the ground the body's dip is
    // taken in the knees rather than by sinking the feet into the court.
    const airborne = k > SHOT_GATHER && k < SHOT_JUMP_END;
    const sink = airborne ? 0 : crouch(-Math.min(0, pose.lift));
    const thigh = airborne ? 0.25 : -sink;
    legL.rotation.set(thigh, 0, 0);
    legR.rotation.set(thigh, 0, 0);
    const knee = airborne ? 0.35 : 2 * sink;
    bend(knee, knee, pose.elbow, pose.elbow);
    group.rotation.x = 0;
    group.rotation.y = 0;
    group.position.set(0, pose.lift, 0);
    group.scale.setScalar(1);
  }

  /** Off after a loose ball: the run cycle, a shade slower than a rider's sprint. */
  function chase(cadence) {
    group.position.set(0, runCycle(cadence), 0);
    group.rotation.y = 0;
    group.scale.setScalar(1);
  }

  /** Standing, watching the shot: arms down, a little weight on the toes. */
  function watch(t) {
    legL.rotation.set(0, 0, 0);
    legR.rotation.set(0, 0, 0);
    armL.rotation.set(-0.15, 0, -0.12);
    armR.rotation.set(-0.15, 0, 0.12);
    bend(0.1, 0.1, -0.35, -0.35);
    group.rotation.x = 0;
    group.rotation.y = 0;
    group.position.set(0, Math.abs(Math.sin(t * 6)) * 0.03, 0);
    group.scale.setScalar(1);
  }

  /**
   * On a skateboard (game/skaters.js). The figure stands **sideways** to the board — the board runs
   * along its own X, so its feet go apart along it rather than one in front of the other — knees
   * soft by `drop` (a crouch, see `crouch`), arms out for balance. `grab` 0..1 folds it into a
   * frontside grab for an air: deep crouch, the leading hand down at the board's edge, the trailing
   * arm up and out. Only the figure is posed; the lean and the spin belong to whatever carries it,
   * because they pivot about the board, not about the feet.
   */
  function skate(drop, grab = 0, sway = 0) {
    const d = drop + grab * 0.45;
    const sink = crouch(d);
    // Feet a board-width apart: the thighs open by `SPREAD` as well as swinging forward, and that
    // takes the hips down by LEG_LEN · (1 − cos) on top of the crouch, which the group pays back.
    const SPREAD = 0.24;
    legL.rotation.set(-sink, 0, -SPREAD);
    legR.rotation.set(-sink, 0, SPREAD);
    const out = 1.05 - 0.35 * grab;
    armL.rotation.set(-0.25 + sway * 0.3, 0, -out - sway * 0.25);
    armR.rotation.set(-0.25 - sway * 0.3 - 0.9 * grab, 0, out - sway * 0.25 - 0.85 * grab);
    bend(2 * sink, 2 * sink, -0.45, -0.45 + 0.3 * grab);
    group.rotation.set(0.12 + 0.25 * grab, 0, sway * 0.08);
    group.position.set(0, (-d - LEG_LEN * (1 - Math.cos(SPREAD))) * PERSON_SCALE, 0);
    group.scale.setScalar(1);
  }

  /**
   * On a skateboard, with every dial game/skaters.js drives from its springs: the same sideways
   * stance as `skate`, but each part of it free to move on its own, because a pose that only ever
   * crouches is what read as a figure bolted to the board.
   *
   * `lean` tips the body toward its +X foot (the board's nose) about the feet, and the front knee
   * folds by what that takes off the front leg — `FOOT_X · sin(lean)` — and the back knee opens by
   * the same, so the feet stay on the deck instead of one sinking into it and one lifting off.
   * `bow` is the chest folding forward, `twist` the shoulders opening toward where they are going,
   * `swing` the arms trailing fore and aft, `spread` how far out to the sides they are held,
   * `grab` `skate`'s frontside grab and `tuck` the knees drawn up for a flip. `hinge` folds the
   * body at the waist (`chest`) and `elbow` crooks both arms; `waist: false` keeps the chest
   * rigid and tips the whole figure instead, which is the #461 pose `?skater=stiff` keeps.
   */
  function ride({
    drop = 0.14, lean = 0, bow = 0.12, hinge = 0, elbow = 0.45, twist = 0, swing = 0, spread = 1.0,
    grab = 0, tuck = 0, waist = true,
  } = {}) {
    const SPREAD = 0.24;
    const FOOT_X = 0.26 + LEG_LEN * Math.sin(SPREAD);
    const d = drop + grab * 0.45 + tuck * 0.35;
    const k = FOOT_X * Math.sin(lean);
    const sinkL = crouch(Math.max(0.01, d - k));
    const sinkR = crouch(d + k);
    legL.rotation.set(-sinkL, 0, -SPREAD);
    legR.rotation.set(-sinkR, 0, SPREAD);
    // The fold at the waist, and most of the twist with it: the shoulders open toward where they
    // are going while the hips stay square over the board, so the feet stay on it.
    const fold = waist ? hinge + 0.3 * grab + 0.2 * tuck : 0;
    chest.rotation.set(fold, waist ? 0.7 * twist : 0, 0);
    // Arms counter the lean — the back one comes up as the body tips toward the nose — and are
    // brought forward by the fold so they hang rather than trailing behind a bent back.
    const out = spread * (1 - 0.33 * grab);
    armL.rotation.set(-0.25 - 0.8 * fold + swing * 0.5, 0, -out - lean * 0.9);
    armR.rotation.set(-0.25 - 0.8 * fold - swing * 0.5 - 0.9 * grab, 0, out - lean * 0.9 - 0.85 * grab);
    bend(2 * sinkL, 2 * sinkR, -elbow - 0.25 * tuck, -elbow + 0.3 * grab);
    group.rotation.set(waist ? bow : bow + 0.25 * grab + 0.15 * tuck, waist ? 0.3 * twist : twist, -lean);
    group.position.set(0, (-d - LEG_LEN * (1 - Math.cos(SPREAD))) * PERSON_SCALE, 0);
    group.scale.setScalar(1);
  }

  /**
   * On ice skates (game/rink.js): facing along +Z, gliding on one bent leg while the other pushes
   * out to the side and back, then the other way, on `phase` (one stroke each side per 2π). The
   * body folds forward at the waist with the shoulders turning against the stride and the arms
   * swinging across, and `lean` tips the whole figure into a turn about the feet.
   */
  function iceSkate(phase, lean = 0) {
    const s = Math.sin(phase);
    const pushL = Math.max(0, s);
    const pushR = Math.max(0, -s);
    const drop = 0.22;
    const sink = crouch(drop);
    // The glide leg is the crouch; the push leg straightens and swings back (+x) and out.
    legL.rotation.set(-sink * (1 - pushL) + 0.35 * pushL, 0, -0.06 - 0.5 * pushL);
    legR.rotation.set(-sink * (1 - pushR) + 0.35 * pushR, 0, 0.06 + 0.5 * pushR);
    bend(2 * sink * (1 - pushL), 2 * sink * (1 - pushR), -0.35, -0.35);
    armL.rotation.set(0.4 * s, 0, -0.25);
    armR.rotation.set(-0.4 * s, 0, 0.25);
    chest.rotation.set(0.28, 0.15 * s, 0);
    group.rotation.set(0.06, 0, -lean);
    group.position.set(0, -drop, 0);
    group.scale.setScalar(1);
  }

  /**
   * The rink's show-off (game/rink.js), three figures off one dial `k` 0..1 each — how far into the
   * move the body is, so the caller eases in and out of it and the rink owns the timing, the travel
   * and the turn. All three stand on the left skate; the right is the free leg.
   *
   * - `'spiral'`: the arabesque glide. The free leg lifts straight out behind (+x on a thigh is
   *   back), the chest folds forward over the skate to balance it, the arms go out wide.
   * - `'spin'`: the scratch spin. Upright, the free leg crossed in front with the knee bent, the
   *   arms out wide at the start and drawn up overhead as `k` grows — which is what spins a real
   *   skater faster, so the rink winds the spin up with the same `k`.
   * - `'tuck'`: in the air on a jump: legs together, arms pulled in across the chest.
   */
  function iceTrick(kind, k = 1) {
    const e = Math.max(0, Math.min(1, k));
    if (kind === 'spiral') {
      legL.rotation.set(0, 0, -0.04);
      legR.rotation.set(1.35 * e, 0, 0.08 + 0.1 * e);
      bend(0.12, 0.1 * (1 - e), -0.15, -0.15);
      armL.rotation.set(0.15 * e, 0, -0.5 - 1.0 * e);
      armR.rotation.set(0.15 * e, 0, 0.5 + 1.0 * e);
      chest.rotation.set(0.28 + 0.6 * e, 0, 0);
      group.rotation.set(0.06 * (1 - e), 0, 0);
      group.position.set(0, -0.06, 0);
    } else if (kind === 'spin') {
      legL.rotation.set(0, 0, -0.02);
      legR.rotation.set(-0.55, 0, -0.32);
      bend(0, 1.2, -0.2 - 0.3 * (1 - e), -0.2 - 0.3 * (1 - e));
      // Out wide to overhead: about Z through 1.4 to 2.9, and a touch forward on the way up.
      armL.rotation.set(-0.15 * e, 0, -1.4 - 1.5 * e);
      armR.rotation.set(-0.15 * e, 0, 1.4 + 1.5 * e);
      chest.rotation.set(0.05, 0, 0);
      group.rotation.set(0, 0, 0);
      group.position.set(0, 0, 0);
    } else {
      legL.rotation.set(-0.15, 0, -0.03);
      legR.rotation.set(-0.05, 0, 0.1);
      bend(0.5, 0.3, -1.8, -1.8);
      armL.rotation.set(-0.9, 0, 0.55);
      armR.rotation.set(-0.9, 0, -0.55);
      chest.rotation.set(0.05, 0, 0);
      group.rotation.set(0, 0, 0);
      group.position.set(0, 0, 0);
    }
    group.scale.setScalar(1);
  }

  /**
   * The back (−X) foot's sole, in the frame `group` hangs in — for a skater, the stance on the
   * deck. Read after `ride()` has posed the figure: it is where `plantFoot` starts from and goes
   * back to, so taking the foot off the board and putting it back never jumps.
   */
  function footAt(out) {
    group.updateMatrix();
    legL.updateMatrix();
    shinL.updateMatrix();
    rig.updateMatrix();
    return out.set(0, -SHIN_LEN, 0).applyMatrix4(shinL.matrix).applyMatrix4(legL.matrix)
      .applyMatrix4(rig.matrix).applyMatrix4(group.matrix);
  }

  /**
   * Put the back foot's sole on `target` (in `footAt`'s frame) with the knee bending forward: a
   * two-bone solve over `legL` and `shinL`, overwriting what `ride()` gave them. The skater's push
   * (game/skaters.js). Out of reach, the leg points straight at the target and stops short.
   *
   * The leg lies in the plane its thigh's own X axis is normal to, and that axis is `rotation.z`
   * tipped by `rotation.x` — so the thigh's local +Z, (0, −sin x, cos x), has no X component and the
   * plane condition is one equation in `x` alone. `z` then falls out of the thigh's direction.
   */
  function plantFoot(target) {
    group.updateMatrix();
    rig.updateMatrix();
    ik.copy(target).applyMatrix4(ikM.copy(group.matrix).multiply(rig.matrix).invert()).sub(legL.position);
    const reach = (THIGH_LEN + SHIN_LEN) * 0.999;
    const L = Math.max(0.2, Math.min(reach, ik.length()));
    ik.setLength(L);
    // Equal halves: the thigh sits half the knee's bend off the hip-to-foot line.
    const knee = 2 * Math.acos(L / (THIGH_LEN + SHIN_LEN));
    const p = THIGH_LEN + SHIN_LEN * Math.cos(knee);
    const q = SHIN_LEN * Math.sin(knee);
    const R = Math.max(1e-6, Math.hypot(ik.y, ik.z));
    const x = -Math.acos(Math.max(-1, Math.min(1, -q / R))) - Math.atan2(ik.y, ik.z);
    const tx = ik.x / p;
    const ty = (ik.y - q * Math.sin(x)) / p;
    const tz = (ik.z + q * Math.cos(x)) / p;
    const z = Math.asin(Math.max(-1, Math.min(1, tx / Math.hypot(tx, ty, tz))));
    legL.rotation.set(x, 0, z);
    shinL.rotation.set(knee, 0, 0);
  }

  /**
   * Walking, for a skater off the board (game/skaters.js): `run`'s cycle at a walker's amplitude —
   * the full run swing at a slow cadence reads as a sprint in slow motion. `carry` 0..1 keeps the
   * `side` arm (+1 the +X arm, −1 the −X) down and a little out, holding a board by its truck.
   * Returns the bob.
   */
  function walk(cadence, carry = 0, side = 1) {
    const s = Math.sin(cadence);
    const c = Math.cos(cadence);
    legL.rotation.set(0.5 * s, 0, 0);
    legR.rotation.set(-0.5 * s, 0, 0);
    armL.rotation.set(-0.35 * s, 0, -0.06);
    armR.rotation.set(0.35 * s, 0, 0.06);
    const hold = side > 0 ? armR : armL;
    hold.rotation.set(hold.rotation.x * (1 - carry) - 0.1 * carry, 0, side * (0.06 + 0.22 * carry));
    bend(0.1 + Math.max(0, -c) * 0.55, 0.1 + Math.max(0, c) * 0.55,
      -0.25 + (side < 0 ? 0.2 * carry : 0), -0.25 + (side > 0 ? 0.2 * carry : 0));
    chest.rotation.set(0, 0, 0);
    group.rotation.set(-0.05 * tip, 0, 0);
    group.position.set(0, 0, 0);
    group.scale.setScalar(1);
    return Math.abs(s) * 0.06;
  }

  /**
   * Standing about, for a skater waiting a turn on the deck or getting up after a bail. `t` drives
   * a slow weight shift (`phase` offsets one figure from the next), `hold` 0..1 rests the `side`
   * arm on a board stood on its tail beside them, `cheer` 0..1 throws the other arm up — someone
   * landed something — and `hands` 0..1 puts both on the head, which is what a bail looks like from
   * across a park.
   */
  function stand(t, { phase = 0, hold = 0, side = 1, cheer = 0, hands = 0 } = {}) {
    const s = t * 0.9 + phase;
    const shift = Math.sin(s * 0.6);
    legL.rotation.set(0, 0, -0.06);
    legR.rotation.set(0, 0, 0.06);
    const hk = 1 - hands;
    // The free arm hangs, the holding one is out to the board's nose, and a cheer or a bail
    // overrides both.
    const free = side > 0 ? armL : armR;
    const held = side > 0 ? armR : armL;
    free.rotation.set(0.08 * Math.sin(s * 1.1) * hk, 0, -side * 0.08);
    held.rotation.set(-0.15 * hold, 0, side * (0.08 + 0.3 * hold));
    if (cheer > 0) free.rotation.set(-2.7 * cheer, 0, -side * (0.08 + 0.25 * cheer));
    if (hands > 0) {
      armL.rotation.set(-2.5 * hands, 0, -0.55 * hands);
      armR.rotation.set(-2.5 * hands, 0, 0.55 * hands);
    }
    bend(0.06 + Math.max(0, shift) * 0.2, 0.06 + Math.max(0, -shift) * 0.2,
      -0.15 - 1.9 * hands - (side < 0 ? 0.35 * hold : 0) - (side < 0 ? 0.3 * cheer : 0),
      -0.15 - 1.9 * hands - (side > 0 ? 0.35 * hold : 0) - (side > 0 ? 0.3 * cheer : 0));
    chest.rotation.set(0.04 * hands, 0, 0);
    group.rotation.set(0, 0, 0.03 * shift);
    group.position.set(0, -0.02 * Math.abs(shift), 0);
    group.scale.setScalar(1);
  }

  /**
   * Thrown clear of a wreck (game/ejection.js): arms windmilling and legs bicycling while airborne,
   * eased into a sprawled starfish as `limp` goes 0 → 1 once they have come to rest. Only the limbs
   * are written — the tumble itself is a rotation on whatever holds the figure, because it has to
   * pivot about the middle of the body rather than about the feet, which is where `group` sits.
   *
   * The swings are big on purpose. The first cut kicked the legs ±0.5 rad and flapped the arms
   * ±0.4, which on a figure ~20px tall under a fast tumble read as a stiff doll spinning rather
   * than as a person flailing: the tumble swamps anything smaller than about a radian. So the arms
   * swing ±2.6 about the shoulder — near enough a full circle that it reads as a windmill — half a
   * turn out of phase with each other, and the legs pedal ±1.1 with the knees pumping on the beat.
   */
  function tumble(t, limp = 0) {
    const live = 1 - limp;
    const mill = Math.sin(t * 15);
    const pedal = Math.sin(t * 17);
    const pump = Math.cos(t * 17);
    legL.rotation.set(1.1 * pedal * live, 0, -0.35 - 0.25 * limp);
    legR.rotation.set(-1.1 * pedal * live, 0, 0.35 + 0.25 * limp);
    armL.rotation.set(2.6 * mill * live, 0, -0.5 - 2.3 * limp);
    armR.rotation.set(-2.6 * mill * live, 0, 0.5 + 2.3 * limp);
    bend(
      (0.75 + 0.6 * pump) * live + 0.15 * limp,
      (0.75 - 0.6 * pump) * live + 0.15 * limp,
      -0.6 * live, -0.6 * live,
    );
    group.rotation.set(0, 0, 0);
    group.position.set(0, 0, 0);
    group.scale.setScalar(1);
  }

  /**
   * Dancing on the spot, for the mirror ball going past (game/disco.js): two beats a second, one arm
   * thrown up across the body and then the other, the hips going the other way, and a spin every
   * eighth beat.
   */
  function dance(t) {
    const beat = t * 2;
    const bar = Math.floor(beat);
    const k = beat - bar;
    const hit = Math.sin(Math.min(1, k * 2.4) * Math.PI / 2);
    const s = bar % 2 ? 1 : -1;
    const up = (on) => (on ? -2.75 * hit : -0.35);
    armL.rotation.set(up(s < 0), 0, -0.35 - (s < 0 ? 0.3 : 0.55));
    armR.rotation.set(up(s > 0), 0, 0.35 + (s > 0 ? 0.3 : 0.55));
    const dip = Math.sin(k * Math.PI);
    legL.rotation.set(-0.35 * dip, 0, -0.16 - 0.1 * s);
    legR.rotation.set(-0.35 * dip, 0, 0.16 - 0.1 * s);
    bend(0.65 * dip, 0.65 * dip, -0.2, -0.2);
    chest.rotation.set(0, 0.35 * s * hit, 0.2 * s * hit);
    const spin = bar % 8 === 7 ? k * k * (3 - 2 * k) * Math.PI * 2 : 0;
    group.rotation.set(0, 0.3 * s * hit + spin, 0);
    group.position.set(0.09 * s * hit, 0.12 * Math.abs(Math.sin(k * Math.PI)), 0);
    group.scale.setScalar(1);
  }

  /**
   * Stuck to the rider magnet by the back (game/magnet.js), limbs only: the caller owns where the
   * figure is and how it is turned. `stream` 0..1 is how fast the taxi is going: at a stop the legs
   * kick about under them, at speed they stream straight out behind and only flutter. The arms never
   * stop.
   */
  function dangle(t, stream = 0) {
    const kick = 1 - 0.65 * stream;
    const out = -0.25 - 1.15 * stream;
    legL.rotation.set(out + 0.75 * Math.sin(t * 13) * kick, 0, -0.22);
    legR.rotation.set(out + 0.75 * Math.sin(t * 11.3 + 2) * kick, 0, 0.22);
    armL.rotation.set(-1.5 + 1.1 * Math.sin(t * 16), 0, -0.7 - 0.5 * Math.cos(t * 9.7));
    armR.rotation.set(-1.5 + 1.1 * Math.sin(t * 14.6 + 1.3), 0, 0.7 + 0.5 * Math.cos(t * 11.1));
    bend(
      (0.6 + 0.6 * Math.cos(t * 13)) * kick, (0.6 + 0.6 * Math.cos(t * 11.3 + 2)) * kick,
      -0.5 - 0.4 * Math.cos(t * 16), -0.5 - 0.4 * Math.cos(t * 14.6),
    );
    chest.rotation.set(0.12 * Math.sin(t * 8), 0, 0.14 * Math.sin(t * 6.3));
    group.scale.setScalar(1);
  }

  /**
   * Sitting in the ejector seat (game/ejector.js), limbs only: the caller owns where the figure is and how
   * it is turned. `wind` 0..1 takes the hands off the seat and up in the air, and `tuck` 0..1 balls them up
   * for the somersault on the way in.
   */
  function perch(t, wind = 0, tuck = 0) {
    const kick = 0.1 * Math.sin(t * 7) * (0.3 + wind) * (1 - tuck);
    legL.rotation.set(-1.45 - 0.6 * tuck + kick, 0, -0.1);
    legR.rotation.set(-1.45 - 0.6 * tuck - kick, 0, 0.1);
    const up = wind * (1 - tuck);
    armL.rotation.set(-0.3 - 2.4 * up - 1.0 * tuck + 0.2 * up * Math.sin(t * 11), 0, -0.22 - 0.2 * up);
    armR.rotation.set(-0.3 - 2.4 * up - 1.0 * tuck + 0.2 * up * Math.sin(t * 9.6 + 1.3), 0, 0.22 + 0.2 * up);
    bend(1.3 + 0.8 * tuck, 1.3 + 0.8 * tuck, -0.35 - 0.8 * tuck, -0.35 - 0.8 * tuck);
    chest.rotation.set(0.55 * tuck - 0.06 * wind, 0, 0.05 * wind * Math.sin(t * 5));
    group.scale.setScalar(1);
  }

  /**
   * Diving clear of the taxi (game/scatter.js): a flat-out dive along the figure's +Z, a beat face
   * down on the ground, and a scramble back up. `phase` is 'fly' (`k` 0..1 through the air),
   * 'down' (`k` seconds lying there) or 'rise' (`k` 0..1). The origin stays at the feet through the
   * flight — whoever carries the figure moves it — and the body pitches forward over them, so the
   * head lands `DIVE_REACH` further on than the feet. Getting up pivots about the hips rather than
   * the feet, so the feet come forward under the body; they finish `DIVE_RISE_SHIFT` ahead of
   * where they lay, which the caller adds to its own position when the rise ends.
   */
  function dive(phase, k = 0) {
    const e = (t) => t * t * (3 - 2 * t);
    let pitch;
    let arms;
    let thighs;
    let knees = 0.15;
    let lift;
    let shift = 0;
    if (phase === 'fly') {
      const ek = e(Math.min(1, k));
      pitch = DIVE_PITCH * ek;
      // Arms thrown out ahead first — they lead the dive — then the body follows them down.
      arms = -2.9 * Math.min(1, k * 2.2);
      thighs = 0.35 * ek;
      lift = DIVE_HOP * Math.sin(Math.PI * Math.min(1, k)) + DIVE_LIE_Y * ek;
    } else if (phase === 'down') {
      pitch = DIVE_PITCH;
      // A kick of the feet on landing, settling out.
      arms = -2.9;
      thighs = 0.35 + 0.25 * Math.sin(k * 14) * Math.max(0, 1 - k * 2.5);
      lift = DIVE_LIE_Y;
    } else {
      const ek = e(Math.min(1, k));
      pitch = DIVE_PITCH * (1 - ek);
      // Hands under the shoulders for the push-up, then down by the sides.
      arms = -2.9 + 1.5 * Math.min(1, k * 3) + 1.4 * ek;
      thighs = 0.35 * (1 - ek) - 0.9 * Math.sin(Math.PI * ek);
      knees = 0.15 + 1.6 * Math.sin(Math.PI * ek);
      lift = DIVE_LIE_Y * (1 - ek);
      shift = DIVE_HIP * (Math.sin(DIVE_PITCH) - Math.sin(pitch));
    }
    legL.rotation.set(thighs, 0, -0.08);
    legR.rotation.set(thighs, 0, 0.08);
    armL.rotation.set(arms, 0, -0.18);
    armR.rotation.set(arms, 0, 0.18);
    bend(knees, knees, -0.1, -0.1);
    chest.rotation.set(0, 0, 0);
    group.rotation.set(pitch, 0, 0);
    group.position.set(0, lift, shift);
    group.scale.setScalar(1);
  }

  return {
    wave, board, run, hopIn, exit, bail, idle, flee, surrender, dribble, shoot, chase,
    watch, skate, ride, iceSkate, iceTrick, footAt, plantFoot, walk, stand, tumble, dance, dangle, perch, dive, bend,
  };
}

/**
 * @param body  torso and arm colour
 * @param legs  trouser colour
 * @param hair  the slab on top of the head
 * @param hat   if given, a hard hat in this colour on top of the hair — brim and crown
 * @param hairdo  `'long'` (hair down the back to the shoulders) or `'ponytail'`, on top of the slab;
 *                null for the short crop everyone else has. The rink's girls (game/rink.js).
 * @param skirt   a short skirt over the hips in the body's colour — a skating dress, with the torso.
 * @param earmuffs  if given, earmuffs in this colour: a band over the crown and a pad on each ear.
 * @param look    who this is (geometry/people.js), overriding every colour above. Without one the figure
 *                gets the standard build in those colours, which is what anything holding a ball or
 *                standing on a deck wants (see `STANDARD` there).
 * @param style   further options for `standardLook`: skin, shoes, shorts, `hatKind`.
 * @param batched  a figure somebody else draws: no mesh, only `bones` for a skeleton of theirs
 *                 (game/neighbors.js). New people only.
 * @param tone    which skin and hair a figure without a look gets; pass an index for a mixed crowd.
 * @param pickable  the `userData.pickable` kind, or null for a figure that is scenery. The picker
 *                  works off an explicit target list (`fares.pickables()`), so a road worker is
 *                  unreachable either way — but a figure tagged as a passenger it can never be is
 *                  a trap laid for whoever next raycasts the scene rather than a list.
 */
export function createPerson({
  body = PALETTE.passenger, legs = LEGS, hair = HAIR, hat = null, pickable = 'passenger',
  hairdo = null, skirt = false, earmuffs = null, look = null, style = null, tone = 0, batched = false,
} = {}) {
  if (!PEOPLE_CLASSIC) {
    return createBlockPerson(look ?? standardLook({ body, legs, hair, hat, hairdo, skirt, earmuffs, tone, ...style }), pickable, batched);
  }
  const group = new THREE.Group();

  // Torso + head + hair: merged, since none of them articulate.
  const bodyParts = [];
  const box = (w, h, d, x, y, z, col) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(x, y, z);
    bodyParts.push(bakeColor(geo, new THREE.Color(col)));
  };
  box(1.0, 1.3, 0.6, 0, 1.8, 0, body);          // torso
  box(0.62, 0.62, 0.62, 0, 2.75, 0, SKIN);      // head
  box(0.68, HAIR_H, 0.68, 0, HAIR_Y, 0, hair);  // hair
  if (hat) {
    // Brim first, then crown. Both wider than the head so the hat reads as *worn* rather than as
    // a second head — at play zoom the silhouette is the only thing carrying it.
    box(0.86, 0.09, 0.86, 0, 3.29, 0, hat);
    box(0.56, 0.3, 0.56, 0, 3.48, 0, hat);
  }
  // The rink's girls. Every part is proud of whatever it lies against or buried in it, never level
  // with it: two faces on one plane is a tie. The head is 0.62 a side about (0, 2.75, 0), the hair
  // slab 0.68 x 0.2 at HAIR_Y, the torso 1.0 x 1.3 x 0.6 about y 1.8, and the face is +z.
  if (hairdo === 'long') {
    // Down the back of the head to the shoulders: a panel a shade narrower than the slab, so its
    // sides are not the slab's sides, standing 0.07 off the back of the head.
    box(0.64, 0.86, 0.16, 0, 2.8, -0.31, hair);
  } else if (hairdo === 'ponytail') {
    // Gathered high at the back and hanging: a knot, then the tail.
    box(0.26, 0.22, 0.2, 0, 3.08, -0.4, hair);
    box(0.2, 0.5, 0.16, 0, 2.78, -0.46, hair);
  }
  if (skirt) {
    // Wider and deeper than the torso, its top buried in it, so it flares over the hips. It rides
    // on `chest` with the torso, which pivots at the hip, so it folds forward with a skater's lean.
    box(1.14, 0.36, 0.74, 0, 1.12, 0, body);
  }
  if (earmuffs) {
    // A band over the crown 0.01 clear of the slab's top, down each side 0.01 clear of the slab's
    // sides, to a pad over each ear whose inner face is buried in the head.
    const top = HAIR_Y + HAIR_H / 2;
    box(0.78, 0.07, 0.12, 0, top + 0.045, 0.02, earmuffs);
    for (const side of [-1, 1]) {
      box(0.06, 0.36, 0.12, side * 0.38, top - 0.14, 0.02, earmuffs);
      box(0.17, 0.3, 0.3, side * 0.385, 2.8, 0.02, earmuffs);
    }
  }

  const merged = mergeGeometries(bodyParts, false);
  bodyParts.forEach((p) => p.dispose());
  const torso = new THREE.Mesh(merged, propMaterial());
  torso.castShadow = true;
  if (pickable) torso.userData.pickable = pickable;
  // Everything above the hips hangs off `chest`, pivoted at hip height, so a pose can fold the body
  // at the waist instead of tipping the whole figure about its feet. Identity for every pose but
  // `ride` — the skater was the one figure that read as stiff for want of it, a crouch with the
  // back held bolt upright — and `rest()` puts it back, so nothing else ever sees it move.
  const rig = new THREE.Group();
  rig.scale.setScalar(PERSON_SCALE);
  group.add(rig);
  const chest = new THREE.Group();
  chest.position.y = HIP_Y;
  rig.add(chest);
  torso.position.y = -HIP_Y;
  chest.add(torso);
  // Names for the native port, which poses these nodes by name out of the kit (docs/native.md).
  group.name = 'person';
  rig.name = 'rig';
  chest.name = 'chest';
  torso.name = 'torso';

  // Each limb hangs *below* its own origin, so the mesh pivots at the top (hip or shoulder) when
  // rotated. Same trick the old right arm used for its hail-a-cab swing; the other three now share
  // it so a running cycle can move them. The lower half of each is parented to the upper at the
  // joint, the same way, so it pivots at the knee or elbow and rides along with the swing.
  //
  // Bend signs, since every pose below writes them: a knee bends with **positive** `rotation.x`
  // (foot back), an elbow with **negative** (hand forward), both in the limb's own frame.
  const limb = (w, h, d, hexCol, x, y, parent, lap = 0) => {
    const geo = new THREE.BoxGeometry(w, h + lap, d);
    geo.translate(0, (lap - h) / 2, 0);
    const mesh = new THREE.Mesh(bakeColor(geo, new THREE.Color(hexCol)), propMaterial());
    mesh.castShadow = true;
    if (pickable) mesh.userData.pickable = pickable;
    mesh.position.set(x, y, 0);
    parent.add(mesh);
    return mesh;
  };

  const legL = limb(0.34, THIGH_LEN, 0.34, legs, -0.26, HIP_Y, rig);
  const legR = limb(0.34, THIGH_LEN, 0.34, legs, 0.26, HIP_Y, rig);
  const armL = limb(0.26, UPPER_ARM_LEN, 0.26, body, -0.72, SHOULDER_Y - HIP_Y, chest);
  const armR = limb(0.26, UPPER_ARM_LEN, 0.26, body, 0.72, SHOULDER_Y - HIP_Y, chest);
  const shinL = limb(0.31, SHIN_LEN, 0.31, legs, 0, -THIGH_LEN, legL, JOINT_LAP);
  const shinR = limb(0.31, SHIN_LEN, 0.31, legs, 0, -THIGH_LEN, legR, JOINT_LAP);
  const foreL = limb(0.235, FOREARM_LEN, 0.235, body, 0, -UPPER_ARM_LEN, armL, JOINT_LAP);
  const foreR = limb(0.235, FOREARM_LEN, 0.235, body, 0, -UPPER_ARM_LEN, armR, JOINT_LAP);
  for (const [name, mesh] of Object.entries({ legL, legR, armL, armR, shinL, shinR, foreL, foreR })) mesh.name = name;

  // --- The robber's kit, built hidden --------------------------------------
  //
  // Built for every figure rather than only the ones that will wear it, and that is the cheaper
  // answer rather than the lazy one: three boxes is 36 triangles against a figure that is already
  // several hundred, and building them on demand would mean allocating geometry on the frame a
  // robbery fires. `visible = false` costs nothing — three skips a hidden mesh before it reaches
  // the render list.
  //
  // The mask and the cap hang off `chest` (see above) rather than off the torso mesh, since neither the head
  // nor the hair articulates and `group` is what the animations yaw and lean. The sack hangs off
  // the left forearm, whose origin is its own elbow — so `-FOREARM_LEN` is the hand.
  const kit = (w, h, d, x, y, z, col, parent) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(x, y, z);
    const mesh = new THREE.Mesh(bakeColor(geo, new THREE.Color(col)), propMaterial());
    mesh.castShadow = true;
    // Deliberately *not* tagged `pickable`. The mask is the widest thing on the head and a raycast
    // that found it instead of the torso would report a hit on a mesh no fare owns.
    mesh.visible = false;
    parent.add(mesh);
    return mesh;
  };
  const mask = kit(MASK_W, MASK_H, MASK_W, 0, MASK_Y - HIP_Y, 0, MASK, chest);
  const cap = kit(0.72, 0.26, 0.72, 0, HAIR_Y + 0.05 - HIP_Y, 0, CAP, chest);
  // Over the torso, which is 1.0 x 1.3 x 0.6 at y 1.8. Proud on all three axes so no face of it is
  // ever coplanar with the one underneath — two surfaces on one plane is the tie this project has
  // been bitten by before, and a jacket that z-fought with the shirt it covers would flicker on
  // exactly the figure the player is being asked to look at.
  const jacket = kit(1.07, 1.37, 0.67, 0, 1.8 - HIP_Y, 0, JACKET, chest);
  // A swag sack: a fat cube at the end of the arm with a pinched neck above it, so the silhouette
  // is a bag being carried rather than a brick being held. Pale, because it is the one part of the
  // kit that is *not* dark — against a black mask, a black cap and a black jacket, a dark bag is
  // invisible and the figure has nothing saying what it just did.
  const sackBag = kit(0.52, 0.50, 0.46, 0, -FOREARM_LEN - 0.22, 0.08, SACK, foreL);
  const sackNeck = kit(0.20, 0.18, 0.20, 0, -FOREARM_LEN + 0.04, 0.08, SACK, foreL);
  const robberKit = [mask, cap, jacket, sackBag, sackNeck];
  for (const mesh of robberKit) mesh.userData.kit = 'robber';
  for (const [name, mesh] of Object.entries({ mask, cap, jacket, sackBag, sackNeck })) mesh.name = `robber-${name}`;

  // --- Santa's kit, built hidden the same way -------------------------------
  //
  // The Snow Day's one special rider (game/fares.js, `wantsSanta`). The same argument as the
  // robber's: a dozen boxes per figure is cheap, and building them on the frame Santa turns up is
  // not. The coat is the jacket's box in red, the belt stands proud of the coat by 0.015 all round
  // and the beard proud of the face, so nothing here shares a plane with what it covers. The sack
  // is the robber's swag sack grown and browned — the same hand, the same reason: a silhouette that
  // says what this person is for.
  const coat = kit(1.07, 1.37, 0.67, 0, 1.8 - HIP_Y, 0, PALETTE.santaRed, chest);
  const belt = kit(1.1, 0.16, 0.7, 0, 1.36 - HIP_Y, 0, PALETTE.santaBelt, chest);
  const coatTrim = kit(0.16, 1.39, 0.69, 0, 1.8 - HIP_Y, 0.001, PALETTE.santaFur, chest);
  // Face front is +z (an elbow's negative bend brings the hand forward). Under the eyes, past the chin.
  const beard = kit(0.58, 0.42, 0.12, 0, 2.55 - HIP_Y, 0.34, PALETTE.santaFur, chest);
  // The brim tops out 0.02 over the hair slab rather than level with it: level is a coplanar ring.
  const hatBrim = kit(0.74, 0.12, 0.74, 0, HAIR_Y + 0.06 - HIP_Y, 0, PALETTE.santaFur, chest);
  const hatCrown = kit(0.56, 0.34, 0.56, 0, HAIR_Y + 0.27 - HIP_Y, -0.04, PALETTE.santaRed, chest);
  const hatTip = kit(0.3, 0.22, 0.3, 0, HAIR_Y + 0.5 - HIP_Y, -0.12, PALETTE.santaRed, chest);
  const bobble = kit(0.18, 0.18, 0.18, 0, HAIR_Y + 0.66 - HIP_Y, -0.2, PALETTE.santaFur, chest);
  const toySack = kit(0.7, 0.68, 0.62, 0, -FOREARM_LEN - 0.3, 0.1, PALETTE.santaSack, foreL);
  const toyNeck = kit(0.24, 0.2, 0.24, 0, -FOREARM_LEN + 0.06, 0.1, PALETTE.santaSack, foreL);
  const santaKit = [coat, belt, coatTrim, beard, hatBrim, hatCrown, hatTip, bobble, toySack, toyNeck];
  for (const mesh of santaKit) mesh.userData.kit = 'santa';
  for (const [name, mesh] of Object.entries({ coat, belt, coatTrim, beard, hatBrim, hatCrown, hatTip, bobble, toySack, toyNeck })) mesh.name = `santa-${name}`;
  // Sleeves red and boots black, as a multiply on each limb's own baked colour (see `setRobber`):
  // the ratio of the colour wanted to the colour it was built in, so the arm comes out exactly
  // santaRed whatever `body` this figure wears.
  const tintTo = (from, to) => {
    const a = new THREE.Color(from);
    const b = new THREE.Color(to);
    return new THREE.Color(b.r / Math.max(a.r, 1e-3), b.g / Math.max(a.g, 1e-3), b.b / Math.max(a.b, 1e-3));
  };
  const sleeveRed = tintTo(body, PALETTE.santaRed);
  const trouserRed = tintTo(legs, PALETTE.santaRed);
  const bootBlack = tintTo(legs, PALETTE.santaBelt);

  // --- Luggage, built hidden the same way ------------------------------------
  //
  // A share of riders carry a bag (geometry/luggage.js, picked in game/fares.js). One merged mesh
  // per kind, so a rider with a bag is one extra draw call. The bags hang off a `bagPivot`
  // at the left hand rather than off the forearm itself, and `hang()` keeps that pivot plumb: the
  // run cycle carries the elbow at −0.9 and swings the arm ±0.7, and a suitcase rigid on the
  // forearm stood out level in front of the runner like a tray. Hung, it swings under the fist.
  const bagPivot = new THREE.Group();
  bagPivot.position.y = -FOREARM_LEN;
  bagPivot.name = 'bagPivot';
  foreL.add(bagPivot);
  const luggage = {};
  for (const kind of LUGGAGE_KINDS) {
    const mesh = new THREE.Mesh(luggageGeometry(kind), propMaterial({ smooth: true }));
    mesh.castShadow = true;
    mesh.visible = false;
    mesh.userData.kit = 'luggage';
    mesh.name = `luggage-${kind}`;
    (HAND_HELD.has(kind) ? bagPivot : chest).add(mesh);   // every kind today is hand-held
    luggage[kind] = mesh;
  }
  const luggageKit = Object.values(luggage);
  let carrying = null;

  /** Cancel the arm's swing (and most of the body's lean) on the bag, so it hangs straight down. */
  function hang() {
    if (!carrying || !HAND_HELD.has(carrying)) return;
    bagPivot.rotation.x = -(group.rotation.x + chest.rotation.x + armL.rotation.x + foreL.rotation.x);
  }

  /**
   * A bag in the rider's left hand (`'suitcase'`, `'duffel'`) in `color`, or none (`null`). Owned
   * like the robber's and Santa's kits: set at spawn in game/fares.js, never cleared by `rest()`.
   * `stowLuggage` is what takes it away, once its owner is in a car.
   */
  function setLuggage(kind = null, color = '#FFFFFF') {
    carrying = kind && luggage[kind] ? kind : null;
    for (const k of LUGGAGE_KINDS) luggage[k].visible = k === carrying;
    if (carrying) {
      luggage[carrying].material.color.set(color);
      luggage[carrying].scale.setScalar(1);
    }
    bagPivot.rotation.set(0, 0, 0);
    hang();
  }

  /** Put the bag away: `k` 1 is in the hand, 0 is gone until the next `setLuggage`. */
  function stowLuggage(k) {
    if (!carrying) return;
    if (k > 0) luggage[carrying].scale.setScalar(k);
    else setLuggage(null);
  }

  const poses = createPoses({ group, rig, chest, legL, legR, shinL, shinR, armL, armR, foreL, foreR, setOpacity });
  // Every mesh on the figure carries its own material (torso + four limbs), so the exit fade can
  // dim all of them together. Collected up front rather than walked from `group.children` on every
  // frame — the set is fixed for the lifetime of the person.
  const meshes = [torso, legL, legR, armL, armR, shinL, shinR, foreL, foreR, ...robberKit, ...santaKit, ...luggageKit];
  // Every figure stamps the ghost mask where it draws (see stampGhostMask), so the taxi's yellow rim
  // never traces a person. A rim draws wherever something in the depth buffer sits in front of the
  // taxi, and a rider stepping up to the door, climbing out at the kerb or standing between the
  // camera and the cab is in front of it just as a tower is: unstamped, the rim drew their
  // silhouette across the car. Stencil state, not shader source, so it links nothing.
  for (const mesh of meshes) stampGhostMask(mesh.material);
  // The first figure built stands for all of them in the warm-up: a fading figure is another
  // pipeline under WebGPU (util/warmvariants.js), and every figure's is the same one.
  if (!warmedFade) {
    warmedFade = true;
    for (const mesh of meshes) alsoWarmAs(mesh.material, { transparent: true, depthWrite: false });
  }

  /**
   * Set the whole figure's opacity. `1` returns the meshes to opaque (no blend cost).
   *
   * `material.transparent` and `depthWrite` are shader-define switches — flipping them at
   * runtime does nothing until `needsUpdate` triggers a program recompile. The old version
   * changed `opacity` but the material stayed opaque, so the rider never faded and popped off
   * when `visible` finally flipped. Track the last-set flag to only invalidate on transitions.
   */
  function setOpacity(a) {
    for (const mesh of meshes) {
      const opaque = a >= 1;
      const wasTransparent = mesh.material.transparent;
      if (opaque === wasTransparent) {
        mesh.material.transparent = !opaque;
        mesh.material.depthWrite = opaque;
        mesh.material.needsUpdate = true;
      }
      mesh.material.opacity = a;
    }
  }

  /**
   * Light the whole figure, 0..1 — the colour half of the select pop.
   *
   * A shared white emissive rather than a tint per mesh: five materials writing five different
   * colours is five things to keep in step, and the flash is over in a third of a second. `0` puts
   * the emissive back to black, which is what every figure that is not being tapped sits at.
   */
  function highlight(amount) {
    const lift = HIGHLIGHT_EMISSIVE * amount;
    for (const mesh of meshes) mesh.material.emissive.setScalar(lift);
  }

  /** Zero every articulated joint and undo any pose the boarding pass left behind. */
  function rest() {
    legL.rotation.set(0, 0, 0);
    legR.rotation.set(0, 0, 0);
    armL.rotation.set(0, 0, 0);
    armR.rotation.set(0, 0, 0);
    poses.bend(0, 0, 0, 0);
    chest.rotation.set(0, 0, 0);
    group.position.set(0, 0, 0);
    group.rotation.set(0, 0, 0);
    group.scale.setScalar(1);
    group.visible = true;
    setOpacity(1);
    // Slot reuse: a rider tapped in the last third of a second of their life would otherwise hand
    // the next figure on this rig a flash nobody asked for.
    highlight(0);
  }

  /**
   * Wear the mask, the cap and the sack — or take them off again.
   *
   * Deliberately **not** reset by `rest()`, unlike every other piece of pooled state on this rig.
   * `rest()` runs mid-fare (a robber is rested on the frame they appear, and again when they get
   * out at the far end) and a kit that came off there would take the mask off the figure halfway
   * through its own event. What owns it is the spawn: `game/fares.js` sets it true in
   * `spawnRobber` and false for every ordinary rider in `spawnFare`, which is the one place a slot
   * changes hands.
   */
  function setRobber(on) {
    for (const mesh of robberKit) mesh.visible = on;
    // The sleeves. A tint rather than a fifth box: an arm is one mesh in one flat colour, so
    // multiplying it is exact and costs nothing, and it keeps the jacket's own colour reading as
    // the *same* garment whatever `body` this figure was built with.
    const sleeve = on ? SLEEVE_TINT : 1;
    for (const arm of [armL, armR, foreL, foreR]) arm.material.color.setScalar(sleeve);
  }

  /**
   * Santa on or off: the coat, beard, hat and toy sack, and the limbs tinted to match. Owned the
   * way the robber's kit is — set at spawn in game/fares.js and cleared there for every ordinary
   * rider, never by `rest()`.
   */
  function setSanta(on) {
    for (const mesh of santaKit) mesh.visible = on;
    for (const arm of [armL, armR, foreL, foreR]) {
      if (on) arm.material.color.copy(sleeveRed);
      else arm.material.color.setScalar(1);
    }
    for (const leg of [legL, legR]) {
      if (on) leg.material.color.copy(trouserRed);
      else leg.material.color.setScalar(1);
    }
    for (const shin of [shinL, shinR]) {
      if (on) shin.material.color.copy(bootBlack);
      else shin.material.color.setScalar(1);
    }
  }

  // Names for the native port's kit (docs/native.md): every joint a pose turns is addressable there.
  group.name = 'person';
  rig.name = 'person-rig';
  chest.name = 'chest';
  torso.name = 'torso';
  bagPivot.name = 'bagPivot';
  for (const [name, mesh] of Object.entries({
    legL, legR, armL, armR, shinL, shinR, foreL, foreR,
    mask, cap, jacket, sackBag, sackNeck,
    coat, belt, coatTrim, beard, hatBrim, hatCrown, hatTip, bobble, toySack, toyNeck,
  })) mesh.name = name;
  for (const kind of LUGGAGE_KINDS) luggage[kind].name = `luggage-${kind}`;

  rest();
  poses.wave(0);
  // One shadow draw for the nine pieces in the movers' map (game/shadowproxy.js).
  addShadowProxy([torso, legL, legR, armL, armR, shinL, shinR, foreL, foreR], group, 'person-shadow');
  // Every pose a rider can strike with a bag in hand re-plumbs it afterwards (see `hang`). Wrapped
  // here rather than written into each pose, so a new pose cannot forget to.
  const hung = {};
  for (const name of CARRYING_POSES) {
    hung[name] = (...args) => { const r = poses[name](...args); hang(); return r; };
  }
  // `meshes` is exported for anything that has to reach every material on the figure — the road
  // crew's fade does. `group.children` is not that list any more: the shins and forearms hang off
  // the limb above them.
  return {
    ...poses, ...hung, group, meshes, joints: { chest, legL, legR, shinL, shinR, armL, armR, foreL, foreR }, highlight, setRobber, setSanta, setLuggage, stowLuggage, setOpacity,
    rest: () => { rest(); hang(); },
  };
}

/** The poses anybody can be in with a bag in their hand. */
const CARRYING_POSES = [
  'wave', 'board', 'run', 'hopIn', 'exit', 'bail', 'idle', 'flee', 'surrender', 'dive', 'dangle', 'perch', 'dance',
];

/** Poses with nothing under the feet. */
const AIRBORNE = new Set(['board', 'bail', 'hopIn', 'dive', 'dangle', 'perch', 'tumble']);

/**
 * The block person: the same moves behind the same API, on the skeleton in geometry/blockperson.js,
 * and a few only this figure can do.
 *
 * - `setLook(look)` turns the figure into somebody else (the fare slots are pooled, so a rider is a
 *   different person every time one is reused).
 * - `wave(t, temper)` hails, and as `temper` goes 0 to 1 it becomes a tantrum.
 * - `loiter(kind, t)` stands about: `'idle'`, `'phone'`, `'chat'`, `'tapping'`.
 * - `stroll(cycles, t)` walks; `strollRate(speed)` is how many cycles a second keep the feet planted.
 * - `sit(t, seatY, kind)` sits on something `seatY` high in world units.
 */
function createBlockPerson(look, pickable, batched) {
  const group = new THREE.Group();
  group.name = 'person';
  // Turned first, then tipped: a pose's lean is along the way it is facing, whichever way that is.
  group.rotation.order = BODY_EULER_ORDER;
  const rig = new THREE.Group();
  rig.name = 'person-rig';
  rig.scale.setScalar(PERSON_SCALE);
  group.add(rig);

  const body = createBlockBody(look, rig, { batched });
  if (body.mesh) group.add(body.mesh);
  if (body.mesh && pickable) body.mesh.userData.pickable = pickable;

  // The bags stay meshes of their own: one rider in three has one, and they are recoloured per rider.
  const luggage = {};
  for (const kind of batched ? [] : LUGGAGE_KINDS) {
    const mesh = new THREE.Mesh(luggageGeometry(kind), propMaterial({ smooth: true }));
    mesh.castShadow = true;
    mesh.visible = false;
    mesh.userData.kit = 'luggage';
    mesh.name = `luggage-${kind}`;
    body.joints.bagPivot.add(mesh);
    luggage[kind] = mesh;
  }
  const meshes = body.mesh ? [body.mesh, ...Object.values(luggage)] : [];
  for (const mesh of meshes) stampGhostMask(mesh.material);   // see createPerson
  if (!warmedFade && !batched) {
    warmedFade = true;
    for (const mesh of meshes) alsoWarmAs(mesh.material, { transparent: true, depthWrite: false });
  }

  function setOpacity(a) {
    for (const { material } of meshes) {
      const opaque = a >= 1;
      if (opaque === material.transparent) {
        material.transparent = !opaque;
        material.depthWrite = opaque;
        material.needsUpdate = true;
      }
      material.opacity = a;
    }
  }

  function highlight(amount) {
    for (const { material } of meshes) material.emissive.setScalar(HIGHLIGHT_EMISSIVE * amount);
  }

  const { legL, legR, shinL, shinR, armL, armR, foreL, foreR, chest } = body.joints;
  const poses = createPoses({
    group, rig, chest, legL, legR, shinL, shinR, armL, armR, foreL, foreR, setOpacity, tip: 0, hopTip: -0.9,
    // The bob is in the pose, so there is none to hand back.
    runCycle: (cadence) => { group.rotation.x = 0; body.solve(moves.run(cadence / (Math.PI * 2), body.move)); return 0; },
  });

  const settle = (feet = 'flat') => {
    body.finish({ feet, pitch: group.rotation.x });
    body.plumb(group.quaternion);
  };
  const api = {};
  for (const [name, fn] of Object.entries(poses)) {
    if (name === 'bend' || name === 'footAt' || name === 'plantFoot') continue;
    api[name] = (...args) => {
      body.begin();
      const r = fn(...args);
      settle(AIRBORNE.has(name) ? 'loose' : 'flat');
      return r;
    };
  }

  /** A solved pose, standing on the spot. `yaw` is left to whoever placed the figure. */
  const strike = (p) => {
    group.position.set(0, 0, 0);
    group.rotation.x = 0;
    group.rotation.z = 0;
    group.scale.setScalar(1);
    body.solve(p);
    settle();
  };

  Object.assign(api, {
    group, meshes, joints: body.joints, bones: body.bones, highlight, setOpacity,
    footAt: poses.footAt,
    plantFoot: (target) => { poses.plantFoot(target); body.levelFoot(); },
    rest() {
      group.position.set(0, 0, 0);
      group.rotation.set(0, 0, 0);
      group.scale.setScalar(1);
      group.visible = true;
      setOpacity(1);
      highlight(0);
      body.solve(moves.idle(0));
      settle();
    },
    wave(t, temper = 0) {
      group.rotation.y = Math.sin(t * 0.9) * 0.25;
      const k = moves.clamp(temper);
      const hail = moves.hail(t, body.move);
      strike(k > 0 ? moves.mix(hail, moves.rage(t), k) : hail);
    },
    loiter(kind, t) { strike(moves[kind](t)); },
    /** Any pose of geometry/blockmoves.js's kind (the HUD's portrait, game/ridechip.js). */
    ride(p) { strike(p); },
    stroll(cycles, t) { strike(moves.walk(cycles, t, body.move)); },
    strollRate: (speed) => moves.walkRate(speed / PERSON_SCALE, body.dims.leg),
    sit(t, seatY, kind = 0) {
      // The bench is under the thighs, not under the hip joints.
      const seat = seatY / PERSON_SCALE + body.dims.legHalf;
      strike(moves.sit(t, 1 - (seat - ANKLE) / body.dims.leg, kind));
    },
    setLook: (next) => { usual = next; body.setLook(next); },
    setRobber: (on) => body.setLook(on ? ROBBER : usual),
    setSanta: (on) => body.setLook(on ? SANTA : usual),
    /** Who this is right now, a robber's mask or Santa included. */
    lookNow: () => body.look,
    setLuggage(kind = null, color = '#FFFFFF') {
      for (const k of Object.keys(luggage)) luggage[k].visible = k === kind;
      if (!luggage[kind]) return;
      luggage[kind].material.color.set(color);
      luggage[kind].scale.setScalar(1);
    },
    stowLuggage(k) {
      for (const bag of Object.values(luggage)) {
        if (k > 0) bag.scale.setScalar(k);
        else bag.visible = false;
      }
    },
  });
  let usual = look;
  // Not in the list above: `Object.assign` would have read it once and kept the answer.
  Object.defineProperty(api, 'look', { enumerable: true, get: () => body.look });

  api.rest();
  api.wave(0);
  return api;
}
