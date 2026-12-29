import { createCarForces, createSpring } from './partsprings.js';
import { FLAME_FRAME_TIME } from './locoflame.js';
import { tintJetFlame } from '../geometry/jetengine.js';

/**
 * The rocket engine burning (shop part `jet`, geometry/jetengine.js). What it does to the drive is numbers,
 * in `gearFor` (game/upgrades.js); this is the fire out of the nozzle whenever Loco Mode is on, or a drift's
 * kick, and the engine shaking on its bolts.
 *
 * It lights with a bang: the flame jumps out half as long again and settles back. It is the only fire on the
 * taxi (Tyler, 2026-12-27: "our side exhaust goes away and the only flame becomes the rocket flame"): the hot
 * rod's pipes come off with its motor, and the Loco plume is not drawn (`TAXI_ROCKET_PIPE`). The flame hangs off the engine, so it
 * goes wherever the taxi does, over a jump and round a roll, and the crash replay's tape has it.
 *
 * It burns in the Loco plume's own colors, violet, blue and teal up a drift chain (`inks`): that is the cue for how
 * far up the chain is, and Tyler asked for it back the evening the plume went (2026-12-27).
 *
 * Pure of the renderer, so tools/probe.mjs can run it.
 */

const ATTACK = 0.05;       // s to full burn, and to nothing: the Loco plume's own
const RELEASE = 0.2;
const BANG = 0.55;         // how much longer it is as it lights
const BANG_FADE = 7;       // 1/s
/** The flame's flat width against its length as it comes up: never a full-length needle. */
const THIN = 0.35;

/** The flame `clock` seconds in: which of its silhouettes, how long it is and how wide, times its own size. */
export function jetFlame(clock, heat, bang, frames) {
  const pulse = 1 + 0.08 * Math.sin(clock * 23) + 0.05 * Math.sin(clock * 41);
  return {
    n: Math.floor(clock / FLAME_FRAME_TIME) % frames,
    long: heat * pulse * (1 + BANG * bang),
    wide: (THIN + (1 - THIN) * heat) * (2 - pulse) * (1 + 0.18 * bang),
  };
}
/** The same `s` seconds after it lit, for whoever has no frames to run it on: the startup screen's. */
export const jetLit = (s, frames) => (s <= 0 ? null : jetFlame(s, Math.min(1, s / ATTACK), Math.exp(-s * BANG_FADE), frames));

/**
 * @param taxi    the taxi's car object
 * @param group   the drawn taxi
 * @param frame   what the engine shakes in, and `flames` a mesh for each silhouette (`jet`, geometry/taxi.js)
 * @param fitted  () => whether it is on the taxi
 * @param inks    () => the plume's three colors right now, outermost first (game/locoflame.js)
 */
export function createJet({ taxi, group = null, frame, flames, fitted = () => false, inks = null }) {
  const forces = createCarForces(taxi, group);
  const lean = createSpring({ k: 240, c: 9, min: -0.05, max: 0.05 });
  const home = frame.position.clone();
  // `shown` is which silhouette is lit, -1 for none.
  const state = { heat: 0, bang: 0, shown: -1 };
  let clock = 0;

  // Written every frame: the crash replay's tape writes them too, and leaves them where its clip ended.
  const show = (n) => {
    flames.forEach((m, k) => { m.visible = k === n; });
    state.shown = n;
  };
  // What each silhouette is painted in. Only the one on show is kept up, and only when it moves.
  const worn = flames.map(() => '');
  function paint() {
    const n = inks ? flames.findIndex((m) => m.visible) : -1;
    if (n < 0) return;
    const now = inks();
    const key = now.map((c) => c.getHex()).join();
    if (key === worn[n]) return;
    worn[n] = key;
    tintJetFlame(flames[n].geometry, now);
  }
  function heatUp(dt, want) {
    if (want && state.heat === 0) state.bang = 1;
    state.heat = want ? Math.min(1, state.heat + dt / ATTACK) : Math.max(0, state.heat - dt / RELEASE);
    state.bang *= Math.exp(-dt * BANG_FADE);
    clock += dt;
  }
  function burn() {
    if (state.heat === 0) { show(-1); return; }
    const { n, long, wide } = jetFlame(clock, state.heat, state.bang, flames.length);
    flames[n].scale.set(long, wide, wide);
    show(n);
    paint();
  }
  function out() {
    state.heat = state.bang = 0;
    show(-1);
    frame.position.copy(home);
    frame.rotation.z = 0;
  }

  return {
    state,
    /** `on`: is Loco Mode, or a drift's kick, pushing right now. Every frame, once the taxi is posed. */
    update(dt, on) {
      if (!fitted()) { if (state.shown >= 0 || frame.rotation.z) out(); return; }
      const { along, jolt } = forces.update(dt);
      heatUp(dt, on && !taxi.crashed);
      lean.v -= jolt * 0.12;
      frame.rotation.z = lean.step(along * 0.0012, dt);
      // A tremble too quick to follow, up and down only: it is bolted on.
      frame.position.y = home.y + state.heat * 0.016 * Math.sin(clock * 97);
      burn();
    },
    /** In the garage, whose animations have hold of the engine: the fire alone. */
    test(dt, on) { heatUp(dt, on); burn(); },
    /** After the replay's tape has put a flame up, and the plume's colors back. */
    paint,
    reset() { lean.reset(); forces.reset(); out(); },
  };
}
