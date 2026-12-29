/**
 * Sharing the highlight reel (Tyler, 2026-12-29: "I'd love to explore a share feature so players can save
 * their reel to social… probs needs a lil rocket rides watermark to bring folks to the game"): one lap of
 * it drawn again as an upright video with the game's name small in the corner, handed to the phone's share sheet.
 * `?reelshare=classic` is the reel with no Share button.
 *
 * The reel is drawn by the game rather than filmed, so nothing is captured off the screen: `film` (main.js)
 * steps it a frame at a time at the video's own size and rate, however fast the phone is, and each frame is
 * encoded on the device (WebCodecs) and packed into an mp4 (mediabunny, loaded on the first tap). Nothing is
 * uploaded: what leaves the phone is what the player sends from their own share sheet.
 *
 * Two taps, and not by choice: `navigator.share` only answers inside a tap, and one that began before
 * seconds of encoding has run out by the end of it.
 */

/** What TikTok, Reels and Shorts show full screen. */
export const SHARE_W = 1080;
export const SHARE_H = 1920;
export const SHARE_FPS = 30;
const BITRATE = 12e6;
const FONT = "'Space Grotesk', system-ui, sans-serif";
// The name on it: white and a little see-through, in the bottom right corner (Tyler, 2026-12-29: "a simple white
// text, slightly opaque watermark that just says Rocket Rides"). The corner mark with the address and the closing
// card it replaced are in docs/gameplay-history.md.
const MARK = 'Rocket Rides';
const MARK_ALPHA = 0.7;

/** Whether this browser can encode video at all. Firefox on Android cannot. */
export const canFilm = () => typeof window !== 'undefined' && typeof window.VideoEncoder === 'function';

/** One frame of the video: the game's canvas, whatever its shape, filling it, and the name in the corner. */
function compose(ctx, source) {
  const { width: w, height: h } = ctx.canvas;
  const k = Math.max(w / source.width, h / source.height);
  ctx.drawImage(source, (w - source.width * k) / 2, (h - source.height * k) / 2, source.width * k, source.height * k);
  const size = w * 0.05;
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.globalAlpha = MARK_ALPHA;
  // Just enough of an edge to be there over snow.
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = size * 0.25;
  ctx.fillStyle = '#fff';
  ctx.fillText(MARK, w * 0.945, h * 0.955);
  ctx.restore();
}

/**
 * Encode a lap. `film(draw)` runs it, calling `await draw(canvas)` on each frame just drawn. Answers a File,
 * or null if `stopped()` said so on the way.
 */
export async function filmReel({ canvas, film, seconds, onProgress = () => {}, stopped = () => false }) {
  const {
    Output, Mp4OutputFormat, BufferTarget, CanvasSource, getFirstEncodableVideoCodec,
  } = await import('mediabunny');
  await document.fonts?.load?.(`700 40px ${FONT}`);
  // H.264 first: it is the one every app takes.
  const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9'], { width: SHARE_W, height: SHARE_H, bitrate: BITRATE });
  if (!codec) throw new Error('no video encoder');
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const track = new CanvasSource(canvas, { codec, bitrate: BITRATE });
  output.addVideoTrack(track, { frameRate: SHARE_FPS });
  await output.start();
  const ctx = canvas.getContext('2d');
  const total = Math.max(1, Math.round(seconds * SHARE_FPS));
  let n = 0;
  const push = async () => {
    await track.add(n / SHARE_FPS, 1 / SHARE_FPS);
    n++;
    onProgress(Math.min(1, n / total));
    return !stopped();
  };
  let going = true;
  await film((source) => {
    compose(ctx, source);
    const more = push();
    return more.then((ok) => { going = ok; return ok; });
  });
  if (!going) { await output.cancel(); return null; }
  await output.finalize();
  return new File([output.target.buffer], 'rocket-rides.mp4', { type: 'video/mp4' });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8L12 3.5 16.5 8M6 12H5v8h14v-8h-1"/></svg>';

/**
 * The Share button and what it opens. `begin()` readies the reel and answers `{ seconds, film }`, `end()`
 * hands the canvas back.
 */
export function createReelShare({ begin, end }) {
  const button = () => {
    const node = el('button', 'reel-share');
    node.type = 'button';
    node.innerHTML = `${SHARE_ICON}<span>Share</span>`;
    // Everything under it is a tap target of its own.
    for (const type of ['pointerdown', 'pointerup', 'touchstart']) node.addEventListener(type, (e) => e.stopPropagation());
    node.addEventListener('click', (e) => { e.stopPropagation(); open(); });
    return node;
  };

  const panel = el('div');
  panel.id = 'reel-share';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Share your highlights');
  const stage = el('div', 'share-stage');
  const side = el('div', 'share-side');
  const line = el('div', 'share-line');
  line.setAttribute('aria-live', 'polite');
  const bar = el('div', 'share-bar');
  bar.append(el('i'));
  const send = el('button', 'share-go', 'Share');
  const save = el('button', 'share-save', 'Save video');
  const shut = el('button', 'reel-close');
  shut.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';
  shut.setAttribute('aria-label', 'Close');
  for (const b of [send, save, shut]) b.type = 'button';
  side.append(line, bar, send, save);
  panel.append(stage, side, shut);
  document.body.append(panel);

  let job = 0;             // counts the openings; an older one still encoding sees it move and stops
  let busy = Promise.resolve();
  let file = null;         // this run's, kept: opened again it is there at once
  let url = null;

  const say = (state, text) => {
    panel.dataset.state = state;
    line.textContent = text;
  };

  function ready() {
    url ??= URL.createObjectURL(file);
    const video = el('video');
    Object.assign(video, { src: url, muted: true, loop: true, autoplay: true, playsInline: true });
    video.setAttribute('playsinline', '');
    stage.replaceChildren(video);
    video.play?.().catch(() => {});
    send.hidden = !navigator.canShare?.({ files: [file] });
    say('ready', 'Your highlights');
  }

  async function open() {
    panel.hidden = false;
    if (file) { ready(); return; }
    const mine = ++job;
    say('filming', 'Making your video');
    bar.firstChild.style.width = '0%';
    // Closed and opened again mid-film: the first has to let go of the canvas.
    await busy;
    if (mine !== job) return;
    const canvas = el('canvas');
    canvas.width = SHARE_W;
    canvas.height = SHARE_H;
    stage.replaceChildren(canvas);
    busy = (async () => {
      const take = begin();
      try {
        const made = take && await filmReel({
          canvas, ...take, stopped: () => mine !== job, onProgress: (k) => { bar.firstChild.style.width = `${k * 100}%`; },
        });
        if (mine !== job) return;
        if (!made) throw new Error('nothing to film');
        file = made;
        ready();
      } catch (error) {
        console.warn('reel share:', error);
        if (mine === job) say('failed', "Couldn't make the video on this device.");
      } finally {
        end();
      }
    })();
  }

  function close() {
    job++;
    panel.hidden = true;
    stage.replaceChildren();
  }

  function download() {
    const a = el('a');
    a.href = url;
    a.download = file.name;
    a.click();
  }

  send.addEventListener('click', () => {
    // The file alone: with a text or a link beside it some apps take that and leave the video.
    navigator.share({ files: [file] }).catch((error) => { if (error.name !== 'AbortError') download(); });
  });
  save.addEventListener('click', download);
  shut.addEventListener('click', close);
  for (const type of ['pointerdown', 'pointerup', 'touchstart', 'click']) panel.addEventListener(type, (e) => e.stopPropagation());
  window.addEventListener('keydown', (e) => {
    if (panel.hidden) return;
    // Its own buttons keep their Enter; nothing behind it hears a key.
    e.stopImmediatePropagation();
    if (e.code === 'Escape') { e.preventDefault(); close(); }
  }, { capture: true });

  return {
    button, close,
    open: () => !panel.hidden,
    /** A new run: last run's video is not this one's. */
    reset() {
      close();
      if (url) URL.revokeObjectURL(url);
      file = null;
      url = null;
    },
    file: () => file,
  };
}
