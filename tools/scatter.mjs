/**
 * The park's people get out of the taxi's way (game/scatter.js), asked directly.
 *
 * A taxi is driven through the hoopers on the court and across the skatepark's flat at every speed
 * the game has — a crawl, cruise, the Loco top, a drift kick — from eight headings, dead on and
 * offset, sliding sideways in a drift, and coming down out of a Big Air. What has to hold:
 *
 *   - no figure is ever drawn with its feet inside the drawn taxi (the guarantee);
 *   - the guarantee is almost never what saved them — the run or the dive did (the reaction);
 *   - everyone is back playing once the taxi has gone.
 *
 * And with `scatter=classic` nobody moves, which is the control: the taxi really did go through
 * them.
 *
 *   node tools/scatter.mjs [seed]
 */
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { NATIVE_CITY } from './nativecity.mjs';
import { nativeLayout } from './nativelayout.mjs';
import { createGround } from '../src/city/ground.js';
import { createBuildings } from '../src/city/buildings.js';
import { createProps } from '../src/city/props.js';
import { createHoopers } from '../src/game/hoopers.js';
import { createSkaters } from '../src/game/skaters.js';
import { createRink } from '../src/game/rink.js';
import { createTaxiWatch, TAXI_HALF_L, TAXI_HALF_W } from '../src/game/scatter.js';
import { skateSolids } from '../src/city/skatepark.js';

const seed = Number(process.argv[2] ?? NATIVE_CITY);
const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const layout = nativeLayout(seed);
createGround(makeRng(seed + 11), layout);
createBuildings(makeRng(seed + 22), layout);
const props = createProps(makeRng(seed + 33), layout);
const DT = 1 / 60;
const V = new THREE.Vector3();

/** Feet strictly inside the drawn taxi's footprint (no slack at all). */
function inside(p, w) {
  const rx = p.x - w.x;
  const rz = p.z - w.z;
  const a = rx * w.fx + rz * w.fz;
  const l = -rx * w.fz + rz * w.fx;
  return Math.abs(a) < TAXI_HALF_L && Math.abs(l) < TAXI_HALF_W;
}

/**
 * Drive passes through a crew. `crew()` builds a fresh one with the watch; `figures(c)` lists
 * `{ at(): {x,z}, busy(): bool }`; `aim(c, f)` the point a pass is aimed through.
 */
function drive(label, build, figures, { speeds, offsets = [0, 0.9], headings = 8, kinds = ['plain', 'drift', 'air'],
  targets = null, blocked = null } = {}) {
  let passes = 0;
  let hits = 0;
  let worstFrames = 0;
  let stuck = 0;
  let reacted = 0;
  const watch = createTaxiWatch();
  for (const kind of kinds) {
    for (const speed of speeds) {
      for (let hi = 0; hi < headings; hi++) {
        for (const off of offsets) {
          passes += 1;
          const crew = build(watch, passes);
          watch.live = false;
          for (let n = 0; n < 90; n++) crew.update(DT);
          const figs = figures(crew);
          const aims = targets ? targets(crew) : figs;
          // Copied: `at()` may hand back a live position, and a pass aimed at that is a homing missile.
          const { x: ax0, z: az0 } = aims[passes % aims.length].at();
          const target = { x: ax0, z: az0 };
          const g0 = watch.guarded;
          // Travel heading, and the nose: 40° off it in a drift.
          const head = (hi / headings) * Math.PI * 2 + 0.13;
          const tx = Math.cos(head);
          const tz = -Math.sin(head);
          const yaw = head + (kind === 'drift' ? 0.7 : 0);
          const nx = -tz;
          const nz = tx;
          const back = Math.max(20, speed * 1.8);
          const ahead = 14;
          let s = -back;
          let wasHit = false;
          const reacts = watch.runs + watch.dives;
          while (s < ahead) {
            const x = target.x + tx * s + nx * off;
            const z = target.z + tz * s + nz * off;
            // Big Air: up out of a ramp 12 units back, down on top of them.
            const k = kind === 'air' ? (s + 12) / 12 : -1;
            const y = k > 0 && k < 1 ? 5 * Math.sin(Math.PI * k) : 0;
            // A wall stops the taxi (free driving meets the skatepark's ramps as walls): the pass
            // ends there rather than driving it through a quarter pipe.
            if (blocked && y < 1 && blocked(x, z, yaw)) break;
            watch.set({ x, z, yaw, vx: tx * speed, vz: tz * speed, y, dt: DT });
            crew.update(DT);
            for (const f of figs) {
              if (y < 3 && inside(f.at(), watch)) { worstFrames += 1; wasHit = true; }
            }
            s += speed * DT;
          }
          if (wasHit) hits += 1;
          if (process.env.SCATTER_DEBUG && watch.guarded > g0) console.log('  guard', label, kind, speed, hi, off, watch.guarded - g0, watch.lastGuard, figs.map((f) => f.rider ? `${f.rider.mode}:${f.rider.u.toFixed(1)}:${f.rider.foot?.phase ?? ''}` : '').join(' '));
          if (watch.runs + watch.dives > reacts) reacted += 1;
          // Gone: everyone back at play within 15 seconds.
          watch.live = false;
          let back2 = false;
          for (let n = 0; n < 15 * 60 && !back2; n++) {
            crew.update(DT);
            back2 = figs.every((f) => !f.busy());
          }
          if (!back2) {
            stuck += 1;
            if (process.env.SCATTER_DEBUG) console.log('  stuck', label, kind, speed, hi, off, figs.map((f) => f.phase?.() ?? f.busy()).join(','));
          }
        }
      }
    }
  }
  return { label, passes, hits, worstFrames, stuck, reacted, guarded: watch.guarded, runs: watch.runs, dives: watch.dives };
}

const SPEEDS = [4, 9, 18.7, 28];

// --- The court ------------------------------------------------------------------
const court = process.env.ONLY === 'rink' ? null : props.court;
check('the city has a court to test on', !!court, court ? `${court.len}×${court.wid}` : 'none');
if (court) {
  const scene = new THREE.Scene();
  const hoopFigs = (c) => c.players.map((p) => ({
    at: () => ({ x: p.holder.position.x, z: p.holder.position.z }),
    busy: () => p.dodging,
  }));
  const r = drive('court', (watch, n) => createHoopers(scene, makeRng(seed + 313 + n), court, { watch }), hoopFigs,
    { speeds: SPEEDS });
  check('no hooper is ever under the taxi', r.hits === 0,
    `${r.hits} of ${r.passes} passes, ${r.worstFrames} figure-frames inside`);
  check('...because they ran or dived, not because the guard moved them', r.guarded <= r.passes * 0.05,
    `${r.runs} runs, ${r.dives} dives, guard ${r.guarded} times over ${r.passes} passes`);
  check('and the passes really were through them', r.reacted > r.passes * 0.6, `${r.reacted} of ${r.passes} passes made someone move`);
  check('and they all go back to playing once it has gone', r.stuck === 0, `${r.stuck} passes left someone out`);

  // The control: without a watch the same passes go straight through them.
  const c = drive('court classic', (watch, n) => createHoopers(scene, makeRng(seed + 313 + n), court), hoopFigs,
    { speeds: [9], kinds: ['plain'], offsets: [0] });
  check('with ?scatter=classic the taxi goes through them (the control)', c.hits > c.passes / 2,
    `${c.hits} of ${c.passes} passes`);

  // A taxi parked on the court: nobody walks into it, and play stops round it rather than through it.
  const watch = createTaxiWatch();
  const crew = createHoopers(scene, makeRng(seed + 999), court, { watch });
  const p0 = crew.players[0];
  let under = 0;
  watch.set({ x: p0.holder.position.x, z: p0.holder.position.z, yaw: 0.4, dt: DT });
  for (let n = 0; n < 20 * 60; n++) {
    watch.set({ x: watch.x, z: watch.z, yaw: 0.4, dt: DT });
    crew.update(DT);
    for (const p of crew.players) if (inside(p.holder.position, watch)) under += 1;
  }
  check('a taxi parked on a player: they step out from under it and stay out', under === 0, `${under} frames under`);
}

// --- The skatepark ------------------------------------------------------------------
const park = process.env.ONLY === 'rink' ? null : props.skatepark;
check('the city has a skatepark to test on', !!park, park ? `${park.len.toFixed(1)}×${park.wid.toFixed(1)}` : 'none');
if (park) {
  const scene = new THREE.Scene();
  const skaterFigs = (c) => c.riders.map((r) => ({
    at: () => { r.person.group.parent.getWorldPosition(V); return { x: V.x, z: V.z }; },
    busy: () => r.dodging,
    rider: r,
  }));
  const solids = skateSolids(park);
  // Aimed through the middle of the flat, which every rider crosses, at whoever is up.
  const build = (watch, n) => createSkaters(scene, makeRng(seed + 349 + n), park, { deep: true, watch });
  // Only the figures the taxi could reach count as hit: a rider up on a quarter pipe or stalled on a
  // deck is behind a wall free driving does not pass (`skateSolids`).
  const reachFigs = (c) => {
    const all = skaterFigs(c);
    return all.map((f) => ({
      ...f,
      at: () => {
        const p = f.at();
        const r = f.rider;
        const flat = r.mode === 'foot' ? Math.abs(r.foot.pos.y - 0.11) < 1 : Math.abs(r.u) < park.transU;
        return flat ? p : { x: 1e6, z: 1e6 };
      },
    }));
  };
  const r = drive('skatepark', build, reachFigs, {
    speeds: SPEEDS,
    targets: (c) => [{ at: () => ({ x: park.x, z: park.z }) }, ...skaterFigs(c).filter((f) => f.rider.mode !== 'foot')],
    blocked: (x, z, yaw) => solids.some((b) => {
      // The drawn body's corners against the box: any corner in it is the car in the wall.
      const fx = Math.cos(yaw);
      const fz = -Math.sin(yaw);
      return [[1, 1], [1, -1], [-1, 1], [-1, -1]].some(([a, l]) => {
        const px = x + fx * a * TAXI_HALF_L - fz * l * TAXI_HALF_W;
        const pz = z + fz * a * TAXI_HALF_L + fx * l * TAXI_HALF_W;
        return Math.abs(px - b.cx) < b.hx && Math.abs(pz - b.cz) < b.hz;
      });
    }),
  });
  check('no skater on the flat is ever under the taxi', r.hits === 0,
    `${r.hits} of ${r.passes} passes, ${r.worstFrames} figure-frames inside`);
  check('...because they bailed and ran or dived, not because the guard moved them', r.guarded <= r.passes * 0.05,
    `${r.runs} runs, ${r.dives} dives, guard ${r.guarded} times over ${r.passes} passes`);
  check('and the session picks back up once it has gone', r.stuck === 0, `${r.stuck} passes left someone out`);

  // Ridden (the default since 2026-12-24, `skateHeight`): no walls, so the taxi's line runs up the
  // pipes and across the decks, and every rider on the slab counts — up a transition or on a deck too.
  {
    const rideBuild = (watch, n) => createSkaters(scene, makeRng(seed + 349 + n), park, { deep: true, watch, ramps: true });
    const rr = drive('skatepark ridden', rideBuild, skaterFigs, {
      speeds: SPEEDS,
      targets: (c) => [{ at: () => ({ x: park.x, z: park.z }) }, ...skaterFigs(c).filter((f) => f.rider.mode !== 'foot')],
    });
    check('ridden: no skater anywhere on the slab is ever under the taxi', rr.hits === 0,
      `${rr.hits} of ${rr.passes} passes, ${rr.worstFrames} figure-frames inside`);
    check('ridden: ...because they bailed and ran or dived, not because the guard moved them', rr.guarded <= rr.passes * 0.05,
      `${rr.runs} runs, ${rr.dives} dives, guard ${rr.guarded} times over ${rr.passes} passes`);
    check('ridden: and the session picks back up once it has gone', rr.stuck === 0, `${rr.stuck} passes left someone out`);
  }

  // A taxi sat in the middle of the flat for twenty seconds: nobody drops in.
  const watch = createTaxiWatch();
  const crew = createSkaters(scene, makeRng(seed + 777), park, { deep: true, watch });
  for (let n = 0; n < 6 * 60; n++) crew.update(DT);
  watch.set({ x: park.x, z: park.z, yaw: 0.2, dt: DT });
  let under = 0;
  let riding = 0;
  for (let n = 0; n < 20 * 60; n++) {
    watch.set({ x: park.x, z: park.z, yaw: 0.2, dt: DT });
    crew.update(DT);
    for (const f of reachFigs(crew)) if (inside(f.at(), watch)) under += 1;
    if (n > 10 * 60 && crew.riders.some((q) => q.mode !== 'foot' && Math.abs(q.u) < park.transU)) riding += 1;
  }
  check('a taxi parked on the flat: nobody under it, nobody rides into it', under === 0 && riding === 0,
    `${under} frames under, ${riding} frames someone riding the flat`);
  // ...and once it has gone, they ride again.
  watch.live = false;
  let rides = 0;
  for (let n = 0; n < 30 * 60; n++) {
    crew.update(DT);
    if (crew.riders.some((q) => q.mode !== 'foot')) rides += 1;
  }
  check('...and once it drives off, someone drops back in', rides > 0, `${(rides / 60).toFixed(1)}s riding in 30s`);
}

// --- The rink (a Snow Day's frozen pond) ------------------------------------------
const pond = props.pond?.shape === 'rink' ? props.pond : null;
if (pond) {
  const scene = new THREE.Scene();
  const r = drive('rink', (watch, n) => createRink(scene, makeRng(seed + 353 + n), pond, { watch }),
    (c) => c.skaters.map((sk) => ({ at: () => sk.holder.position, busy: () => sk.dodge.active(), phase: () => `${sk.dodge.state.phase}@${sk.dodge.state.x.toFixed(1)},${sk.dodge.state.z.toFixed(1)}>${sk.home().x.toFixed(1)},${sk.home().z.toFixed(1)}` })),
    { speeds: [9, 18.7], headings: 6 });
  check('no rink skater is ever under the taxi', r.hits === 0, `${r.hits} of ${r.passes} passes`);
  check('and they all skate on once it has gone', r.stuck === 0, `${r.stuck} passes left someone out`);
} else {
  console.log(`  (no rink in city ${seed}; pond is ${props.pond?.shape ?? 'absent'})`);
}

const failed = results.filter((x) => !x.pass);
console.log(`${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
