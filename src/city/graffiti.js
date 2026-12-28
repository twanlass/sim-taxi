import * as THREE from 'three';
import { SANDBAR } from './grid.js';
import { shoreAt } from './sandbar.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { GRID_I, lineX } from './grid.js';
import { KERB_H } from './ground.js';
import { ARCH_RISE, RAIL_H, WATER_Y } from './river.js';
import { LIP_H, RAMP_SIDE, SKATE_TOP_Y, TRANS_R } from './skatepark.js';
import { VIEW_DIR } from '../game/camera.js';

// A little graffiti: a handful of flat vector pieces sprayed on walls the camera can see, and
// nowhere else. Tyler asked for it on 2026-11-30 — "really simple vector graffiti on a few of the
// walls. Not a lot, just in a few places" — so the whole design is about restraint and placement.
//
// **Where.** Three kinds of wall, each the kind a real writer goes for:
//   - a building's **blind party wall** where it stands up over a lower neighbour or onto open
//     ground (#870 made the off-street sides of every bottom tier blind) — the rooftop spot;
//   - the river's **south channel wall**, the one face of the channel the camera looks into, kept
//     east of any bridge so the deck does not hide it — the under-the-bridge spot;
//   - the back of the skatepark's **+u quarter pipe**, which always faces the camera (the park is a
//     rotation, city/skatepark.js, so +u is +X or +Z).
// Only faces turned towards the camera count (+X and +Z: the view looks down the +X+Z diagonal and
// never turns), and every piece is sightline-tested at five points through the city's height field
// (game/sightline.js) once the city is standing, so none is painted behind a tower or a tree.
//
// **How many.** At most `MAX_PIECES`, at least `SPACING` apart, so a city has a few to find rather
// than a coat of it. Which candidates win is decided by hash of where they are, never by a draw:
// the city seed builds the same walls, so the same walls get the same pieces, and adding this moved
// no other stream.
//
// **How it draws.** One mesh, one draw call: every piece is a quad standing `PROUD` off its wall
// (proud, not flush — two surfaces on one plane is a z-fight, CLAUDE.md), all sampling one canvas
// atlas of vector art cut out at half alpha so nothing needs sorting. It receives the sun's shadow
// and the wall's AO like the paint on a wall would, and casts neither: it is not in the shadow map
// or the AO prepass, so the wall behind it does all the occluding.

/** `?graffiti=classic` — bare walls, as before. */
export const GRAFFITI_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('graffiti') === 'classic';

/** The most pieces one city gets. Tyler: "not a lot". */
export const MAX_PIECES = 7;
/** ...and the fewest it is topped up to, if the walls allow. */
const MIN_PIECES = 3;
/** No two pieces nearer than this (world units, centre to centre): a block and a half. */
const SPACING = 14;
/** Off the wall, along its outward normal. */
export const PROUD = 0.02;
/** Test points stand this far out from the wall before marching: see `pieceSeen`. */
const SIGHT_OUT = 0.6;
/** Height per unit travelled along x (and along z) towards the camera. */
const RISE = VIEW_DIR.y / VIEW_DIR.x;

// --- The art -----------------------------------------------------------------------------------
//
// Drawn as vector shapes on a canvas — the billboards' approach (city/billboardart.js) — into an
// atlas of 2:1 cells. A world unit is ~7.7px at play zoom, so a throw-up three units wide is ~23
// screen pixels: it reads as a fat blob of colour in a dark outline, which is exactly what one
// reads as from across a street. The letters are for a player who pinches in.

const CELL_W = 256;
const CELL_H = 128;
const COLS = 4;
const ROWS = 3;          // the third row is one long cell: the roll (`ROLL_SPAN`)
const ATLAS_W = CELL_W * COLS;
const ATLAS_H = CELL_H * ROWS;
const FONT = '"Space Grotesk", system-ui, sans-serif';

const P = PALETTE;
/**
 * The pieces. `throw`: bubble letters, a fat outline, a drop shadow, and the lower half of the fill
 * in a deeper shade (a split fill, which is the one bit of shading a throw-up has). `tag`: a quick
 * condensed handstyle in one colour with a swoosh under it. Sizes are world units on the wall.
 */
export const PIECES = [
  // Three of the writers are the family that designed the game (Tyler, 2026-11-30: make a few that
  // say tdub, nia and Isla), each as a throw-up and a tag. SKRT and ZAP are the city's own.
  { kind: 'throw', word: 'TDUB', fill: P.graffitiPink, deep: P.graffitiPinkDeep, line: P.graffitiInk, shadow: P.graffitiPurpleDeep, w: 3.6, h: 1.8 },
  { kind: 'throw', word: 'ISLA', fill: P.graffitiTeal, deep: P.graffitiTealDeep, line: P.graffitiInk, shadow: P.graffitiInk, w: 3.6, h: 1.8 },
  { kind: 'throw', word: 'NIA', fill: P.graffitiOrange, deep: P.graffitiOrangeDeep, line: P.graffitiCream, shadow: P.graffitiInk, w: 3.4, h: 1.7 },
  { kind: 'throw', word: 'SKRT', fill: P.graffitiPurple, deep: P.graffitiPurpleDeep, line: P.graffitiYellow, shadow: P.graffitiInk, w: 3.6, h: 1.8 },
  { kind: 'tag', word: 'tdub', ink: P.graffitiInk, mark: 'crown', w: 2.4, h: 1.2 },
  { kind: 'tag', word: 'nia', ink: P.graffitiBlue, mark: 'star', w: 2.4, h: 1.2 },
  { kind: 'tag', word: 'Isla', ink: P.graffitiPinkDeep, mark: 'arrow', w: 2.4, h: 1.2 },
  { kind: 'tag', word: 'ZAP', ink: P.graffitiInk, mark: 'arrow', w: 2.2, h: 1.1 },
  // The roll: all three names as one long production, 6:1, for the graveyard wall — knee-high, so
  // the only way a piece there gets bigger is longer. Its cell spans three columns of the third row.
  { kind: 'roll', words: [0, 2, 1], w: 5.4, h: 0.9 },
];

/** How many atlas columns the roll's cell spans. */
const ROLL_SPAN = 3;
/** A piece's cell: column, row, and how many columns it spans. */
const cellOf = (k) => (PIECES[k].kind === 'roll'
  ? { c: 0, r: 2, span: ROLL_SPAN }
  : { c: k % COLS, r: Math.floor(k / COLS), span: 1 });

/** A fixed wobble per letter, so the same piece is drawn the same way every load. */
const wobble = (k, i) => hash01(k * 7.3 + i * 1.91, i * 3.7 + k) * 2 - 1;

/** The word laid out letter by letter, rotated and bounced: returns each glyph's place. */
function layout(g, word, k, track, tilt, bounce) {
  const glyphs = [];
  let x = 0;
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    const w = g.measureText(ch).width;
    glyphs.push({ ch, x: x + w / 2, y: wobble(k, i) * bounce, r: wobble(k + 11, i) * tilt });
    x += w * track;
  }
  const span = x - g.measureText(word[word.length - 1]).width * (track - 1);
  for (const gl of glyphs) gl.x -= span / 2;
  return { glyphs, span };
}

function eachGlyph(g, glyphs, draw) {
  for (const gl of glyphs) {
    g.save();
    g.translate(gl.x, gl.y);
    g.rotate(gl.r);
    draw(gl.ch);
    g.restore();
  }
}

function drawThrow(g, piece, k) {
  const size = 84;
  g.font = `700 ${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const { glyphs, span } = layout(g, piece.word, k, 0.9, 0.14, 6);
  // Fit the outline, not just the letters, into the cell.
  const OUT = 26;
  const fit = Math.min(1, (CELL_W - 16) / (span + OUT + 10), (CELL_H - 12) / (size * 0.78 + OUT + 10));
  g.translate(CELL_W / 2 - 3, CELL_H / 2 - 3);
  g.scale(fit, fit);

  // The drop shadow: the whole outlined silhouette again, down and to the right.
  g.save();
  g.translate(8, 8);
  g.fillStyle = piece.shadow;
  g.strokeStyle = piece.shadow;
  g.lineWidth = OUT;
  eachGlyph(g, glyphs, (ch) => { g.strokeText(ch, 0, 0); g.fillText(ch, 0, 0); });
  g.restore();
  // The outline, under every letter at once so overlapping letters fuse into one bubbly mass.
  g.strokeStyle = piece.line;
  g.fillStyle = piece.line;
  g.lineWidth = OUT;
  eachGlyph(g, glyphs, (ch) => { g.strokeText(ch, 0, 0); g.fillText(ch, 0, 0); });
  // The fill, fattened by a stroke of its own colour so the letters swell into bubbles.
  const fillPass = (col) => {
    g.strokeStyle = col;
    g.fillStyle = col;
    g.lineWidth = 5;
    eachGlyph(g, glyphs, (ch) => { g.strokeText(ch, 0, 0); g.fillText(ch, 0, 0); });
  };
  fillPass(piece.fill);
  // The split fill: the same letters in the deep shade, clipped to below a slanted line.
  g.save();
  g.beginPath();
  g.moveTo(-400, size * 0.06);
  g.lineTo(400, -size * 0.04);
  g.lineTo(400, 400);
  g.lineTo(-400, 400);
  g.closePath();
  g.clip();
  fillPass(piece.deep);
  g.restore();
}

function drawTag(g, piece, k) {
  const size = 70;
  g.font = `700 ${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.translate(CELL_W / 2, CELL_H / 2 - 4);
  // A handstyle leans and is drawn tall and narrow.
  g.transform(0.72, 0, -0.32, 1.12, 0, 0);
  const { glyphs, span } = layout(g, piece.word, k + 40, 0.92, 0.12, 5);
  const fit = Math.min(1, (CELL_W - 40) / 0.72 / (span + 20));
  g.scale(fit, fit);
  g.fillStyle = piece.ink;
  g.strokeStyle = piece.ink;
  g.lineWidth = 5;
  eachGlyph(g, glyphs, (ch) => { g.strokeText(ch, 0, 0); g.fillText(ch, 0, 0); });
}

/** The swoosh under a tag, and its mark: a crown over it, a star after it, or an arrowhead. */
function drawTagMarks(g, piece) {
  g.strokeStyle = piece.ink;
  g.fillStyle = piece.ink;
  g.lineWidth = 8;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const y = CELL_H - 26;
  g.beginPath();
  g.moveTo(30, y + 6);
  g.quadraticCurveTo(CELL_W * 0.5, y - 14, CELL_W - 44, y - 2);
  g.stroke();
  if (piece.mark === 'arrow') {
    g.beginPath();
    g.moveTo(CELL_W - 62, y - 18);
    g.lineTo(CELL_W - 36, y - 1);
    g.lineTo(CELL_W - 64, y + 10);
    g.stroke();
  } else if (piece.mark === 'crown') {
    g.beginPath();
    const cx = CELL_W * 0.42;
    g.moveTo(cx - 26, 22);
    g.lineTo(cx - 24, 6);
    g.lineTo(cx - 10, 16);
    g.lineTo(cx, 2);
    g.lineTo(cx + 10, 16);
    g.lineTo(cx + 24, 6);
    g.lineTo(cx + 26, 22);
    g.closePath();
    g.fill();
  } else if (piece.mark === 'star') {
    const cx = CELL_W - 30;
    const cy = 34;
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 8 : 19;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  }
}

/** Paint every piece into its cell. */
function paintAtlas(g) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, ATLAS_W, ATLAS_H);
  PIECES.forEach((piece, k) => {
    const cell = cellOf(k);
    const cx = cell.c * CELL_W;
    const cy = cell.r * CELL_H;
    g.save();
    g.beginPath();
    g.rect(cx, cy, CELL_W * cell.span, CELL_H);
    g.clip();
    g.translate(cx, cy);
    g.save();
    if (piece.kind === 'throw') drawThrow(g, piece, k);
    else if (piece.kind === 'roll') {
      // Three throw-ups shoulder to shoulder, each in its own third and its own colours, nudged
      // in so their outlines lock together the way a production's letters do.
      g.restore();
      piece.words.forEach((w, i) => {
        g.save();
        g.translate(i * CELL_W + (1 - i) * 18, 0);
        drawThrow(g, PIECES[w], w);
        g.restore();
      });
      g.save();
    } else drawTag(g, piece, k);
    g.restore();
    if (piece.kind === 'tag') drawTagMarks(g, piece);
    g.restore();
  });
}

/** The atlas, or null with no canvas (the headless tools): the pieces are then not drawn at all. */
export function graffitiAtlas() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const paint = () => {
    paintAtlas(g);
    texture.needsUpdate = true;
  };
  paint();
  document.fonts?.load(`700 100px ${FONT}`).then(paint, () => {});
  return texture;
}

// --- Where ------------------------------------------------------------------------------------

/**
 * Is a piece on this wall in sight? Five points — the corners and the middle — each stood
 * `SIGHT_OUT` off the wall and marched through `clear(x, y, z)`. Stood off because the height field
 * holds the wall itself: a ray that starts on the face runs along it in the other axis and finds
 * its own building. 0.6 is past the first cell (half a unit) and short of anything real.
 */
function pieceSeen(site, clear, open) {
  const { x, y, z, nx, nz, tx, tz, w, h } = site;
  for (const [a, b] of [[0, 0], [-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
    const px = x + nx * SIGHT_OUT + tx * a * w;
    const pz = z + nz * SIGHT_OUT + tz * a * w;
    if (!clear(px, y + b * h, pz) || !open(px, y + b * h, pz)) return false;
  }
  return true;
}

/**
 * Along a wall, left to right as the camera sees it, for a wall facing `(nx, nz)`. The view's
 * screen-right is +X−Z, so a +Z face reads left to right along +X and a +X face along −Z: that
 * is `(nz, −nx)`. It is also what makes `(R − L) × up` point out of the wall, so the quad is wound
 * to face the camera with no special case (`pieceQuad`).
 */
const tangentOf = (nx, nz) => [nz, -nx];

/**
 * A per-city salt for every hash below, so two cities whose river sits in the same row do not paint
 * the same two pieces in the same two places. Taken from the skyline, which the city seed fixes.
 */
let salt = 0;

/** No piece is shrunk past this to fit a wall: a smaller one is not worth painting. */
const MIN_SCALE = 0.7;

/**
 * The piece for a wall, by hash of where the wall is, sized to `room` (kept to its aspect, never
 * grown, never shrunk past `MIN_SCALE`). Null if nothing fits.
 */
function pieceFor(x, z, room) {
  const order = PIECES.map((p, k) => k).filter((k) => PIECES[k].kind !== 'roll');
  const first = Math.floor(hash01(x * 0.71 + salt, z * 1.33 - salt) * order.length) % order.length;
  for (let n = 0; n < order.length; n++) {
    const k = order[(first + n) % order.length];
    const p = PIECES[k];
    const scale = Math.min(1, room.w / p.w, room.h / p.h);
    if (scale >= MIN_SCALE) return { k, w: p.w * scale, h: p.h * scale };
  }
  return null;
}

/**
 * Every wall a piece could go on, each with the one spot on it that the camera sees best: the
 * lowest one that clears the sightline test, which on a party wall is just over the neighbour's
 * roof and on open ground is down at the pavement.
 */
function buildingCandidates(towers, clear, open) {
  const out = [];
  for (const t of towers) {
    if (!t.party) continue;
    for (const s of [0, 1]) {
      if (t.streetSides.includes(s)) continue;
      // Side 0 is the +X face (runs along z), side 1 the +Z face (runs along x).
      const len = s === 0 ? t.z1 - t.z0 : t.x1 - t.x0;
      const bottom = KERB_H + 0.5;
      const top = t.groundTop - 0.55;          // under the cornice band
      const p = pieceFor(t.cx + s * 3.1, t.cz - s * 1.7, { w: len - 1.2, h: top - bottom });
      if (!p) continue;
      const nx = s === 0 ? 1 : 0;
      const nz = s === 1 ? 1 : 0;
      const [tx, tz] = tangentOf(nx, nz);
      const fx = s === 0 ? t.x1 : null;
      const fz = s === 1 ? t.z1 : null;
      // Along the wall: the middle, then either side of it, by hash so not every piece is centred.
      const slack = (len - p.w) / 2 - 0.5;
      const offs = [0, -0.6, 0.6].map((f) => f * slack * hash01(t.cx, t.cz + s));
      let found = null;
      for (let y = bottom + p.h / 2; y + p.h / 2 <= top && !found; y += 0.5) {
        for (const off of offs) {
          const site = {
            x: fx ?? t.cx + off, z: fz ?? t.cz + off, y, nx, nz, tx, tz, w: p.w, h: p.h, piece: p.k,
            anchor: { x: t.cx, z: t.cz, rand: hash01(t.cx, t.cz) }, kind: 'wall',
          };
          if (pieceSeen(site, clear, open)) { found = site; break; }
        }
      }
      if (found) out.push(found);
    }
  }
  return out;
}

/**
 * Spots on the south channel wall: its +Z face, which is the one the camera looks into. Kept off
 * the island's ends (the fog has the mouths) and east of every bridge — a deck is not in the height
 * field, so it is tested here by hand: the sightline off the wall climbs 0.92 a unit and crosses a
 * deck's footprint below its parapet if the piece is anywhere under or just west of it.
 */
const RIVER_ROOM = 1.45;

function riverCandidates(edges, bridges, clear, open) {
  if (!edges) return [];
  const out = [];
  const y = WATER_Y + 1.12;                    // the piece's middle: clear of the water, under the walk
  // In off the island's ends, where the edge fog (game/edgefog.js) starts eating the channel.
  const x0 = lineX(0) + 8;
  const x1 = lineX(GRID_I) - 8;
  const deckClear = (px, py, z) => {
    // Walk the ray across the channel and test each deck as a box from its soffit to its parapet.
    for (let t = 0; py + t * RISE < ARCH_RISE + RAIL_H + 0.5 && z + t < edges.z1 + 3; t += 0.25) {
      const rx = px + t;
      for (const b of bridges) if (rx > b.x0 - 0.2 && rx < b.x1 + 0.2) return false;
    }
    return true;
  };
  for (let x = x0; x <= x1; x += 2) {
    // Squeezed under the walk: the wall shows 2 units over the water.
    // A piece is a flat card, so only where the wall runs straight for the length of one: with the
    // sandbar's river (city/sandbar.js) that is the stretches between swells and the middle of one.
    const z = SANDBAR ? shoreAt(x).z0 : edges.z0;
    if (SANDBAR && [-2, 2].some((d) => Math.abs(shoreAt(x + d).z0 - z) > 0.01)) continue;
    const p = pieceFor(x, z, { w: 4, h: RIVER_ROOM });
    const site = {
      x, y, z, nx: 0, nz: 1, tx: 1, tz: 0, w: p.w, h: p.h, piece: p.k,
      anchor: { x, z, rand: hash01(x, z) }, kind: 'river',
    };
    const ok = [-0.45, 0, 0.45].every((a) => deckClear(x + a * site.w, y - 0.45 * site.h, z)
      && open(x + a * site.w, y - 0.45 * site.h, z))
      // Past the channel the ray is over the city: the height field takes it from the far bank.
      && [-0.45, 0, 0.45].every((a) => {
        const lift = edges.z1 - z + 0.6;
        return clear(x + a * site.w + lift, y - 0.45 * site.h + lift * RISE, edges.z1 + 0.6);
      });
    if (ok) out.push(site);
  }
  return out;
}

/**
 * The throw-ups, for the small spots. A tag there is a dark speck at play zoom — its strokes are
 * under a pixel — where a throw-up the same size still lands as a dot of colour in an outline.
 */
const THROWS = PIECES.map((p, k) => k).filter((k) => PIECES[k].kind === 'throw');
/** A throw-up for a small spot, by hash, sized to `h` on the wall. */
const smallFor = (x, z, h) => {
  const k = THROWS[Math.floor(hash01(x * 1.17 + salt, z * 0.83 - salt) * THROWS.length) % THROWS.length];
  return { k, h, w: h * (PIECES[k].w / PIECES[k].h) };
};

/**
 * A piece on the graveyard's wall: a knee-high stone wall facing the street on the +Z and +X sides
 * (`wallFaces`, city/graveyard.js), and the city's only wall at that height. On the wall and not on
 * a headstone — a tag on a grave reads as desecration, not as a city that is lived in.
 */
function graveCandidates(faces, clear, open) {
  const out = [];
  const ROLL = PIECES.findIndex((p) => p.kind === 'roll');
  for (const f of faces) {
    // The roll, as tall as the wall and its coping together, stood just proud of the coping's
    // overhang so it can run over both — a stretch between two piers has room for nothing else
    // bigger. A face too short for it takes one small throw-up.
    const tall = f.h + f.cope - 0.04;
    const roll = { k: ROLL, h: tall, w: tall * (PIECES[ROLL].w / PIECES[ROLL].h) };
    const p = roll.w <= f.len ? roll : smallFor(f.x, f.z, f.h - 0.1);
    if (p.w > f.len) continue;
    const [tx, tz] = tangentOf(f.nx, f.nz);
    const site = {
      x: f.x, y: f.y0 + (p === roll ? tall / 2 + 0.02 : f.h / 2), z: f.z, nx: f.nx, nz: f.nz, tx, tz,
      w: p.w, h: p.h, piece: p.k, proud: p === roll ? f.overhang + PROUD : PROUD,
      anchor: { x: f.x, z: f.z, rand: hash01(f.x, f.z) }, kind: 'grave',
    };
    if (pieceSeen(site, clear, open)) out.push(site);
  }
  return out;
}

/**
 * A piece up one of the L's columns, turned to read bottom to top (`vertical`). `columns` are
 * `{ x, z, hx, hz, w, base, top }`: the shaft's middle, the line's heading there (only a column on
 * a straight piece, square to the axes, is used), its width, and the shaft's foot and head.
 */
function columnCandidates(columns, clear, open) {
  const out = [];
  for (const c of columns) {
    if (Math.abs(c.hx) < 0.999 && Math.abs(c.hz) < 0.999) continue;
    const across = c.w - 0.06;
    const tall = across * 2;
    if (c.top - c.base < tall + 1.4) continue;
    // The shaft is square, so either camera-facing side will do: +Z, or +X if that one is hidden.
    for (const [nx, nz] of [[0, 1], [1, 0]]) {
      const p = smallFor(c.x + nx, c.z + nz, across);
      const [tx, tz] = tangentOf(nx, nz);
      const site = {
        x: c.x + nx * c.w / 2, y: c.base + 1.0 + tall / 2, z: c.z + nz * c.w / 2, nx, nz, tx, tz,
        w: across, h: tall, piece: p.k, vertical: true,
        anchor: { x: c.x, z: c.z, rand: hash01(c.x, c.z) }, kind: 'column',
      };
      if (pieceSeen(site, clear, open)) { out.push(site); break; }
    }
  }
  return out;
}

/** The back of the +u quarter pipe, which faces +X or +Z whichever way the park lies. */
function skateCandidate(park, clear, open) {
  if (!park) return null;
  const { U } = park;
  const back = park.toWorld(park.len / 2, 0);
  const across = park.wid - 0.6;
  // A throw-up, always: a tag on the park's biggest wall read as a scribble across a ramp.
  const h = Math.min(LIP_H - 0.14, (across - 0.8) / 2);
  const p = smallFor(back.x, back.z, h);
  const site = {
    x: back.x, y: SKATE_TOP_Y + LIP_H / 2 - 0.02, z: back.z, nx: U.x, nz: U.z,
    tx: tangentOf(U.x, U.z)[0], tz: tangentOf(U.x, U.z)[1], w: p.w, h: p.h, piece: p.k,
    // It rises with the skatepark, which the props stamp at the park's own middle.
    anchor: { x: park.x, z: park.z, rand: hash01(park.x, park.z) }, kind: 'skate',
  };
  return pieceSeen(site, clear, open) ? site : null;
}

/**
 * The quarter pipes' camera-facing sides: one small throw-up on each, low down at the outer end,
 * where the profile is tall enough to hold it. The extruded side is the transition's own curve over
 * a deck, so a rectangle `h` tall fits from the outer end in to wherever the curve falls below `h`
 * plus its foot. +V faces +Z on an X-axis park and −V faces +X on a Z-axis one (the park's frame is
 * a rotation, city/skatepark.js), so it is one side or the other, never both.
 */
function skateSideCandidates(park, clear, open) {
  if (!park) return [];
  const out = [];
  const FOOT = 0.06;
  const h = 0.7;
  // Where the transition reaches FOOT + h + a margin, measured from the floor's end of the arc.
  const a = Math.acos(1 - (FOOT + h + 0.05) / TRANS_R);
  const side = park.axis === 'x' ? 1 : -1;
  const v = side * (park.wid / 2 - RAMP_SIDE);
  const nx = park.V.x * side;
  const nz = park.V.z * side;
  const [tx, tz] = tangentOf(nx, nz);
  for (const s of [-1, 1]) {
    const inner = park.transU + TRANS_R * Math.sin(a);
    const room = park.len / 2 - inner - 0.08;
    const w = Math.min(h * 2, room);
    if (w < h * 1.6) continue;
    const at = park.toWorld(s * (park.len / 2 - 0.04 - w / 2), v);
    const p = smallFor(at.x, at.z, w / 2);
    const site = {
      x: at.x, y: SKATE_TOP_Y + FOOT + p.h / 2, z: at.z, nx, nz, tx, tz, w: p.w, h: p.h, piece: p.k,
      anchor: { x: park.x, z: park.z, rand: hash01(park.x, park.z) }, kind: 'skateside',
    };
    if (pieceSeen(site, clear, open)) out.push(site);
  }
  return out;
}

/**
 * Choose the city's pieces. `clear(x, y, z)` answers whether a point is in the camera's sight
 * (`sightlineClear`, game/sightline.js); `open(x, y, z)` the same for what that field leaves out
 * (the L, `viaductOpen`). Deterministic in the city: no draws.
 */
export function planGraffiti({
  towers = [], edges = null, bridges = [], skatepark = null, graveyard = [], columns = [],
  clear = () => true, open = () => true,
} = {}) {
  salt = towers.reduce((n, t) => n + t.cx * 0.13 + t.cz * 0.29 + t.top * 0.07, 0) % 97;
  const chosen = [];
  const spaced = (c) => chosen.every((o) => Math.hypot(o.x - c.x, o.z - c.z) >= SPACING);
  const byHash = (list) => list
    .map((c) => ({ c, r: hash01(c.x * 0.37 + c.y + salt, c.z * 0.53 - salt) }))
    .sort((a, b) => a.r - b.r)
    .map((e) => e.c);
  // The skatepark first: a skatepark with no paint on it is the one wall here that looks wrong bare.
  // Three there at most — the back and both ramp sides — and spacing does not apply between them:
  // a skatepark is the one place a writer paints everything.
  const skate = skateCandidate(skatepark, clear, open);
  if (skate) chosen.push(skate);
  chosen.push(...skateSideCandidates(skatepark, clear, open));
  // Then up to two on the river wall, then the buildings for the rest.
  const rivers = riverCandidates(edges, bridges, clear, open);
  for (const c of byHash(rivers)) {
    if (chosen.filter((o) => o.kind === 'river').length >= 2) break;
    if (spaced(c)) chosen.push(c);
  }
  // One piece on the graveyard wall and one up an L column, where the city has them.
  for (const c of [byHash(graveCandidates(graveyard, clear, open))[0], byHash(columnCandidates(columns, clear, open))[0]]) {
    if (c && chosen.length < MAX_PIECES && spaced(c)) chosen.push(c);
  }
  const walls = buildingCandidates(towers, clear, open);
  for (const c of byHash(walls)) {
    if (chosen.length >= MAX_PIECES) break;
    if (spaced(c)) chosen.push(c);
  }
  // Since #870 most of the city is one storey at one height, so a party wall standing up over its
  // neighbour is rare (one city in three has one). A city short of pieces takes a third on the river.
  if (chosen.length < MIN_PIECES) {
    const extra = byHash(rivers).find((c) => !chosen.includes(c) && spaced(c));
    if (extra) chosen.push(extra);
  }
  // No piece twice in one city: step a repeat along to the next unused one. Every cell is 2:1, so
  // the site keeps its size whichever piece it ends up wearing.
  const used = new Set();
  // The throw-up spots (everything but the river and the party walls) choose first.
  const isSmall = (c) => c.kind !== 'river' && c.kind !== 'wall';
  for (const c of [...chosen].sort((a, b) => isSmall(b) - isSmall(a))) {
    // Within the kind first, so a throw-up spot (the skatepark, a column) keeps one while any are
    // left; past that a tag, rather than the same piece twice.
    const free = (kind) => PIECES.map((p, k) => k).filter((k) => !used.has(k) && (!kind || PIECES[k].kind === kind));
    const pool = used.has(c.piece)
      ? [...free(PIECES[c.piece].kind), ...free().filter((k) => PIECES[k].kind !== 'roll')]
      : [c.piece];
    const k = pool.length ? pool[0] : c.piece;
    c.piece = k;
    used.add(k);
  }
  return chosen;
}

/**
 * The sightline test for the L's viaduct, which is not in the city's height field (it is not a
 * marker occluder: the deck fades over a rider instead, game/ltrain.js) and which crosses the
 * river on a through truss — the first river piece painted went straight in behind one. `plan` is
 * `planLTrain()`; the ray is blocked where it passes over the line between the deck's underside
 * and the truss's top chord.
 */
export function viaductOpen(plan, { under, top, half }) {
  if (!plan) return () => true;
  return (x, y, z) => {
    for (let t = 0.25; y + t * RISE < top; t += 0.25) {
      const ry = y + t * RISE;
      if (ry < under) continue;
      if (plan.nearest(x + t, z + t).d < half) return false;
    }
    return true;
  };
}

// --- Building it -------------------------------------------------------------------------------

/** One quad, wound to face out along the wall's normal, UV'd onto its atlas cell. */
function pieceQuad(site) {
  const { x, y, z, nx, nz, tx, tz, w, h, piece } = site;
  const ox = x + nx * (site.proud ?? PROUD);
  const oz = z + nz * (site.proud ?? PROUD);
  const cell = cellOf(piece);
  const u0 = cell.c / COLS;
  const v1 = 1 - cell.r / ROWS;
  const u1 = u0 + cell.span / COLS;
  const v0 = v1 - 1 / ROWS;
  // Corners: left/right along the tangent, bottom/top in y.
  const L = [ox - tx * w / 2, oz - tz * w / 2];
  const R = [ox + tx * w / 2, oz + tz * w / 2];
  const yb = y - h / 2;
  const yt = y + h / 2;
  const pos = [
    L[0], yb, L[1], R[0], yb, R[1], R[0], yt, R[1],
    L[0], yb, L[1], R[0], yt, R[1], L[0], yt, L[1],
  ];
  // A vertical site (an L column) turns the art a quarter anticlockwise, so it reads bottom to top
  // with its top towards L, the way a tag goes up a pole.
  const uv = site.vertical
    ? [u0, v1, u0, v0, u1, v0, u0, v1, u1, v0, u1, v1]
    : [u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // Wound L-bottom, R-bottom, R-top: the face normal is (R − L) × up, which `tangentOf` makes the
  // wall's own outward normal. Asserted from the winding in tools/probe.mjs.
  geo.computeVertexNormals();
  return geo;
}

/**
 * The city's graffiti as one mesh, or null if it has none. `anchor` on a site is what it rises with
 * in the entrance wave (`stampEntry`): its building, the skatepark, or its own foot on the river. Untextured with no canvas — nothing renders in the headless tools,
 * but the geometry is still there for the probe and the z-fight scan to check.
 */
export function createGraffiti(sites) {
  if (!sites.length) return null;
  const parts = sites.map((site) => {
    const quad = pieceQuad(site);
    const uv = quad.attributes.uv;
    // `bakeColor` strips everything but position and normal, so the UVs go back on after it.
    const geo = bakeColor(quad, new THREE.Color(0xffffff));
    geo.setAttribute('uv', uv);
    const a = site.anchor;
    return stampEntry(geo, a.x, a.z, a.rand);
  });
  const material = propMaterial();
  const atlas = graffitiAtlas();
  if (atlas) {
    material.map = atlas;
    material.alphaTest = 0.5;
  }
  // Each piece's vertex range in the merged mesh, so one can be taken down on its own — the
  // graveyard wall's comes down with the wall (`hideGraffiti`).
  let at = 0;
  const ranges = parts.map((p) => { const r = [at, p.attributes.position.count]; at += r[1]; return r; });
  const mesh = new THREE.Mesh(mergeGeometries(parts, false), material);
  parts.forEach((p) => p.dispose());
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = 'graffiti';
  // Decals 0.02 proud of their walls by design; see PROUD.
  mesh.userData.sites = sites;
  mesh.userData.ranges = ranges;
  mesh.userData.built = mesh.geometry.attributes.position.array.slice();
  return mesh;
}

/**
 * Take piece `site` (one of `mesh.userData.sites`) off its wall, or with `site` null put every piece
 * back as built. Folds its quad to a point rather than leaving it painted on thin air over a hole.
 */
export function hideGraffiti(mesh, site) {
  if (!mesh) return;
  const pos = mesh.geometry.attributes.position;
  if (!site) {
    pos.array.set(mesh.userData.built);
  } else {
    const k = mesh.userData.sites.indexOf(site);
    if (k < 0) return;
    const [start, count] = mesh.userData.ranges[k];
    for (let v = start; v < start + count; v++) pos.setXYZ(v, site.x, -1, site.z);
  }
  pos.needsUpdate = true;
}
