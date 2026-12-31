/**
 * Arcade's shift bar: how far through this shift the player is, as a picture rather than a sum.
 *
 * Tyler, 2026-12-05: "it's hard to tell how many riders you have left. Like it's not very visual.
 * It's like numbers you have to look at and deduce ... a little progress bar with like notches on
 * it, and then a little miniature taxi that's sort of like progressively moving left to right as you
 * complete pickups." The "SHIFT 3 · 4 TO GO" text it replaced (`?shiftbar=classic`) asked the player
 * to subtract while driving.
 *
 * Top centre, just under the cash row (a four-figure cash total reaches past the middle of the row
 * itself on a phone): in Arcade nothing else lives there. One track per shift, split by a notch per
 * rider, filled in the taxi's yellow up to the drop-offs made, with a mini taxi riding the front of
 * the fill. A drop-off slides the taxi one notch along and hops it; the shift's last drop-off parks
 * it at the end of the track, where it waits out the break while the label counts down, and the
 * next shift starts it from the left on a fresh track with that shift's notch count.
 *
 * Pure DOM, no game state of its own: main.js's `showWaveHud` calls `set` with the numbers and the
 * bar only redraws what changed. Colours are PALETTE's; layout is `#shift-bar` in index.html.
 */
import { PALETTE } from '../palette.js';

const SVG = 'http://www.w3.org/2000/svg';

// A side-on taxi facing right, in a 26 × 15 box: body and cab in the taxi's yellow with a dark
// outline so it holds over pale asphalt and dark water alike, two windows, two wheels, the roof sign.
function miniTaxi() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 26 15');
  svg.setAttribute('aria-hidden', 'true');
  const ink = PALETTE.shiftBarInk;
  const add = (tag, attrs) => {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
    return el;
  };
  const body = {
    fill: PALETTE.shiftBarTaxi, stroke: ink, 'stroke-width': 1.3, 'stroke-linejoin': 'round',
  };
  add('rect', { x: 10.8, y: 0.9, width: 4.4, height: 2.2, rx: 0.6, ...body });
  add('path', { d: 'M6 7 L8.8 3 Q9.2 2.6 9.8 2.6 L16.6 2.6 Q17.2 2.6 17.6 3 L21 7 Z', ...body });
  add('path', { d: 'M1.6 7.6 Q1.6 6.6 2.6 6.6 L23 6.6 Q24.4 6.6 24.4 8 L24.4 11.2 Q24.4 12 23.6 12 L2.4 12 Q1.6 12 1.6 11.2 Z', ...body });
  add('path', { d: 'M8.6 6.4 L10.2 4 L12.6 4 L12.6 6.4 Z', fill: ink });
  add('path', { d: 'M13.8 6.4 L13.8 4 L16.2 4 L18.4 6.4 Z', fill: ink });
  add('circle', { cx: 7, cy: 12.2, r: 2.4, fill: ink });
  add('circle', { cx: 19.2, cy: 12.2, r: 2.4, fill: ink });
  return svg;
}

// Whole seconds as m:ss, rounded up so 0:00 is the buzzer.
/** An off-duty event's words with its clock after them, for the bars that are one label. */
export const eventWords = (event, clock) => (clock === null ? event : `${event} · ${mmss(clock)}`);
const mmss = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

/**
 * How long before a timed shift's buzzer a shift still short of its quota warns: the label turns
 * red, says how many are still needed ("2 more!") and pulses. A missed quota ends the run, so it has
 * to be seen coming (Tyler, 2026-12-24: "need to telegraph this"). A shift with its quota in stays
 * calm to the buzzer. Story's own clock goes red at 30 s of five minutes; 20 s of two minutes is
 * about one drop-off's drive at Loco.
 */
const LATE_SECS = 20;

export function createShiftBar(el) {
  el.replaceChildren();
  const label = document.createElement('span');
  label.className = 'shift-bar-label';
  const track = document.createElement('span');
  track.className = 'shift-bar-track';
  track.style.background = PALETTE.shiftBarTrack;
  const fill = document.createElement('span');
  fill.className = 'shift-bar-fill';
  fill.style.background = PALETTE.shiftBarFill;
  const notches = document.createElement('span');
  notches.className = 'shift-bar-notches';
  const taxi = document.createElement('span');
  taxi.className = 'shift-bar-taxi';
  taxi.append(miniTaxi());
  track.append(fill, notches, taxi);
  el.append(label, track);

  let shownQuota = -1;
  let shownDone = -1;
  let shownLabel = '';

  function layNotches(quota) {
    notches.replaceChildren();
    for (let i = 1; i < quota; i++) {
      const n = document.createElement('span');
      n.className = 'shift-bar-notch';
      n.style.left = `${(100 * i) / quota}%`;
      n.style.background = PALETTE.shiftBarNotch;
      notches.append(n);
    }
  }

  return {
    /**
     * `shift` 1-based, `done` drop-offs made of `quota`; `breakSecs` > 0 while the break counts
     * down to `shift` (the bar then shows the shift just cleared, full). `clock` is a timed shift's
     * whole seconds left (game/waves.js SHIFT_CLOCK), or null for none; drop-offs past the quota
     * show as "+N" beside it, since a timed shift runs on to its buzzer. `event` is an off-duty
     * event's label, shown in place of the break's countdown while it runs.
     */
    set({ shift, done, quota, breakSecs = 0, clock = null, event = null, eventClock = null }) {
      const over = done > quota ? ` +${done - quota}` : '';
      const late = breakSecs === 0 && clock !== null && clock <= LATE_SECS && done < quota;
      // The break is "off duty" to the player (Tyler, 2026-12-24); the code keeps calling it a break.
      // An off-duty event under way (`event` and `eventClock`, e.g. "Lunch rush · 0:31") holds the break's
      // countdown, so its own words and clock stand in for it.
      const text = breakSecs > 0 && event ? eventWords(event, eventClock)
        : breakSecs > 0 ? `Off duty · ${breakSecs}`
        : late ? `${mmss(clock)} · ${quota - done} more!`
        : clock !== null ? `Shift ${shift} · ${mmss(clock)}${over}` : `Shift ${shift}`;
      el.classList.toggle('is-late', late);
      if (text !== shownLabel) {
        shownLabel = text;
        label.textContent = text;
      }
      el.classList.toggle('is-break', breakSecs > 0);
      el.setAttribute('aria-label', breakSecs > 0
        ? `Off duty: shift ${shift} in ${breakSecs} seconds`
        : `Shift ${shift}: ${done} of ${quota} riders`);
      if (quota === shownQuota && done === shownDone) return;
      // A fresh track (new shift, or the first draw) snaps to its start with no slide back across
      // it; a drop-off on the same track slides one notch and hops.
      const fresh = quota !== shownQuota || done < shownDone;
      if (quota !== shownQuota) layNotches(quota);
      el.classList.toggle('is-snap', fresh);
      const pct = `${(100 * Math.min(done, quota)) / Math.max(1, quota)}%`;
      fill.style.width = pct;
      taxi.style.left = pct;
      if (!fresh) {
        taxi.classList.remove('is-hop');
        void taxi.offsetWidth;
        taxi.classList.add('is-hop');
      } else {
        void el.offsetWidth;
        el.classList.remove('is-snap');
      }
      shownQuota = quota;
      shownDone = done;
    },
    reset() {
      shownQuota = -1;
      shownDone = -1;
      shownLabel = '';
    },
  };
}
