// The two of the garage's cards that are not parts: a wrench over a hammer for the repair, and the die.
// Loaded by the page tools/shopcards.mjs drives, never by the game.
import * as THREE from 'three';
import { bench } from '../src/geometry/garageroom.js';
import { GARAGE_ROOM as C } from '../src/palette.js';
import { propMaterial } from '../src/util/geo.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export { THREE };

const mesh = (b) => {
  const all = [...b.lists.matte, ...b.lists.metal].map((g) => {
    const flat = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(flat.attributes)) if (!['position', 'normal', 'color'].includes(k)) flat.deleteAttribute(k);
    return flat;
  });
  return new THREE.Mesh(mergeGeometries(all), propMaterial({ smooth: true }));
};

export function createCardProps() {
  const kit = bench();
  const w = kit.at(0, 0, 0.14, [0, 0, -0.75]);
  w.panel(0.26, 1.5, 0.12, 0.05, C.steel, 0, 0, 0);
  w.ring(0.27, 0.12, C.steel, 0, -0.95, 0);
  w.ring(0.3, 0.13, C.steel, 0, 1, 0, { arc: 4.4, turn: [0, 0, 2.5] });
  const h = kit.at(0, 0, -0.14, [0, 0, 0.75]);
  h.cyl(0.11, 2.1, C.handle, 0, -0.15, 0);
  h.panel(1, 0.36, 0.36, 0.07, C.red, 0, 0.98, 0);

  const die = bench();
  die.panel(2, 2, 2, 0.32, C.red, 0, 0, 0);
  const pip = (x, y, z, turn) => die.cyl(0.21, 0.04, C.paper, x, y, z, { turn });
  const s = 0.5;
  for (const [x, y] of [[-s, s], [s, s], [0, 0], [-s, -s], [s, -s]]) pip(x, y, 1, [Math.PI / 2, 0, 0]);
  for (const [z, y] of [[-s, s], [0, 0], [s, -s]]) pip(1, y, z, [0, 0, Math.PI / 2]);
  for (const [x, z] of [[-s, s], [s, -s]]) pip(x, 1, z, [0, 0, 0]);

  // The ejector seat on the taxi is a hatch in the roof, which on a card is a gray square. This is what is under it.
  const seat = bench();
  for (let i = 0; i < 5; i++) seat.ring(0.42, 0.075, C.steel, 0, -1.35 + i * 0.24, 0, { turn: [Math.PI / 2 + 0.12, 0, 0] });
  seat.panel(1.3, 0.12, 1.1, 0.05, C.iron, 0, -0.2, 0);
  seat.panel(1.3, 0.34, 1.15, 0.14, C.red, 0, 0.02, 0.05);
  const back = seat.at(0, 0.1, -0.5, [-0.16, 0, 0]);
  back.panel(1.3, 1.3, 0.32, 0.14, C.red, 0, 0.7, 0);
  back.panel(0.74, 0.4, 0.3, 0.13, C.redDark, 0, 1.52, 0);
  for (const x of [-0.36, 0.36]) back.panel(0.14, 1.2, 0.05, 0.02, C.hazard, x, 0.68, 0.17);
  return [['eject', mesh(seat), [0.6, 0.35, 1]], ['repair', mesh(kit), [0.15, 0.25, 1]], ['dice', mesh(die), [0.65, 0.6, 1]]];
}
