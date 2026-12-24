import { build } from 'vite'; import fs from 'node:fs'; import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const side = async (entry, flags) => {
  const must = [['innerWidth', "document.getElementById('pg').clientWidth"], ['innerHeight', "document.getElementById('pg').clientHeight"], ['dir = new THREE.Vector3(0.6, 0.3, 1)', 'dir = window.__gdir = new THREE.Vector3(0.6, 0.3, 1)']];
  const r = await build({ root: here, configFile: false, logLevel: 'error', plugins: [{ name: 'flags', enforce: 'pre', transform(c, id) {
    if (!id.includes('/src/')) return null;
    if (id.endsWith('garage/shop.js')) for (const [a, b] of must) { if (!c.includes(a)) throw new Error('no match: ' + a); c = c.replaceAll(a, b); }
    if (id.endsWith('.css')) return id.includes('fonts.css') ? c : '';
    return c.replace(/(window\.)?location\.search/g, `'${flags}'`); } }],
    build: { write: false, target: 'esnext', assetsInlineLimit: 1e8, cssCodeSplit: false, modulePreload: false, rollupOptions: { input: here + entry, output: { format: 'es', inlineDynamicImports: true } } } });
  const out = r.output ?? r[0].output;
  return { js: out.find((o) => o.type === 'chunk').code.replaceAll('</script', '<\\/script'), css: out.filter((o) => o.fileName.endsWith('.css')).map((o) => o.source).join('') };
};
const [g, s] = await Promise.all([side('../src/garage/shop.js', '?renderer=classic&holiday=off&host=1&ratio=1.5&garagetaxi=classic'), side('street.js', '?renderer=classic&holiday=off')]);
let h = fs.readFileSync(here + 'index.html', 'utf8');
h = h.replace('/*FONTS*/', () => g.css).replace('<!--JS-->', () => `<script type="module">${s.js}</script><script type="module">${g.js}</script>`);
fs.writeFileSync('/tmp/taxibench.html', h); console.log((h.length / 1e6).toFixed(2) + ' MB');
