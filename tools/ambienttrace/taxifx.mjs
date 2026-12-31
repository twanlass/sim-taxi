// main.js's taxi trail glue (`layRubber`, `stampRearRubber`/`stampAllRubber`, `freeWallSparks`,
// `wetTyres`, `pondSplash`, `kickDust`, and the effects of `traffic.onTaxiLand`) driving the real
// skid marks, dust, spray and sparks at the web's seeds, from a scripted taxi.
//
// main.js boots a page and cannot be imported, so the glue is cut out of its source text here
// (each cut asserts its anchors) and evaluated against stand-ins for what it closes over. Nothing
// is retyped: if main.js changes, this trace runs the change.
//
// The taxi is a timeline of the fields the glue reads, one row a frame, written to
// `taxifx.in.json` for the Swift side to replay on a real `Car`: cruising, boosting, braking to a
// stop, a boosted corner, a pass, a free drift (with its buzz), a slide, a U-turn flick, wall hits
// (a bump, a scrape stream, in reverse, a tree, the map's edge, on a kerb), a spin U-turn, a kicked
// drift and its carry, a Loco launch and a fishtail, a wet road coming and going, the pond (fast,
// slow, not in free driving, staged), and landings small, big and off the bridge.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { planTrades } from '../../src/city/blockswaps.js';
import { createSkidMarks, createTyreTrail } from '../../src/game/skidmarks.js';
import { createDust, DUST_ROAD_Y } from '../../src/game/dust.js';
import { createSpray } from '../../src/game/spray.js';
import { createSparks } from '../../src/game/sparks.js';
import { PALETTE, color as paletteColor } from '../../src/palette.js';
import { createProps } from '../../src/city/props.js';
import { createBuildings } from '../../src/city/buildings.js';
import { pondDist, POND_WATER_Y } from '../../src/city/pond.js';
import { deckHeightAt } from '../../src/city/river.js';
import {
  TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK, TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK,
} from '../../src/geometry/taxi.js';
import { laysPassRubber, driftHolds, boostCruise, SPEED, ROAD_Y, FISHTAIL_TIME } from '../../src/sim/traffic.js';

const main = readFileSync(fileURLToPath(new URL('../../src/main.js', import.meta.url)), 'utf8');
/** main.js from the line starting `from` up to (not including) the line starting `to`. */
function cut(from, to) {
  const a = main.indexOf(`\n${from}`);
  if (a === -1 || main.indexOf(`\n${from}`, a + 1) !== -1) throw new Error(`taxifx: main.js anchor not unique: ${from}`);
  const b = main.indexOf(`\n${to}`, a);
  if (b === -1) throw new Error(`taxifx: main.js anchor missing: ${to}`);
  return main.slice(a + 1, b);
}

export default function run(t) {
  const layout = planTrades(createLayout(makeRng(t.SEED)), t.SEED);
  createBuildings(makeRng(t.SEED + 22), layout);
  const props = createProps(makeRng(t.SEED + 33), layout);
  const scene = new THREE.Scene();
  const skids = createSkidMarks(scene);
  const wetTracks = createSkidMarks(scene, { tint: paletteColor('wetTrack'), max: 512, life: 2.8, alpha: 0.5, width: 0.55, name: 'wet-tracks' });
  const dust = createDust(scene, null, makeRng(t.SEED + 77));
  const spray = createSpray(scene, makeRng(t.SEED + 78));
  const sparks = createSparks(scene, makeRng(t.RUN + 134));

  // ---- the glue, from main.js ----
  const car = {};
  let events = [];
  const world = { wet: 0, free: true };
  const deps = {
    THREE, Math, Boolean, URLSearchParams, PALETTE, paletteColor,
    window: { location: { search: '' } },
    document: { body: { classList: { contains: () => true } } },   // `fuel-bottomless`: the default
    traffic: { taxi: car, onTaxiLand: (fn) => { deps.onLand = fn; } },
    freeDrive: { active: () => world.free },
    sfx: { play: (name, o = {}) => events.push(['sfx', name, o.gain ?? null, o.rate ?? null]) },
    haptic: (name) => events.push(['haptic', name]),
    controller: { kickShake: (amount) => events.push(['shake', amount]) },
    blast: { shock: (x, z, o) => events.push(['shock', x, z, o.y, o.yaw, o.speed]) },
    getWetTyres: () => ({ spray: true, tracks: true }),            // util/shot.js with no `?wet`
    squall: { wetAt: () => world.wet }, storm: null, stormWet: 0,
    props, frozenPond: null, pondDist, POND_WATER_Y, deckHeightAt,
    skids, wetTracks, dust, spray, sparks, createTyreTrail,
    laysPassRubber, driftHolds, boostCruise, SPEED, ROAD_Y, DUST_ROAD_Y, FISHTAIL_TIME,
    TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK, TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK,
    BUMP_SHAKE: 0.35, BUMP_SHAKE_PER_UNIT: 0.03, BRAKE_SKID_V: 2.5,
    // The callback's game half, which the effects do not depend on.
    routeTo: () => {}, fares: { state: { gameOver: false } }, landCombo: () => {}, bigAirFuel: false,
    crushOwed: false, pileupOwed: 0, flyEnergyToBoost: () => {},
  };
  for (const [name, value] of [['BUMP_SHAKE', 0.35], ['BUMP_SHAKE_PER_UNIT', 0.03], ['BRAKE_SKID_V', 2.5]]) {
    if (!new RegExp(`\\nconst ${name} = ${String(value).replace('.', '\\.')};`).test(main)) throw new Error(`taxifx: main.js ${name} is no longer ${value}`);
  }
  const source = [
    cut('let lastSkidAt = 0;', '/**\n * Cash out of the back of a boosting getaway.'),
    cut('traffic.onTaxiLand(({ x, z, yaw, v, deck, big, kind }) => {', "// Aim the next fare's drop-off at one end of the closed street."),
    `return {
      layRubber, wetTyres, pondSplash, kickDust, stampRearRubber, stampAllRubber,
      launch: (c) => { stampRearRubber(c); launchSkidT = LAUNCH_SKID_TIME; },
      fishtail: (c) => { haptic('snap'); sfx?.play('skid'); stampRearRubber(c); launchSkidT = Math.max(launchSkidT, FISHTAIL_TIME); },
      state: () => ({ lastSkidAt, launchSkidT, wasSliding, freeDriftWas, freeUturnWas, freeDriftBuzz, freeSparkOwed,
        lastDustAt, roadWet, tyreWet, lastSprayAt, lastTrackAt, lastTyreAt, inPond, lastPondAt, spinTrail: spinTrail.active }),
    };`,
  ].join('\n');
  // eslint-disable-next-line no-new-func
  const glue = new Function('deps', `with (deps) {\n${source}\n}`)(deps);
  // `kickLocoMode`'s rubber and the race's fishtail are the two places outside the cut that touch its
  // state (`launch` and `fishtail` above repeat their two lines): check main.js still reads so.
  if (!/\n  stampRearRubber\(car\);\n  launchSkidT = LAUNCH_SKID_TIME;\n}/.test(main)) throw new Error('taxifx: kickLocoMode no longer stamps as traced');
  if (!main.includes("haptic('snap');\n    sfx?.play('skid');\n    stampRearRubber(car);\n    launchSkidT = Math.max(launchSkidT, FISHTAIL_TIME);")) throw new Error('taxifx: the fishtail no longer stamps as traced');

  // ---- the timeline ----
  const pond = props.pond;
  const FRAMES = 4500;
  const rows = [];
  const at = { x: -40, z: 30, yaw: 0.3, v: 8, travelled: 0 };
  const within = (f, a, b) => f >= a && f < b;
  for (let f = 0; f <= FRAMES; f++) {
    const dt = within(f, 1500, 1560) ? t.DT * 0.4 : t.DT;
    const row = {
      dt, boost: false, braking: false, state: 'drive', d: 0, dOut: 0, turnT: 0, turnLen: 1, leadIn: 0, passSlope: 0,
      staged: false, freeDrift: false, freeSlip: 0, freeUturn: false, freeWallHit: 0, contact: null, kerbLift: 0,
      uturn: null, sp: false, kicked: false, phase: null, wet: 0, free: true, land: null, launch: false, fishtail: false,
    };
    let v = 8;
    let turn = 0.002;
    if (within(f, 120, 360)) { row.boost = true; v = 20; }                                      // boosting: dust
    if (within(f, 360, 480)) { row.braking = true; v = Math.max(0, 20 - (f - 360) * 0.2); }     // braking to a stop
    if (within(f, 540, 660)) {                                                                  // a boosted corner
      row.boost = true; v = 16; row.state = 'turn'; row.dOut = f < 600 ? 1 : 0; row.turnT = (f - 540) / 50; row.turnLen = 9; row.leadIn = 3.4; turn = 0.02;
    }
    if (within(f, 700, 760)) { row.boost = true; v = 18; row.passSlope = f < 730 ? 0.3 : -0.25; }  // the pass's swap
    if (within(f, 800, 980)) { row.freeDrift = true; row.freeSlip = 4; v = 14; turn = 0.03; }      // a free drift
    if (within(f, 1000, 1060)) { row.freeSlip = -3; v = 12; }                                      // a slide, no drift
    if (within(f, 1080, 1085)) row.freeUturn = true;                                              // the U-turn flick
    if (f === 1130) { row.freeWallHit = 9; row.contact = { x: at.x + 1, z: at.z - 1, nx: 0, nz: 1, kind: 'wall', along: 10 }; }
    if (f === 1150) { row.freeWallHit = 3; row.contact = { x: at.x + 1, z: at.z - 1, nx: -1, nz: 0, kind: 'wall', along: 1 }; }
    if (within(f, 1160, 1260)) { row.contact = { x: at.x + 0.9, z: at.z - 0.9, nx: 0.6, nz: 0.8, kind: 'wall', along: 3 + (f - 1160) * 0.15 }; v = 10; row.kerbLift = f > 1220 ? 0.35 : 0; }
    if (within(f, 1270, 1310)) { row.contact = { x: at.x, z: at.z + 1, nx: 0, nz: -1, kind: 'car', along: 8 }; v = -5; }    // scraping in reverse
    if (f === 1330) { row.freeWallHit = 8; row.contact = { x: at.x, z: at.z, nx: 1, nz: 0, kind: 'tree', along: 9 }; }
    if (f === 1335) { row.freeWallHit = 4; row.contact = { x: at.x, z: at.z, nx: 1, nz: 0, kind: 'tree', along: 9 }; }
    if (f === 1340) { row.freeWallHit = 8; row.contact = { x: at.x, z: at.z, nx: 1, nz: 0, kind: 'edge', along: 9 }; }
    if (f === 1345) { row.freeWallHit = 8; row.free = false; row.contact = { x: at.x, z: at.z, nx: 1, nz: 0, kind: 'wall', along: 9 }; }
    if (within(f, 1400, 1490)) { row.uturn = 'spin'; row.sp = true; v = 9; turn = 0.035; row.braking = f > 1440; }   // the handbrake spin
    if (within(f, 1500, 1530)) { row.uturn = 'plain'; row.sp = true; v = 6; turn = 0.03; }                           // a sliding plain U-turn
    if (within(f, 1600, 1720)) { row.boost = true; row.kicked = true; row.phase = f < 1680 ? 'slide' : 'carry'; v = 19; turn = 0.025; }
    if (f === 1800) row.launch = true;                                                           // a standing Loco launch
    if (within(f, 1800, 1900)) { row.boost = true; v = Math.min(20, (f - 1800) * 0.4); }
    if (f === 1960) row.fishtail = true;
    if (within(f, 1960, 2040)) { row.boost = true; v = 12; }
    if (within(f, 2100, 2700)) {                                                                 // the squall passing over
      row.wet = Math.max(0, Math.min(1, 1.6 * Math.sin(((f - 2100) / 600) * Math.PI)));
      v = 6 + ((f - 2100) % 200) * 0.14; row.boost = f % 200 > 150; row.braking = within(f, 2400, 2420);
    }
    if (within(f, 2700, 2900)) { v = f < 2860 ? 15 : 0.3; row.boost = f < 2760; }                // drying treads, then dust again
    // The pond: lined up to cross it along x, at three speeds, then not in free driving, then staged.
    for (const [from, speed, free, staged] of [[3000, 12, true, false], [3250, 3, true, false], [3500, 0.6, true, false], [3750, 12, false, false], [3950, 12, true, true]]) {
      if (f === from) { at.x = pond.x - (pond.hx ?? pond.r) - 5; at.z = pond.z + 0.3; at.yaw = 0; }
      if (within(f, from, from + (speed < 1 ? 240 : 200))) { v = speed; turn = 0; row.free = free; row.staged = staged; }
    }
    if (within(f, 3620, 3680)) v = 9;                                                            // the slow pass speeds up inside
    if (f === 4200) row.land = { v: 9, deck: 0, big: false, kind: 'hop' };
    if (f === 4230) row.land = { v: 17, deck: 1.2, big: false, kind: 'arch' };
    if (f === 4260) row.land = { v: 30, deck: 0, big: true, kind: 'launch' };
    if (f === 4320) row.land = { v: 34, deck: 2.1, big: true, kind: 'bridge' };
    if (f === 4380) row.land = { v: 4, deck: 0.35, big: false, kind: 'hop' };
    at.yaw += turn;
    at.x += Math.cos(at.yaw) * v * dt;
    at.z += -Math.sin(at.yaw) * v * dt;
    at.travelled += Math.abs(v) * dt;
    at.v = v;
    rows.push({ ...row, x: at.x, z: at.z, yaw: at.yaw, v, travelled: at.travelled });
  }
  t.input({ rows });

  t.seedRandom(11);
  for (let f = 0; f <= FRAMES; f++) {
    const r = rows[f];
    Object.assign(car, {
      x: r.x, z: r.z, yaw: r.yaw, v: r.v, travelled: r.travelled, boost: r.boost, braking: r.braking, state: r.state, d: r.d, dOut: r.dOut,
      turnT: r.turnT, turnLen: r.turnLen, leadIn: r.leadIn, passSlope: r.passSlope, staged: r.staged, freeDrift: r.freeDrift, freeSlip: r.freeSlip,
      freeUturn: r.freeUturn, freeWallHit: r.freeWallHit, freeContact: r.contact, kerbLift: r.kerbLift,
      uturn: r.uturn ? { kind: r.uturn === 'spin' ? 'spin' : undefined, sp: r.sp ? {} : null } : null,
      drift: r.kicked ? { kicked: true, phase: r.phase } : null,
    });
    world.wet = r.wet;
    world.free = r.free;
    // main.js's tick order: the effects advance (L9372–9394), the sim and its events, then the glue (L10265).
    skids.update(r.dt); wetTracks.update(r.dt); dust.update(r.dt); spray.update(r.dt); sparks.update(r.dt);
    if (r.land) deps.onLand({ x: r.x, z: r.z, yaw: r.yaw, v: r.land.v, deck: r.land.deck, big: r.land.big, kind: r.land.kind });
    if (r.launch) glue.launch(car);
    if (r.fishtail) glue.fishtail(car);
    glue.layRubber(r.dt);
    glue.wetTyres(r.dt);
    glue.pondSplash();
    glue.kickDust();
    if (f % 5 === 0) {
      const sum = (a) => { let s = 0; let m = 0; for (let k = 0; k < a.length; k++) { s += a[k]; m += Math.abs(a[k]); } return [s, m]; };
      const marks = (m) => ({ positions: m.mesh.geometry.attributes.position.array, colors: m.mesh.geometry.attributes.color.array });
      const full = f % 150 === 0;
      t.emit(f, { ...glue.state(), events, live: [skids.live(), wetTracks.live(), spray.live(), sparks.live()] }, full
        ? { skids: marks(skids), wetTracks: marks(wetTracks), dust: t.pool(dust.mesh), spray: t.pool(spray.mesh), sparks: t.pool(sparks.mesh) }
        : {
          skids: [sum(marks(skids).positions), sum(marks(skids).colors)], wetTracks: [sum(marks(wetTracks).positions), sum(marks(wetTracks).colors)],
          dust: [sum(dust.mesh.instanceMatrix.array), sum(dust.mesh.geometry.attributes.aAlpha.array)],
          spray: [sum(spray.mesh.instanceMatrix.array), sum(spray.mesh.geometry.attributes.aAlpha.array)],
          sparks: [sum(sparks.mesh.instanceMatrix.array), sum(sparks.mesh.geometry.attributes.aAlpha.array)],
        });
      events = [];
    }
  }
}
