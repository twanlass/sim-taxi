/**
 * The garage shop's frame: puts the page at `/garage/` (src/garage/shop.js, the room and the invoice)
 * over the game for the length of a visit, and takes it away again.
 *
 * A frame rather than a second scene, for the reasons at the top of shop.js. Built for each visit and
 * thrown away after it, context and all: a phone holds two of these at once badly, and the city behind
 * is the one that has to stay. The player pays for that once a visit, behind the black.
 */

// The frame is black itself until its room is ready, so this is only how long that black may last
// before the visit is given up on: a page that never arrives (offline, a failed load) must not be the
// end of the run.
const LOAD_MAX = 20000;
const FADE_MS = 320;

const pageUrl = (ratio) => new URL(`garage/index.html?renderer=classic&holiday=off&host=1&ratio=${ratio}`, document.baseURI).href;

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

export function createGarageShop({ ratio = () => 2 } = {}) {
  let frame = null;

  /**
   * Open for a visit (see `window.garage.open` for its shape). Call it on a black screen: it covers
   * the page in one step. `onPay(ids)` as the invoice is stamped; `onLeave()` with the screen black
   * again, after which the frame fades off whatever is behind it. `onFail()` instead of either, if the
   * page never came.
   */
  function open(visit, { onPay, onLeave, onFail }) {
    if (frame) return;
    const own = document.createElement('iframe');
    frame = own;
    own.id = 'garage-shop';
    own.title = 'The garage';
    own.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;border:0;z-index:5000;background:#000';
    own.src = pageUrl(ratio());
    document.body.append(own);
    const since = performance.now();
    const close = (then) => {
      then();
      const gone = () => {
        try { own.contentWindow?.garage?.dispose(); } catch { /* it never loaded */ }
        own.remove();
      };
      frame = null;
      window.focus();
      const fade = own.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' });
      own.style.pointerEvents = 'none';
      fade.onfinish = gone;
    };
    const wait = () => {
      let garage = null;
      try { garage = own.contentWindow?.garage; } catch { /* an error page, on another origin */ }
      if (garage?.S) {
        own.contentWindow.focus();
        garage.open({ ...visit, safe: safeInsets() }, { onPay, onLeave: () => close(onLeave) });
      } else if (performance.now() - since > LOAD_MAX) close(onFail);
      else setTimeout(wait, 50);
    };
    wait();
  }

  return { open, isOpen: () => frame !== null };
}
