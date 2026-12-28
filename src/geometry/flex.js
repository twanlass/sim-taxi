import * as THREE from 'three';

// A round thing that bends: the boxing glove's spring and the roof goose's neck. Each is built straight,
// and then laid along a curve whenever its ends move. Scaling a straight one was the first build, and it
// can only point: a spring off the hood has to come out through the ram bar before it swings, and a goose's
// neck is an S.
//
// A few hundred points on the CPU, and only on the frames its ends move, so it needs no shader of its own.

const P = new THREE.Vector3();
const T = new THREE.Vector3();
const N = new THREE.Vector3();
const B = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);

/**
 * Make `geometry` one that bends. `along` answers how far along the curve vertex `i` belongs, 0..1; `mid` is
 * where the straight thing's axis is at that distance, on +x. Everything off the axis is carried along.
 */
export function flexible(geometry, along, mid) {
  const { position, normal } = geometry.attributes;
  const { count } = position;
  const u = new Float32Array(count);
  const off = position.array.slice();
  for (let i = 0; i < count; i++) {
    u[i] = along(i);
    off[i * 3] -= mid(u[i]);
  }
  position.setUsage(THREE.DynamicDrawUsage);
  normal.setUsage(THREE.DynamicDrawUsage);
  // It never leaves the car, and a sphere measured on its first pose would be wrong for the next.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 8);
  geometry.userData.flex = { u, off, facing: normal.array.slice() };
  return geometry;
}

/**
 * Lay it along the cubic `a b c d`. `wide(u)` is how thick it is there, times its own; `deep` squeezes it
 * along the curve, for a coil with no room between its turns. `across` is which way a flat thing's width lies
 * where the curve may cross the car's z, as a dog's ear does folding over.
 */
export function flexTo(geometry, a, b, c, d, wide = null, deep = 1, across = null) {
  const { u, off, facing } = geometry.userData.flex;
  const { position, normal } = geometry.attributes;
  let last = -1;
  let k = 1;
  for (let i = 0; i < u.length; i++) {
    if (u[i] !== last) {
      last = u[i];
      const t = last;
      const s = 1 - t;
      P.set(0, 0, 0).addScaledVector(a, s * s * s).addScaledVector(b, 3 * s * s * t).addScaledVector(c, 3 * s * t * t).addScaledVector(d, t * t * t);
      T.set(0, 0, 0).addScaledVector(a, -s * s).addScaledVector(b, s * s - 2 * s * t).addScaledVector(c, 2 * s * t - t * t).addScaledVector(d, t * t).normalize();
      // Sideways is measured off the car's own z, which none of them ever points along.
      if (across) {
        N.copy(across).addScaledVector(T, -T.dot(across)).normalize();
        B.crossVectors(T, N);
      } else {
        B.copy(Z).addScaledVector(T, -T.z).normalize();
        N.crossVectors(B, T);
      }
      k = wide ? wide(t) : 1;
    }
    const x = off[i * 3] * deep;
    const y = off[i * 3 + 1] * k;
    const z = off[i * 3 + 2] * k;
    position.setXYZ(i, P.x + T.x * x + N.x * y + B.x * z, P.y + T.y * x + N.y * y + B.y * z, P.z + T.z * x + N.z * y + B.z * z);
    const nx = facing[i * 3];
    const ny = facing[i * 3 + 1];
    const nz = facing[i * 3 + 2];
    normal.setXYZ(i, T.x * nx + N.x * ny + B.x * nz, T.y * nx + N.y * ny + B.y * nz, T.z * nx + N.z * ny + B.z * nz);
  }
  position.needsUpdate = normal.needsUpdate = true;
}
