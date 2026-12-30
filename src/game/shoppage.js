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
/** By part. `*` round what the yellow marker is drawn over. */
export const SHOP_PAGES = Object.freeze({
  tyres: {
    clip: new URL('../../assets/hud/drift-boost.webp', import.meta.url).href,
    alt: 'A taxi slides round a corner and shoots off down the street',
    headline: 'NEW MOVE: DRIFT BOOST',
    line: 'Your new *Chromies* do more than shine.',
    steps: ['Brake into a corner', 'Slide it round', 'Hit the gas for a *boost*'],
  },
  oil: {
    clip: new URL('../../assets/hud/oil-slick.webp', import.meta.url).href,
    alt: 'A thumb taps the oil button, and the police car behind the taxi spins out',
    headline: 'NEW ITEM: OIL SLICK',
    line: 'One use. Save it for a cop on your tail.',
    steps: ['*Tap* the oil button', 'Oil pours out behind you', 'Cops spin out'],
  },
  siren: {
    clip: new URL('../../assets/hud/fake-siren.webp', import.meta.url).href,
    alt: 'A thumb taps the siren button, the taxi turns police blue and the cars ahead pull over',
    headline: 'NEW ITEM: FAKE BACON',
    line: 'One use. It lasts 10 seconds.',
    steps: ['*Tap* the siren button', 'Traffic pulls over', 'Cops stop chasing you'],
  },
});

/** Fetched and decoded ahead, or the photo is blank as the page lands. */
export function warmShopPage(id) {
  const img = new Image();
  img.src = SHOP_PAGES[id].clip;
  img.decode?.().catch(() => {});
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
  const clip = el('img');
  clip.src = news.clip;
  clip.alt = news.alt;
  clip.draggable = false;
  frame.append(clip);
  const story = el('div', 'paper-story paper-lesson');
  story.append(marked(el('div', 'paper-line'), news.line));
  news.steps.forEach((text, i) => {
    const step = el('div', 'paper-step');
    step.append(el('b', '', `${i + 1}`), marked(el('span'), text));
    story.append(step);
  });
  columns.append(frame, story);
  paper.append(mast, headline, columns);
  stage.node.append(paper, el('div', 'press-tap', 'Tap to continue'));
  fitHeadline(headline, headline.clientWidth, stage.tall ? 2 : 1);

  let closed = false;
  const born = performance.now();
  const close = () => {
    if (closed) return;
    closed = true;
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
