/**
 * One command from a change to the city to the iPhone app's data (docs/native.md, "Re-baking").
 *
 *   npm run bake:native                       a few minutes; then look at `git diff --stat` and commit
 *   npm run bake:native -- --url <server>     off a dev server already running, rather than one of its own
 *
 * Runs every bake a change to the map or to a shared number reaches, in the order they need each other, into a
 * scratch folder, holds the results against each other, and only then copies over what changed. Anything failing
 * on the way leaves `native/RocketRides/Data/` untouched. With nothing changed it writes nothing.
 *
 * Not here: the kit's movers. The taxi, the shop's parts and the people go in by graft, with the Swift that draws
 * them (tools/kitgraft.mjs). Nor the splash and the highlight reels, which hold no map.
 */
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { availableParallelism, homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createServer } from 'vite';
import { carryMap } from './kitmap.mjs';
import { readRRSC, writeRRSC } from './rrsc.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = join(ROOT, 'native/RocketRides/Data');
/** GitHub refuses a file of 100 MiB outright, and a branch holding one cannot be pushed. */
const KIT_LIMIT = 100 * 1024 * 1024;

const at = process.argv.indexOf('--url');
const given = at === -1 ? null : process.argv[at + 1];

// Playwright is no dependency of the game's: it is on NODE_PATH, global, or in the Mac's other project.
const globalModules = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
const modules = [process.env.NODE_PATH, globalModules, join(homedir(), 'Code/draw-ui/node_modules')]
  .find((dir) => dir && dir.split(':').some((d) => existsSync(join(d, 'playwright'))));
if (!modules) {
  console.error('No Playwright: `npm install -g playwright`, or put the folder that has it on NODE_PATH.');
  process.exit(1);
}

const t0 = Date.now();
const since = (t) => `${((Date.now() - t) / 1000).toFixed(0)}s`;
const scratch = mkdtempSync(join(tmpdir(), 'bakenative-'));
const to = (file) => join(scratch, file);

const running = new Set();
const sweep = () => {
  for (const child of running) child.kill();
  rmSync(scratch, { recursive: true, force: true });
};
// Stopped half way: no browsers left baking behind it. Nothing has been copied over yet.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { sweep(); process.exit(1); });

// Its own server by default, blind to edits: a file saved half way would put two cities in one set of data.
const server = given ? null : await createServer({
  root: ROOT, logLevel: 'error', server: { host: '127.0.0.1', port: 5300, hmr: false, watch: null },
});
await server?.listen();
const url = given ?? `http://127.0.0.1:${server.httpServer.address().port}`;

// A browser on the software adapter keeps more than one core busy, and too many at once run into their timeouts.
const LANES = Math.max(1, Math.min(4, availableParallelism() - 1));
const waiting = [];
let free = LANES;
const lane = () => new Promise((go) => { if (free > 0) { free -= 1; go(); } else waiting.push(go); });
const leave = () => { const next = waiting.shift(); if (next) next(); else free += 1; };

async function run(tool, ...args) {
  await lane();
  const t = Date.now();
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('node', [join(ROOT, 'tools', `${tool}.mjs`), ...args], { cwd: ROOT, env: { ...process.env, NODE_PATH: modules } });
      running.add(child);
      let said = '';
      for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { said += d; });
      child.on('close', (code) => {
        running.delete(child);
        if (code === 0) resolve(); else reject(new Error(`${tool} failed:\n${said.trim().split('\n').slice(-12).join('\n')}`));
      });
    });
  } finally { leave(); }
  console.log(`  ${tool.padEnd(15)} ${since(t)}`);
}
// The software adapter everywhere: only what was built is read, never what was drawn, and a cloud box has no other.
const live = (tool, file, ...extra) => run(tool, '--url', url, '--adapter', 'swiftshader', '--out', to(file), ...extra);
const headless = (tool, file, ...extra) => run(tool, '--out', to(file), ...extra);

const kit = async () => {
  await live('bake', 'city.bin');
  // Off the city just baked: the kit speaks of the city's meshes by key, and a moved one has another key.
  await live('kit', 'fresh.bin', '--nostill', '--city', to('city.bin'));
  const merged = await readRRSC(join(DATA, 'kit.bin'));
  const moved = carryMap(merged, await readRRSC(to('fresh.bin')));
  if (moved.length) await writeRRSC(to('kit.bin'), merged.header, merged.blob);
  else copyFileSync(join(DATA, 'kit.bin'), to('kit.bin'));
  await headless('worldstate', 'world.json', '--kit', to('kit.bin'));
  return moved;
};

try {
  const [moved] = await Promise.all([
    kit(),
    live('gamestate', 'game.json'), live('farestate', 'fares.json'), live('streetstate', 'street.json'),
    headless('peoplestate', 'people.json').then(() => live('neighborsstate', 'people.json')),
    headless('ambientstate', 'ambient.json').then(() => live('lawnstate', 'ambient.json')),
    headless('simstate', 'sim.json'), headless('storystate', 'story.json'), headless('openingstate', 'opening.json'),
  ]);
  await run('nativedata', '--data', scratch);
  const size = statSync(to('kit.bin')).size;
  if (size >= KIT_LIMIT) throw new Error(`kit.bin came out at ${(size / 1e6).toFixed(1)} MB, and GitHub refuses ${(KIT_LIMIT / 1e6).toFixed(1)}`);

  const changed = [];
  const files = ['city.bin', 'kit.bin', ...['ambient', 'fares', 'game', 'opening', 'people', 'sim', 'story', 'street', 'world'].map((n) => `${n}.json`)];
  for (const file of files) {
    const [is, was] = [to(file), join(DATA, file)].map((path) => readFileSync(path));
    // By value: a section merged in later leaves the same JSON in another order.
    if (is.equals(was) || (file.endsWith('.json') && isDeepStrictEqual(JSON.parse(is), JSON.parse(was)))) continue;
    copyFileSync(to(file), join(DATA, file));
    changed.push(file === 'kit.bin' ? `kit.bin (${moved.join(', ')}; ${(size / 1e6).toFixed(1)} MB)` : file);
  }
  await run('nativestale', '--write');
  console.log(`\n${changed.length ? `Changed: ${changed.join(', ')}` : 'Nothing had changed'}. ${since(t0)}.`);
} catch (e) {
  console.error(`\n${e.message}\n\nNothing was written to native/RocketRides/Data.`);
  process.exitCode = 1;
} finally {
  sweep();
  await server?.close();
}
