/**
 * The getaway's heat meter: how badly the police want the taxi, and whether they can see it.
 *
 * Tyler, 2026-12-24: "what if instead of checkpoints we just had you outrun the police w/ a heat
 * meter and when cool enough a dropoff point would appear". The number is game/robbery.js's
 * (`state.heat`, `state.seen`); this only draws it.
 *
 * **It takes the shift bar's place rather than a second row**: a robbery only happens off duty in
 * Arcade, when that bar has nothing to count, and two tracks stacked on a phone read as one thing
 * with two fills. Same spot, same track.
 *
 * The label and the colour answer the question the fill cannot, which is *why it is or is not
 * moving*: red "Lose the cops" while one can see you, blue "Out of sight" while it drains.
 *
 * Pure DOM, redrawn only on change. Colours are PALETTE's; layout is `#heat-meter` in index.html.
 */
import { PALETTE } from '../palette.js';

export function createHeatMeter(el) {
  const label = document.createElement('span');
  label.className = 'heat-label';
  const track = document.createElement('span');
  track.className = 'heat-track';
  track.style.background = PALETTE.shiftBarTrack;
  const fill = document.createElement('span');
  fill.className = 'heat-fill';
  track.append(fill);
  el.append(label, track);

  let shown = null;
  let width = -1;
  return {
    /** `heat` 0..1, whether a cop sees the taxi, and whether they are running from it (game/spook.js); `on` false puts it away. */
    update(on, heat = 0, seen = true, scared = false) {
      const look = !on ? 'off' : scared ? 'scared' : seen ? 'seen' : 'hidden';
      if (look !== shown) {
        shown = look;
        el.hidden = !on;
        if (on) {
          label.textContent = scared ? 'Cops on the run' : seen ? 'Lose the cops' : 'Out of sight';
          const tint = scared ? PALETTE.copSpooked : seen ? PALETTE.heatSeen : PALETTE.heatHidden;
          label.style.color = tint;
          fill.style.background = tint;
          el.classList.toggle('is-seen', seen);
        }
      }
      if (!on) return;
      const w = Math.round(heat * 200) / 2;
      if (w !== width) { width = w; fill.style.width = `${w}%`; }
    },
  };
}
