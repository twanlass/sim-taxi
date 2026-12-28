import * as THREE from 'three';

// One tongue of the Loco flame, as a shape: what game/locoflame.js burns off the pipes and
// geometry/jetengine.js off the rocket engine. Apart from both, because the taxi's own geometry needs it
// and the flame needs the taxi's.

// How far the plume reaches back from the bumper, and its widest half-width, in world units.
// 3.0 × 0.808 of foreshortening ≈ 2.4 units on screen, which at play zoom (1 unit ≈ 7.7px) is a
// ~19px flame behind a 31px car. Shorter than that and it is a smudge on the bumper (2.7 was the
// first try and rendered as a dart rather than as fire); much longer and the taxi is towing a
// banner.
export const LEN = 3.0;
// The half-width is the one number the road sets rather than the eye. The plume hangs off a pipe
// TAXI_TAILPIPE_HEIGHT (0.74) above the tarmac and the widest point of the tongue is the lowest
// thing it draws, so half-width × the ruffle (1.16) × the fattest beat of the pulse (1.15) is what
// has to clear it. At 0.62 — where this started, chosen against the car's 2.0 width — that came to
// 0.735 and the flame grazed the asphalt with 0.002 to spare, which is not a margin, it is a
// coincidence. 0.50 is what the fuller profile below can afford: 0.095 clear at the worst frame of
// the pulse, measured by the probe off the vertices actually drawn rather than off this arithmetic.
export const HALF_W = 0.50;

// The tip whips off the axis by this much (as a fraction of HALF_W's own scale, applied along the
// length) and each edge ruffles by this much of its own width. Both are what separate the four
// silhouettes from each other — the shape is otherwise the same tongue four times.
export const SWAY = 0.30;
export const RUFFLE = 0.16;

// Four frames on a flipbook, and the phases are a full turn divided by four so the cycle closes on
// itself — a flame that visibly snaps back to frame 0 is a flame with a seam in it.
export const FRAMES = 4;

// Cross-sections along the tongue. 10 is what it takes for the ruffle to read as an edge that
// wavers rather than as a polygon with a kink in it, at 2 triangles a section.
export const SECTIONS = 10;
// Points round the tongue, and how far the sideways whip runs out of step with the vertical one.
const SIDES = 12;
const SIDE_PHASE = 1.9;

/**
 * Half-width of the tongue at `u` along its length: widest just off the pipe, a point at the tip.
 *
 * The exponent on the taper is the shape of the whole thing. At 0.85 the tongue has spent 80% of
 * its girth by halfway and the back two-thirds is a spike — rendered, that is a dart stuck in the
 * bumper rather than a flame. 0.55 holds the body out to u = 0.5 (63% of full width there against
 * 48%) and puts the taper where a drawn flame has it, in the last third.
 */
export function halfWidth(u) {
  return HALF_W * (1 - u) ** 0.55 * (0.62 + 0.38 * Math.sin(Math.PI * Math.sqrt(u)));
}

/**
 * One silhouette as a round body: a ring of SIDES points at each cross-section, closed by a flat cap at
 * the pipe and a point at the tip. Seen side-on its outline is `tongueOutline`'s, so it draws as the flat
 * tongue it always was; seen down its own length, where a sheet is a line, it is as wide as it is tall.
 * Across the car the centreline whips on a phase of its own, so the view from behind licks too.
 *
 * Every triangle is counter-clockwise seen from outside, which `tools/probe.mjs` checks. The buffers are
 * non-indexed. `sections` and `sides` are for the app icon (tools/icon/icon.js), which draws the plume some
 * 25x closer than play zoom, where the game's own counts show as a polygon.
 */
export function tongueGeometry(phase, sections = SECTIONS, sides = SIDES) {
  const sway = (u, p) => SWAY * u * Math.sin(u * 2.4 + p);
  const reach = (u, along, p) => along * halfWidth(u) * (1 + RUFFLE * Math.sin(u * 5.5 + phase * 1.7 + p + along));
  const at = (i, k) => {
    const u = i / sections;
    const a = (k / sides) * Math.PI * 2;
    return [
      u * LEN,
      sway(u, phase) + reach(u, Math.sin(a), 0),
      sway(u, phase + SIDE_PHASE) + reach(u, Math.cos(a), SIDE_PHASE),
    ];
  };

  const pos = [];
  for (let k = 0; k < sides; k++) {
    pos.push(0, 0, 0, ...at(0, k), ...at(0, k + 1));
    for (let i = 0; i < sections; i++) {
      const [a, b, c, d] = [at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)];
      pos.push(...a, ...b, ...d);
      // The last section closes on the tip, where the whole ring meets: one triangle a side.
      if (i < sections - 1) pos.push(...b, ...c, ...d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.computeVertexNormals();
  return geometry;
}
