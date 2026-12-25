/**
 * The street's life, traced for the native port (docs/native.md): each of the web's street modules
 * (the roadworks, the flatbed, the box spill, the fire, the garbage round, the knock-over props,
 * the birds, the ducks...) run from the web's own code under Node, at the web's seed offsets,
 * through scripted minutes with a scripted taxi driving through the thing.
 *
 *   node tools/streettrace.mjs <module> [--seed 296] [--run 296] [--seconds N] [--every N]
 *                              [--out native/RocketRides/build/street/<module>/web.txt]
 *                              [--scenario native/RocketRides/build/street/<module>/scenario.json]
 *   node tools/streettrace.mjs --diff web.txt native.txt
 *   node tools/streettrace.mjs --list
 *
 * One file a module, `tools/streettrace/<module>.mjs`, exporting
 * `run({ seed, run, seconds, every, street, trace, scenarioPath })`: it builds the module the way
 * main.js does, writes the scenario the Swift side replays (the taxi's script step by step, the
 * scene graph in the kit's format: tools/streettrace/common.mjs `kitTree`), and fills `trace`.
 * The Swift side is native/RocketRides/tools/streettrace (`build.sh <module>`), which prints the
 * same lines; `--diff` compares, state to 1e-9 and node transforms and instance buffers to 1e-5.
 *
 * `native/RocketRides/Data/street.json` (tools/streetstate.mjs) must exist first: it carries what
 * only the built city knows, the sightline field among it.
 */
import './streettrace/oldtaxi.mjs';   // first: geometry/taxi.js reads it as it loads
import { NATIVE_CITY } from './nativecity.mjs';
import { readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Trace, arg, diff, loadStreet } from './streettrace/common.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const modules = readdirSync(join(here, 'streettrace')).filter((f) => f.endsWith('.mjs') && f !== 'common.mjs').map((f) => f.slice(0, -4));

if (process.argv.includes('--diff')) {
  const i = process.argv.indexOf('--diff');
  process.exit(diff(process.argv[i + 1], process.argv[i + 2]));
}
const name = process.argv[2];
if (process.argv.includes('--list') || !name || !modules.includes(name)) {
  console.log(`modules: ${modules.join(', ')}`);
  process.exit(name && !process.argv.includes('--list') ? 1 : 0);
}

const seed = Number(arg('seed', NATIVE_CITY));
const run = Number(arg('run', NATIVE_CITY));
const every = Number(arg('every', '0')) || undefined;
const seconds = Number(arg('seconds', '0')) || undefined;
const dir = `native/RocketRides/build/street/${name}`;
const out = arg('out', `${dir}/web.txt`);
const scenarioPath = arg('scenario', `${dir}/scenario.json`);
const streetPath = arg('street', 'native/RocketRides/Data/street.json');
if (!existsSync(streetPath)) {
  console.error(`${streetPath} is missing: run node tools/streetstate.mjs first`);
  process.exit(1);
}

const mod = await import(`./streettrace/${name}.mjs`);
const trace = new Trace();
const note = await mod.run({ seed, run, seconds, every, street: loadStreet(streetPath), trace, scenarioPath });
trace.write(out);
console.log(`${out}: ${trace.lines.length} lines${note ? `; ${note}` : ''}`);
