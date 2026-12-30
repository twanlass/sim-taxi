import Foundation

// main.js `applyWorldPressure` (L6413), the density half: the ambient traffic grown toward the
// difficulty curve's car count (game/difficulty.js `carCount`) as the run's deliveries climb.
// `Traffic.setCarCount` only ever grows (`fitCarCount`, for timed shifts, also retires cars out of
// sight), adds at most one car a call and draws from the traffic's
// own rng, so this runs every frame, before the opening and the traffic step (main.js L9461), the
// title backdrop included. Its own file so the trace tools (tools/storytrace) call the same line
// the game does. The patrol half (`patrol.setCooldownRange`) is GameStory's `applyPressure`.
// `?cars=N`, which pins the count and skips this, is not ported.

/// `room` is what a timed shift takes off for its cops and robo-taxis (`ShiftPlan.room`), nil outside one.
func applyCarRamp(_ traffic: Traffic, delivered: Int, room: Int? = nil) {
    let n = Double(Difficulty.carCount(Double(delivered)))
    if let room { traffic.fitCarCount(n - Double(room)) } else { traffic.setCarCount(n) }
}
