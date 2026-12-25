import * as THREE from 'three';
import { propMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import {
  GRID_I, GRID_J, lineX, lineZ, halfRoadX, halfRoadZ, isSegmentClosed, isArterialX, isArterialZ, nodeX, nodeZ,
} from './grid.js';
import { coverNodes } from './gpumanholes.js';
import { MARK_Y } from './ground.js';

// Manhole covers: a handful of cast-iron lids set into the streets, flat, with no say in anything
// the traffic or the taxi does. Purely set dressing — but the city's road surface is otherwise one
// grey from kerb to kerb, and a few dark discs with a bright ring are what tells the eye it is
// looking at a *street* and not a painted slab.
//
// **Where.** In a junction (Tyler, on the first cut's mid-block covers: "Maybe put them in
// intersections?"), set off the box's centre by a random amount on each axis. The box is the one
// piece of road with no paint in it at all — crosswalks start 0.15 past its edge and the stop line
// further back — and the off-centre spot is where a real one sits, out of the middle where every
// turning arc crosses. `BOX_CLEAR` keeps the disc that far inside the box on both axes, so it never
// reaches the crosswalk or the kerb corners. Inner junctions only: the ring road's are half under
// the edge fog. And only a junction with at least three open arms, which rules out one swallowed
// by a park (the big map's central park) while keeping the riverside T-junctions.
//
// **How many.** Seven or eight (Tyler, 2026-10-24: "add a few more manhole covers to the city"),
// spread so no two land within `MIN_SEP_PITCHES` blocks of each other. It was four or five at 1.6
// pitches (Tyler, on the first cut: "4-5 max"), and 1.6 rules out diagonal neighbours as well as
// side-by-side ones — which on the island's 4 × 5 grid of inner junctions packs six at the very
// most, so eight needed the spacing let down to 1.1: no two in neighbouring junctions, diagonals
// allowed. The island has 19 or 20 inner junctions that qualify; one shuffle's greedy pass can
// still paint itself into a corner short of eight, so it reshuffles (`TRIES`) and keeps the best.
//
// **Steam.** Three of them vent (game/manholesteam.js), and those three are picked *first*, from
// the junctions of two side streets only: the L train's deck runs down the arterials' medians at
// 6.4 units, and a plume is taller than that. Picking them first rather than out of whatever the
// greedy pass left is what makes it three every time — 11 or 12 junctions qualify, and an
// unconstrained draw of eight landed on as few as one of them.
//
// `?manholes=classic` is the city before this: four or five, 1.6 apart, none venting. The plan is
// the same function on the old numbers, so a classic city's covers sit exactly where they did.

export const COVER_R = 0.72;        // world units: a lane is 2.25 wide, a car 3.4 long
// Half a step over the paint, so it draws over any line it lands on, and half a step under the route
// band (ROUTE_Y, 0.03), so the band draws over it. It sat on MARK_Y itself because nothing else was painted in a junction box, which stopped being true when the bank
// roads' bike lane started running on through the riverside T-junctions (#802): a cover there lay
// on the same plane as the lane's edge line and shimmered on a phone. 4 cities in 100 put one there.
// `polygonOffset` broke that tie for a while, and its slope factor lifted the iron by a whole pixel's
// worth of depth, several times the 0.01 up to the band: every cover showed through the taxi's path
// (Tyler, 2026-12-24).
export const COVER_Y = MARK_Y + 0.005;
export const COVER_COUNT = [7, 8];
export const STEAM_COUNT = 3;
export const BOX_CLEAR = 0.5;       // disc edge to box edge, at the least
const OFF_MIN = 0.8;                // off the box centre on each axis, at the least
export const MIN_SEP_PITCHES = 1.1;
const TRIES = 8;
// `?manholes=classic`.
export const CLASSIC = { count: [4, 5], steam: 0, sep: 1.6 };
const SEGMENTS = 24;

/**
 * Pick the covers' spots. Pure apart from reading the grid, so the probe can sweep seeds with it.
 * Returns `[{ x, z, i, j, steam }]`: the cover's centre, the junction it sits in, and whether it vents.
 */
export function planManholes(rng, { classic = false } = {}) {
  const count = classic ? CLASSIC.count : COVER_COUNT;
  const steamCount = classic ? CLASSIC.steam : STEAM_COUNT;
  const sep = classic ? CLASSIC.sep : MIN_SEP_PITCHES;
  const candidates = [];
  for (let i = 1; i < GRID_I; i++) {
    for (let j = 1; j < GRID_J; j++) {
      let open = 0;
      for (let d = 0; d < 4; d++) if (!isSegmentClosed(i, j, d)) open += 1;
      if (open < 3) continue;
      // The box is the crossing roads' widths: x is bounded by the road along Z (line i), z by
      // the road along X (line j).
      const reachX = halfRoadZ(i) - COVER_R - BOX_CLEAR;
      const reachZ = halfRoadX(j) - COVER_R - BOX_CLEAR;
      const sx = rng.chance(0.5) ? 1 : -1;
      const sz = rng.chance(0.5) ? 1 : -1;
      candidates.push({
        x: nodeX(i, j) + sx * (OFF_MIN + rng.next() * (reachX - OFF_MIN)),
        z: nodeZ(i, j) + sz * (OFF_MIN + rng.next() * (reachZ - OFF_MIN)),
        i, j, steam: false,
        canSteam: !isArterialX(j) && !isArterialZ(i),
      });
    }
  }

  // Shuffle, then take greedily whatever keeps its distance: the vents first, out of the junctions
  // that can have one, then the rest out of all of them. The classic numbers make exactly the old
  // draws — one shuffle, no vents, the same greedy pass — so the old covers land where they did.
  const shuffle = () => {
    for (let n = candidates.length - 1; n > 0; n--) {
      const m = Math.floor(rng.next() * (n + 1));
      [candidates[n], candidates[m]] = [candidates[m], candidates[n]];
    }
  };
  shuffle();
  const want = rng.int(count[0], count[1]);
  const minSep = sep * (lineX(1) - lineX(0));
  const pass = () => {
    const chosen = [];
    const clear = (c) => chosen.every((o) => Math.hypot(o.x - c.x, o.z - c.z) >= minSep);
    for (const c of candidates) {
      if (chosen.length >= steamCount) break;
      if (c.canSteam && clear(c)) chosen.push({ ...c, steam: true });
    }
    for (const c of candidates) {
      if (chosen.length >= want) break;
      if (!chosen.some((o) => o.i === c.i && o.j === c.j) && clear(c)) chosen.push({ ...c });
    }
    return chosen.map(({ canSteam, ...spot }) => spot);
  };
  let best = pass();
  for (let t = 1; t < TRIES && !classic && best.length < want; t++) {
    shuffle();
    const next = pass();
    if (next.length > best.length) best = next;
  }
  return best;
}

/** One flat disc per cover, wound to face up, with its local coordinates in `aCover` (unit radius). */
export function manholeGeometry(spots) {
  const positions = [];
  const local = [];
  for (const { x, z } of spots) {
    for (let s = 0; s < SEGMENTS; s++) {
      const a0 = (s / SEGMENTS) * Math.PI * 2;
      const a1 = ((s + 1) / SEGMENTS) * Math.PI * 2;
      // Centre, then a1, then a0: counter-clockwise seen from above (+Y), so the face points up.
      const pts = [[0, 0], [Math.cos(a1), Math.sin(a1)], [Math.cos(a0), Math.sin(a0)]];
      for (const [u, v] of pts) {
        positions.push(x + u * COVER_R, COVER_Y, z + v * COVER_R);
        local.push(u, v);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aCover', new THREE.Float32BufferAttribute(local, 2));
  const lid = color('manholeLid');
  const colors = new Float32Array(positions.length);
  for (let n = 0; n < colors.length; n += 3) { colors[n] = lid.r; colors[n + 1] = lid.g; colors[n + 2] = lid.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

// --- The metal ----------------------------------------------------------------------------------
//
// Everything below the disc's outline is drawn in the fragment shader off `aCover`, because it is
// far too small for geometry to carry: at play zoom a cover is ~10 pixels across. What has to read
// there is a dark disc with a bright ring, and that is all albedo. What makes it *metal* close up
// is light: the lid's raised tread and the frame's bevel bend the normal, and a Blinn glint off the
// sun on top of the Lambert the rest of the city is lit with puts a highlight on every edge that
// faces it. The glint rides three's own direct-light loop (`RE_Direct` is swapped for a wrapper),
// so it is shadowed exactly like the diffuse — a cover in a building's shadow does not shine — and
// it dims with the sun at night, which is why the frame is lighter than the road in *albedo* too.
//
// The tread fades out by `fwidth`: diamonds 0.1 units across are under a pixel at play zoom and
// would crawl as the camera pans. Far away the lid is its mean shade; close up it is the pattern.
//
// No backticks in the shader literals — see CLAUDE.md.

const COVER_UNIFORMS = {
  uCoverFrame: { value: color('manholeFrame') },
  uCoverGlint: { value: 0.55 },     // strength of the sun's highlight
  uCoverShine: { value: 28 },       // Blinn exponent: broad enough to land on a flat lid at all
};

const COVER_COMMON = /* glsl */ `
varying vec2 vCover;
uniform vec3 uCoverFrame;
uniform float uCoverGlint;
uniform float uCoverShine;
float coverGloss;

// Height of the cast surface at p (unit radius), with the tread scaled by detail (0 far, 1 close).
float coverHeight(vec2 p, float detail) {
  float r = length(p);
  // Frame: a flat ring rolled off at its outer edge into the asphalt.
  float frame = smoothstep(0.80, 0.83, r) * (1.0 - smoothstep(0.93, 1.0, r));
  // The seam between frame and lid sits lowest.
  float seam = smoothstep(0.76, 0.79, r) * (1.0 - smoothstep(0.79, 0.82, r));
  // Lid: diamond tread inside a plain raised band.
  vec2 q = mat2(0.7071, 0.7071, -0.7071, 0.7071) * p / 0.13;
  vec2 f = abs(fract(q) - 0.5);
  float stud = 1.0 - smoothstep(0.22, 0.32, max(f.x, f.y));
  float band = smoothstep(0.42, 0.45, r) * (1.0 - smoothstep(0.52, 0.55, r));
  float lid = (1.0 - smoothstep(0.74, 0.77, r)) * max(band, stud * detail * (1.0 - band) * 0.6 + 0.2 * (1.0 - detail));
  return frame + lid - seam * 0.5;
}
`;

function patchCover(material) {
  if (material.isNodeMaterial) return coverNodes(material, { lid: color('manholeLid'), uniforms: COVER_UNIFORMS });
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${prevKey}-manhole`;
  material.onBeforeCompile = (shader, r) => {
    prevCompile.call(material, shader, r);
    Object.assign(shader.uniforms, COVER_UNIFORMS);
    const inject = (source, chunk, replacement) => {
      if (!source.includes(chunk)) throw new Error(`manholes: no ${chunk} in the shader`);
      return source.replace(chunk, replacement);
    };
    shader.vertexShader = inject(shader.vertexShader, '#include <common>', `#include <common>
attribute vec2 aCover;
varying vec2 vCover;`);
    shader.vertexShader = inject(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
vCover = aCover;`);

    shader.fragmentShader = inject(shader.fragmentShader, '#include <common>', `#include <common>
${COVER_COMMON}`);
    // The glint, inside three's light loop so the shadow map has already been applied to the light.
    shader.fragmentShader = inject(shader.fragmentShader, '#include <lights_lambert_pars_fragment>',
      `#include <lights_lambert_pars_fragment>
void RE_Direct_Cover(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  vec3 h = normalize(directLight.direction + geometryViewDir);
  float s = pow(saturate(dot(geometryNormal, h)), uCoverShine);
  reflectedLight.directSpecular += directLight.color * s * coverGloss;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Cover`);
    shader.fragmentShader = inject(shader.fragmentShader, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec2 p = vCover;
  float r = length(p);
  // How many cover-units a pixel spans: the tread is gone by the time a diamond is ~2 pixels.
  float px = fwidth(p.x) + fwidth(p.y);
  float detail = 1.0 - smoothstep(0.03, 0.09, px);
  float e = 0.012;
  float h0 = coverHeight(p, detail);
  float hx = coverHeight(p + vec2(e, 0.0), detail);
  float hz = coverHeight(p + vec2(0.0, e), detail);
  // Slope in cover units, softened as the tread fades so a far cover is not all bevel.
  float k = 0.05 * (0.4 + 0.6 * detail);
  vec3 nWorld = normalize(vec3(-(hx - h0) / e * k, 1.0, -(hz - h0) / e * k));
  normal = normalize((viewMatrix * vec4(nWorld, 0.0)).xyz);

  float frame = smoothstep(0.80, 0.83, r);
  float seam = smoothstep(0.76, 0.79, r) * (1.0 - smoothstep(0.79, 0.82, r));
  // Raised iron is worn brighter than the grooves between it.
  float worn = clamp(h0, 0.0, 1.0);
  vec3 lid = diffuseColor.rgb * mix(0.8, 1.25, worn);
  diffuseColor.rgb = mix(lid, uCoverFrame, frame);
  diffuseColor.rgb *= 1.0 - 0.6 * seam;
  coverGloss = uCoverGlint * mix(0.6 + 0.6 * worn, 1.0, frame) * (1.0 - seam);
}`);
    // Lambert never adds the specular it was handed; add it before anything downstream (the shadow
    // tint, the look modes, the wet road) reads the sum.
    shader.fragmentShader = inject(shader.fragmentShader,
      'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
      'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance + reflectedLight.directSpecular;');
  };
  material.needsUpdate = true;
  return material;
}

/**
 * The covers as one mesh, or null when `enabled` is false (nothing in the game passes that now).
 * Not merged into the ground: the ground
 * wears the painterly road strokes (`brush`), and iron under a brush stroke reads as asphalt.
 */
export function createManholes(rng, { enabled = true, classic = false } = {}) {
  if (!enabled) return null;
  const spots = planManholes(rng, { classic });
  if (spots.length === 0) return null;
  const material = patchCover(propMaterial());
  const mesh = new THREE.Mesh(manholeGeometry(spots), material);
  mesh.receiveShadow = true;
  mesh.name = 'manholes';
  mesh.userData.spots = spots;
  return mesh;
}
