import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01, propMaterial, stampEntry } from '../../util/geo.js';
import { makeRng } from '../../util/rng.js';
import { color, jitterColor } from '../../palette.js';
import { LOT_Y, box } from '../roadside.js';

// The metro's neighbourhood kits, and what places them (`?city=metro`, city/metro.js).
//
// city/layout.js hands each hood's blocks over as `block.type = 'hood'` with a `block.kit` saying
// what goes there; this builds them. A kit is a module in this folder exporting `HOOD` to the
// contract in README.md, and **plugging one in is one import and one entry in `KITS`** below.
// A hood with no kit yet gets `stubKit`: a plain block in the hood's colour, so the map can be
// read (and driven, and checked) before any kit lands.

// --- The kits. Add a line each: `import { HOOD as chinatown } from './chinatown.js';` ------------
import { HOOD as chinatown } from './chinatown.js';
import { HOOD as harbor } from './harbor.js';
import { HOOD as uptown } from './uptown.js';
import { HOOD as oldtown } from './oldtown.js';
import { HOOD as boardwalk } from './boardwalk.js';
import { HOOD as industrial } from './industrial.js';
import { HOOD as campus } from './campus.js';
import { HOOD as mission } from './mission.js';
import { VENUES } from './venues.js';
import { CIVIC } from './civic.js';

const KITS = [chinatown, harbor, uptown, oldtown, boardwalk, industrial, campus, mission];

const byId = new Map(KITS.map((hood) => [hood.id, hood]));

/**
 * `?hoodlook=chinatown:chinatown-shophouses,harbor:harbor-sheds` pins a hood to one of its filler
 * looks, for comparing them (Tyler, 2026-12-26: "Build several neighborhood options"). Unpinned, a
 * hood mixes all of its fillers by block. Headless tools take `HOODLOOK=`.
 */
const LOOK_ASK = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('hoodlook')
  : globalThis.process?.env?.HOODLOOK) || '';
const LOOKS = new Map(LOOK_ASK.split(',').filter(Boolean).map((pair) => pair.split(':')));

const cap = (id) => id[0].toUpperCase() + id.slice(1);

/**
 * The placeholder kit for a hood: fillers are two or three flat-roofed boxes in the hood's colour,
 * landmarks one taller box with a darker cap. Built to the same contract as a real kit, so swapping
 * one in changes nothing here.
 */
function stubKit(id) {
  const build = (tall) => (block, rng) => {
    const { x0, x1, z0, z1, cx, cz } = block.bounds;
    const wall = color(`stub${cap(id)}`);
    const parts = [];
    if (tall) {
      const h = rng.range(7, 9.5);
      parts.push(box(x1 - x0 - 4, h, z1 - z0 - 4, cx, LOT_Y, cz, jitterColor(wall, rng, { l: 0.03 })));
      parts.push(box(x1 - x0 - 3.6, 0.3, z1 - z0 - 3.6, cx, LOT_Y + h, cz, color('stubRoof')));
    } else {
      const split = rng.range(-1.2, 1.2);
      for (const [a, b] of [[x0 + 1.2, cx + split - 0.25], [cx + split + 0.25, x1 - 1.2]]) {
        const h = rng.range(2.8, 5.2);
        parts.push(box(b - a, h, z1 - z0 - 2.4, (a + b) / 2, LOT_Y, cz, jitterColor(wall, rng, { l: 0.05 })));
        parts.push(box(b - a + 0.2, 0.22, z1 - z0 - 2.2, (a + b) / 2, LOT_Y + h, cz, color('stubRoof')));
      }
    }
    const shell = new THREE.Mesh(mergeGeometries(parts, false), propMaterial());
    parts.forEach((p) => p.dispose());
    shell.name = `stub-${id}`;
    const group = new THREE.Group();
    group.add(shell);
    return { group };
  };
  return {
    id, label: cap(id), stub: true,
    fillers: [{ id: `${id}-stub`, label: `${cap(id)}: placeholder`, create: build(false) }],
    landmarks: [{ id: `${id}-stub-mark`, label: `${cap(id)}: placeholder set piece`, create: build(true) }],
  };
}

/** The kit for a hood: the real one if it is plugged in, the placeholder if not. */
export const kitFor = (id) => byId.get(id) ?? stubKit(id);

/** Which piece of a kit a block gets. Landmarks in order; fillers by the pinned look, or by hash. */
function pieceFor(kit, block) {
  const { slot, index } = block.kit;
  if (slot === 'landmark' && kit.landmarks?.length) return kit.landmarks[index % kit.landmarks.length];
  const fillers = kit.fillers?.length ? kit.fillers : kit.landmarks;
  const pinned = fillers.find((f) => f.id === LOOKS.get(kit.id));
  if (pinned) return pinned;
  return fillers[Math.floor(hash01(block.bounds.cx * 0.37, block.bounds.cz * 0.61) * fillers.length) % fillers.length];
}

const IDENTITY = new THREE.Matrix4();
const isStill = (mesh) => mesh.matrixWorld.equals(IDENTITY);

/**
 * Build every kit block of a layout. Returns what main.js wires in, in the shapes the other
 * whole-block landmarks already use:
 *
 *   group         everything, to add to the scene
 *   meshes        the static meshes: occluders, free-drive solids, and the entrance wave's shader
 *   movers        meshes with a transform of their own: they shade and hide, but are not solid
 *   entryObjects  `{ object, x, z, rand }` for the wave's CPU-grown list (game/cityentry.js)
 *   entrySites    `{ x, z, r, rand }`, one a block, for the dust
 *   update(dt)    every piece's own
 *   pieces        `{ block, hood, id, built, glow }`: a piece's anchors, and its lit meshes as
 *                 `[mesh, kind]` pairs for the bloom (the piece's own `glow(built)`, as `LANDMARK.glow`)
 *
 * **What a kit may leave out.** The contract only asks a piece for `{ group, update? }`. Where it
 * also returns `meshes`/`entryObjects`/`entrySite` (as city/movietheater.js does) those are used as
 * given; where it does not, they are worked out here: a mesh whose world matrix is the identity is
 * static and is stamped with the block's entrance anchor if the kit did not, and anything else is a
 * mover and grows on the CPU. So a kit that animates a mesh has to give it a transform (a pivot at
 * the thing's own position), which it needs anyway to turn about the right point.
 */
/**
 * What of a static mesh stops a free-driving taxi: its triangles that reach below `SOLID_CLEAR`.
 * A lintel, a canopy or a market roof is all overhead and is left out, so the taxi drives under a
 * gate rather than into the block-sized wall a top-down height field makes of it (the field keeps
 * each cell's peak, game/sightline.js). Walls and posts start at the ground and stay. 2.3 is over
 * the drawn taxi (about 2.0 with its roof sign) and under every kit's arch (2.9 at the lowest).
 * A proxy mesh, never drawn: positions only, on the identity like the mesh it was cut from.
 */
export const SOLID_CLEAR = 2.3;
// A ramp this tall at its lip throws the taxi (`rampLeft`); the pier's flat deck (0.48) does not.
const RAMP_AIR_TOP = 1.2;

/**
 * The kits' ramps, in one shape. Each kit described its own in `anchors` its own way (they were
 * written at once, to a contract that only said "expose useful anchors"), so this reads the four
 * that have one and answers `{ x0, x1, z0, z1, at(x, z) }`: the ramp's footprint and the height of
 * its surface. A free-driving taxi rides these (`groundAt` in main.js) and they are cut out of the
 * solids, or the ramp is a wall with a slope painted on it. A kit that adds a ramp adds a case.
 */
const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));
function rampsOf(id, built, block) {
  const a = built.anchors ?? {};
  const out = [];
  if (id === 'harbor-ramp' && a.ramp?.profile) {
    const { z, w, profile } = a.ramp;
    const at = (x) => {
      for (let i = 1; i < profile.length; i++) {
        const [xa, ya] = profile[i - 1]; const [xb, yb] = profile[i];
        if (x <= xb) return lerp(ya, yb, (x - xa) / (xb - xa));
      }
      return profile[profile.length - 1][1];
    };
    out.push({ x0: profile[0][0], x1: profile[profile.length - 1][0], z0: z - w / 2, z1: z + w / 2, at });
  }
  if (id === 'industrial-jumplot') {
    for (const r of a.ramps ?? []) {
      out.push({ x0: r.x - r.w / 2, x1: r.x + r.w / 2, z0: r.z0, z1: r.z1,
        // `h` is the wedge's height over the lot it stands on, not over the road.
        at: (x, z) => LOT_Y + lerp(0, r.h, r.rise > 0 ? (z - r.z0) / (r.z1 - r.z0) : (r.z1 - z) / (r.z1 - r.z0)) });
    }
  }
  if (id === 'oldtown-keep' && a.ramp) {
    const r = a.ramp;
    out.push({ x0: r.x0, x1: r.x1, z0: r.z - r.w / 2, z1: r.z + r.w / 2,
      at: (x) => lerp(0, r.lip, r.dir > 0 ? (x - r.x0) / (r.x1 - r.x0) : (r.x1 - x) / (r.x1 - r.x0)) });
  }
  if (id === 'boardwalk-pier' && a.ramp) {
    const r = a.ramp; const cz = block.bounds.cz;
    const z0 = cz + r.v0; const z1 = cz + r.v1;
    out.push({ x0: r.x - r.w / 2, x1: r.x + r.w / 2, z0, z1, at: (x, z) => lerp(r.y0, r.y1, (z - z0) / (z1 - z0)) });
    if (a.lane) out.push({ x0: r.x - r.w / 2, x1: r.x + r.w / 2, z0: cz + a.lane.v0, z1: z0, at: () => a.lane.y });
  }
  return out.filter((r) => [r.x0, r.x1, r.z0, r.z1].every(Number.isFinite) && r.x1 > r.x0 && r.z1 > r.z0);
}

function solidProxy(mesh, ramps = []) {
  const pos = mesh.geometry.attributes.position;
  const index = mesh.geometry.index;
  const count = index ? index.count : pos.count;
  const at = (k) => (index ? index.getX(k) : k);
  const keep = [];
  for (let k = 0; k < count; k += 3) {
    const a = at(k); const b = at(k + 1); const c = at(k + 2);
    if (Math.min(pos.getY(a), pos.getY(b), pos.getY(c)) >= SOLID_CLEAR) continue;
    // A ramp is ridden, not hit: whatever lies wholly on its footprint (a little over, for its
    // cheeks) and no higher than its lip is the ramp itself.
    if (ramps.some((r) => [a, b, c].every((v) => pos.getX(v) > r.x0 - 0.35 && pos.getX(v) < r.x1 + 0.35
      && pos.getZ(v) > r.z0 - 0.35 && pos.getZ(v) < r.z1 + 0.35 && pos.getY(v) < r.top + 0.3))) continue;
    for (const v of [a, b, c]) keep.push(pos.getX(v), pos.getY(v), pos.getZ(v));
  }
  if (!keep.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
  const proxy = new THREE.Mesh(geometry);
  proxy.name = `${mesh.name}-solid`;
  return proxy;
}

export function buildHoodBlocks(blocks, seed = 0) {
  const group = new THREE.Group();
  group.name = 'hoods';
  const out = { group, meshes: [], solids: [], ramps: [], movers: [], entryObjects: [], entrySites: [], pieces: [], updaters: [] };
  // A venue (venues.js) is one piece on two blocks: built once, on the pair's whole lot.
  const sites = (blocks.kitBlocks ?? []).filter((b) => !(b.kit.slot === 'venue' && b.kit.part))
    .map((b) => (b.kit.slot === 'venue' ? { ...b, bounds: b.kit.bounds } : b));
  for (const block of sites) {
    const kit = kitFor(block.kit.hood);
    const piece = block.kit.slot === 'venue' ? [...VENUES, ...CIVIC].find((v) => v.id === block.kit.venue) : pieceFor(kit, block);
    const { cx, cz, x0, x1, z0, z1 } = block.bounds;
    const rng = makeRng((seed + Math.floor(hash01(cx, cz) * 1e6)) >>> 0);
    const built = piece.create(block, rng);
    group.add(built.group);
    built.group.updateMatrixWorld(true);
    const rand = hash01(cx, cz);
    const all = [];
    built.group.traverse((o) => { if (o.isMesh) all.push(o); });
    const grown = new Set((built.entryObjects ?? []).map((e) => e.object));
    const underGrown = (mesh) => { for (let o = mesh; o; o = o.parent) if (grown.has(o)) return true; return false; };
    const meshes = built.meshes ?? all.filter((m) => isStill(m) && !underGrown(m));
    const still = meshes.filter((m) => isStill(m) && !underGrown(m));
    for (const mesh of still) {
      if (!mesh.geometry.attributes.aEntry) stampEntry(mesh.geometry, cx, cz, rand);
    }
    const movers = all.filter((m) => !still.includes(m));
    out.meshes.push(...still);
    const ramps = rampsOf(piece.id, built, block).map((r) => ({
      ...r, top: Math.max(r.at(r.x0, r.z0), r.at(r.x1, r.z1), r.at(r.x0, r.z1), r.at(r.x1, r.z0)),
    }));
    out.ramps.push(...ramps);
    out.solids.push(...still.map((m) => solidProxy(m, ramps)).filter(Boolean));
    out.movers.push(...movers);
    out.entryObjects.push(...(built.entryObjects
      ?? movers.filter((m) => !movers.includes(m.parent)).map((object) => ({ object, x: cx, z: cz, rand }))));
    out.entrySites.push(built.entrySite ?? { x: cx, z: cz, r: Math.max(x1 - x0, z1 - z0) / 2, rand });
    for (const mesh of all) {
      if (mesh.material?.transparent) continue;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    if (built.update) out.updaters.push(built.update);
    out.pieces.push({ block, hood: kit.id, id: piece.id, built, glow: piece.glow?.(built) ?? [] });
  }
  // Street dressing, a hood at a time: lantern strings, palms, bollards. Not solid, not stamped.
  /** The height of a kit ramp's surface under a point, or null off every ramp (main.js `groundAt`). */
  out.rampHeight = (x, z) => {
    for (const r of out.ramps) if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return r.at(x, z);
    return null;
  };
  // Off the top of a ramp: true on the frame (x, z) leaves a ramp it was last read in the top
  // third of, for somewhere at least half a unit lower. main.js asks once a frame for the taxi and
  // launches the ordinary hop on it; a ramp left by its foot or its side answers false.
  let rode = null;
  out.rampLeft = (x, z) => {
    const r = out.ramps.find((q) => x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1) ?? null;
    const was = rode;
    const h = r ? r.at(x, z) : 0;
    rode = r ? { r, h } : null;
    return !!was && was.r !== r && was.r.top >= RAMP_AIR_TOP && was.h >= was.r.top * 0.67 && h < was.h - 0.5;
  };
  out.dress = [];
  for (const kit of KITS) {
    if (!kit.dress) continue;
    const mine = blocks.filter((b) => b.hood === kit.id && b.kit?.slot !== 'venue');
    if (!mine.length) continue;
    const dressed = kit.dress({ blocks: mine, rng: makeRng((seed + 7919 * (KITS.indexOf(kit) + 1)) >>> 0) });
    if (!dressed?.group) continue;
    group.add(dressed.group);
    dressed.group.traverse((o) => { if (o.isMesh) out.movers.push(o); });
    if (dressed.update) out.updaters.push(dressed.update);
    out.dress.push({ hood: kit.id, ...dressed });
  }
  out.update = (dt) => { for (const fn of out.updaters) fn(dt); };
  return out;
}
