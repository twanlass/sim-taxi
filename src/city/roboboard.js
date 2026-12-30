import * as THREE from 'three';
import { propMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { fleetParts, fleetWheels } from '../geometry/robofleet.js';
import { lettering } from '../geometry/lettering.js';
import { DRAWN_W, edgeTube, field, glowBoard, lit } from './glowboard.js';

// The robo-taxi company's billboard: AUTO MATE, with one of its own cars parked on the word.
//
// Tyler, 2026-12-29: "Let's feature one of the taxis. Have its shape break the rect silhouette of the
// billboard. Give the board some glow." The car is the street's Blade (geometry/robofleet.js), not a
// picture of one, so it stands out over the top and the right end of the board and is lit by the same
// sun as the cars below it. The board went dark for the glow: a neon edge on white paper, at noon,
// does not read as lit. The word replaced MONDAY, which was Story mode's.
//
// The face, the tube and the light on the roof are city/glowboard.js's.

/** `?robotaxiad=classic`: the paper poster, MONDAY under a teal band, with its lamps. */
export const ROBOTAXI_AD_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('robotaxiad') === 'classic';

const WORD = 'AUTO MATE';
const CAR_SCALE = 1.7;
/** How deep the car is kept, of its own width: whole, it hung a car's width out over the street. */
const CAR_DEPTH = 0.42;
const CAR_AT = [0.95, 2.05, 0.4];
const WORD_W = 7.2;
const WORD_Y = 0.86;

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

  return glowBoard({
    body: car.body,
    bodyMaterial: propMaterial({ smooth: true }),
    face: [field(w, h, k, color('boardField'), color('boardNight'), [0.4, 1.7]), lit(word, color('roboLit'))],
    neon: [...car.lamps, ...edgeTube(w, h, color('roboGlow'))],
    spill: 'boardSpill',
    w, place, anchor, drop,
  });
}
