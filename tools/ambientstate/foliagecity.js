/**
 * Every tree the city plants, in main.js's order, for the leaves / foliage sections and their
 * traces. Not a section itself (the driver loads `*.mjs`).
 *
 * `plantedCrowns()` (city/props.js) is one global list every planter appends to, and main.js reads
 * it after the river's banks (seed + 44), the north park (+53), the south shore (+61), the buildings' courtyards (+22), the
 * props (+33) and the graveyard (+131), in that order (main.js L1146–L1240). The order is the order
 * `foliageHits` is walked in, so it is the order two bursts on one frame draw from the rng. Whatever
 * the caller has already built is set aside, the six are built afresh in that order, and the list
 * is put back as it was found.
 */
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { PALETTE } from '../../src/palette.js';
import { KERB_H } from '../../src/city/ground.js';
import { createRiver } from '../../src/city/river.js';
import { createNorthPark } from '../../src/city/northpark.js';
import { createSouthShore } from '../../src/city/southshore.js';
import { createBuildings } from '../../src/city/buildings.js';
import { createProps, parkPlots, plantedCrowns } from '../../src/city/props.js';
import { createGraveyard } from '../../src/city/graveyard.js';

let built = null;

export function foliageCity({ seed, layout }) {
  if (built && built.seed === seed && built.layout === layout) return built;
  const planted = plantedCrowns();
  const before = planted.slice();
  planted.length = 0;
  const river = createRiver(makeRng(seed + 44), layout);
  createNorthPark(makeRng(seed + 53));
  createSouthShore(makeRng(seed + 61));
  createBuildings(makeRng(seed + 22), layout);
  const props = createProps(makeRng(seed + 33), layout);
  if (layout.graveyardBlock) createGraveyard(layout.graveyardBlock, makeRng(seed + 131));
  const crowns = planted.slice();
  planted.length = 0;
  planted.push(...before);

  // main.js L3218: the park plots the squall's leaves fall in, and the park crowns they fall from.
  const leafPlots = parkPlots(layout).map((p) => p.bounds);
  const parkCrowns = props.crowns.filter((c) => leafPlots.some(({ x0, z0, x1, z1 }) => c.tx >= x0 && c.tx <= x1 && c.tz >= z0 && c.tz <= z1));

  // main.js L3226: one entry per trunk off its biggest lobe, then one per flower bed. `post` is 0 on
  // the default path (`TREE_WALL = !TREE_SWAY`, and the sway is on).
  const trees = new Map();
  for (const c of crowns) {
    const key = `${c.tx},${c.tz}`;
    const t = trees.get(key);
    if (!t || c.r > t.r) trees.set(key, { kind: 'tree', x: c.tx, z: c.tz, y: c.y, r: c.r, color: c.color });
  }
  for (const t of river?.sandbar?.planted ?? []) {
    const tree = trees.get(`${t.x},${t.z}`);
    if (tree) tree.bank = true;
  }
  for (const t of trees.values()) t.post = 0;
  const beds = (props.beds ?? []).map((b) => ({
    kind: 'bed', x: b.x, z: b.z, y: KERB_H + b.radius * 0.6, r: b.radius, color: new THREE.Color(PALETTE.foliage),
  }));
  const foliageHits = [...trees.values(), ...beds].map((f) => ({ ...f, inside: false }));
  built = { seed, layout, props, crowns, leafPlots, parkCrowns, foliageHits };
  return built;
}
