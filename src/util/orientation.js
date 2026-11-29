/**
 * Asks the iOS shell to hold the phone one way up: landscape for Joystick mode, portrait for the
 * game as it is on main (`OrientationBridge` in ios/SimTaxi/GameViewController.swift). The shell
 * starts in portrait and waits to be told, so a page that never asks keeps the app as it was.
 *
 * The open web has no equivalent worth using — `screen.orientation.lock` needs fullscreen and
 * iOS Safari does not implement it — so off the app this does nothing, and a phone held upright
 * in a browser plays in portrait either way.
 */
export function askOrientation(landscape) {
  try {
    window.webkit?.messageHandlers?.orientation?.postMessage(landscape ? 'landscape' : 'portrait');
  } catch { /* not in the app */ }
}
