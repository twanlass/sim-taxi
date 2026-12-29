/**
 * The pictures on the garage's cards (src/game/garagecards.js): each part on its own, the same mesh the
 * taxi wears, shot in the game's materials on a clear ground, and the sealed pack that is a re-roll.
 *
 *   npx vite --port 5199 &
 *   NODE_PATH=$(npm root -g) node tools/shopcards.mjs        writes assets/garage/card-<id>.webp
 *   ... tools/shopcards.mjs beanie cowboy                    only those
 *
 * Run it again when a part's look changes. Stills and not live models: seven more meshes and a second
 * camera would cost the phone what the room itself does.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const SIZE = 560;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
await page.goto('http://localhost:5199/workshop/');
const shots = await page.evaluate(async (size) => {
  const load = (p) => import(/* @vite-ignore */ p);
  const { createTaxiMesh } = await load('/src/geometry/taxi.js');
  const { createCardProps, createPack, THREE: T } = await load('/tools/cardprops.js');
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(size, size, false);
  const scene = new T.Scene();
  const sun = new T.DirectionalLight('#fff0d6', 2.6);
  sun.position.set(0.5, 1.4, 1);
  scene.add(sun, new T.HemisphereLight('#dfe9ff', '#8a7f73', 1.7));
  const out = {};
  function shoot(id, object, from) {
    scene.add(object);
    object.updateMatrixWorld(true);
    const box = new T.Box3();
    object.traverseVisible((o) => { if (o.isMesh && o.userData.shown !== false) box.expandByObject(o); });
    const mid = box.getCenter(new T.Vector3());
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    camera.position.copy(mid).addScaledVector(new T.Vector3(...from).normalize(), 20);
    camera.lookAt(mid);
    camera.updateMatrixWorld(true);
    // Fitted to what it covers on the picture, corner by corner.
    const v = new T.Vector3();
    const flat = new T.Box2();
    object.traverseVisible((o) => {
      if (!o.isMesh) return;
      const p = o.geometry.attributes.position;
      const n = Math.min(p.count, o.geometry.drawRange.count);
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).applyMatrix4(camera.matrixWorldInverse); flat.expandByPoint(v); }
    });
    const c = flat.getCenter(new T.Vector2());
    const s = flat.getSize(new T.Vector2());
    const half = Math.max(s.x, s.y) * 0.53;
    camera.left = c.x - half; camera.right = c.x + half; camera.top = c.y + half; camera.bottom = c.y - half;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    out[id] = renderer.domElement.toDataURL('image/webp', 0.9);
    scene.remove(object);
  }
  const FROM = { bar: [1, 0.35, 0.9], engine: [0.9, 0.6, 1], tyres: [0.5, 0.15, 1], monster: [0.6, 0.2, 1], glove: [0.7, 0.35, 1], magnet: [-0.55, 1, 0.35], oil: [-1, 0.42, 0.62], jet: [-0.75, 0.6, 1],
    cham: [0.8, 0.5, 1], eject: [1, 0.35, 0.6], spoiler: [-0.7, 0.75, 0.8], goose: [0.7, 0.3, 1], disco: [0.6, 0.3, 1], skis: [1, 0.62, -0.7], paint: [-0.8, 0.6, 0.7], sombrero: [0.6, 0.5, 1], beanie: [0.6, 0.3, 1], cowboy: [1, 0.42, 0.62], dog: [1, 0.3, 0.75], mohawk: [0.45, 0.3, 1], fez: [-0.35, 0.42, 1] };
  for (const [id, from] of Object.entries(FROM)) {
    const car = createTaxiMesh();
    car.setParts({ [id]: 1 });
    car.updatePaint(0.9);
    car.setGlove?.(0.12);
    if (id === 'oil') car.poseOil({ flip: 0.62, out: 1, pour: 0.75, t: 0.05 });
    const only = id === 'cham' ? null : id === 'tyres' || id === 'monster' ? car.group.getObjectByName(`taxi-part-${id === 'tyres' ? 'wheel' : id}-front-right`) : car.partMesh(id);
    car.group.traverse((o) => {
      if (!o.isMesh) return;
      if (/^ghost/.test(o.name)) { o.visible = false; return; }
      if (!only) { if (/santa/i.test(o.name)) o.visible = false; return; }
      let p = o;
      // The rocket is shown in the steel trunk it is sunk in.
      while (p && p !== only && !(id === 'jet' && p.name === 'taxi-part-jet-mount')) p = p.parent;
      if (!p) o.layers.disableAll();
    });
    // `layers` hides a parent without its children; the fit has to leave the hidden ones out as well.
    const wrap = new T.Group();
    car.group.updateMatrixWorld(true);
    car.group.traverseVisible((o) => {
      if (!o.isMesh || !o.layers.mask || !o.geometry.attributes.position || o.geometry.attributes.position.count < 7) return;
      let g = o.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      if (!only && o.name && !/^taxi-(shell|wheel|bumper-(front|rear)|mirror|bonnet-chequer|boot-chequer)/.test(o.name)) return;
      if (id === 'engine') {
        // The block that stands out of the hood, without the pipes down the flanks.
        g = g.index ? g.toNonIndexed() : g.clone();
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i += 3) {
          if (Math.max(p.getY(i), p.getY(i + 1), p.getY(i + 2)) > 1.05 && Math.abs(p.getZ(i)) < 0.75) continue;
          for (let k = 0; k < 3; k++) p.setXYZ(i + k, 1.1, 1.3, 0);
        }
      }
      const m = new T.Mesh(g, o.material);
      m.applyMatrix4(o.matrixWorld);
      wrap.add(m);
    });
    shoot(id, wrap, from);
  }
  for (const [id, object, from] of createCardProps()) shoot(id, object, from);

  // The pack has the taxi printed on it, and is the shape of a card rather than square.
  const face = new FontFace('Space Grotesk', 'url(/assets/fonts/SpaceGrotesk-latin.woff2)', { weight: '300 700' });
  document.fonts.add(await face.load());
  const car = createTaxiMesh();
  car.setParts({});
  car.updatePaint(0.9);
  car.group.traverse((o) => { if (/^ghost|santa/i.test(o.name)) o.visible = false; });
  shoot('taxi', car.group, [0.8, 0.42, 1]);
  const print = new Image();
  print.src = out.taxi;
  await print.decode();
  delete out.taxi;
  const { pack, size: box } = createPack(renderer, print);
  scene.add(pack);
  renderer.setSize(480, Math.round((480 * box.h) / box.w), false);
  const flat = new T.OrthographicCamera(-box.w / 2, box.w / 2, box.h / 2, -box.h / 2, 0.1, 20);
  flat.position.z = 5;
  renderer.render(scene, flat);
  out.pack = renderer.domElement.toDataURL('image/webp', 0.9);
  return out;
}, SIZE);
const only = process.argv.slice(2);
for (const [id, url] of Object.entries(shots)) {
  if (only.length && !only.includes(id)) continue;
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync(new URL(`../assets/garage/card-${id}.webp`, import.meta.url), bytes);
  console.log(id, bytes.length);
}
await browser.close();
