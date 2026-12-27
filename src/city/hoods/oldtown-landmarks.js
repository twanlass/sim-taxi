import * as THREE from 'three';
import { benchParts, treeParts } from '../props.js';
import { wordParts } from '../roadside.js';
import {
  LOT_Y, PAINT_Y, MAT, archWall, assemble, ball, box, boxYaw, c, cone, cyl, disc, facet, gable, lampPost,
  lancet, paint, place, plate, prism, pyramid, quadX, quadY, quadZ, roofSlabs, span, surf, taper, tint,
} from './oldtown-parts.js';

// Old Town's set pieces: a whole block each, one of each a city (city/hoods/oldtown.js lists them
// in `HOOD.landmarks`; docs/hoods/oldtown.md says what each is for). Built in block-local
// coordinates, +X and +Z toward the camera, and every one hands back `anchors` in world
// coordinates for whatever the game later hangs on it (a lane to drive, a thing to knock over).

const Y = LOT_Y;
/** Half the block (13.5), and how far a set piece's own ground reaches: just short of the kerb. */
const G = 6.45;
const PRODUCE = ['produceRed', 'produceOrange', 'produceGreen', 'produceYellow', 'producePurple'];
const STAINED = ['glassRuby', 'glassSapphire', 'glassGold', 'glassEmerald', 'glassViolet'];

const ground = (S, name, mat = MAT.PAVING) => S.push(surf(quadY(-G, G, -G, G, Y, c(name)), mat, MAT.NONE));
const tree = (out, block, x, z, rng, height) => out.world.push(...treeParts(block.bounds.cx + x, block.bounds.cz + z, rng, { height }));
const at = (block, x, z) => ({ x: block.bounds.cx + x, z: block.bounds.cz + z });

/** A market stall: four posts, a counter of produce and a striped awning sloping to its front (+Z before `yaw`). */
function stall(S, rng, x, z, yaw, awning) {
  const P = [];
  for (const [px, pz] of [[-0.95, -0.5], [0.95, -0.5], [-0.95, 0.55], [0.95, 0.55]]) {
    P.push(box(0.08, pz > 0 ? 1.85 : 2.3, 0.08, px, Y, pz, c('woodDark')));
  }
  P.push(box(1.9, 0.75, 0.8, 0, Y, 0, c('wood')));
  for (let k = 0; k < 3; k++) P.push(box(0.52, 0.2 + rng.range(0, 0.12), 0.62, -0.62 + k * 0.62, Y + 0.75, 0, c(rng.pick(PRODUCE))));
  for (let k = 0; k < 5; k++) {
    const g = new THREE.BoxGeometry(0.44, 0.05, 1.5);
    g.rotateX(0.4);
    g.translate(-0.88 + k * 0.44, Y + 2.12, 0.05);
    P.push(paint(g, c(k % 2 ? 'awningCream' : awning)));
  }
  place(P, yaw, x, z);
  S.push(...P);
}

/** A barrel standing up, or lying along `axis`. */
function barrel(S, x, y, z, axis = 'y', r = 0.36, len = 0.85) {
  const parts = [
    new THREE.CylinderGeometry(r * 0.86, r * 0.86, len, 10),
    new THREE.CylinderGeometry(r, r, len * 0.5, 10),
  ].map((g) => paint(g, c('barrel')));
  for (const dy of [-len * 0.36, len * 0.36]) {
    const hoop = new THREE.CylinderGeometry(r * 0.92, r * 0.92, 0.07, 10);
    hoop.translate(0, dy, 0);
    parts.push(paint(hoop, c('barrelHoop')));
  }
  for (const g of parts) {
    if (axis === 'z') g.rotateX(Math.PI / 2);
    if (axis === 'x') g.rotateZ(Math.PI / 2);
    g.translate(x, y + (axis === 'y' ? len / 2 : r), z);
  }
  S.push(...parts);
}

// --- The clock tower --------------------------------------------------------------------------------
// A stone belfry over a cobbled square: a lit clock on the two faces the camera sees, its hands
// turning (a lap of the minute hand a minute, so it is seen to move), an open bell stage with the
// bell swinging in it, and a copper spire. Market stalls, lamps and benches out on the setts.
const CLOCK = { x: -1.7, z: -1.7, w: 2.8, shaft: 6.9, stage: 2.7, belfry: 2.0, spire: 4.2 };

function createClockTower(block, rng) {
  const out = { solid: [], glow: [], world: [], movers: [] };
  const { solid: S, glow: Gl } = out;
  const { x: tx, z: tz, w } = CLOCK;
  const stone = tint('stone', rng, 0.02);
  const pale = tint('stoneLight', rng, 0.02);
  const trim = c('trimStone');
  ground(S, 'cobble');
  // The setts are laid in rings round the tower.
  S.push(plate(5.6, tx + 1.2, PAINT_Y, tz + 1.2, c('cobbleDark'), 28));
  S.push(plate(4.7, tx + 1.2, PAINT_Y + 0.012, tz + 1.2, c('cobbleLight'), 28));
  S.push(plate(3.4, tx + 1.2, PAINT_Y + 0.024, tz + 1.2, c('cobbleDark'), 28));
  S.push(plate(2.9, tx + 1.2, PAINT_Y + 0.036, tz + 1.2, c('cobble'), 28));

  // Plinth and steps, then the shaft, battered in a little toward the top.
  S.push(surf(box(w + 1.5, 0.28, w + 1.5, tx, Y, tz, c('stoneDark')), MAT.NONE, MAT.ASHLAR));
  S.push(surf(box(w + 0.8, 0.28, w + 0.8, tx, Y + 0.28, tz, c('stoneDark')), MAT.NONE, MAT.ASHLAR));
  const y0 = Y + 0.56;
  S.push(surf(taper(box(w, CLOCK.shaft, w, tx, y0, tz, stone), y0, y0 + CLOCK.shaft, 0.93, 0.93, tx, tz), MAT.NONE, MAT.ASHLAR));
  const half = w / 2;
  // What the two seen faces carry, built facing +Z and turned for the +X face.
  for (const yaw of [0, Math.PI / 2]) {
    const P = [];
    const Q = [];
    P.push(lancet(0, y0, 1.0, 1.2, half + 0.03, trim));
    P.push(lancet(0, y0, 0.78, 1.1, half + 0.06, c('doorOak')));
    for (const [y, lit] of [[y0 + 2.6, false], [y0 + 4.3, true]]) {
      const zf = half * (1 - 0.07 * ((y - y0) / CLOCK.shaft)) + 0.04;
      P.push(lancet(0, y - 0.06, 0.46, 0.72, zf, trim));
      (lit ? Q : P).push(lancet(0, y, 0.3, 0.6, zf + 0.03, c(lit ? 'windowLit' : 'windowDark')));
    }
    place(P, yaw, tx, tz);
    place(Q, yaw, tx, tz);
    S.push(...P);
    Gl.push(...Q);
  }
  // The clock stage: a pale cube corbelled out over the shaft, a face on each seen side.
  const y1 = y0 + CLOCK.shaft;
  const sw = w + 0.3;
  S.push(box(sw + 0.2, 0.2, sw + 0.2, tx, y1, tz, trim));
  S.push(surf(box(sw, CLOCK.stage, sw, tx, y1 + 0.2, tz, pale), MAT.NONE, MAT.ASHLAR));
  const cy = y1 + 0.2 + CLOCK.stage / 2;
  const R = 1.12;
  for (const yaw of [0, Math.PI / 2]) {
    const P = [disc(R + 0.14, 0.1, 0, cy, sw / 2 + 0.05, 'z', c('iron'), 24)];
    const Q = [disc(R, 0.06, 0, cy, sw / 2 + 0.13, 'z', c('clockFaceLit'), 24)];
    for (let k = 0; k < 12; k++) {
      const tick = new THREE.BoxGeometry(k % 3 ? 0.07 : 0.11, k % 3 ? 0.17 : 0.3, 0.03);
      tick.translate(0, R - 0.24, 0);
      tick.rotateZ((k * Math.PI) / 6);
      tick.translate(0, cy, sw / 2 + 0.175);
      P.push(paint(tick, c('clockNumeral')));
    }
    P.push(disc(0.1, 0.1, 0, cy, sw / 2 + 0.21, 'z', c('bell'), 8));
    place(P, yaw, tx, tz);
    place(Q, yaw, tx, tz);
    S.push(...P);
    Gl.push(...Q);
  }
  // The hands: a mesh each on its own pivot at the middle of its face.
  const hand = (name, len, wide, face) => {
    const g = new THREE.BoxGeometry(face === 'z' ? wide : 0.04, len, face === 'z' ? 0.04 : wide);
    g.translate(0, len / 2 - 0.14, 0);
    const lift = sw / 2 + 0.23 + (name.startsWith('minute') ? 0.05 : 0);
    out.movers.push({ name, parts: [paint(g, c('clockHand'))], at: face === 'z' ? [tx, cy, tz + lift] : [tx + lift, cy, tz] });
  };
  hand('hour-z', 0.68, 0.13, 'z');
  hand('minute-z', 1.02, 0.09, 'z');
  hand('hour-x', 0.68, 0.13, 'x');
  hand('minute-x', 1.02, 0.09, 'x');

  // The belfry: an arch a side, the bell hung in the middle.
  const y2 = y1 + 0.2 + CLOCK.stage;
  S.push(box(sw + 0.3, 0.2, sw + 0.3, tx, y2, tz, trim));
  const bw = w + 0.1;
  const open = [{ u: 0, w: 1.5, h: 1.65 }];
  for (const s of [-1, 1]) {
    S.push(surf(archWall(bw, CLOCK.belfry, open, 0.4, tx, y2 + 0.2, tz + s * (bw / 2 - 0.2), pale), MAT.NONE, MAT.ASHLAR));
    S.push(surf(archWall(bw, CLOCK.belfry, open, 0.4, tx + s * (bw / 2 - 0.2), y2 + 0.2, tz, pale, { axis: 'x' }), MAT.NONE, MAT.ASHLAR));
  }
  S.push(span(tx - bw / 2 + 0.4, tx + bw / 2 - 0.4, y2 + 0.2, y2 + 0.24, tz - bw / 2 + 0.4, tz + bw / 2 - 0.4, c('woodDark')));
  const bellY = y2 + 0.2 + CLOCK.belfry - 0.15;
  const bell = [
    box(1.5, 0.16, 0.16, 0, -0.08, 0, c('woodDark')),
    cyl(0.2, 0.3, 0.3, 0, -0.42, 0, c('bell'), 10),
    cyl(0.3, 0.58, 0.55, 0, -0.97, 0, c('bell'), 10),
    cyl(0.07, 0.09, 0.3, 0, -1.2, 0, c('iron'), 6),
  ];
  out.movers.push({ name: 'bell', parts: bell, at: [tx, bellY, tz] });
  // The spire: copper gone green, a pinnacle a corner, a gilt ball.
  const y3 = y2 + 0.2 + CLOCK.belfry;
  S.push(box(sw + 0.5, 0.22, sw + 0.5, tx, y3, tz, trim));
  S.push(surf(pyramid(sw + 0.2, sw + 0.2, CLOCK.spire, tx, y3 + 0.22, tz, c('copper')), MAT.SEAM, MAT.SEAM));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    S.push(box(0.4, 0.5, 0.4, tx + sx * (sw / 2 + 0.02), y3 + 0.22, tz + sz * (sw / 2 + 0.02), pale));
    S.push(pyramid(0.44, 0.44, 0.9, tx + sx * (sw / 2 + 0.02), y3 + 0.72, tz + sz * (sw / 2 + 0.02), c('copperDark')));
  }
  S.push(ball(0.2, tx, y3 + 0.22 + CLOCK.spire + 0.1, tz, c('signGold')));

  // The square: stalls, lamps, benches, a tree in each back corner.
  const stalls = [[3.6, 4.6, 0], [4.9, 0.6, Math.PI / 2], [-3.4, 4.9, 0]].filter(() => rng.chance(0.85));
  for (const [x, z, yaw] of stalls) stall(S, rng, x, z, yaw, rng.pick(['awningRed', 'awningGreen', 'awningBlue', 'awningMustard']));
  for (const [x, z] of [[5.9, 5.9], [-5.9, 5.9], [5.9, -5.9], [1.9, 1.9]]) lampPost(S, Gl, x, z);
  out.world.push(...benchParts(block.bounds.cx + 0.9, block.bounds.cz + 4.4, Y, 0, rng));
  out.world.push(...benchParts(block.bounds.cx + 3.9, block.bounds.cz - 2.6, Y, Math.PI / 2, rng));
  tree(out, block, -5.3, 1.6, rng, 4.2);
  tree(out, block, 1.8, -5.4, rng, 3.8);

  const built = assemble(block, 'oldtown-clocktower', out);
  let t = rng.range(0, 60);
  const m = built.moving;
  const update = (dt) => {
    t += dt;
    const minute = (t / 60) * Math.PI * 2;
    m['minute-z'].rotation.z = -minute;
    m['hour-z'].rotation.z = -minute / 12 - 1.1;
    m['minute-x'].rotation.x = -minute;
    m['hour-x'].rotation.x = -minute / 12 - 1.1;
    m.bell.rotation.z = Math.sin(t * 2.3) * 0.42;
  };
  update(0);
  return {
    ...built, update,
    anchors: {
      tower: { ...at(block, tx, tz), w: w + 1.5 },
      square: { ...at(block, 0, 0), w: 2 * G },
      stalls: stalls.map(([x, z]) => ({ ...at(block, x, z), r: 1.2 })),
    },
  };
}

// --- The cathedral ----------------------------------------------------------------------------------
// Nave along x with its west front turned to +X: a rose window over a pointed door, aisles and
// flying buttresses down the +Z side with stained glass between them, an apse at the far end, and a
// tower with a slate spire at the front corner. All the glass is lit.
function createCathedral(block, rng) {
  const out = { solid: [], glow: [], world: [] };
  const { solid: S, glow: Gl } = out;
  const stone = tint(rng.pick(['stone', 'stoneWarm']), rng, 0.02);
  const pale = tint('stoneLight', rng, 0.02);
  const trim = c('trimStone');
  const roof = tint(rng.pick(['slate', 'slateBlue']), rng);
  const N = { x0: -4.2, x1: 3.2, hz: 2.2, h: 5.7, rise: 2.5 };       // the nave
  const A = { z: 3.75, h: 2.8, rise: 1.0 };                          // the aisles' outer wall and eaves
  const len = N.x1 - N.x0;
  const mx = (N.x0 + N.x1) / 2;
  S.push(surf(quadY(-G, G, -G, G, Y, c('grass')), MAT.LAWN, MAT.NONE));
  S.push(surf(quadY(N.x1, G, -2.6, 2.6, PAINT_Y, c('cobble')), MAT.PAVING, MAT.NONE));

  S.push(surf(span(N.x0, N.x1, Y, Y + N.h, -N.hz, N.hz, stone), MAT.NONE, MAT.ASHLAR));
  S.push(surf(gable(2 * N.hz, len, N.rise, mx, Y + N.h, 0, stone, 'x'), MAT.NONE, MAT.ASHLAR));
  S.push(...roofSlabs(2 * N.hz, len, N.rise, mx, Y + N.h, 0, roof, { axis: 'x', verge: 0, mat: MAT.SHINGLE }));
  for (const s of [-1, 1]) {
    // Sorted by hand: a span built off a sign comes out inside out on one side.
    S.push(surf(span(N.x0, N.x1, Y, Y + A.h, s > 0 ? N.hz : -A.z, s > 0 ? A.z : -N.hz, stone), MAT.NONE, MAT.ASHLAR));
    // The aisle's lean-to roof. `prism` along x maps the outline's own x to −z.
    S.push(surf(prism([[-s * N.hz, 0], [-s * (A.z + 0.15), 0], [-s * N.hz, A.rise]], len, mx, Y + A.h, 0, roof, 'x'), MAT.SHINGLE, MAT.NONE));
  }
  // Buttress piers along the +Z aisle, each with a pinnacle and a flyer up to the nave wall.
  const piers = Array.from({ length: 5 }, (_, k) => N.x0 + 0.25 + (k * (len - 0.5)) / 4);
  for (const x of piers) {
    S.push(surf(box(0.42, 3.7, 0.75, x, Y, A.z + 0.3, pale), MAT.NONE, MAT.ASHLAR));
    S.push(pyramid(0.42, 0.75, 0.85, x, Y + 3.7, A.z + 0.3, trim));
    const fly = new THREE.BoxGeometry(0.24, 0.24, 2.35);
    fly.rotateX(0.62);
    fly.translate(x, Y + 4.35, (N.hz + A.z + 0.3) / 2 + 0.1);
    S.push(paint(fly, pale));
  }
  // Glass: a lancet a bay in the aisle, a taller one in the clerestory above it.
  piers.slice(0, -1).forEach((x, k) => {
    const u = x + (len - 0.5) / 8;
    S.push(lancet(u, Y + 0.72, 0.74, 1.1, A.z + 0.03, trim));
    Gl.push(lancet(u, Y + 0.8, 0.56, 1.0, A.z + 0.06, c(STAINED[k % 5])));
    S.push(quadZ(u - 0.03, u + 0.03, Y + 0.8, Y + 2.2, A.z + 0.09, trim));
    S.push(lancet(u, Y + 3.95, 0.7, 0.85, N.hz + 0.03, trim));
    Gl.push(lancet(u, Y + 4.0, 0.52, 0.78, N.hz + 0.06, c(STAINED[(k + 2) % 5])));
  });
  // The apse: half an octagon drum on the −X end, under its own roof.
  S.push(surf(facet(N.hz, N.hz, N.h - 0.6, N.x0, Y, 0, stone), MAT.NONE, MAT.ASHLAR));
  S.push(surf(facet(0.05, N.hz + 0.15, 2.2, N.x0, Y + N.h - 0.6, 0, roof), MAT.SHINGLE, MAT.SHINGLE));
  // A fleche on the ridge.
  S.push(facet(0.3, 0.36, 0.7, mx - 0.6, Y + N.h + N.rise - 0.1, 0, pale, 6));
  S.push(facet(0.02, 0.4, 2.3, mx - 0.6, Y + N.h + N.rise + 0.6, 0, c('copper'), 6));

  // The west front on +X: built facing +Z about its own middle, then turned.
  const F = { w: 5.6, d: 0.8, h: 6.0 };
  const P = [];
  const Q = [];
  P.push(surf(span(-F.w / 2, F.w / 2, Y, Y + F.h, -F.d, 0, pale), MAT.NONE, MAT.ASHLAR));
  P.push(surf(gable(F.w, F.d, 2.9, 0, Y + F.h, -F.d / 2, pale), MAT.NONE, MAT.ASHLAR));
  P.push(span(-F.w / 2 - 0.1, F.w / 2 + 0.1, Y + F.h - 0.1, Y + F.h + 0.1, -F.d - 0.05, 0.14, trim));
  for (const s of [-1, 1]) {
    P.push(surf(box(0.6, F.h + 1.2, 1.0, s * (F.w / 2 - 0.1), Y, -0.4, stone), MAT.NONE, MAT.ASHLAR));
    P.push(pyramid(0.6, 1.0, 1.1, s * (F.w / 2 - 0.1), Y + F.h + 1.2, -0.4, trim));
  }
  // The door, deep in three orders of arch.
  P.push(lancet(0, Y, 2.5, 2.0, 0.03, trim));
  P.push(lancet(0, Y, 2.0, 1.9, 0.06, stone));
  P.push(lancet(0, Y, 1.5, 1.8, 0.09, c('doorOak')));
  P.push(quadZ(-0.03, 0.03, Y, Y + 2.9, 0.12, c('iron')));
  // The rose.
  const ry = Y + 5.3;
  P.push(disc(1.42, 0.12, 0, ry, 0.06, 'z', trim, 24));
  Q.push(disc(1.2, 0.06, 0, ry, 0.15, 'z', c('glassSapphire'), 24));
  Q.push(disc(0.7, 0.06, 0, ry, 0.18, 'z', c('glassRuby'), 16));
  Q.push(disc(0.3, 0.06, 0, ry, 0.21, 'z', c('glassGold'), 10));
  for (let k = 0; k < 8; k++) {
    const spoke = new THREE.BoxGeometry(0.07, 1.22, 0.05);
    spoke.translate(0, 0.61, 0);
    spoke.rotateZ((k * Math.PI) / 4);
    spoke.translate(0, ry, 0.245);
    P.push(paint(spoke, trim));
  }
  for (const u of [-1.75, 1.75]) {
    P.push(lancet(u, Y + 1.0, 0.6, 1.5, 0.03, trim));
    Q.push(lancet(u, Y + 1.08, 0.42, 1.4, 0.06, c(u < 0 ? 'glassEmerald' : 'glassViolet')));
  }
  Q.push(lancet(0, Y + 7.0, 0.4, 0.5, 0.06, c('glassGold')));
  place(P, Math.PI / 2, N.x1 + F.d, 0);
  place(Q, Math.PI / 2, N.x1 + F.d, 0);
  S.push(...P);
  Gl.push(...Q);
  // Steps down to the street.
  const fx = N.x1 + F.d;
  for (let k = 0; k < 3; k++) S.push(surf(span(fx, fx + 1.5 - k * 0.42, Y + k * 0.17, Y + (k + 1) * 0.17, -1.9 + k * 0.2, 1.9 - k * 0.2, c('stoneLight')), MAT.NONE, MAT.NONE));

  // The tower at the front's −Z corner, and its spire.
  const T = { x: 2.6, z: -4.1, w: 2.7, h: 9.4 };
  S.push(surf(taper(box(T.w, T.h, T.w, T.x, Y, T.z, stone), Y, Y + T.h, 0.94, 0.94, T.x, T.z), MAT.NONE, MAT.ASHLAR));
  for (const y of [Y + 3.2, Y + 6.1]) S.push(box(T.w + 0.06, 0.16, T.w + 0.06, T.x, y, T.z, trim));
  for (const yaw of [0, Math.PI / 2]) {
    const B = [];
    const L = [];
    for (const u of [-0.55, 0.55]) {
      B.push(lancet(u, Y + 6.65, 0.62, 1.5, T.w / 2 - 0.04, trim));
      B.push(lancet(u, Y + 6.72, 0.44, 1.4, T.w / 2 - 0.01, c('windowDark')));
    }
    B.push(lancet(0, Y + 3.7, 0.6, 1.2, T.w / 2 - 0.02, trim));
    L.push(lancet(0, Y + 3.78, 0.42, 1.1, T.w / 2 + 0.01, c('windowLit')));
    place(B, yaw, T.x, T.z);
    place(L, yaw, T.x, T.z);
    S.push(...B);
    Gl.push(...L);
  }
  S.push(box(T.w + 0.2, 0.25, T.w + 0.2, T.x, Y + T.h, T.z, trim));
  S.push(surf(facet(0.03, T.w / 2 + 0.05, 5.6, T.x, Y + T.h + 0.25, T.z, roof), MAT.SHINGLE, MAT.SHINGLE));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    S.push(pyramid(0.5, 0.5, 1.5, T.x + sx * (T.w / 2 - 0.2), Y + T.h + 0.25, T.z + sz * (T.w / 2 - 0.2), trim));
  }
  S.push(ball(0.16, T.x, Y + T.h + 5.9, T.z, c('signGold')));

  // The churchyard on the +Z side: old stones, a yew, a lamp by the steps.
  const stones = [];
  for (let k = 0; k < 7; k++) {
    const x = -5.4 + k * 1.45 + rng.jitter(0.3);
    const z = 5.2 + rng.jitter(0.5);
    if (x > 2.6) continue;
    S.push(boxYaw(0.42, rng.range(0.5, 0.85), 0.12, x, Y, z, rng.jitter(0.25), tint('stoneDark', rng)));
    stones.push({ ...at(block, x, z), r: 0.4 });
  }
  lampPost(S, Gl, 5.6, 2.9);
  lampPost(S, Gl, 5.6, -2.9);
  tree(out, block, 4.7, 5.0, rng, 3.6);
  tree(out, block, -5.3, -5.0, rng, 4.4);
  return {
    ...assemble(block, 'oldtown-cathedral', out),
    anchors: { steps: at(block, fx + 1.0, 0), door: at(block, fx, 0), stones },
  };
}

// --- The market hall --------------------------------------------------------------------------------
// An iron-and-glass shed with a lane straight through it from the −X street to the +X street:
// arched iron bays down the long sides, a brick end with a portal the taxi fits through, a glazed
// roof with a lantern along the ridge, stalls inside and more spilling out along +Z.
const HALL = { hx: 5.9, hz: 3.7, eave: 3.7, rise: 2.1, lane: 3.8, clear: 3.3 };

function createMarketHall(block, rng) {
  const out = { solid: [], glow: [], world: [] };
  const { solid: S, glow: Gl } = out;
  const { hx, hz, eave, rise } = HALL;
  const iron = c('marketIron');
  const brick = tint(rng.pick(['brickRed', 'brickOchre', 'brickBrown']), rng, 0.02);
  const glass = c('marketGlass');
  ground(S, 'cobble');
  // The lane, kerb to kerb, and the hall's own floor either side of it.
  S.push(quadY(-6.75, 6.75, -HALL.lane / 2, HALL.lane / 2, PAINT_Y, c('cobbleDark')));
  for (const s of [-1, 1]) S.push(quadY(-hx, hx, s > 0 ? HALL.lane / 2 : -hz, s > 0 ? hz : -HALL.lane / 2, PAINT_Y, c('stoneLight')));

  // The long sides: six iron arches a side on slim columns, a brick dwarf wall in the outer bays.
  const bays = 6;
  const pitch = (2 * hx) / bays;
  const opens = Array.from({ length: bays }, (_, k) => ({ u: -hx + (k + 0.5) * pitch, w: pitch - 0.3, h: eave - 0.35 }));
  for (const s of [-1, 1]) {
    S.push(archWall(2 * hx, eave, opens, 0.16, 0, Y, s * hz, iron));
    for (let k = 0; k <= bays; k++) S.push(cyl(0.1, 0.13, eave, -hx + k * pitch, Y, s * hz, iron, 8));
    S.push(span(-hx - 0.1, hx + 0.1, Y + eave, Y + eave + 0.18, s * hz - 0.2, s * hz + 0.2, iron));
  }
  // The ends: brick, the lane's portal in the middle and a lower arch either side, glass above.
  const endOpens = [{ u: 0, w: HALL.lane - 0.4, h: HALL.clear }, { u: -2.75, w: 1.2, h: 2.5 }, { u: 2.75, w: 1.2, h: 2.5 }];
  for (const s of [-1, 1]) {
    S.push(surf(archWall(2 * hz, eave, endOpens, 0.4, s * (hx - 0.2), Y, 0, brick, { axis: 'x' }), MAT.NONE, MAT.BRICK));
    S.push(gable(2 * hz, 0.2, rise, s * (hx - 0.2), Y + eave, 0, iron, 'x'));
  }
  // The fan of glass in the +X gable, lit.
  const fan = [];
  const fanL = [];
  fanL.push(gable(2 * hz - 0.7, 0.02, rise - 0.35, 0, Y + eave + 0.12, 0.12, c('marketGlassLit')));
  for (let k = -3; k <= 3; k++) {
    const u = (k * (hz - 0.5)) / 3.4;
    fan.push(quadZ(u - 0.04, u + 0.04, Y + eave + 0.12, Y + eave + 0.12 + (rise - 0.4) * (1 - Math.abs(u) / (hz - 0.35)), 0.16, iron));
  }
  place(fan, Math.PI / 2, hx - 0.2, 0);
  place(fanL, Math.PI / 2, hx - 0.2, 0);
  S.push(...fan);
  Gl.push(...fanL);
  // The roof: glass on iron ribs, and a raised lantern along the ridge.
  S.push(...roofSlabs(2 * hz, 2 * hx - 0.5, rise, 0, Y + eave + 0.18, 0, glass, { axis: 'x', verge: 0, over: 0.35, thick: 0.1, mat: MAT.NONE }));
  for (let k = 0; k <= bays; k++) {
    S.push(...roofSlabs(2 * hz, 0.14, rise, -hx + 0.07 + k * (pitch - 0.14 / bays), Y + eave + 0.2, 0, iron, { axis: 'x', verge: 0, over: 0.4, thick: 0.16, mat: MAT.NONE }));
  }
  for (const s of [-1, 1]) for (const f of [0.3, 0.62]) {
    S.push(box(2 * hx - 0.5, 0.1, 0.12, 0, Y + eave + 0.3 + rise * f, s * hz * (1 - f), iron));
  }
  const ly = Y + eave + 0.18 + rise - 0.35;
  S.push(span(-hx + 1.0, hx - 1.0, ly, ly + 0.95, -0.8, 0.8, iron));
  S.push(...roofSlabs(1.6, 2 * hx - 2.0, 0.5, 0, ly + 0.95, 0, glass, { axis: 'x', verge: 0.15, over: 0.2, thick: 0.08, mat: MAT.NONE }));
  for (let k = 0; k < 9; k++) {
    const u = -hx + 1.5 + k * ((2 * hx - 3.0) / 8);
    Gl.push(quadZ(u - 0.42, u + 0.42, ly + 0.22, ly + 0.78, 0.83, c('marketGlassLit')));
  }
  Gl.push(quadX(-0.6, 0.6, ly + 0.22, ly + 0.78, hx - 0.97, c('marketGlassLit')));

  // Inside: a counter a bay down both sides of the lane, lamps hung along its middle.
  for (let k = 0; k < bays; k++) {
    const u = -hx + (k + 0.5) * pitch;
    for (const s of [-1, 1]) {
      S.push(box(pitch - 0.5, 0.8, 0.9, u, Y, s * (hz - 0.85), c('wood')));
      for (let j = 0; j < 2; j++) S.push(box(pitch / 2 - 0.35, 0.22 + rng.range(0, 0.15), 0.75, u - pitch / 4 + 0.12 + j * (pitch / 2 - 0.24), Y + 0.8, s * (hz - 0.85), c(rng.pick(PRODUCE))));
    }
    if (k % 2 === 0 || k === bays - 1) {
      Gl.push(box(0.26, 0.3, 0.26, u, Y + HALL.clear + 0.15, 0, c('lamp')));
      S.push(box(0.04, 0.5, 0.04, u, Y + HALL.clear + 0.45, 0, c('iron')));
    }
  }
  // The name, over the middle bays of the +Z side and over the portal.
  S.push(span(-1.9, 1.9, Y + eave + 0.02, Y + eave + 1.0, hz + 0.2, hz + 0.3, c('signBlack')));
  const word = wordParts('MART', 0.06, c('bulbWarm'), 0.17);
  word.forEach((g) => g.translate(0, Y + eave + 0.5, hz + 0.3));
  Gl.push(...word);

  // Spilling out along +Z: awninged stalls, crates, a couple of barrels.
  const stalls = [];
  for (const x of [-4.2, -1.4, 1.5, 4.3]) {
    if (!rng.chance(0.85)) continue;
    stall(S, rng, x + rng.jitter(0.25), 5.2, 0, rng.pick(['awningRed', 'awningGreen', 'awningBlue', 'awningMustard']));
    stalls.push({ ...at(block, x, 5.2), r: 1.2 });
  }
  for (let k = 0; k < 5; k++) {
    const x = rng.range(-5.6, 5.6);
    S.push(boxYaw(0.6, 0.4, 0.45, x, Y, -5.0 - rng.range(0, 0.9), rng.jitter(0.5), c('crate')));
    if (rng.chance(0.5)) S.push(boxYaw(0.55, 0.36, 0.42, x + 0.05, Y + 0.4, -5.1, rng.jitter(0.5), c('crate')));
  }
  lampPost(S, Gl, 6.0, 2.6);
  lampPost(S, Gl, 6.0, -2.6);
  return {
    ...assemble(block, 'oldtown-market', out),
    anchors: {
      lane: { ...at(block, 0, 0), x0: block.bounds.x0, x1: block.bounds.x1, w: HALL.lane - 0.4, clear: HALL.clear, axis: 'x' },
      stalls,
    },
  };
}

// --- The city gate ----------------------------------------------------------------------------------
// What is left of the town wall: a gate tower astride a lane that runs through the block from the
// −X street to the +X street, round turrets on its corners, a portcullis hung in the arch, and a
// stretch of crenellated curtain wall either side ending in a bastion. The banners sway.
const GATE = { hx: 2.4, hz: 3.0, lane: 3.8, arch: 3.9, h: 7.6, wall: 4.3 };

function createCityGate(block, rng) {
  const out = { solid: [], glow: [], world: [], movers: [] };
  const { solid: S, glow: Gl } = out;
  const { hx, hz, lane, arch, h } = GATE;
  const stone = tint(rng.pick(['stone', 'stoneWarm', 'stoneMoss']), rng, 0.02);
  const dark = tint('stoneDark', rng, 0.02);
  const pale = tint('stoneLight', rng, 0.02);
  const trim = c('trimStone');
  const roof = tint(rng.pick(['tileDark', 'slate', 'tile']), rng);
  S.push(surf(quadY(-G, G, -G, G, Y, c('grass')), MAT.LAWN, MAT.NONE));
  S.push(surf(quadY(0, G, -G, G, PAINT_Y, c('cobble')), MAT.PAVING, MAT.NONE));
  S.push(quadY(-6.75, 6.75, -lane / 2, lane / 2, PAINT_Y + 0.012, c('cobbleDark')));

  // The tower: a pier either side of the passage, an arched face front and back, the block over it.
  const top = arch + 0.7;
  for (const s of [-1, 1]) {
    S.push(surf(span(-hx + 0.5, hx - 0.5, Y, Y + top, s > 0 ? lane / 2 : -hz, s > 0 ? hz : -lane / 2, stone), MAT.NONE, MAT.ASHLAR));
    S.push(surf(archWall(2 * hz, top, [{ u: 0, w: lane, h: arch }], 0.5, s * (hx - 0.25), Y, 0, stone, { axis: 'x' }), MAT.NONE, MAT.ASHLAR));
  }
  S.push(span(-hx + 0.5, hx - 0.5, Y + arch, Y + top, -lane / 2, lane / 2, dark));
  S.push(surf(span(-hx, hx, Y + top, Y + h, -hz, hz, stone), MAT.NONE, MAT.ASHLAR));
  S.push(span(-hx - 0.2, hx + 0.2, Y + h, Y + h + 0.3, -hz - 0.2, hz + 0.2, pale));
  // Merlons round the parapet, and a hipped roof inside them.
  const py = Y + h + 0.3;
  for (let k = 0; k < 6; k++) {
    const z = -hz + 0.1 + (k * (2 * hz - 0.2)) / 5;
    for (const s of [-1, 1]) S.push(box(0.4, 0.6, 0.62, s * (hx + 0.0), py, z, pale));
  }
  for (let k = 1; k < 4; k++) {
    const x = -hx + (k * 2 * hx) / 4;
    for (const s of [-1, 1]) S.push(box(0.62, 0.6, 0.4, x, py, s * hz, pale));
  }
  S.push(surf(pyramid(2 * hx - 0.5, 2 * hz - 0.5, 2.3, 0, py, 0, roof), MAT.TILE, MAT.TILE));
  // Round turrets on the four corners, taller than the tower, under cone roofs.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const th = h + (sx > 0 ? 1.3 : 2.0);
    S.push(surf(cyl(0.95, 1.02, th, sx * hx, Y, sz * hz, pale, 12), MAT.NONE, MAT.ASHLAR));
    S.push(cyl(1.12, 0.95, 0.22, sx * hx, Y + th, sz * hz, trim, 12));
    S.push(surf(cone(1.2, 2.3, sx * hx, Y + th + 0.22, sz * hz, roof, 12), MAT.SHINGLE, MAT.SHINGLE));
    if (sx > 0) {
      S.push(box(0.14, 0.6, 0.3, sx * hx + 0.96, Y + th - 1.5, sz * hz, c('windowDark')));
      if (sz > 0) S.push(box(0.3, 0.6, 0.14, sx * hx, Y + 2.2, sz * hz + 0.96, c('windowDark')));
    }
  }
  // The portcullis, half down, and a lit room over the arch.
  for (let k = 0; k < 8; k++) {
    const z = -1.58 + k * 0.45;
    const y1 = Y + Math.min(arch, 2.0 + Math.sqrt(Math.max(0, 1.9 * 1.9 - z * z)));
    S.push(box(0.09, y1 - (Y + 2.9), 0.09, hx - 0.25, Y + 2.9, z, c('iron')));
  }
  S.push(box(0.09, 0.09, 3.3, hx - 0.25, Y + 3.2, 0, c('iron')));
  for (const z of [-1.1, 0, 1.1]) {
    S.push(quadX(z - 0.27, z + 0.27, Y + top + 0.9, Y + top + 2.0, hx + 0.03, trim));
    Gl.push(quadX(z - 0.18, z + 0.18, Y + top + 0.98, Y + top + 1.92, hx + 0.06, c('windowLit')));
  }
  for (const x of [-0.9, 0.9]) {
    S.push(quadZ(x - 0.27, x + 0.27, Y + top + 0.9, Y + top + 2.0, hz + 0.03, trim));
    Gl.push(quadZ(x - 0.18, x + 0.18, Y + top + 0.98, Y + top + 1.92, hz + 0.06, c('windowLit')));
  }
  // The town's arms over the arch.
  S.push(span(hx + 0.0, hx + 0.12, Y + arch + 0.2, Y + arch + 1.35, -0.55, 0.55, c('bannerBlue')));
  S.push(span(hx + 0.12, hx + 0.16, Y + arch + 0.2, Y + arch + 1.35, -0.1, 0.1, c('bannerGold')));
  S.push(span(hx + 0.12, hx + 0.16, Y + arch + 0.75, Y + arch + 0.95, -0.55, 0.55, c('bannerGold')));
  // Two long banners either side of it, each on a pole out from the wall: they sway.
  const cloth = ['bannerRed', 'bannerGold'];
  [-2.05, 2.05].forEach((z, k) => {
    S.push(box(0.7, 0.07, 0.07, hx + 0.35, Y + h - 0.5, z, c('iron')));
    const parts = [
      box(0.04, 2.5, 0.8, 0, -2.5, 0, c(cloth[k % 2])),
      box(0.05, 0.5, 0.8, 0, -1.5, 0, c(cloth[(k + 1) % 2])),
      box(0.05, 0.12, 0.9, 0, -0.06, 0, c('woodDark')),
    ];
    out.movers.push({ name: `banner-${k}`, parts, at: [hx + 0.55, Y + h - 0.5, z] });
  });

  // The curtain wall either side, a wall-walk behind its merlons, and a bastion at each end.
  const W = GATE.wall;
  for (const s of [-1, 1]) {
    const z0 = s > 0 ? hz : -5.4;
    const z1 = s > 0 ? 5.4 : -hz;
    S.push(surf(span(-0.9, 0.9, Y, Y + 0.6, z0, z1, dark), MAT.NONE, MAT.ASHLAR));
    S.push(surf(span(-0.75, 0.75, Y + 0.6, Y + W, z0, z1, stone), MAT.NONE, MAT.ASHLAR));
    S.push(span(0.45, 0.85, Y + W, Y + W + 0.5, z0, z1, stone));
    for (let z = z0 + 0.5; z < z1 - 0.3; z += 0.95) S.push(box(0.4, 0.5, 0.5, 0.65, Y + W + 0.5, z, pale));
    const bz = s * 5.45;
    const bh = s > 0 ? W + 0.9 : W + 2.2;
    S.push(surf(cyl(1.0, 1.12, bh, 0, Y, bz, pale, 12), MAT.NONE, MAT.ASHLAR));
    S.push(cyl(1.15, 1.0, 0.2, 0, Y + bh, bz, trim, 12));
    if (s > 0) {
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        S.push(boxYaw(0.42, 0.5, 0.3, Math.sin(a) * 1.0, Y + bh + 0.2, bz + Math.cos(a) * 1.0, a, pale));
      }
    } else {
      S.push(surf(cone(1.25, 2.2, 0, Y + bh + 0.2, bz, roof, 12), MAT.SHINGLE, MAT.SHINGLE));
    }
    S.push(box(0.14, 0.7, 0.3, 0.98, Y + 2.4, bz, c('windowDark')));
  }
  // Out front: lamps, a striped sentry box, barrels; a tree over the wall behind.
  lampPost(S, Gl, 4.3, 2.5);
  lampPost(S, Gl, 4.3, -2.5);
  const sb = [3.3, 3.6];
  S.push(box(0.9, 2.0, 0.9, sb[0], Y, sb[1], c('bannerWhite')));
  for (let k = 0; k < 3; k++) S.push(box(0.92, 0.3, 0.92, sb[0], Y + 0.25 + k * 0.65, sb[1], c('bannerRed')));
  S.push(pyramid(1.1, 1.1, 0.7, sb[0], Y + 2.0, sb[1], c('slate')));
  S.push(quadX(sb[1] - 0.25, sb[1] + 0.25, Y, Y + 1.6, sb[0] + 0.47, c('windowDark')));
  barrel(S, 2.2, Y, -3.9);
  barrel(S, 2.9, Y, -4.3);
  tree(out, block, -4.2, 4.4, rng, 4.6);
  tree(out, block, -4.6, -4.0, rng, 4.0);

  const built = assemble(block, 'oldtown-gate', out);
  let t = rng.range(0, 10);
  const update = (dt) => {
    t += dt;
    built.moving['banner-0'].rotation.x = Math.sin(t * 1.3) * 0.09;
    built.moving['banner-1'].rotation.x = Math.sin(t * 1.1 + 1.7) * 0.11;
    built.moving['banner-0'].rotation.z = Math.sin(t * 0.9 + 0.5) * 0.05;
    built.moving['banner-1'].rotation.z = Math.sin(t * 1.0) * 0.05;
  };
  update(0);
  return {
    ...built, update,
    anchors: { gate: { ...at(block, 0, 0), x0: block.bounds.x0, x1: block.bounds.x1, w: lane, clear: 2.9, axis: 'x' } },
  };
}

// --- The windmill -----------------------------------------------------------------------------------
// A whitewashed tower mill on a grass mound, its four sails turning toward the camera, a
// thatched cottage beside it, hay bales in the paddock and a rail fence round the lot.
const MILL = { x: -1.2, z: -1.2, mound: 0.9, h: 7.0, r0: 2.15, r1: 1.3, sail: 3.9, yaw: Math.PI / 8 };

function createWindmill(block, rng) {
  const out = { solid: [], glow: [], world: [], movers: [] };
  const { solid: S, glow: Gl } = out;
  const { x: mx, z: mz, mound, h, r0, r1 } = MILL;
  const white = tint(rng.pick(['millWhite', 'plasterBone', 'stoneLight']), rng, 0.02);
  S.push(surf(quadY(-G, G, -G, G, Y, c('grass')), MAT.LAWN, MAT.NONE));
  S.push(surf(cyl(4.0, 5.2, mound, mx, Y, mz, c('grassDark'), 18), MAT.LAWN, MAT.LAWN));
  const y0 = Y + mound;
  S.push(surf(facet(r0 + 0.12, r0 + 0.2, 0.7, mx, y0, mz, c('stoneDark')), MAT.NONE, MAT.ASHLAR));
  S.push(surf(facet(r1, r0, h, mx, y0, mz, white), MAT.NONE, MAT.STUCCO));
  // Door and windows up the two seen faces of the octagon (its faces are axis-on: `facet`).
  const apo = (y) => 0.924 * (r0 + ((r1 - r0) * (y - y0)) / h);
  for (const [dx, dz] of [[1, 0], [0, 1]]) {
    const put = (y, hh, wide, col, list = S) => {
      const d = apo(y + hh / 2) + 0.05;
      list.push(box(dx ? 0.16 : wide, hh, dx ? wide : 0.16, mx + dx * d, y, mz + dz * d, col));
    };
    if (dz) put(y0, 1.5, 0.8, c('doorOak'));
    else put(y0 + 0.9, 0.7, 0.5, c('windowDark'));
    put(y0 + 2.9, 0.7, 0.5, c('windowLit'), Gl);
    put(y0 + 4.8, 0.6, 0.45, c('windowDark'));
  }
  // The cap, the windshaft out toward the camera, and a tail fan behind.
  const y1 = y0 + h;
  S.push(cyl(r1 + 0.18, r1 + 0.05, 0.25, mx, y1, mz, c('woodDark'), 10));
  S.push(ball(r1 + 0.15, mx, y1 + 0.25, mz, tint('woodDark', rng), 1, 0.85, 1));
  // The sails look mostly down +Z and a little toward +X: square to the camera they stood edge-on
  // to the afternoon sun and went dark (measured on the bench at hour 16.4), and this still reads round.
  const DX = Math.sin(MILL.yaw);
  const DZ = Math.cos(MILL.yaw);
  const hubY = y1 + 0.35;
  const reach = r1 + 0.75;
  const shaft = new THREE.CylinderGeometry(0.16, 0.2, reach + 0.3, 8);
  shaft.rotateX(Math.PI / 2);
  shaft.rotateY(MILL.yaw);
  shaft.translate(mx + DX * reach / 2, hubY, mz + DZ * reach / 2);
  S.push(paint(shaft, c('woodDark')));
  S.push(boxYaw(0.12, 1.6, 1.6, mx - DX * (r1 + 0.9), hubY - 0.3, mz - DZ * (r1 + 0.9), MILL.yaw + Math.PI / 2, c('sailFrame')));

  // The sails: built flat in XY about the hub, facing +Z; the mesh is turned to face the camera.
  const sails = [];
  for (let k = 0; k < 4; k++) {
    const arm = [];
    arm.push(box(0.14, MILL.sail, 0.1, 0, 0.1, 0, c('sailFrame')));
    // The cloth stops short of its frame on every edge: the sails turn, so any face of it can be
    // the one the camera sees, and none may share a plane with a bar's.
    arm.push(box(0.88, MILL.sail - 1.12, 0.04, 0.55, 1.0, 0.02, c('sail')));
    for (let j = 0; j < 6; j++) arm.push(box(1.0, 0.06, 0.08, 0.57, 0.95 + (j * (MILL.sail - 1.06)) / 5, 0.03, c('sailFrame')));
    arm.push(box(0.06, MILL.sail - 0.98, 0.09, 1.04, 0.94, 0.03, c('sailFrame')));
    arm.forEach((g) => g.rotateZ((k * Math.PI) / 2));
    sails.push(...arm);
  }
  sails.push(disc(0.3, 0.3, 0, 0, 0.05, 'z', c('woodDark'), 8));
  out.movers.push({ name: 'sails', parts: sails, at: [mx + DX * reach, hubY, mz + DZ * reach] });

  // The miller's cottage, thatched, with sacks at its door.
  const C = { x: 3.9, z: -4.0, w: 3.4, d: 2.8, h: 1.9 };
  S.push(surf(box(C.w, C.h, C.d, C.x, Y, C.z, tint('plasterCream', rng)), MAT.NONE, MAT.STUCCO));
  S.push(gable(C.d, C.w, 1.5, C.x, Y + C.h, C.z, tint('plasterCream', rng), 'x'));
  S.push(...roofSlabs(C.d, C.w, 1.5, C.x, Y + C.h, C.z, c('thatch'), { axis: 'x', thick: 0.26, over: 0.35, verge: 0.25, mat: MAT.NONE }));
  S.push(quadZ(C.x - 1.1, C.x - 0.5, Y, Y + 1.35, C.z + C.d / 2 + 0.03, c('doorGreen')));
  Gl.push(quadZ(C.x + 0.3, C.x + 1.0, Y + 0.7, Y + 1.35, C.z + C.d / 2 + 0.03, c('windowLit')));
  S.push(quadX(C.z - 0.35, C.z + 0.35, Y + 0.7, Y + 1.35, C.x + C.w / 2 + 0.03, c('windowDark')));
  S.push(box(0.5, 1.6, 0.5, C.x + 0.9, Y + C.h + 0.4, C.z - 0.3, c('brickBrown')));
  for (const [dx, dz, s] of [[-1.5, 0.5, 1], [-1.2, 0.9, 0.85], [-1.75, 0.95, 0.9]]) {
    S.push(ball(0.3 * s, C.x + dx, Y + 0.26 * s, C.z + C.d / 2 + dz, c('sack'), 1, 0.9, 0.8));
  }
  // Hay bales in the paddock: round ones on their sides.
  const bales = [];
  for (const [x, z] of [[3.4, 3.9], [5.0, 2.2], [1.2, 5.0], [4.9, 5.2], [-3.9, 4.9]]) {
    if (!rng.chance(0.85)) continue;
    const bx = x + rng.jitter(0.3);
    const bz = z + rng.jitter(0.3);
    const g = new THREE.CylinderGeometry(0.6, 0.6, 1.0, 12);
    g.rotateZ(Math.PI / 2);
    g.rotateY(rng.range(0, Math.PI));
    g.translate(bx, Y + 0.6, bz);
    S.push(paint(g, tint('hay', rng)));
    bales.push({ ...at(block, bx, bz), r: 0.7 });
  }
  // A two-rail fence along the streets the camera sees, with a gap for the path.
  const rail = (a, b, alongX) => {
    for (let u = a; u <= b + 0.01; u += (b - a) / Math.round((b - a) / 1.3)) {
      S.push(alongX ? box(0.12, 0.95, 0.12, u, Y, G - 0.2, c('wood')) : box(0.12, 0.95, 0.12, G - 0.2, Y, u, c('wood')));
    }
    for (const y of [Y + 0.4, Y + 0.75]) {
      S.push(alongX ? span(a, b, y, y + 0.08, G - 0.24, G - 0.16, c('wood')) : span(G - 0.24, G - 0.16, y, y + 0.08, a, b, c('wood')));
    }
  };
  rail(-G + 0.2, -0.2, true);
  rail(1.6, G - 0.2, true);
  rail(-G + 0.2, G - 0.2, false);
  S.push(quadY(0, 1.4, 2.6, G, PAINT_Y, c('dirt')));
  tree(out, block, -5.2, -5.0, rng, 4.4);
  tree(out, block, -5.4, 2.4, rng, 3.4);

  const built = assemble(block, 'oldtown-windmill', out);
  const sail = built.moving.sails;
  sail.rotation.order = 'YXZ';
  sail.rotation.y = MILL.yaw;
  let t = rng.range(0, 6);
  const update = (dt) => {
    t += dt;
    sail.rotation.z = -t * 0.55;
  };
  update(0);
  return { ...built, update, anchors: { mill: { ...at(block, mx, mz), r: 5.2 }, bales } };
}

// --- The brewery ------------------------------------------------------------------------------------
// A brick brewhouse with a tall stack and a kiln under a white cowl, a lit arched window on the
// copper, TAPROOM in lights over the door, and a beer garden out front: tables, parasols, a
// pyramid of barrels and three strings of bulbs that chase.
function createBrewery(block, rng) {
  const out = { solid: [], glow: [], world: [], sets: [] };
  const { solid: S, glow: Gl } = out;
  const brick = tint(rng.pick(['brickRed', 'brickBrown', 'brickPlum']), rng, 0.02);
  const brick2 = tint(rng.pick(['brickOchre', 'brickBrown']), rng, 0.02);
  const trim = c('trimStone');
  const roof = tint('slate', rng);
  ground(S, 'cobbleLight');
  const B = { x0: -5.9, x1: 1.0, z0: -5.9, z1: -0.4, h: 5.0, rise: 2.0 };
  const bw = B.x1 - B.x0;
  const bd = B.z1 - B.z0;
  const bx = (B.x0 + B.x1) / 2;
  const bz = (B.z0 + B.z1) / 2;
  S.push(surf(span(B.x0, B.x1, Y, Y + B.h, B.z0, B.z1, brick), MAT.NONE, MAT.BRICK));
  S.push(surf(gable(bd, bw, B.rise, bx, Y + B.h, bz, brick, 'x'), MAT.NONE, MAT.BRICK));
  S.push(...roofSlabs(bd, bw, B.rise, bx, Y + B.h, bz, roof, { axis: 'x', mat: MAT.SHINGLE }));
  S.push(span(B.x0 - 0.05, B.x1 + 0.05, Y + 2.9, Y + 3.05, B.z1, B.z1 + 0.08, trim));
  // The brewhouse window: a tall arch, lit, with the copper's dome dark against it.
  const ax = B.x0 + 2.2;
  S.push(archWall(2.9, 2.75, [{ u: 0, w: 2.3, h: 2.45 }], 0.14, ax, Y + 0.1, B.z1 + 0.07, trim));
  Gl.push(quadZ(ax - 1.15, ax + 1.15, Y + 0.12, Y + 2.6, B.z1 + 0.03, c('windowLit')));
  S.push(disc(0.75, 0.05, ax, Y + 1.0, B.z1 + 0.06, 'z', c('kettle'), 16));
  S.push(quadZ(ax - 0.75, ax + 0.75, Y + 0.12, Y + 1.0, B.z1 + 0.05, c('kettle')));
  S.push(quadZ(ax - 0.09, ax + 0.09, Y + 1.7, Y + 2.5, B.z1 + 0.05, c('kettle')));
  // The door, and the name in lights on a black board above the string course.
  const dx = B.x1 - 1.7;
  S.push(quadZ(dx - 0.6, dx + 0.6, Y, Y + 2.0, B.z1 + 0.03, trim));
  S.push(quadZ(dx - 0.5, dx + 0.5, Y, Y + 1.9, B.z1 + 0.06, c('doorGreen')));
  Gl.push(quadZ(dx - 0.3, dx + 0.3, Y + 1.15, Y + 1.7, B.z1 + 0.09, c('windowDim')));
  S.push(span(bx - 3.0, bx + 3.0, Y + 3.3, Y + 4.4, B.z1, B.z1 + 0.12, c('signBlack')));
  const word = wordParts('TAPROOM', 0.06, c('bulbWarm'), 0.165);
  word.forEach((g) => g.translate(bx, Y + 3.85, B.z1 + 0.12));
  Gl.push(...word);
  // The gable end on +X: loading doors and a round window.
  S.push(quadX(bz - 0.7, bz + 0.7, Y, Y + 2.1, B.x1 + 0.03, c('woodDark')));
  S.push(disc(0.55, 0.08, B.x1 + 0.04, Y + B.h + 0.5, bz, 'x', trim, 14));
  Gl.push(disc(0.4, 0.06, B.x1 + 0.08, Y + B.h + 0.5, bz, 'x', c('windowDim'), 14));
  // The stack: square, tapering, banded, taller than anything round it.
  const K = { x: B.x0 + 1.0, z: B.z0 + 1.0, w: 1.3, h: 11.5 };
  S.push(surf(taper(box(K.w, K.h, K.w, K.x, Y, K.z, brick2), Y, Y + K.h, 0.62, 0.62, K.x, K.z), MAT.NONE, MAT.BRICK));
  for (const f of [0.55, 0.9]) S.push(box(K.w * (1 - 0.38 * f) + 0.12, 0.2, K.w * (1 - 0.38 * f) + 0.12, K.x, Y + K.h * f, K.z, trim));
  S.push(box(K.w * 0.62 + 0.25, 0.3, K.w * 0.62 + 0.25, K.x, Y + K.h, K.z, c('stoneDark')));
  // The kiln: a square tower under a steep pyramid and a white cowl.
  const O = { x: 2.6, z: -4.3, w: 3.0, h: 4.2 };
  S.push(surf(box(O.w, O.h, O.w, O.x, Y, O.z, brick2), MAT.NONE, MAT.BRICK));
  S.push(surf(pyramid(O.w + 0.3, O.w + 0.3, 3.4, O.x, Y + O.h, O.z, tint('tileDark', rng), 0.22), MAT.TILE, MAT.TILE));
  const cowl = new THREE.ConeGeometry(0.62, 1.5, 8);
  cowl.translate(0, 0.75, 0);
  cowl.rotateX(0.35);
  cowl.rotateY(Math.PI / 4);
  cowl.translate(O.x, Y + O.h + 3.3, O.z);
  S.push(paint(cowl, c('millWhite')));
  S.push(quadZ(O.x - 0.4, O.x + 0.4, Y + 1.6, Y + 2.7, O.z + O.w / 2 + 0.03, c('windowDark')));
  S.push(quadX(O.z - 0.4, O.z + 0.4, Y + 1.6, Y + 2.7, O.x + O.w / 2 + 0.03, c('windowDark')));
  // Copper vent on the brewhouse roof.
  S.push(cyl(0.3, 0.3, 1.5, bx + 1.3, Y + B.h + 1.2, bz, c('kettle'), 8));
  S.push(cone(0.48, 0.4, bx + 1.3, Y + B.h + 2.7, bz, c('kettle'), 8));

  // The beer garden: tables with benches, two parasols.
  const table = (x, z) => {
    S.push(box(1.5, 0.08, 0.75, x, Y + 0.72, z, c('wood')));
    for (const s of [-1, 1]) {
      S.push(box(0.08, 0.72, 0.6, x + s * 0.6, Y, z, c('woodDark')));
      S.push(box(1.5, 0.07, 0.28, x, Y + 0.42, z + s * 0.62, c('wood')));
      S.push(box(0.07, 0.42, 0.24, x - 0.55, Y, z + s * 0.62, c('woodDark')));
      S.push(box(0.07, 0.42, 0.24, x + 0.55, Y, z + s * 0.62, c('woodDark')));
    }
  };
  const tables = [[-3.9, 2.0], [-1.2, 3.9], [1.6, 1.9], [-4.1, 4.9], [4.0, 4.4]].filter(() => rng.chance(0.9));
  tables.forEach(([x, z], k) => {
    table(x, z);
    if (k % 2 === 0) {
      S.push(cyl(0.04, 0.04, 2.3, x, Y, z, c('woodDark'), 6));
      S.push(cone(1.25, 0.55, x, Y + 2.1, z, c(rng.pick(['awningCream', 'awningGreen', 'awningRed'])), 8));
    }
  });
  // Barrels: a pyramid of them on their sides by the kiln, and a few stood up as tables.
  const stack = { x: 4.4, z: -1.5 };
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < 3 - row; k++) barrel(S, stack.x, Y + row * 0.62, stack.z + (k - (2 - row) / 2) * 0.76, 'x');
  }
  const stood = [[5.3, 1.1], [3.2, 0.2], [-0.6, 0.6]];
  for (const [x, z] of stood) barrel(S, x, Y, z);
  // String lights round the garden: a bulb every 0.55, in three sets that take turns going dark.
  const posts = [[-6.0, 0.2], [-6.0, 6.0], [0, 6.2], [6.0, 6.0], [6.0, 0.2]];
  const PH = 3.3;
  for (const [x, z] of posts) S.push(cyl(0.05, 0.07, PH, x, Y, z, c('iron'), 6));
  const sets = [[], [], []];
  let nBulb = 0;
  const string = (a, b) => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n = Math.round(len / 0.55);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const sag = 0.7 * 4 * t * (1 - t);
      const col = c(['bulbWarm', 'bulbWarm', 'bulbRed', 'bulbWarm', 'bulbGreen'][nBulb % 5]);
      sets[nBulb % 3].push(box(0.15, 0.15, 0.15, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag, a[2] + (b[2] - a[2]) * t, col));
      nBulb += 1;
    }
  };
  const top = (p) => [p[0], Y + PH, p[1]];
  for (let k = 0; k < posts.length - 1; k++) string(top(posts[k]), top(posts[k + 1]));
  string(top(posts[1]), [B.x0 + 0.5, Y + 4.6, B.z1 + 0.1]);
  string(top(posts[2]), [bx, Y + 4.6, B.z1 + 0.1]);
  string(top(posts[3]), [B.x1, Y + 4.6, B.z1 + 0.1]);
  out.sets = sets.map((parts, k) => ({ name: `bulbs-${k}`, parts }));
  tree(out, block, 5.2, -5.4, rng, 3.4);

  const built = assemble(block, 'oldtown-brewery', out);
  let t = 0;
  const update = (dt) => {
    t += dt;
    const dark = Math.floor(t / 0.45) % 3;
    built.lights.forEach((mesh, k) => { mesh.visible = k !== dark; });
  };
  update(0);
  return {
    ...built, update,
    anchors: {
      barrels: [{ ...at(block, stack.x, stack.z), r: 1.3 }, ...stood.map(([x, z]) => ({ ...at(block, x, z), r: 0.5 }))],
      tables: tables.map(([x, z]) => ({ ...at(block, x, z), r: 1.0 })),
      door: at(block, dx, B.z1),
    },
  };
}

// --- The keep ---------------------------------------------------------------------------------------
// A ruined castle keep on a two-tier mound: tall at the back, broken open toward the camera, one
// round tower still standing with a flag on it. Across the front of the lot an earth ramp climbs
// from the −X street to a lip over the +Z verge: a jump.
const KEEP = { x: -1.7, z: -2.0, w: 4.0 };
const RAMP = { x0: -6.6, lip0: -0.9, lip1: 0.1, y: 1.35, z0: 3.9, z1: 6.5 };

function createKeep(block, rng) {
  const out = { solid: [], glow: [], world: [], movers: [] };
  const { solid: S, glow: Gl } = out;
  const { x: kx, z: kz, w } = KEEP;
  const stone = tint(rng.pick(['stone', 'stoneMoss', 'stoneWarm']), rng, 0.02);
  const dark = tint('stoneDark', rng, 0.02);
  S.push(surf(quadY(-G, G, -G, G, Y, c('grass')), MAT.LAWN, MAT.NONE));
  S.push(surf(cyl(3.9, 4.9, 1.3, kx, Y, kz, c('grassDark'), 18), MAT.LAWN, MAT.LAWN));
  S.push(surf(cyl(3.1, 3.7, 0.8, kx, Y + 1.3, kz, c('grass'), 16), MAT.LAWN, MAT.LAWN));
  const y0 = Y + 2.1;
  // The shell: each side in three lengths of wall, every length broken off at its own height.
  const T = 0.65;
  const hw = w / 2;
  const seg = w / 3;
  const heights = {
    back: [rng.range(5.4, 6.4), rng.range(4.6, 6.0), rng.range(5.2, 6.2)],
    left: [rng.range(5.0, 6.2), rng.range(3.8, 5.2), rng.range(2.4, 3.6)],
    front: [rng.range(2.6, 3.6), rng.range(0.7, 1.3), rng.range(1.6, 2.6)],
    right: [rng.range(4.4, 5.6), rng.range(2.6, 3.8), rng.range(1.2, 2.0)],
  };
  const wallAt = (side, k, hh) => {
    const u0 = -hw + k * seg;
    const u1 = u0 + seg;
    const col = k % 2 ? dark : stone;
    const g = side === 'back' ? span(kx + u0, kx + u1, y0, y0 + hh, kz - hw, kz - hw + T, col)
      : side === 'front' ? span(kx + u0, kx + u1, y0, y0 + hh, kz + hw - T, kz + hw, col)
        : side === 'left' ? span(kx - hw, kx - hw + T, y0, y0 + hh, kz + u0, kz + u1, col)
          : span(kx + hw - T, kx + hw, y0, y0 + hh, kz + u0, kz + u1, col);
    S.push(surf(g, MAT.NONE, MAT.ASHLAR));
    // A ragged top: a stub of the next course left standing on part of the length.
    const stub = seg * rng.range(0.3, 0.55);
    const off = rng.range(0, seg - stub);
    const sh = rng.range(0.3, 0.7);
    if (side === 'back' || side === 'front') S.push(box(stub, sh, T, kx + u0 + off + stub / 2, y0 + hh, kz + (side === 'back' ? -hw + T / 2 : hw - T / 2), col));
    else S.push(box(T, sh, stub, kx + (side === 'left' ? -hw + T / 2 : hw - T / 2), y0 + hh, kz + u0 + off + stub / 2, col));
  };
  for (const side of Object.keys(heights)) heights[side].forEach((hh, k) => wallAt(side, k, hh));
  S.push(quadY(kx - hw + T, kx + hw - T, kz - hw + T, kz + hw - T, y0 + 0.02, c('dirt')));
  // Windows: dark openings in the back walls' inner faces (seen through the broken front), slits outside.
  for (const u of [-0.7, 0.7]) {
    S.push(lancet(kx + u, y0 + 2.6, 0.5, 0.9, kz - hw + T + 0.03, c('windowDark')));
    S.push(place([lancet(u, y0 + 2.4, 0.5, 0.9, 0.03, c('windowDark'))], Math.PI / 2, kx - hw + T, kz)[0]);
  }
  S.push(lancet(kx + 0.75, y0 + 0.5, 0.3, 0.7, kz + hw + 0.03, c('windowDark')));
  S.push(quadX(kz - 1.0, kz - 0.7, y0 + 0.9, y0 + 1.7, kx + hw + 0.03, c('windowDark')));
  // Ivy on the standing walls.
  S.push(quadX(kz - 1.9, kz - 0.9, y0, y0 + 2.6, kx + hw + 0.04, c('ivy')));
  S.push(quadZ(kx - 1.9, kx - 1.0, y0, y0 + 1.9, kz + hw + 0.04, c('ivy')));
  // The one tower left, at the back corner, with a lit slit and a flag.
  const th = 8.2;
  const tx = kx - hw + 0.2;
  const tz = kz - hw + 0.2;
  S.push(surf(cyl(1.05, 1.2, th, tx, y0 - 0.4, tz, tint('stoneLight', rng, 0.02), 12), MAT.NONE, MAT.ASHLAR));
  S.push(cyl(1.25, 1.05, 0.25, tx, y0 - 0.4 + th, tz, dark, 12));
  for (let k = 0; k < 8; k++) {
    if (k === 2 || k === 5) continue;                // two merlons gone
    const a = (k * Math.PI) / 4;
    S.push(boxYaw(0.45, 0.55, 0.3, tx + Math.sin(a) * 1.08, y0 - 0.15 + th, tz + Math.cos(a) * 1.08, a, dark));
  }
  Gl.push(boxYaw(0.22, 0.6, 0.1, tx + 0.78, y0 + 5.2, tz + 0.78, Math.PI / 4, c('windowLit')));
  const fy = y0 - 0.15 + th;
  S.push(cyl(0.04, 0.05, 2.4, tx, fy, tz, c('iron'), 6));
  out.movers.push({
    name: 'flag',
    parts: [box(1.3, 0.75, 0.04, 0.65, -0.4, 0, c('bannerRed')), box(1.3, 0.2, 0.05, 0.65, -0.12, 0, c('bannerGold'))],
    at: [tx, fy + 2.35, tz],
  });
  // Fallen stone on the mound, steps up its +X shoulder, an old gun on the lower terrace.
  for (let k = 0; k < 9; k++) {
    const a = rng.range(-0.4, 2.0);
    const r = rng.range(2.6, 4.6);
    const y = r > 3.8 ? Y + 0.3 : r > 3.1 ? Y + 1.25 : Y + 2.05;
    S.push(boxYaw(rng.range(0.35, 0.8), rng.range(0.25, 0.5), rng.range(0.3, 0.6), kx + Math.cos(a) * r, y, kz + Math.sin(a) * r, rng.range(0, 3), k % 2 ? stone : dark));
  }
  for (let k = 0; k < 7; k++) S.push(box(0.42, 0.3 * (7 - k) + 0.06, 1.2, kx + 2.35 + k * 0.42, Y, kz, c('stoneLight')));
  const gun = { x: kx + 1.2, z: kz + 3.35 };
  const tube = new THREE.CylinderGeometry(0.14, 0.2, 1.5, 8);
  tube.rotateZ(-Math.PI / 2 + 0.15);
  tube.rotateY(-Math.PI / 4);
  tube.translate(gun.x, Y + 1.3 + 0.55, gun.z);
  S.push(paint(tube, c('iron')));
  S.push(boxYaw(0.9, 0.3, 0.5, gun.x - 0.15, Y + 1.3 + 0.1, gun.z - 0.15, Math.PI / 4, c('woodDark')));

  // The ramp: packed earth between timber kerbs, up from −X to a lip, then nothing.
  const R = RAMP;
  const rz = (R.z0 + R.z1) / 2;
  S.push(prism([[R.x0, 0], [R.lip0, R.y], [R.lip1, R.y + 0.12], [R.lip1, 0]], R.z1 - R.z0, 0, Y, rz, c('dirt')));
  for (const z of [R.z0, R.z1]) {
    S.push(prism([[R.x0 - 0.04, 0], [R.lip0, R.y + 0.14], [R.lip1 + 0.04, R.y + 0.3], [R.lip1 + 0.04, 0]], 0.2, 0, Y, z, c('woodDark')));
  }
  // Chevrons painted up it, and a landing strip of setts beyond the lip.
  const slope = Math.atan2(R.y, R.lip0 - R.x0);
  for (let k = 0; k < 4; k++) {
    const u = R.x0 + 0.9 + k * 1.25;
    const g = new THREE.BoxGeometry(0.3, 0.02, R.z1 - R.z0 - 0.9);
    g.rotateZ(slope);
    g.translate(u, Y + ((u - R.x0) * R.y) / (R.lip0 - R.x0) + 0.02, rz);
    S.push(paint(g, c('bannerGold')));
  }
  S.push(surf(quadY(R.lip1 + 0.4, 6.75, R.z0, R.z1, PAINT_Y, c('cobble')), MAT.PAVING, MAT.NONE));
  S.push(box(0.12, 1.5, 0.12, R.lip1 + 0.1, Y, R.z0 - 0.3, c('woodDark')));
  S.push(box(0.1, 0.5, 0.9, R.lip1 + 0.1, Y + 1.5, R.z0 - 0.3, c('bannerGold')));
  lampPost(S, Gl, 5.9, 3.3);
  tree(out, block, 4.9, -4.9, rng, 4.2);
  tree(out, block, 5.3, -0.6, rng, 3.4);
  tree(out, block, -5.6, 2.6, rng, 3.6);

  const built = assemble(block, 'oldtown-keep', out);
  let t = rng.range(0, 10);
  const update = (dt) => {
    t += dt;
    built.moving.flag.rotation.y = -Math.PI / 4 + Math.sin(t * 2.1) * 0.28 + Math.sin(t * 5.3) * 0.07;
  };
  update(0);
  return {
    ...built, update,
    anchors: {
      ramp: { z: block.bounds.cz + rz, w: R.z1 - R.z0, x0: block.bounds.cx + R.x0, x1: block.bounds.cx + R.lip1, lip: R.y + 0.12, dir: 1, axis: 'x' },
      keep: { ...at(block, kx, kz), r: 4.9 },
    },
  };
}

/** The set pieces, in the order the city hands out landmark slots: the four best first. */
export const LANDMARK_PIECES = [
  { id: 'oldtown-clocktower', label: 'Old Town: clock tower square', create: createClockTower },
  { id: 'oldtown-market', label: 'Old Town: market hall (drive-through lane)', create: createMarketHall },
  { id: 'oldtown-gate', label: 'Old Town: city gate (drive-through arch)', create: createCityGate },
  { id: 'oldtown-cathedral', label: 'Old Town: cathedral', create: createCathedral },
  { id: 'oldtown-windmill', label: 'Old Town: windmill', create: createWindmill },
  { id: 'oldtown-brewery', label: 'Old Town: brewery and beer garden', create: createBrewery },
  { id: 'oldtown-keep', label: 'Old Town: ruined keep (ramp jump)', create: createKeep },
];
