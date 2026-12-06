/**
 * The resolution governor: steps the pixel ratio down when frames start slipping, and back up
 * once there is room again. On by default; `?governor=off` holds the ratio where the budget put it.
 *
 * **Below Regular's own cap when hot (2026-12-05).** Regular draws at 1.7x (`?scale`), which is
 * under the 2x floor below, so until now the governor could never move Regular at all: it held and
 * dropped frames. A phone perf round in the landscape Joystick view (2026-12-05) measured the frame
 * as GPU-bound and fill-bound (3x drew in 31-36 ms where 1.7x held vsync), so pixels are the lever
 * that moves live. A cap under 2 now steps to 0.875 and 0.75 of itself — 1.7 → 1.49 → 1.28 —
 * with the RCAS sharpen already on below 2 (game/gpusharpen.js) and only while frames are slipping.
 * Ultra keeps the 2x floor. `?govfloor=classic` restores the old rule: a cap under 2 is its own floor.
 *
 * **Ahead of the throttle in the app (2026-12-05).** The shell reports the phone's thermal state
 * (`ProcessInfo.thermalState`, util/thermal.js), and `heat()` turns it into a *floor on the step*:
 * fair holds at least the first step down, serious the second, critical the cheapest. An iPhone 16
 * Pro held 60 fps in every measured run until the state reached serious, 70-100 s in, and then fell
 * to 35-45; a run that stayed fair averaged 56 fps against 46-48 for runs that went serious. So the
 * point of stepping at fair is to shed heat *before* the frames slip, which the frame-time half can
 * never do (see "What it cannot see" below). Going hotter applies on the next judgement window;
 * cooling has to hold for `HEAT_HOLD` before the floor lifts, because iOS can flick between nominal
 * and fair and every flick would otherwise be two drawing-buffer reallocations. The floor never goes
 * past the governor's own floor (Ultra's 2x, Regular's 0.75), so `?govfloor=classic` on Regular and
 * `?governor=off` leave it nothing to do. `?thermalgov=classic` ignores the state. A browser has no
 * thermal state, so there the governor is the frame-time one alone.
 *
 * **Ultra never goes below 2x** (`MIN_RATIO`). Its floor was 1, and on a warm iPhone it walked Ultra's
 * 3x down to 1.5x, softer than Regular's 2x ("while on ultra, sometimes it renders at regular").
 * Turning it off for good was tried next (2026-10-18) and was choppy and bad on a hot phone, so it
 * is back with the floor at Regular's resolution: Ultra steps 3 → 2.625 → 2.25 → 2, and Regular,
 * whose cap already is 2, holds and drops frames instead. A screen or budget below 2 (`?safe`, a
 * context loss, a `?dpr=` pin) is its own floor.
 *
 * Why it exists is a measurement, not a hunch. `?bench` on an iPhone (2026-10-10): the cool
 * baseline held 59.4 fps with 1.3% of frames late on 3.1 ms of CPU; the same baseline four minutes
 * later, on a warm phone, was 52 fps with **16.6%** late and 7.2 ms of CPU. Nothing in the scene
 * had changed. The phone had throttled, and the frame that fit with room to spare on a cool chip
 * stopped fitting on a hot one. A player meets that in every run longer than a few minutes.
 *
 * **Pixel ratio is the one lever that can move live.** MSAA is a context attribute and AO is
 * compiled into every material, so neither can be given up without a reload. A ratio change is a
 * `setPixelRatio`, and every render target in the pipeline already follows the drawing buffer
 * (`resizeIfNeeded` in game/ssao.js, the bloom chain, the rain mirror) — the same path
 * `game/recovery.js` uses on a context loss. Dropping 2 → 1.5 takes 44% of the pixels out of the
 * main pass, the AO prepass and the bloom. The shadow map is a fixed size and is not touched.
 *
 * **It is slow on purpose, in both directions.** A ratio change reallocates the drawing buffer and
 * every target behind it, which is itself a hitch, so a governor that hunts would cause the thing
 * it is there to remove. Down needs a whole window of late frames; up needs half a minute of clean
 * ones, and a step up that slips straight back doubles the wait before the next try.
 *
 * **What it cannot see.** The display caps the frame rate, so a phone holding 60 reports the same
 * interval at 30% GPU load as at 95%: the governor reacts to throttling, it does not anticipate
 * it. That is also why it never climbs *above* the budget's cap — "there is room" is only ever a
 * guess, and the cap is the look the game was designed at.
 */

/** Multipliers on the budget's cap, cheapest last. Never below `MIN_RATIO`, or the cap if that is lower. */
const STEPS = [1, 0.875, 0.75, 0.625, 0.5];
const MIN_RATIO = 2;
/** A cap under `MIN_RATIO` (Regular's 1.7x) may step this far below itself. */
const LOW_CAP_FLOOR = 0.75;
/** Seconds per judgement window. */
const WINDOW = 2;
/** A frame this many vsyncs long is late. */
const LATE_VSYNCS = 1.5;
const VSYNC_MS = 1000 / 60;
/** Late fraction over one window that steps down. Above the cool baseline's 1.3%, under the hot one's 16.6%. */
const DOWN_AT = 0.08;
/** Late fraction a window has to stay under to count toward stepping up. */
const CLEAN_BELOW = 0.02;
/** Seconds of clean windows before trying a step up, and its ceiling after repeated failures. */
const UP_AFTER = 30;
const UP_AFTER_MAX = 240;
/** Seconds after any change in which a slip counts as that change failing. */
const PROBATION = 10;
/** Step each thermal state holds at least, before the floor clamps it. Critical takes the cheapest. */
const HEAT_STEP = { nominal: 0, fair: 1, serious: 2, critical: Infinity };
/** Seconds a cooler thermal state has to hold before the floor it set lifts. */
const HEAT_HOLD = 60;
/**
 * An interval this long is the page having been away (a backgrounded tab, the app switcher), not
 * load. Not counted. It was 250 ms at first, to keep shader links out too, and that made a device
 * that is *uniformly* slow invisible: a headless soak at ~1 fps never stepped down once, because
 * every one of its frames was a "stall". A single link is one late frame among ~120 in a window,
 * far under `DOWN_AT`, so it needs no exclusion of its own.
 */
const STALL_MS = 2000;

export function createGovernor({
  renderer, budget, enabled = true, onChange = () => {},
  // `?govfloor=classic`: a cap under 2x is its own floor, as before 2026-12-05.
  lowCapSteps = true,
  // `?thermalgov=classic`: ignore the phone's thermal state, as before 2026-12-05.
  thermal = true,
  // The interval a frame is meant to take: one vsync, or two under the 30 fps cap. A capped frame
  // judged against 60 would read as late every time.
  targetMs = () => VSYNC_MS,
}) {
  // The step frame times asked for, and the step heat asks for; the ratio is the cheaper of the two.
  let level = 0;
  let heatLevel = 0;
  // The step the latest thermal state wants, and since when the phone has been cooler than `heatLevel`.
  let heatWant = 0;
  let coolSince = 0;
  let heatName = 'nominal';
  let frames = 0;
  let late = 0;
  let windowStart = 0;
  let last = 0;
  let cleanFor = 0;
  let upAfter = UP_AFTER;
  let changedAt = -Infinity;
  let steppedUpAt = -Infinity;

  const cap = () => Math.min(globalThis.devicePixelRatio ?? 1, budget.pixelRatioCap);
  const floor = () => (cap() >= MIN_RATIO ? MIN_RATIO : lowCapSteps ? cap() * LOW_CAP_FLOOR : cap());
  const ratioAt = (l) => Math.max(floor(), cap() * STEPS[l]);
  // The cheapest step that still lowers the ratio: on a cap of 1 there is nowhere to go at all.
  const floorLevel = () => {
    let l = 0;
    while (l + 1 < STEPS.length && ratioAt(l + 1) < ratioAt(l)) l += 1;
    return l;
  };

  const current = () => Math.min(floorLevel(), Math.max(level, heatLevel));

  function apply(next, now, why) {
    const was = current();
    level = next;
    changedAt = now;
    cleanFor = 0;
    if (current() === was) return;
    renderer.setPixelRatio(ratioAt(current()));
    onChange(`governor: dpr ${ratioAt(current()).toFixed(2)} (${why})`);
  }

  // Once per judgement window, from live frames only: a step while paused would resize the canvas
  // under the paused still, which nothing redraws.
  function applyHeat(now) {
    if (heatWant > heatLevel) coolSince = 0;
    else if (heatWant < heatLevel) {
      if (!coolSince) coolSince = now;
      if (now - coolSince < HEAT_HOLD * 1000) return;
    } else return;
    const was = current();
    heatLevel = heatWant;
    coolSince = 0;
    if (current() === was) return;
    changedAt = now;
    cleanFor = 0;
    renderer.setPixelRatio(ratioAt(current()));
    onChange(`governor: dpr ${ratioAt(current()).toFixed(2)} (thermal ${heatName})`);
  }

  return {
    /** The ratio it is holding now, for `?bench` and the diagnostics panel. */
    ratio: () => ratioAt(current()),
    /**
     * The phone's thermal state (`nominal`, `fair`, `serious`, `critical`), from util/thermal.js.
     * Recorded here and acted on at the next judgement window of live play. Unknown names are ignored.
     */
    heat(state) {
      if (!enabled || !thermal || !(state in HEAT_STEP)) return;
      const want = Math.min(HEAT_STEP[state], STEPS.length - 1);
      // The hold is measured at the state it lifts to: serious, then fair for 30 s, then nominal,
      // waits a full `HEAT_HOLD` of nominal rather than lifting on fair's clock.
      if (want !== heatWant) coolSince = 0;
      heatName = state;
      heatWant = want;
    },
    /**
     * Back to the top step, and judge afresh. For when the player picks a Resolution in Settings:
     * they are choosing a look, and should see that look rather than whatever step a warm phone
     * had been pushed down to under the old one. The thermal floor stays: the phone is no cooler
     * for having changed a setting.
     */
    reset() {
      level = 0;
      cleanFor = 0;
      frames = 0;
      late = 0;
      windowStart = 0;
    },
    /**
     * Once per drawn frame, with a wall-clock time in ms. `active` false (paused, a card up, a
     * run over) drops the frame from the count: those frames are cheap and would read as headroom.
     */
    frame(now, active = true) {
      const dt = last ? now - last : 0;
      last = now;
      if (!enabled || !active || !dt || dt > STALL_MS) return;
      if (!windowStart) windowStart = now;
      frames += 1;
      if (dt >= LATE_VSYNCS * targetMs()) late += 1;
      if (now - windowStart < WINDOW * 1000) return;

      const share = late / frames;
      frames = 0;
      late = 0;
      windowStart = now;

      // Ratio raised by the recovery or the cap lowered under it: follow, and judge from there.
      if (Math.abs(renderer.getPixelRatio() - ratioAt(current())) > 1e-6) renderer.setPixelRatio(ratioAt(current()));

      applyHeat(now);

      if (share >= DOWN_AT) {
        if (now - steppedUpAt < PROBATION * 1000) upAfter = Math.min(UP_AFTER_MAX, upAfter * 2);
        // From where the ratio actually is: slipping while heat holds step 2 goes to step 3.
        if (current() < floorLevel() && now - changedAt > WINDOW * 1000) apply(current() + 1, now, `${Math.round(share * 100)}% late`);
        cleanFor = 0;
        return;
      }
      cleanFor = share < CLEAN_BELOW ? cleanFor + WINDOW : 0;
      // A clean run under a heat floor is the floor working, not room to climb into: wait for it to lift.
      if (level > heatLevel && cleanFor >= upAfter) {
        steppedUpAt = now;
        apply(level - 1, now, `clean for ${upAfter}s`);
      }
    },
  };
}
