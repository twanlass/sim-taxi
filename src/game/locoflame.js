import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { unlitMaterial } from '../util/geo.js';
import { markEmissive } from './bloom.js';
import { VIEW_DIR } from './camera.js';
import { TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_HEIGHT, TAXI_ROLL_PIVOT } from '../geometry/taxi.js';

// The flame that burns out of the tailpipe for as long as Loco Mode is held.
//
// `game/flames.js` is the *bark* on the press — a one-shot cone of motes that is gone in under a
// second. This is the other half of the same idea and it is a different object entirely: a flat
// stylized cutout, three nested tongues of flat colour, riding on the bumper for the whole hold.
// The mode had no continuous read at all before it: a player who pressed and kept holding saw one
// puff at the start and then a car that was merely fast, and the pill draining in the corner was
// the only thing still saying *why*.
//
// **It is a cutout, not a particle system.** Same argument `game/blast.js` makes at length: at a
// fixed 3/4 camera what sells fire is shape and timing, not simulation. A jet is three tongues of
// flat colour — orange-red outside, gold under it, near-white at the pipe — and it *flickers* by
// cycling four hand-shaped silhouettes, which is a flipbook and reads as drawn fire rather than as
// a smooth blob being scaled. Total cost is 12 meshes over 4 geometries and 3 materials, all built
// once at module load; nothing is allocated per frame and nothing is integrated.
//
// **It stands in a vertical plane through the car's own long axis** — it is not a screen-plane
// billboard, and that is a measurement rather than a preference. The billboard was tried first: the
// plume has to point along the car's *backward* direction, which projects into the screen plane at
// (∓0.707, ±0.386) for the four headings, so for two of them it points **down-screen** and a
// 2.7-unit plume sinks 2.7 × 0.386 × 0.838 ≈ 0.87 world units — through a road that is only
// TAXI_TAILPIPE_HEIGHT (0.74) below the pipe. Half the compass drew a flame with its tail cut off
// by the asphalt. A cutout standing on the car's axis cannot do that: the furthest it ever reaches
// downward is its own half-width.
//
// Neither is it edge-on from anywhere, which is the failure the vertical plane could have had: the
// city's roads are axis-aligned and the camera's azimuth is the 45° diagonal, so the flame's plane
// faces the view at the same 53° on every heading and its length foreshortens by the same 0.808.

// How far the plume reaches back from the bumper, and its widest half-width, in world units.
// 3.0 × 0.808 of foreshortening ≈ 2.4 units on screen, which at play zoom (1 unit ≈ 7.7px) is a
// ~19px flame behind a 31px car. Shorter than that and it is a smudge on the bumper (2.7 was the
// first try and rendered as a dart rather than as fire); much longer and the taxi is towing a
// banner.
const LEN = 3.0;
// The half-width is the one number the road sets rather than the eye. The plume hangs off a pipe
// TAXI_TAILPIPE_HEIGHT (0.74) above the tarmac and the widest point of the tongue is the lowest
// thing it draws, so half-width × the ruffle (1.16) × the fattest beat of the pulse (1.15) is what
// has to clear it. At 0.62 — where this started, chosen against the car's 2.0 width — that came to
// 0.735 and the flame grazed the asphalt with 0.002 to spare, which is not a margin, it is a
// coincidence. 0.50 is what the fuller profile below can afford: 0.095 clear at the worst frame of
// the pulse, measured by the probe off the vertices actually drawn rather than off this arithmetic.
const HALF_W = 0.50;

// The tip whips off the axis by this much (as a fraction of HALF_W's own scale, applied along the
// length) and each edge ruffles by this much of its own width. Both are what separate the four
// silhouettes from each other — the shape is otherwise the same tongue four times.
const SWAY = 0.30;
const RUFFLE = 0.16;

// Four frames on a flipbook, and the phases are a full turn divided by four so the cycle closes on
// itself — a flame that visibly snaps back to frame 0 is a flame with a seam in it.
const FRAMES = 4;
// 16fps, which is ~4 display frames of hold each at 60. Faster reads as strobe rather than as fire
// (tried at 30fps: the tongues average out into a static blob); slower and the licking turns into
// four separate poses being shown to you.
const FRAME_TIME = 1 / 16;

// The three tongues, as (length, width) fractions of the outer one. Nested rather than blended:
// each is the same silhouette scaled, so an inner tongue is strictly inside the one behind it and
// the plume reads as a hot core in a cooler sheath without a single translucent pixel.
// `drift` is one colour per drift-chain tier: violet, then blue, then teal.
const LAYERS = [
  { color: PALETTE.locoFlameOuter, scale: [1, 1], order: 6,
    drift: [PALETTE.locoFlameDriftOuter, PALETTE.locoFlameChain2Outer, PALETTE.locoFlameChain3Outer] },
  { color: PALETTE.locoFlameMid, scale: [0.72, 0.64], order: 7,
    drift: [PALETTE.locoFlameDriftMid, PALETTE.locoFlameChain2Mid, PALETTE.locoFlameChain3Mid] },
  { color: PALETTE.locoFlameCore, scale: [0.50, 0.44], order: 8,
    drift: [PALETTE.locoFlameDriftCore, PALETTE.locoFlameChain2Core, PALETTE.locoFlameChain3Core] },
];

// How fast the plume comes up and how fast it dies. The attack is nearly instant — the flame is the
// answer to a button press and anything slower reads as lag — and the release is long enough to be
// a throttle closing rather than a light switch, while staying well inside BOOST_COOLDOWN (1s) so
// the flame is out before the car has finished coasting back down.
const ATTACK = 0.05;
const RELEASE = 0.16;

// The drift kick's surge (`surge` in `update`): the one plume splits into two, side by side, and
// both run longer — the double-barrel read that says "that worked" while the car is coming out of
// the corner. Each barrel sits this far either side of the pipe (the drawn taxi is 2.36 wide), and
// the plume grows by up to SURGE_LEN of its length.
//
// The barrels run parallel, straight back, BARREL_OFFSET either side of the pipe, like a pair of
// real twin tailpipes. That is the second time they have been parallel. The first time they sat 0.6 out, and they did not read as two: each tongue is a
// vertical sheet a unit tall, and under the fixed diagonal view two sheets that close project
// almost on top of each other on most headings, so the kick drew as one fatter violet flame
// (reported as "just a single tailpipe"). The fix then was to splay them into a V,
// BARREL_SPLAY_CLASSIC each side of straight back (tips 3.1 units apart; 0.5 also worked and looked
// like antlers), which Tyler found too splayed. Spreading the roots instead buys the separation
// without the angle. Measured at play zoom across three headings: 0.95 out (at the bumper's
// corners) read clearly but not like real pipes; 0.65 out (1.3 apart) still reads as two on every
// heading; 0.5 starts to merge on the heading facing up-screen. probe.mjs holds the tips above 1.2. `?flames=classic` puts the V back.
// The splay is applied inside the group's non-uniform scale, which stretches local X by up to ~1.8
// during a surge, so the classic V's angle on the road is about half of its number.
const BARREL_OFFSET = 0.65;
const BARREL_OFFSET_CLASSIC = 0.6;
const BARREL_SPLAY_CLASSIC = 0.32;
let barrelOffset = BARREL_OFFSET;
let barrelSplay = 0;

/**
 * `'classic'` splays the drift kick's two plumes into a V off the pipe, as they were before they
 * ran parallel. Anything else is the default. Read once at boot from `?flames=`.
 */
export function setFlameStyle(style) {
  const classic = style === 'classic';
  barrelOffset = classic ? BARREL_OFFSET_CLASSIC : BARREL_OFFSET;
  barrelSplay = classic ? BARREL_SPLAY_CLASSIC : 0;
}
// The hot rod's side pipes (`car.sidePipes`): both barrels burn for as long as the plume does, one off each
// flank, and nudged out by PIPE_SPLAY so they leave the car rather than run along it. The pipes end just
// ahead of the back tyres, which stand further out than they do, so the pair is also drawn PIPE_TOWARD
// nearer the camera: the view is orthographic, so that moves nothing on screen and brings the near flame
// out in front of the tyre it passes. The far one still goes behind the car.
const PIPE_SPLAY = 0.12;
const PIPE_TOWARD = 0.6;
const SURGE_LEN = 0.8;
// How fast the split eases in and out, so the second barrel slides out of the first rather than
// popping in beside it.
const SURGE_EASE = 0.08;

// Cross-sections along the tongue. 10 is what it takes for the ruffle to read as an edge that
// wavers rather than as a polygon with a kink in it, at 2 triangles a section.
const SECTIONS = 10;

/**
 * Half-width of the tongue at `u` along its length: widest just off the pipe, a point at the tip.
 *
 * The exponent on the taper is the shape of the whole thing. At 0.85 the tongue has spent 80% of
 * its girth by halfway and the back two-thirds is a spike — rendered, that is a dart stuck in the
 * bumper rather than a flame. 0.55 holds the body out to u = 0.5 (63% of full width there against
 * 48%) and puts the taper where a drawn flame has it, in the last third.
 */
function halfWidth(u) {
  return HALF_W * (1 - u) ** 0.55 * (0.62 + 0.38 * Math.sin(Math.PI * Math.sqrt(u)));
}

/**
 * One silhouette, as a strip of quads rather than a fan.
 *
 * A fan needs the shape to be star-shaped about its centre, which a tongue with a whipped tip is
 * not — and the failure of that is a triangle folded back over its neighbour, which at flat colour
 * is invisible until the thing fades and draws a bright seam across itself. A strip between
 * successive cross-sections is correct for any profile, and its winding is trivially consistent:
 * every quad is walked bottom-edge first, so every triangle comes out counter-clockwise seen from
 * +Z. `tools/probe.mjs` checks the sign rather than taking that on trust.
 */
function tongueGeometry(phase) {
  // Where the centreline of the tongue sits at `u` — zero at the pipe, whipping at the tip.
  const centre = (u) => SWAY * u * Math.sin(u * 2.4 + phase);
  // ...and where each edge sits, ruffled on its own phase so the two sides never mirror.
  const edge = (u, side) => centre(u)
    + side * halfWidth(u) * (1 + RUFFLE * Math.sin(u * 5.5 + phase * 1.7 + side));

  const pos = [];
  const push = (u, side) => pos.push(u * LEN, edge(u, side), 0);

  for (let i = 0; i < SECTIONS; i++) {
    const u0 = i / SECTIONS;
    const u1 = (i + 1) / SECTIONS;
    // The last section closes on the tip, where both edges meet: one triangle, not a quad with a
    // degenerate half.
    if (i === SECTIONS - 1) {
      push(u0, -1); push(u1, -1); push(u0, 1);
      continue;
    }
    push(u0, -1); push(u1, -1); push(u1, 1);
    push(u0, -1); push(u1, 1); push(u0, 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * The same silhouette as a closed 2D outline, for drawing it somewhere that is not the scene — the
 * combo meter's flame in the HUD (`?combo=`, main.js) is this tongue, drawn as SVG. Points are
 * (u, y): u runs 0 at the pipe to 1 at the tip, y is in world units off the axis (HALF_W scale).
 * Shares `halfWidth`, SWAY and RUFFLE with `tongueGeometry`, so the two flames stay one shape.
 */
export function tongueOutline(phase, sections = SECTIONS * 2) {
  const centre = (u) => SWAY * u * Math.sin(u * 2.4 + phase);
  const edge = (u, side) => centre(u)
    + side * halfWidth(u) * (1 + RUFFLE * Math.sin(u * 5.5 + phase * 1.7 + side));
  const pts = [];
  for (let i = 0; i <= sections; i++) pts.push([i / sections, edge(i / sections, -1)]);
  for (let i = sections - 1; i >= 0; i--) pts.push([i / sections, edge(i / sections, 1)]);
  return pts;
}
export const FLAME_FRAMES = FRAMES;
export const FLAME_LEN = LEN;
export const FLAME_FRAME_TIME = FRAME_TIME;
/** The three tongues' (length, width) fractions of the outer one, outermost first. */
export const FLAME_LAYER_SCALES = LAYERS.map((layer) => layer.scale);

// Built once for every flame on the page — a page has one taxi, and the lab has the other. Node-safe
// for the same reason the outburst bubble's geometry is: arithmetic and buffers, no document.
const TONGUES = Array.from({ length: FRAMES },
  (_, k) => tongueGeometry((k / FRAMES) * Math.PI * 2));

const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);

/**
 * The tailpipe flame, as a thing that follows the taxi.
 *
 * `update(dt, car, on)` is the whole interface: `on` is the caller's read of "Loco Mode is being
 * held" (`boost.isActive()` in main.js and in the lab), and everything else — where the pipe is,
 * which way the plume points, whether there is anything to draw at all — comes off the car.
 *
 * `back` and `height` place the pipe on a car that is not the taxi: the street racer burns one too
 * (game/race.js), off an ordinary car body that is CAR_LEN long rather than the taxi's scaled 4.01.
 */
export function createLocoFlame(scene, { back: tailBack = TAXI_TAILPIPE_BACK, height: tailHeight = TAXI_TAILPIPE_HEIGHT, name = 'loco-flame' } = {}) {
  const group = new THREE.Group();
  group.name = name;   // the native port poses the plume by name (docs/native.md): group, barrels, frames, layers
  group.visible = false;
  scene.add(group);
  // The plume glows — see game/bloom.js. Marked here rather than from `main.js` because this module
  // is already in `game/` (the same latitude `game/roadwork.js` takes with `markOccluder`), and
  // marked on the *group* so all three tongues of every flipbook frame are covered at once.
  //
  // Nothing about the material had to change for this: it is already `unlitMaterial`, and an unlit
  // colour *is* light as far as the pass is concerned. The one thing that would have broken it —
  // the opacity below being animated every frame — is why `markEmissive` re-reads the live material
  // rather than taking a copy.
  markEmissive(group, 'flame');

  // One material per layer, shared across all four flipbook frames: the frames differ in shape
  // only, and three materials is also three opacity values to animate instead of twelve.
  const materials = LAYERS.map(({ color }) => unlitMaterial({
    color,
    transparent: true,
    // Both sides, because *which* side faces the camera flips with the heading. The plume's plane
    // normal comes out at (−sin yaw, 0, −cos yaw), whose dot with the view direction is
    // −(sin yaw + cos yaw) — positive driving west and north, negative driving east and south. A
    // single-sided cutout would therefore be correct on exactly half the compass and invisible on
    // the other half, and this is unlit flat colour, so a back face is the same colour as a front
    // one and there is nothing to lose by drawing both. (No flatShading here, which is what makes
    // that true — see the back-face note in CLAUDE.md.)
    side: THREE.DoubleSide,
    // Sorted by renderOrder below rather than by depth: the three tongues are coplanar, so with
    // depth writes on they would z-fight, and with them off but no ordering three would sort them
    // by a distance that is identical to six decimal places.
    depthWrite: false,
  }));

  const baseColors = LAYERS.map(({ color }) => new THREE.Color(color));
  const driftColors = LAYERS.map(({ drift }) => drift.map((c) => new THREE.Color(c)));
  const tierColor = new THREE.Color();

  // One group per flipbook frame; exactly one is visible at a time. Built twice, once per barrel:
  // the second only shows during a surge, and shares every geometry and material with the first.
  const barrels = [new THREE.Group(), new THREE.Group()];
  barrels.forEach((barrel, n) => { barrel.name = `loco-flame-barrel-${n}`; });
  barrels[1].visible = false;
  barrels.forEach((barrel) => group.add(barrel));
  const buildFrames = (barrel) => TONGUES.map((geometry, f) => {
    const frame = new THREE.Group();
    frame.name = `loco-flame-frame-${f}`;
    frame.visible = false;
    LAYERS.forEach(({ scale: [len, wide], order }, k) => {
      const mesh = new THREE.Mesh(geometry, materials[k]);
      mesh.name = `loco-flame-layer-${k}`;
      mesh.scale.set(len, wide, 1);
      mesh.renderOrder = order;   // above the road decals, same band as the kickoff burst
      // A moving object whose bounding sphere three would latch on its first culled frame — and
      // this one is parked at the origin, invisible, on that frame. Same trap the ambient traffic's
      // InstancedMeshes hit (see CLAUDE.md).
      mesh.frustumCulled = false;
      frame.add(mesh);
    });
    barrel.add(frame);
    return frame;
  });
  const frames = buildFrames(barrels[0]);
  const twinFrames = buildFrames(barrels[1]);

  const state = {
    heat: 0,     // 0 out, 1 burning — the attack/release envelope
    frame: 0,    // which silhouette is up
    split: 0,    // 0 one plume, 1 the drift kick's two — eased toward `surge`
    size: 1,     // the kick's chain tier as a scale on the pair — eased toward `size`
    tier: 0,     // which chain colour the pair burns, 0..2 — eased toward `tier`, so it shifts hue
  };

  let clock = 0;

  /**
   * @param dt   sim seconds, so a paused run holds the flame rather than letting it flicker on
   * @param car  the taxi — where it is and how its body is tipped, `crashed`, and `sidePipes` ({ back, height,
   *             side }, or null for the tailpipe)
   * @param on   is Loco Mode being held right now?
   * @param surge is the drift kick on? Splits the plume into two and lengthens it — and burns even
   *              with the pill up, since the kick is speed the flame should be answering for.
   * @param size  how much bigger a chained kick burns (DRIFT_CHAIN.flame); only applies while it
   *              surges, and eases so a tier up swells the pair rather than snapping it.
   * @param tier  the drift chain's tier, 0-based: picks the kick's colour (violet, blue, teal).
   */
  function update(dt, car, on, surge = false, size = 1, tier = 0) {
    const want = (on || surge) && !car.crashed ? 1 : 0;
    const splitTo = surge && !car.crashed ? 1 : 0;
    state.split += Math.sign(splitTo - state.split) * Math.min(Math.abs(splitTo - state.split), dt / SURGE_EASE);
    const sizeTo = 1 + (size - 1) * state.split;
    state.size += Math.sign(sizeTo - state.size) * Math.min(Math.abs(sizeTo - state.size), dt / SURGE_EASE);
    // Only moves while the pair is lit, so a chain breaking does not fade the dying flame to violet.
    if (surge) state.tier += Math.sign(tier - state.tier) * Math.min(Math.abs(tier - state.tier), dt / SURGE_EASE);
    const step = dt / (want > state.heat ? ATTACK : RELEASE);
    state.heat = want > state.heat
      ? Math.min(want, state.heat + step)
      : Math.max(want, state.heat - step);

    if (state.heat <= 0) {
      if (group.visible) {
        group.visible = false;
        frames[state.frame].visible = false;
        twinFrames[(state.frame + 2) % FRAMES].visible = false;
      }
      // The clock is deliberately *not* reset: a re-press mid-cooldown snaps the car back to full
      // send, and restarting the flipbook from frame 0 each time would make a rapid press-release-
      // press stutter on the same pose.
      return;
    }

    clock += dt;

    const heat = clamp01(state.heat);
    group.visible = true;
    // Up with the body: over an arch, off a ramp, ten units up on the drift launch. A nose-up
    // pitch drops the tail, by the sine of it over the tailpipe's reach back from the origin.
    // The drift launch's barrel roll (sim/traffic.js) turns the body about TAXI_ROLL_PIVOT, so the
    // pipe, which sits below that, swings out sideways and over the top with it.
    const pipes = car.sidePipes ?? null;
    const back = pipes?.back ?? tailBack;
    const height = pipes?.height ?? tailHeight;
    const roll = car.shownBarrel ?? 0;
    const below = height - TAXI_ROLL_PIVOT;
    const side = below * Math.sin(roll);
    // The bridge jump's front flip turns the same pivot the other way: the pipe, back and below it,
    // swings up and over the roof. Positive `flip` is nose-up, which drops the tail.
    const flip = car.shownFlip ?? 0;
    const reach = back * Math.cos(flip) + below * Math.sin(flip) - back;
    const rise = -back * Math.sin(flip) + below * (Math.cos(flip) - 1);
    group.position.set(
      car.x - Math.cos(car.yaw) * (back + reach) + Math.sin(car.yaw) * side,
      height + (car.shownLift ?? 0) + below * (Math.cos(roll) - 1) + rise
        - Math.sin(car.shownPitch ?? 0) * back,
      car.z + Math.sin(car.yaw) * (back + reach) + Math.cos(car.yaw) * side,
    );
    // Local +X is the plume's own length, and it has to lie along the car's backward direction:
    // rotating the group by yaw + π sends local +X to (−cos yaw, 0, sin yaw), which is exactly the
    // (bx, bz) every other effect off the back of this car is written in. Through a flip it tips
    // with the tail (local Z is across the car), so the plume keeps pointing out of the pipe.
    // A pair out on the flanks has to go round with the car's roll as well; one pipe on the middle does not.
    group.rotation.set(pipes ? -roll : 0, car.yaw + Math.PI, -flip, 'YXZ');
    if (pipes) group.position.addScaledVector(VIEW_DIR, PIPE_TOWARD);

    // Two beats rather than one. A single sine is a plume *breathing*; the second, faster and
    // shallower, is what stops the length and the flipbook from locking into one visible period.
    const pulse = 1 + 0.10 * Math.sin(clock * 23) + 0.05 * Math.sin(clock * 41);
    group.scale.set(heat * pulse * (1 + SURGE_LEN * state.split) * state.size,
      heat * (2 - pulse) * state.size, state.size);
    // Local Z is across the car (the plume's plane is local XY). The twin runs half a flipbook out
    // of step with the first, so the pair licks rather than moving as one shape.
    // Rotating +X about +Y by a positive angle swings it toward −Z, so each barrel turns out
    // toward its own side.
    const out = pipes ? pipes.side / state.size : barrelOffset * state.split;
    const splay = pipes ? PIPE_SPLAY : barrelSplay * state.split;
    barrels[0].position.z = -out;
    barrels[1].position.z = out;
    barrels[0].rotation.y = splay;
    barrels[1].rotation.y = -splay;
    barrels[1].visible = pipes !== null || state.split > 0;

    const next = Math.floor(clock / FRAME_TIME) % FRAMES;
    if (next !== state.frame) {
      frames[state.frame].visible = false;
      twinFrames[(state.frame + 2) % FRAMES].visible = false;
      state.frame = next;
    }
    frames[state.frame].visible = true;
    twinFrames[(state.frame + 2) % FRAMES].visible = true;

    // Fades with the envelope as well as shrinking with it: a plume that only scales pops out of
    // existence at its smallest size instead of going out. And turns violet with the split, so the
    // drift kick is a different fire from the ordinary one (`locoFlameDrift*` in palette.js).
    materials.forEach((material, k) => {
      material.opacity = heat;
      const ramp = driftColors[k];
      const lo = Math.min(Math.floor(state.tier), ramp.length - 1);
      tierColor.lerpColors(ramp[lo], ramp[Math.min(lo + 1, ramp.length - 1)], state.tier - lo);
      material.color.lerpColors(baseColors[k], tierColor, state.split);
    });
  }

  return { group, frames, materials, state, update };
}
