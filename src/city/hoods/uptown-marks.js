import * as THREE from 'three';
import { propMaterial } from '../../util/geo.js';
import { jitterColor } from '../../palette.js';
import { benchParts } from '../props.js';
import {
  archPane, awning, ball, bx, c, cyl, dome, fb, figure, floorDisc, floorRing, globeLamp, hedge, makeKit, paint, pane,
  planter, prism, rod, showCar, taper, topiary, windowGrid, word, wordWidth,
} from './uptown-kit.js';

// Uptown's set pieces: a whole block each, one a city.
//
//   hotel     the Grand: a porte-cochère the taxi drives under, flags, a doorman
//   fountain  a plaza round a three-tier fountain, with a lap of road round it
//   store     the Emporium: a corner rotunda with a clock, a revolving door, display windows
//   museum    a colonnade up a flight of steps, a mobile turning out front
//   opera     a drum under a copper dome, a lit marquee wrapped round it
//   mansion   walled, gated, a fountain drive and a parterre
//   showroom  a glass pavilion with a car on a turntable, and a ramp up its side
//   tower     a glass tower with a tree on every other balcony and a garden on top
//
// Each returns `{ group, update?, anchors }`; the anchors are world positions of the things a game
// hook would want (the lane under the canopy, the gates, the ramp), described in docs/hoods/uptown.md.

const HALF = 6.75;       // the block's half-width, kerb to kerb
const LOT = 6.45;        // the lot slab, 0.3 in from the kerb as the cinema's forecourt is

/** The lot: a slab of plaza stone over the pavement, sunk so only its top shows. */
function lot(k, col = c('paveLight'), mat = 'paving') {
  k.addM(mat, bx(-LOT, LOT, -0.04, 0, -LOT, LOT, col));
}

/** Put a part built facing +Z at the origin onto a drum: `r` out from (x, z), turned by `a` (0 = +Z, π/2 = +X). */
function onDrum(geo, x, z, r, a) {
  geo.translate(0, 0, r);
  geo.rotateY(a);
  geo.translate(x, 0, z);
  return geo;
}

/**
 * A flag on a mast: a mover whose cloth ripples. Hung from local (x, y, z), flying toward +x.
 * The cloth is a thin box, not a sheet: a closed solid has no back face for flat shading to light
 * the wrong way round (CLAUDE.md).
 */
function flag(k, x, y, z, col, { w = 1.4, h = 0.85, phase = 0, stripe = null } = {}) {
  const cloth = new THREE.BoxGeometry(w, h, 0.05, 8, 1, 1);
  cloth.translate(w / 2, -h / 2, 0);
  const parts = [paint(cloth, col)];
  if (stripe) {
    const band = new THREE.BoxGeometry(w, h * 0.3, 0.07, 8, 1, 1);
    band.translate(w / 2, -h / 2, 0);
    parts.push(paint(band, stripe));
  }
  const mesh = k.mover(parts, x, y, z, { tag: 'flag' });
  const pos = mesh.geometry.attributes.position;
  const rest = pos.array.slice();
  let t = phase;
  k.onUpdate((dt) => {
    t += dt;
    for (let i = 0; i < pos.count; i++) {
      const u = rest[i * 3];
      pos.array[i * 3 + 2] = rest[i * 3 + 2] + Math.sin(u * 4.2 - t * 6.5) * 0.16 * (u / w);
      pos.array[i * 3 + 1] = rest[i * 3 + 1] - (u / w) * 0.12 + Math.sin(u * 2.1 - t * 4.0) * 0.04 * (u / w);
    }
    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  });
  return mesh;
}

/** A mast with a gold ball on it. */
const mast = (x, z, y0, y1) => [cyl(x, z, y0, y1, 0.05, c('chrome'), { seg: 6 }), ball(x, y1 + 0.08, z, 0.11, c('gold'), { seg: 8 })];

/** Letters standing on a roof, lit, with a dark frame behind them so they read against the sky. */
function roofSign(k, face, text, at, u, y, pixel, col, { board = false } = {}) {
  const wide = word(face, text, at, u, y + pixel * 2.5, pixel, c(col), 0.16);
  k.lit(wide);
  const w = wordWidth(text, pixel) / 2 + 0.3;
  // A dark board behind the letters, where what is behind them is as pale as they are.
  if (board) k.add(fb(face, at - 0.07, 0.04, u - w + 0.05, u + w - 0.05, y - 0.02, y + pixel * 5 + 0.25, c('awnBlack')));
  // Two rails and a post every so often, behind the letters.
  for (const yy of [y + 0.1, y + pixel * 5 - 0.1]) k.add(fb(face, at - 0.08, 0.07, u - w, u + w, yy - 0.05, yy + 0.05, c('iron')));
  for (let p = -w; p <= w + 0.01; p += (2 * w) / 6) k.add(fb(face, at - 0.14, 0.08, u + p - 0.05, u + p + 0.05, y - 0.5, y + pixel * 5, c('iron')));
}

// --- 1. The Grand Hotel --------------------------------------------------------------------------

export function createHotel(block, rng) {
  const k = makeKit(block, rng, 'uptown-hotel');
  lot(k);
  const stone = jitterColor(c('limestone'), rng, { l: 0.015 });
  const trim = c('limestoneLight');
  const H = 6.9;
  const zf = 1.1;                      // the main front
  const E = 5.9;
  // The drive: in off the −X road, under the canopy, out onto the +X road.
  const lane = { z0: 2.95, z1: 5.75 };
  k.addM('asphalt', bx(-HALF, HALF, 0, 0.015, lane.z0, lane.z1, c('drive')));
  k.add(bx(-HALF, HALF, 0.015, 0.03, lane.z0 - 0.12, lane.z0, c('paveDark')), bx(-HALF, HALF, 0.015, 0.03, lane.z1, lane.z1 + 0.12, c('paveDark')));

  // Arrows on the drive, so it reads as a way through and not a forecourt.
  for (const x of [-5.3, 4.5]) {
    for (const s of [-1, 1]) {
      const g = new THREE.BoxGeometry(0.9, 0.012, 0.16);
      g.rotateY(s * 0.7);
      g.translate(x, 0.024, (lane.z0 + lane.z1) / 2 + s * 0.3);
      k.add(paint(g, c('paveLight')));
    }
  }
  // The body, and a pavilion at each end standing forward and a little taller.
  k.addM('ashlar', bx(-E, E, 0, H, -E, zf, stone));
  for (const s of [-1, 1]) {
    k.addM('ashlar', bx(s * 3.7, s * (E + 0.04), 0, H + 0.5, -E - 0.04, zf + 0.85, stone));
    k.add(bx(s * 3.6, s * (E + 0.14), H + 0.5, H + 0.75, -E - 0.14, zf + 0.95, trim));
    k.addM('seam', taper(Math.min(s * 3.7, s * E), Math.max(s * 3.7, s * E), H + 0.75, H + 2.3, -E, zf + 0.85, 0.55, 0.9, c('copper')));
  }
  k.add(bx(-3.7, 3.7, H, H + 0.25, -E - 0.1, zf + 0.12, trim));
  k.addM('seam', taper(-3.7, 3.7, H + 0.25, H + 1.55, -E, zf, 0, 0.75, c('copper')));
  // A rusticated ground floor: a darker band with a string course over it.
  k.addM('ashlar', bx(-3.7, 3.7, 0, 2.5, zf, zf + 0.08, c('limestoneDark')));
  k.add(bx(-3.72, 3.72, 2.5, 2.66, zf, zf + 0.16, trim));
  // Windows: arched and lit along the ground floor, three floors of tall ones above.
  for (const u of [-2.9, -1.75, 1.75, 2.9]) k.lit(archPane('z', zf + 0.11, u, 0.55, 0.75, 1.7, c('glowWarm')));
  k.windows(windowGrid('z', zf, -3.5, 3.5, 3.05, 3, rng, { cols: 5, w: 0.62, h: 0.95, pitch: 1.3, sill: trim, lit: 0.28 }));
  for (const s of [-1, 1]) {
    const a = s < 0 ? -E + 0.2 : 3.9;
    k.windows(windowGrid('z', zf + 0.85, a, a + 1.9, 0.6, 1, rng, { cols: 2, w: 0.6, h: 1.5, arch: true, lit: 0.8, glow: c('glowWarm') }));
    k.windows(windowGrid('z', zf + 0.85, a, a + 1.9, 3.05, 3, rng, { cols: 2, w: 0.62, h: 0.95, pitch: 1.3, sill: trim, lit: 0.28 }));
  }
  k.windows(windowGrid('x', E + 0.04, -E + 0.5, zf + 0.5, 3.05, 3, rng, { cols: 5, w: 0.62, h: 0.95, pitch: 1.3, sill: trim, lit: 0.28 }));
  k.windows(windowGrid('x', E + 0.04, -E + 0.5, zf + 0.5, 0.6, 1, rng, { cols: 5, w: 0.7, h: 1.5, arch: true, lit: 0.8, glow: c('glowWarm') }));
  k.add(awning('x', E + 0.04, -E + 0.5, zf + 0.5, 2.55, 0.6, 0.3, [c('awnBurgundy'), c('awnCream')], { stripe: 0.7 }));
  // Dormers in the copper.
  for (const u of [-2.6, -0.9, 0.9, 2.6]) {
    k.add(bx(u - 0.32, u + 0.32, H + 0.3, H + 1.0, zf - 0.62, zf - 0.1, trim));
    k.lit(pane('z', zf - 0.07, u - 0.2, u + 0.2, H + 0.42, H + 0.9, c('glowWindow')));
  }
  // The name on the roof.
  roofSign(k, 'z', 'GRAND', -0.6, 0, H + 1.75, 0.27, 'glowGold');

  // The entrance: brass doors, lit, a red carpet out to the kerb of the drive.
  k.add(fb('z', zf + 0.08, 0.1, -1.15, 1.15, 0, 2.35, c('brass')));
  for (const u of [-0.56, 0.56]) k.lit(pane('z', zf + 0.19, u - 0.42, u + 0.42, 0.12, 2.1, c('glowWarm')));
  k.add(bx(-0.95, 0.95, 0, 0.03, zf + 0.18, lane.z0 - 0.12, c('carpet')));
  for (const s of [-1, 1]) {
    k.add(bx(s * 0.95 - 0.05, s * 0.95 + 0.05, 0.03, 0.045, zf + 0.18, lane.z0 - 0.12, c('carpetEdge')));
    for (const z of [zf + 0.55, lane.z0 - 0.35]) k.add(cyl(s * 1.2, z, 0, 0.85, 0.05, c('brass'), { seg: 6 }), ball(s * 1.2, 0.9, z, 0.09, c('gold'), { seg: 6 }));
    k.add(rod('z', zf + 0.55, lane.z0 - 0.35, 0.72, s * 1.2, 0.045, c('rope'), 5));
    k.add(planter(s * 2.0, zf + 0.75, 0, 0.8, 0.5), topiary(s * 2.0, zf + 0.75, 0.5, 'tiers', 0.75));
  }
  // The doorman, hailing; a luggage cart beside him.
  k.add(figure(1.45, lane.z0 - 0.5, 0, { coat: c('livery'), hat: c('hat') }));
  k.add(bx(1.19, 1.71, 1.18, 1.24, lane.z0 - 0.69, lane.z0 - 0.31, c('liveryTrim')));
  const cartX = -1.75;
  const cartZ = lane.z0 - 0.75;
  k.add(bx(cartX - 0.5, cartX + 0.5, 0.18, 0.26, cartZ - 0.32, cartZ + 0.32, c('brass')),
    bx(cartX - 0.42, cartX + 0.1, 0.26, 0.66, cartZ - 0.26, cartZ + 0.26, c('luggage')),
    bx(cartX - 0.38, cartX + 0.3, 0.66, 0.92, cartZ - 0.22, cartZ + 0.2, c('luggageB')),
    bx(cartX + 0.14, cartX + 0.44, 0.26, 0.56, cartZ - 0.2, cartZ + 0.2, c('carpet')));
  for (const s of [-1, 1]) k.add(cyl(cartX + s * 0.47, cartZ, 0.26, 1.75, 0.03, c('gold'), { seg: 5 }));
  k.add(rod('x', cartX - 0.47, cartX + 0.47, 1.75, cartZ, 0.03, c('gold'), 5));

  // The porte-cochère: a glass-topped canopy on brass posts, out over the drive.
  const can = { x: 3.1, z0: zf + 0.16, z1: lane.z1 + 0.5, y: 3.05 };
  k.add(bx(-can.x, can.x, can.y, can.y + 0.4, can.z1 - 0.22, can.z1, c('awnBurgundy')),
    bx(-can.x, -can.x + 0.22, can.y, can.y + 0.4, can.z0, can.z1, c('awnBurgundy')),
    bx(can.x - 0.22, can.x, can.y, can.y + 0.4, can.z0, can.z1, c('awnBurgundy')),
    bx(-can.x - 0.05, can.x + 0.05, can.y + 0.4, can.y + 0.5, can.z1 - 0.27, can.z1 + 0.05, c('gold')),
    bx(-can.x - 0.05, -can.x + 0.27, can.y + 0.4, can.y + 0.5, can.z0, can.z1 + 0.05, c('gold')),
    bx(can.x - 0.27, can.x + 0.05, can.y + 0.4, can.y + 0.5, can.z0, can.z1 + 0.05, c('gold')));
  for (let u = -can.x + 1.24; u < can.x - 0.5; u += 1.24) k.add(bx(u - 0.05, u + 0.05, can.y + 0.14, can.y + 0.26, can.z0, can.z1 - 0.2, c('brass')));
  k.sheet(bx(-can.x + 0.22, can.x - 0.22, can.y + 0.26, can.y + 0.3, can.z0, can.z1 - 0.22, c('glassSheet')));
  for (const s of [-1, 1]) k.add(cyl(s * (can.x - 0.2), can.z1 - 0.2, 0, can.y, 0.11, c('brass'), { seg: 8 }), cyl(s * (can.x - 0.2), can.z1 - 0.2, 0, 0.35, 0.2, c('granite'), { seg: 8 }));
  // Bulbs along the canopy's two seen edges.
  for (let u = -can.x + 0.25; u <= can.x - 0.2; u += 0.5) k.lit(bx(u - 0.08, u + 0.08, can.y + 0.12, can.y + 0.28, can.z1, can.z1 + 0.05, c('glowWarm')));
  for (let z = can.z0 + 0.3; z <= can.z1 - 0.2; z += 0.5) k.lit(bx(can.x, can.x + 0.05, can.y + 0.12, can.y + 0.28, z - 0.08, z + 0.08, c('glowWarm')));
  // Flags over the canopy's front edge.
  const flags = [['flagRed', 'flagCream'], ['flagGold', null], ['flagBlue', 'flagCream']];
  flags.forEach(([col, stripe], i) => {
    const x = (i - 1) * 2.1 - 0.5;
    k.add(mast(x, can.z1 - 0.11, can.y + 0.5, can.y + 3.0));
    flag(k, x + 0.05, can.y + 2.95, can.z1 - 0.11, c(col), { phase: i * 1.7, stripe: stripe && c(stripe), w: 1.7, h: 1.0 });
  });
  // Lamps at the two mouths of the drive, hedges along the front.
  for (const s of [-1, 1]) {
    const lamp = globeLamp(s * 5.6, lane.z0 - 0.5, 0, { h: 2.4, twin: true, axis: 'z' });
    k.add(lamp.post, hedge(s * 3.5, s * 5.2, 0, 0.55, zf + 0.95, zf + 1.45)); k.lit(lamp.globe);
  }
  return k.finish({
    // The lane under the canopy: enter at one end, leave at the other, along x.
    lane: { ...k.at(0, (lane.z0 + lane.z1) / 2), x0: k.cx - HALF, x1: k.cx + HALF, w: lane.z1 - lane.z0, clear: can.y },
    door: k.at(0, zf + 0.2),
    doorman: k.at(1.45, lane.z0 - 0.5),
  });
}

// --- 2. The fountain plaza -----------------------------------------------------------------------

export function createFountain(block, rng) {
  const k = makeKit(block, rng, 'uptown-fountain');
  lot(k);
  // The paving: rings of stone out from the basin, and a lap of darker setts the taxi can drive.
  k.add(floorDisc(0, 0.012, 0, 6.2, c('paveMid'), 40), floorRing(0, 0.024, 0, 3.25, 4.75, c('drive'), 40),
    floorRing(0, 0.036, 0, 3.25, 3.4, c('paveRose'), 40), floorRing(0, 0.036, 0, 4.6, 4.75, c('paveRose'), 40));
  // The four ways in, off the middle of each side.
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    k.add(bx(dx ? Math.min(dx * 4.7, dx * HALF) : -1.35, dx ? Math.max(dx * 4.7, dx * HALF) : 1.35, 0.03, 0.045,
      dz ? Math.min(dz * 4.7, dz * HALF) : -1.35, dz ? Math.max(dz * 4.7, dz * HALF) : 1.35, c('drive')));
  }

  // The fountain: three bowls, water in each (the shared water shader), veils between them.
  const marble = c('marble');
  const torus = (R, tube, y, col) => { const g = new THREE.TorusGeometry(R, tube, 6, 28); g.rotateX(Math.PI / 2); g.translate(0, y, 0); return paint(g, col); };
  k.add(cyl(0, 0, 0, 0.36, 3.0, marble, { seg: 36 }), torus(2.86, 0.2, 0.42, marble), cyl(0, 0, 0, 0.16, 3.2, c('marbleVein'), { seg: 36 }));
  k.water(0, 0, 0.4, 2.74);
  k.add(cyl(0, 0, 0.36, 1.35, 0.5, marble, { top: 0.32, seg: 12 }), cyl(0, 0, 1.3, 1.72, 0.45, marble, { top: 1.5, seg: 20 }), torus(1.44, 0.1, 1.74, marble));
  k.water(0, 0, 1.76, 1.38);
  k.add(cyl(0, 0, 1.7, 2.55, 0.3, marble, { top: 0.2, seg: 10 }), cyl(0, 0, 2.5, 2.8, 0.25, marble, { top: 0.82, seg: 16 }), torus(0.78, 0.07, 2.82, marble));
  k.water(0, 0, 2.84, 0.74);
  k.add(cyl(0, 0, 2.8, 3.3, 0.14, c('bronze'), { top: 0.08, seg: 8 }), ball(0, 3.42, 0, 0.17, c('gold'), { seg: 10 }));
  const veil = (r, y0, y1) => { const g = new THREE.CylinderGeometry(r, r * 1.04, y1 - y0, 20, 1, true); g.translate(0, (y0 + y1) / 2, 0); return paint(g, c('dropPale')); };
  k.sheet(veil(0.84, 1.78, 2.78), veil(1.52, 0.42, 1.7));

  // The jets: beads of water thrown from the top bowl out into the basin, and one spout straight up.
  const JETS = 10;
  const BEADS = 5;
  const SPOUT = 6;
  const bead = paint(new THREE.OctahedronGeometry(0.11, 0), c('dropPale'));
  const beads = new THREE.InstancedMesh(bead, propMaterial({ smooth: true }), JETS * BEADS + SPOUT);
  beads.position.set(k.cx, k.base, k.cz);
  beads.frustumCulled = false;          // a moving InstancedMesh (CLAUDE.md)
  beads.name = 'uptown-fountain-jets';
  k.extra(beads);
  const m = new THREE.Matrix4();
  let clock = rng.range(0, 3);
  k.onUpdate((dt) => {
    clock += dt;
    let n = 0;
    for (let j = 0; j < JETS; j++) {
      const a = (j / JETS) * Math.PI * 2;
      for (let i = 0; i < BEADS; i++) {
        const t = (clock * 0.85 + i / BEADS + j * 0.137) % 1;
        const r = 0.5 + 1.75 * t;
        const y = 2.9 + 1.7 * t - 4.1 * t * t;
        const s = 0.7 + 0.6 * t;
        m.makeScale(s, s, s).setPosition(Math.sin(a) * r, y, Math.cos(a) * r);
        beads.setMatrixAt(n++, m);
      }
    }
    for (let i = 0; i < SPOUT; i++) {
      const t = (clock * 0.7 + i / SPOUT) % 1;
      m.makeScale(0.9, 0.9, 0.9).setPosition(Math.sin(i * 2.4) * 0.07, 3.5 + 4.4 * t * (1 - t), Math.cos(i * 2.4) * 0.07);
      beads.setMatrixAt(n++, m);
    }
    beads.instanceMatrix.needsUpdate = true;
  });

  // A ring of clipped trees in planters, two a corner, a bench between each pair looking in.
  for (let q = 0; q < 4; q++) {
    const mid = Math.PI / 4 + (q * Math.PI) / 2;
    for (const off of [-0.3, 0.3]) {
      const a = mid + off;
      const x = Math.sin(a) * 5.75;
      const z = Math.cos(a) * 5.75;
      k.add(planter(x, z, 0, 1.0, 0.5, c('granite')));
      k.tree(x, z, { y: 0.5, height: rng.range(2.5, 2.9), trunk: 0.36 });
    }
    k.add(benchParts(Math.sin(mid) * 5.35, Math.cos(mid) * 5.35, 0.03, mid + Math.PI, rng));
    // A flower bed out in the corner.
    const bxm = Math.sin(mid) * 7.9;
    const bzm = Math.cos(mid) * 7.9;
    k.add(cyl(bxm, bzm, 0, 0.3, 0.75, c('granite'), { seg: 10 }), cyl(bxm, bzm, 0.3, 0.36, 0.62, c('soil'), { seg: 10 }));
    for (let f = 0; f < 6; f++) {
      const fa = (f / 6) * Math.PI * 2;
      k.add(ball(bxm + Math.sin(fa) * 0.36, 0.45, bzm + Math.cos(fa) * 0.36, 0.17, c(rng.pick(['bloomRose', 'bloomWhite', 'bloomGold'])), { seg: 6 }));
    }
    k.add(topiary(bxm, bzm, 0.34, 'ball', 0.5));
  }
  // Twin globes either side of each way in.
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (const s of [-1, 1]) {
      const lamp = globeLamp(dx * 6.0 + (dz ? s * 1.75 : 0), dz * 6.0 + (dx ? s * 1.75 : 0), 0, { h: 2.3, twin: true, axis: dx ? 'x' : 'z' });
      k.add(lamp.post); k.lit(lamp.globe);
    }
  }
  return k.finish({
    fountain: { ...k.at(0, 0), r: 3.06 },
    // The lap: a ring of setts between the basin and the trees, entered off the middle of any side.
    lap: { ...k.at(0, 0), r: 4.0, w: 1.5 },
    mouths: [k.at(HALF, 0), k.at(-HALF, 0), k.at(0, HALF), k.at(0, -HALF)],
  });
}

// --- 3. The department store ---------------------------------------------------------------------

export function createStore(block, rng) {
  const k = makeKit(block, rng, 'uptown-store');
  lot(k);
  const E = 5.9;
  const H = 6.3;
  const stone = jitterColor(c('cream'), rng, { l: 0.015 });
  const trim = c('limestoneLight');
  const R = 2.15;                      // the corner rotunda
  const rc = E - R + 0.35;             // its centre, on the +X +Z corner
  k.addM('ashlar', bx(-E, E, 0, H, -E, E, stone));
  k.add(bx(-E - 0.12, E + 0.12, H, H + 0.3, -E - 0.12, E + 0.12, trim));
  k.addM('roof', bx(-E + 0.25, E - 0.25, H + 0.3, H + 0.36, -E + 0.25, E - 0.25, c('roofDeck')));
  k.add(bx(-E, E + 0.06, 2.75, 2.95, -E, E + 0.06, trim));
  // The rotunda: a drum on the corner, a copper dome, a gold lantern, a flag.
  k.addM('ashlar', cyl(rc, rc, 0, H + 1.3, R, stone, { seg: 24 }));
  k.add(cyl(rc, rc, H + 1.3, H + 1.6, R + 0.14, trim, { seg: 24 }), cyl(rc, rc, 2.75, 2.95, R + 0.07, trim, { seg: 24 }));
  k.addM('seam', dome(rc, H + 1.6, rc, R - 0.05, 1.9, c('copper'), 24));
  k.add(cyl(rc, rc, H + 3.4, H + 3.95, 0.3, c('gold'), { seg: 8 }), dome(rc, H + 3.95, rc, 0.32, 0.3, c('gold'), 8), mast(rc, rc, H + 4.2, H + 6.0));
  flag(k, rc + 0.05, H + 5.95, rc, c('awnGreen'), { stripe: c('flagGold'), w: 1.5 });
  // The clock, on the diagonal the camera looks down.
  const clockFace = (r, y, col, out) => onDrum(paint(new THREE.CircleGeometry(r, 20).translate(0, y, 0), col), rc, rc, R + out, Math.PI / 4);
  k.add(clockFace(0.78, H + 0.35, c('gold'), 0.03));
  k.lit(clockFace(0.66, H + 0.35, c('glowWhite'), 0.05));
  const hand = (len, turn) => { const g = new THREE.BoxGeometry(0.09, len, 0.03); g.translate(0, len / 2, 0); g.rotateZ(turn); g.translate(0, H + 0.35, 0); return onDrum(paint(g, c('iron')), rc, rc, R + 0.08, Math.PI / 4); };
  k.add(hand(0.5, -0.6), hand(0.34, 1.9));
  // Tall arched windows round the drum's upper floors.
  for (const a of [-0.45, 0.17, 1.4, 2.02]) {
    k.lit(onDrum(archPane('z', 0, 0, 3.3, 0.8, 2.3, c('glowWarm')), rc, rc, R + 0.03, a));
  }
  k.lit(onDrum(archPane('z', 0, 0, 3.3, 0.8, 2.0, c('glowWarm')), rc, rc, R + 0.03, Math.PI / 4));

  // The revolving door, in a brass drum at the foot of the rotunda: the wings turn.
  const dr = R + 0.25;
  const door = { x: rc + Math.SQRT1_2 * dr, z: rc + Math.SQRT1_2 * dr };
  k.add(cyl(door.x, door.z, 0, 0.06, 0.95, c('brass'), { seg: 16 }), cyl(door.x, door.z, 2.3, 2.6, 0.98, c('brass'), { seg: 16 }),
    cyl(door.x, door.z, 2.6, 2.7, 0.7, c('gold'), { seg: 16 }));
  for (const s of [-1, 1]) {
    const a = Math.PI / 4 + s * 1.35;
    k.add(cyl(door.x + Math.sin(a) * 0.9, door.z + Math.cos(a) * 0.9, 0, 2.3, 0.06, c('brass'), { seg: 6 }));
  }
  const drum = new THREE.CylinderGeometry(0.9, 0.9, 2.24, 16, 1, true);
  drum.translate(door.x, 1.18, door.z);
  k.sheet(paint(drum, c('glassSheet')));
  const wings = k.mover([
    bx(-0.82, 0.82, 0.06, 2.28, -0.035, 0.035, c('glassSky')), bx(-0.035, 0.035, 0.06, 2.28, -0.82, 0.82, c('glassSky')),
    bx(-0.84, 0.84, 1.0, 1.1, -0.05, 0.05, c('brass')), bx(-0.05, 0.05, 1.0, 1.1, -0.84, 0.84, c('brass')),
    cyl(0, 0, 0.06, 2.3, 0.07, c('gold'), { seg: 6 }),
  ], door.x, 0, door.z, { tag: 'revolving-door' });
  k.onUpdate((dt) => { wings.rotation.y += dt * 1.6; });
  k.add(onDrum(bx(-0.7, 0.7, 0, 0.03, 0, 1.4, c('carpet')), door.x, door.z, 0.6, Math.PI / 4));

  // Both street fronts: display windows under striped awnings, and two floors of arches over them.
  for (const face of ['z', 'x']) {
    const bays = 4;
    const u1 = rc - R - 0.1;
    const w = (u1 + E - 0.3) / bays;
    k.add(fb(face, E, 0.08, -E + 0.15, u1, 0, 0.45, c('granite')));
    for (let i = 0; i < bays; i++) {
      const a = -E + 0.3 + i * w;
      k.lit(pane(face, E + 0.03, a + 0.18, a + w - 0.18, 0.45, 2.2, c('glowShop')));
      k.add(fb(face, E, 0.12, a - 0.14, a + 0.14, 0, 2.75, trim));
      k.add(awning(face, E, a + 0.1, a + w - 0.1, 2.68, 0.66, 0.3, [c('awnGreen'), c('awnCream')], { stripe: 0.42 }));
      // What is in the window: a mannequin or two against the light.
      for (const off of [0.32, 0.68]) {
        const col = c(rng.pick(['awnBurgundy', 'awnNavy', 'gold', 'awnBlack', 'carpet']));
        const u = a + w * off;
        k.add(fb(face, E + 0.03, 0.03, u - 0.17, u + 0.17, 0.62, 1.5, col), fb(face, E + 0.03, 0.03, u - 0.09, u + 0.09, 1.55, 1.78, col));
      }
      for (const [y, h] of [[3.25, 1.3], [4.95, 1.0]]) {
        const on = rng.chance(0.55);
        const g = y < 4 ? archPane(face, E + 0.03, a + w / 2, y, w - 0.9, h, c(on ? 'glowWindow' : 'glassDark'))
          : pane(face, E + 0.03, a + 0.45, a + w - 0.45, y, y + h, c(on ? 'glowWindow' : 'glassDark'));
        if (on) k.lit(g); else k.add(g);
        k.add(fb(face, E, 0.1, a + w / 2 - 0.04, a + w / 2 + 0.04, y, y + h - (y < 4 ? 0.2 : 0), trim));
      }
      // A pilaster between bays, the full height.
      k.add(fb(face, E, 0.1, a - 0.12, a + 0.12, 2.95, H, trim));
    }
    k.add(fb(face, E, 0.1, u1 - 0.12, u1 + 0.05, 0, H, trim));
  }
  // The name on the roof, to both streets.
  roofSign(k, 'z', 'EMPORIUM', E - 0.5, -2.3, H + 0.85, 0.17, 'glowGold', { board: true });
  // The atrium's skylight down the middle of the roof, lit from below, and the plant behind it.
  k.add(bx(-4.3, 1.9, H + 0.36, H + 0.6, -2.3, 0.9, c('iron')));
  k.lit(prism('x', [[-2.15, H + 0.6], [0.75, H + 0.6], [-0.7, H + 1.5]], -4.15, 1.75, c('glowBlue')));
  for (let x = -4.2; x <= 1.81; x += 1.2) k.add(prism('x', [[-2.25, H + 0.6], [0.85, H + 0.6], [-0.7, H + 1.58]], x - 0.05, x + 0.05, c('iron')));
  k.add(bx(-4.6, -2.4, H + 0.36, H + 1.3, -5.2, -3.6, c('lead')), bx(-1.2, 0.4, H + 0.36, H + 0.9, -5.0, -3.8, c('slateDark')));
  k.add(mast(-E + 0.5, E - 0.5, H + 0.3, H + 2.6));
  flag(k, -E + 0.55, H + 2.55, E - 0.5, c('flagRed'), { stripe: c('flagCream'), phase: 2.1, w: 1.2, h: 0.75 });
  return k.finish({ door: k.at(door.x, door.z), doorOut: k.at(door.x + 1.2, door.z + 1.2) });
}

// --- 4. The art museum ---------------------------------------------------------------------------

export function createMuseum(block, rng) {
  const k = makeKit(block, rng, 'uptown-museum');
  lot(k);
  const marble = jitterColor(c('marble'), rng, { l: 0.015 });
  const trim = c('limestoneLight');
  const P = 1.2;                        // the podium the galleries stand on
  const H = 5.3;
  const zf = 0.9;                       // the gallery front
  const zc = 2.9;                       // the front of the portico floor
  const sw = 3.5;                       // half the steps' width
  k.addM('ashlar', bx(-5.8, 5.8, 0, P, -5.9, zf + 0.25, c('granite')));
  k.addM('ashlar', bx(-5.6, 5.6, P, H, -5.8, zf, marble));
  k.add(bx(-5.72, 5.72, H, H + 0.3, -5.9, zf + 0.12, trim));
  k.addM('seam', taper(-5.6, 5.6, H + 0.3, H + 1.2, -5.8, zf, 1.6, 1.6, c('slate')));
  // A glass lantern over the central hall.
  k.add(cyl(0, -2.5, H + 1.0, H + 1.5, 1.75, trim, { seg: 20 }));
  k.lit(dome(0, H + 1.5, -2.5, 1.6, 1.15, c('glowBlue'), 20));
  k.add(ball(0, H + 2.72, -2.5, 0.14, c('gold'), { seg: 8 }));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    k.add(onDrum(bx(-0.04, 0.04, H + 1.5, H + 2.0, -0.02, 0.04, c('iron')), 0, -2.5, 1.6, a));
  }
  // The portico: its floor, six columns, an entablature with the name, a pediment.
  k.addM('ashlar', bx(-sw - 0.5, sw + 0.5, 0, P, zf + 0.25, zc, c('limestoneDark')));
  const cols = 6;
  for (let i = 0; i < cols; i++) {
    const x = -3.3 + (i * 6.6) / (cols - 1);
    k.add(bx(x - 0.36, x + 0.36, P, P + 0.2, zc - 0.78, zc - 0.06, trim), cyl(x, zc - 0.42, P + 0.2, H - 0.75, 0.28, marble, { top: 0.23, seg: 12 }),
      bx(x - 0.34, x + 0.34, H - 0.75, H - 0.55, zc - 0.76, zc - 0.08, trim));
  }
  k.add(bx(-3.85, 3.85, H - 0.55, H + 0.35, zf, zc, marble), bx(-3.95, 3.95, H + 0.35, H + 0.5, zf, zc + 0.1, trim));
  k.add(prism('z', [[-3.95, H + 0.5], [3.95, H + 0.5], [0, H + 1.9]], zf + 0.1, zc + 0.1, marble));
  k.add(prism('z', [[-2.9, H + 0.62], [2.9, H + 0.62], [0, H + 1.62]], zc + 0.1, zc + 0.14, c('limestoneDark')));
  k.lit(word('z', 'MUSEUM', zc, 0, H - 0.1, 0.12, c('glowGold'), 0.06));
  // The front wall behind the columns: bronze doors, lit, and three banners.
  k.add(fb('z', zf, 0.08, -0.8, 0.8, P, P + 2.6, c('bronze')));
  k.lit(pane('z', zf + 0.09, -0.6, 0.6, P + 0.15, P + 2.3, c('glowWarm')));
  [['bannerA', -2.0], ['bannerC', 2.0]].forEach(([col, x]) => {
    k.add(fb('z', zf, 0.06, x - 0.5, x + 0.5, P + 0.5, H - 0.9, c(col)), fb('z', zf + 0.06, 0.02, x - 0.3, x + 0.3, P + 1.9, P + 2.5, c('flagCream')));
  });
  // The wings either side of the portico, and the long +X side: blind arches with lit glass.
  for (const s of [-1, 1]) {
    k.lit(archPane('z', zf + 0.03, s * 4.75, P + 0.6, 1.0, 2.9, c('glowWarm')));
    k.add(fb('z', zf, 0.12, s * 4.75 - 0.72, s * 4.75 - 0.58, P, H, trim), fb('z', zf, 0.12, s * 4.75 + 0.58, s * 4.75 + 0.72, P, H, trim));
  }
  for (let i = 0; i < 4; i++) {
    const u = -4.9 + i * 1.65;
    k.lit(archPane('x', 5.63, u, P + 0.6, 0.95, 2.9, c(i % 2 ? 'glowWarm' : 'glowBlue')));
    k.add(fb('x', 5.6, 0.12, u - 0.9, u - 0.74, P, H, trim));
  }
  k.add(fb('x', 5.6, 0.12, 0.7, 0.86, P, H, trim));
  // The steps: six of them, the full width of the portico, between two cheek blocks.
  const STEPS = 6;
  const run = 0.42;
  for (let s = 0; s < STEPS; s++) {
    k.add(bx(-sw, sw, 0, P - (s + 1) * (P / (STEPS + 1)), zc + s * run, zc + (s + 1) * run, c(s % 2 ? 'limestone' : 'limestoneLight')));
  }
  const z1 = zc + STEPS * run;
  for (const s of [-1, 1]) {
    k.addM('ashlar', bx(s * sw, s * (sw + 1.0), 0, P + 0.25, zc - 0.02, z1 + 0.2, c('limestoneDark')));
    // A bronze on each cheek: a lion, more or less.
    const x = s * (sw + 0.5);
    k.add(bx(x - 0.3, x + 0.3, P + 0.25, P + 0.75, zc + 0.5, z1 - 0.3, c('bronze')), bx(x - 0.24, x + 0.24, P + 0.7, P + 1.25, z1 - 0.85, z1 - 0.25, c('bronze')),
      bx(x - 0.18, x + 0.18, P + 0.25, P + 0.5, z1 - 0.3, z1 + 0.05, c('bronze')));
  }
  // Lawn either side of the steps, and the two pieces out front.
  for (const s of [-1, 1]) k.addM('lawn', bx(s * (sw + 1.15), s * 6.3, 0, 0.05, zf + 0.4, 6.3, c('lawn')));
  // On −X: a bronze ring standing on a plinth.
  k.add(bx(-5.9, -4.9, 0.05, 0.5, 3.7, 4.7, c('granite')));
  const ring = new THREE.TorusGeometry(0.95, 0.17, 8, 24);
  ring.rotateY(Math.PI / 4);
  ring.translate(-5.4, 1.6, 4.2);
  k.add(paint(ring, c('gold')));
  // On +X: the mobile. A mast, and two arms of coloured plates turning against each other.
  const mx = 5.45;
  const mz = 4.4;
  k.add(bx(mx - 0.5, mx + 0.5, 0.05, 0.35, mz - 0.5, mz + 0.5, c('granite')), cyl(mx, mz, 0.35, 4.6, 0.09, c('mobileBlack'), { seg: 6 }));
  // Plates big enough to be a colour at play zoom (0.7 across is five pixels).
  const plate = (x, y, r, col, tilt) => { const g = new THREE.CylinderGeometry(r, r, 0.07, 5); g.rotateZ(tilt); g.translate(x, y, 0); return paint(g, col); };
  const low = k.mover([
    bx(-1.5, 1.1, -0.05, 0.05, -0.05, 0.05, c('mobileBlack')), bx(-1.55, -1.45, -0.75, 0, -0.05, 0.05, c('mobileBlack')), bx(1.05, 1.15, -0.4, 0, -0.05, 0.05, c('mobileBlack')),
    plate(-1.5, -1.05, 0.72, c('mobileRed'), 0.5), plate(1.1, -0.7, 0.55, c('mobileYellow'), -0.6),
  ], mx, 4.1, mz, { tag: 'mobile-low' });
  const high = k.mover([
    bx(-0.9, 1.3, -0.05, 0.05, -0.05, 0.05, c('mobileBlack')), bx(1.25, 1.35, -0.5, 0, -0.05, 0.05, c('mobileBlack')), bx(-0.95, -0.85, 0, 0.45, -0.05, 0.05, c('mobileBlack')),
    plate(1.3, -0.8, 0.6, c('mobileBlue'), 0.4), plate(-0.9, 0.7, 0.45, c('mobileRed'), 1.1),
  ], mx, 4.6, mz, { tag: 'mobile-high' });
  high.rotation.y = 1.2;
  k.onUpdate((dt) => { low.rotation.y += dt * 0.55; high.rotation.y -= dt * 0.9; });
  return k.finish({
    // The steps climb P over this run, going −Z; the cheeks are P + 0.25 tall blocks either side.
    steps: { ...k.at(0, (zc + z1) / 2), x0: k.cx - sw, x1: k.cx + sw, z0: k.cz + zc, z1: k.cz + z1, rise: P },
    door: k.at(0, zf),
    mobile: k.at(mx, mz),
  });
}

// --- 5. The opera house --------------------------------------------------------------------------

export function createOpera(block, rng) {
  const k = makeKit(block, rng, 'uptown-opera');
  lot(k, c('paveMid'));
  const stone = jitterColor(c('limestoneLight'), rng, { l: 0.015 });
  const trim = c('limestone');
  const R = 4.5;
  const oz = -0.9;                      // the drum's centre
  const ox = -0.9;
  const H = 5.6;
  // The fly tower behind, in dark brick with a copper cap and the name on top of it.
  k.addM('brick', bx(-5.9, 3.2, 0, 8.4, -5.9, -2.6, c('brickDeep')));
  k.add(bx(-6.0, 3.3, 8.4, 8.7, -6.0, -2.5, c('copperDark')));
  roofSign(k, 'z', 'OPERA', -2.9, -1.35, 9.2, 0.26, 'glowPink');
  // The drum and its dome.
  k.addM('ashlar', cyl(ox, oz, 0, H, R, stone, { seg: 32 }));
  k.add(cyl(ox, oz, H, H + 0.35, R + 0.15, trim, { seg: 32 }), cyl(ox, oz, 2.95, 3.1, R + 0.06, trim, { seg: 32 }));
  k.addM('seam', dome(ox, H + 0.35, oz, R - 0.2, 2.0, c('copper'), 28));
  k.add(cyl(ox, oz, H + 2.25, H + 2.8, 0.4, c('gold'), { seg: 8 }), ball(ox, H + 2.95, oz, 0.2, c('gold'), { seg: 8 }));
  // Tall arched windows round the front of the drum, lit; gold figures on the cornice between them.
  const A0 = -0.35;
  const A1 = Math.PI / 2 + 0.35;
  const N = 7;
  for (let i = 0; i < N; i++) {
    const a = A0 + ((i + 0.5) / N) * (A1 - A0);
    k.lit(onDrum(archPane('z', 0, 0, 3.35, 0.95, 1.9, c('glowWarm')), ox, oz, R + 0.03, a));
    if (i > 0) {
      const b = A0 + (i / N) * (A1 - A0);
      k.add(onDrum(bx(-0.13, 0.13, 3.1, H, 0, 0.1, trim), ox, oz, R, b));
      k.add(onDrum(bx(-0.16, 0.16, H + 0.35, H + 1.0, -0.4, -0.08, c('gold')), ox, oz, R, b), onDrum(ball(0, H + 1.12, -0.24, 0.14, c('gold'), { seg: 6 }), ox, oz, R, b));
    }
  }
  // The marquee: a canopy wrapped round the front, its edge a band of light with bulbs chasing on it.
  const M = { r0: R, r1: R + 1.25, y: 2.45, h: 0.55 };
  const arc = (r0, r1, y, col) => { const g = new THREE.RingGeometry(r0, r1, 24, 1, A0 - Math.PI / 2, A1 - A0); g.rotateX(-Math.PI / 2); g.translate(ox, y, oz); return paint(g, col); };
  const band = (r, y0, y1, col) => { const g = new THREE.CylinderGeometry(r, r, y1 - y0, 24, 1, true, A0, A1 - A0); g.translate(ox, (y0 + y1) / 2, oz); return paint(g, col); };
  k.add(arc(M.r0, M.r1 + 0.06, M.y + M.h + 0.06, c('awnBurgundy')), band(M.r1 + 0.06, M.y + M.h - 0.02, M.y + M.h + 0.06, c('gold')), band(M.r1 + 0.04, M.y - 0.06, M.y, c('gold')));
  k.lit(band(M.r1, M.y, M.y + M.h, c('glowWarm')));
  // The canopy's two ends, where the band stops.
  for (const a of [A0, A1]) k.add(onDrum(bx(-0.04, 0.04, M.y, M.y + M.h + 0.06, 0, 1.31, c('awnBurgundy')), ox, oz, R, a));
  const PHASES = 3;
  const bulbCount = 36;
  const chase = Array.from({ length: PHASES }, (_, phase) => {
    const set = [];
    for (let i = phase; i < bulbCount; i += PHASES) {
      const a = A0 + ((i + 0.5) / bulbCount) * (A1 - A0);
      set.push(onDrum(bx(-0.09, 0.09, M.y + M.h + 0.08, M.y + M.h + 0.26, -0.09, 0.09, c('glowGold')), ox, oz, M.r1 - 0.05, a));
    }
    // World-space geometry on an identity mesh, as the cinema's chase is: it takes turns being
    // visible rather than moving, so it is static to the city (and stamped for the entrance wave).
    const mesh = k.mover(set, 0, 0, 0, { glow: true, tag: `bulbs-${phase}` });
    mesh.geometry.translate(k.cx, k.base, k.cz);
    mesh.position.set(0, 0, 0);
    return mesh;
  });
  let clock = 0;
  k.onUpdate((dt) => {
    clock += dt;
    const dark = Math.floor(clock / 0.14) % PHASES;
    chase.forEach((mesh, phase) => { mesh.visible = phase !== dark; });
  });
  // Doors under the marquee, on the corner the camera faces; posters either side; a carpet out.
  const mid = Math.PI / 4;
  for (const off of [-0.2, 0, 0.2]) {
    k.add(onDrum(bx(-0.4, 0.4, 0, 2.2, 0, 0.07, c('brass')), ox, oz, R, mid + off));
    k.lit(onDrum(pane('z', 0.09, -0.28, 0.28, 0.15, 1.95, c('glowWarm')), ox, oz, R, mid + off));
  }
  for (const off of [-0.52, -0.4, 0.4, 0.52]) {
    k.add(onDrum(bx(-0.24, 0.24, 0.6, 2.0, 0, 0.06, c('gold')), ox, oz, R, mid + off));
    k.lit(onDrum(pane('z', 0.08, -0.18, 0.18, 0.68, 1.92, c(rng.pick(['glowPink', 'glowBlue', 'glowRed']))), ox, oz, R, mid + off));
  }
  k.add(onDrum(bx(-1.0, 1.0, 0, 0.03, 0.05, 4.3, c('carpet')), ox, oz, R, mid));
  for (const s of [-1, 1]) {
    k.add(onDrum(bx(s * 1.0 - 0.05, s * 1.0 + 0.05, 0.03, 0.045, 0.05, 4.3, c('carpetEdge')), ox, oz, R, mid));
    for (const d of [1.6, 3.0, 4.1]) {
      k.add(onDrum(cyl(s * 1.25, d, 0, 0.85, 0.05, c('brass'), { seg: 6 }), ox, oz, R, mid), onDrum(ball(s * 1.25, 0.9, d, 0.09, c('gold'), { seg: 6 }), ox, oz, R, mid));
    }
    k.add(onDrum(rod('z', 1.6, 4.1, 0.72, s * 1.25, 0.045, c('rope'), 5), ox, oz, R, mid));
  }
  // Two curved steps the whole way round the front.
  k.add(band(R + 1.7, 0, 0.12, c('limestoneDark')), arc(R, R + 1.7, 0.12, c('limestoneDark')));
  // Lamps and planted urns out on the corner.
  for (const a of [A0 + 0.25, mid - 0.42, mid + 0.42, A1 - 0.25]) {
    const lamp = globeLamp(ox + Math.sin(a) * (R + 2.2), oz + Math.cos(a) * (R + 2.2), 0, { h: 2.5, twin: true, axis: Math.abs(a - mid) < 0.5 ? 'x' : 'z' });
    k.add(lamp.post); k.lit(lamp.globe);
  }
  k.add(planter(5.7, -5.2, 0, 0.9, 0.5), topiary(5.7, -5.2, 0.5, 'cone', 0.8), planter(-5.2, 5.7, 0, 0.9, 0.5), topiary(-5.2, 5.7, 0.5, 'cone', 0.8));
  // The stage door side: a plain wing on +X of the fly tower.
  k.addM('brick', bx(3.2, 5.6, 0, 3.4, -5.9, -3.4, c('brick')));
  k.add(bx(3.1, 5.7, 3.4, 3.6, -6.0, -3.3, c('slateDark')));
  k.windows(windowGrid('x', 5.6, -5.6, -3.7, 1.2, 1, rng, { cols: 2, w: 0.55, h: 1.1, lit: 0.6 }));
  k.windows(windowGrid('x', 3.2, -5.5, -2.9, 4.6, 2, rng, { cols: 2, w: 0.6, h: 1.0, pitch: 1.7, lit: 0.3 }));
  return k.finish({
    door: k.at(ox + Math.sin(mid) * R, oz + Math.cos(mid) * R),
    kerb: k.at(ox + Math.sin(mid) * (R + 4.3), oz + Math.cos(mid) * (R + 4.3)),
  });
}

// --- 6. The walled mansion -----------------------------------------------------------------------

export function createMansion(block, rng) {
  const k = makeKit(block, rng, 'uptown-mansion');
  k.addM('lawn', bx(-LOT, LOT, -0.04, 0, -LOT, LOT, c('lawn')));
  const W = 6.2;
  const stone = jitterColor(c('limestone'), rng, { l: 0.015 });
  const trim = c('limestoneLight');
  const gz = 2.7;                       // the +X gate's centre along z; the +Z gate's along x
  const gw = 1.55;                      // half a gateway
  // The wall: full height round the back, a dwarf wall under a clipped hedge on the two seen sides.
  const wall = (x0, x1, z0, z1, h) => { k.addM('ashlar', bx(x0, x1, 0, h, z0, z1, stone)); k.add(bx(x0 - 0.06, x1 + 0.06, h, h + 0.12, z0 - 0.06, z1 + 0.06, trim)); };
  wall(-W - 0.2, -W + 0.2, -W, W, 1.9);
  wall(-W, W, -W - 0.2, -W + 0.2, 1.9);
  for (const [a, b] of [[-W, gz - gw - 0.35], [gz + gw + 0.35, W]]) {
    wall(W - 0.2, W + 0.2, a, b, 0.7); k.add(hedge(W - 0.32, W + 0.12, 0.82, 0.85, a + 0.1, b - 0.1));
    wall(a, b, W - 0.2, W + 0.2, 0.7); k.add(hedge(a + 0.1, b - 0.1, 0.82, 0.85, W - 0.32, W + 0.12));
  }
  // The gates: stone piers with gold urns, and iron leaves that are meshes of their own on their
  // hinges, standing ajar. The game can swing them (or throw them) when the taxi comes through.
  const leaves = [];
  const leaf = (axis, hingeX, hingeZ, dir, ajar) => {
    const L = gw - 0.08;
    const parts = [bx(0, L, 0.15, 0.27, -0.04, 0.04, c('iron')), bx(0, L, 1.75, 1.87, -0.04, 0.04, c('iron')), bx(0, 0.1, 0.15, 2.1, -0.05, 0.05, c('iron')), bx(L - 0.1, L, 0.15, 2.35, -0.05, 0.05, c('iron'))];
    for (let u = 0.28; u < L - 0.15; u += 0.27) parts.push(bx(u - 0.035, u + 0.035, 0.27, 1.75 + 0.5 * (u / L), -0.03, 0.03, c('iron')), ball(u, 1.82 + 0.5 * (u / L), 0, 0.06, c('gold'), { seg: 5 }));
    parts.push(bx(L * 0.35, L * 0.75, 0.9, 1.25, -0.06, 0.06, c('gold')));
    const mesh = k.mover(parts, hingeX, 0, hingeZ, { tag: 'gate-leaf' });
    // A leaf is built along +x from its hinge; turn it to lie across its gateway, then ajar inward.
    const base = axis === 'x' ? (dir > 0 ? -Math.PI / 2 : Math.PI / 2) : (dir > 0 ? 0 : Math.PI);
    mesh.rotation.y = base + ajar;
    leaves.push({ mesh, closed: base, hinge: k.at(hingeX, hingeZ) });
  };
  const pier = (x, z) => {
    k.addM('ashlar', bx(x - 0.36, x + 0.36, 0, 2.6, z - 0.36, z + 0.36, stone));
    k.add(bx(x - 0.44, x + 0.44, 2.6, 2.78, z - 0.44, z + 0.44, trim), cyl(x, z, 2.78, 3.05, 0.14, c('gold'), { top: 0.26, seg: 8 }), ball(x, 3.2, z, 0.2, c('gold'), { seg: 8 }));
  };
  pier(W, gz - gw - 0.36); pier(W, gz + gw + 0.36); pier(gz - gw - 0.36, W); pier(gz + gw + 0.36, W);
  leaf('x', W, gz - gw, +1, -0.55); leaf('x', W, gz + gw, -1, 0.55);
  leaf('z', gz - gw, W, +1, 0.55); leaf('z', gz + gw, W, -1, -0.55);

  // The drive: gravel from one gate, round a small fountain, out of the other.
  const fx = gz;
  const fz = gz;
  k.add(floorRing(fx, 0.02, fz, 0.9, 2.75, c('gravel'), 28));
  k.add(bx(fx + 2.3, HALF, 0, 0.018, gz - gw + 0.1, gz + gw - 0.1, c('gravel')), bx(gz - gw + 0.1, gz + gw - 0.1, 0, 0.016, fz + 2.3, HALF, c('gravel')));
  const torus = (R, tube, y) => { const g = new THREE.TorusGeometry(R, tube, 6, 24); g.rotateX(Math.PI / 2); g.translate(fx, y, fz); return paint(g, c('marble')); };
  k.add(cyl(fx, fz, 0, 0.3, 1.0, c('marble'), { seg: 24 }), torus(0.92, 0.12, 0.34), cyl(fx, fz, 0.3, 1.25, 0.16, c('marble'), { seg: 8 }),
    cyl(fx, fz, 1.2, 1.4, 0.14, c('marble'), { top: 0.5, seg: 12 }), ball(fx, 1.6, fz, 0.14, c('gold'), { seg: 8 }));
  k.water(fx, fz, 0.32, 0.86);
  const veil = new THREE.CylinderGeometry(0.5, 0.56, 1.0, 14, 1, true);
  veil.translate(fx, 0.84, fz);
  k.sheet(paint(veil, c('dropPale')));
  // Topiary round the drive.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = fx + Math.sin(a) * 3.15;
    const z = fz + Math.cos(a) * 3.15;
    if (x > W - 0.7 || z > W - 0.7) continue;
    k.add(topiary(x, z, 0, i % 2 ? 'cone' : 'tiers', 0.7));
  }

  // The house: an L in the back corner, slate hips, tall chimneys, a portico facing the drive.
  const hH = 4.9;
  const main = { x0: -5.7, x1: 2.6, z0: -5.7, z1: -2.2 };
  const wing = { x0: -5.7, x1: -2.4, z0: -2.2, z1: 3.4 };
  k.addM('ashlar', bx(main.x0, main.x1, 0, hH, main.z0, main.z1, stone), bx(wing.x0, wing.x1, 0, hH - 0.5, wing.z0 - 0.02, wing.z1, stone));
  k.add(bx(main.x0 - 0.1, main.x1 + 0.1, hH, hH + 0.22, main.z0 - 0.1, main.z1 + 0.1, trim), bx(wing.x0 - 0.1, wing.x1 + 0.1, hH - 0.5, hH - 0.28, wing.z0, wing.z1 + 0.1, trim));
  k.addM('seam', taper(main.x0, main.x1, hH + 0.22, hH + 1.7, main.z0, main.z1, 1.3, 1.3, c('slate')), taper(wing.x0, wing.x1, hH - 0.28, hH + 1.1, wing.z0 - 1.2, wing.z1, 1.2, 1.2, c('slate')));
  for (const [x, z] of [[-4.6, -4.0], [1.5, -4.0], [-4.1, 2.2]]) k.add(bx(x - 0.3, x + 0.3, hH, hH + 2.5, z - 0.3, z + 0.3, c('brick')), bx(x - 0.36, x + 0.36, hH + 2.5, hH + 2.62, z - 0.36, z + 0.36, trim));
  k.windows(windowGrid('z', main.z1, wing.x1 + 0.3, main.x1 - 0.3, 0.7, 2, rng, { cols: 4, w: 0.6, h: 1.35, pitch: 2.2, sill: trim, lit: 0.55, glow: c('glowWarm') }));
  k.windows(windowGrid('x', main.x1, main.z0 + 0.4, main.z1 - 0.4, 0.7, 2, rng, { cols: 2, w: 0.6, h: 1.35, pitch: 2.2, sill: trim, lit: 0.55, glow: c('glowWarm') }));
  k.windows(windowGrid('x', wing.x1, wing.z0 + 0.4, wing.z1 - 0.4, 0.7, 2, rng, { cols: 4, w: 0.6, h: 1.3, pitch: 2.0, sill: trim, lit: 0.55, glow: c('glowWarm') }));
  k.windows(windowGrid('z', wing.z1, wing.x0 + 0.4, wing.x1 - 0.4, 0.7, 2, rng, { cols: 2, w: 0.6, h: 1.3, pitch: 2.0, sill: trim, lit: 0.55, glow: c('glowWarm') }));
  // The portico, in the angle of the L.
  const px = 0.4;
  k.add(bx(px - 1.5, px + 1.5, 0, 0.3, main.z1, main.z1 + 1.5, trim));
  for (const s of [-1.2, -0.4, 0.4, 1.2]) k.add(cyl(px + s, main.z1 + 1.2, 0.3, 3.1, 0.14, trim, { seg: 10 }));
  k.add(bx(px - 1.55, px + 1.55, 3.1, 3.4, main.z1, main.z1 + 1.5, trim), prism('z', [[px - 1.6, 3.4], [px + 1.6, 3.4], [px, 4.2]], main.z1, main.z1 + 1.55, stone));
  k.add(fb('z', main.z1, 0.06, px - 0.45, px + 0.45, 0.3, 2.4, c('awnGreen')));
  k.lit(pane('z', main.z1 + 0.07, px - 0.3, px + 0.3, 2.45, 2.8, c('glowWarm')));
  // A parterre on the lawn in front of the house, and a big tree in the far corner.
  for (const [x, z] of [[-0.4, 0.4], [-0.4, 4.6]]) {
    k.add(hedge(x - 1.3, x + 1.3, 0, 0.32, z - 1.3, z - 1.02), hedge(x - 1.3, x + 1.3, 0, 0.32, z + 1.02, z + 1.3), hedge(x - 1.3, x - 1.02, 0, 0.32, z - 1.02, z + 1.02), hedge(x + 1.02, x + 1.3, 0, 0.32, z - 1.02, z + 1.02));
    for (let f = 0; f < 5; f++) k.add(ball(x + rng.range(-0.7, 0.7), 0.2, z + rng.range(-0.7, 0.7), 0.24, c(rng.pick(['bloomRose', 'bloomWhite', 'bloomGold'])), { seg: 6, sy: 0.7 }));
    k.add(topiary(x, z, 0, 'tiers', 0.6));
  }
  k.tree(-4.4, 5.0, { height: rng.range(4.4, 5.2), trunk: 0.5 });
  k.tree(4.9, -4.6, { height: rng.range(3.6, 4.4), trunk: 0.5 });
  // The owner's car at the door.
  const car = showCar(c('carCream'));
  for (const g of car) { g.rotateY(-0.5); g.translate(1.9, 0, 0.1); }
  k.add(car);
  return k.finish({
    // Two gateways, each `w` wide between piers; the drive runs gate, round the fountain, gate.
    gates: [{ ...k.at(W, gz), axis: 'x', w: 2 * gw }, { ...k.at(gz, W), axis: 'z', w: 2 * gw }],
    leaves,
    fountain: { ...k.at(fx, fz), r: 1.05 },
    door: k.at(px, main.z1 + 1.5),
  });
}

// --- 7. The car showroom -------------------------------------------------------------------------

export function createShowroom(block, rng) {
  const k = makeKit(block, rng, 'uptown-showroom');
  lot(k, c('paveMid'));
  const P = { x0: -5.9, x1: 2.6, z0: -5.9, z1: 2.4 };   // the pavilion
  const F = 0.3;                        // its floor
  const H = 3.9;
  k.add(bx(P.x0, P.x1 + 0.3, 0, F, P.z0, P.z1 + 0.3, c('marble')));
  // Solid to the back, glass to the two streets, on thin chrome posts.
  k.addM('panel', bx(P.x0, P.x0 + 0.3, F, H, P.z0, P.z1, c('charcoal')), bx(P.x0, P.x1, F, H, P.z0, P.z0 + 0.3, c('charcoal')));
  k.sheet(pane('z', P.z1, P.x0 + 0.3, P.x1, F, H, c('glassSheet')), pane('x', P.x1, P.z0 + 0.3, P.z1, F, H, c('glassSheet')));
  for (let x = P.x0 + 0.15; x <= P.x1 + 0.01; x += (P.x1 - P.x0 - 0.15) / 3) k.add(cyl(x, P.z1, F, H, 0.07, c('chrome'), { seg: 6 }));
  for (let z = P.z0 + 0.15; z < P.z1 - 0.5; z += (P.z1 - P.z0 - 0.15) / 3) k.add(cyl(P.x1, z, F, H, 0.07, c('chrome'), { seg: 6 }));
  // The back walls inside: lit panels, so the cars stand against light.
  k.lit(pane('z', P.z0 + 0.33, P.x0 + 0.6, P.x1 - 0.3, F + 0.5, H - 0.5, c('glowShop')), pane('x', P.x0 + 0.33, P.z0 + 0.6, P.z1 - 0.3, F + 0.5, H - 0.5, c('glowShop')));
  // The roof: a thin dark slab sailing out past the glass, a gold edge, the name standing on it.
  // A frame, not a lid: the camera looks down on this block, and a solid roof hid the one thing the
  // showroom is for. So the slab is a dark border with a gold edge, and inside it glass on chrome
  // beams, with the turntable in plain sight under it.
  const R = { x0: P.x0 - 0.2, x1: P.x1 + 1.2, z0: P.z0 - 0.2, z1: P.z1 + 1.2, w: 0.85 };
  for (const [a, b, e, f] of [[R.x0, R.x1, R.z0, R.z0 + R.w], [R.x0, R.x1, R.z1 - R.w, R.z1], [R.x0, R.x0 + R.w, R.z0 + R.w, R.z1 - R.w], [R.x1 - R.w, R.x1, R.z0 + R.w, R.z1 - R.w]]) {
    k.add(bx(a, b, H, H + 0.32, e, f, c('charcoal')));
  }
  for (const [a, b, e, f] of [[R.x0 - 0.06, R.x1 + 0.06, R.z1 - 0.06, R.z1 + 0.06], [R.x1 - 0.06, R.x1 + 0.06, R.z0 - 0.06, R.z1 - 0.06]]) k.add(bx(a, b, H + 0.1, H + 0.4, e, f, c('gold')));
  for (let x = R.x0 + R.w + 1.55; x < R.x1 - R.w - 0.5; x += 1.55) k.add(bx(x - 0.06, x + 0.06, H + 0.08, H + 0.26, R.z0 + R.w, R.z1 - R.w, c('chrome')));
  for (let z = R.z0 + R.w + 1.55; z < R.z1 - R.w - 0.5; z += 1.55) k.add(bx(R.x0 + R.w, R.x1 - R.w, H + 0.1, H + 0.24, z - 0.06, z + 0.06, c('chrome')));
  k.sheet(bx(R.x0 + R.w, R.x1 - R.w, H + 0.14, H + 0.18, R.z0 + R.w, R.z1 - R.w, c('glassSheet')));
  roofSign(k, 'z', 'MOTORS', P.z1 + 0.9, (P.x0 + P.x1) / 2 + 0.4, H + 0.9, 0.22, 'glowWhite', { board: true });
  // The turntable, and the car on it, turning behind the glass.
  const T = { x: 0.1, z: -0.1, r: 1.95 };
  k.add(cyl(T.x, T.z, F, F + 0.1, T.r + 0.18, c('chrome'), { seg: 28 }));
  k.lit(floorRing(T.x, F + 0.11, T.z, T.r + 0.02, T.r + 0.16, c('glowWhite'), 28));
  const turning = k.mover([cyl(0, 0, 0, 0.12, T.r, c('charcoal'), { seg: 28 }), showCar(c('carRed')).map((g) => g.translate(0, 0.12, 0))], T.x, F + 0.1, T.z, { tag: 'turntable' });
  turning.rotation.y = 0.6;
  k.onUpdate((dt) => { turning.rotation.y += dt * 0.5; });
  // A second car at the back, and a salesman.
  const blue = showCar(c('carBlue'));
  for (const g of blue) { g.rotateY(0.35); g.translate(-3.6, F, -3.6); }
  k.add(blue, figure(-2.2, 1.2, F, { coat: c('valet'), face: 'z' }));

  // The ramp up the +X side: a display stand that is also a launch. Low end at −Z, lip at +Z.
  const ramp = { x0: 4.0, x1: 6.3, z0: -6.0, z1: 0.6, rise: 1.75 };
  k.addM('concrete', prism('x', [[ramp.z0, 0], [ramp.z1, 0], [ramp.z1, ramp.rise]], ramp.x0, ramp.x1, c('charcoal')));
  const slope = Math.atan2(ramp.rise, ramp.z1 - ramp.z0);
  const len = Math.hypot(ramp.rise, ramp.z1 - ramp.z0);
  const onRamp = (w, x, t0, t1, col, up = 0.02) => {
    const g = new THREE.BoxGeometry(w, 0.04, (t1 - t0) * len);
    g.translate(x, up, ((t0 + t1) / 2) * len);
    g.rotateX(-slope);
    g.translate(0, 0, ramp.z0);
    return paint(g, col);
  };
  const rx = (ramp.x0 + ramp.x1) / 2;
  k.add(onRamp(ramp.x1 - ramp.x0 - 0.3, rx, 0.02, 0.995, c('carpet')));
  for (const s of [-1, 1]) k.add(onRamp(0.14, rx + s * (ramp.x1 - ramp.x0 - 0.3) / 2, 0.02, 0.995, c('gold'), 0.04));
  // Chevrons pointing up it, lit.
  for (let t = 0.2; t < 0.95; t += 0.19) {
    for (const s of [-1, 1]) {
      const g = new THREE.BoxGeometry(0.75, 0.04, 0.2);
      g.rotateY(s * 0.6);
      g.translate(rx + s * 0.3, 0.06, t * len);
      g.rotateX(-slope);
      g.translate(0, 0, ramp.z0);
      k.lit(paint(g, c('glowGold')));
    }
  }
  k.add(fb('z', ramp.z1, 0.05, ramp.x0 + 0.15, ramp.x1 - 0.15, 0.25, ramp.rise - 0.25, c('gold')));
  k.lit(fb('z', ramp.z1 + 0.05, 0.03, ramp.x0 + 0.3, ramp.x1 - 0.3, 0.4, ramp.rise - 0.4, c('glowRed')));
  // Two cars out on the forecourt, each on a tilted stand.
  [['carSilver', -3.6, 0.25], ['carBlue', 0.6, -0.2]].forEach(([col, x, yaw]) => {
    k.add(bx(x - 2.0, x + 2.0, 0, 0.16, 3.5, 5.6, c('charcoal')), bx(x - 2.06, x + 2.06, 0.16, 0.2, 3.44, 5.66, c('gold')));
    const car = showCar(c(col));
    for (const g of car) { g.rotateY(yaw); g.translate(x, 0.2, 4.55); }
    k.add(car);
  });
  for (const x of [-5.9, -1.5, 2.9]) { const lamp = globeLamp(x, 6.0, 0, { h: 2.2 }); k.add(lamp.post); k.lit(lamp.globe); }
  k.add(planter(3.3, 3.2, 0, 0.9, 0.5), topiary(3.3, 3.2, 0.5, 'ball', 0.8));
  return k.finish({
    // Drive up it going +Z; the lip is `rise` over the lot at z1.
    ramp: { x: k.cx + rx, z0: k.cz + ramp.z0, z1: k.cz + ramp.z1, w: ramp.x1 - ramp.x0, rise: ramp.rise },
    turntable: { ...k.at(T.x, T.z), r: T.r },
  });
}

// --- 8. The garden tower -------------------------------------------------------------------------

export function createTower(block, rng) {
  const k = makeKit(block, rng, 'uptown-tower');
  lot(k);
  const T = { x0: -4.6, x1: 2.6, z0: -4.6, z1: 2.6 };
  const FLOOR = 1.35;
  const floors = rng.int(8, 9);
  const lobby = 2.6;
  const top = lobby + floors * FLOOR;
  const glass = c(rng.pick(['glassMid', 'glassGreen']));
  // The lobby: a lit glass box under the tower, set in a little.
  k.add(bx(T.x0 + 0.4, T.x1 - 0.4, 0, lobby, T.z0 + 0.4, T.z1 - 0.4, c('charcoal')));
  k.lit(pane('z', T.z1 - 0.37, T.x0 + 0.7, T.x1 - 0.7, 0.3, lobby - 0.2, c('glowShop')), pane('x', T.x1 - 0.37, T.z0 + 0.7, T.z1 - 0.7, 0.3, lobby - 0.2, c('glowShop')));
  for (const [x, z] of [[T.x1 - 0.2, T.z1 - 0.2], [T.x0 + 0.2, T.z1 - 0.2], [T.x1 - 0.2, T.z0 + 0.2]]) k.add(cyl(x, z, 0, lobby, 0.2, c('limestoneLight'), { seg: 10 }));
  for (let u = T.x0 + 1.9; u < T.x1 - 1.0; u += 1.2) k.add(fb('z', T.z1 - 0.4, 0.08, u - 0.05, u + 0.05, 0, lobby, c('iron')), fb('x', T.x1 - 0.4, 0.08, u - 0.05, u + 0.05, 0, lobby, c('iron')));
  k.add(fb('z', T.z1 - 0.4, 0.07, T.x0 + 0.6, T.x1 - 0.6, 1.75, 1.87, c('iron')), fb('x', T.x1 - 0.4, 0.07, T.z0 + 0.6, T.z1 - 0.6, 1.75, 1.87, c('iron')));
  // The shaft: glass, a pale slab edge at every floor, lit rooms here and there.
  k.addM('panel', bx(T.x0, T.x1, lobby, top, T.z0, T.z1, glass));
  for (let f = 0; f <= floors; f++) {
    const y = lobby + f * FLOOR;
    k.add(bx(T.x0 - 0.08, T.x1 + 0.08, y - 0.09, y + 0.09, T.z0 - 0.08, T.z1 + 0.08, c('limestoneLight')));
    if (f === floors) break;
    for (const face of ['z', 'x']) {
      for (let i = 0; i < 6; i++) {
        const u = T.x0 + 0.25 + i * 1.15;
        const roll = rng.next();
        if (roll < 0.16) k.lit(pane(face, T.x1 + 0.03, u, u + 1.0, y + 0.2, y + FLOOR - 0.2, c('glowWindow')));
        else if (roll < 0.5) k.add(pane(face, T.x1 + 0.03, u, u + 1.0, y + 0.2, y + FLOOR - 0.2, c('glassSky')));
      }
    }
    // A balcony on alternating faces, a tree on it.
    if (f > 0 && f % 2 === 0) {
      const onX = (f / 2) % 2 === 0;
      const u = rng.range(T.x0 + 1.4, T.x1 - 1.4);
      const b = onX ? { x0: T.x1, x1: T.x1 + 1.5, z0: u - 1.2, z1: u + 1.2 } : { x0: u - 1.2, x1: u + 1.2, z0: T.z1, z1: T.z1 + 1.5 };
      k.add(bx(b.x0, b.x1, y - 0.12, y + 0.12, b.z0, b.z1, c('limestoneLight')));
      k.add(hedge(b.x0 + 0.1, b.x1 - 0.08, y + 0.12, 0.4, b.z0 + 0.08, b.z1 - 0.08, c('hedgeDark')));
      k.tree((b.x0 + b.x1) / 2 + 0.15, (b.z0 + b.z1) / 2 + 0.15, { y: y + 0.4, height: rng.range(1.9, 2.4), trunk: 0.34 });
    }
  }
  // The roof garden: a parapet, a hedge inside it, trees, a pergola.
  k.addM('lawn', bx(T.x0 + 0.3, T.x1 - 0.3, top + 0.09, top + 0.16, T.z0 + 0.3, T.z1 - 0.3, c('lawn')));
  k.add(hedge(T.x0 + 0.3, T.x1 - 0.3, top + 0.16, 0.5, T.z1 - 0.75, T.z1 - 0.3), hedge(T.x1 - 0.75, T.x1 - 0.3, top + 0.16, 0.5, T.z0 + 0.3, T.z1 - 0.75));
  for (const [x, z] of [[T.x0 + 1.6, T.z0 + 1.6], [T.x1 - 2.0, T.z0 + 1.5], [T.x0 + 1.5, T.z1 - 2.0]]) k.tree(x, z, { y: top + 0.13, height: rng.range(2.3, 3.0), trunk: 0.38 });
  const pg = { x0: T.x1 - 3.3, x1: T.x1 - 1.1, z0: T.z1 - 3.3, z1: T.z1 - 1.1 };
  for (const x of [pg.x0, pg.x1]) for (const z of [pg.z0, pg.z1]) k.add(cyl(x, z, top + 0.16, top + 1.9, 0.07, c('limestoneLight'), { seg: 6 }));
  for (let x = pg.x0 - 0.15; x <= pg.x1 + 0.16; x += 0.5) k.add(bx(x - 0.05, x + 0.05, top + 1.9, top + 2.02, pg.z0 - 0.25, pg.z1 + 0.25, c('limestoneLight')));
  k.lit(ball((pg.x0 + pg.x1) / 2, top + 1.6, (pg.z0 + pg.z1) / 2, 0.2, c('glowWarm'), { seg: 8 }));
  // The plaza at its foot: trees in planters along both streets, a low pool of lawn.
  for (const u of [-4.4, -1.2, 2.0]) {
    k.add(planter(u, 5.4, 0, 1.0, 0.45, c('granite')), planter(5.4, u, 0, 1.0, 0.45, c('granite')));
    k.tree(u, 5.4, { y: 0.45, height: rng.range(2.4, 2.9), trunk: 0.36 });
    k.tree(5.4, u, { y: 0.45, height: rng.range(2.4, 2.9), trunk: 0.36 });
  }
  k.add(bx(T.x1 - 1.8, T.x1 - 0.4, 0, 0.03, T.z1 - 0.4, 6.3, c('carpet')));
  const lamp = globeLamp(5.4, 5.4, 0, { h: 2.6, twin: true }); k.add(lamp.post); k.lit(lamp.globe);
  return k.finish({ door: k.at(T.x1 - 1.1, T.z1 - 0.4), roof: { ...k.at((T.x0 + T.x1) / 2, (T.z0 + T.z1) / 2), y: top } });
}

export const MARKS = [
  { id: 'uptown-hotel', label: 'Uptown: the Grand Hotel', create: createHotel },
  { id: 'uptown-fountain', label: 'Uptown: fountain plaza', create: createFountain },
  { id: 'uptown-store', label: 'Uptown: department store', create: createStore },
  { id: 'uptown-museum', label: 'Uptown: art museum', create: createMuseum },
  { id: 'uptown-opera', label: 'Uptown: opera house', create: createOpera },
  { id: 'uptown-mansion', label: 'Uptown: walled mansion', create: createMansion },
  { id: 'uptown-showroom', label: 'Uptown: car showroom', create: createShowroom },
  { id: 'uptown-tower', label: 'Uptown: garden tower', create: createTower },
];
