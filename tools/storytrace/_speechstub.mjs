/**
 * A stand-in for game/speech.js under the effects trace (tools/storytrace/effects.mjs): the bubble
 * is the UI port's, so the trace swaps it for this recorder on both sides and compares what the
 * modules ask of it. The Swift twin is `StubSpeech` in native/RocketRides/tools/storytrace/EffectsTrace.swift.
 *
 * With `typing`, the first tap finishes the line and the second dismisses; without, a tap does nothing.
 */
export const speechLog = [];

export function createSpeech(root, { typing = false, onDismiss = null } = {}) {
  let open = false;
  let typed = false;
  let at = null;
  const where = () => { const p = at(); return [p.x, p.y]; };
  return {
    isOpen: () => open,
    show(title, line, getAt) {
      open = true; typed = !typing; at = getAt;
      speechLog.push({ call: 'show', title, line, typing, at: where() });
    },
    hide() { open = false; speechLog.push({ call: 'hide' }); },
    update(dt) { speechLog.push({ call: 'update', dt, at: open ? where() : null }); },
    tap() {
      if (!open) { speechLog.push({ call: 'tap', did: 'closed' }); return; }
      if (!typed) { typed = true; speechLog.push({ call: 'tap', did: 'skip' }); return; }
      speechLog.push({ call: 'tap', did: 'dismiss' });
      onDismiss?.();
    },
  };
}
