import * as THREE from 'three';
import { forWebGL } from '../util/gpu.js';
import { PALETTE, color } from '../palette.js';
import { PROC_DEFAULTS as P } from '../city/procdefaults.js';
import { BODY_EULER_ORDER, unlitMaterial } from '../util/geo.js';
import { makeRng } from '../util/rng.js';
import { cullEmptyPools } from '../util/emptypools.js';
import { createViewport } from '../util/viewport.js';
import {
  createTaxiMesh, TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_HEIGHT, TAXI_SCALE,
  TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK, TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK, TAXI_SIDE_PIPES, TAXI_ROCKET_PIPE,
} from '../geometry/taxi.js';
import { ROOF_SIGN, POP_IN as SIGN_POP_IN } from '../geometry/roofsign.js';
import { setGhostOutlines } from '../geometry/ghostoutline.js';
import { FLAME_LEN } from './locoflame.js';
import { VIEW_DIR, DISTANCE } from './camera.js';
import { SUN } from './scene.js';
import { createDust } from './dust.js';
import { createSparks } from './sparks.js';
import { createFlames } from './flames.js';
import { createLocoFlame } from './locoflame.js';
import { createBlast } from './blast.js';
import { createSkidMarks } from './skidmarks.js';
import { createSplashSound } from './splashsound.js';
import { createSplashStars, pickSplashPart, wearSplashPart } from './splashparts.js';
import { buildLogo, createDebris, LOGO_HEIGHT, DEPTH as LOGO_DEPTH } from './splashlogo.js';

/**
 * The startup screen: ROCKET RIDES in white block letters on black (game/splashlogo.js), and the
 * taxi coming down out of the sky through them, smashing the word to pieces, onto a patch of asphalt
 * that fades up under it — the Big Air landing's dust ring, shockwave and sparks — bouncing, then lighting
 * Loco Mode, lifting its nose and firing off the edge of the frame. Then the title menu.
 *
 * **It exists to cover the load, and it cannot animate *during* the load.** `main.js` builds the
 * whole city in one synchronous task (13.1 s of it under headless SwiftShader, one long task with
 * nothing in between), so nothing on the page can move while it runs. The order is therefore:
 * black while the game loads and evaluates (`src/boot.js` imports it behind this), then the drop
 * on a page that is no longer busy. The black is the point as much as the taxi — the page, the web
 * view and the iOS launch screen used to be the sky's pale blue, which is what a cold start showed
 * for as long as the load took (see `html.booting` in index.html).
 *
 * **Its own renderer and its own tiny scene.** The city's renderer has shadow maps, AO, bloom and a
 * governor between it and a frame; this is one disc, one car and four effect pools, so it gets a
 * context of its own and gives it back (`forceContextLoss`) when it is done.
 *
 * **Everything is built before the game is imported, on purpose.** `propMaterial()` bakes the AO
 * and cloud-shadow decisions into the shader at creation (util/geo.js), and those switches are
 * thrown by `main.js` as it boots. A taxi made afterwards would compile against the city's SSAO
 * buffer and sample the occlusion of whatever building stood at that pixel in a frame it never drew.
 * Built and compiled first, it is the plain car.
 *
 * **The city does not draw underneath it.** `splashCovers()` is read at the top of main.js's frame:
 * while the drop is on screen the city skips its frames outright. It gets a few frames first,
 * behind the black (`WARM_FRAMES`), so its first-draw shader links happen where they cannot
 * stutter the drop — and the last of those frames, still on its canvas, is the menu the fade
 * reveals. The city picks up again once the screen is gone.
 */

// --- Timeline, in seconds from the moment the drop is allowed to start ------------------------
/**
 * The logo (game/splashlogo.js) is on unless `?splashlogo=classic`, which is the plain drop onto the
 * asphalt as it first shipped. Headless (the probe) it is on.
 */
export const LOGO = typeof window === 'undefined'
  || new URLSearchParams(window.location.search).get('splashlogo') !== 'classic';
/**
 * The word stands on screen *through* the load (Tyler, 2026-10-25: a cold start on iOS was ~5s of
 * black). `createSplash` draws the whole word once, before `boot.js` imports the game, and that
 * frame is what stays on screen while main.js blocks the page — the compositor keeps a canvas's
 * last presented frame whatever the main thread is doing. The run then picks up the timeline at
 * `WAIT_START`, past the pop-in, so the word that was already standing is the word the car comes
 * down through: no cut, and no second entrance. `?splashwait=classic` is the black load and the
 * letters popping up afterwards, as it first shipped.
 */
export const WAIT_LOGO = typeof window === 'undefined'
  || new URLSearchParams(window.location.search).get('splashwait') !== 'classic';
/** The letters popping up out of the black one after another, left to right and down the lines. */
const LOGO_POP_FROM = 0.12;
const LOGO_POP_STAGGER = 0.045;
const LOGO_POP = 0.3;
/**
 * When the car starts to fall: once the whole word has stood there long enough to be read — about
 * half a second after the last letter lands. Without the logo, the asphalt fading up first.
 */
export const STAGE_IN = LOGO ? 1.35 : 0.3;
/**
 * Where the run's clock starts. With the word already up through the load it has been read, so the
 * car falls after a short beat (0.3s) rather than the half second after the last pop.
 */
export const WAIT_START = LOGO && WAIT_LOGO ? STAGE_IN - 0.3 : 0;
/** Falling, from above the top of the frame to the road. Fast: it is a slam, not a descent. */
export const FALL = 0.42;
/**
 * The asphalt: with the logo it fades up *during* the fall, so the word stands on pure black and the
 * road arrives with the car; without, it fades up first and the car falls onto it.
 */
const PATCH_FROM = LOGO ? STAGE_IN : 0;
const PATCH_IN = LOGO ? FALL : STAGE_IN;
/**
 * The hit-stop on the frame the car meets the word: the whole scene runs at `HIT_STOP_RATE` for
 * `HIT_STOP` seconds of real time. The fall covers the word's three and a half units in about four
 * frames, and at full speed the smash was over before it could be seen to happen.
 */
const HIT_STOP = 0.11;
const HIT_STOP_RATE = 0.12;
/** When the tyres first touch. */
export const LAND = STAGE_IN + FALL;
/**
 * The bounces after the slam: apex heights in world units, under their own gravity. The fall's
 * gravity (whatever it takes to cover the frame in `FALL`) is ~340 u/s² — at that rate a 1.2-unit
 * bounce is over in a sixth of a second and reads as a twitch. 60 lets the car hang.
 */
export const BOUNCES = [1.15, 0.32];
const BOUNCE_G = 60;
const bounceTime = (h) => 2 * Math.sqrt((2 * h) / BOUNCE_G);
/** Every touchdown: the slam, then the end of each bounce. */
export const TOUCHDOWNS = BOUNCES.reduce((at, h) => [...at, at.at(-1) + bounceTime(h)], [LAND]);
/**
 * The burnout before the launch (Tyler, 2026-10-26: "give it a hot beat ... a little burnout, like a
 * tire spin and smoke, and then it launches off"). The car sits still for `SETTLE` after the last
 * bounce, then squats on its back axle and shivers for `BURNOUT` with smoke pouring off the back
 * tyres and rubber going down under them, creeping `BURN_CREEP` against the brake, and only then
 * lights Loco Mode. The first cut sat 0.32s and went, which read as the car never stopping at all —
 * the bounces were still settling on the frame it left. `?splashburnout=classic` is that cut.
 * The squat and shiver are the race start's burnout (`raceBurnout` in main.js), same rates.
 */
export const BURNS = typeof window === 'undefined'
  || new URLSearchParams(window.location.search).get('splashburnout') !== 'classic';
export const SETTLE = BURNS ? 0.28 : 0.32;
export const BURNOUT = BURNS ? 0.7 : 0;
const BURN_SQUAT = 0.035;
const BURN_SHIVER = 0.018;
const BURN_CREEP = 0.35;
/** When the back tyres start to spin. */
export const BURN_FROM = TOUCHDOWNS.at(-1) + SETTLE;
/** Loco Mode lights, and the car goes. */
export const IGNITE = BURN_FROM + BURNOUT;
/**
 * The roof sign pops up out of the roof once the car is down (Tyler, 2026-12-21: "like it's ready
 * to pick up a rider"): the same pop the game plays when a fare gets out (geometry/roofsign.js),
 * timed to land on the frame the burnout starts, so the beat reads lands, lights up, goes. That puts
 * its take-off on the first bounce's touchdown, after the slam rather than inside it — off the slam
 * it was one more thing in the air among the letters. The car falls with a bare roof until then.
 * `?splashsign=classic` keeps the sign lit on the roof the whole way down, as it was.
 */
export const SIGN_POP = ROOF_SIGN && (typeof window === 'undefined'
  || new URLSearchParams(window.location.search).get('splashsign') !== 'classic');
export const SIGN_POP_AT = BURN_FROM - SIGN_POP_IN;
/** Launch acceleration, u/s², and the wheelie it lifts into. */
export const LAUNCH_ACCEL = 70;
export const WHEELIE = 0.3;        // rad, ~17°
const WHEELIE_RATE = 9;            // per second, the nose coming up
/**
 * How long the empty patch holds after the car has gone — skid marks, the dust settling, the
 * backfire fading — before the fade to the menu. Tyler's beat: "have the taxi fully exit, wait 1s,
 * then fade". The first cut faded 0.8s after ignition, with the car still on its way out.
 */
export const HOLD = 1;
export const FADE = 0.4;
/** A tap anywhere skips to the fade, and a skipped fade is quicker. */
const SKIP_FADE = 0.22;
/** City frames drawn behind the black before the drop starts — see the module note. */
const WARM_FRAMES = 3;

// --- Staging ----------------------------------------------------------------------------------
/** The patch: solid out to `SOLID` of its radius, faded to black by the edge. */
export const DISC_R = 6;
const DISC_SOLID = 0.28;
/** What the frame has to fit: the patch across, and some sky above it for the car to fall through. */
const FIT_HALF_W = 6.5;
const FIT_HALF_H = 6.5;
/**
 * Two cameras. The default is low and side-on, the way a car advert shoots a launch: the drop reads
 * as a drop, the bounce as a bounce, and the wheelie in profile, which is the one angle it has a
 * silhouette from. The car faces +x and leaves off the right edge. `?splashcam=classic` is the first
 * cut, the game's own 33° three-quarter view, with the car heading north (up-screen and right).
 *
 * The side camera's elevation is a trade: at 0° the patch is a line and the dust ring a smear, much
 * above 20° and it stops reading as profile. 15° keeps the disc a readable ellipse (3.1 units tall
 * on screen for 12 across) and the car still side-on.
 */
const SIDE_ELEVATION = THREE.MathUtils.degToRad(15);
export const SPLASH_VIEWS = {
  side: {
    dir: new THREE.Vector3(0, Math.sin(SIDE_ELEVATION), Math.cos(SIDE_ELEVATION)),
    heading: 0,
    // Tighter across than the patch: side-on, the car is the whole subject, and the patch's own edge
    // is a fade to black anyway. At 6.5 on a phone it was a third of the frame's width.
    fitHalfW: 5,
  },
  quarter: { dir: VIEW_DIR.clone().normalize(), heading: Math.PI / 2, fitHalfW: FIT_HALF_W },
};
for (const v of Object.values(SPLASH_VIEWS)) {
  /** Screen right and screen up, as world directions, and screen height per unit of world height. */
  v.right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), v.dir).normalize();
  v.up = new THREE.Vector3().crossVectors(v.right, v.dir).normalize();
  v.rise = Math.sqrt(1 - v.dir.y * v.dir.y);
}
let view = SPLASH_VIEWS.side;
if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('splashcam') === 'classic') {
  view = SPLASH_VIEWS.quarter;
}
/** The camera in use; the probe walks both. */
export function splashView() { return view; }
export function setSplashView(name) { view = SPLASH_VIEWS[name]; }
/** The quarter-turn and a bit it unwinds on the way down, so it tumbles in rather than lowering. */
const FALL_SPIN = 1.1;
/**
 * It lands turned a little toward the camera and steers left out of it (Tyler, 2026-12-27: "the tiniest
 * bit of y-axis rotation so you get a little more of the headlights ... burn out, steer, and then drive
 * off"). `LAND_ANGLE` is how far, side camera only: the three-quarter one already shows the lamps. The
 * front wheels go over to the way out as the car settles; the burnout swings the tail round about the
 * front axle for `SWING` of the angle, and the launch drives off the rest, its nose along its own path.
 * `?splashangle=classic` lands dead side-on and leaves in a straight line.
 */
export const ANGLED = typeof window === 'undefined'
  || new URLSearchParams(window.location.search).get('splashangle') !== 'classic';
export const LAND_ANGLE = ANGLED ? THREE.MathUtils.degToRad(20) : 0;
const SWING = 0.65;
/** The burnout's own beat before the tail lets go, as a fraction of it. */
const SWING_FROM = 0.2;
/** How far the launch travels while the rest of the angle falls to 1/e. Straight by the frame's edge. */
const STRAIGHTEN = 2;
/** The front wheels turn further than the car has to, or the lock is too slight to see. */
const LOCK_GAIN = 1.4;
const smooth = (u) => { const k = Math.max(0, Math.min(1, u)); return k * k * (3 - 2 * k); };
/** The drawn body's half-length is `TAXI_TAILPIPE_BACK`. Not the sim's 1.7 / 2. */
const HALF_W = (1.7 / 2) * TAXI_SCALE;

/** The frustum half-height for a viewport: whichever of the two fits binds. */
export function splashZoom(aspect) {
  return Math.max(FIT_HALF_H, view.fitHalfW / aspect);
}

/**
 * The road sits three quarters of the way down the frame and the word dead centre (Tyler,
 * 2026-10-23). With the road at the middle, as it was, the word stood above it and read high: on a
 * phone its centre was 39% of the way down. So the camera aims half a frustum above the road, and
 * the word stands as high as it has to for its middle to land on that aim — which depends on the
 * aspect, because a phone's frame is width-bound and taller (half-height 10.8 against 6.5 on a
 * desktop), so the word stands 4.0 off the road there and 1.7 on a desktop.
 */
const ROAD_DOWN = 0.5;
export function splashAim(aspect) {
  // `view.up` is cross(right, dir), which points *down* the screen: everything else only takes its
  // absolute value, so the sign is spent here.
  return view.up.clone().multiplyScalar(-splashZoom(aspect) * ROAD_DOWN);
}
/** The logo's baseline above the road, for its middle to sit on `splashAim`. */
export function logoBase(aspect) {
  return (splashZoom(aspect) * ROAD_DOWN) / view.rise - LOGO_HEIGHT / 2;
}

/**
 * How far down the frame the word's lowest pixel lands, as a fraction of its height: the word is
 * centred, so it is half the frame plus the word's own drawn half-height (cap stack foreshortened
 * by `rise`, plus the slab's depth tipped toward the camera) over the frame's. The load bar hangs off
 * this. A phone in portrait is width-bound (half-height 10.8) and the word ends 58% down; landscape
 * is height-bound at 6.5 and it ends 63% down, which put the bar's old fixed 64vh flush against
 * the bottom of RIDES (Tyler, 2026-12-03).
 */
export function logoBottom(aspect) {
  const half = (LOGO_HEIGHT * view.rise) / 2 + LOGO_DEPTH * view.dir.y;
  return 0.5 + half / (2 * splashZoom(aspect));
}

/** Half the car's drawn extent across its line of travel on screen, roof and wheelie included. */
const EXIT_SIDE = 3;
/** From the car's origin back to the tip of its plume, with room for the flicker's stretch. */
export const FLAME_TAIL = TAXI_TAILPIPE_BACK + FLAME_LEN * 1.2;

/**
 * When the car — the tip of its Loco plume included — has fully left the frame, walked off its own
 * pose rather than worked out in closed form: it leaves on a diagonal through whichever edge it
 * reaches first, and on a wide frame that is the top, where the wheelie's lift counts too (the
 * closed form that left the lift out had the plume still in a desktop frame). Per aspect: a desktop
 * window is wider than a phone and takes longer to leave.
 */
const exitCache = new Map();
export function exitTime(aspect) {
  const key = `${view.heading}:${aspect.toFixed(4)}`;
  if (exitCache.has(key)) return exitCache.get(key);
  const zoom = splashZoom(aspect);
  const aim = splashAim(aspect);
  const at = new THREE.Vector3();
  const inFrame = (x, y, z) => {
    at.set(x, y, z).sub(aim);
    return Math.abs(at.dot(view.right)) - EXIT_SIDE < zoom * aspect && Math.abs(at.dot(view.up)) - EXIT_SIDE < zoom;
  };
  let t = IGNITE;
  for (; t < IGNITE + 3; t += 1 / 120) {
    const p = splashPose(t, aspect);
    const tx = p.x - Math.cos(p.yaw) * FLAME_TAIL;
    const tz = p.z + Math.sin(p.yaw) * FLAME_TAIL;
    if (!inFrame(p.x, p.y, p.z) && !inFrame(tx, p.y, tz)) break;
  }
  exitCache.set(key, t);
  return t;
}

/** The fade to the menu: a `HOLD` on the empty patch after the car is gone. */
export function fadeAt(aspect) {
  return exitTime(aspect) + HOLD;
}

/** Start to finish, at an aspect: about 3.8s on a phone. */
export function splashLength(aspect) {
  return fadeAt(aspect) + FADE;
}

/** Where to drop from: clear of the top of the frame, whatever its shape. */
export function dropHeight(aspect) {
  return splashZoom(aspect) * (1 + ROAD_DOWN) / view.rise + 4;
}

/**
 * The car's pose at `t` seconds into the timeline. Pure, so the probe can walk it: the wheels never
 * go under the road, and the car is out of frame before the fade.
 *
 * `along` is how far it has driven, forward along the view's heading. `lift` is the body's origin above the
 * road; a pitched or rolled body is raised by the sagitta of each, the way `sim/traffic.js` keeps
 * a tilted car's low edge on the tarmac — except in the wheelie, which pivots on the rear axle.
 */
export function splashPose(t, aspect) {
  let y = 0;
  let pitch = 0;
  let roll = 0;
  const heading = view.heading;
  const angle = heading === 0 ? LAND_ANGLE : 0;
  // How far the nose is still turned from the heading, toward the camera.
  let turn = angle;
  let spin = 0;
  let squash = 0;
  let along = 0;
  let wheelie = 0;

  if (t < LAND) {
    const u = Math.max(0, (t - STAGE_IN) / FALL);
    y = dropHeight(aspect) * (1 - u * u);
    // Nose down and rolled as it comes in, unwinding the spin into the angle it lands at.
    spin = FALL_SPIN * (1 - u) ** 2;
    pitch = -0.22;
    roll = 0.14;
  } else {
    // In the air between touchdowns: a parabola under the bounce gravity.
    let last = LAND;
    for (let n = 0; n < BOUNCES.length; n++) {
      const t0 = TOUCHDOWNS[n];
      const t1 = TOUCHDOWNS[n + 1];
      if (t >= t0 && t < t1) {
        const s = t - t0;
        const v0 = Math.sqrt(2 * BOUNCE_G * BOUNCES[n]);
        y = v0 * s - 0.5 * BOUNCE_G * s * s;
      }
      if (t >= t0) last = t0;
    }
    if (t >= TOUCHDOWNS.at(-1)) last = TOUCHDOWNS.at(-1);
    // Each touchdown rings the body: a damped wobble in pitch and roll and a squash on the springs,
    // biggest on the slam. The first lands nose-first (it came in nose down), so it rocks back.
    const hit = TOUCHDOWNS.indexOf(last);
    const k = [1, 0.45, 0.2][hit] ?? 0.2;
    const s = t - last;
    const ring = Math.exp(-s * 7) * Math.cos(s * 22);
    pitch = -0.2 * k * ring;
    roll = 0.12 * k * Math.exp(-s * 6) * Math.sin(s * 17 + 0.6);
    squash = 0.2 * k * Math.exp(-s * 11) * Math.max(0, Math.cos(s * 26));
  }

  if (BURNOUT > 0 && t >= BURN_FROM) {
    // Wound up over a fifth of a second; the squat holds into the launch so the wheelie starts from it,
    // the shiver stops when the tyres bite.
    const s = t - BURN_FROM;
    const k = Math.min(1, s / 0.2);
    pitch += k * BURN_SQUAT;
    if (t < IGNITE) {
      pitch += k * BURN_SHIVER * Math.sin(s * 47);
      roll += k * BURN_SHIVER * Math.sin(s * 59 + 1.3);
    }
    along = BURN_CREEP * Math.min(1, s / BURNOUT) ** 2;
    turn = angle * (1 - SWING * smooth((s / BURNOUT - SWING_FROM) / (1 - SWING_FROM)));
  }
  // The tail swings about the front axle, which stays where it landed: `ahead` along the heading and
  // `aside` to its right (toward the camera).
  let ahead = along + TAXI_FRONT_AXLE_FWD * (Math.cos(angle) - Math.cos(turn));
  let aside = TAXI_FRONT_AXLE_FWD * (Math.sin(angle) - Math.sin(turn));

  if (t >= IGNITE) {
    const s = t - IGNITE;
    const d = 0.5 * LAUNCH_ACCEL * s * s;
    along += d;
    // Easing onto the heading along `aside = slope * STRAIGHTEN * (1 - e^(-d / STRAIGHTEN))`, with the
    // nose on that curve's own tangent, so the car never slides sideways.
    const slope = Math.tan(turn);
    const left = Math.exp(-d / STRAIGHTEN);
    ahead += d;
    aside += slope * STRAIGHTEN * (1 - left);
    turn = Math.atan(slope * left);
    // Up on the back wheels and holding there, with a little overshoot as the thrust bites.
    wheelie = WHEELIE * (1 - Math.exp(-s * WHEELIE_RATE)) * (1 + 0.15 * Math.exp(-s * 4) * Math.sin(s * 14));
    pitch += wheelie;
  }

  // Off the road by the sagitta of the tilt, so a rocked body sits on its tyres rather than in the
  // asphalt. The wheelie turns about the tail instead: about the rear axle, which is where a real one
  // pivots, the overhang behind it put the bumper 0.24 into the road at the top of the lift (probe).
  const tilt = pitch - wheelie;
  y += Math.abs(Math.sin(roll)) * HALF_W + Math.abs(Math.sin(tilt)) * TAXI_TAILPIPE_BACK
    + Math.sin(wheelie) * TAXI_TAILPIPE_BACK;

  return {
    x: Math.cos(heading) * ahead + Math.sin(heading) * aside,
    z: -Math.sin(heading) * ahead + Math.cos(heading) * aside,
    y, yaw: heading - turn + spin, pitch, roll, squash, along, wheelie,
    // The front wheels, to the car's left: held on the way out once it is down.
    steer: LOCK_GAIN * turn * smooth((t - TOUCHDOWNS[1]) / 0.3),
  };
}

// --- The gate main.js reads -------------------------------------------------------------------
let covering = false;
/** True while the drop is on screen and the city should skip its frames. */
export function splashCovers() {
  return covering;
}

/**
 * Whether this load gets the startup screen. Not where the title screen would not be either — shot
 * mode, `?dev`, `?title=off`, the reload "Play again" does (read, not consumed: main.js consumes
 * it) — not on the reload Quit does, which goes back to the title but has already sat through the
 * logo once this session (consumed here, since nothing else reads it), and not on
 * `?splash=classic`, which is the load as it was.
 */
export const SPLASH_SKIP_KEY = 'simTaxi.skipSplash';
export function wantsSplash() {
  const params = new URLSearchParams(window.location.search);
  let quit = false;
  try {
    quit = window.sessionStorage.getItem(SPLASH_SKIP_KEY) === '1';
    window.sessionStorage.removeItem(SPLASH_SKIP_KEY);
  } catch { /* storage refused: a fresh start */ }
  if (params.has('shot') || params.has('dev') || params.has('quick') || params.get('title') === 'off') return false;
  if (params.get('splash') === 'classic') return false;
  // The marketing site's frame (game/backdrop.js) is the city alone.
  if (params.has('backdrop')) return false;
  if (quit) return false;
  try {
    if (window.sessionStorage.getItem('simTaxi.skipTitle') === '1') return false;
  } catch { /* storage refused: a fresh start, so play it */ }
  return true;
}

/**
 * `?splashat=<t>`: a stills aid for the native port's parity sheet (docs/native.md, "The startup
 * screen"). Once the game is up the drop is stepped at a fixed 1/60 from `WAIT_START` to timeline
 * time `t`, drawn once and held there: no fade, no title. `window.__splashHeld` is then the time it
 * reached. The app's twin is `-splash <t>`.
 */
const SPLASH_AT = (() => {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('splashat');
  return v === null || !Number.isFinite(Number(v)) ? null : Number(v);
})();

/** localStorage, or null where even asking for it throws. */
function safeStorage() {
  try { return window.localStorage; } catch { return null; }
}

const stillPlease = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * The patch of road. A disc with its own shader rather than a lit prop: it has to fade into pure
 * black at the edge whatever the light does, and it carries the one lane line the car leaves along.
 *
 * **It is the city's asphalt** (Tyler, 2026-12-04): aggregate, repair patches and the crack network,
 * ported line for line from `asphalt()` in city/procmat.js and fed the same default levers
 * (city/procdefaults.js). A port and not the node material itself because this page draws on its
 * own WebGL renderer before the game is imported: the TSL road shader would pull `three/tsl` and
 * the WebGPU renderer into the boot chunk and compile a pipeline behind the black screen. This is
 * one small GLSL program on a renderer that already exists. Change the pattern there, change it
 * here; `?splashroad=classic` draws the old grain.
 */
const SPLASHROAD_CLASSIC = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('splashroad') === 'classic';
const ASPHALT_GLSL = /* glsl */ `
  uniform vec4 uA1; // crackCell, crackW, crackTone, crackAmt
  uniform vec4 uA2; // speck, binder, patchAmt, patchTone
  uniform vec2 uA3; // patchCell, fadePx
  float h21(vec2 p) {
    vec2 q = fract(p * vec2(123.34, 456.21));
    q += dot(q, q + 45.32);
    return fract(q.x * q.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float visible(float width, float px) { return smoothstep(uA3.y * 0.5, uA3.y, width / max(px, 1e-5)); }
  float asphaltTone(vec2 uv, float px) {
    float seed = 0.0;
    vec2 sc = floor(uv / 0.3);
    vec2 sf = fract(uv / 0.3) * 0.3;
    float sh = h21(sc + seed);
    float sr = sh * 0.05 + 0.05;
    vec2 so = vec2(h21(sc + seed + 2.7), h21(sc + seed + 6.1)) * (0.3 - sr * 2.0) + sr;
    float sd = length(sf - so);
    float dot1 = (1.0 - smoothstep(sr - px, sr + px, sd)) * step(sh, 0.66);
    float sTone = mix(-0.6, 1.4, step(0.15, h21(sc + seed + 9.9)));
    float stone = mix(0.22, dot1 * sTone, visible(0.12, px)) * uA2.x + 1.0 - uA2.x * 0.22;
    float bleed = (vnoise(uv * 0.45 + seed + 19.0) - 0.5) * 0.1 + 1.0;
    float base = stone * bleed * uA2.y;

    float pc = uA3.x;
    vec2 cell = floor(uv / pc);
    vec2 f = fract(uv / pc) * pc;
    float ph = h21(cell + seed + 41.0);
    vec2 size = (vec2(h21(cell + 3.1), h21(cell + 8.7)) * 0.45 + 0.3) * pc;
    vec2 off = vec2(h21(cell + 5.3), h21(cell + 2.9)) * (pc - size);
    vec2 d = max(off - f, f - (off + size));
    float outD = max(d.x, d.y);
    float has = step(ph, uA2.z);
    float inPatch = (1.0 - smoothstep(-px, px, outD)) * has;
    float sealW = 0.1;
    float seal = (1.0 - smoothstep(sealW - px, sealW + px, abs(outD))) * has * visible(sealW * 2.0, px);
    float fresh = step(0.5, h21(cell + seed + 13.0));
    float pTone = mix((1.0 - uA2.w) * 0.6 + 1.0, uA2.w, fresh);

    float amt = uA1.w;
    float old = smoothstep(1.0 - amt - 0.06, 1.0 - amt + 0.06, vnoise(uv * 0.07 + seed + 3.3));
    float crack = 0.0;
    if (old > 0.0 && inPatch < 1.0) {
      float cs = uA1.x;
      vec2 wob = (vec2(vnoise(uv * 0.7 + seed), vnoise(uv * 0.7 + seed + 7.7)) - 0.5) * 0.9;
      vec2 q = (uv + wob) / cs;
      vec2 qi = floor(q);
      vec2 qf = fract(q);
      float f1 = 8.0, f2 = 8.0;
      vec2 id1 = vec2(0.0), id2 = vec2(0.0);
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec2 g = vec2(float(x), float(y));
          vec2 c = qi + g;
          vec2 o = vec2(h21(c + seed), h21(c + seed + 17.3)) * 0.8 + 0.1;
          vec2 r = g + o - qf;
          float dd = dot(r, r);
          if (dd < f1) { f2 = f1; id2 = id1; f1 = dd; id1 = c; }
          else if (dd < f2) { f2 = dd; id2 = c; }
        }
      }
      float edge = (sqrt(f2) - sqrt(f1)) * 0.5 * cs;
      float half_ = uA1.y * 0.5;
      float line = 1.0 - smoothstep(half_ - px, half_ + px, edge);
      float keep = step(h21(id1 + id2 + seed * 0.37), 0.62);
      crack = line * keep * old * (1.0 - inPatch) * visible(uA1.y, px);
    }
    float cracked = mix(1.0, uA1.z, crack);
    float patched = mix(base * cracked, base * pTone, inPatch);
    return mix(patched, patched * 0.6, seal);
  }
`;

function asphaltPatch() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uAsphalt: { value: color('asphalt') },
      uLine: { value: color('laneMark') },
      uOpacity: { value: 0 },
      uR: { value: DISC_R },
      // The car's forward and right on the ground, so the line runs the way it leaves.
      uFwd: { value: new THREE.Vector2(Math.cos(view.heading), -Math.sin(view.heading)) },
      uRight: { value: new THREE.Vector2(Math.sin(view.heading), Math.cos(view.heading)) },
      uA1: { value: new THREE.Vector4(P.crackCell, P.crackW, P.crackTone, P.crackAmt) },
      uA2: { value: new THREE.Vector4(P.speck, P.binder, P.patchAmt, P.patchTone) },
      uA3: { value: new THREE.Vector2(P.patchCell, Math.max(0.25, P.fadePx)) },
    },
    defines: SPLASHROAD_CLASSIC ? {} : { PROC_ROAD: '' },
    vertexShader: /* glsl */ `
      varying vec2 vXZ;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vXZ = world.xz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uAsphalt;
      uniform vec3 uLine;
      uniform float uOpacity;
      uniform float uR;
      uniform vec2 uFwd;
      uniform vec2 uRight;
      varying vec2 vXZ;
      ${ASPHALT_GLSL}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        #ifdef PROC_ROAD
        // Offset off the origin so the patch shows a stretch of road, not the hash's corner at 0,0.
        vec2 uv = vXZ + vec2(37.0, 11.0);
        vec2 aa = fwidth(uv);
        vec3 c = uAsphalt * asphaltTone(uv, max(aa.x, aa.y));
        #else
        // Grain: two scales of stone, so the patch reads as tarmac rather than as a grey disc.
        float g = hash(floor(vXZ * 7.0)) * 0.6 + hash(floor(vXZ * 2.3)) * 0.4;
        vec3 c = uAsphalt * (0.86 + 0.22 * g);
        #endif
        // The centre line, a lane to the car's left, dashed along its heading as every street's is.
        float a = dot(vXZ, uFwd);
        float b = dot(vXZ, uRight);
        float dash = step(0.5, fract(a / 4.0));
        float line = (1.0 - smoothstep(0.11, 0.15, abs(b + 2.1))) * dash;
        c = mix(c, uLine, line * 0.9);
        float d = length(vXZ) / uR;
        float fade = 1.0 - smoothstep(0.28, 1.0, d);
        gl_FragColor = vec4(c * fade * fade * uOpacity, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const geometry = new THREE.CircleGeometry(DISC_R, 48);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 0;
  return mesh;
}

/**
 * The logo's material: flat faces lit by a light of its own, neutral and from up, right and in
 * front, so the face toward the camera is pure white, the top a step down and the left-hand sides of
 * the extrusion a cool grey. Not the scene's lights: those are the game's late-afternoon sun and its
 * warm fill, under which a white letter came out the colour of cardboard. World-space normals, so a
 * tumbling piece's shading turns with it.
 */
function logoMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFace: { value: color('splashLogo') },
      uShade: { value: color('splashLogoShade') },
      uLight: { value: new THREE.Vector3(0.35, 0.55, 0.75).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      void main() {
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFace;
      uniform vec3 uShade;
      uniform vec3 uLight;
      varying vec3 vNormal;
      void main() {
        float k = clamp(0.15 + 1.15 * max(dot(normalize(vNormal), uLight), 0.0), 0.0, 1.0);
        gl_FragColor = vec4(mix(uShade, uFace, k), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** The soft dark spot under a falling car: the one thing that says where it is going to land. */
function blobShadow() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.75)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const material = unlitMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false });
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = 0.02;
  mesh.renderOrder = 1;
  return mesh;
}

/**
 * The drop as a simulation: the timeline's clock with its hit-stop, the car's pose, the debris, and
 * every burst, mark and sound the timeline fires, in the order the frame fires them. Nothing here
 * draws: `createSplash` poses its meshes off what this leaves (`car`, `state.pose`, the debris'
 * state, `state.patch`) and takes the camera's shake from `state.shakeRight`/`shakeUp`. Split out of
 * `createSplash` so the native port can trace it headless against its own (docs/native.md, "The
 * startup screen"), with the effect pools built on a bare scene. `aspect` is a function: a rotation
 * mid-drop moves the frame under it. `sidePipes` is where the hot rod motor's flames come out
 * (`TAXI_SIDE_PIPES`), the rocket engine's nozzle, or null for the tailpipe.
 */
export function createSplashSim({ aspect, debris = null, dust, sparks, flames, plume, blast, skids, sound, rng, sidePipes = null, ride = () => 0 }) {
  const car = { x: 0, z: 0, yaw: view.heading, crashed: false, shownPitch: 0, shownLift: 0, shownBarrel: 0, sidePipes };
  const state = {
    clock: -1,          // < 0: not started
    touched: 0,         // touchdowns already spent
    ignited: false,
    lastSkid: -1,
    burning: false,
    burnPuff: 0,
    burnRubber: 0,
    shake: 0,
    hitStop: 0,         // real seconds of slow motion left
    pose: null,         // the car's `splashPose` this frame
    patch: 0,           // the asphalt's opacity
    shakeRight: 0,      // the camera's shake this frame, along view.right and view.up
    shakeUp: 0,
  };

  function wheelPoints(pose) {
    const fx = Math.cos(pose.yaw);
    const fz = -Math.sin(pose.yaw);
    const rx = Math.sin(pose.yaw);
    const rz = Math.cos(pose.yaw);
    const out = [];
    for (const [along, track, rear] of [[TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK, false],
      [-TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK, true]]) {
      for (const side of [-1, 1]) {
        out.push({ x: pose.x + fx * along + rx * side * track, z: pose.z + fz * along + rz * side * track, rear });
      }
    }
    return out;
  }

  /**
   * What each touchdown throws: the slam is the Big Air landing — the ring of dust, the shockwave,
   * sparks off all four wheels — and the bounces less of it. The dust is the landing's shape at a
   * fraction of its size: a puff's size and throw both scale on `power`, and this camera is four
   * times closer than play's, so the landing's own 30 at 1.2 buried the car in a sandstorm.
   */
  function touchdown(n, pose) {
    if (n === 0) {
      dust.burst(pose.x, pose.z, pose.yaw, 18, 0.42, { ring: 1.7, linger: 0.8 });
      blast.shock(pose.x, pose.z, { tint: PALETTE.landRing, yaw: pose.yaw });
      for (const w of wheelPoints(pose)) sparks.burst(w.x, 0, w.z, pose.yaw + rng.jitter(Math.PI), 12, 14);
      state.shake = 0.55;
      sound.play('land');
    } else {
      dust.burst(pose.x, pose.z, pose.yaw, n === 1 ? 8 : 4, n === 1 ? 0.3 : 0.2, { linger: 0.6 });
      if (n === 1) for (const w of wheelPoints(pose)) sparks.burst(w.x, 0, w.z, pose.yaw, 3, 6);
      state.shake = Math.max(state.shake, n === 1 ? 0.18 : 0.06);
      sound.play('bump', n === 1 ? 0.6 : 0.3);
    }
  }

  /**
   * The burnout's smoke, rubber and squeal. Puffs at the splash's scale rather than the race's — this
   * camera is four times closer — and thickening as the tyres spin up.
   */
  function burn(dtl, p, t) {
    if (!state.burning) {
      state.burning = true;
      sound.play('skid', 0.9);
    }
    const k = Math.min(1, (t - BURN_FROM) / 0.25);
    state.shake = Math.max(state.shake, 0.05 * k);
    state.burnPuff -= dtl;
    if (state.burnPuff <= 0) {
      state.burnPuff += 0.05;
      for (const w of wheelPoints(p)) {
        if (w.rear) dust.burst(w.x, w.z, p.yaw + Math.PI, 1, 0.25 + 0.2 * k, { linger: 1.1 });
      }
    }
    state.burnRubber -= dtl;
    if (state.burnRubber <= 0) {
      state.burnRubber += 0.1;
      for (const w of wheelPoints(p)) if (w.rear) skids.add(w.x, w.z, p.yaw, 1);
      state.lastSkid = p.along;
    }
  }

  /** The debris: the car's own strike, the landing's blast, the wreckage it drives out through. */
  function stepDebris(t, dtl, p) {
    const events = debris.update(dtl, {
      x: p.x, y: p.y, z: p.z, landed: t >= LAND, speed: t >= IGNITE ? LAUNCH_ACCEL * (t - IGNITE) : 0,
    });
    if (events.contact) {
      state.hitStop = HIT_STOP;
      state.shake = Math.max(state.shake, 0.35);
      const c = events.contact;
      sparks.burst(c.x, c.y, c.z, p.yaw + Math.PI / 2, 10, 8, { floor: 0 });
      sparks.burst(c.x, c.y, c.z, p.yaw - Math.PI / 2, 10, 8, { floor: 0 });
      sound.play('crash');
    }
    for (const thud of events.thuds) {
      if (rng.chance(0.6)) dust.burst(thud.x, thud.z, rng.range(0, Math.PI * 2), 2, 0.2 + 0.15 * thud.strength, { linger: 0.5 });
    }
  }

  /** One frame of `dt` real seconds. Returns the timeline time it reached. */
  function step(dt) {
    // Everything below runs on timeline time: the hit-stop slows the car, the debris and the effects
    // together.
    const rate = state.hitStop > 0 ? HIT_STOP_RATE : 1;
    state.hitStop -= dt;
    const dtl = dt * rate;
    state.clock += dtl;
    const t = state.clock;

    state.patch = THREE.MathUtils.clamp((t - PATCH_FROM) / PATCH_IN, 0, 1);
    const p = splashPose(t, aspect());
    state.pose = p;
    car.x = p.x;
    car.z = p.z;
    car.yaw = p.yaw;
    car.shownPitch = p.pitch;
    car.shownLift = p.y + ride();
    if (debris && t >= STAGE_IN) stepDebris(t, dtl, p);

    while (state.touched < TOUCHDOWNS.length && t >= TOUCHDOWNS[state.touched]) {
      touchdown(state.touched, splashPose(TOUCHDOWNS[state.touched], aspect()));
      state.touched += 1;
    }
    if (BURNOUT > 0 && t >= BURN_FROM && t < IGNITE) burn(dtl, p, t);
    if (!state.ignited && t >= IGNITE) {
      state.ignited = true;
      // As `barkFlames` in main.js.
      const { back, height, side, splay } = sidePipes ?? { back: TAXI_TAILPIPE_BACK, height: TAXI_TAILPIPE_HEIGHT, side: 0, splay: 0 };
      for (const s of side ? [-side, side] : [0]) {
        flames.burst(
          p.x - Math.cos(p.yaw) * back + Math.sin(p.yaw) * s,
          height,
          p.z + Math.sin(p.yaw) * back + Math.cos(p.yaw) * s,
          p.yaw + Math.sign(s) * splay,
        );
      }
      state.shake = Math.max(state.shake, 0.2);
      // The Loco press, as the game plays it, and the back tyres spinning up under it.
      sound.play('locoLaunch');
      sound.play('locoActivate');
      sound.play('skid', 0.7);
    }
    if (state.ignited && t >= exitTime(aspect())) sound.fadeLoco(0.5);
    // The burnout: rubber laid and dust kicked off the back tyres for the first few metres, while
    // they are still on the patch and spinning up rather than gripping. Not past it: the marks are
    // not faded with the patch, and side-on, rubber laid out to 9 drew two lines across the black.
    if (state.ignited && p.along < DISC_R) {
      for (const w of wheelPoints(p)) {
        if (!w.rear) continue;
        if (p.along - state.lastSkid > 0.35 || state.lastSkid < 0) skids.add(w.x, w.z, p.yaw, 1);
        if (rng.chance(0.5)) dust.burst(w.x, w.z, p.yaw, 1, 0.28, { linger: 0.6 });
      }
      if (p.along - state.lastSkid > 0.35 || state.lastSkid < 0) state.lastSkid = p.along;
    }
    plume.update(dtl, car, state.ignited && t < exitTime(aspect()));

    dust.update(dtl);
    sparks.update(dtl);
    flames.update(dtl);
    blast.update?.(dtl);
    skids.update(dtl);

    state.shake *= Math.exp(-dtl * 9);
    // Shaken in the screen plane (`frameCamera`): right first, then up, off the timeline's own rng.
    state.shakeRight = rng.jitter(state.shake);
    state.shakeUp = rng.jitter(state.shake);
    return t;
  }

  return { car, state, step, wheelPoints };
}

/**
 * @param {HTMLElement} root  `#splash`. The canvas goes in it, and it fades out with it.
 * @returns the startup screen, or null when this load doesn't get one.
 */
export function createSplash(root) {
  if (!root) return null;

  const viewport = createViewport();
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(viewport.width(), viewport.height());
  renderer.setClearColor(PALETTE.splashVoid, 1);
  root.appendChild(renderer.domElement);
  const aspect = () => viewport.width() / Math.max(1, viewport.height());

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, SUN.fill));
  const sun = new THREE.DirectionalLight(PALETTE.sun, SUN.intensity);
  sun.position.set(
    Math.cos(SUN.azimuth) * Math.cos(SUN.elevation),
    Math.sin(SUN.elevation),
    Math.sin(SUN.azimuth) * Math.cos(SUN.elevation),
  );
  scene.add(sun);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, DISTANCE * 2);
  const shakeAt = new THREE.Vector3();
  function frameCamera(shakeRight = 0, shakeUp = 0) {
    const zoom = splashZoom(aspect());
    camera.left = -zoom * aspect();
    camera.right = zoom * aspect();
    camera.top = zoom;
    camera.bottom = -zoom;
    camera.updateProjectionMatrix();
    // Shaken in the screen plane: a jitter along the view axis is invisible under an ortho camera.
    shakeAt.copy(splashAim(aspect()));
    shakeAt.addScaledVector(view.right, shakeRight).addScaledVector(view.up, shakeUp);
    camera.position.copy(view.dir).multiplyScalar(DISTANCE).add(shakeAt);
    camera.lookAt(shakeAt);
  }
  frameCamera();

  const patch = asphaltPatch();
  scene.add(patch);

  // The logo: one material for every stroke (see `logoMaterial`).
  const logo = LOGO ? buildLogo(logoBase(aspect())) : null;
  const debris = logo ? createDebris(logo) : null;
  const pieceMaterial = logo ? logoMaterial() : null;
  const pieceMeshes = logo ? logo.pieces.map((piece) => {
    // Flat fronts and backs, walls shaded round the curves and creased at the corners (`SMOOTH_COS`).
    const mesh = new THREE.Mesh(piece.geometry, pieceMaterial);
    mesh.position.copy(piece.home);
    mesh.quaternion.copy(piece.homeQuat);
    scene.add(mesh);
    return mesh;
  }) : [];
  // A letter nobody has hit is one uncut slab; its pieces stand in for it once it breaks (`poseLogo`).
  const letterMeshes = logo ? logo.letters.map((letter) => {
    const mesh = new THREE.Mesh(letter.geometry, pieceMaterial);
    mesh.position.copy(letter.centre);
    mesh.quaternion.copy(letter.quat);
    scene.add(mesh);
    return mesh;
  }) : [];
  const shadow = blobShadow();
  scene.add(shadow);

  const taxi = forWebGL(() => createTaxiMesh());
  // Nothing in this scene can hide the car, so the outline that shows it through buildings has
  // nothing to do — and with no stencil buffer asked for, it would fill the whole hull.
  // Something from the garage shop on it, a different one each load (game/splashparts.js). On before the
  // compile below, so the mirror ball's own shader is linked with the rest.
  const part = pickSplashPart(window.location.search, safeStorage());
  const movePart = part ? wearSplashPart(taxi, part, {
    from: STAGE_IN, land: LAND, touchdowns: TOUCHDOWNS, burn: BURN_FROM, ignite: IGNITE,
  }) : null;
  setGhostOutlines(taxi.group, false);
  scene.add(taxi.group);
  const stars = part === 'disco' ? forWebGL(() => createSplashStars(taxi, STAGE_IN)) : null;
  if (stars) scene.add(stars.mesh);

  // The game's own effect pools, the same ones the Big Air landing and the Loco press spend.
  const rng = makeRng(0x5ef1a5);
  const dust = createDust(scene, camera, makeRng(11));
  const sparks = createSparks(scene, makeRng(12));
  const flames = createFlames(scene, makeRng(13));
  const plume = createLocoFlame(scene);
  const blast = createBlast(scene, makeRng(14));
  const skids = createSkidMarks(scene);
  // Started now so the files are fetched and decoded behind the black, while the game loads.
  const sound = createSplashSound();

  // Every program linked now, while the screen is black and before main.js throws the switches
  // that would change what these materials compile to (see the module note).
  taxi.group.position.set(0, 0, 0);
  renderer.compile(scene, camera);
  taxi.group.visible = false;
  // Compiled lit (above), then put away until `SIGN_POP_AT`.
  if (SIGN_POP) taxi.setOccupied(true, { instant: true });
  // Hidden until each letter's pop, unless the word stands through the load (`WAIT_LOGO`): then
  // this render is the frame on screen until the game has loaded, and the pieces already sit at
  // home, at scale 1, which is where the pop leaves them.
  for (const mesh of pieceMeshes) mesh.visible = false;
  for (const mesh of letterMeshes) mesh.visible = WAIT_LOGO;
  renderer.render(scene, camera);

  const sim = createSplashSim({ aspect, debris, dust, sparks, flames, plume, blast, skids, sound, rng, sidePipes: part === 'jet' ? TAXI_ROCKET_PIPE : part === 'engine' ? TAXI_SIDE_PIPES : null, ride: () => taxi.rideHeight() / TAXI_SCALE });
  let fadeFrom = Infinity; // timeline time the fade began
  let fadeLength = FADE;
  let raf = 0;
  let last = 0;
  let done = false;
  let ready = false;

  // A rotation (Joystick mode lets an iPhone go landscape) or any other resize. Three things, all
  // needed. The camera's frustum follows the new aspect. The word moves to the new aspect's
  // `logoBase`, because its height above the road is set per aspect (a phone's frame is taller), and
  // it can only move while it is still whole: once the car has touched it the debris owns it.
  // And the frame is drawn again *now*: through the load the word is one render that nothing
  // repeats, and `setSize` alone left iOS showing that portrait frame stretched across a landscape
  // canvas until the drop began.
  let wordBase = logo ? logoBase(aspect()) : 0;
  viewport.onChange((w, h) => {
    if (done) return;
    renderer.setSize(w, h);
    frameCamera();
    if (logo && sim.state.clock < STAGE_IN) {
      const dy = logoBase(aspect()) - wordBase;
      wordBase += dy;
      logo.letters.forEach((letter, k) => { letter.centre.y += dy; letterMeshes[k].position.y += dy; });
      logo.pieces.forEach((piece, i) => {
        piece.home.y += dy;
        debris.state[i].pos.y += dy;
        pieceMeshes[i].position.y += dy;
      });
    }
    renderer.render(scene, camera);
  });
  let skipped = false;
  let finishResolve;
  const finished = new Promise((resolve) => { finishResolve = resolve; });

  /** The car and its shadow, posed off the sim's `splashPose` for this frame. */
  function pose(t, p) {
    taxi.group.visible = t >= STAGE_IN;
    // The splash's car is drawn at the sim's size (the scale below), and so is the lift of the monster wheels.
    taxi.group.position.set(p.x, p.y + taxi.rideHeight() / TAXI_SCALE, p.z);
    taxi.group.rotation.set(p.roll, p.yaw, p.pitch, BODY_EULER_ORDER);
    taxi.setSteer(p.steer);
    taxi.group.scale.set(1 + p.squash * 0.5, 1 - p.squash, 1 + p.squash * 0.5);
    // The shadow: wide and faint with the car high, tight and dark as it arrives.
    const high = Math.min(1, p.y / 12);
    const s = 5.2 * (1 + high * 0.8);
    shadow.scale.set(s, 1, s * 0.62);
    shadow.position.x = p.x;
    shadow.position.z = p.z;
    shadow.rotation.y = p.yaw;
    shadow.material.opacity = t < STAGE_IN ? 0 : (1 - high * 0.7) * Math.min(1, (t - STAGE_IN) / 0.15);
  }

  /**
   * The roof sign, stepped on the sim's clock rather than the frame's, so `?splashat` lands it
   * where a live run would have. The speed it is handed is the drive's own, so the launch rocks it
   * back on its mount the way a boost does in the game.
   */
  let signClock = null;
  let signAlong = 0;
  function poseSign(t, p) {
    if (signClock === null) signClock = t;
    if (signClock < SIGN_POP_AT && t >= SIGN_POP_AT) {
      taxi.updateSign(SIGN_POP_AT - signClock, 0);
      taxi.setOccupied(false);
      signClock = SIGN_POP_AT;
    }
    const dt = t - signClock;
    if (dt <= 0) return;
    const along = p?.along ?? 0;
    taxi.updateSign(dt, (along - signAlong) / dt);
    signAlong = along;
    signClock = t;
  }

  /**
   * The word: popping in letter by letter, standing whole until the car reaches it, then the
   * debris the sim moves — the car's own strike, the landing's blast, the wreckage it drives out
   * through.
   */
  function poseLogo(t) {
    if (t < STAGE_IN) {
      for (const letter of logo.letters) {
        const k = THREE.MathUtils.clamp((t - LOGO_POP_FROM - letter.index * LOGO_POP_STAGGER) / LOGO_POP, 0, 1);
        // An ease-out with an overshoot, so each letter lands with a little bounce of its own.
        const s = k === 0 ? 0 : 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2;
        const mesh = letterMeshes[letter.index];
        mesh.visible = k > 0;
        mesh.scale.setScalar(Math.max(1e-3, s));
      }
      return;
    }
    logo.letters.forEach((letter, k) => {
      const whole = debris.isWhole(letter);
      letterMeshes[k].visible = whole;
      letterMeshes[k].scale.setScalar(1);
      for (const i of letter.pieces) pieceMeshes[i].visible = !whole;
    });
    debris.state.forEach((s, i) => {
      const mesh = pieceMeshes[i];
      mesh.position.copy(s.pos);
      mesh.quaternion.copy(s.quat);
    });
  }

  /** Draws the frame the sim has reached. */
  function draw() {
    const t = sim.state.clock;
    patch.material.uniforms.uOpacity.value = sim.state.patch;
    if (sim.state.pose) { pose(t, sim.state.pose); movePart?.(t, sim.state.pose); stars?.update(t, camera.quaternion); }
    if (SIGN_POP) poseSign(t, sim.state.pose);
    if (logo) poseLogo(t);
    // The pools hide themselves while empty, and the switch is global (util/emptypools.js): main.js
    // throws it every frame for every pool, these included, and it is not drawing frames now.
    cullEmptyPools();
    frameCamera(sim.state.shakeRight, sim.state.shakeUp);
    renderer.render(scene, camera);
  }

  function step(now) {
    raf = requestAnimationFrame(step);
    const dt = Math.min(1 / 30, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    const t = sim.step(dt);
    draw();

    if (t >= fadeAt(aspect()) && fadeFrom === Infinity) beginFade(FADE);
    if (t >= fadeFrom + fadeLength) finish();
  }

  function beginFade(length) {
    if (fadeFrom !== Infinity) return;
    fadeFrom = Math.max(0, sim.state.clock);
    fadeLength = length;
    // The city stays held through the fade: what it reveals is the frame the city drew while warming
    // up behind the black, still on its canvas. Letting it draw again here was tried, and its first
    // frame back is the expensive one — on a slow device the fade stood still while it ran.
    if (length === SKIP_FADE) sound.fadeAll(length);
    root.style.transition = `opacity ${length}s ease-in`;
    root.style.opacity = '0';
  }

  function finish() {
    if (done) return;
    done = true;
    covering = false;
    cancelAnimationFrame(raf);
    sound.close();
    renderer.dispose();
    renderer.forceContextLoss();
    root.remove();
    document.documentElement.classList.remove('booting');
    finishResolve();
  }

  // Tap to skip — the press only, so it cannot carry through as a click onto the menu under it.
  root.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (!ready) { skipped = true; return; }
    beginFade(SKIP_FADE);
  });

  return {
    /** Resolves when the screen is gone. */
    finished,
    /**
     * Start once the game is up: `loading` is the game's import. A few of its frames go by behind
     * the black first, then the drop — or straight to the fade, if a tap or the player's
     * reduced-motion setting already said no.
     */
    run(loading) {
      loading.then(() => {
        let warm = 0;
        const wait = () => {
          if (++warm < WARM_FRAMES) { requestAnimationFrame(wait); return; }
          ready = true;
          if (SPLASH_AT !== null) {
            // `?splashat=t`: the drop stepped at a fixed 1/60 to `t` and held there, drawn once.
            covering = true;
            sim.state.clock = WAIT_START;
            while (sim.state.clock < SPLASH_AT - 1e-9) sim.step(1 / 60);
            draw();
            window.__splashHeld = sim.state.clock;
            return;
          }
          if (skipped || stillPlease()) {
            sim.state.clock = WAIT_START;
            raf = requestAnimationFrame(step);
            beginFade(SKIP_FADE);
            return;
          }
          covering = true;
          sim.state.clock = WAIT_START;
          raf = requestAnimationFrame(step);
        };
        requestAnimationFrame(wait);
      }, () => finish());
      return finished;
    },
  };
}
