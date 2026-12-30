import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial, stampEntry, unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { fleetParts, fleetWheels } from '../geometry/robofleet.js';
import { lettering } from '../geometry/lettering.js';

// The robo-taxi company's billboard: AUTO MATE, with one of its own cars parked on the word.
//
// Tyler, 2026-12-29: "Let's feature one of the taxis. Have its shape break the rect silhouette of the
// billboard. Give the board some glow." The car is the street's Blade (geometry/robofleet.js), not a
// picture of one, so it stands out over the top and the right end of the board and is lit by the same
// sun as the cars below it. The board went dark for the glow: a neon edge on white paper, at noon,
// does not read as lit. The word replaced MONDAY, which was Story mode's.
//
// Everything is geometry and vertex colour, no canvas: the native app cannot draw a canvas texture
// it has not been handed, and the headless tools see the whole board.
//
// Built in the board's own frame, foot at the origin and facing +Z, and stood on its roof by
// `createBillboard` (city/billboard.js), which owns the steel.

/** `?robotaxiad=classic`: the paper poster, MONDAY under a teal band, with its lamps. */
export const ROBOTAXI_AD_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('robotaxiad') === 'classic';

const WORD = 'AUTO MATE';
/** The board the numbers below are for. A narrower one scales them all down together. */
const DRAWN_W = 8;
const CAR_SCALE = 1.7;
/** How deep the car is kept, of its own width: whole, it hung a car's width out over the street. */
const CAR_DEPTH = 0.42;
const CAR_AT = [0.95, 2.05, 0.4];
const WORD_W = 7.2;
const WORD_Y = 0.86;
const TUBE_R = 0.07;

/** Position and colour only, which is all an unlit part needs. */
function lit(geometry, paint) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
  const at = typeof paint === 'function' ? paint : () => paint;
  const p = g.attributes.position;
  const rgb = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = at(p.getX(i), p.getY(i));
    rgb[i * 3] = c.r; rgb[i * 3 + 1] = c.g; rgb[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return g;
}

/** The neon tube round the board's edge. */
function edgeTube(w, h) {
  const corners = [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]];
  return corners.flatMap(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4];
    const run = new THREE.CylinderGeometry(TUBE_R, TUBE_R, Math.hypot(bx - ax, by - ay), 8, 1, true);
    if (ay === by) run.rotateZ(Math.PI / 2);
    run.translate((ax + bx) / 2, (ay + by) / 2, 0.04);
    return [run, new THREE.SphereGeometry(TUBE_R, 8, 6).translate(ax, ay, 0.04)].map((g) => lit(g, color('roboGlow')));
  });
}

/** The board's face, lit from inside: teal behind the car, night at the ends. */
function field(w, h, k) {
  const [near, far] = [color('boardField'), color('boardNight')];
  const c = new THREE.Color();
  return lit(new THREE.PlaneGeometry(w, h, 28, 12).translate(0, h / 2, 0.012), (x, y) => {
    const d = Math.hypot((x - 0.4 * k) / (4 * k), (y - 1.7 * k) / (2.4 * k));
    return c.copy(far).lerp(near, Math.exp(-d * d * 1.6));
  });
}

/** A Blade standing still: what the sun lights, and what lights itself. */
function blade(place) {
  const spec = fleetParts('blade');
  const wheels = spec.wheels.flatMap(([x, r]) => [-1, 1].map((s) => fleetWheels(r).translate(x, r, s * spec.track)));
  const body = [...spec.parts, ...wheels];
  for (const g of body) g.deleteAttribute('aFinish');
  const { fin } = spec;
  const lamps = [
    ...spec.strips.map((g) => lit(g, color('roboGlow'))),
    ...spec.tails.map((g) => lit(g, color('roboTail'))),
    lit(fin.lamp.translate(fin.foot.x, fin.foot.y + fin.half, 0), color('roboGlow')),
    // Its sign in the board's own type. The street car's strokes are drawn for a few pixels.
    lit(lettering('TAXI', 0.31).translate(fin.foot.x + 0.05, fin.foot.y + fin.half, 0.16), color('roboInk')),
  ];
  for (const g of [...body, ...lamps]) g.applyMatrix4(place);
  return { body, lamps };
}

/** What the tubes throw on the roof below, `drop` under the board's foot: additive, gone by its rim. */
function spillPool(w, drop) {
  const glow = color('boardSpill');
  const c = new THREE.Color();
  return lit(new THREE.RingGeometry(0, 1, 40, 8), (x, y) => c.copy(glow).multiplyScalar(Math.max(0, 1 - Math.hypot(x, y)) ** 1.7))
    .scale(w * 0.56, w * 0.5, 1).rotateX(-Math.PI / 2).translate(0, 0.04 - drop, 0.2);
}

/**
 * The board's face and its car, for a `w` by `h` board. `place` stands a geometry on the roof, `anchor`
 * is the tower's, for the entrance wave, and `drop` is how far below the board's foot the deck is.
 */
export function createRoboFace(w, h, { place, anchor, drop }) {
  const k = w / DRAWN_W;
  const car = blade(new THREE.Matrix4().makeTranslation(...CAR_AT.map((v, i) => (i < 2 ? v * k : v)))
    .scale(new THREE.Vector3(1, 1, CAR_DEPTH).multiplyScalar(CAR_SCALE * k)));
  const word = lettering(WORD, 1);
  word.computeBoundingBox();
  const cap = Math.min(1.12, WORD_W / (word.boundingBox.max.x - word.boundingBox.min.x)) * k;
  word.scale(cap, cap, 1).translate(0, WORD_Y * k, 0.05);

  const mesh = (parts, material, name) => {
    const g = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    place(g);
    const m = new THREE.Mesh(stampEntry(g, anchor.x, anchor.z, anchor.rand), material);
    m.name = name;
    return m;
  };
  const body = mesh(car.body, propMaterial({ smooth: true }), 'billboard-car');
  body.castShadow = true;
  body.receiveShadow = true;
  const face = mesh([field(w, h, k), lit(word, color('roboLit'))], unlitMaterial({ vertexColors: true }), 'billboard-face');
  const neon = mesh([...car.lamps, ...edgeTube(w, h)], unlitMaterial({ vertexColors: true }), 'billboard-neon');
  const spill = mesh([spillPool(w, drop)], unlitMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }), 'billboard-spill');
  spill.renderOrder = 1;
  // Light on the deck, not a surface (city/billboard.js says the same of the lamps' beams).
  spill.userData.zfight = false;
  return { body, face, neon, spill };
}
