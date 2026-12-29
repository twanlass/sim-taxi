import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { flexible } from './flex.js';
import { FEZ, loft, through } from './rooftoys.js';

// The fez's tassel (shop part `fez`, Tyler, 2026-12-28: "moroccan fez hat"). The hat is `fezGeometry` in rooftoys.js;
// this is what swings: a cord from the middle of the top, over the edge and down the side, with a fat silk tassel on the
// end. Built straight along +x and laid to a curve every frame (geometry/flex.js). What swings it is game/fez.js.
//
// It can slide right round the edge, so it is never through the hat: a pose is which way round it hangs and how far out.

/** Its length laid straight, and how much of it hangs below the edge of the top. */
export const TASSEL = Object.freeze({ length: 1.2, hang: 0.66 });
/** Where it hangs standing still, radians round from the front of the hat over its right side; and the least it stands out, which clears the wall. */
export const TASSEL_REST = 2.2;
export const TASSEL_IN = 0.34;

const STRANDS = 9;
/** `[along 0..1, radius]` rows, `deep` the grooves between the threads. */
const turned = (rows, steps, name, deep = 0, finish = FINISH.MATTE) => softenNormals(setFinish(bakeColor(
  loft(through(rows, steps).map(([u, r]) => Array.from({ length: 54 }, (_, k) => {
    const a = (k / 54) * Math.PI * 2;
    const size = Math.max(0.004, r) * (1 + deep * Math.cos(a * STRANDS));
    return new THREE.Vector3(u * TASSEL.length, Math.cos(a) * size, Math.sin(a) * size);
  }))), color(name)), finish), 60);

/** The cord and the tassel, straight, ready for `flexTo`. */
export function tasselGeometry() {
  const parts = [
    turned([[0, 0.042], [0.3, 0.042], [0.62, 0.042]], 22, 'fezTassel'),
    // The knot, the gold wound round its neck, and the threads: fat, because at play zoom it is three pixels across.
    turned([[0.58, 0.02], [0.6, 0.08], [0.635, 0.105], [0.67, 0.085], [0.69, 0.05]], 10, 'fezTassel'),
    turned([[0.672, 0.07], [0.68, 0.1], [0.705, 0.1], [0.713, 0.07]], 6, 'partGold', 0, FINISH.PAINT),
    turned([[0.7, 0.07], [0.74, 0.12], [0.82, 0.15], [0.92, 0.17], [1, 0.185]], 12, 'fezTassel', 0.05),
  ];
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  const { position } = g.attributes;
  const u = Float32Array.from({ length: position.count }, (_, i) => Math.max(0, Math.min(1, position.getX(i) / TASSEL.length)));
  return flexible(g, (i) => u[i], (k) => k * TASSEL.length);
}

/**
 * The tassel's curve off the hat's own foot, into `[a, b, c, d]`. `yaw` is radians round from `TASSEL_REST`, `lift` radians out from
 * straight down (past a quarter turn, up), `trail` how far its end is left behind as it goes round. `across` is given the
 * way its width lies. `way` -1 for a hat facing the back of the car, on the ejector seat.
 */
export function tasselCurve({ yaw, lift, trail }, way, [a, b, c, d], across) {
  const round = TASSEL_REST + yaw + (way < 0 ? Math.PI : 0);
  const [x, z] = [Math.cos(round), Math.sin(round)];
  const edge = FEZ.top + 0.09;
  const reach = edge + Math.sin(lift) * TASSEL.hang;
  const end = FEZ.high - Math.cos(lift) * TASSEL.hang;
  // The end comes in steeper than the whole leans, so it droops.
  const droop = lift * 0.8;
  const pull = TASSEL.hang * 0.75;
  a.set(0, FEZ.high + 0.05, 0);
  b.set(x * edge * 0.9, FEZ.high + 0.21 + 0.08 * Math.sin(lift), z * edge * 0.9);
  d.set(x * reach - z * trail, end, z * reach + x * trail);
  c.set(x * (reach - Math.sin(droop) * pull) - z * trail * 0.3, end + Math.cos(droop) * pull, z * (reach - Math.sin(droop) * pull) + x * trail * 0.3);
  across.set(-z, 0, x);
}

/** Standing about, `clock` seconds in and `since` seconds after it was dropped on. */
export function fezIdle(clock, since = Infinity) {
  // Flung up while it falls, then down and once round the edge as it lands.
  const left = since < 0 ? 1 : Math.exp(-3.2 * Math.min(since, 9));
  const swing = since < 0 ? 1 : Math.exp(-4 * Math.min(since, 9)) * Math.abs(Math.cos(9 * Math.min(since, 9)));
  return { yaw: -2.6 * left + 0.09 * Math.sin(clock * 1.5), lift: TASSEL_IN + 1.7 * swing + 0.03 + 0.03 * Math.sin(clock * 2.1), trail: 0.04 * Math.sin(clock * 1.5 - 0.8) };
}
