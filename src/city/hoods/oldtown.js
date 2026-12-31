import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial, unlitMaterial } from '../../util/geo.js';
import { benchParts, treeParts } from '../props.js';
import { fillMat } from '../procmat.js';
import {
  LOT_Y, PAINT_Y, MAT, archWall, assemble, box, boxYaw, c, cone, cyl, gable, lampPost, paint, place, plate,
  pyramid, quadX, quadY, quadZ, roofSlabs, shear, span, stripZ, surf, taper, tint,
} from './oldtown-parts.js';
import { LANDMARK_PIECES } from './oldtown-landmarks.js';

// Old Town: the metro's medieval quarter. Crooked gabled houses, stone and slate, a clock tower
// over a cobbled square. This file is the kit's contract (`HOOD`, `LANDMARKS`), the four filler
// looks and the street dressing; the set pieces are in oldtown-landmarks.js and the geometry
// helpers in oldtown-parts.js. docs/hoods/oldtown.md lists every piece and what it is for.
//
// **Everything faces +X and +Z**, because that is all the camera sees: shopfronts, doors, signs and
// windows go on those faces, and the taller rows stand toward −X −Z so they show over the lower.


const Y = LOT_Y;
/** Half the footprint a filler builds on: the 13.5 block less 0.9 of pavement a side. */
const E = 5.85;

const PLASTER = ['plasterCream', 'plasterOchre', 'plasterRose', 'plasterSage', 'plasterBlue', 'plasterBone', 'plasterRust', 'plasterMustard'];
const BRICK = ['brickRed', 'brickBrown', 'brickDark', 'brickOchre', 'brickPlum', 'brickRed'];
const DOORS = ['doorGreen', 'doorRed', 'doorBlue', 'doorOak', 'doorBlack'];
const SHUTTERS = ['shutterGreen', 'shutterBlue', 'shutterRed', 'shutterGrey'];
const AWNINGS = ['awningRed', 'awningGreen', 'awningCream', 'awningBlue', 'awningMustard'];
const SIGNS = ['signGold', 'signBlack', 'signRed', 'signGreen'];
const FLOWERS = ['flowerRed', 'flowerPink', 'flowerYellow', 'flowerWhite'];
const TILES = ['tile', 'tileDark', 'tileOrange'];


/** Cut `len` into `n` widths that differ, none under `min`. */
function widths(rng, len, n, min) {
  const raw = Array.from({ length: n }, () => rng.range(1, 1.7));
  const sum = raw.reduce((a, b) => a + b, 0);
  const spare = len - n * min;
  return raw.map((r) => min + (spare * r) / sum);
}

// --- The house ------------------------------------------------------------------------------------
// One narrow town house in its own frame: x across the front from −w/2 to w/2, the front wall on
// z = 0 facing +Z, the back at −dp, standing on the lot. A row builds a few, leans each one
// (`shear`) and turns the row to face its street (`place`).
//
// Facade detail is flat quads standing proud of the wall in layers: beams at 0.03, frames at 0.06,
// panes at 0.09, glazing bars at 0.12. Two triangles each, so a house is ~150 triangles rather
// than the ~600 the same detail costs in boxes, and no two layers share a plane.
const L_BEAM = 0.03;
const L_FRAME = 0.06;
const L_PANE = 0.09;
const L_BAR = 0.12;

function house(rng, o) {
  const { w, dp, h, style, top } = o;
  const S = [];
  const G = [];
  const gh = Math.min(1.8, h * 0.46);
  const floors = Math.max(1, Math.round((h - gh) / 1.35));
  const fh = (h - gh) / floors;
  const jet = o.jetty ? 0.24 : 0;
  const side = style === 'brick' ? MAT.BRICK : style === 'stone' ? MAT.ASHLAR : MAT.STUCCO;
  const trim = c(o.trim ?? 'trim');
  const lit = () => rng.chance(o.lit ?? 0.3);

  S.push(surf(span(-w / 2, w / 2, Y, Y + gh, -dp, -jet, o.base ?? o.wall), MAT.NONE, side));
  S.push(surf(span(-w / 2, w / 2, Y + gh, Y + h, -dp, 0, o.wall), MAT.NONE, side));

  // A window on the front: frame, pane (lit ones go to the glow mesh), one glazing bar.
  const win = (u, y, ww, wh, z, bars = true) => {
    S.push(quadZ(u - ww / 2 - 0.08, u + ww / 2 + 0.08, y - 0.08, y + wh + 0.08, z + L_FRAME, trim));
    if (lit()) G.push(quadZ(u - ww / 2, u + ww / 2, y, y + wh, z + L_PANE, c(rng.chance(0.5) ? 'windowLit' : 'windowDim')));
    else S.push(quadZ(u - ww / 2, u + ww / 2, y, y + wh, z + L_PANE, c('windowDark')));
    if (bars) {
      S.push(quadZ(u - 0.03, u + 0.03, y, y + wh, z + L_BAR, trim));
      S.push(quadZ(u - ww / 2, u + ww / 2, y + wh * 0.55, y + wh * 0.55 + 0.05, z + L_BAR, trim));
    }
  };
  // The same on the exposed side wall.
  const sideWin = (s, zc, y, ww, wh) => {
    const x = s * (w / 2);
    S.push(quadX(zc - ww / 2 - 0.08, zc + ww / 2 + 0.08, y - 0.08, y + wh + 0.08, x + s * L_FRAME, trim, s));
    if (lit()) G.push(quadX(zc - ww / 2, zc + ww / 2, y, y + wh, x + s * L_PANE, c('windowLit'), s));
    else S.push(quadX(zc - ww / 2, zc + ww / 2, y, y + wh, x + s * L_PANE, c('windowDark'), s));
  };

  // --- Upper floors -----------------------------------------------------------------------------
  const n = THREE.MathUtils.clamp(Math.floor(w / (style === 'brick' ? 0.95 : 1.15)), 1, 3);
  const ww = style === 'brick' ? 0.58 : 0.5;
  const wh = Math.min(style === 'brick' ? 1.1 : 0.9, fh - 0.42);
  const shutter = style === 'plaster' ? c(rng.pick(SHUTTERS)) : null;
  const flowers = style !== 'brick' && rng.chance(0.6);
  for (let f = 0; f < floors; f++) {
    const y = Y + gh + f * fh + (fh - wh) / 2 + 0.05;
    for (let k = 0; k < n; k++) {
      const u = -w / 2 + ((k + 0.5) * w) / n;
      win(u, y, ww, wh, 0);
      if (shutter && n < 3) {
        for (const s of [-1, 1]) S.push(quadZ(u + s * (ww / 2 + 0.1) - 0.09 + s * 0.09, u + s * (ww / 2 + 0.1) + 0.09 + s * 0.09, y - 0.04, y + wh + 0.04, L_BEAM, shutter));
      }
      if (flowers && f === 0 && rng.chance(0.7)) {
        S.push(box(ww + 0.24, 0.14, 0.2, u, y - 0.24, 0.1, c('woodDark')));
        S.push(box(ww + 0.16, 0.13, 0.16, u, y - 0.12, 0.11, c(rng.pick(FLOWERS))));
      }
    }
  }

  // --- Half-timbering ---------------------------------------------------------------------------
  const beam = style === 'timber' ? c(o.beam ?? 'timber') : null;
  if (beam) {
    const bw = 0.13;
    for (let f = 0; f <= floors; f++) S.push(quadZ(-w / 2, w / 2, Y + gh + f * fh - (f === floors ? bw : 0), Y + gh + f * fh + (f === floors ? 0 : bw), L_BEAM, beam));
    for (let k = 0; k <= n; k++) {
      const u = THREE.MathUtils.clamp(-w / 2 + (k * w) / n, -w / 2 + bw / 2, w / 2 - bw / 2);
      S.push(quadZ(u - bw / 2, u + bw / 2, Y + gh, Y + h, L_BEAM, beam));
    }
    // A brace in each outer bay of the first floor, from the sill corner up to the post.
    const braceTop = Y + gh + Math.min(fh, 1.0);
    const bay = w / n;
    if (rng.chance(0.8)) {
      S.push(stripZ(-w / 2 + 0.08, Y + gh + 0.12, -w / 2 + Math.min(bay * 0.42, 0.5), braceTop, 0.1, L_BEAM + 0.004, beam));
      S.push(stripZ(w / 2 - 0.08, Y + gh + 0.12, w / 2 - Math.min(bay * 0.42, 0.5), braceTop, 0.1, L_BEAM + 0.004, beam));
    }
  }

  // --- The exposed side wall --------------------------------------------------------------------
  if (o.side) {
    const s = o.side;
    const m = Math.max(1, Math.floor(dp / 1.7));
    for (let f = 0; f <= floors; f++) {
      const y = f === 0 ? Y + 0.7 : Y + gh + (f - 1) * fh + (fh - wh) / 2 + 0.05;
      for (let k = 0; k < m; k++) {
        if (f === 0 && rng.chance(0.4)) continue;
        sideWin(s, -dp + ((k + 0.5) * dp) / m, y, 0.5, f === 0 ? 0.75 : wh);
      }
    }
    if (beam) {
      for (let f = 0; f <= floors; f++) {
        const y = Y + gh + f * fh - (f === floors ? 0.13 : 0);
        S.push(quadX(-dp, 0, y, y + 0.13, s * (w / 2 + L_BEAM), beam, s));
      }
      for (let k = 0; k <= m; k++) {
        const zc = THREE.MathUtils.clamp(-dp + (k * dp) / m, -dp + 0.07, -0.07);
        S.push(quadX(zc - 0.065, zc + 0.065, Y + gh, Y + h, s * (w / 2 + L_BEAM), beam, s));
      }
    }
  }

  // --- The ground floor: a door, and a shop window or a pair of small ones -----------------------
  const zg = -jet;
  const doorSide = rng.chance(0.5) ? -1 : 1;
  const du = doorSide * (w / 2 - 0.55);
  const door = c(rng.pick(DOORS));
  S.push(quadZ(du - 0.36, du + 0.36, Y, Y + 1.42, zg + L_FRAME, trim));
  S.push(quadZ(du - 0.28, du + 0.28, Y, Y + 1.34, zg + L_PANE, door));
  const sx0 = doorSide === 1 ? -w / 2 + 0.22 : du + 0.55;
  const sx1 = doorSide === 1 ? du - 0.55 : w / 2 - 0.22;
  if (sx1 - sx0 > 0.5) {
    if (o.shop) {
      S.push(quadZ(sx0 - 0.07, sx1 + 0.07, Y + 0.38, Y + 1.42, zg + L_FRAME, c('woodDark')));
      (rng.chance(0.65) ? G : S).push(quadZ(sx0, sx1, Y + 0.46, Y + 1.34, zg + L_PANE, c(G.length % 2 ? 'windowLit' : 'windowDim')));
      S.push(quadZ((sx0 + sx1) / 2 - 0.03, (sx0 + sx1) / 2 + 0.03, Y + 0.46, Y + 1.34, zg + L_BAR, c('woodDark')));
      if (rng.chance(0.7)) {
        const aw = new THREE.BoxGeometry(sx1 - sx0 + 0.3, 0.06, 0.85);
        aw.rotateX(0.42);
        aw.translate((sx0 + sx1) / 2, Y + gh - 0.3, zg + 0.42);
        S.push(paint(aw, c(rng.pick(AWNINGS))));
      }
    } else {
      win((sx0 + sx1) / 2, Y + 0.62, Math.min(0.6, sx1 - sx0 - 0.1), 0.72, zg, false);
    }
  }
  if (o.stoop) S.push(surf(box(0.9, 0.2, 0.42, du, Y, zg + 0.21, c('stoneLight')), MAT.NONE, MAT.NONE));
  // A hanging sign on an iron bracket, side-on to the street so the camera reads its face.
  if (o.shop && rng.chance(0.75)) {
    const su = -doorSide * (w / 2 - 0.2);
    const sy = Y + gh + 0.32;
    S.push(box(0.05, 0.05, 0.7, su, sy, 0.35, c('iron')));
    S.push(box(0.07, 0.46, 0.5, su, sy - 0.52, 0.4, c(rng.pick(SIGNS))));
    S.push(box(0.09, 0.2, 0.24, su, sy - 0.39, 0.4, c('signGold')));
  }

  // --- The top ------------------------------------------------------------------------------------
  const roofCol = o.roof;
  if (top === 'point') {
    const rise = THREE.MathUtils.clamp(w * (o.pitch ?? rng.range(0.6, 0.85)), 1.1, 2.7);
    S.push(surf(gable(w, dp, rise, 0, Y + h, -dp / 2, o.wall), MAT.NONE, side));
    S.push(...roofSlabs(w, dp, rise, 0, Y + h, -dp / 2, roofCol, { verge: 0.2 }));
    if (rise > 1.5) win(0, Y + h + rise * 0.16, 0.4, 0.5, 0, false);
    if (beam) {
      S.push(quadZ(-0.06, 0.06, Y + h, Y + h + rise * 0.93, L_BEAM, beam));
      const cy = Y + h + rise * 0.56;
      S.push(quadZ(-w * 0.2, w * 0.2, cy, cy + 0.11, L_BEAM, beam));
      for (const s of [-1, 1]) S.push(stripZ(s * w * 0.36, Y + h + 0.04, s * 0.08, cy, 0.09, L_BEAM + 0.004, beam));
    }
    chimney(S, rng, w, dp, h, rise);
  } else if (top === 'step') {
    const steps = w > 2.7 ? 4 : 3;
    const sh = 0.46;
    const sw = (w / 2 - 0.42) / steps;
    for (let k = 0; k < steps; k++) {
      const kw = w - 2 * k * sw;
      S.push(surf(box(kw, sh, 0.34, 0, Y + h + k * sh, -0.17, o.wall), MAT.NONE, side));
      S.push(box(kw + 0.1, 0.08, 0.42, 0, Y + h + (k + 1) * sh - 0.04, -0.17, trim));
    }
    S.push(box(0.2, 0.3, 0.2, 0, Y + h + steps * sh, -0.17, trim));
    const rise = steps * sh - 0.25;
    S.push(surf(gable(w - 0.12, dp - 0.34, rise, 0, Y + h, -dp / 2 - 0.17, o.wall), MAT.NONE, side));
    S.push(...roofSlabs(w - 0.12, dp - 0.34, rise, 0, Y + h, -dp / 2 - 0.17, roofCol, { verge: 0, over: 0.1 }));
    if (steps * sh > 1.5) win(0, Y + h + 0.3, 0.42, 0.62, 0, false);
    if (o.hoist) hoist(S, Y + h + steps * sh - 0.5);
    chimney(S, rng, w, dp, h, rise);
  } else if (top === 'neck') {
    const nw = Math.max(1.0, w * 0.46);
    const nh = 1.35;
    S.push(surf(box(nw, nh, 0.34, 0, Y + h, -0.17, o.wall), MAT.NONE, side));
    for (const s of [-1, 1]) {
      S.push(surf(box((w - nw) / 2, 0.52, 0.34, s * (nw / 2 + (w - nw) / 4), Y + h, -0.17, o.wall), MAT.NONE, side));
      S.push(box((w - nw) / 2 + 0.06, 0.08, 0.42, s * (nw / 2 + (w - nw) / 4 + 0.03), Y + h + 0.52, -0.17, trim));
    }
    S.push(box(nw + 0.14, 0.09, 0.42, 0, Y + h + nh, -0.17, trim));
    S.push(gable(nw + 0.14, 0.42, 0.42, 0, Y + h + nh + 0.09, -0.17, trim));
    S.push(surf(gable(w - 0.12, dp - 0.34, 1.15, 0, Y + h, -dp / 2 - 0.17, o.wall), MAT.NONE, side));
    S.push(...roofSlabs(w - 0.12, dp - 0.34, 1.15, 0, Y + h, -dp / 2 - 0.17, roofCol, { verge: 0, over: 0.1 }));
    win(0, Y + h + 0.3, 0.42, 0.7, 0, false);
    if (o.hoist) hoist(S, Y + h + nh - 0.2);
    chimney(S, rng, w, dp, h, 1.15);
  }
  return { S, G };
}

/** A warehouse hoist: a beam out over the street from the gable, and its hook. */
function hoist(S, y) {
  S.push(box(0.12, 0.12, 0.8, 0, y, 0.3, c('woodDark')));
  S.push(box(0.05, 0.3, 0.05, 0, y - 0.3, 0.62, c('iron')));
}

function chimney(S, rng, w, dp, h, rise) {
  if (!rng.chance(0.75)) return;
  const s = rng.chance(0.5) ? -1 : 1;
  const x = s * w * 0.24;
  const z = -dp * rng.range(0.3, 0.75);
  const ch = rise * 0.55 + rng.range(0.7, 1.1);
  S.push(surf(box(0.44, ch, 0.44, x, Y + h + rise * 0.3, z, c('brickBrown')), MAT.NONE, MAT.BRICK));
  S.push(box(0.54, 0.09, 0.54, x, Y + h + rise * 0.3 + ch, z, c('stoneDark')));
  S.push(cyl(0.11, 0.13, 0.26, x, Y + h + rise * 0.3 + ch + 0.09, z, c('tileOrange'), 6));
}

/**
 * A row of houses. In its own frame the row runs along x from `u0` to `u1` with the fronts near
 * z = 0; `yaw`, `x`, `z` then turn and set it on the block (yaw π/2 makes it face +X). `each(i, n,
 * w)` answers one house's options.
 */
function row(rng, out, { u0, u1, n, min = 1.9, yaw = 0, x = 0, z = 0, each }) {
  let u = u0;
  widths(rng, u1 - u0, n, min).forEach((w, i) => {
    const o = each(i, n, w);
    const { S, G } = house(rng, { w, ...o });
    const all = [...S, ...G];
    shear(all, Y, o.lean?.[0] ?? 0, o.lean?.[1] ?? 0);
    place(all, 0, u + w / 2, -(o.back ?? 0));
    place(all, yaw, x, z);
    out.solid.push(...S);
    out.glow.push(...G);
    u += w;
  });
}

const finish = (block, name, out, extra = {}) => {
  const built = assemble(block, name, out);
  return { ...built, ...extra };
};

// --- Filler 1: the merchants' row -------------------------------------------------------------------
// Two rows of crooked gabled houses back to back with a slot of an alley between them: plaster and
// half-timber, every one a different width, height and colour, leaning on its neighbours, each
// front stepping in or out of line. The back row stands taller so its gables show over the front.
function createMerchants(block, rng) {
  const out = { solid: [], glow: [], world: [] };
  // Mostly clay tile, the odd slate roof among them: a street roofed over three centuries.
  const roofs = [...TILES, ...TILES, 'slate', 'slateBlue'];
  const each = (tall) => (i, n, w) => {
    const timber = rng.chance(0.6);
    const wall = tint(timber ? rng.pick(['plasterCream', 'plasterBone', 'plasterOchre', 'plasterRose', 'plasterMustard']) : rng.pick(PLASTER), rng);
    return {
      dp: tall ? 5.0 : 4.5,
      h: tall ? rng.range(4.9, 7.4) : rng.range(3.1, 5.6),
      style: timber ? 'timber' : 'plaster', top: 'point', wall,
      base: timber && rng.chance(0.5) ? tint('stoneWarm', rng) : wall,
      beam: rng.chance(0.8) ? 'timber' : 'timberGrey',
      roof: tint(rng.pick(roofs), rng), jetty: timber && w > 2.1 && rng.chance(0.7),
      shop: !tall && rng.chance(0.75), side: i === n - 1 ? 1 : 0,
      // Each front a little out of line with the next, and never on the same plane as it.
      back: (i % 2) * 0.2 + rng.range(0, 0.12),
      lean: [rng.jitter(0.03), rng.range(0, 0.03)],
    };
  };
  row(rng, out, { u0: -E, u1: E, n: rng.int(4, 5), x: 0, z: E - 0.1, each: each(false) });
  row(rng, out, { u0: -E, u1: E, n: rng.int(3, 5), min: 2.1, x: 0, z: E - 5.9, each: each(true) });
  return finish(block, 'oldtown-merchants', out);
}

// --- Filler 2: the canal row --------------------------------------------------------------------------
// Tall narrow brick houses under stepped and necked gables, white stone capping every step, big
// white-framed windows, a stoop to each door and a hoist beam on the taller ones. They wrap the
// corner the camera faces (a row on +X, a row on +Z) round a warehouse that stands over both.
function createCanalRow(block, rng) {
  const out = { solid: [], glow: [], world: [] };
  const dp = 4.5;
  const each = (lo, hi) => (i, n) => ({
    dp, h: rng.range(lo, hi), style: 'brick', top: rng.chance(0.62) ? 'step' : 'neck',
    wall: tint(rng.pick(BRICK), rng, 0.03), roof: tint(rng.pick(['tileDark', 'slate', 'tile']), rng),
    stoop: true, hoist: rng.chance(0.5), shop: rng.chance(0.25), lit: 0.35,
    back: (i % 2) * 0.16 + rng.range(0, 0.08),
    _n: n,
  });
  // The +X row: in the row's frame its low-u end is the one at +Z, which the camera sees side-on.
  row(rng, out, { u0: -E, u1: E, n: rng.int(4, 5), min: 2.0, yaw: Math.PI / 2, x: E, z: 0,
    each: (i, n) => ({ ...each(4.6, 6.9)(i, n), side: i === 0 ? -1 : 0 }) });
  row(rng, out, { u0: -E, u1: E - dp - 0.45, n: rng.int(2, 3), min: 2.0, x: 0, z: E, each: each(4.2, 6.2) });
  // The warehouse behind them.
  const ww = 2 * E - dp - 0.45;
  const { S, G } = house(rng, {
    w: ww, dp: 2 * E - dp - 0.6, h: rng.range(7.2, 8.6), style: 'brick', top: 'step',
    wall: tint(rng.pick(['brickDark', 'brickBrown', 'brickPlum']), rng, 0.02), roof: tint('slate', rng), hoist: true, lit: 0.2,
  });
  place([...S, ...G], 0, -E + ww / 2, E - dp - 0.6);
  out.solid.push(...S);
  out.glow.push(...G);
  return finish(block, 'oldtown-canalrow', out);
}

// --- Filler 3: the arcades ------------------------------------------------------------------------------
// One deep block of two or three houses with a stone arcade along the street: a covered pavement
// behind round arches, lit shopfronts set back inside it, plaster floors with shuttered windows
// over it and a steep tiled mansard with dormers on top.
function createArcades(block, rng) {
  const out = { solid: [], glow: [], world: [] };
  const { solid: S, glow: G } = out;
  const stone = tint(rng.pick(['stoneWarm', 'stoneLight', 'stone']), rng, 0.02);
  const trim = c('trimStone');
  const gh = 2.35;
  const REC = 1.05;                       // how far the shopfronts sit back under the arcade
  const n = rng.int(2, 3);
  const ws = widths(rng, 2 * E, n, 3.2);
  const roofName = rng.pick(['tile', 'tileDark', 'slate']);
  let a = -E;
  let lastH = 0;
  ws.forEach((w, i) => {
    const b = a + w;
    const mid = (a + b) / 2;
    const last = i === n - 1;
    let h = rng.range(4.5, 6.3);
    if (Math.abs(h - lastH) < 0.45) h += 0.6;
    lastH = h;
    const wall = tint(rng.pick(PLASTER), rng);
    const shutter = c(rng.pick(SHUTTERS));
    // The shop floor set back, the floors over it out to the street.
    S.push(span(a, last ? b - REC : b, Y, Y + gh, -E, E - REC, c('woodDark')));
    S.push(surf(span(a, b, Y + gh, Y + h, -E, E, wall), MAT.NONE, MAT.STUCCO));
    const bays = Math.max(2, Math.round(w / 1.85));
    const pitch = w / bays;
    const opens = Array.from({ length: bays }, (_, k) => ({ u: -w / 2 + (k + 0.5) * pitch, w: pitch - 0.55, h: gh - 0.28 }));
    S.push(surf(archWall(w, gh, opens, 0.42, mid, Y, E - 0.21, stone), MAT.NONE, MAT.ASHLAR));
    S.push(span(a, b, Y + gh - 0.02, Y + gh + 0.16, E, E + 0.07, trim));
    for (let k = 0; k < bays; k++) {
      const u = a + (k + 0.5) * pitch;
      // The shopfront under the arch, and the windows over it.
      (rng.chance(0.75) ? G : S).push(quadZ(u - pitch / 2 + 0.3, u + pitch / 2 - 0.3, Y + 0.4, Y + 1.7, E - REC + L_PANE, c(k % 2 ? 'windowLit' : 'windowDim')));
      const floors = Math.max(1, Math.round((h - gh) / 1.5));
      const fh = (h - gh) / floors;
      for (let f = 0; f < floors; f++) {
        const wh = Math.min(1.05, fh - 0.45);
        const y = Y + gh + f * fh + (fh - wh) / 2 + 0.06;
        S.push(quadZ(u - 0.36, u + 0.36, y - 0.08, y + wh + 0.08, E + L_FRAME, trim));
        if (rng.chance(0.3)) G.push(quadZ(u - 0.28, u + 0.28, y, y + wh, E + L_PANE, c('windowLit')));
        else S.push(quadZ(u - 0.28, u + 0.28, y, y + wh, E + L_PANE, c('windowDark')));
        for (const s of [-1, 1]) S.push(quadZ(u + s * 0.47 - 0.1, u + s * 0.47 + 0.1, y - 0.05, y + wh + 0.05, E + L_BEAM, shutter));
        if (f === 0 && rng.chance(0.45)) S.push(box(0.7, 0.13, 0.18, u, y - 0.15, E + 0.1, c(rng.pick(FLOWERS))));
      }
    }
    // The mansard: a steep tiled skirt with a dormer a bay, and a low hip over it.
    const mh = rng.range(1.3, 1.7);
    const d = 2 * E;
    S.push(box(w + (last ? 0.2 : 0), 0.16, d + 0.4, mid + (last ? 0.1 : 0), Y + h, 0, trim));
    const roof = tint(roofName, rng);
    S.push(surf(taper(box(w, mh, d, mid, Y + h + 0.16, 0, roof), Y + h + 0.16, Y + h + 0.16 + mh, (w - 1.5) / w, (d - 1.5) / d, mid, 0), MAT.TILE, MAT.TILE));
    S.push(surf(pyramid(w - 1.5, d - 1.5, 0.55, mid, Y + h + 0.16 + mh, 0, roof), MAT.TILE, MAT.TILE));
    for (let k = 0; k < bays; k++) {
      const u = a + (k + 0.5) * pitch;
      S.push(box(0.66, 0.8, 0.7, u, Y + h + 0.16, E - 0.42, wall));
      S.push(...roofSlabs(0.66, 0.7, 0.34, u, Y + h + 0.96, E - 0.42, roof, { over: 0.1, verge: 0.08, thick: 0.08 }));
      S.push(gable(0.66, 0.7, 0.34, u, Y + h + 0.96, E - 0.42, wall));
      S.push(quadZ(u - 0.2, u + 0.2, Y + h + 0.32, Y + h + 0.84, E - 0.07 + 0.03, c('windowDark')));
    }
    for (const zc of [-E + 1.6, -1.2]) {
      const cx = mid + rng.jitter(w * 0.2);
      S.push(surf(box(0.55, mh + 1.3, 0.55, cx, Y + h + 0.16, zc, c('brickBrown')), MAT.NONE, MAT.BRICK));
      S.push(box(0.66, 0.1, 0.66, cx, Y + h + 1.46 + mh, zc, c('stoneDark')));
    }
    if (last) {
      // The +X face: the arcade turns the corner, and the same windows and dormers go round with it.
      const sb = Math.round(d / 1.95);
      const sp = d / sb;
      const so = Array.from({ length: sb }, (_, k) => ({ u: -d / 2 + (k + 0.5) * sp, w: sp - 0.55, h: gh - 0.28 }));
      S.push(surf(archWall(d, gh, so, 0.42, E - 0.21, Y, 0, stone, { axis: 'x' }), MAT.NONE, MAT.ASHLAR));
      S.push(span(E, E + 0.07, Y + gh - 0.02, Y + gh + 0.16, -E, E, trim));
      const floors = Math.max(1, Math.round((h - gh) / 1.5));
      const fh = (h - gh) / floors;
      for (let k = 0; k < sb; k++) {
        const zc = -E + (k + 0.5) * sp;
        (rng.chance(0.75) ? G : S).push(quadX(zc - sp / 2 + 0.3, zc + sp / 2 - 0.3, Y + 0.4, Y + 1.7, E - REC + L_PANE, c(k % 2 ? 'windowDim' : 'windowLit')));
        for (let f = 0; f < floors; f++) {
          const wh = Math.min(1.05, fh - 0.45);
          const y = Y + gh + f * fh + (fh - wh) / 2 + 0.06;
          S.push(quadX(zc - 0.36, zc + 0.36, y - 0.08, y + wh + 0.08, E + L_FRAME, trim));
          if (rng.chance(0.3)) G.push(quadX(zc - 0.28, zc + 0.28, y, y + wh, E + L_PANE, c('windowLit')));
          else S.push(quadX(zc - 0.28, zc + 0.28, y, y + wh, E + L_PANE, c('windowDark')));
          for (const s of [-1, 1]) S.push(quadX(zc + s * 0.47 - 0.1, zc + s * 0.47 + 0.1, y - 0.05, y + wh + 0.05, E + L_BEAM, shutter));
        }
        S.push(box(0.7, 0.8, 0.66, E - 0.42, Y + h + 0.16, zc, wall));
        S.push(...roofSlabs(0.66, 0.7, 0.34, E - 0.42, Y + h + 0.96, zc, roof, { axis: 'x', over: 0.1, verge: 0.08, thick: 0.08 }));
        S.push(gable(0.66, 0.7, 0.34, E - 0.42, Y + h + 0.96, zc, wall, 'x'));
        S.push(quadX(zc - 0.2, zc + 0.2, Y + h + 0.32, Y + h + 0.84, E - 0.07 + 0.03, c('windowDark')));
      }
    }
    a = b;
  });
  // A lantern hung in the corner arch, and a couple of tables' worth of cafe out on the pavement.
  G.push(box(0.22, 0.3, 0.22, E - 0.55, Y + gh - 0.6, E - 0.55, c('lamp')));
  return finish(block, 'oldtown-arcades', out);
}

// --- Filler 4: the court ------------------------------------------------------------------------------
// Two stone terraces in an L along the back of the block, a stair turret in the corner between
// them, and in front a cobbled court open to the street: a well, a tree, a bench, a washing line,
// behind a low wall with iron railings and a gate.
function createCourt(block, rng) {
  const { cx, cz } = block.bounds;
  const out = { solid: [], glow: [], world: [] };
  const { solid: S, glow: G } = out;
  const DEEP = 4.0;
  const F = -E + DEEP;                      // the wings' court-side faces: z = F and x = F
  const stone = tint(rng.pick(['stone', 'stoneWarm', 'stoneLight']), rng, 0.025);
  const stoneB = tint(rng.pick(['stone', 'stoneWarm', 'stoneDark']), rng, 0.025);
  const roof = tint(rng.pick(['slate', 'slateBlue', 'slate', 'tileDark']), rng);
  const trim = c('trimStone');
  const hA = rng.range(4.3, 5.9);
  let hB = rng.range(3.9, 5.6);
  if (Math.abs(hA - hB) < 0.4) hB = hA - 0.7;
  const rise = 1.5;

  // The back wing (along −Z), ridge along x.
  S.push(surf(span(-E, E, Y, Y + hA, -E, F, stone), MAT.NONE, MAT.ASHLAR));
  S.push(surf(gable(DEEP, 2 * E, rise, 0, Y + hA, -E + DEEP / 2, stone, 'x'), MAT.NONE, MAT.ASHLAR));
  S.push(...roofSlabs(DEEP, 2 * E, rise, 0, Y + hA, -E + DEEP / 2, roof, { axis: 'x' }));
  // The side wing (along −X), ridge along z, from the back wing's face to the street.
  const bLen = E - F;
  S.push(surf(span(-E, F, Y, Y + hB, F, E, stoneB), MAT.NONE, MAT.ASHLAR));
  S.push(surf(gable(DEEP, bLen, rise, -E + DEEP / 2, Y + hB, (F + E) / 2, stoneB), MAT.NONE, MAT.ASHLAR));
  S.push(...roofSlabs(DEEP, bLen, rise, -E + DEEP / 2, Y + hB, (F + E) / 2, roof));

  // Terrace fronts: a door and a window a house on the ground, a window a floor above, lintels.
  const front = (h, len, quad, wallAt) => {
    const houses = Math.max(2, Math.round(len / 2.5));
    const pw = len / houses;
    const floors = Math.max(1, Math.round((h - 1.9) / 1.4));
    const fh = (h - 1.9) / floors;
    for (let k = 0; k < houses; k++) {
      const u = (k + 0.5) * pw;
      quad(u - 0.5 - 0.36, u - 0.5 + 0.36, Y, Y + 1.5, L_FRAME, trim, S);
      quad(u - 0.5 - 0.28, u - 0.5 + 0.28, Y, Y + 1.42, L_PANE, c(rng.pick(DOORS)), S);
      for (let f = 0; f <= floors; f++) {
        const y = f === 0 ? Y + 0.62 : Y + 1.9 + (f - 1) * fh + 0.28;
        const wh = f === 0 ? 0.8 : Math.min(0.9, fh - 0.5);
        for (const du of f === 0 ? [0.55] : [-0.5, 0.55]) {
          quad(u + du - 0.33, u + du + 0.33, y - 0.08, y + wh + 0.2, L_FRAME, trim, S);
          const on = rng.chance(0.3);
          quad(u + du - 0.25, u + du + 0.25, y, y + wh, L_PANE, c(on ? 'windowLit' : 'windowDark'), on ? G : S);
        }
      }
      wallAt(u + pw / 2, h);
    }
  };
  // The back wing's face is hidden behind the side wing west of x = F, so only the court gets detail.
  front(hA, E - F, (u0, u1, y0, y1, lift, col, to) => to.push(quadZ(F + u0, F + u1, y0, y1, F + lift, col)), (u, h) => {
    S.push(surf(box(0.5, rise + 0.9, 0.9, Math.min(F + u, E - 0.4), Y + h + 0.3, -E + DEEP / 2, c('brickBrown')), MAT.NONE, MAT.BRICK));
  });
  front(hB, bLen, (u0, u1, y0, y1, lift, col, to) => to.push(quadX(E - u1, E - u0, y0, y1, F + lift, col)), (u, h) => {
    S.push(surf(box(0.9, rise + 0.9, 0.5, -E + DEEP / 2, Y + h + 0.3, Math.max(E - u, F + 0.4), c('brickBrown')), MAT.NONE, MAT.BRICK));
  });
  // The side wing's gable end on the street: a shop.
  const gx = -E + DEEP / 2;
  S.push(quadZ(gx - 1.3, gx + 0.5, Y + 0.4, Y + 1.55, E + L_FRAME, c('woodDark')));
  G.push(quadZ(gx - 1.22, gx + 0.42, Y + 0.48, Y + 1.47, E + L_PANE, c('windowLit')));
  S.push(quadZ(gx + 0.8, gx + 1.5, Y, Y + 1.5, E + L_FRAME, trim));
  S.push(quadZ(gx + 0.88, gx + 1.42, Y, Y + 1.42, E + L_PANE, c(rng.pick(DOORS))));
  S.push(box(2.6, 0.34, 0.1, gx - 0.2, Y + 1.75, E + 0.05, c(rng.pick(SIGNS))));
  for (const du of [-0.75, 0.75]) {
    S.push(quadZ(gx + du - 0.33, gx + du + 0.33, Y + 2.5, Y + 3.5, E + L_FRAME, trim));
    S.push(quadZ(gx + du - 0.25, gx + du + 0.25, Y + 2.58, Y + 3.42, E + L_PANE, c('windowDark')));
  }
  // The back wing's gable end, on the +X street.
  for (const dz of [-0.8, 0.8]) {
    for (const y of [Y + 0.7, Y + 2.5]) {
      S.push(quadX(-E + DEEP / 2 + dz - 0.33, -E + DEEP / 2 + dz + 0.33, y - 0.08, y + 1.0, E + L_FRAME, trim));
      S.push(quadX(-E + DEEP / 2 + dz - 0.25, -E + DEEP / 2 + dz + 0.25, y, y + 0.92, E + L_PANE, c('windowDark')));
    }
  }

  // The stair turret in the corner.
  const th = Math.max(hA, hB) + rng.range(1.0, 1.8);
  S.push(surf(cyl(0.95, 1.0, th, F + 0.25, Y, F + 0.25, tint('stoneLight', rng, 0.02), 12), MAT.NONE, MAT.ASHLAR));
  S.push(cyl(1.12, 1.0, 0.18, F + 0.25, Y + th, F + 0.25, trim, 12));
  S.push(surf(cone(1.2, 2.0, F + 0.25, Y + th + 0.18, F + 0.25, roof, 12), MAT.SHINGLE, MAT.SHINGLE));
  for (const y of [Y + 1.6, Y + 3.2, Y + th - 0.9]) {
    S.push(boxYaw(0.26, 0.6, 0.1, F + 0.25 + 0.69, y, F + 0.25 + 0.69, Math.PI / 4, c('windowDark')));
  }
  G.push(boxYaw(0.26, 0.5, 0.1, F + 0.25 + 0.7, Y + th - 0.9, F + 0.25 + 0.7, Math.PI / 4, c('windowLit')));

  // The court: cobbles, the well, a washing line, a lamp.
  S.push(surf(quadY(F, E + 0.5, F, E + 0.5, Y, c('cobble')), MAT.PAVING, MAT.NONE));
  const wx = F + 2.4 + rng.range(0, 0.8);
  const wz = E - 2.6 - rng.range(0, 0.6);
  S.push(plate(1.35, wx, PAINT_Y, wz, c('cobbleLight')));
  S.push(surf(cyl(0.62, 0.68, 0.62, wx, Y, wz, c('stoneLight'), 10), MAT.NONE, MAT.ASHLAR));
  S.push(plate(0.44, wx, Y + 0.63, wz, c('windowDark')));
  for (const s of [-1, 1]) S.push(box(0.1, 1.35, 0.1, wx + s * 0.55, Y + 0.3, wz, c('woodDark')));
  S.push(box(1.2, 0.08, 0.08, wx, Y + 1.25, wz, c('woodDark')));
  S.push(...roofSlabs(0.9, 1.3, 0.4, wx, Y + 1.62, wz, tint('tileDark', rng), { axis: 'x', over: 0.12, verge: 0.05, thick: 0.07 }));
  S.push(cyl(0.12, 0.1, 0.2, wx + 0.1, Y + 0.72, wz, c('wood'), 6));
  // A washing line from the side wing out to a post.
  const lz = F + 1.5 + rng.range(0, 1.0);
  const lx1 = F + 3.6;
  S.push(box(0.08, 2.5, 0.08, lx1, Y, lz, c('woodDark')));
  S.push(box(lx1 - F, 0.03, 0.03, (F + lx1) / 2, Y + 2.42, lz, c('iron')));
  const wash = ['bannerWhite', 'bannerRed', 'bannerBlue', 'bannerWhite', 'bannerGold', 'bannerGreen'];
  for (let u = F + 0.5; u < lx1 - 0.4; u += 0.62) {
    const dh = rng.range(0.4, 0.75);
    S.push(box(0.42, dh, 0.03, u, Y + 2.42 - dh, lz, c(rng.pick(wash))));
  }
  // The low wall along both streets, its piers and railings, with a gate on +Z.
  const WALL = E + 0.15;
  const gate = [F + 2.2, F + 3.9];
  const wall = (u0, u1, alongX) => {
    const put = (a, b, y0, y1, t, col) => S.push(alongX
      ? span(a, b, y0, y1, WALL - t / 2, WALL + t / 2, col) : span(WALL - t / 2, WALL + t / 2, y0, y1, a, b, col));
    put(u0, u1, Y, Y + 0.5, 0.32, c('stoneDark'));
    put(u0, u1, Y + 0.5, Y + 0.58, 0.42, trim);
    put(u0, u1, Y + 1.12, Y + 1.17, 0.05, c('iron'));
    for (let u = u0 + 0.22; u < u1 - 0.1; u += 0.34) put(u - 0.022, u + 0.022, Y + 0.58, Y + 1.12, 0.045, c('iron'));
  };
  const pier = (x, z) => {
    S.push(surf(box(0.46, 1.25, 0.46, x, Y, z, c('stoneLight')), MAT.NONE, MAT.ASHLAR));
    S.push(pyramid(0.56, 0.56, 0.24, x, Y + 1.25, z, trim));
  };
  wall(F + 0.25, gate[0], true);
  wall(gate[1], WALL, true);
  wall(F + 0.25, WALL, false);
  [[gate[0], WALL], [gate[1], WALL], [WALL, WALL], [WALL, F + 0.25]].forEach(([x, z]) => pier(x, z));
  lampPost(S, G, gate[1] + 0.9, E - 0.6);

  // The tree and the bench, the parks' own.
  const tx = E - 1.5 - rng.range(0, 0.6);
  const tz = F + 1.5 + rng.range(0, 0.5);
  out.world.push(...treeParts(cx + tx, cz + tz, rng, { height: rng.range(3.6, 4.6) }));
  S.push(plate(0.7, tx, PAINT_Y, tz, c('dirt'), 10));
  out.world.push(...benchParts(cx + E - 0.9, cz + E - 2.6, Y, -Math.PI / 2, rng));
  return finish(block, 'oldtown-court', out, { anchors: { court: { x: cx + (F + E) / 2, z: cz + (F + E) / 2, w: E - F } } });
}

// --- Street dressing --------------------------------------------------------------------------------
// Iron lamps on the corners the camera sees, planters, bunting strung across the streets between
// one Old Town block and the next, and a band of cobble setts across the road under each string.
const BUNTING = ['bannerRed', 'bannerGold', 'bannerBlue', 'bannerWhite', 'bannerGreen'];
const BUNTING_Y = 5.2;                   // clear of a box truck (3.1) and the fire engine's ladder
const SETT_Y = 0.012;                    // under the road paint (ground.js MARK_Y = 0.02), over the asphalt

function dress({ blocks, rng }) {
  const solid = [];
  const glow = [];
  const setts = [];
  const world = (parts, x, z) => parts.forEach((g) => g.translate(x, 0, z));
  const key = (b) => `${b.bi},${b.bj}`;
  const at = new Map(blocks.filter((b) => b.bounds && Number.isFinite(b.bi)).map((b) => [key(b), b]));
  const flags = (ax, az, bx, bz) => {
    // A string from one kerb's pole to the other's, sagging in the middle, a pennant every 0.55.
    const len = Math.hypot(bx - ax, bz - az);
    const alongX = Math.abs(bx - ax) > Math.abs(bz - az);
    const count = Math.max(4, Math.floor(len / 0.55));
    for (const [px, pz] of [[ax, az], [bx, bz]]) {
      solid.push(cyl(0.05, 0.07, BUNTING_Y + 0.15 - Y, px, Y, pz, c('iron'), 6));
    }
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count;
      const y = BUNTING_Y - 0.9 * 4 * t * (1 - t);
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      const col = c(BUNTING[k % BUNTING.length]);
      const flag = new THREE.BoxGeometry(alongX ? 0.42 : 0.03, 0.42, alongX ? 0.03 : 0.42);
      if (alongX) flag.rotateZ(Math.PI / 4); else flag.rotateX(Math.PI / 4);
      flag.translate(x, y - 0.3, z);
      solid.push(paint(flag, col));
      if (k < count - 1) {
        const t2 = (k + 1.5) / count;
        const y2 = BUNTING_Y - 0.9 * 4 * t2 * (1 - t2);
        const seg = new THREE.BoxGeometry(alongX ? len / count + 0.02 : 0.025, 0.025, alongX ? 0.025 : len / count + 0.02);
        if (alongX) seg.rotateZ(Math.atan2(y2 - y, len / count) * Math.sign(bx - ax)); else seg.rotateX(-Math.atan2(y2 - y, len / count) * Math.sign(bz - az));
        seg.translate(x + (bx - ax) / count / 2, (y + y2) / 2, z + (bz - az) / count / 2);
        solid.push(paint(seg, c('iron')));
      }
    }
  };
  for (const b of blocks) {
    if (!b.bounds) continue;
    const { x0, x1, z0, z1, cx, cz } = b.bounds;
    // Lamps: the +X+Z corner and the middle of each seen edge, just inside the kerb.
    const lamps = [[x1 - 0.45, z1 - 0.45]];
    if (rng.chance(0.6)) lamps.push([cx + rng.jitter(1.5), z1 - 0.4]);
    if (rng.chance(0.6)) lamps.push([x1 - 0.4, cz + rng.jitter(1.5)]);
    for (const [x, z] of lamps) {
      const s = [];
      const g = [];
      lampPost(s, g, 0, 0);
      world(s, x, z);
      world(g, x, z);
      solid.push(...s);
      glow.push(...g);
    }
    // A planter tub or two of flowers by the corner.
    if (rng.chance(0.7)) {
      const px = x1 - 0.5;
      const pz = z1 - 1.6 - rng.range(0, 1.2);
      solid.push(cyl(0.3, 0.24, 0.42, px, Y, pz, c('barrel'), 8));
      solid.push(cyl(0.27, 0.27, 0.12, px, Y + 0.38, pz, c(rng.pick(FLOWERS)), 8));
    }
    // Bunting and setts across the street to the next Old Town block east and south.
    const east = at.get(`${b.bi + 1},${b.bj}`);
    if (east?.bounds && rng.chance(0.7)) {
      const z = cz + rng.jitter(3.2);
      flags(x1 - 0.35, z, east.bounds.x0 + 0.35, z);
      setts.push(surf(quadY(x1, east.bounds.x0, z - 1.3, z + 1.3, SETT_Y, c('cobble')), MAT.PAVING, MAT.NONE));
    }
    const south = at.get(`${b.bi},${b.bj + 1}`);
    if (south?.bounds && rng.chance(0.7)) {
      const x = cx + rng.jitter(3.2);
      flags(x, z1 - 0.35, x, south.bounds.z0 + 0.35);
      setts.push(surf(quadY(x - 1.3, x + 1.3, z1, south.bounds.z0, SETT_Y, c('cobble')), MAT.PAVING, MAT.NONE));
    }
  }
  const group = new THREE.Group();
  group.name = 'oldtown-dress';
  const mesh = (parts, material, name) => {
    if (!parts.length) return null;
    const m = new THREE.Mesh(mergeGeometries(parts, false), material);
    parts.forEach((g) => g.dispose());
    m.name = name;
    group.add(m);
    return m;
  };
  mesh(fillMat(solid), propMaterial({ smooth: true }), 'oldtown-dress-iron');
  const lamps = mesh(glow, unlitMaterial({ vertexColors: true }), 'oldtown-dress-lamps');
  // The setts lie on the asphalt as a decal: polygonOffset is the declared way (tools/zfight.mjs).
  const settMat = propMaterial({ smooth: true });
  settMat.polygonOffset = true;
  settMat.polygonOffsetFactor = -2;
  settMat.polygonOffsetUnits = -2;
  const road = mesh(fillMat(setts), settMat, 'oldtown-dress-setts');
  if (road) road.receiveShadow = true;
  return { group, lamps, glow: lamps ? [[lamps, 'window']] : [] };
}

/** Bench-only: the dressing on a 2 × 2 of bare blocks, so the lamps and bunting can be looked at. */
function createDressSample(block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const pitch = (x1 - x0) + 8;
  const blocks = [];
  for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const ox = (i - 1) * pitch;
    const oz = (j - 1) * pitch;
    blocks.push({ bi: i, bj: j, bounds: { x0: x0 + ox, x1: x1 + ox, z0: z0 + oz, z1: z1 + oz, cx: (x0 + x1) / 2 + ox, cz: (z0 + z1) / 2 + oz } });
  }
  const steady = { ...rng, chance: () => true };
  const built = dress({ blocks, rng: steady });
  const slabs = blocks.slice(0, 3).map((b) => {
    const g = box(b.bounds.x1 - b.bounds.x0, 0.14, b.bounds.z1 - b.bounds.z0, b.bounds.cx, 0, b.bounds.cz, c('cobbleLight'));
    return g;
  });
  const slab = new THREE.Mesh(mergeGeometries(slabs, false), propMaterial({ smooth: true }));
  slab.name = 'oldtown-dress-sample-slabs';
  slab.userData.zfight = false;          // bench furniture standing in for three city blocks
  built.group.add(slab);
  return built;
}

const glowOf = (built) => [built.glow, ...(built.lights ?? []), ...Object.values(built.moving ?? {}).filter((m) => m.material.isMeshBasicMaterial)]
  .filter(Boolean).map((mesh) => [mesh, 'window']);

export const HOOD = {
  id: 'oldtown',
  label: 'Old Town',
  fillers: [
    { id: 'oldtown-merchants', label: 'Old Town: merchants\' row (crooked half-timber gables)', create: createMerchants, glow: glowOf },
    { id: 'oldtown-canalrow', label: 'Old Town: canal row (stepped brick gables)', create: createCanalRow, glow: glowOf },
    { id: 'oldtown-arcades', label: 'Old Town: arcades (stone arches under a mansard)', create: createArcades, glow: glowOf },
    { id: 'oldtown-court', label: 'Old Town: the court (stone terraces round a well)', create: createCourt, glow: glowOf },
  ],
  landmarks: LANDMARK_PIECES.map((piece) => ({ ...piece, glow: glowOf })),
  dress,
};

export const LANDMARKS = [
  ...HOOD.fillers, ...HOOD.landmarks,
  // Not a piece the city places: `HOOD.dress` on a 2 × 2 of bare blocks, for the bench.
  { id: 'oldtown-street', label: 'Old Town: street dressing (bench sample)', create: createDressSample, glow: (b) => b.glow },
];
