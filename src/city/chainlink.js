import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from '../palette.js';
import { bakeColor, hash01, propMaterial, stampEntry } from '../util/geo.js';
import { edgeLots } from './grid.js';

// The chain link across the alley between the police station and the works (`fence` on a lot, city/blockswaps.js; Tyler,
// 2026-12-30: "add a lil chainlink fence between the buildings"). The wire is real geometry, one thin bar a wire: a cut-out
// texture this fine shimmers at play zoom, and the diamonds here are over twice a real fence's for the same reason.
// A mesh of its own, so that it stops the taxi as the thin line it is: in the city's height field it would join the two
// buildings into one box, with the mouth of the alley solid in front of it (`MERGE_GAP`, game/freedrive.js).

const TALL = 2.5;
/** Along the ground from one diamond to the next. */
const DIAMOND = 0.62;
const WIRE = 0.05;
const POST_R = 0.09;
const POST_PITCH = 2.1;

/** The fence: `{ mesh, box }`, `box` being what the taxi runs into, or null. It stands on the lots' paving at `y`. */
export function createChainlink(y) {
  const run = edgeLots().find((l) => l.fence)?.fence;
  if (!run) return null;
  const { x, z0, z1 } = run;
  const long = z1 - z0;
  const [foot, top] = [y + 0.12, y + TALL];
  const tall = top - foot;
  const parts = [];
  const put = (g) => parts.push(bakeColor(g, PALETTE.chainlink));
  // Each way's wires are a hair off the other's, so they cross without sharing a face.
  for (const way of [-1, 1]) {
    for (let at = DIAMOND / 2 - tall; at < long; at += DIAMOND) {
      const [a, b] = [Math.max(0, at), Math.min(long, at + tall)];
      if (b - a < 0.1) continue;
      const mid = (a + b) / 2;
      const g = new THREE.BoxGeometry(WIRE, WIRE, (b - a) * Math.SQRT2);
      g.rotateX((-way * Math.PI) / 4);
      g.translate(x + way * 0.03, foot + mid - at, way > 0 ? z0 + mid : z1 - mid);
      put(g);
    }
  }
  for (const h of [foot, top]) put(new THREE.BoxGeometry(0.13, 0.11, long).translate(x, h, (z0 + z1) / 2));
  // The posts go down to the road, which is a kerb lower than the lots.
  const n = Math.round(long / POST_PITCH);
  for (let k = 0; k <= n; k++) {
    put(new THREE.CylinderGeometry(POST_R, POST_R, top + 0.15, 7).translate(x, (top + 0.15) / 2, z0 + POST_R + ((long - 2 * POST_R) * k) / n));
  }
  const merged = mergeGeometries(parts.map((g) => { g.deleteAttribute('uv'); return g; }), false);
  parts.forEach((g) => g.dispose());
  const mesh = new THREE.Mesh(stampEntry(merged, x, (z0 + z1) / 2, hash01(x, z0)), propMaterial());
  mesh.name = 'chainlink';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, box: { cx: x, cz: (z0 + z1) / 2, hx: 0.15, hz: long / 2 } };
}
