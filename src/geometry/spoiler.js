import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

/**
 * The street racer's wing (game/race.js), which is also the garage's rear spoiler (Tyler, 2026-12-27: "Can we try
 * the existing spoiler from the street racer car?"): a flat blade, an end plate at each tip and two struts with
 * their feet buried in the deck at `foot`. The blade is raked a touch by being deeper than it is thick.
 */
export function racerWingParts({ x, y, span, foot, paint = 'racerWing' }) {
  const box = (w, h, d, ax, ay, az) =>
    setFinish(bakeColor(new THREE.BoxGeometry(w, h, d).translate(ax, ay, az), color(paint)), FINISH.PAINT);
  const strutH = y - foot;
  return [
    box(0.5, 0.08, span, x, y, 0),
    ...[1, -1].map((s) => box(0.6, 0.34, 0.06, x, y - 0.08, s * (span / 2 - 0.03))),
    ...[1, -1].map((s) => box(0.1, strutH + 0.05, 0.1, x, foot + strutH / 2 - 0.025, s * (span / 1.04) * 0.28)),
  ];
}

/**
 * The taxi's, as far over its roof as the wing stands over the racer's. Red (Tyler's pick, 2026-12-27): the racer's
 * near-black wing all but vanished against the asphalt at play zoom.
 */
const ON_TAXI = { x: -1.42, y: 2.23, span: 1.7 * 1.04, foot: 1.51, paint: 'partRed' };

export function spoilerGeometry() {
  const parts = racerWingParts(ON_TAXI);
  parts.forEach((p) => p.deleteAttribute('uv'));
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}
