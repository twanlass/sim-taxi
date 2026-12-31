/**
 * The pieces the title screen and the pause screen share: a sub-page with "‹ Back" over its
 * header, and the Settings rows that go on one.
 *
 * Both screens build their *own* Settings page from these rather than sharing one node, because
 * the two overlays sit at different depths (the title screen over the pause veil it holds back)
 * and are never up together — moving one page between them would only add a way for it to be in
 * the wrong one. The styles are shared the same way: index.html scopes them to
 * `:is(#title-screen, #pause-veil)`.
 */

import { isNative } from '../util/platform.js';
import { rendererStatus } from '../util/gpu.js';
import { DROP_PATHS, INKS, QUALITIES } from './settings.js';
import { PATH_FORCED } from './routeline.js';
import { inkState } from './inkclass.js';
import { BIG_CITY } from '../city/grid.js';
import { MODES } from './difficulty.js';
import { STICK_MODES } from './joystick.js';
import { holidayByDate, holidayForced } from '../util/shot.js';

// The Stick row's names for `STICK_MODES`.
const STICK_LABELS = { follow: 'Follow', float: 'Float', classic: 'Old' };

/** Taps on a Settings heading that reveal the hidden rows (or hide them again), and the most time
 *  between two of them. */
export const REVEAL_TAPS = 5;
const TAP_GAP_MS = 1000;

/**
 * Settings shows only the sound and display rows until it has been revealed (Tyler, 2026-10-25;
 * Quality and Antialiasing joined the visible rows 2026-10-26): Sound, Music volume, SFX volume,
 * Quality and Antialiasing. The same five taps that used to reveal the Demo mode row alone now
 * reveal the rest with it — tips, the intro story, haptics, difficulty and Demo mode. Five more hide them again, Demo mode left as it was, so a presenter can set up and
 * then put it all away. `?settings=classic` shows them all as before, with only the Demo mode row
 * held back.
 */
export const settingsLayout = (search = typeof window !== 'undefined' ? window.location.search : '') =>
  (new URLSearchParams(search).get('settings') === 'classic' ? 'classic' : 'sound');

/** One element, with a class and optional text. */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** A sub-page: "‹ Back" over its header, then whatever `body` holds. */
export function menuPage(name, title, onBack) {
  const section = el('section', `title-view title-page title-${name}`);
  section.setAttribute('aria-label', title);
  const back = el('button', 'title-back');
  back.type = 'button';
  back.append(el('span', 'title-back-chevron', '‹'), el('span', null, 'Back'));
  back.addEventListener('click', onBack);
  const header = el('h2', 'title-header', title);
  const body = el('div', 'title-body');
  section.append(back, header, body);
  return { section, back, header, body };
}

/** An on/off row: the whole row is the switch, so the label is a target too. */
function toggleRow(label, read, write) {
  const row = el('button', 'title-row title-toggle');
  row.type = 'button';
  row.setAttribute('role', 'switch');
  const knob = el('span', 'title-switch');
  knob.append(el('span', 'title-switch-dot'));
  row.append(el('span', 'title-label', label), knob);
  const paint = () => row.setAttribute('aria-checked', String(read()));
  row.addEventListener('click', () => { write(!read()); paint(); });
  paint();
  return { row, paint };
}

/**
 * A read-only row: the label, and `read().label` on the right. A tap shows `read().detail` under it
 * (and hides it again), when there is any — the Renderer row's reason for a fallback.
 */
function infoRow(label, read) {
  const row = el('button', 'title-row title-info');
  row.type = 'button';
  const value = el('span', 'title-info-value');
  const detail = el('span', 'title-info-detail');
  detail.hidden = true;
  row.append(el('span', 'title-label', label), value, detail);
  const paint = () => {
    const { label: text, detail: why } = read();
    value.textContent = text;
    detail.textContent = why;
    if (!why) detail.hidden = true;
  };
  row.addEventListener('click', () => { paint(); if (detail.textContent) detail.hidden = !detail.hidden; });
  paint();
  return { row, paint };
}

/** A 0..1 slider row. The fill left of the thumb is a CSS variable, since range inputs have no
 *  standard "progress" part to style. */
function sliderRow(label, read, write) {
  const row = el('label', 'title-row title-slider');
  const input = el('input');
  input.type = 'range';
  input.min = '0';
  input.max = '100';
  input.step = '1';
  input.setAttribute('aria-label', label);
  const paint = () => {
    const v = Math.round(read() * 100);
    input.value = String(v);
    input.style.setProperty('--fill', `${v}%`);
  };
  input.addEventListener('input', () => {
    write(Number(input.value) / 100);
    input.style.setProperty('--fill', `${input.value}%`);
  });
  row.append(el('span', 'title-label', label), input);
  paint();
  return { row, paint };
}

/**
 * A row of mutually exclusive choices — a segmented control. One tap picks, where a dropdown would
 * be two, and every option stays on screen to compare against.
 */
function choiceRow(label, options, read, write) {
  const row = el('div', 'title-row title-choice');
  const group = el('div', 'title-segments');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  const buttons = options.map(({ value, text }) => {
    const b = el('button', 'title-segment', text);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { write(value); paint(); });
    group.append(b);
    return { b, value };
  });
  const paint = () => {
    for (const { b, value } of buttons) b.setAttribute('aria-checked', String(read() === value));
  };
  row.append(el('span', 'title-label', label), group);
  paint();
  return { row, paint };
}

/** One of many, between two arrows: more choices than a segmented control has room for on a phone. */
function stepperRow(label, options, read, write) {
  const row = el('div', 'title-row title-choice');
  const group = el('div', 'title-segments title-stepper');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const name = el('output', 'title-stepper-name');
  const paint = () => { name.textContent = options.find(({ value }) => value === read())?.text ?? ''; };
  const arrow = (glyph, by, says) => {
    const b = el('button', 'title-stepper-arrow', glyph);
    b.type = 'button';
    b.setAttribute('aria-label', says);
    b.addEventListener('click', () => {
      const at = options.findIndex(({ value }) => value === read());
      write(options[(at + by + options.length) % options.length].value);
      paint();
    });
    return b;
  };
  group.append(arrow('‹', -1, `Previous ${label}`), name, arrow('›', 1, `Next ${label}`));
  row.append(el('span', 'title-label', label), group);
  paint();
  return { row, paint };
}

/**
 * The Settings rows, appended to `body`. Returns `refresh()`, to be called each time the page comes
 * up: the sound switch is the one setting that can change from outside the page (M, or the other
 * screen's copy of it), so it is re-read rather than trusted.
 *
 * Both screens show the Tutorial tips row. It was once left off the pause screen, on the grounds
 * that the tips were read once on Play; the New Move cards read it live, and switching it off
 * mid-run now also drops a tutorial still talking (`dropTutorial` in main.js).
 *
 * @param {HTMLElement} body
 * @param {object} opts
 * @param {{ isOn: () => boolean, set: (on: boolean) => void }} opts.sound  The game's one mute.
 * @param {ReturnType<import('./settings.js').createSettings>} opts.settings
 * @param {ReturnType<import('./progress.js').createDemo>} [opts.demo]  The Demo mode row, at the
 *   bottom and hidden until revealed (game/progress.js), with every row but the sound ones. On both screens: from the pause screen the
 *   tips and the once-ever flags change at once, the robbery and the race at the next run.
 * @param {{ built: boolean, apply?: () => void }} [opts.xmas]  The Xmas mode row: whether the city on
 *   screen is dressed, and the title screen's way to rebuild it at once. The pause screen has none, so
 *   a run is never thrown away for it and the row says it waits for the next one.
 * @param {HTMLElement} [opts.header]  The page's heading: five quick taps on it reveal that row.
 */
export function settingsRows(body, { sound, settings, demo = null, header = null, xmas = null }) {
  const soundRow = toggleRow('Sound', () => sound.isOn(), (on) => { sound.set(on); paintMuted(); });
  const musicRow = sliderRow('Music volume', () => settings.get().music, (v) => settings.set({ music: v }));
  const sfxRow = sliderRow('SFX volume', () => settings.get().effects,
    (v) => settings.set({ effects: v }));
  // The two sliders still move while the sound is off — a player setting levels before unmuting is
  // a reasonable thing to do — but they read as asleep, which says why moving them is silent.
  const paintMuted = () => {
    const off = !sound.isOn();
    musicRow.row.classList.toggle('is-asleep', off);
    sfxRow.row.classList.toggle('is-asleep', off);
  };
  paintMuted();
  body.append(soundRow.row, musicRow.row, sfxRow.row);
  const tipsRow = toggleRow('Tutorial tips', () => settings.get().tips, (on) => settings.set({ tips: on }));
  body.append(tipsRow.row);
  const introRow = toggleRow('Always show intro story', () => settings.get().introAlways,
    (on) => settings.set({ introAlways: on }));
  body.append(introRow.row);
  // Haptics only exist inside the iOS app (util/haptics.js), so on the web the row would be a
  // switch that does nothing.
  const hapticRows = [];
  if (isNative()) {
    const hapticsRow = toggleRow('Haptics', () => settings.get().haptics,
      (on) => settings.set({ haptics: on }));
    hapticRows.push(hapticsRow);
    body.append(hapticsRow.row);
  }
  const qualityRow = choiceRow('Quality',
    Object.entries(QUALITIES).map(([value, q]) => ({ value, text: q.label })),
    () => settings.get().quality, (value) => settings.set({ quality: value }));
  body.append(qualityRow.row);
  // The comic-book ink (`ink`, game/gpuink.js). Live, so the paused street behind the page takes each look at
  // once. It draws in the occlusion's last pass, which Antialiasing and the WebGL fallback both do without.
  const inkForced = Object.keys(INKS).find((id) => id === new URLSearchParams(window.location.search).get('ink'));
  const inkRow = stepperRow('Ink', Object.entries(INKS).map(([value, text]) => ({ value, text })),
    () => inkForced ?? settings.get().ink, (value) => settings.set({ ink: value }));
  const paintInk = () => {
    inkRow.row.classList.toggle('is-asleep', !inkState.on || Boolean(inkForced));
    inkRow.row.querySelector('.title-label').textContent = !inkState.on && settings.atLaunch().antialias
      ? 'Ink (needs Antialiasing off)' : 'Ink';
    inkRow.paint();
  };
  paintInk();
  body.append(inkRow.row);
  // How the way to a drop-off is drawn (`pathStyle`, game/routeline.js). Live; `?pathline=` outranks it.
  const pathRow = stepperRow('Drop-off path', Object.entries(DROP_PATHS).map(([value, text]) => ({ value, text })),
    () => PATH_FORCED ?? settings.get().pathStyle, (value) => settings.set({ pathStyle: value }));
  pathRow.row.classList.toggle('is-asleep', Boolean(PATH_FORCED));
  body.append(pathRow.row);
  // Pass assist (`passAssist`, game/freedrive.js): a flick past a slower car. Live; only there in Joystick mode.
  const passForced = new URLSearchParams(window.location.search).get('passassist') === 'classic';
  const passRow = toggleRow('Pass assist', () => !passForced && settings.get().passAssist,
    (on) => settings.set({ passAssist: on }));
  passRow.row.classList.toggle('is-asleep', passForced || !settings.get().joystick);
  body.append(passRow.row);
  // Xmas mode (`xmas`): the calendar's until it is flipped, and the calendar's again when it is flipped back.
  const xmasForced = holidayForced();
  const xmasWants = () => (xmasForced ? xmas?.built ?? false : settings.get().xmas ?? holidayByDate());
  const xmasRow = toggleRow('Xmas mode', xmasWants, (on) => {
    if (xmasForced) return;
    settings.set({ xmas: on === holidayByDate() ? null : on });
    paintXmas();
    if (xmas && on !== xmas.built) xmas.apply?.();
  });
  const paintXmas = () => {
    const waits = xmas && !xmas.apply && xmasWants() !== xmas.built;
    xmasRow.row.querySelector('.title-label').textContent = waits ? 'Xmas mode (next run)' : 'Xmas mode';
    xmasRow.paint();
  };
  xmasRow.row.classList.toggle('is-asleep', xmasForced);
  paintXmas();
  body.append(xmasRow.row);
  // MSAA is fixed when the WebGL context is made, so a change waits for the next launch, and the
  // row says so rather than looking like a switch that did nothing.
  const antialiasRow = toggleRow('Antialiasing', () => settings.get().antialias,
    (on) => { settings.set({ antialias: on }); paintAntialias(); });
  const antialiasLabel = antialiasRow.row.querySelector('.title-label');
  const paintAntialias = () => {
    const pending = settings.get().antialias !== settings.atLaunch().antialias;
    antialiasLabel.textContent = pending ? 'Antialiasing (next launch)' : 'Antialiasing';
  };
  paintAntialias();
  body.append(antialiasRow.row);
  // Takes effect from the next rider to spawn, so it can be flipped from the pause screen mid-run.
  const difficultyRow = choiceRow('Difficulty',
    Object.entries(MODES).map(([value, m]) => ({ value, text: m.label })),
    () => settings.get().difficulty, (value) => settings.set({ difficulty: value }));
  body.append(difficultyRow.row);
  // Which renderer is drawing, and why when it is not the one it should be (util/gpu.js): the red
  // strip that used to say so is for `?dev` only now, and the app has no address bar to show the
  // `?renderer=classic&gpuerror=` a failed WebGPU start reloads onto.
  const rendererRow = infoRow('Renderer', rendererStatus);
  body.append(rendererRow.row);
  // Joystick mode (`joystick` in game/settings.js): steering, the stick and the pedals are put
  // together at boot, so a flip reloads into the other game. Hidden with the rest until revealed.
  const joystickRow = toggleRow('Joystick mode', () => settings.get().joystick, (on) => {
    settings.set({ joystick: on, joystickPicked: true });
    window.location.reload();
  });
  body.append(joystickRow.row);
  // The Drive panel's 🎛 button (`driveButton`, game/drivetune.js). Live; only there in Joystick mode.
  const driveButtonRow = toggleRow('Drive panel 🎛', () => settings.get().driveButton,
    (on) => settings.set({ driveButton: on }));
  driveButtonRow.row.classList.toggle('is-asleep', !settings.get().joystick);
  body.append(driveButtonRow.row);
  // How the touch stick is held (`stick`; `STICK_MODES` in game/joystick.js). Live, so two feels can be
  // compared from the pause screen. `?stick=` on the URL outranks it, so then it reads as asleep.
  const stickForced = STICK_MODES.find((m) => m === new URLSearchParams(window.location.search).get('stick'));
  const stickRow = choiceRow('Stick', STICK_MODES.map((value) => ({ value, text: STICK_LABELS[value] })),
    () => stickForced ?? settings.get().stick ?? STICK_MODES[0], (value) => settings.set({ stick: value }));
  stickRow.row.classList.toggle('is-asleep', Boolean(stickForced) || !settings.get().joystick);
  body.append(stickRow.row);
  // Fast weather (`fastWeather`, game/weather.js): an Arcade run's weather clock at 4x. Live.
  const fastWeatherRow = toggleRow('Fast weather', () => settings.get().fastWeather,
    (on) => settings.set({ fastWeather: on }));
  body.append(fastWeatherRow.row);
  // Big city (`bigCity`; city/grid.js reads it at load). Every count in the city is a constant built
  // at boot, so a flip reloads into the other map. `?city=` on the URL outranks it, so then it reads
  // as asleep and shows the map actually on screen.
  const cityForced = new URLSearchParams(window.location.search).has('city');
  const bigCityRow = toggleRow('Big city', () => (cityForced ? BIG_CITY : settings.get().bigCity), (on) => {
    settings.set({ bigCity: on });
    window.location.reload();
  });
  bigCityRow.row.classList.toggle('is-asleep', cityForced);
  body.append(bigCityRow.row);
  // The $1 store (`dollarStore`, game/upgrades.js): everything at the garage for $1. Live.
  const dollarStoreRow = toggleRow('$1 store', () => settings.get().dollarStore,
    (on) => settings.set({ dollarStore: on }));
  body.append(dollarStoreRow.row);
  const demoRow = demo ? toggleRow('Demo mode', () => demo.on(), (on) => demo.set(on)) : null;
  // Everything but the sound, Quality, Ink, Drop-off path, Pass assist, Xmas mode and Antialiasing rows, hidden with Demo mode's until revealed.
  // With no `demo` there are no taps to reveal them with, so they show.
  const extraRows = [tipsRow, introRow, ...hapticRows, difficultyRow, rendererRow, joystickRow, driveButtonRow, stickRow, fastWeatherRow, bigCityRow, dollarStoreRow];
  const hideExtras = settingsLayout() === 'sound' && demo !== null;
  const paintDemo = () => {
    for (const r of extraRows) r.row.hidden = hideExtras && !demo.revealed();
    if (!demoRow) return;
    demoRow.row.hidden = !demo.revealed();
    // `?demo` on the URL outranks the switch; it reads as asleep rather than as one that is ignored.
    demoRow.row.classList.toggle('is-asleep', demo.forced());
    demoRow.paint();
  };
  if (demoRow) { paintDemo(); body.append(demoRow.row); }
  const revealDemo = () => {
    if (!demoRow) return;
    const shown = [...extraRows, demoRow].filter((r) => r.row.hidden);
    demo.reveal();
    paintDemo();
    // Under the classic layout the one row lands at the foot of the page, which on a phone is below
    // the fold: bring it up and flash it, or the five taps look like they did nothing. Under the
    // default every new row flashes, and the first of them is scrolled to.
    shown[0]?.row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    for (const { row } of shown) {
      row.classList.remove('is-revealed');
      void row.offsetWidth;
      row.classList.add('is-revealed');
    }
  };
  // Five taps on the heading, each within TAP_GAP_MS of the last. Counted on `pointerup` rather
  // than `click`: iOS only synthesises a click on an element it thinks is clickable, and reads a
  // quick second tap on a plain heading as half of a double-tap. The first cut listened for
  // `click` inside a 600ms gap, and Tyler could not get it to fire on his phone (2026-10-23).
  const concealDemo = () => {
    demo.conceal();
    paintDemo();
  };
  if (demoRow && header) {
    let taps = 0;
    let last = -Infinity;
    header.addEventListener('pointerup', (event) => {
      if (!event.isPrimary) return;
      const now = performance.now();
      taps = now - last < TAP_GAP_MS ? taps + 1 : 1;
      last = now;
      if (taps >= REVEAL_TAPS) { taps = 0; if (demo.revealed()) concealDemo(); else revealDemo(); }
    });
  }
  return {
    /** Show the hidden rows, Demo mode's among them, until five more taps hide them. */
    revealDemo,
    refresh() {
      paintDemo();
      qualityRow.paint();
      paintInk();
      paintXmas();
      antialiasRow.paint();
      paintAntialias();
      difficultyRow.paint();
      rendererRow.paint();
      soundRow.paint();
      musicRow.paint();
      sfxRow.paint();
      paintMuted();
      tipsRow.paint();
      introRow.paint();
      for (const r of hapticRows) r.paint();
    },
  };
}
