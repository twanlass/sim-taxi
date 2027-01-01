/**
 * Headless checks for the snowstorm (game/snow.js).
 *
 * The tracks are a map painted on the CPU, so the claims that matter can be asked of it directly:
 * a car driven down a street leaves two treads where its wheels are and nothing between them, a car
 * that teleports or flies leaves nothing, and snowfall fills a track back in over `REFILL`. Then
 * the shader side, as emitted source (nothing headless renders): every lit prop takes the cover,
 * and the water and the vehicles do not. Then the rink, Story's Snow Day, and the weather turning
 * over an Arcade run (game/weather.js).
 *
 *   node tools/snow.mjs
 */
import * as THREE from 'three';

globalThis.window ??= { location: { search: '' } };

const { createSnow, REFILL, TRACK_EXTENT, TRACK_RES } = await import('../src/game/snow.js');
const { setSnow, propMaterial, SNOW_UNIFORMS } = await import('../src/util/geo.js');
const { MAX_SPAN } = await import('../src/city/grid.js');
const { EDGE_REACH } = await import('../src/game/freedrive.js');
const { snowDayAtBoot, modeAtBoot, DAYS } = await import('../src/game/days.js');

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

// --- The tracks ---------------------------------------------------------------------------------

const snow = createSnow({ pin: 1 });
check('the ground reads this storm\'s track map', SNOW_UNIFORMS.tSnowTracks.value === snow.texture
  && SNOW_UNIFORMS.uSnow.value.z === TRACK_EXTENT && SNOW_UNIFORMS.uSnow.value.y === 1);

// A car driving east (yaw 0) down z = 10, a step a frame.
const car = { x: -20, z: 10, yaw: 0, isTruck: false };
for (; car.x <= 20; car.x += 0.4) snow.stamp([car]);
const tread = Math.min(snow.trackAt(0, 10.7), snow.trackAt(0, 9.3), snow.trackAt(7.3, 10.7));
// Read at the nearest texel, and a wheel line falls anywhere between two, so the floor here is the
// tread's half-width in texels (its soft edge is one texel): 0.25 / TEXEL. That was 0.92 while the
// map spanned 139 units and is 0.86 at 0.29 a texel, after the wider sidewalks (#864) grew the island — the
// old `> 0.9` measured the texel size, not the tread. 0.8 still fails a missing or offset track.
check('a driven street has a tread under each wheel', tread > 0.8, `min ${tread.toFixed(2)}`);
check('and none between the wheels', snow.trackAt(0, 10) < 0.05, `${snow.trackAt(0, 10).toFixed(2)}`);
check('and none a metre outside them', snow.trackAt(0, 11.8) < 0.05 && snow.trackAt(0, 8.2) < 0.05);
check('the tread is no wider than a tyre', snow.trackAt(0, 11.15) < 0.5, `${snow.trackAt(0, 11.15).toFixed(2)} at 0.45 out`);
check('nothing ahead of where it stopped', snow.trackAt(25, 10.7) < 0.05);

// One driving north (yaw π/2 -> forward (0, -1)), for the other axis.
const north = { x: -30, z: 20, yaw: Math.PI / 2, isTruck: false };
for (; north.z >= -20; north.z -= 0.4) snow.stamp([north]);
check('a car driving north treads either side of x', snow.trackAt(-29.3, 0) > 0.8 && snow.trackAt(-30.7, 0) > 0.8
  && snow.trackAt(-30, 0) < 0.05, `${snow.trackAt(-29.3, 0).toFixed(2)} and ${snow.trackAt(-30.7, 0).toFixed(2)}`);

// Sliding out over the snow past the ring road, as far as free drive's edge lets a car go
// (`EDGE_REACH`): the tread is where the wheels are, and nothing reaches the map's rim, which the
// clamped texture would draw as streaks out to the fog (Tyler, 2026-12-27).
for (const [ax, az] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
  const out = MAX_SPAN / 2 + EDGE_REACH;
  // Broadside to its own travel, so the wheels furthest from its middle lead.
  const slider = { x: 0, z: 0, yaw: ax ? Math.PI / 2 : 0, isTruck: false };
  for (let d = out - 12; d <= out; d += 0.4) { slider.x = ax * d; slider.z = az * d; snow.stamp([slider]); }
  const at = out - 4;
  check(`a slide to the island's ${ax > 0 ? 'east' : ax < 0 ? 'west' : az > 0 ? 'south' : 'north'} edge treads there`,
    snow.trackAt(ax * at + (az ? 1.05 : 0), az * at + (ax ? 1.05 : 0)) > 0.8);
}
const rim = [];
for (let k = 0; k < TRACK_RES; k++) {
  const w = ((k + 0.5) / TRACK_RES - 0.5) * TRACK_EXTENT, e = (0.5 - 0.5 / TRACK_RES) * TRACK_EXTENT;
  rim.push(snow.trackAt(w, e), snow.trackAt(w, -e), snow.trackAt(e, w), snow.trackAt(-e, w));
}
check('and never paints the rim the texture clamps to', Math.max(...rim) === 0);

// A respawn: a jump of 40 units in one frame draws no line across the city.
const jumper = { x: -40, z: -30, yaw: 0, isTruck: false };
snow.stamp([jumper]);
jumper.x = 0;
snow.stamp([jumper]);
check('a car that teleports leaves no line', snow.trackAt(-20, -29.3) < 0.05);

// Airborne and crashed cars leave nothing.
const flyer = { x: 30, z: -40, yaw: 0, isTruck: false };
const crashed = { x: 30, z: -45, yaw: 0, isTruck: false, crashed: true };
for (let k = 0; k < 20; k++, flyer.x += 0.4, crashed.x += 0.4) snow.stamp([flyer, crashed], { airborne: (c) => (c === flyer ? 1 : 0) });
check('an airborne car leaves nothing', snow.trackAt(34, -39.3) < 0.05);
check('a crashed car leaves nothing', snow.trackAt(34, -44.3) < 0.05);

// --- Snowfall fills them in ---------------------------------------------------------------------

const before = snow.trackAt(0, 10.7);
for (let t = 0; t < REFILL / 2; t += 1 / 30) snow.update(1 / 30);
const half = snow.trackAt(0, 10.7);
for (let t = 0; t < REFILL / 2 + 1; t += 1 / 30) snow.update(1 / 30);
check('half filled in after half of REFILL', Math.abs(half - before / 2) < 0.08, `${before.toFixed(2)} -> ${half.toFixed(2)}`);
check('filled in after REFILL', snow.trackAt(0, 10.7) === 0);
check('the map is uploaded as it changes', snow.texture.version > 1, `version ${snow.texture.version}`);
check('the map covers the island', TRACK_EXTENT / TRACK_RES < 0.3, `${(TRACK_EXTENT / TRACK_RES).toFixed(3)} units a texel`);

// --- The cover, as emitted source ----------------------------------------------------------------

const compile = (material) => {
  const shader = {
    vertexShader: THREE.ShaderLib.lambert.vertexShader,
    fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    uniforms: {},
  };
  material.onBeforeCompile(shader);
  return { shader, key: material.customProgramCacheKey() };
};
setSnow(true);
const roof = compile(propMaterial());
check('a lit prop takes the cover', roof.shader.fragmentShader.includes('diffuseColor.rgb = snowCover')
  && roof.shader.vertexShader.includes('vSnowWorld = (modelMatrix') && roof.key.endsWith('-snow')
  && roof.shader.uniforms.uSnow === SNOW_UNIFORMS.uSnow, roof.key);
const waterMat = propMaterial({ ao: false });
waterMat.userData.snow = false;
const water = compile(waterMat);
check('water does not', !water.shader.fragmentShader.includes('snowCover') && !water.key.includes('snow'), water.key);
// A dry run still compiles the cover in, so weather can bring snow mid-run without a relink, and it
// skips it on the uniform: same program key as a snowy run, same source.
setSnow(false);
const dry = compile(propMaterial());
check('a dry run compiles the same program as a snowy one', dry.key === roof.key
  && dry.shader.fragmentShader.includes('if (uSnow.x <= 0.0) return base;'), dry.key);
setSnow(false, { always: false });
const classic = compile(propMaterial());
check('?snowshader=classic leaves it out', !classic.shader.fragmentShader.includes('snowCover') && !classic.key.includes('snow'));
setSnow(false);

// --- The holidays -------------------------------------------------------------------------------

const { treeParts, firTiers, HOLIDAY_TREE_H } = await import('../src/city/props.js');
const { createHolidayLights } = await import('../src/game/holidaylights.js');
const { makeRng } = await import('../src/util/rng.js');
const firCrowns = [];
const fir = treeParts(5, 5, makeRng(3), { fir: true, height: HOLIDAY_TREE_H, crowns: firCrowns });
const tiers = firTiers(5, 5, HOLIDAY_TREE_H);
check('the fir is a treeParts tree with a leaf-card lobe per tier', fir.length === 1 + tiers.tiers.length
  && firCrowns.length === tiers.tiers.length);
check('the fir stands its full height', Math.abs(tiers.top - HOLIDAY_TREE_H - 0.15) < 1.5, `top ${tiers.top.toFixed(2)}`);
const decks = Array.from({ length: 40 }, (_, k) => ({ cx: k * 13.1 - 200, cz: (k % 7) * 9.3, cw: 6, cd: 5, deck: 7 }));
const lights = createHolidayLights({ decks, tree: { x: 5, z: 5, ...tiers } });
const bare = createHolidayLights({ decks: [], tree: { x: 5, z: 5, ...tiers } }).count;
const strung = lights.count - bare;
// A 6 x 5 roof is 46 bulbs round; drops and shopfront rings add to the roofs that have them.
check('most roofs are strung', strung > 0.6 * 40 * 46 && strung < 40 * 46 * 3, `${strung} building bulbs`);
const lit = createHolidayLights({ crowns: Array.from({ length: 200 }, (_, k) => ({ x: k * 7, y: 4, z: 0, r: 1.2, tx: k * 7, tz: 0 })) });
check('about half the trees carry lights', lit.count > 0.25 * 200 * 10 && lit.count < 0.7 * 200 * 10, `${lit.count} crown bulbs`);
// The flatiron's roof is five or six sided, handed over as its corners (city/flatiron.js).
const eaves = { deck: 6, corners: [{ x: 1, z: 6 }, { x: 5, z: 0 }, { x: 5, z: -2 }, { x: -5, z: -2 }, { x: -5, z: 0 }, { x: -1, z: 6 }] };
const wedge = createHolidayLights({ eaves });
check('a roof that is not a rectangle is strung too', wedge.count > 60 && wedge.tufts > 100, `${wedge.count} bulbs, ${wedge.tufts} tufts`);
check('a star on top of the fir', lights.star && lights.star.position.y > tiers.top, `${lights.star?.position.y.toFixed(2)}`);
check('the lights are two draws', lights.meshes.length === 2);
// The greenery: some strung roofs wound with garland, some hung with wreaths, two more draws.
const wreathPos = [];
const wm = lights.greenery.find((m) => m.name === 'holiday-wreaths');
const wmat = new THREE.Matrix4(); const wp = new THREE.Vector3();
for (let j = 0; wm && j < wm.count; j++) { wm.getMatrixAt(j, wmat); wreathPos.push(wp.setFromMatrixPosition(wmat).clone()); }
check('garland on some roofs, wreaths on others', lights.tufts > 40 * 30 * 0.2 && lights.wreaths >= 40 * 4 * 0.2
  && lights.wreaths <= 40 * 4 * 0.65, `${lights.tufts} tufts, ${lights.wreaths} wreaths`);
check('and the greenery is two draws', lights.greenery.length === 2);
// Each wreath's back clears its wall: the face is at cw/2 or cd/2 from the deck's middle.
const clear = wreathPos.every((p) => {
  const d = decks.find((dk) => Math.abs(p.x - dk.cx) < 4 && Math.abs(p.z - dk.cz) < 4);
  const off = Math.max(Math.abs(p.x - d.cx) - d.cw / 2, Math.abs(p.z - d.cz) - d.cd / 2);
  return off > 0.14 && off < 0.3;
});
check('every wreath hangs just off its wall', wreathPos.length > 0 && clear);

// --- The rink -----------------------------------------------------------------------------------

const { rinkBoardParts, rinkSurface, roundRectDist } = await import('../src/city/pond.js');
const { createRink, lanePoint, laneLength } = await import('../src/game/rink.js');
const rinkPond = { shape: 'rink', x: 10, z: -5, hx: 8, hz: 3.5, rc: 1.8, bank: 0.4, r: 8 };
const rink = createRink(new THREE.Scene(), makeRng(5), rinkPond);
const ice = rinkSurface(rinkPond);
let offIce = 0;
let worstIn = -Infinity;
let touching = 0;
const moves = new Set();
let airborne = 0;
for (let k = 0; k < 30 * 60; k++) {
  rink.update(1 / 30);
  for (const sk of rink.skaters) {
    const d = roundRectDist(sk.holder.position.x - rinkPond.x, sk.holder.position.z - rinkPond.z, ice.hx, ice.hz, ice.rc);
    worstIn = Math.max(worstIn, d);
    if (d > -0.4) offIce += 1;
  }
  for (const sk of rink.skaters) if (sk.trick) moves.add(sk.trick);
  airborne = Math.max(airborne, ...rink.skaters.map((sk) => sk.lift ?? 0));
  const at = rink.skaters.map((sk) => sk.holder.position);
  for (let a = 0; a < at.length; a++) for (let b = a + 1; b < at.length; b++) if (at[a].distanceTo(at[b]) < 0.8) touching += 1;
}
check('three or four skaters on the frozen pond', rink.skaters.length >= 3 && rink.skaters.length <= 4, `${rink.skaters.length}`);
const girls = rink.skaters.filter((sk) => sk.girl);
const muffed = girls.filter((sk) => sk.person.look.earmuffs);
check('some of them girls, in earmuffs', girls.length >= 1 && muffed.length === girls.length, `${girls.length} girls, ${muffed.length} wearing them`);
check('and one of them shows off: a spiral, a jump and a spin within the minute', ['spiral', 'jump', 'spin'].every((m) => moves.has(m)), [...moves].join(', ') || 'none');
check('the jump leaves the ice', airborne > 0.5, `highest ${airborne.toFixed(2)}`);
// Free skating, not a line: every skater's distance in from the boards wanders rather than holding.
const spread = (() => {
  const r = createRink(new THREE.Scene(), makeRng(9), rinkPond);
  const lo = r.skaters.map(() => Infinity);
  const hi = r.skaters.map(() => -Infinity);
  for (let k = 0; k < 30 * 60; k++) {
    r.update(1 / 30);
    r.skaters.forEach((sk, i) => {
      const d = roundRectDist(sk.x, sk.z, ice.hx, ice.hz, ice.rc);
      lo[i] = Math.min(lo[i], d);
      hi[i] = Math.max(hi[i], d);
    });
  }
  return Math.min(...lo.map((l, i) => hi[i] - l));
})();
check('and they skate where they like, not round a lane', spread > 1, `least wander in from the boards ${spread.toFixed(2)}`);
const lanes = createRink(new THREE.Scene(), makeRng(5), rinkPond, { classic: true });
check('?skating=classic keeps the lanes', lanes.skaters.length >= 4 && lanes.skaters.every((sk) => sk.lane), `${lanes.skaters.length}`);
check('and they never skate through each other', touching === 0, `${touching} frames of two skaters within 0.8`);
check('and none of them ever reaches the boards', offIce === 0, `closest ${(-worstIn).toFixed(2)} in from the boards`);
const lane = { hx: 5, hz: 2, r: 1 };
let jump = 0;
let prev = lanePoint(lane, 0);
const L = laneLength(lane);
for (let s = 0.01; s <= L + 0.01; s += 0.01) {
  const p = lanePoint(lane, s);
  jump = Math.max(jump, Math.hypot(p.x - prev.x, p.z - prev.z));
  prev = p;
}
check('a lane runs round without a jump', jump < 0.0101, `largest step ${jump.toFixed(4)} for 0.01 of arclength`);
// The boards are wound by ExtrudeGeometry; their top faces must face up all the same.
const [wall] = rinkBoardParts(rinkPond, makeRng(2));
const pos = wall.attributes.position;
let up = 0;
let down = 0;
wall.computeBoundingBox();
const top = wall.boundingBox.max.y;
const A = new THREE.Vector3(); const B = new THREE.Vector3(); const C = new THREE.Vector3();
for (let i = 0; i < pos.count; i += 3) {
  A.fromBufferAttribute(pos, i); B.fromBufferAttribute(pos, i + 1); C.fromBufferAttribute(pos, i + 2);
  const n = B.clone().sub(A).cross(C.clone().sub(A)).normalize();
  if (Math.abs(A.y - B.y) < 1e-6 && Math.abs(A.y - C.y) < 1e-6 && Math.abs(A.y - top) < 1e-6) (n.y > 0.99 ? up++ : down++);
}
check('the boards\' top faces point at the sky', up > 0 && down === 0, `${up} up, ${down} down`);

// --- The plow -----------------------------------------------------------------------------------

const { cityFor } = await import('./autoplay.mjs');
const { NATIVE_CITY } = await import('./nativecity.mjs');
const { createTraffic } = await import('../src/sim/traffic.js');
const { createPlow, PLOWED } = await import('../src/game/plow.js');
const { createFareSystem } = await import('../src/game/fares.js');
const { createPerson } = await import('../src/geometry/person.js');
const { SANTA } = await import('../src/geometry/people.js');
const { PALETTE } = await import('../src/palette.js');

// The swath on its own: a blade's width cleared, the middle of it past PLOWED, nothing beside it.
const swath = createSnow({ pin: 1 });
swath.plow(-10, 30, 10, 30, 2.4);
check('the blade clears a lane-wide swath', swath.trackAt(0, 30) >= PLOWED && swath.trackAt(0, 30.9) >= PLOWED,
  `${swath.trackAt(0, 30).toFixed(2)} mid, ${swath.trackAt(0, 30.9).toFixed(2)} at 0.9 out`);
check('and nothing past its edge', swath.trackAt(0, 32) < 0.05, swath.trackAt(0, 32).toFixed(2));

cityFor(NATIVE_CITY);
const plowScene = new THREE.Scene();
const plowTraffic = createTraffic(makeRng(NATIVE_CITY + 44), plowScene, 60);
plowTraffic.warmup(20);
const plowSnow = createSnow({ pin: 1 });
const thrown = [];
const fakeSpray = { add: (x, z, yaw, scale) => thrown.push({ x, z, yaw, scale }), update: () => {} };
const plow = createPlow({ rng: makeRng(9), scene: plowScene, traffic: plowTraffic, snow: plowSnow, spray: fakeSpray });
check('the plow comes on', plow.spawn() && plow.state.phase === 'working');
const trail = [];
for (let f = 0; f < 60 * 40; f++) {
  plowTraffic.update(1 / 60);
  plowSnow.stamp(plowTraffic.cars);
  plow.update(1 / 60);
  if (plow.state.truck && f % 30 === 0) trail.push(plow.state.blade && { ...plow.state.blade });
}
// Two puffs, one off each blade end, every SPRAY_STEP of road: about 2 / 0.3 a unit.
check('it throws snow off both ends of the blade', thrown.length > plow.state.cleared * 5
  && thrown.filter((p) => p.scale > 0.9).length * 2 === thrown.length, `${thrown.length} puffs over ${plow.state.cleared.toFixed(0)} units`);
check('it works its way across town', plow.state.cleared > 60, `${plow.state.cleared.toFixed(0)} units plowed in 40s`);
// Behind the blade, a second ago: the lane it just drove is plowed.
const recent = trail.filter(Boolean).slice(-4, -1);
const plowedBehind = recent.filter((b) => plowSnow.trackAt(b.x, b.z) >= PLOWED).length;
check('the lane behind it reads as plowed', recent.length > 0 && plowedBehind === recent.length, `${plowedBehind}/${recent.length}`);

// --- Santa --------------------------------------------------------------------------------------

const santaFig = createPerson({ body: PALETTE.passenger });
const plainFig = createPerson({ body: PALETTE.passenger });
santaFig.setSanta(true);
const underneath = plainFig.look;
check('Santa is a look of his own', santaFig.look === SANTA && underneath !== SANTA);
santaFig.setSanta(false);
check('and comes off again', santaFig.look !== SANTA && santaFig.look.top === underneath.top);

const playSanta = (on) => {
  const fs = createFareSystem(makeRng(NATIVE_CITY + 55), plowScene, { santaOn: () => on, quest: () => true });
  let santas = 0;
  let ordinary = 0;
  for (let f = 0; f < 60 * 240; f++) {
    fs.state.delivered = 3;
    fs.update(1 / 60, plowTraffic.taxi);
    for (const fare of fs.state.fares) {
      if (fare.stage !== 'waiting' || fare.counted) continue;
      fare.counted = true;
      if (fare.santa) santas += 1;
      else ordinary += 1;
      // Never the purple "!", which is for the events (Tyler, 2026-12-29), with the browser's `quest` on.
      if (fare.santa && !(fare.vipMultiplier === 3 && fare.quest === false)) santas = -99;
    }
    // Clear the board now and then, so new riders keep coming.
    if (f % 600 === 599) fs.state.fares.length = 0;
  }
  return { santas, ordinary };
};
const snowyRun = playSanta(true);
check('Santa turns up once on a snow day, at 3x and with no "!"', snowyRun.santas === 1, `${snowyRun.santas} Santas, ${snowyRun.ordinary} others`);
check('and never on a dry one', playSanta(false).santas === 0);

// --- The season ---------------------------------------------------------------------------------

// Story's Snow Day, by the week's save and the mode; never by the date.
const store = (mode, day) => ({ getItem: (k) => (k === 'simtaxi.mode' ? mode : JSON.stringify({ day, bank: 0, weeks: 0 })) });
const sunday = DAYS.findIndex((d) => d.key === 'sun');
check('Sunday is the Snow Day and no other day is', DAYS.every((d, i) => Boolean(d.snow) === (i === sunday)));
const kept = (q = '') => `?story=classic${q}`;
check('it snows on a Story Sunday', snowDayAtBoot(kept(), store('story', sunday)) && snowDayAtBoot('?day=sun', store('arcade', 0)));
check('and not on Saturday, in Arcade, or with the week off', !snowDayAtBoot(kept(), store('story', sunday - 1))
  && !snowDayAtBoot(kept(), store('arcade', sunday)) && !snowDayAtBoot(kept('&days=classic'), store('story', sunday))
  && !snowDayAtBoot('?day=reset', store('story', sunday)));
check('Play is Arcade whatever was picked last, until ?story=classic', modeAtBoot('', store('story', sunday)) === 'arcade'
  && !snowDayAtBoot('', store('story', sunday)) && modeAtBoot(kept(), store('story', 0)) === 'story'
  && modeAtBoot(kept(), store('arcade', 0)) === 'arcade' && modeAtBoot('?day=mon', store('arcade', 0)) === 'story');

// --- The weather turning (game/weather.js) -------------------------------------------------------

{
  const { createWeatherTurn, coverAt, KINDS, NEXT, SPREAD, RATE, MELT, COVER_MAX, FAST, SPELL_MIN, SPELL_MAX, SNOW_MIN, SNOW_MAX, LAID } =
    await import('../src/game/weather.js');
  const { createSquall, CROSS, GAP } = await import('../src/game/squall.js');
  check('every kind\'s next roll is a whole set of odds', KINDS.every((k) => NEXT[k].length === 3
    && Math.abs(NEXT[k].reduce((a, b) => a + b, 0) - 1) < 1e-9));
  // The first roll: an even third each off the first draw.
  const rolled = (v) => createWeatherTurn({ pick: () => v }).state.kind;
  check('the first roll gives sun, squall and snow', rolled(0.1) === 'sun' && rolled(0.5) === 'squall' && rolled(0.9) === 'snow');
  check('a pinned kind wins the first roll', createWeatherTurn({ pick: () => 0.1, kind: 'snow' }).state.kind === 'snow');
  // Before the pedals nothing closes the squall or lays snow, whatever was rolled: Story never starts the clock.
  const idle = createWeatherTurn({ kind: 'snow' });
  idle.update(600);
  check('the weather clock waits for the pedals and touches nothing until then', idle.state.clock === 0
    && !idle.state.closed && idle.state.depth === 0);
  // A run plays out as a chain: spells of SPELL_MIN..SPELL_MAX, every kind turning up, changes and
  // repeats both, the squall closed exactly when the spell is not a squall.
  const chain = createWeatherTurn({ pick: (() => { let k = 7; return () => { k = (k * 16807) % 2147483647; return k / 2147483647; }; })() });
  chain.begin();
  const seen = new Set();
  let spells = 0;
  let changes = 0;
  let repeats = 0;
  let until = chain.state.until;
  let last = chain.state.kind;
  let lengthsOk = true;
  let closedOk = true;
  for (let k = 0; k < 20 * 3600; k++) {
    chain.update(0.5);
    if (chain.state.closed !== (chain.state.kind !== 'squall')) closedOk = false;
    seen.add(chain.state.kind);
    if (chain.state.until !== until) {
      const left = chain.state.until - chain.state.clock;
      const [min, max] = chain.state.kind === 'snow' ? [SNOW_MIN, SNOW_MAX] : [SPELL_MIN, SPELL_MAX];
      if (left < min - 0.5 || left > max) lengthsOk = false;
      spells += 1;
      if (chain.state.kind !== last) changes += 1;
      else repeats += 1;
      until = chain.state.until;
      last = chain.state.kind;
    }
  }
  check('a long run sees every kind, with changes and repeats', seen.size === 3 && changes > 10 && repeats > 10,
    `${spells} spells, ${changes} changes, ${repeats} repeats`);
  check('spells last their rolled length', lengthsOk);
  check('the squall is closed whenever the spell is not a squall', closedOk);
  // Squall spells are counted on the way in, for main.js to restart the squall's clock.
  const draws = [0.5, 0.5, 0.0, 0.0, 0.0, 0.5, 0.5, 0.5];
  let at = 0;
  const opens = createWeatherTurn({ pick: () => draws[at++ % draws.length] });
  check('a squall spell is counted as it begins', opens.state.kind === 'squall' && opens.state.opened === 1);
  // Snow: spreads from a corner, deepest at the start, melts back when it moves on.
  const turn = createWeatherTurn({ pick: () => 0, kind: 'snow' });
  turn.begin();
  const f = turn.front;
  turn.seek(30);
  const here = turn.coverAt(f.x, f.z);
  const edge = SPREAD * (30 + LAID / RATE);
  check('the snow starts where it starts and spreads out from there', Math.abs(turn.state.depth - LAID - RATE * 30) < 1e-6
    && turn.coverAt(f.x + edge * 0.5, f.z) > 0 && turn.coverAt(f.x + edge + 2, f.z) === 0,
    `${here.toFixed(2)} at the start, edge ${edge} out`);
  check('deepest where it started, shallowing toward the edge',
    turn.coverAt(f.x + 10, f.z) < here && turn.coverAt(f.x + 20, f.z) < turn.coverAt(f.x + 10, f.z));
  check('it starts near a corner of the island', Math.abs(f.x) > 20 && Math.abs(f.z) > 20, `${f.x.toFixed(1)}, ${f.z.toFixed(1)}`);
  check('the cover caps', coverAt(f, 10, f.x, f.z) === COVER_MAX);
  check('the cover is the shader\'s line', Math.abs(coverAt(f, 0.8, f.x + 30, f.z) - (0.8 - (RATE / SPREAD) * 30)) < 1e-9);
  // pick() = 0 rolls sun after the snow: the flakes stop and the depth drains at MELT.
  turn.seek(turn.state.until + 1);
  const d0 = turn.state.depth;
  turn.update(10);
  check('when the snow moves on it melts back toward where it started', turn.state.kind === 'sun'
    && Math.abs(d0 - turn.state.depth - MELT * 10) < 1e-6, `${d0.toFixed(3)} → ${turn.state.depth.toFixed(3)}`);
  turn.update(600);
  check('and the flakes and sky go with it', turn.state.depth === 0 && turn.state.snow === 0);
  // Fast weather: the clock at FAST times.
  const quick = createWeatherTurn({ fast: () => true, kind: 'snow' });
  quick.begin();
  for (let k = 0; k < 100; k++) quick.update(0.1);
  check('fast weather runs the clock at FAST', Math.abs(quick.state.clock - 10 * FAST) < 1e-6, `${quick.state.clock.toFixed(1)}`);
  quick.reset();
  check('a new run is bare, clock stopped', quick.state.clock === 0 && !quick.state.running && quick.state.snow === 0
    && quick.state.depth === 0 && !quick.state.closed);

  // A closed squall finishes the crossing under way and starts no other.
  const sq = createSquall({ rng: () => 0.5 });
  sq.begin();
  sq.update(20 + CROSS / 2);
  const onMid = sq.cell.on;
  sq.close(true);
  sq.update(CROSS / 4);
  const stillOn = sq.cell.on;
  sq.update(CROSS / 2 + GAP + 10);
  check('a closed squall finishes its crossing and starts no other', onMid && stillOn && !sq.cell.on);
  sq.close(false);
  sq.update(CROSS + GAP);
  check('and opened again, the crossings resume', sq.cell.on);
  // Play again: back before the first cell with the clock stopped, then counting from begin().
  sq.close(true);
  sq.restart();
  sq.update(60);
  const quiet = !sq.cell.on && sq.state.clock === 0 && !sq.state.closed;
  sq.begin();
  sq.update(20 + CROSS / 2);
  check('a restarted squall waits for begin() and opens with its first crossing', quiet && sq.cell.on
    && sq.state.crossing === 0);

  // A held snow opens on bare ground with nothing falling, and takes its depth from outside.
  const held = createSnow({ held: true });
  held.update(1);
  check('a held snow opens bare and still', held.state.level === 0 && held.state.fall === 0
    && SNOW_UNIFORMS.uSnow.value.x === 0);
  held.state.level = 0.3;
  held.update(5);
  check('and takes its depth from outside', SNOW_UNIFORMS.uSnow.value.x === 0.3);
  held.reset();
  check('reset bares it again', SNOW_UNIFORMS.uSnow.value.x === 0);

  // The cover reads the spreading edge.
  setSnow(false);
  const lit = compile(propMaterial());
  check('the cover lies by distance from where the snow started', lit.shader.fragmentShader
    .includes('uSnow.x - uSnowFront.z * length(w.xz - uSnowFront.xy)')
    && lit.shader.uniforms.uSnowFront === SNOW_UNIFORMS.uSnowFront);
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
