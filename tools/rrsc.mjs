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

/** Opens the game under the WebGPU renderer (SwiftShader, drawn offscreen) or WebGL. */
export async function openGame({ base, query, width = 852, height = 393, dpr = 1, gpu = true }) {
  // Required here rather than at the top, so the readers in this file work without a browser.
  // Playwright is not a project dependency; the cloud boxes and the Mac each have it installed globally.
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({ args: gpu
    ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader']
    : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
  // A headless page cannot present WebGPU; game/gpucapture.js draws into a target instead.
  if (gpu) await page.addInitScript(() => { window.__gpuOffscreen = true; });
  page.on('pageerror', (e) => console.error('[page]', e.message));
  await page.goto(base.replace(/\/$/, '') + '/' + query);
  await page.waitForFunction(() => window.__taxi?.scene, null, { timeout: 240000 });
  return { browser, page };
}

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
  return { proc, ao };
}

/**
 * Dumps the scene in the page. `keysOnly` returns just each draw's key (cheap, for the
 * stand-still test); `only` keeps the draws whose key is in it; `except` drops them.
 */
export async function dumpScene(page, { only = null, except = null, keysOnly = false, still = false, look = null } = {}) {
  const result = await page.evaluate(dumpInPage, { only, except, keysOnly, wantStill: still, look });
  if (keysOnly) return result;
  return { header: result.header, blob: Buffer.from(result.blob, 'base64'), still: result.still };
}

/* eslint-disable no-undef */
async function dumpInPage({ only, except, keysOnly, wantStill, look }) {
  // The still is read back from the frame last drawn, and the dump is taken in the same task, so
  // the two are one frame: nothing moves between them.
  const stillPromise = wantStill ? (window.__taxi.gpuCapture?.() ?? Promise.resolve(document.querySelector('canvas').toDataURL('image/png'))) : null;
  const { scene } = window.__taxi;
  scene.updateMatrixWorld(true);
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
  scene.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || !visibleChain(o)) return;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!mat || mat.visible === false) { skipped.invisibleMat = (skipped.invisibleMat ?? 0) + 1; return; }
    const pos = o.geometry.attributes.position;
    if (!pos || pos.count === 0) return;
    if (o.isInstancedMesh && o.count === 0) return;
    const key = keyOf(o);
    if (onlySet && !onlySet.has(key)) return;
    if (exceptSet && exceptSet.has(key)) { skipped.baked = (skipped.baked ?? 0) + 1; return; }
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
    // No textures in the app yet, so a textured surface (a billboard poster, the graffiti) gets its
    // texture's mean colour multiplied in rather than drawing as a bare white card.
    const mean = mat.map && meanColor(mat.map);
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
      transparent: Boolean(mat.transparent),
      lit: !mat.isMeshBasicMaterial && !mat.isMeshBasicNodeMaterial,
      cast: Boolean(o.castShadow),
      receive: Boolean(o.receiveShadow),
      doubleSided: mat.side === 2,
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
      // Drawn for its cost but not its look: a stencil-only mask (the ghost outlines), or a blended
      // effect whose alpha or shape comes from a shader of its own (rain, shafts, a patched
      // material like the manhole steam, which billboards its puffs in the vertex shader) that the
      // app cannot draw yet. The app draws these at alpha 0.
      hidden: mat.colorWrite === false || (Boolean(mat.transparent) && Boolean(mat.map || mat.alphaMap || mat.isShaderMaterial || Object.hasOwn(mat, 'onBeforeCompile')
        || (mat.isNodeMaterial && (mat.fragmentNode || mat.colorNode || mat.opacityNode || mat.outputNode || mat.positionNode || mat.vertexNode)))),
    };
    if (o.isInstancedMesh) {
      draw.instances = o.count;
      draw.instanceMatrix = push(Float32Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)));
      if (o.instanceColor) draw.instanceColor = push(Float32Array.from(o.instanceColor.array.subarray(0, o.count * 3)));
    }
    draws.push(draw);
  }

  camera.updateMatrixWorld(true);
  const sunCam = sun?.shadow?.camera;
  // The WebGPU renderer places its own copy of the shadow camera, so this one can still be sitting
  // at the origin: put it where three's shadow pass would (LightShadow.updateMatrices).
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
    draws,
    skipped,
    renderer: window.__taxi.renderer,
    proc: look?.proc ?? null,
    ao: look?.ao ?? null,
  };
  const blob = new Uint8Array(bytes);
  let at = 0;
  for (const c of chunks) { blob.set(c, at); at += c.byteLength; }
  // Strings survive page.evaluate; typed arrays don't, cheaply.
  let bin = '';
  for (let i = 0; i < blob.length; i += 0x8000) bin += String.fromCharCode.apply(null, blob.subarray(i, i + 0x8000));
  return { header, blob: btoa(bin), still: stillPromise ? await stillPromise : null };
}
/* eslint-enable no-undef */

/** Writes an RRSC file. Returns the sha256 of what was written. */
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
