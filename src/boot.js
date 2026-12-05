/**
 * The page's entry: the startup screen first, then the game behind it.
 *
 * The game is a dynamic import rather than this page's module script because evaluating it is one
 * long synchronous task (the whole city is built at module scope), and the startup screen has to be
 * built — its materials compiled — *before* that runs; see game/splash.js for why. The import is
 * issued once the splash's first frame — the ROCKET RIDES word, standing — has been presented: two
 * animation frames after it is drawn, so that frame, and not the black under it, is what stays on
 * screen while main.js evaluates (game/splash.js, `WAIT_LOGO`). It costs ~33ms on a load of seconds.
 * `?splashwait=classic` issues it at once, behind black, as it first shipped.
 *
 * Without a startup screen (`?splash=classic`, shot mode, `?dev`, `?title=off`, a `?rerun=classic` Play again) the
 * game is imported straight away, and the page's black (`html.booting`) gives way to the sky once
 * the city has drawn.
 *
 * The load bar (game/loadbar.js) goes up first on either path, and the game's import waits a frame
 * for it the same way, because its creep is a compositor animation that has to be presented before
 * main.js freezes the page. What the import resolves to is main.js's `ready` — its warm-up is
 * spread over frames now, so the module having evaluated no longer means the city is on screen.
 */
import { createSplash, wantsSplash, WAIT_LOGO } from './game/splash.js';
import { BACKDROP, announceReady } from './game/backdrop.js';
import { showLoadBar, hideLoadBar, loadBarReady, LOADER } from './game/loadbar.js';
import { perfMark } from './game/perf.js';

perfMark('boot');

if (BACKDROP) document.documentElement.classList.add('backdrop');

const splash = wantsSplash() ? createSplash(document.getElementById('splash')) : null;
if (!splash) {
  document.getElementById('splash')?.remove();
  // Nothing covers the HUD on this boot, so index.html hides it until the black lifts.
  document.documentElement.classList.add('bare-boot');
}
// With a timeout beside it, because a tab opened in the background runs no animation frames at all
// and would otherwise not start loading the game until it was looked at.
const presented = () => new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(resolve));
  setTimeout(resolve, 100);
});
showLoadBar();
const game = () => {
  perfMark('import:start');
  return import('./main.js').then((main) => { perfMark('import:evaluated'); return main.ready; });
};
const loading = (splash && WAIT_LOGO) || LOADER ? Promise.all([presented(), loadBarReady()]).then(game) : game();
// The loading taxi hops out of frame before the startup screen's car falls in (game/loadbar.js), so
// the drop waits on the hop's launch; with the bar it is the load itself.
const landed = loading.then(hideLoadBar, (error) => { hideLoadBar(); throw error; });
if (splash) {
  splash.run(landed);
} else {
  const unblack = () => requestAnimationFrame(() => requestAnimationFrame(
    () => { document.documentElement.classList.remove('booting'); announceReady(); }));
  loading.then(unblack, unblack);
}
