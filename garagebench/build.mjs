// The garage bench: the game itself, opened straight into the garage, on one page with sliders over it.
// `node garagebench/build.mjs` writes /tmp/garagebench.html, which is published as the "Garage shop mockup"
// artifact. Everything a slider turns is a constant of the real room, swapped for `window.__look` on the way
// into the bundle, so "Copy values" is a list of what to change in src/. A constant that moved stops the build.
import { build } from 'vite'; import fs from 'node:fs'; import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const L = 'window.__look';
const swaps = {
  'src/palette.js': [['export const GARAGE_ROOM = Object.freeze({', 'export const GARAGE_ROOM = window.__room_colors = ({'], ['export const PALETTE = {', 'export const PALETTE = window.__palette = {']],
  'src/geometry/garageroom.js': [
    ['export const ROOM = Object.freeze({', 'export const ROOM = window.__room_size = ({'],
    ['Object.freeze(new THREE.Vector3(0.483, 0.2588, 0.8365).normalize())', '(window.__room_view = new THREE.Vector3(0.483, 0.2588, 0.8365).normalize())'],
    ['const SPOT = {', 'const SPOT = window.__spot = {'],
    ['* (k + (1 - k) * 0.03)', `* (k + (1 - k) * ${L}.blue)`],
    ['const CHEST = [-5.25, 0, -1.95, [0, 1.24, 0]];', 'const CHEST = window.__chest = [-5.25, 0, -1.95, [0, 1.24, 0]];'],
    ['smoothstep(1 - off, 0, BEAM_EDGE + 1e-3)', `smoothstep(1 - off, 0, ${L}.beamEdge + 1e-3)`],
    ['export function createGarageRoom() {', 'window.__build_room = () => createGarageRoom();\nexport function createGarageRoom() {'],
  ],
  'src/game/garageroom.js': [
    ['const FOCUS = {', 'const FOCUS = window.__focus = {'],
    ["import { BODY_EULER_ORDER } from '../util/geo.js';", "import { BODY_EULER_ORDER, setShadowTint, shadowTint } from '../util/geo.js';\nconst SHADE = shadowTint().amount;"],
    ['    setShadowRoom(SHADOW_HALF);\n', `    setShadowRoom(SHADOW_HALF);
    window.__relight = () => {
      const l = ${L};
      const az = l.sunTurn * Math.PI / 180, el = l.sunHeight * Math.PI / 180;
      sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(reach).add(sun.target.position);
      sun.intensity = l.sun; sun.color.set(l.lamp);
      hemi.intensity = l.fill; hemi.color.set(l.fillColor); hemi.groundColor.set(l.bounce);
      // A face out of the sun is pushed toward the shade's blue, and with no sun that is all of them.
      setShadowTint({ amount: l.lit ? SHADE : 0 });
      // Lighting off: every face at its own paint's color, from a white sky alone.
      if (!l.lit) { sun.intensity = 0; hemi.intensity = Math.PI; hemi.color.set('#ffffff'); hemi.groundColor.set('#ffffff'); }
      setFocus(FOCUS, STANDOFF);
      setBloom({ strength: l.lit ? l.bloom : 0, reach: l.bloomReach });
      setEmissiveScale(room.neon, l.signBloom); setEmissiveScale(room.street, l.doorBloom); window.__nudge = 1.0001 - (window.__nudge ?? 1) + 1;
    };
    window.__relight();
    window.__garage = { room, bill, scene, wear(parts) { visit.own = parts; on = []; finish(); setParts(parts); }, health(h) { visit.health = h; damage.preview(h >= 1); }, cash(n) { visit.cash = n; pick(null); } };
`],
    ['const GLOW = {', 'const GLOW = window.__glow = {'],
    ['m.material.color.setScalar(GLOW.door)', 'm.material.color.setScalar(GLOW.door * (window.__nudge ?? 1))'],
    ['    room.neon.material.color.setScalar(power);\n', `    room.neon.material.color.setScalar(power * (window.__nudge ?? 1));\n    room.group.getObjectByName('garage-room-beam').material.color.setScalar(${L}.lit ? ${L}.beam : 0);\n`],
  ],
  'src/game/garagecards.js': [['const FRAME = {', 'const FRAME = window.__frame = {'],
    ['    frame: FRAME,\n', `    frame: FRAME,
    front: window.__front = (id) => { const i = deck.findIndex((c) => c.id === id); if (i > 0) { deck = [...deck.slice(i), ...deck.slice(0, i)]; words(); } },
`]],
  'src/game/gpuink.js': [['const indoors = Object', 'const indoors = window.__ink = Object']],
  'src/game/colorgrade.js': [['export const gradeUniform = {', 'export const gradeUniform = window.__grade = {']],
  'src/main.js': [['gpuFrame.setInk(inkLookFor(', `gpuFrame.setInk(!${L}.ink && cam !== camera ? null : inkLookFor(`]],
  // A frame that may not navigate starts again on WebGL by reloading itself.
  'src/util/gpu.js': [['location.replace(`${location.pathname}?${params}`);', "sessionStorage.setItem('bench.webgl', '1'); location.reload();"]],
};
const seen = new Set();
const r = await build({ root: here + '..', configFile: false, logLevel: 'error', publicDir: false, plugins: [{ name: 'bench', enforce: 'pre',
  load(id) { return /\.m4a(\?|$)/.test(id) ? "export default ''" : null; },
  transform(c, id) {
    const key = Object.keys(swaps).find((k) => id.endsWith('/' + k));
    if (key) { seen.add(key); for (const [a, b] of swaps[key]) { if (c.split(a).length !== 2) throw new Error(`${key}: ${c.split(a).length - 1} matches for ${a}`); c = c.replace(a, () => b); } }
    if (!id.includes('/src/') || !id.endsWith('.js')) return null;
    return c.replace(/new URL\((['"`])[^'"`]*\.m4a\1, import\.meta\.url\)\.href/g, "''").replace(/((window|globalThis)\??\.)?location\??\.search/g, 'window.__flags');
  } }],
  build: { write: false, target: 'esnext', assetsInlineLimit: 1e8, cssCodeSplit: false, modulePreload: false, rollupOptions: { input: here + '../src/boot.js', output: { format: 'es', inlineDynamicImports: true } } } });
if (seen.size !== Object.keys(swaps).length) throw new Error('not bundled: ' + Object.keys(swaps).filter((k) => !seen.has(k)));
const js = (r.output ?? r[0].output).find((o) => o.type === 'chunk').code.replaceAll('</script', '<\\/script');
const uri = (file, type) => `data:${type};base64,${fs.readFileSync(here + '../' + file).toString('base64')}`;
const fonts = fs.readFileSync(here + '../src/fonts.css', 'utf8').replace(/url\('\.\.\/([^']+\.woff2)'\)/g, (_, f) => `url(${uri(f, 'font/woff2')})`);
let h = fs.readFileSync(here + '../index.html', 'utf8');
const swap = (a, b) => { const was = h; h = h.replace(a, () => b); if (h === was) throw new Error('index.html: ' + a); };
swap(/<!doctype html>/i, '<!DOCTYPE html>');
swap(/<title>.*?<\/title>/, '<title>Garage shop mockup</title><meta name="claude:search" content="The inside of the taxi garage from the driving game Rocket Rides, running live with its card deck, with sliders for the lights, the blur, the ink lines, the camera, the colors and where things stand, and a button that copies the values.">');
swap(/<link rel="stylesheet" href="\/src\/fonts.css" \/>/, `<style>${fonts}</style>`);
// The pack's "Tap to continue" and the Buy button are the newspaper's. Anton goes in for the button; the other face
// is for headlines the shop has none of.
const anton = `@font-face { font-family: 'Anton'; font-weight: 400; font-display: block; src: url('data:font/woff2;base64,${fs.readFileSync(here + '../assets/fonts/Anton-latin.woff2').toString('base64')}') format('woff2'); }`;
swap(/<link rel="stylesheet" href="\/src\/newspaper.css" \/>/, `<style>${anton}${fs.readFileSync(here + '../src/newspaper.css', 'utf8').replace(/@font-face \{[^}]*\}/g, '')}</style>`);
h = h.replace(/<link rel="(apple-touch-icon|icon|manifest)"[^>]*>/g, '');
swap('./assets/hud/pause.svg', uri('assets/hud/pause.svg', 'image/svg+xml'));
swap(/<head>/, `<head>${fs.readFileSync(here + 'panel.html', 'utf8')}`);
swap(/<script type="module" src="\/src\/boot.js"><\/script>/, `<script type="module">${js}</script>`);
fs.writeFileSync('/tmp/garagebench.html', h); console.log((h.length / 1e6).toFixed(2) + ' MB');
