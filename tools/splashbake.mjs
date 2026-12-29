/**
 * Bakes the startup screen's scene for the native port (docs/native.md, "The startup screen") into
 * native/RocketRides/Data/splash.json (the word) and splashscene.json (the rest), under node with no browser:
 *
 *   node tools/splashbake.mjs [--out native/RocketRides/Data/splash.json]
 *
 * - `logo`: ROCKET RIDES as game/splashlogo.js `buildLogo(0)` cuts it: every piece's slab (positions
 *   and normals, float32, base64), its hull corners, home and turn (doubles, for the debris sim),
 *   and the letters, each with its uncut slab. Built at base 0: the app lifts it to its own aspect's `logoBase`, as the web's
 *   resize does. Baked rather than re-derived because the cut runs three's earcut triangulation.
 * - `scene`: the splash's own little scene as game/splash.js builds it, minus the patch and the
 *   shadow (drawn by shaders of their own in Render/Splash.metal): the taxi (`createTaxiMesh`, its
 *   ghost outline off) and the effect pools it borrows from the game (dust, sparks, flames, the Loco
 *   plume, the blast, the rubber), as a node tree in the kit's form (Render/Kit.swift
 *   `KitNodeData`) with each mesh's geometry and the material facts the app's splash shaders need.
 *   The taxi carries all of the shop's parts, hidden (`fitParts`); the app shows the one it picked.
 * - `consts` and `palette`: the numbers game/splash.js reads from other modules (the taxi's axles,
 *   the sun, the palette in linear RGB, the asphalt's `PROC_DEFAULTS`), so the app reads the web's.
 *
 * Deterministic: two runs write the same bytes (checked by `--check`, which bakes twice).
 */
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const outAt = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : path.join(here, '../native/RocketRides/Data/splash.json');

const { forWebGL } = await import('../src/util/gpu.js');
const taxiMod = await import('../src/geometry/taxi.js');
const { setGhostOutlines } = await import('../src/geometry/ghostoutline.js');
const { PALETTE, color } = await import('../src/palette.js');
const { PROC_DEFAULTS } = await import('../src/city/procdefaults.js');
const { SUN } = await import('../src/game/scene.js');
const { DISTANCE } = await import('../src/game/camera.js');
const { makeRng } = await import('../src/util/rng.js');
const { createDust } = await import('../src/game/dust.js');
const { createSparks } = await import('../src/game/sparks.js');
const { createFlames } = await import('../src/game/flames.js');
const { createLocoFlame } = await import('../src/game/locoflame.js');
const { createBlast } = await import('../src/game/blast.js');
const { createSkidMarks } = await import('../src/game/skidmarks.js');
const { PARTS } = await import('../src/game/upgrades.js');
const { gloveSpringGeometry } = await import('../src/geometry/boxingglove.js');
const { seatSpringGeometry } = await import('../src/geometry/ejectorseat.js');
const { gooseNeckGeometry } = await import('../src/geometry/rooftoys.js');
const { dogEarGeometry, dogTongueGeometry } = await import('../src/geometry/dogears.js');
const { crestGeometry } = await import('../src/geometry/mohawk.js');
const { tasselGeometry } = await import('../src/geometry/fez.js');
const { bobblesGeometry } = await import('../src/geometry/bobbles.js');
const logoMod = await import('../src/game/splashlogo.js');
const { FINISH_DEFAULTS, FINISH_NAMES } = await import('../src/util/geo.js');

const b64 = (arr) => Buffer.from(new Float32Array(arr).buffer).toString('base64');
const lin = (c) => { const k = new THREE.Color(c); return [k.r, k.g, k.b]; };

/**
 * A geometry's repeated corners written once, under an index the app reads them back through
 * (`splashCorners`). The shop's parts took the file from 2.6 MB to 10.5 without it; with it, 3.
 */
function packed(geo) {
  const streams = ['positions', 'normals', 'colors', 'finish'].filter((k) => geo[k]).map((k) => {
    const data = Buffer.from(geo[k], 'base64');
    return { k, data, stride: data.length / geo.vertices, out: [] };
  });
  const seen = new Map();
  const index = new Uint16Array(geo.vertices);
  for (let i = 0; i < geo.vertices; i++) {
    const at = streams.map((s) => s.data.subarray(i * s.stride, (i + 1) * s.stride));
    const key = Buffer.concat(at).toString('latin1');
    if (!seen.has(key)) {
      if (seen.size > 65535) throw new Error('splashbake: too many corners for a 16-bit index');
      seen.set(key, seen.size);
      streams.forEach((s, n) => s.out.push(at[n]));
    }
    index[i] = seen.get(key);
  }
  return { vertices: geo.vertices, ...Object.fromEntries(streams.map((s) => [s.k, Buffer.concat(s.out).toString('base64')])),
    index: Buffer.from(index.buffer).toString('base64') };
}

/** One of the word's slabs, packed. */
const slab = ({ attributes: { position, normal } }) => packed({
  vertices: position.count, positions: b64(position.array), normals: b64(normal.array),
});

/**
 * The shop's parts, one of which the taxi comes down in (game/splashparts.js), as tools/kit.mjs has them:
 * each put on once so its hidden mesh holds its shape, then taken off again. What bends goes in
 * straight, since the app bends them itself, and the hood with the motor's hole beside the plain one.
 */
function fitParts(taxi) {
  const ids = PARTS.map((p) => p.id);
  const none = Object.fromEntries(ids.map((id) => [id, 0]));
  const plain = taxi.group.getObjectByName('taxi-bonnet-chequer');
  let cut = null;
  for (const id of ids) {
    taxi.setParts({ ...none, [id]: 1 });
    if (id === 'engine') cut = plain.clone();
  }
  taxi.setParts(none);
  if (cut.geometry === plain.geometry) throw new Error('splashbake: the hood has no cut for the motor');
  cut.name = 'taxi-bonnet-cut';
  cut.visible = false;
  plain.parent.add(cut);
  for (const [name, make] of [['taxi-part-glove-spring', gloveSpringGeometry], ['taxi-part-seat-spring', seatSpringGeometry],
    ['taxi-part-goose-neck', gooseNeckGeometry], ['taxi-part-dog-ear-left', () => dogEarGeometry(-1)],
    ['taxi-part-dog-ear-right', () => dogEarGeometry(1)], ['taxi-part-dog-tongue', dogTongueGeometry], ['taxi-part-mohawk-crest', crestGeometry], ['taxi-part-fez-tassel', tasselGeometry], ['taxi-part-sombrero-balls', bobblesGeometry]]) {
    const bent = taxi.group.getObjectByName(name).geometry;
    const straight = make();
    if (bent.attributes.position.count !== straight.attributes.position.count) throw new Error(`splashbake: ${name} is not fitted`);
    for (const k of ['position', 'normal']) bent.attributes[k].array.set(straight.attributes[k].array);
  }
}

function bake() {
  // --- The logo --------------------------------------------------------------------------------
  const logo = logoMod.buildLogo(0);
  const pieces = logo.pieces.map((p) => ({
    letter: p.letter,
    home: p.home.toArray(),
    homeQuat: p.homeQuat.toArray(),
    area: p.area,
    hull: p.hull.map((h) => h.toArray()),
    slab: slab(p.geometry),
  }));
  const letters = logo.letters.map((l) => ({
    index: l.index, char: l.char, centre: l.centre.toArray(), quat: l.quat.toArray(), pieces: l.pieces,
    slab: slab(l.geometry),
  }));

  // --- The scene: the taxi and the pools, as splash.js builds them ------------------------------
  const scene = new THREE.Scene();
  const taxi = forWebGL(() => taxiMod.createTaxiMesh());
  setGhostOutlines(taxi.group, false);
  fitParts(taxi);
  taxi.group.name = 'taxi';
  scene.add(taxi.group);
  createDust(scene, null, makeRng(11));
  createSparks(scene, makeRng(12));
  createFlames(scene, makeRng(13));
  createLocoFlame(scene);
  createBlast(scene, makeRng(14));
  createSkidMarks(scene);

  const nodes = [];
  const draws = [];
  const geometries = [];
  const geoIndex = new Map();
  const visit = (o, parent) => {
    const index = nodes.length;
    const node = {
      name: o.name, type: o.type, parent,
      position: o.position.toArray(), quaternion: o.quaternion.toArray(), scale: o.scale.toArray(),
      visible: o.visible, renderOrder: o.renderOrder, bodyCount: o.geometry?.userData?.bodyCount ?? undefined,
    };
    nodes.push(node);
    const m = o.material;
    // What the app draws: meshes whose material is drawn at all and writes colour. The ghost
    // outline's two passes are off here (`setGhostOutlines(false)`, and they write no colour or
    // stamp a stencil the splash never asked for); the taxi's hit flash is `material.visible = false`.
    if (o.isMesh && m && m.visible !== false && m.colorWrite !== false && !m.stencilWrite) {
      let gi = geoIndex.get(o.geometry);
      if (gi === undefined) {
        const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
        const a = g.attributes;
        const flat = m.flatShading || !a.normal;
        let normals = a.normal?.array;
        if (flat) {
          // Flat shading lights each face by its own normal (a screen-space derivative in three);
          // baked as the face normal from the winding.
          const p = a.position.array;
          const n = new Float32Array(p.length);
          const v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
          for (let i = 0; i < p.length; i += 9) {
            v0.fromArray(p, i); v1.fromArray(p, i + 3); v2.fromArray(p, i + 6);
            const f = v1.sub(v0).cross(v2.sub(v0)).normalize();
            for (let k = 0; k < 3; k++) f.toArray(n, i + k * 3);
          }
          normals = n;
        }
        const geo = { vertices: a.position.count, positions: b64(a.position.array), normals: b64(normals) };
        // The mirror ball's shader reads its tiles' color itself, so three never says it has any.
        if (a.color && (m.vertexColors || o.name === 'taxi-part-disco-ball')) {
          // Three bytes or four a vertex: the alpha (itemSize 4) is the skid marks', rewritten per frame.
          const rgb = [];
          for (let i = 0; i < a.color.count; i++) rgb.push(a.color.getX(i), a.color.getY(i), a.color.getZ(i));
          geo.colors = b64(rgb);
        }
        if (a.aFinish) geo.finish = b64(a.aFinish.array);
        gi = geometries.length;
        geometries.push(packed(geo));
        geoIndex.set(o.geometry, gi);
      }
      node.draw = draws.length;
      draws.push({
        node: index, geometry: gi, material: m.type,
        color: m.color ? [m.color.r, m.color.g, m.color.b] : [1, 1, 1],
        emissive: m.emissive ? [m.emissive.r, m.emissive.g, m.emissive.b] : [0, 0, 0],
        opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite, depthTest: m.depthTest,
        blending: m.blending, side: m.side, vertexColors: Boolean(m.vertexColors) || o.name === 'taxi-part-disco-ball', flat: Boolean(m.flatShading),
        instanced: Boolean(o.isInstancedMesh), capacity: o.isInstancedMesh ? o.count : 0,
      });
    }
    for (const c of o.children) visit(c, index);
  };
  for (const c of scene.children) visit(c, -1);

  const T = taxiMod;
  const consts = {
    TAXI_SCALE: T.TAXI_SCALE, TAXI_TAILPIPE_BACK: T.TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_HEIGHT: T.TAXI_TAILPIPE_HEIGHT,
    TAXI_FRONT_AXLE_FWD: T.TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK: T.TAXI_FRONT_TRACK,
    TAXI_REAR_AXLE_BACK: T.TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK: T.TAXI_REAR_TRACK,
    DISTANCE, SUN: { elevation: SUN.elevation, azimuth: SUN.azimuth, intensity: SUN.intensity, fill: SUN.fill },
    CAP: logoMod.CAP, DEPTH: logoMod.DEPTH, LOGO_HEIGHT: logoMod.LOGO_HEIGHT, LOGO_YAW: logoMod.LOGO_YAW,
  };
  const palette = {};
  for (const k of ['splashVoid', 'splashLogo', 'splashLogoShade', 'asphalt', 'laneMark', 'landRing', 'hemiSky', 'hemiGround', 'sun', 'loadTrack', 'loadFill', 'glint']) {
    palette[k] = { hex: PALETTE[k], linear: lin(color(k)) };
  }
  const proc = {};
  for (const k of ['crackCell', 'crackW', 'crackTone', 'crackAmt', 'speck', 'binder', 'patchAmt', 'patchTone', 'patchCell', 'fadePx']) proc[k] = PROC_DEFAULTS[k];
  // The gloss's per-finish diffuse (util/geo.js FINISH_DEFAULTS), in aFinish's order.
  const finishes = FINISH_NAMES.map((n) => ({ name: n, ...FINISH_DEFAULTS[n] }));
  return { version: 1, consts, palette, proc, finishes, logo: { letters, pieces }, scene: { nodes, draws, geometries } };
}

// Two files: the word (read first, on the launch's critical path: it has to be up before anything
// else loads) and the rest of the scene (read with the game, behind the word).
const split = (all) => {
  const { scene, ...word } = all;
  return [JSON.stringify(word), JSON.stringify({ version: all.version, scene })];
};
const [wordText, sceneText] = split(bake());
if (argv.includes('--check')) {
  const [w2, s2] = split(bake());
  const same = wordText === w2 && sceneText === s2;
  console.log(same ? 'splashbake: two bakes identical' : 'splashbake: BAKES DIFFER');
  process.exit(same ? 0 : 1);
}
const sceneAt = outAt.replace(/\.json$/, 'scene.json');
writeFileSync(outAt, wordText);
writeFileSync(sceneAt, sceneText);
const w = JSON.parse(wordText);
const sc = JSON.parse(sceneText).scene;
console.log(`splashbake: ${w.logo.pieces.length} pieces in ${w.logo.letters.length} letters, ${(wordText.length / 1024).toFixed(0)} KB -> `
  + `${path.relative(process.cwd(), outAt)}; ${sc.nodes.length} nodes, ${sc.draws.length} draws, ${(sceneText.length / 1024).toFixed(0)} KB -> ${path.relative(process.cwd(), sceneAt)}`);
