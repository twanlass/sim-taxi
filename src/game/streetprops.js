import * as THREE from 'three';
import { cityNetwork } from '../city/roadnet.js';
import { KERB_H } from '../city/ground.js';
import { pondDist } from '../city/pond.js';
import { hash01, propMaterial } from '../util/geo.js';
import { sightlineClear } from './sightline.js';
import { isRigLane } from '../sim/traffic.js';
import { BIG_HITS, hitForce } from './bighits.js';
import {
  mailboxGeometry, hotDogCartGeometry, letterGeometry, hotDogGeometry, MAILBOX_HALF, CART_HALF,
  cafeTableGeometry, stoolGeometry, sandwichBoardGeometry, newsboxGeometry, newspaperGeometry,
  CAFE_HALF, SANDWICH_HALF, NEWSBOX_HALF, BENCH_HALF, benchGeometry, plankGeometry,
} from '../geometry/streetprops.js';

// Street furniture the taxi can take out: a blue post box and a hot dog cart under a striped
// umbrella, standing on the kerb near a corner (Tyler, 2026-10-23: "a blue post mailbox ... if the
// taxi hits either of these things, dust, and shoot mail everywhere or hot dogs everywhere").
//
// **They only go over when an overtake puts the taxi up on the pavement** (Tyler, 2026-10-24: "it
// shouldn't be something that you just randomly hit while you're driving on the road. It should be
// a special occurrence that if you overtake a car and you end up popping up on the sidewalk and hit
// them"). The one overtake that does is the peek round a car signalling left (`peekLateral` in
// sim/traffic.js), 2.61 toward the kerb — and a prop stands 2.75 off the lane centre, so a peek
// past one runs the taxi straight through it. So the hit is a plain overlap of the drawn taxi with
// the prop, asked only while the pass is carrying the taxi kerbward (`passOffset` past
// PAVE_PASS). Nothing steers toward a prop any more. `?propsmash=classic` keeps the swipe below.
// In Joystick mode the stick is what puts the car on the kerb, so any contact counts (`freeBump`).
//
// **Classic: the taxi has to be steered into them, because it never gets there on its own.** Its lane
// centre is LANE_TO_KERB (2.25) off the kerb and its drawn half-width is 1.0, so there is 1.25 of
// road between the taxi's flank and the kerb on every street, at every speed, and a prop standing
// on the pavement can never be touched by anything the traffic model does. A hit radius that
// reached across that gap would explode a post box the car visibly missed. So under Loco Mode the
// taxi *swipes*: on the lane that passes a prop, it veers onto the kerb at the prop and back off
// it, the way the weave already says "maniac" — `swipeOffset` in sim/traffic.js, render-only like
// the weave and the overtake, so the simulation's lane bookkeeping never knows. Off Loco Mode it
// drives past like a citizen.
//
// **And the square by the V intersection** (city/yjunction.js `SQUARE`; Tyler, 2026-12-22: "gives us room to
// add stuff to the sidewalk that can be destructible"): café tables, a sandwich board and two newspaper boxes
// round the little flatiron. Those stand well in from the kerb where no overtake reaches, so they are
// Joystick mode's. They have no lane and no swipe, and they go over the way the car is going.
//
// **And the riverwalk** (city/riverwalk.js; Tyler, 2026-12-28: "river is prime space for mailboxes, hydrants,
// newspaper stands - destructibles"), on the square's terms: post boxes, newspaper boxes, benches and café tables.
//
// **And every park's benches** (`planParkBenches`; Tyler, 2026-12-28: "make all benches smash able"). There are
// a couple of dozen, so a standing one stays part of the parks' own mesh and costs no draw call: the hit folds it
// out of there (`standIn`) and puts a body of its own in its place. The courtyard's two are the exception. They
// are behind a railing the taxi cannot get through.
//
// **Where.** The cart on a park's walk, the post boxes on built blocks. Only on the +X face, on
// the lane running +Z past it, `SWIPE_S` along that lane. Both halves of that are forced. The camera sits off +X+Z, so a prop on a block's
// −X or −Z side has the block's own building between it and the viewer. And of the two seen faces,
// only on the +X one is the lane's *start* at the corner the rider pins don't use — on the +Z face
// the passing lane runs −X and starts at the block's +X+Z corner, which is exactly where
// `cornerFor` (game/fares.js) stands every rider. Near a lane's start rather than its middle
// because the swipe needs road to come back off the kerb before the hold line, where the taxi
// stops driving the lane and starts the turn — see SWIPE_OUT.

/** The square's furniture as a plan `createStreetProps` takes, beside `planStreetProps`'s. */
export function planSquareProps(blocks) {
  if (STREETPROPS_MODE === 'classic') return [];
  return (blocks.bends ?? []).flatMap((b) => b.furniture ?? []);
}

/**
 * The parks' benches as a plan `createStreetProps` takes: `props` is `createProps`'s answer. A slat that flies out
 * over the pond goes under, and nothing slides off the park's own kerb.
 */
export function planParkBenches(props) {
  if (STREETPROPS_MODE === 'classic') return [];
  return props.benches.map((bench, i) => {
    const b = bench.area.bounds;
    const floor = (x, z) => {
      if (props.pond && pondDist(props.pond, x, z) < 0) return -0.6;
      return x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 ? KERB_H + 0.01 : 0;
    };
    return { kind: 'bench', x: bench.x, z: bench.z, turn: bench.yaw, paved: true, floor, standIn: (up) => props.standBench(i, up) };
  });
}

/** `'classic'` puts nothing on the kerb: `?streetprops=classic`, `STREETPROPS=classic` headless. */
export const STREETPROPS_MODE = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('streetprops')
  : globalThis.process?.env?.STREETPROPS) === 'classic' ? 'classic' : 'on';

/**
 * `'classic'` is the Loco swipe — every boosting pass down a prop's lane veers into it —
 * `?propsmash=classic`, `PROPSMASH=classic` headless. Otherwise only an overtake onto the kerb.
 */
export const PROPSMASH_MODE = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('propsmash')
  : globalThis.process?.env?.PROPSMASH) === 'classic' ? 'classic' : 'overtake';

/** `?freeprops=classic`: a free-driven taxi drives through the props, as it did. See `freeBump`. */
const FREE_PROPS = (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('freeprops')
  : globalThis.process?.env?.FREEPROPS) !== 'classic';
// Below this, u/s, a free taxi nosing up to a prop leaves it standing (and passes through it): a
// post box knocked flat by a car at walking pace reads as the box falling over on its own.
const FREE_SMASH_V = 1;

const COUNTS = { mailbox: 2, cart: 1 };
// Drawn a quarter bigger than modelled. At 1 the cart's umbrella was a dozen pixels on a phone at
// play zoom and read as a smudge against the façade behind it.
const PROP_SCALE = 1.25;
// The bench is the parks' own, at the parks' size.
const scaleOf = (kind) => (kind === 'bench' ? 1 : PROP_SCALE);
const SWIPE_S = 4.2;          // along the lane, from its start
const PAVE_IN = 0.5;          // the prop's centre, in from the kerb line onto the pavement
const MIN_LANE = 11.5;        // the lane beside an arterial (10.67) is too short to come back off
const MIN_SEP = 30;           // between any two props, so they spread over the map
// The swipe, in units of lane measured from the prop: in from SWIPE_IN before it to full depth at
// SWIPE_PEAK before it — so the flank is already at the kerb when the nose arrives, rather than
// still swinging in — held to SWIPE_HOLD past it, then back out over SWIPE_OUT. SWIPE_S +
// SWIPE_HOLD + SWIPE_OUT = 7.9 against a hold line at 12 − 3.4 = 8.6 on the shortest lane allowed,
// so the car is back on its lane centre before the turn takes it over.
const SWIPE_IN = 4.4;
const SWIPE_PEAK = 1.2;
const SWIPE_HOLD = 0.3;
const SWIPE_OUT = 3.4;
const ARM_BEFORE = 2.6;       // arm only with at least this much of the run-in still ahead
// How far toward the kerb at the peak. The prop's centre is LANE_TO_KERB + PAVE_IN = 2.75 off
// the lane centre and the drawn taxi is 1.0 across from its own, so 1.75 puts the flank on the
// prop's centre line — a hit you can see, not a near miss with an explosion.
const SWIPE_DEPTH = 1.75;
// The drawn taxi's nose (2.0 ahead of its centre) reaching the prop's near side. The first cut hit
// at 2.0 on a ramp that peaked level with the prop, and the probe measured the car's centre 2.0
// across from the prop's at the moment it went: half a car's width of air between them.
const HIT_ALONG = 2.0;
// The overtake hit. The drawn taxi's half-length and half-width (TAXI_SCALE on CAR_LEN, and the
// 1.0 the swipe is measured against) plus the prop's own half-footprint is touching. PAVE_PASS is
// how far kerbward the pass has to have carried the taxi before a touch counts: the flank is at the
// kerb at 1.25, so 0.5 is any kerbward pass at all — the oncoming-lane pass is positive.
const TAXI_HALF_LEN = 2.0;
const TAXI_HALF_W = 1.0;
const PAVE_PASS = 0.5;

const FALL = BIG_HITS ? 0.95 : 0.55;   // seconds the prop spends going over
const LIE = 7;                // seconds it lies there before it goes
const SINK = 0.8;
const RESPAWN = 35;           // seconds after the hit before a new one may come up
const RESPAWN_CLEAR = 28;     // ...and only with the taxi at least this far off
const RISE = 0.6;
const BURY = 1.6;

// The spray. Letters flutter — paper has a terminal velocity — and hot dogs drop and bounce.
const SPRAY_CLASSIC = {
  mailbox: { count: 22, gravity: 11, terminal: 2.6, up: [4.5, 8], out: 3.2, carry: 0.35, spin: 9, bounce: 0 },
  cart: { count: 16, gravity: 26, terminal: 99, up: [5, 9], out: 2.6, carry: 0.4, spin: 14, bounce: 0.35 },
  cafe: { count: 3, gravity: 26, terminal: 99, up: [4, 7], out: 3, carry: 0.45, spin: 9, bounce: 0.35, scale: PROP_SCALE },
  bench: { count: 7, gravity: 26, terminal: 99, up: [4, 8], out: 3.4, carry: 0.45, spin: 12, bounce: 0.35 },
  newsbox: { count: 14, gravity: 11, terminal: 2.6, up: [4, 7], out: 3, carry: 0.35, spin: 8, bounce: 0 },
};
// The big hits (game/bighits.js). `count` goes at the hit and `trail` more pour out of the box while it is
// in the air; both, and `up`, are at the gas top and scale with `hitForce`. 13 u/s against paper's gravity
// of 11 is 7.7 units: over the rooftops of the low shops, and a good two seconds coming back down.
const SPRAY = !BIG_HITS ? SPRAY_CLASSIC : {
  mailbox: { count: 64, trail: 26, gravity: 11, terminal: 2.4, up: [5, 13.5], out: 7, carry: 0.45, spin: 9, bounce: 0, scale: 1.7 },
  cart: { count: 30, trail: 10, gravity: 24, terminal: 99, up: [7, 15], out: 5, carry: 0.4, spin: 14, bounce: 0.45, scale: 1.2 },
  cafe: { count: 3, trail: 0, gravity: 24, terminal: 99, up: [8, 12], out: 5, carry: 0.45, spin: 11, bounce: 0.4, scale: PROP_SCALE },
  bench: { count: 9, trail: 0, gravity: 24, terminal: 99, up: [6, 13], out: 5, carry: 0.45, spin: 14, bounce: 0.4 },
  newsbox: { count: 40, trail: 16, gravity: 11, terminal: 2.4, up: [5, 12.5], out: 6.5, carry: 0.45, spin: 8, bounce: 0, scale: 1.35 },
};
// How the prop itself goes: up over the roof, end over end, and on up the street, coming down for the second
// time at the end of `FALL`. `HOP` is the peak at the gas top, by weight; `THROW` how far it goes for each
// u/s, slower than the car, so the car runs on under it. `HOP_AT` is where in the fall it first lands.
const HOP = { mailbox: 3, cart: 1.7, cafe: 2, sandwich: 3.4, newsbox: 2.8, bench: 1.9 };
const THROW = 0.3;
const HOP_AT = 0.74;
const HOP_BOUNCE = 0.2;
// Off a shopfront 0.35 behind it, a prop driven into from the road goes along the wall and not through it.
const OFF_WALL = 0.3;
/** The square's own props, which land one combo between them (main.js) and tip the way they are pushed. */
export const SQUARE_KINDS = ['cafe', 'sandwich', 'newsbox'];
const PIECE_LIE = 4;          // seconds a piece lies on the ground
const PIECE_FADE = 0.5;
const POOL_PROPS = 12;        // of one kind with their spray out at once; past it the oldest pieces go

/**
 * Pick the props' spots. Returns `[{ kind, x, z, lane, s, block }]`, or [] under `?streetprops=classic`.
 * Needs the sightline field (`setCityOccluders`) and the city network to be the one in play.
 * `keepOut` is points nothing may stand within `KEEP_R` of — the street lamps.
 */
export function planStreetProps(rng, blocks, keepOut = []) {
  if (STREETPROPS_MODE === 'classic') return [];
  const KEEP_R = 1.6;
  const net = cityNetwork();
  const candidates = [];
  for (const lane of net.lanes) {
    if (!lane.path || lane.path.kind !== 'line' || lane.edge.oneway || lane.edge.bare) continue;
    if (lane.length < MIN_LANE || isRigLane(lane.id)) continue;
    const t = lane.path.tangentAt(0);
    // Running +Z, so its kerb — on its right — is the +X face of the block to its west.
    if (t.z < 0.999) continue;
    const kerb = lane.edge.halfWidth - lane.edge.laneOffset;
    const p = lane.path.at(SWIPE_S);
    const x = p.x - (kerb + PAVE_IN);   // right of +Z is −X
    const z = p.z;
    const block = [...blocks].find((b) => b.bounds
      && x > b.bounds.x0 && x < b.bounds.x1 && z > b.bounds.z0 && z < b.bounds.z1);
    if (!block || (block.type !== 'built' && block.type !== 'park')) continue;
    // The kerb line is the block's edge; anything else means this lane is not the one beside it.
    if (Math.abs(block.bounds.x1 - (x + PAVE_IN)) > 0.05) continue;
    if (!sightlineClear(x, 0.8, z)) continue;
    if (keepOut.some((k) => Math.hypot(k.x - x, k.z - z) < KEEP_R)) continue;
    candidates.push({ x, z, lane, s: SWIPE_S, block, kerb });
  }
  for (let n = candidates.length - 1; n > 0; n--) {
    const k = rng.int(0, n);
    [candidates[n], candidates[k]] = [candidates[k], candidates[n]];
  }
  // The cart works a park's walk (Tyler, 2026-10-23: "place the hot dog cart around a park, and
  // then the mailbox can be near anywhere") and goes first, since parks are few; the post boxes
  // take built blocks. A city with no park spot that qualifies puts its cart on a built block
  // rather than going without.
  const out = [];
  const take = (kind, pool) => {
    const c = pool.find((p) => !out.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < MIN_SEP));
    if (c) out.push({ ...c, kind });
    return !!c;
  };
  const park = candidates.filter((c) => c.block.type === 'park');
  const built = candidates.filter((c) => c.block.type === 'built');
  for (let n = 0; n < COUNTS.cart; n++) if (!take('cart', park)) take('cart', built);
  for (let n = 0; n < COUNTS.mailbox; n++) take('mailbox', built);
  return out;
}

const smoothstep = (t) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * How far toward the kerb the swiping taxi is at `d` units past the prop (negative before it), as a
 * fraction of SWIPE_DEPTH, and its slope per unit of road.
 */
export function swipeShape(d) {
  const eps = 0.01;
  const f = (u) => (u < -SWIPE_PEAK ? smoothstep((u + SWIPE_IN) / (SWIPE_IN - SWIPE_PEAK))
    : u < SWIPE_HOLD ? 1 : 1 - smoothstep((u - SWIPE_HOLD) / SWIPE_OUT));
  return { k: f(d), slope: (f(d + eps) - f(d - eps)) / (2 * eps) };
}

/**
 * Build the props and their spray. `update(dt, taxi)` must run **before** `traffic.update`, which is
 * what draws the taxi at the offset this sets. `live` builds every kind and room for more of them than the
 * plan has: Edit mode may put them down (game/propplace.js).
 */
export function createStreetProps(scene, plan, { dust = null, rng, mode = PROPSMASH_MODE, solidAt = null, live = false } = {}) {
  const group = new THREE.Group();
  group.name = 'streetProps';
  const none = { props: [], entryObjects: [], benchUp: () => true, update: () => {}, onSmash: () => {}, onLand: () => {}, smash: () => {}, settle: () => {} };
  if (!plan.length && !live) return none;
  scene.add(group);

  const material = propMaterial();
  // Built only for the kinds this city has: most of these stand on one square.
  const has = (kind) => live || plan.some((p) => p.kind === kind);
  // The riverwalk's umbrellas are not the square's green (city/riverwalk.js): a spot that says so gets a
  // geometry of its own, shared by those like it.
  const own = new Map();
  const dressed = (p, whole, make) => {
    if (!p.canopy) return whole;
    const key = `${p.kind}|${p.canopy}|${whole.uuid}`;
    if (!own.has(key)) own.set(key, make(p.canopy));
    return own.get(key);
  };
  const geos = { mailbox: [mailboxGeometry()], cart: [hotDogCartGeometry()] };
  if (has('cafe')) geos.cafe = [cafeTableGeometry()];
  if (has('sandwich')) geos.sandwich = [sandwichBoardGeometry()];
  if (has('newsbox')) geos.newsbox = [newsboxGeometry('newsRed'), newsboxGeometry('newsBlue')];
  if (has('bench')) geos.bench = [benchGeometry()];
  // What a prop is once its spray has left it, where that shows: a table without its stools, a bench without its slats.
  const spent = has('cafe') ? { cafe: cafeTableGeometry({ stools: false }) } : {};
  if (has('bench')) spent.bench = benchGeometry({ slats: false });
  const halves = {
    bench: BENCH_HALF,
    mailbox: MAILBOX_HALF, cart: CART_HALF, cafe: CAFE_HALF, sandwich: SANDWICH_HALF, newsbox: NEWSBOX_HALF,
  };
  const dealt = {};
  const make = (p) => {
    // `holder` is where it stands and is what the city's entrance wave scales; `body` is what
    // falls over inside it.
    const holder = new THREE.Group();
    holder.name = `streetprop-${p.kind}`;   // the native kit poses these by name (docs/native.md)
    holder.position.set(p.x, KERB_H + 0.01, p.z);
    // Red and blue newspaper boxes turn about, unless the plan says which (`coat`).
    if (p.coat === undefined) dealt[p.kind] = (dealt[p.kind] ?? -1) + 1;
    const plain = geos[p.kind][(p.coat ?? dealt[p.kind]) % geos[p.kind].length];
    const whole = dressed(p, plain, (canopy) => cafeTableGeometry({ canopy }));
    const after = spent[p.kind] && dressed(p, spent[p.kind], (canopy) => cafeTableGeometry({ canopy, stools: false }));
    const body = new THREE.Mesh(whole, material);
    body.scale.setScalar(scaleOf(p.kind));
    body.castShadow = true;
    body.receiveShadow = true;
    body.name = 'streetprop-body';
    const base = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.turn ?? 0);
    body.quaternion.copy(base);
    body.visible = !p.standIn;
    holder.add(body);
    group.add(holder);
    return {
      ...p, holder, body, base, whole, after, half: halves[p.kind],
      state: 'standing', t: 0, hit: null,
      entry: { object: holder, x: p.x, z: p.z, rand: hash01(p.x, p.z) },
    };
  };
  const props = plan.map(make);

  // --- The spray: one instanced pool per kind ------------------------------
  const pools = {};
  const sprays = [['mailbox', letterGeometry(), 'letters'], ['cart', hotDogGeometry(), 'hotdogs']];
  if (has('cafe')) sprays.push(['cafe', stoolGeometry(), 'stools']);
  if (has('bench')) sprays.push(['bench', plankGeometry(), 'planks']);
  if (has('newsbox')) sprays.push(['newsbox', newspaperGeometry(), 'papers']);
  for (const [kind, geo, name] of sprays) {
    const max = Math.ceil((SPRAY[kind].count + (SPRAY[kind].trail ?? 0)) * (BIG_HITS ? 1.25 : 1)) * (live ? POOL_PROPS : Math.min(POOL_PROPS, Math.max(COUNTS[kind] ?? 0, plan.filter((p) => p.kind === kind).length)));
    const mesh = new THREE.InstancedMesh(geo, material, max);
    mesh.name = `streetprop-${name}`;
    // Moving instances: the bounding sphere three latches on the first cull would be wrong by the
    // next frame (CLAUDE.md, the box trucks).
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.count = 0;
    group.add(mesh);
    pools[kind] = { mesh, pieces: [], max };
  }
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const one = new THREE.Vector3();

  // `count` pieces out of the prop, from `at` over its foot (its own place in the air, for the trail).
  function spray(prop, taxi, { count = SPRAY[prop.kind]?.count, lift = 1, at = null } = {}) {
    const cfg = SPRAY[prop.kind];
    const pool = pools[prop.kind];
    if (!pool) return;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    const speed = Math.min(taxi.v ?? 0, 20);
    for (let n = 0; n < count; n++) {
      const a = rng.range(-Math.PI, Math.PI);
      const out = cfg.out * rng.range(0.4, 1);
      const piece = {
        x: prop.x + (at?.x ?? 0) + rng.range(-0.2, 0.2), y: KERB_H + 0.6 + (at?.y ?? 0) + rng.range(0, 0.4), z: prop.z + (at?.z ?? 0) + rng.range(-0.3, 0.3),
        // The car's momentum, a burst in every direction, and a push out over the road (+X): the
        // first cut pushed it onto the pavement and half of it flew into the façade behind.
        vx: fx * speed * cfg.carry + Math.cos(a) * out + (prop.paved ? 0 : 1.4),
        vz: fz * speed * cfg.carry + Math.sin(a) * out,
        vy: rng.range(cfg.up[0], cfg.up[1]) * lift,
        rx: rng.range(0, 6), ry: rng.range(0, 6), rz: rng.range(0, 6),
        wx: rng.range(-cfg.spin, cfg.spin), wy: rng.range(-cfg.spin, cfg.spin), wz: rng.range(-cfg.spin, cfg.spin),
        prop, age: 0, rest: null, bounced: false, phase: rng.range(0, 6),
      };
      if (pool.pieces.length >= pool.max) pool.pieces.shift();
      pool.pieces.push(piece);
    }
  }

  // The ground under a piece: the pavement over the prop's block, the road everywhere else.
  const groundAt = (prop, x, z) => {
    if (prop.floor) return prop.floor(x, z) + 0.02;
    if (prop.paved) return (prop.paved(x, z) ? KERB_H + 0.01 : 0) + 0.02;
    const b = prop.block.bounds;
    return (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 ? KERB_H + 0.01 : 0) + 0.02;
  };

  function stepPieces(dt) {
    for (const kind of Object.keys(pools)) {
      const pool = pools[kind];
      const cfg = SPRAY[kind];
      pool.pieces = pool.pieces.filter((p) => p.age < PIECE_LIE + PIECE_FADE + (BIG_HITS ? 5 : 3));
      pool.pieces.forEach((p, i) => {
        p.age += dt;
        if (!p.rest) {
          p.vy = Math.max(p.vy - cfg.gravity * dt, -cfg.terminal);
          // Paper drifts side to side on the way down once it has stopped climbing.
          const flutter = cfg.terminal < 10 && p.vy < 0 ? Math.sin(p.age * 7 + p.phase) * 1.6 : 0;
          const drag = cfg.terminal < 10 ? Math.exp(-1.8 * dt) : 1;
          p.vx *= drag;
          p.vz *= drag;
          p.x += (p.vx + flutter) * dt;
          p.z += p.vz * dt;
          p.y += p.vy * dt;
          p.rx += p.wx * dt;
          p.ry += p.wy * dt;
          p.rz += p.wz * dt;
          const g = groundAt(p.prop, p.x, p.z);
          if (p.y <= g) {
            p.y = g;
            if (!p.bounced && cfg.bounce > 0 && p.vy < -3) {
              p.bounced = true;
              p.vy = -p.vy * cfg.bounce;
              p.vx *= 0.5;
              p.vz *= 0.5;
              p.wx *= 0.5;
              p.wz *= 0.5;
            } else {
              // Down flat, keeping only its heading.
              p.rest = p.age;
              p.rx = 0;
              p.rz = 0;
            }
          }
        }
        const left = p.rest == null ? 1 : 1 - Math.max(0, (p.age - p.rest - PIECE_LIE) / PIECE_FADE);
        if (left <= 0) {
          pool.mesh.setMatrixAt(i, zero);
          return;
        }
        q.setFromEuler(e.set(p.rx, p.ry, p.rz));
        m.compose(v.set(p.x, p.y, p.z), q, one.setScalar(left * (cfg.scale ?? 1)));
        pool.mesh.setMatrixAt(i, m);
      });
      pool.mesh.count = pool.pieces.length;
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // Taken away by Edit mode, for `benchUp`.
  const away = new Set();
  const listeners = [];
  const landers = [];
  function smash(prop, taxi) {
    prop.state = 'falling';
    prop.t = 0;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    // Over into the road behind the car, on its side and a little the way the car was going. Away
    // from the road would be the physical answer and was the first cut, but the façade is only
    // 0.35 behind a prop, so a box tipped that way lay half inside the building; and end over end
    // along the kerb stands a cart, twice as long as it is deep, on its end.
    // Out on the square there is no façade behind it, so a prop there does go the physical way.
    // A bench only ever goes over its back or its front: end over end it would stand on its arm.
    const [bx, bz] = [Math.sin(prop.turn ?? 0), Math.cos(prop.turn ?? 0)];
    const way = fx * bx + fz * bz < 0 ? -1 : 1;
    const tx = prop.kind === 'bench' ? bx * way : prop.paved ? fx : 1 + 0.6 * fx;
    const tz = prop.kind === 'bench' ? bz * way : prop.paved ? fz : 0.6 * fz;
    const tl = Math.hypot(tx, tz);
    prop.hit = { fx, fz, tx: tx / tl, tz: tz / tl, slide: Math.min(taxi.v ?? 0, 20) * 0.12 };
    if (BIG_HITS) launch(prop, taxi);
    // Beside the river it stops at the railing rather than coming to rest on the air past it.
    if (prop.floor) {
      const lands = (s) => prop.floor(prop.x + fx * s + prop.hit.tx, prop.z + fz * s + prop.hit.tz) > 0;
      while (prop.hit.slide > 0 && !lands(prop.hit.slide)) prop.hit.slide = Math.max(0, prop.hit.slide - 0.2);
      if (!lands(prop.hit.slide)) { prop.hit.tx *= -1; prop.hit.tz *= -1; }
    }
    if (prop.after) prop.body.geometry = prop.after;
    prop.standIn?.(false);
    prop.body.visible = true;
    if (BIG_HITS) {
      const k = prop.hit.k;
      spray(prop, taxi, { count: Math.round((SPRAY[prop.kind]?.count ?? 0) * (0.4 + 0.6 * k)), lift: 0.45 + 0.55 * k });
      // A wall of it along the ground and a slower cloud that hangs where the thing stood. What was hit is
      // over the top of both, which is why this can be the barricade's size and the old burst could not.
      dust?.burst(prop.x, prop.z, taxi.yaw, Math.round(20 * k), 0.45 + 0.3 * k);
      dust?.burst(prop.x, prop.z, taxi.yaw, 7, 0.45, { linger: 1.7, startSize: 1 });
    } else {
      spray(prop, taxi);
      // Smaller than the barricade's 26: at that size the cloud covered the whole thing going over.
      dust?.burst(prop.x, prop.z, taxi.yaw, 10, 0.55);
    }
    for (const fn of listeners) fn({ kind: prop.kind, x: prop.x, z: prop.z });
  }

  /** The big hit's flight: which way, how far, how high and how many times over. */
  function launch(prop, taxi) {
    const { hit } = prop;
    const v = Math.min(Math.abs(taxi.v ?? 0), 22);
    hit.k = hitForce(v);
    if (!prop.paved) {
      hit.fx = Math.max(hit.fx, 0) + OFF_WALL;
      const l = Math.hypot(hit.fx, hit.fz);
      hit.fx /= l;
      hit.fz /= l;
    }
    hit.slide = v * THROW;
    // Back until where it comes down is open ground.
    if (solidAt) while (hit.slide > 0 && solidAt(prop.x + hit.fx * hit.slide, prop.z + hit.fz * hit.slide)) hit.slide = Math.max(0, hit.slide - 0.4);
    hit.hop = HOP[prop.kind] * hit.k;
    hit.turns = v > 7 ? 1 : 0;
    hit.owed = 0;
    hit.poured = 0;
    hit.landed = 0;
    hit.taxi = { yaw: taxi.yaw, v: v * 0.6 };
  }

  /** `stepProp`'s pose for a prop that was launched, `k` of the way through its fall. */
  function fly(prop, k, dt) {
    const { body, hit } = prop;
    const air = Math.min(1, k / HOP_AT);
    const after = Math.max(0, (k - HOP_AT) / (1 - HOP_AT));
    const along = 0.85 * air + 0.15 * (1 - (1 - after) ** 2);
    // It comes down flat on the first landing and only skids and hops after it.
    q.setFromAxisAngle(v.set(hit.tz, 0, -hit.tx).normalize(), air * (Math.PI / 2 + hit.turns * Math.PI * 2));
    body.quaternion.copy(q).multiply(prop.base);
    const x = hit.fx * hit.slide * along + hit.tx * 0.25 * along;
    const z = hit.fz * hit.slide * along + hit.tz * 0.25 * along;
    const rest = (prop.kind === 'bench' ? prop.half.z : prop.half.x) * scaleOf(prop.kind);
    const ground = groundAt(prop, prop.x + x, prop.z + z);
    const floor = ground - KERB_H - 0.03;
    const up = 4 * hit.hop * air * (1 - air) + 4 * hit.hop * HOP_BOUNCE * after * (1 - after);
    body.position.set(x, up + rest * air + floor * air, z);
    if (prop.state !== 'falling') return;
    // What is left inside it, pouring out while it is in the air.
    const trail = SPRAY[prop.kind]?.trail ?? 0;
    if (trail && air < 1 && dt > 0) {
      hit.owed += (trail * hit.k * dt) / (FALL * HOP_AT);
      const n = Math.floor(hit.owed);
      hit.owed -= n;
      if (n) spray(prop, hit.taxi, { count: n, lift: 0.35, at: body.position });
    }
    const down = k >= 1 ? 2 : air >= 1 ? 1 : 0;
    if (down > hit.landed) {
      hit.landed = down;
      dust?.burst(prop.x + x, prop.z + z, 0, down === 1 ? 8 : 4, (down === 1 ? 0.5 : 0.3) * hit.k);
      const at = { kind: prop.kind, x: prop.x + x, y: ground, z: prop.z + z, yaw: Math.atan2(-hit.fz, hit.fx), k: hit.k, first: down === 1 };
      for (const fn of landers) fn(at);
    }
  }

  function stepProp(prop, dt, taxi) {
    prop.t += dt;
    const { holder, body } = prop;
    if (prop.state === 'falling' || prop.state === 'lying' || prop.state === 'sinking') {
      const k = Math.min(1, prop.t / FALL);
      if (BIG_HITS) {
        fly(prop, prop.state === 'falling' ? k : 1, dt);
      } else {
        const { fx, fz, tx, tz, slide } = prop.hit;
        // Tip about the horizontal axis square to the push (up × t), so the top goes over toward t.
        const ease = 1 - (1 - k) * (1 - k);
        q.setFromAxisAngle(v.set(tz, 0, -tx).normalize(), ease * Math.PI / 2);
        body.quaternion.copy(q).multiply(prop.base);
        // Lifted by half its thickness as it goes over, since it pivots on the middle of its base.
        body.position.set(fx * slide * ease + tx * 0.25 * ease,
          Math.sin(k * Math.PI) * 0.35 + (prop.kind === 'bench' ? prop.half.z : prop.half.x) * scaleOf(prop.kind) * ease, fz * slide * ease);
      }
      if (prop.state === 'falling' && k >= 1) { prop.state = 'lying'; prop.t = 0; }
      if (prop.state === 'lying' && prop.t > LIE) { prop.state = 'sinking'; prop.t = 0; }
      if (prop.state === 'sinking') {
        holder.position.y = KERB_H + 0.01 - BURY * Math.min(1, prop.t / SINK);
        if (prop.t >= SINK) { prop.state = 'gone'; prop.t = 0; body.visible = false; }
      }
    } else if (prop.state === 'gone') {
      const far = !taxi || Math.hypot(taxi.x - prop.x, taxi.z - prop.z) > RESPAWN_CLEAR;
      if (prop.t > RESPAWN && far) {
        prop.state = 'rising';
        prop.t = 0;
        body.quaternion.copy(prop.base);
        body.position.set(0, 0, 0);
        body.geometry = prop.whole;
        body.visible = true;
      }
    } else if (prop.state === 'rising') {
      const k = Math.min(1, prop.t / RISE);
      holder.position.y = KERB_H + 0.01 - BURY * (1 - smoothstep(k));
      if (k >= 1) {
        prop.state = 'standing';
        prop.t = 0;
        prop.standIn?.(true);
        body.visible = !prop.standIn;
      }
    }
  }

  /** Back on its feet at once, whatever had become of it. */
  function stand(prop) {
    prop.state = 'standing';
    prop.t = 0;
    prop.holder.position.y = KERB_H + 0.01;
    prop.body.quaternion.copy(prop.base);
    prop.body.position.set(0, 0, 0);
    prop.body.geometry = prop.whole;
    prop.standIn?.(true);
    prop.body.visible = !prop.standIn;
  }

  /** How far a prop reaches from its middle along the unit direction (ux, uz), however it is turned. */
  const reachAlong = (p, ux, uz) => {
    const c = Math.cos(p.turn ?? 0);
    const s = Math.sin(p.turn ?? 0);
    return scaleOf(p.kind) * (p.half.x * Math.abs(ux * c - uz * s) + p.half.z * Math.abs(ux * s + uz * c));
  };

  // --- The overtake hit -----------------------------------------------------
  // Read off last frame's drawn position (`traffic.update` applies the offsets to `x`/`z`), which
  // is a frame late and a fifth of a unit at the Loco top: well inside the prop's own width.
  function bump(taxi) {
    if (!taxi || taxi.crashed || taxi.staged) return;
    if (!((taxi.passOffset ?? 0) < -PAVE_PASS)) return;
    for (const p of props) {
      if (p.state !== 'standing') continue;
      // A kerb prop's lane runs +Z, so across the kerb is x and along it is z; the riverwalk's roads run x.
      const alongX = Math.abs(Math.cos(taxi.yaw)) > 0.7;
      if (Math.abs(taxi.x - p.x) < (alongX ? TAXI_HALF_LEN : TAXI_HALF_W) + reachAlong(p, 1, 0)
        && Math.abs(taxi.z - p.z) < (alongX ? TAXI_HALF_W : TAXI_HALF_LEN) + reachAlong(p, 0, 1)) smash(p, taxi);
    }
  }

  // --- The free-driven hit ----------------------------------------------------
  // A free-driven taxi (game/freedrive.js) goes up on the pavement whenever the player steers it
  // there, and used to drive straight through both props (Tyler, 2026-12-02: "need to make the
  // mailbox and hot dog cart collidable"). Here the special-occurrence rule above has already been
  // kept by the player: nothing in Joystick mode puts the car on a kerb but the stick. So any overlap
  // of the drawn taxi with a standing prop knocks it over, at any heading — the taxi's box against
  // the prop's, in the taxi's own frame, with the prop's longer half as its reach either way
  // (a prop is at most 1.3 across, so the slack is a few tenths; a bench is three times as long as it is deep,
  // so it is measured the way it is turned). It does not stop the car: a post
  // box is not a wall, and the haptic and the combo say it was hit. `?freeprops=classic` drives
  // through them.
  function freeBump(taxi) {
    if (!FREE_PROPS || Math.abs(taxi.v ?? 0) < FREE_SMASH_V) return;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    for (const p of props) {
      if (p.state !== 'standing') continue;
      const dx = p.x - taxi.x;
      const dz = p.z - taxi.z;
      const far = Math.max(p.half.x, p.half.z) * PROP_SCALE;
      const bench = p.kind === 'bench';
      if (Math.abs(dx * fx + dz * fz) < TAXI_HALF_LEN + (bench ? reachAlong(p, fx, fz) : far)
        && Math.abs(dx * fz - dz * fx) < TAXI_HALF_W + (bench ? reachAlong(p, fz, -fx) : far)) smash(p, taxi);
    }
  }

  // --- The swipe (classic) ---------------------------------------------------
  let target = null;

  function steer(taxi) {
    if (!taxi) return;
    if (taxi.free) {
      taxi.swipeOffset = 0;
      taxi.swipeSlope = 0;
      target = null;
      if (!taxi.crashed && !taxi.staged) freeBump(taxi);
      return;
    }
    if (mode !== 'classic') {
      taxi.swipeOffset = 0;
      taxi.swipeSlope = 0;
      bump(taxi);
      return;
    }
    const active = !taxi.crashed && !taxi.staged && taxi.state === 'drive';
    if (target && (!active || taxi.lane !== target.lane)) target = null;
    if (!target && active && taxi.boost && !taxi.passing && taxi.dodgeLateral == null
      && taxi.hopFrom == null) {
      target = props.find((p) => p.state === 'standing' && p.lane === taxi.lane
        && taxi.s <= p.s - ARM_BEFORE) ?? null;
    }
    if (!target) {
      taxi.swipeOffset = 0;
      taxi.swipeSlope = 0;
      return;
    }
    const d = taxi.s - target.s;
    const { k, slope } = swipeShape(d);
    // Negative is toward the kerb: `lateral` is + toward the road centreline.
    taxi.swipeOffset = -SWIPE_DEPTH * k;
    taxi.swipeSlope = -SWIPE_DEPTH * slope;
    if (target.state === 'standing' && d >= -HIT_ALONG) smash(target, taxi);
    if (d >= SWIPE_HOLD + SWIPE_OUT) target = null;
  }

  return {
    group,
    props,
    entryObjects: props.filter((p) => !p.standIn).map((p) => p.entry),
    /** Whether the bench at (x, z) is there to sit on. */
    benchUp: (x, z) => ![...away].some((p) => p.x === x && p.z === z) && (props.find((p) => p.kind === 'bench' && p.x === x && p.z === z)?.state ?? 'standing') === 'standing',
    /** Before `traffic.update`. */
    update(dt, taxi) {
      steer(taxi);
      for (const p of props) stepProp(p, dt, taxi);
      stepPieces(dt);
    },
    onSmash(fn) { listeners.push(fn); },
    /** Told `{ kind, x, y, z, yaw, k, first }` each time a launched prop comes down (big hits only). */
    onLand(fn) { landers.push(fn); },
    /**
     * Edit mode's (game/propplace.js): a new one from a plan's entry, one taken away or put back, all of them
     * stood up again, and a bench of the parks' own mesh lifted out of it to be moved.
     */
    add(p) { const prop = make(p); props.push(prop); return prop; },
    take(prop) { props.splice(props.indexOf(prop), 1); away.add(prop); prop.standIn?.(false); prop.holder.removeFromParent(); },
    put(prop) { props.push(prop); away.delete(prop); group.add(prop.holder); stand(prop); },
    restore() { for (const p of props) stand(p); },
    lift(prop) { prop.standIn?.(false); prop.body.visible = true; },
    /** Knock one over by hand, for shot mode and the probe: as if `taxi` had just swiped it. */
    smash: (prop, taxi) => smash(prop, taxi),
    /** Advance just the spray and the fall, `seconds` of it, for a still. */
    settle(seconds) {
      for (let t = 0; t < seconds; t += 1 / 60) {
        for (const p of props) stepProp(p, 1 / 60, null);
        stepPieces(1 / 60);
      }
    },
  };
}
