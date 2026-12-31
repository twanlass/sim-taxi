import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { KERB_H } from './ground.js';
import { WATER_Y, RAIL_H, RAIL_W, DECK_THICK } from './river.js';
import { REACH_SHOULDER } from './sandbar.js';
import { GRIME_RISE, GRIME_DEPTH } from './grime.js';
import { createWaterNodes, waterNodeMaterial, pondEdgeNode, lakeEdgeNode, rinkEdgeNode } from './gpuwater.js';

// The river's surface: facets that move, a bed you can see into, and the far wall and the bridges
// mirrored in it.
//
// **Everything here is worked out in the water's own fragment shader, with no extra pass.** Real
// refraction wants a copy of the frame behind the water and real reflection wants the city drawn a
// second time upside down; this game already spends its budget on an AO prepass and a bloom chain,
// and the river is one strip of a scene whose camera never turns. That last fact is what makes the
// cheap version honest rather than a fake: under a fixed orthographic view every ray leaving the
// water heads the same way, so what it can hit is a short list — the far channel wall, three
// bridge decks, the sky — and each of those is a plane the shader can intersect in closed form.
//
// Three things ride on top of `propMaterial`'s own patch (util/geo.js), which still runs first:
//
// - **Ripples** are a low-poly facet field: the surface is cut into a jittered triangle lattice
//   and each triangle takes the flat plane through three points of a sum of travelling waves. A
//   smooth normal map would be the realistic answer and the wrong one for a city that is flat
//   shaded everywhere else; facets that tilt and swap read as this game's water.
// - **Depth and refraction**: the view ray is bent by the facet (Snell, 1.33) and followed down to
//   either the bed or the far wall's submerged face, and what it finds is absorbed by the length
//   of water it crossed, red first. Near the far wall that path is short, so the wall visibly
//   carries on under the surface and fades — the depth cue — and the facets make it wobble.
// - **Reflection** follows the mirrored ray up to the same far wall, the bridges and the sky,
//   weighted by a Fresnel term. The far wall's reflection is a band in front of it exactly as deep
//   as the wall's height allows, and a bridge throws its soffit and fascia onto the water
//   up-screen of it — both bent by the facets.
//
// **Two looks** (`setWaterStyle`, `?water=classic`). The facets above were the first build, and at
// play zoom they read as pixels rather than as low-poly: each triangle carries one normal, so where
// the mirrored ray crosses the top of the far wall a whole ten-pixel triangle flips from concrete to
// sky, and the reflection band's edge comes out as a staircase. Nothing is being sampled from a
// texture — there is no reflection target to raise the resolution of — so the step is in the
// normal. The default now takes the wave field's own gradient per pixel instead, and adds the two
// things the flat colour never had: a bed that shelves (shallow at the walls, deep down the middle,
// so the margins open up and the centre goes dark) and a Fresnel lip where the water meets the
// concrete. The cost is the same shader with the lattice lookup swapped for eight more sines.
//
// The mouth is left alone. `waterMesh` (river.js) shoals the strip up to ground level and into
// asphalt's colour so `riverMouthFade` can close the coast over it, and that was measured to within
// 1-2 luma. Every term below is scaled by how deep the water is at that point, so in the shoal it
// all goes to zero and the surface is exactly what it was.

// Below this the channel is opaque: how far down the bed sits under the waterline. Deeper than the
// two units the walls show above the water, so the middle of the river is mostly its own colour and
// only the margins open up.
const BED_DEPTH = 2.6;
// The smooth look's bed is a ledge and a drop: BED_EDGE down for the first BED_LEDGE out from a wall, then
// off a slope BED_SLOPE wide to BED_MID. It was one sine from wall to wall, which spread the change over the
// whole channel and read as a tint rather than as a bottom falling away (Tyler, 2026-12-28: "give it real
// depth"). BED_EDGE is not zero because a wall goes straight down; a shelf that met the surface would read as
// a beach.
const BED_EDGE = 0.4;
const BED_MID = 3.8;
const BED_LEDGE = 0.9;
const BED_SLOPE = 3.2;
// What the water's own colour is multiplied by at the margins and over the deepest bed: silty shallows, a
// dark green middle. The sky the surface mirrors lifts both, so these run further apart than they look.
// A clean turquoise going to navy read as a swimming pool (Tyler, 2026-12-28).
const TINT_SHALLOW = [1.45, 1.15, 0.45];
const TINT_DEEP = [0.85, 0.74, 0.28];
// The lip: how far out from each wall the reflection is pushed up toward a mirror, and how strong
// at the wall itself. Real water does this where the surface bends up into a meniscus and the
// grazing angle climbs; 0.55 units is ~4px at play zoom, a line rather than a band.
const RIM_W = 0.55;
const RIM_REFLECT = 0.55;
// A fainter, wider sheen under the lip, so the edge lightens into the wall instead of stopping on it.
const RIM_GLOW = 0.12;
const RIM_GLOW_W = 1.6;
// The smooth surface's slope. The gradient of a sum of sines has no flat facets to average it
// down, so the same 0.24 tilts further than the lattice did; 0.16 keeps the reflected wall's edge
// swinging by about the same distance (~1 unit) as the classic facets.
const SMOOTH_AMP = 0.06;
// The second, finer octave, as a fraction of SMOOTH_AMP: what keeps a smooth field from reading as
// four long rollers.
const SMOOTH_DETAIL = 0.35;
// Half-width of the blend between the mirrored wall and the sky above it, in world units of height.
const EDGE_SOFT = 0.3;
// The open sea's bed, deeper than the channel's middle: open water past the mouth reads as its own
// deep colour. And how far up the channel the bed starts falling toward it.
const SEA_BED = 4.0;
export const SEA_RUN_IN = 10;

// The lattice the ripples are cut on, in world units. One unit is ~7.7px at play zoom, so 1.35 is
// about ten pixels a facet: big enough to read as low-poly from the default zoom, small enough that
// the 9.2-unit channel is six or seven facets across.
const FACET = 1.35;
// How far each lattice point is shaken off the regular grid, as a fraction of a facet. A regular
// lattice reads as tiles; much past 0.3 the triangle a pixel is tested against stops being the one
// it is drawn as.
const FACET_JITTER = 0.28;
// The wave height, in world units. The slope is what matters, and at this height the facets tilt
// by up to ~12 degrees — enough to swing the reflection band's edge by a facet and no further.
const WAVE_AMP = 0.24;

// Fresnel. Water's real F0 is 0.02, which at this camera's 33 degrees comes to under 4% — a
// reflection nobody would see. The floor lifts the whole curve so the sky and the far wall carry at
// play zoom; the facets then spread it either side of that.
const F0 = 0.02;
const REFLECT_FLOOR = 0.07;

// How much each channel is lost per unit of water crossed. Red goes first, which is what turns a
// grey wall and an olive bed green-blue as they go down.
const ABSORB = [1.4, 0.85, 0.7];

// The sun's glint off a facet: Blinn-Phong on the perturbed normal.
const SHINE = 90;
const GLINT = 1.4;
// The bright web light makes on the bed. Scaled by direct sun only, so it goes out with the sun. The first is
// at the margins, where the bed is close under the surface; it falls to the second over the deep, and is
// there by CAUSTIC_REACH of the way down. A web over the whole river was the pool's other half.
const CAUSTIC = 2.8;
const CAUSTIC_DEEP = 0.0;
const CAUSTIC_REACH = 0.45;
// How much the river's web is drawn out along the current.
const CAUSTIC_STRETCH = 0.6;
// The size of the web, before its own rotations: a cell comes out about 2 units across.
const CAUSTIC_SCALE = 0.42;
// The current: long streaks of smooth and ruffled water sliding downstream, which is what says river. The
// water's colour and the sky it mirrors both swing by these much from a slick to a riffle.
const FLOW_SPEED = 0.55;
// What the river's open water does to what it mirrors: silt takes the clean blue out of the sky. Without it
// the sky was most of what the river looked like, and any tint above came out the same blue.
const REFLECT_TINT = [0.55, 0.62, 0.44];
const FLOW_SHADE = 0.34;
const FLOW_SHEEN = 0.7;
// Foam where the water laps: a broken line this wide against everything the river meets, and a second that
// rolls in to the sandbar from ISLE_ROLL out. FOAM is how much of the foam's colour the line takes.
const FOAM = 0.75;
const FOAM_W = 0.13;
const ISLE_ROLL = 1.9;

// Shared, the way AO_UNIFORMS are: there is one river, and `tickRiverWater` writes these once a
// frame however many programs end up reading them.
const UNIFORMS = {
  uWaterTime: { value: 0 },
  uWaterSky: { value: new THREE.Color(PALETTE.fog) },
  uWaterWall: { value: new THREE.Color(PALETTE.riverWall) },
  // The tide mark on the walls (city/grime.js), so the mirrored wall and the sunk one carry it too.
  uWaterGrime: { value: new THREE.Color(PALETTE.riverGrime) },
  uWaterTrim: { value: new THREE.Color(PALETTE.bridgeTrim) },
  uWaterSoffit: { value: new THREE.Color(PALETTE.bridgeSoffit) },
  uWaterBed: { value: new THREE.Color(PALETTE.riverBed) },
  // z of the water's two edges, and of the kerb lines a bridge spans.
  uWaterEdges: { value: new THREE.Vector2() },
  uWaterBanks: { value: new THREE.Vector2() },
  // x0, x1, arch rise, visibility — one per crossing that carries a deck. Visibility is how the
  // drawbridge drops out of the reflection while its leaf is up: a flat deck mirrored under a
  // leaf standing on end is worse than no deck at all.
  uWaterBridges: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
  // Where the channel opens into the harbor's sea: x of the mouth (the basin's back wall), and 1
  // when there is a sea at all. See "One surface" below.
  uWaterSea: { value: new THREE.Vector2() },
  // The basin's two quay lines (z) and where its piers end (x): the walls the sea can mirror.
  uWaterBasin: { value: new THREE.Vector3() },
  uWaterQuay: { value: new THREE.Color(PALETTE.quay) },
  // z past which the water is the open sea along the south shore (city/southshore.js), or far
  // off the map without one.
  uWaterShore: { value: 1e6 },
  // The river's curves (city/sandbar.js): per swell its two ends in x and how far the north and south
  // banks give way, and the sandbar's lobed outline. All zero on a straight channel.
  uWaterReach: { value: [new THREE.Vector4(-1e5, 1 - 1e5, 0, 0), new THREE.Vector4(-1e5, 1 - 1e5, 0, 0), new THREE.Vector4(-1e5, 1 - 1e5, 0, 0)] },
  // The bend put in by hand: where it starts, its two radii, and what its straight covers in x. Radius 0 is none.
  uWaterBend: { value: new THREE.Vector4(-1e5, 0, 0, 0) },
  // The sine and cosine of how far off the river's heading that straight runs, the angle, and how long it all is.
  uWaterTurn: { value: new THREE.Vector4(0.9848, 0.1736, 1.3963, 1) },
  // What the bend adds to the river's width at its start, middle and end, and how far before it that comes in.
  uWaterWide: { value: new THREE.Vector4(0, 0, 0, 1) },
  // The south bank's own way into the bend (southEase in city/sandbar.js): where it starts, how far west it
  // runs, and the two terms of its cubic. A run of 0 is none.
  uWaterEase: { value: new THREE.Vector4(0, 0, 0, 0) },
  uWaterIsle: { value: new THREE.Vector4(0, 0, 0, 0) },
  uWaterIsleLobes: { value: new THREE.Vector4(0, 0, 0, 0) },
  uWaterSand: { value: new THREE.Color(PALETTE.sandbarDry) },
  uWaterShelf: { value: new THREE.Color(PALETTE.riverShelf) },
  uWaterFoam: { value: new THREE.Color(PALETTE.riverFoam) },
};
// How far along a ray the bend's far bank is looked for.
const BEND_LOOK = 14;
// How far out from the sandbar the bed takes to fall away: the pale shallows round it.
const ISLE_SHELF = 2.6;

let drawLift = () => 0;
// 'smooth' (the default) or 'classic' (the faceted first build). Read once, at compile.
let style = 'smooth';
/** Before `createRiver`: which surface the river compiles with — see the note at the top. */
export function setWaterStyle(next) { style = next === 'classic' ? 'classic' : 'smooth'; }
export function getWaterStyle() { return style; }
let drawSlot = -1;

const num = (v) => v.toFixed(5);

// Built on first use rather than at load: river.js imports this module, so its constants are not
// initialised yet while this one is being evaluated.
const header = () => /* glsl */ `
${style === 'smooth' ? '#define WATER_SMOOTH' : ''}
uniform float uWaterTime;
uniform vec3 uWaterSky;
uniform vec3 uWaterWall;
uniform vec3 uWaterGrime;
uniform vec3 uWaterTrim;
uniform vec3 uWaterSoffit;
uniform vec3 uWaterBed;
uniform vec2 uWaterEdges;
uniform vec2 uWaterBanks;
uniform vec4 uWaterBridges[3];
uniform vec2 uWaterSea;
uniform vec3 uWaterBasin;
uniform vec3 uWaterQuay;
uniform float uWaterShore;
uniform vec4 uWaterReach[3];
uniform vec4 uWaterBend;
uniform vec4 uWaterTurn;
uniform vec4 uWaterWide;
uniform vec4 uWaterEase;
uniform vec4 uWaterIsle;
uniform vec4 uWaterIsleLobes;
uniform vec3 uWaterSand;
uniform vec3 uWaterShelf;
uniform vec3 uWaterFoam;
varying vec3 vWaterWorld;

// What the river has past its own width s along the middle of the bend (wideAt in city/sandbar.js, same curve).
float waterWideAt(float s) {
  float h = uWaterTurn.w * 0.5;
  if (s <= 0.0) return uWaterWide.x * smoothstep(0.0, 1.0, 1.0 + s / uWaterWide.w);
  return s < h ? mix(uWaterWide.x, uWaterWide.y, smoothstep(0.0, 1.0, s / h))
               : mix(uWaterWide.y, uWaterWide.z, smoothstep(0.0, 1.0, (s - h) / h));
}
// How far past its straight line the south bank is at x on its way into the bend, and how steeply.
vec2 waterEaseAt(float x) {
  float u = max(0.0, (uWaterEase.x - x) / max(uWaterEase.y, 1e-3));
  return vec2(u * u * (uWaterEase.z + uWaterEase.w * u), u * (2.0 * uWaterEase.z + 3.0 * uWaterEase.w * u) / max(uWaterEase.y, 1e-3));
}
// The gap to the south bank, given the one the bend's own arcs would have. Square to the bank but for the first
// few units, where the river before the bend measures straight down z and the two have to meet.
float waterEaseGap(vec2 p, float arcs) {
  float to = uWaterEase.x - uWaterEase.y;
  if (uWaterEase.y <= 0.0 || p.x <= to) return arcs;
  vec2 e = waterEaseAt(p.x);
  float gap = (uWaterEdges.y + e.x - p.y) * mix(1.0, inversesqrt(1.0 + e.y * e.y), smoothstep(0.0, 4.0, uWaterBend.x - p.x));
  return mix(arcs, gap, smoothstep(0.0, 0.4, p.x - to));
}
// How far p is off the north bank and the south round the bend, square to each: out from the first turn's
// centre, across the straight, then out from the second's. Scaling the gap along z by the bank's slope is only
// right on the straight, and drew a pale shelf up the middle of the river at both ends of it.
vec2 waterBendGaps(vec2 p) {
  float r1 = uWaterBend.y;
  float r2 = uWaterBend.z;
  float r = (r1 + r2) * 0.5;
  vec2 v = p - vec2(uWaterBend.x, uWaterEdges.y + r1);
  vec2 along = vec2(-uWaterTurn.y, uWaterTurn.x);
  vec2 across = vec2(-uWaterTurn.x, -uWaterTurn.y);
  if (dot(v, along) < 0.0) {
    float e = waterWideAt(r * atan(-v.x, -v.y)) * 0.5;
    return vec2(r2 - length(v) + e, waterEaseGap(p, length(v) - r1 + e));
  }
  vec2 w = v - across * (r1 + r2) - along * (uWaterBend.w / uWaterTurn.y);
  if (dot(w, along) < 0.0) {
    float e = waterWideAt(r * uWaterTurn.z + dot(v, along)) * 0.5;
    return vec2(r2 - dot(v, across) + e, waterEaseGap(p, dot(v, across) - r1 + e));
  }
  float o = w.x > 0.0 ? length(w) : w.y;
  float e = waterWideAt(uWaterTurn.w - (w.x > 0.0 ? r * atan(w.x, w.y) : 0.0)) * 0.5;
  return vec2(o - r1, r2 - o) + e;
}
bool waterBends(float x) { return uWaterBend.y > 0.0 && x < uWaterBend.x; }

// The channel's two edges at this x: the straight ones plus whatever the banks give way by there
// (shoreAt in city/sandbar.js, same curve).
vec2 waterShore(float x) {
  vec2 e = uWaterEdges;
  for (int k = 0; k < 3; k++) {
    vec4 r = uWaterReach[k];
    float w = (r.y - r.x) * ${num(REACH_SHOULDER)};
    float b = smoothstep(0.0, 1.0, (x - r.x) / w) * smoothstep(0.0, 1.0, (r.y - x) / w);
    e += vec2(-r.z, r.w) * b;
  }
  // Round the bend a bank is no simple answer at one x: waterBendGaps has it, and nothing of the river is outside it.
  if (waterBends(x)) return vec2(-1e4, 1e4);
  if (uWaterBend.y > 0.0) {
    float by = 0.5 * waterWideAt(uWaterBend.x - x);
    e += vec2(-by, uWaterEase.y > 0.0 ? waterEaseAt(x).x : by);
  }
  return e;
}

// How far p along d (heading -z) the far bank is. The bank curves, so the straight answer is walked
// onto the curve; only the first few units are ever looked at, and three steps settle those.
float waterFarBank(vec3 p, vec3 d) {
  float s = 0.0;
  // Round the bend the bank is steeper than the ray and walking onto it runs away, so it is closed in on.
  if (waterBends(p.x + d.x * ${num(BEND_LOOK)})) {
    float hi = ${num(BEND_LOOK)};
    for (int k = 0; k < 7; k++) {
      float m = (s + hi) * 0.5;
      vec2 q = p.xz + d.xz * m;
      if ((waterBends(q.x) ? waterBendGaps(q).x : q.y - waterShore(q.x).x) > 0.0) s = m; else hi = m;
    }
    return hi < ${num(BEND_LOOK)} ? (s + hi) * 0.5 : 1e3;
  }
  for (int k = 0; k < 4; k++) s = (p.z - waterShore(p.x + d.x * min(s, 12.0)).x) / max(-d.z, 1e-3);
  return s;
}

// How far out from the sandbar's waterline p is; far away on a river without one.
float waterIsleDist(vec2 p) {
  if (uWaterIsle.z <= 0.0) return 1e3;
  vec2 off = p - uWaterIsle.xy;
  vec2 n = off / uWaterIsle.zw;
  float ang = atan(n.y, n.x);
  float k = 1.0 + uWaterIsleLobes.x * sin(2.0 * ang + uWaterIsleLobes.y)
                + uWaterIsleLobes.z * sin(3.0 * ang + uWaterIsleLobes.w);
  return max(length(off) * (1.0 - k / max(length(n), 1e-4)), 0.0);
}

// 1 where there is channel wall at this x, 0 past the mouth, where the walls stop and the sea opens.
// A hard step, because the wall's end is a hard corner: the basin's back wall takes over on exactly
// that line (waterReflect), and any softening of it is a band where neither wall is whole and the
// sky shows through — a pale sliver straight down the screen from each corner.
float waterWallAt(float x) {
  return uWaterSea.y > 0.0 ? step(x, uWaterSea.x) : 1.0;
}

// The harbor's own walls that face the way the channel's far wall does, which are the only ones a
// ray leaving the water under this camera can meet: the basin's back wall either side of the
// mouth (facing +x) and the far quay (facing +z). A ray from p along d that reaches one before
// best shortens best to it and answers 1 or 2; 0 for neither, or no harbor.
int waterBasinHit(vec3 p, vec3 d, inout float best) {
  if (uWaterSea.y <= 0.0) return 0;
  int face = 0;
  if (p.x > uWaterSea.x && d.x < 0.0) {
    float sb = (p.x - uWaterSea.x) / -d.x;
    float zb = p.z + d.z * sb;
    if (sb < best && zb > uWaterBasin.x && zb < uWaterBasin.y && (zb < uWaterEdges.x || zb > uWaterEdges.y)) {
      best = sb;
      face = 1;
    }
  }
  if (p.z > uWaterBasin.x && d.z < 0.0) {
    float sq = (p.z - uWaterBasin.x) / -d.z;
    float xq = p.x + d.x * sq;
    if (sq < best && xq > uWaterSea.x && xq < uWaterBasin.z) {
      best = sq;
      face = 2;
    }
  }
  return face;
}

// How far p (world xz) is from the nearest wall, for the lip. Down the channel that is the nearer
// channel wall; past the mouth it is the back wall, the two quays, or — in the opening itself —
// the end of whichever channel wall is nearer, so the lip turns the corner instead of stopping.
float waterEdgeDist(vec2 p) {
  vec2 shore = waterShore(p.x);
  float d = min(p.y - shore.x, shore.y - p.y);
  // Round the bend the gap straight along z is up to five times the gap to the bank.
  if (waterBends(p.x)) {
    vec2 g = waterBendGaps(p);
    d = min(g.x, g.y);
  }
  // Short of the mouth but outside the channel is the sea along the seawall, not a channel margin.
  if (uWaterSea.y > 0.0 && p.x <= uWaterSea.x && d < 0.0) return 1e3;
  if (uWaterSea.y > 0.0 && p.x > uWaterSea.x) {
    // Outside the basin — the open sea either side of the piers — there is no lip: those walls are
    // a long way off and the open water must not read as a margin.
    if (p.y < uWaterBasin.x || p.y > uWaterBasin.y) return 1e3;
    d = p.y > uWaterEdges.x && p.y < uWaterEdges.y
      ? min(length(p - vec2(uWaterSea.x, uWaterEdges.x)), length(p - vec2(uWaterSea.x, uWaterEdges.y)))
      : p.x - uWaterSea.x;
    if (p.x < uWaterBasin.z) d = min(d, min(p.y - uWaterBasin.x, uWaterBasin.y - p.y));
  }
  return max(d, 0.0);
}

vec3 waterN = vec3(0.0, 1.0, 0.0);
vec3 waterSpec = vec3(0.0);
vec3 waterSun = vec3(0.0);

// A sum of travelling waves, all heading broadly downstream so the facets drift with the river
// rather than boil in place.
float waterWave(vec2 p) {
  float t = uWaterTime;
  return 0.50 * sin(dot(p, vec2(0.78, 0.22)) - t * 1.25)
       + 0.35 * sin(dot(p, vec2(0.52, -0.98)) - t * 1.65)
       + 0.30 * sin(dot(p, vec2(-0.64, 0.92)) + t * 1.05)
       + 0.20 * sin(dot(p, vec2(1.55, 0.58)) - t * 2.2);
}

vec2 waterHash(vec2 c) {
  return fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))) * 43758.5453);
}

// The world position of lattice point c, unskewed and shaken.
vec2 waterCorner(vec2 c) {
  return (c - (c.x + c.y) * 0.2113248654 + (waterHash(c) - 0.5) * ${num(FACET_JITTER)}) * ${num(FACET)};
}

// The facet under p: which triangle of a skewed (simplex) lattice it is in, and the plane through
// the wave height at that triangle's three corners. One normal per triangle is what makes it flat
// shaded.
vec3 waterFacet(vec2 p, float amp) {
  vec2 q = p / ${num(FACET)};
  vec2 i = floor(q + (q.x + q.y) * 0.3660254038);
  vec2 x0 = q - (i - (i.x + i.y) * 0.2113248654);
  vec2 o = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 w0 = waterCorner(i);
  vec2 w1 = waterCorner(i + o);
  vec2 w2 = waterCorner(i + 1.0);
  vec3 a = vec3(w0.x, amp * waterWave(w0), w0.y);
  vec3 b = vec3(w1.x, amp * waterWave(w1), w1.y);
  vec3 c = vec3(w2.x, amp * waterWave(w2), w2.y);
  vec3 n = normalize(cross(b - a, c - a));
  return n.y < 0.0 ? -n : n;
}

// The smooth look's normal: the analytic gradient of waterWave plus a finer octave, per pixel. The
// same four waves as the facets, so the surface drifts the same way; only the lattice is gone.
vec3 waterSmooth(vec2 p, float amp) {
  float t = uWaterTime;
  vec2 g = 0.50 * cos(dot(p, vec2(0.78, 0.22)) - t * 1.25) * vec2(0.78, 0.22)
         + 0.35 * cos(dot(p, vec2(0.52, -0.98)) - t * 1.65) * vec2(0.52, -0.98)
         + 0.30 * cos(dot(p, vec2(-0.64, 0.92)) + t * 1.05) * vec2(-0.64, 0.92)
         + 0.20 * cos(dot(p, vec2(1.55, 0.58)) - t * 2.2) * vec2(1.55, 0.58);
  vec2 d = 0.50 * cos(dot(p, vec2(2.1, 0.9)) - t * 2.6) * vec2(2.1, 0.9)
         + 0.40 * cos(dot(p, vec2(-1.3, 2.3)) - t * 2.9) * vec2(-1.3, 2.3)
         + 0.30 * cos(dot(p, vec2(2.7, -1.6)) - t * 3.4) * vec2(2.7, -1.6)
         + 0.25 * cos(dot(p, vec2(0.6, 3.1)) + t * 2.3) * vec2(0.6, 3.1);
  g = amp * (g + ${num(SMOOTH_DETAIL)} * d);
  return normalize(vec3(-g.x, 1.0, -g.y));
}

// Light dancing on the bed: the distance to the nearest point of three turned lattices sliding through one
// another, which bunches up along the seams between cells and draws the closed, branching web that focused
// light makes. Two warped sines drew separate ribbons. No trig, so it is cheaper than they were too.
vec3 waterTurn(vec3 a) {
  return vec3(dot(a, vec3(-2.0, -1.0, 2.0)), dot(a, vec3(3.0, -2.0, 1.0)), dot(a, vec3(1.0, 2.0, 2.0)));
}
float waterCaustic(vec2 p) {
  vec3 a = waterTurn(vec3(p * ${num(CAUSTIC_SCALE)}, uWaterTime * 0.14)) * 0.4;
  float d = length(0.5 - fract(a));
  a = waterTurn(a) * 0.3;
  d = min(d, length(0.5 - fract(a)));
  a = waterTurn(a) * 0.2;
  d = min(d, length(0.5 - fract(a)));
  d = clamp(d * 1.72, 0.0, 1.0);
  float d2 = d * d;
  return d2 * d2 * d2 * 1.6;
}

float waterNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i).x, waterHash(i + vec2(1.0, 0.0)).x, f.x),
    mix(waterHash(i + vec2(0.0, 1.0)).x, waterHash(i + vec2(1.0, 1.0)).x, f.x), f.y);
}

// The current at p, 0 on a slick to 1 on a riffle. Its lanes are counted across the river between the two
// banks, so they bend with them, and are pushed aside by the sandbar.
float waterFlow(vec2 p, vec2 shore, float isle) {
  float lane = (p.y - 0.5 * (shore.x + shore.y)) * 15.0 / max(shore.y - shore.x, 1.0);
  if (uWaterIsle.z > 0.0) lane -= 2.2 * clamp((p.y - uWaterIsle.y) / uWaterIsle.w, -1.0, 1.0) * exp(-0.45 * isle);
  float x = p.x - uWaterTime * ${num(FLOW_SPEED)};
  float bend = 0.5 * sin(x * 0.23 + lane * 0.4);
  float n = 0.6 * waterNoise(vec2(x * 0.13, (lane + bend) * 0.95))
          + 0.4 * waterNoise(vec2(x * 0.3 - uWaterTime * 0.1, (lane + bend) * 2.3 + 17.0));
  return smoothstep(0.28, 0.72, n);
}

// The foam at p: edge is how far the nearest wall is, isle how far the sandbar. The line breathes in and out
// and breaks up along its length.
float waterFoam(vec2 p, float edge, float isle) {
  float t = uWaterTime;
  float s = p.x + p.y;
  float swash = sin(s * 0.9 - t * 0.8) + 0.6 * sin(s * 2.3 + t * 1.1);
  float broken = 0.62 + 0.38 * sin(p.x * 3.7 - p.y * 2.9 + 1.4 * sin(s * 1.3 + t * 0.5));
  float w = ${num(FOAM_W)} * (1.0 + 0.45 * swash);
  float line = 1.0 - smoothstep(w, w + 0.12, min(edge, isle * 0.7));
  float ph = fract(t * 0.11 + 0.06 * sin(s * 0.7));
  float roll = 1.0 - smoothstep(0.05, 0.17, abs(isle - ${num(ISLE_ROLL)} * (1.0 - ph)));
  return max(line * (0.55 + 0.45 * broken), roll * broken * smoothstep(0.0, 0.35, ph) * (1.0 - smoothstep(0.8, 1.0, ph)));
}

// What an opaque surface with this albedo and world normal looks like under the scene's lights —
// the same sum Lambert makes, less the shadow, which a reflection can live without.
vec3 waterLit(vec3 albedo, vec3 nW) {
  vec3 nV = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
  vec3 irr = ambientLightColor;
  #if NUM_HEMI_LIGHTS > 0
    irr += getHemisphereLightIrradiance(hemisphereLights[0], nV);
  #endif
  #if NUM_DIR_LIGHTS > 0
    irr += directionalLights[0].color * saturate(dot(nV, directionalLights[0].direction));
  #endif
  return albedo * irr * RECIPROCAL_PI;
}

// The top of a bridge deck at z: the arch profile, sin squared across the kerb lines.
float waterDeck(float z, float rise) {
  float u = clamp((z - uWaterBanks.x) / (uWaterBanks.y - uWaterBanks.x), 0.0, 1.0);
  float s = sin(PI * u);
  return rise * s * s;
}

// Follow the mirrored ray r from p to the first thing it meets. Under this camera r always heads
// toward -x and -z and climbs, so the far wall is the backstop and a bridge can only be met on its
// +x face or its underside.
vec3 waterReflect(vec3 p, vec3 r) {
  float best = waterFarBank(p, r);
  // Past the mouth the far wall's plane is open sea, so the ray carries on to the sky — and a
  // point out in the basin past that plane (best < 0) never meets it at all.
  // Out in front of the south shore the channel, its far wall and its bridges are all behind the
  // whole city, so the sea there mirrors the sky. Without this the bridges' decks, whose profile
  // reads 0 off the end of their span, came out as dark bands across the open water.
  if (p.z > uWaterShore) return uWaterSky;
  float wallHere = best > 0.0 ? waterWallAt(p.x + r.x * best) : 0.0;
  if (wallHere <= 0.0) best = 1e6;
  // Without the harbor's walls the sea mirrored nothing but sky, a flat sheet beside a river full
  // of reflections. Each lit the way it faces: the back wall is side-on to the sun.
  int face = waterBasinHit(p, r, best);
  if (face > 0) wallHere = 1.0;
  float y = p.y + r.y * best;
  // The tide mark, on the same curve the walls bake into their vertices (grimeAt, city/grime.js).
  float grimeT = 1.0 - clamp((y - ${num(WATER_Y)}) / ${num(GRIME_RISE)}, 0.0, 1.0);
  float grimeW = ${num(GRIME_DEPTH)} * grimeT * grimeT;
  vec3 wall = face == 0 ? waterLit(mix(uWaterWall, uWaterGrime, grimeW), vec3(0.0, 0.0, 1.0))
    : waterLit(mix(uWaterQuay, uWaterGrime, grimeW), face == 1 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0));
  // The wall's top edge, softened over a few hundredths so a facet tipping across it fades rather
  // than flips a whole triangle from concrete to sky.
  #ifdef WATER_SMOOTH
    // Wider: on a continuous surface the wall's top edge traces the wave field's height contours,
    // and a hard edge drew them as closed rings — marbling rather than water.
    vec3 col = mix(wall, uWaterSky, smoothstep(${num(KERB_H - EDGE_SOFT)}, ${num(KERB_H + EDGE_SOFT)}, y));
  #else
    vec3 col = mix(wall, uWaterSky, smoothstep(${num(KERB_H - 0.06)}, ${num(KERB_H + 0.06)}, y));
  #endif
  float up = y - ${num(KERB_H)};
  #ifdef WATER_SMOOTH
    // Edges a pixel wide rather than a step: a smooth normal sweeps these lines continuously, and a
    // hard step would put back the shimmer the facets were taken out for.
    float aa = max(fwidth(up), 1e-4);
    float rail = 1.0 - smoothstep(${num(RAIL_W)} - aa, ${num(RAIL_W)} + aa, abs(up - ${num(RAIL_H - RAIL_W / 2)}))
               + 1.0 - smoothstep(${num(RAIL_W * 0.7)} - aa, ${num(RAIL_W * 0.7)} + aa, abs(up - ${num(RAIL_H * 0.5)}));
  #else
    float rail = step(abs(up - ${num(RAIL_H - RAIL_W / 2)}), ${num(RAIL_W)})
               + step(abs(up - ${num(RAIL_H * 0.5)}), ${num(RAIL_W * 0.7)});
  #endif
  // The railing runs along the channel only; the quays are open.
  col = mix(col, wall, face == 0 ? 0.6 * clamp(rail, 0.0, 1.0) : 0.0);
  col = mix(uWaterSky, col, wallHere);
  for (int k = 0; k < 3; k++) {
    vec4 b = uWaterBridges[k];
    if (b.w <= 0.0) continue;
    float sIn = max(0.0, (p.x - b.y) / -r.x);
    float sOut = min((p.x - b.x) / -r.x, best);
    if (sOut <= sIn) continue;
    float yIn = p.y + r.y * sIn;
    float top = waterDeck(p.z + r.z * sIn, b.z);
    vec3 hit;
    bool met = false;
    if (yIn >= top - ${num(DECK_THICK)} && yIn <= top + ${num(KERB_H)}) {
      hit = waterLit(uWaterTrim, vec3(1.0, 0.0, 0.0));
      met = true;
    } else if (yIn < top - ${num(DECK_THICK)}) {
      float yOut = p.y + r.y * sOut;
      if (yOut >= waterDeck(p.z + r.z * sOut, b.z) - ${num(DECK_THICK)}) {
        hit = waterLit(uWaterSoffit, vec3(0.0, -1.0, 0.0));
        met = true;
      }
    }
    if (met) {
      col = mix(col, hit, b.w);
      best = sIn;
    }
  }
  return col;
}

// Lambert, plus a glint and a tally of the direct light for the caustics. The light loop is the
// only place a shadowed light colour exists, so both have to be collected here.
void RE_Direct_Water(const in IncidentLight directLight, const in vec3 geometryPosition,
    const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal,
    const in LambertMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir,
    geometryClearcoatNormal, material, reflectedLight);
  vec3 h = normalize(directLight.direction + geometryViewDir);
  waterSpec += directLight.color * pow(saturate(dot(geometryNormal, h)), ${num(SHINE)});
  vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  waterSun += directLight.color * saturate(dot(upV, directLight.direction));
}
#undef RE_Direct
#define RE_Direct RE_Direct_Water
`;

// How much river there is here: 1 down the channel, 0 once the shoal has reached the ground.
// Cubed so the whole effect has gone well before the shoal's colour has finished turning into
// the asphalt the mouth skirt lies over: linear, a half-shoaled stretch under the ring bridge
// came out teal against the skirt's grey.
const riverWet = () => /* glsl */ `
  float waterWet = clamp(vWaterWorld.y / ${num(WATER_Y)}, 0.0, 1.0);
  waterWet *= waterWet * waterWet;
`;

const normalPatch = (wet) => /* glsl */ `
  ${wet}
  #ifdef WATER_SMOOTH
    waterN = waterSmooth(vWaterWorld.xz, ${num(SMOOTH_AMP)} * waterWet);
  #else
    waterN = waterFacet(vWaterWorld.xz, ${num(WAVE_AMP)} * waterWet);
  #endif
  normal = normalize((viewMatrix * vec4(waterN, 0.0)).xyz);
`;

const compose = () => /* glsl */ `
  {
    // Toward the camera, in world space: the third row of the view rotation.
    vec3 V = normalize(vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z));

    // Down through the surface to the bed or the far wall's submerged face.
    vec3 rd = refract(-V, waterN, 0.7518797);
    vec2 shore = waterShore(vWaterWorld.x);
    // Round the bend, the two banks as far off this point as they really are, square to each.
    if (waterBends(vWaterWorld.x)) shore = vWaterWorld.z + vec2(-1.0, 1.0) * waterBendGaps(vWaterWorld.xz);
    float isleOut = waterIsleDist(vWaterWorld.xz);
    float shoal = smoothstep(0.0, ${num(ISLE_SHELF)}, isleOut);
    #ifdef WATER_SMOOTH
      float edge = waterEdgeDist(vWaterWorld.xz);
      float shelf = smoothstep(${num(BED_LEDGE)}, ${num(BED_LEDGE + BED_SLOPE)}, edge);
      float depth = mix(${num(BED_EDGE)}, ${num(BED_MID)}, shelf);
    #else
      float depth = ${num(BED_DEPTH)};
    #endif
    // The channel's bed falls away to the sea's over the last stretch before the mouth, and the
    // lip runs only where there is a wall to make one.
    float seaward = uWaterSea.y > 0.0
      ? smoothstep(uWaterSea.x - ${num(SEA_RUN_IN)}, uWaterSea.x, vWaterWorld.x) : 0.0;
    // The sea along the south shore is the sea all the way west of the mouth, not a channel margin:
    // read as one, its bed came up to the channel's shallow edge and showed through olive.
    seaward = max(seaward, step(uWaterShore, vWaterWorld.z));
    depth = mix(depth, ${num(SEA_BED)}, seaward) * waterWet * mix(0.05, 1.0, shoal);
    float deep = clamp(depth / ${num(BED_MID)}, 0.0, 1.0);
    float sBed = depth / max(-rd.y, 1e-3);
    float sWall = rd.z < 0.0 && vWaterWorld.z > shore.x && vWaterWorld.z < uWaterShore
      ? waterFarBank(vWaterWorld, rd) : 1e6;
    if (waterWallAt(vWaterWorld.x + rd.x * sWall) < 0.5) sWall = 1e6;
    // The harbor's walls carry on under the surface the same way.
    int sunk = waterBasinHit(vWaterWorld, rd, sWall);
    float s = min(sBed, sWall);
    vec3 seen = vWaterWorld + rd * s;
    vec3 under;
    if (sWall < sBed) {
      // Pour lines on the wall, so it reads as carrying on rather than as a tint.
      // Under the surface it is all below the tide line, so it wears the grime at full depth.
      under = mix(sunk == 0 ? uWaterWall : uWaterQuay, uWaterGrime, ${num(GRIME_DEPTH)}) * (0.82 + 0.18 * step(0.5, fract(seen.y * 1.6)));
    } else {
      vec2 cell = floor(seen.xz * 1.3);
      #ifdef WATER_SMOOTH
        under = mix(uWaterShelf, uWaterBed, smoothstep(0.0, 0.6, deep));
        under = mix(uWaterSand, under * (0.86 + 0.28 * waterHash(cell).x), shoal);
      #else
        under = mix(uWaterSand, uWaterBed * (0.75 + 0.5 * waterHash(cell).x), shoal);
      #endif
    }
    // The light reaching down there: what the surface itself received, less its own colour, plus
    // the caustic web on whatever is in direct sun.
    vec3 irr = outgoingLight / max(diffuseColor.rgb, vec3(0.02));
    under *= irr + waterSun * RECIPROCAL_PI * mix(${num(CAUSTIC)}, ${num(CAUSTIC_DEEP)}, smoothstep(0.0, ${num(CAUSTIC_REACH)}, deep))
      * waterCaustic(seen.xz * vec2(${num(CAUSTIC_STRETCH)}, 1.0));
    vec3 T = exp(-vec3(${ABSORB.map(num).join(', ')}) * s);
    vec3 body = mix(outgoingLight * mix(vec3(${TINT_SHALLOW.map(num).join(', ')}), vec3(${TINT_DEEP.map(num).join(', ')}), deep), under, T);
    #ifdef WATER_SMOOTH
      float flow = (waterFlow(vWaterWorld.xz, shore, isleOut) - 0.5) * smoothstep(0.05, 0.4, deep);
      body *= 1.0 + ${num(FLOW_SHADE)} * flow;
    #endif

    // And up, off the facet, to the far wall, a bridge or the sky.
    vec3 refl = waterReflect(vWaterWorld, reflect(-V, waterN));
    float cosT = saturate(dot(waterN, V));
    float fres = ${num(F0)} + ${num(1 - F0)} * pow(1.0 - cosT, 5.0);
    fres = ${num(REFLECT_FLOOR)} + ${num(1 - REFLECT_FLOOR)} * fres;

    #ifdef WATER_SMOOTH
      fres *= 1.0 + ${num(FLOW_SHEEN)} * flow;
      refl *= mix(vec3(1.0), vec3(${REFLECT_TINT.map(num).join(', ')}), smoothstep(0.1, 0.6, deep));
      // The lip at each wall, in world units from the nearer one.
      fres = max(fres, ${num(RIM_REFLECT)} * (1.0 - smoothstep(0.0, ${num(RIM_W)}, edge)));
      vec3 water = mix(body, refl, fres) + waterSpec * ${num(GLINT)};
      water += uWaterSky * ${num(RIM_GLOW)} * (1.0 - smoothstep(0.0, ${num(RIM_GLOW_W)}, edge));
      water = mix(water, uWaterFoam * irr, ${num(FOAM)} * waterFoam(vWaterWorld.xz, edge, isleOut));
    #else
      vec3 water = mix(body, refl, fres) + waterSpec * ${num(GLINT)};
    #endif
    outgoingLight = mix(outgoingLight, water, waterWet);
  }
`;

/**
 * Layer the river's surface onto a material `propMaterial` has already patched.
 *
 * @param material  the water's material — its existing `onBeforeCompile` runs first.
 * @param edges     `waterEdges()`: z of the water's two edges.
 * @param banks     `riverBanks()`: the abutment lines the bridges span.
 * @param bridges   one `{ x0, x1, rise, draw }` per crossing that carries a deck.
 * @param wall      the channel wall's colour as built, so the mirror image matches the wall.
 * @param shore     `planShore()`: the river's swells and the sandbar, or null for a straight channel.
 * @param sea       with a harbor, `{ x0, z0, z1, xEnd, shore }`: the mouth, the basin's quay lines,
 *                  where its piers end (see "One surface" under The sea), and the z past which the
 *                  south shore's sea lies, if there is one.
 */
export function patchRiverWater(material, { edges, banks, bridges, wall, sea = null, shore = null }) {
  // Water takes no snow (`SNOW_UNIFORMS` in util/geo.js): a white river reads as a road.
  material.userData.snow = false;
  UNIFORMS.uWaterEdges.value.set(edges.z0, edges.z1);
  UNIFORMS.uWaterReach.value.forEach((v, k) => {
    const r = shore?.reaches[k];
    if (r) v.set(r.x0, r.x1, r.north, r.south); else v.set(-1e5, 1 - 1e5, 0, 0);
  });
  const bend = shore?.bend;
  if (bend) {
    UNIFORMS.uWaterBend.value.set(bend.x, bend.inner, bend.outer, bend.run);
    UNIFORMS.uWaterTurn.value.set(bend.sin, bend.cos, bend.rad, bend.len);
    UNIFORMS.uWaterWide.value.set(...bend.wide, bend.lead);
    const { ease } = bend;
    UNIFORMS.uWaterEase.value.set(ease?.from ?? 0, ease?.over ?? 0, ease?.A ?? 0, ease?.B ?? 0);
  } else UNIFORMS.uWaterBend.value.set(-1e5, 0, 0, 0);
  const isle = shore?.isle;
  UNIFORMS.uWaterIsle.value.set(isle?.x ?? 0, isle?.z ?? 0, isle?.rx ?? 0, isle?.rz ?? 0);
  UNIFORMS.uWaterIsleLobes.value.set(isle?.l2 ?? 0, isle?.p2 ?? 0, isle?.l3 ?? 0, isle?.p3 ?? 0);
  UNIFORMS.uWaterSea.value.set(sea?.x0 ?? 0, sea ? 1 : 0);
  if (sea) UNIFORMS.uWaterBasin.value.set(sea.z0, sea.z1, sea.xEnd);
  UNIFORMS.uWaterShore.value = sea?.shore ?? 1e6;
  UNIFORMS.uWaterBanks.value.set(banks.z0, banks.z1);
  if (wall) UNIFORMS.uWaterWall.value.set(wall);
  drawSlot = -1;
  UNIFORMS.uWaterBridges.value.forEach((v, k) => {
    const b = bridges[k];
    if (!b) { v.set(0, 0, 0, 0); return; }
    v.set(b.x0, b.x1, b.rise, 1);
    if (b.draw) drawSlot = k;
  });
  return patchWater(material);
}

/** The river's program, onto a material `propMaterial` has already patched. */
// The WebGPU twin (city/gpuwater.js): the same uniforms, built into nodes once, on first use.
// Built on first use, not at import: river.js and this file import each other, and `WATER_Y` is
// still in its dead zone while this module's top level runs.
let tsl = null;
const tslConstants = () => (tsl ??= {
  KERB_H, WATER_Y, GRIME_RISE, GRIME_DEPTH, RAIL_H, RAIL_W, DECK_THICK, BED_EDGE, BED_MID, RIM_W, RIM_REFLECT, RIM_GLOW, RIM_GLOW_W,
  SMOOTH_AMP, SMOOTH_DETAIL, EDGE_SOFT, SEA_BED, SEA_RUN_IN, F0, REFLECT_FLOOR, ABSORB, SHINE, GLINT, CAUSTIC,
  REACH_SHOULDER, BEND_LOOK, ISLE_SHELF, BED_LEDGE, BED_SLOPE, TINT_SHALLOW, TINT_DEEP, CAUSTIC_DEEP, CAUSTIC_SCALE, CAUSTIC_REACH, CAUSTIC_STRETCH, FLOW_SPEED, FLOW_SHADE, FLOW_SHEEN, REFLECT_TINT, FOAM, FOAM_W, ISLE_ROLL,
});
let waterNodes = null;

/**
 * The river's uniforms and constants as plain numbers, for a reader outside the shader
 * (tools/rrsc.mjs, which hands them to the native port). Colours are linear.
 */
export function waterState() {
  const plain = (v) => (typeof v === 'number' ? v : v.toArray ? v.toArray() : v.map(plain));
  const u = {};
  for (const [k, { value }] of Object.entries(UNIFORMS)) u[k] = plain(value);
  return { uniforms: u, constants: { ...tslConstants() }, style };
}
const nodes = () => (waterNodes ??= createWaterNodes(UNIFORMS, tslConstants()));

function patchWater(material) {
  // `state` is the function, not a copy: the uniforms move every frame (tools/rrsc.mjs calls it).
  material.userData.water = { kind: 'river', state: waterState };
  if (material.isNodeMaterial) {
    material.userData.sharedWater = 'river';
    return waterNodeMaterial(material, nodes(), tslConstants());
  }
  const inner = material.onBeforeCompile;
  const innerKey = material.customProgramCacheKey();
  const styleKey = style;
  material.customProgramCacheKey = () => `${innerKey}-river-${styleKey}`;
  material.userData.sharedWater = 'river';
  material.onBeforeCompile = (shader, renderer) => {
    inner(shader, renderer);
    Object.assign(shader.uniforms, UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWaterWorld;')
      .replace('#include <project_vertex>',
        '#include <project_vertex>\nvWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_lambert_pars_fragment>',
        `#include <lights_lambert_pars_fragment>\n${header()}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${normalPatch(riverWet())}`)
      .replace('#include <opaque_fragment>', `${compose()}\n#include <opaque_fragment>`);
  };
  return material;
}

// --- The duck pond ----------------------------------------------------------
//
// The same water, in a park (city/pond.js). One surface in this game gets to say what water looks
// like, and the pond's flat fan sat next to the river as a painted disc next to a moving one. So it
// takes the river's own normal, glint, caustics, absorption and Fresnel, and changes only what the
// river's version knows about its *channel*:
//
// - **The bed shelves radially**, from POND_BED_EDGE at the shore to POND_BED_MID in the middle,
//   measured from the actual lobed outline (`pondRadiusAt`, evaluated here from the same lobes) so
//   the shallow ring follows the kidney shape rather than a circle drawn inside it. Shallower than
//   the river's: the pond's whole waterline is ~2.5 units across, and at the river's 3.4 the bed
//   would never be seen at all.
// - **Nothing stands over it to mirror.** The shore is a flat ring at lawn height and the trees are
//   held a crown's reach back (`clearOfPond`, city/props.js), so the reflected ray only ever finds
//   the sky. The river's wall band and bridge decks have no counterpart, which is why the pond
//   compiles a compose of its own rather than the river's with its planes zeroed.
// - **The lip runs all the way round**, off the same edge distance as the shelf, narrower
//   than the river's (POND_RIM_W) and a third of its strength (POND_RIM_REFLECT).
//
// The colour it is laid over is still the fan's `pondWater`/`pondShallow`: the value rule in
// palette.js (a hole in the lawn, well under the grass) is what the absorption mixes toward, so the
// pond keeps reading as water from across the map.
//
// `?water=classic` leaves the pond as it was too: city/props.js keeps the old fan in the merged
// props mesh and never calls this.

const POND_BED_EDGE = 0.25;
const POND_BED_MID = 2.6;
// The lip, narrower than the river's: the river's 0.55 and 1.6 are a line and a sheen against a
// 9-unit channel, and against a 2.5-unit pond they were a third of its radius — the whole pond
// came out pale, luma 105 against the 85 of the lawn round it, and stopped reading as a hole in
// the green (the value rule in palette.js).
const POND_RIM_W = 0.3;
// And dimmer than the river's. At the river's 0.55 the lip mixed more than half of a pale sky into
// a 0.3-unit band, so the pond wore a light-blue outline brighter than the lawn and the shore round
// it — Tyler, 2026-11-29: "the rim on the duck pond is too bright / light". At 0.18 the edge still
// catches a little sky, so the waterline reads, but it sits under the bank instead of glowing.
const POND_RIM_REFLECT = 0.18;
// How much of the river's open-water Fresnel the pond keeps. The sky term alone lifted the middle
// of the pond by ~18 luma (80 to 98, measured on `?shot=30`) — over the lawn round it — because
// the river is tuned to sit *lighter* than the asphalt it runs through and the pond has to sit
// darker than grass (palette.js). A pond ringed by trees also mirrors far less open sky than a
// river does. The lip at the shore has its own, lower strength: POND_RIM_REFLECT.
const POND_REFLECT = 0.45;
const POND_RIM_GLOW = 0.02;
const POND_RIM_GLOW_W = 0.8;
// How far in from the waterline the shelf takes to reach full depth. Most of the pond's radius:
// a municipal pond is a bowl, not a ledge.
const POND_SHELF_W = 1.6;

// Distance in from the waterline, off the same outline pond.js draws the shore with.
const pondEdge = () => /* glsl */ `
    vec2 off = vWaterWorld.xz - uPond.xy;
    float ang = atan(off.y, off.x);
    float f = 1.0 - uPondLobes.x * (1.0 + sin(2.0 * ang + uPondLobes.y)) * 0.5
                  - uPondLobes.z * (1.0 + sin(3.0 * ang + uPondLobes.w)) * 0.5;
    float edge = max(uPond.z * f - uPond.w - length(off), 0.0);
`;

const rinkEdge = () => /* glsl */ `
    vec2 off = vWaterWorld.xz - uPond.xy;
    vec2 q = abs(off) - uPond.zw + uPondLobes.x;
    float edge = max(-(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uPondLobes.x), 0.0);
`;

const POND_TUNE = {
  bedEdge: POND_BED_EDGE, bedMid: POND_BED_MID, shelf: POND_SHELF_W,
  reflect: POND_REFLECT, rim: POND_RIM_W, rimReflect: POND_RIM_REFLECT, glow: POND_RIM_GLOW, glowW: POND_RIM_GLOW_W,
};

const stillCompose = (edgeGlsl, t) => /* glsl */ `
  {
    vec3 V = normalize(vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z));
${edgeGlsl}
    float shelf = smoothstep(0.0, ${num(t.shelf)}, edge);
    float depth = mix(${num(t.bedEdge)}, ${num(t.bedMid)}, shelf);

    vec3 rd = refract(-V, waterN, 0.7518797);
    float s = depth / max(-rd.y, 1e-3);
    vec3 seen = vWaterWorld + rd * s;
    vec2 cell = floor(seen.xz * 1.3);
    vec3 under = uWaterBed * (0.75 + 0.5 * waterHash(cell).x);
    vec3 irr = outgoingLight / max(diffuseColor.rgb, vec3(0.02));
    under *= irr + waterSun * RECIPROCAL_PI * mix(${num(CAUSTIC)}, ${num(CAUSTIC_DEEP)}, shelf) * waterCaustic(seen.xz);
    vec3 T = exp(-vec3(${ABSORB.map(num).join(', ')}) * s);
    vec3 body = mix(outgoingLight, under, T);

    float cosT = saturate(dot(waterN, V));
    float fres = ${num(F0)} + ${num(1 - F0)} * pow(1.0 - cosT, 5.0);
    fres = ${num(t.reflect)} * (${num(REFLECT_FLOOR)} + ${num(1 - REFLECT_FLOOR)} * fres);
    fres = max(fres, ${num(t.rimReflect)} * (1.0 - smoothstep(0.0, ${num(t.rim)}, edge)));
    vec3 water = mix(body, uWaterSky, fres) + waterSpec * ${num(GLINT)};
    water += uWaterSky * ${num(t.glow)} * (1.0 - smoothstep(0.0, ${num(t.glowW)}, edge));
    outgoingLight = water;
  }
`;

/**
 * Layer the river's surface onto the duck pond's water — see the note above.
 *
 * @param material  the water's `propMaterial` — its existing `onBeforeCompile` runs first.
 * @param pond      the pond as `planPond` returns it.
 */
export function patchPondWater(material, pond) {
  if (pond.shape === 'rink') {
    // The rink-shaped pond (city/pond.js): the same compose, its shelf measured off a rounded
    // rectangle — the waterline's half-extents and corner — rather than off the lobed circle.
    const b = pond.bank;
    return patchStillWater(material, 'rinkpond', {
      uPond: { value: new THREE.Vector4(pond.x, pond.z, pond.hx - b, pond.hz - b) },
      uPondLobes: { value: new THREE.Vector4(Math.max(pond.rc - b, 0.1), 0, 0, 0) },
    }, rinkEdge(), POND_TUNE, rinkEdgeNode(pond));
  }
  const [l2, l3] = pond.lobes;
  return patchStillWater(material, 'pond', {
    // x, z, nominal radius, shore width — `pond` as planned.
    uPond: { value: new THREE.Vector4(pond.x, pond.z, pond.r, pond.bank) },
    // amp, phase for the 2- and 3-cycle lobes, in that order.
    uPondLobes: { value: new THREE.Vector4(l2.amp, l2.phase, l3.amp, l3.phase) },
  }, pondEdge(), POND_TUNE, pondEdgeNode(pond));
}

// --- The north park's lake -----------------------------------------------------
//
// The reservoir in the park along the city's north edge (city/northpark.js), on the duck pond's
// compose. Tyler, 2026-10-14: "Pond needs our water shader. All new water features should use it."
// It had shipped as a flat `propMaterial` disc, which beside the river read as a painted hole in
// the lawn. Only the outline differs from the duck pond's: an ellipse whose two radii are both
// scaled by the lobes (`lakeR` in northpark.js) rather than a circle less a sum of them, and no
// shore band to take off — the bank ring there starts *at* the waterline.
//
// The rest is the **river's** tuning, not the pond's. The pond cut its sky reflection to 45% and its
// lip to a third of the river's to stay a dark hole in a small lawn; on a lake 30 units across that
// left a flat sheet with nothing on it to ripple — the river's waves read through what they
// reflect, and at 45% of a sky there is too little to bend. Only the shelf is the lake's own:
// LAKE_SHELF_W of light margin, the river's walk-to-channel gradient at reservoir scale.
const LAKE_SHELF_W = 4;
//
// The edge distance is measured along the ray from the lake's centre, which overstates it a little
// off the ends of the long axis. That only moves where the shelf and the lip fade, by a fraction of
// a unit on a lake 26 to 34 across; the exact distance to a lobed ellipse is a root-find per pixel.

const LAKE_TUNE = {
  bedEdge: BED_EDGE, bedMid: BED_MID, shelf: LAKE_SHELF_W,
  reflect: 1, rim: RIM_W, rimReflect: RIM_REFLECT, glow: RIM_GLOW, glowW: RIM_GLOW_W,
};

const lakeEdge = () => /* glsl */ `
    vec2 off = vWaterWorld.xz - uPond.xy;
    vec2 n = off / uPond.zw;
    float ang = atan(n.y, n.x);
    float k = 1.0 + uPondLobes.x * sin(2.0 * ang + uPondLobes.y)
                  + uPondLobes.z * sin(3.0 * ang + uPondLobes.w);
    float t = max(length(n), 1e-4);
    float edge = max(length(off) * (k / t - 1.0), 0.0);
`;

/**
 * Layer the river's surface onto the north park's lake — see the note above.
 *
 * @param material  the water's `propMaterial`.
 * @param lake      `{ x, z, rx, rz, l2, p2, l3, p3 }` as `createNorthPark` plans it.
 */
export function patchLakeWater(material, lake) {
  return patchStillWater(material, 'lake', {
    uPond: { value: new THREE.Vector4(lake.x, lake.z, lake.rx, lake.rz) },
    uPondLobes: { value: new THREE.Vector4(lake.l2, lake.p2, lake.l3, lake.p3) },
  }, lakeEdge(), LAKE_TUNE, lakeEdgeNode(lake));
}

/**
 * The still-water program both of the above compile: the river's normal, glint, caustics,
 * absorption and Fresnel, with a radial shelf off whatever outline `edgeGlsl` measures.
 *
 * The shape uniforms are **per material**. They were one module-level object while there was one
 * pond, and a second body of water on the same object would have drawn its shelf round the first
 * one's outline. The key is per *outline kind*, not per material (CLAUDE.md: a key is a promise
 * about source), so every lake shares one program.
 */
function patchStillWater(material, kind, shape, edgeGlsl, tune, edgeNode) {
  material.userData.snow = false;
  // What this body of water is, for a reader outside the shader (tools/rrsc.mjs, the native port).
  material.userData.water = {
    kind, pond: shape.uPond.value.toArray(), lobes: shape.uPondLobes.value.toArray(), tune: { ...tune },
  };
  if (material.isNodeMaterial) {
    material.userData.sharedWater = kind;
    return waterNodeMaterial(material, nodes(), tslConstants(), { edge: edgeNode, tune });
  }
  const inner = material.onBeforeCompile;
  const innerKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${innerKey}-${kind}`;
  material.userData.sharedWater = kind;
  material.onBeforeCompile = (shader, renderer) => {
    inner(shader, renderer);
    Object.assign(shader.uniforms, UNIFORMS, shape);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWaterWorld;')
      .replace('#include <project_vertex>',
        '#include <project_vertex>\nvWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_lambert_pars_fragment>',
        `#include <lights_lambert_pars_fragment>\n${header()}\nuniform vec4 uPond;\nuniform vec4 uPondLobes;`)
      .replace('#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\n${normalPatch('float waterWet = 1.0;')}`)
      .replace('#include <opaque_fragment>', `${stillCompose(edgeGlsl, tune)}\n#include <opaque_fragment>`);
  };
  return material;
}

// --- The sea ------------------------------------------------------------------
//
// The water the harbor stands in, east of the city (city/river.js `seaMesh`).
//
// **One surface.** The sea used to compile a compose of its own — the river's with the walls, the
// bridges and the shelf taken out — and the mouth drew a hard line where the two met: on the river
// side the far wall's reflection band and the shelving bed's light margins, on the sea side a flat
// sky-tinted sheet, and the two vertex colourings disagreeing on top. Tyler, 2026-10-13: "can we use
// the same water shader ... so we don't see this seam where the river and ocean meet". So the sea
// is now the river's own program (`compose`), and what differs is worked out from where the pixel
// is rather than from which mesh it belongs to:
//
// - **The walls stop at the mouth** (`waterWallAt`). A reflected or refracted ray that reaches the
//   far wall's plane past `uWaterSea.x` finds open water there and carries on to the sky — so the
//   wall's reflection ends where the wall does, on both sides of the join, instead of on the join.
// - **The bed falls away** from the channel's shelf to the sea's `SEA_BED` over the `SEA_RUN_IN`
//   before the mouth, so the river's light margins darken into the open water rather than stopping.
// - **The lip** runs along every wall the water meets, the quays included (`waterEdgeDist`), and
//   round the corner at each side of the mouth.
//
// The bridges stay in: water past the mouth looks back up the channel at the ring bridge, and a
// reflection that met the join and stopped would be the seam over again.

/** Layer the river's surface onto the sea round the harbor (after `patchRiverWater`). */
export function patchHarborWater(material) {
  material.userData.snow = false;
  return patchWater(material);
}

/** Where the drawbridge's leaf is, 0 down to 1 up — so its deck can leave the reflection. */
export function bindRiverDrawbridge(getLift) {
  drawLift = getLift;
}

/** Once a simulated frame: the ripples run on game time, so they stop with the pause. */
export function tickRiverWater(dt) {
  UNIFORMS.uWaterTime.value += dt;
}

/**
 * Before every render, including shot mode's, which never reaches the frame loop: the sky the water
 * mirrors is the haze colour (`daylight.js` keeps it at the air near the horizon), and the
 * drawbridge's deck leaves the reflection as soon as the leaf starts to move.
 */
export function syncRiverWater(sky) {
  if (sky) UNIFORMS.uWaterSky.value.copy(sky);
  if (drawSlot >= 0) {
    UNIFORMS.uWaterBridges.value[drawSlot].w = 1 - Math.min(1, drawLift() / 0.08);
  }
}
