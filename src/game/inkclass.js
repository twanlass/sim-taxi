/**
 * What the ink (game/gpuink.js) knows about a pixel beyond its color and depth: whose it is. One number
 * a pixel, in the channel the frame's second attachment had free, so an outline can be heavy on what can hit you
 * and thin on what cannot.
 *
 * The class hangs off the object (`inkAs`) and covers everything under it. A uniform that three reads once per
 * object drawn carries it, as the bloom's level does (game/gpubloom.js), so no material gets a program of its own.
 *
 * A car can turn police and back, so that is marked per instance, in the last row of its matrix: always zero in a
 * transform, and three drops it when it places the vertices.
 */
import { OutputStructNode } from 'three/webgpu';
import { Fn, buffer, float, instanceIndex, mix, output, step, uniform, varying, vec4 } from 'three/tsl';

/** `outline`: a silhouette and nothing inside it, for a thing whose detail is all small paint (the roof donut's sprinkles). `haze`: whatever
 *  the sky has mostly taken, written by the frame's layout and never given to a mesh. */
export const INK = { scenery: 0, outline: 1 / 32, haze: 3 / 64, card: 1 / 16, ground: 1 / 8, person: 2 / 8, cop: 3 / 8, traffic: 1 / 2, taxi: 1 };
export const inkAs = (object, kind) => {
  object.userData.ink = INK[kind];
  return object;
};

/**
 * A material's own say in the frame's `share` attachment, and its plain color where there is no such attachment.
 *
 * With a layout set (game/gpuframe.js) three merges this into it. With none, it uses this *instead of* the color, for
 * any render target: Quality on Ultra has no occlusion frame, so the dust compiled to a shader with an empty output
 * struct, and every frame with a puff in it was thrown away whole, a black blink (2026-12-30).
 */
class ShareNode extends OutputStructNode {
  static get type() { return 'ShareNode'; }

  constructor(share) {
    super(output);
    this.outputNodes = { share };   // all that `MRTNode.merge` reads
  }
}

/** For a mesh that is there for its depth and too faint to see. The class blends by the pixel's alpha like all the rest, so
 *  one this faint leaves no mark, and the ink outlined the shape nobody was meant to see. This writes it whole. */
export const inkStamp = (material, kind) => {
  material.mrtNode = new ShareNode(vec4(0, 0, INK[kind], 1));
  return material;
};

/** For smoke and dust: they write no depth, so there is nothing of them to outline, but blending in a class of their own
 *  punched a hole in the taxi's behind them, and the ink drew its heavy outline round the hole (Tyler, 2026-12-28: "don't
 *  ink line the smoke"). This leaves what they drift over as it is. */
export const inkThrough = (material) => {
  material.mrtNode = new ShareNode(vec4(0));
  return material;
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
  const police = varying(buffer(array, 'mat4', Math.max(count, 1)).element(instanceIndex).element(0).w);
  return mix(ownClass, float(INK.cop), step(0.5, police));
})();

/** Whether the frame draws ink at all (main.js): the Settings row reads it, and off, no matrix is marked. */
export const inkState = { on: false };
/** Mark a police car in the matrix about to be written for it. A scared one (game/spook.js) is nothing to fear, so it loses the red line. */
export function stampPolice(matrix, car) {
  matrix.elements[3] = inkState.on && car.police && !car.scared ? 1 : 0;
}
