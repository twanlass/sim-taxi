import Foundation
import simd

// game/depotcall.js: the garage's repair tip. A line over the HUD with its tag on the garage door
// ("Drive into the garage for repairs"), and after it, a quest mark ("!") on the door whenever the garage
// would take the car.

let DEPOT_CALL_TITLE = "Taxi Garage"
/// The web's `DEPOT_CALL_DRIVE_LINE`: under the stick a tap sends the taxi nowhere, the player drives it in.
let DEPOT_CALL_LINE = "Drive into the {garage} for repairs"
let DEPOT_CALL_SECONDS = 4.5

final class DepotCall {
    struct State { var open = false; var marked = false; var left = 0.0 }
    private(set) var state = State()
    let bubble: SpeechModel
    /// Where the tag points, in the world: the middle of the door (the UI's `project` puts it on screen).
    let anchor: SIMD3<Double>
    private let at: () -> SIMD2<Double>?

    /// `project`: main.js `projectToScreen`. `onEdgeTap`/`edgeTappable`: main.js L1885 (`lookAtTalker`, `isNarrow`).
    init(project: @escaping (Double, Double, Double) -> SIMD2<Double>, host: SpeechModel.Host = SpeechModel.Host(), site: GarageSite,
         onEdgeTap: (() -> Bool)? = nil, edgeTappable: @escaping () -> Bool = { true }) {
        bubble = SpeechModel(host: host, onEdgeTap: onEdgeTap, edgeTappable: edgeTappable)
        let a = SIMD3(site.curtainX, site.focus.y + site.doorH / 2, site.doorZ)
        anchor = a
        at = { project(a.x, a.y, a.z) }
    }
    /// Taken down early: the player did what it said.
    func hide() {
        if !state.open && !state.marked { return }
        state.open = false
        state.marked = false
        bubble.hide()
    }
    private func mark() {
        state.marked = bubble.showTag(at, quest: true)
        if !state.marked { bubble.hide() }
    }
    func show() {
        state.open = true
        state.marked = false
        state.left = DEPOT_CALL_SECONDS
        bubble.show(DEPOT_CALL_TITLE, DEPOT_CALL_LINE, at)
    }
    /// Back to its full DEPOT_CALL_SECONDS: the player tapped its tag at the screen edge and the
    /// camera is on its way to the garage (main.js `lookAtTalker`).
    func extend() {
        if state.open { state.left = max(state.left, DEPOT_CALL_SECONDS) }
    }
    /// Game time; a run that ends takes it down at once. `mark`: the garage would take the car now
    /// (main.js L9906: `questMarks && taxi.hp <= TAXI_HP * SMOKE_FRACTION && canRepair()`).
    func update(_ dt: Double, over: Bool = false, mark wanted: Bool = false) {
        bubble.update(dt)
        if over {
            hide()
            return
        }
        if state.open {
            state.left -= dt
            if state.left > 0 { return }
            state.open = false
            if wanted { mark() } else { bubble.hide() }
            return
        }
        if wanted && !state.marked { mark() } else if !wanted && state.marked { hide() }
    }
}
