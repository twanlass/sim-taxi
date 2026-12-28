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

export const EAR = Object.freeze({ length: 1.24, x: 0, y: 0.52, z: 0.34 });
/** Where the tongue comes out, under the hood's lip and over the grille, car-local; and how long it hangs. */
export const TONGUE = Object.freeze({ x: 1.6, y: 1.15, length: 1.35 });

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
  const skin = [[0, 0.2, 0.07], [0.1, 0.27, 0.085], [0.3, 0.33, 0.08], [0.55, 0.4, 0.08], [0.75, 0.42, 0.085], [0.88, 0.36, 0.08], [0.96, 0.21, 0.06], [1, 0.01, 0.01]];
  const lining = [[0.2, 0.01, 0.01], [0.28, 0.14, 0.03], [0.5, 0.27, 0.035], [0.72, 0.31, 0.035], [0.84, 0.24, 0.03], [0.91, 0.01, 0.01]];
  return bending(join([
    paint(strap(skin, 18, EAR.length, 'y'), 'pupEar'),
    paint(strap(lining, 12, EAR.length, 'y', -side * 0.056), 'pupLining'),
  ]), EAR.length);
}

/** The tongue, with the crease down it on both faces: streaming back over the hood it is the underside that shows. */
export function dogTongueGeometry() {
  const { length } = TONGUE;
  const skin = [[0, 0.24, 0.055], [0.25, 0.28, 0.055], [0.5, 0.32, 0.055], [0.72, 0.36, 0.058], [0.87, 0.31, 0.055], [0.96, 0.18, 0.045], [1, 0.01, 0.01]];
  const crease = [[0.02, 0.01, 0.008], [0.1, 0.032, 0.012], [0.6, 0.032, 0.012], [0.8, 0.008, 0.008]];
  return bending(join([
    paint(strap(skin, 20, length, 'z'), 'dogTongue', FINISH.PAINT),
    paint(strap(crease, 14, length, 'z', 0.05), 'pupCrease'),
    paint(strap(crease, 14, length, 'z', -0.05), 'pupCrease'),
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
 * much further round the end of it is. `across` is given the way its width lies. `way` -1 for a hat facing the back of the car, on the ejector seat.
 */
export function earCurve(side, { back, out, tip }, way, [a, b, c, d], across) {
  const L = EAR.length;
  const aim = (v, k) => v.set(-Math.sin(k) * Math.cos(out) * way, -Math.cos(k) * Math.cos(out), side * Math.sin(out));
  const lift = Math.max(0, Math.min(1, back / 1.6));
  a.set(0, 0, 0);
  // Up and out of the top of the head and folded over, which is most of what says dog.
  b.set(-0.35 * lift * way, mix(0.62, 0.3, lift), side * mix(0.8, 0.9, lift)).normalize().multiplyScalar(L * 0.4);
  aim(d, back).multiplyScalar(L * 0.78).addScaledVector(b, 0.9);
  aim(c, back + tip).multiplyScalar(-L * 0.42).add(d);
  // Rolled flat as it lifts: the camera is above, and an ear edge on to it is a rabbit's.
  const roll = lift * 1.5;
  across.set(Math.cos(back) * Math.cos(roll), -Math.sin(back) * Math.cos(roll) * way, side * Math.sin(roll) * way);
}

/**
 * Where the end of the tongue is, hung down in front of the bumper and blown back: at `turn` round a pivot `px`, `py`,
 * `reach` off it, coming in `end` further round over `pull` of that, and `z` across for every `side`. It is blown over
 * the hood, but up in front of the hot rod's motor, and with the ram bar on it is out through the bar's opening and so
 * blown up in front of the bar.
 */
const HUNG = { px: 2.12, py: 1.24, turn: -1.52, reach: 0.95, end: 0, pull: 0.5, z: 0.5, bx: 2.12, by: 1.25 };
const HUNG_BAR = { ...HUNG, px: 2.44, py: 1.3, bx: 2.42, by: 1.3 };
const BLOWN = { px: 2.02, py: 1.36, turn: 2.72, reach: 1.1, end: 0.62, pull: 0.86, z: 0.62, bx: 2.3, by: 1.06 };
const BLOWN_ENGINE = { px: 2.04, py: 1.34, turn: 1.94, reach: 1, end: 0.1, pull: 0.5, z: 0.5, bx: 2.2, by: 1.08 };
const BLOWN_BAR = { px: 2.42, py: 1.32, turn: 1.74, reach: 1, end: 0.1, pull: 0.5, z: 0.5, bx: 2.5, by: 1.14 };

/**
 * The tongue's curve, car-local. `back` 0 hanging down the grille to 1 blown up and back, `side` to the right, `tip` the
 * end's own flick, `len` its stretch, `out` 0 swallowed to 1. `hood` is how far the
 * hood is sprung, radians: the tongue is thrown off it and hangs. It touches the car nowhere but where it comes out.
 */
export function tongueCurve({ back, side, tip, len, out }, bar, engine, hood, [a, b, c, d]) {
  const from = bar ? HUNG_BAR : HUNG;
  const to = bar ? BLOWN_BAR : engine ? BLOWN_ENGINE : BLOWN;
  const lie = to === BLOWN ? back * (1 - Math.min(1, Math.abs(hood) * 5)) : back;
  const at = (k) => mix(from[k], to[k], lie);
  // Swung round the pivot, down past straight ahead and over: a straight mix goes through the grille.
  const turn = at('turn') + tip * 0.3;
  const reach = at('reach') * len;
  const end = turn + at('end') + tip * 0.3;
  const across = side * at('z');
  a.set(TONGUE.x, TONGUE.y, 0);
  b.set(at('bx'), at('by'), 0);
  d.set(at('px') + Math.cos(turn) * reach, at('py') + Math.sin(turn) * reach, across);
  c.set(d.x - Math.cos(end) * reach * at('pull'), d.y - Math.sin(end) * reach * at('pull'), across * 0.5);
  if (out < 1) for (const v of [b, c, d]) v.sub(a).multiplyScalar(Math.max(0.02, out)).add(a);
}
