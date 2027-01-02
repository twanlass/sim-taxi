/**
 * One command for the whole headless suite.
 *
 * The point is round trips: this runs every tool and prints one compact summary, so a change can be
 * made and verified in a single step. The tools are processes of their own that share nothing, so they
 * run side by side, one a core. One after another they took 19 minutes on a four-core cloud box
 * (2026-12-31), and the longest alone is the probe at five.
 *
 *   npm run check                    everything
 *   npm run check -- probe fares     only these, by the name in the first column: what to re-run after a red
 *   CHECK_JOBS=2 npm run check       fewer at once, on a machine that is doing something else
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';

// Boot the browser-only modules in node before anything else. They construct fine outside a
// browser, and a scope slip in scene.js shipped undetected because nothing headless imported it.
const BOOT = ['../src/game/scene.js', '../src/game/splitshadow.js', '../src/game/debugpanel.js', '../src/game/overdraw.js', '../src/game/matedit.js', '../src/game/tunesave.js', '../src/game/mapshape.js', '../src/game/fogline.js', '../src/game/fogshape.js', '../src/game/propplace.js', '../src/game/collisionview.js', '../src/city/placedprops.js', '../src/city/proclevers.js', '../src/geometry/taxi.js', '../src/game/daycard.js', '../src/game/shiftdone.js', '../src/game/shiftstart.js', '../src/game/shiftstrips.js', '../src/game/eventprize.js', '../src/game/newsprint.js', '../src/game/headlines.js', '../src/game/frontpage.js', '../src/game/shoppage.js', '../src/game/shiftmeter.js', '../src/game/shiftpaper.js', '../src/game/shiftclock.js', '../src/game/nearmiss.js', '../src/game/days.js',
  '../src/game/faremarker.js', '../src/geometry/person.js', '../src/geometry/people.js', '../src/geometry/blockperson.js', '../src/geometry/blockmoves.js', '../src/game/neighbors.js', '../src/game/routeline.js',
  '../src/game/pathdrag.js', '../src/game/steer.js', '../src/game/joystick.js', '../src/game/steerline.js', '../src/game/freedrive.js', '../src/game/drivetune.js', '../src/game/drivedebug.js', '../src/game/wallviz.js', '../src/game/gamepad.js', '../src/game/keysteer.js', '../src/util/orientation.js', '../src/game/steertip.js', '../src/game/sfx.js', '../src/game/audiopanel.js', '../src/game/soundrings.js',
  '../src/game/soundpins.js', '../src/game/phoneframe.js', '../src/game/quicktips.js', '../src/game/quicktips.js',
  '../src/game/dust.js', '../src/game/spray.js', '../src/game/blast.js', '../src/game/flyover.js', '../src/game/birds.js', '../src/game/pigeonkeeper.js', '../src/game/ducks.js',
  '../src/city/blacktop.js', '../src/game/hoopers.js', '../src/game/rink.js', '../src/game/tubeman.js', '../src/city/carwash.js', '../src/city/gasstation.js', '../src/city/skatepark.js', '../src/city/northpark.js', '../src/city/southshore.js', '../src/city/parkshore.js', '../src/game/harborships.js', '../src/game/skaters.js', '../src/game/skatersclassic.js', '../src/game/scatter.js',
  '../src/game/clouds.js', '../src/geometry/cloud.js', '../src/game/rain.js', '../src/game/citylights.js', '../src/game/storm.js', '../src/game/squall.js', '../src/game/snow.js', '../src/game/holidaylights.js',
  '../src/game/cityentry.js', '../src/city/garage.js', '../src/game/opening.js', '../src/game/garageroom.js', '../src/game/repairstorm.js', '../src/game/partfall.js', '../src/game/garagebill.js', '../src/game/garagecards.js', '../src/game/packopening.js', '../src/game/cardback.js', '../src/game/letterhunt.js', '../src/game/letterword.js',
  '../src/city/burgerjoint.js', '../src/game/drivethru.js',
  '../src/city/bank.js', '../src/game/robbery.js', '../src/game/radio.js', '../src/game/radiocue.js', '../src/game/race.js', '../src/geometry/raceflag.js',
  '../src/game/robberline.js', '../src/game/bankjob.js', '../src/game/copshout.js', '../src/game/depotcall.js', '../src/game/ordertalk.js', '../src/game/patrol.js', '../src/game/bootleg.js', '../src/game/newmove.js', '../src/game/uturnclip.js', '../src/game/driftclip.js', '../src/game/moveclip.js', '../src/game/repairclip.js',
  '../src/game/speech.js', '../src/game/perfbot.js',
  '../src/game/coplights.js', '../src/game/cashtrail.js', '../src/game/cashstack.js',
  '../src/game/wipe.js',
  '../src/game/chopper.js', '../src/game/policeheli.js',
  '../src/game/flames.js', '../src/game/locoflame.js', '../src/game/rollover.js', '../src/game/airtrails.js', '../src/game/sparks.js',
  '../src/game/extralife.js', '../src/geometry/halo.js', '../src/geometry/skirack.js', '../src/game/magnet.js', '../src/game/ejector.js', '../src/game/jet.js', '../src/geometry/jetengine.js', '../src/geometry/firetongue.js', '../src/game/riderfall.js', '../src/game/slidesparks.js', '../src/game/goose.js', '../src/game/dog.js', '../src/game/slobber.js', '../src/game/mohawk.js', '../src/geometry/fez.js', '../src/game/fez.js', '../src/game/bobbles.js', '../src/geometry/bobbles.js', '../src/game/oilslick.js', '../src/game/itemslot.js', '../src/game/ridechip.js', '../src/geometry/oilcan.js', '../src/game/squawk.js', '../src/game/disco.js', '../src/game/sparkles.js', '../src/game/fakesiren.js', '../src/city/riverwalk.js', '../src/geometry/roofsiren.js', '../src/geometry/mirrorball.js', '../src/geometry/rooftoys.js',
  '../src/game/repairfx.js', '../src/game/streetprops.js', '../src/geometry/streetprops.js', '../src/city/fences.js', '../src/game/fencesmash.js', '../src/city/hydrants.js', '../src/game/hydrants.js',
  '../src/game/painttrail.js', '../src/geometry/paintpipe.js', '../src/util/gputrail.js',
  '../src/game/daylight.js', '../src/game/edgefog.js', '../src/game/riderfinder.js',
  '../src/game/taxifinder.js', '../src/game/taximarker.js',
  '../src/game/farepointers.js', '../src/game/sirenglow.js', '../src/game/robberyglow.js',
  '../src/game/vanish.js', '../src/game/wreckage.js', '../src/game/ejection.js', '../src/game/windshield.js', '../src/game/replay.js', '../src/game/reelshare.js', '../src/game/runend.js', '../src/game/polaroid.js', '../src/game/iris.js', '../src/game/highlights.js', '../src/game/reelframe.js',
  '../src/game/impact.js', '../src/game/taxidamage.js', '../src/game/partloss.js', '../src/game/taxidoor.js',
  '../src/util/viewport.js',
  '../src/game/energybits.js', '../src/game/carghosts.js', '../src/game/homescreen.js',
  '../src/game/ssao.js', '../src/game/brushtiles.js',
  '../src/game/bloom.js', '../src/game/renderpath.js',
  '../src/game/diag.js', '../src/game/bench.js', '../src/game/soak.js', '../src/game/governor.js', '../src/game/recovery.js', '../src/game/pause.js', '../src/game/menupage.js', '../src/game/inspect.js',
  '../src/geometry/roadworks.js', '../src/game/roadwork.js',
  '../src/geometry/crate.js', '../src/game/flatbed.js',
  '../src/geometry/ramptruck.js', '../src/game/ramptruck.js',
  '../src/geometry/truckdoors.js', '../src/game/boxspill.js',
  '../src/geometry/firetruck.js', '../src/game/fire.js', '../src/geometry/ambulance.js', '../src/game/ambulance.js',
  '../src/geometry/garbage.js', '../src/game/garbage.js', '../src/game/plow.js', '../src/geometry/plow.js',
  '../src/geometry/robotaxi.js', '../src/geometry/robofleet.js', '../src/game/spillrun.js', '../src/game/robotaxi.js', '../src/game/robodebug.js',
  '../src/city/river.js', '../src/city/sandbar.js', '../src/city/harbor.js', '../src/geometry/bridge.js',
  '../src/geometry/boat.js', '../src/game/drawbridge.js', '../src/game/boats.js', '../src/game/wake.js', '../src/game/ltrain.js', '../src/game/leaves.js', '../src/game/gulls.js',
  '../src/geometry/parcel.js', '../src/geometry/food.js', '../src/geometry/cargo.js',
  '../src/geometry/parcelpad.js', '../src/game/parcels.js',
  '../src/game/cargochip.js', '../src/game/loaddiscs.js', '../src/game/chasesiren.js', '../src/game/heatmeter.js', '../src/game/spook.js', '../src/game/spookfx.js',
  '../src/game/tutorial.js', '../src/game/hail.js', '../src/game/titlescreen.js', '../src/game/backdrop.js', '../src/game/gpuink.js', '../src/game/inkclass.js', '../src/game/titlereel.js', '../src/game/titlewords.js', '../src/game/titlespots.js', '../src/game/titleanim.js', '../src/game/titletrack.js', '../src/game/creditegg.js', '../src/game/splash.js', '../src/game/splashparts.js', '../src/game/loadbar.js', '../src/game/splashsound.js', '../src/game/settings.js', '../src/game/highscores.js', '../src/game/locostash.js',
  '../src/util/platform.js', '../src/util/haptics.js',
  '../src/lab/labroad.js'];

/**
 * `slow` is the tool's seconds on its own, on a four-core cloud box (2026-12-31): what starts first. Left out, it
 * is under ten. Nothing here may lean on another having run: they all run at once.
 */
const TOOLS = [
  // The control on every other step: read it first when several are red. If the road network stops describing
  // the same city as the grid, the traffic and routing numbers below stop meaning anything.
  // On the plain grid: it holds the network to the grid's own arithmetic at 1e-9, and the Y and
  // V intersections are the places the two are meant to differ.
  { name: 'roadnet', args: ['tools/roadnet.mjs'],      env: { YJUNCTION: 'classic' }, pick: /(\d+\/\d+) checks passed/ },
  // The two junctions that are not the grid's (city/yjunction.js), which `roadnet` above leaves out.
  { name: 'yjunction', slow: 38, args: ['tools/yjunction.mjs'],  pick: /(\d+\/\d+) checks passed/ },
  // The wooden fences the taxi drives through: where they stand, and that they come down and go back.
  { name: 'fences',  args: ['tools/fences.mjs'],       pick: /(\d+\/\d+) checks passed/ },
  // The fire hydrants: where they stand, the hit, the water coming on and going off.
  { name: 'hydrants', args: ['tools/hydrants.mjs'],    pick: /(\d+\/\d+) checks passed/ },
  // What Edit mode's Destructibles tool put down or took away, over the planners' answers.
  { name: 'placed',  args: ['tools/placed.mjs'],       pick: /(\d+\/\d+) checks passed/ },
  // The graveyard's wall breaks where it is hit, its corners too.
  { name: 'gravewall', args: ['tools/gravewall.mjs'], pick: /(\d+\/\d+) checks passed/ },
  // Edit mode's collision view paints what the collider says.
  { name: 'collisionview', args: ['tools/collisionview.mjs'], pick: /(\d+\/\d+) checks passed/ },
  { name: 'probe',   slow: 314, args: ['tools/probe.mjs'],        pick: /(\d+\/\d+) checks passed/ },
  { name: 'routing', args: ['tools/taxi.mjs', '30'],   pick: /arrived (\S+)/ },
  // Pac-Man steering (game/steer.js): swipes read right, a steered taxi arrives, hands off it goes
  // straight on and waits at a dead end.
  { name: 'steer',   slow: 37, args: ['tools/steer.mjs', '20'],  pick: /(\d+\/\d+) checks passed/ },
  // Pure logic against a fake `localStorage`, so it costs nothing and covers the half of the score
  // table a browser on this machine never reaches: a store that throws, and a corrupt payload.
  { name: 'scores',  args: ['tools/scores.mjs'],       pick: /(\d+\/\d+) checks passed/ },
  // The Edit mode's Save button rewrites `*_DEFAULTS` in the source (tools/tune-save.mjs). Run
  // against the real files in memory: every target still exists, every leaf reads back.
  { name: 'tunesave', args: ['tools/tunesave.mjs'],   pick: /(\d+\/\d+) checks passed/ },
  // The streets round the lots past the north ring road (`northRow`, city/grid.js): cars drive every one, keep off each
  // other in the junctions, and the taxi can be sent there and back.
  { name: 'roborun', slow: 5, args: ['tools/roborun.mjs'], pick: /(\d+\/\d+) checks passed/ },
  // The ambulance (game/ambulance.js): a skater hurt, fetched, wheeled into the hospital and back with a cast.
  { name: 'ambulance', slow: 10, args: ['tools/ambulance.mjs'], pick: /^(all good|\d+ failed)/m },
  { name: 'northrow', slow: 20, args: ['tools/northrow.mjs'], pick: /(\d+\/\d+) checks passed/ },
  // Every fare's deadline is budgeted from `estimateSeconds`, so its error is a difficulty knob
  // whether or not anyone tuned it. If this is red, the soak's numbers are measuring the drift.
  { name: 'eta',     slow: 15, args: ['tools/eta.mjs', '40', '3'],
    pick: /shipped.*->\s+(MAE \S+\s+bias \S+)/ },
  // Nine seeds, not one. A single soak run is trip-length luck more than it is difficulty, so a
  // one-seed gate went red or green on which junction the spawner happened to pick.
  { name: 'fares',   slow: 207, args: ['tools/soak.mjs', '25', '4', '9'],
    pick: /delivered over \d+ runs: (p10 \d+ · median \d+ · p90 \d+)/ },
  // Special riders (game/specialriders.js): the glyphs' winding, the spawn policy, and timed shifts
  // played with each kind forced — a group counts its party, a thrill seeker's drop-off stays hidden.
  { name: 'specials', slow: 90, args: ['tools/specials.mjs'],   pick: /(\d+\/\d+) checks passed/ },
  // `info` means the number printed is a metric to watch, not a threshold to fail on. The tool
  // still has to *run*: it used to be excused from its exit status entirely, which meant an import
  // error printed `ok signals ?` and the suite stayed green with a whole tool dead.
  { name: 'signals', args: ['tools/signals.mjs'],      pick: /throughput\s+: (\S+)/, info: true },
  // The passing lab at /lab/. Nothing else imports `src/lab/`, so without this the one page in
  // the project whose entire job is to be looked at could stop working silently.
  { name: 'lab',     slow: 13, args: ['tools/lab.mjs'],          pick: /(\d+\/\d+) checks passed/ },
  // Rider Fumble at /thieves/: whole rounds with a robot in every seat.
  { name: 'thieves', slow: 20, args: ['tools/thieves.mjs'],      pick: /(\d+\/\d+) checks passed/ },
  // The snowstorm's tyre tracks are a CPU map: asked directly whether a driven street has a tread
  // under each wheel and none between, and whether the snow fills it back in (game/snow.js).
  { name: 'snow',    args: ['tools/snow.mjs'],         pick: /(\d+\/\d+) checks passed/ },
  // Lightning in the squall (game/lightning.js): the odds per crossing, where and when it strikes,
  // and the flash in the emitted shader.
  { name: 'lightning', args: ['tools/lightning.mjs'],   pick: /(\d+\/\d+) checks passed/ },
  // The park's people get out of the taxi's way (game/scatter.js): driven through at every speed,
  // heading, drift and Big Air, nobody is ever drawn under it, and they all go back to play.
  { name: 'scatter', slow: 14, args: ['tools/scatter.mjs'],     pick: /(\d+\/\d+) checks passed/ },
  // The people who are only passing (game/neighbors.js): out of the road, out of the walls, hands
  // down, and never under the taxi.
  { name: 'neighbors', slow: 22, args: ['tools/neighbors.mjs'], pick: /(\d+\/\d+) checks passed/ },
  // The rooftop pigeons (game/pigeonkeeper.js): a clear roof, and every bird home after every flight.
  { name: 'pigeons', args: ['tools/pigeons.mjs'], pick: /(\d+\/\d+) checks passed/ },
  // The skate park ridden (`skateHeight`): in, through and out from every side, never stranded.
  { name: 'skate',   slow: 73, args: ['tools/skatesweep.mjs', '--check'], pick: /(\d+\/\d+) checks passed/ },
  { name: 'bends',   slow: 32, args: ['tools/bendsweep.mjs', '--check'], pick: /(\d+\/\d+) checks passed/ },
  // The model workshop at /workshop/, for the same reason: every model on its bench is built, so a
  // builder whose signature moved fails here rather than on the one model someone opened it for.
  { name: 'workshop', args: ['tools/workshop.mjs'],    pick: /(\d+\/\d+) checks passed/ },
  // Z-fighting: every surface pair on one plane over one patch of ground, in the built city and in
  // every model on the workshop's bench. Every tie shipped so far was reported from a phone and
  // fixed with a probe of its own; this is the general version of those probes.
  { name: 'zfight',  slow: 19, args: ['tools/zfight.mjs'],       pick: /(\d+\/\d+) checks passed/ },
  // The parked ramp trucks: two in every city, traffic round them without touching, and the taxi up
  // the ramp and down in its own lane past the junction at every speed.
  { name: 'ramptruck', slow: 14, args: ['tools/ramptruck.mjs'],   pick: /(\d+\/\d+) checks passed/ },
  // The title's words (game/titlespots.js): most cities have room for them on every shape of screen,
  // and with traffic running nothing drives through a letter. 1 to 40 passed when it was written.
  { name: 'titlespots', args: ['tools/titlespots.mjs', '--count', '6', '--quiet'], pick: /(\d+ cities: no room .*)/ },
  // The docs against the code: every URL parameter in src/ has a row in docs/params.md (and every
  // row is still read), and every relative link between the docs lands on a heading that exists.
  { name: 'docs',    args: ['tools/docs.mjs'],         pick: /(\d+\/\d+) checks passed/ },
  // The native app's city.bin and kit.bin still describe the same city, whichever was baked last.
  { name: 'nativedata', args: ['tools/nativedata.mjs'], pick: /(\d+\/\d+) checks passed/ },
  // Whether that city is still the one the source builds. Says so in a note, and never fails.
  { name: 'nativestale', args: ['tools/nativestale.mjs'], pick: /iPhone data (.*)/, slow: 6 },
  // Every kind of vehicle crashed into and played back through the replay: the struck car has to be
  // drawn on every frame across the hit. Each skinned car (cruiser, racer, fire engine) popped in
  // with its own fireball in turn, because the tape had not been told about it.
  { name: 'wreckreplay', args: ['tools/wreckreplay.mjs'], pick: /(\d+\/\d+) checks passed/ },
  // The New Move card's U-turn is a recording of the sim (game/uturnreel-<width>.js); this films it again
  // and fails if the game's U-turn has moved on without it.
  { name: 'uturn',   slow: 13, args: ['tools/uturnreel.mjs'],    pick: /(\d+\/\d+) checks passed/ },
  // ...and the drift's card the same (game/driftreel-<width>.js).
  { name: 'drift',   slow: 15, args: ['tools/driftreel.mjs'],    pick: /(\d+\/\d+) checks passed/ },
  // ...and the overtake's (game/overtakereel-<width>.js).
  { name: 'overtake', slow: 198, args: ['tools/overtakereel.mjs'], pick: /(\d+\/\d+) checks passed/ },
];

const failures = [];
const notes = [];
const started = Date.now();
const asked = process.argv.slice(2);
const wanted = (name) => !asked.length || asked.includes(name);
{
  const unknown = asked.filter((name) => name !== 'modules' && !TOOLS.some((tool) => tool.name === name));
  if (unknown.length) {
    console.log(`no check called ${unknown.join(', ')}. There are: modules ${TOOLS.map((tool) => tool.name).join(' ')}`);
    process.exit(1);
  }
}

// scene.js actually builds its lights and sky here, which is what catches an undefined reference.
if (wanted('modules')) try {
  const { createScene, sinkShadowCaster, SHADOW_SINK } = await import('../src/game/scene.js');
  const { createDaylight, DAY_SECONDS } = await import('../src/game/daylight.js');
  const world = createScene();
  for (const mod of BOOT) await import(mod);

  // `?bot`'s scene list, and the Mac loop's idea of how long it runs: tools/ios-perfloop.mjs starts
  // polling for the capture at that many seconds, so a scene added without it would time out.
  {
    const { readBotScenes, BOT_SCENES } = await import('../src/game/perfbot.js');
    const names = readBotScenes('?bot=loco').map((sc) => sc.name).join(',');
    if (names !== 'warm,loco,crash') throw new Error(`readBotScenes('?bot=loco') gave ${names}`);
    if (readBotScenes('?perf') !== null) throw new Error('readBotScenes without ?bot should be null');
    const total = BOT_SCENES.reduce((a, sc) => a + sc.seconds, 0);
    const loop = await (await import('node:fs/promises')).readFile(new URL('./ios-perfloop.mjs', import.meta.url), 'utf8');
    if (!loop.includes(`const BOT_SECONDS = ${total};`)) throw new Error(`ios-perfloop.mjs BOT_SECONDS should be ${total}`);
  }

  // The bridges' shadow patch, run rather than trusted. It is a string replace into three's own
  // depth shader (see `sinkShadowCaster`), and a replace that stops matching does not throw — it
  // silently hands back the shader unpatched and the deck goes back to shadowing itself. Nothing
  // headless renders, so what is checked is that the *emitted source* carries the offset.
  const sunk = sinkShadowCaster({});
  const stub = { vertexShader: (await import('three')).ShaderLib.depth.vertexShader, uniforms: {} };
  sunk.customDepthMaterial.onBeforeCompile(stub);
  if (!stub.vertexShader.includes(`mvPosition.z -= ${SHADOW_SINK.toFixed(4)}`)) {
    throw new Error('sinkShadowCaster: the depth patch did not land in the shader');
  }

  // The fog of war (game/edgefog.js). Its term rides three's own fog chunks, so what is checked is
  // that the chunks carry it and that built-in shaders share the one uniform object by reference —
  // a copy would freeze the fog's colour and drift at whatever they were on the first frame. Then
  // the rule that keeps it off the game: it never reaches the ring road's outer lane.
  {
    const THREE = await import('three');
    const fog = await import('../src/game/edgefog.js');
    const { LANE_TO_KERB } = await import('../src/city/grid.js');
    if (fog.EDGE_FOG) {
      if (!THREE.ShaderChunk.fog_fragment.includes('edgeFog')) throw new Error('edgefog: the fog chunk was not patched');
      if (THREE.ShaderLib.standard.uniforms.edgeFog?.value !== fog.edgeFogUniform
        || THREE.UniformsUtils.clone(THREE.ShaderLib.lambert.uniforms).edgeFog.value !== fog.edgeFogUniform) {
        throw new Error('edgefog: a built-in shader does not share the one fog uniform');
      }
      // The bank's sun (FOG_SHADE): the same by-reference rule, or the lit sides freeze facing
      // wherever the sun was on the first frame.
      if (fog.FOG_SHADE && (THREE.ShaderLib.standard.uniforms.edgeFogSun?.value !== fog.edgeFogSun
        || THREE.UniformsUtils.clone(THREE.ShaderLib.lambert.uniforms).edgeFogSun.value !== fog.edgeFogSun
        || !THREE.ShaderChunk.fog_fragment.includes('edgeFogSun'))) {
        throw new Error('edgefog: the fog bank\'s sun is not shared by every built-in shader');
      }
      if (fog.FOG_START <= -LANE_TO_KERB) throw new Error(`edgefog: FOG_START ${fog.FOG_START} reaches the outer lane`);
    }
  }

  // The colour grade (game/colorgrade.js). It rides the fog chunk after the edge fog, so check the
  // order, that a cloned built-in shares the one LUT texture and uniform (a clone of the texture
  // never uploads), that it ships neutral, and that a .cube survives the round trip.
  {
    const THREE = await import('three');
    const grade = await import('../src/game/colorgrade.js');
    grade.installColorGrade();
    const tail = THREE.ShaderChunk.fog_fragment;
    if (!tail.includes('<colorgrade_fragment>')) throw new Error('colorgrade: the fog chunk was not patched');
    if (tail.includes('edgeFog') && tail.indexOf('edgeFog') > tail.indexOf('<colorgrade_fragment>')) {
      throw new Error('colorgrade: the grade runs before the edge fog, which would leave the fog ungraded');
    }
    const cloned = THREE.UniformsUtils.clone(THREE.ShaderLib.lambert.uniforms);
    if (cloned.colorGradeLut?.value !== grade.GRADE_UNIFORMS.colorGradeLut.value
      || cloned.colorGrade?.value !== grade.gradeUniform) {
      throw new Error('colorgrade: a built-in shader does not share the one LUT and uniform');
    }
    // It ships Tyler's look (GRADE_DEFAULTS), and the neutral frame stays reachable as ?grade=classic.
    if (grade.adjustIsNeutral(grade.GRADE_DEFAULTS.adjust) || grade.gradeUniform.w !== 1) {
      throw new Error('colorgrade: the game must ship with the GRADE_DEFAULTS look');
    }
    grade.setLookCode(JSON.stringify(grade.GRADE_NEUTRAL));
    if (grade.gradeUniform.w !== 0) throw new Error('colorgrade: the neutral grade still grades the frame');
    const baked = grade.parseCube(grade.toCube(grade.bakedTable()));
    for (let k = 0; k < baked.data.length; k += 97) {
      const want = ((k / 3) % grade.LUT_SIZE) / (grade.LUT_SIZE - 1);
      if (k % 3 === 0 && Math.abs(baked.data[k] - want) > 1e-5) throw new Error('colorgrade: the neutral bake is not an identity');
    }
    // The panel's knobs: at rest they bake nothing, a look code survives the round trip, and a
    // curve dragged steep stays monotone (an overshoot between knots solarises every gradient).
    if (!grade.adjustIsNeutral(grade.ADJUST_DEFAULTS)) throw new Error('colorgrade: the adjustments must rest at neutral');
    grade.setGradeAdjust('exposure', 0.5);
    grade.setGradeAdjust('shadowAmount', 0.4);
    grade.setGradeCurve('rgb', 1, 0.05);
    grade.setGradeCurve('rgb', 2, 0.74);
    if (grade.gradeUniform.w !== 1 || grade.gradeUniform.y !== 1) throw new Error('colorgrade: an adjustment did not switch the grade on');
    const code = grade.lookCode();
    grade.resetGrade();
    if (grade.lookCode() !== JSON.stringify({ adjust: grade.GRADE_DEFAULTS.adjust })) {
      throw new Error(`colorgrade: Reset did not return to the shipped look: ${grade.lookCode()}`);
    }
    grade.setLookCode(code);
    if (grade.lookCode() !== code) throw new Error(`colorgrade: a look code did not round-trip: ${code} vs ${grade.lookCode()}`);
    let prev = -1;
    for (let i = 0; i <= 200; i++) {
      const y = grade.curveAt('rgb', i / 200);
      if (y < prev - 1e-6) throw new Error(`colorgrade: the curve is not monotone at ${i / 200}`);
      prev = y;
    }
    grade.resetGrade();
  }

  // The city past the edge of the map (city/horizon.js): its haze patch run against three's own
  // Lambert source, for the reason the sink above is — a replace that misses is a city with no fade
  // and nothing logged. And its blocks, which must stand clear of every piece of the island's own
  // land and clear of every street line, so the streets carry on out as open corridors.
  {
    const THREE = await import('three');
    const { hazeMaterial, horizonBlocks, horizonEdges, hazeAt, HORIZON } = await import('../src/city/horizon.js');
    const { propMaterial } = await import('../src/util/geo.js');
    const { westBlocks, cornerBlocks } = await import('../src/city/westedge.js');
    const { northParkBounds } = await import('../src/city/northpark.js');
    const { lineX, lineZ, GRID_I, GRID_J, HALF_ROAD } = await import('../src/city/grid.js');
    const hazed = hazeMaterial(propMaterial({ ao: false }), world.sky.uniforms);
    const lambert = THREE.ShaderLib.lambert;
    const shader = { vertexShader: lambert.vertexShader, fragmentShader: lambert.fragmentShader, uniforms: {} };
    hazed.onBeforeCompile(shader);
    if (!shader.fragmentShader.includes('gl_FragColor.rgb = mix(gl_FragColor.rgb, hzCol, hzF)')
      || !shader.vertexShader.includes('vHzWorld = (modelMatrix')) {
      throw new Error('horizon: the haze patch did not land in the shader');
    }
    if (!hazed.customProgramCacheKey().endsWith('-horizon')) throw new Error('horizon: no program cache key of its own');
    if (HORIZON) {
      const e = horizonEdges();
      const blocks = horizonBlocks(e);
      if (blocks.length < 30) throw new Error(`horizon: only ${blocks.length} blocks past the edge`);
      const park = northParkBounds();
      const land = [...westBlocks(), ...cornerBlocks()].map((b) => b.bounds)
        .concat([{ x0: lineX(0) - HALF_ROAD, x1: lineX(GRID_I) + HALF_ROAD, z0: lineZ(0) - HALF_ROAD, z1: lineZ(GRID_J) + HALF_ROAD }])
        .concat([{ x0: park.x0, x1: park.x1, z0: park.z0, z1: park.z1 }]);
      const overlaps = (a, b) => a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.z0 < b.z1 - 1e-6 && b.z0 < a.z1 - 1e-6;
      for (const { bounds } of blocks) {
        if (land.some((l) => overlaps(bounds, l))) throw new Error(`horizon: a block at (${bounds.cx}, ${bounds.cz}) stands on the island`);
        for (let k = -12; k <= GRID_I + 12; k++) {
          if (lineX(k) > bounds.x0 - HALF_ROAD + 1e-6 && lineX(k) < bounds.x1 + HALF_ROAD - 1e-6) throw new Error('horizon: a block stands in a street');
        }
      }
      if (hazeAt(lineX(-1), lineZ(0), e) !== 0) throw new Error('horizon: the haze reaches onto the island');
    }
  }

  // The resolution governor (game/governor.js), fed synthetic frame times: a clean 60 holds, a
  // throttled phone steps down within a few windows and stops at a ratio of 2, a stall is not load,
  // and half a minute clean climbs one step back.
  {
    const { createGovernor } = await import('../src/game/governor.js');
    const hadDpr = globalThis.devicePixelRatio;
    globalThis.devicePixelRatio = 3;
    let ratio = 3;
    const renderer = { getPixelRatio: () => ratio, setPixelRatio: (r) => { ratio = r; } };
    const gov = createGovernor({ renderer, budget: { pixelRatioCap: 3 } });
    let t = 0;
    const run = (seconds, lateEvery = 0, stepMs = 1000 / 60) => {
      for (let i = 0, n = Math.round((seconds * 1000) / stepMs); i < n; i++) {
        t += lateEvery && i % lateEvery === 0 ? 34 : stepMs;
        gov.frame(t);
      }
    };
    run(20);
    if (ratio !== 3) throw new Error(`governor: stepped down on clean frames (dpr ${ratio})`);
    run(9, 0, 3000);
    if (ratio !== 3) throw new Error('governor: counted the page being away as load');
    run(6, 4);
    if (!(ratio < 3)) throw new Error('governor: did not step down at 25% late');
    run(40, 4);
    // Never softer than Regular's 2x (Tyler, 2026-10-18).
    if (ratio !== 2) throw new Error(`governor: did not bottom out at dpr 2 (${ratio})`);
    run(32);
    if (ratio !== 2.25) throw new Error(`governor: did not climb one step after 30s clean (${ratio})`);
    // A 2x cap is already the floor: nowhere to step, so it holds.
    ratio = 2;
    const two = createGovernor({ renderer, budget: { pixelRatioCap: 2 } });
    for (let i = 0; i < 3600; i++) { t += i % 4 === 0 ? 34 : 1000 / 60; two.frame(t); }
    if (ratio !== 2) throw new Error(`governor: stepped a 2x cap below 2x (dpr ${ratio})`);
    // Regular's 1.7x steps to 0.75 of itself when hot (2026-12-05), and no further...
    ratio = 1.7;
    const regular = createGovernor({ renderer, budget: { pixelRatioCap: 1.7 } });
    for (let i = 0; i < 3600; i++) { t += i % 4 === 0 ? 34 : 1000 / 60; regular.frame(t); }
    if (Math.abs(ratio - 1.275) > 1e-9) throw new Error(`governor: Regular did not bottom out at 1.275 (dpr ${ratio})`);
    // ...unless ?govfloor=classic, where the cap is its own floor.
    ratio = 1.7;
    const classic = createGovernor({ renderer, budget: { pixelRatioCap: 1.7 }, lowCapSteps: false });
    for (let i = 0; i < 3600; i++) { t += i % 4 === 0 ? 34 : 1000 / 60; classic.frame(t); }
    if (ratio !== 1.7) throw new Error(`governor: ?govfloor=classic stepped Regular (dpr ${ratio})`);
    // The thermal floor (2026-12-05), on clean frames throughout, so every move here is heat's: fair
    // is one step down, serious two, cooling waits a minute, and a pause does not resize.
    {
      const clean = (g, seconds, active = true) => {
        for (let i = 0, n = Math.round(seconds * 60); i < n; i++) { t += 1000 / 60; g.frame(t, active); }
      };
      const near = (a, b) => Math.abs(a - b) < 1e-9;
      ratio = 1.7;
      const hot = createGovernor({ renderer, budget: { pixelRatioCap: 1.7 } });
      clean(hot, 4);
      hot.heat('fair');
      clean(hot, 30, false);
      if (ratio !== 1.7) throw new Error(`governor: thermal stepped while paused (dpr ${ratio})`);
      clean(hot, 4);
      if (!near(ratio, 1.4875)) throw new Error(`governor: fair did not step Regular to 1.49 (dpr ${ratio})`);
      hot.heat('serious');
      clean(hot, 4);
      if (!near(ratio, 1.275)) throw new Error(`governor: serious did not step Regular to 1.28 (dpr ${ratio})`);
      hot.heat('critical');
      clean(hot, 4);
      if (!near(ratio, 1.275)) throw new Error(`governor: critical went under Regular's floor (dpr ${ratio})`);
      hot.heat('fair');
      clean(hot, 40);
      if (!near(ratio, 1.275)) throw new Error(`governor: lifted the thermal floor before the hold (dpr ${ratio})`);
      clean(hot, 30);
      if (!near(ratio, 1.4875)) throw new Error(`governor: did not lift serious to fair after cooling (dpr ${ratio})`);
      hot.heat('nominal');
      clean(hot, 70);
      if (ratio !== 1.7) throw new Error(`governor: did not climb back at nominal (dpr ${ratio})`);
      // Ultra steps the same way, down to its 2x floor.
      ratio = 3;
      const ultra = createGovernor({ renderer, budget: { pixelRatioCap: 3 } });
      ultra.heat('fair');
      clean(ultra, 4);
      if (ratio !== 2.625) throw new Error(`governor: fair did not step Ultra to 2.625 (dpr ${ratio})`);
      ultra.heat('critical');
      clean(ultra, 4);
      if (ratio !== 2) throw new Error(`governor: critical did not take Ultra to its 2x floor (dpr ${ratio})`);
      // ?thermalgov=classic and ?governor=off both ignore it.
      for (const opts of [{ thermal: false }, { enabled: false }]) {
        ratio = 1.7;
        const off = createGovernor({ renderer, budget: { pixelRatioCap: 1.7 }, ...opts });
        off.heat('serious');
        clean(off, 6);
        if (ratio !== 1.7) throw new Error(`governor: heat moved the ratio with ${JSON.stringify(opts)} (dpr ${ratio})`);
      }
    }
    globalThis.devicePixelRatio = hadDpr;
  }

  // ...and the overtake's (game/overtakeclip.js): the taxi starts behind the car in its own lane, is
  // out in the far one past it, and finishes back in its own lane in front of it; and the picker
  // finds a long enough street in the shipped cities (side streets only under the edge fog).
  {
    const { reelAt, clipKeys, pickOvertakeStreet, CLIP_LOOP, BLIP_ON } = await import('../src/game/overtakeclip.js');
    const { REEL } = await import('../src/game/overtakeclip.js');
    const leadAt = (t) => REEL.lead[Math.min(REEL.lead.length - 1, Math.round(t / REEL.step))];
    const start = reelAt(0);
    const end = reelAt(CLIP_LOOP);
    if (!(start.lateral > 0 && end.lateral > 0)) throw new Error('overtakeclip: does not start and finish in its own lane');
    if (!REEL.frames.some((f) => f[1] < 0)) throw new Error('overtakeclip: never pulls out');
    if (!(start.along < leadAt(0)[0] - REEL.frames[0][0] + start.along)) throw new Error('overtakeclip: does not start behind the car');
    if (!(REEL.frames.at(-1)[0] > REEL.lead.at(-1)[0])) throw new Error('overtakeclip: does not finish in front of the car');
    const k = clipKeys(BLIP_ON + 0.2);
    if (!(k.boost.lit && k.blip.lit && k.blip.down && !k.boost.down)) throw new Error('overtakeclip: keys wrong mid-pass');
    // Holds: one key down at a time, the first up for the blip, and each ring filling over its own press.
    const { BLIP_OFF } = await import('../src/game/overtakeclip.js');
    const first = clipKeys(BLIP_OFF / 2);
    const gap = clipKeys((BLIP_OFF + BLIP_ON) / 2);
    if (!(first.boost.down && !first.blip.down && !gap.boost.down && !gap.blip.down && !k.boost.down && k.blip.down)) {
      throw new Error('overtakeclip: the keys are not held one at a time with a release between');
    }
    if (!(first.boost.hold > 0 && first.boost.hold < 1 && gap.boost.hold === 0 && k.blip.hold > 0 && k.boost.hold === 0)) {
      throw new Error('overtakeclip: the hold rings do not fill over their own presses');
    }
    const { createLayout } = await import('../src/city/layout.js');
    const { cityNetwork } = await import('../src/city/roadnet.js');
    const { makeRng } = await import('../src/util/rng.js');
    const camRight = { x: Math.SQRT1_2, z: -Math.SQRT1_2 };
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      createLayout(makeRng(seed));
      if (!pickOvertakeStreet({ network: cityNetwork(), cars: [], camRight })) throw new Error(`overtakeclip: no street in city ${seed}`);
    }
  }

  // The New Move card's U-turn clip (game/uturnclip.js). Played back off the reel (whose match
  // with the sim is tools/uturnreel.mjs's job) it has to actually do the move — along the street in
  // its own lane, back the other way in the far one, half a turn — and the street picker has to find
  // somewhere to film it in the shipped city, and refuse a blocked one.
  {
    const { reelAt, clipKeys, pickStreet, CLIP_LOOP, TAP_2 } = await import('../src/game/uturnclip.js');
    const start = reelAt(0.2);
    // Two seconds on, with room: the handbrake turn takes up to 1 (HB_TIME in sim/traffic.js).
    const end = reelAt(TAP_2 + 2);
    if (!(start.lateral > 0 && end.lateral < 0)) throw new Error('uturnclip: the spin does not change lanes');
    if (Math.abs(end.yaw - start.yaw - Math.PI) > 0.05) throw new Error('uturnclip: not a half turn');
    if (!(reelAt(1).along > start.along && reelAt(CLIP_LOOP).along < end.along)) throw new Error('uturnclip: car does not drive out then back');
    const k = clipKeys(CLIP_LOOP * 0.5);
    if (!(k.boost.lit && k.brake1.lit && k.brake2.lit)) throw new Error('uturnclip: keys not all lit mid-loop');
    if (clipKeys(0).boost.lit) throw new Error('uturnclip: the loop opens with a key already lit');
    const { createLayout } = await import('../src/city/layout.js');
    const { cityNetwork } = await import('../src/city/roadnet.js');
    const { makeRng } = await import('../src/util/rng.js');
    const camRight = { x: Math.SQRT1_2, z: -Math.SQRT1_2 };
    // Three blocks of straight street is a lot to ask of a city with a river and parks in it.
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      createLayout(makeRng(seed));
      if (!pickStreet({ network: cityNetwork(), cars: [], camRight })) throw new Error(`uturnclip: no street in city ${seed}`);
    }
    createLayout(makeRng(7));
    const street = pickStreet({ network: cityNetwork(), cars: [], camRight });
    if (!street) throw new Error('uturnclip: no street to film in an empty city');
    if (street.forward.x * camRight.x + street.forward.z * camRight.z <= 0) throw new Error('uturnclip: street runs right to left');
    const parked = [{ x: street.centre.x, z: street.centre.z }];
    const again = pickStreet({ network: cityNetwork(), cars: parked, camRight });
    if (again && Math.hypot(again.centre.x - street.centre.x, again.centre.z - street.centre.z) < 1) {
      throw new Error('uturnclip: picked a street with a car parked on it');
    }
  }

  // An item the player sets off has its page in the garage (game/shoppage.js), and every page its clip.
  {
    const { PARTS } = await import('../src/game/upgrades.js');
    const { SHOP_PAGES } = await import('../src/game/shoppage.js');
    for (const part of Object.values(PARTS)) if (part.tap && !SHOP_PAGES[part.id]) throw new Error(`shoppage: nothing says how to use ${part.id}`);
    for (const [id, page] of Object.entries(SHOP_PAGES)) if (!existsSync(new URL(page.clip))) throw new Error(`shoppage: no clip for ${id}`);
  }

  // The drift's clip (game/driftclip.js): the reel has to come up the approach in its own lane, go
  // round to the left and leave up the exit, on the keys' timeline; and the corner picker has to
  // find a corner in the shipped city whose turn is the recorded one, and refuse a blocked one.
  {
    // The front page's words and the strips' beats (game/headlines.js, game/shiftstrips.js).
    const { headlineFor, MISSED } = await import('../src/game/headlines.js');
    const { stripScale, stripCount, stripsHide, STRIP_BEATS } = await import('../src/game/shiftstrips.js');
    const miss = (need, got, turn = 0) => headlineFor({ ending: 'missed', shift: 4, need, got, turn }).headline;
    if (miss(5, 4) !== 'SO CLOSE! 1 RIDER SHORT' || miss(5, 3) !== 'SO CLOSE! 2 RIDERS SHORT') throw new Error('headlines: a close miss');
    const far = [0, 1, 2, 3, 4].map((t) => miss(6, 2, t));
    if (new Set(far).size !== MISSED.length || far[4] !== far[0]) throw new Error(`headlines: the far misses do not take turns: ${far}`);
    if (headlineFor({ ending: 'busted', record: true, cash: 412 }).headline !== 'NEW RECORD: $412') throw new Error('headlines: a record is not the news');
    if (stripScale(0) !== 1 || stripScale(STRIP_BEATS.down) !== 0 || stripScale(5000, 4000) !== 1) throw new Error('shiftstrips: the sim does not stop and start again');
    // The controls are dead for as long as they are hidden, and a quick tap that sends the strips off never drives.
    if (!stripsHide(0) || !stripsHide(60000) || !stripsHide(4000 + STRIP_BEATS.back - 1, 4000) || stripsHide(4000 + STRIP_BEATS.back, 4000)) throw new Error('shiftstrips: the controls are not off while hidden');
    if (stripCount(0, 5, { from: 100, step: 90 }) !== 0 || stripCount(5000, 5, { from: 100, step: 90 }) !== 5) throw new Error('shiftstrips: the count');
    // "New this shift" follows the game's own rules: each is announced on the first shift that has any, once.
    const { freshFor, stripWords, FRESH } = await import('../src/game/shiftstrips.js');
    const { patrolsFor } = await import('../src/game/waves.js');
    const { perShift, SPECIAL_FROM_SHIFT } = await import('../src/game/specialriders.js');
    const { shiftRobos, SHIFT_ROBOS } = await import('../src/game/robotaxi.js');
    const { planned, carsFor, streetFor } = await import('../src/game/shiftplan.js');
    const brings = { cops: patrolsFor, vips: perShift, robos: (n) => shiftRobos(n).count, parcels: (n) => planned('parcels', n) };
    const said = Array.from({ length: 12 }, (_, i) => freshFor(i + 1, brings));
    for (const key of Object.keys(FRESH)) {
      const first = 1 + Array.from({ length: 12 }, (_, i) => brings[key](i + 1)).findIndex((n) => n > 0);
      if (said.filter((k) => k === key).length !== 1 || said[first - 1] !== key) throw new Error(`shiftstrips: ${key} is not announced once, on shift ${first}: ${said}`);
    }
    if (said[0] !== null || said[SPECIAL_FROM_SHIFT - 1] !== 'vips' || said[SHIFT_ROBOS.from - 1] !== 'robos') throw new Error(`shiftstrips: what is new each shift: ${said}`);
    // A shift is about one thing until it has had each of them alone: 2 to 5 bring one apiece.
    for (const n of [2, 3, 4, 5]) if (Object.values(brings).filter((count) => count(n) > 0).length !== 1) throw new Error(`shiftplan: shift ${n} is not about one thing`);
    if (Object.values(brings).filter((count) => count(6) > 0).length !== 3 || Object.values(brings).some((count) => !(count(7) > 0 && count(40) > 0))) throw new Error('shiftplan: all but robo-taxis at shift 6, everything from 7');
    // The road holds 12 vehicles, cops and robo-taxis counted, and 13 at the most for the 6 ordinary cars it keeps.
    const road = Array.from({ length: 12 }, (_, i) => carsFor(12, patrolsFor(i + 1), shiftRobos(i + 1).count));
    if (road.join() !== '12,10,12,10,12,10,8,7,6,6,6,6') throw new Error(`shiftplan: ordinary cars a shift: ${road}`);
    // The street is rationed in every shift with robo-taxis, and in no other.
    for (let n = 1; n < 14; n += 1) if (Boolean(streetFor(n)) !== shiftRobos(n).count > 0) throw new Error(`shiftplan: the street in shift ${n}`);
    if (freshFor(SHIFT_ROBOS.from, { ...brings, robos: () => 0 }) !== null) throw new Error('shiftstrips: robo-taxis announced with them switched off');
    if (stripWords({ kind: 'next', shift: 2, need: 3, seconds: 120, fresh: 'cops' }).line !== 'Cops' || stripWords({ kind: 'next', shift: 6, need: 7, seconds: 120 }).line !== 'Ready?') throw new Error('shiftstrips: the line of a next shift');
  }
  {
    const { reelAt, clipKeys, pickCorner, CLIP_LOOP, TAP } = await import('../src/game/driftclip.js');
    const { MOVES } = await import('../src/game/newmove.js');
    const start = reelAt(0);
    const end = reelAt(CLIP_LOOP);
    if (!(start.along < -20 && start.lateral > 0)) throw new Error('driftclip: does not come up the approach');
    if (!(end.lateral < -15 && Math.abs(end.along - 2) < 1)) throw new Error('driftclip: does not leave up the exit lane');
    if (Math.abs(end.yaw - start.yaw - Math.PI / 2) > 0.15) throw new Error('driftclip: not a left turn');
    if (!(reelAt(TAP).along < -4)) throw new Error('driftclip: the tap lands after the corner');
    const k = clipKeys(CLIP_LOOP * 0.7);
    if (!(k.boost.lit && k.brake.lit && k.kick.lit)) throw new Error('driftclip: keys not all lit late in the loop');
    if (clipKeys(0).boost.lit) throw new Error('driftclip: the loop opens with a key already lit');
    // Every key on each card's pedal row is one its clip presses.
    const { clipKeys: uturnKeys } = await import('../src/game/uturnclip.js');
    for (const [move, keys] of [[MOVES.uturn, uturnKeys(0)], [MOVES.drift, k]]) {
      for (const [name] of move.keys) if (!(name in keys)) throw new Error(`newmove: ${move.line} has no key ${name}`);
    }
    // Drift first (Tyler, 2026-10-30), then the overtake, then the U-turn: in key order (main.js walks
    // MOVES that way) and in `after`.
    const order = Object.keys(MOVES).join();
    if (order !== 'drift,overtake,uturn') throw new Error(`newmove: moves taught as ${order}`);
    const afters = Object.values(MOVES).map((m) => m.after);
    if (afters.some((a, i) => i && a <= afters[i - 1])) throw new Error('newmove: a move unlocks no later than the one before it');
    const { createLayout } = await import('../src/city/layout.js');
    const { cityNetwork } = await import('../src/city/roadnet.js');
    const { makeRng } = await import('../src/util/rng.js');
    const camRight = { x: Math.SQRT1_2, z: -Math.SQRT1_2 };
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      createLayout(makeRng(seed));
      if (!pickCorner({ network: cityNetwork(), cars: [], camRight })) throw new Error(`driftclip: no corner in city ${seed}`);
    }
    createLayout(makeRng(7));
    const corner = pickCorner({ network: cityNetwork(), cars: [], camRight });
    if (!corner) throw new Error('driftclip: no corner to film in an empty city');
    const parked = [{ x: corner.centre.x, z: corner.centre.z }];
    const again = pickCorner({ network: cityNetwork(), cars: parked, camRight });
    if (again && Math.hypot(again.centre.x - corner.centre.x, again.centre.z - corner.centre.z) < 1) {
      throw new Error('driftclip: picked a corner with a car parked on it');
    }
  }

  // The depot's card (game/repairclip.js): the visit it acts has to never drive the car through a door that is not up, turn it round only while the door
  // is down to its gap, and leave it on the lane heading away; and the card is not a move.
  {
    const { scriptVisit, CLIP_REPAIR } = await import('../src/game/repairclip.js');
    const { REPAIR_GAP, entryPath } = await import('../src/game/opening.js');
    const { REPAIR, MOVES } = await import('../src/game/newmove.js');
    const { garageSite } = await import('../src/city/garage.js');
    const { TAXI_TAILPIPE_BACK } = await import('../src/geometry/taxi.js');
    const { createLayout } = await import('../src/city/layout.js');
    const { makeRng } = await import('../src/util/rng.js');
    if (REPAIR.keys.length) throw new Error('repairclip: the depot card has a pedal row');
    if (Object.values(MOVES).some((m) => m.seenKey === REPAIR.seenKey)) throw new Error('newmove: the depot card shares a move\'s seen flag');
    for (const seed of [1, 2, 3]) {
      const site = garageSite(createLayout(makeRng(seed)).garageBlock);
      const { frames, step } = scriptVisit(site);
      const swap = frames.findIndex((f) => f.repaired);
      if (swap < 0 || Math.abs(frames[swap].door - REPAIR_GAP) > 1e-6) throw new Error('repairclip: the car is turned round with the door not at its gap');
      const working = frames.filter((f) => f.work).length * step;
      if (Math.abs(working - CLIP_REPAIR) > 2 * step) throw new Error(`repairclip: the shop works ${working.toFixed(2)}s`);
      for (const f of frames) {
        const across = f.x - TAXI_TAILPIPE_BACK < site.curtainX && f.x + TAXI_TAILPIPE_BACK > site.curtainX
          && Math.abs(f.z - site.doorZ) < 2;
        if (across && f.door < 0.99) throw new Error(`repairclip: the car crosses the door at ${f.door.toFixed(2)} open (${f.phase})`);
      }
      const last = frames.at(-1);
      const mouth = entryPath(site).mouth;
      if (!(Math.abs(last.yaw + Math.PI / 2) < 1e-6 && last.z > site.doorZ + site.turnR && Math.abs(last.x - mouth.x) < 0.01)) {
        throw new Error('repairclip: does not leave up the lane');
      }
    }
    createLayout(makeRng(7));
  }

  // The crash replay's tape, played back rather than trusted (game/replay.js). Three things it
  // has to get right and none of them throws when it gets them wrong: a car moving between two
  // samples is drawn between them, a pool slot reused for a new particle *snaps* rather than flying
  // the particle in across the map, and the live frame comes back exactly when the replay hands
  // over. Plus the wreck it scrubs alongside: a struck car's shell must not exist before the impact.
  {
    const THREE = await import('three');
    const { createTape } = await import('../src/game/replay.js');
    const { createWreckage } = await import('../src/game/wreckage.js');
    const scene = new THREE.Scene();
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    const root = new THREE.Group();
    scene.add(root);
    const at = (i, x) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, 0));
    const xOf = (i) => mesh.instanceMatrix.array[i * 16 + 12];
    const tape = createTape(scene, { roots: [root] });
    at(0, 0); at(1, 0); root.position.x = 0; tape.record(0);
    at(0, 1); at(1, 50); root.position.x = 2; tape.record(1 / 30);
    at(0, 7); at(1, 9); root.position.x = 9;
    tape.capture();
    tape.apply(1 / 60);
    const fail = [];
    if (Math.abs(xOf(0) - 0.5) > 1e-6) fail.push(`lerp drew ${xOf(0)} for 0.5`);
    if (xOf(1) !== 50) fail.push(`a 50-unit jump drew ${xOf(1)}, not a snap to 50`);
    if (Math.abs(root.position.x - 1) > 1e-6) fail.push(`node drew ${root.position.x} for 1`);
    tape.restore();
    if (xOf(0) !== 7 || xOf(1) !== 9 || root.position.x !== 9) fail.push('restore did not put the live frame back');
    // A struck car is retired to a zero matrix on the impact frame, whose sample is forced at t0,
    // and its shell only exists from t0 on. Nearest-sample hid the instance for the back half of
    // the gap before it, so the car blinked out just before every replay cut's blast.
    {
      const retire = createTape(scene, { roots: [] });
      at(0, 3);
      retire.record(0);
      mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
      retire.record(1 / 30, true);
      retire.apply(0.9 / 30);
      if (xOf(0) !== 3) fail.push('a retired instance vanished before the sample that retires it');
      retire.apply(1 / 30);
      if (!(mesh.instanceMatrix.array[0] === 0)) fail.push('a retired instance survived its own sample');
    }
    // The same blink on a taped *node*: the patrol cruiser is a group of its own, not an instance,
    // and `police.shed()` hides it on the impact frame its shell is copied out on. Nearest-sample
    // visibility hid it for the back half of the gap while the shell was still hidden — the cop car
    // flashed out just before every replay cut's blast.
    {
      const cruiser = new THREE.Group();
      scene.add(cruiser);
      const shed = createTape(scene, { roots: [cruiser] });
      shed.record(0);
      cruiser.visible = false;
      shed.record(1 / 30, true);
      shed.apply(0.9 / 30);
      if (!cruiser.visible) fail.push('a shed node vanished before the sample that sheds it');
      shed.apply(1 / 30);
      if (cruiser.visible) fail.push('a shed node survived its own sample');
      scene.remove(cruiser);
    }
    // A clip lifted out of the ring (the highlight reel, game/highlights.js) plays the same after the
    // ring has gone round twice, hides a vehicle that only turned up later and empties a pool that
    // was empty then; and a lift that starts too late says so rather than handing back a torn clip.
    {
      const stage = new THREE.Scene();
      const pool = () => {
        const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2);
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        stage.add(m);
        return m;
      };
      const cars = pool();
      const sparks = pool();
      const put = (m, i, x, s = 1) => m.setMatrixAt(i, new THREE.Matrix4().makeScale(s, s, s).setPosition(x, 0, 0));
      const taxi = new THREE.Group();
      const late = new THREE.Group();
      stage.add(taxi, late);
      const roots = [taxi];
      const ring = createTape(stage, { roots });
      const roll = (from, to, lit) => {
        for (let k = from; k < to; k++) {
          put(cars, 0, k * 0.1); put(cars, 1, 0, 0);
          put(sparks, 0, 5, lit ? 1 : 0); put(sparks, 1, 5, 0);
          taxi.position.x = k * 0.2;
          ring.record(k / 30);
        }
      };
      roll(0, 60, false);
      const stale = ring.lift(0, 1);
      const job = ring.lift(0.5, 1.5);
      while (!job.step(4));
      roots.push(late);
      roll(60, 400, true);
      ring.capture();
      const { clip } = job;
      if (!clip) fail.push('a clip lifted in time came back torn');
      else {
        clip.apply(1 + 1 / 60);
        if (Math.abs(cars.instanceMatrix.array[12] - 3.05) > 1e-4) fail.push(`a clip drew ${cars.instanceMatrix.array[12]} for 3.05`);
        if (Math.abs(taxi.position.x - 6.1) > 1e-4) fail.push(`a clip's node drew ${taxi.position.x} for 6.1`);
        if (sparks.count !== 0) fail.push('a pool that was empty in the clip still drew');
        if (late.visible) fail.push('a vehicle from after the clip was drawn in it');
        ring.restore();
        if (sparks.count !== 2 || !late.visible || Math.abs(taxi.position.x - 79.8) > 1e-4) fail.push('restore after a clip did not put the live frame back');
      }
      while (!stale.step(4));
      if (stale.clip) fail.push('a lift the ring overtook handed back a clip');
    }
    const wreckage = createWreckage();
    const shell = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    wreckage.take(shell, { hideBefore: true });
    wreckage.seek(-0.5);
    if (shell.visible) fail.push('a struck shell drew before its impact');
    wreckage.seek();
    if (!shell.visible) fail.push('seek() did not hand the shell back');
    if (fail.length) throw new Error(`replay tape: ${fail.join('; ')}`);
  }

  // The replay's angles (pickYaws in game/replay.js): three of them, never two within 60° of each
  // other, none looking square down a street, and a crash on the coast not framed against more open
  // sky, over its three cuts, than play's own view of it shows — give or take two of skyInFrame's
  // twelve samples. On average, because a corner of the island has sea on two sides and three cuts
  // 60° apart cannot all keep it out of frame. With no city occluders installed every direction sees
  // the wreck, so the sky is the only thing left to choose on — which is exactly what isolates it.
  // Seeded, so the jitter cannot pass this by luck.
  {
    const THREE = await import('three');
    const { pickYaws, skyInFrame } = await import('../src/game/replay.js');
    const { clearCityOccluders } = await import('../src/game/sightline.js');
    const { HALF_SPAN_X, HALF_SPAN_Z } = await import('../src/city/grid.js');
    const { makeRng } = await import('../src/util/rng.js');
    clearCityOccluders();
    const rng = makeRng(5);
    const fail = [];
    for (const [x, z] of [[HALF_SPAN_X - 2, 0], [HALF_SPAN_X - 2, HALF_SPAN_Z - 2], [0, -HALF_SPAN_Z + 2], [0, 0]]) {
      const points = [{ x, y: 0.8, z, weight: 3 }, { x: x - 6, y: 0.8, z, weight: 1 }, { x: x - 12, y: 0.8, z, weight: 1 }];
      const play = skyInFrame(x, z, 0);
      for (let trial = 0; trial < 6; trial++) {
        const yaws = pickYaws(points, () => rng.next());
        if (yaws.length !== 3) { fail.push(`${yaws.length} yaws`); break; }
        let sky = 0;
        for (let i = 0; i < 3; i++) {
          for (let k = i + 1; k < 3; k++) {
            const d = Math.abs(THREE.MathUtils.radToDeg(yaws[i] - yaws[k])) % 360;
            if (Math.min(d, 360 - d) < 60 - 1e-6) fail.push(`cuts ${i} and ${k} ${Math.min(d, 360 - d).toFixed(0)}° apart`);
          }
          sky += skyInFrame(x, z, yaws[i]) / 3;
          // And never square to the streets, which flattens the city into a plan (MIN_OFF_GRID).
          const deg = ((THREE.MathUtils.radToDeg(yaws[i]) % 360) + 360) % 360;
          if (Math.abs(((deg + 45) % 90) - 45) > 15 + 1e-6) fail.push(`cut ${i} at ${deg.toFixed(0)}° looks down a street`);
        }
        if (sky > play + 2 / 12 + 1e-6) fail.push(`cuts at (${x}, ${z}) are ${(sky * 100).toFixed(0)}% sky against play's ${(play * 100).toFixed(0)}%`);
      }
    }
    if (fail.length) throw new Error(`replay angles: ${[...new Set(fail)].join('; ')}`);
  }

  // The driver thrown through the windscreen (game/ejection.js). A closed form like the wreck, so
  // the same promises: stepped and scrubbed agree, it never goes through the road, it comes to rest
  // lying down, and it does not exist before the impact. Plus the one it got wrong at first: thrown
  // along the taxi's heading it could land inside a building, so a sweep of headings from a
  // junction must every one come to rest on the road.
  {
    const THREE = await import('three');
    const { createEjection, EMERGE } = await import('../src/game/ejection.js');
    const { TAXI_DRIVER_SEAT, TAXI_SCALE } = await import('../src/geometry/taxi.js');
    const { CAR_LEN } = await import('../src/sim/traffic.js');
    const { GRID_I, GRID_J, blockBounds, lineX, lineZ } = await import('../src/city/grid.js');
    const scene = new THREE.Scene();
    const lands = [];
    const ej = createEjection(scene, { roadY: 0, onLand: (x, z, hard) => lands.push(hard) });
    ej.fire({ x: lineX(2), z: lineZ(3), yaw: 0, closing: 21, side: 1 });
    const fail = [];
    let low = Infinity;
    for (let n = 0; n < 180; n++) {
      ej.update(1 / 60);
      low = Math.min(low, ej.group.position.y);
    }
    const end = ej.group.position.clone();
    const reach = Math.hypot(end.x - lineX(2), end.z - lineZ(3));
    if (low < 0.25) fail.push(`dipped to y ${low.toFixed(2)}`);
    if (Math.abs(end.y - 0.3) > 1e-3) fail.push(`rests at y ${end.y.toFixed(3)}, not lying`);
    if (!(reach > 9 && reach < 13)) fail.push(`landed ${reach.toFixed(1)} units out down an open street`);
    // Graded by the hit: the hardest throw goes higher, spins faster and lands further than one that
    // only just ejects — the first version saturated at 25.7 and threw every head-on the same.
    {
      const { EJECT_CLOSING } = await import('../src/game/ejection.js');
      const measure = (closing) => {
        const e = createEjection(new THREE.Scene(), { roadY: 0 });
        e.fire({ x: lineX(2), z: lineZ(3), yaw: 0, closing, side: 1 });
        let apex = 0;
        let turn = 0;
        for (let n = 0; n < 12; n++) {
          e.update(1 / 60);
          apex = Math.max(apex, e.group.position.y);
        }
        turn = e.group.children[0].rotation.x;
        for (let n = 0; n < 168; n++) { e.update(1 / 60); apex = Math.max(apex, e.group.position.y); }
        const p = e.group.position;
        return { apex, turn, reach: Math.hypot(p.x - lineX(2), p.z - lineZ(3)), air: e.airTime() };
      };
      const soft = measure(EJECT_CLOSING);
      const hard = measure(34);
      const harder = measure(40);
      if (!(hard.apex > soft.apex * 1.8)) fail.push(`apex ${soft.apex.toFixed(2)} → ${hard.apex.toFixed(2)}, not graded`);
      if (!(hard.turn > soft.turn * 1.8)) fail.push(`spin at 0.2s ${soft.turn.toFixed(2)} → ${hard.turn.toFixed(2)}, not graded`);
      if (!(hard.reach > soft.reach * 1.8 && hard.reach < 19)) fail.push(`reach ${soft.reach.toFixed(1)} → ${hard.reach.toFixed(1)}`);
      if (Math.abs(harder.reach - hard.reach) > 1e-6) fail.push('a hit past the top of the band threw differently');
    }
    const inBlock = (x, z) => {
      for (let bi = 0; bi < GRID_I; bi++) {
        for (let bj = 0; bj < GRID_J; bj++) {
          const b = blockBounds(bi, bj);
          if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return true;
        }
      }
      return false;
    };
    for (let k = 0; k < 24; k++) {
      const probe = createEjection(new THREE.Scene(), { roadY: 0 });
      probe.fire({ x: lineX(2), z: lineZ(3), yaw: (k / 24) * Math.PI * 2, closing: 34, side: k % 2 ? 1 : -1 });
      let through = false;
      for (let n = 0; n < 180; n++) {
        probe.update(1 / 60);
        if (probe.group.position.y < 1 && inBlock(probe.group.position.x, probe.group.position.z)) through = true;
      }
      if (through) { fail.push(`heading ${k}/24 put the driver on a block`); break; }
    }
    if (lands.length < 2) fail.push(`${lands.length} landings announced`);
    ej.seek(0.4);
    const scrubbed = ej.group.position.clone();
    const replayed = createEjection(new THREE.Scene(), { roadY: 0 });
    replayed.fire({ x: lineX(2), z: lineZ(3), yaw: 0, closing: 21, side: 1 });
    for (let n = 0; n < 24; n++) replayed.update(1 / 60);
    if (scrubbed.distanceTo(replayed.group.position) > 1e-6) fail.push('seek(0.4) disagrees with stepping to 0.4');
    // Comes out of the cab rather than popping into the air: solid from the first frame, small and
    // inside the cabin at the impact (behind the windscreen, below the roof, on the driver's side),
    // and full size on its arc once EMERGE is out. Fired at yaw 0, forward is +x and the driver's
    // side is −z.
    const torsoMat = () => ej.group.getObjectByProperty('isMesh', true).material;
    ej.seek(1);
    const full = ej.group.scale.x;
    ej.seek(0);
    const at0 = ej.group.position.clone().sub(new THREE.Vector3(lineX(2), 0, lineZ(3)));
    if (torsoMat().opacity !== 1 || torsoMat().transparent) fail.push(`opacity ${torsoMat().opacity} at the impact, not solid`);
    if (!(ej.group.scale.x < full * 0.35)) fail.push(`scale ${(ej.group.scale.x / full).toFixed(2)} of full at the impact`);
    const screenFwd = (-0.2 + CAR_LEN * 0.25) * TAXI_SCALE;
    if (!(at0.x < screenFwd && at0.z < 0 && Math.abs(at0.y - TAXI_DRIVER_SEAT.y) < 1e-6)) {
      fail.push(`starts at (${at0.x.toFixed(2)}, ${at0.y.toFixed(2)}, ${at0.z.toFixed(2)}), not in the driver's seat`);
    }
    ej.seek(EMERGE / 2);
    const half = ej.group.scale.x / full;
    if (!(half > 0.6 && half < 1)) fail.push(`scale ${half.toFixed(2)} of full halfway out`);
    ej.seek(EMERGE);
    if (Math.abs(ej.group.scale.x - full) > 1e-9) fail.push('not full size once out of the cab');
    ej.seek(-0.1);
    if (ej.group.visible) fail.push('drew before the impact');
    ej.seek();
    if (!ej.group.visible || ej.group.position.distanceTo(end) > 1e-6) fail.push('seek() did not hand it back');
    // Riders and the thrown driver are never traced by the taxi's ghost rim: every figure stamps
    // the ghost mask where it draws (geometry/person.js).
    {
      const { createPerson } = await import('../src/geometry/person.js');
      const { GHOST_REF } = await import('../src/geometry/ghostoutline.js');
      const rider = createPerson();
      const unstamped = [...rider.meshes, ...ej.group.children.flatMap((c) => {
        const out = [];
        c.traverse((o) => { if (o.isMesh) out.push(o); });
        return out;
      })].filter((m) => !(m.material.stencilWrite && m.material.stencilRef === GHOST_REF
        && m.material.stencilZPass === THREE.ReplaceStencilOp));
      if (unstamped.length) fail.push(`${unstamped.length} figure meshes would be traced by the ghost rim`);
    }
    if (fail.length) throw new Error(`ejection: ${fail.join('; ')}`);
  }

  // The windscreen glass that goes with the driver (game/windshield.js). The same closed-form
  // promises as the driver — stepped and scrubbed agree, nothing under the road, nothing before
  // the impact — plus that it comes to rest, and that a throw cut short by a wall cuts the glass
  // short with it.
  {
    const THREE = await import('three');
    const { createWindshield } = await import('../src/game/windshield.js');
    const { makeRng } = await import('../src/util/rng.js');
    const fail = [];
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const shards = (w) => Array.from({ length: w.mesh.count }, (_, k) => {
      w.mesh.getMatrixAt(k, m);
      m.decompose(p, q, sc);
      return { p: p.clone(), s: sc.x };
    });
    const spray = (scale) => {
      const w = createWindshield(new THREE.Scene(), { rng: makeRng(7), roadY: 0 });
      w.fire({ x: 0, z: 0, yaw: 0, scale });
      return w;
    };
    const w = spray(1);
    let low = Infinity;
    for (let n = 0; n < 150; n++) {
      w.update(1 / 60);
      for (const sh of shards(w)) low = Math.min(low, sh.p.y);
    }
    if (low < 0.04) fail.push(`a shard dipped to y ${low.toFixed(3)}`);
    if (!(w.airTime() < 1)) fail.push(`last shard down after ${w.airTime().toFixed(2)}s`);
    const end = shards(w);
    const far = Math.max(...end.map((sh) => sh.p.x));
    if (!(far > 6 && far < 18)) fail.push(`spray reaches ${far.toFixed(1)} down an open street`);
    if (!end.every((sh) => sh.p.x > -0.5)) fail.push('glass went backwards out of the windscreen');
    for (let n = 0; n < 60; n++) w.update(1 / 60);
    if (shards(w).some((sh, k) => sh.p.distanceTo(end[k].p) > 0.02)) fail.push('glass still sliding after 2.5s');
    const short = spray(0.3);
    for (let n = 0; n < 150; n++) short.update(1 / 60);
    const shortFar = Math.max(...shards(short).map((sh) => sh.p.x));
    if (!(shortFar < far * 0.5)) fail.push(`a 0.3 throw still sprays ${shortFar.toFixed(1)} against ${far.toFixed(1)}`);
    w.seek(0.3);
    const scrubbed = shards(w);
    const stepped = spray(1);
    for (let n = 0; n < 18; n++) stepped.update(1 / 60);
    if (shards(stepped).some((sh, k) => sh.p.distanceTo(scrubbed[k].p) > 1e-4)) fail.push('seek(0.3) disagrees with stepping to 0.3');
    w.seek(-0.1);
    if (shards(w).some((sh) => sh.s !== 0)) fail.push('drew before the impact');
    if (w.flash.scale.x !== 0) fail.push('flash drew before the impact');
    w.seek(0.05);
    if (!(w.flash.scale.x > 0.5)) fail.push(`flash only ${w.flash.scale.x.toFixed(2)} on the impact`);
    w.seek(0.5);
    if (w.flash.scale.x !== 0) fail.push('flash still up at 0.5s');
    // The pane left in the taxi: off until the screen breaks, back off on a reset, and its hole
    // faces out of the front of the cab (normal from the winding, not from computeVertexNormals).
    const { createTaxiMesh } = await import('../src/geometry/taxi.js');
    const taxi = createTaxiMesh();
    const screen = taxi.damage.screen;
    if (screen.scale.x !== 0) fail.push('the taxi starts with its screen broken');
    taxi.damage.breakScreen();
    if (screen.scale.x !== 1) fail.push('breakScreen() did not show it');
    {
      taxi.damage.reset();
      if (screen.scale.x !== 0) fail.push('reset() left the broken screen up');
      const pos = screen.geometry.attributes.position;
      const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
      let facing = 0;
      for (let t = 0; t < pos.count; t += 3) {
        a.fromBufferAttribute(pos, t); b.fromBufferAttribute(pos, t + 1); c.fromBufferAttribute(pos, t + 2);
        const n = b.clone().sub(a).cross(c.clone().sub(a));
        // The hole's fan is the only dark thing on it. The screen is bowed and leans back, so each of
        // its triangles faces ahead and up.
        if (screen.geometry.attributes.color.getX(t) < 0.1 && n.length() > 1e-9) facing += n.x > 0 && n.y > 0 ? 1 : -1;
      }
      if (facing < 9) fail.push(`broken screen's hole has ${facing} triangles facing forward`);
    }
    if (fail.length) throw new Error(`windshield: ${fail.join('; ')}`);
  }

  // Drive a whole day past the lights. Every keyframe gets applied, so a bad colour or a uniform
  // that moved out from under the daylight module surfaces here rather than at dusk in the browser.
  const daylight = createDaylight(world);
  let noon = 0;
  let midnight = 1;
  for (let step = 0; step < 240; step++) {
    daylight.update(DAY_SECONDS / 240);
    const hour = daylight.state.hour;
    if (hour > 12 && hour < 13) noon = world.sun.intensity;
    if (hour < 1) midnight = Math.min(midnight, world.sun.intensity);
  }
  if (!(noon > 3 && midnight < 0.05)) {
    throw new Error(`day/night flat: noon ${noon.toFixed(2)}, midnight ${midnight.toFixed(2)}`);
  }
  console.log(`ok    modules  all import and construct · sun ${midnight.toFixed(2)}→${noon.toFixed(2)}`);
} catch (error) {
  failures.push('modules');
  console.log(`FAIL  modules  ${error.message}`);
}

/** One tool in a process of its own: how it ended, what it said and how long it took. */
function runTool(tool) {
  return new Promise((resolve) => {
    const from = Date.now();
    const child = spawn('node', tool.args, { env: { ...process.env, ...tool.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const said = [];
    child.stdout.on('data', (d) => said.push(d));
    child.stderr.on('data', (d) => said.push(d));
    child.on('error', (e) => said.push(Buffer.from(`Error: ${e.message}`)));
    child.on('close', (status) => resolve({ status, out: Buffer.concat(said).toString(), seconds: (Date.now() - from) / 1000 }));
  });
}

// The long ones start first: a long one left for last runs by itself with every other core idle.
const queue = TOOLS.filter((tool) => wanted(tool.name)).sort((a, b) => (b.slow ?? 0) - (a.slow ?? 0));
const jobs = Math.max(1, Number(process.env.CHECK_JOBS) || availableParallelism());
await Promise.all(Array.from({ length: jobs }, async () => {
  for (let tool = queue.shift(); tool; tool = queue.shift()) {
    const { status, out, seconds } = await runTool(tool);
    const summary = out.match(tool.pick)?.[1] ?? '?';
    const ok = status === 0;
    if (!ok) failures.push(tool.name);

    console.log(`${ok ? 'ok  ' : 'FAIL'}  ${tool.name.padEnd(11)} ${`${seconds.toFixed(0)}s`.padStart(4)}  ${summary}`);

    // On failure, surface just the failing assertions rather than the whole log.
    if (!ok) {
      out.split('\n').filter((l) => /FAIL|ENDED|Error|MISS/.test(l)).slice(0, 8)
        .forEach((l) => console.log(`        ${l.trim()}`));
    }
    // A note is not a failure: something to do before the app ships, say, that a web change is free to leave.
    out.split('\n').filter((l) => l.startsWith('NOTE ')).forEach((l) => notes.push(l.slice(5)));
  }
}));

for (const note of notes) console.log(`\nNOTE  ${note}`);
console.log(`\n${failures.length ? `${failures.length} tool(s) failing: npm run check -- ${failures.join(' ')}` : asked.length ? 'green, of what was asked' : 'all green'} · ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(failures.length ? 1 : 0);
