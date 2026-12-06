/**
 * The game is held sideways (Tyler, 2026-12-06: "default and lock the game to landscape mode").
 *
 * In the iOS app the shell does the locking: `askOrientation` tells `OrientationBridge`
 * (ios/SimTaxi/GameViewController.swift) which pair of orientations to allow, and the shell now
 * launches in landscape rather than waiting to be told.
 *
 * The open web has no lock worth using — `screen.orientation.lock` needs fullscreen and iOS Safari
 * does not implement it — so a phone browser held upright gets `#rotate-prompt` instead: a sheet
 * over the game asking for the phone to be turned, gone the moment it is. Only on a touch screen,
 * so a narrow desktop window still plays, and never in the app, where the shell has already turned.
 *
 * `?orient=classic` is the game as it was: the app portrait unless Joystick mode is on, and the
 * web free to play either way up.
 */
export const orientClassic = () => new URLSearchParams(window.location.search).get('orient') === 'classic';

export function askOrientation(landscape) {
  try {
    window.webkit?.messageHandlers?.orientation?.postMessage(landscape ? 'landscape' : 'portrait');
  } catch { /* not in the app */ }
}

const inApp = () => Boolean(window.webkit?.messageHandlers?.orientation);

/** Covers the game with "turn your phone" while a touch screen is held upright. */
export function installRotatePrompt() {
  if (inApp()) return null;
  const coarse = window.matchMedia?.('(pointer: coarse)');
  if (!coarse?.matches) return null;
  const el = document.createElement('div');
  el.id = 'rotate-prompt';
  el.setAttribute('role', 'alert');
  const icon = document.createElement('div');
  icon.className = 'rotate-phone';
  icon.setAttribute('aria-hidden', 'true');
  const line = document.createElement('p');
  line.textContent = 'Turn your phone sideways to drive';
  el.append(icon, line);
  document.body.append(el);
  document.body.classList.add('landscape-lock');
  return el;
}
