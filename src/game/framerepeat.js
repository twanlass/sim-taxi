/**
 * Under a frame-rate cap, put the last frame back on the canvas on every refresh the game skips.
 * WebGPU only; `?framerepeat=classic` skips it.
 *
 * **Why.** With the 30 fps cap (Regular quality) the game draws on every other refresh and leaves
 * the canvas alone on the rest. Under WebGL that is smooth. Under WebGPU on an iPhone, iOS then
 * skips one of the game's own refreshes about every 0.65 s: a frame stays up for ~55 ms instead of
 * 33, and the run stutters on a steady beat (2026-11-28, measured on Tyler's phone with the DEBUG
 * app at dpr 2: 37-51 late frames a minute at 30, 1 at 60; `?renderer=classic` at 30 was smooth by
 * hand). It is not the limiter's timing: drawing on exactly every second rAF callback, and a
 * target-time schedule with half a vsync of slack, both hitched as often, and the late frames are
 * callbacks iOS never delivered. The working theory is that a WebGPU canvas presenting on only half
 * the refreshes gets its display link paced down and slips. So this presents on all of them, while
 * the city is still drawn 30 times a second.
 *
 * **How.** A WebGPU canvas texture is not kept between presents, so "show the last frame again"
 * has to be a copy. After each drawn frame the canvas texture is copied into `held`; on each
 * skipped refresh `held` is copied onto the new canvas texture. Two texture copies, no shader and
 * no pipeline. The canvas has to allow being copied *into*, which three does not ask for (it asks
 * for RENDER_ATTACHMENT | COPY_SRC), so `allowCanvasCopies()` adds COPY_DST to every configure —
 * it must run before `renderer.init()`.
 */

const ON = typeof window === 'undefined'
  || new URLSearchParams(window.location.search).get('framerepeat') !== 'classic';

/** Add COPY_DST to every WebGPU canvas configuration. Call before the renderer configures one. */
export function allowCanvasCopies() {
  if (!ON || typeof GPUCanvasContext === 'undefined' || typeof GPUTextureUsage === 'undefined') return;
  const proto = GPUCanvasContext.prototype;
  if (proto.configure.__copyDst) return;
  const configure = proto.configure;
  const patched = function configureWithCopyDst(config) {
    return configure.call(this, { ...config, usage: (config.usage ?? GPUTextureUsage.RENDER_ATTACHMENT) | GPUTextureUsage.COPY_DST });
  };
  patched.__copyDst = true;
  proto.configure = patched;
}

/**
 * @param renderer  a WebGPURenderer, after `init()`
 * @returns `{ begin(), hold(), repeat() }`: `begin` before a frame's work, `hold` after it, `repeat`
 *          on a refresh the cap skips.
 *          Both are no-ops off WebGPU, under `?framerepeat=classic`, or before the first hold.
 */
export function createFrameRepeat(renderer) {
  const device = renderer?.backend?.device;
  const context = renderer?.backend?.context;
  if (!ON || !device || !context || typeof GPUTextureUsage === 'undefined') {
    return { begin() {}, hold() {}, repeat() {}, drop() {}, active: false };
  }
  let held = null;
  let ready = false;
  // Whether anything asked for this task's canvas texture. Asking is what makes the canvas present,
  // so `hold` must not be the first to ask: on a frame that drew nothing (paused, or a tick that
  // returned early) it would copy an empty texture and present it.
  let touched = false;
  const getCurrentTexture = context.getCurrentTexture.bind(context);
  context.getCurrentTexture = () => { touched = true; return getCurrentTexture(); };

  function copy(source, target, width, height) {
    const encoder = device.createCommandEncoder({ label: 'frameRepeat' });
    encoder.copyTextureToTexture({ texture: source }, { texture: target }, { width, height });
    device.queue.submit([encoder.finish()]);
  }

  return {
    active: true,
    /** Before the frame's work: nothing has touched the canvas yet. */
    begin() { touched = false; },
    /** The frame just drawn is the one to repeat. Same task as the draw, before it presents. */
    hold() {
      if (!touched) return;
      let current;
      try { current = context.getCurrentTexture(); } catch { ready = false; return; }
      const { width, height, format } = current;
      if (!held || held.width !== width || held.height !== height || held.format !== format) {
        held?.destroy();
        held = device.createTexture({
          label: 'frameRepeatHeld', size: { width, height }, format,
          usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
        });
      }
      copy(current, held, width, height);
      ready = true;
    },
    /** A refresh the cap skips: present the held frame again, if it still fits the canvas. */
    repeat() {
      if (!ready) return;
      let current;
      try { current = context.getCurrentTexture(); } catch { return; }
      if (current.width !== held.width || current.height !== held.height || current.format !== held.format) {
        ready = false;
        return;
      }
      copy(held, current, held.width, held.height);
    },
    /** A resize or anything else that leaves the held frame stale. */
    drop() { ready = false; },
  };
}
