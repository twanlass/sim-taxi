import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { createPerson } from './person.js';

// Santa's sleigh, his reindeer and the presents he drops — the off-duty Santa event
// (game/santarun.js). Every part is a box or a ball, like the rest of the city; nothing here is a
// copy of anyone's sleigh but the one in everybody's head: red tub, gold trim, curled runners, a
// sack in the back, two pairs of reindeer, and the lead one's nose.
//
// Built facing +X with the runners' undersides at y = 0. Two meshes and a figure: the sleigh (tub,
// runners, sack, harness), the team (all four reindeer, so the gallop bob is one transform), and
// Santa, who is the city's own Santa (`setSanta` in geometry/person.js) standing at the reins.
//
// Everything stands proud of whatever it lies against by at least 0.02, or is buried in it: two
// faces on one plane is a tie the z-fight scan finds.

/** How much bigger than life the whole rig is drawn: at play zoom a true-size sleigh is ~25px. */
export const SLEIGH_SCALE = 1.35;
/** Side of a present's wrapping, in world units: a shade over the flatbed's crate, so it reads. */
export const PRESENT_SIZE = 1.05;
/** A present's height over its side. */
export const PRESENT_H = 0.78;

/** A box of `w × h × d` centred on (x, y, z), turned `rz` about Z, then `ry` about Y. */
function box(parts, w, h, d, x, y, z, col, rz = 0, ry = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (rz) geo.rotateZ(rz);
  if (ry) geo.rotateY(ry);
  geo.translate(x, y, z);
  parts.push(bakeColor(geo, new THREE.Color(col)));
}

function merged(parts) {
  const geo = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return geo;
}

/** The tub, the runners, the sack and the reins. */
export function sleighGeometry() {
  const parts = [];
  const red = PALETTE.santaRed;
  const gold = PALETTE.sleighTrim;
  const iron = PALETTE.sleighRunner;
  // Runners: a long bar each side, a curl up at the nose, three struts up to the tub.
  for (const z of [-0.62, 0.62]) {
    box(parts, 3.2, 0.12, 0.12, 0, 0.06, z, iron);
    box(parts, 0.7, 0.12, 0.12, 1.78, 0.3, z, iron, 0.95);
    box(parts, 0.12, 0.34, 0.12, 2.0, 0.66, z, iron, -0.35);
    for (const x of [-0.95, 0, 0.95]) box(parts, 0.1, 0.5, 0.1, x, 0.33, z, gold);
  }
  // The tub, its raised back, and a prow sloping up at the front.
  box(parts, 2.6, 0.75, 1.4, -0.1, 0.92, 0, red);
  box(parts, 0.45, 1.35, 1.4, -1.25, 1.33, 0, red);
  box(parts, 0.7, 0.42, 1.4, 1.3, 1.27, 0, red, 0.55);
  // Gold trim round the tub, standing 0.02 proud of its sides, front and back.
  box(parts, 2.64, 0.12, 1.44, -0.1, 1.17, 0, gold);
  box(parts, 0.49, 0.12, 1.44, -1.25, 1.98, 0, gold);
  // The seat back's dark lining, facing forward, proud of the back panel's front face.
  box(parts, 0.04, 0.8, 1.1, -1.0, 1.55, 0, PALETTE.sleighSeat);
  // The sack behind Santa, and three presents peeking out of it.
  const sack = new THREE.IcosahedronGeometry(0.62, 1);
  sack.scale(1, 0.95, 1.05);
  sack.translate(-0.62, 1.62, 0);
  parts.push(bakeColor(sack, new THREE.Color(PALETTE.santaSack)));
  PALETTE.presentWraps.slice(0, 3).forEach((col, k) => {
    box(parts, 0.38, 0.32, 0.38, -0.62 + (k - 1) * 0.28, 2.18 + (k % 2) * 0.06, (k - 1) * 0.18, col, 0, 0.4 * k);
  });
  // The reins: two lines from the prow to the front pair's collars.
  for (const z of [-0.6, 0.6]) box(parts, 4.0, 0.06, 0.06, 3.55, 1.35, z, PALETTE.harness);
  return merged(parts);
}

/** One reindeer about its own body centre, facing +X, legs out in the flying gallop. */
function reindeerParts(parts, ox, oy, oz, rudolph) {
  const brown = PALETTE.reindeer;
  const belly = PALETTE.reindeerBelly;
  const b = (w, h, d, x, y, z, col, rz = 0) => box(parts, w, h, d, ox + x, oy + y, oz + z, col, rz);
  b(1.2, 0.55, 0.5, 0, 0, 0, brown);
  b(1.0, 0.16, 0.54, 0, -0.22, 0, belly);
  b(0.28, 0.62, 0.28, 0.6, 0.36, 0, brown, -0.5);
  b(0.5, 0.3, 0.3, 0.86, 0.66, 0, brown);
  b(0.14, 0.14, 0.14, 1.15, 0.63, 0, rudolph ? PALETTE.rudolphNose : PALETTE.sleighRunner);
  for (const z of [-0.1, 0.1]) {
    b(0.05, 0.42, 0.05, 0.76, 0.98, z * 1.4, PALETTE.antler, z > 0 ? -0.25 : 0.25);
    b(0.26, 0.05, 0.05, 0.84, 1.08, z * 1.9, PALETTE.antler);
  }
  // Front legs reaching forward, hind legs kicked back.
  for (const z of [-0.15, 0.15]) {
    b(0.12, 0.62, 0.12, 0.62, -0.38, z, brown, 1.0);
    b(0.12, 0.62, 0.12, -0.62, -0.38, z, brown, -1.0);
  }
  b(0.16, 0.16, 0.16, -0.66, 0.16, 0, belly);
}

/** The team: two pairs ahead of the sleigh, the front left one Rudolph. */
export function reindeerGeometry() {
  const parts = [];
  for (const [x, rud] of [[3.2, false], [5.2, true]]) {
    reindeerParts(parts, x, 1.35, -0.62, rud);
    reindeerParts(parts, x + 0.15, 1.35, 0.62, false);
  }
  return merged(parts);
}

/**
 * The whole rig, as a group facing +X. `bob(t)` gallops the team and rocks the sleigh; Santa
 * stands at the reins in the city's Santa kit.
 */
export function createSleigh() {
  const group = new THREE.Group();
  group.name = 'santa-sleigh';
  const rig = new THREE.Group();
  rig.scale.setScalar(SLEIGH_SCALE);
  group.add(rig);
  // The plain prop program every building already linked, so the sleigh's first frame compiles
  // nothing. That program carries the snow cover, so the tub and the team's backs catch a little of
  // it, which reads as weather rather than as a bug.
  const material = propMaterial();
  const sleigh = new THREE.Mesh(sleighGeometry(), material);
  sleigh.castShadow = true;
  rig.add(sleigh);
  const team = new THREE.Mesh(reindeerGeometry(), material);
  team.castShadow = true;
  rig.add(team);
  const santa = createPerson({ pickable: null });
  santa.setSanta?.(true);
  santa.group.rotation.y = Math.PI / 2;
  santa.group.position.set(-0.1, 0.55, 0);
  santa.group.scale.multiplyScalar(0.8);
  santa.group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  rig.add(santa.group);
  return {
    group,
    bob(t) {
      team.position.y = 0.18 * Math.sin(t * 9);
      team.rotation.z = 0.03 * Math.sin(t * 9 + 1);
      sleigh.rotation.z = 0.04 * Math.sin(t * 2.3);
      santa.group.rotation.z = sleigh.rotation.z;
    },
  };
}

/**
 * A present, in two halves: the wrapping (white, to be tinted per present by `instanceColor`) and
 * the ribbon and bow in gold. Sat on the ground at y = 0. The ribbon bands stand 0.02 proud of the
 * paper all round, and cross each other in one colour, which is no tie.
 */
export function presentGeometry() {
  const s = PRESENT_SIZE;
  const h = PRESENT_H * s;
  const paperParts = [];
  box(paperParts, s, h, s, 0, h / 2, 0, '#FFFFFF');
  const ribbon = [];
  const r = PALETTE.presentRibbon;
  box(ribbon, s + 0.04, h + 0.04, 0.2, 0, h / 2, 0, r);
  box(ribbon, 0.2, h + 0.04, s + 0.04, 0, h / 2, 0, r);
  box(ribbon, 0.36, 0.2, 0.16, -0.12, h + 0.11, 0, r, 0.35, 0.6);
  box(ribbon, 0.36, 0.2, 0.16, 0.12, h + 0.11, 0, r, -0.35, -0.6);
  return { paper: merged(paperParts), ribbon: merged(ribbon) };
}
