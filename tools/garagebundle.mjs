/**
 * The garage's room for the native app: `/garage/` built into one file, native/RocketRides/Data/garage.html,
 * its script, styles, fonts and pictures inside it (docs/native.md, "The garage shop").
 *
 *   node tools/garagebundle.mjs
 *
 * Run it after a change to src/garage/ or to what it imports, and commit the file: Xcode Cloud has no
 * Node to build it with. Platform/GarageShop.swift shows it.
 */
import { build } from 'vite';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** The page's side of Platform/GarageShop.swift: the hooks game/garageshop.js hands `window.garage.open`, as messages. */
const BRIDGE = `
const post = (message) => window.webkit.messageHandlers.garage.postMessage(message);
window.openShop = (visit) => window.garage.open(visit, {
  onPay: (ids) => post({ kind: 'pay', ids }),
  onReroll: (price) => post({ kind: 'roll', price }),
  onLeave: () => post({ kind: 'leave' }),
});
const watch = setInterval(() => {
  if (window.garageFailed) { clearInterval(watch); post({ kind: 'failed' }); }
  else if (window.garage?.lost) { clearInterval(watch); post({ kind: 'lost' }); }
  else if (window.garage?.ready && !window.told) { window.told = true; post({ kind: 'ready' }); }
}, 50);
`;

const { output } = await build({
  root: at(''),
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    write: false,
    assetsInlineLimit: () => true,
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: at('garage/index.html'), output: { inlineDynamicImports: true } },
  },
});
const page = output.find((o) => o.fileName.endsWith('.html'));
const code = output.filter((o) => o.type === 'chunk');
const styles = output.filter((o) => o.fileName.endsWith('.css'));
const rest = output.filter((o) => o !== page && !code.includes(o) && !styles.includes(o));
if (code.length !== 1 || styles.length !== 1 || rest.length) throw new Error(`not one script and one stylesheet: ${output.map((o) => o.fileName)}`);

/** Swap the one match of `what` for `text`, taken literally. */
function swap(html, what, text) {
  if (html.split(what).length !== 2) throw new Error(`NO MATCH (or several): ${what}`);
  return html.replace(what, () => text);
}
const script = `${code[0].code}\n`.replaceAll('</script', '<\\/script');
let html = swap(page.source, /<script type="module"[^>]*><\/script>/, '');
html = swap(html, /<link rel="stylesheet"[^>]*>/, `<style>${styles[0].source}</style>`);
html = swap(html, '</body>', `<script>${BRIDGE}</script>\n<script type="module">${script}</script>\n</body>`);
const out = at('native/RocketRides/Data/garage.html');
writeFileSync(out, html);
console.log(`${out}: ${(html.length / 1e6).toFixed(2)} MB`);
