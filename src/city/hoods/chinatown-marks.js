import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial } from '../../util/geo.js';
import { color, jitterColor } from '../../palette.js';
import { patchPondWater } from '../riverwater.js';
import { PAINT_Y, box, span, wordParts } from '../roadside.js';
import { treeParts } from '../props.js';
import {
  B, ball, c, col, facade, hanzi, lantern, lanternString, loft, pent, post, stackSign,
  startKit, steam, tileRoof, tint, windowRow,
} from './chinatown-parts.js';

// Chinatown's set pieces other than the gate (city/hoods/chinatown.js lists them and holds the
// gate and the fillers). A whole block each, in block-local coordinates (chinatown-parts.js).
// Tall things stand to the block's −X−Z, low things to +X+Z, because that is the camera's corner.

const AWNINGS = ['awningRed', 'awningGreen', 'awningYellow', 'awningBlue'];
const GOODS = ['goodsOrange', 'goodsGreen', 'goodsRed', 'goodsPurple', 'goodsWhite'];

/** A lot's ground: one slab over the pavement, short of the kerb. */
const ground = (k, colour) => k.parts.push(span(0.3, k.W - 0.3, B - 0.04, B, 0.3, k.D - 0.3, c(colour)));

/** A tree at a block-local spot (trees are built in the world: `treeParts` records its crowns). */
function tree(k, rng, lx, lz, opts) {
  const [x, z] = k.w(lx, lz);
  k.world.push(...treeParts(x, z, rng, opts));
}

/** A stone lantern: a post, a lit box, a cap. */
function stoneLantern(k, x, z) {
  k.parts.push(box(0.4, 0.2, 0.4, x, B, z, c('stoneDark')), box(0.2, 0.7, 0.2, x, B + 0.2, z, c('stone')), box(0.5, 0.1, 0.5, x, B + 0.9, z, c('stone')));
  k.glow.push(box(0.32, 0.3, 0.32, x, B + 1.0, z, c('lanternGold')));
  k.parts.push(...tileRoof(x - 0.4, x + 0.4, z - 0.4, z + 0.4, B + 1.3, { rise: 0.3, flick: 0.12, tile: 'tileGrey', ridge: false, N: 2, M: 1, run: 0.4 }));
}

// --- The pagoda temple -----------------------------------------------------------------------
// Five diminishing storeys, an upturned roof on each and a gold spire: the hood's tallest thing
// (13.5 units, on purpose: it is what you steer by), standing back-west in a walled court with an
// incense urn smoking in front of it and a bell pavilion on the camera's corner.
function createPagoda(block, rng) {
  const k = startKit(block, 'chinatown-pagoda');
  const { W, D, parts, glow } = k;
  ground(k, 'gravel');
  const px = W * 0.4; const pz = D * 0.4;
  // The terrace and its steps down toward the street.
  parts.push(span(px - 3.4, px + 3.4, B, B + 0.6, pz - 3.4, pz + 3.4, c('stone')));
  parts.push(span(px - 3.5, px + 3.5, B + 0.6, B + 0.7, pz - 3.5, pz + 3.5, c('stoneDark')));
  for (let n = 0; n < 3; n++) parts.push(span(px - 1.3, px + 1.3, B, B + 0.5 - n * 0.17, pz + 3.4 + n * 0.3, pz + 3.7 + n * 0.3, c('stone')));
  for (let n = 0; n < 3; n++) parts.push(span(px + 3.4 + n * 0.3, px + 3.7 + n * 0.3, B, B + 0.5 - n * 0.17, pz - 1.3, pz + 1.3, c('stone')));
  let y = B + 0.7;
  const TIERS = 5;
  const tile = rng.pick(['tileGreen', 'tileGreen', 'tileBlue']);
  const wall = jitterColor(col('plasterCream'), rng, { l: 0.02 });
  for (let i = 0; i < TIERS; i++) {
    const hw = 2.3 - i * 0.32;
    const sh = 1.75 - i * 0.1;
    parts.push(span(px - hw, px + hw, y, y + sh, pz - hw, pz + hw, wall));
    parts.push(span(px - hw - 0.06, px + hw + 0.06, y + sh - 0.3, y + sh + 0.03, pz - hw - 0.06, pz + hw + 0.06, c('lacquerDark')));
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1]]) parts.push(post(px + sx * hw, pz + sz * hw, y, sh, 0.15, c('lacquerRed'), 6));
    for (const fc of [facade('z', pz + hw), facade('x', px + hw)]) {
      const u = fc.axis === 'z' ? px : pz;
      const dw = Math.max(0.42, 0.7 - i * 0.07);
      parts.push(fc.slab(u - dw - 0.1, u + dw + 0.1, y, y + sh - 0.42, 0, 0.05, c('lacquerDark')));
      (i % 2 ? glow : parts).push(fc.slab(u - dw, u + dw, y + 0.05, y + sh - 0.5, 0.05, 0.08, i % 2 ? c('shopGlow') : c('paneDark')));
      // A red rail round each gallery, on the roof below.
      if (i > 0) parts.push(fc.slab(u - hw - 0.3, u + hw + 0.3, y + 0.28, y + 0.38, 0.3, 0.38, c('lacquerRed')));
    }
    const last = i === TIERS - 1;
    const over = 1.05 - i * 0.06;
    parts.push(...tileRoof(px - hw - over, px + hw + over, pz - hw - over, pz + hw + over, y + sh, {
      run: last ? hw + over - 0.12 : over + 0.34, rise: last ? 1.5 : 0.52, flick: 0.55, tile, ridge: false, N: 6, M: last ? 3 : 2,
    }));
    // A lantern under each eave corner the camera sees.
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1]]) glow.push(ball(px + sx * (hw + over - 0.1), y + sh + 0.2, pz + sz * (hw + over - 0.1), 0.16, c('lanternGlow'), 0.86, 6, 4));
    y += sh + (last ? 1.5 : 0.5);
  }
  // The spire: a gold mast with rings and a ball.
  parts.push(post(px, pz, y - 0.15, 2.0, 0.09, c('gold'), 6, 0.04));
  for (let n = 0; n < 4; n++) parts.push(post(px, pz, y + 0.2 + n * 0.32, 0.1, 0.3 - n * 0.055, c('gold'), 8));
  parts.push(ball(px, y + 1.9, pz, 0.17, c('gold')));

  // The court wall: full height behind, low toward the camera so the court is looked into.
  const wallCol = c('lacquerDark');
  const cope = (x0, x1, z0, z1, h) => {
    parts.push(span(x0, x1, B, B + h, z0, z1, wallCol));
    parts.push(span(x0 - 0.12, x1 + 0.12, B + h, B + h + 0.16, z0 - 0.12, z1 + 0.12, c('tileGreyDark')));
  };
  cope(0.7, W - 0.7, 0.7, 1.0, 2.0);
  cope(0.7, 1.0, 1.0, D - 0.7, 2.0);
  cope(1.0, W / 2 - 1.6, D - 1.0, D - 0.7, 1.0);
  cope(W / 2 + 1.6, W - 0.7, D - 1.0, D - 0.7, 1.0);
  cope(W - 1.0, W - 0.7, 1.0, D - 1.0, 1.0);
  for (const s of [-1, 1]) {
    parts.push(box(0.5, 1.7, 0.5, W / 2 + s * 1.6, B, D - 0.85, c('lacquerRed')), ball(W / 2 + s * 1.6, B + 1.9, D - 0.85, 0.24, c('gold')));
    stoneLantern(k, px + s * 2.0, pz + 4.9);
  }
  // The incense urn before the steps: bronze on three feet, embers, and smoke (the mover).
  const ux = px; const uz = pz + 5.7;
  parts.push(post(ux, uz, B + 0.25, 0.6, 0.38, c('iron'), 8, 0.6), post(ux, uz, B, 0.25, 0.3, c('iron'), 6), post(ux, uz, B + 0.85, 0.08, 0.66, c('tileGoldDark'), 8));
  glow.push(post(ux, uz, B + 0.9, 0.05, 0.5, c('ember'), 8));
  steam(k, [[ux - 0.2, B + 1.0, uz], [ux + 0.2, B + 1.0, uz + 0.1]], { per: 3, life: 3.4, rise: 2.6, size: 0.22 });
  // The bell pavilion on the camera's corner, and pines.
  const bx = W - 3.0; const bz = D - 3.2;
  parts.push(span(bx - 1.3, bx + 1.3, B, B + 0.3, bz - 1.3, bz + 1.3, c('stone')));
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) parts.push(post(bx + sx * 1.0, bz + sz * 1.0, B + 0.3, 2.3, 0.13, c('lacquerRed'), 6));
  parts.push(span(bx - 1.15, bx + 1.15, B + 2.4, B + 2.65, bz - 1.15, bz + 1.15, c('royalBlue')));
  parts.push(...tileRoof(bx - 1.9, bx + 1.9, bz - 1.9, bz + 1.9, B + 2.65, { rise: 1.2, flick: 0.6, tile, run: 1.75 }));
  parts.push(post(bx, bz, B + 1.15, 1.0, 0.5, c('tileGoldDark'), 10, 0.36), box(0.08, 0.3, 0.08, bx, B + 2.15, bz, c('iron')));
  // Prayer flags from the second gallery down to the gate posts and the bell pavilion.
  const flags = ['lanternGlow', 'lanternGold', 'neonGreen', 'neonCyan', 'goodsWhite'];
  for (const s of [-1, 1]) lanternString(parts, glow, [px + s * 1.2, B + 4.6, pz + 2.9], [W / 2 + s * 1.6, B + 2.1, D - 0.85], { n: 7, sag: 0.5, r: 0.17, colours: flags });
  lanternString(parts, glow, [px + 2.9, B + 4.6, pz + 1.2], [bx, B + 3.9, bz - 1.7], { n: 6, sag: 0.5, r: 0.17, colours: flags });
  tree(k, rng, W - 2.6, 2.8, { height: rng.range(3.6, 4.4) });
  tree(k, rng, 2.4, D - 2.6, { height: rng.range(3.2, 4.0) });
  const [wx, wz] = k.w(bx, bz);
  k.anchors.bell = { x: wx, z: wz, r: 1.3 };
  k.anchors.urn = { x: k.x0 + ux, z: k.z0 + uz, r: 0.7 };
  return k.finish();
}

// --- The dragon dance square -----------------------------------------------------------------
// A paved festival square with an opera stage at its back, and a dragon dancing a figure of eight
// over it on poles: a head and fourteen segments, carried. The dragon is the mover and it is not
// solid, so a taxi cut across the square drives through the dance (`anchors.dragon`, and
// `built.dragon.headAt()` for whatever wants to score a near miss).
const DRAGON = { n: 14, gap: 0.92, y: 2.9, speed: 3.6, rx: 4.2, rz: 2.4 };

function createDragonSquare(block, rng) {
  const k = startKit(block, 'chinatown-dragon');
  const { W, D, parts, glow } = k;
  ground(k, 'pavingDark');
  const mx = W / 2; const mz = D * 0.61;
  // The square's paint: a red ring and a gold boss, in the paving.
  const ring = (r, y0, y1, colour) => { const g = new THREE.CylinderGeometry(r, r, y1 - y0, 28); g.translate(mx, (y0 + y1) / 2, mz); parts.push(tint(g, c(colour))); };
  ring(4.0, B, PAINT_Y, 'pavingRed');
  ring(3.45, PAINT_Y, PAINT_Y + 0.012, 'paving');
  ring(0.9, PAINT_Y + 0.012, PAINT_Y + 0.024, 'tileGoldDark');

  // The stage: a red platform, a backdrop with its name in gold, a temple roof on four columns.
  const s0 = 2.2; const s1 = W - 2.2; const sz0 = 0.9; const sz1 = 3.7;
  parts.push(span(s0, s1, B, B + 0.9, sz0, sz1, c('lacquerDark')), span(s0 - 0.1, s1 + 0.1, B + 0.9, B + 1.0, sz0, sz1 + 0.1, c('bamboo')));
  parts.push(span(s0 + 0.3, s1 - 0.3, B + 1.0, B + 4.2, sz0, sz0 + 0.3, c('lacquerRed')));
  const bf = facade('z', sz0 + 0.3);
  // Low on the backdrop: the roof's front eave hides everything on it above about 2.2.
  parts.push(bf.slab(mx - 2.4, mx + 2.4, B + 1.1, B + 2.3, 0, 0.06, c('signBoard')));
  for (let n = 0; n < 4; n++) glow.push(...bf.put(hanzi(n * 5 + rng.int(0, 4), 0.17, 0.05, c('lanternGold')), mx + (n - 1.5) * 1.15, B + 1.7, 0.06));
  for (const x of [s0 + 0.3, s1 - 0.3]) for (const z of [sz0 + 0.2, sz1 - 0.2]) parts.push(post(x, z, B + 1.0, 3.4, 0.17, c('lacquerRed'), 8));
  parts.push(span(s0 - 0.1, s1 + 0.1, B + 4.3, B + 4.65, sz0 - 0.1, sz1 + 0.1, c('royalBlue')));
  parts.push(...tileRoof(s0 - 0.9, s1 + 0.9, sz0 - 0.6, sz1 + 0.9, B + 4.65, { rise: 1.5, flick: 0.85, tile: rng.pick(['tileGreen', 'tileGold']), N: 8 }));
  for (let n = 0; n < 2; n++) {
    const dx = mx + (n ? 2.6 : -2.6);
    parts.push(post(dx, sz1 - 0.9, B + 1.2, 0.8, 0.55, c('drum'), 10), post(dx, sz1 - 0.9, B + 2.0, 0.05, 0.56, c('goodsWhite'), 10), box(0.7, 0.2, 0.7, dx, B + 1.0, sz1 - 0.9, c('timberDark')));
  }
  for (let n = 0; n < 3; n++) parts.push(span(mx - 1.4, mx + 1.4, B, B + 0.6 - n * 0.2, sz1 + 0.1 + n * 0.3, sz1 + 0.4 + n * 0.3, c('lacquerDark')));
  // Festival poles at the front corners, lantern strings fanned to them from the stage roof.
  const poles = [[1.3, D - 1.3], [W - 1.3, D - 1.3], [1.3, sz1 + 1.6], [W - 1.3, sz1 + 1.6]];
  for (const [x, z] of poles) parts.push(post(x, z, B, 5.2, 0.1, c('lacquerDark'), 6), ball(x, B + 5.3, z, 0.18, c('gold')), box(0.5, 0.25, 0.5, x, B, z, c('stoneDark')));
  const colours = ['lanternGlow', 'lanternGold', 'lanternGlow', 'neonGreen'];
  lanternString(parts, glow, [poles[0][0], B + 5.1, poles[0][1]], [poles[1][0], B + 5.1, poles[1][1]], { n: 9, sag: 0.8, r: 0.23, colours });
  lanternString(parts, glow, [poles[2][0], B + 5.1, poles[2][1]], [poles[0][0], B + 5.1, poles[0][1]], { n: 6, sag: 0.6, r: 0.23, colours });
  lanternString(parts, glow, [poles[3][0], B + 5.1, poles[3][1]], [poles[1][0], B + 5.1, poles[1][1]], { n: 6, sag: 0.6, r: 0.23, colours });
  // Firecracker strings down the two front poles, and a snack cart for the crowd.
  for (const [x, z] of poles.slice(0, 2)) for (let n = 0; n < 9; n++) parts.push(box(0.16, 0.2, 0.16, x + (n % 2 ? 0.14 : -0.14), B + 2.0 + n * 0.24, z + 0.14, c(n % 3 ? 'bannerRed' : 'gold')));
  const cx0 = W - 2.4; const cz0 = D - 2.9;
  parts.push(box(1.5, 0.9, 0.9, cx0, B + 0.25, cz0, c('lacquerRed')), post(cx0, cz0, B + 1.15, 1.3, 0.04, c('iron'), 5));
  const brolly = new THREE.ConeGeometry(1.25, 0.5, 8); brolly.translate(cx0, B + 2.6, cz0); parts.push(tint(brolly, c('awningYellow')));
  steam(k, [[cx0 - 0.3, B + 1.2, cz0]], { per: 3, size: 0.2, rise: 1.2 });

  // --- The dragon ---
  const pathRaw = (u) => [DRAGON.rx * Math.sin(u), DRAGON.rz * Math.sin(2 * u)];
  const SAMPLES = 240;
  const table = [0];
  for (let i = 1; i <= SAMPLES; i++) {
    const [ax, az] = pathRaw(((i - 1) / SAMPLES) * Math.PI * 2);
    const [bx, bz] = pathRaw((i / SAMPLES) * Math.PI * 2);
    table.push(table[i - 1] + Math.hypot(bx - ax, bz - az));
  }
  const LEN = table[SAMPLES];
  /** Where the dance is `s` units along its loop, relative to the square's centre. */
  const pathAt = (s, out) => {
    const d = ((s % LEN) + LEN) % LEN;
    let lo = 0; let hi = SAMPLES;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (table[m] <= d) lo = m; else hi = m; }
    const f = (d - table[lo]) / Math.max(1e-6, table[hi] - table[lo]);
    const [x, z] = pathRaw(((lo + f) / SAMPLES) * Math.PI * 2);
    return out.set(x, 0, z);
  };
  const seg = [];
  { const g = new THREE.SphereGeometry(0.44, 8, 6); g.scale(0.82, 0.9, 1.25); seg.push(tint(g, c('dragonRed'))); }
  { const g = new THREE.TorusGeometry(0.37, 0.07, 5, 10); g.scale(1, 1.08, 1); g.translate(0, 0, -0.3); seg.push(tint(g, c('dragonGold'))); }
  { const g = new THREE.ConeGeometry(0.17, 0.5, 4); g.translate(0, 0.52, 0); seg.push(tint(g, c('dragonGold'))); }
  { const g = new THREE.SphereGeometry(0.3, 6, 4); g.scale(1.45, 0.5, 0.9); g.translate(0, -0.12, 0); seg.push(tint(g, c('dragonGold'))); }
  { const g = new THREE.BoxGeometry(0.74, 0.3, 0.16); g.translate(0, 0.12, 0.42); seg.push(tint(g, c('dragonGreen'))); }
  // Built at human scale and then grown: at 7.7 px a unit a 0.9-wide dragon was a string of beads.
  const BIG = 1.5;
  const bodyGeo = mergeGeometries(seg, false).scale(BIG, BIG, BIG);
  const body = new THREE.InstancedMesh(bodyGeo, propMaterial({ smooth: true }), DRAGON.n);
  body.name = 'chinatown-dragon-body';
  // The head, nose toward +Z: skull, snout, an open gold jaw, horns, eyes, a green mane, a beard.
  const hd = [];
  const hb = (dx, dy, dz, x, y, z, colour) => { const g = new THREE.BoxGeometry(dx, dy, dz); g.translate(x, y, z); hd.push(tint(g, c(colour))); };
  hb(1.0, 0.8, 1.0, 0, 0.1, 0, 'dragonRed'); hb(0.82, 0.46, 0.9, 0, 0.0, 0.85, 'dragonRed'); hb(0.74, 0.18, 0.85, 0, -0.44, 0.78, 'dragonGold');
  hb(0.86, 0.1, 0.6, 0, 0.27, 0.95, 'dragonGold'); hb(0.34, 0.6, 0.14, 0, -0.75, 0.6, 'dragonEye'); hb(0.66, 0.14, 0.08, 0, -0.26, 1.3, 'dragonEye');
  for (const s of [-1, 1]) {
    hd.push(ball(s * 0.5, 0.56, 0.3, 0.27, c('dragonEye')), ball(s * 0.6, 0.58, 0.44, 0.13, c('catInk')), ball(s * 0.24, 0.32, 1.28, 0.1, c('dragonGold')));
    hb(0.3, 0.1, 0.5, s * 0.5, 0.84, 0.3, 'dragonGold');
    const horn = new THREE.ConeGeometry(0.13, 1.0, 5); horn.rotateX(-0.7); horn.translate(s * 0.3, 0.9, -0.4); hd.push(tint(horn, c('dragonGold')));
    for (let n = 0; n < 3; n++) { const spike = new THREE.ConeGeometry(0.16, 0.6, 4); spike.rotateZ(-s * 1.2); spike.translate(s * 0.72, 0.3 - n * 0.3, -0.25 - n * 0.08); hd.push(tint(spike, c('dragonGreen'))); }
  }
  const head = new THREE.Mesh(mergeGeometries(hd, false).scale(BIG * 1.1, BIG * 1.1, BIG * 1.1), propMaterial({ smooth: true }));
  head.name = 'chinatown-dragon-head';
  // The carriers: a dancer in black with a pole, under the head and every third segment.
  const cr = [];
  { const g = new THREE.BoxGeometry(0.42, 0.95, 0.3); g.translate(0, 0.75, 0); cr.push(tint(g, c('carrier'))); }
  { const g = new THREE.BoxGeometry(0.4, 0.3, 0.28); g.translate(0, 0.15, 0); cr.push(tint(g, c('bannerRed'))); }
  cr.push(ball(0, 1.42, 0, 0.19, c('carrierSkin')));
  { const g = new THREE.CylinderGeometry(0.045, 0.045, 1.9, 5); g.translate(0.22, 1.75, 0.1); cr.push(tint(g, c('bamboo'))); }
  const carried = [0, 2, 4, 6, 8, 10, 12];
  const carriers = new THREE.InstancedMesh(mergeGeometries(cr, false), propMaterial({ smooth: true }), carried.length);
  carriers.name = 'chinatown-dragon-carriers';
  const [wx, wz] = k.w(mx, mz);
  for (const m of [body, carriers, head]) { m.frustumCulled = false; k.mover(m); }
  body.position.set(wx, 0, wz);
  carriers.position.set(wx, 0, wz);
  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  const p = new THREE.Vector3(); const q = new THREE.Vector3();
  let clock = rng.range(0, 20);
  const pose = (s, i, lift) => {
    pathAt(s, p); pathAt(s + 0.2, q);
    const y0 = B + DRAGON.y + 0.42 * Math.sin(clock * 4.2 - i * 0.75) + lift;
    const y1 = B + DRAGON.y + 0.42 * Math.sin(clock * 4.2 - (i - 0.3) * 0.75) + lift;
    dummy.position.set(p.x, y0, p.z);
    dummy.rotation.set(-Math.atan2(y1 - y0, 0.2), Math.atan2(q.x - p.x, q.z - p.z), 0);
  };
  k.updates.push((dt) => {
    clock += dt;
    const s0h = clock * DRAGON.speed;
    for (let i = 0; i < DRAGON.n; i++) {
      pose(s0h - (i + 1.25) * DRAGON.gap, i + 1, 0);
      dummy.scale.setScalar(1 - 0.55 * (i / DRAGON.n) ** 2);
      dummy.updateMatrix();
      body.setMatrixAt(i, dummy.matrix);
      const ci = carried.indexOf(i);
      if (ci !== -1) {
        const yaw = dummy.rotation.y;
        dummy.position.y = B + 0.06 * Math.abs(Math.sin(clock * 8.4 + i));
        dummy.rotation.set(0, yaw, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
        carriers.setMatrixAt(ci, dummy.matrix);
      }
    }
    body.instanceMatrix.needsUpdate = true;
    carriers.instanceMatrix.needsUpdate = true;
    pose(s0h, 0, 0.15);
    head.position.set(wx + dummy.position.x, dummy.position.y, wz + dummy.position.z);
    head.rotation.order = 'YXZ';
    head.rotation.set(dummy.rotation.x + 0.18 * Math.sin(clock * 6), dummy.rotation.y + 0.25 * Math.sin(clock * 3.1), 0);
  });
  k.anchors.dragon = { x: wx, z: wz, rx: DRAGON.rx, rz: DRAGON.rz, y: B + DRAGON.y };
  k.anchors.stage = { x: k.x0 + mx, z: k.z0 + (sz0 + sz1) / 2 };
  const built = k.finish();
  built.dragon = { head, body, carriers, headAt: () => head.position };
  return built;
}

// --- The night market ------------------------------------------------------------------------
// Two rows of stalls under mismatched tarps either side of an aisle that runs the block's length
// along X, AISLE wide and open at both kerbs: the taxi's shortcut, between woks. Lanterns zigzag
// over the aisle, steam comes off the woks (the mover), and a lit arch marks the aisle's +X mouth.
const AISLE = 4.4;

function stall(k, rng, x0, x1, z0, z1, open, sources) {
  const { parts, glow } = k;
  // `open` is the side the counter is on: +1 toward +Z, -1 toward -Z.
  const zf = open > 0 ? z1 : z0;              // the counter's edge
  const zb = open > 0 ? z0 : z1;              // the back
  const hf = 2.25; const hb = 2.85;
  const cloth = rng.pick(AWNINGS);
  for (const x of [x0 + 0.08, x1 - 0.08]) {
    parts.push(post(x, zf, B, hf, 0.055, c('bamboo'), 5), post(x, zb, B, hb, 0.055, c('bamboo'), 5));
  }
  const tip = rng.range(-0.1, 0.1);
  parts.push(loft((s, t, o) => o.set(x0 - 0.15 + (x1 - x0 + 0.3) * s, B + hb + (hf - hb) * t + 0.12 * Math.sin(Math.PI * s) + tip * s, zb + (zf - zb) * t + (t - 0.5) * 0.7 * open),
    5, 2, (s) => c(Math.floor(s * 5) % 2 ? 'awningCream' : cloth)));
  // Counter, a back board with the stall's name, goods.
  parts.push(span(x0 + 0.15, x1 - 0.15, B, B + 0.95, Math.min(zf, zf - open * 0.7), Math.max(zf, zf - open * 0.7), c(rng.pick(['crate', 'lacquerDark', 'timberDark']))));
  const n = Math.max(2, Math.floor((x1 - x0 - 0.5) / 0.6));
  const hot = rng.chance(0.6);
  for (let q = 0; q < n; q++) {
    const x = x0 + 0.45 + ((x1 - x0 - 0.9) * q) / (n - 1);
    if (hot && q === 1) {
      parts.push(post(x, zf - open * 0.35, B + 0.95, 0.1, 0.3, c('wok'), 8, 0.36));
      glow.push(post(x, zf - open * 0.35, B + 1.05, 0.03, 0.2, c('ember'), 6));
      sources.push([x, B + 1.15, zf - open * 0.35]);
    } else if (rng.chance(0.4)) {
      for (let st = 0; st < 2; st++) parts.push(post(x, zf - open * 0.35, B + 0.95 + st * 0.2, 0.18, 0.24, c('steamer'), 8));
    } else {
      parts.push(box(0.44, 0.14, 0.5, x, B + 0.95, zf - open * 0.35, c(rng.pick(GOODS))));
    }
  }
  // The board hangs on the +Z side of the stall either way, because that is the side that is seen.
  const sf = facade('z', open > 0 ? zf + 0.3 : zb - 0.02);
  const sy = open > 0 ? B + hf - 0.15 : B + 1.1;
  const sh = open > 0 ? 0.6 : 1.5;
  parts.push(sf.slab(x0 + 0.2, x1 - 0.2, sy - 0.02, sy + sh, 0, 0.07, c(open > 0 ? 'signBoard' : rng.pick(['lacquerDark', 'signBoard', 'royalBlue']))));
  const chars = open > 0 ? 3 : 2;
  const px = open > 0 ? 0.085 : 0.19;
  const ink = rng.pick(['neonYellow', 'neonPink', 'neonCyan', 'lanternGold', 'neonGreen']);
  for (let q = 0; q < chars; q++) glow.push(...sf.put(hanzi(rng.int(0, 11), px, 0.04, c(ink)), (x0 + x1) / 2 + (q - (chars - 1) / 2) * px * 6.6, sy + sh / 2, 0.07));
  lantern(parts, glow, x1 - 0.1, B + hf - 0.3, zf + open * 0.25, 0.2, rng.chance(0.7) ? 'lanternGlow' : 'lanternGold');
  // What lights it at night: a strip lamp over the counter and bare bulbs along the tarp's low edge.
  // Without them the market was the darkest block in the hood after dark, which is backwards.
  glow.push(span(x0 + 0.3, x1 - 0.3, B + 1.75, B + 1.83, zf - open * 0.5 - 0.06, zf - open * 0.5 + 0.06, c('shopGlow')));
  glow.push(span(x0 + 0.25, x1 - 0.25, B + 0.3, B + 0.8, zf + (open > 0 ? 0 : -0.03), zf + (open > 0 ? 0.03 : 0), c('shopGlow')));
  const bulbs = Math.round((x1 - x0) / 0.5);
  for (let q = 0; q <= bulbs; q++) glow.push(box(0.11, 0.11, 0.11, x0 + ((x1 - x0) * q) / bulbs, B + hf - 0.12, zf + open * 0.36, c(q % 2 ? 'lanternGold' : 'shopGlow')));
}

function createNightMarket(block, rng) {
  const k = startKit(block, 'chinatown-nightmarket');
  const { W, D, parts, glow } = k;
  ground(k, 'pavingDark');
  const az = D * 0.5;
  // The aisle: worn lighter down the middle, open kerb to kerb.
  parts.push(span(0, W, B, PAINT_Y, az - AISLE / 2, az + AISLE / 2, c('paving')));
  const sources = [];
  const rowN = cuts3(rng, 0.9, W - 0.9, 4);
  const rowS = cuts3(rng, 0.9, W - 0.9, 4);
  rowN.forEach(([a, b]) => stall(k, rng, a + 0.12, b - 0.12, az - AISLE / 2 - 2.3, az - AISLE / 2 - 0.1, 1, sources));
  rowS.forEach(([a, b]) => stall(k, rng, a + 0.12, b - 0.12, az + AISLE / 2 + 0.1, az + AISLE / 2 + 2.3, -1, sources));
  // Behind the north row: a third row backing onto the block's edge, taller tarps, for depth.
  cuts3(rng, 0.9, W - 0.9, 3).forEach(([a, b]) => stall(k, rng, a + 0.2, b - 0.2, 0.9, 2.9, 1, sources));
  steam(k, sources.slice(0, 7), { per: 3, size: 0.3, rise: 1.9 });
  // Lanterns over the aisle, zigzag between four tall poles a side.
  const N = 4;
  const pole = (n, s) => [0.7 + ((W - 1.4) * n) / (N - 1), az + s * (AISLE / 2 + 0.05)];
  for (let n = 0; n < N; n++) for (const s of [-1, 1]) { const [x, z] = pole(n, s); parts.push(post(x, z, B, 4.6, 0.075, c('iron'), 5), ball(x, B + 4.7, z, 0.13, c('gold'))); }
  for (let n = 0; n < N - 1; n++) {
    const [ax, aZ] = pole(n, n % 2 ? 1 : -1); const [bx, bZ] = pole(n + 1, n % 2 ? -1 : 1);
    lanternString(parts, glow, [ax, B + 4.5, aZ], [bx, B + 4.5, bZ], { n: 6, sag: 0.45, r: 0.22, colours: ['lanternGlow', 'lanternGold', 'lanternGlow'] });
  }
  // The arch at the aisle's +X mouth: the market's sign, to drive under.
  const ax = W - 0.55;
  for (const s of [-1, 1]) parts.push(post(ax, az + s * (AISLE / 2 + 0.25), B, 4.3, 0.17, c('lacquerRed'), 8), box(0.6, 0.4, 0.6, ax, B, az + s * (AISLE / 2 + 0.25), c('stoneDark')));
  parts.push(span(ax - 0.14, ax + 0.14, B + 3.5, B + 4.6, az - AISLE / 2 - 0.5, az + AISLE / 2 + 0.5, c('signBoard')));
  parts.push(...tileRoof(ax - 0.7, ax + 0.7, az - AISLE / 2 - 1.1, az + AISLE / 2 + 1.1, B + 4.6, { rise: 0.6, flick: 0.5, run: 0.62, tile: 'tileGreen' }));
  const af = facade('x', ax + 0.14);
  glow.push(...af.put(wordParts('EAT', 0.06, c('neonPink'), 0.15), az + 1.25, B + 4.05, 0));
  for (let n = 0; n < 3; n++) glow.push(...af.put(hanzi(n * 5 + 1, 0.13, 0.05, c('neonYellow')), az - 0.2 - n * 0.85, B + 4.05, 0));
  for (const yy of [B + 3.56, B + 4.48]) glow.push(af.slab(az - AISLE / 2 - 0.4, az + AISLE / 2 + 0.4, yy, yy + 0.06, 0, 0.04, c('neonCyan')));
  k.anchors.aisle = { z: k.z0 + az, x0: k.x0, x1: k.x0 + W, w: AISLE, clear: 3.5 };
  return k.finish();
}

function cuts3(rng, a, b, n) {
  const w = Array.from({ length: n }, () => rng.range(1, 1.35));
  const sum = w.reduce((s, v) => s + v, 0);
  let at = a;
  return w.map((v) => { const from = at; at += ((b - a) * v) / sum; return [from, at]; });
}

// --- The koi pond tea garden -----------------------------------------------------------------
// A walled scholar's garden: a moon gate in the street wall, a raised koi pool on the river's own
// water shader, a red moon bridge over it, a two-eaved tea pavilion at the back. The koi swim (the
// mover). The pool is a raised basin because a block's platform cannot be dug into.
function createTeaGarden(block, rng) {
  const k = startKit(block, 'chinatown-teagarden');
  const { W, D, parts, glow } = k;
  ground(k, 'gravel');
  parts.push(span(0.9, W - 0.9, B, PAINT_Y, 0.9, D - 1.1, c('moss')));
  // Walls: plastered, tile-capped; the street wall has the moon gate. The +X side is a low rail.
  const WALL_H = 2.2;
  const gx = W * 0.64; const gr = 1.15; const gy = B + 1.35;
  // The gate bay stands taller than the wall, because the hole has to fit under its top: a first
  // cut ran the circle through a 2.2 wall's coping and the triangulation dropped half the wall.
  const BAY = 1.75; const BAY_H = 3.0;
  const shape = new THREE.Shape();
  shape.moveTo(gx - BAY, B); shape.lineTo(gx + BAY, B); shape.lineTo(gx + BAY, B + BAY_H); shape.lineTo(gx - BAY, B + BAY_H); shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(gx, gy, gr, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const wallGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.36, bevelEnabled: false, curveSegments: 20 });
  wallGeo.translate(0, 0, D - 1.1);
  parts.push(tint(wallGeo, c('gardenWall')));
  const ringGeo = new THREE.TorusGeometry(gr + 0.1, 0.11, 6, 24); ringGeo.translate(gx, gy, D - 0.74); parts.push(tint(ringGeo, c('tileGreyDark')));
  const cap = (x0, x1, z0, z1) => parts.push(...pent(facade('z', (z0 + z1) / 2), x0, x1, B + WALL_H + 0.3, (z1 - z0) / 2 + 0.2, 0.3, (s, t) => c(t < 0.5 ? 'tileGrey' : 'tileGreyDark'), c('tileGreyDark')),
    span(x0, x1, B + WALL_H, B + WALL_H + 0.32, z0, (z0 + z1) / 2 + 0.02, c('tileGreyDark')));
  parts.push(span(0.9, gx - BAY, B, B + WALL_H, D - 1.08, D - 0.76, c('gardenWall')), span(gx + BAY, W - 0.9, B, B + WALL_H, D - 1.08, D - 0.76, c('gardenWall')));
  cap(0.8, gx - BAY, D - 1.1, D - 0.74);
  cap(gx + BAY, W - 0.8, D - 1.1, D - 0.74);
  parts.push(...tileRoof(gx - BAY - 0.35, gx + BAY + 0.35, D - 1.5, D - 0.3, B + BAY_H, { rise: 0.6, flick: 0.35, tile: 'tileGrey' }));
  // Leak windows in the street wall: dark tracery squares, and a lit plaque over the gate.
  for (const x of [2.4, 4.6]) {
    parts.push(span(x - 0.55, x + 0.55, B + 0.9, B + 1.9, D - 0.76, D - 0.72, c('tileGreyDark')));
    for (const [ox, oy] of [[-0.27, -0.25], [0.27, -0.25], [-0.27, 0.25], [0.27, 0.25]]) parts.push(span(x + ox - 0.2, x + ox + 0.2, B + 1.4 + oy - 0.18, B + 1.4 + oy + 0.18, D - 0.72, D - 0.7, c('jade')));
  }
  parts.push(span(0.9, 1.2, B, B + WALL_H, 0.9, D - 1.1, c('gardenWall')), span(0.8, 1.3, B + WALL_H, B + WALL_H + 0.25, 0.8, D - 1.1, c('tileGreyDark')));
  parts.push(span(1.2, W - 0.9, B, B + WALL_H, 0.9, 1.2, c('gardenWall')), span(1.2, W - 0.8, B + WALL_H, B + WALL_H + 0.25, 0.8, 1.3, c('tileGreyDark')));
  for (let n = 0; n <= 6; n++) parts.push(box(0.24, 0.85, 0.24, W - 1.05, B, 1.3 + ((D - 2.7) * n) / 6, c('stone')));
  parts.push(span(W - 1.12, W - 0.98, B + 0.55, B + 0.7, 1.3, D - 1.4, c('lacquerRed')), span(W - 1.1, W - 1.0, B + 0.2, B + 0.3, 1.3, D - 1.4, c('lacquerRed')));

  // The pool.
  const px = W * 0.42; const pz = D * 0.5; const hx = 3.7; const hz = 2.3; const rc = 0.7;
  const wy = B + 0.3;
  const [wx, wz] = k.w(px, pz);
  const pondShape = new THREE.Shape();
  pondShape.absarc(hx - rc, hz - rc, rc, 0, Math.PI / 2); pondShape.absarc(-hx + rc, hz - rc, rc, Math.PI / 2, Math.PI);
  pondShape.absarc(-hx + rc, -hz + rc, rc, Math.PI, Math.PI * 1.5); pondShape.absarc(hx - rc, -hz + rc, rc, Math.PI * 1.5, Math.PI * 2);
  const waterGeo = tint(new THREE.ShapeGeometry(pondShape, 6), color('pondWater'));
  waterGeo.rotateX(-Math.PI / 2);
  waterGeo.translate(wx, wy, wz);
  waterGeo.computeVertexNormals();
  const water = new THREE.Mesh(waterGeo, patchPondWater(propMaterial({ ao: false }), { shape: 'rink', x: wx, z: wz, hx, hz, rc, bank: 0 }));
  water.name = 'chinatown-koi-water';
  water.receiveShadow = true;
  k.extra.push(water);
  // The coping: stone, standing over the water's edge, and a rock on each rounded corner.
  const cw = 0.5;
  parts.push(span(px - hx - cw + 0.1, px + hx + cw - 0.1, B, B + 0.42, pz + hz - 0.1, pz + hz + cw - 0.1, c('stone')), span(px - hx - cw + 0.1, px + hx + cw - 0.1, B, B + 0.42, pz - hz - cw + 0.1, pz - hz + 0.1, c('stone')));
  parts.push(span(px - hx - cw + 0.1, px - hx + 0.1, B, B + 0.42, pz - hz + 0.1, pz + hz - 0.1, c('stone')), span(px + hx - 0.1, px + hx + cw - 0.1, B, B + 0.42, pz - hz + 0.1, pz + hz - 0.1, c('stone')));
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    parts.push(ball(px + sx * (hx - 0.15), B + 0.3, pz + sz * (hz - 0.15), rng.range(0.5, 0.7), c('rock'), rng.range(0.6, 0.85), 6, 4));
  }
  parts.push(ball(px - 1.6, B + 0.25, pz - 1.2, 0.55, c('rock'), 0.9, 6, 4), ball(px - 1.2, B + 0.25, pz - 1.5, 0.35, c('rock'), 0.8, 6, 4));

  // The moon bridge, along X: a high arch, red parapets.
  const bz0 = pz + 0.15; const bz1 = pz + 1.5;
  const bx0 = px - hx - 1.3; const bx1 = px + hx + 1.3;
  const rise = 1.75;
  const deckY = (s) => B + 0.1 + rise * Math.sin(Math.PI * s) ** 0.85;
  const bxAt = (s) => bx0 + (bx1 - bx0) * s;
  parts.push(loft((s, t, o) => o.set(bxAt(s), deckY(s), bz0 + (bz1 - bz0) * t), 14, 1, (s) => c(Math.floor(s * 14) % 2 ? 'stone' : 'stoneDark')));
  const FRONT = new THREE.Vector3(0, 0, 1);
  parts.push(loft((s, t, o) => o.set(bxAt(s), Math.max(B, deckY(s) - 0.32 * t), bz1), 14, 1, () => c('stoneDark'), FRONT));
  for (const z of [bz0 + 0.06, bz1 + 0.01]) {
    parts.push(loft((s, t, o) => o.set(bxAt(s), deckY(s) + 0.5 + 0.12 * t, z), 14, 1, () => c('lacquerRed'), FRONT));
    parts.push(loft((s, t, o) => o.set(bxAt(s), deckY(s) + 0.5 + 0.12, z - 0.12 * t), 14, 1, () => c('lacquerDark')));
    for (let n = 0; n <= 8; n++) { const s = 0.04 + (0.92 * n) / 8; parts.push(box(0.12, 0.72, 0.12, bxAt(s), deckY(s) - 0.05, z - 0.06, c('lacquerRed'))); }
  }
  // The pavilion: stone base, four columns, two eaves, a table and a pot inside.
  const tx = W - 3.6; const tz = 3.5; const th = 1.8;
  parts.push(span(tx - th - 0.2, tx + th + 0.2, B, B + 0.45, tz - th - 0.2, tz + th + 0.2, c('stone')));
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) parts.push(post(tx + sx * (th - 0.15), tz + sz * (th - 0.15), B + 0.45, 2.5, 0.15, c('lacquerRed'), 8));
  for (const fc of [facade('z', tz + th - 0.1), facade('x', tx + th - 0.1)]) {
    const u = fc.axis === 'z' ? tx : tz;
    parts.push(fc.slab(u - th + 0.2, u - 0.55, B + 0.95, B + 1.05, 0, 0.08, c('railGreen')), fc.slab(u + 0.55, u + th - 0.2, B + 0.95, B + 1.05, 0, 0.08, c('railGreen')));
    parts.push(fc.slab(u - th + 0.2, u - 0.55, B + 0.55, B + 0.8, 0.01, 0.07, c('railGreen')), fc.slab(u + 0.55, u + th - 0.2, B + 0.55, B + 0.8, 0.01, 0.07, c('railGreen')));
  }
  parts.push(box(0.9, 0.5, 0.9, tx, B + 0.45, tz, c('timberDark')), ball(tx, B + 1.1, tz, 0.2, c('goodsWhite')));
  parts.push(span(tx - th, tx + th, B + 2.95, B + 3.2, tz - th, tz + th, c('royalBlue')));
  parts.push(...tileRoof(tx - th - 1.0, tx + th + 1.0, tz - th - 1.0, tz + th + 1.0, B + 3.2, { rise: 0.7, flick: 0.8, run: 1.9, tile: 'tileGreen', ridge: false }));
  parts.push(span(tx - 0.95, tx + 0.95, B + 3.8, B + 4.6, tz - 0.95, tz + 0.95, c('lacquerRed')));
  glow.push(span(tx - 0.6, tx + 0.6, B + 4.0, B + 4.4, tz + 0.95, tz + 0.98, c('shopGlow')), span(tx + 0.95, tx + 0.98, B + 4.0, B + 4.4, tz - 0.6, tz + 0.6, c('shopGlow')));
  parts.push(...tileRoof(tx - 1.8, tx + 1.8, tz - 1.8, tz + 1.8, B + 4.6, { rise: 1.2, flick: 0.7, run: 1.72, tile: 'tileGreen', ridge: false }));
  parts.push(ball(tx, B + 5.95, tz, 0.2, c('gold')), post(tx, tz, B + 5.6, 0.3, 0.08, c('gold'), 6));
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1]]) lantern(parts, glow, tx + sx * (th + 0.75), B + 2.9, tz + sz * (th + 0.75), 0.2);
  // Planting, a stone lantern by the bridge foot, stepping stones in from the moon gate, bamboo.
  tree(k, rng, 2.6, 2.9, { height: rng.range(3.8, 4.6) });
  tree(k, rng, 2.4, D - 3.0, { height: rng.range(3.0, 3.6), canopy: c('awningYellow') });
  tree(k, rng, px + 1.2, 2.6, { height: rng.range(2.8, 3.4), canopy: c('plasterRose') });
  stoneLantern(k, bx1 + 0.5, bz1 + 0.9);
  stoneLantern(k, px - hx - 0.9, pz - hz - 0.7);
  for (let n = 0; n < 4; n++) { const g = new THREE.CylinderGeometry(0.38, 0.38, 0.06, 8); g.translate(gx - n * 0.25, PAINT_Y + 0.03, D - 1.9 - n * 0.9); parts.push(tint(g, c('stone'))); }
  for (let n = 0; n < 7; n++) parts.push(post(W - 2.0 + rng.range(-0.5, 0.5), D - 2.2 + rng.range(-0.5, 0.5), B, rng.range(2.2, 3.4), 0.05, c('goodsGreen'), 5));

  // The koi: half-sunk slivers, orange, white and gold, each on its own lap of the pool.
  const fish = [];
  { const g = new THREE.SphereGeometry(1, 6, 4); g.scale(0.11, 0.05, 0.3); fish.push(tint(g, '#ffffff')); }
  { const g = new THREE.ConeGeometry(0.1, 0.2, 4); g.rotateX(Math.PI / 2); g.scale(1, 0.3, 1); g.translate(0, 0, -0.36); fish.push(tint(g, '#ffffff')); }
  const KOI = 9;
  const koi = new THREE.InstancedMesh(mergeGeometries(fish, false), propMaterial({ smooth: true }), KOI);
  koi.name = 'chinatown-koi';
  koi.frustumCulled = false;
  koi.position.set(wx, wy, wz);
  const laps = Array.from({ length: KOI }, (_, i) => ({
    a: rng.range(0, Math.PI * 2), w: rng.range(0.25, 0.6) * (i % 3 ? 1 : -1), rx: rng.range(0.8, hx - 0.7), rz: rng.range(0.5, hz - 0.6), ox: rng.range(-0.5, 0.5),
  }));
  const kc = new THREE.Color();
  laps.forEach((_, i) => koi.setColorAt(i, kc.set(c(['koiOrange', 'koiWhite', 'koiOrange', 'koiGold'][i % 4]))));
  const dummy = new THREE.Object3D();
  let clock = 0;
  k.updates.push((dt) => {
    clock += dt;
    laps.forEach((f, i) => {
      const a = f.a + clock * f.w;
      const x = f.ox + Math.cos(a) * f.rx; const z = Math.sin(a) * f.rz;
      const dx = -Math.sin(a) * f.rx * f.w; const dz = Math.cos(a) * f.rz * f.w;
      dummy.position.set(Math.max(-hx + 0.4, Math.min(hx - 0.4, x)), 0, z);
      dummy.rotation.set(0, Math.atan2(dx, dz) + 0.25 * Math.sin(clock * 5 + i), 0);
      dummy.updateMatrix();
      koi.setMatrixAt(i, dummy.matrix);
    });
    koi.instanceMatrix.needsUpdate = true;
  });
  k.mover(koi);
  k.anchors.pond = { x: wx, z: wz, hx, hz };
  k.anchors.bridge = { x0: k.x0 + bx0, x1: k.x0 + bx1, z: k.z0 + (bz0 + bz1) / 2, w: bz1 - bz0, rise };
  k.anchors.moonGate = { x: k.x0 + gx, z: k.z0 + D - 0.9, r: gr };
  const built = k.finish();
  built.water = water;
  return built;
}

// --- The dim sum palace ----------------------------------------------------------------------
// A banquet hall: a colonnaded red podium with a tile skirt, a temple-roofed upper hall back-west,
// and on the terrace toward the camera a three-unit lucky cat waving (the mover), a stack of
// giant steamers under their own steam, and DIM SUM in lights four units tall behind them.
function createDimSumPalace(block, rng) {
  const k = startKit(block, 'chinatown-dimsum');
  const { W, D, parts, glow } = k;
  ground(k, 'paving');
  const x0 = 1.0; const x1 = W - 1.0; const z0 = 1.0; const z1 = D - 2.3;
  const H1 = 3.7;
  const wall = jitterColor(col('lacquerDark'), rng, { l: 0.02 });
  parts.push(span(x0, x1, B - 0.03, B + H1, z0, z1, wall));
  // The podium's two fronts: columns, lit glass between them, a gold-doored entrance on +Z.
  [facade('z', z1), facade('x', x1)].forEach((fc, fi) => {
    const [u0, u1] = fi === 0 ? [x0, x1] : [z0, z1];
    const bays = 5;
    for (let n = 0; n <= bays; n++) {
      const u = u0 + 0.2 + ((u1 - u0 - 0.4) * n) / bays;
      const [px, , pz] = fc.at(u, 0, 0.22);
      parts.push(post(px, pz, B, H1 - 0.5, 0.2, c('lacquerRed'), 8), box(0.56, 0.3, 0.56, px, B, pz, c('stone')));
      if (n === bays) continue;
      const a = u + 0.35; const b = u0 + 0.2 + ((u1 - u0 - 0.4) * (n + 1)) / bays - 0.35;
      if (fi === 0 && n === 2) {
        parts.push(fc.slab(a, b, B, B + 2.6, 0, 0.06, c('gold')), fc.slab((a + b) / 2 - 0.04, (a + b) / 2 + 0.04, B, B + 2.6, 0.06, 0.09, c('lacquerDark')));
        for (const s of [-1, 1]) for (let q = 0; q < 3; q++) parts.push(fc.slab((a + b) / 2 + s * 0.45 - 0.12, (a + b) / 2 + s * 0.45 + 0.12, B + 0.6 + q * 0.6, B + 0.84 + q * 0.6, 0.06, 0.1, c('lacquerRed')));
      } else {
        glow.push(fc.slab(a, b, B + 0.7, B + 2.5, 0, 0.05, c('shopGlow')));
        parts.push(fc.slab(a, b, B + 1.55, B + 1.63, 0.05, 0.08, c('lacquerDark')), fc.slab((a + b) / 2 - 0.04, (a + b) / 2 + 0.04, B + 0.7, B + 2.5, 0.05, 0.08, c('lacquerDark')));
      }
      glow.push(ball(...fc.at((a + b) / 2, B + 2.85, 0.3), 0.2, c('lanternGlow'), 0.86, 6, 4));
    }
    parts.push(fc.slab(u0, u1, B + H1 - 0.55, B + H1 - 0.1, 0, 0.45, c('royalBlue')), fc.slab(u0, u1, B + H1 - 0.65, B + H1 - 0.55, 0, 0.47, c('gold')));
  });
  // Steps and big lanterns at the door.
  const dx = (x0 + x1) / 2;
  for (let n = 0; n < 3; n++) parts.push(span(dx - 1.6, dx + 1.6, B, B + 0.42 - n * 0.14, z1 + 0.3 + n * 0.32, z1 + 0.62 + n * 0.32, c('stone')));
  for (const s of [-1, 1]) lantern(parts, glow, dx + s * 1.25, B + 2.4, z1 + 0.75, 0.45);
  // The skirt of tile round the podium's top, and the terrace inside it.
  parts.push(...tileRoof(x0 - 0.95, x1 + 0.95, z0 - 0.95, z1 + 0.95, B + H1 - 0.1, { run: 1.6, rise: 0.75, flick: 0.75, tile: 'tileGreen', ridge: false, N: 8, M: 2 }));
  const T = B + H1 + 0.65;
  parts.push(span(x0 + 0.6, x1 - 0.6, B + H1, T, z0 + 0.6, z1 - 0.6, c('lacquerDark')));
  parts.push(span(x0 + 0.7, x1 - 0.7, T, T + 0.05, z0 + 0.7, z1 - 0.7, c('flatRoofLight')));
  // The upper hall, back-west.
  const hx0 = x0 + 0.9; const hx1 = hx0 + 5.6; const hz0 = z0 + 0.9; const hz1 = hz0 + 5.4;
  const H2 = 2.5;
  parts.push(span(hx0, hx1, T, T + H2, hz0, hz1, jitterColor(col('plasterCream'), rng, { l: 0.02 })));
  for (const fc of [facade('z', hz1), facade('x', hx1)]) {
    const [u0, u1] = fc.axis === 'z' ? [hx0, hx1] : [hz0, hz1];
    for (let n = 0; n <= 3; n++) { const [px, , pz] = fc.at(u0 + 0.12 + ((u1 - u0 - 0.24) * n) / 3, 0, 0.1); parts.push(post(px, pz, T + 0.05, H2, 0.15, c('lacquerRed'), 6)); }
    for (let n = 0; n < 3; n++) {
      const a = u0 + 0.12 + ((u1 - u0 - 0.24) * n) / 3 + 0.35; const b = a + (u1 - u0 - 0.24) / 3 - 0.7;
      glow.push(fc.slab(a, b, T + 0.6, T + 1.8, 0, 0.04, c('shopGlow')));
      parts.push(fc.slab((a + b) / 2 - 0.04, (a + b) / 2 + 0.04, T + 0.6, T + 1.8, 0.04, 0.07, c('lacquerDark')));
    }
    parts.push(fc.slab(u0, u1, T + H2 - 0.35, T + H2, 0, 0.14, c('royalBlue')));
  }
  parts.push(...tileRoof(hx0 - 1.0, hx1 + 1.0, hz0 - 1.0, hz1 + 1.0, T + H2, { rise: 1.8, flick: 0.9, tile: 'tileGreen', N: 8 }));

  // DIM SUM in lights, on a board along the terrace's back edge, east of the hall.
  const sx0 = hx1 + 1.3; const sx1 = x1 - 0.7; const sz = z0 + 1.0;
  parts.push(span(sx0, sx1, T + 0.7, T + 4.3, sz - 0.16, sz, c('signBoard')));
  for (const x of [sx0 + 0.3, sx1 - 0.3]) parts.push(box(0.14, 0.7, 0.14, x, T, sz - 0.08, c('iron')), box(0.1, 0.1, 1.2, x, T + 2.4, sz - 0.76, c('iron')), box(0.1, 2.4, 0.1, x, T, sz - 1.3, c('iron')));
  const sf = facade('z', sz);
  const px = Math.min(0.26, (sx1 - sx0 - 0.5) / 15);
  const sm = (sx0 + sx1) / 2;
  glow.push(...sf.put(wordParts('DIM', 0.07, c('neonRed'), px), sm, T + 3.35, 0), ...sf.put(wordParts('SUM', 0.07, c('neonYellow'), px), sm, T + 1.75, 0));
  for (const yy of [T + 0.82, T + 2.5, T + 4.12]) glow.push(sf.slab(sx0 + 0.15, sx1 - 0.15, yy, yy + 0.07, 0, 0.04, c('neonCyan')));
  // The steamers: three baskets and a lid, steaming.
  const stx = sm - 0.5; const stz = sz + 2.3;
  for (let n = 0; n < 3; n++) parts.push(post(stx, stz, T + 0.05 + n * 0.55, 0.5, 1.0, c('steamer'), 14), post(stx, stz, T + 0.05 + n * 0.55 + 0.2, 0.1, 1.04, c('bamboo'), 14));
  parts.push(post(stx, stz, T + 1.7, 0.3, 1.02, c('bamboo'), 14, 0.25), ball(stx, T + 2.05, stz, 0.14, c('timberDark')));
  steam(k, [[stx - 0.6, T + 1.7, stz + 0.5], [stx + 0.6, T + 1.8, stz - 0.2], [stx, T + 1.9, stz + 0.2]], { per: 3, size: 0.42, rise: 2.4, life: 3.2 });

  // The lucky cat, on the terrace's camera corner, turned to face the camera's diagonal.
  const catX = x1 - 2.5; const catZ = z1 - 2.6; const YAW = Math.PI / 4;
  const cat = [];
  const blob = (r, sx, sy, szz, x, y, z, colour, w = 10, h = 7) => { const g = new THREE.SphereGeometry(r, w, h); g.scale(sx, sy, szz); g.translate(x, y, z); cat.push(tint(g, c(colour))); };
  blob(1.0, 1.0, 1.12, 0.92, 0, 1.1, 0, 'catWhite');
  blob(0.82, 1.1, 0.9, 0.92, 0, 2.5, 0.05, 'catWhite');
  blob(0.6, 1.0, 0.75, 0.5, 0, 1.0, 0.62, 'koiWhite');
  for (const s of [-1, 1]) {
    const ear = new THREE.ConeGeometry(0.3, 0.5, 4); ear.translate(s * 0.55, 3.28, 0); cat.push(tint(ear, c('catWhite')));
    const inner = new THREE.ConeGeometry(0.17, 0.3, 4); inner.translate(s * 0.55, 3.24, 0.12); cat.push(tint(inner, c('catRed')));
    { const g = new THREE.BoxGeometry(0.3, 0.09, 0.08); g.translate(s * 0.36, 2.62, 0.78); cat.push(tint(g, c('catInk'))); }
    blob(0.32, 1, 0.7, 1.2, s * 0.55, 0.22, 0.7, 'catWhite', 6, 4);
  }
  { const g = new THREE.BoxGeometry(0.16, 0.12, 0.1); g.translate(0, 2.38, 0.82); cat.push(tint(g, c('catRed'))); }
  { const g = new THREE.TorusGeometry(0.66, 0.11, 6, 14); g.rotateX(Math.PI / 2); g.translate(0, 1.92, 0.04); cat.push(tint(g, c('catRed'))); }
  blob(0.2, 1, 1, 1, 0, 1.76, 0.7, 'gold', 6, 4);
  // The left paw holds a gold coin.
  blob(0.3, 1, 1, 1, -0.6, 1.25, 0.72, 'catWhite', 6, 4);
  { const g = new THREE.CylinderGeometry(0.42, 0.42, 0.12, 12); g.rotateX(Math.PI / 2); g.scale(0.8, 1.25, 1); g.translate(-0.55, 0.95, 0.98); cat.push(tint(g, c('gold'))); }
  cat.push(...hanzi(1, 0.09, 0.04, c('catInk')).map((g) => g.translate(-0.55, 0.95, 1.04)));
  for (const g of cat) { g.rotateY(YAW); g.translate(catX, T + 0.05, catZ); }
  parts.push(...cat);
  // The waving arm, pivoted at the shoulder.
  const arm = [];
  { const g = new THREE.SphereGeometry(0.32, 8, 6); g.scale(1, 2.3, 1); g.translate(0, 0.6, 0); arm.push(tint(g, c('catWhite'))); }
  { const g = new THREE.SphereGeometry(0.36, 8, 6); g.translate(0, 1.3, 0.05); arm.push(tint(g, c('catWhite'))); }
  { const g = new THREE.BoxGeometry(0.3, 0.26, 0.1); g.translate(0, 1.32, 0.36); arm.push(tint(g, c('catRed'))); }
  const paw = new THREE.Mesh(mergeGeometries(arm, false), propMaterial({ smooth: true }));
  paw.name = 'chinatown-cat-arm';
  const shoulder = new THREE.Vector3(0.88, 1.85, 0.15).applyAxisAngle(new THREE.Vector3(0, 1, 0), YAW);
  paw.position.set(k.x0 + catX + shoulder.x, T + 0.05 + shoulder.y, k.z0 + catZ + shoulder.z);
  paw.rotation.order = 'YXZ';
  k.mover(paw);
  let clock = 0;
  k.updates.push((dt) => { clock += dt; paw.rotation.set(0.5 + 0.45 * Math.sin(clock * 2.6), YAW, -0.12); });
  // The corner blade down the podium's camera corner.
  stackSign(parts, glow, facade('z', z1 + 0.5), x1 + 0.75, B + 2.6, 0, 4, rng, { pixel: 0.16, ink: 'neonYellow', board: 'lacquerDark' });
  k.anchors.cat = { x: k.x0 + catX, z: k.z0 + catZ, y: T };
  k.anchors.door = { x: k.x0 + dx, z: k.z0 + z1 + 1.3 };
  const built = k.finish();
  built.cat = { arm: paw };
  return built;
}

// --- The herb shop arcade --------------------------------------------------------------------
// A long shop with its upper floor carried out over the pavement on red columns: an arcade along
// the +Z side, ARCADE wide and CLEAR high and open at both ends, so the taxi can be sent down it
// between the columns and the jars (`anchors.arcade`). The roof is the herbalist's drying floor:
// round bamboo trays of roots and peel, which is what the block looks like from the air. A gold
// gourd, the trade's sign, hangs off the camera's corner.
const ARCADE = 2.7;
const ARCADE_CLEAR = 2.9;

function createHerbArcade(block, rng) {
  const k = startKit(block, 'chinatown-herbs');
  const { W, D, parts, glow } = k;
  ground(k, 'paving');
  const x0 = 0.9; const x1 = W - 0.9; const z0 = 0.9; const z1 = D - 0.7;
  const zs = z1 - ARCADE - 0.35;        // the shopfront line, inside the arcade
  const H = 6.2;
  const wall = jitterColor(col(rng.pick(['plasterOchre', 'plasterCream', 'plasterRose'])), rng, { l: 0.03 });
  parts.push(span(x0, x1, B - 0.03, B + ARCADE_CLEAR, z0, zs, wall));
  parts.push(span(x0, x1, B + ARCADE_CLEAR, B + H, z0, z1, wall));
  parts.push(span(0, W, B, PAINT_Y, zs, z1 - 0.4, c('pavingRed')));
  // Columns along the street edge, a beam, gold brackets, a lantern in every bay.
  const fc = facade('z', z1);
  const bays = 5;
  for (let n = 0; n <= bays; n++) {
    const x = x0 + 0.25 + ((x1 - x0 - 0.5) * n) / bays;
    parts.push(post(x, z1 - 0.3, B, ARCADE_CLEAR, 0.21, c('lacquerRed'), 8), box(0.6, 0.35, 0.6, x, B, z1 - 0.3, c('stone')));
    for (const s of [-1, 1]) parts.push(span(x + (s < 0 ? -0.6 : 0.2), x + (s < 0 ? -0.2 : 0.6), B + ARCADE_CLEAR - 0.3, B + ARCADE_CLEAR, z1 - 0.4, z1 - 0.2, c('gold')));
    if (n < bays) lantern(parts, glow, x + (x1 - x0 - 0.5) / bays / 2, B + ARCADE_CLEAR - 0.5, z1 - 0.3, 0.27);
  }
  parts.push(fc.slab(x0, x1, B + ARCADE_CLEAR, B + ARCADE_CLEAR + 0.5, 0, 0.1, c('railGreen')));
  for (let n = 0; n < 7; n++) parts.push(...fc.put(hanzi(n * 5 + rng.int(0, 4), 0.07, 0.04, c('gold')), x0 + 1.3 + ((x1 - x0 - 2.6) * n) / 6, B + ARCADE_CLEAR + 0.25, 0.1));
  // The shopfront inside the arcade: all glass and light, a wall of drawers and jars behind it.
  const sfc = facade('z', zs);
  glow.push(sfc.slab(x0 + 0.3, x1 - 0.3, B + 0.5, B + 2.5, 0, 0.04, c('shopGlow')));
  for (let n = 0; n < 16; n++) {
    const u = x0 + 0.7 + ((x1 - x0 - 1.4) * n) / 15;
    parts.push(sfc.slab(u - 0.18, u + 0.18, B + 0.5, B + 0.5 + rng.range(0.4, 1.5), 0.04, 0.07, c(rng.pick(['timberDark', 'crate', 'goodsRed', 'goodsGreen', 'tileGoldDark', 'timberDark']))));
  }
  // The +X end: the arcade's mouth, and the shop's flank with a stacked sign.
  const xf = facade('x', x1);
  windowRow(parts, glow, xf, z0 + 0.5, zs - 0.4, B + 0.9, rng, { n: 3, w: 1.1, h: 1.4, lit: 0.9 });
  parts.push(...pent(xf, z0 + 0.2, zs - 0.1, B + 2.75, 0.8, 0.35, (s) => c(Math.floor(s * 7) % 2 ? 'awningCream' : 'awningGreen'), c('awningGreen'), 7));
  // Upper floor: shuttered windows on both faces, a tile eave over them.
  windowRow(parts, glow, fc, x0 + 0.6, x1 - 0.6, B + ARCADE_CLEAR + 1.0, rng, { n: 6, w: 0.8, h: 1.3, shutter: 'railGreen' });
  windowRow(parts, glow, xf, z0 + 0.6, z1 - 0.6, B + ARCADE_CLEAR + 1.0, rng, { n: 5, w: 0.8, h: 1.3, shutter: 'railGreen' });
  parts.push(...tileRoof(x0 - 0.7, x1 + 0.7, z0 - 0.7, z1 + 0.7, B + H - 0.25, { run: 1.25, rise: 0.6, flick: 0.5, tile: 'tileGrey', ridge: false, N: 8, M: 2 }));
  // The drying floor.
  const R = B + H + 0.35;
  parts.push(span(x0 + 0.5, x1 - 0.5, B + H, R, z0 + 0.5, z1 - 0.5, wall.clone().multiplyScalar(0.82)));
  parts.push(span(x0 + 0.62, x1 - 0.62, R, R + 0.04, z0 + 0.62, z1 - 0.62, c('flatRoofLight')));
  const herbs = ['goodsOrange', 'goodsRed', 'tileGoldDark', 'goodsGreen', 'brickBrown', 'goodsWhite', 'goodsPurple'];
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 4; j++) {
      if (i < 2 && j < 2) continue;                         // the stair house stands there
      const tx = x0 + 1.9 + i * 1.95 + rng.range(-0.12, 0.12); const tz = z0 + 1.9 + j * 2.25 + rng.range(-0.12, 0.12);
      parts.push(box(0.9, 0.3, 0.06, tx, R + 0.04, tz, c('timberDark')), box(0.06, 0.3, 0.9, tx, R + 0.04, tz, c('timberDark')));
      parts.push(post(tx, tz, R + 0.34, 0.08, 0.78, c('bamboo'), 12), post(tx, tz, R + 0.42, 0.03, 0.66, c(rng.pick(herbs)), 12));
    }
  }
  parts.push(span(x0 + 0.9, x0 + 3.7, R, R + 2.0, z0 + 0.9, z0 + 4.0, c('plasterGrey')));
  parts.push(...tileRoof(x0 + 0.5, x0 + 4.1, z0 + 0.5, z0 + 4.4, R + 2.0, { rise: 1.0, flick: 0.45, tile: 'tileGrey' }));
  glow.push(span(x0 + 1.6, x0 + 3.0, R + 0.6, R + 1.5, z0 + 4.0, z0 + 4.03, c('shopGlow')));
  // The gourd on the corner, and the blade sign down the flank.
  const gx = x1 + 0.75; const gz = z1 + 0.1;
  parts.push(span(x1 - 0.2, gx + 0.06, B + 5.3, B + 5.4, gz - 0.05, gz + 0.05, c('iron')), box(0.05, 0.5, 0.05, gx, B + 4.85, gz, c('iron')));
  parts.push(ball(gx, B + 3.55, gz, 0.74, c('gold'), 1, 10, 7), ball(gx, B + 4.5, gz, 0.46, c('gold'), 1, 10, 7), post(gx, gz, B + 4.05, 0.14, 0.36, c('bannerRed'), 8));
  stackSign(parts, glow, facade('z', zs - 0.6), x1 + 0.62, B + ARCADE_CLEAR + 1.6, 0, 3, rng, { pixel: 0.16, ink: 'neonGreen' });
  parts.push(span(x1, x1 + 0.2, B + ARCADE_CLEAR + 2.8, B + ARCADE_CLEAR + 2.9, zs - 0.6, zs - 0.5, c('iron')));
  k.anchors.arcade = { z: k.z0 + (zs + z1 - 0.5) / 2, x0: k.x0, x1: k.x0 + W, w: z1 - 0.5 - zs, clear: ARCADE_CLEAR };
  return k.finish();
}

export { createDimSumPalace, createDragonSquare, createHerbArcade, createNightMarket, createPagoda, createTeaGarden };
