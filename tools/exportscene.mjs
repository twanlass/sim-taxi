/**
 * Export the built city as a flat binary scene for the native Metal spike (native/MetalSpike).
 *
 *   npm run dev &   # or any server for the game
 *   node tools/exportscene.mjs --url http://localhost:5173 --seed 7 --out native/MetalSpike/scene.bin
 *
 * **Why.** The question the spike answers is "does native Metal draw *this* frame for much less GPU
 * time than WebGPU-in-WKWebView does?", so it has to draw the real city: the same triangles, the
 * same number of draws, the same camera and sun. It does not have to draw the same *shading* — the
 * spike uses one lean lit + shadowed shader on purpose, which is the other half of what it measures
 * (how much of the cost is three's node shaders rather than the GPU work itself).
 *
 * What is exported: every visible Mesh / InstancedMesh in the scene, one draw each, geometry in its
 * own local space plus a world matrix (and instance matrices + colours), so the draw count matches
 * the game's. Colour is the material's base colour times any vertex colour. Flags carry
 * castShadow / receiveShadow / transparent. Skinned, line and point objects are skipped — they are a
 * handful of draws and the spike does not need to animate.
 *
 * Format (little-endian), read by Scene.swift:
 *   "RRSC" u32 version, u32 jsonBytes, json (header), pad to 4, then the blob the header's byte
 *   offsets point into. The header lists draws, the camera (view + projection, column-major) and
 *   the sun (direction + shadow camera view/projection).
 *
 * Version 2 adds what the game's own shading needs, and only adds (a v1 reader skips it):
 *   - a geometry's `mat`: the uber shader's `aMat` (top id, side id, seed, scale) per vertex, 4 floats;
 *   - a draw's `proc` (its material wears the uber layer, city/procmat.js), `procIds` (the ids its
 *     geometry carries, which is what the game compiles per mesh) and `ao` (it writes `aoShare`, so
 *     ambient occlusion may darken it: a prop material without `ao: false`) and `hidden` (drawn for
 *     its cost only: a stencil mask, or a blended effect with a shader of its own);
 *   - the header's `proc` (procState(): every lever, the tints, the bloom palette, lite or not),
 *     `ao` (the estimator's constants, game/ssao.js + game/gpuframe.js) and the camera's near/far.
 *   The matrices are whatever three holds: under WebGPU the main camera's projection already puts z
 *   in [0, 1] and the shadow camera's still in [-1, 1], so a reader checks each (Renderer.swift).
 *
 * `--gpu` exports from the WebGPU renderer (SwiftShader, drawn offscreen) instead of WebGL, which is
 * the scene the phone actually builds — the uber layer and the flower mounds are WebGPU only — and
 * `--still <png>` saves that renderer's own picture of the same frame, for a side-by-side.
 */

import { createRequire } from 'node:module';
// Playwright is not a project dependency; the cloud boxes and the Mac each have it installed globally.
const { chromium } = createRequire(import.meta.url)('playwright');
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const base = arg('url', 'http://localhost:5173');
const seed = arg('seed', '7');
const out = arg('out', 'native/MetalSpike/scene.bin');
// Landscape phone, Joystick view: the frame Tyler measures perf in.
const width = Number(arg('width', '852'));
const height = Number(arg('height', '393'));
const gpu = process.argv.includes('--gpu');
const still = arg('still', '');
// The phone's tier: lite patterns (a touch screen picks it; headless has a mouse) and no MSAA.
const query = `?seed=${seed}&run=1&title=off&intro=classic&tutorial=off&crt=off&${gpu ? 'matlite=on&msaa=off&governor=off' : 'renderer=classic'}&holiday=off&people=classic&${arg('query', '')}`;

const browser = await chromium.launch({ args: gpu
  ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader']
  : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width, height } });
// A headless page cannot present WebGPU; game/gpucapture.js draws into a target instead.
if (gpu) await page.addInitScript(() => { window.__gpuOffscreen = true; });
page.on('pageerror', (e) => console.error('[page]', e.message));
await page.goto(base + '/' + query);
await page.waitForFunction(() => window.__taxi?.scene, null, { timeout: 180000 });
// Let the entrance wave and the first traffic settle into place.
await page.waitForTimeout(Number(arg('settle', gpu ? '15000' : '4000')));
const proc = await page.evaluate(async () => {
  try { return (await import('/src/city/procmat.js')).procState(); } catch (e) { return { error: String(e) }; }
});
const aoConst = await page.evaluate(async () => {
  const s = await import('/src/game/ssao.js');
  const f = await import('/src/game/gpuframe.js');
  return { ringTight: s.RING_TIGHT, ringBroad: s.RING_BROAD, falloff: s.FALLOFF, maxDepthDiff: s.MAX_DEPTH_DIFF,
    strength: f.STRENGTH, minTexels: 1, maxTexels: 6, half: true };
});

const result = await page.evaluate(async ({ proc, aoConst, wantStill }) => {
  // The still is read back from the frame last drawn, and the dump is taken in the same task, so
  // the two are one frame: nothing moves between them.
  const stillPromise = wantStill ? (window.__taxi.gpuCapture?.() ?? Promise.resolve(document.querySelector('canvas').toDataURL('image/png'))) : null;
  const { scene } = window.__taxi;
  scene.updateMatrixWorld(true);
  let camera = null;
  let sun = null;
  scene.traverse((o) => {
    if (o.isDirectionalLight && o.castShadow && !sun) sun = o;
  });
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

  const visibleChain = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const draws = [];
  const skipped = {};
  const geoCache = new Map();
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
  scene.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || !visibleChain(o)) return;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!mat || mat.visible === false) { skipped.invisibleMat = (skipped.invisibleMat ?? 0) + 1; return; }
    const g = o.geometry;
    const pos = g.attributes.position;
    if (!pos || pos.count === 0) return;
    if (o.isInstancedMesh && o.count === 0) return;
    let geo = geoCache.get(g.uuid);
    if (!geo) {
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
      geo = { vertices: n, indices: I.length, position: push(P), normal: push(N), color: push(C), index: push(I) };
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
      geoCache.set(g.uuid, geo);
    }
    let c = mat.color ?? { r: 1, g: 1, b: 1 };
    // The spike draws no textures, so a textured surface (a billboard poster, the graffiti) gets its
    // texture's mean colour multiplied in rather than drawing as a bare white card.
    const mean = mat.map && meanColor(mat.map);
    if (mean) c = { r: c.r * mean[0], g: c.g * mean[1], b: c.b * mean[2] };
    const draw = {
      name: o.name || o.parent?.name || '',
      geometry: [...geoCache.keys()].indexOf(g.uuid),
      world: Array.from(o.matrixWorld.elements),
      color: [c.r, c.g, c.b],
      emissive: mat.emissive ? [mat.emissive.r, mat.emissive.g, mat.emissive.b] : [0, 0, 0],
      opacity: mat.opacity ?? 1,
      transparent: Boolean(mat.transparent),
      lit: !mat.isMeshBasicMaterial,
      cast: Boolean(o.castShadow),
      receive: Boolean(o.receiveShadow),
      doubleSided: mat.side === 2,
      instances: 0,
      // v2: the uber layer, and whether occlusion may darken it (util/gpumaterial.js `aoShare`).
      proc: Boolean(mat.surfaces?.some((x) => String(x.key).startsWith('procmat'))),
      ao: Boolean(mat.isNodeMaterial && /^Prop(Lambert|Phong)NodeMaterial$/.test(mat.type) && mat.userData?.ao !== false),
      textured: Boolean(mean),
      // Drawn for its cost but not its look: a stencil-only mask (the ghost outlines), or a blended
      // effect whose alpha or shape comes from a shader of its own (rain, shafts, a patched material like
      // the manhole steam, which billboards its puffs in the vertex shader) that the spike's one
      // shader cannot reproduce. The spike draws these at alpha 0.
      hidden: mat.colorWrite === false || (Boolean(mat.transparent) && Boolean(mat.map || mat.alphaMap || mat.isShaderMaterial || Object.hasOwn(mat, 'onBeforeCompile')
        || (mat.isNodeMaterial && (mat.fragmentNode || mat.colorNode || mat.opacityNode || mat.outputNode || mat.positionNode || mat.vertexNode)))),
    };
    if (o.isInstancedMesh) {
      draw.instances = o.count;

      draw.instanceMatrix = push(Float32Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)));
      if (o.instanceColor) draw.instanceColor = push(Float32Array.from(o.instanceColor.array.subarray(0, o.count * 3)));
    }
    draws.push(draw);
  });
  const geometries = [...geoCache.values()];

  camera.updateMatrixWorld(true);
  const sunCam = sun?.shadow?.camera;
  // The WebGPU renderer places its own copy of the shadow camera, so this one can still be sitting
  // at the origin: put it where three's shadow pass would (LightShadow.updateMatrices).
  if (sun?.shadow?.updateMatrices) sun.shadow.updateMatrices(sun);
  sunCam?.updateMatrixWorld(true);
  for (const d of draws) {
    const g = geometries[d.geometry];
    d.procIds = d.proc && g.matIds ? g.matIds : [];
  }
  const header = {
    version: 2,
    seed: new URLSearchParams(location.search).get('seed'),
    viewport: [innerWidth, innerHeight],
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
    geometries,
    draws,
    skipped,
    renderer: window.__taxi.renderer,
    proc,
    ao: aoConst,
  };
  const blob = new Uint8Array(bytes);
  let at = 0;
  for (const c of chunks) { blob.set(c, at); at += c.byteLength; }
  // Strings survive page.evaluate; typed arrays don't, cheaply.
  let bin = '';
  for (let i = 0; i < blob.length; i += 0x8000) bin += String.fromCharCode.apply(null, blob.subarray(i, i + 0x8000));
  return { header, blob: btoa(bin), still: stillPromise ? await stillPromise : null };
}, { proc, aoConst, wantStill: Boolean(still) });
const stillUrl = result.still;
await browser.close();

const json = Buffer.from(JSON.stringify(result.header));
const pad = (4 - (json.length % 4)) % 4;
const head = Buffer.alloc(12);
head.write('RRSC', 0, 'ascii');
head.writeUInt32LE(2, 4);
head.writeUInt32LE(json.length + pad, 8);
const blob = Buffer.from(result.blob, 'base64');
await mkdir(dirname(out), { recursive: true });
await writeFile(out, Buffer.concat([head, json, Buffer.alloc(pad, 0x20), blob]));

if (stillUrl) {
  await writeFile(still, Buffer.from(stillUrl.split(',')[1], 'base64'));
  console.log(`${still}: the web renderer's own frame`);
}
const h = result.header;
const tris = h.draws.reduce((s, d) => s + (h.geometries[d.geometry].indices / 3) * Math.max(1, d.instances), 0);
console.log(`${out}: ${h.draws.length} draws, ${h.geometries.length} geometries, ${(tris / 1e3).toFixed(0)}k triangles, ` +
  `${(blob.length / 1e6).toFixed(1)} MB, sun ${h.sun ? 'yes' : 'MISSING'}, skipped ${JSON.stringify(h.skipped)}; ` +
  `${h.renderer}, ${h.draws.filter((d) => d.proc).length} uber draws, ${h.draws.filter((d) => d.ao).length} AO receivers, proc ${h.proc?.error ?? (h.proc?.lite ? 'lite' : 'full')}`);
