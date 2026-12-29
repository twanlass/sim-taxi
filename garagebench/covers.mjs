// Shoots garagebench/covers.js into garagebench/covers/. Vite on :5199, NODE_PATH=$(npm root -g).
import { createRequire } from 'node:module'; import { writeFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch(); const page = await b.newPage(); page.on('pageerror', (e) => console.error(e.message));
await page.goto('http://localhost:5199/workshop/');
const shots = await page.evaluate(async () => {
  const load = (p) => import(/* @vite-ignore */ p);
  const { createPack, THREE: T } = await load('/tools/cardprops.js'); const { COVERS } = await load('/garagebench/covers.js');
  const face = new FontFace('Space Grotesk', 'url(/assets/fonts/SpaceGrotesk-latin.woff2)', { weight: '300 700' }); document.fonts.add(await face.load());
  const pics = {}; for (const id of ['monster', 'goose', 'cowboy', 'jet', 'glove', 'eject', 'disco', 'tyres', 'sombrero']) { const i = new Image(); i.src = `/assets/garage/card-${id}.webp`; await i.decode(); pics[id] = i; }
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  const out = {};
  for (const [id, cover] of Object.entries(COVERS)) {
    const scene = new T.Scene(); const sun = new T.DirectionalLight('#fff0d6', 2.6); sun.position.set(0.5, 1.4, 1); scene.add(sun, new T.HemisphereLight('#dfe9ff', '#8a7f73', 1.7));
    const { pack, size: s } = createPack(renderer, pics, cover); scene.add(pack); renderer.setSize(480, 700, false);
    const cam = new T.OrthographicCamera(-s.w / 2, s.w / 2, s.h / 2, -s.h / 2, 0.1, 20); cam.position.z = 5; renderer.render(scene, cam); out[id] = renderer.domElement.toDataURL('image/webp', 0.9);
  }
  return out;
});
for (const [id, url] of Object.entries(shots)) writeFileSync(new URL(`covers/${id}.webp`, import.meta.url), Buffer.from(url.split(',')[1], 'base64'));
await b.close();
