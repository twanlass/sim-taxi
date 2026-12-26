/**
 * The web side of the weather port's parity trace: scripted days through the game's own weather
 * modules (game/weather.js, squall.js, lightning.js, rain.js, snow.js, daylight.js, plow.js,
 * rink.js, holidaylights.js) and main.js's `applyWeather`, with every look value they write
 * printed as `name=value` pairs, one line a sample. `native/RocketRides/tools/weathertrace/`
 * runs the same days through the Swift port, and `--diff` compares the two.
 *
 *   node tools/weathertrace.mjs <scenario>            > web.txt
 *   native/RocketRides/build/weather/weathertrace <scenario> > native.txt
 *   node tools/weathertrace.mjs --diff web.txt native.txt [tolerance, default 1e-9]
 *   node tools/weathertrace.mjs --all                 # builds nothing: runs every scenario both sides and diffs
 *
 * main.js cannot be imported headless, so its weather glue is transcribed below, each function
 * under its own name with its main.js line. Everything it calls is the real module.
 */
import './classicpeople.mjs';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const SCENARIOS = [
  { name: 'story', runSeed: 9002, mode: 'story', seconds: 230 },
  { name: 'arcade-a', runSeed: 11, mode: 'arcade', seconds: 300 },
  { name: 'arcade-b', runSeed: 12, mode: 'arcade', seconds: 300 },
  { name: 'arcade-c', runSeed: 14, mode: 'arcade', seconds: 300, resetAt: 200 },
  { name: 'arcade-fast', runSeed: 4242, mode: 'arcade', seconds: 260, fast: true },
  { name: 'snowday', runSeed: 77, mode: 'snowday', seconds: 150 },
  // A dry Story day in December (main.js `holiday`, util/shot.js `getHoliday`): the squall's weather
  // with the holiday lights twinkling over it.
  { name: 'holiday', runSeed: 9003, mode: 'story', seconds: 120, holiday: true },
];

// --- The diff -------------------------------------------------------------------------------

function parse(file) {
  return readFileSync(file, 'utf8').trim().split('\n').map((l) => new Map(l.split(' ').map((p) => {
    const at = p.indexOf('=');
    const raw = p.slice(at + 1);
    return [p.slice(0, at), raw === 'inf' ? Infinity : raw === '-inf' ? -Infinity : Number(raw)];
  })));
}
function diff(aFile, bFile, tol = 1e-9, quiet = false) {
  const a = parse(aFile);
  const b = parse(bFile);
  let worst = 0;
  let worstAt = '';
  let bad = 0;
  const perKey = new Map();
  if (a.length !== b.length) { console.log(`FAIL  ${a.length} samples against ${b.length}`); return { ok: false, worst: Infinity }; }
  for (let i = 0; i < a.length; i++) {
    if (a[i].size !== b[i].size) { bad += 1; console.log(`FAIL  sample ${i}: ${a[i].size} values against ${b[i].size}`); }
    for (const [k, v] of a[i]) {
      const w = b[i].get(k);
      const d = v === w ? 0 : Math.abs(v - w);
      const e = Number.isNaN(d) || w === undefined ? Infinity : d;
      if (e > (perKey.get(k) ?? 0)) perKey.set(k, e);
      if (e > worst) { worst = e; worstAt = `${k} at sample ${i} (frame ${a[i].get('frame')}): ${v} against ${w}`; }
      if (e > tol) bad += 1;
    }
  }
  const keys = a[0].size;
  if (!quiet) for (const [k, e] of [...perKey].sort((x, y) => y[1] - x[1]).slice(0, 6)) console.log(`      ${k}: ${e}`);
  console.log(`${bad ? 'FAIL' : 'ok  '}  ${a.length} samples x ${keys} values, max diff ${worst}${worst ? ` — ${worstAt}` : ''}`);
  return { ok: !bad, worst };
}

if (process.argv[2] === '--diff') {
  process.exit(diff(process.argv[3], process.argv[4], Number(process.argv[5] ?? 1e-9)).ok ? 0 : 1);
}
if (process.argv[2] === '--all') {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const native = `${here}../native/RocketRides/build/weather/weathertrace`;
  const dir = `${here}../native/RocketRides/build/weather`;
  let ok = true;
  for (const { name } of SCENARIOS) {
    const web = execFileSync(process.execPath, [fileURLToPath(import.meta.url), name], { maxBuffer: 1 << 30 });
    const nat = execFileSync(native, [name], { maxBuffer: 1 << 30 });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(`${dir}/${name}.web.txt`, web);
    writeFileSync(`${dir}/${name}.native.txt`, nat);
    process.stdout.write(`${name.padEnd(12)} `);
    ok = diff(`${dir}/${name}.web.txt`, `${dir}/${name}.native.txt`, 1e-9, true).ok && ok;
  }
  process.exit(ok ? 0 : 1);
}

// --- The trace ------------------------------------------------------------------------------

const sc = SCENARIOS.find((s) => s.name === (process.argv[2] ?? 'story'));
if (!sc) { console.error(`scenarios: ${SCENARIOS.map((s) => s.name).join(' ')}`); process.exit(1); }

globalThis.window ??= { location: { search: '' } };
globalThis.location ??= globalThis.window.location;

const { makeRng } = await import('../src/util/rng.js');
const { createSquall, RAMP, CELL_EDGE } = await import('../src/game/squall.js');
const { createWeatherTurn, KINDS, RATE: SNOW_RATE, SPREAD: SNOW_SPREAD, COVER_MAX: SNOW_COVER_MAX } = await import('../src/game/weather.js');
const { createSnow, GRIP: SNOW_GRIP, SNOW_DARK, SNOW_HAZE } = await import('../src/game/snow.js');
const { createRain, GRIP } = await import('../src/game/rain.js');
const { createLightning } = await import('../src/game/lightning.js');
const { createDaylight, DAY_SECONDS } = await import('../src/game/daylight.js');
const { HAZE_TOP, setHazeTop } = await import('../src/game/scene.js');
const { cloudTint } = await import('../src/game/clouds.js');
const { edgeFogUniform, edgeFogSun } = await import('../src/game/edgefog.js');
const { CLOUD_UNIFORMS, SNOW_UNIFORMS, GLOSS_UNIFORMS, setLampSnow, lampOverSnow, setSnow } = await import('../src/util/geo.js');
const { setCityLights } = await import('../src/game/citylights.js');
const { setGrip, roadGrip, setSlip, setRunningLights, setRunningLightsAt, runningLightsAt } = await import('../src/sim/traffic.js');
const { VIEW_DIR, DISTANCE } = await import('../src/game/camera.js');
const { createPlow, PLOWED } = await import('../src/game/plow.js');
const { createRink } = await import('../src/game/rink.js');
const { rinkSurface } = await import('../src/city/pond.js');
const { createHolidayLights } = await import('../src/game/holidaylights.js');

const DT = 1 / 30;
const EVERY = 10;
const ASPECT = 852 / 393;
const VIEW_H = 393;
const HALF_H = 36;

const runSeed = sc.runSeed;
const snowDay = sc.mode === 'snowday';
setSnow(snowDay, { always: true });                       // game/renderpath.js L90

// main.js L585-661: the weather's objects.
const renderer = {
  getPixelRatio: () => 2, extensions: { has: () => true }, getMRT: () => null,
  getDrawingBufferSize: (v) => v.set(1704, 786),
};
const scene = new THREE.Scene();
const squallRng = makeRng(runSeed + 733);
const squall = snowDay ? null : createSquall({ pin: null, rng: () => squallRng.next(), ramp: RAMP });
const weatherRng = makeRng(runSeed + 367);
const weatherTurn = squall ? createWeatherTurn({ fast: () => Boolean(sc.fast), pick: () => weatherRng.next(), kind: null }) : null;
const snow = snowDay ? createSnow({ pin: null, clear: true }) : weatherTurn ? createSnow({ held: true, clear: true }) : null;
const rain = createRain(renderer, { enabled: Boolean(squall), mood: undefined, crt: null });
if (squall) {
  rain.attachSquall(squall, { sunRays: true });
  setRunningLightsAt((x, z) => THREE.MathUtils.smoothstep(squall.lightAt(x, z), 0.3, 0.6));
} else setRunningLightsAt(null);
rain.addTo?.(scene);                                     // main.js L661
const sun = new THREE.DirectionalLight();
const hemi = new THREE.HemisphereLight();
const sky = { uniforms: { topColor: { value: new THREE.Color() }, bottomColor: { value: new THREE.Color() } } };
const fog = new THREE.Fog(0, 1, 2);
const clouds = { tint: new THREE.Color(), setLight(top, bottom) { cloudTint(top, bottom, this.tint); } };
const lightning = squall ? createLightning({ squall, rng: makeRng(runSeed + 739), scene }) : null;

// main.js L844-850.
const daylight = createDaylight({ sun, hemi, sky, fog, clouds });
daylight.setDayLength(DAY_SECONDS);
daylight.setCycling(false);
if (rain.grade) daylight.setGrade(rain.grade);
if (snowDay) daylight.setGrade(snow.grade);
else if (weatherTurn) daylight.setGrade((look) => { rain.grade?.(look); snow.grade(look, weatherTurn.state.snow); });

// What main.js hands to things this trace has no use for: recorded instead.
let taxiHeadlightsLevel = 0;
const setTaxiHeadlights = (level) => { taxiHeadlightsLevel = level; };   // main.js L866, before the depot's dimming
let litLevel = 1;
let litTime = 0;
const cityLights = (level, dt) => { litLevel = level; litTime += dt; setCityLights(level, dt); };
let slipArg = 0;
const slip = (v) => { slipArg = Math.max(0, Math.min(1, Number(v) || 0)); setSlip(v); };
let snowBandOn = snowDay;                                               // `snowBand(snowDay)`, main.js L4530
const snowBand = (v) => { snowBandOn = v; };
let runningLevel = 0;
let taxiNow = null;
let snowCamera = null;
let snowTracks = null;
let taxiPlowed = () => false;
// Bulbs on a few tree crowns, so the two twinkling meshes exist to be read.
const holidayLights = snowDay || sc.holiday ? createHolidayLights({
  decks: [], tree: null,
  crowns: Array.from({ length: 24 }, (_, i) => ({ x: i * 3.7, y: 3, z: i * 2.3 - 20, r: 1.2, tx: i * 3.7, tz: i * 2.3 - 20 })),
}) : null;
const viewport = { height: () => VIEW_H };

// main.js L903.
let squallPresence = 0;
const SQUALL_NEAR = 60;
function squallNearness(cell, c) {
  if (!cell.on) return 0;
  const d = Math.hypot(cell.x - c.x, cell.z - c.z);
  const far = cell.r * 1.18 + CELL_EDGE * squall.ramp.shadeOut + SQUALL_NEAR;
  return cell.strength * (1 - THREE.MathUtils.smoothstep(d, cell.r, far));
}
const SQUALL_GREY = 0.2;
const LENS_WET = 0.5;
const LENS_DRY_SQUALL = 5;
const LENS_REACH = 15;

// main.js L918.
function applySquall(dt) {
  squall.update(dt);
  if (lightning) CLOUD_UNIFORMS.uCellFlash.value = lightning.update(dt, snowCamera).flash;
  const turn = weatherTurn ? turnWeather(dt) : null;
  const { cell } = squall;
  const presence = squallNearness(cell, rain.centre);
  squallPresence += (presence - squallPresence) * Math.min(1, dt / 4);
  const c = taxiNow?.() ?? rain.centre;
  rain.setWeather({
    dark: SQUALL_GREY * squallPresence,
    rain: cell.on ? 1 : 0,
    wet: squall.state.maxWet,
    lens: squall.rainNear(c.x, c.z, LENS_REACH),
    lensWet: LENS_WET,
    lensDry: LENS_DRY_SQUALL,
  }, dt);
  if (taxiNow) {
    const t = taxiNow();
    setGrip(Math.min(THREE.MathUtils.lerp(1, GRIP, squall.wetAt(t.x, t.z)), turn?.grip ?? 1));
    setTaxiHeadlights(Math.max(runningLightsAt(t.x, t.z), turn?.lights ?? 0));
  }
  runningLevel = turn?.lights ?? 0;
  setRunningLights(runningLevel);
  cityLights(turn ? SNOW_DARK * turn.snow : 0, dt);
  setHazeTop(fog, THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(HAZE_TOP, rain.mood.haze, SQUALL_GREY * squallPresence), SNOW_HAZE, turn?.snow ?? 0));
  daylight.apply();
  rain.setSunDir(sun.position);
  rain.setSunRays(THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6));
}

// main.js L963.
const turnOut = { grip: 1, lights: 0, snow: 0 };
let squallOpened = 0;
function turnWeather(dt) {
  const w = weatherTurn.update(dt);
  if (w.running && w.opened !== squallOpened) {
    squallOpened = w.opened;
    squall.restart();
    squall.begin();
  }
  squall.close(w.closed);
  snow.state.level = w.depth;
  snow.state.fallScale = w.snow;
  SNOW_UNIFORMS.uSnowFront.value.set(w.front.x, w.front.z, SNOW_RATE / SNOW_SPREAD, SNOW_COVER_MAX);
  if (w.depth > 0) snowTracks?.();
  snow.update(dt, snowCamera, THREE.MathUtils.clamp(0.35 + 0.5 * hemi.intensity + 0.1 * sun.intensity, 0.35, 1),
    taxiNow?.(), viewport.height());
  const t = taxiNow?.();
  const deep = t ? Math.min(1, weatherTurn.coverAt(t.x, t.z)) : 0;
  const plowed = deep > 0 && taxiPlowed();
  slip(plowed ? 0 : deep);
  turnOut.grip = THREE.MathUtils.lerp(1, SNOW_GRIP, deep);
  turnOut.lights = THREE.MathUtils.smoothstep(SNOW_DARK * w.snow, 0.25, 0.42);
  turnOut.snow = w.snow;
  setLampSnow(w.snow);
  snowBand?.(w.snow > 0.5);
  return turnOut;
}

// main.js L994.
function beginWeatherTurn() {
  if (!weatherTurn || sc.mode !== 'arcade' || weatherTurn.state.running) return;
  weatherTurn.begin();
}

// main.js L1029.
function applySnow(dt) {
  snowTracks?.();
  holidayLights?.update(dt);
  slip(taxiPlowed() ? 0 : Math.min(1, snow.state.level));
  snow.update(dt, snowCamera, THREE.MathUtils.clamp(0.35 + 0.5 * hemi.intensity + 0.1 * sun.intensity, 0.35, 1),
    taxiNow?.(), viewport.height());
  const cover = Math.min(1, snow.state.level);
  setGrip(THREE.MathUtils.lerp(1, SNOW_GRIP, cover));
  runningLevel = THREE.MathUtils.smoothstep(SNOW_DARK, 0.25, 0.42);
  setRunningLights(runningLevel);
  setTaxiHeadlights(runningLevel);
  cityLights(SNOW_DARK, dt);
  setHazeTop(fog, SNOW_HAZE);
  daylight.apply();
}

// main.js L1047, and the first call at L1064.
function applyWeather(dt = 0) {
  if (!snowDay) holidayLights?.update(dt);
  if (snowDay) { applySnow(dt); return; }
  if (squall) applySquall(dt);
}
setGrip(1); setSlip(0); setRunningLights(0);
applyWeather();

// --- The scripted world ---------------------------------------------------------------------

const taxiAt = (t) => {
  const x = 44 * Math.sin(t * 0.05), z = 38 * Math.cos(t * 0.037 + 1);
  const vx = 44 * 0.05 * Math.cos(t * 0.05), vz = -38 * 0.037 * Math.sin(t * 0.037 + 1);
  return { x, z, yaw: Math.atan2(-vz, vx) };
};
const cars = [0, 1, 2, 3].map(() => ({ x: 0, z: 0, yaw: 0, isTruck: false, crashed: false, parked: false }));
cars[2].isTruck = true;
taxiNow = () => cars[0];
if (snow) snowTracks = () => snow.stamp(cars);                         // main.js L2287 (no car is ever airborne here)
if (snow) taxiPlowed = () => snow.trackAt(cars[0].x, cars[0].z) >= PLOWED;   // main.js L2841

const camera = new THREE.OrthographicCamera(-HALF_H * ASPECT, HALF_H * ASPECT, HALF_H, -HALF_H, 0.1, 1000);
camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
camera.updateProjectionMatrix();
snowCamera = camera;

// The plow (main.js L2828), with a scripted truck standing in for traffic's guest.
let puffCalls = 0;
let puffSum = 0;
const PLOW_COVER = 0.45;
const plow = snow ? createPlow({
  rng: makeRng(runSeed + 359),
  scene,
  traffic: { taxi: cars[0], enterGuest: () => cars[3], wearSkin: () => {}, retireGuest: () => {} },
  snow,
  spray: { add: (x, z, yaw, scale, _s, _c, _y, drift) => { puffCalls += 1; puffSum += x + 2 * z + 3 * yaw + 5 * scale + 7 * drift; }, update: () => {} },
  blocked: () => (weatherTurn !== null ? weatherTurn.coverAt(0, 0) : (snow?.state.level ?? 0)) < PLOW_COVER,
}) : null;

// The rink (main.js L1282). `ICE` is what the Swift side is handed; the pond is built to give it.
let rink = null;
let ice = null;
if (snowDay) {
  const pond = { shape: 'rink', x: 12, z: -30, hx: 6, hz: 4.5, rc: 2, bank: 0.4, r: 8 };
  ice = rinkSurface(pond);      // printed below: the Swift side is handed these numbers
  rink = createRink(scene, makeRng(runSeed + 353), pond, { watch: null });
}

// --- The run --------------------------------------------------------------------------------

const num = (v) => (v === Infinity ? 'inf' : v === -Infinity ? '-inf' : typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
let line = [];
const put = (name, v) => {
  if (v?.isColor) { put(`${name}.r`, v.r); put(`${name}.g`, v.g); put(`${name}.b`, v.b); return; }
  if (v?.isVector2) { put(`${name}.x`, v.x); put(`${name}.y`, v.y); return; }
  if (v?.isVector3) { put(`${name}.x`, v.x); put(`${name}.y`, v.y); put(`${name}.z`, v.z); return; }
  if (v?.isVector4) { put(`${name}.x`, v.x); put(`${name}.y`, v.y); put(`${name}.z`, v.z); put(`${name}.w`, v.w); return; }
  line.push(`${name}=${num(v)}`);
};

const Y_MIRROR = new THREE.Matrix4().makeScale(1, -1, 1);
const FLIP_X = new THREE.Matrix4().makeScale(-1, 1, 1);
const mirrorCam = new THREE.OrthographicCamera();
const clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.03);
const viewPlane = new THREE.Plane();

const out = [];
const frames = Math.round(sc.seconds / DT);
let t = 0;
let begun = false;
let prevTaxi = taxiAt(0);
const resetAt = sc.resetAt ?? -1;
for (let frame = 0; frame <= frames; frame++) {
  const taxi = taxiAt(t);
  Object.assign(cars[0], taxi);
  cars[1].x = -30 + 6 * (t % 10); cars[1].z = 20; cars[1].yaw = 0;
  cars[1].crashed = t >= 50 && t < 60;
  cars[2].x = 10; cars[2].z = 40 - 5 * (t % 16); cars[2].yaw = Math.PI / 2;
  cars[2].parked = t >= 20 && t < 24;
  cars[3].x = 40 * Math.cos(t * 0.11); cars[3].z = 30 * Math.sin(t * 0.11);
  cars[3].yaw = Math.atan2(-30 * 0.11 * Math.cos(t * 0.11), -40 * 0.11 * Math.sin(t * 0.11));
  cars[3].crashed = t >= 100 && t < 101;
  // The plow's route-finding is the road network's and is not traced: the truck always has a route.
  cars[3].route = [1];
  camera.position.set(taxi.x, 0, taxi.z).addScaledVector(VIEW_DIR, DISTANCE);
  camera.lookAt(taxi.x, 0, taxi.z);
  camera.updateMatrixWorld();

  // main.js L9477: the pedals arrive.
  if (!begun && t >= 2) { begun = true; squall?.begin(); beginWeatherTurn(); }
  // main.js L8834: a run played again in place.
  if (resetAt >= 0 && Math.abs(t - resetAt) < DT / 2) {
    if (weatherTurn) {
      weatherTurn.reset();
      squall.restart();
      lightning?.reset();
      squallOpened = 0;
      snow.reset();
      slip(0);
      setLampSnow(0);
      snowBand?.(false);
    }
    plow?.reset();
    begun = false;
  }
  if (resetAt >= 0 && !begun && t >= resetAt + 3) { begun = true; squall?.begin(); beginWeatherTurn(); }
  if (snow && t >= 90 && t < 100) snow.plow(prevTaxi.x, prevTaxi.z, taxi.x, taxi.z, 2.5);
  prevTaxi = taxi;

  rain.update(DT, camera);            // main.js L9408
  applyWeather(DT);                   // main.js L9409
  daylight.update(DT);                // main.js L9448
  plow?.update(DT);                   // main.js L9709
  cars[3].route = [1];
  rink?.update(DT);                   // main.js L9421
  t += DT;

  if (frame % EVERY !== 0) continue;
  line = [];
  put('frame', frame);
  put('sunPosition', sun.position); put('sunColor', sun.color); put('sunIntensity', sun.intensity);
  put('hemiSky', hemi.color); put('hemiGround', hemi.groundColor); put('hemiIntensity', hemi.intensity);
  put('skyTop', sky.uniforms.topColor.value); put('skyBottom', sky.uniforms.bottomColor.value);
  put('hazeColor', fog.color); put('hazeNear', fog.near); put('hazeFar', fog.far);
  put('edgeFogColor.r', edgeFogUniform.x); put('edgeFogColor.g', edgeFogUniform.y); put('edgeFogColor.b', edgeFogUniform.z);
  put('edgeFogSun.x', edgeFogSun.x); put('edgeFogSun.y', edgeFogSun.y); put('edgeFogSun.z', edgeFogSun.z);
  put('glossTop', GLOSS_UNIFORMS.uGlossTop.value); put('glossHorizon', GLOSS_UNIFORMS.uGlossHorizon.value);
  put('cloudTint', clouds.tint);
  put('litLevel', litLevel); put('litTime', litTime); put('lampOverSnow', lampOverSnow());
  put('taxiHeadlights', taxiHeadlightsLevel); put('runningLevel', runningLevel);
  put('grip', roadGrip()); put('slip', slipArg); put('snowBand', Boolean(snowBandOn));
  if (rain.enabled) {
    const C = CLOUD_UNIFORMS;
    put('uCloudCover', C.uCloudCover.value); put('uCloudFloor', C.uCloudFloor.value); put('uCloudTime', C.uCloudTime.value);
    put('uCloudScale', C.uCloudScale.value); put('uCloudDrift', C.uCloudDrift.value);
    put('uCell', C.uCell.value); put('uCellEdge', C.uCellEdge.value); put('uCellTime', C.uCellTime.value);
    put('uCellShape', C.uCellShape.value); put('uCellLight', C.uCellLight.value); put('uCellFlash', C.uCellFlash.value);
    const U = rain.uniforms;
    put('uRainWet', U.ground.uRainWet.value); put('uRainTime', U.ground.uRainTime.value); put('uRainGlint', U.ground.uRainGlint.value);
    put('uRainSheen', U.ground.uRainSheen.value); put('uRainGlintColor', U.ground.uRainGlintColor.value);
    put('uWetExtent', U.ground.uWetExtent.value);
    const S = U.streaks;
    put('streak.uTime', S.uTime.value); put('streak.uCentre', S.uCentre.value); put('streak.uBox', S.uBox.value);
    put('streak.uFall', S.uFall.value); put('streak.uLen', S.uLen.value); put('streak.uWidth', S.uWidth.value);
    put('streak.uColor', S.uColor.value); put('streak.uOpacity', S.uOpacity.value);
    put('streak.count', scene.getObjectByName('rain-streaks').geometry.instanceCount);
    const P = scene.getObjectByName('rain-splashes').material.uniforms;
    put('splash.uTime', P.uTime.value); put('splash.uCentre', P.uCentre.value); put('splash.uBox', P.uBox.value);
    put('splash.uY', P.uY.value); put('splash.uRate', P.uRate.value); put('splash.uLife', P.uLife.value);
    put('splash.uSize', P.uSize.value); put('splash.uPixelRatio', P.uPixelRatio.value);
    put('splash.uColor', P.uColor.value); put('splash.uDensity', P.uDensity.value);
    const H = U.shafts;
    put('shaft.uCentre', H.uCentre.value); put('shaft.uBox', H.uBox.value); put('shaft.uLen', H.uLen.value);
    put('shaft.uSunDir', H.uSunDir.value); put('shaft.uStrength', H.uStrength.value); put('shaft.uColor', H.uColor.value);
    const R = U.sunRays;
    put('ray.uLen', R.uLen.value); put('ray.uStrength', R.uStrength.value); put('ray.uCellDir', R.uCellDir.value);
    put('ray.uHalfSpan', R.uHalfSpan.value); put('ray.visible', scene.getObjectByName('rain-sunrays').visible);
    put('lens.uTime', U.lens.uTime.value); put('lens.uAmount', U.lens.uAmount.value);
    put('rain.dark', rain.weather.dark); put('rain.rain', rain.weather.rain); put('rain.wet', rain.weather.wet);
    put('rain.centre', rain.centre);
    // `renderReflection` (game/rain.js L437-455), the WebGPU branch, with three's own maths.
    mirrorCam.matrixWorld.multiplyMatrices(Y_MIRROR, camera.matrixWorld);
    mirrorCam.matrixWorldInverse.copy(mirrorCam.matrixWorld).invert();
    mirrorCam.projectionMatrix.multiplyMatrices(FLIP_X, camera.projectionMatrix);
    viewPlane.copy(clipPlane).applyMatrix4(mirrorCam.matrixWorldInverse);
    const e = mirrorCam.projectionMatrix.elements;
    const k = 1 / 1e3;
    e[2] = k * viewPlane.normal.x; e[6] = k * viewPlane.normal.y; e[10] = k * viewPlane.normal.z; e[14] = k * viewPlane.constant;
    let vs = 0;
    let ps = 0;
    for (let i = 0; i < 16; i++) { vs += mirrorCam.matrixWorldInverse.elements[i] * (i + 1); ps += e[i] * (i + 1); }
    put('mirror.view', vs); put('mirror.proj', ps);
  }
  if (squall) {
    const s = squall;
    put('squall.t', s.state.t); put('squall.clock', s.state.clock); put('squall.running', s.state.running);
    put('squall.crossing', s.state.crossing); put('squall.progress', s.state.progress); put('squall.maxWet', s.state.maxWet);
    put('squall.closed', s.state.closed); put('cell.x', s.cell.x); put('cell.z', s.cell.z); put('cell.on', s.cell.on);
    put('cell.dirX', s.cell.dirX); put('cell.dirZ', s.cell.dirZ); put('cell.strength', s.cell.strength);
    put('squall.wetAt', s.wetAt(taxi.x, taxi.z)); put('squall.rainAt', s.rainAt(taxi.x, taxi.z));
    put('squall.lightAt', s.lightAt(taxi.x, taxi.z)); put('squall.rainSoon', s.rainSoon(0, 0, 12));
    // The wet map through its texture's bytes, and through `wetAt` at every texel's centre.
    const tex = s.texture.image.data;
    let ws = 0;
    let ts = 0;
    const step = 170 / 96;
    for (let j = 0; j < 96; j++) for (let i = 0; i < 96; i++) ws += s.wetAt((i + 0.5) * step - 85, (j + 0.5) * step - 85);
    for (let q = 0; q < tex.length; q++) ts += tex[q] * (q % 251 + 1);
    put('squall.wetSum', ws); put('squall.texSum', ts);
    // `litOn` (game/citylights.js L64-77) has no CPU form on the web: transcribed from its GLSL,
    // over the real `squall.lightAt`, so this pair checks the Swift twin against a transcription.
    const fract = (v) => v - Math.floor(v);
    const cloudHash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
    const smooth = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
    const litOn = (at, level, seed) => {
      let on = smooth(at, at + 0.08, level);
      if (seed < 0.25) {
        const w = Math.min(1, Math.max(0, (level - at) / 0.14));
        const n = cloudHash(Math.floor(litTime * 13.0 + seed * 40.0), seed * 97.0);
        on *= n >= 0.7 * (1.0 - w) ? 1 : 0;
      }
      return on;
    };
    const level = Math.max(litLevel, s.lightAt(8.5, -12.25));
    put('lit.on', litOn(0.34, level, cloudHash(8.5 * 0.731 + 0.34 * 13.7, -12.25 * 0.731 + 0.34 * 13.7)));
    put('lit.onFlicker', litOn(0.34, level, 0.1));
  }
  if (lightning) {
    const l = lightning;
    put('bolt.stormy', l.state.stormy); put('bolt.crossing', l.state.crossing); put('bolt.wait', l.state.wait);
    put('bolt.since', l.state.since); put('bolt.flash', l.state.flash); put('bolt.strikes', l.state.strikes);
    put('bolt.at.x', l.state.at.x); put('bolt.at.z', l.state.at.z);
    put('bolt.opacity', l.bolt.material.opacity); put('bolt.visible', l.bolt.visible);
    const pos = l.bolt.geometry.attributes.position.array;
    let ps = 0;
    for (let q = 0; q < pos.length; q++) ps += pos[q] * (q % 7 + 1);
    put('bolt.positions', ps);
  }
  if (weatherTurn) {
    const w = weatherTurn;
    put('turn.kind', KINDS.indexOf(w.state.kind)); put('turn.until', w.state.until); put('turn.clock', w.state.clock);
    put('turn.running', w.state.running); put('turn.snow', w.state.snow); put('turn.depth', w.state.depth);
    put('turn.closed', w.state.closed); put('turn.opened', w.state.opened);
    put('turn.front.x', w.front.x); put('turn.front.z', w.front.z); put('turn.coverAt', w.coverAt(taxi.x, taxi.z));
  }
  if (snow) {
    const s = snow;
    const F = s.flakes.material.uniforms;
    put('snow.t', s.state.t); put('snow.level', s.state.level); put('snow.fall', s.state.fall); put('snow.fallScale', s.state.fallScale);
    put('snow.stamps', s.state.stamps); put('uSnow', SNOW_UNIFORMS.uSnow.value); put('uSnowFront', SNOW_UNIFORMS.uSnowFront.value);
    put('uSnowColor', SNOW_UNIFORMS.uSnowColor.value);
    put('flake.uTime', F.uTime.value); put('flake.uCentre', F.uCentre.value); put('flake.uBox', F.uBox.value);
    put('flake.uFall', F.uFall.value); put('flake.uWind', F.uWind.value); put('flake.uSize', F.uSize.value);
    put('flake.uDensity', F.uDensity.value); put('flake.uOpacity', F.uOpacity.value); put('flake.uColor', F.uColor.value);
    put('flake.uClear', F.uClear.value);
    const data = s.texture.image.data;
    let sum = 0;
    let wsum = 0;
    for (let q = 0; q < data.length; q++) if (data[q]) { sum += data[q]; wsum += data[q] * (q % 251 + 1); }
    put('snow.dataSum', sum); put('snow.dataHash', wsum); put('snow.uploads', s.texture.version - 1);
    put('snow.trackAt', s.trackAt(taxi.x, taxi.z));
  }
  if (plow) {
    const p = plow;
    put('plow.working', p.state.phase === 'working'); put('plow.wait', p.state.wait); put('plow.fade', p.state.fade);
    put('plow.cleared', p.state.cleared); put('plow.sprayDue', p.state.sprayDue); put('plow.puffs', p.state.puffs);
    put('plow.puffCalls', puffCalls); put('plow.puffSum', puffSum);
    put('plow.shell', p.truckMesh.shell.visible); put('plow.beacon', p.truckMesh.beacon.visible);
  }
  if (rink) {
    rink.skaters.forEach((sk, i) => {
      put(`sk${i}.s`, sk.s); put(`sk${i}.speed`, sk.speed); put(`sk${i}.phase`, sk.phase); put(`sk${i}.lean`, sk.lean);
      put(`sk${i}.x`, sk.holder.position.x); put(`sk${i}.z`, sk.holder.position.z); put(`sk${i}.yaw`, sk.holder.rotation.y);
      put(`sk${i}.kid`, sk.holder.scale.x !== 1);
    });
    put('ice.hx', ice.hx); put('ice.hz', ice.hz); put('ice.rc', ice.rc);
  }
  if (holidayLights) {
    put('holiday.tint.x', holidayLights.meshes[0].material.color.r);
    put('holiday.tint.y', holidayLights.meshes[1].material.color.r);
  }
  out.push(line.join(' '));
}
process.stdout.write(`${out.join('\n')}\n`);
