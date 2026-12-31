/**
 * The metro's fares, measured against the island's: where riders turn up, how long the trips are,
 * what they pay, what a timed shift holds, and what the traffic costs to simulate.
 *
 *   node tools/metrofares.mjs [cities] [--info]
 *
 * `METRO` is a module constant read from the environment (city/grid.js), so one process is one
 * city. Run plainly, this starts itself twice (`CITY` unset, then `CITY=metro`), prints the two
 * side by side and checks the metro's trip mix (game/fares.js `METRO_TRIPS`) against the numbers
 * the island gives. `--info` prints and exits 0 whatever it finds; without it a failed check exits 1.
 *
 * What each child plays, all of it through tools/autoplay.mjs's perfect player at cruise:
 *
 *   capacity   timed shifts with a quota of zero, so no shift is ever missed: what a shift *holds*,
 *              which is what a quota has to be sized under. Every spawn and drop-off is sampled here.
 *   shifts     timed shifts as shipped (waves.js `timedQuotaFor`), cruise and Loco: how deep a run goes.
 *   clocks     the per-rider ramp (`?timedshift=classic` and Story), for the clocks it budgets.
 *   traffic    the sim alone at the curve's two car counts, stepped and timed.
 *
 * autoplay pins its traffic at 7 cars (`CARS`) in both cities, so the fare numbers are of an
 * emptier street than ships, and emptier still in the metro. They compare with each other and with
 * tools/waves.mjs; the traffic section is where density is measured.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ARGS = process.argv.slice(2);
const CHILD = ARGS.includes('--child');
const INFO = ARGS.includes('--info');
const CITIES = Number(ARGS.find((a) => /^\d+$/.test(a)) ?? 8);

const REACTION = 1.5;
/** Shifts each capacity run plays: the warm-up and four full ones. */
const CAPACITY_SHIFTS = 5;

if (CHILD) await child();
else parent();

// --- One city ------------------------------------------------------------------------------------

async function child() {
  const THREE = await import('three');
  const { play, pct, mean, cityFor } = await import('./autoplay.mjs');
  const { createWaves, timedQuotaFor, shiftClockFor } = await import('../src/game/waves.js');
  const { chainSeconds, planOrigin } = await import('../src/game/route.js');
  const { blockDistance, setMetroTrips, getMetroTrips } = await import('../src/game/fares.js');
  const difficulty = await import('../src/game/difficulty.js');
  const { createTraffic } = await import('../src/sim/traffic.js');
  const { makeRng } = await import('../src/util/rng.js');
  const grid = await import('../src/city/grid.js');
  const { cityNetwork } = await import('../src/city/roadnet.js');

  const dist = (xs, digits = 1) => {
    const s = [...xs].sort((a, b) => a - b);
    const r = (v) => (v === undefined ? null : Number(v.toFixed(digits)));
    return { n: s.length, p10: r(pct(s, 0.1)), p50: r(pct(s, 0.5)), p90: r(pct(s, 0.9)), max: r(s.at(-1)), mean: s.length ? Number(mean(s).toFixed(2)) : null };
  };

  // --- capacity: what a shift holds, and every fare in it -------------------------------------
  const spawns = [];       // one row per ordinary rider as they appear
  const trips = [];        // one row per drop-off
  const perShift = [];     // drop-offs in each full shift
  const perShiftCash = [];
  const kerbs = [];        // waiting riders marked cross-town, sampled at each spawn
  for (let k = 0; k < CITIES; k++) {
    const waves = createWaves({ timed: true, quota: () => 0 });
    waves.begin();
    let shift = 1;
    let cashAt = 0;
    // When the player sent the taxi for each rider: a fare's cost is from there to its drop-off,
    // plus the reaction that came before it, and not the time it stood on a kerb of three.
    const sent = new Map();
    const aboard = new Map();
    play(500 + k, 2000 + k, {
      fares: 400, reaction: REACTION, robbery: false, pick: 'nearest',
      fareOptions: { race: () => true, waves: () => waves },
      onEvents(events, fares, elapsed, { traffic }) {
        const taxi = traffic.taxi;
        for (const { type, fare } of events) {
          if (type === 'spawned' && !fare.vip && !fare.bank && !fare.santa) {
            // The junction the spawn was drawn round: the taxi's next, or the drop-off it is closing on.
            const riding = fares.carrying();
            const from = [{ i: taxi.i, j: taxi.j }, ...(riding ? [riding.dropoff] : [])];
            spawns.push({
              first: spawns.length === 0 || fares.state.delivered === 0,
              reach: Math.min(...from.map((p) => blockDistance(p, fare.pickup))),
              // Seconds of driving to the kerb if sent for now, behind whoever is aboard.
              drive: chainSeconds(planOrigin(taxi), [...(riding ? [riding.dropoff] : []), fare.pickup]),
              blocks: fare.blocks,
              value: fare.value,
              party: fare.party,
              long: Boolean(fare.long),
              hoodFrom: fare.hoodFrom ?? null,
              hoodTo: fare.hoodTo ?? null,
              luggage: fare.luggage ?? null,
              special: fare.special ?? null,
            });
            kerbs.push(fares.waitingAll().filter((f) => f.long).length);
          }
          if (type === 'pickup') aboard.set(fare, elapsed);
          if (type === 'delivered' && sent.has(fare) && aboard.has(fare)) {
            const { at, blocks } = sent.get(fare);
            trips.push({
              long: Boolean(fare.long), blocks: fare.blocks, value: fare.basePay ?? fare.value,
              secs: elapsed - at + REACTION,
              // The two legs of it: the drive to the kerb (and how many blocks off it was), and the ride.
              fetch: aboard.get(fare) - at, fetchBlocks: blocks, ride: elapsed - aboard.get(fare),
            });
          }
        }
        for (const fare of fares.waitingAll()) if (fare.directed && !sent.has(fare)) sent.set(fare, { at: elapsed, blocks: blockDistance({ i: taxi.i, j: taxi.j }, fare.pickup) });
        if (waves.state.wave !== shift) {
          // The warm-up is a shift of its own length and is left out of the per-shift numbers.
          if (shift > 1) { perShift.push(waves.state.last); perShiftCash.push(fares.state.money - cashAt); }
          cashAt = fares.state.money;
          shift = waves.state.wave;
          // Enough shifts played: end the run the only way this harness can be told to.
          if (shift > CAPACITY_SHIFTS) fares.crash();
        }
      },
    });
  }

  // --- hops only: the same shifts with no cross-town fares, for what a player who passes every
  // suitcase can do. The quota has to be makeable that way: a cross-town fare is an offer.
  const hopsOnly = [];
  if (grid.METRO) {
    const shipped = getMetroTrips();
    setMetroTrips({ longShare: 0 });
    for (let k = 0; k < CITIES; k++) {
      const waves = createWaves({ timed: true, quota: () => 0 });
      waves.begin();
      let shift = 1;
      play(500 + k, 2000 + k, {
        fares: 400, reaction: REACTION, robbery: false, pick: 'nearest',
        fareOptions: { race: () => true, waves: () => waves },
        onEvents(events, fares) {
          if (waves.state.wave === shift) return;
          if (shift > 1) hopsOnly.push(waves.state.last);
          shift = waves.state.wave;
          if (shift > CAPACITY_SHIFTS) fares.crash();
        },
      });
    }
    setMetroTrips(shipped);
  }

  // --- shifts: the game as shipped ------------------------------------------------------------
  const shifts = {};
  for (const loco of [false, true]) {
    const rows = [];
    for (let k = 0; k < CITIES; k++) {
      const waves = createWaves({ timed: true });
      waves.begin();
      const r = play(500 + k, 2000 + k, {
        fares: 200, reaction: 1.5, robbery: false, loco, pick: 'nearest',
        fareOptions: { race: () => true, waves: () => waves },
      });
      rows.push({ shift: waves.state.best, delivered: r.delivered, money: r.money, wrecked: r.wrecked });
    }
    shifts[loco ? 'loco' : 'cruise'] = {
      shift: dist(rows.map((r) => r.shift), 0),
      delivered: dist(rows.map((r) => r.delivered), 0),
      money: dist(rows.map((r) => r.money), 0),
      wrecks: rows.filter((r) => r.wrecked).length,
    };
  }

  // --- clocks: the per-rider ramp -------------------------------------------------------------
  const clocks = [];
  const tuning = difficulty.getTuning();
  for (let k = 0; k < CITIES; k++) {
    play(900 + k, 2000 + k, {
      fares: 10, reaction: 1.5, robbery: false,
      onEvents(events, fares) {
        for (const { type, fare } of events) {
          if (type !== 'spawned' || fare.vip || fare.bank || fare.santa || fares.state.delivered === 0) continue;
          clocks.push({ limit: fare.limit, work: fare.work, long: Boolean(fare.long), pace: fare.limit / (fare.work + tuning.reactionAllowance) });
        }
      },
    });
  }

  // --- traffic: the sim alone -----------------------------------------------------------------
  const traffic = {};
  // Lane length is what a car count is a density over: the mean of these cities'.
  let laneLength = 0;
  for (let k = 0; k < CITIES; k++) {
    cityFor(2000 + k);
    laneLength += cityNetwork().lanes.reduce((sum, lane) => sum + lane.length, 0) / CITIES;
  }
  cityFor(2000);
  const counts = [difficulty.carCount(0), difficulty.carCount(Infinity)];
  for (const n of counts) {
    const sim = createTraffic(makeRng(44), new THREE.Scene(), n);
    sim.warmup(10);
    const STEPS = 3600;
    // Best of three: this is a wall clock on a shared machine, and the low one is the sim's own.
    let best = Infinity;
    for (let pass = 0; pass < 3; pass++) {
      const t0 = performance.now();
      for (let s = 0; s < STEPS; s++) sim.update(1 / 60);
      best = Math.min(best, (performance.now() - t0) / STEPS);
    }
    traffic[n] = Number((best * 1000).toFixed(1));     // microseconds a step
  }

  const ordinary = spawns.filter((s) => !s.first);
  const local = ordinary.filter((s) => !s.long);
  const long = ordinary.filter((s) => s.long);
  const localTrips = trips.filter((t) => !t.long);
  const longTrips = trips.filter((t) => t.long);
  const perSec = (ts) => (ts.length ? Number((ts.reduce((a, t) => a + t.value, 0) / ts.reduce((a, t) => a + t.secs, 0)).toFixed(2)) : null);
  const hoods = {};
  for (const s of long) hoods[s.hoodTo] = (hoods[s.hoodTo] ?? 0) + 1;

  console.log(JSON.stringify({
    city: grid.METRO ? 'metro' : 'island',
    grid: `${grid.GRID_I}x${grid.GRID_J}`,
    cities: CITIES,
    spawns: ordinary.length,
    reach: dist(ordinary.map((s) => s.reach), 0),
    drive: dist(ordinary.map((s) => s.drive).filter((v) => v !== null)),
    blocks: dist(ordinary.map((s) => s.blocks), 0),
    value: dist(ordinary.map((s) => s.value / s.party), 0),
    local: { blocks: dist(local.map((s) => s.blocks), 0), value: dist(local.map((s) => s.value / s.party), 0) },
    long: {
      n: long.length,
      share: ordinary.length ? Number((long.length / ordinary.length).toFixed(3)) : 0,
      blocks: dist(long.map((s) => s.blocks), 0),
      value: dist(long.map((s) => s.value / s.party), 0),
      sameHood: long.filter((s) => !s.hoodTo || s.hoodTo === s.hoodFrom).length,
      unbagged: long.filter((s) => !s.special && !s.luggage).length,
      hoods,
      mostOnKerb: Math.max(0, ...kerbs),
    },
    localBagged: local.filter((s) => s.luggage).length,
    unnamed: ordinary.filter((s) => !s.hoodTo).length,
    trips: {
      all: { secs: dist(trips.map((t) => t.secs)), perSec: perSec(trips) },
      local: {
        secs: dist(localTrips.map((t) => t.secs)), perSec: perSec(localTrips),
        fetch: dist(localTrips.map((t) => t.fetch)), fetchBlocks: dist(localTrips.map((t) => t.fetchBlocks), 0),
        ride: dist(localTrips.map((t) => t.ride)), rideBlocks: dist(localTrips.map((t) => t.blocks), 0),
      },
      long: { secs: dist(longTrips.map((t) => t.secs)), perSec: perSec(longTrips) },
    },
    perShift: dist(perShift, 0),
    hopsOnly: dist(hopsOnly, 0),
    perShiftCash: dist(perShiftCash, 0),
    quota: [2, 3, 4, 5].map(timedQuotaFor),
    shiftClock: shiftClockFor(2),
    shifts,
    clocks: {
      limit: dist(clocks.map((c) => c.limit)),
      work: dist(clocks.map((c) => c.work)),
      longLimit: dist(clocks.filter((c) => c.long).map((c) => c.limit)),
      atCeiling: clocks.filter((c) => c.limit >= tuning.clockCeiling).length,
      ceiling: tuning.clockCeiling,
      // The pace a clock was issued at against the curve's own ends: outside them is a clamp binding.
      offCurve: clocks.filter((c) => c.pace < tuning.paceEnd - 0.02 || c.pace > tuning.paceStart + 0.02).length,
    },
    cars: counts,
    laneLength: Math.round(laneLength),
    traffic,
  }));
}

// --- Both, side by side --------------------------------------------------------------------------

function run(city) {
  const env = { ...process.env };
  delete env.CITY;
  if (city) env.CITY = city;
  const out = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child', String(CITIES)], {
    env, encoding: 'utf8', maxBuffer: 1 << 26,
  });
  if (out.status !== 0) {
    console.error(out.stdout, out.stderr);
    console.error(`metrofares: the ${city ?? 'island'} child exited ${out.status}`);
    process.exit(1);
  }
  return JSON.parse(out.stdout.trim().split('\n').at(-1));
}

function parent() {
  const island = run(null);
  const metro = run('metro');

  const d = (x) => (x.n ? `p10 ${x.p10} · median ${x.p50} · p90 ${x.p90} · max ${x.max}` : '(none)');
  const row = (label, f) => {
    console.log(`  ${label}`);
    console.log(`    island  ${f(island)}`);
    console.log(`    metro   ${f(metro)}`);
  };
  console.log(`metrofares · ${CITIES} cities each · island ${island.grid}, metro ${metro.grid} · perfect player at cruise, 1.5s reaction`);
  console.log('\nwhere riders turn up, and what the trip is');
  row('blocks from the taxi (or the drop-off it is closing on) to a new rider', (c) => d(c.reach));
  row('seconds of driving to that rider', (c) => d(c.drive));
  row('trip length in blocks, every ordinary rider', (c) => d(c.blocks));
  row('trip length, local riders', (c) => d(c.local.blocks));
  row('trip length, cross-town riders', (c) => `${d(c.long.blocks)} · ${c.long.n} of ${c.spawns} (${(100 * c.long.share).toFixed(0)}%)`);
  console.log(`  cross-town drop-offs by neighbourhood: ${Object.entries(metro.long.hoods).map(([h, n]) => `${h} ${n}`).join(', ') || '(none)'}`);
  console.log('\nwhat it pays (a seat, before the combo)');
  row('every ordinary rider', (c) => d(c.value));
  row('local', (c) => d(c.local.value));
  row('cross-town', (c) => d(c.long.value));
  row('seconds a fare costs, from the tap to the drop-off', (c) => `all ${d(c.trips.all.secs)}`);
  row('  ...local / cross-town medians, and dollars a second', (c) => `local ${c.trips.local.secs.p50}s at $${c.trips.local.perSec}/s · cross-town ${c.trips.long.secs.p50 ?? '—'}s at $${c.trips.long.perSec ?? '—'}/s · all $${c.trips.all.perSec}/s`);
  console.log('\ntimed shifts');
  row(`drop-offs a ${metro.shiftClock}s shift holds (quota off)`, (c) => `${d(c.perShift)} · mean ${c.perShift.mean}`);
  console.log(`  ...and with every suitcase passed over: metro ${d(metro.hopsOnly)} · mean ${metro.hopsOnly.mean}`);
  row('dollars in one', (c) => `${d(c.perShiftCash)} · mean ${c.perShiftCash.mean}`);
  row('quotas for shifts 2 to 5', (c) => c.quota.join(', '));
  row('shift reached, cruise', (c) => `${d(c.shifts.cruise.shift)} · drop-offs median ${c.shifts.cruise.delivered.p50} · $${c.shifts.cruise.money.p50}`);
  row('shift reached, Loco', (c) => `${d(c.shifts.loco.shift)} · drop-offs median ${c.shifts.loco.delivered.p50} · $${c.shifts.loco.money.p50} · ${c.shifts.loco.wrecks} wrecked`);
  console.log('\nper-rider clocks (the ramp, ?timedshift=classic)');
  row('seconds on a clock', (c) => `${d(c.clocks.limit)} · ${c.clocks.atCeiling} at the ${c.clocks.ceiling}s ceiling · ${c.clocks.offCurve} off the pace curve`);
  row('seconds of driving it was budgeted from', (c) => d(c.clocks.work));
  console.log('\ntraffic (the sim alone, microseconds a 1/60s step)');
  row('cars at the start and the end of the ramp', (c) => `${c.cars.map((n) => `${n} cars: ${c.traffic[n]}µs`).join(' · ')} · ${c.laneLength} units of lane, ${(1000 * c.cars[0] / c.laneLength).toFixed(1)} to ${(1000 * c.cars[1] / c.laneLength).toFixed(1)} cars a thousand`);

  // --- Checks ---------------------------------------------------------------------------------
  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail = '') => {
    if (ok) passed += 1; else failed += 1;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  };
  console.log('\nchecks');
  // The island is the control: nothing here may have moved it.
  check('the island has no cross-town riders and names no neighbourhood',
    island.long.n === 0 && island.unnamed === island.spawns, `${island.long.n} long, ${island.spawns - island.unnamed} named`);
  check('the island runs the cars it always did', island.cars[0] === 12 && island.cars[1] === 22, island.cars.join(' to '));
  // Riders within reach: nobody further than the spawn box's diagonal, and the typical one as near
  // in seconds as the island's.
  check('a new rider is never across the map', metro.reach.max <= 6, `furthest ${metro.reach.max} blocks`);
  check('...and is about as far in seconds as on the island',
    metro.drive.p50 <= island.drive.p50 * 1.3 && metro.drive.p90 <= island.drive.p90 * 1.3,
    `median ${metro.drive.p50}s against ${island.drive.p50}s, p90 ${metro.drive.p90}s against ${island.drive.p90}s`);
  // Most trips are the island's hop.
  check('a local trip is the island\'s length',
    Math.abs(metro.local.blocks.p50 - island.blocks.p50) <= 1 && metro.local.blocks.max <= island.blocks.max,
    `median ${metro.local.blocks.p50} against ${island.blocks.p50}, longest ${metro.local.blocks.max} against ${island.blocks.max}`);
  // A tuned share go somewhere else.
  check('between a seventh and a third of riders are cross-town', metro.long.share >= 0.14 && metro.long.share <= 0.34,
    `${(100 * metro.long.share).toFixed(0)}%`);
  check('every cross-town rider ends in another neighbourhood', metro.long.n > 0 && metro.long.sameHood === 0, `${metro.long.sameHood} did not`);
  check('...and is longer than any local trip', metro.long.blocks.p10 > metro.local.blocks.max - 1 && metro.long.n > 0,
    `shortest tenth ${metro.long.blocks.p10} blocks against a longest local of ${metro.local.blocks.max}`);
  check('every rider knows the neighbourhood they are going to', metro.unnamed === 0, `${metro.unnamed} did not`);
  check('cross-town riders go to at least five neighbourhoods', Object.keys(metro.long.hoods).length >= 5,
    `${Object.keys(metro.long.hoods).length}`);
  // The tell.
  check('a bag on the kerb means cross-town, and only that', metro.long.unbagged === 0 && metro.localBagged === 0,
    `${metro.long.unbagged} cross-town without, ${metro.localBagged} local with`);
  check('never two cross-town riders waiting at once', metro.long.mostOnKerb <= 1, `most ${metro.long.mostOnKerb}`);
  // Longer is more money, and clearly.
  check('the cheapest cross-town fare beats nine local fares in ten', metro.long.n > 0 && metro.long.value.p10 > metro.local.value.p90,
    `$${metro.long.value.p10} against $${metro.local.value.p90}`);
  check('a cross-town fare pays more a second than a local one', metro.trips.long.perSec > metro.trips.local.perSec,
    `$${metro.trips.long.perSec}/s against $${metro.trips.local.perSec}/s`);
  // Shifts stay winnable and not trivial.
  check('a shift of hops alone holds what the island\'s does', metro.hopsOnly.mean >= island.perShift.mean * 0.95,
    `mean ${metro.hopsOnly.mean} against ${island.perShift.mean}`);
  check('...and with the cross-town fares taken as they come, three quarters of it, for more money',
    metro.perShift.mean >= island.perShift.mean * 0.75 && metro.perShiftCash.mean > island.perShiftCash.mean,
    `mean ${metro.perShift.mean} against ${island.perShift.mean}, $${metro.perShiftCash.mean} against $${island.perShiftCash.mean}`);
  check('the cruise player gets as deep as on the island', metro.shifts.cruise.shift.p50 >= island.shifts.cruise.shift.p50,
    `shift ${metro.shifts.cruise.shift.p50} against ${island.shifts.cruise.shift.p50}`);
  check('...and no shift is a formality', metro.shifts.cruise.shift.p90 <= 6, `p90 shift ${metro.shifts.cruise.shift.p90}`);
  // Clocks pay for the road.
  check('no per-rider clock is clamped', metro.clocks.atCeiling === 0 && metro.clocks.offCurve === 0,
    `${metro.clocks.atCeiling} at the ceiling, ${metro.clocks.offCurve} off the curve, longest ${metro.clocks.limit.max}s`);
  // Traffic.
  check('the metro runs more cars than the island, start and end', metro.cars[0] > island.cars[0] && metro.cars[1] > island.cars[1],
    `${metro.cars.join(' to ')}`);
  const density = (c, k) => c.cars[k] / c.laneLength;
  check('...at four fifths of its density or more by lane length, and no denser',
    [0, 1].every((k) => density(metro, k) >= 0.8 * density(island, k) && density(metro, k) <= 1.05 * density(island, k)),
    `${(density(metro, 0) / density(island, 0)).toFixed(2)}x at the start, ${(density(metro, 1) / density(island, 1)).toFixed(2)}x at the end`);
  check('a traffic step at the metro\'s ceiling is under a millisecond and a half', metro.traffic[metro.cars[1]] < 1500,
    `${metro.traffic[metro.cars[1]]}µs`);

  console.log(`\n${passed}/${passed + failed} checks passed`);
  if (failed && !INFO) process.exit(1);
}
