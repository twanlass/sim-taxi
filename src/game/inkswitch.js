/**
 * The ink preview's switch: a name between two arrows, under the pause button, that steps through today's look
 * and each of `INK_LOOKS` (game/gpuink.js) while the game runs. The city and the garage each keep
 * their own choice, because the garage stands a heavier hand than the street does.
 *
 * The number beside it is the frame rate over the last second, which is what decides whether any of this ships.
 */
const KEY = 'simtaxi.ink2';
const CHOICES = [
  ['today', 'Today'], ['tone', 'Dots'], ['heavy', '1 Traffic'], ['pace', '2 Moving'], ['yours', '3 Yours'],
  ['quiet', '4 Quiet city'], ['rush', '5 Loco lines'],
  ['lines', 'Lines'], ['comic', 'Comic'], ['noir', 'Noir'], ['manga', 'Manga'], ['clear', 'Clear line'], ['riso', 'Riso'], ['wood', 'Woodblock'],
];
const DEFAULTS = { city: 'rush', garage: 'comic' };

const known = (look) => CHOICES.some(([id]) => id === look);

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
    return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, known(saved[k]) ? saved[k] : v]));
  } catch { return { ...DEFAULTS }; }
}

/** `pinned` (`?ink=<look>`) holds one look in both places until an arrow is pressed. */
export function createInkSwitch({ pinned = null, hidden = false } = {}) {
  const picks = known(pinned) ? { city: pinned, garage: pinned } : load();
  let place = 'city';
  const root = document.createElement('div');
  root.id = 'ink-switch';
  root.hidden = hidden;
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Ink preview');
  const name = document.createElement('output');
  const step = (by, label, glyph) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    // The label takes no touches of its own, or iOS finds text to select under a held thumb.
    const span = document.createElement('span');
    span.textContent = glyph;
    b.append(span);
    // On the press and not the click: iOS sends no click for a finger that joins two already down.
    b.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      const at = CHOICES.findIndex(([id]) => id === picks[place]);
      picks[place] = CHOICES[(at + by + CHOICES.length) % CHOICES.length][0];
      try { localStorage.setItem(KEY, JSON.stringify(picks)); } catch { /* a private window keeps it for the run */ }
      paint();
    });
    return b;
  };
  const rate = document.createElement('small');
  const paint = () => { name.textContent = CHOICES.find(([id]) => id === picks[place])[1]; };
  root.append(step(-1, 'Previous look', '‹'), name, step(1, 'Next look', '›'), rate);
  paint();
  document.body.append(root);

  let frames = 0;
  let since = 0;
  return {
    /** The look to draw `where` ('city' or 'garage') in. Called once a frame, so it counts them too. */
    look(where) {
      if (where !== place) { place = where; paint(); }
      const now = performance.now();
      frames++;
      if (now - since >= 1000) {
        if (since && now - since < 2000) rate.textContent = `${Math.round(frames * 1000 / (now - since))} fps`;
        frames = 0;
        since = now;
      }
      return picks[place];
    },
    set(id, where = place) { if (known(id)) { picks[where] = id; paint(); } },
    looks: CHOICES.map(([id]) => id),
  };
}
