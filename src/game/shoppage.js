/**
 * What a part just bought is for, on the front page of The Daily Fare: the garage goes dim once it is on the taxi and
 * the paper spins in with a clip of it in use and three steps, until a tap. The chrome wheels have one, and the two items
 * the player sets off.
 *
 * Tyler, 2026-12-29, of the wheels, on the design canvas's board "Garage, drift boost unlocked": "Build this! Shown after a
 * player buys chromies"; the words of that one and all the measures are the board's. The wheels are what makes a drift pay
 * (`gear().kick`, game/upgrades.js), and nothing in the game said so. A day later, of the siren and the oil slick: "a
 * little interstitial that shows you that you have to like tap it to activate it, and then show what it does". So the clip
 * has the item's own button in its corner with a thumb coming down on it.
 *
 * Whether to show one is main.js's (`shopLesson`). When is game/garageroom.js's: after the cards have landed on the taxi.
 *
 * The clips are recordings, `node tools/shopclip.mjs`, and not the reel's own player: the city is hidden behind the
 * garage while this is up, and drawing both would be two games a frame. An animated WebP rather than a video,
 * because an iPhone on low power will not start a video by itself, and the native app reads the same files.
 */
import { createStage, el, fitHeadline } from './newsprint.js';

/** The page is down, and a tap counts, this many ms in. */
export const SHOP_PAGE_READY = 1000;
/**
 * The clip stands on its first frame until this many ms in, a moment after the paper has landed (`paper-spin`, 910), and
 * the tap in it is most of a second later. Running from the start, the siren was pressed and the taxi blue before the paper
 * had stopped turning (Tyler, 2026-12-30: "so players can adjust their eyes / know where to look").
 */
export const CLIP_AT = 1000;
/**
 * By part. `*` round what the yellow marker is drawn over: at once in the line, and with its step in a step. `at` is when
 * each step happens in the clip, in seconds, and `loop` how long the clip is: the step's number is yellow while it does
 * (Tyler, the same day: "sync'd w/ the video so it's clear what's happening").
 */
export const SHOP_PAGES = Object.freeze({
  tyres: {
    clip: new URL('../../assets/hud/drift-boost.webp', import.meta.url).href,
    alt: 'A taxi slides round a corner, through a mailbox, and shoots off down the street',
    headline: 'NEW MOVE: DRIFT BOOST',
    line: 'Your new *Chromies* do more than shine.',
    steps: ['Brake into a corner', 'Slide it round', 'Hit the gas for a *boost*'],
    at: [0.35, 0.8, 1.65],
    loop: 2.9,
  },
  oil: {
    clip: new URL('../../assets/hud/oil-slick.webp', import.meta.url).href,
    alt: 'A thumb taps the oil button, and the police car behind the taxi spins out',
    headline: 'NEW ITEM: OIL SLICK',
    line: 'One use. Save it for a cop on your tail.',
    steps: ['*Tap* the oil button', 'Oil pours out behind you', 'Cops spin out'],
    at: [0.3, 0.95, 1.6],
    loop: 3.299,
  },
  siren: {
    clip: new URL('../../assets/hud/fake-siren.webp', import.meta.url).href,
    alt: 'A thumb taps the siren button, the taxi turns police blue, the cars ahead part and the police car behind gives up',
    headline: 'NEW ITEM: FAKE BACON',
    line: 'One use. You look like a cop for 10 seconds.',
    steps: ['*Tap* the siren button', 'Cars clear the way', 'Cops back off'],
    at: [0.3, 0.95, 2.1],
    loop: 3.666,
  },
});

/** The clips' own bytes, by part. */
const files = new Map();
/** Fetched ahead, or the photo is blank as the page lands. */
export function warmShopPage(id) {
  if (!files.has(id)) files.set(id, fetch(SHOP_PAGES[id].clip).then((r) => r.blob()).catch(() => { files.delete(id); return null; }));
  return files.get(id);
}

/**
 * The clip in `frame`: still until `CLIP_AT`, then running, with `onStep(i)` as each step comes round and -1 between.
 * A picture says nothing about where it has got to, but it starts as it is first drawn. So the still is a canvas, and the
 * clip an image with an address of its own (one the browser has shown before carries on from where that one is).
 * Answers how to stop it.
 */
function play(frame, { clip, alt, at, loop }, file, onStep) {
  const born = performance.now();
  const urls = [];
  let raf = 0, over = false, step = -1;
  const load = async (blob) => {
    const img = el('img');
    img.alt = alt;
    img.draggable = false;
    if (blob) urls.push(img.src = URL.createObjectURL(blob)); else img.src = clip;
    await img.decode?.().catch(() => {});
    return img;
  };
  (async () => {
    const blob = await file;
    if (over) return;
    const first = await load(blob);
    if (over) return;
    const still = el('canvas');
    still.width = first.naturalWidth;
    still.height = first.naturalHeight;
    still.getContext('2d')?.drawImage(first, 0, 0);
    frame.append(still);
    const moving = await load(blob);
    await new Promise((go) => { setTimeout(go, CLIP_AT - (performance.now() - born)); });
    if (over) return;
    // Over the still and not in its place: there is a frame between an image going in and its being drawn.
    frame.append(moving);
    const began = performance.now();
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const t = ((performance.now() - began) / 1000) % loop;
      const now = at.reduce((n, from, i) => (t >= from ? i : n), -1);
      if (now !== step) onStep(step = now);
    };
    tick();
  })();
  return () => {
    over = true;
    cancelAnimationFrame(raf);
    for (const url of urls) URL.revokeObjectURL(url);
  };
}

function marked(node, text) {
  text.split('*').forEach((part, i) => { if (part) node.append(i % 2 ? el('span', 'paper-hl', part) : part); });
  return node;
}

/**
 * The page of `id`, up over everything in `parent` until a tap, then `onClose()`. Answers `{ tap, close }`: `tap()` is a key's or a pad's,
 * and does nothing before the page is down.
 */
export function showShopPage(id, parent, { onClose }) {
  const news = SHOP_PAGES[id];
  const root = el('div', 'paper-over');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', news.headline);
  root.append(el('div', 'paper-dim'));
  parent.append(root);
  const stage = createStage(root);

  const paper = el('div', 'paper');
  const mast = el('div', 'paper-mast');
  mast.append(el('div', 'press-name', 'The Daily Fare'), el('span', '', 'Garage edition'));
  const headline = el('div', 'press-headline', news.headline);
  headline.setAttribute('role', 'heading');
  const columns = el('div', 'paper-columns');
  const frame = el('div', 'paper-photo');
  const story = el('div', 'paper-story paper-lesson');
  story.append(marked(el('div', 'paper-line'), news.line));
  const steps = news.steps.map((text, i) => {
    const step = el('div', 'paper-step');
    step.append(el('b', '', `${i + 1}`), marked(el('span'), text));
    story.append(step);
    return step;
  });
  columns.append(frame, story);
  paper.append(mast, headline, columns);
  stage.node.append(paper, el('div', 'press-tap', 'Tap to continue'));
  fitHeadline(headline, headline.clientWidth, stage.tall ? 2 : 1);

  const stop = play(frame, news, warmShopPage(id), (now) => steps.forEach((step, i) => step.classList.toggle('is-now', i === now)));
  let closed = false;
  const born = performance.now();
  const close = () => {
    if (closed) return;
    closed = true;
    stop();
    stage.close();
    root.remove();
  };
  const tap = () => {
    if (closed || performance.now() - born < SHOP_PAGE_READY) return;
    close();
    onClose();
  };
  // Nothing under it hears the finger, up or down: a lift would let go of a card.
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel']) {
    root.addEventListener(type, (event) => event.stopPropagation(), { passive: true });
  }
  root.addEventListener('click', (event) => { event.stopPropagation(); tap(); });
  return { tap, close };
}
