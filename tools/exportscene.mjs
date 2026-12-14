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
 *   "RRSC" u32 version=1, u32 jsonBytes, json (header), pad to 4, then the blob the header's byte
 *   offsets point into. The header lists draws, the camera (view + projection, column-major) and
 *   the sun (direction + shadow camera view/projection).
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
const query = `?seed=${seed}&run=1&title=off&intro=classic&tutorial=off&renderer=classic&crt=off&${arg('query', '')}`;

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width, height } });
page.on('pageerror', (e) => console.error('[page]', e.message));
await page.goto(base + '/' + query);
await page.waitForFunction(() => window.__taxi?.scene, null, { timeout: 180000 });
// Let the entrance wave and the first traffic settle into place.
await page.waitForTimeout(4000);

const result = await page.evaluate(() => {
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
      geoCache.set(g.uuid, geo);
    }
    const c = mat.color ?? { r: 1, g: 1, b: 1 };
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
  sunCam?.updateMatrixWorld(true);
  const header = {
    version: 1,
    seed: new URLSearchParams(location.search).get('seed'),
    viewport: [innerWidth, innerHeight],
    camera: {
      view: Array.from(camera.matrixWorldInverse.elements),
      projection: Array.from(camera.projectionMatrix.elements),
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
  };
  const blob = new Uint8Array(bytes);
  let at = 0;
  for (const c of chunks) { blob.set(c, at); at += c.byteLength; }
  // Strings survive page.evaluate; typed arrays don't, cheaply.
  let bin = '';
  for (let i = 0; i < blob.length; i += 0x8000) bin += String.fromCharCode.apply(null, blob.subarray(i, i + 0x8000));
  return { header, blob: btoa(bin) };
});
await browser.close();

const json = Buffer.from(JSON.stringify(result.header));
const pad = (4 - (json.length % 4)) % 4;
const head = Buffer.alloc(12);
head.write('RRSC', 0, 'ascii');
head.writeUInt32LE(1, 4);
head.writeUInt32LE(json.length + pad, 8);
const blob = Buffer.from(result.blob, 'base64');
await mkdir(dirname(out), { recursive: true });
await writeFile(out, Buffer.concat([head, json, Buffer.alloc(pad, 0x20), blob]));

const h = result.header;
const tris = h.draws.reduce((s, d) => s + (h.geometries[d.geometry].indices / 3) * Math.max(1, d.instances), 0);
console.log(`${out}: ${h.draws.length} draws, ${h.geometries.length} geometries, ${(tris / 1e3).toFixed(0)}k triangles, ` +
  `${(blob.length / 1e6).toFixed(1)} MB, sun ${h.sun ? 'yes' : 'MISSING'}, skipped ${JSON.stringify(h.skipped)}`);
