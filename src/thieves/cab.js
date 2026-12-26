// A cab in a player's paint: the game's own taxi (geometry/taxi.js) with its yellow swapped.
import * as THREE from 'three';
import { color } from '../palette.js';

/**
 * Repaint every vertex that is a shade of the taxi's yellow. The body is one merged mesh with its
 * colours baked in, so there is no material to tint without tinting the tyres too.
 */
export function repaint(group, hex) {
  const from = color('taxiBody');
  const to = new THREE.Color(hex);
  const hsl = {};
  const want = from.getHSL({}).h;
  const c = new THREE.Color();
  const peak = Math.max(from.r, from.g, from.b);
  const done = new Map();
  group.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name === 'ghostRim') { o.material.color?.copy(to); return; }
    if (!o.geometry.attributes.color) return;
    if (done.has(o.geometry)) { o.geometry = done.get(o.geometry); return; }
    const geometry = o.geometry.clone();
    done.set(o.geometry, geometry);
    o.geometry = geometry;
    const at = geometry.attributes.color;
    for (let k = 0; k < at.count; k++) {
      c.fromBufferAttribute(at, k).getHSL(hsl);
      if (hsl.s < 0.6 || Math.abs(hsl.h - want) > 0.035) continue;
      const shade = Math.max(c.r, c.g, c.b) / peak;
      at.setXYZ(k, to.r * shade, to.g * shade, to.b * shade);
    }
  });
  return group;
}
