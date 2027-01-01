/**
 * Is the iPhone app's baked data behind the source? (docs/native.md, "Re-baking")
 *
 *   node tools/nativestale.mjs            what is behind, if anything; part of `npm run check`
 *   node tools/nativestale.mjs --write    take the source as it stands for what was baked (tools/bakenative.mjs)
 *
 * The app reads `native/RocketRides/Data/` and builds nothing itself, so a change to the web's city or to a number
 * that data carries is not in the app until somebody bakes. Nothing said so: #1191 changed the size of every car,
 * and the app went on opening the old taxi's door and laying rubber from the old one's axles.
 *
 * No browser, so it costs a few seconds. Two halves:
 *
 * - **The data itself.** The bakes that need no browser are run again into a scratch folder and compared, value for
 *   value, with what is committed. Those that do need one (`farestate`, `gamestate`) give the half that does not
 *   (`--headless`). A section only the live page can answer is absent here and is not compared.
 * - **The city's meshes.** `city.bin` and the kit's city come off the live page, so each builder of the headless city
 *   (tools/staticcity.mjs) is fingerprinted and held against the fingerprint taken at the last bake,
 *   `native/RocketRides/baked.json`. What the kit holds that is not the city (the taxi, the shop's parts, people)
 *   is not covered: those are grafted by hand (tools/kitgraft.mjs), and only with the Swift that draws them.
 *
 * Behind is a NOTE and not a failure: a web change is free to land first, and two branches that both bake meet in
 * files git cannot merge.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NATIVE_CITY } from './nativecity.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = join(ROOT, 'native/RocketRides/Data');
const STAMP = join(ROOT, 'native/RocketRides/baked.json');

/** Each builder of the city, by name, and a hash of every vertex it placed, to a thousandth of a unit. */
async function fingerprints() {
  const { buildCity } = await import('./staticcity.mjs');
  const scene = buildCity(NATIVE_CITY);
  scene.updateMatrixWorld(true);
  const hashes = new Map();
  for (const top of scene.children) {
    const name = top.name || 'unnamed';
    if (!hashes.has(name)) hashes.set(name, createHash('sha1'));
    const hash = hashes.get(name);
    const add = (array) => hash.update(Int32Array.from(array, (v) => Math.round(v * 1000)));
    top.traverse((o) => {
      if (!o.isMesh) return;
      add(o.matrixWorld.elements);
      for (const key of ['position', 'color']) if (o.geometry.attributes[key]) add(o.geometry.attributes[key].array);
      if (o.geometry.index) add(o.geometry.index.array);
      if (o.isInstancedMesh) add(o.instanceMatrix.array.subarray(0, o.count * 16));
    });
  }
  return Object.fromEntries([...hashes].map(([name, hash]) => [name, hash.digest('hex').slice(0, 12)]));
}

const HEADLESS = [
  ['simstate', 'sim'], ['storystate', 'story'], ['openingstate', 'opening'], ['peoplestate', 'people'],
  ['ambientstate', 'ambient'], ['worldstate', 'world'], ['farestate', 'fares', '--headless'], ['gamestate', 'game', '--headless'],
];

const bake = (tool, out, extra) => new Promise((resolve, reject) => {
  const child = spawn('node', [join(ROOT, 'tools', `${tool}.mjs`), '--out', out, ...extra], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${tool} failed: ${err.trim().split('\n').find((l) => /Error/.test(l)) ?? err.slice(-300)}`))));
});

/** Where two baked values part, by path; what only the committed one has is the live page's. */
function partings(fresh, baked, path, out) {
  if (fresh === null || typeof fresh !== 'object' || baked === null || typeof baked !== 'object') {
    if (fresh !== baked) out.push(path);
  } else if (Array.isArray(fresh) && fresh.length !== baked.length) out.push(path);
  else for (const key of Object.keys(fresh)) partings(fresh[key], baked[key], path ? `${path}.${key}` : key, out);
  return out;
}

if (process.argv.includes('--write')) {
  writeFileSync(STAMP, `${JSON.stringify({ seed: NATIVE_CITY, city: await fingerprints() }, null, 2)}\n`);
  process.exit(0);
}

const scratch = mkdtempSync(join(tmpdir(), 'nativestale-'));
const behind = [];
let total = 0;
try {
  const now = fingerprints();
  await Promise.all(HEADLESS.map(async ([tool, file, ...extra]) => {
    const out = join(scratch, `${file}.json`);
    await bake(tool, out, extra);
    total += 1;
    const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
    const parted = partings(read(out), read(join(DATA, `${file}.json`)), '', []);
    if (parted.length) behind.push(`${file}.json (${parted.slice(0, 3).join(', ')}${parted.length > 3 ? ` and ${parted.length - 3} more` : ''})`);
  }));
  const was = JSON.parse(readFileSync(STAMP, 'utf8')).city;
  const is = await now;
  const names = [...new Set([...Object.keys(was), ...Object.keys(is)])];
  total += names.length;
  const moved = names.filter((name) => was[name] !== is[name]);
  if (moved.length) behind.push(`the city's ${moved.join(', ')}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
if (behind.length) console.log(`NOTE iPhone data is behind the source: ${behind.sort().join('; ')}. \`npm run bake:native\` brings it up.`);
console.log(`iPhone data ${behind.length ? 'BEHIND' : 'up to date'}, ${total} things compared`);
