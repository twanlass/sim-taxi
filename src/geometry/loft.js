import * as THREE from 'three';

// Lofting: closed outlines skinned into rounded, watertight shapes. What both taxis are cut from, the
// close-up one in the garage (src/garage/taximid.js) and the street one (streettaxi.js), which is how
// the two can be the same car at two densities.
const { sin, cos, abs, sign, PI } = Math;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z),
  V2 = (x, y) => new THREE.Vector2(x, y);

/** Skin a stack of closed outlines (equal point counts), capped at both ends. Non-indexed. */
export function skin(rings, { caps = true } = {}) {
  const P = [],
    tri = (a, b, c) => P.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z),
    n = rings[0].length;
  for (let r = 0; r < rings.length - 1; r++)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        a = rings[r][i],
        b = rings[r][j],
        c = rings[r + 1][j],
        d = rings[r + 1][i];
      tri(a, b, c);
      tri(a, c, d);
    }
  if (caps)
    for (const [ring, flip] of [
      [rings[0], true],
      [rings.at(-1), false],
    ].slice(caps === 'end' ? 1 : 0)) {
      const nn = V3();
      for (let i = 0; i < n; i++) nn.add(V3().crossVectors(ring[i], ring[(i + 1) % n]));
      nn.normalize();
      const u = abs(nn.y) > 0.7 ? V3(1, 0, 0) : V3(0, 1, 0),
        w = V3().crossVectors(nn, u).normalize();
      u.crossVectors(w, nn);
      for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(
        ring.map((p) => V2(p.dot(u), p.dot(w))),
        [],
      ))
        flip ? tri(ring[a], ring[c], ring[b]) : tri(ring[a], ring[b], ring[c]);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  // Wind it outward whichever way the outline ran: signed volume.
  let vol = 0;
  for (let i = 0; i < P.length; i += 9)
    vol +=
      P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) -
      P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) +
      P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
  if (vol < 0)
    for (let i = 0; i < P.length; i += 9)
      for (let k = 0; k < 3; k++) {
        const t = P[i + 3 + k];
        g.attributes.position.array[i + 3 + k] = P[i + 6 + k];
        g.attributes.position.array[i + 6 + k] = t;
      }
  return g;
}
/** An outline pulled in by `d` (mitred). */
export const inset = (o, d) => {
  let A = 0;
  o.forEach((p, i) => {
    A += p.cross(o[(i + 1) % o.length]);
  });
  const s = sign(A);
  return o.map((v, i) => {
    const a = o[(i + o.length - 1) % o.length],
      b = o[(i + 1) % o.length],
      e = V2(v.x - a.x, v.y - a.y).normalize(),
      f = V2(b.x - v.x, b.y - v.y).normalize(),
      n = V2(-e.y - f.y, e.x + f.x);
    const l = n.length() / 2 || 1;
    n.normalize();
    return V2(v.x + (n.x * s * d) / Math.max(l, 0.5), v.y + (n.y * s * d) / Math.max(l, 0.5));
  });
};
/** Extrude an xy outline across z with rounded edges. */
export const slab = (o, z0, z1, r = 0, k = 3) => {
  const st = [];
  if (r)
    for (let i = k; i >= 0; i--) /* outside in: the other way round folds the edge back on itself */ {
      const a = ((i / k) * PI) / 2;
      st.push([z0 + r * (1 - sin(a)), r * (1 - cos(a))]);
    }
  else st.push([z0, 0]);
  const e = st.map(([z, d]) => [z1 - (z - z0), d]).reverse();
  return skin([...st, ...e].map(([z, d]) => (d ? inset(o, d) : o).map((p) => V3(p.x, p.y, z))));
};
export const arc = (cx, cy, r, a0, a1, n) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return V2(cx + cos(a) * r, cy + sin(a) * r);
  });
