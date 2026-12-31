import Foundation

// geometry/person.js, the rider's part of it (`FarePerson`, beside the people rig's `Person`): the jointed figure's poses the fare board plays
// (`wave` on the kerb, `board` into the cab, `exit` back out, `bail` storming off, `rest`, and the
// robber's `surrender` when the cops close in) and its
// dress (robber kit, Santa kit, a bag). The mesh is the kit's; this is the rig's state, joint by
// joint, exactly as the web leaves its Object3Ds, so `pose(kit:)` (FaresPose.swift) can copy it
// across. The other poses in person.js (idle, flee, dribble, skate, ...) belong to the bystanders
// and the courts and are not ported here.
//
// All of that is `-people classic`. A block person's rig, dress and mesh are `Person`'s (`block`), and
// this hands every call on to it.

// PERSON_SCALE is Person.swift's (the people rig), the same 0.82.
let PERSON_HIGHLIGHT_EMISSIVE = 0.3
// Person.swift's own `dive` numbers (geometry/person.js), for the rider's half of it below.
private let DIVE_PITCH = 1.45, DIVE_LIE_Y = 0.3 * PERSON_SCALE
private let HAND_HELD: Set<String> = ["suitcase", "duffel"]

final class FarePerson {
    typealias Euler = SIMD3<Double>     // rotation.set(x, y, z), order XYZ
    /// The block person this is, and nil on `-people classic`.
    let block: Person?
    // The figure's own group, under the pin's post group.
    private var at = SIMD3<Double>(0, 0, 0), turn = Euler(0, 0, 0), size = 1.0, deep = 1.0, tall: Double? = nil, shows = true
    var position: SIMD3<Double> {
        get { block?.group.position ?? at }
        set { if let block { block.group.position = newValue } else { at = newValue } }
    }
    /// Order XYZ, or YXZ for a block person.
    var rotation: Euler {
        get { block?.group.rotation ?? turn }
        set { if let block { block.group.rotation = newValue } else { turn = newValue } }
    }
    /// `group.scale.setScalar`, which takes `depth` back with it.
    var scale: Double {
        get { block?.group.scale.x ?? size }
        set { if let block { block.group.setScalar(newValue) } else { size = newValue; deep = newValue; tall = nil } }
    }
    /// The scale along the figure's own z, where it differs: the rider magnet draws them out and flattens them.
    var depth: Double {
        get { block?.group.scale.z ?? deep }
        set { if let block { block.group.scale.z = newValue } else { deep = newValue } }
    }
    /// The scale up the figure, where it differs: a landing squashes them (SpillRun.swift).
    var height: Double {
        get { block?.group.scale.y ?? tall ?? size }
        set { if let block { block.group.scale.y = newValue } else { tall = newValue } }
    }
    /// three keeps `rotation` and `quaternion` in step, and so does this: one is the other, read out.
    var quaternion: Q4 {
        get {
            if let q = block?.group.quaternion { return Q4(q.x, q.y, q.z, q.w) }
            return quatEuler(turn.x, turn.y, turn.z)
        }
        set {
            if let block { block.group.rotation = T3Quat(newValue.x, newValue.y, newValue.z, newValue.w).euler(yxz: true) }
            else { turn = CM.eulerFromQuat(newValue) }
        }
    }
    var visible: Bool {
        get { block?.group.visible ?? shows }
        set { if let block { block.group.visible = newValue } else { shows = newValue } }
    }
    // Joints.
    var chest = Euler(0, 0, 0)
    var legL = Euler(0, 0, 0), legR = Euler(0, 0, 0)
    var armL = Euler(0, 0, 0), armR = Euler(0, 0, 0)
    var shinL = Euler(0, 0, 0), shinR = Euler(0, 0, 0)
    var foreL = Euler(0, 0, 0), foreR = Euler(0, 0, 0)
    var bagPivot = Euler(0, 0, 0)
    // LOOK: material state. `opacity` fades every mesh (transparent + no depth write below 1);
    // `emissive` is the select pop's lift (HIGHLIGHT_EMISSIVE * amount) on every mesh.
    private var fade = 1.0, lit = 0.0
    var opacity: Double { block?.opacity ?? fade }
    var emissive: Double { block?.emissive ?? lit }
    // Dress: which kit meshes show (`userData.kit` 'robber' / 'santa' / 'luggage').
    private(set) var robber = false
    private(set) var santa = false
    private(set) var carrying: String? = nil        // 'suitcase' | 'duffel' | (other kinds ride the chest)
    private(set) var luggageColor = "#FFFFFF"
    private(set) var bagScale = 1.0

    init() {
        block = PEOPLE_CLASSIC ? nil : Person()
        if block == nil { rest(); wave(0) }
    }
    /// Somebody else in this slot. The classic figure is always the same one.
    func setLook(_ look: PersonLook) { block?.setLook(look) }
    /// Who this is right now, a robber's mask or Santa included.
    var lookNow: PersonLook? { block?.body?.look }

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
        bagScale = 1
        if carrying != nil { luggageColor = color }
        if let block { block.setLuggage(kind, color); return }
        bagPivot = Euler(0, 0, 0)
        hang()
    }
    /// Put the bag away: 1 is in the hand, 0 is gone until the next `setLuggage`.
    func stowLuggage(_ k: Double) {
        if carrying == nil { return }
        if k <= 0 { setLuggage(nil); return }
        bagScale = k
        block?.stowLuggage(k)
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
    func run(_ cadence: Double) -> Double {
        if let block { return block.run(cadence) }
        let bob = runCycle(cadence)
        scale = 1
        hang()
        return bob
    }
    /// Person.swift's `dance`, for the mirror ball going past (Disco.swift).
    func dance(_ t: Double) {
        if let block { block.dance(t); return }
        let beat = t * 2
        let bar = beat.rounded(.down)
        let k = beat - bar
        let hit = sin(min(1, k * 2.4) * Double.pi / 2)
        let s: Double = bar.truncatingRemainder(dividingBy: 2) != 0 ? 1 : -1
        armL = Euler(s < 0 ? -2.75 * hit : -0.35, 0, -0.35 - (s < 0 ? 0.3 : 0.55))
        armR = Euler(s > 0 ? -2.75 * hit : -0.35, 0, 0.35 + (s > 0 ? 0.3 : 0.55))
        let dip = sin(k * Double.pi)
        legL = Euler(-0.35 * dip, 0, -0.16 - 0.1 * s)
        legR = Euler(-0.35 * dip, 0, 0.16 - 0.1 * s)
        bend(0.65 * dip, 0.65 * dip, -0.2, -0.2)
        chest = Euler(0, 0.35 * s * hit, 0.2 * s * hit)
        let spin = bar.truncatingRemainder(dividingBy: 8) == 7 ? k * k * (3 - 2 * k) * Double.pi * 2 : 0
        rotation = Euler(0, 0.3 * s * hit + spin, 0)
        position = SIMD3(0.09 * s * hit, 0.12 * abs(sin(k * Double.pi)), 0)
        scale = 1
        hang()
    }
    /// Stuck to the rider magnet by the back (Magnet.swift), limbs only: the caller owns where the figure
    /// is and how it is turned. `stream` 0..1 is how fast the taxi is going: at a stop the legs kick about
    /// under them, at speed they stream straight out behind and only flutter. The arms never stop.
    func dangle(_ t: Double, _ stream: Double = 0) {
        if let block { block.dangle(t, stream); return }
        let kick = 1 - 0.65 * stream
        let out = -0.25 - 1.15 * stream
        legL = Euler(out + 0.75 * sin(t * 13) * kick, 0, -0.22)
        legR = Euler(out + 0.75 * sin(t * 11.3 + 2) * kick, 0, 0.22)
        armL = Euler(-1.5 + 1.1 * sin(t * 16), 0, -0.7 - 0.5 * cos(t * 9.7))
        armR = Euler(-1.5 + 1.1 * sin(t * 14.6 + 1.3), 0, 0.7 + 0.5 * cos(t * 11.1))
        bend((0.6 + 0.6 * cos(t * 13)) * kick, (0.6 + 0.6 * cos(t * 11.3 + 2)) * kick,
             -0.5 - 0.4 * cos(t * 16), -0.5 - 0.4 * cos(t * 14.6))
        chest = Euler(0.12 * sin(t * 8), 0, 0.14 * sin(t * 6.3))
        scale = 1
        hang()
    }
    /// Sitting in the ejector seat (Ejector.swift), limbs only: the caller owns where the figure is and how
    /// it is turned. `wind` 0..1 takes the hands off the seat and up in the air, and `tuck` 0..1 balls them
    /// up for the somersault on the way in.
    func perch(_ t: Double, _ wind: Double = 0, _ tuck: Double = 0) {
        if let block { block.perch(t, wind, tuck); return }
        let kick = 0.1 * sin(t * 7) * (0.3 + wind) * (1 - tuck)
        legL = Euler(-1.45 - 0.6 * tuck + kick, 0, -0.1)
        legR = Euler(-1.45 - 0.6 * tuck - kick, 0, 0.1)
        let up = wind * (1 - tuck)
        let raise = -0.3 - 2.4 * up - 1.0 * tuck
        armL = Euler(raise + 0.2 * up * sin(t * 11), 0, -0.22 - 0.2 * up)
        armR = Euler(raise + 0.2 * up * sin(t * 9.6 + 1.3), 0, 0.22 + 0.2 * up)
        bend(1.3 + 0.8 * tuck, 1.3 + 0.8 * tuck, -0.35 - 0.8 * tuck, -0.35 - 0.8 * tuck)
        chest = Euler(0.55 * tuck - 0.06 * wind, 0, 0.05 * wind * sin(t * 5))
        scale = 1
        hang()
    }
    /// Person.swift's `dive`, the two halves of it a rider is ever in: 'down' (`k` seconds lying there) and
    /// 'rise' (`k` 0..1), which finishes with the feet further on than they lay (RiderFall.swift).
    func dive(_ phase: String, _ k: Double = 0) {
        if let block { block.dive(phase, k); return }
        var pitch = DIVE_PITCH, arms = -2.9, knees = 0.15, lift = DIVE_LIE_Y, shift = 0.0
        let thighs: Double
        if phase == "down" {
            // A kick of the feet on landing, settling out.
            thighs = 0.35 + 0.25 * sin(k * 14) * max(0, 1 - k * 2.5)
        } else {
            let t = min(1, k)
            let ek = t * t * (3 - 2 * t)
            pitch = DIVE_PITCH * (1 - ek)
            // Hands under the shoulders for the push-up, then down by the sides.
            arms = -2.9 + 1.5 * min(1, k * 3) + 1.4 * ek
            thighs = 0.35 * (1 - ek) - 0.9 * sin(Double.pi * ek)
            knees = 0.15 + 1.6 * sin(Double.pi * ek)
            lift = DIVE_LIE_Y * (1 - ek)
            shift = PERSON_HIP * (sin(DIVE_PITCH) - sin(pitch))
        }
        legL = Euler(thighs, 0, -0.08)
        legR = Euler(thighs, 0, 0.08)
        armL = Euler(arms, 0, -0.18)
        armR = Euler(arms, 0, 0.18)
        bend(knees, knees, -0.1, -0.1)
        chest = Euler(0, 0, 0)
        rotation = Euler(pitch, 0, 0)
        position = SIMD3(0, lift, shift)
        scale = 1
        hang()
    }
    func setOpacity(_ a: Double) { if let block { block.setOpacity(a) } else { fade = a } }
    func highlight(_ amount: Double) { if let block { block.highlight(amount) } else { lit = PERSON_HIGHLIGHT_EMISSIVE * amount } }
    func rest() {
        if let block { block.rest(); return }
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
    // The sleeves' SLEEVE_TINT and Santa's `tintTo` are painted from these by FaresPose.swift.
    func setRobber(_ on: Bool) { robber = on; block?.setRobber(on) }
    func setSanta(_ on: Bool) { santa = on; block?.setSanta(on) }
    /// `temper` 0 to 1 is a block person's hail turning into a tantrum.
    func wave(_ t: Double, _ temper: Double = 0) {
        if let block { block.wave(t, temper); return }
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
        if let block { block.board(t, dx, dz, inX, inZ); return }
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
        if let block { block.surrender(t, dx, dz); return }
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
        if let block { block.exit(t, dx, dz); return }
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
        if let block { block.bail(t, dx, dz); return }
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
