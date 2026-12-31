/**
 * The player's settings from the title screen, remembered across visits in `localStorage`.
 *
 * All but one live here: the two volume sliders, the tutorial tips, "Always show intro story", the
 * haptics switch, the quality, the ink, the drop-off path, pass assist, Xmas mode and the difficulty.
 * **Sound on/off is not
 * one of them** — it already had a home before this screen existed (`simTaxi.muted`, owned by
 * game/sfx.js, shared with the pause screen's pill and the M key), and a second copy of it here
 * would be two switches that can disagree. The title screen reads and writes that one through sfx.
 *
 * Soft-failing the way game/highscores.js is: a store that throws (Safari's private mode, a
 * `file://` origin) hands back the defaults and keeps the change for this visit only, rather than
 * taking the screen down over a preference. Anything unknown or out of range in a stored payload is
 * dropped back to its default, so a corrupt key costs that one value and not the lot.
 */

import { MODES } from './difficulty.js';
import { STICK_MODES } from './joystick.js';

export const SETTINGS_KEY = 'simTaxi.settings';

/**
 * A first visit. Music and effects both full (Tyler, 2026-10-20), so a first run hears the mix in
 * mix.json as it was balanced. Effects first shipped at 75% because, against the radio at full, the
 * effects at full buried it (Tyler, by ear, 2026-10-04); the slider is squared on the way to the
 * gain, so that was 0.56, about -5 dB. A player with a saved setting keeps theirs.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  music: 1, effects: 1, tips: true,
  // Tell the dispatch backstory on every Play rather than once per device (game/backstory.js), the
  // switch for `?intro=always`. Off by default (Tyler, 2026-10-25).
  introAlways: false,
  // The phone's Taptic Engine (util/haptics.js) — a row that only appears inside the iOS app.
  // There used to be a second switch, `comboHaptics`, for A/B-ing the combo patterns against the
  // plain knocks they replaced; Tyler folded it into this one (2026-10-06). A stored
  // `comboHaptics: false` is dropped rather than read as "haptics off": it chose the old knocks,
  // not silence.
  haptics: true,
  // One of `QUALITIES`. Regular by default: it is the one that keeps a phone cool.
  quality: 'regular',
  // MSAA, the back buffer's own antialiasing. Off by default (Tyler, 2026-10-26); it was on until
  // then, because it is what the game had always drawn with. Off is the cheaper frame — `tools/gpucost.mjs` put it at 23% of a headless frame at 2x —
  // and at Ultra's 3x the stair steps it leaves on thin diagonals (the L's truss, the depot's neon)
  // are hard to see at phone size; at 2x they show, and they crawl in motion (perf pass,
  // 2026-10-18). A context attribute, so it takes effect at the next launch, not live.
  antialias: false,
  // One of `INKS`: the comic-book lines and dots over the frame (game/gpuink.js). Yours by default (Tyler,
  // 2026-12-26). Live.
  ink: 'yours',
  // One of `DROP_PATHS`: how the way to a drop-off is drawn (game/routeline.js). A row while Tyler tries them on
  // the road (2026-12-26: "can we make this a settings option? I want to try it live"). Live. It was `dropPath`
  // until the torn paper (2026-12-29): every phone that ever saved a setting had the old default stored under
  // that name and would never have shown the new one, so a stored `dropPath` is dropped.
  pathStyle: 'paper',
  // One of `MODES` in game/difficulty.js. Easy by default: it is the curve the game shipped with
  // before the row existed, so nobody's game changes until they pick another.
  difficulty: 'easy',
  // Joystick mode: free driving on a stick bottom left, gas and brake bottom right (Tyler,
  // 2026-11-29: "a mode that you can toggle on and off from our debug settings"). On by default
  // since Tyler, 2026-12-06: "Let's make joystick mode default." Off is tap a rider and the taxi
  // drives. Read once at boot, so the row reloads the page. Every save writes the whole object, so
  // a player who never touched the row has `joystick: false` on disk from when that was the
  // default; only a value stored beside `joystickPicked` (set by the row) is a choice, and the
  // rest start on the new default.
  joystick: true,
  joystickPicked: false,
  // The Drive panel's 🎛 button (game/drivetune.js), shown or hidden while Joystick mode is on (Tyler,
  // 2026-12-03: "make the stove icon button a toggle in settings"). Off by default since Joystick
  // mode became the default (2026-12-06): it is a tuning tool, and on it would sit under every new
  // player's pause button. A phone that already saved its settings keeps whatever it had. `T`
  // still opens the panel either way. Live.
  driveButton: false,
  // Fast weather: an Arcade run's weather clock at `FAST` times (game/weather.js), so a snow
  // run's edge crosses the city in ~25 s. A debug row, live.
  fastWeather: false,
  // The big city (`?city=big`): the 6 × 7 map with the central park, harbor and shores. Read once at
  // module load by city/grid.js, straight from this key's payload, so the row reloads the page. Off
  // by default: the 5 × 5 island is the game.
  bigCity: false,
  // The $1 store: every part, roll and repair at the garage costs $1. A debug row, live; read straight
  // from this key's payload by `dollarStore` (game/upgrades.js), and such a run is never ranked.
  dollarStore: false,
  // How the touch stick is held, one of `STICK_MODES` (game/joystick.js): the centre lands under the
  // thumb and stays, lands and trails it, or is the drawn one. A debug row, live. Null is nobody's
  // choice, the first of them: every save writes the whole object, and a default written into it
  // would outlive a change of default.
  stick: null,
  // Pass assist (`passAssist`, game/freedrive.js): a flick with a slower car ahead is a whole pass. A row since
  // Tyler, 2026-12-30 ("Make pass assist a settings toggle"). Live.
  passAssist: true,
  // Xmas mode: the holiday dressing (`getHoliday`, util/shot.js) on or off whatever the month (Tyler,
  // 2026-12-30: "so I can play non Xmas"). Null is the calendar's, December and January, and the row goes
  // back to null when it is set to what the calendar says anyway, so turning it off and on again in
  // December does not leave the lights up in March. Built with the city, so it waits for a reload.
  xmas: null,
});

/**
 * The Quality toggle: a pixel-ratio cap and a frame-rate cap, chosen together (Tyler, 2026-10-14).
 * It replaced separate Resolution (3/2/1.5/1) and Frame rate (60/30) rows, so a player is not
 * managing two numbers. What the two halves cost, from `?bench` on an iPhone (2026-10-11):
 *   - Frame rate is the big lever. 30 fps took 33% off busy time at any resolution; an iPhone at
 *     1x and 60 still ran warm and lost about 1% of battery a minute. 30 is the only step below 60
 *     that paces evenly, because rAF in iOS Safari and WKWebView runs at 60 even on a 120 Hz screen
 *     (the bench's everything-off row sat at exactly 60.0 at 46% busy); 40 was tried and alternates
 *     one and two refreshes a frame.
 *   - Resolution is the small one. 2x to 1x took only 11% off. 3 is an iPhone's native density
 *     (2.25x the pixels of 2); a screen below 3 is capped at its own ratio, and the governor
 *     (game/governor.js) steps down from either cap when frames slip.
 * `?dpr=` and `?fps=` on the URL still beat whichever is chosen.
 */
export const QUALITIES = Object.freeze({
  ultra: Object.freeze({ label: 'Ultra', resolution: 3, frameRate: 60 }),
  regular: Object.freeze({ label: 'Regular', resolution: 2, frameRate: 30 }),
});

/** The Ink row, each look adding to the one before it. The looks are `INK_LOOKS` in game/gpuink.js; Off is none. */
export const INKS = Object.freeze({
  off: 'Off', tone: 'Dots', heavy: 'Traffic', yours: 'Yours', quiet: 'Quiet city', rush: 'Loco lines',
});

/** The Drop-off path row: torn paper, the painted line in the rider's own colour or in one yellow, or the lane-wide band. */
export const DROP_PATHS = Object.freeze({ paper: 'Torn paper', rider: 'Rider color', yellow: 'Yellow', band: 'Old band' });

/** The resolution and frame rate a settings object asks for. */
export const qualityOf = (values) => QUALITIES[values.quality] ?? QUALITIES[DEFAULT_SETTINGS.quality];

const unit = (v, fallback) => (typeof v === 'number' && Number.isFinite(v)
  ? Math.min(1, Math.max(0, v)) : fallback);

/** Coerce anything into a valid settings object. Exported for tools/scores.mjs-style checks. */
export function cleanSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    music: unit(src.music, DEFAULT_SETTINGS.music),
    effects: unit(src.effects, DEFAULT_SETTINGS.effects),
    tips: typeof src.tips === 'boolean' ? src.tips : DEFAULT_SETTINGS.tips,
    introAlways: typeof src.introAlways === 'boolean' ? src.introAlways : DEFAULT_SETTINGS.introAlways,
    haptics: typeof src.haptics === 'boolean' ? src.haptics : DEFAULT_SETTINGS.haptics,
    antialias: typeof src.antialias === 'boolean' ? src.antialias : DEFAULT_SETTINGS.antialias,
    // A stored `resolution`/`frameRate` from before the toggle is dropped: the toggle starts fresh.
    quality: Object.hasOwn(QUALITIES, src.quality) ? src.quality : DEFAULT_SETTINGS.quality,
    ink: Object.hasOwn(INKS, src.ink) ? src.ink : DEFAULT_SETTINGS.ink,
    pathStyle: Object.hasOwn(DROP_PATHS, src.pathStyle) ? src.pathStyle : DEFAULT_SETTINGS.pathStyle,
    difficulty: Object.hasOwn(MODES, src.difficulty) ? src.difficulty : DEFAULT_SETTINGS.difficulty,
    joystick: src.joystickPicked === true && typeof src.joystick === 'boolean'
      ? src.joystick : DEFAULT_SETTINGS.joystick,
    joystickPicked: src.joystickPicked === true,
    driveButton: typeof src.driveButton === 'boolean' ? src.driveButton : DEFAULT_SETTINGS.driveButton,
    fastWeather: typeof src.fastWeather === 'boolean' ? src.fastWeather : DEFAULT_SETTINGS.fastWeather,
    bigCity: typeof src.bigCity === 'boolean' ? src.bigCity : DEFAULT_SETTINGS.bigCity,
    dollarStore: typeof src.dollarStore === 'boolean' ? src.dollarStore : DEFAULT_SETTINGS.dollarStore,
    stick: STICK_MODES.includes(src.stick) ? src.stick : DEFAULT_SETTINGS.stick,
    passAssist: typeof src.passAssist === 'boolean' ? src.passAssist : DEFAULT_SETTINGS.passAssist,
    xmas: typeof src.xmas === 'boolean' ? src.xmas : DEFAULT_SETTINGS.xmas,
  };
}

/**
 * @param {object} [opts]
 * @param {Storage | null} [opts.storage]  Injected for the headless checks; the page's own otherwise.
 */
export function createSettings({ storage } = {}) {
  const store = () => {
    if (storage !== undefined) return storage;
    try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
  };

  let values;
  try {
    const raw = store()?.getItem(SETTINGS_KEY);
    values = cleanSettings(raw ? JSON.parse(raw) : null);
  } catch {
    values = cleanSettings(null);
  }

  const listeners = new Set();
  // What the page booted with, for the settings that only apply at launch (`antialias`).
  const atLaunch = Object.freeze({ ...values });

  return {
    get: () => ({ ...values }),
    /** The settings as they stood when the page loaded. */
    atLaunch: () => ({ ...atLaunch }),
    /** Merge `partial`, clean it, persist it, and tell whoever is listening. */
    set(partial) {
      values = cleanSettings({ ...values, ...partial });
      try { store()?.setItem(SETTINGS_KEY, JSON.stringify(values)); } catch { /* soft, as ever */ }
      for (const fn of listeners) fn({ ...values });
      return { ...values };
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
