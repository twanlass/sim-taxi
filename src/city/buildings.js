import { edgeLotParts, swapParts, tradedLot } from './blockswaps.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FINISH, bakeColor, bakeColors, hash01, propMaterial, setFinish, stampEntry } from '../util/geo.js';
import { BUILDING_COLORS, color, jitterColor } from '../palette.js';
import { makeRng, valueNoise2D } from '../util/rng.js';
import { KERB_H } from './ground.js';
import { SCALE2_CLASSIC } from './grid.js';
import { benchParts, plantedCrowns, treeParts, treeShape } from './props.js';
import { buildBank, bankDomeMesh, chooseBankLot } from './bank.js';
import { chooseVetSite } from './vetclinic.js';
import { chooseDonutSite } from './donutshop.js';
import { chooseBillboardSite } from './billboard.js';
import { chooseCraneSite } from './crane.js';
import { chooseLoftSite, PIGEONS_CLASSIC } from './pigeonloft.js';
import { planLTrain } from '../game/ltrain.js';
import { flatironParts } from './flatiron.js';
import { brownstoneRow } from './brownstones.js';
import {
  GLASS_RECESS, RECESS_PIER, WALLS_CLASSIC, WALL_STYLE, fillWalls as fillFacade, frameMesh, patchWalls, recessShell, stampWall,
  windowFrames,
} from './facade.js';
import { MAT, fillMat, patchProc, stampMat } from './procmat.js';

const FLOOR_H = 2.6;
// The ground floor is its own storey height. A shopfront is taller than the flats above it, and
// the difference is most of what makes a building read as having a *base* rather than as a box
// with windows starting at the pavement.
//
// 3.4 since the scale pass (grid.js, `SCALE2_CLASSIC`). At 2.4 the ground storey was 0.97 of the
// taxi's height and its door 1.95 — 0.59 of the 3.3-unit rider walking up to it, with the person
// shrunk to 2.72 alongside. The door is this less 0.45, so 2.95 now: the rider plus a tenth. A
// real shopfront is ~2.5 car heights; this goes about halfway (1.38 of the taxi), because every
// unit a one-storey shop gains is 1.54 more units of street hidden behind it from this camera.
const GROUND_H = SCALE2_CLASSIC ? 2.4 : 3.4;
// The least a building that never sets back stands to its roof, kerb excluded: the ground storey
// and a parapet's worth over it. `buildTower` cut a tower's first tier to 55–80% of its drawn
// height and threw away a remainder under 4, so a building drawn at the 5-unit floor came out at
// 2.75–4 — under its own ground storey's string course on the low end, and 73 of 291 buildings
// across eight seeds shorter than the 3.5-unit box truck parked in front of them. The draw itself
// is untouched, so every other building and every `rng` call is where it was.
const ONE_STOREY_MIN = SCALE2_CLASSIC ? 0 : GROUND_H + 0.9;
// What a lot gives up to its neighbour on a side that is not a street. `INSET` on every side put
// 1.7 units of alley between every pair of shops, which on lots 4.8–7.2 wide is what left the
// median shop front at 3.6 against a 4.07 taxi. Shops on a street share walls; this keeps a hair
// of gap so two wall planes never meet coplanar, and the street sides keep `INSET` — so the kerb
// marks, the bank's band and every sightline measured off a street face do not move.
const PARTY_INSET = SCALE2_CLASSIC ? null : 0.2;
const MIN_LOT = 4.2;

// Façade rhythm. At play zoom one world unit is about 7.7px (see docs/rendering.md), so a window
// this size is 8×11 pixels — the smallest thing that still reads as a window rather than as
// dirt on the wall. Below about 0.8 units they stop separating from each other and the whole
// façade goes grey.
const BAY = 2.3;          // horizontal pitch between window centres
const WIN_W = 1.05;
const WIN_H = 1.4;
const SILL = 0.55;        // sill height above the floor line
// How far an opening stands off the wall it is punched into. Small enough not to read as a
// pilaster from any angle, large enough to beat depth precision at DISTANCE = 400.
const EPS = 0.03;
// A shopfront's glass, up from the kerb: 1.1 to 2.5, which puts the sill at the waist of the 3.3-unit
// person walking past and the head a frame's width under the door's (2.95). It was 0.5 to 1.7, set
// for the 2.4 storey, and the scale pass raised the storey, the door and the people round it and left
// the glass at their shins ("windows on our generic buildings are drawn at ground level", Tyler,
// 2026-12-30).
const SHOP_SILL = SCALE2_CLASSIC ? 0.5 : 1.1;
const SHOP_H = SCALE2_CLASSIC ? 1.2 : 1.4;
// The ground-storey row on a building's blank sides: its floor line off the kerb, set so its sills
// are on the shopfront's line round the corner (and, being WIN_H tall, its heads too), under the
// string course at 3.34; and the least tier it is worth cutting into.
const GROUND_ROW = SCALE2_CLASSIC ? 0.2 : SHOP_SILL - SILL;
const GROUND_ROW_MIN = 2.5;
// The window surrounds' colour against their wall (city/facade.js).
const FRAME_TINT = 1.0;

/**
 * Nothing on a roof may reach past this.
 *
 * The ambient aeroplane cruises at 26 units at the bottom of its jitter and `tools/probe.mjs`
 * asserts four units of clearance under its belly, which puts the hard ceiling at 20.9. Roof
 * furniture is the only thing here that can reach it — the tallest possible tower is 16.4 to its
 * parapet — so the water tower and the mast are *conditional on fitting under this*, and fall
 * back to something shorter rather than being clamped into a stump. The probe asserts the
 * clearance across seeds; this is what makes the assertion hold by construction.
 */
export const SKYLINE_CEILING = 20.5;

// Curtain wall on the two cool envelopes, punched openings on the masonry. A rule rather than a
// roll: a glass tower with holes cut in it and a brick walk-up glazed floor to ceiling are both
// wrong, and tying the façade to the envelope colour means the city never builds either.
const CURTAIN_WALL = new Set(['glass', 'slate']);

// Sides are the city's own direction encoding — 0..3 meaning +X, +Z, -X, -Z (see docs/city.md), so
// a façade index is the same number the traffic model uses for the road it faces.
const SIDE_OUT = [[1, 0], [0, 1], [-1, 0], [0, -1]];
// The tangent that runs along each face, chosen so that `tangent × up` is the outward normal.
// That is what winds the quads below the right way round, and it is asserted rather than
// eyeballed — see "a façade faces out of its wall" in tools/probe.mjs.
const SIDE_TAN = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/**
 * A stop darker than the colour handed in.
 *
 * Cornices and ledges are cut from the building's own envelope rather than from a shared grey.
 * A flat `roof` grey on top of every mass was tried first and it drained the city: at play zoom a
 * building is forty pixels tall, a third of which is then the same dark cap as its neighbour's,
 * and the tan/brick/concrete families stop telling each other apart. Darkening the body keeps the
 * colour and still reads as a ledge, because the sun is low enough that the underside of one is
 * in shadow anyway.
 */
function shade(col, amount = 0.78) {
  return col.clone().multiplyScalar(amount);
}

// sRGB-linear to OKLab, for the roof's contrast test below. Three's colours are linear already.
function oklab(c) {
  const l = Math.cbrt(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b);
  const m = Math.cbrt(0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b);
  const s = Math.cbrt(0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/**
 * The deck inside a flat roof's lip: one grey off `ROOF_GREYS`, the one nearest the middle of the
 * ladder that stands at least `ROOF_MIN_CONTRAST` from the walls as lit (`roofContrast`).
 *
 * Tyler, 2026-11-27: "make sure that building roof color is not the same as the building body."
 * It was the body at 0.67, and at 4:24 PM the deck takes about as much sun as the lit wall does,
 * so the darkening was spent on the lighting and the two read as one colour (measurements at
 * `DECK_LIGHT`). Two tries came first. A roofing finish of its own, charcoal tar or warm gravel,
 * read as random; a shade of the wall's own colour (half the body, or lighter on dark walls) put
 * pink-brick and sage decks on top and he liked a slate tower's old grey deck better: "lets just
 * try shades of gray for rooftops instead". So every deck is neutral, and only its value is
 * picked. Nearest the middle rather than the most contrasting, because the most contrasting is
 * always an end of the ladder: charcoal on every light building and near-white on every dark one.
 * As drawn: concrete, brick and glass take the third grey, pale and the bank the fourth, tan the
 * fifth, slate the second (jitter moves a building a step either way). The lip stays the body darkened, so it frames the deck in the
 * building's own colour. Held by `tools/probe.mjs`.
 */
export const ROOF_GREYS = ['#3E4146', '#4F5257', '#606368', '#72757A', '#85888C', '#9A9C9F', '#AEB0B2'];
export const ROOF_MIN_CONTRAST = 0.09;
const ROOF_ORDER = [3, 2, 4, 1, 5, 0, 6];
export function roofDeck(wall) {
  const greys = ROOF_GREYS.map((h) => color(h));
  const score = greys.map((g) => roofContrast(wall, g));
  const pick = ROOF_ORDER.find((i) => score[i] >= ROOF_MIN_CONTRAST)
    ?? score.indexOf(Math.max(...score));
  return greys[pick];
}

// The light on a deck and on a shaded wall, per channel, relative to the sunny wall. Measured off
// one tan block in a WebGL render (deck (135, 130, 97) at 0.67 of the body, lit wall
// (157, 149, 109), shaded wall (80, 95, 112)): the deck takes a touch more than the sunny wall,
// and the shaded wall is lit by sky, so it loses red and keeps its blue.
const DECK_LIGHT = [1.07, 1.10, 1.15];
const SHADE_LIGHT = [0.23, 0.37, 1.06];

/**
 * How far a deck sits from the wall under it, as it is lit: the smaller OKLab distance to the
 * sunny wall and to the shaded one. The deck is scaled by the light it takes against the sunny
 * wall (~1.07, from the tan block in palette.js) and the shaded wall by its own (~0.35).
 */
export function roofContrast(wall, deck) {
  const lit = (c, [r, g, b]) => oklab(new THREE.Color(c.r * r, c.g * g, c.b * b));
  const d = lit(deck, DECK_LIGHT);
  const dist = (k) => Math.hypot(...lit(wall, k).map((v, i) => v - d[i]));
  return Math.min(dist([1, 1, 1]), dist(SHADE_LIGHT));
}

// `?roofs=classic` keeps the solid cap every flat roof used to be: one box, deck on its top face.
// Headless tools have no `location` and take `ROOFS=classic` from the environment.
export const ROOFS_CLASSIC = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('roofs') === 'classic'
  : globalThis.process?.env?.ROOFS === 'classic';

// `?windows=classic` keeps the glass in the merged building mesh as plain vertex colour: the faux
// sky gradient below and nothing else. The default takes every pane out into a glass mesh of its own
// on the cars' paint shader (`glassMeshes`), so it mirrors the street opposite. Headless tools take
// `WINDOWS=classic` from the environment.
export const WINDOWS_CLASSIC = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('windows') === 'classic'
  : globalThis.process?.env?.WINDOWS === 'classic';

// `?interiors=classic`: the glass as a flat tinted pane, with no room behind it (see `stampPanes`).
export const INTERIORS_CLASSIC = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('interiors') === 'classic'
  : globalThis.process?.env?.INTERIORS === 'classic';

// The parapet: how wide the lip is, and how far the deck inside it sits below its top. The lip is
// cut *down* into the cap rather than standing up off it, so the roofline the city's occlusion
// arithmetic was measured against (`cornerSeen`, the bank, the garage door) does not move — only
// the deck drops, and everything on a roof stands on `deck`, so the furniture, the helipad and
// the roosting pigeons go down with it.
const LIP_W = 0.28;
export const ROOF_SINK = 0.22;

/**
 * A flat roof's cap as a slab with a lip round its edge: the outer box `w × h × d` from `base`,
 * hollowed `ROOF_SINK` deep inside a `LIP_W` rim. Returns the deck height — the floor inside the
 * lip, which is what anything standing on the roof stands on.
 *
 * Five boxes rather than one: the floor, then the rim as two long sides and two short ones that
 * fill between them, so no two pieces overlap and nothing is coplanar but the seams. The floor is
 * a stop darker than the rim — the same cut-from-the-envelope colour, read as the lip's own
 * shadow — because at play zoom the sink is two pixels deep and the colour step is most of what
 * says it is there.
 */
/**
 * How much thicker a cap has to be to keep its roof planes off every cap it overlaps.
 *
 * A cap oversails its walls, so wherever two masses meet — the wings of a courtyard block, two lots
 * on one block — their caps overlap by a few tenths, and each cap has two up-facing levels: the sunk
 * deck and the lip round it, `ROOF_SINK` apart. Heights are drawn at random and several are floors
 * (a back wing at `centrality` 0 is exactly 5.2), so one cap's deck or lip lands on the other's now
 * and then: a strip of tie down the corner where both levels show (tools/zfight.mjs, city 11). Grown
 * from the top rather than lifted, so the cap still sits on its walls; no rng draw, so nothing
 * downstream reshuffles. Remembered per `parts` array, which is one per city.
 */
const CAP_CLEAR = 0.02;
const capsByParts = new WeakMap();
function capClearance(parts, w, h, d, x, base, z) {
  let caps = capsByParts.get(parts);
  if (!caps) capsByParts.set(parts, caps = []);
  const rect = { x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 };
  const near = caps.filter((c) => c.x0 < rect.x1 && rect.x0 < c.x1 && c.z0 < rect.z1 && rect.z0 < c.z1);
  let grow = 0;
  for (let pass = 0; pass < 8; pass++) {
    const top = base + h + grow;
    const levels = [top, top - ROOF_SINK];
    if (!near.some((c) => c.levels.some((l) => levels.some((m) => Math.abs(l - m) < CAP_CLEAR)))) break;
    grow += CAP_CLEAR;
  }
  const top = base + h + grow;
  caps.push({ ...rect, levels: [top, top - ROOF_SINK] });
  return grow;
}

export function lippedCap(parts, w, h, d, x, base, z, col, floorCol = roofDeck(col), { deck: stampDeck = (g) => g } = {}) {
  // `floorCol` defaults to a deck shaded off the lip; a building whose lip is cut from its body
  // passes `roofDeck(body)` instead, since the contrast that matters is against the walls.
  h += capClearance(parts, w, h, d, x, base, z);
  if (ROOFS_CLASSIC || w < 4 * LIP_W || d < 4 * LIP_W) {
    parts.push(stampDeck(box(w, h, d, x, base, z, col)));
    return base + h;
  }
  const deck = base + h - ROOF_SINK;
  parts.push(stampDeck(dropBottom(box(w, deck - base, d, x, base, z, floorCol))));
  const inner = d - 2 * LIP_W;
  parts.push(dropBottom(box(w, ROOF_SINK, LIP_W, x, deck, z - (d - LIP_W) / 2, col)));
  parts.push(dropBottom(box(w, ROOF_SINK, LIP_W, x, deck, z + (d - LIP_W) / 2, col)));
  parts.push(dropBottom(box(LIP_W, ROOF_SINK, inner, x - (w - LIP_W) / 2, deck, z, col)));
  parts.push(dropBottom(box(LIP_W, ROOF_SINK, inner, x + (w - LIP_W) / 2, deck, z, col)));
  return deck;
}

/**
 * A box with no bottom face, for a slab that sits on something and so has its underside buried.
 *
 * Nothing ever sees that face — the camera looks down — except the sun's shadow map, which records
 * the faces turned *away* from the light, and a roof deck 0.04 units over its own underside is the
 * thinnest shell in the city: it shadowed itself in stripes at any bias under 0.0004, and that
 * floor is what was holding `sun.shadow.bias` high enough to leak light under every wall
 * (game/scene.js). With the face gone the next back face down the ray is the building's far wall.
 * A box from `box()` is non-indexed with its faces in BoxGeometry's order (+x, -x, +y, -y, +z,
 * -z), six vertices each, so -y is vertices 18-23.
 */
function dropBottom(geo) {
  const keep = (a) => {
    const out = new Float32Array(a.array.length - 6 * a.itemSize);
    out.set(a.array.subarray(0, 18 * a.itemSize));
    out.set(a.array.subarray(24 * a.itemSize), 18 * a.itemSize);
    return new THREE.BufferAttribute(out, a.itemSize);
  };
  for (const name of Object.keys(geo.attributes)) geo.setAttribute(name, keep(geo.attributes[name]));
  return geo;
}

function box(w, h, d, x, base, z, col) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, base + h / 2, z);
  return bakeColor(geo, col);
}

/**
 * Every opening on one façade, written into a single geometry.
 *
 * A window is two triangles and a mid-rise carries forty of them, so the city is a few thousand
 * openings. Emitted one `PlaneGeometry` at a time they are a few thousand objects for
 * `mergeGeometries` to walk and dispose, which costs several times the rest of the city put
 * together; a face's openings go straight into one position array instead.
 *
 * `rects` are `{ u, y, w, h }` in face-local terms: `u` along the face from its centre, `y` the
 * world height of the rect's centre. A rect may also carry `g`, four weights in corner order
 * `[BL, BR, TR, TL]`, which lerp that corner from `col` toward `sky` — the faux reflection. It
 * costs nothing but the arithmetic: `vColor` interpolates across a triangle even on a flat-shaded
 * mesh (see `bakeColors` in util/geo.js), so a gradient needs no extra vertices.
 *
 * Keep a quad's gradient axis-aligned — BL=BR with TL=TR, or BL=TL with BR=TR. The quad is two
 * triangles, so interpolation is only exactly linear when the weights vary along one axis; a
 * twisted set of four corners shows the diagonal seam between them. Diagonal streaks come from
 * varying the weights *between* panes instead.
 *
 * Exported for the winding assertion in `tools/probe.mjs`. Hand-wound triangles get their normals
 * from `computeVertexNormals`, which launders a reversed triangle into whatever its neighbours
 * say — so the sign has to be checked from the winding rather than looked at. The roadworks ramp
 * shipped inside out for exactly this reason.
 */
export function facadeQuads(rects, side, cx, cz, hw, hd, col, out = EPS, sky = null, dirs = null) {
  // `dirs` is `{ out, tan }` for a wall on neither axis (city/flatiron.js); `side` says nothing then.
  const [nx, nz] = dirs?.out ?? SIDE_OUT[side];
  const [tx, tz] = dirs?.tan ?? SIDE_TAN[side];
  const reach = (side % 2 === 0 ? hw : hd) + out;
  const ox = cx + nx * reach;
  const oz = cz + nz * reach;

  const base = col instanceof THREE.Color ? col : new THREE.Color(col);
  const positions = new Float32Array(rects.length * 18);
  const colors = new Float32Array(rects.length * 18);
  let p = 0;

  for (const { u, y, w, h, g } of rects) {
    const uL = u - w / 2;
    const uR = u + w / 2;
    const yB = y - h / 2;
    const yT = y + h / 2;

    // A (left, bottom), B (right, bottom), E (right, top), D (left, top).
    const corner = (uu, yy) => [ox + tx * uu, yy, oz + tz * uu];
    const quad = [corner(uL, yB), corner(uR, yB), corner(uR, yT), corner(uL, yT)];

    for (const k of WIND) {
      const v = quad[k];
      positions[p] = v[0];
      positions[p + 1] = v[1];
      positions[p + 2] = v[2];

      // Under the default the glass is one flat `window` colour and the shader draws the streaks
      // on it (`glaze`): a vertex ramp under them read as a fake gradient.
      if (sky && g && WINDOWS_CLASSIC) {
        const t = g[k];
        colors[p] = base.r + (sky.r - base.r) * t;
        colors[p + 1] = base.g + (sky.g - base.g) * t;
        colors[p + 2] = base.b + (sky.b - base.b) * t;
      } else {
        colors[p] = base.r;
        colors[p + 1] = base.g;
        colors[p + 2] = base.b;
      }
      p += 3;
    }
  }

  const geo = bakeColors(new THREE.BufferGeometry()
    .setAttribute('position', new THREE.BufferAttribute(positions, 3)), colors);
  if (sky && !WINDOWS_CLASSIC) glaze(geo);
  return geo;
}

// --- Stylised glass ---------------------------------------------------------
//
// Under the default every pane is also tagged `FINISH.WINDOW` and moved into a glass mesh of its own
// (`glassMeshes`), whose shader draws two hard 45-degree light streaks across each façade, lit by
// whatever light actually reaches that face (WINDOW_STREAKS in util/geo.js). The pane itself is one
// flat `window` colour.

// How strong the streaks are on each kind of glass (the material's `mirror`, which WINDOW_STREAKS
// reads). A punched window on masonry keeps under its wall for the reason `wallCeiling` gives: at
// full strength a streak turned the dark holes in a brick wall into light patches on it.
export const GLASS_MIRROR = { curtain: 1, punched: 0.6 };

/**
 * Tag a façade's panes as building glass. `{ room: false }` keeps the glass and its reflection but
 * puts no room behind it — for a **door**. A room is laid on a world grid along the façade
 * (`ROOM_W` 3.2 wide), so a leaf 1.3 wide sees one of its side walls somewhere across it, and the
 * virtual eye's pan parallax slides that wall's edge from one side of the leaf to the other as the
 * camera moves: a vertical line crawling over the door that reads as z-fighting (Tyler, 2026-12-21,
 * the garage's office door). On a window the same edge is one of several and moves like depth.
 */
export function glaze(geo, { room = true } = {}) {
  setFinish(geo, FINISH.WINDOW);
  geo.userData.glass = 'curtain';
  if (!room) geo.userData.noRoom = true;
  return geo;
}

/**
 * Take the glass out of a building generator's parts and mesh it on its own: one mesh per kind
 * (`GLASS_MIRROR`), each on the glossy material. Returns the parts left over for the solid mesh.
 * Under `?windows=classic` nothing is glass and every part stays where it was.
 *
 * Its own mesh rather than the merged one because that one is a plain Lambert, and putting the
 * whole skyline on the paint shader would run its 14-step march over every wall and roof for
 * glass that is a fraction of them. It casts no shadow (the wall a hair behind it already does)
 * and is not an occluder: the AO prepass reads that same wall's depth.
 */
export function glassMeshes(parts, name) {
  if (WINDOWS_CLASSIC) return { solid: parts, glass: [] };
  const solid = [];
  const kinds = {};
  for (const part of parts) {
    const kind = part.userData.glass;
    if (kind) (kinds[kind] ??= []).push(part);
    else solid.push(part);
  }
  const room = !INTERIORS_CLASSIC;
  const glass = Object.entries(kinds).map(([kind, list]) => {
    const stamped = room ? list.map(stampPanes) : list;
    const geometry = mergeGeometries(stamped, false);
    list.forEach((p) => p.dispose());
    stamped.forEach((p) => p.dispose());
    const mesh = new THREE.Mesh(geometry, propMaterial({
      gloss: { geometry, mirror: GLASS_MIRROR[kind], room },
    }));
    mesh.receiveShadow = true;
    mesh.name = `${name}-glass-${kind}`;
    return mesh;
  });
  return { solid, glass };
}

// --- The room behind the glass ----------------------------------------------
//
// Every pane carries `aPane` = (u, v, width, height): where this corner sits on its own pane, in
// world units from the pane's bottom-left, and the pane's size. With the fragment's world position
// that is all the fragment shader needs to trace a ray into a box behind the glass (WINDOW_ROOM in
// util/geo.js), so the interior is pure shader: no geometry, no texture. The shader reads `v` and
// the height for the storeys and a non-zero width as "this is a pane"; the rooms run along the
// façade in world units, so `u` is carried for a later use and costs nothing. `u` runs along
// (-N.z, N.x) off the outward normal N, the tangent the shader rebuilds from the same normal.
//
// A pane is a connected, coplanar run of triangles: a quad's two triangles, or a curtain wall's
// ribbon across a whole façade (which the shader then divides into rooms). A pane's thin edges, and
// anything not vertical, get a size of 0 and draw as plain glass — and so does all of a part glazed
// `{ room: false }` (a door; see `glaze`).
const PANE_MIN = 0.4;

function stampPanes(source) {
  const geo = source.index ? source.toNonIndexed() : source.clone();
  if (source.userData.noRoom) {
    geo.setAttribute('aPane', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 4), 4));
    return geo;
  }
  const pos = geo.attributes.position.array;
  const verts = pos.length / 3;
  const tris = verts / 3;
  const pane = new Float32Array(verts * 4);
  const normal = new Float32Array(tris * 3);
  const parent = new Int32Array(tris).map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const seen = new Map();
  const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
  for (let t = 0; t < tris; t++) {
    a.fromArray(pos, t * 9); b.fromArray(pos, t * 9 + 3); c.fromArray(pos, t * 9 + 6);
    const n = b.sub(a).cross(c.sub(a)).normalize();
    normal.set([n.x, n.y, n.z], t * 3);
    const face = `${Math.round(n.x * 100)},${Math.round(n.y * 100)},${Math.round(n.z * 100)}`;
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3;
      const key = `${face}|${Math.round(pos[o] * 1e3)},${Math.round(pos[o + 1] * 1e3)},${Math.round(pos[o + 2] * 1e3)}`;
      const other = seen.get(key);
      if (other === undefined) seen.set(key, t);
      else parent[find(t)] = find(other);
    }
  }
  const groups = new Map();
  for (let t = 0; t < tris; t++) {
    const r = find(t);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(t);
  }
  for (const list of groups.values()) {
    const nx = normal[list[0] * 3]; const ny = normal[list[0] * 3 + 1]; const nz = normal[list[0] * 3 + 2];
    if (Math.abs(ny) > 0.3) continue;
    const len = Math.hypot(nx, nz);
    const tx = -nz / len; const tz = nx / len;
    let u0 = Infinity; let u1 = -Infinity; let v0 = Infinity; let v1 = -Infinity;
    for (const t of list) {
      for (let k = 0; k < 3; k++) {
        const o = t * 9 + k * 3;
        const u = pos[o] * tx + pos[o + 2] * tz;
        u0 = Math.min(u0, u); u1 = Math.max(u1, u);
        v0 = Math.min(v0, pos[o + 1]); v1 = Math.max(v1, pos[o + 1]);
      }
    }
    if (u1 - u0 < PANE_MIN || v1 - v0 < PANE_MIN) continue;
    for (const t of list) {
      for (let k = 0; k < 3; k++) {
        const i = t * 3 + k;
        pane.set([pos[i * 3] * tx + pos[i * 3 + 2] * tz - u0, pos[i * 3 + 1] - v0, u1 - u0, v1 - v0], i * 4);
      }
    }
  }
  geo.setAttribute('aPane', new THREE.BufferAttribute(pane, 4));
  return geo;
}

// Vertex order within a quad, as indices into a rect's four corners: A (left, bottom), B (right,
// bottom), E (right, top), D (left, top).
const WIND = [0, 1, 2, 0, 2, 3];

// --- Faux reflections -------------------------------------------------------
//
// Glass is lerped from `window` toward `windowSky` by a weight computed per corner of every pane.
// There is no reflection being calculated — it is two numbers and an exponential — but it lands
// close enough because the camera never moves. A real reflection changes when you walk past a
// building; this one never has to.
//
// Three things go into the weight, and they do different jobs:
//
//   - **Height.** Higher panes catch more sky, lower ones more of the street and the buildings
//     opposite. This is the part that reads at play zoom, where a whole façade is forty pixels and
//     an individual pane is eight: it gives a mass a soft vertical falloff instead of a flat patch.
//   - **A diagonal streak.** A soft band running across the façade, at a position drawn per
//     building, which is what actually says *glass* rather than *dark paint*. It is placed in a
//     diagonal coordinate rather than aimed at anything: a raking band across a curtain wall is
//     what a low sun does to a tower, and the eye reads the diagonal, not the geometry behind it.
//   - **Which way the face points.** The +X and +Z faces are the two the camera sees and the two
//     the sun lights (azimuth 56° — see game/scene.js), so they get the reflection at full
//     strength; the pair behind get a third of it. Without this the backs of buildings glowed as
//     brightly as their fronts and the city lost its light direction.
const STREAK_WIDTH = 0.36;    // in diagonal units, where a whole façade spans 2
const STREAK_GAIN = 0.68;
const SKY_FLOOR = 0.10;       // what even a ground-floor pane on a dark side catches
const SKY_RISE = 0.24;        // added by the time a pane is at the top of its tier
// How much of the reflection each face gets, indexed the same way everything else here is.
//
// A back face still reflects: a pane at zero is flat paint and reads as one, which is what the
// whole city looked like before this. A third is enough to keep it glass without lighting it.
//
// The two *front* faces differ from each other on purpose, and +X is the stronger one even though
// the sun favours +Z (azimuth 56° — see game/scene.js). Matching the reflection to the light would
// make the two faces the same statement said twice, and a building's corner would read as one
// surface wrapped round it. Opposing them puts a value break on the corner instead, so a tower
// reads as two glazed elevations meeting.
const FACING = [1, 0.82, 0.34, 0.34];
// A curtain wall's band is one quad per floor per face, and a quad can only hold a ramp end to
// end — never a band with a middle. Four segments is what it takes for the streak to have a peak
// to sit on. Punched windows need none of this: they are already a grid of separate panes.
const RIBBON_SEGMENTS = 4;

// Where a building's streak crosses, in the 0..2 diagonal coordinate `skyWeight` reads.
//
// Taken from a noise field over the city rather than from the building's own rng, and both halves
// of that matter.
//
// *Field*, because the streak is a reflection of one sky. Rolled per building, neighbours on the
// same block caught the light at unrelated places and a street read as a row of independently lit
// objects; sampled from a field at 26 units — about a block and a half — a run of buildings shows
// one sweep passing across them, which is what a low sun actually does to a street.
//
// *Fixed seed*, because the sky does not reseed with the city. It also means this whole feature
// costs no draws from the building stream, so it is provably geometry-neutral: the city it lands
// on is the same city, and a before/after screenshot differs only by the colour under review.
// How bright a *punched* window may get, as a fraction of the wall it is cut into.
//
// `windowSky` is more luminous than two of the six envelopes — brick (0.25 against 0.18) and slate
// (0.20) — so a pane at full streak on a brick building comes out brighter than the brick. On a
// curtain wall that is correct and wanted: the glass *is* the wall there, and a tower lit brighter
// than its own frame is what a glass tower looks like. On masonry it inverts the figure and the
// ground — dark holes in a light wall become light patches on a dark one — and takes the scale cue
// the palette note on `window` is about with it. So the punched path carries a ceiling and the
// curtain-wall path does not.
const WALL_HEADROOM = 0.85;
const STREAK_SCALE = 26;
const STREAK_FIELD = 7717;
const streakPeak = (cx, cz) => 0.45
  + 1.1 * valueNoise2D(cx / STREAK_SCALE, cz / STREAK_SCALE, STREAK_FIELD);

/**
 * How much sky a pane catches, given where it sits on its face.
 *
 * `un` runs 0..1 across the face and `yn` 0..1 up the tier. `peak` is where this building's streak
 * crosses, in the diagonal coordinate `un + (1 - yn)`, so 0 is the top-left corner of a face and 2
 * the bottom-right.
 */
function skyWeight(un, yn, side, peak, ceiling = 1) {
  const facing = FACING[side];
  const streak = Math.exp(-(((un + 1 - yn - peak) / STREAK_WIDTH) ** 2));
  return THREE.MathUtils.clamp(
    (SKY_FLOOR + SKY_RISE * yn + STREAK_GAIN * streak) * facing, 0, ceiling,
  );
}

/** Relative luminance, for deciding how far a pane may lerp before it outshines its wall. */
const luminance = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/**
 * The largest lerp toward `windowSky` that keeps a pane under `WALL_HEADROOM` of its wall.
 *
 * Returns 1 for the pale envelopes, which are bright enough that the question never arises, and
 * around 0.5 for brick.
 */
export function wallCeiling(body, base = color('window'), sky = color('windowSky')) {
  const lo = luminance(base);
  const hi = luminance(sky);
  if (hi <= lo) return 1;
  return THREE.MathUtils.clamp((luminance(body) * WALL_HEADROOM - lo) / (hi - lo), 0, 1);
}

/** How many window bays fit across a face, and how far apart their centres sit. */
function bayLayout(faceW) {
  const bays = Math.max(1, Math.min(6, Math.round(faceW / BAY)));
  // 0.88 of the face, so the outermost window keeps a pier of masonry between it and the corner.
  // Without it the windows run off the edge of narrow lots and the building loses its corners.
  return { bays, pitch: (faceW * 0.88) / bays };
}

/** Floor lines above the ground storey of a tier, as world heights. */
function floorLines(base, h, firstFloorH) {
  const lines = [];
  let y = base + firstFloorH;
  while (y + FLOOR_H <= base + h - 0.35) {
    lines.push(y);
    y += FLOOR_H;
  }
  return lines;
}

/**
 * How much of each side of a `w × d` box is glazable, indexed by side (+X, +Z, -X, -Z).
 *
 * The default is the whole face. A courtyard wing overrides it: two of its four sides are buried
 * inside the wings beside it, and a third is only exposed across its middle. Windows drawn into
 * those would be invisible geometry at best and two coplanar grids fighting over the same depth
 * at worst — which is exactly what the first version of the courtyard did at all four corners.
 */
function fullFaces(w, d) {
  return [d, w, d, w];
}

/**
 * Somebody who wants to know where every pane went — Rain Mode's lit windows (game/citylights.js).
 * Handed `{ rects, side, cx, cz, hw, hd, kind }` for each façade's openings, exactly as they went
 * to `facadeQuads`, so a light can be laid over a pane without the generator knowing about it.
 * Draws no rng, so the city is the same with a sink installed or without. Null otherwise.
 */
let paneSink = null;
export function setPaneSink(fn) { paneSink = fn; }

/**
 * Punched openings: a grid of individual windows, one per bay per floor.
 *
 * This is the masonry half of the façade rule. It is worth the triangles that a continuous band
 * isn't: a band gives a mass *scale* and nothing else, where a grid gives it a grain — and grain
 * is what tells the eye that the row of five boxes down one street are five separate buildings
 * rather than one long one that happens to change colour.
 */
function punchedWindows(parts, cx, base, cz, w, d, h, firstFloorH, windowColor, peak, body,
  faces = fullFaces(w, d), lines = floorLines(base, h, firstFloorH)) {
  if (!lines.length) return;
  const sky = color('windowSky');
  const ceiling = wallCeiling(body, windowColor, sky);

  for (let side = 0; side < 4; side++) {
    const faceW = faces[side];
    if (faceW < 1.6) continue;
    const { bays, pitch } = bayLayout(faceW);
    const winW = Math.min(WIN_W, pitch * 0.62);

    const rects = [];
    for (const y of lines) {
      for (let b = 0; b < bays; b++) {
        const u = (b + 0.5 - bays / 2) * pitch;
        const cy = y + SILL + WIN_H / 2;
        const un = u / faceW + 0.5;
        // Sampled at the pane's own top and bottom, so a tall window carries its own falloff on
        // top of the one across the façade. Flat across the pane's width: the streak is a
        // *between*-panes effect, and putting it inside one as well shows the quad's diagonal.
        const yb = skyWeight(un, (cy - WIN_H / 2 - base) / h, side, peak, ceiling);
        const yt = skyWeight(un, (cy + WIN_H / 2 - base) / h, side, peak, ceiling);
        rects.push({ u, y: cy, w: winW, h: WIN_H, g: [yb, yb, yt, yt] });
      }
    }
    paneSink?.({ rects, side, cx, cz, hw: w / 2, hd: d / 2, kind: 'punched' });
    const glass = facadeQuads(rects, side, cx, cz, w / 2, d / 2, windowColor, EPS, sky);
    if (glass.userData.glass) glass.userData.glass = 'punched';
    parts.push(glass);
    // The surround each window stands in (city/facade.js), in the wall's own colour, so the frame
    // reads by its shadow on the pane and its own lit edge rather than by its colour.
    if (!WALLS_CLASSIC) {
      parts.push(windowFrames(rects, side, cx, cz, w / 2, d / 2, shade(body, FRAME_TINT), SIDE_OUT[side], SIDE_TAN[side]));
    }
  }
}

/**
 * Curtain wall: one horizontal ribbon per floor, inset a hair from each face.
 *
 * The original façade treatment, and still the right one for a glass envelope — the glass on a
 * tower like this genuinely is continuous, and a ribbon is one quad per face where a grid is a
 * dozen.
 */
function ribbonWindows(parts, cx, base, cz, w, d, h, firstFloorH, windowColor, peak, body = null,
  faces = fullFaces(w, d), { recessed = false } = {}) {
  const lines = floorLines(base, h, firstFloorH);
  const openings = [[], [], [], []];
  if (!lines.length) return openings;
  const sky = color('windowSky');

  const bandH = Math.min(1.5, FLOOR_H - 0.9);
  for (let side = 0; side < 4; side++) {
    const faceW = faces[side];
    if (faceW < 1.6) continue;
    const span = faceW * 0.84;

    const rects = [];
    for (const y of lines) {
      const cy = y + 0.5 + bandH / 2;
      // Cut into segments purely so the streak has somewhere to peak. A band is one quad and a
      // quad has two ends, so left-to-right is the only gradient it can hold — which gives a ramp
      // across the whole façade, never the band the streak is supposed to be. Segments share their
      // edge weights, so the result is still continuous.
      // One height for the whole band, so each segment's gradient runs on a single axis. A band is
      // 1.5 units tall against a tier ten times that, so the falloff worth having is the one
      // *between* bands, and taking it inside one as well only buys the diagonal seam.
      const yn = (cy - base) / h;
      for (let k = 0; k < RIBBON_SEGMENTS; k++) {
        const uL = (k / RIBBON_SEGMENTS - 0.5) * span;
        const uR = ((k + 1) / RIBBON_SEGMENTS - 0.5) * span;
        const wL = skyWeight(uL / faceW + 0.5, yn, side, peak);
        const wR = skyWeight(uR / faceW + 0.5, yn, side, peak);
        rects.push({ u: (uL + uR) / 2, y: cy, w: uR - uL, h: bandH, g: [wL, wR, wR, wL] });
      }
    }
    paneSink?.({ rects, side, cx, cz, hw: w / 2, hd: d / 2, kind: 'ribbon' });
    // Recessed, the glass sits on the shell's core rather than on the wall (city/facade.js).
    parts.push(facadeQuads(rects, side, cx, cz, w / 2, d / 2, windowColor,
      recessed ? EPS - GLASS_RECESS : EPS, sky));
    const bands = lines.map((y) => ({ u: 0, y: y + 0.5 + bandH / 2, w: span, h: bandH }));
    openings[side] = bands;
    // Where it can't be recessed (a wing's ribbons), a slim trim round each whole band, not each
    // segment: the segments are only there for the streak (above) and are one pane to look at.
    if (body && !WALLS_CLASSIC && !recessed) {
      parts.push(windowFrames(bands, side, cx, cz, w / 2, d / 2, shade(body, FRAME_TINT),
        SIDE_OUT[side], SIDE_TAN[side], { trim: true }));
    }
  }
  return openings;
}

/** Whether a tier's curtain wall can be set back: every band leaves a pier wider than the recess. */
function canRecess(w, d) {
  return !WALLS_CLASSIC && fullFaces(w, d).every((fw) => fw < 1.6 || fw * 0.08 >= RECESS_PIER);
}

/**
 * The street-level storey: a glazed shopfront on every face that meets a street, and one door.
 *
 * Only the street sides get it, which is the whole reason the block bounds are threaded down here.
 * A lot's interior sides face the back of the next lot along and a shopfront there would be a
 * window into somebody's party wall — and the difference between a building that has a front and
 * one that is glazed on all four sides is most of what makes a row of them read as a street.
 */
function groundFloor(parts, cx, cz, w, d, streetSides, rng, body = null) {
  const base = KERB_H;
  const glassH = SHOP_H;
  const glassY = base + SHOP_SILL + glassH / 2;

  // One entrance, on one street side. A door per face would read as four doors on a building the
  // size of a bus, which at this scale is what most of them are. Decided before the shopfronts
  // (which draw nothing) so a framed shopfront can part round it; the draws are the ones they were.
  const side = rng.pick(streetSides);
  const doorFaceW = side % 2 === 0 ? d : w;
  let door = null;
  if (doorFaceW >= 1.6) {
    const { bays, pitch } = bayLayout(doorFaceW);
    // Off-centre on a wide façade, which is what a real entrance is: dead centre reads as a
    // symmetry the rest of the building doesn't have.
    const bay = bays > 1 ? rng.int(0, bays - 1) : 0;
    door = { u: (bay + 0.5 - bays / 2) * pitch, w: Math.min(SCALE2_CLASSIC ? 1.15 : 1.35, pitch * 0.7) };
  }

  // Framed shopfronts (city/facade.js) on any building handed its body colour: bays split by
  // mullions, a sill and a head. (A fascia over the head went too: on a one-storey wall it was one
  // more stripe under the roof.) The frames would run across the door, so on the door's
  // side the glass parts round it, clear of its surround and of the frame's own overhang.
  const framed = body && !WALLS_CLASSIC;
  const sky = color('windowSky');
  // What went where, handed back for anything that dresses a shopfront afterwards (the vet's OPEN
  // sign, city/vetclinic.js). Recorded, not drawn: it touches no `rng`.
  // The door's height rides along for the donut shop's glass door, which stands over this one.
  const front = { shops: [], door: door && { side, ...door, h: GROUND_H - 0.45, base } };
  for (const s of streetSides) {
    const faceW = s % 2 === 0 ? d : w;
    if (faceW < 1.6) continue;
    // The one place a plain top-to-bottom gradient is right: a shopfront is a single pane a metre
    // and a half tall, and what it catches is the sky over the street opposite — brightest along
    // its head, gone by the sill. No streak, because there is nothing here for one to cross.
    const lit = FACING[s];
    const shop = { u: 0, y: glassY, w: faceW * 0.74, h: glassH };
    let rects = [shop];
    if (framed && door && s === side) rects = partRound(shop, door.u, door.w / 2 + DOOR_CLEAR);
    if (framed) rects = rects.map((r) => ({ ...r, panes: Math.max(1, Math.round(r.w / SHOP_PANE)) }));
    if (!rects.length) continue;
    front.shops.push({ side: s, rects });
    paneSink?.({ rects, side: s, cx, cz, hw: w / 2, hd: d / 2, kind: 'shop' });
    parts.push(facadeQuads(
      rects.map((r) => ({ ...r, g: [0, 0, 0.5 * lit, 0.5 * lit] })),
      s, cx, cz, w / 2, d / 2, color('shopfront'), EPS, sky,
    ));
    if (framed) {
      parts.push(windowFrames(rects, s, cx, cz, w / 2, d / 2, shade(body, FRAME_TINT),
        SIDE_OUT[s], SIDE_TAN[s]));
    }
  }

  if (!door) return front;
  const { u } = door;
  const doorW = door.w;
  const doorH = GROUND_H - 0.45;
  // Reported to the same sink as the panes, so Rain Mode's street lamps can keep off the doorway
  // (`entrances` in game/citylights.js). `litWindows` skips it: a door is not a window.
  paneSink?.({ rects: [{ u, y: base + doorH / 2, w: doorW, h: doorH }], side, cx, cz, hw: w / 2, hd: d / 2, kind: 'door' });

  // Stood off in two layers, so neither the door nor its surround is coplanar with the glazing
  // beside it. The surround is not decoration: `door` and `shopfront` sit within four points of
  // each other in value, and without a light frame around it the entrance is a dark patch on a
  // dark band that nobody can find. It is what makes a door read at all.
  parts.push(facadeQuads(
    [{ u, y: base + (doorH + 0.18) / 2, w: doorW + 0.3, h: doorH + 0.18 }],
    side, cx, cz, w / 2, d / 2, color('awning'), EPS * 2,
  ));
  parts.push(facadeQuads(
    [{ u, y: base + doorH / 2, w: doorW, h: doorH }],
    side, cx, cz, w / 2, d / 2, color('door'), EPS * 3,
  ));

  if (!rng.chance(0.55)) return front;

  // The canopy over it. Reaches 0.47 out, which is well inside the 0.85 the tower is already
  // inset into its lot — a façade that grew past that line would be a building with its awning
  // over the pavement, and `tools/probe.mjs` measures cars against exactly that line.
  const [nx, nz] = SIDE_OUT[side];
  const [tx, tz] = SIDE_TAN[side];
  const reach = (side % 2 === 0 ? w / 2 : d / 2) + 0.22;
  const along = doorW + 0.5;
  parts.push(box(
    side % 2 === 0 ? 0.5 : along, 0.16, side % 2 === 0 ? along : 0.5,
    cx + nx * reach + tx * u, base + doorH + 0.12, cz + nz * reach + tz * u,
    color('awning'),
  ));
  return front;
}

// A framed shopfront's bays, and how far its glass keeps off the door: half the surround's extra
// width (0.15), the frame's jamb and sill overhang (0.23), and a hair of wall between.
const SHOP_PANE = 1.4;
const DOOR_CLEAR = 0.45;

/** A shopfront rect with a gap cut out of it at `u ± half`: the pieces either side worth keeping. */
function partRound(shop, u, half) {
  const l0 = shop.u - shop.w / 2;
  const r1 = shop.u + shop.w / 2;
  return [[l0, u - half], [u + half, r1]]
    .filter(([a, b]) => b - a >= 0.6)
    .map(([a, b]) => ({ ...shop, u: (a + b) / 2, w: b - a }));
}

// The landing circle, and how it is sized against the deck under it. The fraction and the ceiling
// both went up when the helicopter arrived: the pad used to be scenery and is now somewhere a
// 5.4-unit machine has to sit down (see geometry/helicopter.js), and at the old `* 0.36` clamped to
// 2 the circle disappeared underneath it. The floor is what keeps a pad on a narrow deck from
// reading as a dinner plate; `choosePad` prefers roomy decks precisely so the clamp rarely bites.
const PAD_FRACTION = 0.4;
const PAD_MIN_R = 1.3;
const PAD_MAX_R = 2.4;
// How far the paint stands above the deck — the pad slab plus the H on top of it. What the
// helicopter's skids rest on, so it is exported rather than re-derived at the far end.
export const PAD_SURFACE = 0.1;

// How far the pad and its H reach down into the deck. Both used to be slabs a few hundredths thick
// sitting on the roof, and a slab that thin shadows itself in stripes once `sun.shadow.bias` is
// low enough not to leak light under walls (game/scene.js). Rooted half a unit down, their
// undersides are buried in the building rather than just under their own tops.
const PAD_ROOT = 0.5;

/**
 * A landing circle with an H on it. Returns the radius it settled on, which is what
 * `game/chopper.js` sizes its rotor wash against.
 *
 * Painted rather than lit: the deck is `roof` and the mark is `laneMark`, which is the same paint
 * the streets are striped with. That is not thrift, it is the point — an H is road marking that
 * happens to be eleven storeys up, and borrowing a colour the eye already files as "paint on a
 * surface" is what keeps a pale circle at play zoom from reading as something the player is meant
 * to tap. Every other pale disc in this game is a marker under a rider.
 */
function helipad(parts, cx, cz, radius, deck) {
  const r = THREE.MathUtils.clamp(radius, PAD_MIN_R, PAD_MAX_R);
  const pad = new THREE.CylinderGeometry(r, r, PAD_ROOT + 0.1, 12);
  pad.translate(cx, deck + 0.1 - (PAD_ROOT + 0.1) / 2, cz);
  parts.push(bakeColor(pad, color('roof')));

  // The H, as three bars. Drawn as flat boxes standing 0.04 off the deck rather than as quads,
  // because from 33° above a quad lying on a surface and the surface itself are one plane and the
  // depth buffer picks between them per pixel.
  const bar = r * 0.16;
  const leg = r * 0.9;
  for (const dx of [-r * 0.3, r * 0.3]) {
    parts.push(box(bar, PAD_ROOT + 0.04, leg, cx + dx, deck + 0.1 - PAD_ROOT, cz, color('laneMark')));
  }
  parts.push(box(r * 0.6, PAD_ROOT + 0.04, bar, cx, deck + 0.1 - PAD_ROOT, cz, color('laneMark')));
  return r;
}

// What a deck has to be for the landing circle to look like it belongs there.
//
// The side is a hard requirement and the height only a preference, which is the other way round
// from how it reads. A city is not guaranteed to own a tower with a *wide* roof: the tallest masses
// are the ones that have set back twice, so the widest deck over 8.5 units is typically 3 to 5
// across, and demanding 4.2 of it left two thirds of all cities with no candidate at all. 2.9 is
// the smallest circle this draws (2.6) plus a strip of roof either side of it, and it gets the pad
// onto a genuine tower on seven cities in eight; the rest land at 6 to 8 units, which is a low-rise
// with a pad on it rather than a shop with one.
const PAD_MIN_DECK = 8.5;
const PAD_MIN_SIDE = 2.9;

/**
 * Which roof in the city gets the pad — decided once every deck is known, rather than rolled for
 * as each roof is built.
 *
 * It *was* a coin flip per eligible roof, and that produced a helipad on 23 cities out of 60 and
 * none at all on the other 37. Fine while the pad was scenery. Not fine now that a helicopter flies
 * in and lands on one (see game/chopper.js), because a city with no pad is a city with no vignette
 * — so the roll is gone and every city gets exactly one. What the seed decides is *which* roof, and
 * that is the same shape as the courtyard: "exactly one a city" is not a decision a per-lot roll can
 * make, and both are therefore taken outside the loop that builds them.
 *
 * Every deck wide enough to hold the circle is a candidate; the tall ones are preferred, and among
 * whichever pool that leaves, the roomier half wins. A landmark on the fourth-tallest tower is
 * still a landmark, and it beats one on the tallest if the tallest has set back to a chimney.
 */
function choosePad(decks, rng) {
  const fits = decks.filter((d) => Math.min(d.cw, d.cd) > PAD_MIN_SIDE);
  if (!fits.length) return null;

  const tall = fits.filter((d) => d.deck > PAD_MIN_DECK);
  // No tower in this city has a roof both high and wide enough: take the highest one that fits and
  // accept a tight circle on it. Picking the *roomiest* here instead is what the first version did,
  // and on a fifth of all cities that put the landing pad on a two-storey shop — the widest decks
  // in a city are the ones that never set back, which is to say the low ones.
  if (!tall.length) {
    return fits.reduce((best, d) => (d.deck > best.deck ? d : best));
  }

  // The roomier half of the tall ones, and then one of those at *random* — a city whose pad is
  // always on its single widest roof stops having a landmark and starts having a rule, and the
  // whole point of choosing late is that the seed gets to decide.
  const roomy = tall.slice()
    .sort((a, b) => Math.min(b.cw, b.cd) - Math.min(a.cw, a.cd))
    .slice(0, Math.max(1, Math.ceil(tall.length / 2)));
  return rng.pick(roomy);
}

/**
 * A pitched roof, instead of a flat deck and its clutter.
 *
 * Two shapes, and both come out of Three's own generators rather than being hand-built: a hip is
 * `ConeGeometry` with four radial segments and a gable is `CylinderGeometry` with three, rotated
 * onto its side. That is worth saying out loud — a roof is nothing but sloped faces, which is
 * exactly the shape the roadworks ramp shipped inside out (see CLAUDE.md), and a generated
 * geometry cannot be wound backwards. Rotation and positive non-uniform scale both preserve
 * handedness, so neither step can undo it either.
 *
 * Only the low masonry buildings get one. A pitch on a ten-storey tower is a folly, and on a
 * curtain wall it is a contradiction — but on the two- and three-storey stuff that makes up most
 * of the map, it is the difference between a suburb and a row of shoeboxes.
 *
 * Exported so `tools/probe.mjs` can check the winding on the shape itself. It cannot be checked on
 * the merged city: courtyard trees ship in the same mesh and half of every canopy points downward,
 * which is exactly the false negative a whole-mesh sweep gives you.
 */
/**
 * Whether a pitched roof is tile (true) or slate, given the drawn choice: never tile on a red
 * wall (OKLab a > 0.03: brick, 0.058) and never slate on a blue-grey one (b < 0: slate, glass).
 */
export function pitchedFinish(body, drawnTile) {
  const [, a, b] = oklab(body);
  if (a > 0.03) return false;
  if (b < 0) return true;
  return drawnTile;
}

export function pitchedRoof(parts, cx, cz, cw, cd, y, body, rng) {
  // The eaves the roof sits on, overhanging the walls by 0.2 all round.
  parts.push(box(cw + 0.4, 0.16, cd + 0.4, cx, y, cz, shade(body, 0.86)));
  const base = y + 0.16;
  const w = cw + 0.4;
  const d = cd + 0.4;
  const rise = THREE.MathUtils.clamp(Math.min(w, d) * 0.42, 1, 2.4);

  // Slate or clay tile. The tile is `brick` darkened, which keeps its hue and saturation exactly
  // and only drops the value — and that is what makes it safe warm colour in a game where warm
  // colour is spoken for. It lands at 11.4° in the working space, five degrees off the roadworks
  // cone, but at saturation 0.57 against 0.96 and lightness 0.16 against 0.44 it is a third of the
  // cone's brightness; more to the point, `brick` itself is already a wall colour standing on
  // streets all over this city, so the eye has read this hue as masonry since before there were
  // roofs. A tile roof is the same clay as the wall under it, fired darker. See the note on `cone`
  // in palette.js for the argument this one is a corollary of.
  //
  // Mixed rather than picked per building family: a brick building with a slate roof and a tan one
  // with a tile roof are both ordinary, and tying the two together made a street of low-rise read
  // as two kinds of building rather than as a dozen different ones.
  //
  // Except where that lands the roof on its own wall: a tile roof on brick is the same clay a stop
  // darker, and a slate roof on a slate or glass building is the same blue-grey — the two Tyler
  // pointed at (2026-11-27). Those swap to the other finish. Decided on hue rather than on
  // `roofContrast`, which undersells a pitched roof: its faces tilt toward the sun and a
  // terracotta hip over a concrete wall reads clearly while scoring 0.062, so a score test
  // swapped roofs that were fine. The draw is still made, so the city's `rng` stream is unchanged.
  const tile = pitchedFinish(body, rng.chance(0.45));
  // Its pattern (city/procmat.js): clay tile on a tile roof; on a slate one, standing seam metal or
  // shingles, picked off the lot's position so it costs no draw. Up-facing faces only, so a
  // gable's end triangles keep the plain colour.
  const pick = Math.abs(Math.sin(cx * 3.17 + cz * 7.31) * 4375.85) % 1;
  const finish = (geo) => stampMat(geo, { top: tile ? MAT.TILE : pick < 0.4 ? MAT.SEAM : MAT.SHINGLE, x: cx, z: cz });
  const col = tile
    ? jitterColor(shade(color('brick'), 0.72), rng, { h: 0.012, l: 0.05 })
    : jitterColor(color('roof'), rng, { h: 0.02, l: 0.07 });

  if (rng.chance(0.45)) {
    // Hip: a four-sided pyramid. Its base square has a circumradius of 1, so a side is √2 — hence
    // the rotation onto the axes and the /√2 in the scale.
    // Open-ended: the base cap is four triangles of floor sitting on the eaves box, and nothing
    // ever sees under a roof from 33° above it.
    const geo = new THREE.ConeGeometry(1, 1, 4, 1, true);
    geo.rotateY(Math.PI / 4);
    geo.scale(w / Math.SQRT2, rise, d / Math.SQRT2);
    geo.translate(cx, base + rise / 2, cz);
    parts.push(finish(bakeColor(geo, col)));
    return;
  }

  // Gable: a triangular prism laid on its side, ridge along the *longer* axis — a ridge running
  // the short way across a long building reads as a tent pitched sideways.
  const alongX = w > d;
  const span = alongX ? d : w;         // across the slope
  const len = alongX ? w : d;          // along the ridge
  const geo = new THREE.CylinderGeometry(1, 1, 1, 3);
  // Axis Y → -Z, and the triangle's lone vertex (at +Z) → +Y, so the flat edge lands underneath.
  geo.rotateX(-Math.PI / 2);
  // Circumradius 1 puts the base edge at √3 across and the apex 1.5 above it.
  geo.scale(span / Math.sqrt(3), rise / 1.5, len);
  if (alongX) geo.rotateY(Math.PI / 2);
  geo.translate(cx, base + rise / 3, cz);
  parts.push(finish(bakeColor(geo, col)));
}

/**
 * A cornice, and then whatever the roof can carry.
 *
 * The cornice is the cheapest of the lot and does the most work: twelve triangles of ledge
 * standing 0.18 proud of the walls turns the top of a box into the top of a *building*, and it
 * reads at play zoom where none of the rest of this does.
 */
function roofKit(parts, cx, cz, cw, cd, y, style, body, rng, stats) {
  const capH = 0.3;
  // Either way the cap is hollowed into a lip with the deck sunk inside it — see `lippedCap`.
  const deck = style === 'punched'
    ? lippedCap(parts, cw + 0.36, capH, cd + 0.36, cx, y, cz, shade(body), roofDeck(body), { deck: roofMat(cx, cz) })
    // A curtain wall has no cornice to have — the glass runs to a flush parapet, which is the
    // whole visual difference between the two at a distance.
    : lippedCap(parts, cw, capH, cd, cx, y, cz, color('rooftop'), roofDeck(body), { deck: roofMat(cx, cz) });

  // Every flat deck in the city, with the slice of `parts` its furniture is about to occupy. One of
  // them becomes the helipad once they are all known — see `choosePad` — and the slice is why the
  // range is recorded: a landing circle claims the whole roof, because a plant room standing in the
  // middle of one is the single thing a deck like that cannot have. So the winner's furniture comes
  // back off. Building it and dropping it costs one roof's worth of boxes a city, and it buys the
  // pad decision the thing it actually needs, which is to be taken *after* every deck exists.
  //
  // `keep` is the footprint of everything the furniture stands on the deck, as rectangles, so the
  // flocks that roost on a few of these roofs (game/birds.js) can walk round the plant room rather
  // than through it. Recorded, not drawn — it touches no `rng`, so the city is the same city.
  const site = { cx, cz, cw, cd, deck, from: parts.length, to: parts.length, keep: [] };
  stats.decks.push(site);
  roofFurniture(parts, cx, cz, cw, cd, deck, rng, site.keep);
  site.to = parts.length;
}

/** The plant room, the AC, and the one-in-eight water tower or mast. */
function roofFurniture(parts, cx, cz, cw, cd, deck, rng, keep = []) {
  const area = cw * cd;
  const footprint = (x, z, w, d) => keep.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });

  // Plant room / stair bulkhead. Every roof used to get one, which made a skyline of identical
  // boxes wearing identical smaller boxes.
  if (rng.chance(0.55) && area > 6) {
    // Drawn into locals in the order the call used to evaluate them, so the stream is unchanged.
    const pw = cw * rng.range(0.26, 0.46);
    const ph = rng.range(0.7, 1.6);
    const pd = cd * rng.range(0.26, 0.46);
    const px = cx + rng.jitter(cw * 0.2);
    const pz = cz + rng.jitter(cd * 0.2);
    parts.push(box(pw, ph, pd, px, deck, pz, color('rooftop')));
    footprint(px, pz, pw, pd);
  }

  // Air conditioning. Sized up a touch from the first pass, where at 0.5–0.85 wide they were four
  // pixels at play zoom and went unnoticed entirely; they are the thing that makes a roof look
  // occupied, so they have to be legible from the framing the game is actually played at.
  const units = area > 14 ? rng.int(0, 2) : rng.int(0, 1);
  for (let n = 0; n < units; n++) {
    const uw = rng.range(0.6, 1);
    const ud = rng.range(0.5, 0.85);
    const uh = rng.range(0.35, 0.6);
    const ux = cx + rng.jitter(Math.max(0, cw / 2 - uw));
    const uz = cz + rng.jitter(Math.max(0, cd / 2 - ud));
    parts.push(box(uw, uh, ud, ux, deck, uz, color('rooftop')));
    footprint(ux, uz, uw, ud);
    // The fan grille on top, as a plate rather than a disc: a cylinder here is 24 triangles for
    // something four pixels across.
    parts.push(box(uw * 0.62, 0.06, ud * 0.62, ux, deck + uh, uz, color('rooftopIron')));
  }

  // The water tower. Mid-rise only: a tank on legs is a walk-up's answer to water pressure and
  // looks wrong on the tallest thing in the city, which has a plant room for it instead. The
  // ceiling test is belt and braces on top of that — see SKYLINE_CEILING.
  const TANK_R = 0.62;
  const LEG_H = 1.1;
  const TANK_H = 1.7;
  const CAP_H = 0.5;
  const TOWER_H = LEG_H + TANK_H + CAP_H;
  const MID_RISE = 13;
  // One in eight. It was three in ten to start with and the city grew a forest of them: at play
  // zoom a water tower is a 5px spike above the roofline, and on every roof that is a texture
  // rather than a landmark. Rare enough to notice one is the whole point of it.
  if (area > 12 && deck < MID_RISE && deck + TOWER_H < SKYLINE_CEILING && rng.chance(0.125)) {
    // Clear of the plant room and the AC drawn above. It used to be dropped wherever its jitter
    // landed, and a leg standing inside a plant room's wall put the two front faces 0.002 apart —
    // a z-fight `tools/zfight.mjs` found on city 7 once the courtyard rework reshuffled the
    // stream. The drawn spot first, then the four corners of the same range; no tank if none fit.
    const rx = Math.max(0, cw / 2 - TANK_R - 0.5);
    const rz = Math.max(0, cd / 2 - TANK_R - 0.5);
    const drawn = [cx + rng.jitter(rx), cz + rng.jitter(rz)];
    const reach = TANK_R + 0.1;
    const clear = ([x, z]) => keep.every((k) => x + reach <= k.x0 || x - reach >= k.x1
      || z + reach <= k.z0 || z - reach >= k.z1);
    const spot = [drawn, [cx - rx, cz - rz], [cx + rx, cz - rz], [cx - rx, cz + rz], [cx + rx, cz + rz]]
      .find(clear);
    if (spot) {
      const [tx, tz] = spot;
      footprint(tx, tz, TANK_R * 2, TANK_R * 2);
      // Flagged on the keep-out itself: a tank is 3.3 tall, so a roof sign (the vet's dog, the donut)
      // cannot share the deck with one. The dog's head went straight through it (Tyler, 2026-11-27).
      const mark = keep[keep.length - 1];
      mark.waterTower = true;
      const from = parts.length;

      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        parts.push(box(0.13, LEG_H, 0.13, tx + lx * TANK_R * 0.62, deck, tz + lz * TANK_R * 0.62,
          color('rooftopIron')));
      }
      const tank = new THREE.CylinderGeometry(TANK_R, TANK_R * 0.94, TANK_H, 8);
      tank.translate(tx, deck + LEG_H + TANK_H / 2, tz);
      parts.push(bakeColor(tank, jitterColor(color('watertank'), rng, { l: 0.04 })));
      // The hoop that holds the staves together. Two triangles' worth of ring is what stops the tank
      // reading as a plain drum.
      const hoop = new THREE.CylinderGeometry(TANK_R * 1.04, TANK_R * 1.02, 0.14, 8);
      hoop.translate(tx, deck + LEG_H + TANK_H * 0.32, tz);
      parts.push(bakeColor(hoop, color('rooftopIron')));
      const cap = new THREE.ConeGeometry(TANK_R * 1.1, CAP_H, 8);
      cap.translate(tx, deck + LEG_H + TANK_H + CAP_H / 2, tz);
      parts.push(bakeColor(cap, color('roof')));
      // Its own pieces, for the one roof that has it taken down again (the pigeon loft's).
      mark.parts = parts.slice(from);
      return;
    }
  }

  // Or a mast, on the tall ones. The old threshold was `height > 22` against a ceiling of 16, so
  // no building in the shipped city ever grew one.
  const MAST_H = rng.range(2.2, 4.5);
  if (deck > 9 && deck + MAST_H < SKYLINE_CEILING && rng.chance(0.4)) {
    const mast = new THREE.CylinderGeometry(0.1, 0.15, MAST_H, 5);
    mast.translate(cx, deck + MAST_H / 2, cz);
    footprint(cx, cz, 0.3, 0.3);
    parts.push(bakeColor(mast, color('pole')));
  }
}

/** Recursive lot subdivision, so blocks read as several parcels rather than one monolith. */
function splitLot(x0, z0, x1, z1, depth, rng) {
  const w = x1 - x0;
  const d = z1 - z0;

  const canSplit = depth > 0 && Math.max(w, d) > MIN_LOT * 2;
  if (!canSplit || rng.chance(0.26)) return [{ x0, z0, x1, z1 }];

  const ratio = rng.range(0.4, 0.6);
  if (w >= d) {
    const xm = x0 + w * ratio;
    return [
      ...splitLot(x0, z0, xm, z1, depth - 1, rng),
      ...splitLot(xm, z0, x1, z1, depth - 1, rng),
    ];
  }
  const zm = z0 + d * ratio;
  return [
    ...splitLot(x0, z0, x1, zm, depth - 1, rng),
    ...splitLot(x0, zm, x1, z1, depth - 1, rng),
  ];
}

/** Which of a lot's four sides sit on the block's edge, and so face a street. */
function streetSidesOf(lot, bounds) {
  const on = (a, b) => Math.abs(a - b) < 0.05;
  const sides = [];
  if (on(lot.x1, bounds.x1)) sides.push(0);
  if (on(lot.z1, bounds.z1)) sides.push(1);
  if (on(lot.x0, bounds.x0)) sides.push(2);
  if (on(lot.z0, bounds.z0)) sides.push(3);
  return sides;
}

/**
 * The buildable rectangle inside a lot: the lot minus the setback off every line.
 *
 * Exported because city/bank.js's door point is placed *in* that setback — on the pavement in front
 * of the steps — and `tools/probe.mjs` has to be able to say so against the real number rather than
 * against a copy of it.
 */
export const INSET = 0.85;
function buildableOf(lot, bounds = null) {
  // With the block's bounds, a side that faces another lot rather than a street gives up only
  // `PARTY_INSET` (above). Without them — the bank, the courtyard's candidates — every side is
  // treated as a street, as it always was.
  const inner = PARTY_INSET !== null && bounds;
  const sides = inner ? streetSidesOf(lot, bounds) : [0, 1, 2, 3];
  const off = (s) => (sides.includes(s) ? INSET : PARTY_INSET);
  const x0 = lot.x0 + off(2);
  const z0 = lot.z0 + off(3);
  const x1 = lot.x1 - off(0);
  const z1 = lot.z1 - off(1);
  return {
    x0, z0, x1, z1, w: x1 - x0, d: z1 - z0, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2,
  };
}

function buildTower(lot, block, rng, parts, stats, { height: fixed = null, families = BUILDING_COLORS } = {}) {
  const { w, d, cx, cz } = buildableOf(lot, block.lotBounds ?? block.bounds);
  if (w < 2 || d < 2) return null;

  const streetSides = streetSidesOf(lot, block.lotBounds ?? block.bounds);
  let front = null;

  // Height is driven by how central the block is — this is what produces a downtown silhouette
  // instead of an evenly tall grid.
  // Capped far lower than the city sim's 43. Downtown towers there were tall enough to hide the
  // taxi behind them, and the player has to be able to see the car they're directing at all times.
  // A height handed in (the high rises past the west ring road) skips the draw, so the city's own
  // stream is the one it always was.
  const ceiling = 5 + block.centrality * 11;
  const height = fixed ?? Math.max(5, rng.range(0.42, 1) * ceiling);

  const family = rng.pick(families);
  const style = CURTAIN_WALL.has(family) ? 'curtain' : 'punched';
  const body = jitterColor(color(family), rng, { l: 0.05 });
  const windowColor = color('window');
  // Sampled once per building rather than per tier, so a setback tower's reflection runs on up
  // through the steps instead of restarting at each one.
  const peak = streakPeak(cx, cz);
  // Painted pilasters between the bays went in with the ledges and came out once the windows had
  // real frames: the two read as competing vertical streaks (Tyler, 2026-10-24).
  const wallStyle = WALL_STYLE.LEDGES;

  let y = KERB_H;
  let cw = w;
  let cd = d;
  let remaining = height;
  let tier = 0;
  // The bottom tier's roofline: the top of its blind party walls, which is the most of a wall the
  // graffiti (city/graffiti.js) can use.
  let groundTop = y;

  // Stack up to three setback tiers, each smaller than the one below.
  while (remaining > 4 && tier < 3) {
    const drawn = tier === 0
      ? Math.min(remaining, remaining * rng.range(0.55, 0.8))
      : remaining;
    const tierH = tier === 0 ? Math.max(drawn, Math.min(ONE_STOREY_MIN, remaining)) : drawn;

    // The ground storey only exists on the tier that meets the pavement; everything above it
    // starts its floor lines straight off the setback.
    const firstFloorH = tier === 0 ? GROUND_H : 0.4;

    // The wall's own detail (city/facade.js) is stamped on the tier's box, from the same floor
    // lines and bays the windows are laid out on.
    const tierCol = tier === 0 ? body : jitterColor(body, rng, { l: 0.04 });
    // The procedural surface (city/procmat.js): on the walls only — the roof keeps its grey.
    const stamp = (geo) => stampMat(stampWall(geo, {
      style: wallStyle, origin: y + firstFloorH, top: y + tierH, cx, cz, w: cw, d: cd, tangents: SIDE_TAN,
    }), { side: matOf(family), x: lot.x0 ?? cx, z: lot.z0 ?? cz });
    // A party wall is blind. With `PARTY_INSET` the bottom tier's off-street sides stand 0.4 from
    // the shop next door, and two rows of sills (SILL_D 0.28 proud) meeting in that gap lie on one
    // plane and fight (`tools/zfight.mjs` found them on six cities in eight).
    const party = tier === 0 && PARTY_INSET !== null;
    const faces = fullFaces(cw, cd).map((fw, s) => (party && !streetSides.includes(s) ? 0 : fw));
    if (style === 'punched') {
      parts.push(stamp(box(cw, tierH, cd, cx, y, cz, tierCol)));
      punchedWindows(parts, cx, y, cz, cw, cd, tierH, firstFloorH, windowColor, peak, body, faces);
    } else if (canRecess(cw, cd)) {
      // A shell rather than a box, so the bands sit back in the wall (city/facade.js). The core
      // stops a hair under the skin's roof, which would otherwise be the same plane as its top.
      const openings = ribbonWindows(parts, cx, y, cz, cw, cd, tierH, firstFloorH, windowColor, peak, body,
        faces, { recessed: true });
      const R2 = 2 * GLASS_RECESS;
      parts.push(stamp(box(cw - R2, tierH - 0.01, cd - R2, cx, y, cz, tierCol)));
      const { skin, reveals } = recessShell({
        cx, cz, w: cw, d: cd, base: y, h: tierH, openings, col: tierCol, out: SIDE_OUT, tan: SIDE_TAN,
      });
      parts.push(stamp(skin), reveals);
    } else {
      parts.push(stamp(box(cw, tierH, cd, cx, y, cz, tierCol)));
      ribbonWindows(parts, cx, y, cz, cw, cd, tierH, firstFloorH, windowColor, peak, body, faces);
    }
    if (tier === 0 && streetSides.length) front = groundFloor(parts, cx, cz, cw, cd, streetSides, rng, body);
    // A ground storey's blank sides — the ones off the street, with no shopfront — get a row of
    // windows of their own. Most of the city's buildings are a single storey under a roof, too
    // short for floorLines to fit an upper row, and without these they were a shopfront on one
    // face and three bare walls: 135 of 166 buildings across four seeds (Tyler: "just freaking
    // boring boxes").
    if (tier === 0 && style === 'punched' && !WALLS_CLASSIC && !party && tierH >= GROUND_ROW_MIN) {
      const faces = fullFaces(cw, cd).map((fw, s) => (streetSides.includes(s) ? 0 : fw));
      punchedWindows(parts, cx, y, cz, cw, cd, tierH, firstFloorH, windowColor, peak, body, faces,
        [y + GROUND_ROW]);
    }

    y += tierH;
    if (tier === 0) groundTop = y;
    remaining -= tierH;
    tier += 1;

    if (remaining <= 4) break;
    // A ledge where the tower steps in, so a setback reads as a setback rather than as two boxes
    // that happen to be stacked.
    // Its top is a flat roof like the deck's (Tyler, 2026-12-05, from Edit mode).
    parts.push(roofMat(cx, cz)(box(cw + 0.2, 0.22, cd + 0.2, cx, y, cz, shade(body, 0.86))));
    y += 0.22;
    const shrink = rng.range(0.62, 0.82);
    cw *= shrink;
    cd *= shrink;
  }

  // Low, masonry, and never set back — anything else keeps its flat deck. `tier === 1` is the
  // "never set back" test: the loop increments it once per tier built.
  const lowRise = tier === 1 && style === 'punched' && height <= 8 && Math.min(cw, cd) > 2;
  let deck = null;
  if (lowRise && rng.chance(0.45)) {
    stats.pitched += 1;
    pitchedRoof(parts, cx, cz, cw, cd, y, body, rng);
  } else {
    roofKit(parts, cx, cz, cw, cd, y, style, body, rng, stats);
    deck = stats.decks[stats.decks.length - 1];
  }
  // What was built, for the one-per-city dressings chosen once the whole skyline exists (the vet
  // clinic, city/vetclinic.js). Recorded, not drawn: none of it touches `rng`.
  return {
    x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2, cx, cz, w, d,
    top: y, tiers: tier, style, streetSides, front, deck, block, groundTop,
    // Whether the bottom tier's off-street sides are blind (`PARTY_INSET`).
    party: PARTY_INSET !== null,
  };
}

/**
 * One tower on `lot`, `height` to its top tier, built exactly the way the city's own are — the same
 * setbacks, façades, shopfronts and cornice — for the high rises past the west ring road
 * (city/westedge.js). Its roof is nobody's helipad: the deck goes into a throwaway list rather than
 * the city's, since a landing circle out there would be one the chopper flies through towers to
 * reach. `families` narrows the envelope colours. Returns the parts' range, for the entrance wave.
 */
export function buildHighRise(parts, lot, bounds, rng, height, families = BUILDING_COLORS) {
  const from = parts.length;
  buildTower(lot, { bounds, centrality: 0 }, rng, parts, { decks: [], pitched: 0 }, { height, families });
  return { from, to: parts.length };
}

/** Recursive lot subdivision, exported for the high rises past the west ring road. */
export { splitLot };

/** The towers' material: `propMaterial({ smooth })` with the wall detail patched on (city/facade.js). */
export function wallMaterial() {
  return patchProc(patchWalls(propMaterial({ smooth: true }), {
    floorH: FLOOR_H, groundTop: KERB_H + GROUND_H,
  }));
}
/** `mergeGeometries` wants every part to carry the same attributes: the walls' and the surface's. */
const fillWalls = (parts) => fillMat(fillFacade(parts));
export { fillWalls, frameMesh };

// Which procedural surface an envelope family wears: every family has one. Brick names its own;
// concrete wears smooth render like pale (board-formed concrete read wrong on a building, Tyler
// 2026-12-04, so MAT.CONCRETE is on no building now); tan reads as dressed sandstone, and the
// curtain-wall families (slate, glass) as metal cladding on the piers and spandrels between the glass.
const FAMILY_MAT = { brick: MAT.BRICK, concrete: MAT.STUCCO, tan: MAT.ASHLAR, pale: MAT.STUCCO, slate: MAT.PANEL, glass: MAT.PANEL };
const matOf = (family) => FAMILY_MAT[family] ?? MAT.NONE;
// A flat roof's deck wears the membrane (city/procmat.js), seeded off where it stands.
export const roofMat = (x, z) => (geo) => stampMat(geo, { top: MAT.ROOF, x, z });

// --- Courtyard blocks -------------------------------------------------------
//
// A hollow perimeter block: four wings around a planted courtyard. It is the one massing in the
// city that isn't a solid, and it only works because of a measurement.
//
// The camera looks down VIEW_DIR (1, 0.92, 1), which is 33.0° above horizontal. A wing of height
// h hides everything within h / tan(33°) = 1.54h of its inner face, so an enclosed courtyard with
// 5-unit wings and 6 units of opening shows the player nothing at all — the trees inside would be
// invisible and the whole thing would read as a slightly lumpy box.
//
// Four things fix it, and none of them is a cheat — they are all ordinary things for a building or
// a tree to do:
//
//   - The wings facing the camera (+X and +Z, which are also the two the sun lights) are built
//     from a **lower** height range than the pair behind them. A perimeter block that steps down
//     toward its front is normal architecture, and it is what opens the courtyard to the one
//     direction anybody ever looks from. The camera never rotates — see docs/rendering.md — so
//     "the front" is a fixed pair of sides.
//   - The wings are thin, which is what buys the yard the width to be seen into at all.
//   - The trees are grown from the tall end of the park's range, sized against the *front* pair.
//     The tall pair sit past the yard rather than between it and the camera, so they are not what
//     a crown has to clear.
//   - The trees carry their crowns **high**, and stand far enough off the wings that no part of a
//     crown is inside one. Those two are what put a *trunk* in view, and a trunk is what says the
//     thing is a tree in a yard rather than a shrub on a roof — see `TREE_TRUNK` below and the
//     planting in `buildCourtyard`.
const COURT_MIN = 8.2;        // smallest buildable rectangle worth hollowing out
// Thin wings and low ones at the front, and both numbers come straight off the 1.54h above. At
// 2.3–3.1 thick with 3.2–4.6 at the front the yard was 4.9 across — 6.9 on the diagonal against
// 4.9–7.1 of occlusion — and the lawn never showed at all: the trees read as sitting on the roof
// of a lumpy box rather than as standing in a hole in it.
//
// At 2.0–2.7 thick it averaged 4.96 across over 24 seeds — 5.7 is the widest a block ever gives,
// and this comment quoted that as though it were the usual — and what it showed was the crowns and
// nothing else: **69 of 91 trees showed no bare trunk at all**, and 11 of the 24 cities had not one
// tree with a trunk in view. At 1.6–2.1, with the front pair capped at 3.1 rather than 3.6, the
// yard is 5.98 across: 8.5 on the view diagonal against 4.0–4.8 of occlusion.
const WING_MIN = 1.6;
const WING_MAX = 2.1;
// the floor is the ground storey: GROUND_H plus its cornice — so it rose with the scale pass.
const FRONT_H = SCALE2_CLASSIC ? [2.6, 3.1] : [GROUND_H + 0.2, GROUND_H + 0.7];
// Grown with the front wings in the scale pass (`FRONT_H` rose a unit), so the bare trunk the
// probe holds over them stays in view.
const TREE_H = SCALE2_CLASSIC ? [4.4, 6] : [5.4, 7];
// A courtyard tree is pruned up, and this fraction is the lever the whole thing turns on. What a
// wing hides is measured from the *crown's underside*, and the parks' broadleaf carries that at
// 0.37 of its height — below the 2.6–3.1 the wing in front of it stands — so the wider yard on its
// own only got the average bare trunk to 0.41 of a unit, 23 of 91 trees still showing none. At 0.55
// it is 0.90 and 15 of 91: six pixels of trunk at play zoom, which is the difference between a tree
// standing in a hole and a shrub sitting on a roof. Held by `tools/probe.mjs`.
const TREE_TRUNK = SCALE2_CLASSIC ? 0.55 : 0.62;

function buildCourtyardClassic(lot, block, rng, parts) {
  const { x0, z0, x1, z1, w, d, cx, cz } = buildableOf(lot);
  const streetSides = streetSidesOf(lot, block.lotBounds ?? block.bounds);

  const family = rng.pick(BUILDING_COLORS);
  const style = CURTAIN_WALL.has(family) ? 'curtain' : 'punched';
  const body = jitterColor(color(family), rng, { l: 0.05 });
  const windowColor = color('window');
  const peak = streakPeak(cx, cz);

  const t = rng.range(WING_MIN, WING_MAX);

  // The lawn first, so the wings draw over its edges rather than leaving a green seam.
  const yard = { x0: x0 + t, z0: z0 + t, x1: x1 - t, z1: z1 - t };
  parts.push(box(yard.x1 - yard.x0, 0.06, yard.z1 - yard.z0,
    (yard.x0 + yard.x1) / 2, KERB_H, (yard.z0 + yard.z1) / 2,
    jitterColor(color('park'), rng, { l: 0.03 })));

  // Wing rectangles, indexed by the side each one faces: 0 = +X, 1 = +Z, 2 = -X, 3 = -Z. The pair
  // running along Z are full length and the pair along X fill what is left between them, so the
  // four meet edge to edge and no two of them overlap — a ring, not four crossed slabs.
  //
  // `faces` is how much of each side is glazable. The two ends of a short wing are buried in the
  // long wing beside it, and a long wing's inner face only shows across the gap between them.
  const mid = Math.max(0, w - 2 * t);
  const inner = Math.max(0, d - 2 * t);
  const wings = [
    { side: 0, x0: x1 - t, x1, z0, z1, faces: [d, t, inner, t] },
    { side: 2, x0, x1: x0 + t, z0, z1, faces: [inner, t, d, t] },
    { side: 1, x0: x0 + t, x1: x1 - t, z0: z1 - t, z1, faces: [0, mid, 0, mid] },
    { side: 3, x0: x0 + t, x1: x1 - t, z0, z1: z0 + t, faces: [0, mid, 0, mid] },
  ];

  let tallest = 0;
  const front = [0, 0];       // the two camera-facing wings, indexed by side: what a tree has to clear
  for (const wing of wings) {
    // Front pair low, back pair full height. See the note above.
    const facing = wing.side === 0 || wing.side === 1;
    const h = facing
      ? rng.range(FRONT_H[0], FRONT_H[1])
      : rng.range(5.2, 5.2 + block.centrality * 5);
    if (facing) front[wing.side] = h;
    tallest = Math.max(tallest, h);

    const ww = wing.x1 - wing.x0;
    const wd = wing.z1 - wing.z0;
    const wx = (wing.x0 + wing.x1) / 2;
    const wz = (wing.z0 + wing.z1) / 2;
    if (ww < 0.5 || wd < 0.5) continue;

    parts.push(box(ww, h, wd, wx, KERB_H, wz, jitterColor(body, rng, { l: 0.03 })));
    // One ground storey across the whole perimeter, low wings included — they are the same
    // building. Starting a short wing's windows lower would put a row of them straight through
    // the shopfront band that `groundFloor` paints on the same face.
    const firstFloorH = GROUND_H;
    if (style === 'punched') {
      punchedWindows(parts, wx, KERB_H, wz, ww, wd, h, firstFloorH, windowColor, peak, body,
        wing.faces);
    } else {
      ribbonWindows(parts, wx, KERB_H, wz, ww, wd, h, firstFloorH, windowColor, peak, body, wing.faces);
    }
    // A cornice per wing, so the stepped heights read as four buildings in a terrace.
    const deck = lippedCap(parts, ww + 0.3, 0.26, wd + 0.3, wx, KERB_H + h, wz, shade(body), roofDeck(body),
      { deck: roofMat(wx, wz) });
    wing.deck = deck;
  }

  // Street-level glazing and an entrance, on the perimeter as usual. The courtyard is behind it.
  if (streetSides.length) groundFloor(parts, cx, cz, w, d, streetSides, rng);

  // The planting. A trunk stands off the yard's edge by its own crown's **reach**, so no part of a
  // canopy is ever inside a wall. The front pair a crown may hang *over* — that is what a tree does
  // to a low wall — but the back pair are 5.2 units and up and would simply swallow it, and a crown
  // with a building through it is what the whole massing gets judged on: it reads as a shrub
  // sprouting out of a roof. Planted at a flat 0.7 off the edge whatever it was carrying, that was
  // 71 of 91 trees across 24 seeds, 48 of them buried more than half a unit deep.
  //
  // A yard too narrow to give a tree that room grows a smaller tree rather than planting one into a
  // wall, and the floor is knowable rather than hoped for: a block needs `COURT_MIN` to be hollowed
  // at all, so the yard is never under 8.2 − 2 × 2.1 = 4.0 across, `room` never under 1.6 and the
  // cap never under 4.8 — above the top of `TREE_H`, so this only ever trims a tall tree in a tight
  // yard and can't produce a bonsai.
  const trees = rng.int(3, 5);
  const yw = yard.x1 - yard.x0;
  const yd = yard.z1 - yard.z0;
  const reachPerHeight = treeShape(1, TREE_TRUNK).crownReach;   // off the generator, not restated
  const room = Math.min(yw, yd) / 2 - 0.4;
  const planted = [];
  const crowns = [];
  for (let n = 0; n < trees; n++) {
    // Sized against the *front* wings, which are the only ones that occlude anything — the tall
    // pair behind sit past the courtyard, not between it and the camera. Grown from the tall
    // end of the park's range so a crown always clears a 3.1-unit wing; taken from the back
    // wings' height instead, a downtown courtyard produced one ten-unit tree that filled the
    // whole yard like a cauliflower.
    //
    // The height is drawn here rather than inside `treeParts` — the same draw in the same place in
    // the stream, so the tree is the one this seed would have grown anyway — because the yard has
    // to know how wide the crown is *before* it can decide where the trunk goes.
    const height = Math.min(rng.range(TREE_H[0], TREE_H[1]), room / reachPerHeight);
    const shape = treeShape(height, TREE_TRUNK);

    // Down the yard's **long** axis, one tree to a band, rather than three to five independent
    // draws over the same rectangle. What is left of the yard once the margin above is taken off
    // is 1.5 by 2.8 in the shot city, and four crowns 3.5 across drawn anywhere in that are one
    // crown with four trunks under it — which is exactly what the first build of this rendered.
    // A band each is what makes it read as a row of trees rather than as one shrub.
    const alongX = yw > yd;
    const [loA, hiA] = alongX ? [yard.x0, yard.x1] : [yard.z0, yard.z1];
    const [loB, hiB] = alongX ? [yard.z0, yard.z1] : [yard.x0, yard.x1];
    const lo = loA + shape.crownReach;
    const band = (hiA - shape.crownReach - lo) / trees;
    const along = rng.range(lo + band * n, lo + band * (n + 1));
    const across = rng.range(loB + shape.crownReach, hiB - shape.crownReach);
    const tx = alongX ? along : across;
    const tz = alongX ? across : along;
    planted.push({ x: tx, z: tz, ...shape });
    parts.push(...treeParts(tx, tz, rng, { height, trunk: TREE_TRUNK, crowns }));
  }

  // One AC unit on one of the back pair, reached through the same kit as everything else — minus
  // the water tower, which wants a roof this doesn't have. It stands on that wing's own deck: it
  // used to stand at the *tallest* wing's height whichever of the two it was put on, which floated
  // it over the shorter one.
  if (yw > 2 && yd > 2 && rng.chance(0.5)) {
    const wing = wings[rng.chance(0.5) ? 2 : 3];
    parts.push(box(rng.range(0.5, 0.8), 0.4, rng.range(0.45, 0.7),
      rng.range(wing.x0 + 0.6, wing.x1 - 0.6), wing.deck ?? KERB_H + tallest + 0.26,
      rng.range(wing.z0 + 0.6, wing.z1 - 0.6), color('rooftop')));
  }

  // Handed back so the yard can be measured rather than eyeballed: how much of each trunk clears
  // the wing in front of it is the whole reason the numbers above are the numbers they are, and
  // `tools/probe.mjs` holds it across seeds. See "the yard shows its trunks" there.
  return { yard, wing: t, front, trees: planted, crowns };
}

// --- The open courtyard (default) ---------------------------------------------
//
// The same block with its two camera-facing wings taken away (Tyler, 2026-12-04: "remove the camera
// facing buildings and just expose the courtyard ... make the back facing buildings a touch
// thicker"). Everything above about the 1.54h of occlusion a front wing throws is why: the low
// front pair were the only thing between the player and the yard, and even stepped down to one
// storey they hid the lawn and most of every trunk — the yard read as a hole with a shrub in it.
//
// What is left is an L of the two back wings (-X and -Z), the pair that never occluded anything,
// and the open sides are closed with a **railing on a low plinth** with brick piers and a gate, so
// the open side reads as a garden someone built rather than a building with two walls missing.
// Inside, a paved walk round a raised lawn bed, the trees in the bed, and a bench or two on the
// walk looking out toward the gate — toward the camera, the one direction anybody sees from.
//
// `?courtyard=classic` keeps the four-wing ring (`buildCourtyardClassic`).
const COURTYARD_PARAM = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('courtyard')
  : globalThis.process?.env?.COURTYARD;
export const COURTYARD_CLASSIC = COURTYARD_PARAM === 'classic';

// "A touch thicker": the ring's wings were thin only to buy the yard width between two pairs. With
// one wing per axis the yard is never under 8.2 − 2.9 = 5.3 across, wider than the ring's yard ever
// got, so the back pair can be a believable building depth again.
const OPEN_WING = [2.3, 2.9];
// The railing. Its top rail clears 1.2 on purpose: that is `FREE_SOLID_H` in main.js, the height a
// free-driving taxi treats as a wall, so Joystick mode stops at the fence rather than hopping into
// the flower bed. The piers stand above the rail so the run reads as built, not strung.
const FENCE_PLINTH_H = 0.45;
const FENCE_PLINTH_T = 0.3;
const FENCE_RAIL_Y = FENCE_PLINTH_H + 0.78;   // top of the bars, under the 0.06 rail
const FENCE_PIER = 0.44;
const FENCE_PIER_H = 1.4;
const FENCE_PIER_PITCH = 2.8;                 // at most this far between piers
const FENCE_BAR_PITCH = 0.34;
const GATE_W = 1.5;
// Levels inside the yard, named off each other rather than nudged: the paving clears the block's
// pavement (`KERB_H + 0.01`), the bed's stone edge stands on the paving, the lawn on the edge.
const YARD_PAVE_Y = KERB_H + 0.06;
const BED_EDGE_H = 0.14;
const BED_LAWN_H = 0.04;
const OPEN_TRUNK = 0.48;

/**
 * One straight run of railing from `a` to `b` along one axis, on a line `at` across it. Piers at
 * both ends and at most `FENCE_PIER_PITCH` apart; a gate (no plinth, taller piers) at `gate` along
 * the run if given. Everything is laid out in run coordinates and mapped once at the end.
 */
function fenceRun(parts, axis, at, a, b, gate, plinthCol, pierCol, ironCol) {
  const put = (along, across, w, h, l, base, col) => {
    parts.push(axis === 'x'
      ? box(l, h, w, along, base, across, col)
      : box(w, h, l, across, base, along, col));
  };
  // Pier centres: the two ends, the gate's two posts, and evenly between.
  const stops = [a + FENCE_PIER / 2, b - FENCE_PIER / 2];
  const gateLo = gate != null ? gate - GATE_W / 2 - FENCE_PIER / 2 : null;
  const gateHi = gate != null ? gate + GATE_W / 2 + FENCE_PIER / 2 : null;
  const spans = gate != null ? [[stops[0], gateLo], [gateHi, stops[1]]] : [[stops[0], stops[1]]];
  const piers = [];
  for (const [lo, hi] of spans) {
    const n = Math.max(1, Math.ceil((hi - lo) / FENCE_PIER_PITCH));
    for (let i = 0; i <= n; i++) piers.push(lo + ((hi - lo) * i) / n);
  }
  for (const p of piers) {
    const isGate = gate != null && (Math.abs(p - gateLo) < 1e-6 || Math.abs(p - gateHi) < 1e-6);
    const h = isGate ? FENCE_PIER_H + 0.25 : FENCE_PIER_H;
    put(p, at, FENCE_PIER, h, FENCE_PIER, KERB_H, pierCol);
    // A stone cap, oversailing the pier, so it reads as a pier and not a post.
    put(p, at, FENCE_PIER + 0.1, 0.08, FENCE_PIER + 0.1, KERB_H + h, plinthCol);
  }
  piers.sort((m, n) => m - n);
  for (let i = 0; i + 1 < piers.length; i++) {
    const lo = piers[i] + FENCE_PIER / 2;
    const hi = piers[i + 1] - FENCE_PIER / 2;
    const len = hi - lo;
    if (len < 0.1) continue;
    const mid = (lo + hi) / 2;
    const isGate = gate != null && mid > gateLo && mid < gateHi;
    // The gate stands on the paving with no plinth under it and its own frame; the fence on a plinth.
    const base = isGate ? YARD_PAVE_Y : KERB_H + FENCE_PLINTH_H;
    if (!isGate) put(mid, at, FENCE_PLINTH_T, FENCE_PLINTH_H, len, KERB_H, plinthCol);
    const top = KERB_H + FENCE_RAIL_Y;
    put(mid, at, 0.07, 0.06, len, top, ironCol);
    put(mid, at, 0.06, 0.05, len, base + 0.12, ironCol);
    const bars = Math.max(1, Math.round(len / FENCE_BAR_PITCH));
    for (let k = 0; k < bars; k++) {
      const u = lo + ((k + 0.5) * len) / bars;
      put(u, at, 0.045, top - base, 0.045, base, ironCol);
    }
  }
}

function buildCourtyard(lot, block, rng, parts) {
  if (COURTYARD_CLASSIC) return buildCourtyardClassic(lot, block, rng, parts);
  const { x0, z0, x1, z1, w, d, cx, cz } = buildableOf(lot);
  const streetSides = streetSidesOf(lot, block.lotBounds ?? block.bounds);

  const family = rng.pick(BUILDING_COLORS);
  const style = CURTAIN_WALL.has(family) ? 'curtain' : 'punched';
  const body = jitterColor(color(family), rng, { l: 0.05 });
  const windowColor = color('window');
  const peak = streakPeak(cx, cz);

  const t = rng.range(OPEN_WING[0], OPEN_WING[1]);
  // The two wings are never one height: drawn independently they often came out within a few
  // tenths, and two cornices at nearly the same level read as one roof with a seam down it
  // (Tyler, 2026-12-04: "making it a little bit taller would help"). One is drawn, the other
  // stands a clear step above it, and which one is a coin.
  const hLow = rng.range(5.2, 5.2 + block.centrality * 5);
  const hHigh = hLow + rng.range(1.4, 2.2);
  const westHigh = rng.chance(0.5);
  const hW = westHigh ? hHigh : hLow;   // the -X wing
  const hN = westHigh ? hLow : hHigh;   // the -Z wing

  // The open ground: everything in front of the L, out to the buildable line on the two open sides.
  const open = { x0: x0 + t, z0: z0 + t, x1, z1 };
  parts.push(box(open.x1 - open.x0, YARD_PAVE_Y - KERB_H, open.z1 - open.z0,
    (open.x0 + open.x1) / 2, KERB_H, (open.z0 + open.z1) / 2,
    jitterColor(color('courtPaving'), rng, { l: 0.03 })));

  // The L. The taller wing runs the full length and takes the corner; the shorter one butts into
  // it. Two boxes rather than three (a separate corner) because a corner at the taller wing's exact
  // height would put two cornices on one plane, overlapping by their oversail.
  //
  // `faces` is glazable length per side (+X, +Z, -X, -Z). The taller wing's inner face is only
  // exposed past the shorter one, so it is glazed through a second, virtual box over that stretch
  // — `punchedWindows` centres its bays on the face it is given.
  const westFull = hW >= hN;
  const wings = westFull ? [
    { x0, x1: x0 + t, z0, z1, h: hW, faces: [0, t, d, t], inner: { x0, x1: x0 + t, z0: z0 + t, z1, side: 0 } },
    { x0: x0 + t, x1, z0, z1: z0 + t, h: hN, faces: [t, w - t, 0, w - t], innerSide: 1 },
  ] : [
    { x0, x1: x0 + t, z0: z0 + t, z1, h: hW, faces: [d - t, t, d - t, 0], innerSide: 0 },
    { x0, x1, z0, z1: z0 + t, h: hN, faces: [t, 0, t, w], inner: { x0: x0 + t, x1, z0, z1: z0 + t, side: 1 } },
  ];
  const firstFloorH = GROUND_H;
  const glaze = (bx0, bx1, bz0, bz1, h, faces) => {
    const ww = bx1 - bx0;
    const wd = bz1 - bz0;
    const wx = (bx0 + bx1) / 2;
    const wz = (bz0 + bz1) / 2;
    if (style === 'punched') {
      punchedWindows(parts, wx, KERB_H, wz, ww, wd, h, firstFloorH, windowColor, peak, body, faces);
    } else {
      ribbonWindows(parts, wx, KERB_H, wz, ww, wd, h, firstFloorH, windowColor, peak, body, faces);
    }
  };
  for (const wing of wings) {
    const ww = wing.x1 - wing.x0;
    const wd = wing.z1 - wing.z0;
    const wx = (wing.x0 + wing.x1) / 2;
    const wz = (wing.z0 + wing.z1) / 2;
    parts.push(box(ww, wing.h, wd, wx, KERB_H, wz, jitterColor(body, rng, { l: 0.03 })));
    glaze(wing.x0, wing.x1, wing.z0, wing.z1, wing.h, wing.faces);
    // The inner face is the building's front now — the one the camera looks straight at — so it
    // gets a ground storey of its own: shopfronts and a door onto the yard.
    const inner = wing.inner ?? { ...wing, side: wing.innerSide };
    if (wing.inner) {
      const f = [0, 0, 0, 0];
      f[inner.side] = inner.side === 0 ? inner.z1 - inner.z0 : inner.x1 - inner.x0;
      glaze(inner.x0, inner.x1, inner.z0, inner.z1, wing.h, f);
    }
    groundFloor(parts, (inner.x0 + inner.x1) / 2, (inner.z0 + inner.z1) / 2,
      inner.x1 - inner.x0, inner.z1 - inner.z0, [inner.side], rng);
    wing.deck = lippedCap(parts, ww + 0.3, 0.26, wd + 0.3, wx, KERB_H + wing.h, wz, shade(body), roofDeck(body),
      { deck: roofMat(wx, wz) });
  }
  // Street-level glazing on the two outer faces, which are full length whichever wing took the
  // corner. The open sides have no wall to put a shopfront on.
  const backStreets = streetSides.filter((s) => s === 2 || s === 3);
  if (backStreets.length) groundFloor(parts, cx, cz, w, d, backStreets, rng);

  // The railing round the two open sides, stood a hair inside the buildable line so its piers are
  // not coplanar with the wings' end faces they line up with. The gate goes on the longer side.
  const inset = 0.05;
  const fx = x1 - inset - FENCE_PIER / 2;     // the +X run's centre line
  const fz = z1 - inset - FENCE_PIER / 2;     // the +Z run's
  const plinthCol = shade(body, 0.86);
  const pierCol = jitterColor(body, rng, { l: 0.03 });
  const ironCol = color('pole');
  const runX = (z1 - inset) - (z0 + t);        // the +X side, running along Z
  const runZ = (x1 - inset - FENCE_PIER) - (x0 + t);
  const gateOnX = runX >= runZ;
  const gateAt = (lo, hi) => (lo + hi) / 2 + rng.range(-0.15, 0.15) * (hi - lo);
  // The +X run takes the corner pier; the +Z run stops short of it.
  const xGate = gateOnX && runX > GATE_W + 3 * FENCE_PIER + 1 ? gateAt(z0 + t, z1 - inset) : null;
  const zGate = !gateOnX && runZ > GATE_W + 3 * FENCE_PIER + 1 ? gateAt(x0 + t, x1 - inset - FENCE_PIER) : null;
  fenceRun(parts, 'z', fx, z0 + t, z1 - inset, xGate, plinthCol, pierCol, ironCol);
  fenceRun(parts, 'x', fz, x0 + t, x1 - inset - FENCE_PIER, zGate, plinthCol, pierCol, ironCol);

  // The yard proper: inside the railing, in front of the L.
  const yard = { x0: x0 + t, z0: z0 + t, x1: x1 - inset - FENCE_PIER, z1: z1 - inset - FENCE_PIER };
  const yw = yard.x1 - yard.x0;
  const yd = yard.z1 - yard.z0;

  // A raised lawn bed with a stone edge, a walk all round it — wider at the front, where the
  // benches and the gate are, than against the wings.
  const BACK_WALK = 0.6;
  const FRONT_WALK = 1.15;
  const bed = { x0: yard.x0 + BACK_WALK, z0: yard.z0 + BACK_WALK, x1: yard.x1 - FRONT_WALK, z1: yard.z1 - FRONT_WALK };
  const bw = bed.x1 - bed.x0;
  const bd = bed.z1 - bed.z0;
  parts.push(box(bw, BED_EDGE_H, bd, (bed.x0 + bed.x1) / 2, YARD_PAVE_Y, (bed.z0 + bed.z1) / 2,
    jitterColor(color('statuePlinth'), rng, { l: 0.03 })));
  parts.push(box(bw - 0.24, BED_LAWN_H, bd - 0.24, (bed.x0 + bed.x1) / 2, YARD_PAVE_Y + BED_EDGE_H,
    (bed.z0 + bed.z1) / 2, jitterColor(color('park'), rng, { l: 0.03 })));
  const lawnY = YARD_PAVE_Y + BED_EDGE_H + BED_LAWN_H;

  // The planting, on the ring's terms: a band each down the bed's long axis, the trunk off the
  // yard's edge by its own crown's reach so no canopy is ever in a wing, and inside the bed. With
  // nothing in front of them the trees no longer have a wing to clear, so the height range is the
  // ring's as it was — but carried at an ordinary trunk height. The ring's 0.62 was there to lift the
  // crowns over a front wing; with that gone the whole trunk shows, and at 0.62 the first build was
  // a row of poles with lollipops on. Fewer trees, too: five crowns in a 5-unit bed read as one.
  const trees = THREE.MathUtils.clamp(Math.round((bw * bd) / 9), 2, 4);
  const reachPerHeight = treeShape(1, OPEN_TRUNK).crownReach;
  const room = Math.min(yw, yd) / 2 - 0.4;
  const planted = [];
  const crowns = [];
  const alongX = bw > bd;
  for (let n = 0; n < trees; n++) {
    const height = Math.min(rng.range(TREE_H[0], TREE_H[1]), room / reachPerHeight);
    const shape = treeShape(height, OPEN_TRUNK);
    const r = shape.crownReach;
    // Trunk bounds: inside the bed by a margin, and far enough off the yard's edges for the crown.
    const lim = {
      x0: Math.max(bed.x0 + 0.35, yard.x0 + r), x1: Math.min(bed.x1 - 0.35, yard.x1 - r),
      z0: Math.max(bed.z0 + 0.35, yard.z0 + r), z1: Math.min(bed.z1 - 0.35, yard.z1 - r),
    };
    if (lim.x1 < lim.x0) lim.x0 = lim.x1 = (lim.x0 + lim.x1) / 2;
    if (lim.z1 < lim.z0) lim.z0 = lim.z1 = (lim.z0 + lim.z1) / 2;
    const [loA, hiA] = alongX ? [lim.x0, lim.x1] : [lim.z0, lim.z1];
    const [loB, hiB] = alongX ? [lim.z0, lim.z1] : [lim.x0, lim.x1];
    const band = (hiA - loA) / trees;
    const along = rng.range(loA + band * n, loA + band * (n + 1));
    const across = rng.range(loB, hiB);
    const tx = alongX ? along : across;
    const tz = alongX ? across : along;
    planted.push({ x: tx, z: tz, ...shape, base: lawnY });
    // Planted at the lawn's height, not the block's: the bed is raised.
    // The lobes are the same objects `plantedCrowns()` holds, so lifting them here lifts the leaf
    // cards with the geometry.
    const before = crowns.length;
    const tree = treeParts(tx, tz, rng, { height, trunk: OPEN_TRUNK, crowns });
    for (const g of tree) g.translate(0, lawnY - KERB_H, 0);
    for (let k = before; k < crowns.length; k++) crowns[k].y += lawnY - KERB_H;
    parts.push(...tree);
  }

  // A bench on the front walk of each open side, its back to the railing, looking in at the trees
  // (Tyler, 2026-12-04: facing the railing was wrong). Clear of the gate's opening along that run.
  const benchY = YARD_PAVE_Y;
  const benchAt = (lo, hi, gate) => {
    const span = hi - lo;
    if (span < 3) return null;
    const cands = [lo + span * 0.28, lo + span * 0.72];
    const ok = cands.filter((u) => gate == null || Math.abs(u - gate) > GATE_W / 2 + 1.2);
    return ok.length ? rng.pick(ok) : null;
  };
  const bx = benchAt(bed.z0, bed.z1, xGate);
  if (bx != null) parts.push(...benchParts(bed.x1 + 0.55, bx, benchY, -Math.PI / 2, rng));
  const bz = benchAt(bed.x0, bed.x1, zGate);
  if (bz != null) parts.push(...benchParts(bz, bed.z1 + 0.55, benchY, Math.PI, rng));

  // Roof furniture on every one (Tyler, 2026-12-04: "add some more visual"): an AC unit on each
  // wing's own deck, and a plant-room box on the lower one, set back from its open end so it reads
  // over the cornice rather than standing on the edge of it.
  for (const wing of wings) {
    if (wing.deck == null) continue;
    parts.push(box(rng.range(0.55, 0.85), 0.42, rng.range(0.5, 0.75),
      rng.range(wing.x0 + 0.7, wing.x1 - 0.7), wing.deck,
      rng.range(wing.z0 + 0.7, wing.z1 - 0.7), color('rooftop')));
  }
  const low = wings.reduce((a, b) => (b.h < a.h ? b : a));
  if (low.deck != null) {
    const along = low.x1 - low.x0 > low.z1 - low.z0;
    const bw = along ? rng.range(1.3, 1.8) : rng.range(0.9, 1.2);
    const bd = along ? rng.range(0.9, 1.2) : rng.range(1.3, 1.8);
    const bxc = along ? low.x0 + (low.x1 - low.x0) * 0.35 : (low.x0 + low.x1) / 2;
    const bzc = along ? (low.z0 + low.z1) / 2 : low.z0 + (low.z1 - low.z0) * 0.35;
    parts.push(box(bw, 0.8, bd, bxc, low.deck, bzc, jitterColor(color('rooftop'), rng, { l: 0.04 })));
  }

  return { yard, wing: t, front: [0, 0], trees: planted, crowns, open: true };
}

/**
 * One ordinary tower on one lot, built on its own and meshed the way the city meshes them — for the
 * model workshop's vet clinic (src/workshop/catalog.js), which needs a real shop to stand its sign
 * on. Returns the mesh and `buildTower`'s record of it, and the deck list `chooseVetSite` reads.
 */
export function buildLotTower(lot, block, rng, options) {
  const parts = [];
  const stats = { pitched: 0, helipads: 0, decks: [] };
  const tower = buildTower(lot, block, rng, parts, stats, options);
  const { solid: unframed, frames } = frameMesh(parts, 'bench');
  const { solid, glass } = glassMeshes(unframed, 'bench');
  const mesh = new THREE.Mesh(mergeGeometries(fillWalls(solid), false), wallMaterial());
  solid.forEach((p) => p.dispose());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { tower, meshes: [mesh, ...(frames ? [frames] : []), ...glass] };
}

export function createBuildings(rng, blocks) {
  const parts = [];
  // Counted rather than inferred. These are all rates the look depends on — one courtyard, a
  // scattering of pitched roofs, a helipad now and then — and a rate that drifts is invisible in
  // any single city. Returning them is what lets `tools/probe.mjs` hold them across seeds.
  // `decks` is not a statistic — it is every flat roof in the city, gathered as they are built so
  // that the one landing circle can be placed once they all exist. It rides here rather than in a
  // parameter of its own because it is threaded through exactly the same three call sites the
  // counters are, and two out-parameters where one would do is two things to keep in step.
  const stats = { pitched: 0, helipads: 0, decks: [] };

  // Every parcel in the city, decided before any of them is built. Two passes rather than one
  // because of the courtyard: **exactly one city block gets hollowed out**, and "exactly one"
  // cannot be decided lot by lot. Rolled per lot instead it came out at two or three a city with
  // the tail running to five, and a distinctive massing repeated five times across a 5×5 grid
  // stops being distinctive — it just becomes the shape a block is.
  //
  // **The car wash's block is still built, and thrown away.** It was the fourth block taken out of
  // this generator's hands, and taking it the way the others were — skipping it here — shifts every
  // draw after it and rebuilds the whole skyline. That is not cosmetic: the probe's corner sweep
  // went red on a tower that had nothing to do with the car wash, halving a kerb mark three blocks
  // away. So its lots are split, chosen among and built exactly as before, into a scratch array
  // that is disposed of — `ghost` — and every other tower comes out as it would with no car wash.
  // So are the lots of the block a hand-bent street bites into (city/sweep.js); it is built again below.
  const bitten = blocks.bends?.find((b) => b.kind === 'sweep') ?? null;
  const lots = [];
  for (const block of blocks) {
    if (block.type !== 'built' && block.type !== 'roadside') continue;
    const { x0, z0, x1, z1 } = block.lotBounds ?? block.bounds;
    // The two blocks below a Y intersection lose their street edge to the curve: split as ever, so
    // the draws hold, then each lot is moved back behind it (`fitLot` in city/yjunction.js).
    for (const cut of splitLot(x0, z0, x1, z1, 2, rng)) {
      const { lot, block: on } = blocks.bends?.find((b) => b.kind === 'y')?.fitLot(block, cut) ?? { lot: cut, block };
      lots.push({ lot, block: on, ghost: block.type === 'roadside' || Boolean(block.swap) || block === bitten?.lower[0] });
    }
  }

  // Only an *undivided* block is wide enough to hollow out and still leave wings with rooms in
  // them, so the candidate list is short to begin with — five or so on a typical seed. A city
  // whose blocks all happened to split gets no courtyard rather than a cramped one.
  const roomy = lots.filter(({ lot }) => {
    const b = buildableOf(lot);
    return b.w > COURT_MIN && b.d > COURT_MIN;
  });
  const yard = roomy.length ? rng.pick(roomy) : null;

  // ...and the bank, the other one-per-city massing, drawn after the courtyard with the courtyard's
  // own lot taken out of the running. Same discipline as `chooseGarageBlock`/`chooseBurgerBlock` in
  // city/layout.js and for the same reason: a one-per-city draw goes **last**, so adding it cannot
  // reshuffle anything already decided. `null` is a real answer — a city with nowhere to put one
  // gets no bank, and the whole robbery layer switches off behind that (see main.js).
  //
  // It is a lot rather than a whole block, unlike the depot and the burger joint. Those two need a
  // forecourt and a drive-through lane respectively, which is a thing `splitLot` would divide out
  // from under them; a bank is a building with a door on the street and needs no ground of its own.
  // See city/bank.js.
  // Never on the Y's curve: its steps and the robber's run off them want a straight kerb.
  const bankLot = chooseBankLot(rng, lots.filter((e) => !e.block.bent), buildableOf, yard);
  // A courtyard or a bank drawn onto a ghost lot moves to a real one, picked by hash rather than by
  // a draw so nothing downstream moves. The lot it lands on still runs its tower into the scratch
  // array first, to spend the draws it always spent.
  const rehome = (pool) => (pool.length
    ? pool[Math.floor(hash01(pool.length * 1.7, lots.length * 0.3) * pool.length) % pool.length]
    : null);
  const yardAt = yard?.ghost ? rehome(roomy.filter((e) => !e.ghost && e !== bankLot)) : yard;
  const bankAt = bankLot?.ghost
    ? rehome(lots.filter((e) => !e.ghost && e !== yardAt && e.block.type === 'built'
      && chooseBankLot({ pick: (o) => o[0] }, [e], buildableOf) === e))
    : bankLot;
  const scratch = [];
  /** Where a landmark landed after being moved off the car wash: the probe excuses these lots. */
  const rehomed = [yardAt !== yard && yardAt, bankAt !== bankLot && bankAt].filter(Boolean).map((e) => e.lot);

  // Every part a lot builds is stamped with that lot's ground anchor, which is what lets the
  // entrance animation (game/cityentry.js) grow whole buildings out of the one merged mesh. The
  // jitter is a hash of the anchor rather than a draw from `rng`, so the stamping is provably
  // geometry-neutral: the city a seed builds is the same city with or without it. `entrySites`
  // is the same anchors handed back as a list, for the dust each building kicks up as it lands.
  const entrySites = [];
  // Every tower that ended up in the city, as `buildTower` describes it — the thrown-away and
  // rehomed ones left out. What `chooseVetSite` picks the vet clinic from.
  const towers = [];
  let court = null;
  let bank = null;
  for (const entry of lots) {
    const from = parts.length;
    // What this lot spent from the stream before the car wash existed, built where it now belongs:
    // into the city, or into `scratch` with its decks, counts and tree crowns taken back out.
    const decks = stats.decks.length;
    const pitched = stats.pitched;
    const crowns = plantedCrowns().length;
    const out = entry.ghost ? scratch : parts;
    const moved = (entry === yardAt && yardAt !== yard) || (entry === bankAt && bankAt !== bankLot);
    // Nor does a thrown-away building report its windows: Rain Mode's lit panes (`paneSink`) were
    // left hanging over the roadside lot at night where its towers would have stood.
    const sink = paneSink;
    const traded = Boolean(entry.block.trade);
    if (traded && (entry === yardAt || entry === bankAt)) throw new Error('block trade: the courtyard and the bank stay where they are');
    const site = traded ? tradedLot(entry.lot, entry.block) : entry;
    if (entry.ghost || moved || traded) paneSink = null;
    if (entry === yard) {
      const built = buildCourtyard(entry.lot, entry.block, rng, out);
      if (!entry.ghost) court = built;
    }
    else if (entry === bankLot) {
      const built = buildBank(buildableOf(entry.lot), entry.lot, (entry.block.lotBounds ?? entry.block.bounds), out);
      if (!entry.ghost) bank = built;
    }
    else if (traded && !moved) {
      // On the block it trades with instead (`BLOCK_TRADES`, city/blockswaps.js): built here into the scratch
      // array to spend the draws it always spent, and there off a copy of the same stream.
      const twin = rng.fork();
      buildTower(entry.lot, entry.block, rng, scratch, { decks: [], pitched: 0 });
      paneSink = sink;
      const tower = buildTower(site.lot, site.block, twin, parts, stats);
      if (tower) towers.push(tower);
    }
    else {
      const tower = buildTower(entry.lot, entry.block, rng, moved ? scratch : out, stats);
      if (tower && !entry.ghost && !moved) towers.push(tower);
    }
    paneSink = sink;
    if (entry.ghost || moved) {
      // Its decks stay in the list, flagged, so the helipad's draw below sees the list it always
      // saw; a pad that lands on one is moved after the draw.
      for (let i = decks; i < stats.decks.length; i++) stats.decks[i].ghost = true;
      stats.pitched = pitched;
      plantedCrowns().length = crowns;
    }
    if (moved && entry === yardAt) {
      court = buildCourtyard(entry.lot, entry.block, makeRng(Math.floor(hash01(entry.lot.x0, entry.lot.z0) * 1e6)), parts);
    }
    if (moved && entry === bankAt) bank = buildBank(buildableOf(entry.lot), entry.lot, (entry.block.lotBounds ?? entry.block.bounds), parts);
    if (parts.length === from) continue;      // a lot too narrow to build stamps nothing
    const b = buildableOf(site.lot);
    const rand = hash01(b.cx, b.cz);
    for (let i = from; i < parts.length; i++) stampEntry(parts[i], b.cx, b.cz, rand);
    // The bank's dome is its own glossy mesh (below), so it is not in `parts` to be stamped with the
    // rest of its building: stamped here with the same anchor so it rises with it. `bank` is the
    // real one by now, assigned in this lot's own iteration, so the first unstamped dome is its.
    if (bank && !bank.domeGeometry.attributes.aEntry) stampEntry(bank.domeGeometry, b.cx, b.cz, rand);
    entrySites.push({ x: b.cx, z: b.cz, r: Math.max(b.w, b.d) / 2, rand });
  }
  scratch.forEach((p) => p.dispose());
  const courtyards = court ? 1 : 0;

  // The landing circle, on the deck the whole city was built to choose from. Its furniture is
  // spliced back out first — see the note in `roofKit`. Nothing else has touched `parts` since
  // that range was recorded except appends past the end of it, so the indices still hold.
  let site = choosePad(stats.decks, rng);
  if (site?.ghost) {
    const real = stats.decks.filter((d) => !d.ghost);
    site = choosePad(real, makeRng(Math.floor(hash01(site.cx, site.cz) * 1e6)));
    if (site) {
      rehomed.push({ x0: site.cx - site.cw / 2, x1: site.cx + site.cw / 2, z0: site.cz - site.cd / 2, z1: site.cz + site.cd / 2 });
    }
  }
  let pad = null;
  if (site) {
    for (let i = site.from; i < site.to; i++) parts[i].dispose();
    parts.splice(site.from, site.to - site.from);

    const padFrom = parts.length;
    const r = helipad(parts, site.cx, site.cz, Math.min(site.cw, site.cd) * PAD_FRACTION, site.deck);

    // One unit shoved into a corner, so the deck still reads as occupied — but only if the corner
    // it is going into is genuinely clear of the circle. The old placement was `cw / 2 - uw` from
    // the centre, which on the narrow decks the pad usually ends up on put the box *inside* the
    // paint: a third of all cities landed a helicopter on top of an air conditioner.
    const uw = rng.range(0.6, 0.9);
    const ux = site.cw / 2 - uw / 2;
    const uz = site.cd / 2 - uw * 0.4;
    if (Math.hypot(ux, uz) > r + uw * 0.75) {
      parts.push(box(uw, 0.45, uw * 0.8, site.cx + ux, site.deck, site.cz + uz, color('rooftop')));
    }

    // Where a helicopter puts its skids down: the top of the paint, not the top of the structure.
    // The deck's own dimensions ride along because the machine is longer than most of these roofs
    // are wide — `game/chopper.js` lines its approach up with the long axis so it sits along the
    // building rather than across it.
    pad = { x: site.cx, z: site.cz, y: site.deck + PAD_SURFACE, r, cw: site.cw, cd: site.cd };
    stats.helipads += 1;

    // The pad replaces furniture on a roof whose walls are already stamped, and `site.cx/cz` *is*
    // the anchor that tower was stamped with — setback tiers never move off their lot centre — so
    // hashing the same point makes the landing circle rise with its own building.
    for (let i = padFrom; i < parts.length; i++) {
      stampEntry(parts[i], site.cx, site.cz, hash01(site.cx, site.cz));
    }
  }

  // The wedge at the point of the V intersection, on ground no lot covers (city/flatiron.js).
  const fork = blocks.bends?.find((b) => b.kind === 'v');
  let eaves = null;
  let flatironWall = null;
  if (fork) {
    const wedge = flatironParts(fork, paneSink);
    const { parts: built, x, z, r } = wedge;
    eaves = wedge.eaves;
    flatironWall = wedge.wall;
    const rand = hash01(x, z);
    for (const part of built) stampEntry(part, x, z, rand);
    parts.push(...built);
    entrySites.push({ x, z, r, rand });
  }

  // The blocks a building was put on by hand (city/blockswaps.js), whose own lots were ghosts above.
  // ...and the industry across the west ring road, which is on no block at all.
  const homes = blocks.filter((b) => b.swap?.homes).map((b) => brownstoneRow(b, blocks.bends, paneSink));
  for (const { parts: built, x, z, r } of [
    ...blocks.filter((b) => b.swap && !b.swap.homes).map(swapParts),
    ...homes,
    ...edgeLotParts(),
  ]) {
    const rand = hash01(x, z);
    for (const part of built) stampEntry(part, x, z, rand);
    parts.push(...built);
    entrySites.push({ x, z, r, rand });
  }

  // The block inside a hand-bent street, on the lots the bend leaves it and off a stream of its own.
  bitten?.lots.forEach(({ lot, block }, k) => {
    const from = parts.length;
    const b = buildableOf(lot);
    buildTower(lot, block, makeRng(7001 + block.bi * 31 + block.bj * 17 + k), parts, { decks: [], pitched: 0 });
    const rand = hash01(b.cx, b.cz);
    for (let n = from; n < parts.length; n++) stampEntry(parts[n], b.cx, b.cz, rand);
    if (parts.length > from) entrySites.push({ x: b.cx, z: b.cz, r: Math.max(b.w, b.d) / 2, rand });
  });

  // The vet clinic: one ordinary shop, left exactly as it was built, that gets a dog's head on its
  // roof and an OPEN sign in its window (city/vetclinic.js). Chosen last and by hash, so it moves
  // nothing; null on a city with no shop that fits.
  const vet = chooseVetSite(towers, site);
  // The donut shop (city/donutshop.js): another corner shop, the same way, never the vet's.
  const vetTower = vet ? towers.find((t) => t.deck === vet.roof) : null;
  const donut = chooseDonutSite(towers, [site, vet?.roof].filter(Boolean), {
    // Nor on the Y's curve, where the cruiser outside would be parked in the lane.
    exclude: [vetTower, ...towers.filter((t) => t.block?.bent)].filter(Boolean),
  });
  // The rooftop billboards (city/billboard.js): the widest flat roofs left, the same way — by rule
  // and by hash, after everything else, so they move nothing either.
  const billboards = chooseBillboardSite(towers, [site, vet?.roof, donut?.roof].filter(Boolean));
  // The construction crane (city/crane.js): a mid-rise roof that grows a bare storey and a tower
  // crane, chosen last of all and the same way, so it moves nothing either.
  const boardDecks = towers.filter((t) => billboards.some((b) => b.anchor.x === t.cx && b.anchor.z === t.cz)).map((t) => t.deck);
  const crane = chooseCraneSite(towers, {
    taken: [site, vet?.roof, donut?.roof, ...boardDecks].filter(Boolean), bank, pad, billboards,
    // The donut on its roof stands ~6 over the deck (LIFT plus the ring across), far past the 2.6 the
    // crane allows for roof furniture, so it goes in as an obstacle of its own.
    extra: donut ? [{
      x0: donut.roof.cx - donut.roof.cw / 2, x1: donut.roof.cx + donut.roof.cw / 2,
      z0: donut.roof.cz - donut.roof.cd / 2, z1: donut.roof.cz + donut.roof.cd / 2, top: donut.roof.deck + 6.3,
    }] : [],
  });
  // The pigeon loft (city/pigeonloft.js): a low flat roof with somebody's shed of homing pigeons on
  // it, chosen after the crane and the same way.
  const craneDeck = crane ? towers.find((t) => t.cx === crane.anchor.x && t.cz === crane.anchor.z)?.deck : null;
  const lLine = planLTrain();
  const line = [];
  if (lLine) for (let a = lLine.from; a <= lLine.to; a += 2) line.push(lLine.world(a));
  // On the brownstones where a city has them (Tyler, 2027-01-02: "Maybe our new brownstone near the skate park?").
  const homeRoofs = homes.map((h) => h.tower);
  const loft = chooseLoftSite([...towers, ...homeRoofs], {
    prefer: homeRoofs,
    taken: [site, vet?.roof, donut?.roof, craneDeck, ...boardDecks].filter(Boolean), pad, billboards, crane, line,
  });
  // That roof's water tower comes down: it stood between the camera and the keeper. Its draws are spent
  // already, so nothing else in the city moves.
  if (loft && !PIGEONS_CLASSIC) {
    for (const p of loft.cleared) {
      const at = parts.indexOf(p);
      if (at < 0) throw new Error('pigeon loft: the water tower is not in the building parts');
      parts.splice(at, 1);
      p.dispose();
    }
  }

  const count = parts.length;
  const { solid: unframed, frames } = frameMesh(parts, 'buildings');
  const { solid, glass } = glassMeshes(unframed, 'buildings');
  const merged = mergeGeometries(fillWalls(solid), false);
  solid.forEach((p) => p.dispose());

  // Smooth for the courtyard's crowns (`treeParts`); every wall still lights off its own face normal.
  const mesh = new THREE.Mesh(merged, wallMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'buildings';
  // The bank's dome: patinated copper on the glossy material, soft normals (`smooth`), centred for
  // its bent highlight on its own geometry. A mesh of its own because the merged one above is a
  // plain lit material. Null in a city with no bank; the caller adds it, marks it an occluder and
  // puts it in the entrance wave beside `mesh`.
  const domeMesh = bank ? bankDomeMesh(bank.domeGeometry) : null;
  return {
    // The panes, on the paint's reflection (`glassMeshes`); empty under `?windows=classic`. The
    // caller adds them and puts them in the entrance wave beside `mesh`.
    glass,
    // The window frames (city/facade.js), which receive AO but do not cast it; null under
    // `?walls=classic`. The caller adds them and puts them in the entrance wave beside `mesh`.
    frames,
    mesh, domeMesh, count, courtyards, court, pad, entrySites, rehomed,
    // Where the bank stands, or null if this city has nowhere for one. See city/bank.js — the door
    // point on it is what `game/robbery.js` measures the trigger range from, and what the robber
    // comes running out of.
    bank,
    // The shop that is the vet clinic, or null — see `chooseVetSite`. Its sign is built by main.js.
    vet,
    // The shop with the donut on its roof and the cruiser outside, or null — see `chooseDonutSite`.
    // Built by main.js.
    donut,
    // The roofs that carry billboards, one per ad (maybe none) — see `chooseBillboardSite`. Built
    // by main.js.
    billboards,
    // The roof the construction crane stands on, or null — see `chooseCraneSite`. Built by main.js.
    crane,
    // The roof with the pigeon loft on it, or null: see `chooseLoftSite`. Built by main.js.
    loft,
    // Every flat roof that is still a roof — the helipad's deck is spoken for — with the footprint
    // of what stands on it. The flocks pick their rooftop roosts from these; see `chooseRoosts` in
    // game/birds.js.
    decks: stats.decks.filter((d) => d !== site && !d.ghost),
    // The flatiron's roofline, or null: `decks` are rectangles and it is not one.
    eaves,
    // ...and its foot, for the same reason: what the taxi runs into, or null.
    flatironWall,
    // Every ordinary tower, as `buildTower` records it: what the graffiti (city/graffiti.js) looks
    // for blind walls on.
    towers,
    pitched: stats.pitched, helipads: stats.helipads,
  };
}
