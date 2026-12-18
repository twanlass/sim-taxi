import Foundation

// geometry/roofsign.js, the part that moves: the taxi's roof sign is lit while the taxi is free and
// gone while a rider is aboard. It pops up out of the roof with a forward flip as it lights, breathes
// (a Y-scale bob) and pulses its glow while lit, rings a jelly spring off the car's speed changes,
// and goes out the same way it came: up off the roof, one forward flip, shrinking and fading on the
// way down. A wreck douses the glow and leaves it on the roof.
//
// The state and the pose only, with no kit in it (Game/TaxiMesh.swift writes the pose onto the
// kit's `roofSign` > pop > base, lens), so the trace tools that compile Game/ build it. Before this
// the native sign was the bake's frozen pose: always shown, never pulsing, never popping.

final class RoofSign {
    static let SIGN_LIT_WHEN_FREE = true
    static let BASE_H = 0.06, LENS_H = 0.24
    static let HALF_H = (BASE_H + LENS_H) / 2
    static let PULSE_LOW = 0.12, PULSE_HIGH = 0.85, PULSE_HZ = 1.1
    static let BOB_AMP = 0.05, BOB_HZ = 1.5
    static let SPRING_K = 260.0, SPRING_DAMP = 11.0
    static let ACCEL_SQUASH = 0.0035, ACCEL_LEAN = 0.006
    static let LEAN_MAX = 0.2, SQUASH_MAX = 0.3
    static let POP_IN = 0.5, POP_STRETCH = 0.55, POP_RISE = 1.1, LAND_SQUASH = 0.4
    static let POP_OUT = POP_IN, OUT_SHRINK = 1.0 / 3, OUT_FADE = 0.45

    enum Phase { case popIn, popOut }

    var want = SIGN_LIT_WHEN_FREE
    var phase: Phase? = nil
    var phaseT = 0.0
    var fromU = 0.0, fromGrow = 0.0, fromOpacity = 0.0
    var grow = 1.0, opacity = 1.0
    var t = 0.0
    var squash = 0.0, squashV = 0.0
    var lean = 0.0
    var lastSpeed: Double? = nil
    var doused = false
    /// `pop.visible` (and the parts'): false once a pop-out lands, true again on the next light.
    private(set) var shown = SIGN_LIT_WHEN_FREE

    /// What `pose()` writes: the pop group's scale (xz, y), its height over the anchor, its turn
    /// about local z, the parts' opacity and the lens's emissiveIntensity.
    struct Pose { var sxz = 1.0, sy = 1.0, y = HALF_H, rotZ = 0.0, opacity = 1.0, glow = 0.485, shown = true }
    private(set) var out = Pose()

    init() { pose() }

    private static func easeOut(_ u: Double) -> Double { 1 - (1 - u) * (1 - u) }

    private func begin(_ p: Phase) {
        let midFlight = phase != nil && shown
        let len = phase == .popIn ? RoofSign.POP_IN : RoofSign.POP_OUT
        let u = midFlight ? min(1, phaseT / len) : 0
        fromU = u
        fromGrow = midFlight ? grow : (p == .popIn ? 0 : 1)
        fromOpacity = midFlight ? opacity : (p == .popIn ? 0 : 1)
        phase = p
        phaseT = u * (p == .popIn ? RoofSign.POP_IN : RoofSign.POP_OUT)
        squash = 0; squashV = 0
        shown = true
    }

    func setOccupied(_ occupied: Bool, instant: Bool = false) {
        let w = RoofSign.SIGN_LIT_WHEN_FREE ? !occupied : occupied
        let was = want
        want = w
        doused = false
        if instant {
            phase = nil
            squash = 0; squashV = 0
            opacity = 1
            shown = w
            pose()
            return
        }
        if w != was { begin(w ? .popIn : .popOut) }
    }

    private func pose() {
        var sy = 1 + squash + RoofSign.BOB_AMP * sin(t * Double.pi * 2 * RoofSign.BOB_HZ)
        var sxzMul = 1.0
        var rise = 0.0
        var flip = 0.0
        var setOpacity = opacity
        if let p = phase {
            let inPhase = p == .popIn
            let u = min(1, phaseT / (inPhase ? RoofSign.POP_IN : RoofSign.POP_OUT))
            let ramp = RoofSign.easeOut(min(1, (u - fromU) / max(1e-3, min(1.0 / 3, 1 - fromU))))
            var g = fromGrow + (1 - fromGrow) * ramp
            var o = fromOpacity + (1 - fromOpacity) * ramp
            if inPhase {
                if fromU == 0 && fromGrow == 0 { o = 1 }
            } else {
                g = min(g, RoofSign.easeOut(min(1, (1 - u) / RoofSign.OUT_SHRINK)))
                o = min(o, min(1, (1 - u) / RoofSign.OUT_FADE))
            }
            grow = g
            opacity = o
            setOpacity = o
            let stretch = 1 + RoofSign.POP_STRETCH * abs(1 - 2 * u)
            sy = g * stretch
            sxzMul = g / stretch.squareRoot()
            rise = RoofSign.POP_RISE * 4 * u * (1 - u)
            flip = -Double.pi * 2 * u * u * (3 - 2 * u)
        } else {
            grow = 1
            opacity = 1
            setOpacity = 1
        }
        sy = max(0.001, sy)
        let sxz = phase != nil ? sxzMul : sxzMul / max(0.5, sy).squareRoot()
        out.sxz = max(0.001, sxz)
        out.sy = sy
        out.y = RoofSign.HALF_H * sy + rise
        out.rotZ = flip + lean
        out.opacity = setOpacity
        out.glow = doused ? 0 : RoofSign.PULSE_LOW
            + (RoofSign.PULSE_HIGH - RoofSign.PULSE_LOW) * (0.5 + 0.5 * sin(t * Double.pi * 2 * RoofSign.PULSE_HZ))
        out.shown = shown
    }

    func update(_ dt: Double, _ speed: Double) {
        if !(dt > 0) { return }
        t += dt
        let accel = lastSpeed == nil ? 0 : (speed - lastSpeed!) / dt
        lastSpeed = speed
        let leanTo = min(max(accel * RoofSign.ACCEL_LEAN, -RoofSign.LEAN_MAX), RoofSign.LEAN_MAX)
        lean += (leanTo - lean) * min(1, dt * 8)
        let kick = min(max(-abs(accel) * RoofSign.ACCEL_SQUASH, -RoofSign.SQUASH_MAX), 0)
        if let p = phase {
            phaseT += dt
            if p == .popIn && phaseT >= RoofSign.POP_IN {
                phase = nil
                squash = -RoofSign.LAND_SQUASH
                squashV = 0
            } else if p == .popOut && phaseT >= RoofSign.POP_OUT {
                phase = nil
                shown = false
                opacity = 1
                out.shown = false
                out.opacity = 1
            }
        }
        if phase == nil && shown {
            let steps = Int((dt / (1.0 / 120)).rounded(.up))
            let h = dt / Double(steps)
            for _ in 0..<steps {
                squashV += (-RoofSign.SPRING_K * (squash - kick) - RoofSign.SPRING_DAMP * squashV) * h
                squash += squashV * h
            }
        }
        if shown { pose() }
    }

    /// A wreck: the glow out, the sign left on the roof. A pop in flight lands, a fade finishes.
    func douse() {
        if phase == .popOut { shown = false }
        phase = nil
        squash = 0; squashV = 0
        opacity = 1
        doused = true
        pose()
    }

    /// Land any transition at once (shot mode, a run reset).
    func settle() {
        phase = nil
        squash = 0; squashV = 0
        opacity = 1
        shown = want
        pose()
    }
}
