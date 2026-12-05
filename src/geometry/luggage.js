import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PALETTE } from '../palette.js';

// Some riders are going somewhere (Tyler, 2026-12-05: "you see them sitting on the curb and they've
// got like, luggage, like they're going somewhere"). Two bags, each one merged mesh hung on the
// rider figure (geometry/person.js, `setLuggage`) and hidden on everyone else, so a rider with a bag
// costs one extra draw call and a rider without one costs nothing.
//
// Built in the figure's own units, before `PERSON_SCALE`, about the **left hand** — the right one
// is up hailing the cab — with the ground 1.25 below it: the shoulder is at 2.25 and a straight arm
// is 1.0 long.
//
// Oversized on purpose, the same lie the figure tells (geometry/person.js): at true scale beside
// a 2.7-unit rider a carry-on is a few pixels at play zoom, and the first build, sized to the
// figure's own proportions, measured as a teal smudge at the rider's knee on a phone. Every bag
// here is about twice what the figure's proportions call for: 1.4x still read as a smudge, and Tyler
// asked for them "a little oversized so you can see em" (2026-12-05).
//
// Rounded and smooth-normalled rather than boxes (geometry we make is smooth, except for a
// deliberate sharp corner): at ~20px a hard-cornered suitcase reads as a brick and a rounded one
// as a suitcase. Every colour is baked in light and dark only; the bag's own colour is the
// material's, set per rider, so one mesh serves every colour a run hands out.

/** Ground, measured down from the left hand in the rest pose. */
const HAND_TO_GROUND = 1.25;

// The suitcase twice, because it is the one that says *travelling* outright.
//
// A rucksack was built and dropped (2026-12-05): the camera looks at a waiting rider's front, so
// a pack on the back was invisible, and even grown taller than the shoulders with a bedroll wider
// than the head and straps down the chest it measured as nothing at play zoom on a phone.
export const LUGGAGE_KINDS = ['suitcase', 'duffel'];
export const LUGGAGE_ODDS = ['suitcase', 'suitcase', 'duffel'];
/** Which ones hang from the hand (and are kept plumb as the arm swings) rather than being worn. */
export const HAND_HELD = new Set(['suitcase', 'duffel']);

/** Bag colours, one picked per rider. */
export const LUGGAGE_COLORS = [
  PALETTE.luggageTeal, PALETTE.luggageCoral, PALETTE.luggageMustard, PALETTE.luggageBlue,
  PALETTE.luggagePlum, PALETTE.luggageOlive,
];

/**
 * Bake a flat vertex colour onto a geometry and keep **its own normals**. `bakeColor` in util/geo.js
 * recomputes them per face, which is right for the faceted props and would undo the rounding here.
 */
function paint(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  }
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const rounded = (w, h, d, r, x, y, z, hex) =>
  paint(new RoundedBoxGeometry(w, h, d, 2, r).translate(x, y, z), hex);

/** A cylinder lying along `axis` ('x' or 'z'). */
function rod(radius, length, x, y, z, hex, axis = 'x', segments = 10) {
  const g = new THREE.CylinderGeometry(radius, radius, length, segments);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  return paint(g.translate(x, y, z), hex);
}

// Baked light (takes the bag's colour) and dark (trim; stays dark under any colour).
const BODY = '#FFFFFF';
const TRIM = PALETTE.luggageTrim;
const METAL = PALETTE.luggageHandle;

/**
 * A big wheeled case standing on the kerb beside the rider, as tall as the hand, with a carry grip
 * on top in the fist. Narrow across the figure (x) and long front to back, and set 0.08 out from the
 * hand, so it stands clear of the left leg: the hand is 0.72 out, the case's inner face 0.52, the
 * leg's outer face 0.43.
 */
function suitcase() {
  const x = -0.08;                         // out, away from the body
  const bottom = -HAND_TO_GROUND + 0.1;    // up on its wheels
  const h = 1.08;
  const cy = bottom + h / 2;
  const z = -0.08;
  return [
    rounded(0.56, h, 1.0, 0.12, x, cy, z, BODY),
    // A strap round the middle, 0.012 proud of the shell on every side it crosses.
    rounded(0.584, 0.13, 1.024, 0.12, x, cy - 0.08, z, TRIM),
    // Wheels at the back corners, half into the shell.
    rod(0.09, 0.46, x, bottom, z - 0.42, TRIM, 'x', 8),
    // The carry grip on top, in the fist.
    rounded(0.14, 0.12, 0.46, 0.05, x, bottom + h + 0.03, z, TRIM),
  ];
}

/**
 * A big duffel carried by its straps, long axis fore and aft. Hung 0.16 out from the hand so its
 * 0.4 radius swings clear of the left leg.
 */
function duffel() {
  const x = -0.16;
  const r = 0.4;
  const cy = -0.8;
  const capsule = new THREE.CapsuleGeometry(r, 0.8, 4, 14).rotateX(Math.PI / 2).translate(x, cy, 0);
  const top = cy + r;
  return [
    paint(capsule, BODY),
    // The zip along the top, standing 0.02 proud of the crown.
    rounded(0.11, 0.06, 0.9, 0.025, x, top - 0.01, 0, TRIM),
    // The two straps, from the bag's top up into the fist, which is 0.16 in from the bag's centre.
    rounded(0.08, -top + 0.04, 0.07, 0.03, x / 2, top / 2, 0.16, TRIM),
    rounded(0.08, -top + 0.04, 0.07, 0.03, x / 2, top / 2, -0.16, TRIM),
    rounded(0.12, 0.08, 0.4, 0.035, 0, -0.03, 0, TRIM),
  ];
}

const BUILDERS = { suitcase, duffel };

/** One merged, coloured geometry for `kind`, with smooth normals. */
export function luggageGeometry(kind) {
  const parts = BUILDERS[kind]();
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}
