import * as THREE from 'three';
import {
  abs, attribute, float, floor, fract, fwidth, If, max, min, mix, normalGeometry, positionGeometry,
  pow, smoothstep, step, uniform, vec2, vec3, dot, varying, Fn,
} from 'three/tsl';

// Procedural surface materials: one set of pattern functions (brick, concrete) that any merged mesh
// can wear, picked per vertex by an attribute rather than per material. Inspired by the "uber
// shader" approach (one shader, material ID + params as data, world-space projection instead of
// UVs). A prototype on the towers' walls only.
//
// `aMat` on a vertex is (top id, side id, seed, scale):
// - the id is MAT.* and picks the pattern; an up-facing face takes the first, every other face the
//   second. Same id twice is "everywhere"; a ground material with a plain side is (id, 0) — the
//   top-only mode — and its sides keep the vertex colour as the fallback.
// - seed shifts the hash so two buildings of the same pattern don't line up brick for brick.
// - scale multiplies the pattern's own size, per object.
//
// Every pattern is a **multiplier on the vertex colour**, the same contract the wall courses in
// city/facade.js keep: no new colours, no rng draw, the city a seed builds is unchanged. A brick
// building's envelope colour is the brick; the mortar is that colour lifted.
//
// Why it is sized the way it is. At play zoom a unit is ~16 device pixels on a phone (DPR 2,
// portrait), so a real brick (0.07 units a course) is half a pixel and its mortar is nothing. The
// demo this came from looks at a block a unit across filling the screen; this camera looks at a
// block from 400 units away. So the courses are drawn at storybook scale (0.5 units, ~8px) and
// everything finer than ~1.5px fades to its own average by **footprint**, not distance: the camera
// is orthographic, so every pixel of the city is the same distance from the eye and a distance fade
// would be a constant. `fwidth` of the pattern coordinate is the pixel size in pattern units, and
// it moves with zoom, so the mortar lines come in as the player pinches and out as the camera
// pulls back for the wreck cam.
//
// Projection. Every face this touches is an axis-aligned box face, so triplanar mapping collapses
// to one sample on the dominant axis: the blend weights are (1, 0, 0) everywhere. That is the
// default and it costs one pattern evaluation. `?mattri=blend` compiles the real three-sample
// triplanar blend (with the sharpness lever) for comparing cost; on these meshes it looks the same.
//
// `?materials=classic` (headless: `MATERIALS=classic`) leaves it off. WebGPU only: the WebGL
// renderer (`?renderer=classic`) draws the walls as before.

const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
const env = globalThis.process?.env ?? {};
export const PROCMAT_CLASSIC = params ? params.get('materials') === 'classic' : env.MATERIALS === 'classic';
const TRI_BLEND = params ? params.get('mattri') === 'blend' : env.MATTRI === 'blend';
// The ground half of it — paving slabs on the pavements, mown lawn on the grass — has a toggle of its
// own so the two can be judged apart: `?matground=classic` (headless: `MATGROUND=classic`).
export const GROUNDMAT_CLASSIC = PROCMAT_CLASSIC
  || (params ? params.get('matground') === 'classic' : env.MATGROUND === 'classic');

export const MAT = { NONE: 0, BRICK: 1, CONCRETE: 2, PAVING: 3, LAWN: 4, ASHLAR: 5, STUCCO: 6, PANEL: 7, ROOF: 8 };

export const PROC_DEFAULTS = {
  // Brick, in world units at scale 1.
  // Bold on purpose (Tyler, 2026-12-04: "Go bold so we can see it!"). The first cut's 0.08 joint
  // was 1.3px at play zoom, under `fadePx`, so it faded to its average and the wall read flat.
  brickH: 0.5, // course height (~8px at play zoom)
  brickL: 1.3, // brick length
  mortar: 0.15, // joint width (~2.4px at play zoom, so it survives the fade)
  mortarTone: 1.45, // mortar as a multiplier on the brick colour (>1 = lighter)
  brickJitter: 0.12, // per-brick tone wander, ±
  accent: 0.25, // share of bricks drawn darker
  accentTone: 0.76, // how much darker
  // Concrete.
  board: 0.9, // board-form height: one horizontal seam per board
  seam: 0.68, // seam darkness, as a multiplier
  seamW: 0.13, // seam width (was a fixed 0.05: under a pixel at play zoom, so it faded out)
  boardTone: 0.1, // per-board tone wander, ±
  panel: 3.2, // formwork panel width: a vertical joint every panel
  tie: 0.9, // tie-hole darkness (0 = off), a dot pair per panel per board
  mottle: 0.12, // low-frequency cloudiness
  // Ashlar (the tan family): big dressed stone blocks, joints lighter than the stone.
  stoneH: 0.8, // course height
  stoneL: 1.7, // block length
  stoneJoint: 0.12, // joint width
  stoneJointTone: 1.2, // joint as a multiplier
  stoneJitter: 0.09, // per-block tone wander, ±
  // Stucco (the pale family): render with trowel cloud and rain streaks under every ledge.
  stuccoMottle: 0.1, // trowel cloudiness
  streak: 0.14, // rain-streak darkening
  streakScale: 2.2, // streaks per unit across the wall
  // Cladding (slate and glass curtain walls): metal panels with a dark seam round each.
  panelW: 1.2, // panel width
  panelH: 2.0, // panel height
  panelSeam: 0.7, // seam darkness
  panelJitter: 0.06, // per-panel tone wander, ±
  // Roofs: membrane sheets with light welded seams, and gravel.
  sheetW: 1.4, // sheet width
  sheetSeam: 1.16, // seam as a multiplier (>1 = lighter)
  sheetJitter: 0.07, // per-sheet tone wander, ±
  gravel: 0.12, // gravel speckle
  // Detail layers over any pattern.
  splotch: 0.16, // weathering stains
  splotchScale: 0.35, // their frequency, per unit
  grain: 0.0, // fine grain: sub-pixel at play zoom, so off unless pinched in
  grainScale: 18,
  // Mapping.
  sharp: 8, // triplanar blend sharpness (only read under ?mattri=blend)
  // Paving slabs, top-only on the pavements and park walks.
  // Tuned at play zoom in a 390x844 @2x frame (~15 device px a unit). At 1.4 / 0.12 / 0.8 the
  // joints were 1.8px and so faint the pavement read flat beside `?matground=classic`; a 0.16
  // joint is 2.4px, clear of `fadePx`, and the bigger slab keeps the grid from going busy.
  slab: 2.0, // slab size (~30 device px at play zoom)
  slabJoint: 0.16, // joint width (~2.4px at play zoom)
  slabJointTone: 0.72, // joint darkness, as a multiplier
  slabJitter: 0.09, // per-slab tone wander, ±
  // Lawn, top-only on the parks and medians. No blades: a blade is under a pixel at play zoom.
  // What reads at this scale is what a groundsman leaves: mowing stripes and patchy tone.
  // At 1.6 / 0.07 the stripes were only visible pinched in (24px bands at ±7% under the grass
  // tufts); 2.4 units (~36px) at ±11% reads at play zoom without turning the medians into barcode.
  stripe: 2.4, // mowing stripe width
  stripeAmt: 0.11, // their light/dark swing, ±
  lawnPatch: 0.16, // low-frequency patchiness, ±
  lawnPatchScale: 0.22, // its frequency, per unit
  clump: 0.1, // darker clover clumps
  fadePx: 1.5, // a feature narrower than this many pixels fades to its average
};
export const PROC = { ...PROC_DEFAULTS };

// Packed into vec4 uniforms: one bind each, no recompiles when a lever moves.
const U = {
  brick: uniform(new THREE.Vector4()),
  brick2: uniform(new THREE.Vector4()),
  concrete: uniform(new THREE.Vector4()),
  concrete2: uniform(new THREE.Vector4()),
  detail: uniform(new THREE.Vector4()),
  mapping: uniform(new THREE.Vector4()),
  stone: uniform(new THREE.Vector4()),
  stone2: uniform(new THREE.Vector4()),
  panel: uniform(new THREE.Vector4()),
  roof: uniform(new THREE.Vector4()),
  paving: uniform(new THREE.Vector4()),
  lawn: uniform(new THREE.Vector4()),
  lawn2: uniform(new THREE.Vector4()),
};
function applyUniforms() {
  U.brick.value.set(PROC.brickH, PROC.brickL, PROC.mortar, PROC.mortarTone);
  U.brick2.value.set(PROC.brickJitter, PROC.accent, PROC.accentTone, 0);
  U.concrete.value.set(Math.max(0.05, PROC.board), PROC.seam, PROC.boardTone, Math.max(0.1, PROC.panel));
  U.concrete2.value.set(PROC.tie, PROC.mottle, Math.max(0, PROC.seamW), 0);
  U.detail.value.set(PROC.splotch, PROC.splotchScale, PROC.grain, PROC.grainScale);
  U.mapping.value.set(PROC.sharp, Math.max(0.25, PROC.fadePx), 0, 0);
  U.stone.value.set(Math.max(0.1, PROC.stoneH), Math.max(0.1, PROC.stoneL), PROC.stoneJoint, PROC.stoneJointTone);
  U.stone2.value.set(PROC.stoneJitter, PROC.stuccoMottle, PROC.streak, Math.max(0.1, PROC.streakScale));
  U.panel.value.set(Math.max(0.1, PROC.panelW), Math.max(0.1, PROC.panelH), PROC.panelSeam, PROC.panelJitter);
  U.roof.value.set(Math.max(0.1, PROC.sheetW), PROC.sheetSeam, PROC.sheetJitter, PROC.gravel);
  U.paving.value.set(Math.max(0.1, PROC.slab), PROC.slabJoint, PROC.slabJointTone, PROC.slabJitter);
  U.lawn.value.set(Math.max(0.1, PROC.stripe), PROC.stripeAmt, PROC.lawnPatch, PROC.lawnPatchScale);
  U.lawn2.value.set(PROC.clump, 0, 0, 0);
}
applyUniforms();

/** Set one lever live (the ⚙️ panel). Unknown keys and non-numbers are ignored. */
export function tuneProc(key, value) {
  if (!(key in PROC_DEFAULTS) || !Number.isFinite(value)) return;
  PROC[key] = value;
  applyUniforms();
}
export const procBlend = () => TRI_BLEND;

// A seed off the part's own position rather than an rng draw, so stamping a material never
// reshuffles the city (CLAUDE.md, "Two seeds, kept separate").
const seedAt = (x, z) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 97;
};

/** Stamp `aMat` on a part: (top id, side id, seed, scale), the same on every vertex. */
export function stampMat(geo, { top = MAT.NONE, side = MAT.NONE, scale = 1, x = 0, z = 0 } = {}) {
  const n = geo.attributes.position.count;
  const data = new Float32Array(n * 4);
  const seed = seedAt(x, z);
  for (let i = 0; i < n; i++) data.set([top, side, seed, scale], i * 4);
  geo.setAttribute('aMat', new THREE.BufferAttribute(data, 4));
  return geo;
}

/** `mergeGeometries` wants every part to carry the same attributes: zeros on the rest. */
export function fillMat(parts) {
  for (const p of parts) {
    if (p.attributes.aMat) continue;
    p.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(p.attributes.position.count * 4), 4));
  }
  return parts;
}

// --- Pattern functions, as TSL ------------------------------------------------------------------
//
// Hashes are the fract-only kind (no `sin`): world coordinates run to ±100 and brick ids to the
// hundreds, which is where a `sin` hash goes to mush in half precision on a phone GPU.

const h21 = (p) => {
  const q = fract(p.mul(vec2(123.34, 456.21))).toVar();
  q.addAssign(dot(q, q.add(45.32)));
  return fract(q.x.mul(q.y));
};
const vnoise = (p) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  return mix(
    mix(h21(i), h21(i.add(vec2(1, 0))), u.x),
    mix(h21(i.add(vec2(0, 1))), h21(i.add(vec2(1, 1))), u.x),
    u.y,
  );
};
// A feature `width` units wide, seen at `px` units per pixel: 1 while it is wider than `fadePx`
// pixels, 0 by half that. What fades it is the caller mixing toward the feature's own average.
const visible = (width, px) => smoothstep(U.mapping.y.mul(0.5), U.mapping.y, width.div(px.max(1e-5)));
// An anti-aliased "inside the joint" mask: 1 at the joint's centre line, 0 past half its width.
const joint = (d, half, aa) => float(1).sub(smoothstep(half.sub(aa), half.add(aa), d));

function brick(uv, aa, seed) {
  const bh = U.brick.x;
  const bl = U.brick.y;
  const mortar = U.brick.z;
  const row = floor(uv.y.div(bh));
  const x = uv.x.div(bl).add(fract(row.mul(0.5)));
  const id = vec2(floor(x), row).add(seed);
  const fx = fract(x).mul(bl);
  const fy = fract(uv.y.div(bh)).mul(bh);
  const ex = min(fx, bl.sub(fx));
  const ey = min(fy, bh.sub(fy));
  // Mortar as coverage, faded to its own average once the joint is under `fadePx` pixels.
  const half = mortar.mul(0.5);
  const inMortar = max(joint(ex, half, aa.x), joint(ey, half, aa.y));
  const share = float(1).sub(float(1).sub(mortar.div(bl)).mul(float(1).sub(mortar.div(bh))));
  const m = mix(share, inMortar, visible(mortar, max(aa.x, aa.y)));
  // Per-brick tone, faded to its average once a course is under `fadePx` pixels.
  const jitter = h21(id).sub(0.5).mul(2).mul(U.brick2.x).add(1);
  const accent = mix(1, U.brick2.z, step(h21(id.add(7.3)), U.brick2.y));
  const avgTone = mix(1, U.brick2.z, U.brick2.y);
  const tone = mix(avgTone, jitter.mul(accent), visible(bh, aa.y));
  return mix(tone, U.brick.w, m);
}

function concrete(uv, aa, seed) {
  const board = U.concrete.x;
  const panel = U.concrete.w;
  const row = floor(uv.y.div(board));
  const col = floor(uv.x.div(panel));
  const fy = fract(uv.y.div(board)).mul(board);
  const fx = fract(uv.x.div(panel)).mul(panel);
  const ey = min(fy, board.sub(fy));
  const ex = min(fx, panel.sub(fx));
  const seamW = U.concrete2.z;
  const seamV = visible(seamW, max(aa.x, aa.y));
  // Board seams (horizontal) and panel joints (vertical), each faded to its average darkening.
  const lines = max(joint(ey, seamW.mul(0.5), aa.y), joint(ex, seamW.mul(0.5), aa.x));
  const lineShare = seamW.div(board).add(seamW.div(panel));
  const seam = mix(1, U.concrete.y, mix(lineShare, lines, seamV));
  // Per-board tone: wide enough to read at play zoom, so it fades on the board's own height.
  const tone = h21(vec2(row, col).add(seed)).sub(0.5).mul(2).mul(U.concrete.z)
    .mul(visible(board, aa.y)).add(1);
  // Tie holes: a pair per panel per board, a quarter in from each joint. Sub-pixel at play zoom.
  const tieR = float(0.09);
  const tx = min(abs(fx.sub(panel.mul(0.25))), abs(fx.sub(panel.mul(0.75))));
  const ty = abs(fy.sub(board.mul(0.5)));
  const hole = float(1).sub(smoothstep(tieR.sub(aa.x), tieR.add(aa.x), max(tx, ty)));
  const holeShare = tieR.mul(tieR).mul(8).div(panel.mul(board));
  const ties = mix(1, float(1).sub(U.concrete2.x.mul(0.5)), mix(holeShare, hole, visible(tieR.mul(2), aa.x)));
  const mottle = vnoise(uv.mul(0.6).add(seed)).sub(0.5).mul(2).mul(U.concrete2.y).add(1);
  return seam.mul(tone).mul(ties).mul(mottle);
}

// A running-bond grid: the cell id, and the distance to the nearest joint on each axis. Brick,
// ashlar and paving slabs are all this with different numbers.
function bond(uv, h, l, offset) {
  const row = floor(uv.y.div(h));
  const x = uv.x.div(l).add(fract(row.mul(offset)));
  const fx = fract(x).mul(l);
  const fy = fract(uv.y.div(h)).mul(h);
  return { id: vec2(floor(x), row), ex: min(fx, l.sub(fx)), ey: min(fy, h.sub(fy)) };
}

// Ashlar: tan stone in big blocks. The joints are lighter than the stone (lime mortar on a warm
// stone), the blocks wander in tone, and the faces carry a faint tooling cloud.
function ashlar(uv, aa, seed) {
  const h = U.stone.x;
  const l = U.stone.y;
  const j = U.stone.z;
  const { id: cell, ex, ey } = bond(uv, h, l, 0.5);
  const id = cell.add(seed);
  const inJ = max(joint(ex, j.mul(0.5), aa.x), joint(ey, j.mul(0.5), aa.y));
  const share = j.div(l).add(j.div(h));
  const m = mix(share, inJ, visible(j, max(aa.x, aa.y)));
  const tone = h21(id).sub(0.5).mul(2).mul(U.stone2.x).mul(visible(h, aa.y)).add(1);
  const tool = vnoise(uv.mul(2.3).add(seed)).sub(0.5).mul(0.06).add(1);
  return mix(tone.mul(tool), U.stone.w, m);
}

// Stucco: smooth render, so the pattern is weather rather than joints. A trowel cloud at two
// scales, and rain streaks: dark runs that hang down the wall, long in y and narrow in x, strongest
// near the top of each storey where water comes off the ledge.
function stucco(uv, aa, seed) {
  const cloud = vnoise(uv.mul(0.55).add(seed)).mul(0.65).add(vnoise(uv.mul(1.9).add(seed.add(11))).mul(0.35));
  const mottle = cloud.sub(0.5).mul(2).mul(U.stone2.y).add(1);
  const sx = uv.x.mul(U.stone2.w);
  const run = vnoise(vec2(sx, uv.y.mul(0.18)).add(seed.add(3)));
  const thin = smoothstep(0.55, 0.85, vnoise(vec2(sx.mul(2.0), seed)));
  const fromLedge = float(1).sub(fract(uv.y.div(2.6)));
  const streak = float(1).sub(U.stone2.z.mul(smoothstep(0.45, 0.8, run)).mul(thin).mul(fromLedge.mul(0.7).add(0.3))
    .mul(visible(float(1).div(U.stone2.w.mul(2)), aa.x)));
  return mottle.mul(streak);
}

// Cladding: flat metal panels, a dark seam round each, and a gentle sheen down each panel so the
// wall reads as many sheets rather than one painted surface.
function cladding(uv, aa, seed) {
  const w = U.panel.x;
  const h = U.panel.y;
  const { id: cell, ex, ey } = bond(uv, h, w, 0.0);
  const id = cell.add(seed);
  const seamW = float(0.07);
  const lines = max(joint(ex, seamW.mul(0.5), aa.x), joint(ey, seamW.mul(0.5), aa.y));
  const share = seamW.div(w).add(seamW.div(h));
  const seam = mix(1, U.panel.z, mix(share, lines, visible(seamW, max(aa.x, aa.y))));
  const tone = h21(id).sub(0.5).mul(2).mul(U.panel.w).add(1);
  const sheen = fract(uv.y.div(h)).sub(0.5).mul(0.08).add(1);
  return seam.mul(tone).mul(sheen);
}

// A roof: membrane sheets laid in strips with light welded seams, a tone per sheet, and gravel.
function roof(uv, aa, seed) {
  const w = U.roof.x;
  const sx = uv.x.div(w);
  const fx = fract(sx).mul(w);
  const ex = min(fx, w.sub(fx));
  // Sheets come in lengths: a cross seam every 4–7 units, staggered sheet to sheet.
  const lane = floor(sx);
  const len = h21(vec2(lane, seed)).mul(3).add(4);
  const sy = uv.y.div(len).add(h21(vec2(lane.add(5), seed)));
  const fy = fract(sy).mul(len);
  const ey = min(fy, len.sub(fy));
  const seamW = float(0.08);
  const lines = max(joint(ex, seamW.mul(0.5), aa.x), joint(ey, seamW.mul(0.5), aa.y));
  const share = seamW.div(w);
  const seam = mix(1, U.roof.y, mix(share, lines, visible(seamW, max(aa.x, aa.y))));
  const tone = h21(vec2(lane, floor(sy)).add(seed)).sub(0.5).mul(2).mul(U.roof.z).add(1);
  const grit = vnoise(uv.mul(6.0).add(seed)).sub(0.5).mul(U.roof.w).mul(visible(float(0.17), max(aa.x, aa.y))).add(1);
  return seam.mul(tone).mul(grit);
}

// Square slabs in a stack bond, faded to their average joint once a joint is under `fadePx` px.
function paving(uv, aa, seed) {
  const size = U.paving.x;
  const jointW = U.paving.y;
  const cell = floor(uv.div(size));
  const f = fract(uv.div(size)).mul(size);
  const e = min(f, vec2(size).sub(f));
  const half = jointW.mul(0.5);
  const inJoint = max(joint(e.x, half, aa.x), joint(e.y, half, aa.y));
  const share = float(1).sub(float(1).sub(jointW.div(size)).pow(2));
  const m = mix(share, inJoint, visible(jointW, max(aa.x, aa.y)));
  const tone = h21(cell.add(seed)).sub(0.5).mul(2).mul(U.paving.w).mul(visible(size, max(aa.x, aa.y))).add(1);
  return mix(tone, U.paving.z, m);
}

// Mown lawn: alternating stripes along x, a slow patchiness over them, and darker clumps.
function lawn(uv, aa, seed) {
  const w = U.lawn.x;
  const t = fract(uv.x.div(w.mul(2)));
  const a = aa.x.div(w.mul(2));
  // A square wave with both edges anti-aliased, -1..1.
  const sq = smoothstep(float(0.5).sub(a), float(0.5).add(a), t).sub(smoothstep(float(1).sub(a), float(1).add(a), t))
    .add(float(1).sub(smoothstep(a.negate(), a, t))).mul(2).sub(1);
  const stripes = sq.mul(U.lawn.y).mul(visible(w, aa.x)).add(1);
  const patch = vnoise(uv.mul(U.lawn.w).add(seed)).sub(0.5).mul(2).mul(U.lawn.z).add(1);
  const c = vnoise(uv.mul(1.3).add(seed.add(11)));
  const clump = float(1).sub(U.lawn2.x.mul(smoothstep(0.62, 0.8, c)).mul(visible(float(0.6), max(aa.x, aa.y))));
  return stripes.mul(patch).mul(clump);
}

// The detail layers, over whatever the pattern was.
function detail(uv, aa, seed) {
  const s = uv.mul(U.detail.y).add(seed.add(31));
  const fbm = vnoise(s).mul(0.57).add(vnoise(s.mul(2.03).add(17.1)).mul(0.29)).add(vnoise(s.mul(4.1).add(5.3)).mul(0.14));
  const stain = float(1).sub(U.detail.x.mul(smoothstep(0.5, 0.78, fbm)));
  const grainCell = float(1).div(U.detail.w.max(1));
  const g = vnoise(uv.mul(U.detail.w)).sub(0.5).mul(U.detail.z).mul(visible(grainCell, max(aa.x, aa.y)));
  return stain.mul(g.add(1));
}

// A real branch, so a wall pays for one pattern and not every pattern: the id is constant across
// a face, so neighbouring pixels agree and the branch costs nothing on a GPU.
const pattern = Fn(([id, uv, aa, seed]) => {
  const out = float(1).toVar();
  If(id.equal(MAT.BRICK), () => { out.assign(brick(uv, aa, seed)); })
    .ElseIf(id.equal(MAT.CONCRETE), () => { out.assign(concrete(uv, aa, seed)); })
    .ElseIf(id.equal(MAT.ASHLAR), () => { out.assign(ashlar(uv, aa, seed)); })
    .ElseIf(id.equal(MAT.STUCCO), () => { out.assign(stucco(uv, aa, seed)); })
    .ElseIf(id.equal(MAT.PANEL), () => { out.assign(cladding(uv, aa, seed)); })
    .ElseIf(id.equal(MAT.ROOF), () => { out.assign(roof(uv, aa, seed)); })
    .ElseIf(id.equal(MAT.PAVING), () => { out.assign(paving(uv, aa, seed)); })
    .ElseIf(id.equal(MAT.LAWN), () => { out.assign(lawn(uv, aa, seed)); });
  return out;
});

/**
 * The factor on the diffuse colour, for `material.surfaces` (util/gpumaterial.js). Reads the
 * geometry's own position — un-animated, so the courses ride up with the wall during the entrance
 * wave instead of sliding over it — which is world space on the merged static meshes. Anything
 * that moves would want its object-space position here instead, which is what `positionGeometry`
 * already is for a mesh with a transform of its own.
 */
export function procNodes() {
  const mat = varying(attribute('aMat', 'vec4'));
  const p = varying(positionGeometry);
  const n = varying(normalGeometry);
  const isTop = step(0.5, n.y);
  const id = floor(mix(mat.y, mat.x, isTop).add(0.5)).toVar();
  const seed = mat.z;
  const scale = mat.w.max(1e-3);
  const P = p.div(scale);
  const ax = abs(n);

  // Derivatives first and outside every branch: WGSL wants `fwidth` in uniform control flow.
  const pick = () => {
    const isX = step(max(ax.y, ax.z), ax.x);
    const isY = float(1).sub(isX).mul(step(ax.z, ax.y));
    const isZ = float(1).sub(isX).sub(isY);
    return P.zy.mul(isX).add(P.xz.mul(isY)).add(P.xy.mul(isZ));
  };
  let factor;
  if (!TRI_BLEND) {
    const uv = pick().toVar();
    const aa = fwidth(uv).toVar();
    factor = pattern(id, uv, aa, seed).mul(detail(uv, aa, seed));
  } else {
    const w = pow(ax, vec3(U.mapping.x)).toVar();
    w.divAssign(w.x.add(w.y).add(w.z));
    const uvX = P.zy.add(vec2(3.7, 0)).toVar();
    const uvY = P.xz.add(vec2(0, 7.1)).toVar();
    const uvZ = P.xy.toVar();
    const aaX = fwidth(uvX).toVar();
    const aaY = fwidth(uvY).toVar();
    const aaZ = fwidth(uvZ).toVar();
    const one = (uv, aa) => pattern(id, uv, aa, seed).mul(detail(uv, aa, seed));
    factor = one(uvX, aaX).mul(w.x).add(one(uvY, aaY).mul(w.y)).add(one(uvZ, aaZ).mul(w.z));
  }
  // A part with no material on this face draws its vertex colour untouched.
  return mix(1, factor, step(0.5, id));
}

/** A ground part, top-only: `id` on its up-facing faces, its sides plain. Off under `?matground=classic`. */
export function groundMat(geo, id) {
  return stampMat(geo, { top: GROUNDMAT_CLASSIC ? MAT.NONE : id });
}

/** Put the procedural layer on a `propMaterial()` (node materials only; a no-op on WebGL). */
export function patchProc(material) {
  if (PROCMAT_CLASSIC || !material.isNodeMaterial) return material;
  material.surfaces = [...(material.surfaces ?? []), {
    key: `procmat${TRI_BLEND ? ':blend' : ''}`,
    paint: () => procNodes(),
  }];
  return material;
}

