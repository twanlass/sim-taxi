import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial } from '../../util/geo.js';
import { LOT_Y, PAINT_Y, box, span } from '../roadside.js';
import { benchParts, treeParts } from '../props.js';
import {
  addMover, arch, assemble, ball, bike, c, clockFace, convex, cyl, dome, flagSet, flat, gable, glowOf, ivy, pivotMesh,
  pyramid, quadPositions, quadX, quadY, quadZ, round, soup, strut, tbox, text, tint, vault, windows,
} from './campus-kit.js';

// Midtown's set pieces: one whole block each (hoods/README.md). campus.js lists them in `HOOD`.
//
//   campus-stadium      the Comets' bowl: tall at the back, low toward the camera, a tunnel through it
//   campus-quad         the university quad: bell tower, library, lawns cut by two diagonal paths
//   campus-museum       the natural history museum: a sauropod skeleton in a glass hall
//   campus-radio        the KTXI mast: 18 units of lattice the taxi can drive under
//   campus-observatory  a copper dome on a mound, its slit turning
//   campus-station      Midtown Station: a headhouse with a clock and an iron shed over the lanes
//
// Each returns `anchors` beside the contract's `{ group, update }`: where a taxi could go through,
// under or across it, in world coordinates, for whoever wires the gameplay up (docs/hoods/campus.md).

const Y = LOT_Y;
const lerp = THREE.MathUtils.lerp;

// =================================================================================================
// The stadium
// =================================================================================================

const BOWL = {
  R: 6.35,                 // the outer wall, a circle that just fits the block
  RX: 3.15, RZ: 4.35,      // the inside edge: an oval, long along z, so the side stands are deep
  GAP: 1.5,                // half the width of the two tunnels, which run along z through the middle
  N: 20,                   // stations round each half
  K: 4,                    // tiers
  HI: 5.6, LO: 1.7,        // the rim: high at the −X −Z back, low toward the camera
};

/** The rim's height over a point `(x, z)` off the bowl's centre: it falls toward the camera's corner. */
const rimAt = (x, z) => lerp(BOWL.HI, BOWL.LO, THREE.MathUtils.smoothstep((x + z) / (BOWL.R * Math.SQRT2), -0.75, 0.8));

function createStadium(block, rng) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const { R, RX, RZ, GAP, N, K } = BOWL;
  const parts = [];
  const glow = [];
  parts.push(span(x0 + 0.3, x1 - 0.3, Y - 0.04, Y, z0 + 0.3, z1 - 0.3, c('lot')));

  // --- The bowl: two halves, east and west of the tunnels ----------------------------------------
  // Each station is a straight line from the oval to the outer circle, and the first and last of a
  // half are parallel to z at x = ±GAP, so the tunnel between the halves has straight walls.
  const aIn = Math.acos(GAP / RX);
  const aOut = Math.acos(GAP / R);
  const soupOf = { seatOrange: [], seatNavy: [], seatCream: [], standDark: [], stand: [], standRib: [] };
  const flags = [];
  for (const side of [1, -1]) {
    const st = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const ti = lerp(aIn, -aIn, u);
      const to = lerp(aOut, -aOut, u);
      const inner = [side * RX * Math.cos(ti), RZ * Math.sin(ti)];
      const outer = [side * R * Math.cos(to), R * Math.sin(to)];
      st.push({ inner, outer, h: rimAt(outer[0], outer[1]) });
    }
    const P = (s, f, y) => [cx + lerp(s.inner[0], s.outer[0], f), Y + y, cz + lerp(s.inner[1], s.outer[1], f)];
    for (let i = 0; i < N; i++) {
      const a = st[i]; const b = st[i + 1];
      const mid = [(a.outer[0] + b.outer[0]) / 2, (a.outer[1] + b.outer[1]) / 2];
      const inward = [-mid[0], 0, -mid[1]];
      const section = Math.floor(i / 2) % 2 ? 'seatNavy' : 'seatOrange';
      for (let k = 0; k < K; k++) {
        const f0 = k / K; const f1 = (k + 1) / K;
        const ya0 = (a.h * k) / K; const ya1 = (a.h * (k + 1)) / K;
        const yb0 = (b.h * k) / K; const yb1 = (b.h * (k + 1)) / K;
        quadPositions(soupOf.standDark, P(a, f0, ya0), P(b, f0, yb0), P(b, f0, yb1), P(a, f0, ya1), inward);
        const tread = k === K - 1 ? 'standRib' : k === K - 2 ? 'seatCream' : section;
        quadPositions(soupOf[tread], P(a, f0, ya1), P(b, f0, yb1), P(b, f1, yb1), P(a, f1, ya1), [0, 1, 0]);
      }
      quadPositions(soupOf.stand, P(a, 1, 0), P(b, 1, 0), P(b, 1, b.h), P(a, 1, a.h), [mid[0], 0, mid[1]]);
    }
    // The cut ends, facing into the tunnels.
    for (const s of [st[0], st[N]]) {
      for (let k = 0; k < K; k++) {
        quadPositions(soupOf.stand, P(s, k / K, 0), P(s, (k + 1) / K, 0), P(s, (k + 1) / K, (s.h * (k + 1)) / K), P(s, k / K, (s.h * (k + 1)) / K), [-side, 0, 0]);
      }
    }
    // Ribs up the outer wall, and a pennant on a pole over every other one.
    for (let i = 1; i < N; i += 2) {
      const s = st[i];
      const ox = cx + s.outer[0] * 1.012; const oz = cz + s.outer[1] * 1.012;
      parts.push(box(0.24, s.h + 0.14, 0.24, ox, Y, oz, c('standRib')));
      if (i % 4 === 1) {
        parts.push(cyl(0.035, 0.035, 1.25, ox, Y + s.h + 0.14, oz, c('mast'), 5));
        flags.push({ x: ox, y: Y + s.h + 1.1, z: oz, yaw: -0.5, w: 0.95, h: 0.5, col: c(['seatOrange', 'seatNavy', 'seatCream'][flags.length % 3]) });
      }
    }
  }
  for (const [name, pos] of Object.entries(soupOf)) if (pos.length) parts.push(soup(pos, c(name)));

  // --- The pitch ---------------------------------------------------------------------------------
  parts.push(flat(RX + 0.05, RZ + 0.05, cx, PAINT_Y, cz, c('track'), 32));
  const PW = 1.9; const PL = 3.25;
  for (let i = 0; i < 6; i++) {
    parts.push(quadY(cx - PW, cx + PW, cz - PL + (i * PL) / 3, cz - PL + ((i + 1) * PL) / 3, PAINT_Y + 0.012, c(i % 2 ? 'pitch' : 'pitchDark')));
  }
  const lineY = PAINT_Y + 0.024;
  const white = c('white');
  const lw = 0.07;
  // The lines are in the glow mesh: under the floodlights they are the one part of the pitch that
  // still reads at night.
  glow.push(quadY(cx - PW, cx + PW, cz - lw / 2, cz + lw / 2, lineY, white));
  for (const s of [-1, 1]) {
    glow.push(quadY(cx - PW, cx + PW, cz + s * PL - lw / 2, cz + s * PL + lw / 2, lineY, white));
    glow.push(quadY(cx + s * PW - lw / 2, cx + s * PW + lw / 2, cz - PL, cz + PL, lineY, white));
    // The goal: two posts and a bar. The taxi's line across the pitch goes straight through both.
    const gz = cz + s * PL;
    parts.push(box(0.08, 0.85, 0.08, cx - 0.7, Y, gz, white), box(0.08, 0.85, 0.08, cx + 0.7, Y, gz, white), span(cx - 0.74, cx + 0.74, Y + 0.85, Y + 0.93, gz - 0.04, gz + 0.04, white));
  }
  glow.push(flat(0.62, 0.62, cx, lineY, cz, white, 20, 0.88));

  // --- The gate on +Z, and the press box bridging the tunnel on −Z -------------------------------
  const gz = cz + R * Math.sin(aOut) - 0.1;
  for (const s of [-1, 1]) parts.push(box(0.55, 3.7, 0.55, cx + s * (GAP + 0.32), Y, gz, c('standDark')));
  parts.push(span(cx - GAP - 0.6, cx + GAP + 0.6, Y + 2.75, Y + 3.6, gz - 0.2, gz + 0.2, c('seatNavy')));
  glow.push(...text('COMETS', 0.115, c('scoreAmber'), { x: cx, y: Y + 3.2, z: gz + 0.215, face: 'z' }));
  const bz0 = cz - R * Math.sin(aOut) - 0.05;
  const bz1 = cz - RZ * Math.sin(aIn) + 0.4;
  parts.push(span(cx - GAP - 0.06, cx + GAP + 0.06, Y + 2.7, Y + 5.75, bz0, bz1, c('standDark')));
  parts.push(span(cx - GAP - 0.2, cx + GAP + 0.2, Y + 5.75, Y + 5.93, bz0 - 0.1, bz1 + 0.25, c('seatNavy')));
  glow.push(quadZ(cx - GAP + 0.15, cx + GAP - 0.15, Y + 4.4, Y + 5.3, bz1 + 0.02, c('lit')));
  parts.push(quadZ(cx - GAP + 0.1, cx + GAP - 0.1, Y + 2.8, Y + 3.9, bz1 + 0.02, c('seatOrange')));

  // --- Floodlights: masts in three of the block's corners, each bank turned to the centre spot ----
  // Not the +X +Z corner: a mast there stands between the camera and the pitch, its lamps over the
  // centre circle.
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1]]) {
    const mx = cx + sx * 5.95; const mz = cz + sz * 5.95;
    const hm = sx + sz < 0 ? 11.2 : 9.8;
    parts.push(cyl(0.11, 0.2, hm, mx, Y, mz, c('mast'), 8));
    parts.push(box(0.5, 0.5, 0.5, mx, Y, mz, c('standDark')));
    const yaw = Math.atan2(cx - mx, cz - mz);
    const place = (g) => { g.rotateX(0.45); g.rotateY(yaw); g.translate(mx, Y + hm, mz); return g; };
    for (const by of [-0.42, 0, 0.42]) parts.push(place(box(2.1, 0.07, 0.07, 0, by - 0.035, 0, c('mast'))));
    for (const bx of [-0.78, -0.26, 0.26, 0.78]) {
      for (const by of [-0.42, 0, 0.42]) glow.push(place(box(0.36, 0.28, 0.16, bx, by - 0.14, 0.08, c('litCool'))));
    }
  }

  // --- The scoreboard, on the back rim, turned square to the camera -------------------------------
  const sbx = cx - 4.3; const sbz = cz - 4.3;
  const q = Math.PI / 4;
  parts.push(tbox(5.3, 2.5, 0.32, sbx, Y + 6.3, sbz, q, c('scoreboard')));
  parts.push(tbox(5.5, 0.16, 0.44, sbx, Y + 8.8, sbz, q, c('mast')));
  for (const s of [-1, 1]) parts.push(box(0.2, 1.4, 0.2, sbx + s * 1.3, Y + 4.9, sbz - s * 1.3, c('mast')));
  const nx = Math.sin(q) * 0.18;
  glow.push(...text('HOME 3', 0.17, c('scoreAmber'), { x: sbx + nx, y: Y + 8.05, z: sbz + nx, face: q }));
  glow.push(...text('AWAY 1', 0.17, c('scoreRed'), { x: sbx + nx, y: Y + 6.95, z: sbz + nx, face: q }));

  const built = assemble('campus-stadium', block, parts, glow);
  const pennants = flagSet(flags, { x: cx, z: cz }, { name: 'campus-stadium-pennants' });
  addMover(built, pennants.mesh, pennants.update);
  built.anchors = {
    // The line across: in at the gate on +Z, over the pitch through both goals, out of the tunnel on −Z.
    gate: { x: cx, z: z1 - 0.4, w: GAP * 2, axis: 'z' },
    tunnel: { x: cx, z: z0 + 0.4, w: GAP * 2, h: 2.7, axis: 'z' },
    pitch: { x: cx, z: cz, halfX: PW, halfZ: PL },
    goals: [{ x: cx, z: cz - PL }, { x: cx, z: cz + PL }],
  };
  return built;
}

// =================================================================================================
// The university quad
// =================================================================================================

/** A stone lion on a plinth, looking along +X. About 1.5 long. */
function lion(parts, x, z) {
  const st = c('stoneDark');
  parts.push(box(1.7, 0.6, 0.8, x, Y, z, c('stoneShade')));
  const b = Y + 0.6;
  parts.push(span(x - 0.7, x + 0.35, b, b + 0.5, z - 0.26, z + 0.26, st));           // the body, lying
  parts.push(span(x + 0.2, x + 0.8, b, b + 0.2, z - 0.3, z - 0.12, st), span(x + 0.2, x + 0.8, b, b + 0.2, z + 0.12, z + 0.3, st)); // forepaws
  parts.push(ball(0.36, x + 0.3, b + 0.72, z, st, 8));                                // the mane
  parts.push(box(0.34, 0.3, 0.32, x + 0.55, b + 0.62, z, c('stone')));                // the face
  parts.push(strut([x - 0.7, b + 0.3, z], [x - 0.95, b + 0.62, z + 0.1], 0.05, st));  // the tail
}

function createQuad(block, rng) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const parts = [];
  const glow = [];
  const stone = c('stone');
  parts.push(span(x0 + 0.3, x1 - 0.3, Y - 0.04, Y, z0 + 0.3, z1 - 0.3, tint('lawn', rng)));
  // Mowing stripes.
  for (let i = 0; i < 6; i++) parts.push(quadY(x0 + 0.3, x1 - 0.3, z0 + 1.4 + i * 2.1, z0 + 2.45 + i * 2.1, Y + 0.008, c('lawnDark')));

  // --- The two diagonal paths, the corner aprons they run out onto, and the seal where they cross --
  const PATH_W = 2.4;
  const PATH_L = 16.4;
  parts.push(tbox(PATH_L, 0.02, PATH_W, cx, Y, cz, Math.PI / 4, c('path')));
  parts.push(tbox(PATH_L, 0.024, PATH_W, cx, Y, cz, -Math.PI / 4, c('path')));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) parts.push(box(2.3, 0.028, 2.3, cx + sx * 5.3, Y, cz + sz * 5.3, c('path')));
  }
  parts.push(flat(2.1, 2.1, cx, Y + 0.036, cz, c('paving'), 24));
  parts.push(flat(1.7, 1.7, cx, Y + 0.046, cz, c('bronze'), 24, 0.86));
  parts.push(flat(0.9, 0.9, cx, Y + 0.046, cz, c('stoneShade'), 5));

  // --- Old Main along the −Z edge, with the bell tower through the middle of it -------------------
  const brick = tint('brickRed', rng);
  const wx = 4.25;
  const mz0 = z0 + 0.7; const mz1 = z0 + 3.7; const mh = 3.5;
  for (const s of [-1, 1]) {
    const a = cx + s * 1.15; const b = cx + s * wx;
    const lo = Math.min(a, b); const hi = Math.max(a, b);
    parts.push(span(lo, hi, Y, Y + mh, mz0, mz1, brick));
    parts.push(span(lo - 0.05, hi + 0.05, Y + mh - 0.2, Y + mh - 0.015, mz0 - 0.06, mz1 + 0.06, stone));
    parts.push(...gable(lo - 0.02, hi + 0.02, mz0 - 0.2, mz1 + 0.2, Y + mh, 1.5, 'x', c('slate'), brick));
    // A cloister of arches at the ground, windows above.
    for (let i = 0; i < 3; i++) arch(parts, 'z', mz1, lo + 0.55 + i * ((hi - lo - 1.1) / 2), Y, 0.62, 1.25, c('dark'), stone);
    windows(parts, glow, rng, 'z', mz1, lo + 0.1, hi - 0.1, Y + 2.2, Y + 3.25, { cols: 3, rows: 1, gap: 0.5, lit: 0.3 });
    ivy(parts, rng, 'z', mz1, s > 0 ? hi - 0.5 : lo + 0.5, Y, { w: 1.2, h: 2.8 });
  }
  arch(parts, 'x', cx + wx, (mz0 + mz1) / 2, Y + 0.9, 0.9, 1.9, c('glass'), stone);
  // The tower: a brick shaft, a clock, an open belfry on four piers, a copper spire.
  const tw = 1.2;                             // half-width
  const tz0 = z0 + 1.7; const tz1 = tz0 + tw * 2;
  const SH = 8.6;
  parts.push(span(cx - tw, cx + tw, Y, Y + SH, tz0, tz1, tint('brickDark', rng)));
  for (const y of [2.9, 6.1, SH - 0.25]) parts.push(span(cx - tw - 0.07, cx + tw + 0.07, Y + y, Y + y + 0.25, tz0 - 0.07, tz1 + 0.07, stone));
  arch(parts, 'z', tz1, cx, Y, 1.1, 1.7, c('dark'), stone);
  arch(parts, 'z', tz1, cx, Y + 3.6, 0.5, 1.5, c('glass'), stone);
  arch(parts, 'x', cx + tw, (tz0 + tz1) / 2, Y + 3.6, 0.5, 1.5, c('glass'), stone);
  clockFace(parts, glow, 'z', tz1, cx, Y + 7.3, 0.82);
  clockFace(parts, glow, 'x', cx + tw, (tz0 + tz1) / 2, Y + 7.3, 0.82);
  // Hands at ten past ten, on both faces.
  for (const [face, at, u] of [['z', tz1, cx], ['x', cx + tw, (tz0 + tz1) / 2]]) {
    for (const [ang, len] of [[-1.05, 0.66], [1.05, 0.46]]) {
      const g = quadZ(-0.045, 0.045, -0.08, len, 0.09, c('dark'));
      g.rotateZ(ang);
      g.translate(0, Y + 7.3, 0);
      if (face === 'x') { g.rotateY(Math.PI / 2); g.translate(at, 0, u); } else g.translate(u, 0, at);
      parts.push(g);
    }
  }
  const BH = 2.0;                             // the belfry
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) parts.push(box(0.42, BH, 0.42, cx + sx * (tw - 0.26), Y + SH, (tz0 + tz1) / 2 + sz * (tw - 0.26), stone));
  }
  parts.push(span(cx - tw - 0.1, cx + tw + 0.1, Y + SH + BH, Y + SH + BH + 0.28, tz0 - 0.1, tz1 + 0.1, stone));
  parts.push(pyramid(cx - tw - 0.05, cx + tw + 0.05, tz0 - 0.05, tz1 + 0.05, Y + SH + BH + 0.28, 2.6, c('copper')));
  parts.push(ball(0.17, cx, Y + SH + BH + 2.95, (tz0 + tz1) / 2, c('gold'), 8));
  parts.push(span(cx - tw + 0.1, cx + tw - 0.1, Y + SH, Y + SH + 0.05, tz0 + 0.1, tz1 - 0.1, c('dark')));

  // --- The library down the −X edge: a stone colonnade, wide steps, two lions ---------------------
  const lx0 = x0 + 0.7; const lx1 = x0 + 3.5; const lz0 = cz - wx; const lz1 = cz + wx; const lh = 4.0;
  const ms = tint('museumStone', rng);
  parts.push(span(lx0, lx1, Y, Y + lh, lz0, lz1, ms));
  parts.push(span(lx0 - 0.1, lx1 + 0.75, Y + lh - 0.75, Y + lh, lz0 - 0.1, lz1 + 0.1, c('stone')));
  parts.push(span(lx0 - 0.18, lx1 + 0.85, Y + lh, Y + lh + 0.2, lz0 - 0.18, lz1 + 0.18, c('stoneDark')));
  parts.push(pyramid(lx0, lx1 + 0.6, lz0, lz1, Y + lh + 0.2, 0.8, c('copper'), 0.55));
  parts.push(span(lx1, lx1 + 0.75, Y, Y + 0.45, lz0, lz1, c('stoneShade')));
  for (let i = 0; i < 7; i++) parts.push(cyl(0.2, 0.23, lh - 1.2, lx1 + 0.42, Y + 0.45, lz0 + 0.45 + i * ((lz1 - lz0 - 0.9) / 6), c('stone'), 10));
  windows(parts, glow, rng, 'x', lx1, lz0 + 0.7, lz1 - 0.7, Y + 0.9, Y + 3.0, { cols: 6, rows: 1, gap: 0.55, lit: 0.45, glass: c('glassBlue') });
  parts.push(...text('LIBRARY', 0.13, c('bronzeDark'), { x: lx1 + 0.77, y: Y + lh - 0.38, z: cz, face: 'x' }));
  for (let i = 0; i < 3; i++) parts.push(span(lx1 + 0.75, lx1 + 1.15 + (2 - i) * 0.32, Y, Y + 0.15 * (i + 1), cz - 2.3, cz + 2.3, c(i % 2 ? 'stone' : 'stoneDark')));
  lion(parts, lx1 + 1.75, cz - 3.2);
  lion(parts, lx1 + 1.75, cz + 3.2);

  // --- Trees on the two lawns the camera looks across, benches, bikes -----------------------------
  // Two, and small: four full-sized ones stood between the camera and the paths and hid the crossing.
  for (const [tx, tz] of [[x1 - 1.5, cz - 2.7], [cx - 2.7, z1 - 1.5]]) {
    parts.push(...treeParts(tx + rng.range(-0.2, 0.2), tz + rng.range(-0.2, 0.2), rng, { low: 2.7, high: 3.4 }));
  }
  parts.push(...benchParts(x1 - 3.3, cz, Y, -Math.PI / 2, rng));
  parts.push(...benchParts(cx, z1 - 3.3, Y, Math.PI, rng));
  parts.push(...bike(cx + 2.3, Y, mz1 + 0.5, 0.2, c('bike')), ...bike(cx + 3.1, Y, mz1 + 0.5, -0.1, c('bikeBlue')));

  const built = assemble('campus-quad', block, parts, glow);
  // The bell, swinging in the open belfry: a few strokes, then quiet.
  const bellAt = { x: cx, y: Y + SH + BH - 0.25, z: (tz0 + tz1) / 2 };
  const bell = pivotMesh([
    cyl(0.2, 0.3, 0.3, bellAt.x, bellAt.y - 0.45, bellAt.z, c('bronze'), 10), cyl(0.3, 0.62, 0.55, bellAt.x, bellAt.y - 1.0, bellAt.z, c('bronze'), 10),
    cyl(0.68, 0.66, 0.1, bellAt.x, bellAt.y - 1.08, bellAt.z, c('bronzeDark'), 10), box(1.5, 0.14, 0.14, bellAt.x, bellAt.y - 0.14, bellAt.z, c('woodDark')),
    box(0.1, 0.5, 0.1, bellAt.x, bellAt.y - 1.45, bellAt.z, c('bronzeDark')),
  ], bellAt, { name: 'campus-quad-bell' });
  let clock = rng.range(0, 10);
  addMover(built, bell, (dt) => {
    clock += dt;
    const beat = clock % 14;
    const amp = beat < 7 ? Math.sin((beat / 7) * Math.PI) : 0;
    bell.rotation.z = Math.sin(clock * 3.4) * 0.55 * amp;
  });
  const h = PATH_L / 2 / Math.SQRT2;
  built.anchors = {
    // Corner to corner across the lawns: nothing stands on either path.
    paths: [
      { from: { x: cx - h, z: cz - h }, to: { x: cx + h, z: cz + h }, w: PATH_W },
      { from: { x: cx - h, z: cz + h }, to: { x: cx + h, z: cz - h }, w: PATH_W },
    ],
    plaza: { x: cx, z: cz, r: 2.1 },
    lawns: { x0: x0 + 0.3, x1: x1 - 0.3, z0: z0 + 0.3, z1: z1 - 0.3 },
    tower: { x: cx, z: (tz0 + tz1) / 2, h: SH + BH + 2.9 },
  };
  return built;
}

// =================================================================================================
// The natural history museum
// =================================================================================================

function createMuseum(block, rng) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const parts = [];
  const glow = [];
  const ms = tint('museumStone', rng);
  const dark = c('museumStoneDark');
  parts.push(span(x0 + 0.3, x1 - 0.3, Y - 0.04, Y, z0 + 0.3, z1 - 0.3, c('paving')));

  // --- The stone block along the −Z edge ---------------------------------------------------------
  const sx0 = x0 + 0.9; const sx1 = x1 - 0.9; const sz0 = z0 + 0.8; const sz1 = z0 + 5.0; const SH = 7.3;
  parts.push(span(sx0, sx1, Y, Y + SH, sz0, sz1, ms));
  parts.push(span(sx0 - 0.15, sx1 + 0.15, Y + SH - 0.4, Y + SH, sz0 - 0.15, sz1 + 0.15, c('stone')));
  parts.push(span(sx0 - 0.06, sx1 + 0.06, Y + 5.05, Y + 5.25, sz0 - 0.06, sz1 + 0.06, dark));
  parts.push(pyramid(sx0, sx1, sz0, sz1, Y + SH, 0.9, c('museumRoof'), 0.72));
  parts.push(span(cx - 2.4, cx + 2.4, Y + SH + 0.5, Y + SH + 1.25, (sz0 + sz1) / 2 - 0.7, (sz0 + sz1) / 2 + 0.7, c('glassBlue')));
  parts.push(span(cx - 2.55, cx + 2.55, Y + SH + 1.25, Y + SH + 1.37, (sz0 + sz1) / 2 - 0.85, (sz0 + sz1) / 2 + 0.85, c('museumRoof')));
  // The name in the frieze, over the hall's roof, and pilasters down the wall under it.
  parts.push(...text('MUSEUM', 0.26, c('bronzeDark'), { x: cx, y: Y + 6.08, z: sz1 + 0.03, face: 'z' }));
  for (let i = 0; i <= 8; i++) {
    const px = sx0 + 0.3 + i * ((sx1 - sx0 - 0.6) / 8);
    parts.push(span(px - 0.2, px + 0.2, Y, Y + 5.05, sz1, sz1 + 0.14, dark));
  }
  // The +X end: a tall arched window, a door, three long banners (the movers, below).
  arch(parts, 'x', sx1, (sz0 + sz1) / 2, Y, 1.1, 1.8, c('dark'), c('stone'));
  for (let k = 0; k < 2; k++) parts.push(span(sx1, sx1 + 0.14, Y, Y + 5.05, k ? sz1 - 0.4 : sz0, k ? sz1 : sz0 + 0.4, dark));

  // --- The glass hall in front of it -------------------------------------------------------------
  const hx0 = sx0; const hx1 = sx1; const hz0 = sz1; const hz1 = z1 - 1.2;
  const zc = (hz0 + hz1) / 2; const half = (hz1 - hz0) / 2; const EAVE = 3.0; const RISE = 1.9;
  const DOOR = 1.6;                           // half the width of the portal at each end
  parts.push(span(hx0, hx1, Y, Y + 0.03, hz0, hz1, c('hallFloor')));
  const frame = c('hallFrame');
  const ribs = 9;
  for (let i = 0; i <= ribs; i++) {
    const x = lerp(hx0, hx1, i / ribs);
    const r = i === 0 || i === ribs ? 0.11 : 0.075;
    parts.push(strut([x, Y, hz1], [x, Y + EAVE, hz1], r, frame));
    let prev = null;
    for (let j = 0; j <= 8; j++) {
      const phi = Math.PI * (1 - j / 8);
      const p = [x, Y + EAVE + RISE * Math.sin(phi), zc - half * Math.cos(phi)];
      if (prev) parts.push(strut(prev, p, r, frame));
      prev = p;
    }
  }
  for (const phi of [0.5, 0.75, 1].map((t) => Math.PI * t)) {
    const py = Y + EAVE + RISE * Math.sin(phi); const pz = zc - half * Math.cos(phi);
    parts.push(strut([hx0, py, pz], [hx1, py, pz], 0.075, frame));
  }
  parts.push(strut([hx0, Y + 1.5, hz1], [hx1, Y + 1.5, hz1], 0.06, frame));
  parts.push(span(hx0, hx1, Y, Y + 0.35, hz1 - 0.1, hz1 + 0.1, dark));
  // The portal on the +X end (and its twin on −X, unseen): the taxi's way through, under the belly.
  for (const s of [-1, 1]) parts.push(strut([hx1, Y, zc + s * DOOR], [hx1, Y + 2.6, zc + s * DOOR], 0.11, frame));
  parts.push(strut([hx1, Y + 2.6, zc - DOOR], [hx1, Y + 2.6, zc + DOOR], 0.11, frame));
  parts.push(strut([hx1, Y + EAVE, hz0], [hx1, Y + EAVE, hz1], 0.09, frame));
  // Uplighters along the floor, either side of the skeleton.
  for (const s of [-1, 1]) glow.push(quadY(hx0 + 0.6, hx1 - 0.6, zc + s * 2.6 - 0.1, zc + s * 2.6 + 0.1, Y + 0.05, c('litWarm')));

  // --- The sauropod ------------------------------------------------------------------------------
  const bone = c('bone');
  const spine = [[-4.9, 0.9], [-3.9, 1.5], [-2.9, 2.2], [-1.7, 2.75], [-0.2, 2.95], [1.2, 2.8], [2.2, 3.3], [3.1, 3.85], [3.9, 4.2], [4.5, 4.2]];
  const sp = (i) => [cx + spine[i][0], Y + spine[i][1], zc];
  for (let i = 0; i < spine.length - 1; i++) {
    const thick = i >= 2 && i <= 5 ? 0.2 : i === 0 || i >= 7 ? 0.1 : 0.14;
    parts.push(strut(sp(i), sp(i + 1), thick, bone, 6));
    parts.push(ball(thick * 1.35, ...sp(i + 1), c('boneDark'), 6));
  }
  parts.push(box(1.0, 0.38, 0.44, cx + 4.85, Y + 4.0, zc, bone), box(0.75, 0.12, 0.36, cx + 4.9, Y + 3.82, zc, c('boneDark')));
  for (const rx of [-1.35, -0.8, -0.25, 0.3, 0.85]) {
    const t = (rx + 1.7) / 2.9;
    const ry = lerp(2.75, 2.8, t) + 0.12;
    const rib = new THREE.TorusGeometry(0.8, 0.085, 4, 9, Math.PI);
    rib.rotateZ(Math.PI);
    rib.scale(1, 1.2, 1);
    rib.rotateY(Math.PI / 2);
    rib.translate(cx + rx, Y + ry, zc);
    parts.push(round(rib, bone));
  }
  for (const [lx, top] of [[-1.7, 2.7], [1.2, 2.72]]) {
    parts.push(box(0.3, 0.3, 1.3, cx + lx, Y + top - 0.2, zc, c('boneDark')));
    for (const s of [-1, 1]) {
      const knee = [cx + lx + 0.2, Y + 1.4, zc + s * 1.2];
      const foot = [cx + lx - 0.05, Y + 0.2, zc + s * 1.25];
      parts.push(strut([cx + lx, Y + top, zc + s * 0.55], knee, 0.18, bone, 6), strut(knee, foot, 0.14, bone, 6));
      parts.push(ball(0.19, ...knee, c('boneDark'), 6), box(0.5, 0.18, 0.4, foot[0] + 0.1, Y + 0.03, foot[2], bone));
    }
  }
  // The armature that holds the neck and the tail up.
  parts.push(strut([cx + 3.1, Y, zc], [cx + 3.1, Y + 3.8, zc], 0.04, c('steelDark')), strut([cx - 3.9, Y, zc], [cx - 3.9, Y + 1.45, zc], 0.04, c('steelDark')));
  parts.push(box(1.1, 0.12, 1.1, cx + 3.1, Y + 0.03, zc, c('steelDark')));

  // --- The forecourt: benches, a tree at each end, bikes ----------------------------------------
  parts.push(...treeParts(x0 + 1.5, z1 - 0.75, rng, { low: 2.6, high: 3.2 }));
  parts.push(...benchParts(cx - 2, z1 - 0.7, Y, Math.PI, rng), ...benchParts(cx + 2, z1 - 0.7, Y, Math.PI, rng));

  const built = assemble('campus-museum', block, parts, glow);

  // The panes: one translucent mesh, its own object so the city treats it as something to drive
  // through, not a wall (hoods/README.md). `ao: false`: a transparent prop receives occlusion it
  // can never cast (CLAUDE.md), and goes dark over whatever is behind it.
  const pane = c('glassPale');
  const fan = new THREE.CircleGeometry(1, 12, 0, Math.PI);
  fan.scale(half, RISE, 1);
  fan.rotateY(Math.PI / 2);
  fan.translate(hx1, Y + EAVE, zc);
  const panes = [
    quadZ(hx0, hx1, Y + 0.36, Y + EAVE, hz1, pane),
    vault(hx0, hx1, zc, half, Y + EAVE, RISE, pane, { seg: 8, from: 0.34, to: 1 }),
    // Stopped short of the stone kerb's end face, which is on this plane.
    quadX(hz0, zc - DOOR, Y + 0.04, Y + EAVE, hx1, pane), quadX(zc + DOOR, hz1 - 0.12, Y + 0.04, Y + EAVE, hx1, pane),
    quadX(zc - DOOR, zc + DOOR, Y + 2.6, Y + EAVE, hx1, pane), bakeColor(fan, pane),
  ];
  const paneGeo = mergeGeometries(panes, false);
  panes.forEach((p) => p.dispose());
  paneGeo.translate(-cx, 0, -cz);
  const glassMat = propMaterial({ ao: false, smooth: true });
  glassMat.transparent = true;
  glassMat.opacity = 0.22;
  glassMat.depthWrite = false;
  const glass = new THREE.Mesh(paneGeo, glassMat);
  glass.position.set(cx, 0, cz);
  glass.name = 'campus-museum-panes';
  addMover(built, glass);
  // Three banners down the +X end of the stone block.
  const hang = flagSet([-1.25, 0, 1.25].map((dz, i) => ({
    x: sx1 + 0.3, y: Y + 6.6, z: (sz0 + sz1) / 2 + dz + 0.35, yaw: Math.PI / 2, w: 0.7, h: 3.3, col: c(['bannerRed', 'bannerGold', 'bannerBlue'][i]),
  })), { x: cx, z: cz }, { shape: 'banner', name: 'campus-museum-banners' });
  addMover(built, hang.mesh, hang.update);
  built.anchors = {
    // Lengthways through the hall, between the skeleton's legs (2.2 clear, 2.5 under the belly).
    hall: { from: { x: hx1, z: zc }, to: { x: hx0, z: zc }, w: DOOR * 2, h: 2.5, axis: 'x' },
    skeleton: { x: cx, z: zc, legsX: [cx - 1.7, cx + 1.2], legHalfZ: 1.2 },
  };
  return built;
}

// =================================================================================================
// The radio mast
// =================================================================================================

// [height, half-spread of the four legs]: wide at the ground, drawn in fast, then nearly straight.
const MAST = [[0, 5.3], [3.2, 3.35], [6.2, 2.1], [9.4, 1.3], [12.6, 0.72]];
const spreadAt = (y) => {
  for (let i = 0; i < MAST.length - 1; i++) {
    if (y <= MAST[i + 1][0]) return lerp(MAST[i][1], MAST[i + 1][1], (y - MAST[i][0]) / (MAST[i + 1][0] - MAST[i][0]));
  }
  return MAST.at(-1)[1];
};

function createRadioTower(block, rng) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const parts = [];
  const glow = [];
  parts.push(span(x0 + 0.3, x1 - 0.3, Y - 0.04, Y, z0 + 0.3, z1 - 0.3, c('paving')));
  // The plaza under it: a compass rose where the two ways through cross.
  parts.push(flat(2.6, 2.6, cx, PAINT_Y, cz, c('pavingDark'), 28));
  parts.push(flat(2.2, 2.2, cx, PAINT_Y + 0.012, cz, c('towerOrange'), 28, 0.9));
  parts.push(tbox(3.6, 0.01, 0.5, cx, PAINT_Y + 0.02, cz, Math.PI / 4, c('towerWhite')), tbox(3.6, 0.01, 0.5, cx, PAINT_Y + 0.034, cz, -Math.PI / 4, c('towerWhite')));

  const band = (i) => c(i % 2 ? 'towerWhite' : 'towerOrange');
  const P = (sx, sz, level) => [cx + sx * MAST[level][1], Y + MAST[level][0], cz + sz * MAST[level][1]];
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  for (let i = 0; i < MAST.length - 1; i++) {
    const r = lerp(0.24, 0.1, i / (MAST.length - 2));
    for (const [sx, sz] of corners) parts.push(strut(P(sx, sz, i), P(sx, sz, i + 1), r, band(i)));
    for (let k = 0; k < 4; k++) {
      const a = corners[k]; const b = corners[(k + 1) % 4];
      parts.push(strut(P(...a, i + 1), P(...b, i + 1), r * 0.7, band(i)));
      // Cross-bracing above the deck; the bay under it stays open, with an arch on each face.
      if (i > 0) parts.push(strut(P(...a, i), P(...b, i + 1), r * 0.5, band(i)), strut(P(...b, i), P(...a, i + 1), r * 0.5, band(i)));
    }
  }
  for (let k = 0; k < 4; k++) {
    const a = corners[k]; const b = corners[(k + 1) % 4];
    let prev = null;
    for (let j = 0; j <= 10; j++) {
      const t = j / 10;
      const y = 2.85 * Math.sin(Math.PI * t) ** 0.55;
      const sprd = spreadAt(y);
      // Along the face from corner a to corner b; whichever coordinate the two share is the face's own.
      const p = [cx + lerp(a[0], b[0], t) * sprd, Y + y, cz + lerp(a[1], b[1], t) * sprd];
      if (a[0] === b[0]) p[0] = cx + a[0] * sprd; else p[2] = cz + a[1] * sprd;
      if (prev) parts.push(strut(prev, p, 0.13, c('towerOrange')));
      prev = p;
    }
  }
  for (const [sx, sz] of corners) parts.push(box(1.3, 0.7, 1.3, cx + sx * 5.3, Y, cz + sz * 5.3, c('concreteDark')));

  // --- The deck at the first level: a studio, and the call sign on the two faces the camera sees ---
  const DY = MAST[1][0];
  const DS = MAST[1][1] + 0.15;
  parts.push(span(cx - DS, cx + DS, Y + DY - 0.15, Y + DY + 0.15, cz - DS, cz + DS, c('towerPod')));
  parts.push(span(cx - 1.9, cx + 1.9, Y + DY + 0.15, Y + DY + 1.75, cz - 1.9, cz + 1.9, c('concreteDark')));
  parts.push(span(cx - 2.05, cx + 2.05, Y + DY + 1.75, Y + DY + 1.9, cz - 2.05, cz + 2.05, c('roofDeck')));
  glow.push(quadZ(cx - 1.7, cx + 1.7, Y + DY + 0.7, Y + DY + 1.4, cz + 1.92, c('lit')), quadX(cz - 1.7, cz + 1.7, Y + DY + 0.7, Y + DY + 1.4, cx + 1.92, c('lit')));
  parts.push(span(cx - 2.6, cx + 2.6, Y + DY + 0.15, Y + DY + 1.75, cz + DS - 0.12, cz + DS, c('signBoard')));
  glow.push(...text('KTXI', 0.26, c('neonPink'), { x: cx, y: Y + DY + 0.95, z: cz + DS + 0.02, face: 'z' }));
  parts.push(span(cx + DS - 0.12, cx + DS, Y + DY + 0.15, Y + DY + 1.75, cz - 2.6, cz + 2.6, c('signBoard')));
  glow.push(...text('RADIO', 0.2, c('neonTeal'), { x: cx + DS + 0.02, y: Y + DY + 0.95, z: cz, face: 'x' }));
  // The lift shaft up the middle.
  parts.push(span(cx - 0.45, cx + 0.45, Y + DY + 1.9, Y + MAST[3][0], cz - 0.45, cz + 0.45, c('steelDark')));

  // --- The pod, the dishes, the spire -----------------------------------------------------------
  const PY = Y + MAST[3][0] - 0.2;
  parts.push(cyl(2.0, 1.25, 0.6, cx, PY, cz, c('towerWhite'), 18), cyl(2.0, 2.0, 0.85, cx, PY + 0.6, cz, c('towerPod'), 18));
  parts.push(cyl(1.0, 2.12, 0.5, cx, PY + 1.45, cz, c('towerOrange'), 18));
  glow.push(cyl(2.02, 2.02, 0.42, cx, PY + 0.82, cz, c('lit'), 18, true));
  for (const [sx, sz, y] of [[1, 0, 7.4], [0, 1, 7.9], [1, 0, 5.0]]) {
    const dish = new THREE.CylinderGeometry(0.72, 0.2, 0.32, 12);
    if (sx) dish.rotateZ(-Math.PI / 2); else dish.rotateX(Math.PI / 2);
    const off = spreadAt(y) + 0.25;
    dish.translate(cx + sx * off, Y + y, cz + sz * off);
    parts.push(round(dish, c('dish')));
  }
  const TOP = MAST.at(-1)[0];
  for (let i = 0; i < 3; i++) parts.push(cyl(0.09 + (2 - i) * 0.03, 0.12 + (2 - i) * 0.03, 1.4, cx, Y + TOP + i * 1.4, cz, band(i), 6));
  for (const [y, len] of [[TOP + 1.2, 0.9], [TOP + 2.4, 0.65], [TOP + 3.4, 0.4]]) {
    parts.push(strut([cx - len, Y + y, cz], [cx + len, Y + y, cz], 0.035, c('steelLight')), strut([cx, Y + y, cz - len], [cx, Y + y, cz + len], 0.035, c('steelLight')));
  }
  // Obstruction lamps half way up: steady. The one on top blinks (below).
  for (const [sx, sz] of corners) glow.push(box(0.2, 0.2, 0.2, cx + sx * MAST[2][1], Y + MAST[2][0] + 0.1, cz + sz * MAST[2][1], c('beacon')));

  parts.push(...treeParts(x0 + 1.4, z1 - 3.4, rng, { low: 2.6, high: 3.2 }), ...treeParts(x1 - 3.4, z0 + 1.4, rng, { low: 2.6, high: 3.2 }));
  parts.push(...benchParts(cx + 2.6, cz + 4.4, Y, Math.PI, rng));

  const built = assemble('campus-radio', block, parts, glow);
  const tip = { x: cx, y: Y + TOP + 4.45, z: cz };
  const beacon = pivotMesh([ball(0.3, tip.x, tip.y, tip.z, c('beacon'), 8)], tip, { lit: true, name: 'campus-radio-beacon' });
  let clock = 0;
  addMover(built, beacon, (dt) => {
    clock += dt;
    const on = clock % 1.6 < 0.8;
    beacon.scale.setScalar(on ? 1 : 0.45);
  }, { lit: true });
  // A ring of lamps chasing round the pod.
  const ringAt = { x: cx, y: PY + 1.02, z: cz };
  const lamps = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    lamps.push(tbox(0.5, 0.2, 0.12, ringAt.x + Math.sin(a) * 2.07, ringAt.y - 0.1, ringAt.z + Math.cos(a) * 2.07, a, c(i % 2 ? 'beacon' : 'litCool')));
  }
  const ring = pivotMesh(lamps, ringAt, { lit: true, name: 'campus-radio-ring' });
  addMover(built, ring, (dt) => { ring.rotation.y += dt * 0.9; }, { lit: true });
  built.anchors = {
    // Under the mast, either way or corner to corner: 3 clear under the deck, 9 between the feet.
    under: { x: cx, z: cz, w: (MAST[0][1] - 0.65) * 2, h: DY - 0.15 },
    feet: corners.map(([sx, sz]) => ({ x: cx + sx * 5.3, z: cz + sz * 5.3, half: 0.65 })),
    height: TOP + 4.75,
  };
  return built;
}

// =================================================================================================
// The observatory
// =================================================================================================

function createObservatory(block, rng) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const parts = [];
  const glow = [];
  const ox = cx - 0.7; const oz = cz - 0.7;          // the dome's centre: back from the camera's corner
  const stone = tint('museumStone', rng);
  parts.push(span(x0 + 0.3, x1 - 0.3, Y - 0.04, Y, z0 + 0.3, z1 - 0.3, tint('lawn', rng)));
  // The mound: two grass terraces.
  parts.push(cyl(5.3, 5.6, 0.5, ox, Y, oz, c('lawnDark'), 28), cyl(4.3, 4.6, 0.5, ox, Y + 0.5, oz, c('lawn'), 28));
  const MY = Y + 1.0;
  // Steps up it from the +Z kerb, and a path to them.
  // 0.16 a step from 0.97, so no tread lands on either terrace's own top (0.5 and 1.0).
  for (let i = 0; i < 6; i++) parts.push(span(ox - 0.9, ox + 0.9, Y, Y + 0.97 - i * 0.16, oz + 3.6 + i * 0.36, oz + 3.96 + i * 0.36 + 0.02 * i, c(i % 2 ? 'stone' : 'stoneDark')));
  parts.push(span(ox - 0.9, ox + 0.9, Y, Y + 0.03, oz + 5.7, z1 - 0.3, c('path')));

  // --- The drum ---------------------------------------------------------------------------------
  const DR = 3.25; const DH = 2.9;
  parts.push(cyl(DR, DR, DH, ox, MY, oz, stone, 28));
  parts.push(cyl(DR + 0.16, DR + 0.16, 0.3, ox, MY, oz, c('stoneShade'), 28), cyl(DR + 0.18, DR + 0.18, 0.28, ox, MY + DH, oz, c('stone'), 28));
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + 0.22;
    parts.push(tbox(0.42, DH - 0.3, 0.2, ox + Math.sin(a) * (DR + 0.02), MY + 0.3, oz + Math.cos(a) * (DR + 0.02), a, c('stone')));
    const wa = a + Math.PI / 14;
    if (Math.sin(wa) + Math.cos(wa) > 0.2) {
      const lit = rng.chance(0.4);
      (lit ? glow : parts).push(tbox(0.5, 1.2, 0.08, ox + Math.sin(wa) * (DR + 0.0), MY + 1.1, oz + Math.cos(wa) * (DR + 0.0), wa, lit ? c('lit') : c('glass')));
    }
  }
  // The porch, facing +Z at the top of the steps.
  parts.push(span(ox - 0.95, ox + 0.95, MY, MY + 2.3, oz + DR - 0.4, oz + DR + 0.55, stone));
  parts.push(...gable(ox - 1.1, ox + 1.1, oz + DR - 0.4, oz + DR + 0.68, MY + 2.3, 0.6, 'z', c('copperDark'), stone));
  arch(parts, 'z', oz + DR + 0.55, ox, MY, 0.8, 1.35, c('dark'), c('stone'));

  // --- A wing off the −X side with a small fixed dome, and an instrument mast ---------------------
  parts.push(span(x0 + 0.9, ox - 2.4, MY - 0.5, MY + 2.2, oz - 1.5, oz + 1.5, tint('museumStoneDark', rng)));
  parts.push(span(x0 + 0.8, ox - 2.3, MY + 2.2, MY + 2.4, oz - 1.6, oz + 1.6, c('stone')));
  windows(parts, glow, rng, 'z', oz + 1.5, x0 + 1.1, ox - 3.1, MY + 0.3, MY + 1.9, { cols: 2, rows: 1, gap: 0.5, lit: 0.5 });
  const s2 = { x: cx + 4.2, z: cz - 4.4 };
  parts.push(cyl(1.25, 1.25, 2.3, s2.x, Y, s2.z, stone, 16), cyl(1.35, 1.35, 0.2, s2.x, Y + 2.3, s2.z, c('stone'), 16));
  parts.push(dome(1.25, s2.x, Y + 2.5, s2.z, c('copper'), { seg: 16, rows: 5 }));
  parts.push(quadX(s2.z - 0.3, s2.z + 0.3, Y, Y + 1.5, s2.x + 1.26, c('dark')));
  const wm = { x: x0 + 1.6, z: z1 - 1.6 };
  parts.push(cyl(0.04, 0.06, 4.2, wm.x, Y, wm.z, c('steelLight'), 6), strut([wm.x - 0.5, Y + 3.9, wm.z], [wm.x + 0.5, Y + 3.9, wm.z], 0.03, c('steelLight')));
  parts.push(box(0.4, 0.5, 0.4, wm.x, Y + 1.0, wm.z, c('white')));
  parts.push(...treeParts(x1 - 1.5, z1 - 1.5, rng, { low: 2.8, high: 3.6 }), ...treeParts(x0 + 1.5, z0 + 1.6, rng, { low: 3.4, high: 4.4 }));
  parts.push(...benchParts(ox + 2.4, z1 - 0.9, Y, Math.PI, rng));

  const built = assemble('campus-observatory', block, parts, glow);

  // --- The dome: one turning object, its slit toward local +Z -----------------------------------
  const R = DR - 0.05;
  const SLIT = 0.52;                                  // radians of the dome left open
  const at = { x: ox, y: MY + DH + 0.28, z: oz };
  const shell = [
    dome(R, at.x, at.y, at.z, c('copper'), { seg: 28, rows: 8, phi0: Math.PI / 2 + SLIT / 2, phiLen: Math.PI * 2 - SLIT }),
    dome(R - 0.12, at.x, at.y, at.z, c('dark'), { seg: 16, rows: 6 }),
    cyl(R + 0.1, R + 0.1, 0.22, at.x, at.y - 0.11, at.z, c('copperDark'), 28),
  ];
  // The slit's two rails, the shutter parked over the top, and the telescope looking out.
  for (const s of [-1, 1]) {
    const rail = new THREE.TorusGeometry(R + 0.03, 0.09, 4, 10, Math.PI / 2);
    rail.rotateY(-Math.PI / 2);                       // the arc now climbs from +Z to the zenith
    rail.rotateY(s * (SLIT / 2));
    rail.translate(at.x, at.y, at.z);
    shell.push(round(rail, c('copperDark')));
  }
  shell.push(tbox(R * SLIT + 0.3, 0.14, 1.7, at.x, at.y + R - 0.12, at.z - 0.75, 0, c('copperDark')));
  // Long enough to put its end 0.45 out through the slit: inside the dome it could not be seen at all.
  const tube = [strut([at.x, at.y + 0.9, at.z - 0.6], [at.x, at.y + 2.9, at.z + 2.2], 0.3, c('white'), 10),
    strut([at.x, at.y + 2.72, at.z + 1.96], [at.x, at.y + 3.02, at.z + 2.36], 0.37, c('steelDark'), 10)];
  const turret = new THREE.Group();
  turret.name = 'campus-observatory-dome';
  turret.position.set(at.x, at.y, at.z);
  const shellMesh = pivotMesh([...shell, ...tube], at, { name: 'campus-observatory-dome-shell' });
  shellMesh.position.set(0, 0, 0);
  // The red night light, seen through the slit.
  const lamp = new THREE.SphereGeometry(R - 0.1, 6, 3, Math.PI / 2 - SLIT / 2, SLIT, 1.12, 0.36);
  lamp.translate(at.x, at.y, at.z);
  const lampMesh = pivotMesh([round(lamp, c('redLamp'))], at, { lit: true, name: 'campus-observatory-lamp' });
  lampMesh.position.set(0, 0, 0);
  turret.add(shellMesh, lampMesh);
  turret.rotation.y = Math.PI / 4;
  // It drifts round on its own; `aim(x, z)` slews the slit to look at a point instead (null lets go).
  let target = null;
  addMover(built, turret, (dt) => {
    if (!target) { turret.rotation.y += dt * 0.16; return; }
    const want = Math.atan2(target.x - at.x, target.z - at.z);
    const diff = Math.atan2(Math.sin(want - turret.rotation.y), Math.cos(want - turret.rotation.y));
    turret.rotation.y += THREE.MathUtils.clamp(diff, -dt * 0.9, dt * 0.9);
  }, { lit: false });
  built.glows.push(lampMesh);
  built.aim = (x, z) => { target = x === null || x === undefined ? null : { x, z }; };
  built.anchors = { dome: { x: at.x, z: at.z, y: at.y, r: R }, door: { x: ox, z: z1 - 0.4 } };
  return built;
}

// =================================================================================================
// Midtown Station
// =================================================================================================

function bus(parts, glow, x, z, yaw) {
  const made = [span(-1.9, 1.9, 0.3, 1.0, -0.56, 0.56, c('busRed')), span(-1.9, 1.9, 1.0, 1.72, -0.56, 0.56, c('busCream')),
    span(-1.8, 1.8, 1.72, 1.8, -0.5, 0.5, c('steelLight')),
    span(-1.7, 1.75, 1.08, 1.56, -0.575, 0.575, c('glass')), span(1.86, 1.915, 0.95, 1.6, -0.48, 0.48, c('glass'))];
  for (const wx of [-1.25, 1.25]) {
    for (const wz of [-0.52, 0.52]) {
      const tyre = new THREE.CylinderGeometry(0.3, 0.3, 0.16, 10);
      tyre.rotateX(Math.PI / 2);
      tyre.translate(wx, 0.3, wz);
      made.push(round(tyre, c('rubber')));
    }
  }
  const lit = [span(1.92, 1.94, 1.62, 1.76, -0.4, 0.4, c('scoreAmber'))];
  for (const [list, geos] of [[parts, made], [glow, lit]]) {
    for (const g of geos) { g.rotateY(yaw); g.translate(x, Y, z); list.push(g); }
  }
}

function createStation(block, rng) {
  const { x0, x1, z0, z1, cx, cz } = block.bounds;
  const parts = [];
  const glow = [];
  const brick = tint('stationBrick', rng);
  const stone = c('stone');
  parts.push(span(x0 + 0.3, x1 - 0.3, Y - 0.04, Y, z0 + 0.3, z1 - 0.3, c('lot')));

  // --- The headhouse along the −Z edge: two wings and a taller middle with the clock --------------
  const hx0 = x0 + 0.9; const hx1 = x1 - 0.9; const hz0 = z0 + 0.8; const hz1 = z0 + 3.9; const HH = 4.5;
  parts.push(span(hx0, hx1, Y, Y + HH, hz0, hz1, brick));
  parts.push(span(hx0 - 0.1, hx1 + 0.1, Y + HH - 0.3, Y + HH, hz0 - 0.1, hz1 + 0.1, stone));
  parts.push(pyramid(hx0 - 0.1, hx1 + 0.1, hz0 - 0.1, hz1 + 0.1, Y + HH, 1.0, c('stationRoof'), 0.8));
  const PW = 2.3; const PH = 6.2; const pz1 = hz1 + 0.35;
  parts.push(span(cx - PW, cx + PW, Y, Y + PH, hz0 + 0.3, pz1, tint('stationBrick', rng, { l: 0.02 })));
  parts.push(span(cx - PW - 0.1, cx + PW + 0.1, Y + PH - 0.3, Y + PH, hz0 + 0.2, pz1 + 0.1, stone));
  parts.push(...gable(cx - PW - 0.1, cx + PW + 0.1, hz0 + 0.2, pz1 + 0.1, Y + PH, 1.3, 'z', c('stationRoof'), stone));
  clockFace(parts, glow, 'z', pz1, cx, Y + 4.7, 1.0);
  for (const s of [-1, 1]) {
    const a = cx + s * (PW + 0.3); const b = s > 0 ? hx1 - 0.3 : hx0 + 0.3;
    const lo = Math.min(a, b); const hi = Math.max(a, b);
    for (let i = 0; i < 3; i++) {
      const u = lo + 0.5 + i * ((hi - lo - 1.0) / 2);
      const lit = rng.chance(0.5);
      arch(lit ? glow : parts, 'z', hz1, u, Y + 2.0, 0.7, 1.35, lit ? c('lit') : c('glass'), null, 0.03);
      arch(parts, 'z', hz1, u, Y + 1.9, 0.95, 1.42, stone, null, 0.012);
    }
  }
  arch(parts, 'x', hx1, (hz0 + hz1) / 2, Y + 1.2, 1.2, 2.0, c('glass'), stone);

  // --- The shed: an iron vault over the lanes, open to +Z, glazed along its ridge -----------------
  const sx0 = x0 + 0.5; const sx1 = x1 - 0.5; const sz0 = hz1 + 0.4; const sz1 = z1 - 0.6;
  const zc = (sz0 + sz1) / 2; const half = (sz1 - sz0) / 2; const EAVE = 3.3; const RISE = 1.7;
  const iron = c('stationRoof');
  parts.push(vault(sx0, sx1, zc, half, Y + EAVE, RISE, iron, { seg: 12 }));
  parts.push(vault(sx0 + 0.02, sx1 - 0.02, zc, half - 0.06, Y + EAVE, RISE - 0.06, c('steelDark'), { seg: 12, inside: true }));
  parts.push(span(sx0 + 1.2, sx1 - 1.2, Y + EAVE + RISE - 0.12, Y + EAVE + RISE + 0.4, zc - 0.6, zc + 0.6, c('stationGlass')));
  parts.push(span(sx0 + 1.05, sx1 - 1.05, Y + EAVE + RISE + 0.4, Y + EAVE + RISE + 0.5, zc - 0.75, zc + 0.75, iron));
  glow.push(quadZ(sx0 + 1.5, sx1 - 1.5, Y + EAVE + RISE + 0.05, Y + EAVE + RISE + 0.32, zc + 0.62, c('litWarm')));
  // Ribs showing on the roof, a gutter beam along the open eave, and the columns under it.
  for (let i = 0; i <= 6; i++) {
    const x = lerp(sx0, sx1, i / 6);
    parts.push(vault(x - 0.09, x + 0.09, zc, half + 0.05, Y + EAVE, RISE + 0.05, c('steelDark'), { seg: 12 }));
    parts.push(box(0.24, EAVE, 0.24, lerp(sx0 + 0.15, sx1 - 0.15, i / 6), Y, sz1 - 0.14, iron));
    if (i < 6) {
      // A curved bracket each side of a column head.
      const xa = lerp(sx0 + 0.15, sx1 - 0.15, i / 6); const xb = lerp(sx0 + 0.15, sx1 - 0.15, (i + 1) / 6);
      parts.push(strut([xa, Y + EAVE - 0.9, sz1 - 0.14], [xa + 0.7, Y + EAVE - 0.1, sz1 - 0.14], 0.06, iron), strut([xb, Y + EAVE - 0.9, sz1 - 0.14], [xb - 0.7, Y + EAVE - 0.1, sz1 - 0.14], 0.06, iron));
    }
  }
  parts.push(span(sx0, sx1, Y + EAVE - 0.12, Y + EAVE + 0.14, sz1 - 0.24, sz1 + 0.02, iron));
  // The name, standing on the eave where the street reads it.
  parts.push(span(cx - 3.1, cx + 3.1, Y + EAVE + 0.14, Y + EAVE + 1.2, sz1 - 0.2, sz1 - 0.06, c('signBoard')));
  glow.push(...text('MIDTOWN', 0.16, c('scoreAmber'), { x: cx, y: Y + EAVE + 0.67, z: sz1 - 0.04, face: 'z' }));
  // The +X gable: a glazed fan over the open end.
  const fanOf = (scale, k, out) => {
    const g = new THREE.CircleGeometry(1, 14, 0, Math.PI);
    g.scale(half * scale, RISE * scale, 1);
    g.rotateY(Math.PI / 2);
    g.translate(sx1 + out, Y + EAVE, zc);
    return bakeColor(g, k);
  };
  parts.push(fanOf(0.97, c('stationGlass'), 0.02));
  glow.push(fanOf(0.5, c('litWarm'), 0.05));
  for (let i = 1; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    parts.push(strut([sx1 + 0.06, Y + EAVE, zc], [sx1 + 0.06, Y + EAVE + RISE * 0.97 * Math.sin(a), zc + half * 0.97 * Math.cos(a)], 0.05, c('steelDark')));
  }
  parts.push(span(sx1 - 0.1, sx1 + 0.1, Y + EAVE - 0.14, Y + EAVE + 0.1, sz0, sz1, iron));
  parts.push(box(0.24, EAVE, 0.24, sx1 - 0.1, Y, zc - 1.9, iron), box(0.24, EAVE, 0.24, sx1 - 0.1, Y, sz0 + 0.2, iron));

  // --- Under it: a platform against the headhouse, an island, and the lane by the open side -------
  parts.push(span(sx0 + 0.3, sx1 - 0.3, Y, Y + 0.16, sz0, sz0 + 1.5, c('platform')));
  parts.push(quadY(sx0 + 0.3, sx1 - 0.3, sz0 + 1.32, sz0 + 1.44, Y + 0.17, c('yellowLine')));
  const laneZ = sz1 - 1.55;                  // the taxi's lane: the one the camera can see under the eave
  parts.push(span(sx0 + 1.0, sx1 - 1.0, Y, Y + 0.16, laneZ - 2.6, laneZ - 1.5, c('platform')));
  for (let i = 0; i < 7; i++) parts.push(quadY(sx0 + 0.9 + i * 1.75, sx0 + 1.8 + i * 1.75, laneZ - 0.06, laneZ + 0.06, PAINT_Y, c('yellowLine')));
  bus(parts, glow, cx - 2.4, laneZ - 3.5, 0);
  bus(parts, glow, cx + 2.6, sz0 + 2.6, 0);
  parts.push(...text('TAXI', 0.16, c('yellowLine'), { x: cx + 3.4, y: 0, z: 0, face: 'z' }).map((g) => { g.rotateX(-Math.PI / 2); g.translate(0, PAINT_Y + 0.01, laneZ + 0.9); return g; }));
  parts.push(...bike(sx0 + 1.3, Y, sz1 + 0.25, 0, c('bike')));

  const built = assemble('campus-station', block, parts, glow);
  // The clock's hands: the minute hand goes round in a minute, so it can be seen to move.
  const hub = { x: cx, y: Y + 4.7, z: pz1 + 0.085 };
  const hand = (len, w) => pivotMesh([span(hub.x - w / 2, hub.x + w / 2, hub.y - 0.12, hub.y + len, hub.z, hub.z + 0.02, c('dark'))], hub, { name: 'campus-station-hand' });
  const minute = hand(0.84, 0.09);
  const hour = hand(0.55, 0.13);
  hour.position.z += 0.025;
  let t = rng.range(0, 3600);
  const turnHands = (dt) => {
    t += dt;
    minute.rotation.z = -(t / 60) * Math.PI * 2;
    hour.rotation.z = -(t / 720) * Math.PI * 2;
  };
  addMover(built, minute, turnHands);
  addMover(built, hour);
  turnHands(0);
  built.anchors = {
    // Along the open side of the shed, under the eave: in one end and out the other.
    lane: { from: { x: sx1, z: laneZ }, to: { x: sx0, z: laneZ }, w: 2.6, h: EAVE - 0.2, axis: 'x' },
    rank: { x: cx + 3.4, z: laneZ },
  };
  return built;
}

export const MARKS = [
  { id: 'campus-stadium', label: 'Midtown: Comets stadium', create: createStadium, glow: glowOf },
  { id: 'campus-quad', label: 'Midtown: university quad and bell tower', create: createQuad, glow: glowOf },
  { id: 'campus-museum', label: 'Midtown: natural history museum', create: createMuseum, glow: glowOf },
  { id: 'campus-radio', label: 'Midtown: KTXI radio mast', create: createRadioTower, glow: glowOf },
  { id: 'campus-observatory', label: 'Midtown: observatory', create: createObservatory, glow: glowOf },
  { id: 'campus-station', label: 'Midtown: station and bus shed', create: createStation, glow: glowOf },
];
