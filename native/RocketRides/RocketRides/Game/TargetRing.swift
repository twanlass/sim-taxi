import Foundation

// geometry/targetring.js, the animation state of the disc on the ground (the mesh is the kit's):
// the rim, the translucent fill, the beam circling the rim, and a getaway checkpoint's pulsing dot.
// Every animation is a function of sim time stamped inside `update`, as on the web, so a frozen
// frame renders the same whatever order the calls came in.

let RING_R = 3.5
let RING_Y = 0.2
private let DIM_COLOR = 0.42
private let DIM_FILL_OPACITY = 0.5
private let PULSE_SCALE = 0.16
private let TWO_PI = Double.pi * 2
private let WAYPOINT_DOT_MIN = 0.12
private let WAYPOINT_PERIOD = 1.1
private let WAYPOINT_DOT_ALPHA = 0.85
private let SWEEP_SPEED = TWO_PI / 3.2
let SWEEP_TAIL = TWO_PI * 0.34
let ROUTE_OPACITY = 0.38                // game/routeline.js
let RING_GROW_TIME = 0.3
let RING_SHRINK_TIME = 0.2
private let GROW_BACK = 1.1
/// Out of the centre with a small overshoot (ease-out-back).
func ringGrowScale(_ t: Double) -> Double {
    if t >= 1 { return 1 }
    let u = t - 1
    return 1 + (GROW_BACK + 1) * u * u * u + GROW_BACK * u * u
}
func ringShrinkScale(_ t: Double) -> Double { t >= 1 ? 0 : 1 - t * t }

final class TargetRing {
    // The group's own transform (its position is the owner's to set).
    var visible = true
    var scale = 1.0
    var position = SIMD3<Double>(0, 0, 0)
    // Paint. LOOK: the web writes these to the three materials (rim, fill, sweep, dot).
    private(set) var color: String
    private(set) var waypoint = false       // the checkpoint look: white, with the dot
    private(set) var dim = 0.0
    private(set) var colorScale = 1.0       // LOOK: rim and fill colour = base * this
    private(set) var fillOpacity = ROUTE_OPACITY
    private(set) var sweepOpacity = 1.0
    private(set) var sweepVisible = true
    private(set) var sweepHead = 0.0        // LOOK: the beam's `uHead`, radians
    private(set) var dotVisible = false
    private(set) var dotScale = 1.0
    private(set) var dotOpacity = WAYPOINT_DOT_ALPHA

    private var grewAt: Double? = nil
    private var goneAt: Double? = nil
    private var pending: String? = nil
    private var pulseAt: Double? = nil
    private var pulsePending = false

    init(_ colorHex: String) { color = colorHex }

    private func paint() {
        colorScale = 1 + (DIM_COLOR - 1) * dim
        fillOpacity = ROUTE_OPACITY * (1 + (DIM_FILL_OPACITY - 1) * dim)
        sweepOpacity = 1 - dim
        sweepVisible = dim < 1
    }
    /// All three layers together: one mark at three weights, never different colours.
    func setColor(_ value: String) { color = value; paint() }
    /// A getaway checkpoint, or the ordinary disc.
    func setWaypoint(_ on: Bool) { waypoint = on; dotVisible = on; paint() }
    func isWaypoint() -> Bool { waypoint }
    /// Step this disc back behind the fare in the car, 0..1.
    func setDim(_ amount: Double) {
        let next = max(0, min(1, amount))
        if next == dim { return }
        dim = next
        paint()
    }
    /// Swell once and settle: the "not that one, *this* one" half of a refused tap.
    func pulse() {
        if !visible { return }
        pulsePending = true
    }
    /// Arrive: grow out of the centre. Scale goes to nothing now, as there is a frame before `update`.
    func appear() {
        pending = "grow"
        goneAt = nil
        scale = 0
        visible = true
    }
    /// Leave: pull back into the centre, then hide.
    func vanish() {
        if !visible { return }
        pending = "shrink"
        grewAt = nil
    }
    /// Jump to fully arrived, cancelling any animation (shot mode's; kept for a still).
    func settle() {
        pending = nil
        grewAt = nil
        goneAt = nil
        scale = 1
    }
    /// Off, with no animation.
    func hideNow() {
        visible = false
        scale = 1
        grewAt = nil
        goneAt = nil
        pending = nil
        pulseAt = nil
        pulsePending = false
    }
    func isLeaving() -> Bool { pending == "shrink" || goneAt != nil }

    func update(_ elapsed: Double) {
        if sweepVisible { sweepHead = jsMod(elapsed * SWEEP_SPEED, TWO_PI) }
        if dotVisible {
            let t = jsMod(elapsed, WAYPOINT_PERIOD) / WAYPOINT_PERIOD
            let grow = 1 - pow(1 - t, 2)
            dotScale = WAYPOINT_DOT_MIN + (1 - WAYPOINT_DOT_MIN) * grow
            dotOpacity = WAYPOINT_DOT_ALPHA * (1 - t)
        }
        if pending == "grow" {
            grewAt = elapsed
            pending = nil
        } else if pending == "shrink" {
            goneAt = elapsed
            pending = nil
        }
        if pulsePending {
            pulseAt = elapsed
            pulsePending = false
        }
        var size = 1.0
        if let gone = goneAt {
            let t = (elapsed - gone) / RING_SHRINK_TIME
            size = ringShrinkScale(t)
            if t >= 1 {
                visible = false
                goneAt = nil
                size = 1
            }
        } else if let grew = grewAt {
            let t = (elapsed - grew) / RING_GROW_TIME
            size = ringGrowScale(t)
            if t >= 1 { grewAt = nil }
        }
        if let at = pulseAt {
            let since = elapsed - at
            if since >= POP_TIME { pulseAt = nil }
            else { size *= 1 + popEnvelope(since) * PULSE_SCALE }
        }
        scale = size
    }
}
