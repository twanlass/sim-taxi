/**
 * The RRSC scene file, shared by the tools that feed the native port (docs/native.md):
 * tools/exportscene.mjs (the spike's whole-frame dump), tools/bake.mjs (the static city) and
 * tools/stations.mjs (a frozen frame's movers, camera and sun).
 *
 * Format (little-endian): "RRSC", u32 version, u32 jsonBytes, the JSON header (space-padded to 4),
 * then the blob the header's byte offsets point into. Geometries are packed float3 position /
 * normal / colour, float4 `aMat` when the uber shader is worn, and u32 indices. A draw is a
 * geometry, a column-major world matrix and, for an InstancedMesh, its instance matrices (16
 * floats) and colours (float3). See tools/exportscene.mjs for what each field means.
 *
 * Version 3 adds a `key` on every draw: a hash of its geometry's positions, indices and normals,
 * its world matrix and its instance matrices. Two draws with the same key put the same triangles
 * in the same place, which is how the bake decides what stands still (the same key a few seconds
 * apart) and how a station leaves out what the bake already has.
 */
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';


export const VERSION = 3;

/**
 * Opens the game under the WebGPU renderer (drawn offscreen) or WebGL. `adapter` picks the WebGPU
 * adapter: `swiftshader` (the default, and the only one a cloud box has) or `hardware`, the
 * machine's own GPU — on the Mac, Apple's, the same family the phone and the iOS Simulator draw
 * with. Headless Chrome gets it with nothing more than `--enable-gpu`.
 */
export async function openGame({ base, query, width = 852, height = 393, dpr = 1, gpu = true, adapter = 'swiftshader' }) {
  // Required here rather than at the top, so the readers in this file work without a browser.
  // Playwright is not a project dependency; the cloud boxes and the Mac each have it installed globally.
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({ args: gpu
    ? (adapter === 'hardware' ? ['--enable-unsafe-webgpu', '--enable-gpu']
      : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'])
    : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  // A headless page cannot present WebGPU; game/gpucapture.js draws into a target instead.
  if (gpu) await page.addInitScript(() => { window.__gpuOffscreen = true; });
  page.on('pageerror', (e) => console.error('[page]', e.message));
  await page.goto(base.replace(/\/$/, '') + '/' + query);
  await page.waitForFunction(() => window.__taxi?.scene, null, { timeout: 240000 });
  return { browser, page };
}

/**
 * What the app has not ported, which a bake leaves off the map: standing in the city it would be a fence that
 * is never hit, or a ramp that is not one. Nothing on the map now: the one shaped by hand is the app's too, and the
 * headless tools build it with `nativeLayout` (tools/nativelayout.mjs).
 * The clouds (game/clouds.js) stay in the kit though neither draws them by default: `-clouds classic` flies them.
 */
export const NOT_PORTED = '&clouds=classic';

/**
 * A standing park bench is part of the parks' own mesh on the web, folded out of it when the taxi hits it
 * (`standBench`, city/props.js). The app's city buffers never change, so there every bench is a body in the
 * kit from the start and the parks' mesh is baked without them. Before the first key is read.
 */
export const foldBenches = (page) => page.evaluate(() => {
  for (const p of window.__taxi.street.streetProps.props) {
    if (!p.standIn) continue;
    p.standIn(false);
    p.standIn = null;
    p.body.visible = true;
  }
});

/**
 * The police station's flag lies flat, as Game/CityFlag.swift wants it: the game's own wave writes on into the
 * attributes it was built with, which nothing draws from then on.
 */
export const layFlagFlat = (page) => page.evaluate(() => {
  const flag = window.__taxi.scene.getObjectByName('city-flag');
  if (!flag) return;
  const g = flag.geometry.clone();
  g.attributes.position.array.set(flag.userData.flat);
  flag.geometry = g;
});

/**
 * The title's words (game/titlewords.js), as the hidden group `title-words`: the bakes load `?dev`, which
 * has no title, so they are stood in the scene by hand, each at the full size of its kind.
 * Game/TitleWords.swift places them off Data/opening.json.
 */
export const standTitleWords = (page) => page.evaluate(async () => {
  const { createWordMesh } = await import('/src/game/titlewords.js');
  const { scene } = window.__taxi;
  // three's Group, without importing three a second time into the page.
  const holder = new (scene.getObjectByName('taxi').constructor)();
  holder.name = 'title-words';
  holder.visible = false;
  for (const key of ['play', 'settings', 'credits', 'scores']) holder.add(createWordMesh(key));
  scene.add(holder);
});

/**
 * The robo-taxis' bodies (geometry/robofleet.js), one hidden top-level group a look, `robofleet-arrow` and so on.
 * The web swaps one mesh's geometry where the kit can only show and hide, so beside each of those go the rest of
 * its shapes: `robo-passenger-1`.. a head count, `robo-arcs-1`.. a way for the electricity to jump, `robo-static-1`..
 * a frame of noise, and `robo-ends-plain`, the tail and headlamps in white paint. Game/RoboTaxis.swift poses them.
 */
export const standRoboFleet = (page) => page.evaluate(async () => {
  const { createFleetMesh, FLEET_LOOKS, fleetVariants } = await import('/src/geometry/robofleet.js');
  const { markEmissive } = await import('/src/game/bloom.js');
  const { markOccluder } = await import('/src/game/ssao.js');
  const { scene } = window.__taxi;
  let seed = 7;
  const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const look of FLEET_LOOKS) {
    const rig = createFleetMesh(look);
    rig.group.name = `robofleet-${look}`;
    const { people, arcs, plainEnds } = fleetVariants(look);
    const find = (name) => rig.group.getObjectByName(name);
    const beside = (mesh, name, geometry) => {
      const copy = mesh.clone();
      copy.name = name;
      copy.geometry = geometry;
      copy.visible = false;
      // Its ghost mask draws the same corners.
      for (const part of copy.children) if (part.geometry === mesh.geometry) part.geometry = geometry;
      mesh.parent.add(copy);
      return copy;
    };
    people.slice(1).forEach((g, k) => beside(find('robo-passenger'), `robo-passenger-${k + 1}`, g));
    const lit = arcs.slice(1).map((g, k) => beside(find('robo-arcs'), `robo-arcs-${k + 1}`, g));
    lit.push(beside(find('robo-ends'), 'robo-ends-plain', plainEnds));
    const still = find('robo-static');
    const frames = [still, ...[1, 2, 3, 4, 5].map((k) => beside(still, `robo-static-${k}`, still.geometry.clone()))];
    for (const { geometry: { attributes: { color } } } of frames) {
      for (let q = 0; q < color.count / 6; q++) {
        const v = noise();
        color.array.fill(v < 0.36 ? 0 : v < 0.5 ? 0.12 : v < 0.66 ? 0.4 : 1, q * 18, q * 18 + 18);
      }
      color.needsUpdate = true;
    }
    markOccluder(rig.group);
    for (const mesh of [rig.glow, rig.band, rig.ends, rig.arcs, ...lit]) markEmissive(mesh, 'siren');
    scene.add(rig.group);
  }
});

/** The uber shader's state and the AO constants, which a dump carries in its header. */
export async function lookState(page) {
  const proc = await page.evaluate(async () => {
    try { return (await import('/src/city/procmat.js')).procState(); } catch (e) { return { error: String(e) }; }
  });
  const ao = await page.evaluate(async () => {
    const s = await import('/src/game/ssao.js');
    const f = await import('/src/game/gpuframe.js');
    return { ringTight: s.RING_TIGHT, ringBroad: s.RING_BROAD, falloff: s.FALLOFF, maxDepthDiff: s.MAX_DEPTH_DIFF,
      strength: f.STRENGTH, minTexels: 1, maxTexels: 6, half: true };
  });
  // The look the lit materials, the haze, the fog bank, the sky and the grade read, as uniforms
  // at this frame (util/gpumaterial.js, game/gpufog.js, game/scene.js, game/colorgrade.js). The
  // grade's LUT goes in the blob as RGBA float32 (`lut`, an offset; `lutSize` a side).
  const look = await page.evaluate(async () => {
    const geo = await import('/src/util/geo.js');
    const fog = await import('/src/game/edgefog.js');
    const cg = await import('/src/game/colorgrade.js');
    const { scene } = window.__taxi;
    const sky = scene.getObjectByName('sky');
    const su = sky?.material?.uniforms;
    const c3 = (c) => [c.r, c.g, c.b];
    const lights = [];
    scene.traverseVisible((o) => {
      if (!o.isLight) return;
      lights.push({ type: o.type, name: o.name, color: c3(o.color).map((v) => v * o.intensity),
        ground: o.groundColor ? c3(o.groundColor).map((v) => v * o.intensity) : null,
        position: o.getWorldPosition(o.position.clone()).toArray(), castShadow: Boolean(o.castShadow),
        distance: o.distance ?? null, decay: o.decay ?? null });
    });
    const lut = cg.GRADE_UNIFORMS.colorGradeLut.value;
    const img = lut.image;
    return {
      lights,
      shadow: { color: c3(geo.SHADOW_UNIFORMS.uShadowColor.value), tint: geo.SHADOW_UNIFORMS.uShadowTint.value, knee: 0.45,
        bias: scene.children.find((o) => o.isDirectionalLight && o.castShadow)?.shadow.bias ?? 0,
        normalBias: scene.children.find((o) => o.isDirectionalLight && o.castShadow)?.shadow.normalBias ?? 0 },
      haze: scene.fog ? { color: c3(scene.fog.color), near: scene.fog.near, far: scene.fog.far } : null,
      sky: su ? { top: c3(su.topColor.value), bottom: c3(su.bottomColor.value), exponent: su.exponent.value } : null,
      edgeFog: fog.EDGE_FOG ? {
        uniform: [fog.edgeFogUniform.x, fog.edgeFogUniform.y, fog.edgeFogUniform.z, fog.edgeFogUniform.w],
        sun: [fog.edgeFogSun.x, fog.edgeFogSun.y, fog.edgeFogSun.z, fog.edgeFogSun.w],
        shade: fog.FOG_SHADE, cost: fog.FOG_COST,
        consts: Object.fromEntries(Object.entries(fog).filter(([k, v]) => k.startsWith('FOG_') || k === 'FLOOR_Y')
          .filter(([, v]) => typeof v === 'number' || Array.isArray(v))),
      } : null,
      // The bloom's chain (game/gpubloom.js glowState): strength, the per-kind multiplier, reach.
      glow: await import('/src/game/gpubloom.js').then((m) => ({ ...m.glowState })).catch(() => null),
      passes: await (async () => {
        const shot = await import('/src/util/shot.js');
        return { ao: shot.getAmbientOcclusion(), bloom: shot.getBloom(), crt: shot.getCrt(), rim: shot.getRimColor() };
      })(),
      // The paint's uniforms (util/geo.js GLOSS_UNIFORMS, read by util/gpupaint.js and the rim line in
      // game/gpuframe.js), raw components: the eight finishes' four rows, the flake and façade, the
      // flip colour, the streaks, the rim's tint and shape, the sky, the city's height-field box and
      // ceiling (the field itself is Data/fares.json's), and whether the rim line is on.
      gloss: (() => {
        const U = geo.GLOSS_UNIFORMS;
        const row = (u) => u.value.map((v) => v.toArray());
        const c3 = (c) => [c.r, c.g, c.b];
        return {
          finishA: row(U.uFinishA), finishB: row(U.uFinishB), finishC: row(U.uFinishC), finishD: row(U.uFinishD),
          global: U.uGlossGlobal.value.toArray(), flip: U.uFlip.value.toArray(), streak: U.uStreak.value.toArray(),
          rim: U.uRim.value.toArray(), rimShape: U.uRimShape.value.toArray(),
          top: c3(U.uGlossTop.value), horizon: c3(U.uGlossHorizon.value),
          cityOn: U.uGlossCityOn.value, cityBox: U.uGlossCityBox.value.toArray(), ceiling: U.uGlossCeiling.value,
          rimOn: geo.rimPaintOn(), rimMaxWorld: geo.RIM_MAX_WORLD,
        };
      })(),
      // The painterly ground's uniforms (util/geo.js PAINT_UNIFORMS, util/gpupaving.js), raw components.
      paint: Object.fromEntries(Object.entries(geo.PAINT_UNIFORMS).flatMap(([k, u]) => {
        const v = u.value;
        if (typeof v === 'number') return [[k, [v]]];
        if (v?.isColor) return [[k, [v.r, v.g, v.b]]];
        if (v?.isVector2 || v?.isVector3 || v?.isVector4) return [[k, v.toArray()]];
        return [];
      })),
      // The river's surface (city/riverwater.js): uniforms, constants, the time it stands at.
      // Read off the river's own material rather than by importing the module: once a file has been
      // edited under the dev server, a fresh import is a second instance with none of the city's values.
      water: (() => {
        let state = null;
        window.__taxi.scene.traverse((o) => { state ??= o.material?.userData?.water?.state?.() ?? null; });
        return state;
      })(),
      // On unless `?painterly=classic` (game/renderpath.js decideLooks).
      painterly: new URLSearchParams(location.search).get('painterly') !== 'classic',
      // The CRT's dials as the screen pass reads them (game/gpucrt.js); a shot is a still, so its clock is 0.
      crt: window.__taxi.crt?.state ? { ...window.__taxi.crt.state, time: 0 } : null,
      grade: { uniform: [cg.gradeUniform.x, cg.gradeUniform.y, cg.gradeUniform.z, cg.gradeUniform.w], size: cg.LUT_SIZE,
        data: img?.data ? Array.from(img.data) : null, dataType: img?.data?.constructor?.name ?? null },
    };
  });
  return { proc, ao, look };
}

/**
 * Dumps the scene in the page. `keysOnly` returns just each draw's key (cheap, for the
 * stand-still test); `only` keeps the draws whose key is in it; `except` drops them.
 */
export async function dumpScene(page, { only = null, except = null, keysOnly = false, still = false, look = null, tree = false } = {}) {
  const result = await page.evaluate(dumpInPage, { only, except, keysOnly, wantStill: still, look, tree });
  if (keysOnly) return result;
  return { header: result.header, blob: Buffer.from(result.blob, 'base64'), still: result.still };
}

/* eslint-disable no-undef */
async function dumpInPage({ only, except, keysOnly, wantStill, look, tree }) {
  // The still is read back from the frame last drawn, and the dump is taken in the same task, so
  // the two are one frame: nothing moves between them.
  const stillPromise = wantStill ? (window.__taxi.gpuCapture?.() ?? Promise.resolve(document.querySelector('canvas').toDataURL('image/png'))) : null;
  const { scene } = window.__taxi;
  scene.updateMatrixWorld(true);
  // What each mesh sends the bloom (game/gpubloom.js `levelOf`): 0 for anything not marked.
  const bloomMod = await import('/src/game/bloom.js').catch(() => null);
  const glowMod = await import('/src/game/gpubloom.js').catch(() => null);
  const marked = bloomMod?.emissiveList?.() ?? new Set();
  const bloomOf = (o) => (glowMod?.glowState.enabled && marked.has(o)
    ? (bloomMod.BLOOM_INTENSITY[o.userData.bloomKind] ?? 1) * glowMod.glowState.intensity * (o.userData.bloomScale ?? 1)
    : 0);
  // ...and at a `setEmissiveScale` of 1, for a mesh the bake caught scaled (a drawbridge gate lamp
  // or the bank's alarm, caught dark at 0), so the app can scale it at run time as the web does.
  // Kit only (`tree`), so the city's bake and its hash are untouched.
  const bloomBaseOf = (o) => (tree && glowMod?.glowState.enabled && marked.has(o) && (o.userData.bloomScale ?? 1) !== 1
    ? (bloomMod.BLOOM_INTENSITY[o.userData.bloomKind] ?? 1) * glowMod.glowState.intensity
    : undefined);
  const onlySet = only && new Set(only);
  const exceptSet = except && new Set(except);

  // FNV-1a over the bytes of each array, in 32-bit words; two lanes make a 64-bit key.
  const fnv = (h, arr) => {
    const u = new Uint32Array(arr.buffer, arr.byteOffset, arr.byteLength >> 2);
    let a = h[0], b = h[1];
    for (let i = 0; i < u.length; i++) {
      a = Math.imul(a ^ u[i], 16777619) >>> 0;
      b = Math.imul(b ^ (u[i] + i), 2246822519) >>> 0;
    }
    return [a, b];
  };
  // World and instance matrices are rounded to 1e-4 before hashing, so float noise in an
  // unchanged transform cannot make a standing thing look as though it moved.
  const rounded = (els) => Float32Array.from(els, (v) => Math.round(v * 1e4) / 1e4);
  const hex = (h) => h[0].toString(16).padStart(8, '0') + h[1].toString(16).padStart(8, '0');
  const geoHash = new Map();
  const hashGeometry = (g) => {
    let h = geoHash.get(g.uuid);
    if (h) return h;
    h = [2166136261, 84696351];
    h = fnv(h, Float32Array.from(g.attributes.position.array));
    if (g.attributes.normal) h = fnv(h, Float32Array.from(g.attributes.normal.array));
    if (g.index) h = fnv(h, Uint32Array.from(g.index.array));
    geoHash.set(g.uuid, h);
    return h;
  };
  const keyOf = (o) => {
    let h = hashGeometry(o.geometry);
    h = fnv(h, rounded(o.matrixWorld.elements));
    if (o.isInstancedMesh) h = fnv(h, rounded(o.instanceMatrix.array.subarray(0, o.count * 16)));
    return hex(h);
  };

  const visibleChain = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const topName = (o) => {
    let p = o;
    while (p.parent && p.parent !== scene) p = p.parent;
    return p.name || p.type;
  };
  const meshes = [];
  const skipped = {};
  // `tree` (tools/kit.mjs): every object in the scene as a node with its local transform, and every
  // mesh the bake does not hold, hidden ones and empty pools included, so the app can pose them.
  const nodes = [];
  const nodeIndex = new Map();
  scene.traverse((o) => {
    if (tree && o !== scene) {
      nodeIndex.set(o, nodes.length);
      nodes.push({ name: o.name || '', type: o.type, parent: o.parent === scene ? -1 : nodeIndex.get(o.parent),
        position: o.position.toArray(), quaternion: o.quaternion.toArray(), scale: o.scale.toArray(),
        visible: o.visible, renderOrder: o.renderOrder ?? 0, draw: null, baked: false,
        // A lamp pod's own shape, which its level scales (geometry/lights.js).
        shape: o.userData?.shape?.isVector3 ? o.userData.shape.toArray() : undefined,
        // The taxi's shell: its vertices before the stock rear wheels (geometry/taxi.js).
        bodyCount: o.geometry?.userData?.bodyCount ?? undefined });
    }
    if (!o.isMesh || o.isSkinnedMesh || (!tree && !visibleChain(o))) return;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!mat || (!tree && mat.visible === false)) { skipped.invisibleMat = (skipped.invisibleMat ?? 0) + 1; return; }
    const pos = o.geometry.attributes.position;
    if (!pos || pos.count === 0) return;
    if (!tree && o.isInstancedMesh && o.count === 0) return;
    const key = keyOf(o);
    if (onlySet && !onlySet.has(key)) return;
    if (exceptSet && exceptSet.has(key) && (!tree || visibleChain(o))) {
      skipped.baked = (skipped.baked ?? 0) + 1;
      if (tree) nodes[nodeIndex.get(o)].baked = true;
      return;
    }
    meshes.push({ o, mat, key });
  });
  if (keysOnly) return meshes.map(({ o, key }) => ({ key, name: o.name || o.parent?.name || '', top: topName(o) }));

  let camera = null;
  let sun = null;
  scene.traverse((o) => { if (o.isDirectionalLight && o.castShadow && !sun) sun = o; });
  const ctrl = window.__taxi.camera;
  camera = ctrl?.camera ?? ctrl?.object ?? null;
  if (!camera?.isCamera) scene.traverse((o) => { if (!camera && o.isOrthographicCamera) camera = o; });

  const chunks = [];
  let bytes = 0;
  const push = (typed) => {
    const off = bytes;
    const copy = new Uint8Array(typed.buffer.slice(typed.byteOffset, typed.byteOffset + typed.byteLength));
    chunks.push(copy);
    bytes += copy.byteLength;
    const pad = (4 - (bytes % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); bytes += pad; }
    return off;
  };
  // Textures, whole: RGBA8 rows top first, as a canvas reads them (`flipY` says which way up three
  // put them on the GPU). A data texture's own bytes when it has them. Null when there is nothing a
  // canvas can draw and no bytes (a render target).
  const textures = [];
  const textureIndex = new Map();
  const textureOf = (tex) => {
    if (!tex) return null;
    if (textureIndex.has(tex.uuid)) return textureIndex.get(tex.uuid);
    const img = tex.image;
    let width = 0, height = 0, data = null;
    if (img?.data && img.width && img.height && (img.data instanceof Uint8Array || img.data instanceof Uint8ClampedArray)
        && img.data.length === img.width * img.height * 4) {
      width = img.width; height = img.height; data = new Uint8Array(img.data);
    } else if (img && img.width > 0 && (typeof img.getContext === 'function' || img instanceof ImageBitmap || img instanceof HTMLImageElement)) {
      width = img.width; height = img.height;
      try {
        const cv = document.createElement('canvas'); cv.width = width; cv.height = height;
        const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0);
        data = new Uint8Array(cx.getImageData(0, 0, width, height).data.buffer);
      } catch { data = null; }
    }
    if (!data) { textureIndex.set(tex.uuid, null); return null; }
    tex.updateMatrix?.();
    const entry = {
      name: tex.name || '', width, height, offset: push(data),
      srgb: tex.colorSpace === 'srgb', flipY: Boolean(tex.flipY),
      wrapS: tex.wrapS, wrapT: tex.wrapT, nearest: tex.magFilter === 1003,
      matrix: Array.from(tex.matrix?.elements ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]),
    };
    textures.push(entry);
    textureIndex.set(tex.uuid, textures.length - 1);
    return textures.length - 1;
  };
  // A texture's mean colour, linear, read by drawing its image into a 16x16 canvas; null when the
  // image is not something a canvas can draw (a data texture, a render target).
  const meanColor = (tex) => {
    const img = tex.image;
    if (!img || !(img.width > 0) || typeof img.getContext !== 'function' && !(img instanceof ImageBitmap) && !(img instanceof HTMLImageElement)) return null;
    try {
      const cv = document.createElement('canvas'); cv.width = cv.height = 16;
      const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, 16, 16);
      const px = cx.getImageData(0, 0, 16, 16).data;
      const sum = [0, 0, 0]; let wsum = 0;
      for (let i = 0; i < px.length; i += 4) {
        const a = px[i + 3] / 255; wsum += a;
        for (let k = 0; k < 3; k++) sum[k] += a * Math.pow(px[i + k] / 255, 2.2);
      }
      return wsum > 0 ? sum.map((v) => v / wsum) : null;
    } catch { return null; }
  };

  const draws = [];
  const geoIndex = new Map();
  const geometries = [];
  for (const { o, mat, key } of meshes) {
    const g = o.geometry;
    const pos = g.attributes.position;
    let gi = geoIndex.get(g.uuid);
    if (gi === undefined) {
      const n = pos.count;
      const P = new Float32Array(n * 3);
      const N = new Float32Array(n * 3);
      const C = new Float32Array(n * 3).fill(1);
      for (let i = 0; i < n; i++) { P[i * 3] = pos.getX(i); P[i * 3 + 1] = pos.getY(i); P[i * 3 + 2] = pos.getZ(i); }
      const nor = g.attributes.normal;
      if (nor) for (let i = 0; i < n; i++) { N[i * 3] = nor.getX(i); N[i * 3 + 1] = nor.getY(i); N[i * 3 + 2] = nor.getZ(i); }
      else for (let i = 0; i < n; i++) N[i * 3 + 1] = 1;
      const col = g.attributes.color;
      if (col) for (let i = 0; i < n; i++) { C[i * 3] = col.getX(i); C[i * 3 + 1] = col.getY(i); C[i * 3 + 2] = col.getZ(i); }
      let I;
      if (g.index) I = Uint32Array.from(g.index.array);
      else { I = new Uint32Array(n); for (let i = 0; i < n; i++) I[i] = i; }
      const geo = { vertices: n, indices: I.length, position: push(P), normal: push(N), color: push(C), index: push(I) };
      const uvAttr = g.attributes.uv;
      if (uvAttr) {
        const U = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) { U[i * 2] = uvAttr.getX(i); U[i * 2 + 1] = uvAttr.getY(i); }
        geo.uv = push(U);
      }
      // The fare crystal's pie (geometry/diamond.js, geometry/gpumarker.js): its fillXY goes over as
      // the uvs, which it has none of, and pieWall as one float a vertex.
      const fxy = g.attributes.fillXY;
      if (fxy && !uvAttr) {
        const U = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) { U[i * 2] = fxy.getX(i); U[i * 2 + 1] = fxy.getY(i); }
        geo.uv = push(U);
      }
      // A beam band with no uvs of its own (the courier pad's rounded square, geometry/parcelpad.js
      // SWEEP_GEO): its `aAngle` (normalised arc length, 0..2π) goes over as uv.x a turn, which is
      // what the ring's torus carries there and what the renderer's sweep (DrawU 134217728) reads.
      const aa = g.attributes.aAngle;
      if (aa && !uvAttr && !fxy) {
        const U = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) U[i * 2] = aa.getX(i) / (Math.PI * 2);
        geo.uv = push(U);
      }
      // A colour with an alpha (itemSize 4: the race rival's underglow, game/race.js
      // underglowGeometry), whose fourth component three multiplies the opacity by: one float a
      // vertex. Kit only (\`tree\`), so the city's bake and its hash are untouched.
      if (tree && col && col.itemSize === 4) geo.alpha = push(Float32Array.from({ length: n }, (_, i) => col.getW(i)));
      const pw = g.attributes.pieWall;
      if (pw) geo.wall = push(Float32Array.from({ length: n }, (_, i) => pw.getX(i)));
      // The vehicle finishes (util/geo.js `setFinish`): `aFinish`, one float a vertex, which the paint
      // (util/gpupaint.js) indexes its finish tables with; and the building glass's `aPane` (u, v,
      // width, height: city/buildings.js `stampPanes`), four, for the room behind it.
      const af = g.attributes.aFinish;
      if (af) geo.finish = push(Float32Array.from({ length: n }, (_, i) => af.getX(i)));
      const ap = g.attributes.aPane;
      if (ap) {
        const Q = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) { Q[i * 4] = ap.getX(i); Q[i * 4 + 1] = ap.getY(i); Q[i * 4 + 2] = ap.getZ(i); Q[i * 4 + 3] = ap.getW(i); }
        geo.pane = push(Q);
      }
      const am = g.attributes.aMat;
      if (am) {
        const M = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) { M[i * 4] = am.getX(i); M[i * 4 + 1] = am.getY(i); M[i * 4 + 2] = am.getZ(i); M[i * 4 + 3] = am.getW(i); }
        geo.mat = push(M);
        const ids = new Set();
        for (let i = 0; i < n; i++) { ids.add(Math.round(am.getX(i))); ids.add(Math.round(am.getY(i))); }
        ids.delete(0);
        geo.matIds = [...ids].sort((a, b) => a - b);
      }
      gi = geometries.length;
      geometries.push(geo);
      geoIndex.set(g.uuid, gi);
    }
    let c = mat.color ?? { r: 1, g: 1, b: 1 };
    // A texture the app can sample goes over whole; one it cannot (no uvs, nothing a canvas can
    // draw) is folded in as its mean colour rather than drawing as a bare white card.
    const mapIndex = geometries[gi].uv != null ? textureOf(mat.map) : null;
    const mean = mapIndex == null && mat.map && meanColor(mat.map);
    const alphaIndex = geometries[gi].uv != null ? textureOf(mat.alphaMap) : null;
    if (mean) c = { r: c.r * mean[0], g: c.g * mean[1], b: c.b * mean[2] };
    const proc = Boolean(mat.surfaces?.some((x) => String(x.key).startsWith('procmat')));
    const draw = {
      name: o.name || o.parent?.name || '',
      top: topName(o),
      key,
      material: mat.type,
      geometry: gi,
      world: Array.from(o.matrixWorld.elements),
      color: [c.r, c.g, c.b],
      emissive: mat.emissive ? [mat.emissive.r * (mat.emissiveIntensity ?? 1), mat.emissive.g * (mat.emissiveIntensity ?? 1), mat.emissive.b * (mat.emissiveIntensity ?? 1)] : [0, 0, 0],
      opacity: mat.opacity ?? 1,
      bloom: bloomOf(o),
      bloomBase: bloomBaseOf(o),
      transparent: Boolean(mat.transparent),
      lit: !mat.isMeshBasicMaterial && !mat.isMeshBasicNodeMaterial,
      cast: Boolean(o.castShadow),
      receive: Boolean(o.receiveShadow),
      doubleSided: mat.side === 2,
      side: mat.side ?? 0,
      // The painterly kind a material was tagged with (main.js): 2 is the ground, which wears the paving.
      brush: mat.userData?.brush ?? 0,
      // Which faces go into the sun's map: a prop material answers the WebGL rule (util/gpumaterial.js).
      shadowSide: mat.shadowSide ?? mat.side ?? 0,
      depthWrite: mat.depthWrite !== false,
      renderOrder: o.renderOrder ?? 0,
      instances: 0,
      // The uber layer, and whether occlusion may darken it (util/gpumaterial.js `aoShare`).
      proc,
      procIds: proc && geometries[gi].matIds ? geometries[gi].matIds : [],
      ao: Boolean(mat.isNodeMaterial && /^Prop(Lambert|Phong)NodeMaterial$/.test(mat.type) && mat.userData?.ao !== false),
      shininess: mat.shininess ?? 0,
      specular: mat.specular ? [mat.specular.r, mat.specular.g, mat.specular.b] : [0, 0, 0],
      fog: mat.fog !== false,
      textured: Boolean(mean),
      // The textures themselves, for a mesh the app can sample (`textures` in the header); the
      // mean colour above stays as the fallback where it cannot.
      map: mapIndex,
      alphaMap: alphaIndex,
      // The paint (`propMaterial({ gloss })`, util/geo.js `glossShape`): where its bent normals are
      // centred, this material's share of the reflection, and whether it is glass with a room.
      gloss: mat.gloss ? {
        amount: mat.gloss.amount, mirror: mat.gloss.mirror, room: Boolean(mat.gloss.room),
        centre: mat.gloss.centre.toArray(), invHalf: mat.gloss.invHalf.toArray(),
      } : null,
      // A body of water (city/riverwater.js `userData.water`): its kind and, still water, its outline.
      water: mat.userData?.water ? { ...mat.userData.water, state: undefined } : null,
      // The pie's fill shader (gpumarker.js `fillNodesOn`): the app draws it itself (flag 65536).
      pie: Boolean(mat.userData?.fill && geometries[gi].wall != null),
      alphaTest: mat.alphaTest ?? 0,
      // The mirror ball's shader reads its tiles' colour itself, so its material says it has none. The app
      // paints each tile by rewriting that colour and has to be told to draw it, or the ball is plain white.
      vertexColors: Boolean(mat.vertexColors) || o.name === 'taxi-part-disco-ball',
      // Drawn for its cost but not its look: a stencil-only mask (the ghost outlines), or a blended
      // effect whose alpha or shape comes from a shader of its own (rain, shafts, a patched
      // material like the manhole steam, which billboards its puffs in the vertex shader) that the
      // app cannot draw yet. The app draws these at alpha 0.
      hidden: mat.colorWrite === false || (!(mat.userData?.fill && geometries[gi].wall != null) && (Boolean(mat.transparent) && Boolean((mat.map && mapIndex == null) || (mat.alphaMap && alphaIndex == null) || mat.isShaderMaterial || Object.hasOwn(mat, 'onBeforeCompile')
        || (mat.isNodeMaterial && (mat.fragmentNode || mat.colorNode || mat.opacityNode || mat.outputNode || mat.positionNode || mat.vertexNode))))),
    };
    if (o.isInstancedMesh) {
      draw.instances = o.count;
      draw.instanceMatrix = push(Float32Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)));
      if (o.instanceColor) draw.instanceColor = push(Float32Array.from(o.instanceColor.array.subarray(0, o.count * 3)));
    }
    if (tree) {
      draw.node = nodeIndex.get(o);
      draw.instanced = Boolean(o.isInstancedMesh);
      draw.capacity = o.isInstancedMesh ? o.instanceMatrix.count : 0;
      draw.matVisible = mat.visible !== false;
      draw.blending = mat.blending ?? 1;
      draw.depthTest = mat.depthTest !== false;
      // The seen-through outlines (geometry/ghostoutline.js): 1 stamps the stencil where it draws,
      // 2 draws only where the stencil is clear. 519 is AlwaysStencilFunc; 6 is GreaterDepth.
      if (mat.stencilWrite) draw.stencil = mat.stencilFunc === 519 ? 1 : 2;
      if (mat.colorWrite === false) draw.colorWrite = false;
      if (mat.depthFunc === 6) draw.depthGreater = true;
      // Out of the snow's cover (util/gpumaterial.js `snowy`): the rink's ice, the holiday greenery,
      // the Santa hat. Kit only, so the city's bake and its hash are untouched.
      if (mat.userData?.snow === false) draw.snow = false;
      nodes[draw.node].draw = draws.length;
    }
    draws.push(draw);
  }

  camera.updateMatrixWorld(true);
  const sunCam = sun?.shadow?.camera;
  // The WebGPU renderer places its own copy of the shadow camera, so this one can still be sitting
  // at the origin: put it where three's shadow pass would (LightShadow.updateMatrices).
  // Its projection too: three only refreshes that when it allocates the map, and under WebGPU the
  // maps are the split shadow's clones (game/splitshadow.js), so the sun's own camera still holds
  // three's default 10-unit frustum.
  sunCam?.updateProjectionMatrix();
  if (sun?.shadow?.updateMatrices) sun.shadow.updateMatrices(sun);
  sunCam?.updateMatrixWorld(true);
  let hemi = null;
  scene.traverse((o) => { if (o.isHemisphereLight && !hemi) hemi = o; });
  const header = {
    version: 3,
    seed: window.__taxi.seed,
    runSeed: window.__taxi.runSeed,
    station: window.__taxi.station?.() ?? null,
    viewport: [innerWidth, innerHeight],
    pixelRatio: devicePixelRatio,
    camera: {
      view: Array.from(camera.matrixWorldInverse.elements),
      projection: Array.from(camera.projectionMatrix.elements),
      near: camera.near, far: camera.far, zoom: camera.zoom,
      position: camera.position.toArray(),
    },
    sun: sun && {
      direction: sun.position.clone().sub(sun.target.position).normalize().toArray(),
      color: [sun.color.r * sun.intensity, sun.color.g * sun.intensity, sun.color.b * sun.intensity],
      shadowView: sunCam && Array.from(sunCam.matrixWorldInverse.elements),
      shadowProjection: sunCam && Array.from(sunCam.projectionMatrix.elements),
      mapSize: sun.shadow.mapSize.x,
    },
    hemi: hemi && {
      sky: [hemi.color.r * hemi.intensity, hemi.color.g * hemi.intensity, hemi.color.b * hemi.intensity],
      ground: [hemi.groundColor.r * hemi.intensity, hemi.groundColor.g * hemi.intensity, hemi.groundColor.b * hemi.intensity],
    },
    geometries,
    textures,
    draws,
    nodes: tree ? nodes : undefined,
    skipped,
    renderer: window.__taxi.renderer,
    proc: look?.proc ?? null,
    ao: look?.ao ?? null,
    look: null,
  };
  if (look?.look) {
    const { grade, ...rest } = look.look;
    header.look = { ...rest, grade: { uniform: grade.uniform, size: grade.size, dataType: grade.dataType } };
    if (grade.data) {
      // To RGBA float: the LUT may be RGB or RGBA, bytes or floats.
      const n = grade.size ** 3;
      const ch = grade.data.length / n;
      // Bytes, half floats (three's HalfFloatType arrives as the raw Uint16 bits) or floats.
      const half = (h) => {
        const e = (h >> 10) & 31, m = h & 1023, sign = h & 32768 ? -1 : 1;
        if (e === 0) return sign * 2 ** -14 * (m / 1024);
        if (e === 31) return m ? NaN : sign * Infinity;
        return sign * 2 ** (e - 15) * (1 + m / 1024);
      };
      const read = grade.dataType === 'Uint8Array' ? (v) => v / 255 : grade.dataType === 'Uint16Array' ? half : (v) => v;
      const out = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) out[i * 4 + k] = k < ch ? read(grade.data[i * ch + k]) : 1;
      header.look.grade.lut = push(out);
    }
  }
  const blob = new Uint8Array(bytes);
  let at = 0;
  for (const c of chunks) { blob.set(c, at); at += c.byteLength; }
  // Strings survive page.evaluate; typed arrays don't, cheaply.
  let bin = '';
  for (let i = 0; i < blob.length; i += 0x8000) bin += String.fromCharCode.apply(null, blob.subarray(i, i + 0x8000));
  return { header, blob: btoa(bin), still: stillPromise ? await stillPromise : null };
}
/* eslint-enable no-undef */

/**
 * Copies subtrees of other dumps into `dump` (header and blob as `dumpScene` returns them),
 * under a new top-level group `name` (hidden unless `visible`): their nodes, their draws, and
 * only the bytes those draws read. Answers how many draws went in. tools/kit.mjs grafts the other
 * cities with it; tools/kitgraft.mjs grafts a new feature's nodes into the committed kit.
 */
export function graft(dump, parts, name, { visible = false } = {}) {
  const h = dump.header;
  const chunks = [dump.blob];
  let size = chunks[0].length;
  const put = (buf) => {
    const at = size;
    chunks.push(buf);
    size += buf.length;
    const pad = (4 - (size % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
    return at;
  };
  const group = h.nodes.length;
  h.nodes.push({ name, type: 'Group', parent: -1, position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1],
    visible, renderOrder: 0, draw: null, baked: false });
  let added = 0;
  for (const { header: sh, blob, root } of parts) {
    const geoMap = new Map();
    const texMap = new Map();
    const copy = (off, bytes) => put(Buffer.from(blob.subarray(off, off + bytes)));
    const geometry = (gi) => {
      if (geoMap.has(gi)) return geoMap.get(gi);
      const g = sh.geometries[gi];
      const n = g.vertices;
      const out = { ...g, position: copy(g.position, n * 12), normal: copy(g.normal, n * 12), color: copy(g.color, n * 12),
        index: copy(g.index, g.indices * 4) };
      if (g.uv != null) out.uv = copy(g.uv, n * 8);
      if (g.wall != null) out.wall = copy(g.wall, n * 4);
      if (g.mat != null) out.mat = copy(g.mat, n * 16);
      // An offset left out here still points into the part's own blob, and the app reads whatever is there:
      // the garage's lift and tool chest came out in stripes for want of `finish`.
      if (g.finish != null) out.finish = copy(g.finish, n * 4);
      if (g.alpha != null) out.alpha = copy(g.alpha, n * 4);
      if (g.pane != null) out.pane = copy(g.pane, n * 16);
      geoMap.set(gi, h.geometries.length);
      h.geometries.push(out);
      return h.geometries.length - 1;
    };
    const texture = (ti) => {
      if (ti == null) return ti;
      if (texMap.has(ti)) return texMap.get(ti);
      const t = sh.textures[ti];
      h.textures.push({ ...t, offset: copy(t.offset, t.width * t.height * 4) });
      texMap.set(ti, h.textures.length - 1);
      return h.textures.length - 1;
    };
    // Nodes are in traversal order, a parent before its children, so one pass maps the subtree.
    const nodeMap = new Map([[root, -2]]);
    sh.nodes.forEach((n, i) => {
      if (i !== root && !nodeMap.has(n.parent)) return;
      const at = h.nodes.length;
      nodeMap.set(i, at);
      const node = { ...n, parent: i === root ? group : nodeMap.get(n.parent), draw: null };
      h.nodes.push(node);
      if (n.draw == null || n.baked) return;
      const d = sh.draws[n.draw];
      const draw = { ...d, top: name, node: at, geometry: geometry(d.geometry), map: texture(d.map), alphaMap: texture(d.alphaMap) };
      if (d.instanceMatrix != null) draw.instanceMatrix = copy(d.instanceMatrix, d.instances * 64);
      if (d.instanceColor != null) draw.instanceColor = copy(d.instanceColor, d.instances * 12);
      node.draw = h.draws.length;
      h.draws.push(draw);
      added += 1;
    });
  }
  dump.blob = Buffer.concat(chunks, size);
  return added;
}

/**
 * Rewrites the subtree `name` of `dump` (top-level, or a part on the taxi if only one node has the name) in place from `part` (`{ header, blob, root }`, as
 * `graft` takes): every node's transform and every draw's geometry and material. The nodes keep their indices, so
 * what finds them by name or position in the tree finds them still. A mesh the game has gained is added at
 * the end, under the same parent. Throws unless the kit's nodes are all still there, those of one name in the same order. The old geometries stay in the file, drawn by nothing, until the next
 * full bake. `worn`: a part just taken off the taxi, which leaves it at a scale of 0, so the kit's own scales and places
 * stand. Answers how many draws were rewritten.
 */
export function swapSubtree(dump, part, name, { worn = false } = {}) {
  const h = dump.header;
  const under = (nodes, root) => {
    const seen = new Set([root]);
    nodes.forEach((n, i) => { if (seen.has(n.parent)) seen.add(i); });
    return [...seen].sort((a, b) => a - b);
  };
  let at = h.nodes.findIndex((n) => n.parent === -1 && n.name === name);
  if (at < 0) {
    const named = h.nodes.flatMap((n, i) => (n.name === name ? [i] : []));
    if (named.length !== 1) throw new Error(`the kit has ${named.length || 'no'} nodes called ${name}`);
    [at] = named;
  }
  const olds = under(h.nodes, at);
  const news = under(part.header.nodes, part.root);
  const shape = (n) => `${n.name}/${n.type}/${n.draw != null}`;
  const inKit = new Map();             // the part's node -> the kit's
  const left = new Set(olds);
  let odd = false;
  for (const i of news) {
    const n = part.header.nodes[i];
    const old = [...left].find((o) => shape(h.nodes[o]) === shape(n) && (i === part.root || h.nodes[o].parent === inKit.get(n.parent)));
    if (old !== undefined) { inKit.set(i, old); left.delete(old); } else if (n.type !== 'Mesh' && !worn) odd = true;
  }
  if (worn) {
    for (const o of left) {
      if (h.nodes[o].type !== 'Mesh') odd = true;
      Object.assign(h.nodes[o], { name: `retired-${h.nodes[o].name}`, visible: false });
    }
    left.clear();
  }
  if (left.size || odd) throw new Error(`${name}: the kit's nodes and the game's differ, re-bake instead`);
  // Graft the new one in, take its geometries and drop its nodes and draws again.
  const nodes = h.nodes.length;
  const draws = h.draws.length;
  const drawn = graft(dump, [part], 'swap', { visible: true });
  const grafted = h.nodes.splice(nodes);
  const fresh = h.draws.splice(draws);
  news.forEach((id, k) => {
    const src = grafted[k + 1];      // past the graft's own group
    if (!inKit.has(id)) {
      const parent = inKit.get(part.header.nodes[id].parent);
      const node = { ...src, parent, draw: null };
      if (src.draw != null) {
        node.draw = h.draws.length;
        h.draws.push({ ...fresh[src.draw - draws], top: h.draws.find((d) => olds.includes(d.node)).top, node: h.nodes.length });
      }
      inKit.set(id, h.nodes.length);
      h.nodes.push(node);
      return;
    }
    const node = h.nodes[inKit.get(id)];
    Object.assign(node, { position: src.position, quaternion: src.quaternion, scale: worn ? node.scale : src.scale });
    // The taxi's shell says where its rear wheels start, and the app folds away everything after that.
    if (src.bodyCount != null) node.bodyCount = src.bodyCount;
    if (node.draw == null) return;
    const d = fresh[src.draw - draws];
    // All of the new draw but where it hangs: the look can change as well as the shape.
    const old = h.draws[node.draw];
    h.draws[node.draw] = { ...d, top: old.top, node: old.node, ...(worn ? { world: old.world } : {}) };
  });
  return drawn;
}

/**
 * Takes the subtree `name` out of the kit, with its draws and the graft group it hung in if that leaves it
 * empty, for one whose tree has changed (`swapSubtree` wants the same tree). `compact` cuts its geometry.
 */
export function dropSubtree(dump, name) {
  const h = dump.header;
  const at = h.nodes.flatMap((n, i) => (n.name === name ? [i] : []));
  if (at.length !== 1) throw new Error(`the kit has ${at.length || 'no'} nodes called ${name}`);
  let [root] = at;
  const group = h.nodes[root].parent;
  if (h.nodes[group]?.name.startsWith('graft-') && h.nodes.filter((n) => n.parent === group).length === 1) root = group;
  const gone = new Set([root]);
  h.nodes.forEach((n, i) => { if (gone.has(n.parent)) gone.add(i); });
  const map = (list, out) => { let k = 0; return list.map((x, i) => (out(x, i) ? -1 : k++)); };
  const nodeAt = map(h.nodes, (n, i) => gone.has(i));
  const drawAt = map(h.draws, (d) => gone.has(d.node));
  h.nodes = h.nodes.filter((n, i) => !gone.has(i));
  h.draws = h.draws.filter((d) => !gone.has(d.node));
  for (const n of h.nodes) {
    if (n.parent >= 0) n.parent = nodeAt[n.parent];
    if (n.draw != null) n.draw = drawAt[n.draw];
  }
  for (const d of h.draws) d.node = nodeAt[d.node];
}

/** Writes an RRSC file. Returns the sha256 of what was written. */
const GEOMETRY_BYTES = { position: 12, normal: 12, color: 12, uv: 8, wall: 4, mat: 16, finish: 4, alpha: 4, pane: 16 };

/**
 * Cuts the geometries no draw uses any more out of the blob: every part grafted over (`swapSubtree`) leaves its old
 * one behind, and the kit is 6 MB short of the largest file GitHub takes. The geometries keep their numbers, empty.
 */
export function compact(dump, { merge = null } = {}) {
  const h = dump.header;
  const fields = (g) => [...Object.entries(GEOMETRY_BYTES).map(([k, n]) => [k, n * g.vertices]), ['index', 4 * g.indices]].filter(([k]) => g[k] != null);
  // Two geometries with the same bytes are one: the three police cruisers each build their own copy of one car,
  // and a graft writes all three. A draw of a later copy is pointed at the first, and the copy is cut as unused.
  // Only among the draws `merge` passes (a graft names its own): the app bends some geometries itself, by draw.
  const first = new Map();
  h.geometries.forEach((g, i) => {
    if (!merge || !g.vertices || !h.draws.some((d) => d.geometry === i) || !h.draws.every((d) => d.geometry !== i || merge(d))) return;
    const hash = createHash('sha256');
    const names = fields(g).map(([k]) => k);
    hash.update(JSON.stringify({ ...g, ...Object.fromEntries(names.map((k) => [k, true])) }));
    for (const [k, n] of fields(g)) hash.update(dump.blob.subarray(g[k], g[k] + n));
    const key = hash.digest('hex');
    if (!first.has(key)) { first.set(key, i); return; }
    for (const d of h.draws) if (d.geometry === i) d.geometry = first.get(key);
  });
  const used = new Set(h.draws.map((d) => d.geometry));
  // A graft from before `finish` was copied points at bytes that are not its own, so what a live one reads stays.
  const live = h.geometries.flatMap((g, i) => (used.has(i) ? fields(g).map(([k, n]) => [g[k], g[k] + n]) : []));
  const holes = h.geometries.flatMap((g, i) => (used.has(i) ? [] : fields(g).map(([k, n]) => [g[k], g[k] + n + ((4 - (n % 4)) % 4)])))
    .filter(([a, b]) => b > a && !live.some(([c, d]) => a < d && c < b)).sort((a, b) => a[0] - b[0]);
  // Everything else in the header that points into the blob.
  const others = [...h.textures.map((t) => [t, 'offset']), ...h.draws.flatMap((d) => ['instanceMatrix', 'instanceColor'].filter((k) => d[k] != null).map((k) => [d, k])),
    [h.look?.grade, 'lut'], [h.look?.roadPaint, 'offset'], [h.look?.water?.uniforms, 'uWaterShore']].filter(([o, k]) => typeof o?.[k] === 'number');
  const known = new Set(others.map(([o, k]) => o[k]));
  for (const g of h.geometries) for (const [k] of fields(g)) known.add(g[k]);
  const check = (v, at) => {
    if (typeof v === 'number') {
      if (Number.isInteger(v) && v > 3e5 && !known.has(v)) throw new Error(`compact: ${at} may be an offset it does not know`);
    } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) check(x, `${at}.${k}`);
  };
  check({ ...h, nodes: null }, 'header');
  const chunks = [];
  const cuts = [];
  let at = 0;
  let gone = 0;
  for (const [a, b] of holes) {
    if (a < at) throw new Error('compact: two geometries share their bytes');
    chunks.push(dump.blob.subarray(at, a));
    gone += b - a;
    cuts.push([a, b, gone]);
    at = b;
  }
  chunks.push(dump.blob.subarray(at));
  const move = (o, k) => {
    const from = o[k];
    let less = 0;
    for (const [a, b, n] of cuts) { if (a >= from) break; if (from < b) throw new Error('compact: something still in use lies in a hole'); less = n; }
    o[k] = from - less;
  };
  h.geometries.forEach((g, i) => {
    if (used.has(i)) for (const [k] of fields(g)) move(g, k);
    // Every field the app's decoder insists on, had it or not: it refuses the whole file over one that is missing.
    else { for (const [k] of fields(g)) g[k] = 0; Object.assign(g, { vertices: 0, indices: 0, position: 0, normal: 0, color: 0, index: 0 }); }
  });
  for (const [o, k] of others) move(o, k);
  dump.blob = Buffer.concat(chunks);
  return gone;
}

export async function writeRRSC(path, header, blob) {
  const json = Buffer.from(JSON.stringify(header));
  const pad = (4 - (json.length % 4)) % 4;
  const head = Buffer.alloc(12);
  head.write('RRSC', 0, 'ascii');
  head.writeUInt32LE(header.version ?? VERSION, 4);
  head.writeUInt32LE(json.length + pad, 8);
  const bytes = Buffer.concat([head, json, Buffer.alloc(pad, 0x20), blob]);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  return createHash('sha256').update(bytes).digest('hex');
}

/** Reads an RRSC file back: `{ version, header, blob }`, the blob a Buffer. */
export async function readRRSC(path) {
  const bytes = await readFile(path);
  if (bytes.toString('ascii', 0, 4) !== 'RRSC') throw new Error(`${path}: not an RRSC file`);
  const version = bytes.readUInt32LE(4);
  const jsonBytes = bytes.readUInt32LE(8);
  const header = JSON.parse(bytes.toString('utf8', 12, 12 + jsonBytes));
  return { version, header, blob: bytes.subarray(12 + jsonBytes), sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** Triangles a header draws, instances counted. */
export function triangles(h) {
  return h.draws.reduce((s, d) => s + (h.geometries[d.geometry].indices / 3) * Math.max(1, d.instances), 0);
}

/** Saves a data-URL PNG. */
export async function writeDataUrl(path, url) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, Buffer.from(url.split(',')[1], 'base64'));
}
