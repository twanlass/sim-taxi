import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  propMaterial,
  bakeColor,
  setFinish,
  softenNormals,
  FINISH,
  AO_UNIFORMS,
  setRimDepth,
} from '../util/geo.js';
import { color } from '../palette.js';
import { wheelAnchors, SILL_Y } from '../geometry/wheels.js';
import { TAXI_SCALE } from '../geometry/taxi.js';
import { createRoofSign } from '../geometry/roofsign.js';
// The close-up taxi, middle ground: the street car's own boxes with rounded edges, real wheel arches
// and window frames, wearing the game's paint material and its rim light. Everything is a loft of a
// few outlines, so the triangle count is chosen rather than found out.
const { sin, cos, abs, sign, PI, hypot } = Math;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z),
  V2 = (x, y) => new THREE.Vector2(x, y);
export const RIM_LAYER = 2;

/** Skin a stack of closed outlines (equal point counts), capped at both ends. Non-indexed. */
function skin(rings, { caps = true } = {}) {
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
const inset = (o, d) => {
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
const slab = (o, z0, z1, r = 0, k = 3) => {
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
const arc = (cx, cy, r, a0, a1, n) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return V2(cx + cos(a) * r, cy + sin(a) * r);
  });
// Wheels a tenth smaller than the street car's: two doors a side need the flank between the arches.
export const AX = 0.985,
  AY = 0.58,
  STOCK = 0.86;
const WHEEL = AY / 0.64,
  ARCH = 0.63,
  SILL = 0.7,
  TOP = 1.5;

export function createMidTaxi() {
  const D = (c, f = FINISH.PAINT) => ({ c: typeof c === 'string' ? color(c) : c, f });
  const yellow = D('taxiBody'),
    chrome = D('bumperChrome', FINISH.CHROME),
    steel = D('hubcap', FINISH.METAL),
    black = D('#1b1c20', FINISH.MATTE),
    rubber = D('#26272b', FINISH.TYRE),
    glassD = D('carGlass', FINISH.GLASS),
    well = D('wheelWell', FINISH.TYRE);
  const canvas = (w, h, f) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    f(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const FONT = '"Space Grotesk",sans-serif';
  const U = {
    tRoom: { value: null },
    uRoomA: { value: V3(-7.8, 0, -5.8) },
    uRoomB: { value: V3(8.2, 7.5, 9) },
    uRoomC: { value: V3(0, 2.7, 0) },
    uStyle: { value: 0 },
    uWipe: { value: -3 },
    uWipeY: { value: -9 },
    uDent: { value: 0 },
    uMud: { value: 0 },
    uNeonRim: { value: 2 },
    uChrome: { value: 1.5 },
    uNeonSide: { value: 1.2 },
    uShade: { value: new THREE.Color(0.6, 0.47, 0.36) },
  };
  const outer = new THREE.Group(),
    group = new THREE.Group();
  outer.scale.setScalar(TAXI_SCALE);
  outer.add(group);
  const cook = (g, d, off = [0, 0, 0]) => {
    g = softenNormals(setFinish(bakeColor(g, d.c), d.f), 42);
    g.deleteAttribute('uv');
    const p = g.attributes.position,
      a = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) a.set([p.getX(i) + off[0], p.getY(i) + off[1], p.getZ(i) + off[2]], i * 3);
    g.setAttribute('aP', new THREE.BufferAttribute(a, 3));
    return g;
  };

  // --- the body: two flanks with arches and a middle with the bays cut in it
  const outline = (mid) => {
    const o = [];
    const c = (x, y, r, a0) => o.push(...arc(x, y, r, a0, a0 + PI / 2, 3));
    c(-1.7 + 0.05, SILL + 0.05, 0.05, PI);
    const a = Math.asin((SILL - AY) / ARCH);
    if (!mid) o.push(...arc(-AX, AY, ARCH, PI - a, a, 16));
    if (!mid) o.push(...arc(AX, AY, ARCH, PI - a, a, 16));
    c(1.7 - 0.05, SILL + 0.05, 0.05, -PI / 2);
    c(1.68 - 0.13, TOP - 0.13, 0.13, 0);
    if (mid)
      o.push(
        V2(1.5, TOP),
        V2(1.5, 1.08),
        V2(0.84, 1.08),
        V2(0.84, TOP),
        V2(-1.16, TOP),
        V2(-1.16, 1.08),
        V2(-1.54, 1.08),
        V2(-1.54, TOP),
      );
    c(-1.68 + 0.13, TOP - 0.13, 0.13, PI / 2);
    return o;
  };
  const base = {};
  const paintMats = [];
  let bodyGeo;
  const flank = (s) => {
    const o = outline(false),
      r = 0.055,
      k = 3,
      st = [[0.56, 0]];
    for (let i = 0; i <= k; i++) {
      const q = ((i / k) * PI) / 2;
      st.push([0.85 - r * (1 - sin(q)), r * (1 - cos(q))]);
    }
    return skin(
      st.map(([z, d]) => (d ? inset(o, d) : o).map((p) => V3(p.x, p.y, s * z))),
      { caps: 'end' },
    );
  };
  const dark = (g, test, d) => {
    const p = g.attributes.position,
      c = g.attributes.color,
      f = g.attributes.aFinish;
    for (let i = 0; i < p.count; i += 3) {
      let ok = true;
      for (let k = 0; k < 3; k++) ok &&= test(p.getX(i + k), p.getY(i + k), p.getZ(i + k), g.attributes.normal, i + k);
      if (ok)
        for (let k = 0; k < 3; k++) {
          c.setXYZ(i + k, d.c.r, d.c.g, d.c.b);
          f.setX(i + k, d.f);
        }
    }
    return g;
  };
  const make = (geo, m, p, x = 0, y = 0, z = 0) => {
    const k = new THREE.Mesh(geo, m);
    k.position.set(x, y, z);
    k.castShadow = k.receiveShadow = true;
    k.layers.enable(RIM_LAYER);
    p.add(k);
    return k;
  };
  const flanks = [1, -1].map((s) =>
    dark(cook(flank(s), yellow), (x, y) => abs(hypot(abs(x) - AX, y - AY) - ARCH) < 0.004, well),
  );
  bodyGeo = flanks[0];
  const gloss = { geometry: new THREE.BoxGeometry(3.4, 1.5, 1.7).translate(0, 1.35, 0), floor: SILL_Y, amount: 1.33 };
  const goneU = { uGone: { value: 0 } };
  const mkPaint = (extra, livery = true) => {
    const paint = propMaterial({ smooth: true, ao: false, gloss });
    const was = paint.onBeforeCompile,
      key = paint.customProgramCacheKey?.() ?? '';
    paint.customProgramCacheKey = () => key + (livery ? '|livery' : '|parts');
    paint.onBeforeCompile = (s, r) => {
      was.call(paint, s, r);
      Object.assign(s.uniforms, U, extra);
      const swap = (k, a, b) => {
        if (!s[k].includes(a)) throw new Error('livery: ' + a);
        s[k] = s[k].replace(a, b);
      };
      swap(
        'vertexShader',
        'void main() {',
        'attribute vec3 aP; varying vec3 vP, vNo; varying float vSeam;\nvoid main() { vSeam = step(5.0, aP.z); vP = aP - vec3(0.0, 0.0, 10.0 * vSeam); vNo = normal;',
      );
      swap(
        'fragmentShader',
        'void main() {',
        `varying vec3 vP, vNo; varying float vSeam; uniform mat3 normalMatrix; float h3(vec3 p) { return fract(sin(dot(p, vec3(41.3, 289.1, 157.7))) * 43758.5); } uniform samplerCube tRoom; vec3 softRoom(vec3 d) { /* glass: the room out of focus. A blurred mip, tapped in a ring so its texels don't show. */ vec3 n = normalize(d), a = normalize(cross(n, vec3(0.31, 0.9, 0.29))), b = cross(n, a), c = 0.16 * textureLod(tRoom, n, 3.2).rgb; for (int i = 0; i < 12; i++) { float t = float(i) * 2.39996, r = 0.15 * sqrt((float(i) + 0.7) / 12.0); c += 0.07 * textureLod(tRoom, n + r * (a * cos(t) + b * sin(t)), 3.2).rgb; } return c; } uniform vec3 uRoomA, uRoomB, uRoomC; uniform float uStyle, uWipe, uWipeY, uDent, uGone, uMud, uChrome;
      float vn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec2 o = vec2(0.0, 1.0); return mix(mix(mix(h3(i), h3(i + o.yxx), f.x), mix(h3(i + o.xyx), h3(i + o.yyx), f.x), f.y), mix(mix(h3(i + o.xxy), h3(i + o.yxy), f.x), mix(h3(i + o.xyy), h3(i + o.yyy), f.x), f.y), f.z); }
      float under(float d) { float w = max(fwidth(d), 1e-4); return 1.0 - smoothstep(-w, w, d); }
      float line(float d, float r) { return under(abs(d) - r); }
      float h21(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float rrect(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
      float pit(vec3 vP, vec3 c, float r) { float d = length((vP - c) * vec3(1.0, 1.25, 1.0)) / r; return d < 1.0 ? (1.0 - d * d) * (1.0 - d * d) * r * 0.36 : 0.0; }
      float dentAt(vec3 vP) { return uDent * (pit(vP, vec3(0.0, 1.05, 0.85), 0.34) + pit(vP, vec3(0.24, 1.24, 0.85), 0.2) + pit(vP, vec3(-1.5, 1.22, 0.85), 0.26) + pit(vP, vec3(1.66, 1.2, 0.5), 0.3) + pit(vP, vec3(1.3, 1.53, 0.2), 0.36) + pit(vP, vec3(1.05, 1.53, -0.25), 0.24) + pit(vP, vec3(-0.3, 1.1, -0.85), 0.3)); }
      // Road mud on the windscreen: everything the wiper's arc doesn't reach. As uMud falls the arc grows until it has the lot.
      float mudAt(vec3 p) { if (uMud < 0.001 || vNo.x < 0.4) return 0.0; vec2 q = vec2(p.z, (p.y - 1.55) * 1.25); float r = length(q), n = vn(vec3(q * 13.0, 2.0)), f = vn(vec3(q * 42.0, 5.0));
        float film = smoothstep(-0.012, 0.03, r - mix(0.95, 0.4, uMud) + 0.03 * (n - 0.5)), splat = smoothstep(0.52, 0.62, 0.7 * n + 0.3 * f);
        float drag = smoothstep(0.62, 0.8, vn(vec3(r * 60.0, atan(q.y, q.x) * 1.5, 9.0))) * 0.08;
        return max(film * (0.74 + 0.22 * splat), drag * uMud); }
      void main() {`,
      );
      swap(
        'fragmentShader',
        '#include <color_fragment>',
        `#include <color_fragment>
      bool isPaint = ${livery} && vGlossFinish > 0.5 && vGlossFinish < 1.5, isChrome = vGlossFinish > 6.5, isMetal = isChrome || (vGlossFinish > 2.5 && vGlossFinish < 3.5), isGlass = vGlossFinish > 1.5 && vGlossFinish < 2.5;
      float dn = dentAt(vP), mud = isGlass ? mudAt(vP) : 0.0;
      if (mud > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.62, 0.46, 0.28), vec3(0.3, 0.19, 0.1), smoothstep(0.76, 0.95, mud)), mud);
      if (isPaint) {
        // The openings the hood and trunk shut over: the lids' own outline (see lid), a lip narrower, cut out of the skin under them.
        float lipD = 1.0; if (abs(vP.x) > 0.86 && vP.y > 1.0 && vP.y < 1.56 && abs(vP.z) < 0.56) { bool nose = vP.x > 0.0; vec2 k = vec2(abs(vP.x) - 1.55, vP.y - 1.37);
          float out_ = k.x < 0.0 ? k.y - 0.13 : k.y < 0.0 ? k.x - 0.13 + k.y * 0.032 : length(k) - 0.13, s = k.x < 0.0 ? k.x : k.y < 0.0 ? 0.2042 - k.y : 0.13 * atan(k.x, k.y);
          if (out_ < 0.006 && out_ > -0.02) { float a0 = nose ? -0.72 : -0.47, a1 = nose ? 0.5042 : 0.4092, t0 = nose ? -0.05 : -0.01, t = smoothstep(t0, 0.3342, s), e = max(0.0, (s - (a1 - 0.09)) / 0.09);
            lipD = max(max(abs(vP.z) - (0.578 - 0.158 * t - 0.09 * (1.0 - sqrt(max(0.0, 1.0 - e * e)))), s - a1), a0 - s) + 0.03; if (lipD < 0.0) discard; } }
        vec3 c = diffuseColor.rgb; vec3 ink = vec3(0.02, 0.02, 0.026); bool up = vNo.y > 0.6, flank = abs(vNo.z) > 0.55;
        float ck = 0.0; vec2 q = vec2(0.0);
        // The roof's stripe carries on over its front and back edges: past the flat, measure along the curve instead of along x.
        bool roof = vP.y > 1.992; float dy = max(0.0, 2.11 - vP.y), sx = roof && vP.x > 0.3 ? vP.x + 0.4 * vP.z * vP.z + 0.2 * dy + 1.6 * dy * dy : roof && vP.x < -0.6 ? vP.x - 0.2 * dy - 1.6 * dy * dy : vP.x;
        if ((roof ? up || vP.x > 0.3 || vP.x < -0.6 : up && vP.y > 1.504) && abs(vP.z) < 0.24) { float x0 = roof ? -0.96 : vP.x > 0.0 ? 0.87 : -1.58, x1 = roof ? 0.72 : vP.x > 0.0 ? 1.59 : -1.1; ck = step(x0, sx) * step(sx, x1); q = vec2(sx - x0, vP.z) / 0.24; }
        // On the trunk it runs over the edge and down to the lid's foot, four checks measured along the sheet. Only the lid wears it: the body under it sits a hair further in.
        if (vP.x < -1.07 && vP.y > 1.1 && vP.y < 1.8 && abs(vP.z) < 0.24) { vec2 k = vec2(-vP.x - 1.55, vP.y - 1.37); bool deck = k.x < 0.0, tail = k.y < 0.0;
          float out_ = deck ? k.y - 0.13 : tail ? k.x - 0.13 + k.y * 0.032 : length(k) - 0.13, s = deck ? k.x : tail ? 0.2042 - k.y : 0.13 * atan(k.x, k.y);
          ck = step(0.0045, out_) * step(out_, 0.02) * (1.0 - vSeam) * step(-0.45, s); q = vec2((0.4092 - s) / 0.2148, vP.z / 0.24); }
        if (uStyle > 0.5 && vP.x > uWipe && vP.y + 0.07 * vn(vP * 9.0) > uWipeY) {
          { // Chameleon: the hue is the angle you see the panel at, so every turn of the lift repaints it.
            // The angle comes off one big soft box round the whole car, not off each surface: a tight rolled edge
            // turns 90 degrees in a few centimeters, so its own normal ran the full rainbow in a stripe along it.
            vec3 bb = vP - vec3(0.0, 1.0, 0.0), bt = vP - vec3(-0.1, 1.42, 0.0); bb = bb / vec3(1.86, 0.62, 0.95); bt = bt / vec3(1.08, 0.7, 0.8);
            vec3 bn = mix(bb * bb * bb / vec3(1.0, 0.62, 0.8), bt * bt * bt / vec3(1.0, 0.7, 0.8), smoothstep(1.49, 1.56, vP.y));
            vec3 cn = normalize(mix(normalize(normalMatrix * bn), normalize(vNormal), 0.12)), cw = inverseTransformDirection(cn, viewMatrix); float h = 1.05 * (1.0 - abs(dot(cn, normalize(vViewPosition)))) + 0.16 * cw.x + 0.1 * vP.y - 0.1 + 0.05 * vP.x;
            vec3 a0 = vec3(0.0, 0.5, 0.36), a1 = vec3(0.03, 0.16, 0.75), a2 = vec3(0.36, 0.03, 0.62), a3 = vec3(0.85, 0.06, 0.34), a4 = vec3(1.0, 0.42, 0.05);
            c = mix(a0, a1, smoothstep(0.08, 0.3, h)); c = mix(c, a2, smoothstep(0.3, 0.5, h)); c = mix(c, a3, smoothstep(0.5, 0.72, h)); c = mix(c, a4, smoothstep(0.74, 1.0, h)); } }
        // Door shuts, pressed into the panel in its own yellow: the post between the doors, then each outer edge down to its arch.
        // Each door is one shape with its window: straight up from the sill or the arch, then leaning with the glass to the roof.
        if (flank && vP.y < 1.992 && vP.y > 0.74) { float u = max(0.0, vP.y - 1.5), ds = min(abs(vP.x + 0.1), min(abs(vP.x + 1.003 - 0.5 * u), abs(vP.x - 0.767 + 0.75 * u))); c *= 1.0 - 0.34 * under(ds - 0.007); }
        // The mirror's shadow, painted: the lamp is nearly overhead, so the shadow map gives a torn black sliver here.
        if (flank && vP.y > 1.1 && vP.y < 1.56) { vec2 q = (vP.xy - vec2(0.59, 1.42)) / vec2(0.125, 0.13); q.x += 0.35 * q.y * -1.0; c *= mix(vec3(1.0), uShade, 1.0 - smoothstep(0.55, 1.2, length(q))); }
        if (ck > 0.5) c = mod(floor(q.x) + floor(q.y), 2.0) < 0.5 ? ink : vec3(0.88, 0.86, 0.8);
        if (dn > 0.0) { float sc = step(0.6, h21(floor(vec2(vP.x + vP.y * 0.35, vP.y * 40.0) * vec2(3.0, 1.0)))) * line(fract(vP.y * 40.0) - 0.5, 0.16) * smoothstep(0.03, 0.07, dn); c = mix(c * (1.0 - 1.1 * min(dn, 0.2)), vec3(0.3, 0.29, 0.28), sc); }
        c *= 1.0 - 0.5 * vSeam; c *= mix(0.45, 1.0, smoothstep(0.007, 0.011, lipD)); diffuseColor.rgb = c; }`,
      );
      swap(
        'fragmentShader',
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
      if (uDent > 0.001 && isPaint) { const vec2 e = vec2(0.004, 0.0); vec3 gr = vec3(dentAt(vP + e.xyy), dentAt(vP + e.yxy), dentAt(vP + e.yyx)) - dn; normal = normalize(normal + 0.7 * normalMatrix * (gr / e.x)); }`,
      );
      // The glass mirrors the garage: one snapshot of the room taken at load, looked up where the
      // reflected ray meets the walls, so it slides across the panes as the lift turns.
      // Chrome looks up the same picture, tinted by its own colour, and keeps little of its flat shade: the contrast is what reads as metal.
      swap(
        'fragmentShader',
        '#include <lights_fragment_end>',
        '#include <lights_fragment_end>\nif (isGlass) reflectedLight.directSpecular *= 0.12;',
      );
      swap(
        'fragmentShader',
        '#include <opaque_fragment>',
        `if (isGlass) { vec3 rn = inverseTransformDirection(normal, viewMatrix), rv = normalize(vGlossWorld - cameraPosition), rr = reflect(rv, rn);
        vec3 k = max((uRoomA - vGlossWorld) / rr, (uRoomB - vGlossWorld) / rr); vec3 hit = vGlossWorld + rr * min(min(k.x, k.y), k.z) - uRoomC;
        float fr = 0.62 + 0.38 * pow(1.0 - clamp(-dot(rv, rn), 0.0, 1.0), 3.0); outgoingLight = outgoingLight * mix(0.6, 1.0, mud) + diffuseColor.rgb * mud * 0.27 + softRoom(hit) * 0.85 * fr * (1.0 - mud); }
      if (isMetal) { vec3 rn = inverseTransformDirection(normal, viewMatrix), rv = normalize(vGlossWorld - cameraPosition), rr = reflect(rv, rn);
        vec3 k = max((uRoomA - vGlossWorld) / rr, (uRoomB - vGlossWorld) / rr); vec3 hit = vGlossWorld + rr * min(min(k.x, k.y), k.z) - uRoomC;
        outgoingLight = outgoingLight * mix(1.0, 0.4, min(uChrome, 1.0)) + textureCube(tRoom, hit, isChrome ? 0.0 : 2.0).rgb * vColor.rgb * uChrome * (isChrome ? 1.0 : 0.6); }
      #include <opaque_fragment>`,
      );
      // The rim takes the paint's own hue, and is added on top of it: on yellow a blue light turns to nothing, or to white. So a strongly
      // coloured light, the wall's neon, is kept out of that sum and laid over the edge in its own colour once the rest is done.
      swap(
        'fragmentShader',
        'uniform vec4 uRim;',
        'uniform vec4 uRim; uniform vec3 uShade; uniform float uNeonRim, uNeonSide; vec4 gNeon = vec4(0.0), gGlaze = vec4(0.0);',
      );
      swap(
        'fragmentShader',
        'reflectedLight.directSpecular += directLight.color * gRimColor() * uRim.a',
        `float gHot = max(directLight.color.r, max(directLight.color.g, directLight.color.b)), gPure = smoothstep(0.9, 0.98, 1.0 - min(directLight.color.r, min(directLight.color.g, directLight.color.b)) / max(1e-4, gHot));
			if (gPure > 0.0) { float e = gPure * smoothstep(0.02, 0.5, gHot) * gCarSized() * gRimEdge(normalize(gRimD)); if (e > gNeon.a) gNeon = vec4(directLight.color / gHot, e); }
			// Blue on yellow only ever adds up to green or pink. So a panel facing the neon is glazed in its color by how much of it lands there (see the end of main).
			if (gPure > 0.0 && gHot > 1e-3) gGlaze += vec4(max(vec3(0.0), directLight.color) / gHot, 1.0) * gPure * gHot * max(0.0, dot(geometryNormal, directLight.direction));
			reflectedLight.directDiffuse -= 0.85 * gPure * irradiance * BRDF_Lambert(material.diffuseColor); /* and its plain bounce, which is green, is mostly dropped */
			reflectedLight.directSpecular += (1.0 - gPure) * directLight.color * gRimColor() * uRim.a`,
      );
      swap(
        'fragmentShader',
        '#include <dithering_fragment>',
        `if (gGlaze.a > 0.0) { // Yellow paint has almost no blue to give back, so honest light goes green. The neon's own color is laid over the panel
        // instead, shaded by how bright the panel already was so its form and highlights survive; uNeonSide is how much.
        float k = uNeonSide, f = 1.0 - exp(-0.24 * k * k * gGlaze.a), v = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, min(vec3(1.0), pow(gGlaze.rgb / gGlaze.a, vec3(0.62 + 0.09 * k)) * (0.26 + 0.1 * k + 0.62 * v) + 0.16 * v * v * v), min(0.94, 0.7 + 0.12 * k) * f); }
        gl_FragColor.rgb = mix(gl_FragColor.rgb, min(vec3(1.0), pow(mix(gNeon.rgb, vec3(1.0), 0.06 + 0.4 * max(0.0, uNeonRim - 1.0)), vec3(0.4545))), gNeon.a * min(uNeonRim, 1.0));
      #include <dithering_fragment>`,
      );
      // Eaten away from the scoop's middle outward, ragged, with a hot edge.
      swap(
        'fragmentShader',
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
      if (uGone > 0.0 && vP.y > 1.45 && rrect(vP.xz - vec2(1.17, 0.0), vec2(0.335, 0.527), 0.07) < 0.0) { if (uGone > 1.1) discard; float g = 0.55 * vn(vP * 9.0) + 0.2 * vn(vP * 23.0) + 0.25 * min(1.0, length(vP.xz - vec2(1.2, 0.0)) / 0.7) - uGone * 1.12; if (g < 0.0) discard; gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(vec3(1.0, 0.95, 0.7), vec3(1.0, 0.35, 0.04), smoothstep(0.0, 0.07, g)), 1.0 - smoothstep(0.05, 0.11, g)); }`,
      );
    };
    return paint;
  };
  const paint = mkPaint({ uGone: { value: 0 } }),
    hoodPaint = mkPaint(goneU),
    plain = mkPaint({ uGone: { value: 0 } }, false);

  // `put(geometry, description, parent, x, y, z)`: a description is a colour and a finish of the game's.
  const put = (g, d, p = group, x = 0, y = 0, z = 0) => {
    if (d.isMaterial) return make(g, d, p, x, y, z);
    const k = make(cook(g, d), plain, p, x, y, z);
    return k;
  };
  const body = (g, off, p = group) => make(g, paint, p, ...(off ?? [0, 0, 0]));
  const rb = (w, h, d, r = 0.03, s = 1) => new RoundedBoxGeometry(w, h, d, s, r),
    cy = (r, h, n = 16, r2 = r) => new THREE.CylinderGeometry(r, r2, h, n).rotateZ(PI / 2);
  const tube = (pts, r, d, p = group) =>
    put(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(
          pts.map((a) => V3(...a)),
          false,
          'centripetal',
        ),
        Math.min(64, pts.length * 8),
        r,
        18,
      ),
      d,
      p,
    );
  const lathe = (pts, d, p, seg = 24) =>
    put(
      new THREE.LatheGeometry(
        pts.map((a) => V2(...a)),
        seg,
      ).rotateX(PI / 2),
      d,
      p,
    );

  for (const f of flanks) body(f);
  body(
    dark(
      cook(
        skin(
          [-0.56, 0.56].map((z) => outline(true).map((p) => V3(p.x, p.y, z))),
          { caps: false },
        ),
        yellow,
      ),
      (x, y) => y > 1.0 && ((x > 0.83 && x < 1.51) || (x > -1.55 && x < -1.15)),
      black,
    ),
  );
  // The body is one shell: a wall inside it that reaches the skin casts a hairline of shadow down the
  // nose. These liners close the wheel wells and the bays, and stop short of the skin all round.
  for (const s of [1, -1]) put(new THREE.BoxGeometry(3.14, 0.68, 0.02), well, group, 0, 1.08, s * 0.55);
  const rearLips = new THREE.Group();
  group.add(rearLips);
  // Arch lips: each swallows the arch's whole rounded edge (0.63 to 0.685, back to z 0.795), so no
  // second line shows beside it, and stops short of the nose and tail.
  for (const s of [1, -1])
    for (const x of [-AX, AX]) {
      const a = Math.asin((SILL - AY - 0.012) / 0.66),
        o = [...arc(x, AY, 0.617, a, PI - a, 20), ...arc(x, AY, 0.7, PI - a, a, 20)];
      body(cook(slab(o, ...(s > 0 ? [0.76, 0.9] : [-0.9, -0.76]), 0.025, 3), yellow), null, x < 0 ? rearLips : group);
    }
  // The bonnet and boot lids: thin sheets laid along the body's own profile, over the edge and down between the lights, so
  // shut they are the body. `e` is the end (+1 nose, -1 tail), x0 where the sheet starts on the deck, yEnd where it stops.
  const lid = (e, x0, xT, yEnd, hx) => {
    const h = new THREE.Group();
    h.position.set(hx, TOP, 0);
    group.add(h);
    const A = 1.55 - x0,
      B = A + (0.13 * PI) / 2,
      L = B + (1.37 - yEnd),
      T0 = xT - x0,
      T1 = B + 0.13,
      RC = 0.09;
    const at = (q) =>
      q < A
        ? [x0 + q, TOP, 0, 1]
        : q < B
          ? ((a) => [1.55 + 0.13 * sin(a), 1.37 + 0.13 * cos(a), sin(a), cos(a)])((q - A) / 0.13)
          : [1.68 + (q - B) * 0.032, 1.37 - (q - B), 1, 0];
    const wide = (q) => {
      const t = Math.min(1, Math.max(0, (q - T0) / (T1 - T0))),
        k = Math.max(0, (q - (L - RC)) / RC);
      return 0.578 - 0.158 * t * t * (3 - 2 * t) - RC * (1 - Math.sqrt(Math.max(0, 1 - k * k)));
    };
    const lift = (d) =>
        d < 0.0035
          ? -0.012 + (d / 0.0035) * 0.014
          : d < 0.012
            ? 0.002 + 0.007 * sin((((d - 0.0035) / 0.0085) * PI) / 2)
            : 0.009,
      edge = [0, 0.0035, 0.006, 0.009, 0.012];
    const qs = [
      ...edge,
      ...Array.from({ length: 6 }, (_, i) => 0.012 + ((T0 - 0.012) * (i + 1)) / 6),
      ...Array.from({ length: 26 }, (_, i) => T0 + ((L - RC - T0) * (i + 1)) / 26),
      ...Array.from({ length: 10 }, (_, i) => L - RC + ((RC - 0.012) * (i + 1)) / 10),
      ...edge
        .slice(0, -1)
        .reverse()
        .map((d) => L - d),
    ];
    // `o` lifts the sheet, `g` grows it past the outline.
    const sheet = (o, g, flip) => {
      const P = [],
        row = qs.map((q) => {
          const w = wide(Math.min(q, L - 0.002)),
            [x, y, nx, ny] = at(q + (q < 0.02 ? -g : q > L - 0.013 ? g : 0));
          return [
            ...edge.map((d) => [w - d, d]),
            ...Array.from({ length: 7 }, (_, i) => [(w - 0.012) * (1 - (i + 1) / 4), 0.012]),
            ...[...edge].reverse().map((d) => [d - w, d]),
          ].map(([z, d]) => {
            const k = o ?? lift(Math.min(d, q, L - q));
            return V3(e * (x + nx * k), y + ny * k, z + (sign(z) * g * abs(z)) / w);
          });
        });
      for (let r = 0; r < row.length - 1; r++)
        for (let c = 0; c < row[0].length - 1; c++)
          for (let [a, b, k] of [
            [row[r][c], row[r][c + 1], row[r + 1][c + 1]],
            [row[r][c], row[r + 1][c + 1], row[r + 1][c]],
          ]) {
            const n = V3().crossVectors(b.clone().sub(a), k.clone().sub(a)),
              m = at((qs[r] + qs[r + 1]) / 2);
            if (n.x * e * m[2] + n.y * m[3] < 0 !== !!flip) [b, k] = [k, b];
            P.push(...a.toArray(), ...b.toArray(), ...k.toArray());
          }
      const G = new THREE.BufferGeometry();
      G.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      return G;
    };
    make(cook(sheet(null, 0).translate(-hx, -TOP, 0), yellow, [hx, TOP, 0]), e > 0 ? hoodPaint : paint, h);
    put(sheet(-0.013, -0.004, true).translate(-hx, -TOP, 0), well, h);
    // The shut line: the body's paint, a shade down, showing just outside the sheet. Flagged by pushing aP.z out of range.
    const seam = cook(sheet(0.0025, 0.013), yellow),
      p = seam.attributes.aP;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + 10);
    body(seamCut(seam, e)).castShadow = false;
    return h;
  };
  // Only the seam's own rim is wanted: its middle would roof over the bay.
  const seamCut = (g, e) => {
    const p = g.attributes.position,
      keep = [];
    for (let i = 0; i < p.count; i += 3) {
      let inB = true;
      for (let k = 0; k < 3; k++) {
        const x = e * p.getX(i + k),
          y = p.getY(i + k),
          z = abs(p.getZ(i + k));
        if (!(z < 0.55 && y > 1.45 && x < 1.54)) inB = false;
      }
      if (!inB) keep.push(i, i + 1, i + 2);
    }
    g.setIndex(keep);
    return g.toNonIndexed();
  };
  const hood = lid(1, 0.83, 1.5, 1.07, 0.82),
    boot = lid(-1, 1.08, 1.54, 1.165, -1.1);
  // A rolled lip round the hole cut for the engine: the cut itself is a pixel-hard discard. Its back edge runs in under the cowl.
  const lip = (() => {
    const w = 0.335,
      h = 0.527,
      r = 0.07,
      P = [
        [w - r, h - r, 0],
        [r - w, h - r, PI / 2],
        [r - w, r - h, PI],
        [w - r, r - h, PI * 1.5],
      ]
        .flatMap(([x, z, a]) => arc(x, z, r, a, a + PI / 2, 6))
        .map((p) => V3(1.17 + p.x - 0.82, 0.007, p.y)),
      c = new THREE.CatmullRomCurve3(P, true, 'centripetal');
    return put(new THREE.TubeGeometry(c, 160, 0.013, 8, true), yellow, hood);
  })();
  lip.visible = false;
  // What the openings look into: a dark floor and side walls out to the skin at either end.
  for (const [a, b] of [
    [0.84, 1.665],
    [-1.665, -1.16],
  ]) {
    put(new THREE.BoxGeometry(b - a, 0.02, 1.1), black, group, (a + b) / 2, 1.085, 0);
    const e = Math.sign(a);
    for (const s of [-1, 1]) {
      put(new THREE.BoxGeometry(b - a, 0.27, 0.012), black, group, (a + b) / 2, 1.225, s * 0.553);
      put(new THREE.BoxGeometry(b - a - 0.1, 0.13, 0.012), black, group, (a + b) / 2 - e * 0.05, 1.42, s * 0.553);
    }
  }
  // The trunk's key lock: a silver barrel in a rim, with a keyhole.
  {
    const k = new THREE.Group();
    k.position.set(-1.692 + 1.1, 1.275 - TOP, 0);
    boot.add(k);
    put(cy(0.05, 0.016, 28), chrome, k, -0.003);
    put(new THREE.TorusGeometry(0.044, 0.0085, 10, 32).rotateY(PI / 2), chrome, k, -0.012);
    put(cy(0.033, 0.014, 24), steel, k, -0.009);
    put(cy(0.0095, 0.006, 14), black, k, -0.0155, 0.006);
    put(rb(0.006, 0.026, 0.008, 0.002), black, k, -0.0155, -0.008);
  }

  // --- the greenhouse: dark glass, yellow posts at the corners and between the doors, a slim roof
  // The windscreen bows: its middle stands forward of the straight line and its corners sit back from it.
  const BOW = 0.19,
    SET = 0.1,
    NOSE_R = 0.045,
    TAIL_R = 0.07,
    bow = (z, w) => BOW * (1 - (z / w) ** 2) - SET,
    FILL = 11;
  const plan = (y, out, nose = NOSE_R, tail = TAIL_R) => {
    const u = y - TOP,
      xf = 0.9 - 0.75 * u + out,
      xr = -1.06 + 0.5 * u - out,
      w = 0.755 - 0.12 * u + out,
      r = tail + out,
      f = nose + out;
    const o = [];
    for (const [cx, cz, a, q] of [
      [xf - f, w - f, 0, f],
      [xr + r, w - r, PI / 2, r],
      [xr + r, -w + r, PI, r],
      [xf - f, -w + f, PI * 1.5, f],
    ])
      o.push(...arc(cx, cz, q, a, a + PI / 2, 4));
    for (let i = 1; i < FILL; i++) o.push(V2(xf, (w - f) * ((2 * i) / FILL - 1)));
    for (const p of o) if (p.x > 0) p.x += bow(p.y, w);
    return o.map((p) => V3(p.x, y, p.y));
  };
  body(cook(skin([plan(1.49, 0), plan(2.02, 0)]), glassD));
  const post = (pick) => {
    const ys = [1.5, 2.01];
    return cook(
      skin(
        ys.map((y) => {
          const a = pick(plan(y, 0.028)),
            b = pick(plan(y, -0.02));
          return [...a, ...b.reverse()];
        }),
      ),
      yellow,
    );
  };
  for (let k = 0; k < 4; k++)
    body(
      post((o) => {
        const c = o.slice(k * 5, k * 5 + 5),
          p = o[(k * 5 + o.length - 1) % o.length],
          n = o[k * 5 + 5];
        const e = (a, b, d) => a.clone().add(b.clone().sub(a).normalize().multiplyScalar(d));
        return [e(c[0], p, k ? 0.03 : 0.012), ...c, e(c[4], n, k < 3 ? 0.03 : 0.012)];
      }),
    );
  for (const s of [1, -1])
    body(
      cook(
        skin(
          [1.5, 2.01].map((y) => {
            const w = 0.755 - 0.12 * (y - TOP);
            return [
              [-0.132, w - 0.02],
              [-0.132, w + 0.005],
              [-0.068, w + 0.005],
              [-0.068, w - 0.02],
            ].map(([x, z]) => V3(x, y, s * z));
          }),
        ),
        yellow,
      ),
    );
  body(cook(skin([plan(1.485, 0.05), plan(1.535, 0.05), plan(1.55, 0.03), plan(1.552, -0.01)]), yellow));
  const cap = (y, out) => plan(y, out, 0.075, 0.11);
  body(
    cook(
      skin([
        cap(1.992, -0.02),
        cap(1.992, 0.026),
        cap(2.008, 0.044),
        cap(2.04, 0.048),
        cap(2.076, 0.032),
        cap(2.101, -0.004),
        cap(2.11, -0.055),
      ]),
      yellow,
    ),
  );

  // --- the window openings: a body-colour plate with a round-cornered hole, and a chrome bead round the hole.
  // Each pane is drawn flat in its own (across, up) plane; `at` stands a point off the glass by `o`.
  {
    const rounded = (q, r) =>
      q.flatMap((p, i) => {
        const a = q[(i + q.length - 1) % q.length],
          b = q[(i + 1) % q.length],
          e = a.clone().sub(p).normalize(),
          f = b.clone().sub(p).normalize(),
          A = p.clone().addScaledVector(e, r),
          B = p.clone().addScaledVector(f, r);
        return Array.from({ length: 7 }, (_, k) => {
          const t = k / 6;
          return V2(
            (1 - t) ** 2 * A.x + 2 * t * (1 - t) * p.x + t * t * B.x,
            (1 - t) ** 2 * A.y + 2 * t * (1 - t) * p.y + t * t * B.y,
          );
        });
      });
    // Plate and bead are strips round the hole, cut fine enough along each edge (`n`) to follow a curved pane.
    const loop = (q, r, n) => {
      const c = rounded(q, r);
      return c.flatMap((p, i) => {
        const b = c[(i + 1) % c.length];
        return i % 7 < 6 ? [p] : Array.from({ length: n }, (_, k) => p.clone().lerp(b, k / n));
      });
    };
    // `m` is the plate's width: one number, or one per edge (edge i runs from corner i to the next).
    const pull = (q, m) => {
      if (!Array.isArray(m)) return inset(q, m);
      let A = 0;
      q.forEach((p, i) => {
        A += p.cross(q[(i + 1) % q.length]);
      });
      const e = q.map((p, i) => {
        const d = q[(i + 1) % q.length].clone().sub(p).normalize();
        return { p: p.clone().add(V2(-d.y, d.x).multiplyScalar(sign(A) * m[i])), d };
      });
      return e.map((b, i) => {
        const a = e[(i + e.length - 1) % e.length],
          t = b.p.clone().sub(a.p).cross(b.d) / a.d.cross(b.d);
        return a.p.clone().addScaledVector(a.d, t);
      });
    };
    const pane = (q, at, out, n = 1, m = 0.036, r = 0.07) => {
      q = q.map((p) => V2(...p));
      const hole = loop(pull(q, m), r, n),
        rim = loop(q, 0.002, n),
        P = [];
      const tri = (a, b, c) => {
          if (V3().crossVectors(b.clone().sub(a), c.clone().sub(a)).dot(out) < 0) [b, c] = [c, b];
          P.push(...a.toArray(), ...b.toArray(), ...c.toArray());
        },
        A = (p) => at(p.x, p.y, 0.008);
      hole.forEach((h, i) => {
        const j = (i + 1) % hole.length;
        tri(A(h), A(hole[j]), A(rim[j]));
        tri(A(h), A(rim[j]), A(rim[i]));
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      body(cook(g, yellow));
      const bead = Array.from({ length: 9 }, (_, i) => {
        const a = (i / 8) * PI * 2;
        return [0.014 * cos(a), 0.012 + 0.014 * sin(a)];
      });
      put(
        skin(
          bead.map(([d, o]) => inset(hole, d).map((h) => at(h.x, h.y, o))),
          { caps: false },
        ),
        chrome,
      );
    };
    const lo = 0.04,
      hi = 0.505,
      xf = (u) => 0.755 - 0.75 * u,
      xr = (u) => -0.99 + 0.5 * u,
      WING = 0.35,
      wt = (0.755 - WING) / 0.75,
      W = (u) => 0.755 - 0.12 * u,
      ends = (r) => [
        [-W(lo) + r, lo],
        [W(lo) - r, lo],
        [W(hi) - r, hi],
        [-W(hi) + r, hi],
      ];
    for (const s of [1, -1]) {
      const at = (x, u, o) => V3(x, TOP + u, s * (W(u) + o));
      const out = V3(0, 0, s);
      // The front door's glass is in two, as on an old Checker: a wing window that comes to a point under the roof, a chrome bar, then the big pane.
      pane(
        [
          [-0.1, lo],
          [WING, lo],
          [WING, hi],
          [-0.1, hi],
        ],
        at,
        out,
        1,
        [0.036, 0.016, 0.036, 0.036],
        0.05,
      );
      pane(
        [
          [WING, lo],
          [xf(lo), lo],
          [WING, wt],
        ],
        at,
        out,
        1,
        [0.036, 0.013, 0.016],
        0.035,
      );
      {
        const b = [
          [-0.017, 0],
          [-0.017, 0.016],
          [-0.009, 0.026],
          [0.009, 0.026],
          [0.017, 0.016],
          [0.017, 0],
        ];
        put(skin([lo + 0.03, hi - 0.03].map((u) => b.map(([x, o]) => at(WING + x, u, o)))), chrome);
      }
      pane(
        [
          [xr(lo), lo],
          [-0.1, lo],
          [-0.1, hi],
          [xr(hi), hi],
        ],
        at,
        out,
        1,
        [0.036, 0.036, 0.036, 0.013],
      );
    }
    pane(
      ends(NOSE_R),
      (z, u, o) =>
        V3(0.9 - 0.75 * u + bow(z, W(u)), TOP + u, z).addScaledVector(
          V3(1, 0.75, (2 * BOW * z) / W(u) ** 2).normalize(),
          o,
        ),
      V3(1, 0, 0),
      14,
      0.025,
    );
    pane(ends(TAIL_R), (z, u, o) => V3(-1.06 + 0.5 * u - o * 0.89, TOP + u + o * 0.45, z), V3(-1, 0, 0));
  }

  // Under the bonnet: three plain blocks, enough to see something is in there.
  const bay = new THREE.Group();
  group.add(bay);
  put(rb(0.46, 0.26, 0.46), steel, bay, 1.14, 1.2, 0);
  put(rb(0.4, 0.09, 0.34), D('#d8372c'), bay, 1.14, 1.36, 0);
  put(rb(0.2, 0.2, 0.22), black, bay, 1.36, 1.2, -0.38);
  put(new THREE.CylinderGeometry(0.13, 0.13, 0.1, 14), D('#2f7fd6'), bay, 0.98, 1.32, 0.38);

  // --- the nose and tail
  // The grille rides on the bonnet, which wraps down round it; behind it the body is open to the bay.
  {
    const gx = -0.82,
      gy = 1.24 - TOP;
    put(rb(0.06, 0.26, 0.73, 0.025), chrome, hood, 1.7 + gx, gy, 0);
    put(rb(0.04, 0.19, 0.65, 0.015), black, hood, 1.72 + gx, gy, 0);
    for (const y of [-0.057, 0, 0.057]) put(rb(0.03, 0.028, 0.63, 0.01), chrome, hood, 1.743 + gx, gy + y, 0);
  }
  const lit = (c, k) => new THREE.MeshBasicMaterial({ color: color(c).multiplyScalar(k) });
  // A halogen behind it: white at the bulb, dimming through warm to a brown edge where the bowl turns away.
  const lens = (R, [hot, mid, edge] = ['1.25, 1.18, 1.0', '1.05, 0.82, 0.48', '0.42, 0.21, 0.07']) => {
      const lampM = lit('#ffffff', 1);
      // Pressed-glass lens: a grid of little pillows, each lit from its upper corner.
      lampM.customProgramCacheKey = () => 'waffle' + R + hot;
      lampM.onBeforeCompile = (s) => {
        for (const [k, a, b] of [
          ['vertexShader', 'void main() {', 'varying vec2 vW;\nvoid main() { vW = position.zy;'],
          ['fragmentShader', 'void main() {', 'varying vec2 vW;\nvoid main() {'],
          [
            'fragmentShader',
            '#include <color_fragment>',
            `#include <color_fragment>
      { vec2 g = fract(vW / 0.045) - 0.5; float e = max(abs(g.x), abs(g.y)), w = fwidth(vW.y / 0.045); diffuseColor.rgb *= (1.0 - 0.2 * smoothstep(0.4 - w, 0.46, e)) * (0.95 + 0.14 * (g.y - g.x)) ; float r = length(vW) / ${R.toFixed(3)};
        vec3 l = mix(vec3(${hot}), vec3(${mid}), smoothstep(0.12, 0.62, r)); l = mix(l, vec3(${edge}), smoothstep(0.44, 0.96, r)); diffuseColor.rgb *= l; }`,
          ],
        ]) {
          if (!s[k].includes(a)) throw new Error('lens: ' + a);
          s[k] = s[k].replace(a, b);
        }
      };
      return lampM;
    },
    lampM = lens(0.135);
  const dome = (r, h, n = 20) =>
    new THREE.SphereGeometry(r, n, 4, 0, PI * 2, 0, PI / 2).scale(1, h, 1).rotateZ(-PI / 2);
  const lamps = [1, -1].map((s) => {
    const g = new THREE.Group();
    g.position.set(1.68, 1.24, s * 0.6);
    group.add(g);
    put(cy(0.16, 0.07, 22), chrome, g, 0.015);
    put(new THREE.TorusGeometry(0.15, 0.024, 6, 22).rotateY(PI / 2), chrome, g, 0.05);
    const q = put(dome(0.135, 0.3), lampM, g, 0.045);
    q.castShadow = false;
    g.userData = { home: g.position.clone(), lens: q };
    return g;
  });
  // Smashed, the lamp stays in its socket: the lens is a ring of jagged teeth round a dark bowl, with the bulb still in it.
  const smash = new THREE.Group();
  smash.visible = false;
  lamps[0].add(smash);
  {
    const R = 0.137,
      bowl = canvas(256, 256, (c) => {
        const g = c.createRadialGradient(128, 128, 8, 128, 128, 128);
        for (const [k, a] of [
          [0, '#0b0b0d'],
          [0.3, '#17171a'],
          [0.62, '#3b3a3c'],
          [0.86, '#6d6965'],
          [1, '#2a2929'],
        ])
          g.addColorStop(k, a);
        c.fillStyle = g;
        c.fillRect(0, 0, 256, 256);
        c.translate(128, 128);
        for (let i = 0; i < 20; i++) {
          c.rotate(PI / 10);
          c.fillStyle = i % 2 ? 'rgba(255,240,215,.1)' : 'rgba(0,0,0,.16)';
          c.beginPath();
          c.moveTo(0, 0);
          c.lineTo(128, -20);
          c.lineTo(128, 20);
          c.fill();
        }
      });
    put(new THREE.CircleGeometry(R, 32).rotateY(PI / 2), new THREE.MeshLambertMaterial({ map: bowl }), smash, 0.0525);
    // [from, to, how near the middle the tooth reaches], angles in turns. The gap up top is where it was hit.
    const teeth = [
        [0.0, 0.1, 0.52],
        [0.1, 0.15, 0.88],
        [0.21, 0.24, 0.93],
        [0.31, 0.36, 0.82],
        [0.36, 0.52, 0.2],
        [0.52, 0.57, 0.78],
        [0.57, 0.77, 0.04],
        [0.77, 0.83, 0.72],
        [0.83, 1.0, 0.34],
      ],
      P = [],
      C = [],
      E = [],
      h = (k) => 0.052 + 0.3 * R * Math.sqrt(1 - k * k),
      at = (a, k, o = 0) => V3(h(k) + o, sin(a * PI * 2) * R * k, cos(a * PI * 2) * R * k);
    teeth.forEach(([a, b, k], i) => {
      const t = a + (b - a) * (0.3 + (0.4 * ((i * 7) % 5)) / 4),
        p = at(a, 0.985),
        q = at(b, 0.985),
        m = at((a + b) / 2, 1),
        z = at(t, k),
        c = color(['#e9dcc0', '#cfc6b4', '#f6ead0'][i % 3]);
      for (const v of [p, m, z, m, q, z]) {
        P.push(...v.toArray());
        C.push(c.r, c.g, c.b);
      }
      // The broken edge catches the light: a hair of white down both sides of the tooth.
      for (const e of [p, q]) {
        const d = z.clone().sub(e).normalize(),
          w = V3()
            .crossVectors(d, V3(1, 0, 0))
            .multiplyScalar(e === p ? 0.0045 : -0.0045),
          l = [e, z].map((v) => v.clone().add(V3(0.0015, 0, 0)));
        for (const v of [l[0], l[1], l[1].clone().add(w), l[0], l[1].clone().add(w), l[0].clone().add(w)])
          E.push(...v.toArray());
      }
    });
    const geo = (p, c) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      if (c) g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      g.computeVertexNormals();
      return g;
    };
    put(
      geo(P, C),
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      }),
      smash,
    ).renderOrder = 1;
    put(geo(E), new THREE.MeshBasicMaterial({ color: '#fffaf0', side: THREE.DoubleSide }), smash).renderOrder = 2;
    put(cy(0.026, 0.03, 14), chrome, smash, 0.062);
    put(new THREE.SphereGeometry(0.024, 14, 10).scale(1.25, 1, 1), D('#4a443c', FINISH.GLASS), smash, 0.086);
    for (const q of smash.children) q.castShadow = false;
  }
  for (const s of [-1, 1]) {
    put(rb(0.05, 0.075, 0.2, 0.02), D('#ff8a14'), group, 1.69, 1.0, s * 0.58);
  }
  // Round tail lights, built like the headlights but red, with a soft pool of their own light on the paint round them.
  const tailM = lens(0.105, ['1.9, 0.62, 0.42', '1.15, 0.1, 0.06', '0.26, 0.008, 0.012']),
    soft = (stops) => {
      const t = canvas(128, 128, (c) => {
        const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
        for (const [k, a] of stops) g.addColorStop(k, `rgba(255,255,255,${a})`);
        c.fillStyle = g;
        c.fillRect(0, 0, 128, 128);
      });
      return new THREE.MeshBasicMaterial({
        map: t,
        color: color('#ff2a18'),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
    },
    poolM = soft([
      [0, 1],
      [0.42, 0.75],
      [0.6, 0.3],
      [0.8, 0.08],
      [1, 0],
    ]),
    airM = soft([
      [0, 0.5],
      [0.25, 0.26],
      [0.55, 0.07],
      [1, 0],
    ]);
  for (const s of [-1, 1]) {
    const g = new THREE.Group();
    g.position.set(-1.68, 1.24, s * 0.62);
    g.rotation.y = PI;
    group.add(g);
    put(cy(0.128, 0.06, 22), chrome, g, 0.012);
    put(new THREE.TorusGeometry(0.119, 0.021, 6, 22).rotateY(PI / 2), chrome, g, 0.042);
    put(dome(0.105, 0.34), tailM, g, 0.038).castShadow = false;
    const p = put(new THREE.PlaneGeometry(0.56, 0.56), poolM, g, 0.03);
    p.rotation.y = PI / 2;
    const a = put(new THREE.PlaneGeometry(0.62, 0.62), airM, g, 0.1);
    a.rotation.y = PI / 2;
    for (const q of [p, a]) {
      q.castShadow = q.receiveShadow = false;
      q.layers.disable(RIM_LAYER);
    }
  }
  const plateM = new THREE.MeshLambertMaterial({
    map: canvas(640, 280, (g, w, h) => {
      g.fillStyle = '#f7f4ea';
      g.beginPath();
      g.roundRect(0, 0, w, h, 26);
      g.fill();
      g.fillStyle = '#1d3c8f';
      g.textAlign = 'center';
      g.font = `700 42px ${FONT}`;
      g.fillText('CLOUD CITY', w / 2, 58);
      g.font = `700 156px ${FONT}`;
      g.fillText('NO BRKS', w / 2, 214, 590);
    }),
  });
  const plate = (p, e, x, y) => {
    put(rb(0.05, 0.32, 0.68, 0.02), D('#1d3c8f'), p, e * x, y, 0);
    const q = put(new THREE.PlaneGeometry(0.64, 0.28), plateM, p, e * (x + 0.027), y, 0);
    q.rotation.y = (e * PI) / 2;
    q.castShadow = false;
    q.layers.disable(RIM_LAYER);
  };
  const bumperAt = (e) => {
    const g = new THREE.Group(),
      z0 = -0.84;
    g.position.set(0, 0.8, z0);
    group.add(g);
    const inn = new THREE.Group();
    inn.position.z = -z0;
    g.add(inn);
    // Rounded-square bar swept round the end of the car.
    const ctrl = [
        [1.66, -0.93],
        [1.76, -0.91],
        [1.82, -0.84],
        [1.845, -0.7],
        [1.855, 0],
        [1.845, 0.7],
        [1.82, 0.84],
        [1.76, 0.91],
        [1.66, 0.93],
      ],
      path = new THREE.CatmullRomCurve3(
        ctrl.map(([x, z]) => V3(x, 0, z)),
        false,
        'centripetal',
      )
        .getPoints(40)
        .map((p) => [p.x, p.z]),
      sec = [
        ...arc(0.03, 0.06, 0.035, 0, PI / 2, 5),
        ...arc(-0.03, 0.06, 0.035, PI / 2, PI, 5),
        ...arc(-0.03, -0.06, 0.035, PI, PI * 1.5, 5),
        ...arc(0.03, -0.06, 0.035, PI * 1.5, PI * 2, 5),
      ];
    put(
      skin(
        path.map(([x, z], i) => {
          const a = path[Math.max(0, i - 1)],
            b = path[Math.min(path.length - 1, i + 1)],
            t = V2(b[0] - a[0], b[1] - a[1]).normalize();
          return sec.map((p) => V3(e * (x + p.x * t.y), p.y, z - p.x * t.x));
        }),
      ),
      chrome,
      inn,
    );
    for (const z of [-0.42, 0.42]) put(rb(0.1, 0.27, 0.12, 0.03), chrome, inn, e * 1.885, 0, z);
    g.userData.plate = new THREE.Group();
    inn.add(g.userData.plate);
    plate(g.userData.plate, e, 1.905, 0.03);
    return g;
  };
  const front = bumperAt(1),
    rear = bumperAt(-1);

  // --- flanks, belly, mirrors
  for (const s of [-1, 1]) {
    for (const x of [0.05, -0.8]) put(rb(0.16, 0.042, 0.04, 0.015), chrome, group, x, 1.36, s * 0.865);
    put(rb(0.62, 0.09, 0.1, 0.03), black, group, 0, 0.71, s * 0.8);
    // Round chrome door mirrors: a bullet-backed cup on a bent stalk, the glass sat down inside its rim. None of it casts; the body's shader paints the shadow.
    const m = new THREE.Group();
    m.position.set(0.63, 1.665, s * 0.93);
    m.rotation.y = s * 0.14;
    group.add(m);
    m.userData.still = true;
    put(
      new THREE.LatheGeometry(
        [
          [0.0001, 0.105],
          [0.03, 0.101],
          [0.06, 0.088],
          [0.086, 0.064],
          [0.103, 0.03],
          [0.11, -0.006],
          [0.112, -0.022],
          [0.108, -0.03],
          [0.101, -0.03],
          [0.097, -0.022],
          [0.096, -0.008],
        ]
          .reverse() /* bottom to top, or the shell is wound inside out and vanishes from the front */
          .map((q) => V2(...q)),
        36,
      ).rotateZ(-PI / 2),
      chrome,
      m,
    );
    // Window glass, bulged like a real door mirror: a flat pane this small only ever picks up one patch of wall.
    {
      const g = put(new THREE.CircleGeometry(0.098, 32).rotateY(-PI / 2), glassD, m, -0.014).geometry,
        p = g.attributes.position,
        n = g.attributes.normal,
        v = V3();
      for (let i = 0; i < p.count; i++) {
        v.set(-1, p.getY(i) * 3.4, p.getZ(i) * 3.4).normalize();
        n.setXYZ(i, v.x, v.y, v.z);
      }
    }
    tube(
      [
        [0.03, -0.08, -s * 0.01],
        [0.035, -0.115, -s * 0.04],
        [0.04, -0.14, -s * 0.11],
      ],
      0.018,
      chrome,
      m,
    );
    put(new THREE.CylinderGeometry(0.036, 0.044, 0.02, 18), chrome, m, 0.04, -0.14, -s * 0.1);
  }
  const tailpipe = new THREE.Group();
  group.add(tailpipe);
  put(cy(0.06, 0.34, 12), chrome, tailpipe, -1.72, 0.6, -0.36);
  // --- the bumper sticker, slapped on a little crooked
  {
    const t = canvas(768, 232, (g, w, h) => {
      g.fillStyle = '#f6f1e4';
      g.beginPath();
      g.roundRect(4, 4, w - 8, h - 8, 22);
      g.fill();
      g.fillStyle = '#d8352a';
      g.beginPath();
      g.roundRect(18, 18, w - 36, 92, 12);
      g.fill();
      g.textAlign = 'center';
      g.font = `700 84px ${FONT}`;
      g.fillStyle = '#fff';
      g.fillText('HONK IF', w / 2, 94);
      g.fillStyle = '#17181b';
      g.font = `700 90px ${FONT}`;
      g.fillText('PARTS FALL OFF', w / 2, 196, 700);
    });
    const q = put(
      new THREE.PlaneGeometry(0.56, 0.17),
      new THREE.MeshLambertMaterial({ map: t, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 }),
      group,
      -1.704,
      1.045,
      -0.27,
    );
    q.rotation.set(0, -PI / 2, 0.055, 'YXZ');
    q.castShadow = false;
    q.layers.disable(RIM_LAYER);
  }

  // --- the roof sign
  // The game's own sign drives this one (its pop, flip, squash and bob); only what it carries is swapped for the close-up model.
  const roof = createRoofSign({ x: -0.12, y: 2.085 }),
    sign_ = new THREE.Group();
  group.add(roof.anchor);
  {
    const pop = roof.anchor.children[0];
    pop.clear();
    pop.name = 'signpop';
    pop.add(sign_);
    sign_.position.y = -0.15 + 0.015;
  }
  put(rb(0.36, 0.07, 0.84, 0.025), black, sign_, 0, 0.02, 0);
  {
    const o = [V2(-0.15, 0.05), V2(0.15, 0.05), V2(0.105, 0.29), V2(0.07, 0.32), V2(-0.07, 0.32), V2(-0.105, 0.29)];
    const g = softenNormals(bakeColor(slab(o, -0.38, 0.38, 0.03, 2), color('#ffffff')));
    const box = new THREE.MeshLambertMaterial({ color: '#fff1cc', emissive: '#ffffff', emissiveIntensity: 1 });
    // Lit from inside by one bulb: hot in the middle, falling to amber where the plastic runs out of reach.
    box.customProgramCacheKey = () => 'roofbox';
    box.onBeforeCompile = (k) => {
      for (const [f, x, y] of [
        ['vertexShader', 'void main() {', 'varying vec3 vL;\nvoid main() { vL = position;'],
        ['fragmentShader', 'void main() {', 'varying vec3 vL;\nvoid main() {'],
        [
          'fragmentShader',
          '#include <emissivemap_fragment>',
          `float bulb = length(vec3(vL.x / 0.34, (vL.y - 0.17) / 0.215, vL.z / 0.43)); diffuseColor.rgb *= mix(vec3(1.0), vec3(0.60, 0.44, 0.27), smoothstep(0.5, 1.1, bulb));
        totalEmissiveRadiance = mix(vec3(1.0, 0.90, 0.66), vec3(0.74, 0.55, 0.27), smoothstep(0.1, 0.8, bulb)); totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(0.13, 0.055, 0.010), smoothstep(0.62, 1.12, bulb));`,
        ],
      ]) {
        if (!k[f].includes(x)) throw new Error('sign: ' + x);
        k[f] = k[f].replace(x, y);
      }
    };
    put(g, box, sign_);
  } // no lettering: Tyler wants the light plain

  // --- one big wiper, pivoting at the foot of the screen, so the clean patch is a single arc
  const wiperBase = new THREE.Group(),
    wiper = new THREE.Group();
  wiperBase.position.set(0.875 + BOW - SET, 1.592, 0);
  wiperBase.rotation.z = Math.atan(0.75);
  group.add(wiperBase);
  wiperBase.add(wiper);
  put(cy(0.028, 0.04, 12), black, wiper);
  put(new THREE.BoxGeometry(0.014, 0.02, 0.3, 1, 1, 8), black, wiper, 0.018, 0, 0.15);
  put(new THREE.BoxGeometry(0.022, 0.026, 0.38, 1, 1, 10), black, wiper, 0.008, 0, 0.29);

  // --- wheels: a hard-edged tire with one groove, a dished disc with five round holes, a cap
  /** One draw per moving part: fold each group's plain meshes together. */
  const weldUp = (g) => {
    for (const c of [...g.children]) if (c.isGroup) weldUp(c);
    for (const m of [plain, paint]) {
      const k = g.children.filter((c) => c.isMesh && c.material === m && c.visible && !c.children.length);
      if (k.length < 2) continue;
      const G = mergeGeometries(
        k.map((c) => {
          c.updateMatrix();
          return c.geometry.applyMatrix4(c.matrix);
        }),
      );
      for (const c of k) g.remove(c);
      make(G, m, g);
    }
    return g;
  };
  function makeWheel({ s = 1, w = 0.52, big = false, bare = false } = {}) {
    const g = new THREE.Group(),
      h = w / 2,
      inner = new THREE.Group();
    g.add(inner);
    inner.scale.set(s * WHEEL, s * WHEEL, 1);
    const half = bare
      ? [
          [0.41, h - 0.05],
          [0.425, h],
          [0.57, h],
          [0.64, h - 0.08],
        ]
      : [
          [0.41, h - 0.05],
          [0.425, h],
          [0.56, h],
          [0.625, h - 0.06],
          [0.64, h - 0.1],
          [0.64, 0.035],
          [0.605, 0.025],
        ];
    const prof = [...half.map(([r, a]) => [r, -a]), ...half.slice().reverse()];
    if (bare) prof.push(prof[0]);
    lathe(prof, rubber, inner, 36);
    if (bare) return weldUp(g);
    if (!big) {
      // The stock wheel: a painted steel rim with a ring of vent slots, and a small plain hubcap over the nuts. Grey, so it reads against the tire; dull, so the chrome is still worth buying.
      const rim = D('#828d9f', FINISH.MATTE),
        cap = D('#c3c7cc', FINISH.METAL),
        f = h - 0.055;
      lathe(
        [
          [0.425, h - 0.03],
          [0.42, h + 0.01],
          [0.395, h + 0.014],
          [0.375, h + 0.002],
          [0.355, f],
          [0.215, f],
          [0.19, f + 0.03],
          [0.001, f + 0.03],
        ],
        rim,
        inner,
        36,
      );
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * PI * 2;
        put(
          new THREE.RingGeometry(0.262, 0.318, 5, 1, a - 0.2, 0.4).translate(0, 0, f + 0.003),
          black,
          inner,
        ).castShadow = false;
      }
      lathe(
        [
          [0.185, f + 0.025],
          [0.185, f + 0.045],
          [0.165, f + 0.062],
          [0.135, f + 0.066],
          [0.12, f + 0.08],
          [0.07, f + 0.096],
          [0.001, f + 0.1],
        ],
        cap,
        inner,
        28,
      );
      return weldUp(g);
    }
    const metal = D('bumperChrome', FINISH.CHROME);
    // Raised white lettering, as bars, a long word and a short one after it: the shorthand for a word the OPEN signs in town use, bent round the sidewall.
    for (const [m, A, t] of [
      [1.85, 0.52, 0.03],
      [0.93, 0.13, 0.021],
    ]) {
      const r = 0.4925,
        o = [
          ...arc(0, 0, r + t, m - A, m + A, 16),
          ...arc(cos(m + A) * r, sin(m + A) * r, t, m + A, m + A + PI, 8).slice(1, -1),
          ...arc(0, 0, r - t, m + A, m - A, 16),
          ...arc(cos(m - A) * r, sin(m - A) * r, t, m - A - PI, m - A, 8).slice(1, -1),
        ];
      put(
        new THREE.ShapeGeometry(new THREE.Shape(o)).translate(0, 0, h + 0.006),
        D('#efece2', FINISH.MATTE),
        inner,
      ).castShadow = false;
    }
    lathe(
      [
        [0.42, h - 0.03],
        [0.41, h + 0.012],
        [0.375, h + 0.012],
        [0.355, h - 0.07],
        [0.3, h - 0.075],
        [0.16, h - 0.03],
        [0.001, h - 0.03],
      ],
      metal,
      inner,
    );
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * PI * 2;
      const c = put(
        new THREE.CircleGeometry(0.048, 12)
          .rotateX(-0.31)
          .translate(0, 0.232, h - 0.045)
          .rotateZ(a),
        black,
        inner,
      );
      c.castShadow = false;
    }
    lathe(
      [
        [0.12, h - 0.04],
        [0.115, h + 0.005],
        [0.07, h + 0.03],
        [0.001, h + 0.035],
      ],
      chrome,
      inner,
      18,
    );
    // Spiked lug nuts, one between each pair of holes, just proud of the tire.
    for (let i = 0; i < 5; i++) {
      const a = ((i + 0.5) / 5) * PI * 2,
        k = lathe(
          [
            [0.043, 0],
            [0.043, 0.035],
            [0.034, 0.045],
            [0.03, 0.06],
            [0.003, 0.134],
            [0.0005, 0.136],
          ],
          chrome,
          inner,
          14,
        );
      k.position.set(-Math.sin(a) * 0.215, cos(a) * 0.215, h - 0.05);
    }
    return weldUp(g);
  }
  const anchors = wheelAnchors(3.4, 1.7).map((a) => ({ ...a, x: a.front ? AX : -AX, y: AY })),
    wheels = anchors.map((a) => {
      const w = makeWheel({ s: STOCK, w: 0.42 });
      w.position.set(a.x, AY * STOCK, a.z - Math.sign(a.z) * 0.05);
      if (a.z < 0) w.rotation.y = PI;
      outer.add(w);
      return w;
    });
  weldUp(group);
  group.traverse((o) => {
    if (o.userData.still)
      o.traverse((k) => {
        k.castShadow = false;
      });
  });
  // The blade bends to the glass: swing the straight one, then drop each point by however far the bow has fallen away there.
  const blade = wiper.children[0].geometry,
    straight = blade.attributes.position.array.slice();
  const swing = (a) => {
    const p = blade.attributes.position,
      c = cos(a),
      s = sin(a);
    for (let i = 0; i < p.count; i++) {
      const x = straight[i * 3],
        y = straight[i * 3 + 1],
        z = straight[i * 3 + 2],
        Y = y * c + z * s,
        Z = z * c - y * s;
      p.setXYZ(i, x - 0.8 * BOW * (Z / 0.72) ** 2, Y, Z);
    }
    p.needsUpdate = true;
    blade.computeVertexNormals();
  };
  swing(0);
  blade.boundingSphere = new THREE.Sphere(V3(), 0.6);
  return {
    group: outer,
    chassis: group,
    plate,
    frontPlate: front.userData.plate,
    rearLips,
    tailpipe,
    dissolve(v) {
      goneU.uGone.value = v;
      lip.visible = v > 1.1;
      hood.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = v < 0.4;
          v > 0 && v < 1.1 ? o.layers.disable(RIM_LAYER) : o.layers.enable(RIM_LAYER);
        }
      });
    },
    livery: U,
    wheels,
    anchors,
    makeWheel,
    chrome,
    steel,
    black,
    rubber,
    yellow,
    D,
    FINISH,
    weldUp,
    bay,
    lens,
    skin,
    arc,
    put,
    rb,
    tube,
    lathe,
    setHood(a) {
      /* 'off' is the hot rod's: the bonnet stays, with a hole cut for the engine */ this.dissolve(
        a === 'off' ? 1.2 : 0,
      );
      hood.rotation.z = a === 'off' ? 0 : (a ?? 0);
    },
    setBoot(a) {
      boot.rotation.z = -(a ?? 0);
    },
    setMud(v) {
      U.uMud.value = v;
    },
    setWiper: swing,
    setDent(v) {
      U.uDent.value = v;
    },
    front,
    resetFront() {
      front.position.set(0, 0.8, -0.84);
      front.rotation.set(0, 0, 0);
      front.scale.setScalar(1);
    },
    setBumper(k) {
      front.rotation.x = 0.4 * k;
    },
    setLamp(k) {
      const g = lamps[0],
        u = g.userData,
        h = u.home,
        on = k > 0.05;
      u.lens.visible = !on;
      smash.visible = on;
      g.position.set(h.x - 0.012 * k, h.y - 0.012 * k, h.z);
      g.rotation.set(0, 0.1 * k, -0.13 * k);
      g.scale.set(1, 1 - 0.05 * k, 1);
    },
    rear,
    sign: {
      pose: () => {
        const p = roof.anchor.children[0];
        return [p.position.y, p.scale.y, p.rotation.z].map((v) => +v.toFixed(4));
      },
      hide: () => roof.setOccupied(true, true),
      pop: () => roof.setOccupied(false), // Close up, the street's full hop leaves the frame: same arc and flip, a third as high.
      update: (dt) => {
        dt *= roof.state.phase ? 0.857 : 1;
        /* 0.58 s: off the roof on the frame the ram moves, back on it as the taxi first squashes (0.57 s, measured) */ roof.state.t =
          -dt;
        /* holds the idle breathing at zero: it lands, rings out and stays put */ roof.update(dt, 0);
        if (roof.state.phase) {
          const p = roof.anchor.children[0],
            own = 0.15 * p.scale.y;
          p.position.y = own + (p.position.y - own) * 0.31;
        }
      },
    },
  };
}

/**
 * The rim light's depth, for a perspective camera. The game reads the AO prepass; this draws the
 * car alone into the same packed format. The shader's depth is linear because the game's camera is
 * orthographic, so the scale handed over is the perspective depth's slope at the car.
 */
export function createRimPass(renderer, scene) {
  const rt = new THREE.WebGLRenderTarget(2, 2, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }),
    m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }),
    sz = V2(),
    clear = new THREE.Color();
  return (cam, dist) => {
    renderer.getDrawingBufferSize(sz);
    const w = sz.x,
      h = sz.y;
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    AO_UNIFORMS.uAOTexel.value.set(1 / sz.x, 1 / sz.y);
    const bg = scene.background,
      a = renderer.getClearAlpha(),
      su = renderer.shadowMap.autoUpdate,
      mask = cam.layers.mask;
    renderer.getClearColor(clear);
    scene.background = null;
    scene.overrideMaterial = m;
    renderer.shadowMap.autoUpdate = false;
    cam.layers.set(RIM_LAYER);
    renderer.setClearColor('#fff', 1);
    renderer.setRenderTarget(rt);
    setRimDepth(null, { width: w, height: h }, { far: 1, near: 0 });
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
    cam.layers.mask = mask;
    scene.overrideMaterial = null;
    scene.background = bg;
    renderer.shadowMap.autoUpdate = su;
    renderer.setClearColor(clear, a);
    setRimDepth(
      rt.texture,
      { width: w, height: h },
      { far: (dist * dist * (cam.far - cam.near)) / (cam.far * cam.near), near: 0 },
    );
  };
}
