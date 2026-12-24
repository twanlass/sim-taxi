/**
 * The garage shop's frame: puts the page at `/garage/` (src/garage/shop.js, the room and the invoice)
 * over the game for the length of a visit, and takes it away again.
 *
 * A frame rather than a second scene, for the reasons at the top of shop.js.
 *
 * **It is built once and kept**, hidden and stopped, so only a session's first visit waits for it, and
 * that one starts building as the taxi turns in (`warm`) rather than once the screen is black. It used to
 * be built for each visit and its context thrown away after: every visit paid the whole load again, and
 * tore down and set up graphics contexts beside the city's own. A phone still does it that way
 * (`keep`), since it holds two of these at once badly and the city is the one that has to stay.
 */

// How long the black may last before the visit is given up on: a page that never arrives (offline, a
// failed load) must not be the end of the run.
const LOAD_MAX = 20000;
const FADE_MS = 320;
// A room warmed for a visit that never came to it (the drive in was skipped), where it is not kept.
const UNUSED_MAX = 30000;

// `?garagetaxi=classic` is the room's: the close-up taxi on the lift.
const closeUp = () => (new URLSearchParams(location.search).get('garagetaxi') === 'classic' ? '&garagetaxi=classic' : '');
const pageUrl = (ratio) => new URL(`garage/index.html?renderer=classic&holiday=off&host=1&ratio=${ratio}${closeUp()}`, document.baseURI).href;

/** The insets the HUD keeps off, in px (`--safe-*` in index.html), which a frame cannot read. */
function safeInsets() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)';
  document.body.append(probe);
  const s = getComputedStyle(probe);
  const px = (v) => Number.parseFloat(v) || 0;
  const safe = { top: px(s.paddingTop), right: px(s.paddingRight), bottom: px(s.paddingBottom), left: px(s.paddingLeft) };
  probe.remove();
  return safe;
}

export function createGarageShop({ ratio = () => 2, keep = true } = {}) {
  let frame = null;
  let visiting = false;
  let unused = 0;

  const room = (own) => {
    try { return own.contentWindow?.garage ?? null; } catch { return null; /* an error page, on another origin */ }
  };
  const failed = (own) => {
    try { return Boolean(own.contentWindow?.garageFailed); } catch { return true; }
  };
  function drop(own) {
    try { room(own)?.dispose(); } catch { /* it never got that far */ }
    own.remove();
    if (frame === own) frame = null;
  }

  /** Start building the room, unseen. Safe to call at any time; does nothing if there is one. */
  function warm() {
    if (visiting) return;
    if (frame && (failed(frame) || room(frame)?.lost)) drop(frame);
    if (!frame) {
      const own = document.createElement('iframe');
      frame = own;
      own.id = 'garage-shop';
      own.title = 'The garage';
      // Hidden rather than `display: none`, which would give the page no size to build itself at.
      own.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;border:0;z-index:5000;background:#000;visibility:hidden';
      own.src = pageUrl(ratio());
      document.body.append(own);
    }
    if (keep) return;
    const own = frame;
    clearTimeout(unused);
    unused = setTimeout(() => { if (!visiting && frame === own) drop(own); }, UNUSED_MAX);
  }

  /**
   * Open for a visit (see `window.garage.open` for its shape). Call it on a black screen: it covers
   * the page in one step. `onPay(ids)` as the invoice is stamped; `onReroll(price)` as the
   * dice are rolled, which answers with the new offer; `onLeave()` with the screen black
   * again, after which the frame fades off whatever is behind it. `onFail()` instead of either, if the
   * page never came.
   */
  function open(visit, { onPay, onReroll, onLeave, onFail }) {
    if (visiting) return;
    warm();
    clearTimeout(unused);
    visiting = true;
    const own = frame;
    own.style.visibility = 'visible';
    own.style.pointerEvents = '';
    const since = performance.now();
    const close = (then, spent) => {
      visiting = false;
      then();
      window.focus();
      own.style.pointerEvents = 'none';
      const fade = own.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' });
      fade.onfinish = () => {
        if (visiting) return;
        if (spent) { drop(own); return; }
        own.style.visibility = 'hidden';
        fade.cancel();
      };
    };
    const wait = () => {
      const garage = room(own);
      if (garage?.ready) {
        own.contentWindow.focus();
        garage.open({ ...visit, safe: safeInsets() }, { onPay, onReroll, onLeave: () => close(onLeave, !keep) });
      } else if (failed(own) || performance.now() - since > LOAD_MAX) close(onFail, true);
      else setTimeout(wait, 50);
    };
    wait();
  }

  return { open, warm, isOpen: () => visiting };
}
