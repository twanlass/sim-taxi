/**
 * What happens to the load when the player switches apps in the middle of it.
 *
 * Reported from the App Store build (Tyler, 2026-11-30): another app opened while the loading
 * screen was building shaders, then back, and the title screen came up over a broken city: the
 * buildings were missing their walls and stood as flat sheets on their blocks, and great black
 * wedges lay across the ground. Nothing was logged, nothing threw, and the city never repaired
 * itself, because nothing in it is ever drawn "for the first time" twice.
 *
 * **Why it breaks.** iOS does not let a backgrounded app put work on the GPU. A Metal command
 * buffer committed once the app has left the foreground is aborted (`Insufficient Permission (to
 * submit GPU work from background)`), and WebKit's GPU process is one such app. To the page the
 * submit looks like it succeeded. And the load is exactly the stretch of this game that does its
 * one-time GPU work: the warm-up (game/warmup.js) draws every mesh once *so that* three uploads
 * every vertex buffer and texture and builds every pipeline then, rather than mid-run, and the
 * static shadow map (game/splitshadow.js) is drawn once and kept. three marks each of those done
 * when it hands them to the queue, so one that the OS threw away stays thrown away: a buffer never
 * filled, a texture never written, a map never drawn. The warm-up also keeps going in the
 * background on purpose — `yieldFrame` falls back to a timer because a background tab runs no
 * frames — so a switch a second into the load lands most of it in the window where it is lost.
 *
 * **The fix is a reload, and only on a phone.** There is no reliable way to find out from the page
 * which uploads the OS dropped (`onSubmittedWorkDone` resolves for an aborted buffer too), and
 * re-uploading everything would mean reaching into three's per-attribute and per-texture state
 * across a few thousand objects, with a render target's contents (the static map, the atlases)
 * still not coming back. A reload costs a warm boot — every pipeline is in the GPU's cache by
 * then, so it is the ~2 s load rather than the cold one — and nobody has lost a run, because there
 * is not one yet. So:
 *
 *   - Hidden at any point before the load has finished: the load is **tainted**. The warm-up stops
 *     drawing (`hold()`), since everything it would do is about to be thrown away twice.
 *   - Visible again while tainted: reload.
 *
 * Desktop browsers keep drawing for a hidden tab (Chrome and Safari both finish a background
 * tab's GPU work), so there a switch-away mid-load costs nothing and a reload would be a second
 * load for no reason; the guard is on for iOS (the app and Safari) and Android only.
 *
 * **Device loss is the same story at any time.** A WebGPU device does not come back: three flags
 * itself lost and every render after it is a no-op, which is a frozen frame for the rest of the
 * page. So a lost device reloads too, once the page can be seen — mid-run that costs the run, but
 * the run was already over the moment the device went. `destroyed` is the one reason that is not a
 * loss: that is the page tearing down its own device on purpose.
 *
 * And whenever the page comes back from hidden, the static shadow map is redrawn (`onReturn`): a
 * frame in flight at the moment the app left could have been the one that drew it, and redrawing
 * one 4096² map is cheaper than finding out.
 */

/**
 * @param enabled   whether a hide during load taints it (see the note above: phones only)
 * @param reload    how to start over; `location.reload()` unless a test wants to watch
 * @param onReturn  called every time the page goes from hidden to visible
 * @param doc       the document, for the probe
 */
export function createLoadGuard({
  enabled = true,
  reload = () => window.location.reload(),
  onReturn = () => {},
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  let loading = true;
  // A load that started behind another app is tainted from the first line.
  let tainted = Boolean(enabled && doc?.hidden);
  let lost = false;
  let reloading = false;
  let waiters = [];

  const startOver = () => {
    if (reloading) return;
    reloading = true;
    reload();
  };

  const onVisibility = () => {
    if (!doc) return;
    if (doc.hidden) {
      if (loading && enabled) tainted = true;
      return;
    }
    onReturn();
    if (tainted || lost) { startOver(); return; }
    const resume = waiters;
    waiters = [];
    for (const resolve of resume) resolve();
  };
  doc?.addEventListener('visibilitychange', onVisibility);

  return {
    /**
     * Whether the load should stop drawing for now. While true, `untilVisible()` is what to wait
     * on instead of a frame; for a tainted load it never resolves, because coming back reloads.
     */
    hold: () => Boolean(enabled && doc?.hidden && loading),
    untilVisible: () => new Promise((resolve) => {
      if (!doc?.hidden) resolve();
      else waiters.push(resolve);
    }),
    /** The load is done: from here a hide is just a hide. */
    loaded() {
      loading = false;
      if (tainted && !doc?.hidden) startOver();
    },
    /** For `renderer.onDeviceLost`. Reloads now if the page can be seen, otherwise on return. */
    deviceLost(info = {}) {
      if (info.reason === 'destroyed') return;
      lost = true;
      if (!doc?.hidden) startOver();
    },
    tainted: () => tainted,
    loading: () => loading,
    /** For the probe: what `visibilitychange` does. */
    debug: { visibility: onVisibility },
  };
}

/**
 * Where a backgrounded page loses its GPU work: iPhone, iPad (including the desktop-UA iPad) and
 * Android. Read at call time so this module still loads under `npm run check`.
 */
export function backgroundDropsGpuWork() {
  if (typeof navigator === 'undefined') return false;
  if (typeof window !== 'undefined' && window.__native === true) return true;
  const ua = navigator.userAgent ?? '';
  if (/iPhone|iPod|iPad|Android/i.test(ua)) return true;
  if (navigator.userAgentData?.platform === 'Android') return true;
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}
