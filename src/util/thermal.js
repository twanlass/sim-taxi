/**
 * The phone's thermal state, from the iOS shell: `nominal`, `fair`, `serious` or `critical`
 * (`ProcessInfo.thermalState`). No web API exposes it, so the shell's `ThermalBridge`
 * (ios/SimTaxi/GameViewController.swift) is asked once, on the first subscription, and then calls
 * `window.__thermal(state)` straight away and again on every change. In a browser nobody answers,
 * the state stays `null` and no listener is ever called.
 *
 * Two listeners today: the governor (game/governor.js), which steps the resolution down at fair to
 * shed heat before the phone throttles, and the `?perf` capture (game/perf.js), which notes each
 * state so a report can say which frames ran hot. Until 2026-12-05 only the capture asked, through
 * `PerfBridge`, which is DEBUG only — so a shipped build never heard about heat at all.
 */
const listeners = new Set();
let state = null;
let asked = false;

/** The latest state the shell reported, or null (a browser, or not answered yet). */
export function thermalState() {
  return state;
}

/** Calls `fn(state)` now if a state is known, and on every change. Returns an unsubscribe. */
export function onThermal(fn) {
  listeners.add(fn);
  if (state) fn(state);
  if (!asked && typeof window !== 'undefined') {
    asked = true;
    window.__thermal = (next) => {
      state = String(next);
      for (const listener of listeners) listener(state);
    };
    try { window.webkit?.messageHandlers?.thermal?.postMessage('subscribe'); } catch { /* a browser */ }
  }
  return () => listeners.delete(fn);
}
