import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { lettering } from '../geometry/lettering.js';
import { DRAWN_W, edgeTube, field, glowBoard, lit } from './glowboard.js';

// The action movie's billboard: NO BRAKES 2, ONLY IN THEATERS, its hero standing on the board and not
// looking back at the explosion.
//
// Tyler picked it from eleven looks on 2026-12-29 and asked to "dial down the explosion / out of frame
// elements", so the blast stays inside the board's width and nothing flies out of it. It took Dub
// Burger's place: the drive-through advertises itself from its own roof.
//
// The hero and the red of the blast are unlit with their shading baked in. The board faces away from
// the sun, and lit by it they came out grey.

/** `?moviead=classic`: Dub Burger's paper poster, with its lamps. */
export const MOVIE_AD_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('moviead') === 'classic';

const HERO_SCALE = 0.8;
/** The blast is drawn wide and pulled in to this, across and up. */
const BLAST = [0.62, 0.66];
/** Where the baked light comes from: over the viewer's left shoulder. */
const LIGHT = new THREE.Vector3(-0.45, 0.8, 0.4).normalize();

const ball = (r, x, y, z, [sx, sy, sz] = [1, 1, 1]) => new THREE.SphereGeometry(r, 14, 10).scale(sx, sy, sz).translate(x, y, z);
const box = (w, h, d, x, y, z, lean = 0) => new THREE.BoxGeometry(w, h, d).rotateZ(lean).translate(x, y, z);

/** `geometry` in `col`, shaded by its own normals. */
function shaded(geometry, col) {
  const g = geometry.toNonIndexed();
  const n = g.attributes.normal.clone();
  lit(g, col);
  const c = g.attributes.color;
  const v = new THREE.Vector3();
  for (let i = 0; i < c.count; i++) {
    const d = v.fromBufferAttribute(n, i).dot(LIGHT);
    const f = 0.62 + 0.42 * Math.max(0, d) + 0.12 * d;
    c.setXYZ(i, c.getX(i) * f, c.getY(i) * f, c.getZ(i) * f);
  }
  return g;
}

/** One layer of the fireball: `n` lobes round half an oval, and a disc behind them to fill it. */
function lobes(n, rx, ry, r, z, seed) {
  let s = seed;
  const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const out = [ball(1, 0, ry * 0.3, z - 0.05, [rx * 0.95, ry * 0.85, 0.3])];
  for (let i = 0; i < n; i++) {
    const a = Math.PI * (i + 0.5) / n;
    const size = r * (0.8 + rand() * 0.45);
    out.push(ball(size, Math.cos(a) * rx, Math.sin(a) * ry * (0.9 + rand() * 0.2), z, [1, 1, 0.35]));
  }
  return out.map((g) => g.scale(...BLAST, 1));
}

/** The hero, feet at the origin: suit, open collar, sunglasses. */
function hero() {
  const [coat, dark, skin] = [color('heroCoat'), color('heroDark'), color('heroSkin')];
  const parts = [
    [box(1.12, 1.25, 0.5, 0, 1.78, 0.08), coat],
    [box(0.36, 1.1, 0.06, 0, 1.86, 0.34), color('heroShirt')],
    [box(0.62, 0.68, 0.5, 0, 2.78, 0.1), skin],
    [ball(0.4, 0, 3.1, 0.06, [0.95, 0.5, 0.8]), color('heroHair')],
    [box(0.7, 0.2, 0.1, 0, 2.86, 0.37), dark],
    [box(0.3, 0.07, 0.04, 0.04, 2.6, 0.37), color('heroMouth')],
  ];
  for (const s of [-1, 1]) {
    parts.push(
      [box(0.36, 1.25, 0.34, s * 0.36, 0.6, 0.07 - s * 0.05, s * 0.2), dark],
      [box(0.62, 0.22, 0.45, s * 0.54, 0.11, 0.11 - s * 0.05), dark],
      [box(0.32, 1.3, 0.34, s * 0.8, 1.72, 0.08, s * 0.28), coat],
      [ball(0.2, s * 0.99, 1.02, 0.1), skin],
    );
  }
  return parts.map(([g, col]) => shaded(g, col).scale(HERO_SCALE, HERO_SCALE, HERO_SCALE));
}

/** The movie's board, for `createBillboard`: the same arguments and meshes as `createRoboFace`. */
export function createMovieFace(w, h, { place, anchor, drop }) {
  const k = w / DRAWN_W;
  /** Onto the board's top edge, at the board's own scale. */
  const onTop = (g) => g.scale(k, k, k).translate(0, h, 0);
  const layer = (paint, col, ...shape) => lobes(...shape).map((g) => onTop(paint(g, color(col))));
  const word = (text, cap, max, y, col) => lit(lettering(text, cap, max).translate(0, y, 0.05).scale(k, k, k), color(col));
  return glowBoard({
    body: [
      ...layer(shaded, 'movieBlastRim', 9, 3.5, 2.75, 0.85, -1.5, 5),
      ...layer(shaded, 'movieBlastRed', 8, 2.85, 2.2, 0.72, -1.15, 9),
      ...hero().map(onTop),
    ],
    bodyMaterial: unlitMaterial({ vertexColors: true }),
    face: [
      field(w, h, k, color('movieField'), color('movieNight'), [0, 3.2]),
      word('NO BRAKES 2', 1.75, 7.1, 1.95, 'movieTitle'),
      word('ONLY IN THEATERS', 0.56, 6.7, 0.6, 'movieLine'),
    ],
    neon: [
      ...layer(lit, 'movieBlastOrange', 7, 2.15, 1.65, 0.6, -0.85, 21),
      ...layer(lit, 'movieBlastCore', 6, 1.35, 1.1, 0.45, -0.6, 33),
      ...edgeTube(w, h, color('movieNeon')),
    ],
    spill: 'movieSpill',
    w, place, anchor, drop,
  });
}
