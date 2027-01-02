import * as THREE from 'three';
import { uniform } from 'three/tsl';
import { GPU, gpuMaterials } from './gpu.js';
import { bindPropNodes, PropLambertNodeMaterial } from './gpumaterial.js';
import { bindPaint, PaintNodeMaterial } from './gpupaint.js';
import { createCloudNodes } from './gpuclouds.js';
import { createPaving } from './gpupaving.js';
import { createSnowNodes } from './gpusnow.js';
import { createTrailNodes } from './gputrail.js';
import { MATPROPS_CLASSIC, patchProc } from '../city/procmat.js';
import { PALETTE, plazaLook } from '../palette.js';
import {
  PITCH, HALF_SPAN_X, HALF_SPAN_Z, HALF_ROAD, HALF_ARTERIAL, GRID_I, GRID_J, LANE_TO_KERB, isArterialX, isArterialZ, RIVER_EXTRA,
  riverMidZ, riverRow, isUnsignalised, isSegmentClosed, lineX, lineZ,
} from '../city/grid.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * The Euler order every body in the game poses with, and it is not the default.
 *
 * Everything that leans writes `rotation.set(roll, yaw, pitch, BODY_EULER_ORDER)`. Three composes
 * the default 'XYZ' as Rx·Ry·Rz, which puts the roll *outside* the yaw and so turns it about the
 * **world** X axis — which is the body's own long axis only when it happens to be heading east.
 * Drive north or south and the roll renders as pitch and the lean vanishes; drive west and it
 * leans the wrong way. 'YXZ' is Ry·Rx·Rz: yaw first, roll about the body, the same lean at every
 * heading.
 *
 * The two orders agree *exactly* at yaw 0, which is why this survived so long — and why the
 * passing lab, whose road runs due east, showed a lane-change bank that the game did not.
 * `tools/probe.mjs` asserts the constant reaches every body that leans.
 */
export const BODY_EULER_ORDER = 'YXZ';

/**
 * Put a light on every layer, so every pass that renders the city counts it.
 *
 * **This is a performance call, and a large one.** Three collects a render's lights during the
 * same layer-tested walk that collects its meshes, so the AO prepass (`camera.layers.set(AO_LAYER)`)
 * and the bloom pass (`BLOOM_LAYER`) each saw *no* lights at all, and the main render then saw the
 * sun, the fill and the siren lamps again. All three share one render state, and its light setup
 * bumps a version number whenever the set of lights differs from the last render's — so the
 * version moved twice a frame, and every lit material in the main render failed its
 * `lightsStateVersion` check and went back through `getProgram`: rebuild the parameters, build the
 * cache-key string, look it up, find the program it already had. About **100 of those a frame**,
 * measured, and ~2.6 ms of JS on a desktop core (~45% of setProgram time) for no change at all.
 *
 * Nothing in either prepass is lit (depth materials and `unlitMaterial` copies), so counting the
 * lights there changes no pixel; both passes hold `shadowMap.autoUpdate` off, so the sun's
 * shadow map is not drawn twice either. Any new light in the main scene wants this call, or the
 * churn comes back — silently, since the picture is identical either way.
 */
export function countInEveryPass(light) {
  light.layers.enableAll();
  return light;
}

/**
 * Normalizes a geometry into the form the whole project agrees on:
 *   - non-indexed, so computeVertexNormals() yields genuinely flat facets
 *   - a baked `color` attribute instead of a per-instance material
 *   - no uv/tangent attributes, which merge cleanly only when every input has them
 *
 * Baking colour into vertices is what lets hundreds of props collapse into a single merged
 * mesh sharing one material — the alternative (a material per tree) is both slower and
 * fiddlier to vary.
 */
export function bakeColor(geometry, colorInput) {
  // Converted here rather than left to `bakeColors`, which would otherwise do it a second time and
  // strand the first copy.
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  const c = colorInput instanceof THREE.Color ? colorInput : new THREE.Color(colorInput);
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  return bakeColors(geo, colors);
}

/**
 * The same, with a colour already written per vertex — for geometry that wants a *gradient* rather
 * than a flat fill.
 *
 * This works, and is worth writing down because it looks like it shouldn't: every mesh in this
 * project is `flatShading: true`, and the obvious expectation is that a flat-shaded surface takes
 * one colour per face. It does not. `FLAT_SHADED` only reaches the *normal*, which Three derives
 * from a screen-space derivative of the view position; `vColor` stays an ordinary interpolated
 * varying either way. So a gradient across a triangle costs nothing but the numbers — no extra
 * vertices, no second material, no texture. The window reflections in `city/buildings.js` are
 * built entirely out of that.
 */
export function bakeColors(geometry, colors) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;

  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  return geo;
}

/**
 * Randomly displace every vertex — turns a regular solid into something hand-chiselled.
 *
 * Displacement is keyed by *position*, not by vertex index. Three's polyhedron geometries
 * (Icosahedron and friends) are non-indexed: every triangle carries its own copy of each corner.
 * Offsetting those copies independently pulls the shared corners apart and tears visible holes in
 * what should be a closed surface — which is exactly what the tree canopies were doing.
 */
export function jitterVertices(geometry, rng, amount) {
  const pos = geometry.attributes.position;
  const offsets = new Map();
  const key = (x, y, z) => `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const id = key(x, y, z);

    let offset = offsets.get(id);
    if (!offset) {
      offset = [rng.jitter(amount), rng.jitter(amount), rng.jitter(amount)];
      offsets.set(id, offset);
    }
    pos.setXYZ(i, x + offset[0], y + offset[1], z + offset[2]);
  }

  pos.needsUpdate = true;
  return geometry;
}

/**
 * Deterministic 0..1 hash of a ground position — the entrance animation's per-object jitter.
 *
 * A hash of the anchor rather than a draw from the generator's rng on purpose: stamping entry
 * anchors must not spend a draw, or adding the animation would reshuffle every building and tree
 * it animates. Same construction as the classic GLSL one-liner, so it needs no state.
 */
export function hash01(x, z) {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Stamp every vertex of a geometry with its object's entrance anchor: `aEntry = (cx, cz, rand)`.
 *
 * This is what lets the city-entrance animation (game/cityentry.js) grow whole buildings and
 * trees out of a single merged mesh: the merge erases object identity, so the identity rides in
 * a vertex attribute instead. `cx/cz` is the point the object scales out of, `rand` its share of
 * the per-object delay jitter. Call it *after* `bakeColor`/`bakeColors` — those strip every
 * attribute they don't know about.
 */
export function stampEntry(geometry, cx, cz, rand) {
  const count = geometry.attributes.position.count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    data[i * 3] = cx;
    data[i * 3 + 1] = cz;
    data[i * 3 + 2] = rand;
  }
  geometry.setAttribute('aEntry', new THREE.BufferAttribute(data, 3));
  return geometry;
}

/**
 * The one shared uniform bag every AO-lit material reads.
 *
 * `game/ssao.js` writes the texture and the texel size into it once, and every patched material
 * is handed these *same uniform objects* rather than copies — so one write reaches all of them.
 * Three reads `.value` at draw time, which is what makes that work.
 */
export const AO_UNIFORMS = {
  tAmbientOcclusion: { value: null },
  uAOTexel: { value: new THREE.Vector2(1, 1) },
};

/**
 * The shadow tint — the one lighting control in here that is **not** behind a build-time flag.
 *
 * It is part of the shipped look rather than an opt-in mode (`SHADOW_TINT` below), so there is
 * nothing to gate: `propMaterial()` patches unconditionally. It would not deserve a flag either
 * way — unlike AO it costs no texture fetch, only a dot product and a
 * mix, and at amount 0 that mix is against 1.0 and the frame comes out bit-identical to an
 * unpatched one.
 *
 * `uShadowColor` is stored **pre-scaled** by `clamp(1 / luminance, 0.5, 3)` — see
 * `setShadowTint()` for why the clamp is load-bearing.
 */
export const SHADOW_UNIFORMS = {
  uShadowColor: { value: new THREE.Color(1, 1, 1) },
  uShadowTint: { value: 0 },
};
// The same two values as nodes, for the WebGPU materials: the colour by reference, the amount
// read each render, so `setShadowTint` below reaches both renderers' materials unchanged.
if (GPU) {
  bindPropNodes({
    shadowColor: uniform(SHADOW_UNIFORMS.uShadowColor.value),
    shadowTint: uniform(0).onRenderUpdate(() => SHADOW_UNIFORMS.uShadowTint.value),
  });
}

/**
 * How far the shade is pushed toward `PALETTE.shadowTint` in the shipped game.
 *
 * 0.65 rather than the full push: at 1.0 the shade takes the tint's hue outright and the city reads
 * as lit by two coloured lamps, which loses the *material* of what is in shadow — a red brick wall
 * and a grey one go the same blue. Two thirds keeps each surface's own hue legible underneath while
 * still opening a clear warm/cool split between what the sun reaches and what it doesn't.
 */
export const SHADOW_TINT = 0.65;

const shadowTintState = { color: PALETTE.shadowTint, amount: SHADOW_TINT };

/**
 * Point the shade at a colour, and say how far to push it.
 *
 * The gain is the whole subtlety. The tint is applied as `uShadowColor * indirectLuminance`, so a
 * colour has to be normalised or a dark pick would double as a brightness cut — and normalising by
 * luminance alone explodes on a saturated one: pure blue has a luminance of 0.0722, so 1/luma is
 * 13.8 and the shade comes back as a blue three times brighter than the sunlit faces beside it.
 * Clamped to 3 it saturates instead of blowing out; clamped at the bottom to 0.5 so a near-white
 * pick cannot silently darken either.
 *
 * @param color   any THREE.Color input — the hex string the panel's colour well produces.
 * @param amount  0 leaves the frame exactly as it was, 1 is the full push.
 */
export function setShadowTint({ color = shadowTintState.color, amount = shadowTintState.amount } = {}) {
  shadowTintState.color = color;
  shadowTintState.amount = amount;
  const picked = new THREE.Color(color);
  const luma = picked.r * 0.2126 + picked.g * 0.7152 + picked.b * 0.0722;
  const gain = THREE.MathUtils.clamp(1 / Math.max(luma, 1e-4), 0.5, 3);
  SHADOW_UNIFORMS.uShadowColor.value.copy(picked).multiplyScalar(gain);
  SHADOW_UNIFORMS.uShadowTint.value = amount;
}

/** What the panel opens on. */
export function shadowTint() {
  return { ...shadowTintState };
}

// Seed the uniforms from those defaults. Needed because the bag above is declared with the neutral
// values — nothing else calls this at boot, so without it the shipped default would be "off" and
// the panel would open reading 0.65 over a frame that had none of it.
setShadowTint();

let aoEnabled = false;
let cloudsEnabled = false;
let painterlyEnabled = false;

/** Prototype: TF2-style painted surfaces (`?painterly`). Build-time, like the other looks. */
export function setPainterly(enabled) {
  painterlyEnabled = enabled;
}

/**
 * A colour kept as the sRGB numbers it was written in. `new THREE.Color(hex)` linearises (colour
 * management is on), and the road paint mixes in display space, where the paint pass runs.
 */
export function displayColor(hex, out = new THREE.Color()) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return out.setRGB(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, THREE.LinearSRGBColorSpace);
}

function roadPaintTexture() {
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export const PAINT_UNIFORMS = {
  // TF2's rule (Mitchell et al., NPAR 2007): shadows go cool, and the *terminator* is reddened and
  // more saturated. Our faces are flat, so the only light-to-shade transition we have is the soft
  // edge of a cast shadow (and faces at grazing sun) — that is where the red goes. The shade core is
  // left to the existing cool tint.
  uEdgeTint: { value: new THREE.Color(1.28, 0.9, 0.8) },
  uEdge: { value: 0 },          // off for the streets-only look (0.8 was the red-edge prototype)
  uEdgeSat: { value: 0.4 },
  uHeightGrad: { value: 0 },    // how much darker a wall is at its foot (0.4 in the earlier round; off for streets-only)
  uHeightSpan: { value: 10 },   // world units over which the foot fades up to full brightness
  // Painted brush tiles (game/brushtiles.js), projected in world space off each flat face's normal.
  tBrushWall: { value: null },
  tBrushGround: { value: null },
  tBrushRoad: { value: null },
  uRoadGrid: { value: new THREE.Vector3(HALF_SPAN_X, HALF_SPAN_Z, PITCH) }, // where the street centrelines are
  // The z lines are not evenly spaced: everything south of the river's centreline (x) sits a
  // further y south (`gridZ` in grid.js), so the shader takes that back off before it snaps.
  uRiverZ: { value: new THREE.Vector2(-1e9, RIVER_EXTRA / 2) },
  uRoadArt: { value: new THREE.Vector4(0, 0, HALF_ROAD, HALF_ARTERIAL) }, // arterial lines as bitmasks (j, i), then the two half-widths
  uRoadTile: { value: 12 },     // a bigger repeat on the road: it is the largest flat surface on screen
  uRoadAmt: { value: 0 },       // value-and-hue swing of a road stroke: 0.5 under `?roadstrokes=classic`, off by default
  uLawnAmt: { value: 0 },       // lawn strokes (0.7 earlier; off for streets-only)
  uRoadMaskScale: { value: 16 }, // world units per cell of the fade mask's coarser octave
  uRoadMaskLo: { value: 0.38 },  // mask value where the strokes are fully gone…
  uRoadMaskHi: { value: 0.58 },  // …and where they are at full strength
  // The one paved junction: its box laid in brick between its four kerb lines. rgb is the brick's
  // albedo over the asphalt's (a ratio, so the lighting stays the road's), w how much of it — 0 is
  // a plain asphalt box. See `setJunctionPaving`.
  uJunctionTint: { value: new THREE.Vector4(1, 1, 1, 0) },
  uJunctionEdge: { value: new THREE.Vector4(1, 1, 1, 0.5) }, // the border course's ratio, then its width
  uJunctionBand: { value: new THREE.Vector4(1, 1, 1, 0.18) }, // the kerb-stone band outside it, the same way
  uJunctionStyle: { value: 1 },                              // 0: the first plaza's flat border; 1: band + soldier course
  uJunctionMortar: { value: new THREE.Vector3(1, 1, 1) },    // the joints' ratio
  uJunctionAt: { value: new THREE.Vector2(-99, -99) },       // which junction, as (i, j)
  uJunctionBrick: { value: new THREE.Vector3(0.9, 0.45, 0.07) }, // brick length, width, joint, world units
  // The asphalt's own colour variation (`setRoadTexture`): x the swing of its broad light and
  // dark, y the soft mottle, z unused (it was the lane wear), w the city's offset into the hashes.
  uRoadTex: { value: new THREE.Vector4(0, 0, 0, 0) },
  uRoadTexFine: { value: new THREE.Vector2(0, 0) }, // x the oil stains, y the grain
  uRoadTexPixel: { value: new THREE.Vector2(0, 0.1) }, // the pixel street: x its texel in world units (0 is the smooth road), y the palette's step
  // The levers of the street texture section of the panel (tuneRoadTexture). Tune: x the tone
  // patches' size, y how warm the pale ones lean, z half the width of the shoulder between pale
  // and dark, w the light bias. Detail: x the share of cells with a stain, y and z unused (they were
  // the cracks, removed 2026-11-25), w the share of texels speckled each way.
  uRoadTexTune: { value: new THREE.Vector4(1, 0.35, 0.12, 0.25) },
  uRoadTexDetail: { value: new THREE.Vector4(0.08, 1, 0, 0.04) },  // y = texture opacity
  uRoadTexGrid: { value: new THREE.Vector3(GRID_I, GRID_J, LANE_TO_KERB) }, // the last real line each way, then kerb to lane centre
  // The hand-painted road (game/roadpaint.js): a world-space splat map the brush paints into, read
  // at the pixel street's texel centres. Box: x, z of its corner, then 1/width, 1/height in world
  // units. Amount: how hard each channel lands (dark, light, warm, cool); all four 0 skips the read.
  // One texture object for the life of the page: game/roadpaint.js resizes it in place before the
  // first frame rather than swapping it, so the node path's texture() keeps pointing at it.
  tRoadPaint: { value: roadPaintTexture() },
  uRoadPaintBox: { value: new THREE.Vector4(0, 0, 1, 1) },
  uRoadPaintAmt: { value: new THREE.Vector4(0, 0, 0, 0) },
  // Each channel's colour, display-space sRGB: a full-strength stroke turns the road's albedo into
  // it, and the lighting stays the road's (game/roadpaint.js, PAINT_CHANNEL_DEFAULTS).
  uRoadPaintC0: { value: displayColor('#2a2c31') },
  uRoadPaintC1: { value: displayColor('#b8b3a8') },
  uRoadPaintC2: { value: displayColor('#8a5a3c') },
  uRoadPaintC3: { value: displayColor('#4f6c94') },
  // The road paint's albedo view (⚙️ Road paint > No lighting): 1 swaps the lit ground for its bare
  // colour before the paint pass multiplies it, so a stroke can be judged without sun or shadow.
  uAlbedoView: { value: 0 },
  // The road paint's asphalt colour (setAsphaltColor): the palette's asphalt as display sRGB, and
  // the ratio that turns it into the chosen colour (1,1,1 is the palette's own).
  uAsphaltRef: { value: displayColor(PALETTE.asphalt) },
  uAsphaltTint: { value: new THREE.Color(1, 1, 1) },
  uBrushTile: { value: 8 },     // world units per tile repeat
  uBrushAmt: { value: 0.7 },   // value swing of a stroke (0.22 was invisible at play zoom)
};

/** Hand the baked brush tiles to every painterly material. */
export function setPaintBrushes(wall, ground, road) {
  PAINT_UNIFORMS.tBrushWall.value = wall;
  PAINT_UNIFORMS.tBrushGround.value = ground;
  PAINT_UNIFORMS.tBrushRoad.value = road;
  // The arterials are the layout's call (grid.js is told at createLayout), so read them now.
  let x = 0, z = 0;
  for (let j = 0; j <= GRID_J; j++) if (isArterialX(j)) x += 2 ** j;
  for (let i = 0; i <= GRID_I; i++) if (isArterialZ(i)) z += 2 ** i;
  PAINT_UNIFORMS.uRoadArt.value.x = x;
  PAINT_UNIFORMS.uRoadArt.value.y = z;
  const mid = riverMidZ();
  PAINT_UNIFORMS.uRiverZ.value.set(mid ?? -1e9, mid === null ? RIVER_EXTRA / 2 : RIVER_EXTRA);
}

/**
 * The painted strokes along the streets, off by default (Tyler, 2026-10-25: "toggle off the street
 * streaks"); `?roadstrokes=classic` puts them back at their old 0.5. At 0 the shader skips the fade
 * mask's two noises and both road-tile reads, so the plaza is all that is left of the road path.
 */
export function setRoadStrokes(on) {
  PAINT_UNIFORMS.uRoadAmt.value = on ? 0.5 : 0;
}

/**
 * The one paved junction (`?roads=classic` turns it off, with the palette's road colours). One
 * junction box — the square the four kerb lines leave in the middle of a crossing — is laid in
 * paving inside a frame, a single plaza for the eye to land on. It was every junction
 * first, in plain setts, and Tyler's read was the honest one: a weird grid, not pavers, and far too
 * many of them (the boxes are 9 units square against 12-unit blocks, so a paved box at every
 * crossing is a checkerboard). Hence one, and bricks that are laid: running bond, each brick its own
 * shade, mortar paler than the brick.
 *
 * It was red brick with a faint border at first, and that clashed: red is the town's commonest wall
 * (`brick`) and the basketball court's surface, so a red square beside a red building read as one
 * smear, and with no edge to it the plaza stopped where its colour did. Now the field is charcoal
 * setts inside a band of kerb stone and a soldier course — one unit laid end-on to the edge — and
 * `?plaza=` swaps the colours (`PLAZA_LOOKS` in palette.js; `classic` is the red brick).
 *
 * Applied in the ground's paint pass as a ratio over the lit asphalt, which keeps the road's own
 * lighting, shadows and wet look; the ratio is taken in display space because that is the space
 * `gl_FragColor` is in by the time the paint pass runs (`<colorspace_fragment>` comes before
 * `<fog_fragment>`).
 *
 * Which junction: a full four-way crossing of two side streets — signalised, every arm open, off
 * the river's two banks — so it has a crosswalk on every side and reads as a square rather than as a
 * stretch of main road. This picks the one nearest the middle of the map, read after the layout
 * exists like the arterials in `setPaintBrushes`; `placeJunctionPaving` then moves it to a random
 * one the camera can see once the city stands. The middle one is what `?plazaspot=classic` keeps,
 * and it was the same square every run: the garage is drawn toward the middle too, so in most
 * cities the plaza sat beside it (Tyler, 2026-10-25: "it should just randomly render in different
 * places").
 */
export function setJunctionPaving(on) {
  const srgb = (hex) => {
    const c = new THREE.Color();
    c.setHex(parseInt((PALETTE[hex] ?? hex).slice(1), 16), THREE.SRGBColorSpace);
    return c.getRGB(new THREE.Color(), THREE.SRGBColorSpace);
  };
  const road = srgb('asphalt');
  const ratio = (c) => [c.r / road.r, c.g / road.g, c.b / road.b];
  const look = plazaLook();
  PAINT_UNIFORMS.uJunctionTint.value.set(...ratio(srgb(look.field)), on ? 1 : 0);
  // A soldier course is one unit laid end-on, so it is a brick length deep; the classic border was a
  // flat 0.5 band of one colour.
  PAINT_UNIFORMS.uJunctionEdge.value.set(...ratio(srgb(look.soldier)),
    look.style ? PAINT_UNIFORMS.uJunctionBrick.value.x : 0.5);
  PAINT_UNIFORMS.uJunctionBand.value.set(...ratio(srgb(look.band)), PAINT_UNIFORMS.uJunctionBand.value.w);
  PAINT_UNIFORMS.uJunctionMortar.value.set(...ratio(srgb(look.mortar)));
  PAINT_UNIFORMS.uJunctionStyle.value = look.style;

  let best = null;
  for (const { i, j } of plazaJunctions()) {
    const d = (i - GRID_I / 2) ** 2 + (j - GRID_J / 2) ** 2;
    if (!best || d < best.d) best = { i, j, d };
  }
  PAINT_UNIFORMS.uJunctionAt.value.set(best?.i ?? -99, best?.j ?? -99);
  return best;
}

/** Every junction the plaza may take: a signalised side-street four-way, every arm open, off the banks. */
export function plazaJunctions() {
  const out = [];
  const row = riverRow();
  for (let i = 1; i < GRID_I; i++) {
    for (let j = 1; j < GRID_J; j++) {
      if (isUnsignalised(i, j) || isArterialX(j) || isArterialZ(i)) continue;
      if (row !== null && (j === row || j === row + 1)) continue;
      if ([0, 1, 2, 3].some((d) => isSegmentClosed(i, j, d))) continue;
      out.push({ i, j });
    }
  }
  return out;
}

/**
 * Move the plaza to a random qualifying junction, drawn off the city's own stream so a pinned
 * `?seed=` keeps its square. Prefers junctions whose whole box `visible(x, z)` passes at its centre
 * and four corners: a paved square half behind a tower is a smudge, the way the asphalt patches
 * were. Called once the city's occluders exist (main.js). Does nothing while the paving is off.
 */
export function placeJunctionPaving(rng, visible = () => true) {
  if (PAINT_UNIFORMS.uJunctionTint.value.w === 0) return null;
  const r = HALF_ROAD;
  const scored = plazaJunctions().map((at) => ({
    ...at,
    seen: [[0, 0], [r, r], [-r, r], [r, -r], [-r, -r]]
      .filter(([dx, dz]) => visible(lineX(at.i) + dx, lineZ(at.j) + dz)).length,
  }));
  if (!scored.length) return null;
  // The best-seen ones, which is every whole box in 19 cities of 20; in the twentieth no box is
  // wholly clear, and the least-hidden beats falling back on the middle one regardless.
  const top = Math.max(...scored.map((c) => c.seen));
  const pick = rng.pick(scored.filter((c) => c.seen === top));
  PAINT_UNIFORMS.uJunctionAt.value.set(pick.i, pick.j);
  return pick;
}

/**
 * The asphalt's colour variation (Tyler, 2026-11-23: "It's all one shade of gray ... mostly color /
 * albedo"). Three things, all a ratio over the lit road in the ground's paint pass, so shadows, wet
 * sheen and reflections stay the road's, and all worked out from the grid arithmetic the plaza
 * already does: no texture, no geometry.
 *
 * - **Tone.** The broad light and dark: two octaves of value noise at 31 and 13 units, and a third
 *   at 47 that leans it warm or cool. A function of world position alone, so it has no edge
 *   anywhere. It was **resurfaced runs** first, lengths of 22 to 48 units a street each its own
 *   shade and seamed square across the road, with a junction box taking the road that ran through
 *   it; Tyler read every one of those straight edges as a seam between street meshes (2026-11-23:
 *   "visible seams where street meshes come together"), and the tone stopping dead at the last
 *   real street put another along the coast. Nothing in the broad tone asks which road it is on.
 *   It is pushed toward two plateaus, pale and warm against dark, after Tyler's "some streets are
 *   paved concrete and some are asphalt" (2026-11-23): per street would be the seams again, so it
 *   is patches with a soft shoulder.
 * - **Mottle.** One octave of value noise at 11 units.
 * - **No wear.** Two pale wheel tracks a lane with a dark drip line between them and a dark gutter
 *   shipped through five rounds and came out on 2026-11-23: through the pixel grid Tyler found
 *   they "look pixelated and not quite like tires made them". The stains still cluster on the
 *   drip line, which is all that is left of it.
 * - **Oil stains** (Tyler, 2026-11-23: "Keep going! Ruts, oil stains, some general noise"). One
 *   dark, faintly brown blot at most per 3.2-unit cell, 0.45 to 1.3 across with an edge the grain
 *   chews: about one cell in twelve anywhere on a road, and one in three down a lane's
 *   drip line on the way up to a junction, which is where cars stand and drip.
 * - **Grain.** Two finer octaves, 1.3 and 0.45 units, the second about ten device pixels on a
 *   phone: below that a world-locked noise crawls as the camera pans.
 *
 * `amount` scales all three (`?roadtexamt=`); 0 is the plain road (`?roadtex=classic`).
 */
//
// Cost, tools/gpucost.mjs at 780x1688 on SwiftShader's WebGL, against main: 897 ms to 952 ms a frame,
// +6.2% (the painted strokes it stands where were about a third). It was +4.3% with the runs, wear
// and mottle alone: the stains and the two grain octaves are the other 2%. No texture read.
// Measured again as shipped on 2026-11-25 (pixel grid, tone noise, no wear, no cracks), the same
// tool with renderer=classic against that day's main, two runs each: 630 ms to 682 ms, +8.3%.
// Still not timed on a phone.
// 0.11 of wear ruled a dark comb up to every junction at play zoom while it was the only detail
// on the road; with the stains and the grain breaking it up it reads as ruts, and is 0.13.
//
// `run` went from 0.34 to 0.5 with the two plateaus, for the concrete and asphalt split.
// Roughly doubled on 2026-11-23 (Tyler, of run 0.16, mottle 0.1, wear 0.13, stain 0.3, grain 0.1:
// "Still not enough. Way too subtle."). The stains went from one cell in nine to one in four too.
//
// Every number the look hangs on is a key here and a uniform in the shader, so the panel's Street
// texture section (game/debugpanel.js) can move each one with the game running. The first four
// scale with `amount`; the rest are shapes and densities and do not.
export const ROAD_TEX_DEFAULTS = Object.freeze({
  // Tyler's tuning from the panel, 2026-11-27 (all of it): no tone runs, no away-from-junction
  // stains, the smooth road rather than the pixel grid, the swing sat below the base grey.
  run: 0, mottle: 0.21, stain: 0.09, grain: 0.1,
  patch: 0.2,      // the tone patches' size, as a multiple of the 31, 13 and 47 unit octaves
  warmth: 0.36,    // how far the pale patches lean warm
  shoulder: 0.01,  // half the width of the step between pale and dark: small is a hard edge
  bias: -0.5,      // how far the whole swing sits above the base grey (below, when negative)
  stainDensity: 0,    // the share of 3.2-unit cells with a stain away from a junction
  speckle: 0.02,      // the share of texels that are a single light pixel, and again dark
  texel: 0,           // the pixel street's texel (setRoadPixels); 0 is the smooth road
  step: 0.02,         // the grey ramp's step
});
export const ROAD_TEX = { ...ROAD_TEX_DEFAULTS };
const roadTexApplied = { amount: 0, seed: 0, pixels: true, off: false, opacity: 1 };
export function setRoadTexture(amount = 1, seed = 0) {
  roadTexApplied.amount = Math.max(0, amount);
  const a = roadTexApplied.off ? 0 : roadTexApplied.amount;
  roadTexApplied.seed = seed;
  PAINT_UNIFORMS.uRoadTex.value.set(ROAD_TEX.run * a, ROAD_TEX.mottle * a, 0, (seed % 97) + 0.5);
  PAINT_UNIFORMS.uRoadTexFine.value.set(ROAD_TEX.stain * a, ROAD_TEX.grain * a);
  PAINT_UNIFORMS.uRoadTexTune.value.set(Math.max(0.05, ROAD_TEX.patch), ROAD_TEX.warmth, Math.max(0.005, ROAD_TEX.shoulder), ROAD_TEX.bias);
  PAINT_UNIFORMS.uRoadTexDetail.value.set(ROAD_TEX.stainDensity, roadTexApplied.opacity, 0, ROAD_TEX.speckle);
}

/** The road paint's Street texture box: the texture off (paint and pixel grid stay), and back. */
export function setRoadTextureOn(on) {
  roadTexApplied.off = !on;
  setRoadTexture(roadTexApplied.amount, roadTexApplied.seed);
}
export const roadTextureOn = () => !roadTexApplied.off;
/**
 * The road paint's texture opacity: the whole street texture (tone, mottle, stains, single pixels)
 * faded toward plain asphalt below 1 and pushed past itself above it, ahead of the paint and the
 * grey ramp, so strokes keep their strength and the pixel steps stay. Rides `uRoadTexDetail.y`.
 */
export function setRoadTextureOpacity(v) {
  roadTexApplied.opacity = Math.min(2, Math.max(0, Number(v) || 0));
  PAINT_UNIFORMS.uRoadTexDetail.value.y = roadTexApplied.opacity;
}
export const roadTextureOpacity = () => roadTexApplied.opacity;
/**
 * The road paint's asphalt colour: a live stand-in for PALETTE.asphalt, which is baked into the
 * ground's vertex colours at build time. Null puts the palette's own back. Answers the hex in use.
 */
let asphaltOverride = null;
export function setAsphaltColor(hex) {
  asphaltOverride = hex ? String(hex).toLowerCase() : null;
  const ref = displayColor(PALETTE.asphalt, PAINT_UNIFORMS.uAsphaltRef.value);
  const want = asphaltOverride ? displayColor(asphaltOverride) : ref;
  PAINT_UNIFORMS.uAsphaltTint.value.setRGB(want.r / Math.max(ref.r, 1e-3), want.g / Math.max(ref.g, 1e-3), want.b / Math.max(ref.b, 1e-3), THREE.LinearSRGBColorSpace);
  return asphaltColor();
}
export const asphaltColor = () => asphaltOverride ?? PALETTE.asphalt.toLowerCase();
export const asphaltOverridden = () => asphaltOverride !== null;

/**
 * Move one of ROAD_TEX's levers with the game running (the panel's Street texture section). Only
 * uniforms move, so nothing recompiles. A road switched off by `?roadtex=classic` stays off, and
 * one on `?roadtex=smooth` keeps its texel at 0.
 */
export function tuneRoadTexture(key, value) {
  if (!(key in ROAD_TEX_DEFAULTS) || !Number.isFinite(value)) return;
  ROAD_TEX[key] = value;
  setRoadTexture(roadTexApplied.amount, roadTexApplied.seed);
  if (roadTexApplied.pixels) PAINT_UNIFORMS.uRoadTexPixel.value.set(Math.max(0, ROAD_TEX.texel), Math.max(0.01, ROAD_TEX.step));
}

/**
 * The pixel-art street (Tyler, 2026-11-23: "Can we try something that looks like a pixel art
 * street?"). The same road, read through a grid of world texels: every layer above is sampled at
 * its texel's centre, the value is rounded to a short ramp of greys, the stains get a hard edge,
 * and the grain becomes single light and dark pixels (one texel in twenty-five each way).
 *
 * 0.25 because the grid divides by it: a 9-unit street is 36 texels kerb to kerb, the pitch 84
 * and both half-spans whole numbers, so texel edges land on every kerb line of an ordinary street
 * (an arterial's 10.67 does not divide, and its outer texel is cut). It is 1.9 CSS pixels at play
 * zoom, six device pixels on a phone. The texels are square
 * on the *ground*, so on screen they are the diamonds of a low-resolution texture rather than
 * screen pixels. `texel` 0 is the smooth road (`?roadtex=smooth`).
 */
//
// 0.375 (24 to a street) was the first cut and Tyler found it "a little too big" (2026-11-23), along
// with the stains, cracks and speckle being overdone and the street all dark: so 0.25, 36 to a
// street and still on every kerb line; stains from one cell in four to one in twelve, cracks from
// half the 9-unit cells to a fifth, speckle from one texel in ten each way to one in twenty-five;
// and the runs and the mottle biased light (a run is -0.25 to +0.75 of its swing, not -0.5 to 0.5).
// Then 0.225 (40 to a street) with a grey step of 0.02, Tyler's own from the panel (2026-11-25),
// and 0.15 (60 to a street, still on every kerb line) the next morning, when the cracks came out.
export const ROAD_TEXEL = ROAD_TEX_DEFAULTS.texel;
export function setRoadPixels(texel = ROAD_TEXEL, step = ROAD_TEX_DEFAULTS.step) {
  roadTexApplied.pixels = texel > 0;
  if (texel > 0) { ROAD_TEX.texel = texel; ROAD_TEX.step = step; }
  PAINT_UNIFORMS.uRoadTexPixel.value.set(Math.max(0, texel), step);
}

if (GPU) {
  let paving = null;
  bindPropNodes({ paving: () => (painterlyEnabled ? (paving ??= createPaving(PAINT_UNIFORMS)) : null) });
}

const PAINT_COMMON = /* glsl */ `
uniform vec3 uEdgeTint;
uniform float uEdge;
uniform float uEdgeSat;
uniform float uHeightGrad;
uniform float uHeightSpan;
uniform sampler2D tBrushWall;
uniform sampler2D tBrushGround;
uniform sampler2D tBrushRoad;
uniform vec3 uRoadGrid;
uniform vec2 uRiverZ;
uniform vec4 uRoadArt;
uniform float uRoadTile;
uniform float uRoadAmt;
uniform float uLawnAmt;
uniform float uRoadMaskScale;
uniform float uRoadMaskLo;
uniform float uRoadMaskHi;
uniform vec4 uJunctionTint;
uniform vec4 uJunctionEdge;
uniform vec4 uJunctionBand;
uniform float uJunctionStyle;
uniform vec3 uJunctionMortar;
uniform vec2 uJunctionAt;
uniform vec3 uJunctionBrick;
float paintHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float paintNoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(paintHash(i), paintHash(i + vec2(1.0, 0.0)), f.x),
		mix(paintHash(i + vec2(0.0, 1.0)), paintHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
uniform float uBrushTile;
uniform float uBrushAmt;
uniform vec4 uRoadTex;
uniform vec3 uRoadTexGrid;
uniform vec2 uRoadTexFine;
uniform vec2 uRoadTexPixel;
uniform vec4 uRoadTexTune;
uniform vec4 uRoadTexDetail;
uniform sampler2D tRoadPaint;
uniform vec4 uRoadPaintBox;
uniform vec4 uRoadPaintAmt;
uniform vec3 uRoadPaintC0;
uniform vec3 uRoadPaintC1;
uniform vec3 uRoadPaintC2;
uniform vec3 uRoadPaintC3;
uniform float uAlbedoView;
uniform vec3 uAsphaltRef;
uniform vec3 uAsphaltTint;
// One oil stain a cell at most. lane is how near a drip line this is (0 to 1, already eased off
// away from a junction), chew a noise that roughens the edge. 1 in the blot, 0 outside.
float roadStain(vec2 p, float lane, float chew) {
	vec2 g = p / 3.2;
	vec2 f = fract(g);
	float h = paintHash(floor(g) + uRoadTex.w * 3.1);
	vec2 o = 0.3 + 0.4 * vec2(fract(h * 91.7), fract(h * 513.3));
	float r = 0.07 + 0.13 * fract(h * 7919.0);
	float d = length(f - o) / r + (chew - 0.5) * 0.9;
	return step(1.0 - uRoadTexDetail.x - 0.25 * lane, h) * (1.0 - smoothstep(0.5, 1.0, d));
}
// The broad light and dark of the road: x its value, y its hue, both about -0.5 to 0.5. Value
// noise over the world position and nothing else, so it has no edge anywhere.
vec2 roadTone(vec2 p) {
	vec2 q = p / uRoadTexTune.x;
	float a = paintNoise(q / 31.0 + uRoadTex.w * 1.7);
	float b = paintNoise(q / 13.0 + uRoadTex.w * 2.9 + 40.0);
	float c = paintNoise(q / 47.0 + uRoadTex.w * 0.7 + 90.0);
	// Pushed toward two plateaus, a pale stretch and a dark one with a soft shoulder between, and
	// the pale one leans warm: concrete beside asphalt, without either having an outline.
	float t = smoothstep(0.5 - uRoadTexTune.z, 0.5 + uRoadTexTune.z, a * 0.7 + b * 0.3) - 0.5;
	// 0.7 of warmth took the pale stretches to the pavement's own tan and a block stopped
	// separating from its street; 0.35 leaves them a grey.
	return vec2(t, t * uRoadTexTune.y + (c - 0.5) * 0.6);
}
`;

// Spliced in after SHADOW_LIGHT. The shade ratio is 0 on a fully lit face and 1 in full shade, so
// 4r(1-r) peaks in a shadow's soft edge and is zero on both sides of it.
//
// Compiled in only while uEdge is above 0 (see `paintPlan`): the streets-only look runs it at 0,
// where the whole block is an identity on every lit fragment in the city.
const PAINT_LIGHT = /* glsl */ `
	{
		vec3 pL = vec3(0.2126, 0.7152, 0.0722);
		float pD = dot(reflectedLight.directDiffuse, pL);
		float pI = dot(reflectedLight.indirectDiffuse, pL);
		float pShade = smoothstep(0.45, 1.0, pI / max(pD + pI, 1e-4));
		float pEdge = 4.0 * pShade * (1.0 - pShade) * uEdge;
		vec3 pTint = mix(vec3(1.0), uEdgeTint, pEdge);
		vec3 dd = reflectedLight.directDiffuse * pTint;
		vec3 id = reflectedLight.indirectDiffuse * pTint;
		float dl = dot(dd, pL);
		float il = dot(id, pL);
		reflectedLight.directDiffuse = max(mix(vec3(dl), dd, 1.0 + uEdgeSat * pEdge), 0.0);
		reflectedLight.indirectDiffuse = max(mix(vec3(il), id, 1.0 + uEdgeSat * pEdge), 0.0);
	}
`;

// The height fade (walls darker at their foot), then the brush tiles. PAINT_KIND is per material:
// 0 none, 1 buildings (walls and roofs), 2 ground (lawns get the ground tile, everything else up-facing
// — the road, kerbs, pavement — gets the road tile, held off the bright lane paint).
//
// **A define, not a uniform** (perf pass, 2026-10-18). As a uniform every prop in the city carried
// the whole road path — two value noises, three tile reads and the junction arithmetic — behind a
// test it failed, and a GPU that does not branch (SwiftShader measures it at a third of the frame)
// pays for all of it. Compiled per kind, a building's shader has none of it and the ground's has
// no wall path. Same pixels either way; `paintPlan` is the switch.
const PAINT_FRAGMENT = /* glsl */ `
	{
		if (uAlbedoView > 0.5) gl_FragColor.rgb = linearToOutputTexel(vec4(diffuseColor.rgb, 1.0)).rgb;
		vec3 pN = normalize(inverseTransformDirection(normal, viewMatrix));
		vec3 an = abs(pN);
		float wall = 1.0 - an.y;
#ifdef PAINT_FOOT
		float h = smoothstep(0.0, uHeightSpan, vPaintWorld.y);
		gl_FragColor.rgb *= mix(1.0 - uHeightGrad * wall, 1.0, h);
#endif
		if (PAINT_KIND > 0.5) {
			float b = 0.0;
			if (an.y > 0.7) {
				vec3 c = gl_FragColor.rgb;
				float grassy = smoothstep(0.015, 0.06, c.g - max(c.r, c.b));
				float k = PAINT_KIND > 1.5 ? grassy * uLawnAmt / max(uBrushAmt, 1e-3) : 1.0;
				// k is 0 on every ground fragment while the lawn strokes are dialled off (uLawnAmt),
				// so the read is skipped there rather than multiplied away.
				b = k != 0.0 ? (texture2D(tBrushGround, vPaintWorld.xz / uBrushTile).r - 0.5) * k : 0.0;
				if (PAINT_KIND > 1.5) {
					// The road tile is coloured: each stroke is a hair red or a hair blue as well as
					// lighter or darker, so the swing is per channel rather than one scalar.
					float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
					// The fade mask: two octaves of value noise, so the strokes come and go in soft
					// patches tens of units across and the 12-unit repeat never lines up with itself
					// down a whole street. (The ground brush tile read at a big scale was tried first:
					// its strokes survive the magnification and the patches came out as streaks.)
					//
					// Worked out first, with the lawn and lane-paint holds, because where any of them
					// is zero the stroke multiplies by exactly 1 — and that is about half the ground on
					// screen. The two road-tile reads and the junction arithmetic below are skipped
					// there rather than computed and thrown away (perf pass, 2026-10-18).
					float hold = (1.0 - grassy) * (1.0 - smoothstep(0.35, 0.6, lum));
					float plaza = 0.0;
					if (uJunctionTint.w > 0.0 && vPaintWorld.y < 0.1) {
						vec2 jp = vPaintWorld.xz - vec2(0.0, vPaintWorld.z > uRiverZ.x ? uRiverZ.y : 0.0);
						vec2 jl = floor((jp + uRoadGrid.xy) / uRoadGrid.z + 0.5);
						vec2 jd = abs(jp + uRoadGrid.xy - jl * uRoadGrid.z);
						// The box reaches by the *crossing* road's half-width on each axis.
						float hx = mix(uRoadArt.z, uRoadArt.w, mod(floor(uRoadArt.y / exp2(jl.x)), 2.0));
						float hz = mix(uRoadArt.z, uRoadArt.w, mod(floor(uRoadArt.x / exp2(jl.y)), 2.0));
						vec2 jin = vec2(hx, hz) - jd;  // how far inside the box, per axis
						float jBox = smoothstep(-0.06, 0.06, min(jin.x, jin.y))
							* step(length(jl - uJunctionAt), 0.5);
						if (jBox > 0.0) {
							float jn = min(jin.x, jin.y);  // how far in from the box's nearest edge
							float jEdge = 1.0 - smoothstep(uJunctionEdge.w - 0.05, uJunctionEdge.w + 0.05, jn);
							// Running bond: every other course shifted half a brick, each brick its own
							// shade, so it reads as laid units rather than a ruled grid.
							vec2 bp = jp / uJunctionBrick.xy;
							float course = floor(bp.y);
							bp.x += 0.5 * mod(course, 2.0);
							vec2 cell = vec2(floor(bp.x), course);
							vec2 f = abs(fract(bp) - 0.5) * uJunctionBrick.xy;  // distance from the brick's centre
							vec2 gap = uJunctionBrick.xy * 0.5 - f;
							float mortar = 1.0 - smoothstep(uJunctionBrick.z * 0.5, uJunctionBrick.z, min(gap.x, gap.y));
							float shade = 0.84 + 0.3 * paintHash(cell + jl * 31.0);
							vec3 brick = uJunctionTint.rgb * shade;
							vec3 field = mix(brick, uJunctionMortar, mortar);
							vec3 jt = mix(field, uJunctionEdge.rgb, jEdge);
							if (uJunctionStyle > 0.5 && jn < uJunctionBand.w + uJunctionEdge.w + 0.05) {
								// The frame: a band of kerb stone on the outside, then a soldier course —
								// one unit laid end-on to the edge it runs along, so the field reads as
								// laid inside a border rather than cut off where the colour stops. The
								// nearer edge decides which way a unit runs, which mitres the corners.
								float t = jin.x < jin.y ? jp.y : jp.x;
								float sn = jn - uJunctionBand.w;
								float sa = abs(fract(t / uJunctionBrick.y) - 0.5) * uJunctionBrick.y;
								float sGap = min(uJunctionBrick.y * 0.5 - sa, min(sn, uJunctionEdge.w - sn));
								float sMortar = 1.0 - smoothstep(uJunctionBrick.z * 0.5, uJunctionBrick.z, sGap);
								float sShade = 0.9 + 0.2 * paintHash(vec2(floor(t / uJunctionBrick.y), jin.x < jin.y ? 1.0 : 2.0) + jl * 31.0);
								// Its joints are kept faint: at full mortar strength a dark course ruled every
								// half unit read as a ladder (or a rail track) round the square at play zoom.
								vec3 soldier = mix(uJunctionEdge.rgb * sShade, uJunctionMortar, sMortar * 0.35);
								float inBand = 1.0 - smoothstep(-0.02, 0.02, sn);
								float inField = smoothstep(uJunctionEdge.w - 0.02, uJunctionEdge.w + 0.02, sn);
								jt = mix(mix(soldier, uJunctionBand.rgb, inBand), field, inField);
							}
							// A ratio multiplies every light that lands here, sheen included, so the lift
							// is taken off where the asphalt is already bright: under night rain the
							// reflections ran ~1.8x into a glowing slab, the pale frame a lit outline.
							// Sunlit dry asphalt sits under 0.42 and keeps the whole ratio.
							float jWet = 1.0 - smoothstep(0.42, 0.7, lum);
							gl_FragColor.rgb *= mix(vec3(1.0), jt, jBox * uJunctionTint.w * jWet);
							plaza = jBox * uJunctionTint.w;
						}
					}
					// The asphalt colour (setAsphaltColor): every ground fragment whose albedo is near the
					// palette's asphalt is moved to the chosen colour by a ratio, so the patches, kerb edge
					// and jittered aprons follow it and the lane paint, pavement and lawns, far off it, do not.
					float aNear = 1.0 - smoothstep(0.10, 0.18, distance(linearToOutputTexel(vec4(diffuseColor.rgb, 1.0)).rgb, uAsphaltRef));
					vec3 aTint = mix(vec3(1.0), uAsphaltTint, aNear * (1.0 - plaza));
					gl_FragColor.rgb *= aTint;
					// The asphalt's colour variation (setRoadTexture, where the reasoning is). Held off
					// the lawns, the lane paint, the plaza, and (like the plaza) anything already
					// bright, which is the wet road at night.
					float tHold = (1.0 - grassy) * (1.0 - smoothstep(0.42, 0.7, lum)) * (1.0 - plaza);
					// The hand-painted road is not held off bright asphalt: sunlit road reads well past 0.42
					// at play, and a stroke the brush just laid that only shows in shadow is a broken brush.
					float pHold = dot(uRoadPaintAmt, vec4(1.0)) > 0.0 ? (1.0 - grassy) * (1.0 - plaza) : 0.0;
					float pMask = 0.0;
					// Entered for the paint alone too, so the street texture can be switched off under it.
					if ((uRoadTex.x + uRoadTex.y + uRoadTex.z > 0.0 || pHold > 0.0) && abs(vPaintWorld.y) < 0.1 && max(tHold, pHold) > 0.0) {
						// The pixel street reads every layer at its texel's centre (setRoadPixels).
						float pix = step(1e-4, uRoadTexPixel.x);
						vec2 wq = pix > 0.5 ? (floor(vPaintWorld.xz / uRoadTexPixel.x) + 0.5) * uRoadTexPixel.x : vPaintWorld.xz;
						vec2 tp = wq - vec2(0.0, wq.y > uRiverZ.x ? uRiverZ.y : 0.0);
						vec2 tl = floor((tp + uRoadGrid.xy) / uRoadGrid.z + 0.5);
						vec2 td = abs(tp + uRoadGrid.xy - tl * uRoadGrid.z);
						float aX = mod(floor(uRoadArt.x / exp2(tl.y)), 2.0);  // the road along x at line j
						float aZ = mod(floor(uRoadArt.y / exp2(tl.x)), 2.0);  // the road along z at line i
						float hX = mix(uRoadArt.z, uRoadArt.w, aX);
						float hZ = mix(uRoadArt.z, uRoadArt.w, aZ);
						// Only the lines the city has: the arithmetic carries on out over the fade skirt.
						float realX = step(-0.5, tl.y) * step(tl.y, uRoadTexGrid.y + 0.5);
						float realZ = step(-0.5, tl.x) * step(tl.x, uRoadTexGrid.x + 0.5);
						float inX = smoothstep(-0.12, 0.12, hX - td.y) * realX;
						float inZ = smoothstep(-0.12, 0.12, hZ - td.x) * realZ;
						float tn = paintNoise(wq / 11.0 + uRoadTex.w);
						vec2 run = roadTone(wq);
						// Biased light: a street that only ever varies about its base reads as all dark.
						float tv = (run.x + uRoadTexTune.w) * uRoadTex.x + (tn - 0.35) * uRoadTex.y;
						vec3 tex = (1.0 + tv) * (1.0 + run.y * uRoadTex.x * 0.6 * vec3(1.0, 0.1, -1.0));
						if (uRoadTexFine.x + uRoadTexFine.y > 0.0) {
							float g1 = paintNoise(wq / 1.3 + 7.0);
							float g2 = paintNoise(wq / 0.45 + 31.0);
							if (pix > 0.5) {
								// Single pixels instead of the fine octave: one in 25 light, one in 25 dark.
								float sp = paintHash(wq * 7.31 + 3.0);
								g2 = 0.5 + 0.9 * (step(1.0 - uRoadTexDetail.w, sp) - step(sp, uRoadTexDetail.w));
							}
							// How near a lane's drip line, and only on the way up to a junction or in it.
							float lx = (1.0 - smoothstep(0.2, 0.9, abs(td.y - (hX - uRoadTexGrid.z)))) * inX
								* (1.0 - smoothstep(1.0, 8.0, mix(9.0, td.x - hZ, realZ)));
							float lz = (1.0 - smoothstep(0.2, 0.9, abs(td.x - (hZ - uRoadTexGrid.z)))) * inZ
								* (1.0 - smoothstep(1.0, 8.0, mix(9.0, td.y - hX, realX)));
							float stain = roadStain(wq, max(lx, lz), g1);
							stain = mix(stain, step(0.4, stain), pix) * max(inX, inZ) * uRoadTexFine.x;
							// The pixel street keeps only the single pixels: the 1.3-unit octave rounded to the
							// ramp was a second band pattern over the mottle's, and read as static.
							tex *= 1.0 + ((g1 - 0.5) * 0.6 * (1.0 - pix) + (g2 - 0.5) * 0.4) * uRoadTexFine.y * 2.0;
							tex *= 1.0 - stain * vec3(0.9, 1.0, 1.15);
						}
						tex = mix(vec3(1.0), tex, uRoadTexDetail.y);  // the texture opacity (setRoadTextureOpacity)
						// The hand-painted splat map (game/roadpaint.js), before the ramp so a stroke comes out
						// in the street's own pixels and greys.
						if (dot(uRoadPaintAmt, vec4(1.0)) > 0.0) {
							vec2 puv = (wq - uRoadPaintBox.xy) * uRoadPaintBox.zw;
							if (puv.x >= 0.0 && puv.y >= 0.0 && puv.x < 1.0 && puv.y < 1.0) {
								vec4 pm = texture2D(tRoadPaint, puv) * uRoadPaintAmt;
								pMask = clamp(max(max(pm.r, pm.g), max(pm.b, pm.a)), 0.0, 1.0);
								// Each channel pulls the textured albedo toward its colour, in order; the change
								// goes back in as a ratio so the sun, shadow and AO stay the road's.
								vec3 alb = linearToOutputTexel(vec4(diffuseColor.rgb, 1.0)).rgb * aTint * tex;
								vec3 painted = mix(alb, uRoadPaintC0, pm.r);
								painted = mix(painted, uRoadPaintC1, pm.g);
								painted = mix(painted, uRoadPaintC2, pm.b);
								painted = mix(painted, uRoadPaintC3, pm.a);
								tex *= painted / max(alb, vec3(1e-3));
							}
						}
						if (pix > 0.5) {
							// The ramp: the value rounded to the palette's step, the hue left as it was.
							float lv = (tex.r + tex.g + tex.b) / 3.0;
							tex *= floor(lv / uRoadTexPixel.y + 0.5) * uRoadTexPixel.y / max(lv, 1e-3);
						}
						gl_FragColor.rgb *= mix(vec3(1.0), tex, max(tHold, pMask * pHold));
					}
					vec2 mq = vPaintWorld.xz / uRoadMaskScale;
					float m = hold > 0.0 && uRoadAmt > 0.0 ? paintNoise(mq) * 0.65 + paintNoise(mq * 2.3 + 17.1) * 0.35 : 0.0;
					float fade = smoothstep(uRoadMaskLo, uRoadMaskHi, m) * hold;
					if (fade > 0.0) {
					// The road tile's strokes all run along its u axis, so it is read as (x, z) on an
					// east-west street and (z, x) on a north-south one. At a junction one road runs
					// straight through and the other stops at its kerb, so a street keeps one heading
					// across the whole map: the arterial wins, and between two of a kind the
					// east-west road does. (The first cut split each box along its diagonals, which
					// drew a pinwheel in every junction.) The seam is cross-faded over 3 units
					// straddling the kerb line; 0.6 read as a hard edge.
					vec2 pw = vPaintWorld.xz - vec2(0.0, vPaintWorld.z > uRiverZ.x ? uRiverZ.y : 0.0);
					vec2 gl = floor((pw + uRoadGrid.xy) / uRoadGrid.z + 0.5);
					vec2 gd = abs(pw + uRoadGrid.xy - gl * uRoadGrid.z);
					float artX = mod(floor(uRoadArt.x / exp2(gl.y)), 2.0);  // the road along x at line j
					float artZ = mod(floor(uRoadArt.y / exp2(gl.x)), 2.0);  // the road along z at line i
					float onX = 1.0 - smoothstep(-1.5, 1.5, gd.y - mix(uRoadArt.z, uRoadArt.w, artX));
					float onZ = 1.0 - smoothstep(-1.5, 1.5, gd.x - mix(uRoadArt.z, uRoadArt.w, artZ));
					float ns = onZ * (1.0 - onX * (1.0 - artZ * (1.0 - artX)));
					vec3 r = mix(texture2D(tBrushRoad, vPaintWorld.xz / uRoadTile).rgb,
						texture2D(tBrushRoad, vPaintWorld.zx / uRoadTile).rgb, ns) - 0.5;
					gl_FragColor.rgb *= 1.0 + 2.0 * r * uRoadAmt * fade;
					}
				}
			} else if (PAINT_KIND < 1.5) {
				vec2 uv = vec2(an.x > an.z ? vPaintWorld.z : vPaintWorld.x, vPaintWorld.y);
				b = texture2D(tBrushWall, uv / uBrushTile).r - 0.5;
			}
			gl_FragColor.rgb *= 1.0 + 2.0 * b * uBrushAmt;
		}
	}
`;

/**
 * Cloud shadows — the storm's (game/rain.js). A moving field of cloud dims the **sun's direct light
 * only**, so where it is covered a surface is lit by the sky alone and where there is a gap the sun
 * breaks through in a patch that drifts across the city with the wind. Applied before the shadow
 * tint, so a covered patch goes cool the way a real shadow does.
 *
 * `uCloudCover` 0 is a clear sky (the field reads 1 everywhere, the frame is unchanged) and 1 is a
 * lid of cloud with no gaps at all. `uCloudViewInv` is the camera's world matrix, there to turn
 * `vViewPosition` back into a world position: the rain's mirror pass draws through a *different*
 * camera, and sets this to that one's for the length of its render.
 */
export const CLOUD_UNIFORMS = {
  uCloudCover: { value: 0 },
  uCloudFloor: { value: 0.3 },
  uCloudTime: { value: 0 },
  uCloudScale: { value: 30 },
  uCloudDrift: { value: new THREE.Vector2(-0.1, -0.06) },
  uCloudViewInv: { value: new THREE.Matrix4() },
  // The squall's rain cell (game/squall.js): x, z, core radius, and 1 while it is on. Its own clock,
  // because the footprint has to agree with the CPU copy in `cellMask` that the grip and the
  // headlights read.
  uCell: { value: new THREE.Vector4(0, 0, 20, 0) },
  uCellEdge: { value: 10 },
  uCellTime: { value: 0 },
  // How the front falls off past the core's edge, in edges (`RAMP` in game/squall.js): the
  // drizzle's reach and share, then where the shade starts and ends.
  uCellShape: { value: new THREE.Vector4(1, 0, 0, 1.6) },
  // The lights against the shade (from, over), whether the drizzle thins the drops rather than
  // fading them, and the cell's strength as it comes up and dies away.
  uCellLight: { value: new THREE.Vector4(0, 1, 0, 1) },
  // A lightning strike's light under the cell, 0..1 (game/lightning.js): lifts what the shade took.
  uCellFlash: { value: 0 },
};

/**
 * The field itself, shared with anything that has to agree with it — the sun shafts in
 * game/rain.js stand exactly where this says there is a gap. Two octaves of value noise: the first
 * drifts with the wind (`uCloudDrift`, in noise units a second), the second creeps across it more
 * slowly so the gaps open and close rather than only sliding. Returns 1 for sun, 0 for cloud.
 */
export const CLOUD_GLSL = /* glsl */ `
float cloudHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cloudNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cloudHash(i), cloudHash(i + vec2(1.0, 0.0)), f.x),
             mix(cloudHash(i + vec2(0.0, 1.0)), cloudHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// How far past the ragged edge of the squall's core a point is, negative inside it. The same
// footprint as cellFront in game/squall.js; keep the two in step.
float cellFront(vec2 xz, vec4 cell, float t) {
  float r = cell.z * (0.82 + 0.36 * cloudNoise(vec2(xz.x / 16.0 + t * 0.04, xz.y / 16.0 - t * 0.03)));
  return length(xz - cell.xy) - r;
}
// How hard it is raining at a point: the downpour over one edge, and the drizzle's share out across
// its wider band ahead of it. cellMask in game/squall.js.
float cellRain(vec2 xz, vec4 cell, float edge, float t, vec4 shape, float strength) {
  if (cell.w < 0.5) return 0.0;
  float f = cellFront(xz, cell, t);
  float heavy = 1.0 - smoothstep(0.0, edge, f);
  float drizzle = shape.y * (1.0 - smoothstep(0.0, edge * shape.x, f));
  return strength * max(heavy, drizzle);
}
// How far into the cell's shade a point is — wider than the rain, and ahead of it. cellShade there.
float cellShade(vec2 xz, vec4 cell, float edge, float t, vec4 shape, float strength) {
  if (cell.w < 0.5) return 0.0;
  float f = cellFront(xz, cell, t);
  return strength * (1.0 - smoothstep(edge * shape.z, edge * shape.w, f));
}
float cloudSun(vec2 xz, float t, float cover, float scale, vec2 drift) {
  vec2 p = xz / scale + drift * t;
  float f = 0.68 * cloudNoise(p) + 0.32 * cloudNoise(p * 2.3 + vec2(t * 0.021, -t * 0.017));
  // Stretched about its middle: two octaves of value noise bunch tightly around 0.5, and unstretched
  // a cover of 0.56 left about a tenth of the city in sun rather than the third it reads as.
  f = 0.5 + (f - 0.5) * 2.0;
  // ...which also spreads it past 0..1, so the threshold has to span the stretched range for a cover
  // of 0 to be a clear sky and 1 a closed one.
  float edge = mix(-0.65, 1.65, cover);
  return smoothstep(edge - 0.07, edge + 0.07, f);
}
`;

const CLOUD_LIGHT = /* glsl */ `
	{
		vec3 cWorld = (uCloudViewInv * vec4(-vViewPosition, 1.0)).xyz;
		float cSun = cloudSun(cWorld.xz, uCloudTime, uCloudCover, uCloudScale, uCloudDrift);
		reflectedLight.directDiffuse *= mix(uCloudFloor, 1.0, cSun);
		// Under the squall's cell: the sun all but gone and the sky dimmer too, so the cell reads as
		// a dark patch of weather moving over a sunny city. Reaches well past the rain itself — the
		// cloud is wider than what falls out of it, and it is what arrives first.
		float cCell = cellShade(cWorld.xz, uCell, uCellEdge, uCellTime, uCellShape, uCellLight.w);
		// A lightning strike (uCellFlash, game/lightning.js) lights the same patch, past the sunny
		// streets beside it at the peak, so the city under the storm blinks white.
		reflectedLight.directDiffuse *= 1.0 - 0.88 * cCell + 1.3 * uCellFlash * cCell;
		reflectedLight.indirectDiffuse *= 1.0 - 0.3 * cCell + 1.6 * uCellFlash * cCell;
	}
`;

/**
 * Switch cloud shadows on for every `propMaterial()` built after this call — `?storm`/`?rain`,
 * decided in `main.js` beside the look modes and for the same reason: it is compiled in, so a city
 * without weather carries none of it.
 */
export function setCloudShadows(enabled) {
  cloudsEnabled = enabled;
}
if (GPU) {
  let cloudLight = null;
  bindPropNodes({ clouds: () => (cloudsEnabled ? (cloudLight ??= createCloudNodes(CLOUD_UNIFORMS)) : null) });
}

/**
 * Snow on the city (game/snow.js, where the reasoning lives). One multiply-and-mix on the diffuse
 * colour of every `propMaterial()`: whatever faces up goes white, patchily while the cover is thin
 * (`uSnow.x`), and at ground level the tyre-track map (`tSnowTracks`) cuts it back to dark slush
 * where the cars have been. No geometry, no texture per surface: a roof, a lawn, a tree crown and a
 * street all take it from the same few lines, which is the whole point of doing it here.
 *
 * - `uSnow`: x the cover, 0..~1.1; y 1 while the track map is live; z the side of the square of
 *   ground the map covers, centred on the origin; w unused.
 * - `uSnowFront`: a snow that spreads from a point (game/weather.js): xy where it started, z how
 *   much shallower it lies per unit away from there, w the deepest it gets. The depth at a point is
 *   `min(w, uSnow.x - z * distance)`; z 0 (a Snow Day) is the same depth everywhere.
 * - Faces are judged by the screen-space face normal (the material is flat-shaded anyway), and by
 *   its absolute y, as the wet ground does: a face pointing down is never one the camera sees.
 * - Out of it: the vehicles (`gloss`), which move and would wear the street's tracks, and the
 *   water (`userData.snow = false`, set by every patch in city/riverwater.js).
 *
 * `util/gpusnow.js` is the WebGPU twin; keep the two in step.
 */
export const SNOW_UNIFORMS = {
  uSnow: { value: new THREE.Vector4(0, 0, 160, 0) },
  uSnowColor: { value: new THREE.Color(PALETTE.snowCover) },
  uSnowFront: { value: new THREE.Vector4(0, 0, 0, 1.1) },
  // No tracks until game/snow.js hands its map over.
  tSnowTracks: { value: (() => {
    const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    t.needsUpdate = true;
    return t;
  })() },
};
let snowEnabled = false;
/**
 * Whether the cover is compiled into the materials on a dry run too. It is by default: snow that can
 * arrive mid-run (the weather progression) cannot wait on a recompile of every prop shader, which is
 * a stall of the same order as the cold boot's (~340 pipelines, ~8 s on an M-series Mac). Dry, the
 * cover is skipped on a uniform branch at `uSnow.x <= 0`, which every fragment of a draw takes the
 * same way. `?snowshader=classic` compiles it only on a snow day, which is the A/B for its cost.
 */
let snowCompiled = false;
export function setSnow(enabled, { always = true } = {}) {
  snowEnabled = enabled;
  snowCompiled = enabled || always;
}
export const snowCompiledIn = () => snowCompiled;
export const snowOn = () => snowEnabled;
/**
 * What the additive lamps on the ground (headlight cones, street-lamp pools, the L train's and the
 * helicopter's beams) are worth over snow. They add light, and added light on a surface already near
 * white clips: at full strength a car's beams laid two cream-white bars across a junction, brighter
 * than the snow and warmer than anything around them, which read as a blending fault rather than as
 * headlights (Tyler, 2026-11-29). A third of it still shows on the trodden grey and the slush.
 */
const SNOW_LAMP = 0.3;
/** How far the snow is in, 0..1, for the lamps: 1 on a Snow Day, eased by the weather turning. */
let lampSnow = null;
const lamps = [];
export const lampOverSnow = () => 1 - (1 - SNOW_LAMP) * (lampSnow ?? (snowEnabled ? 1 : 0));
/**
 * A lamp's strength uniform, `base` scaled by `lampOverSnow` now and again whenever the snow moves
 * (`setLampSnow`) — for the materials built once whose strength nothing else sets per frame.
 */
export function lampStrength(base) {
  const u = { value: base * lampOverSnow() };
  lamps.push([u, base]);
  return u;
}
/** Leave a strength to its owner, which sets it every frame and folds `lampOverSnow` in itself. */
export function ownLamp(u) {
  const at = lamps.findIndex(([v]) => v === u);
  if (at !== -1) lamps.splice(at, 1);
}
export function setLampSnow(v) {
  if (v === lampSnow) return;
  lampSnow = v;
  const k = lampOverSnow();
  for (const [u, base] of lamps) u.value = base * k;
}
const SNOW_GLSL = /* glsl */ `
uniform vec4 uSnow;
uniform vec3 uSnowColor;
uniform vec4 uSnowFront;
uniform sampler2D tSnowTracks;
float snowHash(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}
float snowNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(snowHash(i), snowHash(i + vec2(1.0, 0.0)), f.x),
		mix(snowHash(i + vec2(0.0, 1.0)), snowHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 snowCover(vec3 base, vec3 w, float up) {
	// Dry: out before any of it, on a uniform, so a whole draw takes the branch the same way.
	if (uSnow.x <= 0.0) return base;
	float face = smoothstep(0.5, 0.85, up);
	float depth = min(uSnowFront.w, uSnow.x - uSnowFront.z * length(w.xz - uSnowFront.xy));
	float n = snowNoise(w.xz * 0.21) * 0.65 + snowNoise(w.xz * 1.3 + 7.0) * 0.35;
	float amt = face * smoothstep(0.0, 0.12, depth * 1.15 - n * 0.9);
	float low = 1.0 - smoothstep(0.3, 0.6, w.y);
	#ifdef SNOW_DECK
	// A bridge deck (userData.snowDeck): street at any height, since the arch carries it 1-2 units up.
	low = 1.0;
	#endif
	float track = uSnow.y * low * texture2D(tSnowTracks, w.xz / uSnow.z + 0.5).r;
	// The street a shade greyer than the kerb and the roofs, so the grid still reads before a car has
	// carved it: trodden snow, not fresh.
	float road = 1.0 - smoothstep(0.08, 0.2, w.y);
	#ifdef SNOW_DECK
	road = 1.0;
	#endif
	vec3 snow = uSnowColor * (0.93 + 0.07 * n) * (1.0 - road * (0.08 + 0.12 * n));
	// Slush off a surface no brighter than the asphalt: the junction cobbles and the pale setts are
	// lighter than the road, and slush taken straight off them came out a pale band, lighter than
	// the snow around it, wherever the plow or a car had been (Tyler, 2026-11-29). 0.085 is the
	// asphalt's own linear luminance.
	float baseLum = dot(base, vec3(0.299, 0.587, 0.114));
	vec3 wet = base * min(1.0, 0.085 / max(baseLum, 0.001));
	vec3 slush = mix(wet * 0.6, uSnowColor * 0.45, 0.3);
	return mix(base, mix(snow, slush, smoothstep(0.05, 0.65, track)), amt);
}
`;
/**
 * The paint exhaust's trail (game/painttrail.js, where the map is explained), over the snow and everything else
 * that faces up at street level. It rides the snow's seam: the same materials, the same world position, and no
 * program of its own. `util/gputrail.js` is the WebGPU twin; keep the two in step.
 *
 * - `uTrail`: x 1 once anything has been painted; z the
 *   side of the square of ground the map covers, centred on the origin.
 * - The map is cut at 0.5 for a clean edge. The second read is a step toward the light: where the paint is
 *   deeper there the rim faces away and darkens, and where it is thinner the rim catches the light.
 */
export const TRAIL_UNIFORMS = {
  uTrail: { value: new THREE.Vector4(0, 0, 160, 0) },
  uTrailInk: { value: new THREE.Color(PALETTE.trailInks[0]) },
  tTrail: { value: (() => {
    const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    t.needsUpdate = true;
    return t;
  })() },
};
const TRAIL_GLSL = /* glsl */ `
uniform vec4 uTrail;
uniform vec3 uTrailInk;
uniform sampler2D tTrail;
vec3 trailCoat(vec3 base, vec3 ink, float v, float toward, float px, float shine) {
	float a = smoothstep(0.5 - px, 0.5 + px, v);
	float slope = v - toward;
	vec3 wet = ink * (1.0 - 0.42 * smoothstep(0.02, 0.2, -slope));
	// The light runs along just inside the edge, a line and not a band.
	float line = smoothstep(0.57, 0.62, v) * (1.0 - smoothstep(0.67, 0.74, v));
	wet = mix(wet, vec3(1.0), 0.55 * line * smoothstep(0.1, 0.2, slope) + 0.3 * shine);
	return mix(base, wet, a * 0.97);
}
vec3 trailPaint(vec3 base, vec3 w, float up, float unit) {
	if (uTrail.x <= 0.0) return base;
	float top = 0.75;
	#ifdef SNOW_DECK
	top = 100.0;
	#endif
	if (up < 0.6 || w.y > top || w.y < -0.3) return base;
	vec2 at = w.xz / uTrail.z + 0.5;
	float now = texture2D(tTrail, at).r;
	if (now <= 0.0) return base;
	float lit = texture2D(tTrail, at + vec2(-0.05, -0.27) / uTrail.z).r;
	float px = clamp(unit * 0.8, 0.01, 0.2);
	float n = snowNoise(w.xz * 0.9);
	float shine = smoothstep(0.74, 0.78, n);
	return trailCoat(base, uTrailInk, now, lit, px, shine * smoothstep(0.85, 0.95, now));
}
`;
const SNOW_FRAGMENT = /* glsl */ `
	{
		float faceUp = abs(normalize(cross(dFdx(vSnowWorld), dFdy(vSnowWorld))).y);
		diffuseColor.rgb = snowCover(diffuseColor.rgb, vSnowWorld, faceUp);
		diffuseColor.rgb = trailPaint(diffuseColor.rgb, vSnowWorld, faceUp, length(fwidth(vSnowWorld.xz)));
	}
`;
if (GPU) {
  let nodes = null;
  bindPropNodes({ snow: () => (snowCompiled ? (nodes ??= createSnowNodes(SNOW_UNIFORMS, createTrailNodes(TRAIL_UNIFORMS))) : null) });
}

/**
 * Switch screen-space ambient occlusion on for every `propMaterial()` built after this call.
 * `main.js` calls it before any geometry is meshed.
 *
 * A build-time switch rather than a uniform on purpose: with AO off the patch is never installed,
 * so the extra texture fetch is *absent* rather than multiplied by one. Live tuning is the
 * strength uniform in `ssao.js`, which is a debug-panel concern and only exists when AO is on.
 */
export function setAmbientOcclusion(enabled) {
  aoEnabled = enabled;
}

export function ambientOcclusionEnabled() {
  return aoEnabled;
}

// The shadow tint, spliced in after three's lights_fragment_end.
//
// **The shade factor is a ratio between the two light terms, not a shadow-map lookup.** Three only
// defines getShadowMask() for ShadowMaterial; pulling that chunk into a Lambert would work and
// would cost a second full PCF loop per fragment, on a game that runs on phones. What is already
// in scope at this seam is both halves of the lighting, and their *ratio* answers the question
// directly: fill over total is "how much of the light here is sky rather than sun". A cast shadow
// has no direct term at all and comes out at 1; so does a wall the sun is behind, which is the
// point — a cast shadow tinted blue beside an untinted dark wall reads as a bug, not as art
// direction.
//
// Scale-free by construction, which is what keeps it honest across the day cycle: both terms fall
// together at dusk, so nothing has to be told the sun's current power. At midnight the sun is at 0
// and the whole city reads as shade, which is correct.
//
// The knee is measured off the parked 16:24 lighting: sun 3.55 against fill 1.50 puts a fully lit
// face at 1.50 / (3.55 + 1.50) = 0.30 and anything the sun misses at 1.00. 0.45 sits above the lit
// end with room to spare, so lit faces stay exactly as they were and only the shade travels.
const SHADE_KNEE = 0.45;

const SHADOW_LIGHT = /* glsl */ `
	{
		vec3 sLuma = vec3(0.2126, 0.7152, 0.0722);
		float sDirect = dot(reflectedLight.directDiffuse, sLuma);
		float sIndirect = dot(reflectedLight.indirectDiffuse, sLuma);
		float sShade = smoothstep(${SHADE_KNEE}, 1.0, sIndirect / max(sDirect + sIndirect, 1e-4));
		reflectedLight.indirectDiffuse = mix(
			reflectedLight.indirectDiffuse,
			uShadowColor * sIndirect,
			sShade * uShadowTint
		);
	}
`;

/**
 * Vehicle finishes — the uniforms every glossy material reads. Same contract as `AO_UNIFORMS`: one
 * shared bag, so a write from the tuning panel reaches every car in the city on the next frame
 * without a recompile.
 *
 * - `tGlossCity` / `uGlossCityBox` / `uGlossCeiling` are the city's **height field**, the same one
 *   `game/sightline.js` rasterises for the fare board, uploaded once as a texture by
 *   `setGlossCity()`. The reflection marches it, which is what makes the skyline slide across a
 *   body as the car drives: a cubemap would hand a car driving straight the same picture on every
 *   frame, because under this camera the only thing that changes the reflected ray is the car
 *   *turning*. What changes as it drives is where it is, so the reflection has to know where the
 *   buildings are.
 * - `uGlossTop` / `uGlossHorizon` follow the sky dome, written by `game/daylight.js` through
 *   `setGlossSky()`.
 * - `uFinishA/B/C/D` are the four finishes' own numbers, one vec4 of each per finish, indexed by the
 *   geometry's `aFinish`. See `FINISH_DEFAULTS` for what each slot is.
 */
// The rim rows' shipped numbers that are not per look (the ⚙️ panel's Car finish section, and the
// Save button, game/tunesave.js, writes them back here): the depth gap that starts the rim (world
// units), the sky rim's share, the toon/rim glint and sheen cuts, and the flip colour's falloff.
export const RIM_DEFAULTS = {
  gap: 2,
  sky: 2,
  glintCut: 1.001,
  sheenCut: 1.01,
  flipPower: 4,
};

export const GLOSS_UNIFORMS = {
  tGlossCity: { value: null },
  uGlossCityOn: { value: 0 },
  // x0, z0, then 1/extent along x and z, so a world xz is one multiply-add from a uv.
  uGlossCityBox: { value: new THREE.Vector4(0, 0, 1, 1) },
  uGlossCeiling: { value: 1 },
  uGlossTop: { value: new THREE.Color(PALETTE.skyTop).convertSRGBToLinear() },
  uGlossHorizon: { value: new THREE.Color(PALETTE.skyBottom).convertSRGBToLinear() },
  // One slot per finish (`FINISH`, below): eight, and the same eight in the GLSL arrays and `gK`'s clamp.
  uFinishA: { value: [0, 1, 2, 3, 4, 5, 6, 7].map(() => new THREE.Vector4()) },
  uFinishB: { value: [0, 1, 2, 3, 4, 5, 6, 7].map(() => new THREE.Vector4()) },
  uFinishC: { value: [0, 1, 2, 3, 4, 5, 6, 7].map(() => new THREE.Vector4()) },
  uFinishD: { value: [0, 1, 2, 3, 4, 5, 6, 7].map(() => new THREE.Vector4()) },
  // x: flake cells per unit, y: façade darkness, z: false-colour finish view (0/1).
  uGlossGlobal: { value: new THREE.Vector4() },
  // The rim look's backlight (`setRim`): rgb in linear, a = strength.
  uRim: { value: new THREE.Vector4() },
  // The rim's depth edge test: the AO prepass's packed depth (`setRimDepth`), one step in that
  // texture's uv, the depth range in world units, and x = the depth gap (world units) that starts
  // the rim, y = the sky rim's share, z = the step in texels.
  tRimDepth: { value: null },
  uRimStep: { value: new THREE.Vector2() },
  uRimDepthScale: { value: 1 },
  uRimShape: { value: new THREE.Vector4(RIM_DEFAULTS.gap, RIM_DEFAULTS.sky, 4, 0) },
  // Where the toon and rim looks' glint (x) and sheen (y) snap on, as cos(half-angle): higher is
  // a smaller shape. Were 0.982 and 0.86, which drew a sun-sized oval across the windscreen and
  // a broad lobe over the roof (Tyler, 2026-10-17: "crazy big highlights").
  uToonCut: { value: new THREE.Vector2(RIM_DEFAULTS.glintCut, RIM_DEFAULTS.sheenCut) },
  // The flip colour: x how far the paint turns toward a deeper shade of itself at a grazing angle,
  // y the falloff's power. Per look (`PAINT_LOOK_FLIP`), `?flip=` overrides.
  uFlip: { value: new THREE.Vector2(0, RIM_DEFAULTS.flipPower) },
  // Painted reflection streaks (STREAKS): x strength, per look (`PAINT_LOOK_STREAKS`).
  uStreak: { value: new THREE.Vector4(0, 0, 0, 0) },
};

// `?rim=<name>`: one tint for every car's rim. Without one, each car's rim takes its own paint's
// hue at full strength (Tyler, 2026-10-16: gold on the taxi), times the colour of the light.
export const RIM_COLORS = { magenta: '#ff3df0', cyan: '#00e5ff', gold: '#ffb347', white: '#ffffff' };
const RIM_STRENGTH = 1; // was 3, then 0 from the workshop sliders (Tyler, 2026-10-19); 1 (Tyler, 2026-10-20)
let rimLine = true;

/**
 * The rim line, which every look but classic wears: `paint` (the default) takes each car's own
 * hue, a `RIM_COLORS` name tints it, `off` drops it. Build-time for `off`, like the looks.
 */
export function setRim(name) {
  rimLine = name !== 'off';
  const c = new THREE.Color(RIM_COLORS[name] ?? RIM_COLORS.white).convertSRGBToLinear();
  GLOSS_UNIFORMS.uRim.value.set(c.r, c.g, c.b, RIM_STRENGTH);
  GLOSS_UNIFORMS.uRimShape.value.w = name in RIM_COLORS ? 0 : 1;
}
setRim();

// The ⚙️ panel's Rim rows (game/debugpanel.js): name -> [uniform, component].
const RIM_TUNING = {
  width: ['uRimShape', 'z'],
  strength: ['uRim', 'w'],
  sky: ['uRimShape', 'y'],
  gap: ['uRimShape', 'x'],
  carColour: ['uRimShape', 'w'],
  glintCut: ['uToonCut', 'x'],
  sheenCut: ['uToonCut', 'y'],
  flip: ['uFlip', 'x'],
  streaks: ['uStreak', 'x'],
  flipPower: ['uFlip', 'y'],
};
/** The rim's live numbers, for the ⚙️ panel. `width` is in half-res texels, `gap` in world units. */
export const rimTuning = () => Object.fromEntries(Object.entries(RIM_TUNING)
  .map(([key, [u, c]]) => [key, GLOSS_UNIFORMS[u].value[c]]));
/** Set one of them live (`setRimTuning('width', 6)`); width lands on the next frame's step. */
export function setRimTuning(key, value) {
  const [u, c] = RIM_TUNING[key];
  GLOSS_UNIFORMS[u].value[c] = value;
}

/**
 * Hand the rim the AO prepass's depth, every frame before the main render — its size moves with
 * the drawing buffer and its depth scale with the camera.
 */
export function setRimDepth(texture, size, camera) {
  GLOSS_UNIFORMS.tRimDepth.value = texture;
  if (size) {
    // The width is a pen width in texels, capped at RIM_MAX_WORLD units of world so it stays a
    // line when the camera pulls out (see RIM_MAX_WORLD).
    let texels = GLOSS_UNIFORMS.uRimShape.value.z;
    if (camera.isOrthographicCamera) {
      const perUnit = (size.width * camera.zoom) / (camera.right - camera.left);
      texels = Math.min(texels, RIM_MAX_WORLD * perUnit);
    }
    GLOSS_UNIFORMS.uRimStep.value.set(texels / size.width, texels / size.height);
  }
  GLOSS_UNIFORMS.uRimDepthScale.value = camera.far - camera.near;
}

/**
 * Follow the sky. The dome's `ShaderMaterial` writes its uniforms straight to the canvas with no
 * colour-space step, so those numbers are *display* values; the paint mixes in the linear working
 * space and has to decode them first, or every reflection comes out washed pale.
 */
export function setGlossSky(top, bottom) {
  GLOSS_UNIFORMS.uGlossTop.value.copy(top).convertSRGBToLinear();
  GLOSS_UNIFORMS.uGlossHorizon.value.copy(bottom).convertSRGBToLinear();
}

/**
 * Hand the paint the city to reflect: the field `setCityOccluders` (game/sightline.js) returns.
 * Packed to a byte per cell against the skyline ceiling — the reflection only asks "is the ray
 * below the roof here", and 1/255 of the ceiling is a few centimetres — and filtered linearly so a
 * roofline slides through a panel rather than stepping across it a half-unit cell at a time.
 */
export function setGlossCity(field, ceiling) {
  GLOSS_UNIFORMS.tGlossCity.value?.dispose();
  if (!field) {
    GLOSS_UNIFORMS.tGlossCity.value = null;
    GLOSS_UNIFORMS.uGlossCityOn.value = 0;
    return;
  }
  const { x0, z0, nx, nz, cell, heights } = field;
  const bytes = new Uint8Array(nx * nz);
  for (let k = 0; k < bytes.length; k++) {
    bytes[k] = Math.round(THREE.MathUtils.clamp(heights[k] / ceiling, 0, 1) * 255);
  }
  // `heights` is `ci * nz + cj` — rows along x, columns along z — so the texture is nz wide.
  const texture = new THREE.DataTexture(bytes, nz, nx, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  GLOSS_UNIFORMS.tGlossCity.value = texture;
  GLOSS_UNIFORMS.uGlossCityOn.value = 1;
  GLOSS_UNIFORMS.uGlossCityBox.value.set(x0, z0, 1 / (nx * cell), 1 / (nz * cell));
  GLOSS_UNIFORMS.uGlossCeiling.value = ceiling;
}

// What each part of a vehicle is made of, baked per vertex as `aFinish` by `setFinish()` below.
// Each finish has its own full set of numbers (`FINISH_DEFAULTS`), so glass, paint, metal and
// rubber are four materials that happen to share one program. Without it glass and paint came out
// the same material, and the only way to keep the tyres matte was to guess them from height and
// width — which a tread standing proud of the flank, with its top above the sill, kept slipping past.
//
// A geometry with no `aFinish` at all reads 0 — WebGL hands a disabled attribute its default — so
// anything untagged is tyre: matte rather than mirrored. `tools/probe.mjs` asserts the vehicles
// carry it.
//
// MATTE is the one finish that is not a vehicle part: what a vehicle *carries* — the barge's heap,
// a ship's containers, the gulls on the barge — on the same mesh as its paint. Every number zero
// and a diffuse of 1, so it draws exactly as a plain prop would. TYRE is no answer to "not
// shiny": its diffuse of 0.64 took the barge's green wheelhouse to black once already.
//
// PATINA is the one that is not a vehicle part either: oxidised copper, which is metal that has
// stopped being a mirror — a broad satin sheen in its own green, a faint clear shine and a fine
// mottled sparkle, with no flop. The bank's dome wears it (city/bank.js), because METAL (a
// darkened mirror, shared with every bumper and rim) was far too hard and PAINT (shared with every
// car) cannot be retuned for one dome without retuning every car.
//
// WINDOW is a building's glazing (`glassMeshes` in city/buildings.js). Not GLASS, which is a
// windscreen: near-black (diffuse 0.12) with a faint mirror, tuned so a car's cabin reads as a
// dark hole. A façade keeps its own colour (diffuse 1) and mirrors nothing: what makes it glass is
// the stylised streaks `glossFragment` draws on WINDOW only (WINDOW_STREAKS, below). No bends: a
// merged city has no one centre to bend about, and a pane is flat.
export const FINISH = { TYRE: 0, PAINT: 1, GLASS: 2, METAL: 3, MATTE: 4, PATINA: 5, WINDOW: 6, CHROME: 7 };
export const FINISH_NAMES = ['tyre', 'paint', 'glass', 'metal', 'matte', 'patina', 'window', 'chrome'];

// `?carbody=smooth`: the cars' bodies with rounded edges and soft normals, so a reflection has a
// curve to slide across instead of one flat colour per panel (2026-10-17, an experiment beside the
// realistic paint). Read at import like `?taxiroof=classic`, because the geometry modules build
// their bodies before main.js has run a line of its own.
export const SMOOTH_BODY = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('carbody') === 'smooth';
/** How round a smooth body's edges are, in car-local units. */
export const BODY_ROUND = 0.14;

/**
 * Soft normals on a non-indexed geometry: each corner takes the area-weighted mean of the faces
 * meeting at its position that lie within `creaseDeg` of its own face, so a bevel's segments blend
 * into one curve and a box's 90 degree edges stay hard. Run after `bakeColor`, which flattens.
 */
export function softenNormals(geometry, creaseDeg = 40) {
  const pos = geometry.attributes.position;
  const n = pos.count;
  const face = new Float32Array(n);
  const faceN = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    const fn = new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)); // length = 2 x area
    faceN.push(fn);
  }
  const key = (i) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  const at = new Map();
  for (let i = 0; i < n; i++) {
    const k = key(i);
    if (!at.has(k)) at.set(k, []);
    at.get(k).push(i);
  }
  const cos = Math.cos((creaseDeg * Math.PI) / 180);
  const out = new Float32Array(n * 3);
  const sum = new THREE.Vector3(), own = new THREE.Vector3(), other = new THREE.Vector3();
  for (const list of at.values()) {
    for (const i of list) {
      own.copy(faceN[(i / 3) | 0]).normalize();
      sum.set(0, 0, 0);
      for (const j of list) {
        const f = faceN[(j / 3) | 0];
        other.copy(f).normalize();
        if (other.dot(own) >= cos) sum.add(f);
      }
      if (sum.lengthSq() < 1e-12) sum.copy(own);
      sum.normalize();
      out[i * 3] = sum.x; out[i * 3 + 1] = sum.y; out[i * 3 + 2] = sum.z;
    }
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return geometry;
}

/**
 * Say which function built a geometry, for the model workshop's pin (workshop/viewer.js reads
 * `userData.src`): a click then names the builder to edit instead of "unnamed mesh". Survives only
 * where the geometry is drawn as returned; `mergeGeometries` makes a new one and drops it.
 */
export function srcTag(geometry, text) {
  geometry.userData.src = text;
  return geometry;
}

/** A box for a smooth body, edges rounded by `radius` (clamped to the box); a plain box otherwise. */
export function bodyBox(w, h, d, radius = BODY_ROUND) {
  if (!SMOOTH_BODY) return new THREE.BoxGeometry(w, h, d);
  const r = Math.min(radius, 0.45 * Math.min(w, h, d));
  const box = new RoundedBoxGeometry(w, h, d, 3, r);
  box.deleteAttribute('uv');
  return box;
}

/**
 * Bake a car's paint into it, for one drawn on its own rather than off the fleet's instances: every vertex
 * the instance tint would have reached, so not the metal and not the matte (`GLOSS_COLOR_VERTEX`).
 */
export function paintGeometry(geometry, tint) {
  const { color: paint, aFinish } = geometry.attributes;
  for (let i = 0; i < paint.count; i++) {
    const finish = Math.round(aFinish.getX(i));
    if (finish === FINISH.METAL || finish === FINISH.MATTE) continue;
    paint.setXYZ(i, paint.getX(i) * tint.r, paint.getY(i) * tint.g, paint.getZ(i) * tint.b);
  }
  return geometry;
}

/** Tag every vertex of a geometry with one finish. Returns the geometry, like `bakeColor`. */
export function setFinish(geometry, finish) {
  const count = geometry.attributes.position.count;
  geometry.setAttribute('aFinish', new THREE.BufferAttribute(new Float32Array(count).fill(finish), 1));
  return geometry;
}

// Every other vehicle on the cars' paint: the plane, both helicopters, the barge, the sailboat,
// the container ships and the L train (Tyler, 2026-10-14: "the same metal shader we're using for
// the cars ... all vehicles"). `?vehiclepaint=classic` puts them back on the plain flat material
// they wore before. Their geometry carries `aFinish` either way — a plain material ignores it —
// so the flag only decides which material each one is handed. Set by `main.js` before anything is
// meshed, like `setClassicPaint`.
let vehiclePaint = true;
export function setVehiclePaint(enabled) {
  vehiclePaint = enabled;
}
export const vehiclePaintOn = () => vehiclePaint;

/**
 * Every number a finish has, and where it lands in the shader.
 *
 * | key | slot | what it does |
 * |---|---|---|
 * | `glint` | A.x | strength of the tight sun highlight |
 * | `glintSharp` | A.y | its Blinn-Phong exponent: 400 is a half-width of ~3.4°, 1000 about 2.1° |
 * | `glintBend` | A.z | how far the glint's normal bends at a panel's corner — 1.0 is 45° |
 * | `sheen` | A.w | strength of the broad lobe |
 * | `sheenSharp` | B.x | its exponent |
 * | `flake` | B.y | strength of the metal flake: a lobe of its own, sparkle up close, a soft glow far off |
 * | `reflect` | B.z | how much of the city the finish shows facing the camera |
 * | `reflectEdge` | B.w | how much more it shows at a grazing angle (Fresnel) |
 * | `reflectBend` | C.x | how far the *reflection's* normal bends — slides the skyline across a panel |
 * | `diffuse` | C.y | multiplies the base colour: below 1 darkens it, which is what makes metal |
 * | `flakeTilt` | C.z | how far each flake leans off the panel — the spread of the sparkle |
 * | `flakeSharp` | C.w | each flake's own exponent: how pinpoint one sparkle is |
 * | `coat` | D.x | the clear coat: a Fresnel-weighted mirror of the city over everything else |
 * | `tint` | D.y | how much the sheen and flake take the paint's own hue — 0 plastic, 1 metallic |
 * | `flop` | D.z | how much the base colour darkens toward a grazing angle |
 *
 * D.w is not a setting: it is the flakes' mean lobe, derived from `flakeTilt` and `flakeSharp`
 * (`flakeMeanSharp`), which is what they average into once a flake is smaller than a pixel.
 *
 * **Why two bends.** The panels are flat boxes, and under an orthographic camera with a
 * directional sun a flat face has one normal, one view direction and one light — one highlight and
 * one reflected colour edge to edge. Bending a normal outward by how far the fragment sits from
 * the body's centre gives the glint and the reflection a curve to slide across. The glint's has to
 * bend a long way: the sun's half-vector sits about 45° round from both axes the traffic drives on,
 * so a panel bent less never lines up with it. The diffuse never sees either — the first cut bent
 * three's own `normal`, and every car went soft and bubbly.
 */
//
// Tuned by eye in `?debug`'s inspect mode, which is what the shape of these says: glass is
// near-black with a hard glint and a faint reflection; tyres are darkened rubber; metal is a
// darkened mirror. Only paint uses the last five — the rest leave them at zero and come out exactly
// as they did before paint learned them.
//
// Paint is built the way a real one is layered, base coat up (see "Car paint" in
// docs/rendering.md for the measurements behind each number):
//
// - a **base** whose colour falls off toward the edges (`flop`), the darkening that gives a box
//   panel its curve;
// - a **metallic sheen** in the paint's own hue (`tint`) rather than a white one — a white broad
//   lobe over a coloured base is exactly what plastic looks like;
// - **flake**: aluminium chips in the base coat, each its own little mirror tilted off the panel,
//   which sparkle up close and average into a soft glow where a chip is smaller than a pixel;
// - a **clear coat** over the lot: Schlick's Fresnel off the bent normal at glass's 4%, so the
//   city sits faintly in the middle of a panel and strongly at its rolled edges.
export const FINISH_DEFAULTS = {
  tyre: {
    glint: 0, glintSharp: 20, glintBend: 0.3, sheen: 0.02, sheenSharp: 6, flake: 0,
    reflect: 0, reflectEdge: 0, reflectBend: 0, diffuse: 0.64,
    flakeTilt: 0, flakeSharp: 1, coat: 0, tint: 0, flop: 0,
  },
  paint: {
    glint: 0.19, glintSharp: 1000, glintBend: 1.02, sheen: 0.6, sheenSharp: 6, flake: 0.9,
    reflect: 0, reflectEdge: 0, reflectBend: 1.27, diffuse: 1.36,
    flakeTilt: 0.35, flakeSharp: 250, coat: 0.75, tint: 0.8, flop: 0.35,
  },
  glass: {
    glint: 0.42, glintSharp: 795, glintBend: 1.06, sheen: 0, sheenSharp: 1, flake: 0,
    reflect: 0.03, reflectEdge: 0.05, reflectBend: 1.14, diffuse: 0.12,
    flakeTilt: 0, flakeSharp: 1, coat: 0, tint: 0, flop: 0,
  },
  metal: {
    glint: 1, glintSharp: 120, glintBend: 1, sheen: 0.25, sheenSharp: 30, flake: 0,
    reflect: 0.3, reflectEdge: 0.2, reflectBend: 0.6, diffuse: 0.7,
    flakeTilt: 0, flakeSharp: 1, coat: 0, tint: 0, flop: 0,
  },
  matte: {
    glint: 0, glintSharp: 1, glintBend: 0, sheen: 0, sheenSharp: 1, flake: 0,
    reflect: 0, reflectEdge: 0, reflectBend: 0, diffuse: 1,
    flakeTilt: 0, flakeSharp: 1, coat: 0, tint: 0, flop: 0,
  },
  // Untuned first guess (no shell to look at it from when it was written): a soft glint over a
  // broad sheen that takes the verdigris's own hue (`tint` high, so it is green light and not the
  // white that makes plastic), a little fine flake for the mottling and a light clear coat, with
  // the bend kept low so the shine slides across a sphere rather than pooling in one spot.
  patina: {
    glint: 0.35, glintSharp: 90, glintBend: 0.5, sheen: 0.55, sheenSharp: 8, flake: 0.25,
    reflect: 0.1, reflectEdge: 0.2, reflectBend: 0.5, diffuse: 1,
    flakeTilt: 0.3, flakeSharp: 120, coat: 0.2, tint: 0.9, flop: 0.1,
  },
  // A building's glass: no mirror (so no march), no glint (the sun's half-vector is 57 degrees off
  // a +X façade and 48 off a +Z one, so a vertical pane never catches it). The streaks are all of it.
  window: {
    glint: 0, glintSharp: 1, glintBend: 0, sheen: 0, sheenSharp: 1, flake: 0,
    reflect: 0, reflectEdge: 0, reflectBend: 0, diffuse: 1,
    flakeTilt: 0, flakeSharp: 1, coat: 0, tint: 0, flop: 0,
  },
  // The robo-taxi's whole body (geometry/robotaxi.js): polished silver, which is metal with most of
  // its diffuse traded for mirror. `metal` is the hubcaps and bumpers, small enough that a third of
  // a reflection reads as steel; over a car-sized curve that reads as white paint, so this keeps the
  // diffuse low and lets the sky and the skyline do the colouring, with a hard sun glint on top.
  // `tint` high so the reflection takes the silver's own grey: at 0.15 the sky came back as the
  // car's colour and at play zoom it read as a pale blue car, not a silver one.
  chrome: {
    glint: 1.3, glintSharp: 260, glintBend: 1, sheen: 0.45, sheenSharp: 40, flake: 0,
    reflect: 0.7, reflectEdge: 0.3, reflectBend: 0.75, diffuse: 0.5,
    flakeTilt: 0, flakeSharp: 1, coat: 0, tint: 0.85, flop: 0,
  },
};

// `?paint=classic`: the paint before the layers above — a white flaked sheen with a square,
// two-level flake and almost no mirror ("paint at 0.02 barely carries it"). Its own GLSL too
// (`GLOSS_NORMAL_CLASSIC`, `GLOSS_SPECULAR_CLASSIC`), so it is the old frame and not an
// approximation of it.
const PAINT_CLASSIC = {
  glint: 0.19, glintSharp: 1000, glintBend: 1.02, sheen: 1, sheenSharp: 6, flake: 1,
  reflect: 0.02, reflectEdge: 0, reflectBend: 1.27, diffuse: 1.36,
  flakeTilt: 0, flakeSharp: 1, coat: 0, tint: 0, flop: 0,
};

// Three divergent looks on the layered paint's source. `toon` ships as the default; the layered
// paint and the other two are behind `?paint=<name>`. Each is the
// layered paint's numbers with these over the top, plus its own GLSL (`PAINT_LOOKS` below).
//
// - `chameleon`: colour-shift paint. The base hue rotates as a panel turns away from the camera,
//   so every car flips to a second colour at its edges — a red car goes purple, a teal one gold.
// - `satin`: a wrap, not a lacquer. No clear coat to speak of, a broad soft sheen, and a velvet
//   rim that lifts the paint at grazing angles instead of mirroring the street there.
// - `toon`: cel paint. The glint and the sheen are hard-edged shapes rather than lobes, and the
//   clear coat is one hard band of sky along the bent edges.
// - `rim`: toon's shapes with the sheen in the paint's full hue — toon's half-white
//   one is what washed the taxi to a pale blue-grey — and a coloured backlight on the body's
//   up-screen edges instead of the sky band.
const PAINT_LOOK_NUMBERS = {
  chameleon: { coat: 1, tint: 1, flop: 0.1, sheen: 0.7, flake: 0.9 },
  satin: {
    glint: 0.04, glintSharp: 60, sheen: 0.9, sheenSharp: 3, flake: 0.15, coat: 0.1, tint: 0.6,
    flop: 0, diffuse: 1.3,
  },
  toon: { glint: 1, sheen: 0.45, flake: 0, coat: 0, tint: 0.5, flop: 0 },
  rim: { glint: 1, sheen: 0.45, flake: 0, coat: 0, tint: 1, flop: 0 },
  // `real` (2026-10-17, from Tyler's car-paint brief): a sharp clear-coat glint over a soft
  // base sheen, flakes, the full Fresnel coat and the flip colour, with the bends cut to a
  // quarter, since they are what smeared the layered look's reflection across a box. Meant
  // for `?carbody=smooth`, whose own curves stand in for the bend.
  real: {
    glint: 0.5, glintSharp: 2000, glintBend: 0.25, sheen: 0.35, sheenSharp: 12, flake: 0.6,
    reflectBend: 0.3, coat: 0, tint: 0.8, flop: 0,
  },
};
// The flip colour each look wears (`uFlip.x`); `?flip=<amount>` overrides, `?flip=off` drops it.
const PAINT_LOOK_FLIP = { rim: 0.7, real: 1 };
// The streaks each look wears (`uStreak.x`), and its rim's width in half-res texels (Tyler,
// 2026-10-17: double the rim on realistic).
const PAINT_LOOK_STREAKS = { real: 0.25 }; // was 0.6 (Tyler, 2026-10-17: "0.6 looks rad"); 0.25 from the workshop sliders
const PAINT_LOOK_RIM_WIDTH = { real: 1 };
// ...but never wider than this in world units. The doubled width was judged in close-ups; at play
// zoom on a phone (~7 half-res texels a unit) 8 texels is 1.1 units, which is the whole visible
// flank of a car and the whole hull of a harbour ship, so both came out lit edge to edge
// (Tyler, 2026-10-17: "Boats are pure white. Cars are over bright."). 0.5 is what the rim look's
// 4 texels measured at play zoom, the width Tyler had already been playing with.
export const RIM_MAX_WORLD = 0.5;
let flipOverride = null;
/** `?flip=`: a number, or `off`. Null keeps each look's own. */
export function setFlip(value) {
  flipOverride = value === 'off' ? 0 : value == null || value === '' ? null : Number(value);
  GLOSS_UNIFORMS.uFlip.value.x = flipOverride ?? PAINT_LOOK_FLIP[paintLook] ?? 0;
}

let classicPaint = false;
// Realistic is the default (2026-10-17, Tyler: "0.6 looks rad"), rim before it (2026-10-16), toon
// before that (2026-10-13); the rest stay one `?paint=` away.
const PAINT_LOOK_DEFAULT = 'real';
let paintLook = PAINT_LOOK_DEFAULT;
const finishDefaults = () => {
  const finishes = structuredClone(FINISH_DEFAULTS);
  if (classicPaint) finishes.paint = { ...PAINT_CLASSIC };
  else Object.assign(finishes.paint, PAINT_LOOK_NUMBERS[paintLook] ?? {});
  return finishes;
};
/**
 * For the Save button (game/tunesave.js): the finishes as shipped for the paint look in force, and
 * which paint keys that look sets over `FINISH_DEFAULTS.paint` (so a save lands in
 * `PAINT_LOOK_NUMBERS` for those) — null under `?paint=classic`, which is not a look to save into.
 */
export const shippedFinishes = () => finishDefaults();
export const paintLookKeys = () => (classicPaint ? null : Object.keys(PAINT_LOOK_NUMBERS[paintLook] ?? {}));

/**
 * The flakes' mean lobe: what a field of flakes tilted by `tilt`, each with exponent `sharp`,
 * averages into once they are too small to see one at a time. Blinn-Phong's exponent n is a
 * Beckmann roughness of m² ≈ 2/(n+2), and a spread of tilts adds its own variance to that, so
 * the two widths add in quadrature. Both lobes are normalised (three's `D_BlinnPhong`), so the
 * mean carries the same energy as the sparkle it stands in for — fading one into the other moves
 * where the light is, not how much of it there is.
 */
export function flakeMeanSharp(tilt, sharp) {
  const m2 = tilt * tilt + 2 / (sharp + 2);
  return Math.max(1, 2 / m2 - 2);
}

export const GLOSS_GLOBAL_DEFAULTS = {
  // Flake cells per world unit of the body's own space. ~1.1 phone pixels at play zoom, where the
  // filter has handed the sparkle over to its mean lobe; ~4 at the closest pinch, where it sparkles.
  flakeSize: 14.5,
  // How dark a building reads in a reflection, as a fraction of the horizon behind it. Near black,
  // as tuned: with the reflections this faint, a dark silhouette against the sky is the only part
  // of them that still reads.
  facade: 0.08,
  // Paints each finish a flat false colour, to check what the geometry tagged as what.
  showFinishes: false,
};

const glossState = {
  finishes: finishDefaults(),
  global: { ...GLOSS_GLOBAL_DEFAULTS },
};

function writeFinish(name) {
  const f = glossState.finishes[name];
  const k = FINISH[name.toUpperCase()];
  GLOSS_UNIFORMS.uFinishA.value[k].set(f.glint, f.glintSharp, f.glintBend, f.sheen);
  GLOSS_UNIFORMS.uFinishB.value[k].set(f.sheenSharp, f.flake, f.reflect, f.reflectEdge);
  GLOSS_UNIFORMS.uFinishC.value[k].set(f.reflectBend, f.diffuse, f.flakeTilt, f.flakeSharp);
  GLOSS_UNIFORMS.uFinishD.value[k].set(f.coat, f.tint, f.flop, flakeMeanSharp(f.flakeTilt, f.flakeSharp));
}

function writeGlobal() {
  const g = glossState.global;
  GLOSS_UNIFORMS.uGlossGlobal.value.set(g.flakeSize, g.facade, g.showFinishes ? 1 : 0, 0);
}

for (const name of FINISH_NAMES) writeFinish(name);
writeGlobal();

/**
 * `?paint=classic` for every glossy material built after this call — `decideLooks` calls it
 * before any vehicle is meshed. Build-time because the two paints are different
 * source, not different numbers.
 */
export function setClassicPaint(enabled) {
  classicPaint = enabled;
  resetGlossTuning();
}

/** `?paint=layered|chameleon|satin|toon|rim|real` — anything else (no param) is real, the default. */
export function setPaintLook(look) {
  paintLook = look === 'layered' || look in PAINT_LOOK_NUMBERS ? look : PAINT_LOOK_DEFAULT;
  resetGlossTuning();
  setFlip(flipOverride);
  GLOSS_UNIFORMS.uStreak.value.x = PAINT_LOOK_STREAKS[paintLook] ?? 0;
  GLOSS_UNIFORMS.uRimShape.value.z = PAINT_LOOK_RIM_WIDTH[paintLook] ?? 4;
}

/** The paint look in force (`?paint=`): which key of the `PAINT_LOOK_*` tables the rim rows save to. */
export const paintLookName = () => paintLook;
/** Whether `?flip=` is overriding the look's flip colour, which is then not a look to save. */
export const flipOverridden = () => flipOverride != null;

/** Whether the cars wear the rim look, which reads the AO prepass's depth. */
export const rimPaintOn = () => !classicPaint && rimLine;

/** A copy of the live finish tuning — what the `?debug` panel reads and exports. */
export const glossTuning = () => structuredClone(glossState);

/** Set one finish's number (`setGlossFinish('glass', 'reflect', 0.3)`), live. */
export function setGlossFinish(name, key, value) {
  if (!(name in glossState.finishes) || !(key in glossState.finishes[name])) {
    throw new Error(`no finish setting ${name}.${key}`);
  }
  glossState.finishes[name][key] = value;
  writeFinish(name);
}

/** Set one of the finish-wide numbers (`flakeSize`, `facade`, `showFinishes`), live. */
export function setGlossGlobal(key, value) {
  if (!(key in glossState.global)) throw new Error(`no finish setting ${key}`);
  glossState.global[key] = value;
  writeGlobal();
}

/** Put every finish back to `FINISH_DEFAULTS` (or the classic paint, under `?paint=classic`). */
export function resetGlossTuning() {
  glossState.finishes = finishDefaults();
  glossState.global = { ...GLOSS_GLOBAL_DEFAULTS };
  for (const name of FINISH_NAMES) writeFinish(name);
  writeGlobal();
}

const GLOSS_VERTEX = /* glsl */ `
	{
		vec4 gWorld = vec4(transformed, 1.0);
		vec3 gBulge = (transformed - uGlossCentre) * uGlossInvHalf;
		#ifdef USE_INSTANCING
			gWorld = instanceMatrix * gWorld;
			gBulge = mat3(instanceMatrix) * gBulge;
		#endif
		vGlossWorld = (modelMatrix * gWorld).xyz;
		vGlossBulge = mat3(modelViewMatrix) * gBulge;
		vGlossObj = transformed;
		vGlossFinish = aFinish;
	}
`;

// Three's own colour chunk, with the instance tint kept off metal. The fleet is one InstancedMesh
// painted per car through `instanceColor`, which multiplies every vertex — so a chrome bumper
// (geometry/bumpers.js) came out red on a red car, and the hubcaps had always been steel dipped in
// the car's paint. Metal is never paint, and nor is MATTE: a red tail lens under a green car's tint came
// out black, and on METAL it came out lilac, because the mirror in it is all sky on a car in the shade.
// `> 2.5` rather than `== 3.0` for the same rounding reason GLOSS_COLOR uses `int(x + 0.5)`.
// util/gpupaint.js and the native Shaders.metal keep the same two off.
const GLOSS_COLOR_VERTEX = THREE.ShaderChunk.color_vertex.replace(
  'vColor.xyz *= instanceColor.xyz;',
  'vColor.xyz *= aFinish > 2.5 && aFinish < 4.5 ? vec3(1.0) : instanceColor.xyz;',
);
if (GLOSS_COLOR_VERTEX === THREE.ShaderChunk.color_vertex) throw new Error('gloss: color_vertex hook missed');

// Read the finish's numbers once, at the top, and darken the base colour by its `diffuse` before
// any light touches it. `int(x + 0.5)` because a varying that is 2.0 at every vertex can still
// arrive as 1.9999 — the triangle never mixes finishes, but interpolation does not know that.
const GLOSS_COLOR = /* glsl */ `
	{
		int gK = clamp(int(vGlossFinish + 0.5), 0, 7);
		gFinA = uFinishA[gK];
		gFinB = uFinishB[gK];
		gFinC = uFinishC[gK];
		gFinD = uFinishD[gK];
		gIsPaint = gK == 1 ? 1.0 : 0.0;
		gIsWindow = gK == 6 ? 1.0 : 0.0;
		gIsChrome = gK == 7 ? 1.0 : 0.0;
		gFinishColor = gK == 0 ? vec3(0.15) : gK == 1 ? vec3(0.9, 0.2, 0.15)
			: gK == 2 ? vec3(0.1, 0.7, 0.9) : gK == 3 ? vec3(0.95, 0.8, 0.2)
			: gK == 4 ? vec3(0.6, 0.45, 0.85) : gK == 5 ? vec3(0.2, 0.8, 0.6) : vec3(0.85, 0.95, 1.0);
		diffuseColor.rgb *= gFinC.y;
	}
`;

// The two bent normals (see FINISH_DEFAULTS). Three's own `normal` is left flat, so the diffuse
// keeps the facets.
const GLOSS_BEND = /* glsl */ `
		vec3 gb = vGlossBulge - normal * dot(vGlossBulge, normal);
		gSpecN = normalize(normal + gFinA.z * gb);
		gReflN = normalize(normal + gFinC.x * gb);
`;

// `?paint=classic`'s flake: a square cell over the body's own space, either 3x bright or 0.6x,
// multiplied into the sheen. Up close it reads as a mosaic of square pixels; at play zoom a cell
// is ~1.1 phone pixels, so a moving car flickers.
const GLOSS_NORMAL_CLASSIC = /* glsl */ `
	{
${GLOSS_BEND}
		vec3 gCell = floor(vGlossObj * uGlossGlobal.x);
		float gHash = fract(sin(dot(gCell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
		gFlake = mix(1.0, gHash > 0.88 ? 3.0 : 0.6, gFinB.y);
	}
`;

// The layered paint's setup, once per fragment before the light loop: the flop, the sheen's hue,
// and the flake under this fragment.
//
// **Flop.** Under the orthographic camera the view direction is +Z in view space, so the bent
// normal's z *is* N·V. Applied to `diffuseColor` here rather than in the colour chunk because it
// needs the bent normal, and three only reads `diffuseColor` into the material in
// `lights_phong_fragment`, which runs after this.
//
// **The sheen's hue** is the base colour scaled to a peak of 1, so a dark red car still gets a
// full-strength red highlight rather than a dim one.
//
// **Flake.** One flake per cell of the body's own space — so the flakes ride the car — sat at a
// random point in its cell with a random radius, which makes them round chips of varying size
// rather than the classic flake's square mosaic. Each leans off the bent normal by up to
// `flakeTilt` in a random direction, which is what makes a few of them catch the sun at a time.
//
// **The filter is the whole point.** `gFoot` is how many flake cells one pixel spans, from the
// screen-space derivative of the very coordinate the cells are cut from. Where a cell is bigger
// than a pixel the sparkle draws; where it is smaller, any one pixel's answer depends on which
// cell its centre happens to land in, and that changes every frame a car moves a fraction of a
// pixel — shimmer. So `gFlakeVis` fades the sparkle out across 0.4–0.85 cells a pixel and the
// light loop hands its energy to the flakes' mean lobe instead (see `flakeMeanSharp`). A phone at
// play zoom sits at ~0.9 (16 px a unit at DPR 2 against 14.5 cells a unit), on the far side of
// the fade, so in play the flake is the glow and the sparkle is for close-ups.
//
// The hash is Dave Hoskins' hash33 rather than the classic fract(sin(x) * 43758): sin of a large
// argument is where mobile GPUs part ways, and the cells here are indices, not small numbers.
const GLOSS_NORMAL = /* glsl */ `
	{
${GLOSS_BEND}
		float gNV = clamp(gReflN.z, 0.0, 1.0);
		gZGrad = vec2(dFdx(gl_FragCoord.z), dFdy(gl_FragCoord.z));
		diffuseColor.rgb *= 1.0 - gFinD.z * (1.0 - gNV) * (1.0 - gNV);
		diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * diffuseColor.rgb * 0.85,
			gIsPaint * uFlip.x * pow(1.0 - gNV, uFlip.y));
__LOOK_BASE__
		float gPeak = max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 1e-3));
		gTint = mix(vec3(1.0), diffuseColor.rgb / gPeak, gFinD.y);
		gRimHue = diffuseColor.rgb / gPeak;

		vec3 gF = vGlossObj * uGlossGlobal.x + 0.37;
		vec3 gId = floor(gF);
		vec3 gRnd = gHash3(gId);
		float gFoot = max(length(dFdx(gF)), length(dFdy(gF)));
		float gD = length(fract(gF) - (0.25 + 0.5 * gRnd));
		float gRad = 0.22 + 0.2 * gRnd.z;
		gFlakeVis = 1.0 - smoothstep(0.4, 0.85, gFoot);
		gFlakeDisc = 1.0 - smoothstep(gRad - gFoot, gRad + gFoot, gD);
		vec3 gT = normalize(cross(normal, abs(normal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
		vec2 gLean = (gHash3(gId + 17.17).xy * 2.0 - 1.0) * gFinC.z;
		gFlakeN = normalize(gReflN + gT * gLean.x + cross(normal, gT) * gLean.y);
	}
`;

// Phong's specular line, swapped for two lobes: the glint on the glint normal, the sheen on the
// reflection's. Still inside three's light loop, so `directLight.color` has the shadow map
// already folded in: a car in a tower's shadow has no sun to glint with, and a cop's lamps glint
// off the cars beside it.
const GLOSS_SPECULAR_FROM = 'reflectedLight.directSpecular += irradiance * BRDF_BlinnPhong( directLight.direction, geometryViewDir, geometryNormal, material.specularColor, material.specularShininess ) * material.specularStrength;';
const GLOSS_SPECULAR_CLASSIC = /* glsl */ `{
		vec3 gGlintIrr = saturate( dot( gSpecN, directLight.direction ) ) * directLight.color;
		reflectedLight.directSpecular += gGlintIrr * gFinA.x
			* BRDF_BlinnPhong( directLight.direction, geometryViewDir, gSpecN, vec3( 1.0 ), gFinA.y );
		vec3 gSheenIrr = saturate( dot( gReflN, directLight.direction ) ) * directLight.color;
		reflectedLight.directSpecular += gSheenIrr * gFinA.w * gFlake
			* BRDF_BlinnPhong( directLight.direction, geometryViewDir, gReflN, vec3( 1.0 ), gFinB.x );
	}`;

// The layered paint's lobes. The glint is unchanged — it is the clear coat's own reflection of the
// sun, and a coat is clear, so it stays white. The sheen and the flake are the base coat's, so they
// take the paint's hue (`gTint`). The flake is the sparkle where one can be seen and its mean lobe
// where it cannot, the sparkle weighted by the disc so a fragment between chips is just paint and
// the mean by the chips' share of a cell (~0.17 for these radii), so the two carry the same light.
// The sparkle is skipped outright where it is faded out — every fragment of a car at play zoom —
// which is a branch the whole car takes the same way.
// Every other finish has `flake` 0 and `tint` 0, which leaves exactly the classic's two lobes.
const GLOSS_SPECULAR_TO = /* glsl */ `{
		vec3 gGlintIrr = saturate( dot( gSpecN, directLight.direction ) ) * directLight.color;
		reflectedLight.directSpecular += gGlintIrr * gFinA.x
			* BRDF_BlinnPhong( directLight.direction, geometryViewDir, gSpecN, vec3( 1.0 ), gFinA.y );
		vec3 gSheenIrr = saturate( dot( gReflN, directLight.direction ) ) * directLight.color * gTint;
		vec3 gFlakeLight = BRDF_BlinnPhong( directLight.direction, geometryViewDir, gReflN, vec3( 1.0 ), gFinD.w ) * 0.17;
		if ( gFlakeVis > 0.0 ) {
			vec3 gSpark = BRDF_BlinnPhong( directLight.direction, geometryViewDir, gFlakeN, vec3( 1.0 ), gFinC.w ) * gFlakeDisc;
			gFlakeLight = mix( gFlakeLight, gSpark, gFlakeVis );
		}
		reflectedLight.directSpecular += gSheenIrr * ( gFinA.w
			* BRDF_BlinnPhong( directLight.direction, geometryViewDir, gReflN, vec3( 1.0 ), gFinB.x )
			+ gFinB.y * gFlakeLight );
	}`;

// What the layered paint adds to the fragment's globals, and the hash its flakes are cut with.
const GLOSS_PAINT_DECLS = /* glsl */ `vec3 gTint;
vec3 gRimHue;
vec3 gFlakeN;
float gFlakeVis;
float gFlakeDisc;
vec3 gHash3(vec3 p) {
	p = fract(p * vec3(0.1031, 0.1030, 0.0973));
	p += dot(p, p.yxz + 33.33);
	return fract((p.xxy + p.yxx) * p.zyx);
}`;

// Mixed into `outgoingLight` after three has summed it, so the glint is already in and the
// reflection sits over the lit surface the way a clear coat does.
//
// The clear coat (`coat`) is Schlick's Fresnel at 4%, capped at about half: its grazing angles
// come off the *bent* normal, so every corner of a box body is "grazing", and at the full 100% a
// corner turned into a slab of façade-black or sky-white. Capped, a corner still shows the street
// in it at nearly ten times the strength of the middle of a panel, which is the curve the eye reads.
//
// The reflected ray off a side panel heads *down* — the camera looks down at 33 degrees — and
// would honestly reflect the asphalt a metre away. That is physically right and reads as nothing,
// so the ray is folded back up off the road: a side panel then sees the street wall opposite,
// which is what a viewer expects a car to be reflecting. A roof sees what is up-screen of it.
//
// Paint's share is scaled per material by `uGloss` (the taxi a touch more, a cargo box less), and
// every other finish's by `uGlossMirror` — 1 on every vehicle, turned down on the depot's wrench,
// where a thin turning slab bends almost every fragment to a grazing angle and came out sky-blue.
// How a step of the march below a roofline turns into façade. The classic paint's is a hard hit:
// the first sample under a roof is façade, full strength. Its streaks were already on the glass,
// but under a clear coat they reached the paint too, and on a white panel a ragged black claw
// mark from 14 coarse steps reads as a scratch rather than a building. The layered paint's is
// soft — a sample counts by how far under the roof it is, against a depth that grows with the
// ray's length — which is what a rough reflection does anyway: the further the thing reflected,
// the blurrier its edge.
const GLOSS_HIT_CLASSIC = /* glsl */ `
				if (texture2D(tGlossCity, gUV).r * uGlossCeiling > gQ.y) {
					gEnv = uGlossHorizon * uGlossGlobal.y * (0.7 + 0.6 * gQ.y / uGlossCeiling);
					break;
				}
`;
const GLOSS_HIT_SOFT = /* glsl */ `
				float gO = clamp((texture2D(tGlossCity, gUV).r * uGlossCeiling - gQ.y) / (0.4 + 0.12 * gT), 0.0, 1.0);
				if (gO > gOcc) { gOcc = gO; gHitY = gQ.y; }
				if (gOcc >= 1.0) break;
`;

// A building's windows are not a reflection at all. Two real ones were tried (PR #681): the cars'
// march through the city height field, first soft and then hard-edged. Under a camera that never
// rotates a flat pane reflects one ray, so the best it could do was a ramp or a split, and on an
// eight-pixel pane both read as a fake gradient — or, on a face in shadow, as an unlit hole
// (Tyler, 2026-10-24). So the glass is stylised: flat window colour with two hard 45-degree light
// streaks across each façade, a broad one and a thin one beside it, the way an illustrator draws
// glass.
//
// **The streaks are lit by the face they sit on.** Their colour is the light that actually reaches
// the fragment — direct plus indirect, divided back out of the pane's own diffuse colour, so the
// shadow map, the AO and the sun's warmth are all already in it. A streak on a sunlit face is
// bright and warm; one on a face in shadow is a dim cool sheen; one under a tower's shadow on an
// otherwise lit face drops with it. That is what keeps a fake reflection from looking pasted on.
//
// In façade coordinates — the face's own horizontal tangent, and height — off the flat face
// normal from the derivatives, at 45 degrees (one unit up per unit along), repeating every
// WINDOW_STREAK_PITCH. Edges are feathered over WINDOW_STREAK_BLUR either side (a fraction of the
// pitch, centred on the edge so a streak keeps its weight), with fwidth on top so they never crawl.
//
// They follow WINDOW_PAN of the camera's pan: 0 pins them to the façade like paint, 1 to the screen.
// A quarter, they drift across a building as the camera follows the taxi. 0.5 shipped first and
// read as too dramatic on a phone recording (Tyler, 2026-10-25), so the drift was halved.
const WINDOW_PAN = 0.25;
const WINDOW_STREAK_PITCH = 6;
// Round 3 shipped hard-edged (fwidth only) and read as painted stripes; 0.07 of a 6-unit pitch is
// ~0.4 units, ~3px at play zoom, which softens the wide band to a glow and leaves the thin one a line.
const WINDOW_STREAK_BLUR = 0.07;
// How much of the light reaching the pane a streak gives back, and its tint (a pale sky white).
const WINDOW_STREAK_GAIN = 0.55;
// ...and a flat sheen over the whole pane, so glass between the streaks reads as glass on a lit face
// rather than as a dark hole — and still goes dark in shadow, by the same rule. Sky blue at the
// light's *brightness* rather than in its colour: taken in the sun's warmth it turned the panes on a
// lit face a muddy yellow-grey.
const WINDOW_SHEEN = 0.12;
const WINDOW_STREAKS = /* glsl */ `
		if (gIsWindow > 0.5) {
			vec3 wN = normalize(cross(dFdx(vGlossObj), dFdy(vGlossObj)));
			vec2 wT = normalize(vec2(-wN.z, wN.x) + 1e-5);
			float wS = dot(vGlossWorld.xz - cameraPosition.xz * ${WINDOW_PAN.toFixed(2)}, wT);
			float wD = (wS + vGlossWorld.y) / ${WINDOW_STREAK_PITCH.toFixed(1)};
			float wF = fract(wD);
			float wW = fwidth(wD) + 1e-4;
			float wB = ${WINDOW_STREAK_BLUR.toFixed(3)} + wW;
			float wBand = smoothstep(0.12 + wB, 0.12 - wB, abs(wF - 0.4))
				+ 0.8 * smoothstep(0.03 + wB * 0.5, max(0.03 - wB * 0.5, 0.0), abs(wF - 0.6));
			vec3 wIrr = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse)
				/ max(diffuseColor.rgb, vec3(1e-3));
			float wLum = dot(wIrr, vec3(0.2126, 0.7152, 0.0722));
			outgoingLight += uGlossMirror * WINDOW_REFLECT * (vec3(0.55, 0.72, 0.95) * wLum * ${WINDOW_SHEEN.toFixed(2)}
				+ vec3(0.9, 0.95, 1.0) * wIrr * clamp(wBand, 0.0, 1.0) * ${WINDOW_STREAK_GAIN.toFixed(2)});
		}`;

// --- The room behind the glass (WINDOW_ROOM) --------------------------------------------------
//
// Interior mapping: a ray from the eye goes through the pane into a box behind it, and whichever
// face of the box it reaches first — back wall, a side wall, floor or ceiling — sets the shade.
// One card stands part way in, parallel to the glass, carrying a dark silhouette (a desk with
// someone at it, a shelf, a plant, or nothing) picked per room by a hash, so it slides against the
// back wall as the angle changes; the back wall has a dark doorway or a picture on it, by another. No geometry and no texture: the pane's own position on itself
// comes in as `aPane` (`stampPanes` in city/buildings.js) and everything else is arithmetic.
//
// **The eye is fake.** Under an orthographic camera every ray is parallel, so a true interior would
// never move as the camera pans — paint with a perspective drawing on it. Instead the ray leaves a
// virtual eye ROOM_EYE units back along the view axis (the real camera is 400 back), so a window at
// the left of the screen is looked into from the right and its rooms swing as the taxi drives past.
//
// Rooms are a grid along the façade, ROOM_W wide in the face's own world coordinate rather than the
// pane's, so a shopfront's bays and a row of punched windows look into the same rooms instead of a
// box per pane with a wall behind every mullion (the first build, which read as a row of cupboards).
// Vertically they are storeys cut from the pane: ROOM_H tall, and a pane shorter than that is a
// hole in a room's wall, so the floor drops below the sill. The interior is a multiple of the glass's own lit colour, so the
// The room is lit by the sky light reaching the pane (its indirect irradiance, so the AO reaches it
// but the sun's shadow does not: a room is not darker because a tower shades its window), at
// ROOM_LIGHT, and ROOM_GLASS of the plain lit pane is laid back over it as the tint of the glass.
// The streaks then draw over the lot, as before. The first build multiplied the room into the
// pane's own lit colour, and on a face in shade that left a dark multiplied by a dark: every room
// edge was gone.
const ROOM_W = 3.2;
const ROOM_H = 2.8;
const ROOM_DEPTH = 2.2;
const ROOM_EYE = 70;
const ROOM_GLASS = 0.1;
// ...and the streaks and sheen over a room drawn at this share of their strength. At full strength
// they lit the glass on a sunlit face so far past the room behind it that the room was gone: the
// first close-up at zoom 6 showed no difference from the flat pane on any sunlit punched window.
const ROOM_REFLECT = 0.55;
const ROOM_SILHOUETTE = 0.05;
// How bright the room is against the sky light on the glass, and its colour (a warm grey).
const ROOM_LIGHT = 1.2;
const ROOM_K = { ROOM_REFLECT, ROOM_LIGHT, ROOM_W, ROOM_H, ROOM_DEPTH, ROOM_EYE, ROOM_GLASS, ROOM_SILHOUETTE };
const f1 = (x) => x.toFixed(3);
const ROOM_DECLS = /* glsl */ `
varying vec4 vGlossPane;
vec3 roomHash(vec3 p) {
	p = fract(p * vec3(0.1031, 0.1030, 0.0973));
	p += dot(p, p.yxz + 33.33);
	return fract((p.xxy + p.yxx) * p.zyx);
}
float roomBox(vec2 p, vec2 lo, vec2 hi, float px) {
	vec2 e = smoothstep(lo - px, lo + px, p) * (1.0 - smoothstep(hi - px, hi + px, p));
	return e.x * e.y;
}
float roomDisc(vec2 p, vec2 c, float r, float px) {
	return 1.0 - smoothstep(r - px, r + px, length(p - c));
}
vec3 windowRoom(vec4 pane, float along, vec3 d, float seed, float px) {
	float ny = max(1.0, floor(pane.w / ${f1(ROOM_H)} + 0.5));
	vec2 cellSz = vec2(${f1(ROOM_W)}, pane.w / ny);
	vec2 cell = vec2(floor(along / cellSz.x), min(floor(pane.y / cellSz.y), ny - 1.0));
	vec2 p = vec2(along, pane.y) - cell * cellSz;
	vec3 h = roomHash(vec3(cell, seed));
	vec2 roomSz = vec2(cellSz.x, max(cellSz.y, ${f1(ROOM_H)}));
	vec2 lo = vec2(0.0, -(roomSz.y - cellSz.y) * 0.6);
	vec2 hi = lo + roomSz;
	float depth = ${f1(ROOM_DEPTH)} * (0.75 + 0.5 * h.x);
	vec2 dxy = mix(vec2(-1.0), vec2(1.0), step(0.0, d.xy)) * max(abs(d.xy), vec2(1e-4));
	float dz = min(d.z, -1e-4);
	vec2 tWall = (mix(lo, hi, step(0.0, dxy)) - p) / dxy;
	float tBack = depth / -dz;
	float t = min(min(tWall.x, tWall.y), tBack);
	vec3 hit = vec3(p + dxy * t, dz * t);
	float shade = tBack <= t ? 1.0 : (tWall.x <= tWall.y ? 0.62 : (dxy.y < 0.0 ? 0.45 : 0.8));
	shade *= 1.0 - 0.45 * clamp(-hit.z / depth, 0.0, 1.0);
	vec3 h2 = roomHash(vec3(cell, seed + 5.0));
	vec2 b = hit.xy - lo;
	float bx = h2.x * (roomSz.x - 1.0);
	float back = h2.z < 0.5 ? roomBox(b, vec2(bx, 0.0), vec2(bx + 0.9, 2.05), px)
		: roomBox(b, vec2(bx, 1.15), vec2(bx + 1.0, 1.8), px);
	shade *= 1.0 - 0.65 * back * step(tBack, t);
	float tc = depth * (0.35 + 0.3 * h.y) / -dz;
	vec2 c = p + dxy * tc - lo;
	float a = (0.1 + 0.45 * h.y) * roomSz.x;
	float desk = max(roomBox(c, vec2(a, 0.0), vec2(a + 1.3, 0.8), px),
		max(roomBox(c, vec2(a + 0.72, 0.0), vec2(a + 1.18, 1.25), px), roomDisc(c, vec2(a + 0.95, 1.47), 0.19, px)));
	float shelf = roomBox(c, vec2(a, 0.0), vec2(a + 0.9, 1.95), px)
		* (1.0 - 0.35 * roomBox(vec2(c.x, fract(c.y / 0.48)), vec2(a + 0.08, 0.15), vec2(a + 0.82, 0.85), px));
	float plant = max(roomDisc(c, vec2(a + 0.3, 1.05), 0.4, px), roomBox(c, vec2(a + 0.12, 0.0), vec2(a + 0.48, 0.6), px));
	float m = h.z < 0.35 ? desk : (h.z < 0.6 ? shelf : (h.z < 0.9 ? plant : 0.0));
	m *= step(tc, t) * (1.0 - smoothstep(0.3, 0.6, px));
	shade = mix(shade, ${f1(ROOM_SILHOUETTE)}, m);
	return shade * ${f1(ROOM_LIGHT)} * mix(vec3(0.8, 0.82, 0.9), vec3(1.15, 0.98, 0.78), step(0.6, h.x));
}`;
// Runs before WINDOW_STREAKS, so the streaks are reflections on the glass over the room.
const WINDOW_ROOM = /* glsl */ `
		{
			vec3 rN = normalize(cross(dFdx(vGlossWorld), dFdy(vGlossWorld)));
			vec3 rF = inverseTransformDirection(vec3(0.0, 0.0, -1.0), viewMatrix);
			rN = dot(rN, rF) > 0.0 ? -rN : rN;
			vec3 rT = normalize(vec3(-rN.z, 0.0, rN.x) + 1e-5);
			vec3 rL = vGlossWorld - cameraPosition;
			rL -= rF * dot(rL, rF);
			vec3 rV = normalize(rF * ${f1(ROOM_EYE)} + rL);
			float rPx = length(fwidth(vGlossPane.xy)) * 0.7 + 1e-4;
			float rAlong = dot(vGlossWorld, rT);
			float rSeed = floor(dot(vGlossWorld, rN) * 2.0 + 0.5) * 7.3 + floor(vGlossWorld.y - vGlossPane.y + 0.5) * 3.1
				+ dot(rN.xz, vec2(1.3, 2.9));
			if (vGlossPane.z > 0.0) {
				vec3 rRoom = windowRoom(vGlossPane, rAlong, vec3(dot(rV, rT), rV.y, dot(rV, rN)), rSeed, rPx);
				vec3 rSky = reflectedLight.indirectDiffuse / max(diffuseColor.rgb, vec3(1e-3));
				vec3 rIn = rRoom * dot(rSky, vec3(0.2126, 0.7152, 0.0722));
				outgoingLight = mix(rIn, outgoingLight, ${f1(ROOM_GLASS)});
			}
		}`;

if (GPU) bindPaint(GLOSS_UNIFORMS, { WINDOW_PAN, WINDOW_STREAK_PITCH, WINDOW_STREAK_BLUR, WINDOW_STREAK_GAIN, WINDOW_SHEEN, ...ROOM_K, rimOn: () => rimPaintOn() });

const glossFragment = (classic) => /* glsl */ `
	{
		vec3 gN = inverseTransformDirection(gReflN, viewMatrix);
		vec3 gEye = inverseTransformDirection(vec3(0.0, 0.0, 1.0), viewMatrix);
		vec3 gR = reflect(-gEye, gN);
		gR.y = max(abs(gR.y), 0.12);
		gR = normalize(gR);
		vec3 gEnv = mix(uGlossHorizon, uGlossTop, __LOOK_SKY__);
		float gGraze = 1.0 - clamp(gReflN.z, 0.0, 1.0);
		float gMirror = (gFinB.z + gFinB.w * gGraze * gGraze * gGraze
			+ gFinD.x * (0.04 + 0.96 * pow(min(gGraze, 0.88), 5.0)))
			* mix(uGlossMirror, uGloss, gIsPaint);
__LOOK_MIRROR__
		if (uGlossCityOn > 0.5 && gMirror > 0.0) {
			float gT = 0.6;
			float gOcc = 0.0;
			float gHitY = 0.0;
			for (int k = 0; k < 14; k++) {
				vec3 gQ = vGlossWorld + gR * gT;
				if (gQ.y > uGlossCeiling) break;
				vec2 gUV = vec2((gQ.z - uGlossCityBox.y) * uGlossCityBox.w, (gQ.x - uGlossCityBox.x) * uGlossCityBox.z);
${classic ? GLOSS_HIT_CLASSIC : GLOSS_HIT_SOFT}
				gT *= 1.3;
			}
			gEnv = mix(gEnv, uGlossHorizon * uGlossGlobal.y * (0.7 + 0.6 * gHitY / uGlossCeiling), gOcc);
		}
__LOOK_FINAL__
		// Chrome mirrors the world in grey: the robo-taxi's silver taking the sky's blue whole made
		// it a pale blue car at play zoom. Brightness kept, hue mostly dropped.
		gEnv = mix(gEnv, vec3(dot(gEnv, vec3(0.2126, 0.7152, 0.0722))), 0.8 * gIsChrome);
		outgoingLight = mix(outgoingLight, gEnv, clamp(gMirror, 0.0, 1.0));
__ROOM__
${WINDOW_STREAKS}
		if (uGlossGlobal.z > 0.5) outgoingLight = gFinishColor;
	}
`;

// The explored looks' GLSL, dropped into four slots of the layered paint's source. Anything a look
// leaves out keeps the layered paint's line.
//
// **Chameleon** rotates the base colour about the grey axis (Rodrigues), by up to `CHAMELEON_TURN`
// radians as N·V falls from 0.6 — the face-on middle of a roof or flank sits around 0.55 under
// this camera, so the middle of a panel keeps its own colour and only its rolled edges flip.
//
// **Satin** adds a velvet rim, the lift a brushed or fibrous surface gets at grazing angles,
// scaled off the lit colour so it never brightens a panel in shadow.
//
// **Toon** thresholds the glint and the sheen into shapes, quantises the sky into two bands, and
// replaces the clear coat's curve with one hard band past 0.6 graze.
//
// **Rim** is toon with the sheen in the paint's full hue. The rim line (`RIM_LIGHT`, `RIM_SKY`,
// appended to every look but classic unless `?rim=off`) is a hairline of light along the body's silhouette, on the
// edges that face a light and nowhere else. The panels are flat boxes, so nothing in a fragment's
// own normal says it is at an edge; the screen does. Each light steps the fragment a few texels
// toward itself across the AO prepass's depth (`gRimEdge`): if the step lands on something more
// than 0.4 units further back — the road behind the car, or nothing — this fragment is on the
// car's lit edge, and it gets the light's own colour, shadow included, since three has already
// folded the shadow map into `directLight.color`. So the sun lights the edges toward the sun, a
// cop's bar lights the edges toward the bar, a car under a tower's shadow has none, and turning
// a corner moves the line to other edges. A second step straight up-screen adds the sky's colour
// at a fraction of that, the reflection of the sky behind the car.
//
// The first build was a Fresnel on the ellipsoid that fits the body (`vGlossBulge` as a normal):
// on boxes it painted coloured patches over whole corners, and the facets showed through it.
// The step is in texels, not world units, so it is a pen width: 4 half-res texels, ~8 device
// pixels on a phone, which is visible at play zoom and still a line in a close-up.
const CHAMELEON_TURN = 2.3;
const LOOK_DEFAULT_SKY = 'pow(gR.y, 0.6)';
const TOON_SKY = 'step(0.45, gR.y)';
const TOON_SPECULAR = /* glsl */ `{
		vec3 gH = normalize( directLight.direction + geometryViewDir );
		float gLit = step( 0.0, dot( gReflN, directLight.direction ) );
		float gGlintIrr = smoothstep( uToonCut.x, uToonCut.x + 0.004, dot( gSpecN, gH ) ) * gFinA.x;
		float gSh = smoothstep( uToonCut.y, uToonCut.y + 0.01, dot( gReflN, gH ) ) * gFinA.w;
		reflectedLight.directSpecular += directLight.color * gLit * ( gGlintIrr * 1.6 + gSh * gTint );
	}`;
// The rim line, appended to whichever look's specular is in the light loop.
const RIM_LIGHT = /* glsl */ `
	{
		vec2 gRimD = directLight.direction.xy;
		if ( gIsPaint > 0.5 && dot( gRimD, gRimD ) > 1e-6 ) {
			reflectedLight.directSpecular += directLight.color * gRimColor() * uRim.a
				* gCarSized() * gRimEdge( normalize( gRimD ) );
		}
	}`;
// ...and the sky's share, appended to the look's final slot.
// **Streaks.** A box panel reflects one point of the sky edge to edge, so no environment can
// slide across it (Tyler, 2026-10-17: the reflection washed the taxi out). These are painted on
// instead, the way a toy car or an illustration fakes chrome: on each flank and end a horizon
// line, sky above it and a little ground below; across every panel two diagonal light bands, one
// broad and one thin. Keyed to the body's own box, so they ride the car, and slid along the panel
// by the flank's facing, so they move as the car turns. Mixed toward the sky's colour rather than
// added, so a bright panel cannot blow out to white, and only on bodies up to about a truck's
// size: the harbour's ships wear this paint too, and on a 20-unit hull the bands turned the
// whole ship pale (Tyler, 2026-10-17).
const STREAKS = /* glsl */ `
	float sOn = uStreak.x * gCarSized();
	if (gIsPaint > 0.5 && sOn > 0.0) {
		vec3 sP = (vGlossObj - uGlossCentre) * uGlossInvHalf;
		vec3 sN = abs(normalize(cross(dFdx(vGlossObj), dFdy(vGlossObj))));
		bool sTop = sN.y > 0.7;
		vec2 sUV = sTop ? sP.xz : sN.z > sN.x ? sP.xy : sP.zy;
		float sShift = sTop ? 0.0 : 0.6 * normal.x;
		float sS = sUV.x + 0.7 * sUV.y + sShift;
		float sW = fwidth(sS) + 1e-4;
		float sBand = smoothstep(0.16 + sW, 0.16 - sW, abs(sS + 0.35))
			+ 0.8 * smoothstep(0.05 + sW, 0.05 - sW, abs(sS - 0.2));
		float sH = sTop ? 0.0 : sUV.y + 0.45;
		float sHW = fwidth(sH) + 1e-4;
		float sSky = sTop ? 0.0 : smoothstep(-sHW, sHW, sH);
		float sLine = sTop ? 0.0 : smoothstep(0.06 + sHW, 0.0, abs(sH - 0.03));
		// The sky's own colour lifted toward its own brightness in white, so the bands are pale by
		// day and fade with the sky at night instead of staying white.
		vec3 sCol = uGlossTop + 0.8 * vec3(dot(uGlossTop, vec3(0.2126, 0.7152, 0.0722)));
		outgoingLight *= 1.0 - sOn * 0.18 * (sTop ? 0.0 : 1.0 - sSky);
		outgoingLight = mix(outgoingLight, sCol, clamp(sOn * (0.45 * sBand + 0.06 * sSky + 0.4 * sLine), 0.0, 1.0));
	}`;
const RIM_SKY = /* glsl */ `
		outgoingLight += uGlossTop * gRimColor() * uRimShape.y * gIsPaint * gCarSized() * gRimEdge(vec2(0.0, 1.0));`;
// After <packing>, which the gloss uniforms are not: hung on the light chunk's include instead.
const RIM_EDGE_FN = /* glsl */ `
// How far the scene behind this fragment drops away one step along dir: 1 where the step lands
// off the body (on the road, or on nothing), 0 where it lands on the body itself.
// Only for a fragment the prepass drew: anything not marked as an occluder (the helicopter, the
// plane, the river boats) finds the ground far behind its own pixel as well as behind the step,
// so without this check every lit face of it was edge and it came out white (Tyler, 2026-10-17).
//
// The gap is measured against this fragment's own plane carried along the step (gZGrad), not its
// flat depth. Under this camera a bonnet or roof recedes 1.5 units of depth per unit up-screen, so
// a half-unit step along the panel itself already cleared the 0.4 threshold and read as an edge;
// where it landed on the half-res buffer then flipped row by row, and the taxi's flat panels came
// out in zebra stripes of rim light at 2x (Tyler, 2026-10-17).
float gRimEdge(vec2 dir) {
	vec2 uv = gl_FragCoord.xy * uAOTexel;
	float own = (unpackRGBAToDepth(texture2D(tRimDepth, uv)) - gl_FragCoord.z) * uRimDepthScale;
	if (own > uRimShape.x) return 0.0;
	vec2 step = dir * uRimStep;
	float plane = gl_FragCoord.z + dot(gZGrad, step / uAOTexel);
	float gap = (unpackRGBAToDepth(texture2D(tRimDepth, uv + step)) - plane) * uRimDepthScale;
	return smoothstep(uRimShape.x, uRimShape.x + 0.3, gap);
}
// The tint, or the paint's own hue at full strength (uRimShape.w = 1, ?rim=paint).
vec3 gRimColor() {
	return mix(uRim.rgb, gRimHue, uRimShape.w);
}
`;
const PAINT_LOOKS = {
  chameleon: {
    base: `
		{
			float gTurn = ${CHAMELEON_TURN.toFixed(2)} * gIsPaint * smoothstep(0.6, 0.0, gNV);
			const vec3 gK = vec3(0.57735);
			diffuseColor.rgb = max(diffuseColor.rgb * cos(gTurn) + cross(gK, diffuseColor.rgb) * sin(gTurn)
				+ gK * dot(gK, diffuseColor.rgb) * (1.0 - cos(gTurn)), 0.0);
		}`,
  },
  satin: {
    final: `
		outgoingLight += outgoingLight * gIsPaint * 1.1 * gGraze * gGraze * gGraze;`,
  },
  toon: {
    sky: TOON_SKY,
    mirror: `
		gMirror += gIsPaint * 0.5 * step(0.6, gGraze) * uGloss;`,
    specular: TOON_SPECULAR,
  },
  rim: {
    sky: TOON_SKY,
    specular: TOON_SPECULAR,
  },
  real: {},
};

/**
 * The one patch every lit prop material carries — screen-space AO and the shadow tint.
 *
 * **AO: indirect only.** Occlusion is a statement about how much of the sky reaches a crease, not
 * about whether the sun does — and this game's whole look is one lit face per building at golden
 * hour. Folding AO into the direct term as well greys those faces off and buys nothing the sun's
 * own shadow map isn't already saying.
 */
/**
 * Which parts of the painterly look a material compiles, decided when three compiles it. `kind` is
 * the brush tag (`PAINT_KIND`); `edge` and `foot` are the terminator tint and the wall-foot fade,
 * which the streets-only look runs at 0 and so leaves out of every program. `world` is whether
 * anything is left that needs the fragment's world position. A tuning panel that wants either back
 * has to move the uniform before the city compiles, or set `needsUpdate` on the materials.
 */
function paintPlan(material) {
  const kind = material.userData.brush ?? 0;
  const edge = PAINT_UNIFORMS.uEdge.value > 0;
  const foot = PAINT_UNIFORMS.uHeightGrad.value > 0;
  return { kind, edge, foot, world: kind > 0 || foot };
}

function patchProp(material, { ao = true, gloss = null } = {}) {
  // Without this the patch silently does nothing. Three builds the program cache key from the
  // material's *parameters*, before `onBeforeCompile` has touched the source, so a patched
  // flat-shaded Lambert collides with every unpatched one sharing those parameters and
  // `acquireProgram` hands back whichever compiled first. This city is nothing but flat-shaded
  // Lambert — it is the same trap that once drew the diamond's fill with a building's shader.
  const useAO = aoEnabled && ao;
  const key = `prop${useAO ? '-ssao' : ''}`
    + `${gloss ? `-gloss${classicPaint ? '-classic' : paintLook === 'layered' ? '' : `-${paintLook}`}${rimPaintOn() ? '-rim' : ''}${gloss.room ? '-room' : ''}` : ''}`
    + `${cloudsEnabled ? '-clouds' : ''}${painterlyEnabled ? '-paint10' : ''}`;
  // The painterly part is read when three asks, not now: the brush is tagged on the material after
  // `propMaterial()` returns (main.js `brush`), and it decides what compiles (see `paintPlan`).
  // Snow is read when three asks too: the water opts out on the material after it is made.
  const snowy = () => snowCompiled && !gloss && material.userData.snow !== false;
  material.customProgramCacheKey = painterlyEnabled
    ? () => { const p = paintPlan(material); return `${key}-b${p.kind}${p.edge ? '-edge' : ''}${p.foot ? '-foot' : ''}${snowy() ? `-snow${material.userData.snowDeck ? '-deck' : ''}` : ''}`; }
    : () => `${key}${snowy() ? `-snow${material.userData.snowDeck ? '-deck' : ''}` : ''}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, AO_UNIFORMS, SHADOW_UNIFORMS);
    if (cloudsEnabled) Object.assign(shader.uniforms, CLOUD_UNIFORMS);
    const paint = painterlyEnabled ? paintPlan(material) : null;
    if (paint) Object.assign(shader.uniforms, PAINT_UNIFORMS);
    const snow = snowy();
    if (snow) {
      Object.assign(shader.uniforms, SNOW_UNIFORMS, TRAIL_UNIFORMS);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
varying vec3 vSnowWorld;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
	{
		vec4 sw = vec4(transformed, 1.0);
		#ifdef USE_INSTANCING
		sw = instanceMatrix * sw;
		#endif
		vSnowWorld = (modelMatrix * sw).xyz;
	}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vSnowWorld;
${material.userData.snowDeck ? '#define SNOW_DECK\n' : ''}${SNOW_GLSL}${TRAIL_GLSL}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
${SNOW_FRAGMENT}`);
      if (!shader.vertexShader.includes('vSnowWorld = (modelMatrix')) throw new Error('snow: vertex hook missed');
      if (!shader.fragmentShader.includes('diffuseColor.rgb = snowCover')) throw new Error('snow: fragment hook missed');
    }
    if (paint?.world) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
varying vec3 vPaintWorld;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
	{
		vec4 pw = vec4(transformed, 1.0);
		#ifdef USE_INSTANCING
		pw = instanceMatrix * pw;
		#endif
		vPaintWorld = (modelMatrix * pw).xyz;
	}`);
      if (!shader.vertexShader.includes('vPaintWorld = (modelMatrix')) throw new Error('painterly: vertex hook missed');
    }
    if (gloss) {
      // The shared bag plus this body's own shape and paint share, which differ between a car, a
      // truck's cab and the taxi while the source does not — so per material, under one cache key.
      const look = classicPaint ? {} : PAINT_LOOKS[paintLook] ?? {};
      const rim = rimPaintOn();
      Object.assign(shader.uniforms, GLOSS_UNIFORMS, {
        uGloss: { value: gloss.amount },
        uGlossMirror: { value: gloss.mirror },
        uGlossCentre: { value: gloss.centre },
        uGlossInvHalf: { value: gloss.invHalf },
      });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
attribute float aFinish;
uniform vec3 uGlossCentre;
uniform vec3 uGlossInvHalf;
varying vec3 vGlossWorld;
varying vec3 vGlossBulge;
varying vec3 vGlossObj;
varying float vGlossFinish;${gloss.room ? `
attribute vec4 aPane;
varying vec4 vGlossPane;` : ''}`)
        .replace('#include <project_vertex>', `#include <project_vertex>
${GLOSS_VERTEX}${gloss.room ? '\n\tvGlossPane = aPane;' : ''}`)
        .replace('#include <color_vertex>', GLOSS_COLOR_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D tGlossCity;
uniform float uGlossCityOn;
uniform vec4 uGlossCityBox;
uniform float uGlossCeiling;
uniform vec3 uGlossTop;
uniform vec3 uGlossHorizon;
uniform vec4 uFinishA[8];
uniform vec4 uFinishB[8];
uniform vec4 uFinishC[8];
uniform vec4 uFinishD[8];
uniform vec4 uGlossGlobal;
uniform float uGloss;
uniform float uGlossMirror;
uniform vec4 uRim;
uniform sampler2D tRimDepth;
uniform vec2 uRimStep;
uniform float uRimDepthScale;
uniform vec4 uRimShape;
uniform vec2 uToonCut;
uniform vec2 uFlip;
uniform vec4 uStreak;
uniform vec3 uGlossCentre;
uniform vec3 uGlossInvHalf;
varying vec3 vGlossWorld;
varying vec3 vGlossBulge;
varying vec3 vGlossObj;
varying float vGlossFinish;
vec4 gFinA;
vec4 gFinB;
vec4 gFinC;
vec4 gFinD;
float gIsPaint;
float gIsWindow;
float gIsChrome;
vec3 gFinishColor;
vec3 gSpecN;
vec3 gReflN;
vec2 gZGrad;
// 1 on a body up to about a truck's size, 0 on anything much bigger. The harbour's ships wear the
// cars' paint, and both the rim and the streaks are car-scale details: on a 20-unit hull the rim
// lit the bow white and the streaks turned the whole ship pale (Tyler, 2026-10-17).
float gCarSized() {
	return 1.0 - smoothstep(3.0, 4.0, 1.0 / min(uGlossInvHalf.x, uGlossInvHalf.z));
}
${classicPaint ? 'float gFlake;' : GLOSS_PAINT_DECLS}${gloss.room ? ROOM_DECLS : ''}`)
        .replace('#include <lights_phong_pars_fragment>', (rim ? RIM_EDGE_FN : '') +
          THREE.ShaderChunk.lights_phong_pars_fragment.replace(GLOSS_SPECULAR_FROM,
            classicPaint ? GLOSS_SPECULAR_CLASSIC
              : (look.specular ?? GLOSS_SPECULAR_TO) + (rim ? RIM_LIGHT : '')))
        .replace('#include <color_fragment>', `#include <color_fragment>
${GLOSS_COLOR}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
${classicPaint ? GLOSS_NORMAL_CLASSIC : GLOSS_NORMAL.replace('__LOOK_BASE__', look.base ?? '')}`)
        .replace('#include <envmap_fragment>', `#include <envmap_fragment>
${glossFragment(classicPaint || paintLook === 'toon' || paintLook === 'rim')
  .replace('__LOOK_SKY__', look.sky ?? LOOK_DEFAULT_SKY)
  .replace('__LOOK_MIRROR__', look.mirror ?? '')
  .replace('__LOOK_FINAL__', (look.final ?? '') + (rim ? RIM_SKY : '') + STREAKS)
  .replace('__ROOM__', gloss.room ? WINDOW_ROOM : '')
  .replace('WINDOW_REFLECT', gloss.room ? f1(ROOM_REFLECT) : '1.0')}`);
      if (gloss.room && !shader.fragmentShader.includes('windowRoom(vGlossPane')) throw new Error('gloss: room hook missed');
      // Never a blind replace (CLAUDE.md): a hook that matched nothing is a matte car and no error.
      for (const marker of ['attribute float aFinish', 'vGlossFinish = aFinish', 'aFinish > 2.5 && aFinish < 4.5']) {
        if (!shader.vertexShader.includes(marker)) throw new Error(`gloss: vertex hook missed (${marker})`);
      }
      for (const marker of ['uniform float uGloss;', 'gFinA = uFinishA', 'gSpecN = normalize',
        'gGlintIrr', 'gMirror']) {
        if (!shader.fragmentShader.includes(marker)) throw new Error(`gloss: fragment hook missed (${marker})`);
      }
    }

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tAmbientOcclusion;
uniform vec2 uAOTexel;
uniform vec3 uShadowColor;
uniform float uShadowTint;${paint ? PAINT_COMMON : ''}${paint?.world ? `
#define PAINT_KIND ${paint.kind}.0${paint.foot ? `
#define PAINT_FOOT` : ''}
varying vec3 vPaintWorld;` : ''}${cloudsEnabled ? `
uniform float uCloudCover;
uniform float uCloudFloor;
uniform float uCloudTime;
uniform float uCloudScale;
uniform vec2 uCloudDrift;
uniform mat4 uCloudViewInv;
uniform vec4 uCell;
uniform float uCellEdge;
uniform float uCellTime;
uniform vec4 uCellShape;
uniform vec4 uCellLight;
uniform float uCellFlash;
${CLOUD_GLSL}` : ''}`);

    if (useAO) {
      // Three's own AO hook is the right seam: `reflectedLight` is complete by then and
      // `outgoingLight` has not been summed yet. Screen space, so the lookup is the fragment's
      // own position on screen — no uv, no second set of attributes.
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
	reflectedLight.indirectDiffuse *= texture2D(tAmbientOcclusion, gl_FragCoord.xy * uAOTexel).r;`);
    }

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
${cloudsEnabled ? CLOUD_LIGHT : ''}
${SHADOW_LIGHT}
${paint?.edge ? PAINT_LIGHT : ''}`);

    // Before the haze, so the painterly tint sits behind the same air as the surface under it.
    if (paint?.world) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <fog_fragment>', `${PAINT_FRAGMENT}
#include <fog_fragment>`);
    }
  };
}

/** The shared material for every merged prop mesh. */
/**
 * @param ao  false to leave this material out of the screen-space AO lookup.
 *
 * **A transparent surface has to opt out, and the reason is the rule in `markOccluder`.** That
 * function refuses to put a transparent mesh in the AO depth prepass — quite rightly, since a
 * surface you can see through has no business writing depth. But receiving is the default here, so
 * a translucent prop lit by this material samples the occlusion of *whatever is behind it*, which
 * is the exact failure `main.js` warns about beside `markOccluder` and is invisible until the
 * thing behind it is interesting.
 *
 * The river is where it stopped being invisible. Its water sits at the bottom of a two-unit
 * channel, so inside the city it sampled the walls' own crease and went nearly black, while the
 * stretch running off the end of the island had an empty AO buffer behind it and came out at full
 * brightness — a pale wedge shooting out of the river mouth, with the discontinuity landing
 * exactly on the coast. Nothing about the water changed across that line except what it was
 * reading out of a buffer it is not in.
 *
 * The asphalt's own fade skirt (`asphaltFade` in city/ground.js) is the other transparent
 * `propMaterial` in the project and has the same hole in it. It gets away with it because it lives
 * out past the ring road where the AO buffer is empty anyway, so its lookup is uniformly 1 — left
 * alone here rather than changed on spec.
 */
export function propMaterial({ ao = true, gloss = null, cutout = null, smooth = false } = {}) {
  const paint = gloss ? glossShape(gloss) : null;
  // Phong for the light loop its specular term sits in (see GLOSS_SPECULAR_TO), not for its own
  // specular, which the patch replaces outright.
  const params = { vertexColors: true, flatShading: true };
  const nodes = gpuMaterials();
  const material = nodes
    ? (paint ? new PaintNodeMaterial(params, paint) : new PropLambertNodeMaterial(params))
    : (paint ? new THREE.MeshPhongMaterial(params) : new THREE.MeshLambertMaterial(params));
  // Unconditional now: the shadow tint rides in the same patch and is always available. See
  // SHADOW_UNIFORMS for why it does not need a flag of its own.
  // `cutout`: an alpha map, cut at half rather than blended, so the surface still writes depth and
  // needs no sorting. Smooth-shaded so the geometry's own normals are the ones lit — the parks'
  // grass cards carry the ground's normal, and a flat-shaded card would light as its own face
  // (city/grass.js).
  if (cutout && !paint) {
    material.alphaMap = cutout;
    material.alphaTest = 0.5;
    material.flatShading = false;
  }
  // `smooth`: light from the geometry's own normals instead of the screen-space derivative. Facets
  // survive it — `bakeColors` hands every non-indexed face its own normal — so the only surfaces
  // that come out soft are the ones that were given soft normals on purpose: the tree crowns
  // (`treeParts`, city/props.js).
  if (smooth && !paint) material.flatShading = false;
  // A smooth body's normals are the point of it (see SMOOTH_BODY); everything else a vehicle
  // carries comes out of `bakeColor` with flat ones and so draws as it did.
  // `smooth` counts here too, for a glossy dome that wants the same (the bank's, city/bank.js).
  if (paint && (SMOOTH_BODY || smooth)) material.flatShading = false;
  if (nodes) {
    // The WebGPU twin carries the shadow tint (util/gpumaterial.js). What `patchProp` adds beyond
    // that is still to port, and is listed here so `__taxi.unported()` can say so per mesh.
    material.userData.unported = [];
    // Read by the lighting model as it is built: whether this surface is occluded (game/gpuframe.js).
    material.userData.ao = ao;
    // The uber layer (city/procmat.js), so the Edit card can give any prop a material. Not on a
    // vehicle (`gloss` has finishes of its own) or an alpha-cut card (grass and leaves, a few
    // pixels each). Water and anything emissive come through here too, harmlessly: the layer
    // compiles to nothing on a mesh without `aMat`, and a stamped mesh pays for a pattern only on
    // the parts given one. Measured on a headless boot: see docs/rendering.md.
    if (!paint && !cutout && !MATPROPS_CLASSIC) patchProc(material);
    return material;
  }
  patchProp(material, { ao, gloss: paint });
  return material;
}

/**
 * A copy of a `propMaterial()` that still draws like it. `Material.clone()` copies parameters only,
 * and the patch lives on the instance (`onBeforeCompile`, `customProgramCacheKey`), so a plain
 * clone is stock three Phong/Lambert — no paint, no shadow tint, no AO. That is what a wreck copied
 * off a live vehicle is made of, and the plain clone made the fire engine turn into a different,
 * matte truck on the frame the taxi hit it.
 */
export function cloneProp(material) {
  const copy = material.clone();
  copy.onBeforeCompile = material.onBeforeCompile;
  copy.customProgramCacheKey = material.customProgramCacheKey;
  return copy;
}

/**
 * Vehicle finishes for `propMaterial({ gloss })`. What is paint, glass, metal or tyre comes from
 * the geometry's `aFinish` (`setFinish`) and how each behaves from `FINISH_DEFAULTS`; this only
 * says where the bent normals' curve is centred.
 *
 * @param gloss.geometry  the part, whose bounding box the curve is centred on.
 * @param gloss.floor     ignore everything below this y when centring — on a body, the sill, so
 *                        the wheels hanging below it don't pull the crown down toward the road.
 * @param gloss.amount    this material's multiplier on paint's reflection: the taxi a touch more
 *                        than the fleet, a cargo box less.
 * @param gloss.mirror    the same for every other finish — glass, metal, tyre. 1 on every vehicle.
 */
function glossShape({ geometry, floor = -Infinity, amount = 1, mirror = 1, room = false }) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const lo = Math.max(box.min.y, floor);
  const centre = new THREE.Vector3((box.min.x + box.max.x) / 2, (lo + box.max.y) / 2,
    (box.min.z + box.max.z) / 2);
  const invHalf = new THREE.Vector3(
    2 / Math.max(box.max.x - box.min.x, 1e-3),
    2 / Math.max(box.max.y - lo, 1e-3),
    2 / Math.max(box.max.z - box.min.z, 1e-3),
  );
  return { amount, mirror, centre, invHalf, room };
}

/**
 * The other half of that pair: the recipe for everything **unlit** — every game marker, every
 * effect drawn as flat colour, and the handful of lamps and rotor discs that a light source has no
 * say over.
 *
 * All it does is turn the haze off (`game/scene.js`), and the rule it carries is **anything that
 * doesn't take the sun doesn't take the air either**. It is the same argument that made these
 * materials unlit in the first place. A fare's disc is painted in that fare's clock and a ring at
 * the back of the board is the one the player is furthest from and most needs to read; a wreck is
 * meant to look identical at midnight and at golden hour. Both of those survive the day/night cycle
 * precisely *because* nothing in the lighting reaches them — and fog is lighting. Distance-fogged,
 * a marker across town would report a colour between its own and the sky's, which for a marker
 * whose entire content is its hue means reporting the wrong time remaining.
 *
 * So: if it is `MeshBasicMaterial`, it comes through here. `tools/probe.mjs` scans the source for
 * the ones that don't — the exemption is an invisible raycast box, which draws nothing to fog.
 */
export function unlitMaterial(params = {}) {
  return new THREE.MeshBasicMaterial({ fog: false, ...params });
}
