import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { arc, inset, skin } from './loft.js';
import { FRAMES, LEN, tongueGeometry } from './firetongue.js';

// The rocket engine (shop part `jet`, game/jet.js): a rocket sunk through the trunk the way the hot rod motor
// stands up through the hood, and the fire that comes out of it. The step up from that motor, which it needs first
// (`needs`, game/upgrades.js) and which it takes the place of: the hood shuts, in red with a rocket on it
// (`rocketHood`, streettaxi.js). A wide steel scoop there was tried and cut.
//
// The first one was a whole jet engine on pylons over the lid, and Tyler (2026-12-27) wanted it "more integrated and
// less like a giant rocket engine just strapped to a taxi", then the trunk itself in "a metal or a steel": so the back
// deck is a steel plate from shoulder to shoulder. Two meshes, both car-local before TAXI_SCALE, +x the nose: the
// mount is bolted to the lid, and the engine shakes in it about its own origin.

/** The engine's own origin, car-local: on the barrel's axis. How far back the nozzle ends from there, and its radius. */
export const JET = Object.freeze({ x: -1.3, y: 1.72, tail: 0.96, mouth: 0.45 });

// `bakeColor` recomputes the normals per face, so the curve has to be put back after it.
const paint = (g, name, finish) => {
  const out = softenNormals(setFinish(bakeColor(g, color(name)), finish), 46);
  out.deleteAttribute('uv');
  return out;
};
const join = (parts) => {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(flat, false);
  parts.forEach((p) => p.dispose());
  return g;
};
const V2 = (x, y) => new THREE.Vector2(x, y);
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
/** A ring of [radius, x] points turned about the engine's own axis; listed tail to nose they face out. */
const turned = (points, name, finish = FINISH.METAL, sides = 28) => paint(
  new THREE.LatheGeometry(points.map(([r, x]) => V2(r, x)), sides).rotateZ(-Math.PI / 2), name, finish);
const box = (w, h, d, x, y, z, name, finish = FINISH.METAL) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), name, finish);
/** Rings of [x, y, half width, half height, squareness], 2 being round, skinned into one shape. */
const loft = (rings, name) => paint(skin(rings.map(([x, y, w, h, n]) => Array.from({ length: 32 }, (_, i) => {
  const a = (i / 32) * Math.PI * 2;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return V3(x, y + h * Math.sign(s) * Math.abs(s) ** (2 / n), w * Math.sign(c) * Math.abs(c) ** (2 / n));
}))), name, FINISH.METAL);

/** The rocket: its steel cowl off the rear window, the striped barrel and the nozzle. About `JET`. */
export function jetGeometry() {
  const { tail, mouth } = JET;
  const N = (points) => points.map(([r, x]) => [r * mouth, x * mouth - tail]);
  const parts = [
    // The nozzle: a bright lip, dark petals under steel ribs, a collar, and the throat with the fire's glow at the back.
    turned(N([[1, 0], [1.08, 0.04], [1.08, 0.16], [1, 0.2]]), 'bumperChrome'),
    turned(N([[1, 0.2], [0.93, 0.45], [0.78, 0.78], [0.76, 0.95]]), 'partIron'),
    turned(N([[0.76, 0.95], [0.9, 0.98], [0.9, 1.14], [0.8, 1.2]]), 'bumperChrome'),
    turned(N([[0.5, 0.55], [0.78, 0.3], [1, 0]]), 'taxiTrim', FINISH.MATTE),
    turned(N([[0.0001, 0.55], [0.5, 0.55]]), 'locoFlameMid', FINISH.MATTE),
    // The barrel: a collar, then red with a white stripe round it, which says rocket at play size.
    turned([[0.33, -0.44], [0.44, -0.36]], 'partIron'),
    turned([[0.44, -0.36], [0.485, -0.32], [0.485, -0.2], [0.45, -0.16]], 'bumperChrome'),
    turned([[0.455, -0.2], [0.465, 0], [0.462, 0.13]], 'partRed', FINISH.PAINT),
    turned([[0.466, -0.06], [0.478, -0.05], [0.478, 0.03], [0.466, 0.04]], 'taxiSign', FINISH.PAINT),
    // The cowl, faired down over the rear window into the roof.
    loft([[0.88, 0.28, 0.42, 0.05, 2.6], [0.6, 0.24, 0.5, 0.18, 2.6], [0.35, 0.15, 0.53, 0.34, 2.4], [0.16, 0.04, 0.52, 0.45, 2.2], [0.1, 0.04, 0.48, 0.42, 2.2]], 'partSteel'),
  ];
  for (let i = 0; i < 12; i++) {
    parts.push(paint(new THREE.BoxGeometry(0.62, 0.05, 0.09).rotateZ(-0.27).translate(0.52, 0.93, 0).rotateX((i / 12) * Math.PI * 2)
      .scale(mouth, mouth, mouth).translate(-tail, 0, 0), 'partSteel', FINISH.METAL));
  }
  return join(parts);
}

const PROUD = 0.05;       // the steel over the body: clear of the trunk's checks, which stand 0.035
const DECK_FROM = -1.0;   // just behind the rear window
const DECK_LOW = 1.33;    // down the flanks to the wheel arch
/** The trunk remade: the steel deck, the saddle the rocket lies in, and two fins. Car-local. */
export function jetMountGeometry() {
  const w = 0.85 + 0.022;
  const outline = [V2(DECK_FROM, DECK_LOW), V2(DECK_FROM, 1.5 + PROUD), ...arc(-1.55, 1.37, 0.13 + PROUD, Math.PI / 2, Math.PI, 5), V2(-1.68 - PROUD, DECK_LOW)];
  const edge = [0, 1, 2, 3].map((i) => { const a = (i / 3) * Math.PI / 2; return [w - 0.068 * (1 - Math.sin(a)), 0.068 * (1 - Math.cos(a))]; });
  const rings = [...edge.map(([z, d]) => [-z, d]).reverse(), ...edge].map(([z, d]) => (d ? inset(outline, d) : outline).map((p) => V3(p.x, p.y, z)));
  const parts = [
    paint(skin(rings), 'partSteel', FINISH.METAL),
    box(0.07, 0.42, 0.8, -1.7, 1.13, 0, 'partSteel'),
    loft([[-1.0, 1.52, 0.5, 0.16, 5], [-1.03, 1.54, 0.55, 0.2, 5], [-1.6, 1.54, 0.55, 0.2, 5], [-1.64, 1.52, 0.5, 0.16, 5]], 'partIron'),
  ];
  const rivet = (x, y, z) => parts.push(paint(new THREE.SphereGeometry(0.032, 8, 6).translate(x, y, z), 'partIron', FINISH.METAL));
  for (const s of [-1, 1]) {
    for (const x of [-1.14, -1.32, -1.5]) parts.push(box(0.07, 0.24, 0.05, x, 1.63, s * 0.55, 'bumperChrome'));
    for (let i = 0; i < 4; i++) { rivet(-1.08 - i * 0.16, 1.5 + PROUD, s * 0.78); rivet(-1.08 - i * 0.17, 1.4, s * w); }
    rivet(-1.735, 1.0, s * 0.35);
    const fin = new THREE.Shape([V2(-0.98, 0), V2(-1.62, 0), V2(-1.98, 0.5), V2(-1.72, 0.5)]);
    parts.push(paint(new THREE.ExtrudeGeometry(fin, { depth: 0.08, bevelEnabled: false }).translate(0, 1.52, -0.04 + s * 0.7), 'partRed', FINISH.PAINT));
  }
  return join(parts);
}

/** Paint one of the flame's silhouettes in three colors, outermost first: the drift chain's, or the gas station's blue. */
export function tintJetFlame(geometry, inks) {
  const c = geometry.attributes.color;
  const each = c.count / LAYERS.length;
  for (let i = 0; i < c.count; i++) { const { r, g, b } = inks[Math.floor(i / each)]; c.setXYZ(i, r, g, b); }
  c.needsUpdate = true;
}

/** How long the flame is at full burn, off the nozzle, car-local. The Loco plume is 3 in the world. */
export const JET_FLAME_LEN = 4.3;
export const JET_FLAMES = FRAMES;
const FLAME_FAT = 1.12;    // times the Loco tongue's own half-width of 0.5, to come out at the nozzle's
// The Loco plume's three flat colours, (length, width) of each, and the hot core longer than the plume's is.
const LAYERS = [['locoFlameOuter', 1, 1], ['locoFlameMid', 0.8, 0.7], ['locoFlameCore', 0.58, 0.44]];

/**
 * One of the flame's silhouettes: the Loco plume's own tongue, longer and straighter, all three colours in
 * one mesh so it is one draw. Pointing down -x from the nozzle at the origin. The outer two are wound inside
 * out: only their far walls are drawn, so what is inside them is in front of them from everywhere and it
 * still reads as three flat shapes with nothing sorted and nothing see-through.
 */
export function jetFlameGeometry(frame) {
  const parts = LAYERS.map(([name, long, wide], n) => {
    const g = tongueGeometry((frame / FRAMES) * Math.PI * 2);
    g.scale((JET_FLAME_LEN / LEN) * long, FLAME_FAT * wide * 0.96, FLAME_FAT * wide * 0.96);
    g.rotateY(Math.PI);
    if (n < 2) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i += 3) {
        const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
        p.setXYZ(i, p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1));
        p.setXYZ(i + 1, x, y, z);
      }
      g.computeVertexNormals();
    }
    return bakeColor(g, color(name));
  });
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g;
}
