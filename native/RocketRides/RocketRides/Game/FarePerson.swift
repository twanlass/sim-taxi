import Foundation

// geometry/person.js, the rider's part of it (`FarePerson`, beside the people rig's `Person`): the jointed figure's poses the fare board plays
// (`wave` on the kerb, `board` into the cab, `exit` back out, `bail` storming off, `rest`, and the
// robber's `surrender` when the cops close in) and its
// dress (robber kit, Santa kit, a bag). The mesh is the kit's; this is the rig's state, joint by
// joint, exactly as the web leaves its Object3Ds, so `pose(kit:)` (FaresPose.swift) can copy it
// across. The other poses in person.js (idle, flee, dribble, skate, ...) belong to the bystanders
// and the courts and are not ported here.

// PERSON_SCALE is Person.swift's (the people rig), the same 0.82.
let PERSON_HIGHLIGHT_EMISSIVE = 0.3
private let HAND_HELD: Set<String> = ["suitcase", "duffel"]

final class FarePerson {
    typealias Euler = SIMD3<Double>     // rotation.set(x, y, z), order XYZ
    // The figure's own group, under the pin's post group.
    var position = SIMD3<Double>(0, 0, 0)
    var rotation = Euler(0, 0, 0)
    var scale = 1.0
    var visible = true
    // Joints.
    var chest = Euler(0, 0, 0)
    var legL = Euler(0, 0, 0), legR = Euler(0, 0, 0)
    var armL = Euler(0, 0, 0), armR = Euler(0, 0, 0)
    var shinL = Euler(0, 0, 0), shinR = Euler(0, 0, 0)
    var foreL = Euler(0, 0, 0), foreR = Euler(0, 0, 0)
    var bagPivot = Euler(0, 0, 0)
    // LOOK: material state. `opacity` fades every mesh (transparent + no depth write below 1);
    // `emissive` is the select pop's lift (HIGHLIGHT_EMISSIVE * amount) on every mesh.
    private(set) var opacity = 1.0
    private(set) var emissive = 0.0
    // Dress: which kit meshes show (`userData.kit` 'robber' / 'santa' / 'luggage').
    private(set) var robber = false
    private(set) var santa = false
    private(set) var carrying: String? = nil        // 'suitcase' | 'duffel' | (other kinds ride the chest)
    private(set) var luggageColor = "#FFFFFF"

    init() { rest(); wave(0) }

    private func bend(_ kneeL: Double, _ kneeR: Double, _ elbowL: Double, _ elbowR: Double) {
        shinL = Euler(kneeL, 0, 0)
        shinR = Euler(kneeR, 0, 0)
        foreL = Euler(elbowL, 0, 0)
        foreR = Euler(elbowR, 0, 0)
    }
    /// A hand-held bag hangs plumb whatever the arm is doing: every posing call ends with this.
    private func hang() {
        guard let carrying, HAND_HELD.contains(carrying) else { return }
        bagPivot.x = -(rotation.x + chest.x + armL.x + foreL.x)
    }
    /// `kinds` is geometry/luggage.js's LUGGAGE_KINDS as far as the board deals them (LUGGAGE_ODDS).
    func setLuggage(_ kind: String? = nil, _ color: String = "#FFFFFF") {
        carrying = kind
        if carrying != nil { luggageColor = color }
        bagPivot = Euler(0, 0, 0)
        hang()
    }
    private func runCycle(_ cadence: Double) -> Double {
        let legSwing = sin(cadence) * 0.95
        let armSwing = sin(cadence) * 0.7
        legL = Euler(legSwing, 0, 0)
        legR = Euler(-legSwing, 0, 0)
        armL = Euler(-armSwing, 0, 0)
        armR = Euler(armSwing, 0, 0)
        let c = cos(cadence)
        bend(0.2 + max(0, -c) * 1.1, 0.2 + max(0, c) * 1.1, -0.9 - max(0, armSwing) * 0.4, -0.9 - max(0, -armSwing) * 0.4)
        rotation.x = -0.22
        return abs(sin(cadence)) * 0.18
    }
    func setOpacity(_ a: Double) { opacity = a }
    func highlight(_ amount: Double) { emissive = PERSON_HIGHLIGHT_EMISSIVE * amount }
    func rest() {
        legL = Euler(0, 0, 0); legR = Euler(0, 0, 0)
        armL = Euler(0, 0, 0); armR = Euler(0, 0, 0)
        bend(0, 0, 0, 0)
        chest = Euler(0, 0, 0)
        position = SIMD3(0, 0, 0)
        rotation = Euler(0, 0, 0)
        scale = 1
        visible = true
        setOpacity(1)
        highlight(0)
        hang()
    }
    func setRobber(_ on: Bool) { robber = on }      // LOOK: also tints the sleeves by SLEEVE_TINT 0.28
    func setSanta(_ on: Bool) { santa = on }        // LOOK: also tints sleeves, trousers and boots
    func wave(_ t: Double) {
        legL = Euler(0, 0, 0)
        legR = Euler(0, 0, 0)
        armL = Euler(0, 0, 0)
        position = SIMD3(0, 0, 0)
        rotation.x = 0
        scale = 1
        let w = sin(t * 7)
        armR = Euler(0, 0, 1.95 + w * 0.12)
        bend(0, 0, -0.15, 0)
        foreR.z = 0.25 + w * 0.4
        rotation.y = sin(t * 0.9) * 0.25
        hang()
    }
    /// The run from the kerb to the door (`dx, dz`), then the hop through it (`inX, inZ`).
    func board(_ t: Double, _ dx: Double, _ dz: Double, _ inX: Double, _ inZ: Double) {
        let RUN_END = 0.7
        let running = t < RUN_END
        if running {
            rotation.y = atan2(dx, dz)
            let stride = t / RUN_END
            let bob = runCycle(t * 22)
            position = SIMD3(dx * stride, bob, dz * stride)
        } else {
            let jump = (t - RUN_END) / (1 - RUN_END)
            rotation.y = atan2(inX - dx, inZ - dz)
            let arcY = sin(jump * Double.pi) * 0.5 + jump * 0.5
            legL = Euler(-1.35, 0, 0)
            legR = Euler(-1.35, 0, 0)
            armL = Euler(0.6, 0, 0)
            armR = Euler(0.6, 0, 0)
            bend(1.5, 1.5, -0.5, -0.5)
            rotation.x = -0.4
            position = SIMD3(dx + (inX - dx) * jump, arcY, dz + (inZ - dz) * jump)
            scale = 1 - jump * 0.7
        }
        hang()
    }
    /// Hands up, facing `dx, dz` with a nervous sway: the robber when the cops have the drop-off
    /// surrounded (game/arrest.js). Opacity back to 1, as person.js does.
    func surrender(_ t: Double, _ dx: Double, _ dz: Double) {
        legL = Euler(0, 0, 0)
        legR = Euler(0, 0, 0)
        armR = Euler(0, 0, 2.45 + sin(t * 13) * 0.06)
        armL = Euler(0, 0, -2.45 - sin(t * 11 + 1) * 0.06)
        bend(0.1, 0.1, 0, 0)
        foreR.z = 0.55
        foreL.z = -0.55
        rotation.x = 0
        rotation.y = atan2(dx, dz) + sin(t * 1.7) * 0.45
        position = SIMD3(0, abs(sin(t * 5)) * 0.04, 0)
        scale = 1
        setOpacity(1)
        hang()
    }
    /// Out of the cab (at `dx, dz` from the figure's own origin) and back to the kerb, then a fade.
    func exit(_ t: Double, _ dx: Double, _ dz: Double) {
        let HOP_END = 0.25
        let RUN_END = 0.75
        rotation.y = atan2(-dx, -dz)
        if t < HOP_END {
            let jump = 1 - t / HOP_END
            let slide = 1 + 0.15 * jump
            let arcY = sin(jump * Double.pi) * 1.6 + jump * 0.9
            legL = Euler(-1.35 * jump, 0, 0)
            legR = Euler(-1.35 * jump, 0, 0)
            armL = Euler(0.6 * jump, 0, 0)
            armR = Euler(0.6 * jump, 0, 0)
            bend(1.5 * jump, 1.5 * jump, -0.5 * jump, -0.5 * jump)
            rotation.x = -0.4 * jump
            position = SIMD3(dx * slide, arcY, dz * slide)
            scale = 1 - jump * 0.7
            setOpacity(1)
        } else if t < RUN_END {
            let stride = 1 - (t - HOP_END) / (RUN_END - HOP_END)
            let bob = runCycle(t * 22)
            position = SIMD3(dx * stride, bob, dz * stride)
            scale = 1
            setOpacity(1)
        } else {
            let fade = (t - RUN_END) / (1 - RUN_END)
            legL = Euler(0, 0, 0)
            legR = Euler(0, 0, 0)
            armL = Euler(0, 0, 0)
            armR = Euler(0, 0, 0)
            bend(0, 0, 0, 0)
            rotation.x = 0
            position = SIMD3(0, 0, 0)
            scale = 1
            setOpacity(max(0, 1 - fade))
        }
        hang()
    }
    /// A rider who gave up: a hop on the spot, then a run off along (`dx, dz`), fading.
    func bail(_ t: Double, _ dx: Double, _ dz: Double) {
        let HOP_END = 0.22
        let FADE_FROM = 0.72
        rotation.y = atan2(dx, dz)
        if t < HOP_END {
            let jump = 1 - t / HOP_END
            legL = Euler(-1.35 * jump, 0, 0)
            legR = Euler(-1.35 * jump, 0, 0)
            armL = Euler(0.6 * jump, 0, 0)
            armR = Euler(0.6 * jump, 0, 0)
            bend(1.5 * jump, 1.5 * jump, -0.5 * jump, -0.5 * jump)
            rotation.x = -0.4 * jump
            position = SIMD3(0, sin(jump * Double.pi) * 1.6 + jump * 0.9, 0)
            scale = 1 - jump * 0.7
            setOpacity(1)
            hang()
            return
        }
        let stride = (t - HOP_END) / (1 - HOP_END) * 1.12
        let bob = runCycle(t * 26)
        position = SIMD3(dx * stride, bob, dz * stride)
        scale = 1
        setOpacity(t < FADE_FROM ? 1 : max(0, 1 - (t - FADE_FROM) / (1 - FADE_FROM)))
        hang()
    }
}

// geometry/cursebubble.js: the purple swearing bubble over a rider who storms off. Billboarded,
// popped in, shaken, faded: all functions of the bail's own progress `t`.
private let CURSE_POP_IN = 0.14
private let CURSE_FADE_FROM = 0.72
private let CURSE_SHAKE_HZ = 5.5
private let CURSE_SHAKE = 0.055
final class CurseBubble {
    var visible = false
    var position = SIMD3<Double>(0, 0, 0)
    var scale = 1.0
    /// Radians about the screen's own Z, on top of BILLBOARD (`group.quaternion = BILLBOARD; rotateZ`).
    var roll = 0.0
    var opacity = 1.0           // LOOK: all three layers' material opacity
    func isShowing() -> Bool { visible }
    func show() {
        visible = true
        scale = 0
        opacity = 1
    }
    func update(_ t: Double) {
        if !visible { return }
        let swell: Double
        if t < CURSE_POP_IN {
            let k = max(0, t) / CURSE_POP_IN - 1
            swell = 1 + 2.7 * pow(k, 3) + 1.7 * pow(k, 2)
        } else { swell = 1 }
        scale = max(0, swell)
        roll = sin(t * CURSE_SHAKE_HZ * Double.pi * 2) * CURSE_SHAKE
        opacity = t < CURSE_FADE_FROM ? 1 : max(0, 1 - (t - CURSE_FADE_FROM) / (1 - CURSE_FADE_FROM))
    }
    func hide() { visible = false }
}
