import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial, unlitMaterial } from '../util/geo.js';
import { fillMat, patchProc } from '../city/procmat.js';
import { PALETTE, jitterColor } from '../palette.js';
import { cityNetwork } from '../city/roadnet.js';
import { bridgeSpan, drawbridgeLine, waterEdges, DECK_OVERHANG, WATER_Y, RAIL_W } from '../city/river.js';
import { shoreAt } from '../city/sandbar.js';
import { DIR, SIDEWALK_EXTRA } from '../city/grid.js';
import { KERB_H } from '../city/ground.js';
import { createBridge, abutmentParts, ABUT_WALL_CLEAR } from '../geometry/bridge.js';
import { setClosedLanes } from '../sim/traffic.js';
import { setBlockedLanes, setStuntLanes } from './route.js';
import { sinkShadowCaster } from './scene.js';
import { markEmissive, setEmissiveScale } from './bloom.js';
import { createArmBreak, STUB_LEN, CHUNK_LEN } from './armbreak.js';

// The one span that lifts.
//
// **It is the only thing in this game that changes the road network while the player is driving
// it.** A park district closes a road before the run starts and a roadworks zone only ever makes
// one cheaper; this takes a route that was valid ten seconds ago and stops it existing, with a
// clock running in the back seat. That is the whole point of it, and it is also why every part of
// this module is more careful than a piece of scenery would need to be.
//
// Which span lifts is `planRiver`'s draw, and it is always an interior one — the ring road is what
// everything else in this game escapes onto, and a lift that closed it would take the way round
// away at the same moment it takes the way through.
//
// **The leaf is deliberately not in the city's entrance wave**, and it is worth saying why rather
// than leaving it to look like an oversight. `createCityEntry` grows its meshes in a vertex shader
// that scales every vertex about an anchor stamped into the geometry in *world* coordinates, and a
// world coordinate in a rotating object's local space is not a coordinate — the same reason the
// burger on its pole had to become an `objects` entry. This span is road rather than building, so
// it belongs with the ground either way: the city rises out of a river that is already there,
// bridges and all.

// --- The lift ---------------------------------------------------------------
//
// **70 degrees, and the ceiling is what the leaf hides rather than what a bascule does.** A real one
// opens to about 80; at this camera anything of height `h` hides `1.54h` of ground behind it, and a
// leaf spanning the channel is ~10.7 units long, so its raised tip stands 10.0 units up at 70
// degrees and casts a 15-unit blind spot over the far bank. Past that it starts hiding the road
// beyond, and a marker the player cannot find is exactly what `cornerSeen` exists to prevent —
// except that this one comes and goes, so no static filter can catch it. It is a landmark event
// lasting a dozen seconds, and this is as tall as it gets to stay one.
const LIFT_ANGLE = THREE.MathUtils.degToRad(70);

// **Twice as slow as this shipped at, and the first numbers were the mistake.** 3.4s to raise a
// hundred-odd tonnes of deck is not a bascule, it is a boom gate: the leaf snapped up faster than
// the eye tracks it, which made the one genuinely mechanical thing in the city read as a UI state
// change. Machinery is heavy and the whole point of this is that the player watches it.
//
// The cycle is now ~24 seconds end to end against ~12. That is deliberately a long time to close a
// route for — it is the event, and a route that reopens before you have finished going round is not
// one you had to plan against.
const LIFT_SECONDS = 6.8;
const LOWER_SECONDS = 6.0;    // gravity is on its side going down, and the beat wants to end sooner

// The barriers across each approach, and the beat they take. Down before anything moves, up only
// once the leaf is home — and back up on the same curve, which is the half this originally missed.
const BARRIER_SECONDS = 2.2;
const BARRIER_DROP = THREE.MathUtils.degToRad(88);
const BARRIER_R = 0.16;
// How far back from the bank the arms come down: over the bank line, which is the leaf's hinge, so a leaf
// can stand at 70 degrees behind a lowered arm without going through it. It was 1.6, which stood each
// arm, and the post it hung on, in the near lane of the street along the river.
const BARRIER_SETBACK = 0.1;
const ARM_Y = 1.08;
const ARM_REACH = 0.92;       // how far across the far half of the carriageway the tip gets
// The hinge drum on the pillar's face that each arm turns in.
const HINGE_R = 0.32;

// The pillars: a counterweight house on each corner where the bridge's footway meets the walk along the
// river (Tyler, 2026-12-26, with the corner circled: "move pillar to red"). They used to straddle the
// bank further out, 1.5 units into the river street and the rest across the walk, where the taxi ran
// into them. On the corner they are solid, with the walls beside them ramped so a taxi on either
// pavement is steered round (`drawbridgeWalls`).
const HOUSE_W = 1.4;          // across the road, x
const HOUSE_D = 1.1;          // along it, z
const HOUSE_H = 1.5;
const HOUSE_CAP = 0.1;        // how far the cap overhangs each face
const HOUSE_CAP_H = 0.2;
const HOUSE_X = 0.35;         // in from the deck's kerb
const HOUSE_Z = 0.15;         // in from the bank
// **The footway lifts from the water's edge, and the pillars are as big as that allows.** Only the corner
// over the embankment is fixed (`LEDGE`, to the abutment's face): everything over the water goes up with the
// leaf. A point that far from the hinge turns on a circle, so the pillar's top far corner has to be inside
// it: (HOUSE_Z + HOUSE_D + HOUSE_CAP, HOUSE_H + HOUSE_CAP_H) is 2.17 out against 2.25. The pillars were
// 2.84 tall at first and the fixed corner ran 3.8, 1.65 of it hanging over the water as a stub (Tyler,
// 2026-12-26: "this part of the concrete looks really janky. Can we include this piece of the sidewalk in
// the drawbridge fold-up").
const LEDGE = DECK_OVERHANG + ABUT_WALL_CLEAR;
// The ramped walls (`drawbridgeWalls`): how far each reaches along the railing, in how many pieces, and
// the radius of the capsules they are strung from.
const RAMP_LEN = 7;
const RAMP_STEPS = 6;
const RAMP_R = 0.3;
const RAMP_FILL = 0.65 + (SIDEWALK_EXTRA - 0.75) / 2;   // reaches the railing, however wide the walk
// The arms' stripes: how wide each one is along the arm, and the slope of its edge. 0.7 is about
// five pixels at play zoom, the narrowest a stripe stays a stripe rather than a grey blur.
const STRIPE_W = 0.7;
const STRIPE_SLANT = 1;

// The warning lamps: two on each arm, one near either end, flashing alternately the way a level
// crossing's do. They run for the whole time the span is anything but open — from the first frame
// of `clearing`, so they are the warning for however long the deck takes to empty, then through
// the `BARRIER_SECONDS` of the arms coming down and the whole lift — and carry on for `LAMP_TAIL` after the arms are back up, so the last thing
// the player sees of the cycle is the warning going out rather than the gate arriving.
//
// One flash a second per lamp, which is a real crossing's rate (45-65 a minute) at the top end:
// slower than that and at play zoom a lamp spends long enough dark to read as switched off.
const LAMP_PERIOD = 1.0;
const LAMP_TAIL = 1.0;
// Where along the arm the two sit, as fractions of its length: one over the near kerb, one by the tip.
const LAMP_AT = [0.16, 0.9];
// Sized against the camera rather than the bar: at play zoom one unit is ~7.7px, so this is a
// three-pixel lamp before the bloom spreads it, which is about what a brake pod is.
const LAMP_R = 0.24;
const LAMP_H = 0.2;

/**
 * A backstop, not a hold. Whatever asked for the lift is what puts it down again — `release()` —
 * and this only exists so that a caller which forgets can never shut a route for the rest of the
 * run.
 *
 * **It has to be longer than the thing it is backing up, or it becomes the thing.** A tug asks 30
 * units out and lets go `TUG_LEN + 4` past the span, which at 3.4 u/s is 11.3 seconds of request —
 * about 6.8 of it after the leaf is fully up, and more when the deck took a while to clear. At 4.5
 * this fired first and started lowering the leaf onto a boat that was still four seconds short of
 * it, which looked exactly like the bridge closing early because that is what it was.
 */
const HOLD_SECONDS = 20;

// --- The jump ------------------------------------------------------------------
//
// Tyler, 2026-10-24: "what if our drawbridge split in the middle and opened up from both sides,
// kind of creating a ramp, and then that turned into a stunt route ... super max air". So the span
// is a **double-leaf** bascule now, each half hinged at its own bank, and while the two halves are
// on their way up the near one is a ramp: the taxi waits at the gate, Loco sends it up the leaf, over
// the gap and the far junction, and down in the street beyond (`hopKind: 'bridge'`, sim/traffic.js).
// `?bridgejump=classic` keeps the single leaf and the old re-route.
//
// **The window is a slice of the lift, not the leaf fully up.** At 70 degrees each half is a wall.
// Below `STUNT_FROM` it is barely off the seat and the takeoff reads as a car leaving a flat road;
// past `STUNT_TO` the ramp is steeper than anything a car could drive up. On the smoothstepped lift
// those are 1.4s and 4.1s into it: about 2.7 seconds of jump per cycle, which is the whole skill.
const STUNT_FROM = THREE.MathUtils.degToRad(8);
const STUNT_TO = THREE.MathUtils.degToRad(45);
// How long a gate arm the taxi went through stays knocked up before it drops back — under
// `?armbreak=classic` only. By default the arm snaps (game/armbreak.js) and a new one arrives with
// the next cycle.
const ARM_KNOCK_SECONDS = 1.6;
// The steepest leaf a snapped arm's pieces lie on; past it they slide off into the water.
const DEBRIS_HOLD = THREE.MathUtils.degToRad(20);

/**
 * The cycle.
 *
 *   open -> clearing -> closing -> lifting -> up -> lowering -> raising -> open
 *
 * `clearing` is what makes this safe, and it has **no timeout**. The lamps are flashing and the
 * lanes already shut, so nothing new can get onto the deck; what is on it drives off, and only
 * then do the arms come down. If the deck will not clear — a car queued behind a red at the far
 * junction, or a player sitting on the crest with the brake held — the boat waits. A lift that
 * fired anyway would be the one event in this game that can throw a car into the river, and "it
 * hardly ever happens" is not a property worth having.
 *
 * **It clears *before* the arms drop, not after.** It used to run closing -> clearing: arms down
 * first, then wait for the deck. Both arms span the whole carriageway, so every car still on the
 * span drove out through the far arm, and one that had committed to the turn onto it drove in
 * under the near one — reported as "cars drive through the arms / are on the bridge when both arms
 * come down". Measured over 20 cities, 300s each with a lift every 30s: 141 of 200 cycles dropped
 * the arms on an occupied deck, and 204 cars crossed an arm line with the arm more than a quarter
 * down. Clearing with the arms up and the lamps already going is how a level crossing does it
 * anyway: the warning comes first, the boom only once the box is empty.
 */
const PHASES = ['open', 'clearing', 'closing', 'lifting', 'up', 'lowering', 'raising'];

/**
 * The phases in which nothing may cross.
 *
 * `raising` is not one of them, and that is the point of it existing. The deck is down and the road
 * is a road again; the gates are still on their way up, and traffic starts moving under them
 * exactly as it does at a level crossing. Reopening only once the arms were vertical would hold the
 * span shut for two seconds after there was anything to hold it shut for.
 */
const SHUT = new Set(['clearing', 'closing', 'lifting', 'up', 'lowering']);
// The phases the arms bar the road to a free-driven taxi — see `barred`.
const BARRED = new Set(['closing', 'lifting', 'up', 'lowering']);

/**
 * A gate arm in diagonal black and white, built rather than painted.
 *
 * Each stripe is its own box **sheared** along the arm by `x += k(y + z)`, so its edges run at 45
 * degrees across both the top face and the side face — the two this camera sees. A shear has a
 * determinant of 1, so it cannot reverse a triangle's winding (see the trap list in CLAUDE.md about
 * hand-built faces). The two end stripes are then clamped back to the arm's ends, so the tip is
 * square rather than a parallelogram. That clamp is only safe while a stripe is wider than the
 * shear's whole reach (`2·k·R` either way), or a clamped corner would cross its neighbour and turn
 * a face inside out — `STRIPE_W` is 0.7 against a reach of 0.32.
 */
function stripedBar(len, dark, light) {
  const n = Math.max(2, Math.round(len / STRIPE_W));
  const w = len / n;
  const parts = [];
  for (let i = 0; i < n; i++) {
    const box = new THREE.BoxGeometry(w, BARRIER_R * 2, BARRIER_R * 2);
    box.translate(w * (i + 0.5), 0, 0);
    const pos = box.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v) + STRIPE_SLANT * (pos.getY(v) + pos.getZ(v));
      pos.setX(v, Math.min(len, Math.max(0, x)));
    }
    parts.push(bakeColor(box, i % 2 === 0 ? dark : light));
  }
  const bar = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  bar.computeVertexNormals();
  return bar;
}

/**
 * The pillars' footprints (`{cx, cz, hx, hz}`): one either side of the deck on the hinge bank, and on
 * both banks when the span splits (`stunt`).
 */
export function drawbridgeHouses({ stunt = true } = {}) {
  const line = drawbridgeLine();
  if (line === null) return [];
  const span = bridgeSpan(line);
  if (!span) return [];
  const inX = span.half + HOUSE_X + HOUSE_W / 2;
  const inZ = HOUSE_Z + HOUSE_D / 2;
  const at = stunt ? [span.z0 + inZ, span.z1 - inZ] : [span.z0 + inZ];
  return at.flatMap((cz) => [-1, 1].map((sign) => ({
    cx: span.cx + sign * inX, cz, hx: HOUSE_W / 2, hz: HOUSE_D / 2,
  })));
}

/**
 * The pillars as free driving meets them (Tyler, 2026-12-26: "adjust collision geo to smoothly ramp to
 * the pillar corner"): capsules for `createCollider`, marked `wall`. Round each pillar runs one line of
 * them, off the walk's railing `RAMP_LEN` before it, easing out to the pillar's street corner, along its
 * street face, down its deck face, and easing back to the bridge's railing. So a taxi hugging either
 * railing is carried out past the pillar instead of meeting a corner of it. A fat one fills the pillar.
 */
export function drawbridgeWalls(opts) {
  const line = drawbridgeLine();
  const span = line === null ? null : bridgeSpan(line);
  if (!span) return [];
  const mid = (span.z0 + span.z1) / 2;
  const out = [];
  for (const h of drawbridgeHouses(opts)) {
    const sx = Math.sign(h.cx - span.cx);       // away from the deck
    const sz = Math.sign(mid - h.cz);           // away from the street
    const bank = sz > 0 ? span.z0 : span.z1;
    // The railings' inner faces, as the river's own walls have them (`createCollider`).
    const railX = span.outer - RAIL_W * 1.5;
    const railZ = DECK_OVERHANG - RAIL_W / 2;
    const faceX = span.half + HOUSE_X;
    const faceZ = HOUSE_Z;
    const ease = (u) => (u + u * u * (3 - 2 * u)) / 2;
    // The walk's railing where the ramp leaves it: with the sandbar the bank is already bending away there
    // (city/sandbar.js), and a ramp back to the straight line met it in a pocket turning 60 degrees.
    const shore = shoreAt(span.cx + sx * (faceX + HOUSE_W - RAMP_R + RAMP_LEN));
    const edges = waterEdges();
    const walkZ = railZ - (sz > 0 ? edges.z0 - shore.z0 : shore.z1 - edges.z1);
    const pts = [];
    // (across from the deck's middle, in from the bank), the capsules' centre line: `RAMP_R` behind the wall.
    for (let k = RAMP_STEPS; k >= 0; k--) {
      const u = k / RAMP_STEPS;
      pts.push([faceX + HOUSE_W - RAMP_R + RAMP_LEN * u, faceZ + (walkZ - faceZ) * ease(u) + RAMP_R]);
    }
    for (let k = 0; k <= RAMP_STEPS; k++) {
      const u = k / RAMP_STEPS;
      const z = k === 0 ? faceZ + RAMP_R : faceZ + HOUSE_D - RAMP_R + RAMP_LEN * u;
      pts.push([faceX + (railX - faceX) * ease(u) + RAMP_R, z]);
      if (k === 0) pts.push([faceX + RAMP_R, faceZ + HOUSE_D - RAMP_R]);
    }
    const world = pts.map(([x, z]) => [span.cx + sx * x, bank + sz * z]);
    for (let k = 0; k + 1 < world.length; k++) {
      const [a, b] = [world[k], world[k + 1]];
      out.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], r: RAMP_R, wall: true });
    }
    out.push({ ax: h.cx, az: h.cz, bx: h.cx, bz: h.cz, r: Math.min(HOUSE_W, HOUSE_D) / 2, wall: true });
    // The pavement cut off behind each ramp is solid too, in three fat ones just inside the wall: a taxi
    // that came down off a jump behind it would have no way out.
    const fill = (line) => {
      const at = [0, 0.3, 0.55, 0.8].map(line).map(([x, z]) => [span.cx + sx * x, bank + sz * z]);
      for (let k = 0; k < 3; k++) {
        out.push({ ax: at[k][0], az: at[k][1], bx: at[k + 1][0], bz: at[k + 1][1], r: RAMP_FILL, wall: true });
      }
    };
    const inside = RAMP_FILL + 0.15;
    fill((u) => [faceX + HOUSE_W - RAMP_R + RAMP_LEN * u, faceZ + (walkZ - faceZ) * ease(u) + inside]);
    fill((u) => [faceX + (railX - faceX) * ease(u) + inside, faceZ + HOUSE_D - RAMP_R + RAMP_LEN * u]);
  }
  return out;
}

export function createDrawbridge(scene, rng, { replan = null, onLand = null, wet = (mesh) => mesh, stunt = true, armBreak = true, onSnap = null } = {}) {
  const line = drawbridgeLine();
  if (line === null) return null;
  const span = bridgeSpan(line);
  if (!span) return null;

  const net = cityNetwork();
  // Both directions of the crossing. `laneByGrid` names a lane by the junction it runs *to*, so the
  // northbound one arrives at the far side of the row and the southbound one at the near side.
  const laneIds = [
    net.laneByGrid(DIR.PZ, line, span.row + 1)?.id,
    net.laneByGrid(DIR.NZ, line, span.row)?.id,
  ].filter(Boolean);
  if (laneIds.length !== 2) return null;

  const group = new THREE.Group();
  group.name = 'drawbridge';

  // --- The deck.
  //
  // Classic: one leaf hinged on the near bank, so it covers the whole channel and rises away from
  // the camera — this view looks down the -x-z diagonal, so a leaf hinged at the *far* bank would
  // come up between the player and the water it is opening, and hide the boat it opened for.
  //
  // Split (the default since the jump): two half-leaves meeting in the middle, each hinged at its
  // own bank. The camera-side one does now stand between the player and the channel, but at half
  // the length it stands half as tall (~7 against 10 at 70 degrees), so it hides less of the water
  // than the one long leaf hid of the far bank — and the boat goes through the gap between them.
  const length = span.z1 - span.z0;
  const split = stunt;
  const leaves = [];
  const pivots = [];
  const halves = split ? [[0, 0.5, 0, span.z0], [0.5, 1, length, span.z1]] : [[0, 1, 0, span.z0]];
  const ledgeU = LEDGE / length;
  for (const [from, to, pivotZ, hingeZ] of halves) {
    // Split, each leaf's tip is a free end and gets a cap like the span's ends (geometry/bridge.js).
    // Its footways start past the fixed ledge at each bank that has pillars (`LEDGE`).
    const foot = [from === 0 ? ledgeU : from, to === 1 && split ? 1 - ledgeU : to];
    const geo = createBridge(span, rng, { range: [from, to], foot, abutments: false, pivotZ, capCut: split });
    const leaf = new THREE.Mesh(geo, patchProc(propMaterial()));
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    // Same shell as a fixed span — flat rather than arched, and it self-shadowed just the same, in
    // a band down the carriageway. See `sinkShadowCaster` (game/scene.js).
    sinkShadowCaster(leaf);
    // Wet in the rain like the road it carries (`wetGround` in game/rain.js). Flat, so it needs no
    // deck profile: lowered, its carriageway is at road level; raised, it is a wall, and the
    // shader's own slope test dries it.
    wet(leaf);
    leaf.name = 'drawbridge-leaf';
    // The pivot carries the leaf; the leaf's own geometry is built with its hinge on the origin.
    const pivot = new THREE.Group();
    pivot.position.set(span.cx, 0, hingeZ);
    pivot.name = 'drawbridge-pivot';   // the native kit poses it by name (docs/native.md)
    pivot.add(leaf);
    group.add(pivot);
    leaves.push(leaf);
    pivots.push(pivot);
  }
  const leaf = leaves[0];
  // How far each leaf reaches from its hinge: the ramp the taxi drives up.
  const leafLen = length / leaves.length;

  // The abutments and the machinery house stay where they are, whatever the leaf is doing.
  const staticParts = [];
  const trimCol = jitterColor(PALETTE.bridgeTrim, rng, { l: 0.02 });
  const houseCol = jitterColor(PALETTE.riverWall, rng, { l: 0.02 });
  // The abutments straight from the bridge kit rather than through a hair-thin `range`, which would
  // hand back a fan of degenerate triangles rather than the two blocks that were wanted.
  for (const end of [0, 1]) {
    for (const part of abutmentParts(span, rng, end)) {
      part.translate(span.cx, 0, span.z0);
      staticParts.push(part);
    }
  }

  // The fixed ends of the footways, for the pillars to stand on (`LEDGE`). Drawn like a leaf that never lifts.
  const ledges = (split ? [[0, ledgeU], [1 - ledgeU, 1]] : [[0, ledgeU]])
    .map((range) => createBridge(span, rng, { range, abutments: false, deck: false }));
  const ledge = new THREE.Mesh(mergeGeometries(ledges, false), patchProc(propMaterial()));
  ledges.forEach((g) => g.dispose());
  ledge.name = 'drawbridge-ledge';
  ledge.castShadow = true;
  ledge.receiveShadow = true;
  sinkShadowCaster(ledge);
  wet(ledge);
  group.add(ledge);

  // The counterweight house on the hinge bank: the thing a bascule needs, and the thing that says
  // *this* span is the one that moves before it has ever moved. One either side of the deck, clear
  // of the leaf's swing.
  // Split, each bank hinges a leaf and gets a pair of its own.
  for (const h of drawbridgeHouses({ stunt: split })) {
    const house = new THREE.BoxGeometry(h.hx * 2, HOUSE_H, h.hz * 2);
    house.translate(h.cx, HOUSE_H / 2, h.cz);
    staticParts.push(bakeColor(house, houseCol));
    const cap = new THREE.BoxGeometry((h.hx + HOUSE_CAP) * 2, HOUSE_CAP_H, (h.hz + HOUSE_CAP) * 2);
    cap.translate(h.cx, HOUSE_H + HOUSE_CAP_H / 2, h.cz);
    staticParts.push(bakeColor(cap, trimCol));
  }

  const shell = new THREE.Mesh(mergeGeometries(fillMat(staticParts), false), patchProc(propMaterial()));
  staticParts.forEach((p) => p.dispose());
  shell.castShadow = true;
  shell.receiveShadow = true;
  shell.name = 'drawbridge-shell';
  group.add(shell);

  // --- The barriers, one across each approach.
  const barriers = [];
  const lamps = [];
  // Per arm: the bar, the stub left on the post once it has snapped, and its length.
  const armParts = [];
  // A short octagonal drum standing on the bar: its top is the face this camera looks at, and in
  // rain or at night it is the brightest thing on the bridge. Three's own primitive, so its winding
  // is three's and not ours.
  const lampGeo = new THREE.CylinderGeometry(LAMP_R, LAMP_R, LAMP_H, 8);
  const lampOn = new THREE.Color(PALETTE.lightYellow);
  const lampOff = new THREE.Color(PALETTE.gateLampOff);
  // Both arms turn on the street faces of the -x pillars. (With the single leaf the far bank has no
  // pillar, and its drum stands alone.)
  const hingeX = drawbridgeHouses({ stunt: split })[0].cx;
  const armLen = span.cx + span.half * ARM_REACH - hingeX;
  for (const end of [0, 1]) {
    const z = end === 0 ? span.z0 - BARRIER_SETBACK : span.z1 + BARRIER_SETBACK;
    const arm = new THREE.Group();
    arm.name = 'drawbridge-gate';
    arm.position.set(hingeX, ARM_Y, z);
    // Across the whole carriageway rather than one lane of it. A barrier that covered only the
    // approach would be the truthful thing and the unreadable one: at play zoom the road is 62px
    // and half of it is a dash.
    const len = armLen;
    // The one draw this used to take for the arm's orange is kept, on the dark stripe, so every
    // `rng` draw after it lands where it did before the arms were repainted.
    const dark = jitterColor(PALETTE.gateStripeDark, rng, { l: 0.02 });
    const bar = stripedBar(len, dark, new THREE.Color(PALETTE.gateStripeLight));
    const barMesh = new THREE.Mesh(bar, propMaterial());
    barMesh.name = 'drawbridge-arm';
    barMesh.castShadow = true;
    arm.add(barMesh);
    // What is left on the post when the taxi snaps the arm (game/armbreak.js). The bar's own
    // material, so it is the bar's program and nothing new links on the frame it appears.
    const stub = new THREE.Mesh(stripedBar(STUB_LEN, dark, new THREE.Color(PALETTE.gateStripeLight)), barMesh.material);
    stub.name = 'drawbridge-arm-stub';
    stub.castShadow = true;
    stub.visible = false;
    arm.add(stub);
    armParts.push({ bar: barMesh, stub, len, dark });
    // The lamps ride the arm, so they go down and up with it. Each one its own mesh and its own
    // material — they are switched on the colour, out of step with each other, and a merged pair
    // could only ever be one colour at a time.
    for (const at of LAMP_AT) {
      const lamp = new THREE.Mesh(lampGeo, unlitMaterial({ color: lampOff.clone() }));
      lamp.position.set(len * at, BARRIER_R + LAMP_H / 2, 0);
      lamp.name = 'drawbridge-lamp';
      arm.add(lamp);
      lamps.push(lamp);
    }
    // Raised is out of the way: the arm stands vertical and drops to horizontal across the road.
    arm.rotation.z = BARRIER_DROP;
    group.add(arm);

    // The hinge drum the arm turns in, from a little inside the pillar's face to just proud of the arm.
    const out = end === 0 ? -1 : 1;
    const from = (end === 0 ? span.z0 : span.z1) - out * (HOUSE_Z + 0.1);
    const tip = z + out * (BARRIER_R + 0.08);
    const drum = new THREE.CylinderGeometry(HINGE_R, HINGE_R, Math.abs(tip - from), 12).toNonIndexed();
    drum.rotateX(Math.PI / 2);
    drum.translate(hingeX, ARM_Y, (tip + from) / 2);
    const postMesh = new THREE.Mesh(bakeColor(drum, dark), propMaterial());
    postMesh.name = 'drawbridge-post';
    postMesh.castShadow = true;
    group.add(postMesh);

    barriers.push(arm);
  }

  // Glow in the bloom like every other lamp in the city. Switched off through the per-mesh scale
  // rather than unmarked, because they flash dozens of times a cycle — see `setEmissiveScale`.
  for (const lamp of lamps) markEmissive(lamp, 'pod');

  // The pieces a snapped arm comes apart in. One set of stripes for both arms' lengths, in the first
  // arm's colours: the jitter between the two is a couple of percent of lightness.
  const debris = armBreak ? (() => {
    const chunkGeo = stripedBar(CHUNK_LEN, armParts[0].dark, new THREE.Color(PALETTE.gateStripeLight));
    chunkGeo.translate(-CHUNK_LEN / 2, 0, 0);
    return createArmBreak({ chunkGeo, colors: [armParts[0].dark, new THREE.Color(PALETTE.gateStripeLight)] });
  })() : null;
  if (debris) group.add(debris.group);

  scene.add(group);

  const state = {
    phase: 'open',
    t: 0,
    lift: 0,        // 0 down, 1 fully raised
    barrier: 0,     // 0 up (out of the way), 1 down across the road
    requested: false,
    flash: -1,      // seconds the warning lamps have been running, or -1 while they are dark
    cycle: 0,       // counts lifts, so a jump the gate let through belongs to one cycle only
    knocked: [-1, -1], // seconds since the taxi went through each arm, or -1
    broken: [false, false], // snapped by the taxi this cycle (game/armbreak.js)
  };

  const smooth = (t) => t * t * (3 - 2 * t);

  /** Is anything at all standing on either lane of the span? The taxi counts. */
  function deckClear(cars) {
    const ids = new Set(laneIds);
    return !cars.some((car) => ids.has(car.lane?.id) || ids.has(car.turn?.outLane));
  }

  const angle = () => state.lift * LIFT_ANGLE;

  /**
   * Can the taxi's router still plan over the span? From the lamps starting until the leaves pass
   * `STUNT_TO`: a route across the river runs on to the gate, and the taxi waits there for the jump.
   */
  const plannable = () => stunt && (state.phase === 'clearing' || state.phase === 'closing'
    || (state.phase === 'lifting' && angle() <= STUNT_TO));
  let wasPlannable = false;

  function publish() {
    // Shut to ambient traffic and impassable to the router the moment the lamps start — before the
    // barriers start down, and well before the leaf moves. `clearing` comes first, and its whole job
    // is to empty a deck that nothing new can enter while the arms are still out of the way.
    const shut = SHUT.has(state.phase);
    setClosedLanes(shut ? laneIds : [], 'drawbridge');
    setBlockedLanes(shut ? laneIds : []);
    wasPlannable = plannable();
    setStuntLanes(wasPlannable ? laneIds : []);
  }

  /**
   * The gate's answer to a taxi whose route goes onto the shut span, asked at its hold line (and on
   * the approach, so it brakes for a hold rather than stopping dead): sim/traffic.js `stuntVerdict`.
   *
   *   'pass'   the lamps are going but the arms are up: cross like a road, the deck waits for you
   *   'hold'   wait at the line: the arms are down, the leaves not up yet, or Loco is not held
   *   'go'     up the near leaf and over
   *   'refuse' too late — the leaves are past a ramp. The route is dropped and re-planned round.
   */
  function gate(car) {
    if (!stunt) return 'refuse';
    switch (state.phase) {
      case 'clearing': return 'pass';
      case 'closing': return 'hold';
      case 'lifting': {
        const a = angle();
        if (a > STUNT_TO) return 'refuse';
        return a >= STUNT_FROM && car.boost ? 'go' : 'hold';
      }
      default: return 'refuse';
    }
  }

  /** Where the leaf the taxi drives up is hinged, for a car on `laneId`. */
  function hingeFor(laneId) {
    const end = laneIds.indexOf(laneId);
    if (end < 0) return null;
    // laneIds[0] runs +z, so it climbs the leaf hinged on the z0 bank.
    return { end, z: end === 0 ? span.z0 : span.z1, dir: end === 0 ? 1 : -1 };
  }

  function enter(phase) {
    state.phase = phase;
    state.t = 0;
    publish();
    // Re-plan on the way in, not on the way out. A taxi whose route crosses this span has to be
    // given a new one while it still has road to turn off on.
    if (phase === 'clearing') {
      state.cycle += 1;
      // A new pair of arms for the new cycle. They are vertical, out of the road, and the lamps
      // only just starting: the one moment a fresh pole can arrive without being watched doing it.
      for (let k = 0; k < armParts.length; k++) mend(k);
      replan?.();
    }
  }

  /** Snap arm `k` where the taxi hit it — see game/armbreak.js. `onSnap`'s `arms` is how many are down this cycle. */
  function snap(k, hit) {
    if (state.broken[k]) return;
    state.broken[k] = true;
    const part = armParts[k];
    debris.snap(k, barriers[k], part.len, hit);
    part.bar.visible = false;
    part.stub.visible = true;
    lamps[2 * k].visible = false;
    lamps[2 * k + 1].visible = false;
    const at = barriers[k].getWorldPosition(new THREE.Vector3());
    onSnap?.({ x: hit.x ?? at.x + part.len / 2, z: at.z, dir: hit.dir ?? 1, arms: state.broken.filter(Boolean).length });
  }

  function mend(k) {
    if (!state.broken[k]) return;
    state.broken[k] = false;
    const part = armParts[k];
    part.bar.visible = true;
    part.stub.visible = false;
    lamps[2 * k].visible = true;
    lamps[2 * k + 1].visible = true;
  }

  /**
   * What a piece of arm lands on: the road, a leaf at its live angle, or the water between them. A
   * leaf past `DEBRIS_HOLD` is too steep to lie on, and what was on it falls into the channel.
   */
  function groundAt(x, z) {
    const across = Math.abs(x - span.cx);
    if (across > span.outer || z <= span.z0 || z >= span.z1) return 0;
    // The fixed ends of the footways.
    if (across > span.half && (z < span.z0 + LEDGE || (split && z > span.z1 - LEDGE))) return 0;
    const a = angle();
    if (a > DEBRIS_HOLD) return WATER_Y;
    const reach = leafLen * Math.cos(a);
    const near = z - span.z0;
    const far = span.z1 - z;
    if (near <= reach) return near * Math.tan(a);
    if (far <= reach) return far * Math.tan(a);
    return WATER_Y;
  }

  function pose() {
    // The near leaf turns about -x to rise toward +z; the far one, hinged at z1, the other way.
    leaves.forEach((one, k) => { one.rotation.x = (k === 0 ? -1 : 1) * state.lift * LIFT_ANGLE; });
    barriers.forEach((arm, k) => {
      // An arm the taxi went through is flung up and comes back down after ARM_KNOCK_SECONDS — the
      // barricade smash, minus the barricade.
      const t = state.knocked[k];
      const knock = t < 0 ? 0 : t < 0.12 ? t / 0.12 : Math.max(0, 1 - (t - ARM_KNOCK_SECONDS) / 0.5);
      arm.rotation.z = BARRIER_DROP * (1 - state.barrier * (1 - knock));
    });
    // Alternating: the first lamp on each arm lights on the first half of the period and the second
    // on the other half, and both arms flash in step so the pair across the road read as one signal.
    // A hard switch rather than a fade, because a fade at this rate spends most of its time at
    // half brightness and reads as a dim lamp rather than a flashing one.
    const phase = state.flash < 0 ? -1 : (state.flash / LAMP_PERIOD) % 1;
    lamps.forEach((lamp, i) => {
      const lit = phase >= 0 && (phase < 0.5) === (i % 2 === 0);
      lamp.material.color.copy(lit ? lampOn : lampOff);
      setEmissiveScale(lamp, lit ? 1 : 0);
    });
  }

  /**
   * The lamps run whenever the span is not plainly open, and for `LAMP_TAIL` after it is. The tail
   * only counts while they are already running, or a fresh city — which starts `open` at t = 0 —
   * would open on a second of warning for a bridge that has never moved.
   */
  function flashing() {
    return state.phase !== 'open' || (state.flash >= 0 && state.t < LAMP_TAIL);
  }

  function update(dt, cars = []) {
    state.t += dt;
    debris?.update(dt, groundAt);
    state.knocked = state.knocked.map((t) => (t < 0 || t > ARM_KNOCK_SECONDS + 0.5 ? -1 : t + dt));
    // Counted from the moment they come on, so the first lamp always lights first rather than
    // whichever one the clock happens to land on.
    state.flash = flashing() ? (state.flash < 0 ? 0 : state.flash + dt) : -1;
    switch (state.phase) {
      case 'open':
        state.barrier = 0;
        // No police hold on this any more. It used to wait out a siren running down the line —
        // the patrol cruiser was a scripted car that could not stop for a barrier — and the
        // cruiser is an ordinary car in traffic now (game/patrol.js), which stops for one like
        // anybody else.
        if (state.requested) enter('clearing');
        break;
      case 'clearing':
        state.barrier = 0;
        if (deckClear(cars)) enter('closing');
        break;
      case 'closing':
        state.barrier = Math.min(1, state.t / BARRIER_SECONDS);
        // The deck is checked again before the leaf moves rather than trusted. Nothing should be
        // able to reach it with the lanes shut, but "should" is not what stands between a car and
        // the river.
        if (state.t >= BARRIER_SECONDS && deckClear(cars)) enter('lifting');
        break;
      case 'lifting':
        state.lift = smooth(Math.min(1, state.t / LIFT_SECONDS));
        // The jump window closing is a change to the network as far as the taxi's router is
        // concerned: the span stops being plannable, so a taxi still routed over it — waiting at
        // the gate, or on its way — is given the way round now rather than at the gate.
        if (wasPlannable && !plannable()) {
          publish();
          replan?.();
        }
        if (state.t >= LIFT_SECONDS) enter('up');
        break;
      case 'up':
        state.lift = 1;
        // Down as soon as whatever asked for the lift says it is through, and after `HOLD_SECONDS`
        // regardless — nothing may leave a route shut indefinitely because it forgot to `release`.
        if (!state.requested || state.t >= HOLD_SECONDS) {
          state.requested = false;
          enter('lowering');
        }
        break;
      case 'lowering':
        state.lift = 1 - smooth(Math.min(1, state.t / LOWER_SECONDS));
        if (state.t >= LOWER_SECONDS) {
          state.lift = 0;
          enter('raising');
          // The leaf is home. A hundred tonnes of deck meeting its abutment is the one moment in
          // the cycle with an impact in it, and it was landing in silence — `onLand` is what puts a
          // puff of dust at each end of it (main.js hands it `dust.burst`).
          onLand?.([
            { x: span.cx, z: span.z0 },
            { x: span.cx, z: span.z1 },
          ]);
        }
        break;
      case 'raising':
        // **The gates come back up on their own curve.** They used to snap: `open` set `barrier = 0`
        // on the frame it was entered, so after a full slow lower the arms jumped from flat across
        // the road to vertical in one frame — which at this camera reads as them vanishing and
        // popping back rather than as a gate rising.
        state.barrier = Math.max(0, 1 - state.t / BARRIER_SECONDS);
        if (state.t >= BARRIER_SECONDS) enter('open');
        break;
      default:
        break;
    }
    pose();
  }

  publish();
  pose();

  return {
    group,
    leaf,
    leaves,
    /** The gates' warning lamps, two per arm in arm order. Exposed for tools/probe.mjs. */
    lamps,
    state,
    line,
    span,
    laneIds,
    /**
     * The jump, for sim/traffic.js (`setBridgeStunt`), or null with `?bridgejump=classic`.
     * `angle` is live: the leaf keeps rising under a taxi riding up it.
     */
    stunt: stunt ? {
      laneIds: new Set(laneIds),
      leafLen,
      gate,
      angle,
      hingeFor,
      cycle: () => state.cycle,
      /** The jump window's leaf angles, radians (`STUNT_FROM`, `STUNT_TO`). */
      window: { from: STUNT_FROM, to: STUNT_TO },
      /**
       * The taxi went through the arm on `laneId`'s bank. `hit` is `{ dir, v, x }`: the way it was
       * going along z, its speed and where across the road it hit, which is where the arm breaks.
       */
      knock(laneId, hit = {}) {
        const h = hingeFor(laneId);
        if (!h) return;
        if (debris) snap(h.end, { dir: h.dir, ...hit });
        else state.knocked[h.end] = 0;
      },
      /** Which arms are snapped this cycle, for tools/probe.mjs. */
      broken: () => [...state.broken],
      debris,
    } : null,
    /**
     * For free driving (game/freedrive.js), which is off the lanes and so deaf to the closures: the
     * road between the two arms, and whether the arms bar it. Barred from the moment they start
     * down until they are more than half way back up — `clearing`, with the arms still up, is a
     * road, and the cycle waits for a taxi on the deck as it waits for any car.
     */
    arms: { cx: span.cx, half: span.outer, z0: span.z0 - BARRIER_SETBACK, z1: span.z1 + BARRIER_SETBACK },
    get barred() {
      return BARRED.has(state.phase) || (state.phase === 'raising' && state.barrier > 0.5);
    },
    /** Ask for the leaf. Idempotent while a cycle is already running. */
    request() { state.requested = true; },
    /** The boat is through; come back down. */
    release() { state.requested = false; },
    /** True while nothing may cross — the router's answer, not the leaf's angle. */
    get closed() { return SHUT.has(state.phase); },
    update,
    /** Shot mode ticks the world once and freezes it. See `settle` in game/fares.js. */
    settle() { pose(); },
    dispose() {
      setClosedLanes([], 'drawbridge');
      setBlockedLanes([]);
      setStuntLanes([]);
    },
  };
}

/**
 * How long from `request()` to a fully raised leaf, with an empty deck.
 *
 * Exported so `game/boats.js` can work out how far out a tug has to ask rather than carrying a
 * number copied from here — the two are one decision, and halving the lift speed without moving the
 * asking distance is exactly how a tug ends up nosing into a bridge that is still grinding upward.
 */
export const OPEN_SECONDS = BARRIER_SECONDS + LIFT_SECONDS;

export { PHASES, LIFT_ANGLE, STUNT_FROM, STUNT_TO, WATER_Y, KERB_H, RAIL_W };
