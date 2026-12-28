/**
 * What the native app places its neighbors by (game/neighbors.js), into people.json's `neighbors`
 * section: the blocks they walk round, the lawns, the benches, the shop doors, and everything on a
 * sidewalk they keep off. The plan itself is the app's own (Game/Neighbors.swift), off its run seed.
 *
 *   node tools/neighborsstate.mjs [--url http://localhost:5199] [--out native/RocketRides/Data/people.json]
 *
 * Off the live page because only the game has the lamps, the street props, the bags and the shop
 * doors together. All of it is the city's, so one bake does for every run.
 *
 * Needs a dev server and Playwright on NODE_PATH, as kit.mjs does. Run after peoplestate.mjs, which
 * keeps the section it finds.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { NATIVE_CITY } from './nativecity.mjs';
import { openGame, NOT_PORTED } from './rrsc.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const base = arg('url', 'http://localhost:5199');
const out = arg('out', 'native/RocketRides/Data/people.json');

const query = `?seed=${NATIVE_CITY}&run=${NATIVE_CITY}&dev&governor=off&fixedstep&seedrandom=1&holiday=off${NOT_PORTED}`;
const { browser, page } = await openGame({ base, query, width: 852, height: 393, dpr: 1, adapter: arg('adapter', 'swiftshader') });
await page.waitForFunction(() => window.__taxi?.neighborPlan, null, { timeout: 240000 });
const neighbors = await page.evaluate(async () => {
  const { areas, points, doors, benches, blocks } = window.__taxi.neighborPlan;
  const { parkPlots } = await import('/src/city/props.js');
  const { squareBlock } = await import('/src/game/neighbors.js');
  const rect = (b) => ({ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1 });
  return {
    // Every block that is not the river, and whether it is a shop block whose kerb is its bounds.
    blocks: blocks.filter((b) => b.type !== 'river').map((b) => ({ ...rect(b.bounds), built: b.type === 'built' && squareBlock(blocks, b) })),
    plots: parkPlots(blocks).map((p) => ({ ...rect(p.bounds), central: Boolean(p.central) })),
    benches: benches.map(({ x, z, yaw }) => ({ x, z, yaw })),
    doors: doors.map(({ x, z, nx, nz, half }) => ({ x, z, nx, nz, half })),
    areas: areas.filter((a) => a.r === undefined).map(rect),
    points: [...points, ...areas.filter((a) => a.r !== undefined)].map(({ x, z, r }) => ({ x, z, r })),
  };
});
await browser.close();

const state = JSON.parse(readFileSync(out, 'utf8'));
state.neighbors = neighbors;
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: ${Object.entries(neighbors).map(([k, v]) => `${v.length} ${k}`).join(', ')}, ${neighbors.blocks.filter((b) => b.built).length} of the blocks to walk round`);
