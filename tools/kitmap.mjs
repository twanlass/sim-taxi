/**
 * Brings what the map places up to date in the committed kit, and leaves the rest of it alone (docs/native.md,
 * "Re-baking"). tools/bakenative.mjs runs it.
 *
 *   node tools/kitmap.mjs --fresh <a kit just baked> [--kit native/RocketRides/Data/kit.bin] [--out <same>]
 *
 * A whole new kit carries in every web change since the last one, and a mesh the app has no code for stands in the
 * city unposed. So the kit grows by grafts (tools/kitgraft.mjs), and a change to the map is copied over from a scratch
 * bake part by part. That was done by hand for #1188 and #1190, off a list in somebody's head, and both times the
 * crane was missed: its jib stood 4.7 units off its own mast. The list is here now.
 *
 * Writes only what differs, so a run with nothing to do leaves the file's bytes as they were: it is 97 MB, and git
 * keeps every version of it.
 */
import { pathToFileURL } from 'node:url';
import { compact, dropSubtree, graft, readRRSC, swapSubtree, writeRRSC } from './rrsc.mjs';

/** What stands where the map puts it, and bakes to the same bytes twice running. By top-level name, or a graft's. */
const PARTS = [
  'litWindows', 'depotWindows', 'lampPosts', 'lampHeads', 'lampPools', 'stopBars', 'streetProps', 'hydrants', 'fences',
  'garbage', 'ramp-trucks', 'police-station', 'drawbridge', 'manhole-steam', 'burger-smoke', 'title-words', 'letter-hunt',
];
/** The other cities kit.mjs grafts on, each a group of its own (`graft`). */
const CITIES = ['holiday-dressing', 'snowday', 'holiday', 'snowonly'];
/**
 * What the app moves about a place the map gives it: only the place is carried, since the rest is wherever the
 * game's clock had it when the bake looked.
 */
const PIVOTS = [
  'garage-sign-pivot', 'burger-sign-pivot', 'gas-station-sign-pivot', 'vet-dog-pivot', 'crane-slew', 'boombox-holder',
  'graveyard-mist', 'ltrain',
];
/** What the kit says of the city's own meshes, by key or by vertex. */
const FACTS = ['treeSway', 'litRuns', 'cityVariants', 'cityBlending', 'cityEmissiveMap', 'cityBloom'];

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const under = (nodes, root) => {
  const seen = new Set([root]);
  nodes.forEach((n, i) => { if (seen.has(n.parent)) seen.add(i); });
  return [...seen].sort((a, b) => a - b);
};

/** A part's root in a kit: a top-level node, or one a graft hung in a group. */
function find(kit, name) {
  const at = kit.header.nodes.flatMap((n, i) => (n.name === name
    && (n.parent === -1 || kit.header.nodes[n.parent].name.startsWith('graft-')) ? [i] : []));
  if (at.length > 1) throw new Error(`kitmap: ${at.length} nodes called ${name}`);
  return at[0] ?? -1;
}

// The police station's flag is laid flat for the bake off a wave caught mid-air, and its normals keep a little of it.
const SLACK = { position: 1e-3, normal: 0.1, color: 1e-3 };
const WIDTH = { position: 3, normal: 3, color: 3, uv: 2, wall: 1, mat: 4, finish: 1, alpha: 1, pane: 4 };

function sameFloats(a, aAt, b, bAt, count, slack) {
  if (a.compare(b, bAt, bAt + count * 4, aAt, aAt + count * 4) === 0) return true;
  for (let i = 0; i < count; i++) if (!(Math.abs(a.readFloatLE(aAt + i * 4) - b.readFloatLE(bAt + i * 4)) <= slack)) return false;
  return true;
}

/** Whether two draws look the same. `capacity` is how many a pool can hold, which the app sizes for itself. */
function sameDraw(a, x, b, y) {
  const skip = new Set(['top', 'key', 'geometry', 'node', 'world', 'instanceMatrix', 'instanceColor', 'map', 'alphaMap', 'capacity']);
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!skip.has(k) && !same(x[k], y[k])) return false;
  const g = a.header.geometries[x.geometry];
  const h = b.header.geometries[y.geometry];
  if (g.vertices !== h.vertices || g.indices !== h.indices) return false;
  for (const [k, n] of Object.entries(WIDTH)) {
    if ((g[k] == null) !== (h[k] == null)) return false;
    if (g[k] != null && !sameFloats(a.blob, g[k], b.blob, h[k], n * g.vertices, SLACK[k] ?? 0)) return false;
  }
  if (a.blob.compare(b.blob, h.index, h.index + 4 * h.indices, g.index, g.index + 4 * g.indices) !== 0) return false;
  for (const [k, n] of [['instanceMatrix', 16], ['instanceColor', 3]]) {
    if ((x[k] == null) !== (y[k] == null)) return false;
    if (x[k] != null && !sameFloats(a.blob, x[k], b.blob, y[k], n * x.instances, 1e-3)) return false;
  }
  return true;
}

function samePart(a, i, b, j) {
  const mine = under(a.header.nodes, i);
  const theirs = under(b.header.nodes, j);
  if (mine.length !== theirs.length) return false;
  return mine.every((at, k) => {
    const n = a.header.nodes[at];
    const m = b.header.nodes[theirs[k]];
    if (n.name !== m.name || n.type !== m.type || (n.draw == null) !== (m.draw == null)) return false;
    for (const key of ['position', 'quaternion', 'scale']) if (n[key].some((v, c) => !(Math.abs(v - m[key][c]) <= 1e-4))) return false;
    return n.draw == null || sameDraw(a, a.header.draws[n.draw], b, b.header.draws[m.draw]);
  });
}

/** Copies what the map places from `fresh` into `kit`, both as `readRRSC` gives them. Answers what had changed. */
export function carryMap(kit, fresh) {
  if (kit.header.seed !== fresh.header.seed) throw new Error(`kitmap: city ${fresh.header.seed} into a kit of ${kit.header.seed}`);
  const changed = [];
  for (const name of [...PARTS, ...CITIES]) {
    const j = find(fresh, name);
    const i = find(kit, name);
    if (j < 0) throw new Error(`kitmap: the game no longer builds ${name}: take it out of the app, then off the list here`);
    if (i >= 0 && samePart(kit, i, fresh, j)) continue;
    const part = { header: fresh.header, blob: fresh.blob, root: j };
    // In place if it is the same tree, as most are: a lamp more is an instance more. Out and in again if not.
    let swapped = false;
    if (i >= 0) try { swapSubtree(kit, part, name); swapped = true; } catch (e) { if (!/re-bake instead/.test(e.message)) throw e; }
    if (!swapped) {
      if (i >= 0) dropSubtree(kit, name);
      const { nodes } = fresh.header;
      if (CITIES.includes(name)) graft(kit, nodes.flatMap((n, k) => (n.parent === j ? [{ ...part, root: k }] : [])), name, { visible: nodes[j].visible });
      else graft(kit, [part], `graft-${name}`, { visible: true });
    }
    changed.push(name);
  }
  for (const name of PIVOTS) {
    const [n, m] = [kit, fresh].map((k) => k.header.nodes.filter((x) => x.name === name));
    if (n.length !== 1 || m.length !== 1) throw new Error(`kitmap: ${n.length} ${name} in the kit and ${m.length} in the game`);
    if (n[0].position.every((v, c) => Math.abs(v - m[0].position[c]) <= 1e-4)) continue;
    n[0].position = m[0].position;
    changed.push(name);
  }
  for (const key of FACTS) {
    if (same(kit.header[key], fresh.header[key])) continue;
    kit.header[key] = fresh.header[key];
    changed.push(key);
  }
  // The river's shape, as its water shader is told it. The clock among them is the app's own.
  const [mine, theirs] = [kit, fresh].map((k) => k.header.look.water.uniforms);
  for (const key of Object.keys(theirs)) {
    if (key === 'uWaterTime' || same(mine[key], theirs[key])) continue;
    mine[key] = theirs[key];
    changed.push(key);
  }
  // Where the roofs the paint reflects lie (their heights are Data/fares.json's), and the fog bank's edge.
  const [a, b] = [kit, fresh].map((k) => k.header.look);
  for (const [part, key] of [['gloss', 'cityBox'], ['edgeFog', 'consts']]) {
    if (same(a[part][key], b[part][key])) continue;
    a[part][key] = b[part][key];
    changed.push(key === 'consts' ? 'fog' : key);
  }
  // How worn the roads are, a picture of the whole map.
  const [was, is] = [kit, fresh].map((k) => k.header.look.roadPaint);
  const size = is.width * is.height * 4;
  if (was.width !== is.width || was.height !== is.height) {
    // The map has grown or shrunk. The new picture goes on the end, and the old one's bytes are handed to `compact` as a geometry nobody draws.
    // In pieces, since `compact` takes any one number that size for an offset it was not told of.
    for (let n = 0; n < was.width * was.height; n += 2e5) kit.header.geometries.push({ vertices: 0, indices: Math.min(2e5, was.width * was.height - n), index: was.offset + n * 4 });
    kit.header.look.paint.uRoadPaintBox = fresh.header.look.paint.uRoadPaintBox;
    kit.header.look.roadPaint = { ...is, offset: kit.blob.length };
    kit.blob = Buffer.concat([kit.blob, fresh.blob.subarray(is.offset, is.offset + size)]);
    changed.push('roadPaint');
  } else if (kit.blob.compare(fresh.blob, is.offset, is.offset + size, was.offset, was.offset + size) !== 0) {
    fresh.blob.copy(kit.blob, was.offset, is.offset, is.offset + size);
    changed.push('roadPaint');
  }
  if (changed.length) compact(kit);
  return changed;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
  };
  const path = arg('kit', 'native/RocketRides/Data/kit.bin');
  const kit = await readRRSC(path);
  const changed = carryMap(kit, await readRRSC(arg('fresh')));
  if (changed.length || arg('out')) await writeRRSC(arg('out', path), kit.header, kit.blob);
  console.log(changed.length ? `kit: ${changed.join(', ')}` : 'kit: nothing on the map has moved');
}
