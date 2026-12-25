/**
 * Every wall contact a drive recording made in a place, re-driven on the recorded inputs with two
 * tunes: from the keyframe before the contact to 2s after it. For checking a collision change
 * against the contacts a player actually had.
 *
 *   node tools/contactreplay.mjs drive-logs/<a>.jsonl [...] --where bridge|skate [--a '{...}'] [--b '{...}'] [--v]
 *
 * `bridge`: a river contact within 10 of a bridge's centreline. `skate`: any contact on or by the
 * skate park (the header has no park, so it is found from the city: city/skatepark.js).
 * Per contact and tune: wall-touch frames, the slowest it went after the contact, and whether it was
 * stuck (under 2 u/s for over a second).
 */
import { createFreeDrive, FREE_TUNING } from '../src/game/freedrive.js';
import { boostCruise } from '../src/sim/traffic.js';
import { bridgeLines, bridgeSpan } from '../src/city/river.js';
import { loadLog, buildWorld } from './drivereplay.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};

export function contacts(lines, near) {
  const steps = lines.filter((l) => l.kind === 'step');
  const out = [];
  let was = false;
  for (const s of steps) {
    const on = Boolean(s.wall);
    if (on && !was && s.contact && near(s.contact, s)) out.push(s);
    was = on;
  }
  return out;
}

export function replayContact(world, header, lines, step, tune, groundAt = null) {
  const keys = lines.filter((l) => l.kind === 'key');
  const key = [...keys].reverse().find((k) => k.t <= step.t - 0.2 && step.t - k.t < 3);
  if (!key) return null;
  const span = lines.filter((l) => l.kind === 'step' && l.t > key.t && l.t <= step.t + 2);
  const taxi = { ...key.taxi };
  let cur = span[0]?.in ?? {};
  const { px, pz } = key.basis;
  const toScreen = (dx, dz) => ({ x: dx * px.x + dz * pz.x, y: dx * px.y + dz * pz.y });
  const c = header.collider;
  let seen = [];
  const drive = createFreeDrive({
    nearby: () => seen, taxi, net: world.net, toScreen, live: () => true,
    stick: () => cur.raw, gasHeld: () => cur.gas, locoHeld: () => cur.loco, locoSpeed: () => boostCruise(),
    boxes: tune.boxes ?? c.boxes, posts: c.posts, capsules: c.capsules, nudgePosts: c.nudgePosts, breakables: world.breakables,
    ...(groundAt ? { groundAt } : {}),
    tune: { ...FREE_TUNING, ...key.tune, ...tune.tune },
  });
  drive.setState(structuredClone(key.fd));
  let walls = 0;
  let slow = 0;
  let stuck = false;
  let minV = Infinity;
  for (const s of span) {
    cur = s.in;
    seen = [];
    for (const n of s.near ?? []) seen[n.id] = { x: n.x, z: n.z, yaw: n.yaw, v: n.v, len: n.len, w: n.w, isTruck: n.type === 'truck' };
    Object.assign(taxi, { braking: s.in.braking, stun: s.in.stun, stalled: s.in.stalled, boost: s.in.boost });
    drive.update(s.dt);
    if (s.t < step.t - 0.05) continue;
    if (taxi.freeWallHit) walls += 1;
    const sp = Math.abs(taxi.v);
    minV = Math.min(minV, sp);
    const gas = s.in.gas || s.in.loco;
    slow = sp < 2 && gas ? slow + s.dt : 0;
    if (slow > 1) stuck = true;
  }
  return { t: step.t, walls, minV, stuck };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const where = arg('where', 'bridge');
  const A = JSON.parse(arg('a', '{"tune":{"bridgeWall":0}}'));
  const B = JSON.parse(arg('b', '{}'));
  const tot = { a: { n: 0, walls: 0, stuck: 0 }, b: { n: 0, walls: 0, stuck: 0 } };
  for (const f of args.filter((x) => x.endsWith('.jsonl'))) {
    const { header, lines } = loadLog(f);
    const world = buildWorld(header);
    const spans = bridgeLines().map((i) => bridgeSpan(i));
    const near = where === 'bridge'
      ? (c) => c.kind === 'river' && spans.some((sp) => Math.abs(c.x - sp.cx) < sp.outer + 6)
      : () => false;
    for (const s of contacts(lines, near)) {
      const a = replayContact(world, header, lines, s, A);
      const b = replayContact(world, header, lines, s, B);
      if (!a || !b) continue;
      for (const [k, r] of [['a', a], ['b', b]]) { tot[k].n += 1; tot[k].walls += r.walls; tot[k].stuck += r.stuck ? 1 : 0; }
      if (args.includes('--v')) console.log(`${f.slice(-36)} t ${s.t.toFixed(1)} at (${s.contact.x.toFixed(1)}, ${s.contact.z.toFixed(1)}): `
        + `a ${a.walls} wall frames, slowest ${a.minV.toFixed(1)}${a.stuck ? ' STUCK' : ''} | b ${b.walls}, slowest ${b.minV.toFixed(1)}${b.stuck ? ' STUCK' : ''}`);
    }
  }
  console.log(`${tot.a.n} contacts: a ${tot.a.walls} wall frames, ${tot.a.stuck} stuck | b ${tot.b.walls} wall frames, ${tot.b.stuck} stuck`);
}
