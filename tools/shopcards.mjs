/**
 * The pictures on the garage's cards (src/game/garagecards.js): each part on its own, the same mesh the
 * taxi wears, shot in the game's materials on a clear ground, and the sealed pack that is a re-roll.
 *
 *   npx vite --port 5199 &
 *   NODE_PATH=$(npm root -g) node tools/shopcards.mjs        writes assets/garage/card-<id>.webp
 *   ... tools/shopcards.mjs beanie cowboy                    only those
 *
 * Angles, sizes and places are the canvas board "Every shop card" (Tyler, 2026-12-28): all of them look the same
 * size, stand in the middle, and keep what matters out from under the price tag. `place` does that, into the picture
 * itself, so the web's card and the app's just draw it over the whole of the colored square.
 *
 * Six are not shot here but read out of tools/cardart/, drawn or touched up by hand on that board: the oil can, the
 * magnet without its clamp, the winged taxi, the wrenches, the disco ball with its stars, and the motor whose belt
 * fades out. The siren in there is tools/itempictures.mjs', and the dots behind them all are assets/garage/card-dots.png.
 *
 * Run it again when a part's look changes. Stills and not live models: seven more meshes and a second
 * camera would cost the phone what the room itself does.
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const SIZE = 560;
const ART = ['magnet', 'oil', 'siren', 'life', 'disco', 'engine', 'repair'];
const art = Object.fromEntries(ART.map((id) => [id, `data:image/webp;base64,${readFileSync(new URL(`cardart/${id}.webp`, import.meta.url)).toString('base64')}`]));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
await page.goto('http://localhost:5199/workshop/');
const shots = await page.evaluate(async ([size, art]) => {
  const load = (p) => import(/* @vite-ignore */ p);
  const { createTaxiMesh } = await load('/src/geometry/taxi.js');
  const { createPack, THREE: T } = await load('/tools/cardprops.js');
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(size * 1.5, size * 1.5, false);
  const scene = new T.Scene();
  const sun = new T.DirectionalLight('#fff0d6', 2.6);
  const SUN = [0.5, 1.4, 1];
  scene.add(sun, new T.HemisphereLight('#dfe9ff', '#8a7f73', 1.7));
  const out = {};
  /** The square of the card the picture fills, and how big every one looks on it: the side of a square as heavy. */
  const FRAME = 240;
  const LOOKS = 131;
  const MOST = 200;
  // `flip` and `turn` (degrees) are how the board has it; `by` moves it, px of the square, out from the price tag.
  const PUT = { oil: { flip: true }, goose: { flip: true }, eject: { flip: true }, repair: { turn: 16 }, spoiler: { by: [-4, 14] }, bar: { by: [-4, 27] } };
  /** `picture` onto the square: as heavy as the rest, its middle in the middle. */
  function place(id, picture, n = picture.width) {
    const { flip = false, turn = 0, by = [0, 0] } = PUT[id] ?? {};
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const draw = (side, cx, cy, w) => {
      canvas.width = canvas.height = side;
      g.imageSmoothingQuality = 'high';
      g.translate(cx, cy);
      g.rotate((turn * Math.PI) / 180);
      g.scale(flip ? -1 : 1, 1);
      g.drawImage(picture, -w / 2, -w / 2, w, w);
    };
    draw(n, n / 2, n / 2, n);
    const px = g.getImageData(0, 0, n, n).data;
    const rows = [];
    let area = 0;
    for (let y = 0; y < n; y++) {
      let a = -1;
      let b = -1;
      for (let x = 0; x < n; x++) if (px[(y * n + x) * 4 + 3] > 90) { if (a < 0) a = x; b = x; area++; }
      if (a >= 0) rows.push([a, y], [b + 1, y]);
    }
    // Its weight is between what it covers and the hull round that, so that a thing with holes in it counts for more.
    const pts = rows.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const half = (list) => {
      const h = [];
      for (const p of list) {
        while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (p[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (p[0] - h.at(-2)[0]) <= 0) h.pop();
        h.push(p);
      }
      return h.slice(0, -1);
    };
    const hull = [...half(pts), ...half([...pts].reverse())];
    let twice = 0;
    let gx = 0;
    let gy = 0;
    hull.forEach(([x, y], i) => {
      const [u, v] = hull[(i + 1) % hull.length];
      const c = x * v - u * y;
      twice += c;
      gx += (x + u) * c;
      gy += (y + v) * c;
    });
    const xs = hull.map((p) => p[0]);
    const ys = hull.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(LOOKS / Math.sqrt((Math.abs(twice) / 2) ** 0.65 * area ** 0.35), MOST / Math.max(x1 - x0, y1 - y0));
    // The middle is between its box's and its weight's.
    const cx = 0.3 * (x0 + x1) + (0.4 * gx) / (3 * twice);
    const cy = 0.3 * (y0 + y1) + (0.4 * gy) / (3 * twice);
    const u = size / FRAME;
    draw(size, (FRAME / 2 - (cx - n / 2) * k + by[0]) * u, (FRAME / 2 - (cy - n / 2) * k + by[1]) * u, n * k * u);
    out[id] = canvas.toDataURL('image/webp', 0.9);
  }
  /** From `from`, with `up` at the top; `sun` is where the light is from as the camera sees it. */
  function shoot(id, object, { from, up = [0, 1, 0], sun: lit }) {
    scene.add(object);
    object.updateMatrixWorld(true);
    const box = new T.Box3();
    object.traverseVisible((o) => { if (o.isMesh && o.userData.shown !== false) box.expandByObject(o); });
    const mid = box.getCenter(new T.Vector3());
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    camera.position.copy(mid).addScaledVector(new T.Vector3(...from).normalize(), 20);
    camera.up.set(...up);
    camera.lookAt(mid);
    sun.position.set(...SUN);
    if (lit) sun.position.set(...lit).applyQuaternion(camera.quaternion);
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
    place(id, renderer.domElement);
    scene.remove(object);
  }
  const FROM = { bar: [1, 0.35, 0.9], tyres: [0.5, 0.15, 1], monster: [0.6, 0.2, 1], glove: [0.7, 0.35, 1], jet: [-0.75, 0.6, 1],
    cham: [0.8, 0.5, 1], eject: [1, 0.35, 0.6], goose: [0.7, 0.3, 1], skis: [1, 0.62, -0.7], paint: [-0.8, 0.6, 0.7], sombrero: [0.6, 0.5, 1], beanie: [0.6, 0.3, 1], dog: [1, 0.3, 0.75], mohawk: [0.45, 0.3, 1], fez: [-0.35, 0.42, 1] };
  // The spoiler as Tyler set it on the board's sliders: turned 58 degrees, tilted 11 and leaning 6 the other way.
  const spoilerAt = ([turn, tilt, lean] = [58, 11, -6].map((a) => (a * Math.PI) / 180)) => {
    const f = new T.Vector3(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt));
    const up = new T.Vector3(0, 1, 0).addScaledVector(f, -f.y).normalize().applyAxisAngle(f, lean);
    return { from: f.toArray(), up: up.toArray(), sun: [0.25, 0.86, 1.2] };
  };
  const VIEWS = {
    ...Object.fromEntries(Object.entries(FROM).map(([id, from]) => [id, { from }])),
    spoiler: spoilerAt(),
    // Straight on, its star to the front.
    cowboy: { from: [1, 0.2, 0], sun: [0.35, 1.1, 1.2] },
  };
  for (const [id, view] of Object.entries(VIEWS)) {
    const car = createTaxiMesh();
    car.setParts({ [id]: 1 });
    car.updatePaint(0);
    car.setGlove?.(0.12);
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
      const g = o.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      if (!only && o.name && !/^taxi-(shell|wheel|bumper-(front|rear)|mirror|bonnet-chequer|boot-chequer)/.test(o.name)) return;
      const m = new T.Mesh(g, o.material);
      m.applyMatrix4(o.matrixWorld);
      wrap.add(m);
    });
    shoot(id, wrap, view);
  }
  for (const [id, url] of Object.entries(art)) {
    const img = new Image();
    img.src = url;
    await img.decode();
    place(id, img, img.naturalWidth);
  }

  // The pack is the shape of a card rather than square.
  const face = new FontFace('Space Grotesk', 'url(/assets/fonts/SpaceGrotesk-latin.woff2)', { weight: '300 700' });
  document.fonts.add(await face.load());
  const { pack, size: box } = createPack(renderer);
  scene.add(pack);
  sun.position.set(...SUN);
  renderer.setSize(480, Math.round((480 * box.h) / box.w), false);
  const flat = new T.OrthographicCamera(-box.w / 2, box.w / 2, box.h / 2, -box.h / 2, 0.1, 20);
  flat.position.z = 5;
  renderer.render(scene, flat);
  out.pack = renderer.domElement.toDataURL('image/webp', 0.9);
  return out;
}, [SIZE, art]);
const only = process.argv.slice(2);
for (const [id, url] of Object.entries(shots)) {
  if (only.length && !only.includes(id)) continue;
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync(new URL(`../assets/garage/card-${id}.webp`, import.meta.url), bytes);
  console.log(id, bytes.length);
}
await browser.close();
