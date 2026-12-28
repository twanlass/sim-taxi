import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

/**
 * The street racer's wing (game/race.js), which is also the garage's rear spoiler (Tyler, 2026-12-27: "Can we try
 * the existing spoiler from the street racer car?"): a flat blade, an end plate at each tip and two struts with
 * their feet buried in the deck at `foot`, under the middle of the blade unless `strut` moves them. The blade is
 * raked a touch by being deeper than it is thick, and `tilt` (radians) turns its nose down.
 */
export function racerWingParts({ x, y, span, foot, paint = 'racerWing', strut = x, tilt = 0 }) {
  const box = (w, h, d, ax, ay, az) =>
    setFinish(bakeColor(new THREE.BoxGeometry(w, h, d).translate(ax, ay, az), color(paint)), FINISH.PAINT);
  // Swung about the middle of the blade, end plates and all.
  const wing = (...at) => box(...at).rotateZ(-tilt).translate(x, y, 0);
  const strutH = y - (strut - x) * Math.tan(tilt) - foot;
  return [
    wing(0.5, 0.08, span, 0, 0, 0),
    ...[1, -1].map((s) => wing(0.6, 0.34, 0.06, 0, -0.08, s * (span / 2 - 0.03))),
    ...[1, -1].map((s) => box(0.1, strutH + 0.05, 0.1, strut, foot + strutH / 2 - 0.025, s * (span / 1.04) * 0.28)),
  ];
}

/**
 * The taxi's, as far over its roof as the wing stands over the racer's. Red (Tyler's pick, 2026-12-27): the racer's
 * near-black wing all but vanished against the asphalt at play zoom.
 * Its nose is down 16 degrees (Tyler, 2026-12-27: "a little bit of angle to it"); by 24 the blade is nearly edge on to the
 * camera from behind, and little red is left. The racer's stays flat.
 * The blade hangs over the tail, its struts further forward where there is still deck to stand on: any further up
 * the trunk and the cowboy hat's brim goes through it, and the disco ball does as soon as the lid flaps. Only the
 * sombrero and the cowboy hat still brush it, at the top of a hard flap.
 */
const ON_TAXI = { x: -1.82, strut: -1.63, y: 2.23, span: 1.7 * 1.04, foot: 1.41, paint: 'partRed', tilt: 0.28 };

export function spoilerGeometry() {
  const parts = racerWingParts(ON_TAXI);
  parts.forEach((p) => p.deleteAttribute('uv'));
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}
