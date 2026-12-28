import * as THREE from 'three';
import {
  abs, attribute, float, floor, fract, fwidth, If, max, min, mix, normalGeometry, positionGeometry,
  pow, smoothstep, step, uniform, uniformArray, vec2, vec3, dot, varying, Fn,
} from 'three/tsl';
import { PROC_DEFAULTS, PROC_COLOR_DEFAULTS } from './procdefaults.js';
import { baseAlbedo } from '../util/gpumaterial.js';
import { GPU } from '../util/gpu.js';
import { PALETTE } from '../palette.js';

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
// Measurement only: `?matdetail=off` compiles the patterns without the detail layer on top of them
// (the stain fbm and the grain, four value noises a pixel on every patterned surface), to split its
// cost from the patterns' own on the phone. Not a look anyone has picked.
const DETAIL_OFF = params ? params.get('matdetail') === 'off' : env.MATDETAIL === 'off';
// The lighter phone tier (Tyler, 2026-12-05). The phone round that day measured the uber shader as
// the biggest GPU cost on an iPhone: off, the landscape Joystick view at 3x went from 28-33 fps to
// 56. Lite keeps every pattern (the asphalt cracks included, Tyler: "keep the asphalt cracks") and
// sheds only the noise that is mostly under a pixel at play zoom: the detail layer's stain drops
// from a three-octave fbm to one octave and its grain goes, and the second octave of the cast
// concrete and stucco clouds and the foliage's fine leaf octave go. That is 4 value noises a pixel
// off every patterned surface, plus 1 on cast concrete and stucco and a 3D one (8 hashes) on every
// tree crown. On by default on a touch screen (`pointer: coarse`), off with a mouse; `?matlite=on`
// forces it anywhere and `?matlite=classic` turns it off (headless: `MATLITE=on|classic`).
// One shader per mesh, holding only the patterns that mesh wears (2026-12-05). Every patterned
// mesh used to compile the whole uber shader, fifteen branches behind an id test. The test is free
// (the id is constant across a face), but a GPU sizes a shader's registers for its heaviest branch
// on every pixel, so a brick wall paid occupancy for the asphalt's Voronoi search it never ran. So
// before the first draw `tagProcSets` reads each geometry's `aMat` and marks it with the set of ids
// it carries, and `procNodes` compiles only those. The mark is an attribute *name*
// (`procset_1_6_9`) on a one-float attribute no shader reads: three keys a build on the material and
// the geometry's attribute names, so that is what keeps two meshes with different sets from being
// handed each other's shader, and meshes with the same set still share one. A geometry with no mark
// (made after the tag pass, or un-marked by Edit mode) compiles the full shader, as before.
// `?matsplit=classic` (headless: `MATSPLIT=classic`) tags nothing.
const SPLIT = (params ? params.get('matsplit') : env.MATSPLIT) !== 'classic';
const SET_PREFIX = 'procset_';
const LITE_ASK = params ? params.get('matlite') : env.MATLITE;
const LITE = LITE_ASK === 'classic' ? false : LITE_ASK === 'on' ? true
  : Boolean(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
// The ground half of it — paving slabs on the pavements, mown lawn on the grass — has a toggle of its
// own so the two can be judged apart: `?matground=classic` (headless: `MATGROUND=classic`).
export const GROUNDMAT_CLASSIC = PROCMAT_CLASSIC
  || (params ? params.get('matground') === 'classic' : env.MATGROUND === 'classic');
// The road's asphalt — aggregate, crack networks, repair patches — has its own as well:
// `?matroad=classic` (headless: `MATROAD=classic`).
export const MATROAD_CLASSIC = PROCMAT_CLASSIC
  || (params ? params.get('matroad') === 'classic' : env.MATROAD === 'classic');
// Every plain `propMaterial()` wears the layer too (Tyler, 2026-12-05: "put the ubershader on almost
// everything except vehicles, water, and maybe emissive"), so any prop can be given a material from
// the Edit card. `?matprops=classic` (headless: `MATPROPS=classic`) leaves it on the builders that
// patch it themselves only. See `propMaterial` (util/geo.js) for what is left out.
export const MATPROPS_CLASSIC = PROCMAT_CLASSIC
  || (params ? params.get('matprops') === 'classic' : env.MATPROPS === 'classic');
// Leaf clumps on the tree crowns and the flower beds' mounds (Tyler, 2026-12-05: "a new ubershader
// type for the trees + bushes"): `?matfoliage=classic` (headless: `MATFOLIAGE=classic`) leaves the
// greenery its plain vertex colour, while every other surface keeps its pattern.
export const MATFOLIAGE_CLASSIC = PROCMAT_CLASSIC
  || (params ? params.get('matfoliage') === 'classic' : env.MATFOLIAGE === 'classic');

// The flower beds' blooms, painted onto a plain mound rather than built as ~25 octahedra a bed
// (Tyler, 2026-12-05: "a flower ubershader type and replace all these tri's with a simple mound and
// shader"): `?matflower=classic` (headless: `MATFLOWER=classic`) keeps the geometry blooms.
// `SHADER_FLOWERS` is what `flowerBedParts` (city/props.js) asks, and it needs WebGPU too: the
// pattern is a node-material layer, so on the WebGL renderer — and in every headless tool, which
// is why the probe's bed checks still see the octahedra — the beds are built the old way.
export const MATFLOWER_CLASSIC = PROCMAT_CLASSIC
  || (params ? params.get('matflower') === 'classic' : env.MATFLOWER === 'classic');
export const SHADER_FLOWERS = GPU && !MATFLOWER_CLASSIC;

export const MAT = { NONE: 0, BRICK: 1, CONCRETE: 2, PAVING: 3, LAWN: 4, ASHLAR: 5, STUCCO: 6, PANEL: 7, ROOF: 8, ASPHALT: 9, TILE: 10, SEAM: 11, SHINGLE: 12, CAST: 13, FOLIAGE: 14, FLOWER: 15 };
// The pitched roofs' ids, TILE to SHINGLE: these are mapped onto the roof's own plane (below).
// Ids added after them (CAST, FOLIAGE, FLOWER) are not roofs, so the range is closed at both ends.
const SLOPED = MAT.TILE;
const SLOPED_LAST = MAT.SHINGLE;

export { PROC_DEFAULTS };
export const PROC = { ...PROC_DEFAULTS };

// Packed into vec4 uniforms: one bind each, no recompiles when a lever moves.
const U = {
  brick: uniform(new THREE.Vector4()),
  brick2: uniform(new THREE.Vector4()),
  concrete: uniform(new THREE.Vector4()),
  concrete2: uniform(new THREE.Vector4()),
  cast: uniform(new THREE.Vector4()),
  cast2: uniform(new THREE.Vector4()),
  detail: uniform(new THREE.Vector4()),
  mapping: uniform(new THREE.Vector4()),
  stone: uniform(new THREE.Vector4()),
  stone2: uniform(new THREE.Vector4()),
  panel: uniform(new THREE.Vector4()),
  roof: uniform(new THREE.Vector4()),
  paving: uniform(new THREE.Vector4()),
  lawn: uniform(new THREE.Vector4()),
  lawn2: uniform(new THREE.Vector4()),
  asphalt: uniform(new THREE.Vector4()),
  asphalt2: uniform(new THREE.Vector4()),
  asphalt3: uniform(new THREE.Vector4()),
  tile: uniform(new THREE.Vector4()),
  seam: uniform(new THREE.Vector4()),
  leaf: uniform(new THREE.Vector4()),
  leaf2: uniform(new THREE.Vector4()),
  flower: uniform(new THREE.Vector4()),
  flower2: uniform(new THREE.Vector4()),
};
// The bed palette, linear, for `flowers` to pick from per bloom, and its mean for the far fade.
const BLOOMS = PALETTE.bloom.map((hex) => {
  const c = new THREE.Color(hex);
  return new THREE.Vector4(c.r, c.g, c.b, 1);
});
const bloomMean = uniform(new THREE.Vector3(
  ...['x', 'y', 'z'].map((k) => BLOOMS.reduce((sum, c) => sum + c[k], 0) / BLOOMS.length),
));
function applyUniforms() {
  U.brick.value.set(PROC.brickH, PROC.brickL, PROC.mortar, PROC.mortarTone);
  U.brick2.value.set(PROC.brickJitter, PROC.accent, PROC.accentTone, 0);
  U.concrete.value.set(Math.max(0.05, PROC.board), PROC.seam, PROC.boardTone, Math.max(0.1, PROC.panel));
  U.concrete2.value.set(PROC.tie, PROC.mottle, Math.max(0, PROC.seamW), 0);
  U.cast.value.set(Math.max(0.3, PROC.castPanel), Math.max(0, PROC.castJoint), PROC.castJointTone, PROC.castJitter);
  U.cast2.value.set(PROC.castMottle, PROC.castLift, PROC.castPits, 0);
  U.detail.value.set(PROC.splotch, PROC.splotchScale, PROC.grain, PROC.grainScale);
  U.mapping.value.set(PROC.sharp, Math.max(0.25, PROC.fadePx), 0, 0);
  U.stone.value.set(Math.max(0.1, PROC.stoneH), Math.max(0.1, PROC.stoneL), PROC.stoneJoint, PROC.stoneJointTone);
  U.stone2.value.set(PROC.stoneJitter, PROC.stuccoMottle, PROC.streak, Math.max(0.1, PROC.streakScale));
  U.panel.value.set(Math.max(0.1, PROC.panelW), Math.max(0.1, PROC.panelH), PROC.panelSeam, PROC.panelJitter);
  U.roof.value.set(Math.max(0.1, PROC.sheetW), PROC.sheetSeam, PROC.sheetJitter, PROC.gravel);
  U.paving.value.set(Math.max(0.1, PROC.slab), PROC.slabJoint, PROC.slabJointTone, PROC.slabJitter);
  U.lawn.value.set(Math.max(0.1, PROC.stripe), PROC.stripeAmt, PROC.lawnPatch, PROC.lawnPatchScale);
  U.lawn2.value.set(PROC.clump, 0, 0, 0);
  U.asphalt.value.set(Math.max(0.5, PROC.crackCell), Math.max(0, PROC.crackW), PROC.crackTone, PROC.crackAmt);
  U.asphalt2.value.set(PROC.speck, PROC.binder, PROC.patchAmt, PROC.patchTone);
  U.asphalt3.value.set(Math.max(1, PROC.patchCell), Math.max(0.05, PROC.shingleRow), Math.max(0.05, PROC.shingleTab), PROC.shingleJitter);
  U.tile.value.set(Math.max(0.05, PROC.tileRow), Math.max(0.05, PROC.tileW), PROC.tileShade, PROC.tileJitter);
  U.seam.value.set(Math.max(0.1, PROC.seamGap), PROC.seamLight, PROC.seamDark, 0);
  U.leaf.value.set(Math.max(0.05, PROC.leafSize), PROC.leafDepth, PROC.leafLight, PROC.leafSpeck);
  U.leaf2.value.set(PROC.leafUnder, 0, 0, 0);
  // The share of a bed the blooms cover, for the far fade's average: a Boolean model of discs of
  // radius `fill · size` (size uniform 0.75-1.15, so E[size²] = 0.88) at `cover` per cell.
  const fill = Math.max(0.05, PROC.bloomFill);
  const covered = 1 - Math.exp(-Math.min(1, Math.max(0, PROC.bloomCover)) * Math.PI * fill * fill * 0.88);
  U.flower.value.set(Math.max(0.05, PROC.bloomCell), fill, PROC.bloomCover, PROC.bloomSkirt);
  U.flower2.value.set(PROC.bloomShade, covered, 0, 0);
}
applyUniforms();

const listeners = new Set();
/** Set one lever live (the ⚙️ panel, the in-world editor). Unknown keys and non-numbers are ignored. */
export function tuneProc(key, value) {
  if (!(key in PROC_DEFAULTS) || !Number.isFinite(value)) return;
  PROC[key] = value;
  applyUniforms();
  for (const fn of listeners) fn(key);
}

// Each material's own colour (Tyler, 2026-12-05: "adjust the color [of] the concrete or asphalt"):
// rgb in linear, and how far it replaces the vertex colour the builder baked (0 = the builder's
// colours untouched, 1 = every surface wearing this material is this colour). One vec4 per id in a
// uniform array, so a colour change is a uniform write and compiles nothing.
const TINT = Array.from({ length: 16 }, () => new THREE.Vector4(1, 1, 1, 0));
/** The live colours, `{ [id]: { hex, amount } }` for the ones that have been set. */
export const PROC_COLORS = {};
const tintColor = new THREE.Color();
/** Set a material's colour (an sRGB hex string) and how much of the baked colour it replaces. */
export function tuneColor(id, hex, amount) {
  if (!(id > 0 && id < TINT.length)) return;
  tintColor.set(hex);
  TINT[id].set(tintColor.r, tintColor.g, tintColor.b, Math.min(1, Math.max(0, amount)));
  PROC_COLORS[id] = { hex: `#${tintColor.getHexString()}`, amount: TINT[id].w };
  for (const fn of listeners) fn('color');
}

/** Hear every lever change, from whichever editor made it, so the two stay in step. */
export function onProcTune(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export const procBlend = () => TRI_BLEND;
for (const [name, [hex, amount]] of Object.entries(PROC_COLOR_DEFAULTS)) if (MAT[name]) tuneColor(MAT[name], hex, amount);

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

/**
 * Stamp the foliage on a crown, a fir tier or a bush: the same id on every face, since a round
 * crown has no "top" the up-facing test could find. Stamps NONE under `?matfoliage=classic`, so
 * the attribute layout — and the merge every planting site does — is the same either way.
 */
export function foliageMat(geo, x = 0, z = 0) {
  const id = MATFOLIAGE_CLASSIC ? MAT.NONE : MAT.FOLIAGE;
  return stampMat(geo, { top: id, side: id, x, z });
}

/** Stamp the blooms on a flower bed's mound, every face. Only built when `SHADER_FLOWERS`. */
export function flowerMat(geo, x = 0, z = 0) {
  return stampMat(geo, { top: MAT.FLOWER, side: MAT.FLOWER, x, z });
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
// The 3D pair, for the one pattern that cannot be projected: foliage sits on round crowns, where
// any plane projection seams wherever the dominant axis changes. A Hoskins hash: fract-only, and
// scaled down by 0.1 first so world coordinates stay small inside it.
const h31 = (p) => {
  const q = fract(p.mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  q.addAssign(dot(q, q.yxz.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
};
const vnoise3 = (p) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  const at = (x, y, z) => h31(i.add(vec3(x, y, z)));
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), u.x), mix(at(0, 1, 0), at(1, 1, 0), u.x), u.y),
    mix(mix(at(0, 0, 1), at(1, 0, 1), u.x), mix(at(0, 1, 1), at(1, 1, 1), u.x), u.y),
    u.z,
  );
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

// Cast concrete: poured, not boarded. Control joints on a big square grid, a per-pour tone, a
// cloud at two scales, faint lift lines halfway up each pour, and sparse bug holes (one cell in
// a few holds a pit, placed off the cell's hash).
function cast(uv, aa, seed) {
  const size = U.cast.x;
  const jw = U.cast.y;
  const cell = floor(uv.div(size));
  const f = fract(uv.div(size)).mul(size);
  const ex = min(f.x, size.sub(f.x));
  const ey = min(f.y, size.sub(f.y));
  const lines = max(joint(ex, jw.mul(0.5), aa.x), joint(ey, jw.mul(0.5), aa.y));
  const share = jw.div(size).mul(2);
  const joints = mix(1, U.cast.z, mix(share, lines, visible(jw, max(aa.x, aa.y))));
  const tone = h21(cell.add(seed)).sub(0.5).mul(2).mul(U.cast.w).add(1);
  const cloud = LITE ? vnoise(uv.mul(0.45).add(seed))
    : vnoise(uv.mul(0.45).add(seed)).mul(0.6).add(vnoise(uv.mul(1.7).add(seed.add(5))).mul(0.4));
  const mottle = cloud.sub(0.5).mul(2).mul(U.cast2.x).add(1);
  const half = size.mul(0.5);
  const ly = fract(uv.y.div(half)).mul(half);
  const lift = float(1).sub(U.cast2.y.mul(joint(min(ly, half.sub(ly)), float(0.04), aa.y)).mul(visible(float(0.08), aa.y)));
  const pitCell = floor(uv.mul(2.5));
  const pitAt = vec2(h21(pitCell.add(seed.add(9))), h21(pitCell.add(seed.add(13)))).mul(0.6).add(0.2);
  const pd = fract(uv.mul(2.5)).sub(pitAt).length().div(2.5);
  const has = step(0.8, h21(pitCell.add(seed.add(21))));
  const pit = float(1).sub(U.cast2.z.mul(has).mul(visible(float(0.06), aa.x)).mul(float(1).sub(smoothstep(0.03, float(0.03).add(aa.x), pd))));
  return joints.mul(tone).mul(mottle).mul(lift).mul(pit);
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
  const cloud = LITE ? vnoise(uv.mul(0.55).add(seed))
    : vnoise(uv.mul(0.55).add(seed)).mul(0.65).add(vnoise(uv.mul(1.9).add(seed.add(11))).mul(0.35));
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
//
// A sidewalk's have joints across the walk only, never along it: city/walkslabs.js puts the way it
// runs and where its joints start in the seed (100 + phase across x, 200 + phase across z; 0 is the
// square grid). The other axis is then pinned to the middle of a slab, where there is no joint.
function paving(uv, aa, rawSeed) {
  // Snapped back to the 1/64 it was stamped on: interpolating a constant still wobbles its last bits,
  // and the per-slab hash below turned those into streaks of tone down every triangle.
  const seed = floor(rawSeed.mul(64).add(0.5)).div(64);
  const size = U.paving.x;
  const jointW = U.paving.y;
  const oneWay = step(99.5, seed);
  const acrossZ = step(199.5, seed);
  const run = mix(uv.x, uv.y, acrossZ).sub(seed.sub(acrossZ.add(1).mul(100)));
  const at = mix(uv, vec2(run, size.mul(0.5)), oneWay);
  const cell = floor(at.div(size));
  const f = fract(at.div(size)).mul(size);
  const e = min(f, vec2(size).sub(f));
  const half = jointW.mul(0.5);
  const aaRun = mix(aa.x, mix(aa.x, aa.y, acrossZ), oneWay);
  const inJoint = max(joint(e.x, half, aaRun), joint(e.y, half, aa.y).mul(oneWay.oneMinus()));
  const clear = float(1).sub(jointW.div(size));
  const share = float(1).sub(mix(clear.mul(clear), clear, oneWay));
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

// Asphalt: aggregate specks in a darker binder, a Voronoi crack network over part of the road,
// and rectangular repair patches with a dark seal round each. Cells are found by a 3x3 search
// written out in JS, so the shader has no loop.
function asphalt(uv, aa, seed) {
  const px = max(aa.x, aa.y).toVar();
  // Aggregate: round stones on a jittered 0.3 grid, two in three cells, most lighter than the
  // binder and a few darker. A tone per square cell read as a pixel checkerboard pinched in.
  const sc = floor(uv.div(0.3));
  const sf = fract(uv.div(0.3)).mul(0.3);
  const sh = h21(sc.add(seed));
  const sr = sh.mul(0.05).add(0.05);
  const so = vec2(h21(sc.add(seed.add(2.7))), h21(sc.add(seed.add(6.1)))).mul(float(0.3).sub(sr.mul(2))).add(sr);
  const sd = sf.sub(so).length();
  const dot1 = float(1).sub(smoothstep(sr.sub(px), sr.add(px), sd)).mul(step(sh, 0.66));
  const sTone = mix(float(-0.6), float(1.4), step(0.15, h21(sc.add(seed.add(9.9)))));
  // Its average share is ~0.17 of the area at a mean tone of ~1.1: that is what it fades to.
  const stone = mix(float(0.22), dot1.mul(sTone), visible(float(0.12), px)).mul(U.asphalt2.x).add(1)
    .sub(U.asphalt2.x.mul(0.22));
  const bleed = vnoise(uv.mul(0.45).add(seed.add(19))).sub(0.5).mul(0.1).add(1);
  const base = stone.mul(bleed).mul(U.asphalt2.y);

  // Repair patches: one candidate per patch cell, a box of its own size and place inside it.
  const pc = U.asphalt3.x;
  const cell = floor(uv.div(pc));
  const f = fract(uv.div(pc)).mul(pc);
  const ph = h21(cell.add(seed.add(41)));
  const size = vec2(h21(cell.add(3.1)), h21(cell.add(8.7))).mul(0.45).add(0.3).mul(pc);
  const off = vec2(h21(cell.add(5.3)), h21(cell.add(2.9))).mul(pc.sub(size));
  const d = max(off.sub(f), f.sub(off.add(size)));  // signed distance out of the box, per axis
  const out = max(d.x, d.y);
  const has = step(ph, U.asphalt2.z);
  const inPatch = float(1).sub(smoothstep(px.negate(), px, out)).mul(has).toVar();
  const sealW = float(0.1);
  const seal = float(1).sub(smoothstep(sealW.sub(px), sealW.add(px), abs(out))).mul(has)
    .mul(visible(sealW.mul(2), px));
  const fresh = step(0.5, h21(cell.add(seed.add(13))));
  const pTone = mix(float(1).sub(U.asphalt2.w).mul(0.6).add(1), U.asphalt2.w, fresh);

  // Cracks: distance to the nearest Voronoi edge (F2 - F1), on a wobbled coordinate so the
  // edges kink like real cracks, kept only where a slow noise says this stretch is old. The cell
  // search is behind a branch on that mask: three quarters of the road skips it, and the mask is
  // a low-frequency noise, so neighbouring pixels agree and the branch is coherent. (Unbranched
  // it was ~0.36 ms of a desktop Metal frame against ~0.32 for every other surface together;
  // branched, 0.20. `tools/gputime.mjs` with and without `matroad=classic`, 2026-12-04.)
  const amt = U.asphalt.w;
  const old = smoothstep(float(1).sub(amt).sub(0.06), float(1).sub(amt).add(0.06), vnoise(uv.mul(0.07).add(seed.add(3.3)))).toVar();
  const crack = float(0).toVar();
  If(old.greaterThan(0).and(inPatch.lessThan(1)), () => {
    const cs = U.asphalt.x;
    const wob = vec2(vnoise(uv.mul(0.7).add(seed)), vnoise(uv.mul(0.7).add(seed.add(7.7)))).sub(0.5).mul(0.9);
    const q = uv.add(wob).div(cs);
    const qi = floor(q);
    const qf = fract(q);
    let f1 = float(8);
    let f2 = float(8);
    let id1 = vec2(0);
    let id2 = vec2(0);
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 1; x++) {
        const g = vec2(x, y);
        const c = qi.add(g);
        const o = vec2(h21(c.add(seed)), h21(c.add(seed.add(17.3)))).mul(0.8).add(0.1);
        const r = g.add(o).sub(qf);
        const dd = dot(r, r);
        const nearer = step(dd, f1);
        const second = float(1).sub(nearer).mul(step(dd, f2));
        f2 = mix(mix(f2, dd, second), f1, nearer);
        id2 = mix(mix(id2, c, second), id1, nearer);
        f1 = mix(f1, dd, nearer);
        id1 = mix(id1, c, nearer);
      }
    }
    // Half the gap between the two nearest distances, in world units: near enough the edge distance.
    const edge = f2.sqrt().sub(f1.sqrt()).mul(0.5).mul(cs);
    const half = U.asphalt.y.mul(0.5);
    const line = float(1).sub(smoothstep(half.sub(px), half.add(px), edge));
    // A network, not a net: drop some edges outright.
    const keep = step(h21(id1.add(id2).add(seed.mul(0.37))), 0.62);
    crack.assign(line.mul(keep).mul(old).mul(float(1).sub(inPatch)).mul(visible(U.asphalt.y, px)));
  });
  const cracked = mix(1, U.asphalt.z, crack);

  const patched = mix(base.mul(cracked), base.mul(pTone), inPatch);
  return mix(patched, patched.mul(0.6), seal);
}

// Clay tile: courses across the fall line, each one lighter at its top and shadowed at its foot
// where it laps the course below (that gradient is what reads at play zoom; a joint line would be
// a pixel), and a barrel per tile across it, staggered course to course.
function tile(uv, aa, seed) {
  const h = U.tile.x;
  const w = U.tile.y;
  const row = floor(uv.y.div(h));
  const fy = fract(uv.y.div(h));
  const x = uv.x.div(w).add(fract(row.mul(0.5)));
  const id = vec2(floor(x), row).add(seed);
  const rowV = visible(h, aa.y);
  // Foot shadow: ramps in over the bottom third of each course, then a hard lip back to light.
  const lap = smoothstep(0.55, 0.97, fy).mul(U.tile.z);
  const lapAvg = U.tile.z.mul(0.2);
  const course = float(1.06).sub(mix(lapAvg, lap, rowV));
  const barrel = fract(x).sub(0.5).mul(6.2832).cos().mul(0.08).mul(visible(w.mul(0.5), aa.x)).add(1);
  const tone = h21(id).sub(0.5).mul(2).mul(U.tile.w).mul(visible(w, max(aa.x, aa.y))).add(1);
  return course.mul(barrel).mul(tone);
}

// Standing seam metal: long pans running down the fall line, a raised seam between each that
// catches the light on one side and shadows the other, and a faint sheen across each pan.
function seam(uv, aa, seed) {
  const g = U.seam.x;
  const sx = uv.x.div(g);
  const fx = fract(sx).mul(g);
  // A rib 0.18 across (~2.7px at play zoom): its lit half and its shadow half.
  const lit = float(1).sub(smoothstep(float(0.09).sub(aa.x), float(0.09).add(aa.x), fx));
  const shadow = float(1).sub(smoothstep(float(0.18).sub(aa.x), float(0.18).add(aa.x), fx)).sub(lit).max(0);
  const v = visible(float(0.18), aa.x);
  const avg = float(0.09).mul(U.seam.y.sub(1).add(U.seam.z.sub(1))).div(g).add(1);
  const ribs = mix(avg, mix(mix(1, U.seam.y, lit), U.seam.z, shadow), v);
  const pan = h21(vec2(floor(sx), 0).add(seed)).sub(0.5).mul(0.06).add(1);
  const sheen = fract(sx).sub(0.5).mul(0.07).add(1);
  return ribs.mul(pan).mul(sheen);
}

// Shingles: staggered tabs in courses, a dark slot between tabs, a shadow line under each course,
// and a strong per-tab tone, which is the granule colour varying and is what reads from far off.
function shingle(uv, aa, seed) {
  const h = U.asphalt3.y;
  const w = U.asphalt3.z;
  const { id: cell, ex, ey } = bond(uv, h, w, 0.5);
  const fy = fract(uv.y.div(h));
  const slot = joint(ex, float(0.03), aa.x).mul(smoothstep(0.35, 0.5, fy));
  const foot = smoothstep(0.78, 0.98, fy);
  const lines = max(slot, foot).mul(visible(float(0.06), max(aa.x, aa.y)));
  const lineAvg = float(0.06).div(w).mul(0.5).add(0.1).mul(float(1).sub(visible(float(0.06), max(aa.x, aa.y))));
  const tone = h21(cell.add(seed)).sub(0.5).mul(2).mul(U.asphalt3.w).mul(visible(h, aa.y)).add(1);
  return tone.mul(float(1).sub(lines.add(lineAvg).mul(0.32)));
}

// Foliage: leaf clumps over a crown or a bush. Sampled in 3D off the surface's own position rather
// than through a plane projection — a crown is a sphere, and the dominant-axis pick the walls use
// would seam it in a cross wherever two axes tie. A clump noise lifts the domes and darkens the
// crevices between them (what reads at play zoom: a clump at 0.55 is ~8px), a finer octave breaks
// each clump into leaves once pinched in, and the underside darkens on the crown's own soft normal
// so a tree reads as a mass with light on top rather than a lit ball. `px` is the pixel's world
// size off `fwidth(P)`, not off the projected uv, whose jump at the same seam would fade a line in.
function foliage(P, n, px, seed) {
  const size = U.leaf.x;
  const q = P.div(size).add(seed);
  const c = vnoise3(q);
  const dome = smoothstep(0.38, 0.62, c);
  const clump = mix(float(1).sub(U.leaf.y), U.leaf.z.add(1), dome);
  const clumpAvg = float(1).sub(U.leaf.y).add(U.leaf.z.add(1)).mul(0.5);
  const clumps = mix(clumpAvg, clump, visible(size.mul(0.5), px));
  const leaves = LITE ? float(1) : vnoise3(q.mul(2.9).add(5.3)).sub(0.5).mul(2).mul(U.leaf.w)
    .mul(visible(size.mul(0.17), px)).add(1);
  const under = mix(float(1).sub(U.leaf2.x), float(1), smoothstep(-0.7, 0.35, n.y));
  return clumps.mul(leaves).mul(under);
}

// Flowers: blooms scattered over a bed's mound, each a disc in one of the bed palette's colours,
// with the foliage pattern showing between them. Unlike every other pattern this returns a
// *colour* (as a factor on the mound's green, which is what `baseAlbedo` is here), because the
// whole payload of a bed is that it is many colours at once and no multiplier on green gets there.
//
// Scattered in the **plan**, on xz, rather than in 3D like the foliage. A 3D cell scatter only puts
// a bloom where the surface happens to slice a feature point's sphere, which caps the cover at a
// few percent for discs that stay inside their cell; on the plane a 3×3 neighbourhood lets a disc
// reach a whole cell and overlap its neighbours, so the heads pile the way the octahedra did. The
// mound is a 0.42 squash and seen from 33° up, so the stretch is confined to the last sliver of
// rim, which the skirt keeps green anyway. And unseeded: the beds overlap one another, and one
// pattern over the whole city is what lets two mounds meet without a seam.
//
// Overlaps are resolved to the bloom whose *own* radius the pixel is deepest inside, which draws
// the line between two heads where a pair of round flowers pressed together would put it.
function flowers(P, n, px) {
  const cell = U.flower.x;
  const fill = U.flower.y;
  const q = P.xz.div(cell);
  const i = floor(q);
  const f = fract(q);
  const best = float(9).toVar();
  const pick = float(0).toVar();
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const o = vec2(dx, dy);
      const id = i.add(o);
      const at = o.add(vec2(h21(id.add(vec2(11.7, 3.1))), h21(id.add(vec2(5.3, 17.9))))).sub(f);
      const size = mix(0.75, 1.15, h21(id.add(29.3)));
      const d = at.length().div(fill.mul(size));
      const live = step(h21(id.add(0.37)), U.flower.z);
      const dd = mix(9, d, live);
      pick.assign(mix(pick, h21(id.add(41.1)), step(dd, best)));
      best.assign(min(best, dd));
    }
  }
  const colour = uniformArray(BLOOMS).setName('procBloom')
    .element(floor(pick.mul(BLOOMS.length)).min(BLOOMS.length - 1).toInt()).xyz;
  // A disc's edge anti-aliased over one pixel, in units of its own radius.
  const aa = px.div(cell.mul(fill));
  const inside = float(1).sub(smoothstep(float(1).sub(aa), float(1).add(aa), best));
  // Lighter at the heart than at the edge, so two heads of one colour touching still read as two.
  const tone = mix(U.flower2.x.mul(0.5).add(1), float(1).sub(U.flower2.x), best.min(1).mul(best.min(1)));
  // The lower rim stays leaves: blooms grow on top of a bed, and the steep sliver at its edge is
  // where the plan scatter would stretch them.
  const skirt = smoothstep(U.flower.w, U.flower.w.add(0.25), n.y);
  const base = baseAlbedo.max(vec3(1e-3));
  const green = vec3(foliage(P, n, px, float(0)));
  const crisp = mix(green, colour.mul(tone).div(base), inside.mul(skirt));
  const avg = mix(green, bloomMean.div(base), U.flower2.y.mul(skirt));
  return mix(avg, crisp, visible(cell.mul(fill).mul(1.5), px));
}

// The detail layers, over whatever the pattern was.
function detail(uv, aa, seed) {
  if (DETAIL_OFF) return float(1);
  const s = uv.mul(U.detail.y).add(seed.add(31));
  // Lite: the first octave alone, which carries 57% of the fbm and all of what reads as a stain at
  // play zoom, and no grain.
  if (LITE) return float(1).sub(U.detail.x.mul(smoothstep(0.5, 0.78, vnoise(s))));
  const fbm = vnoise(s).mul(0.57).add(vnoise(s.mul(2.03).add(17.1)).mul(0.29)).add(vnoise(s.mul(4.1).add(5.3)).mul(0.14));
  const stain = float(1).sub(U.detail.x.mul(smoothstep(0.5, 0.78, fbm)));
  const grainCell = float(1).div(U.detail.w.max(1));
  const g = vnoise(uv.mul(U.detail.w)).sub(0.5).mul(U.detail.z).mul(visible(grainCell, max(aa.x, aa.y)));
  return stain.mul(g.add(1));
}

// A real branch, so a wall pays for one pattern and not every pattern: the id is constant across
// a face, so neighbouring pixels agree and the branch costs nothing on a GPU. Registers are another
// matter (see `SPLIT`), so a tagged mesh gets a chain of only its own ids.
const PATTERNS = [
  [MAT.BRICK, brick], [MAT.CONCRETE, concrete], [MAT.CAST, cast], [MAT.ASHLAR, ashlar],
  [MAT.STUCCO, stucco], [MAT.PANEL, cladding], [MAT.ROOF, roof], [MAT.PAVING, paving],
  [MAT.LAWN, lawn], [MAT.ASPHALT, asphalt], [MAT.TILE, tile], [MAT.SEAM, seam], [MAT.SHINGLE, shingle],
];
const patternFns = new Map();
/** The id-switched pattern for a set of ids (null: all of them), one `Fn` per distinct set. */
function patternFor(ids) {
  const key = ids ? ids.join('_') : 'all';
  if (patternFns.has(key)) return patternFns.get(key);
  const use = PATTERNS.filter(([mid]) => !ids || ids.includes(mid));
  const fn = Fn(([id, uv, aa, seed]) => {
    const out = float(1).toVar();
    let chain = null;
    for (const [mid, paint] of use) {
      const body = () => { out.assign(paint(uv, aa, seed)); };
      chain = chain ? chain.ElseIf(id.equal(mid), body) : If(id.equal(mid), body);
    }
    return out;
  });
  patternFns.set(key, fn);
  return fn;
}

/** The ids a geometry's tag names, or null for an untagged one (the full shader). */
function taggedIds(geometry) {
  const name = geometry && Object.keys(geometry.attributes).find((k) => k.startsWith(SET_PREFIX));
  if (name === undefined || name === null) return null;
  return name.slice(SET_PREFIX.length).split('_').filter(Boolean).map(Number);
}

/**
 * Mark every patterned geometry under `root` with the ids it wears (see `SPLIT`). Must run before
 * the first draw of what it tags: WebGPURenderer reads a render object's cache key once, and only
 * reads it again when the material's version moves.
 */
export function tagProcSets(root) {
  if (!SPLIT || PROCMAT_CLASSIC || TRI_BLEND) return 0;
  let tagged = 0;
  root.traverse((obj) => {
    const geo = obj.geometry;
    const attr = geo?.attributes?.aMat;
    if (!attr || taggedIds(geo)) return;
    const ids = new Set();
    for (let i = 0; i < attr.count; i++) {
      ids.add(Math.round(attr.getX(i)));
      ids.add(Math.round(attr.getY(i)));
    }
    ids.delete(MAT.NONE);
    geo.setAttribute(`${SET_PREFIX}${[...ids].sort((a, b) => a - b).join('_')}`, new THREE.BufferAttribute(new Float32Array(1), 1));
    tagged += 1;
  });
  return tagged;
}

/**
 * Take a geometry's tag off, so it compiles the full shader again: Edit mode calls this before it
 * writes an id the tag may not hold. The version bump is what makes three re-read the key.
 */
export function untagProcSet(mesh) {
  const geo = mesh?.geometry;
  if (!geo) return;
  let had = false;
  for (const k of Object.keys(geo.attributes)) if (k.startsWith(SET_PREFIX)) { geo.deleteAttribute(k); had = true; }
  if (!had) return;
  for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (m) m.needsUpdate = true;
}

/**
 * The factor on the diffuse colour, for `material.surfaces` (util/gpumaterial.js). Reads the
 * geometry's own position — un-animated, so the courses ride up with the wall during the entrance
 * wave instead of sliding over it — which is world space on the merged static meshes. Anything
 * that moves would want its object-space position here instead, which is what `positionGeometry`
 * already is for a mesh with a transform of its own.
 */
export function procNodes(builder) {
  // A mesh with no `aMat` has nothing to say: draw its colour untouched and compile no pattern at
  // all. three builds a material per geometry layout, so this decides per mesh, and it keeps
  // `attribute()` from warning about the missing attribute on every prop that shares the material.
  if (builder?.geometry && !builder.geometry.hasAttribute('aMat')) return vec3(1);
  // Tagged with no ids at all: every part is on "None", so there is nothing to draw either.
  const ids = taggedIds(builder?.geometry);
  if (ids && !ids.length) return vec3(1);
  const has = (mid) => !ids || ids.includes(mid);
  const pattern = patternFor(ids);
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
  const dP = fwidth(P);
  const pxP = max(dP.x, max(dP.y, dP.z)).toVar();
  const leafy = id.equal(MAT.FOLIAGE);
  const flowery = id.equal(MAT.FLOWER);
  const pick = () => {
    const isX = step(max(ax.y, ax.z), ax.x);
    const isY = float(1).sub(isX).mul(step(ax.z, ax.y));
    const isZ = float(1).sub(isX).sub(isY);
    return P.zy.mul(isX).add(P.xz.mul(isY)).add(P.xy.mul(isZ));
  };
  // A pitched roof is mapped onto its own plane: x along the eaves, y down the fall line in true
  // slope length (a horizontal step h down the fall line is h / n.y of roof), so courses run
  // level and seams run straight down whatever the pitch. The faces are flat-shaded and
  // non-indexed, so the normal is constant across each one.
  const onPlane = () => {
    const nh = n.xz.div(n.xz.length().max(1e-4));
    return vec2(dot(P.xz, vec2(nh.y.negate(), nh.x)), dot(P.xz, nh).div(n.y.max(0.2)));
  };
  let factor;
  if (!TRI_BLEND) {
    const uv = mix(pick(), onPlane(), step(SLOPED - 0.5, id).mul(step(id, SLOPED_LAST + 0.5))).toVar();
    const aa = fwidth(uv).toVar();
    // Behind the id, so a part on "None" — most of a prop mesh — skips the detail noise as well as
    // the pattern. The derivatives stay outside: WGSL wants them in uniform control flow.
    factor = vec3(1).toVar();
    // Only the branches this mesh's ids can reach (all of them when it is untagged).
    const branches = [];
    if (has(MAT.FOLIAGE)) branches.push([leafy, () => { factor.assign(vec3(foliage(P, n, pxP, seed))); }]);
    if (has(MAT.FLOWER)) branches.push([flowery, () => { factor.assign(flowers(P, n, pxP)); }]);
    if (PATTERNS.some(([mid]) => has(mid))) {
      branches.push([id.greaterThan(0.5),
        () => { factor.assign(vec3(pattern(id, uv, aa, seed).mul(detail(uv, aa, seed)))); }]);
    }
    let chain = null;
    for (const [cond, body] of branches) chain = chain ? chain.ElseIf(cond, body) : If(cond, body);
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
    factor = vec3(1).toVar();
    If(leafy, () => { factor.assign(vec3(foliage(P, n, pxP, seed))); })
      .ElseIf(flowery, () => { factor.assign(flowers(P, n, pxP)); })
      .ElseIf(id.greaterThan(0.5), () => {
        factor.assign(vec3(one(uvX, aaX).mul(w.x).add(one(uvY, aaY).mul(w.y)).add(one(uvZ, aaZ).mul(w.z))));
      });
  }
  // The material's own colour, as a factor on the baked one (`surfaces` multiply). Named and made
  // per build, as the paint's finish tables are (util/gpupaint.js), so two builds compile the same
  // source.
  const tint = uniformArray(TINT).setName('procTint').element(id.toInt()).toVar();
  const recolour = mix(vec3(1), tint.xyz.div(baseAlbedo.max(vec3(1e-3))), tint.w);
  // A part with no material on this face draws its vertex colour untouched.
  return mix(vec3(1), recolour.mul(factor), step(0.5, id));
}

/** A ground part, top-only: `id` on its up-facing faces, its sides plain. Off under `?matground=classic`. */
export function groundMat(geo, id) {
  const off = id === MAT.ASPHALT ? MATROAD_CLASSIC : GROUNDMAT_CLASSIC;
  return stampMat(geo, { top: off ? MAT.NONE : id });
}

/** Put the procedural layer on a `propMaterial()` (node materials only; a no-op on WebGL). */
export function patchProc(material) {
  if (PROCMAT_CLASSIC || !material.isNodeMaterial) return material;
  // Once: `propMaterial()` has usually put it on already, and a builder that patches its own
  // material as well would otherwise multiply the pattern in twice.
  if (material.surfaces?.some((s) => String(s.key).startsWith('procmat'))) return material;
  material.surfaces = [...(material.surfaces ?? []), {
    key: `procmat${TRI_BLEND ? ':blend' : ''}${LITE ? ':lite' : ''}`,
    paint: (builder) => procNodes(builder),
  }];
  return material;
}


/**
 * The layer's live numbers as plain arrays, for tools that draw the city somewhere else
 * (tools/exportscene.mjs, for the native Metal spike): every packed vec4 lever, the per-id tints,
 * the bloom palette and its mean, and whether this page compiled the lite tier.
 */
export function procState() {
  const vec = (v) => [v.x, v.y, v.z, v.w];
  return {
    lite: LITE,
    detailOff: DETAIL_OFF,
    uniforms: Object.fromEntries(Object.entries(U).map(([k, u]) => [k, vec(u.value)])),
    tint: TINT.map(vec),
    blooms: BLOOMS.map(vec),
    bloomMean: [bloomMean.value.x, bloomMean.value.y, bloomMean.value.z],
  };
}
