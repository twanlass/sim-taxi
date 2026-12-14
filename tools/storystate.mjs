/**
 * What the story events need to know about the standing city, for the native port (docs/native.md,
 * slice 5). Modelled on tools/simstate.mjs.
 *
 *   node tools/storystate.mjs [--seed 71624] [--out native/RocketRides/Data/story.json]
 *
 * Builds the layout and the buildings headless and writes what the Swift modules read instead of
 * re-deriving it from mesh builders they do not port: where the bank stands and where its door is
 * (city/bank.js), and the constants each module takes from geometry. One key per module.
 */
import { writeFileSync } from 'node:fs';
import { stubDom } from './storytrace/_common.mjs';

stubDom();
const { makeRng } = await import('../src/util/rng.js');
const { createLayout } = await import('../src/city/layout.js');
const { createBuildings } = await import('../src/city/buildings.js');
const { bankFrontage } = await import('../src/city/bank.js');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', '71624'));
const out = arg('out', 'native/RocketRides/Data/story.json');

const layout = createLayout(makeRng(seed));
const city = createBuildings(makeRng(seed + 22), layout);   // main.js L1175
createLayout(makeRng(seed));   // the builders are no purer than createLayout: put this city's network back

const state = { seed };

// --- the bank (game/robbery.js, game/bankjob.js): `city.bank`, without its dome's geometry ---------
{
  const { domeGeometry, ...site } = city.bank ?? {};
  state.bank = city.bank ? site : null;
  state.bankFrontage = city.bank ? bankFrontage(city.bank) : null;
}

// --- game/bankjob.js, game/policeheli.js (the scene set adds its keys here) -------------------------

// --- game/race.js (the race set adds its keys here) -------------------------------------------------

// --- game/cashtrail.js and the other effects (the effects set adds its keys here) -------------------

writeFileSync(out, JSON.stringify(state));
console.log(`${out}: ${Object.keys(state).join(', ')}, ${(JSON.stringify(state).length / 1024).toFixed(1)} KB`);
