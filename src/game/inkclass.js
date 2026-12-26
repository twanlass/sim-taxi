/**
 * What the ink preview (game/gpuink.js) knows about a pixel beyond its color and depth: whose it is. One number
 * a pixel, in the channel the frame's second attachment had free, so an outline can be heavy on what can hit you
 * and thin on what cannot.
 *
 * The class hangs off the object (`inkAs`) and covers everything under it. A uniform that three reads once per
 * object drawn carries it, as the bloom's level does (game/gpubloom.js), so no material gets a program of its own.
 *
 * Traffic takes a range and not a number: a car's class rises with its speed. The speed rides in the last row
 * of its instance matrix, which is always zero in a transform and which three drops when it places the vertices.
 */
import { Fn, buffer, float, instanceIndex, uniform, varying } from 'three/tsl';

/** `outline`: a silhouette and nothing inside it, for a thing whose detail is all small paint (the roof donut's sprinkles). */
export const INK = { scenery: 0, outline: 1 / 32, card: 1 / 16, ground: 1 / 8, person: 2 / 8, cop: 3 / 8, traffic: 1 / 2, taxi: 1 };
/** How far a car at `FULL_PACE` stands above a stopped one. */
export const PACE_SPAN = 1 / 4;
/** World units a second at which a car counts as fully moving: half of cruising. */
const FULL_PACE = 4;

export const inkAs = (object, kind) => {
  object.userData.ink = INK[kind];
  return object;
};

const ownClass = uniform(0).onObjectUpdate(({ object, material }) => {
  // A headlight's pool and a disc on the road are light on a surface, not a thing standing there.
  if (material?.transparent && !material.depthWrite) return 0;
  for (let o = object; o; o = o.parent) if (o.userData.ink !== undefined) return o.userData.ink;
  // Leaf cards and grass: hundreds of cut-out edges to a tree, and a line round each was all noise.
  return material?.alphaTest > 0 && material.alphaMap ? INK.card : 0;
});

/** For the frame's layout. */
export const inkClass = Fn((builder) => {
  const { object } = builder;
  if (!object?.isInstancedMesh || object.userData.ink !== INK.traffic) return ownClass;
  const { array, count } = object.instanceMatrix;
  const pace = varying(buffer(array, 'mat4', Math.max(count, 1)).element(instanceIndex).element(0).w);
  return ownClass.add(pace.clamp(-1, 1).mul(float(PACE_SPAN)));
})();

export const paceState = { on: false };
// The pace that lands a car on the police's own class: a traffic car wears the livery for as long as it is one.
const COP_PACE = (INK.cop - INK.traffic) / PACE_SPAN;
/** Stamp a car's speed into the matrix about to be written for it. Off, the row stays zero. */
export function stampPace(matrix, car) {
  matrix.elements[3] = !paceState.on ? 0 : car.police ? COP_PACE : Math.min(1, Math.abs(car.v) / FULL_PACE);
}
