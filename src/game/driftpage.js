/**
 * What the chrome wheels are for, on the front page of The Daily Fare: the garage goes dim as they are paid for and
 * the paper spins in with the drift boost on it, a clip of the move and its three steps, until a tap.
 *
 * Tyler, 2026-12-29, on the design canvas's board "Garage, drift boost unlocked": "Build this! Shown after a player
 * buys chromies". The words and the measures are that board's. The wheels are what makes a drift pay (`gear().kick`,
 * game/upgrades.js), and nothing in the game said so but the back of a card the deck no longer turns over.
 *
 * Whether to show it is main.js's (`driftLesson`): once a run, and only where the wheels change anything, so not
 * in tap-a-rider steering. When is game/garageroom.js's: after the cards have landed on the taxi.
 *
 * The clip is a recording, `node tools/driftclip.mjs`, and not the reel's own player: the city is hidden behind the
 * garage while this is up, and drawing both would be two games a frame. An animated WebP rather than a video,
 * because an iPhone on low power will not start a video by itself, and the native app reads the same file.
 */
import { createStage, el, fitHeadline } from './newsprint.js';

const clipUrl = new URL('../../assets/hud/drift-boost.webp', import.meta.url).href;
/** The page is down, and a tap counts, this many ms in. */
export const DRIFT_PAGE_READY = 1000;
export const DRIFT_PAGE = Object.freeze({
  headline: 'NEW MOVE: DRIFT BOOST',
  // `*` round what the yellow marker is drawn over.
  line: 'Your new *Chromies* do more than shine.',
  steps: Object.freeze(['Brake into a corner', 'Slide it round', 'Hit the gas for a *boost*']),
});

/** Fetched and decoded ahead, or the photo is blank as the page lands. */
export function warmDriftPage() {
  const img = new Image();
  img.src = clipUrl;
  img.decode?.().catch(() => {});
}

function marked(node, text) {
  text.split('*').forEach((part, i) => { if (part) node.append(i % 2 ? el('span', 'paper-hl', part) : part); });
  return node;
}

/**
 * Up over everything in `parent` until a tap, then `onClose()`. Answers `{ tap, close }`: `tap()` is a key's or a pad's,
 * and does nothing before the page is down.
 */
export function showDriftPage(parent, { onClose }) {
  const root = el('div', 'paper-over');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', DRIFT_PAGE.headline);
  root.append(el('div', 'paper-dim'));
  parent.append(root);
  const stage = createStage(root);

  const paper = el('div', 'paper');
  const mast = el('div', 'paper-mast');
  mast.append(el('div', 'press-name', 'The Daily Fare'), el('span', '', 'Garage edition'));
  const headline = el('div', 'press-headline', DRIFT_PAGE.headline);
  headline.setAttribute('role', 'heading');
  const columns = el('div', 'paper-columns');
  const frame = el('div', 'paper-photo');
  const clip = el('img');
  clip.src = clipUrl;
  clip.alt = 'A taxi slides round a corner and shoots off down the street';
  clip.draggable = false;
  frame.append(clip);
  const story = el('div', 'paper-story paper-lesson');
  story.append(marked(el('div', 'paper-line'), DRIFT_PAGE.line));
  DRIFT_PAGE.steps.forEach((text, i) => {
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
    if (closed || performance.now() - born < DRIFT_PAGE_READY) return;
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
