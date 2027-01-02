/**
 * The native app's two baked files against each other (docs/native.md).
 *
 *   node tools/nativedata.mjs [--data native/RocketRides/Data]
 *
 * `city.bin` and `kit.bin` are baked by different tools, and either can be re-baked or edited alone. What
 * the kit says about the city's meshes goes stale without a word when only the city moves: on 2026-12-26 a
 * re-baked city left the kit's tree sway counting 720 vertices that were gone, and every trunk in the app
 * stood still behind one line in the log.
 */
import { readFileSync } from 'node:fs';
import { readRRSC } from './rrsc.mjs';
import { streetParts } from '../src/geometry/streettaxi.js';

const at = process.argv.indexOf('--data');
const DATA = at !== -1 ? `${process.argv[at + 1]}/` : new URL('../native/RocketRides/Data/', import.meta.url).pathname;
const files = await Promise.all(['city', 'kit'].map((n) => readRRSC(`${DATA}${n}.bin`)));
const [city, kit] = files.map((f) => f.header);

let passed = 0, total = 0;
const check = (name, ok, detail = '') => {
  total += 1;
  if (ok) passed += 1;
  else console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
};

// The app decodes each header whole, and one missing field refuses the file: the load bar stops a quarter of the way
// and the game never starts. It shipped on 2027-01-02, off six emptied geometries with no `position` that nothing
// even drew. What is required is read out of the Swift, so a field added there is asked for here.
{
  const swift = ['Scene', 'Kit'].map((f) => readFileSync(new URL(`../native/RocketRides/RocketRides/Render/${f}.swift`, import.meta.url), 'utf8')).join('\n');
  const number = (v) => typeof v === 'number' && Number.isFinite(v);
  const is = {
    Int: Number.isInteger, Float: number, Double: number, Bool: (v) => typeof v === 'boolean', String: (v) => typeof v === 'string',
    '[Float]': (v) => Array.isArray(v) && v.every(number), '[Int]': (v) => Array.isArray(v) && v.every(Number.isInteger),
  };
  for (const [struct, list] of [['Geometry', 'geometries'], ['Draw', 'draws'], ['Texture', 'textures'], ['KitNodeData', 'nodes']]) {
    const body = swift.match(new RegExp(`struct ${struct}: Decodable \\{([\\s\\S]*?)\\n *\\}`))?.[1].replace(/\/\/.*/g, '') ?? '';
    const fields = [...body.matchAll(/\b(?:let|var) (\w+): ([\w[\]]+)(\??)/g)].filter(([, , type]) => is[type]);
    check(`${struct}'s fields are read out of the Swift`, fields.some(([, , , opt]) => !opt));
    for (const [file, header] of [['city', city], ['kit', kit]]) {
      const bad = (header[list] ?? []).flatMap((x, i) => fields
        .filter(([, k, type, opt]) => (x[k] == null ? !opt : !is[type](x[k]))).map(([, k]) => `${i}.${k}`));
      check(`${file}.bin: the app can read every one of its ${list}`, !bad.length, `${bad.length} bad, first ${bad.slice(0, 4).join(', ')}`);
    }
  }
}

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
// What the kit says of the city's draws by key: an edit to one of them moves its key and strands the entry.
{
  const keys = new Map(city.draws.map((d) => [d.key, d]));
  const said = { cityBlending: Object.keys(kit.cityBlending), cityEmissiveMap: kit.cityEmissiveMap, cityBloom: Object.keys(kit.cityBloom ?? {}) };
  for (const [what, list] of Object.entries(said)) {
    const lost = list.filter((k) => !keys.has(k));
    check(`${what} names draws the city has`, lost.length === 0, lost.join(' '));
  }
  const dark = city.draws.filter((d) => /^billboard-(neon|face)$/.test(d.name) && !(kit.cityBloom?.[d.key] > 0));
  check('every glowing billboard blooms', dark.length === 0, dark.map((d) => `${d.name} ${d.key}`).join(' '));
}
sway('dry city', kit.treeSway, city, city.draws);

// The app paints the mirror ball by rewriting its vertex colours. A graft lost the flag that draws them
// (#1115), and the ball shipped plain white.
{
  const ball = kit.draws.find((d) => d.name === 'taxi-part-disco-ball');
  check('the mirror ball draws its tiles in colour', ball?.vertexColors === true && kit.geometries[ball.geometry].color != null,
    `vertexColors ${ball?.vertexColors}`);
}

// With a set of the garage's wheels on, the app folds away the shell's vertices from `bodyCount` on: its stock rear
// wheels. A graft that kept the old count (2026-12-30, the underside) would have folded a piece of the car too.
{
  const shell = kit.nodes.find((n) => n.name === 'taxi-shell');
  const wheel = streetParts().wheel(0, 1).attributes.position.count;
  const { vertices } = kit.geometries[kit.draws[shell.draw].geometry];
  check('the shell ends in its two stock wheels', vertices - shell.bodyCount === wheel * 2,
    `${vertices} vertices, ${shell.bodyCount} of body, ${wheel} a wheel`);
}

// The holiday bulbs hang on trees the kit does not name, so ambient.json says which bulb sways with which
// (tools/ambientstate/holidaysway.mjs). A set of another city's leaves every bulb in the app still.
const { sets } = JSON.parse(readFileSync(`${DATA}ambient.json`, 'utf8')).holidaysway;
sets.forEach((set, k) => {
  const bulbs = kit.draws.find((d) => d.name === `holiday-bulbs-${k}`);
  const m = bulbs && files[1].blob.subarray(bulbs.instanceMatrix, bulbs.instanceMatrix + 64);
  const first = m && [48, 52, 56].map((at) => m.readFloatLE(at));
  check(`holiday bulbs ${k}: ambient.json has the kit's`, bulbs?.instances === set.count
    && first.every((v, i) => Math.abs(v - set.check[i]) < 1e-3), `${bulbs?.instances} in the kit, ${set.count} in ambient.json`);
});

// The holiday and snow cities swap meshes of the bake for the kit's own, by key.
const keys = new Set(city.draws.map((d) => d.key));
for (const [name, v] of Object.entries(kit.cityVariants)) {
  const lost = v.hides.filter((k) => !keys.has(k));
  check(`${name}: every mesh it hides is in the city`, !lost.length, `${lost.join(', ')} would draw twice`);
  sway(name, v.treeSway, kit, kit.draws.filter((d) => d.top === name));
}

console.log(`${passed}/${total} checks passed`);
process.exit(passed === total ? 0 : 1);
