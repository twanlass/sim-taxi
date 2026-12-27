import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { flexible } from './flex.js';
import { loft, oval, through } from './rooftoys.js';

// The dog (shop part `dog`, Tyler, 2026-12-27: "a hat w/ Dog ears and maybe a dog tongue from the hood").
// The hat is `dogCapGeometry` in rooftoys.js; this is what flaps: two ears sewn to it, and the tongue out
// from under the hood. Each is built straight along +x and bent to a curve every frame (geometry/flex.js).
//
// What moves them is game/dog.js. Here a pose turns into four points, with no scene in it, so the app's port
// (native Game/Dog.swift) can be the same sums.

export const EAR = Object.freeze({ length: 1.34, x: -0.06, y: 0.43, z: 0.43 });
/** Where the tongue comes out, under the hood's lip and over the grille, car-local; and how long it hangs. */
export const TONGUE = Object.freeze({ x: 1.6, y: 1.15, length: 1.2, hang: 0.9 });

const paint = (g, name, finish = FINISH.MATTE) => softenNormals(setFinish(bakeColor(g, color(name)), finish), 60);
const join = (parts) => { const g = mergeGeometries(parts, false); parts.forEach((p) => p.dispose()); return g; };
/** A long flat thing down +x: `[along, half across, half thick]` rows, `across` 'y' or 'z', shifted `off` through its thickness. */
const strap = (rows, steps, length, across, off = 0) => loft(through(rows, steps).map(([u, wide, thick]) => {
  const w = Math.max(0.004, wide);
  const t = Math.max(0.003, thick);
  return across === 'y' ? oval(u * length, 0, w, t, 14).map((v) => v.setZ(v.z + off)) : oval(u * length, off, t, w, 14);
}));
const bending = (g, length) => {
  const { position } = g.attributes;
  const u = Float32Array.from({ length: position.count }, (_, i) => Math.max(0, Math.min(1, position.getX(i) / length)));
  return flexible(g, (i) => u[i], (k) => k * length);
};

/** One ear, `side` +1 the hat's right: a long leaf, brown outside and pink in, broad and heavy at the end. */
export function dogEarGeometry(side) {
  const skin = [[0, 0.13, 0.06], [0.12, 0.2, 0.075], [0.32, 0.27, 0.07], [0.55, 0.325, 0.07], [0.75, 0.33, 0.075], [0.9, 0.24, 0.07], [0.97, 0.13, 0.05], [1, 0.01, 0.01]];
  const lining = [[0.12, 0.01, 0.01], [0.2, 0.1, 0.03], [0.45, 0.2, 0.035], [0.7, 0.225, 0.035], [0.84, 0.15, 0.03], [0.9, 0.01, 0.01]];
  return bending(join([
    paint(strap(skin, 18, EAR.length, 'y'), 'pupEar'),
    paint(strap(lining, 12, EAR.length, 'y', -side * 0.05), 'pupLining'),
  ]), EAR.length);
}

/** The tongue, with the crease down it on both faces: streaming back over the hood it is the underside that shows. */
export function dogTongueGeometry() {
  const { length } = TONGUE;
  const skin = [[0, 0.2, 0.05], [0.25, 0.215, 0.05], [0.5, 0.235, 0.05], [0.72, 0.26, 0.052], [0.88, 0.22, 0.05], [0.965, 0.12, 0.04], [1, 0.01, 0.01]];
  const crease = [[0.02, 0.01, 0.008], [0.1, 0.026, 0.012], [0.6, 0.026, 0.012], [0.8, 0.008, 0.008]];
  return bending(join([
    paint(strap(skin, 20, length, 'z'), 'dogTongue', FINISH.PAINT),
    paint(strap(crease, 14, length, 'z', 0.046), 'pupCrease'),
    paint(strap(crease, 14, length, 'z', -0.046), 'pupCrease'),
  ]), length);
}

/** Breaths a second. */
export const PANT = 2.6;
/** Sitting still, `clock` seconds in: ears down, tongue out and panting. The garage's, and what a stopped taxi settles into. */
export function dogIdle(clock, out = 1) {
  const breath = Math.sin(clock * Math.PI * 2 * PANT);
  // An ear goes now and then, as they do.
  const twitch = Math.max(0, Math.sin(clock * 1.3) - 0.9) * 10 * Math.sin(clock * 34);
  return {
    ears: [{ back: 0.1, out: 0.12 + 0.02 * breath, tip: 0.1 }, { back: 0.1 + 0.16 * twitch, out: 0.12 - 0.02 * breath + 0.1 * Math.abs(twitch), tip: 0.1 }],
    tongue: { back: 0.02 + 0.012 * breath, side: 0.34, tip: -0.12 * breath, len: 1 + 0.12 * breath, out },
  };
}

const mix = (a, b, t) => a + (b - a) * t;

/**
 * An ear's curve, off its own root, into `[a, b, c, d]`. `side` is the hat's side, +1 right. `back` is radians
 * from hanging straight down to straight out behind (past that, up), `out` away from the head, and `tip` how
 * much further round the end of it is. `way` -1 for a hat facing the back of the car, on the ejector seat.
 */
export function earCurve(side, { back, out, tip }, way, [a, b, c, d]) {
  const L = EAR.length;
  const aim = (v, k) => v.set(-Math.sin(k) * Math.cos(out) * way, -Math.cos(k) * Math.cos(out), side * Math.sin(out));
  const lift = Math.max(0, Math.min(1, back / 1.6));
  a.set(0, 0, 0);
  // It leaves the hat sideways and folds over, and never quite along z, where a strap has no up (flexTo).
  b.set(-0.6 * lift * way, mix(-0.3, 0.22, lift), side * mix(0.8, 0.5, lift)).normalize().multiplyScalar(L * mix(0.36, 0.27, lift));
  aim(d, back).multiplyScalar(L * 0.82).addScaledVector(b, mix(0.82, 0.62, lift));
  aim(c, back + tip).multiplyScalar(-L * 0.36).add(d);
}

/**
 * The tongue's curve, car-local. `back` 0 hanging down the grille to 1 blown up and back over the hood, `side`
 * to the right, `tip` the end's own flick, `len` its stretch, `out` 0 swallowed to 1. Over the ram bar's rail
 * with a `bar` on, and round the motor with an `engine`.
 */
export function tongueCurve({ back, side, tip, len, out }, bar, engine, [a, b, c, d]) {
  const hung = 1 - back;
  // Swung round a pivot in front of the lip, down past straight ahead and over: a straight mix goes through the grille.
  const turn = mix(-1.48, 2.62, back);
  const reach = mix(TONGUE.hang, engine ? 0.86 : 1.02, back) * len;
  const px = TONGUE.x + 0.33 + (bar ? 0.34 * hung : 0);
  const py = TONGUE.y + 0.1 + (bar ? 0.12 : 0) * hung + 0.1 * back;
  a.set(TONGUE.x, TONGUE.y, 0);
  d.set(px + Math.cos(turn) * reach, py + Math.sin(turn) * reach, side * mix(0.5, engine ? 0.95 : 0.62, back));
  const end = turn + tip + 0.3 * back;
  c.set(-Math.cos(end), -Math.sin(end), 0).multiplyScalar(reach * 0.5).add(d);
  c.z = d.z * mix(0.45, engine ? 0.95 : 0.6, back);
  b.set(TONGUE.x + 0.36 + (bar ? 0.3 * hung : 0), TONGUE.y + 0.12 * back + (bar ? 0.2 * hung : 0), side * 0.08);
  if (out < 1) for (const v of [b, c, d]) v.sub(a).multiplyScalar(Math.max(0.02, out)).add(a);
}
