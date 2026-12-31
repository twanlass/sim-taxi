/**
 * game/fire.js for the native port: what Game/Fire.swift reads rather than works out again. The
 * blocks a fire can break out on (the layout's built blocks, in the layout's own order, which is
 * the order `candidates()` walks), the pools' colours as three holds them, and where the ladder's
 * turntable and its nozzle sit on the engine (geometry/firetruck.js), in doubles. Nothing here is
 * read from the running game: the sites themselves are found at run time from the sightline field.
 */
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { planTrades } from '../../src/city/blockswaps.js';
import { color } from '../../src/palette.js';
import { createFireTruckMesh, NOZZLE_LOCAL } from '../../src/geometry/firetruck.js';

export function state({ seed }) {
  const layout = planTrades(createLayout(makeRng(seed)), seed);
  const engine = createFireTruckMesh();
  const rgb = (name) => { const c = color(name); return [c.r, c.g, c.b]; };
  return {
    blocks: [...layout].filter((b) => b.type === 'built').map((b) => ({
      bi: b.bi, bj: b.bj, bounds: { x0: b.bounds.x0, x1: b.bounds.x1, z0: b.bounds.z0, z1: b.bounds.z1 },
    })),
    colors: { flameCore: rgb('flameCore'), flameTip: rgb('flameTip'), smoke: rgb('smoke'), steam: rgb('steam'), hoseWater: rgb('hoseWater') },
    ladderYaw: engine.ladderYaw.position.toArray(),
    nozzle: NOZZLE_LOCAL.toArray(),
  };
}
