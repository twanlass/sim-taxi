/**
 * The River Bend map as a scene and as something to drive on: plan.json (tools/riverbend/export.py:
 * the land, the river, pavements, building lots, trees) stood up with the neighbourhood kits, plus what
 * free driving needs of it: walls as posts, a lane network down the signature drives, the bridges' rise.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial } from '../../util/geo.js';
import { makeRng } from '../../util/rng.js';
import { PALETTE } from '../../palette.js';
import { treeParts } from '../../city/props.js';
import { MAT, stampMat, fillMat, patchProc } from '../../city/procmat.js';
import { bakeNetwork } from '../../city/roadnet.js';
import { patchFieldWater } from '../../city/riverwater.js';
import { DIR, opposite } from '../../city/grid.js';
import { rowBlock, mixBlock, KITS } from './kits.js';
import plan from './plan.json' with { type: 'json' };

const LANDMARK = { oldtown: 'guildhall', mision: 'hacienda', campus: 'hall', chinatown: 'pagoda', harbor: 'harbourmaster', uptown: 'cinema', industrial: 'factory' };
const TREES = { oldtown: ['#5E8A4A', '#7A8F3E'], mision: ['#6FA04A', '#8DB04E'], campus: ['#B5652F', '#C9862E', '#7A8F3E'], chinatown: ['#D98BA0', '#4F8F4A'],
  harbor: ['#3F7F52', '#6E9A86'], uptown: ['#4F8F4A', '#3F7F52'], industrial: ['#6E8A5A', '#57764A'] };
const KERB = 0.15;
const WATER = -1.2;
/** How high an arched bridge stands at its crown. The wide bridge is flat. */
export const ARCH_RISE = 1.5;

const segLen = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lineLen = (pts) => pts.slice(1).reduce((s, p, i) => s + segLen(pts[i], p), 0);
/** Calls `fn(x, z, yaw, run)` every `step` along a polyline. */
function along(pts, step, fn) {
  let carry = 0; let run = 0;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const [ax, az] = pts[i]; const [bx, bz] = pts[i + 1]; const len = segLen(pts[i], pts[i + 1]); if (len < 1e-6) continue;
    const yaw = Math.atan2(-(bz - az), bx - ax);
    for (let d = carry; d < len; d += step) fn(ax + ((bx - ax) * d) / len, az + ((bz - az) * d) / len, yaw, run + d);
    carry = (carry - len) % step; if (carry < 0) carry += step;
    run += len;
  }
}
/** Nearest point of a polyline: `{ d, run }`, the distance to it and how far along it is. */
function nearest(pts, x, z) {
  let best = { d: Infinity, run: 0 }; let run = 0;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const [ax, az] = pts[i]; const [bx, bz] = pts[i + 1]; const len = segLen(pts[i], pts[i + 1]) || 1e-6;
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (len * len)));
    const d = Math.hypot(x - (ax + (bx - ax) * t), z - (az + (bz - az) * t));
    if (d < best.d) best = { d, run: run + len * t };
    run += len;
  }
  return best;
}
const BRIDGES = plan.bridges.map((b) => ({ ...b, len: lineLen(b.pts), arched: b.w <= 10 }));
const riseAt = (b, run) => (b.arched ? ARCH_RISE * Math.sin(Math.PI * Math.max(0, Math.min(1, run / b.len))) ** 2 : 0);
/** The bridge a point is on, or null. */
function bridgeAt(x, z, margin = 0) {
  for (const b of BRIDGES) { const n = nearest(b.pts, x, z); if (n.d <= b.w / 2 + margin && n.run > 0.01 && n.run < b.len - 0.01) return { b, run: n.run }; }
  return null;
}

/** The road's height at a point: an arched bridge's deck, or nothing to say. */
export function groundAt(x, z) {
  const on = bridgeAt(x, z);
  return on && on.b.arched ? riseAt(on.b, on.run) : null;
}

/**
 * What the taxi cannot drive through, as posts `{ x, z, r }`: each building, the river's banks off
 * the bridges, and the island's rim.
 */
export function walls() {
  const posts = [];
  for (const l of plan.lots) posts.push({ x: l.c[0], z: l.c[1], r: l.h + 0.1 });
  for (const u of plan.units) posts.push({ x: u.c[0], z: u.c[1], r: 1.9 });
  const ring = (poly, step, r, skipBridges) => along([...poly, poly[0]], step, (x, z) => { if (!skipBridges || !bridgeAt(x, z, 1.2)) posts.push({ x, z, r }); });
  for (const r of plan.riverFull) ring(r, 1.6, 1.0, true);
  ring(plan.land, 2.2, 1.2, false);
  return posts;
}

const CARDINALS = [[DIR.PX, 1, 0], [DIR.NX, -1, 0], [DIR.PZ, 0, 1], [DIR.NZ, 0, -1]];
/**
 * The road network: the Loop, both river roads and the two road bridges, as `tools/riverbend`
 * noded them (`plan.net`). Six real junctions, a through-node about every 22 units between them.
 *
 * `sim/traffic.js` still reads a grid view off the network (`laneByGrid`, `car.d`), so every lane
 * is given one of the four grid directions: the cardinal nearest its heading, shuffled only as far
 * as it takes for (a) no two lanes into one node to share a direction and (b) a lane and the lane
 * coming the other way to be opposites, which is what "the oncoming lane" is looked up by. Every
 * node is its own `gi`, on row 0, so a direction and a node name one lane.
 */
export function driveNetwork() {
  const nodes = plan.net.nodes.map((n, k) => ({ ...n, gi: k, gj: 0 }));
  const edges = plan.net.edges.map((e) => ({ id: `${e.a}-${e.b}`, a: e.a, b: e.b, klass: 'ring' }));
  const net = bakeNetwork({ nodes, edges });

  const dirOf = new Map();                       // lane id -> grid direction
  const into = new Map(net.nodes.map((n) => [n.id, new Set()]));
  const byEnds = new Map(net.lanes.map((l) => [`${l.from}>${l.to}`, l]));
  const score = (lane, d) => {
    const t = lane.path.tangentAt(lane.path.length / 2); const c = CARDINALS[d];
    return c[1] * t.x + c[2] * t.z;
  };
  // One choice per road (its two lanes are opposites), searched depth first with the roads at the
  // busiest junctions first: taking each lane's nearest cardinal greedily paints a three-arm
  // junction into a corner one time in six.
  const arms = (lane) => net.nodeById.get(lane.to).arms.length + net.nodeById.get(lane.from).arms.length;
  const roads = net.lanes.filter((l) => l.forward).sort((p, q) => arms(q) - arms(p));
  const assign = (k) => {
    if (k === roads.length) return true;
    const lane = roads[k]; const back = byEnds.get(`${lane.to}>${lane.from}`);
    for (const d of [0, 1, 2, 3].sort((p, q) => score(lane, q) - score(lane, p))) {
      if (into.get(lane.to).has(d) || (back && into.get(back.to).has(opposite(d)))) continue;
      dirOf.set(lane.id, d); into.get(lane.to).add(d);
      if (back) { dirOf.set(back.id, opposite(d)); into.get(back.to).add(opposite(d)); }
      if (assign(k + 1)) return true;
      into.get(lane.to).delete(d); if (back) into.get(back.to).delete(opposite(d));
    }
    return false;
  };
  if (!assign(0)) throw new Error('riverbend: the network has no grid view');
  const inBy = new Map(); const outBy = new Map();
  for (const lane of net.lanes) {
    inBy.set(`${dirOf.get(lane.id)}:${net.nodeById.get(lane.to).gi}`, lane);
    outBy.set(`${dirOf.get(lane.id)}:${net.nodeById.get(lane.from).gi}`, lane);
  }
  net.dirOfLane = (lane) => dirOf.get(lane.id);
  net.nodeByGrid = (i) => net.nodes[i] ?? null;
  // `createTraffic` drops its cars by drawing (direction, line, gap) against the island's grid
  // ranges, which on this network name seven nodes. While `scatter` runs, every such draw is
  // answered with the next lane round the map instead, so the cars come up spread over all of it
  // (the same licence `labNetwork` takes when it ignores the row it is asked for).
  let dealing = -1;
  const deal = net.lanes.filter((l) => !l.degenerate && l.length > 10);
  net.scatter = (fn) => { dealing = 0; try { return fn(); } finally { dealing = -1; } };
  net.laneByGrid = (d, i) => (dealing >= 0 ? deal[(dealing++ * 7) % deal.length] : inBy.get(`${d}:${i}`) ?? null);
  net.laneOutByGrid = (d, i) => outBy.get(`${d}:${i}`) ?? null;
  return net;
}

const FIELD_REACH = 8;      // the bank map saturates this far in from the waterline
const FIELD_TEXEL = 0.75;   // world units a texel

/**
 * The river as a mesh of its own, wearing the one water shader (`patchFieldWater`,
 * city/riverwater.js): a flat sheet over the river's outline, and a map of each point's distance
 * to the nearer of the bank and the sandbar for the shader's shelf.
 */
function riverWater() {
  const rings = [...plan.riverFull, ...plan.sand];
  let x0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let z1 = -Infinity;
  for (const [x, z] of plan.riverFull.flat()) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  const w = Math.ceil((x1 - x0) / FIELD_TEXEL); const h = Math.ceil((z1 - z0) / FIELD_TEXEL);
  const data = new Uint8Array(w * h);
  // Every edge of every outline, bucketed by column so a texel only measures the ones near it.
  const edges = [];
  for (const ring of rings) for (let i = 0; i < ring.length; i += 1) edges.push([ring[i], ring[(i + 1) % ring.length]]);
  const cols = Array.from({ length: w }, () => []);
  for (const e of edges) {
    const lo = Math.floor((Math.min(e[0][0], e[1][0]) - FIELD_REACH - x0) / FIELD_TEXEL);
    const hi = Math.ceil((Math.max(e[0][0], e[1][0]) + FIELD_REACH - x0) / FIELD_TEXEL);
    for (let c = Math.max(0, lo); c <= Math.min(w - 1, hi); c += 1) cols[c].push(e);
  }
  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      const x = x0 + (c + 0.5) * FIELD_TEXEL; const z = z0 + (r + 0.5) * FIELD_TEXEL;
      let best = FIELD_REACH;
      for (const [a, b] of cols[c]) {
        const dx = b[0] - a[0]; const dz = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
        best = Math.min(best, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz));
      }
      data[r * w + c] = Math.round((best / FIELD_REACH) * 255);
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearFilter; texture.needsUpdate = true;

  const parts = plan.riverFull.map((ring) => {
    const g = new THREE.ShapeGeometry(new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z))));
    g.rotateX(-Math.PI / 2); g.translate(0, WATER, 0);
    return bakeColor(g.toNonIndexed(), new THREE.Color(PALETTE.riverWater));
  });
  const mesh = new THREE.Mesh(mergeGeometries(parts),
    patchFieldWater(propMaterial({ ao: false }), { texture, x0, z0, x1: x0 + w * FIELD_TEXEL, z1: z0 + h * FIELD_TEXEL, reach: FIELD_REACH }));
  mesh.receiveShadow = true;
  mesh.name = 'riverbend-water';
  return mesh;
}

/** Where a run can start: `[x, z, yaw]` on the drives. */
export const SPOTS = plan.spots;

/** The map's meshes, in one group. */
export function buildWorld({ seed = 77 } = {}) {
  const C = (hex) => new THREE.Color(PALETTE[hex] ?? hex);
  const rng = makeRng(seed);
  const flat = []; const smooth = [];
  const put = (g, col, { top = MAT.NONE, side = MAT.NONE } = {}) => {
    const n = g.index ? g.toNonIndexed() : g; bakeColor(n, C(col)); stampMat(n, { top, side, x: 0, z: 0 }); flat.push(n); return n;
  };
  const slab = (pts, y0, y1, col, o) => {
    const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
    return put(g, col, o);
  };
  const box = (w, h, d, x, y, z, col, yaw = 0, o) => { const g = new THREE.BoxGeometry(w, h, d); g.rotateY(yaw); g.translate(x, y + h / 2, z); return put(g, col, o); };

  // The cloud the island sits in, the land (road-coloured: the pavements stand on it), the river.
  box(1400, 0.2, 1400, 0, -3.2, 0, '#E3ECF0');
  for (const g of plan.ground) slab(g, -3, 0, PALETTE.asphalt, { top: MAT.ASPHALT, side: MAT.CAST });
  for (const s of plan.sand) {
    slab(s, -3, WATER + 0.25, '#E2D09A');
    const cx = s.reduce((a, p) => a + p[0], 0) / s.length; const cz = s.reduce((a, p) => a + p[1], 0) / s.length;
    slab(s.map(([x, z]) => [cx + (x - cx) * 0.78, cz + (z - cz) * 0.7]), WATER + 0.2, WATER + 0.45, '#86B25E', { top: MAT.LAWN });
    for (let k = 0; k < 9; k += 1) smooth.push(...treeParts(cx + rng.range(-10, 10), cz + rng.range(-1.8, 1.8), rng, { height: rng.range(2.8, 4.2), canopy: rng.pick(['#4F8F4A', '#3F7F52']) }).map((g) => { g.translate(0, WATER + 0.3, 0); return g; }));
  }
  const sites = [...plan.lots, ...plan.units];
  const hoodAt = (x, z) => { let best = null; for (const l of sites) { const d = (l.c[0] - x) ** 2 + (l.c[1] - z) ** 2; if (!best || d < best.d) best = { d, hood: l.hood }; } return best.hood; };
  for (const b of plan.blocks) slab(b.poly, 0, KERB, b.park ? PALETTE.park : PALETTE.sidewalk, { top: b.park ? MAT.LAWN : MAT.PAVING });
  for (const w of plan.walks) slab(w.poly, 0, KERB, w.lawn ? PALETTE.park : '#D9CFB8', { top: w.lawn ? MAT.LAWN : MAT.PAVING });

  // Bridges: a deck on piers along each crossing, a parapet either side; the arched ones rise to a crown.
  for (const br of BRIDGES) {
    along(br.pts, 0.75, (x, z, yaw, run) => {
      const rise = riseAt(br, run);
      box(0.8, 0.5, br.w, x, rise - 0.5, z, PALETTE.asphalt, yaw, { top: MAT.ASPHALT, side: MAT.CAST });
      for (const s of [-1, 1]) box(0.8, 0.8, 0.4, x + Math.sin(yaw) * s * (br.w / 2 + 0.2), rise - 0.3, z + Math.cos(yaw) * s * (br.w / 2 + 0.2), '#CFC5AE', yaw, { side: MAT.CAST, top: MAT.CAST });
    });
    along(br.pts, 9, (x, z, yaw) => box(1.2, 2.6, br.w * 0.8, x, -3, z, '#B9B3A4', yaw, { side: MAT.CAST }));
  }
  // The signature drives carry a centre line (not over an arch, where a flat dash would cut the deck).
  for (const d of plan.drives) along(d.pts, 3.2, (x, z, yaw) => { if (!groundAt(x, z)) box(1.5, 0.03, 0.2, x, 0.0, z, '#E8C95A', yaw); });

  // Buildings: full lots get a block of their neighbourhood's kit and one of them the landmark; every
  // other pavement is packed with single buildings. A border lot draws a quarter from its neighbour.
  const done = new Set();
  for (const l of plan.lots) {
    const sid = () => (l.mix && rng.chance(0.27) ? l.mix : l.hood);
    const b = { x0: -6, x1: 6, z0: -l.h, z1: l.h };
    let geos;
    if (!done.has(l.hood) && !l.mix) { done.add(l.hood); geos = rowBlock(b, l.hood, rng, LANDMARK[l.hood], 3); } else geos = mixBlock(b, sid, rng);
    for (const g of geos) { g.rotateY((-l.angle * Math.PI) / 180); g.translate(l.c[0], 0, l.c[1]); flat.push(g); }
  }
  for (const u of plan.units) {
    const id = u.mix && rng.chance(0.27) ? u.mix : u.hood; const st = KITS[id];
    const geos = st.kit[rng.pick(st[rng.chance(0.45) ? 'big' : 'small'])](u.w, 3.3, rng, rng.pick(st.cols));
    const turn = (-u.angle * Math.PI) / 180 + [0, Math.PI / 2, Math.PI, -Math.PI / 2][u.face];
    for (const g of geos) { g.rotateY(turn); g.translate(u.c[0], KERB, u.c[1]); flat.push(g); }
  }
  // Not under a bridge: the sandbar's trees came up through the wide bridge's deck.
  const underBridge = (x, z) => BRIDGES.some((b) => b.pts.some((q, i) => {
    if (i === 0) return false;
    const a = b.pts[i - 1]; const dx = q[0] - a[0]; const dz = q[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) < b.w / 2 + 4.5;
  }));
  for (const [x, z, park] of plan.trees) {
    if (underBridge(x, z)) continue;
    const look = TREES[hoodAt(x, z)]; if (!look) continue;
    smooth.push(...treeParts(x, z, rng, { height: park ? rng.range(3.4, 5.2) : rng.range(2.6, 3.6), canopy: rng.pick(look) }));
  }

  const group = new THREE.Group(); group.name = 'riverbend';
  const add = (geos, mat) => {
    const clean = geos.map((g) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'color', 'aMat'].includes(k)) n.deleteAttribute(k); if (!n.attributes.normal) n.computeVertexNormals(); return n; });
    const m = new THREE.Mesh(mergeGeometries(fillMat(clean), false), patchProc(mat)); m.castShadow = true; m.receiveShadow = true; group.add(m);
  };
  add(flat, propMaterial()); add(smooth, propMaterial({ smooth: true }));
  group.add(riverWater());
  return group;
}
