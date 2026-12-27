/**
 * The native app's two baked files against each other (docs/native.md).
 *
 *   node tools/nativedata.mjs
 *
 * `city.bin` and `kit.bin` are baked by different tools, and either can be re-baked or edited alone. What
 * the kit says about the city's meshes goes stale without a word when only the city moves: on 2026-12-26 a
 * re-baked city left the kit's tree sway counting 720 vertices that were gone, and every trunk in the app
 * stood still behind one line in the log.
 */
import { readRRSC } from './rrsc.mjs';

const DATA = new URL('../native/RocketRides/Data/', import.meta.url).pathname;
const [city, kit] = (await Promise.all(['city', 'kit'].map((n) => readRRSC(`${DATA}${n}.bin`)))).map((f) => f.header);

let passed = 0, total = 0;
const check = (name, ok, detail = '') => {
  total += 1;
  if (ok) passed += 1;
  else console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
};

check('one seed', city.seed === kit.seed, `city ${city.seed}, kit ${kit.seed}`);

/** A mesh's sway runs cover it end to end, `[start, count, x, z]` each. */
function sway(where, runs, header, draws) {
  for (const [name, s] of Object.entries(runs)) {
    const draw = draws.find((d) => d.name === name);
    check(`${where}: ${name} is there to sway`, !!draw);
    if (!draw) continue;
    const { vertices } = header.geometries[draw.geometry];
    check(`${where}: ${name}'s sway counts its vertices`, s.vertices === vertices, `${s.vertices} against ${vertices}`);
    let at = 0;
    for (const [start, count] of s.runs) at = start === at ? at + count : NaN;
    check(`${where}: ${name}'s runs have no gap`, at === s.vertices, `${at} of ${s.vertices}`);
  }
}
sway('dry city', kit.treeSway, city, city.draws);

// The holiday and snow cities swap meshes of the bake for the kit's own, by key.
const keys = new Set(city.draws.map((d) => d.key));
for (const [name, v] of Object.entries(kit.cityVariants)) {
  const lost = v.hides.filter((k) => !keys.has(k));
  check(`${name}: every mesh it hides is in the city`, !lost.length, `${lost.join(', ')} would draw twice`);
  sway(name, v.treeSway, kit, kit.draws.filter((d) => d.top === name));
}

console.log(`${passed}/${total} checks passed`);
process.exit(passed === total ? 0 : 1);
