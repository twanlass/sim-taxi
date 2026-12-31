/**
 * What every street-life trace shares (tools/streettrace.mjs): the trace's line format, the scene
 * graph written in the kit's own node format, the node and instance-pool dumps, and the city the
 * web modules are built against under Node.
 *
 * A trace is lines of `step tag key values...`:
 *   - a module's own state lines, any tag but `N` and `I*`: compared to 1e-9;
 *   - `N path shown visible px py pz qx qy qz qw sx sy sz`: one node of a scene graph, its local
 *     transform. `path` is `index:name` per level (the type where a node has no name). Compared to
 *     1e-5 (the kit poses in float32), and only where the node is shown on both sides (it and
 *     every node above it visible): a hidden node's transform is nobody's business;
 *   - `I name count`, `IM name matrices...`, `IC name colours...`, `IA name alphas...`: one
 *     instanced pool, the first `count` instances. Compared to 1e-5.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { planTrades } from '../../src/city/blockswaps.js';
import { setHeightField } from '../../src/game/sightline.js';

export const DT = 1 / 60;

export const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};

const fmt = (v) => {
  if (v === null || v === undefined) return '-';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return Object.is(v, -0) ? '0' : String(v);
  return String(v).replace(/\s+/g, '_') || '-';
};

const nameOf = (o) => o.name || o.type;

export class Trace {
  constructor() { this.lines = []; }

  /** One line: `step tag key values...` (arrays are flattened). */
  line(step, tag, key, ...vals) {
    this.lines.push(`${step} ${tag} ${fmt(key)} ${vals.flat(Infinity).map(fmt).join(' ')}`.trimEnd());
  }

  /** Every node under `roots`, in three's traversal order. */
  nodes(step, roots) {
    roots.forEach((root, r) => {
      const walk = (o, path, shown) => {
        const on = shown && o.visible;
        this.line(step, 'N', path, on, o.visible, o.position.toArray(), o.quaternion.toArray(), o.scale.toArray());
        o.children.forEach((c, k) => walk(c, `${path}/${k}:${nameOf(c)}`, on));
      };
      walk(root, `${r}:${nameOf(root)}`, true);
    });
  }

  /** Every named instanced pool under `roots` (that `keep` keeps), sorted by name. */
  pools(step, roots, keep = () => true) {
    const meshes = [];
    for (const root of roots) root.traverse((o) => { if (o.isInstancedMesh && o.name && keep(o)) meshes.push(o); });
    meshes.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const o of meshes) {
      this.line(step, 'I', o.name, o.count);
      if (!o.count) continue;
      this.line(step, 'IM', o.name, Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)));
      if (o.instanceColor) this.line(step, 'IC', o.name, Array.from(o.instanceColor.array.subarray(0, o.count * 3)));
      const alpha = o.geometry.getAttribute('aAlpha');
      if (alpha) this.line(step, 'IA', o.name, Array.from(alpha.array.subarray(0, o.count)));
    }
  }

  write(path) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${this.lines.join('\n')}\n`);
  }
}

/** The node trees under `roots`, as tools/rrsc.mjs writes the kit's: what the Swift side binds to. */
export function kitTree(roots) {
  const nodes = [];
  const index = new Map();
  for (const g of roots) {
    g.traverse((o) => {
      index.set(o, nodes.length);
      nodes.push({
        name: o.name || '', type: o.type, parent: o === g ? -1 : index.get(o.parent),
        position: o.position.toArray(), quaternion: o.quaternion.toArray(), scale: o.scale.toArray(),
        visible: o.visible, renderOrder: o.renderOrder ?? 0, draw: null, baked: false,
      });
    });
  }
  return nodes;
}

export function writeScenario(path, scenario) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(scenario));
}

/** tools/streetstate.mjs's file: what the real game built, read back. */
export function loadStreet(path = 'native/RocketRides/Data/street.json') {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * The city under Node: the layout (which installs the road network) and the game's own sightline
 * field, baked out of the running game by tools/streetstate.mjs, so `sightlineClear`/`heightAt`
 * answer here what they answer there. Returns the layout.
 */
export function buildWorld(seed, street) {
  const layout = planTrades(createLayout(makeRng(seed)), seed);
  if (street?.field) {
    const f = street.field;
    setHeightField({ ...f, heights: new Float32Array(new Uint8Array(Buffer.from(f.heights, 'base64')).buffer) });
  }
  return layout;
}

/**
 * Compare two traces. State to 1e-9, nodes and pools to 1e-5. Returns 0 when they are the same.
 */
export function diff(pathA, pathB) {
  const a = readFileSync(pathA, 'utf8').split('\n').filter(Boolean);
  const b = readFileSync(pathB, 'utf8').split('\n').filter(Boolean);
  let bad = 0;
  const worst = { state: 0, buffers: 0 };
  const at = { state: '', buffers: '' };
  const complain = (n, why) => {
    bad += 1;
    if (bad <= 12) console.log(`line ${n + 1}: ${why}\n  web    ${a[n]?.slice(0, 400)}\n  native ${b[n]?.slice(0, 400)}`);
  };
  const num = (s) => (s === 'inf' || s === '+inf' ? Infinity : s === '-inf' ? -Infinity : s === 'nan' ? NaN : Number(s));
  if (a.length !== b.length) { bad += 1; console.log(`line counts differ: ${a.length} web, ${b.length} native`); }
  for (let n = 0; n < Math.min(a.length, b.length); n++) {
    const p = a[n].split(' ');
    const q = b[n].split(' ');
    if (p[0] !== q[0] || p[1] !== q[1] || p[2] !== q[2]) { complain(n, 'different line'); if (bad > 40) break; continue; }
    const tag = p[1];
    const buffers = tag === 'N' || tag[0] === 'I';
    const tol = buffers ? 1e-5 : 1e-9;
    if (p.length !== q.length) { complain(n, `${p.length - 3} values against ${q.length - 3}`); continue; }
    let from = 3;
    if (tag === 'N') {
      if (p[3] !== q[3] || p[4] !== q[4]) { complain(n, 'visibility'); continue; }
      if (p[3] === '0') continue;
      from = 5;
    }
    for (let k = from; k < p.length; k++) {
      if (p[k] === q[k]) continue;
      const x = num(p[k]);
      const y = num(q[k]);
      if (Number.isNaN(x) && Number.isNaN(y) && /nan/i.test(p[k]) && /nan/i.test(q[k])) continue;
      if (Number.isNaN(x) || Number.isNaN(y)) { complain(n, `value ${k - 3}: ${p[k]} against ${q[k]}`); break; }
      if (x === y) continue;
      const d = Math.abs(x - y);
      const slot = buffers ? 'buffers' : 'state';
      if (d > worst[slot]) { worst[slot] = d; at[slot] = `line ${n + 1} (${p[0]} ${p[1]} ${p[2]}) value ${k - 3}`; }
      if (!(d <= tol)) { complain(n, `value ${k - 3}: ${p[k]} against ${q[k]} (${d.toExponential(2)})`); break; }
    }
  }
  console.log(`${Math.min(a.length, b.length)} lines; state max diff ${worst.state.toExponential(2)}${at.state ? ` at ${at.state}` : ''}; ` +
    `nodes and pools max diff ${worst.buffers.toExponential(2)}${at.buffers ? ` at ${at.buffers}` : ''}`);
  console.log(bad ? `DIFFERENT (${bad})` : 'same: state within 1e-9, nodes and pools within 1e-5');
  return bad ? 1 : 0;
}
