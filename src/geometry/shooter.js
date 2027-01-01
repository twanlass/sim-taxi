import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { color } from '../palette.js';
import { bakeColor, FINISH, setFinish } from '../util/geo.js';

/**
 * A photographer leaning out of a black car's side window (game/paparazzi.js), camera at the eye.
 *
 * The black car alone was "not like super clear" (Tyler, 2027-01-01): at play zoom it is one more dark
 * car. What says *paparazzi* at 8 px a unit is somebody hanging out of it with a camera, so the figure
 * is a third over life size, in a pale shirt the black roof sets off, and the camera is as big as the
 * head. Built like the block people (geometry/people.js), as one mesh: it turns as a whole.
 *
 * Origin at the window sill, facing +X, standing straight: paparazzi.js tips it outward. Everything below
 * y = 0 is inside the car.
 */
export const SHOOTER_EYE = Object.freeze({ x: 0.95, y: 1.22 });

export function shooterGeometry() {
  const parts = [];
  const box = (size, hex, at, { turn = null, round = 0.1, finish = FINISH.MATTE } = {}) => {
    const geo = new RoundedBoxGeometry(...size, 1, Math.min(round, 0.45 * Math.min(...size)));
    geo.deleteAttribute('uv');
    if (turn) geo.rotateZ(turn);
    geo.translate(...at);
    // `bakeColor` flattens the normals; the rounded box's own are what make its edges round.
    const normals = geo.attributes.normal.clone();
    const painted = bakeColor(geo, color(hex));
    painted.setAttribute('normal', normals);
    parts.push(setFinish(painted, finish));
  };
  box([0.5, 0.95, 0.84], 'shooterShirt', [0, 0.32, 0]);
  box([0.56, 0.6, 0.6], 'shooterSkin', [0.04, 1.12, 0], { round: 0.14 });
  box([0.64, 0.24, 0.68], 'shooterHair', [-0.02, 1.44, 0]);
  box([0.2, 0.44, 0.66], 'shooterHair', [-0.24, 1.2, 0], { round: 0.08 });
  // Upper arms out, forearms up to the camera.
  for (const side of [-1, 1]) {
    box([0.62, 0.24, 0.24], 'shooterShirt', [0.3, 0.74, side * 0.5], { turn: 0.5 });
    box([0.24, 0.24, 0.24], 'shooterSkin', [0.6, 1.0, side * 0.42], { round: 0.08 });
  }
  box([0.3, 0.46, 0.7], 'shooterCamera', [0.56, 1.16, 0], { round: 0.06 });
  box([0.36, 0.36, 0.36], 'shooterCamera', [0.86, 1.14, 0], { round: 0.12 });
  box([0.06, 0.26, 0.26], 'shooterLens', [1.03, 1.14, 0], { round: 0.02, finish: FINISH.GLASS });
  // The flashgun on top of it.
  box([0.22, 0.2, 0.4], 'paparazziFlash', [0.58, 1.49, 0], { round: 0.05 });
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}
