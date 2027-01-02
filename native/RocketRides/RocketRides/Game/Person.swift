import Foundation
import simd

// geometry/person.js: the low-poly figure every rider, hooper, skater and robber is, and its poses.
// The meshes are the kit's; this is the rig (a `T3Object` for every group and limb the web turns,
// under the same names the web gives them) and every pose function, same names and numbers.
// Bind `group` to the kit's `person` node with `T3Rig.bind` and `T3Rig.write()` poses it.
//
// Two figures live behind it, as on the web. By default a person is a **block person** (People.swift,
// BlockPerson.swift): the joints below are bones, `body` turns them into a mesh, and the kit's own
// figure is put away (PeopleSkins.swift). `-people classic` is the kit's nine boxes:
//
//   person (group) > person-rig > chest > torso, armL > foreL, armR > foreR, the kits
//                               > legL > shinL, legR > shinR

/// `?people=classic` (geometry/person.js `PEOPLE_CLASSIC`). The traces set it, before a figure is made.
nonisolated(unsafe) var PEOPLE_CLASSIC = UserDefaults.standard.string(forKey: "people") == "classic"
    || ProcessInfo.processInfo.environment["PEOPLE"] == "classic"

let PERSON_SCALE = 0.82   // SCALE2_CLASSIC is not the default path
let HIGHLIGHT_EMISSIVE = 0.3

private let SLEEVE_TINT = 0.28
private let SHOULDER_Y = 2.25
private let HIP_Y = 1.15
/// How far the hips are over the feet, standing: where the rider magnet holds a figure (Magnet.swift).
let PERSON_HIP = HIP_Y * PERSON_SCALE
private let LEG_LEN = 1.15
private let ARM_LEN = 1.0
private let THIGH_LEN = LEG_LEN / 2
private let SHIN_LEN = LEG_LEN - THIGH_LEN
private let UPPER_ARM_LEN = ARM_LEN / 2
private let FOREARM_LEN = ARM_LEN - UPPER_ARM_LEN
private let HAIR_Y = 3.14
private let HAIR_H = 0.2
/// The top of a standing figure's head, in world units above its feet.
let PERSON_TOP_Y = (HAIR_Y + HAIR_H / 2) * PERSON_SCALE

// The dive (game/scatter.js): how far forward the body pitches flat, and where it lies.
private let DIVE_PITCH = 1.45
private let DIVE_LIE_Y = 0.3 * PERSON_SCALE
private let DIVE_HOP = 0.5 * PERSON_SCALE
private let DIVE_HIP = HIP_Y * PERSON_SCALE
let DIVE_REACH = (HAIR_Y + HAIR_H / 2) * PERSON_SCALE * sin(DIVE_PITCH)
/// How far a figure getting up from a dive ends from where it lay: its hips come up over its feet.
let DIVE_RISE_SHIFT = DIVE_HIP * sin(DIVE_PITCH)

private let SHOULDER_X = 0.72

// palette.js, the Santa kit's colours (2026-12-14).
private let SANTA_RED = "#C8202A"
private let SANTA_BELT = "#1C1A1A"

let LUGGAGE_KINDS = ["suitcase", "duffel"]
private let HAND_HELD: Set<String> = ["suitcase", "duffel"]

struct PersonHand { var x = 0.0, y = 0.0, z = 0.0 }

/// Where a hand is, in the figure's own frame, for an arm at (rx, rz) with its elbow bent.
func handAt(_ rx: Double, _ rz: Double, _ side: Double, _ elbow: Double = 0) -> PersonHand {
    let sz = sin(rz * side)
    let cz = cos(rz * side)
    let ly = -UPPER_ARM_LEN - FOREARM_LEN * cos(elbow)
    let lz = -FOREARM_LEN * sin(elbow)
    return PersonHand(
        x: (side * SHOULDER_X - ly * sz) * PERSON_SCALE,
        y: (SHOULDER_Y + ly * cz * cos(rx) - lz * sin(rx)) * PERSON_SCALE,
        z: (ly * cz * sin(rx) + lz * cos(rx)) * PERSON_SCALE)
}

func dribblePose(_ bounce: Double) -> (rx: Double, rz: Double, elbow: Double) {
    let push = (1 - cos(bounce * Double.pi * 2)) / 2
    return (-0.5 + 0.2 * push, 0.15, -0.6 + 0.45 * push)
}

/// Where a dribbled ball is, in the figure's own frame.
func dribbleBall(_ bounce: Double, _ radius: Double) -> PersonHand {
    let top = 1.32 * PERSON_SCALE
    return PersonHand(x: 0.86 * PERSON_SCALE,
                      y: radius + (top - radius) * abs(cos(bounce * Double.pi)),
                      z: 0.72 * PERSON_SCALE)
}

let SHOT_GATHER = 0.35
let SHOT_JUMP_END = 0.65
let SHOT_RELEASE = 0.5
private let SHOT_HOP = 0.55

func shotPose(_ k: Double) -> (rx: Double, rz: Double, elbow: Double, lift: Double) {
    let ease = { (t: Double) in t * t * (3 - 2 * t) }
    var rx: Double, lift: Double, elbow: Double
    if k < SHOT_GATHER {
        let t = ease(k / SHOT_GATHER)
        rx = -0.6 - 1.35 * t
        elbow = -0.6
        lift = -0.15 * t
    } else if k < SHOT_JUMP_END {
        let t = (k - SHOT_GATHER) / (SHOT_JUMP_END - SHOT_GATHER)
        let extend = ease(min(1, t * 1.6))
        rx = -1.95 - 0.95 * extend
        elbow = -0.6 + 0.5 * extend
        lift = sin(t * Double.pi) * SHOT_HOP
    } else {
        let t = (k - SHOT_JUMP_END) / (1 - SHOT_JUMP_END)
        let drop = ease(max(0, (t - 0.35) / 0.65))
        rx = -2.9 + 2.4 * drop
        elbow = -0.1 - 0.25 * drop
        lift = 0
    }
    return (rx, -0.42, elbow, lift * PERSON_SCALE)
}

/// three's `new Color(hex)`: sRGB hex to the linear working space.
func personColor(_ hex: String) -> T3Vec {
    let v = UInt32(hex.dropFirst(), radix: 16) ?? 0xFFFFFF
    func lin(_ c: Double) -> Double { c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4) }
    return T3Vec(lin(Double((v >> 16) & 255) / 255), lin(Double((v >> 8) & 255) / 255), lin(Double(v & 255) / 255))
}

struct PersonRide {
    var drop = 0.14, lean = 0.0, bow = 0.12, hinge = 0.0, elbow = 0.45, twist = 0.0, swing = 0.0
    var spread = 1.0, grab = 0.0, tuck = 0.0, waist = true
}

struct PersonStand {
    var phase = 0.0, hold = 0.0, side = 1.0, cheer = 0.0, hands = 0.0
}

final class Person {
    let group = T3Object("person")
    let rig = T3Object("person-rig")
    let chest = T3Object("chest")
    let torso = T3Object("torso")
    let legL = T3Object("legL"), legR = T3Object("legR")
    let armL = T3Object("armL"), armR = T3Object("armR")
    let shinL = T3Object("shinL"), shinR = T3Object("shinR")
    let foreL = T3Object("foreL"), foreR = T3Object("foreR")
    let bagPivot = T3Object("bagPivot")
    private(set) var robberKit: [T3Object] = []
    private(set) var santaKit: [T3Object] = []
    private(set) var luggage: [String: T3Object] = [:]
    /// The skeleton and the mesh of a block person: nil on `-people classic`.
    let body: BlockBody?
    /// Who it is when it is not dressed up (`setLook`).
    private var usual: PersonLook?
    /// What the kit draws it with, once it is bound (PeopleSkins.swift).
    var skin: BlockSkin?
    private(set) var opacity = 1.0
    private(set) var emissive = 0.0
    /// The bag in hand, and its colour.
    private(set) var luggageColor = "#FFFFFF"
    /// 1 in the hand, on its way to 0 as its owner gets into a car (`stowLuggage`).
    private(set) var bagScale = 1.0
    /// `tip` scales the lean each running pose puts on the whole figure. It was meant to be forward and
    /// never was; the block person folds at the waist instead (0), and leans into a hop the right way
    /// round (`hopTip`).
    private let tip: Double, hopTip: Double
    /// Every mesh of the figure: what `setOpacity` and `highlight` reach.
    private(set) var meshes: [T3Object] = []
    private(set) var carrying: String? = nil
    private let sleeveRed: T3Vec, trouserRed: T3Vec, bootBlack: T3Vec

    /// `body` and `legs` are the web's colours (the meshes wear them baked): only the Santa kit's
    /// tints are worked out from them. A block person wears them, and `hair` and `tone` with them,
    /// unless `look` says who it is.
    init(body top: String = "#FFFFFF", legs: String = "#3C3A45", hair: String = "#4A3A2E", tone: Int = 0, look: PersonLook? = nil) {
        rig.setScalar(PERSON_SCALE)
        group.add(rig)
        if !PEOPLE_CLASSIC {
            let who = look ?? standardLook(body: top, legs: legs, hair: hair, tone: tone)
            usual = who
            body = BlockBody(who, chest: chest, bagPivot: bagPivot, legL: legL, legR: legR, shinL: shinL, shinR: shinR,
                             armL: armL, armR: armR, foreL: foreL, foreR: foreR)
            tip = 0; hopTip = -0.9
            sleeveRed = T3Vec(1, 1, 1); trouserRed = sleeveRed; bootBlack = sleeveRed
            // Turned first, then tipped: a pose's lean is along the way it is facing, whichever way that is.
            group.yxz = true
            rig.binds = { [unowned self] rig, node in skin = BlockSkin(self, kit: rig.kit, rig: node) }
            rest()
            wave(0)
            return
        }
        body = nil
        tip = 1; hopTip = 1
        // The torso hangs off a chest pivot at the hips, so a rider can fold at the waist.
        chest.position.y = HIP_Y
        rig.add(chest)
        torso.position.y = -HIP_Y
        chest.add(torso)

        func limb(_ o: T3Object, _ x: Double, _ y: Double, _ parent: T3Object) {
            o.position = T3Vec(x, y, 0)
            parent.add(o)
        }
        limb(legL, -0.26, HIP_Y, rig)
        limb(legR, 0.26, HIP_Y, rig)
        limb(armL, -0.72, SHOULDER_Y - HIP_Y, chest)
        limb(armR, 0.72, SHOULDER_Y - HIP_Y, chest)
        limb(shinL, 0, -THIGH_LEN, legL)
        limb(shinR, 0, -THIGH_LEN, legR)
        limb(foreL, 0, -UPPER_ARM_LEN, armL)
        limb(foreR, 0, -UPPER_ARM_LEN, armR)

        // The costume pieces: built hidden, their offsets in their vertices.
        func kit(_ name: String, _ parent: T3Object) -> T3Object {
            let o = T3Object(name)
            o.visible = false
            parent.add(o)
            return o
        }
        robberKit = [kit("mask", chest), kit("cap", chest), kit("jacket", chest), kit("sackBag", foreL), kit("sackNeck", foreL)]
        santaKit = [kit("coat", chest), kit("belt", chest), kit("coatTrim", chest), kit("beard", chest),
                    kit("hatBrim", chest), kit("hatCrown", chest), kit("hatTip", chest), kit("bobble", chest),
                    kit("toySack", foreL), kit("toyNeck", foreL)]
        func tintTo(_ from: String, _ to: String) -> T3Vec {
            let a = personColor(from), b = personColor(to)
            return T3Vec(b.x / max(a.x, 1e-3), b.y / max(a.y, 1e-3), b.z / max(a.z, 1e-3))
        }
        sleeveRed = tintTo(top, SANTA_RED)
        trouserRed = tintTo(legs, SANTA_RED)
        bootBlack = tintTo(legs, SANTA_BELT)

        bagPivot.position.y = -FOREARM_LEN
        foreL.add(bagPivot)
        for kind in LUGGAGE_KINDS {
            let o = T3Object("luggage-\(kind)")
            o.visible = false
            (HAND_HELD.contains(kind) ? bagPivot : chest).add(o)
            luggage[kind] = o
        }
        meshes = [torso, legL, legR, armL, armR, shinL, shinR, foreL, foreR] + robberKit + santaKit + LUGGAGE_KINDS.map { luggage[$0]! }

        restCore()
        waveCore(0)
        // The shadow proxy (game/shadowproxy.js, `person-shadow`) is the renderer's: one skinned
        // draw of the nine pieces in the movers' shadow map. Nothing here poses it.
    }

    // MARK: the block person's half

    /// Around every pose that writes limb angles: what a solved pose left behind goes first, and
    /// afterwards the parts the pose never knew about (feet, head, skirt, lids) are dressed. `loose`
    /// is a pose with nothing under the feet.
    private func bobbing(_ pose: () -> Double) -> Double {
        guard let body else { return pose() }
        body.begin()
        let bob = pose()
        settle()
        return bob
    }
    private func posing(loose: Bool = false, _ pose: () -> Void) {
        body?.begin()
        pose()
        settle(loose: loose)
    }
    private func settle(loose: Bool = false) {
        body?.finish(flat: !loose, pitch: group.rotation.x)
        body?.plumb(group.quaternion)
    }
    /// A solved pose, standing on the spot. `yaw` is left to whoever placed the figure.
    func strike(_ p: BlockPose) {
        group.position = T3Vec(0, 0, 0)
        group.rotation = T3Vec(0, group.rotation.y, 0)
        group.setScalar(1)
        body?.solve(p)
        settle()
    }
    /// Where a joint is in the world. A block person's joints hang off one another in `BlockBody`, not as
    /// `T3Object`s, so the chain is walked here: hips to knee, chest to shoulder to elbow.
    func jointWorld(_ o: T3Object) -> T3Mat4 {
        func m(_ o: T3Object) -> T3Mat4 { T3Mat4(position: o.position, quaternion: o.quaternion, scale: o.scale) }
        if body == nil { return T3Rig.world(o) }
        let up: [T3Object] = o === armL || o === armR ? [chest] : o === foreL ? [chest, armL] : o === foreR ? [chest, armR]
            : o === shinL ? [legL] : o === shinR ? [legR] : []
        return up.reduce(T3Rig.world(rig)) { $0 * m($1) } * m(o)
    }
    /// Turns the figure into somebody else (a block person only).
    func setLook(_ look: PersonLook) {
        usual = look
        body?.setLook(look)
    }
    var look: PersonLook? { body?.look }

    private func bend(_ kneeL: Double, _ kneeR: Double, _ elbowL: Double, _ elbowR: Double) {
        shinL.rotation = T3Vec(kneeL, 0, 0)
        shinR.rotation = T3Vec(kneeR, 0, 0)
        foreL.rotation = T3Vec(elbowL, 0, 0)
        foreR.rotation = T3Vec(elbowR, 0, 0)
    }

    /// The hip angle that drops the hips by `drop` with the feet staying under them.
    private func crouch(_ drop: Double) -> Double {
        acos(max(-1, min(1, 1 - drop / LEG_LEN)))
    }

    /// The hand-held bag hangs plumb whatever the arm is doing.
    private func hang() {
        guard body == nil, let c = carrying, HAND_HELD.contains(c) else { return }
        bagPivot.rotation.x = -(group.rotation.x + chest.rotation.x + armL.rotation.x + foreL.rotation.x)
    }

    func setLuggage(_ kind: String? = nil, _ color: String = "#FFFFFF") {
        bagScale = 1
        if body != nil {
            carrying = kind.flatMap { LUGGAGE_KINDS.contains($0) ? $0 : nil }
            if carrying != nil { luggageColor = color }
            return
        }
        carrying = kind.flatMap { luggage[$0] != nil ? $0 : nil }
        for k in LUGGAGE_KINDS { luggage[k]!.visible = k == carrying }
        if let c = carrying { luggage[c]!.tint = personColor(color); luggage[c]!.setScalar(1) }   // LOOK: material.color
        bagPivot.rotation = T3Vec(0, 0, 0)
        hang()
    }
    /// Put the bag away: 1 is in the hand, 0 is gone until the next `setLuggage`.
    func stowLuggage(_ k: Double) {
        guard let c = carrying else { return }
        if k <= 0 { setLuggage(nil); return }
        bagScale = k
        if body == nil { luggage[c]!.setScalar(k) }
    }

    private func runCycle(_ cadence: Double) -> Double {
        if let body {
            // The bob is in the pose, so there is none to hand back.
            group.rotation.x = 0
            body.solve(BlockMoves.run(cadence / (Double.pi * 2), body.look.move))
            return 0
        }
        let legSwing = sin(cadence) * 0.95
        let armSwing = sin(cadence) * 0.7
        legL.rotation = T3Vec(legSwing, 0, 0)
        legR.rotation = T3Vec(-legSwing, 0, 0)
        armL.rotation = T3Vec(-armSwing, 0, 0)
        armR.rotation = T3Vec(armSwing, 0, 0)
        let c = cos(cadence)
        bend(0.2 + max(0, -c) * 1.1,
             0.2 + max(0, c) * 1.1,
             -0.9 - max(0, armSwing) * 0.4,
             -0.9 - max(0, -armSwing) * 0.4)
        group.rotation.x = -0.22 * tip
        return abs(sin(cadence)) * 0.18
    }

    /// material.opacity (and transparent / depthWrite with it) on every mesh: the kit node's opacity.
    func setOpacity(_ a: Double) {
        opacity = a
        for mesh in meshes { mesh.opacity = a }
    }

    /// material.emissive on every mesh, the fare highlight: the kit node's `lift`.
    func highlight(_ amount: Double) {
        let lift = HIGHLIGHT_EMISSIVE * amount
        emissive = lift
        for mesh in meshes { mesh.emissive = lift }
    }

    private func restCore() {
        legL.rotation = T3Vec(0, 0, 0)
        legR.rotation = T3Vec(0, 0, 0)
        armL.rotation = T3Vec(0, 0, 0)
        armR.rotation = T3Vec(0, 0, 0)
        bend(0, 0, 0, 0)
        chest.rotation = T3Vec(0, 0, 0)
        group.position = T3Vec(0, 0, 0)
        group.rotation = T3Vec(0, 0, 0)
        group.setScalar(1)
        group.visible = true
        setOpacity(1)
        highlight(0)
    }
    func rest() {
        guard let body else { restCore(); hang(); return }
        group.position = T3Vec(0, 0, 0)
        group.rotation = T3Vec(0, 0, 0)
        group.setScalar(1)
        group.visible = true
        setOpacity(1)
        highlight(0)
        body.solve(BlockMoves.idle(0))
        settle()
    }

    func setRobber(_ on: Bool) {
        if let body { body.setLook(on ? ROBBER_LOOK : usual!); return }
        for mesh in robberKit { mesh.visible = on }
        let sleeve = on ? SLEEVE_TINT : 1
        for arm in [armL, armR, foreL, foreR] { arm.tint = T3Vec(sleeve, sleeve, sleeve) }   // LOOK
    }

    func setSanta(_ on: Bool) {
        if let body { body.setLook(on ? SANTA_LOOK : usual!); return }
        for mesh in santaKit { mesh.visible = on }
        let one = T3Vec(1, 1, 1)
        for arm in [armL, armR, foreL, foreR] { arm.tint = on ? sleeveRed : one }   // LOOK
        for leg in [legL, legR] { leg.tint = on ? trouserRed : one }
        for shin in [shinL, shinR] { shin.tint = on ? bootBlack : one }
    }

    private func waveCore(_ t: Double) {
        legL.rotation = T3Vec(0, 0, 0)
        legR.rotation = T3Vec(0, 0, 0)
        armL.rotation = T3Vec(0, 0, 0)
        group.position = T3Vec(0, 0, 0)
        group.rotation.x = 0
        group.setScalar(1)
        let w = sin(t * 7)
        armR.rotation = T3Vec(0, 0, 1.95 + w * 0.12)
        bend(0, 0, -0.15, 0)
        foreR.rotation.z = 0.25 + w * 0.4
        group.rotation.y = sin(t * 0.9) * 0.25
    }
    /// Hailing; as `temper` goes 0 to 1 a block person's hail becomes a tantrum.
    func wave(_ t: Double, _ temper: Double = 0) {
        guard let body else { waveCore(t); hang(); return }
        group.rotation.y = sin(t * 0.9) * 0.25
        let k = blockClamp(temper)
        let hail = BlockMoves.hail(t, body.look.move)
        strike(k > 0 ? BlockPose.mix(hail, BlockMoves.rage(t), k) : hail)
    }

    // The moves only a block person can do.
    /// Standing about: "idle", "phone", "chat", "tapping".
    func loiter(_ kind: String, _ t: Double) {
        strike(kind == "phone" ? BlockMoves.phone(t) : kind == "chat" ? BlockMoves.chat(t)
               : kind == "tapping" ? BlockMoves.tapping(t) : BlockMoves.idle(t))
    }
    /// Walking on the spot; `strollRate(speed)` is how many cycles a second keep the feet planted.
    func stroll(_ cycles: Double, _ t: Double) { if let body { strike(BlockMoves.walk(cycles, t, body.look.move)) } }
    func strollRate(_ speed: Double) -> Double { BlockMoves.walkRate(speed / PERSON_SCALE, body?.dims.leg ?? 1) }
    /// Sitting on something `seatY` high in world units: it is under the thighs, not under the hip joints.
    func sit(_ t: Double, _ seatY: Double, _ kind: Int = 0) {
        guard let d = body?.dims else { return }
        let seat = seatY / PERSON_SCALE + d.legHalf
        strike(BlockMoves.sit(t, 1 - (seat - BLOCK_ANKLE) / d.leg, kind))
    }

    /// Stuck to the rider magnet by the back (Magnet.swift): `FarePerson.dangle`.
    func dangle(_ t: Double, _ stream: Double = 0) { posing(loose: true) {
        let kick = 1 - 0.65 * stream
        let out = -0.25 - 1.15 * stream
        legL.rotation = T3Vec(out + 0.75 * sin(t * 13) * kick, 0, -0.22)
        legR.rotation = T3Vec(out + 0.75 * sin(t * 11.3 + 2) * kick, 0, 0.22)
        armL.rotation = T3Vec(-1.5 + 1.1 * sin(t * 16), 0, -0.7 - 0.5 * cos(t * 9.7))
        armR.rotation = T3Vec(-1.5 + 1.1 * sin(t * 14.6 + 1.3), 0, 0.7 + 0.5 * cos(t * 11.1))
        bend((0.6 + 0.6 * cos(t * 13)) * kick, (0.6 + 0.6 * cos(t * 11.3 + 2)) * kick,
             -0.5 - 0.4 * cos(t * 16), -0.5 - 0.4 * cos(t * 14.6))
        chest.rotation = T3Vec(0.12 * sin(t * 8), 0, 0.14 * sin(t * 6.3))
        group.setScalar(1)
        hang()
    } }
    /// Sitting in the ejector seat (Ejector.swift): `FarePerson.perch`.
    func perch(_ t: Double, _ wind: Double = 0, _ tuck: Double = 0) { posing(loose: true) {
        let kick = 0.1 * sin(t * 7) * (0.3 + wind) * (1 - tuck)
        legL.rotation = T3Vec(-1.45 - 0.6 * tuck + kick, 0, -0.1)
        legR.rotation = T3Vec(-1.45 - 0.6 * tuck - kick, 0, 0.1)
        let up = wind * (1 - tuck)
        let raise = -0.3 - 2.4 * up - 1.0 * tuck
        armL.rotation = T3Vec(raise + 0.2 * up * sin(t * 11), 0, -0.22 - 0.2 * up)
        armR.rotation = T3Vec(raise + 0.2 * up * sin(t * 9.6 + 1.3), 0, 0.22 + 0.2 * up)
        bend(1.3 + 0.8 * tuck, 1.3 + 0.8 * tuck, -0.35 - 0.8 * tuck, -0.35 - 0.8 * tuck)
        chest.rotation = T3Vec(0.55 * tuck - 0.06 * wind, 0, 0.05 * wind * sin(t * 5))
        group.setScalar(1)
        hang()
    } }

    func board(_ t: Double, _ dx: Double, _ dz: Double, _ inX: Double, _ inZ: Double) { posing(loose: true) {
        let RUN_END = 0.7
        let running = t < RUN_END
        if running {
            group.rotation.y = atan2(dx, dz)
            let stride = t / RUN_END
            let bob = runCycle(t * 22)
            group.position = T3Vec(dx * stride, bob, dz * stride)
        } else {
            let jump = (t - RUN_END) / (1 - RUN_END)
            group.rotation.y = atan2(inX - dx, inZ - dz)
            let arcY = sin(jump * Double.pi) * 0.5 + jump * 0.5
            legL.rotation = T3Vec(-1.35, 0, 0)
            legR.rotation = T3Vec(-1.35, 0, 0)
            armL.rotation = T3Vec(0.6, 0, 0)
            armR.rotation = T3Vec(0.6, 0, 0)
            bend(1.5, 1.5, -0.5, -0.5)
            group.rotation.x = -0.4 * hopTip
            group.position = T3Vec(dx + (inX - dx) * jump, arcY, dz + (inZ - dz) * jump)
            group.setScalar(1 - jump * 0.7)
        }
        hang()
    } }

    @discardableResult
    func run(_ cadence: Double, _ shove: Double = 0) -> Double { bobbing {
        let bob = runCycle(cadence)
        if shove > 0 {
            // A solved arm is a quaternion; three keeps `rotation` in step with it.
            let was = body == nil ? armR.rotation.x : armR.quaternion.euler(yxz: false).x
            armR.rotation = T3Vec(-1.45 * shove + was * (1 - shove), 0, 0)
            foreR.rotation = T3Vec(-0.15 * shove + foreR.rotation.x * (1 - shove), 0, 0)
        }
        group.setScalar(1)
        hang()
        return bob
    } }

    func hopIn(_ k: Double, _ fromX: Double, _ fromZ: Double, _ inX: Double, _ inZ: Double) { posing(loose: true) {
        let jump = max(0, min(1, k))
        group.rotation.y = atan2(inX - fromX, inZ - fromZ)
        legL.rotation = T3Vec(-1.35, 0, 0)
        legR.rotation = T3Vec(-1.35, 0, 0)
        armL.rotation = T3Vec(0.6, 0, 0)
        armR.rotation = T3Vec(0.6, 0, 0)
        bend(1.5, 1.5, -0.5, -0.5)
        group.rotation.x = -0.4 * hopTip
        group.position = T3Vec(fromX + (inX - fromX) * jump,
                               sin(jump * Double.pi) * 0.5 + jump * 0.5,
                               fromZ + (inZ - fromZ) * jump)
        group.setScalar(1 - jump * 0.7)
        hang()
    } }

    func exit(_ t: Double, _ dx: Double, _ dz: Double) { posing {
        let HOP_END = 0.25
        let RUN_END = 0.75
        group.rotation.y = atan2(-dx, -dz)
        if t < HOP_END {
            let jump = 1 - t / HOP_END
            let slide = 1 + 0.15 * jump
            let arcY = sin(jump * Double.pi) * 1.6 + jump * 0.9
            legL.rotation = T3Vec(-1.35 * jump, 0, 0)
            legR.rotation = T3Vec(-1.35 * jump, 0, 0)
            armL.rotation = T3Vec(0.6 * jump, 0, 0)
            armR.rotation = T3Vec(0.6 * jump, 0, 0)
            bend(1.5 * jump, 1.5 * jump, -0.5 * jump, -0.5 * jump)
            group.rotation.x = -0.4 * hopTip * jump
            group.position = T3Vec(dx * slide, arcY, dz * slide)
            group.setScalar(1 - jump * 0.7)
            setOpacity(1)
        } else if t < RUN_END {
            let stride = 1 - (t - HOP_END) / (RUN_END - HOP_END)
            let bob = runCycle(t * 22)
            group.position = T3Vec(dx * stride, bob, dz * stride)
            group.setScalar(1)
            setOpacity(1)
        } else {
            let fade = (t - RUN_END) / (1 - RUN_END)
            legL.rotation = T3Vec(0, 0, 0)
            legR.rotation = T3Vec(0, 0, 0)
            armL.rotation = T3Vec(0, 0, 0)
            armR.rotation = T3Vec(0, 0, 0)
            bend(0, 0, 0, 0)
            group.rotation.x = 0
            group.position = T3Vec(0, 0, 0)
            group.setScalar(1)
            setOpacity(max(0, 1 - fade))
        }
        hang()
    } }

    func bail(_ t: Double, _ dx: Double, _ dz: Double) { posing(loose: true) {
        let HOP_END = 0.22
        let FADE_FROM = 0.72
        group.rotation.y = atan2(dx, dz)
        if t < HOP_END {
            let jump = 1 - t / HOP_END
            legL.rotation = T3Vec(-1.35 * jump, 0, 0)
            legR.rotation = T3Vec(-1.35 * jump, 0, 0)
            armL.rotation = T3Vec(0.6 * jump, 0, 0)
            armR.rotation = T3Vec(0.6 * jump, 0, 0)
            bend(1.5 * jump, 1.5 * jump, -0.5 * jump, -0.5 * jump)
            group.rotation.x = -0.4 * hopTip * jump
            group.position = T3Vec(0, sin(jump * Double.pi) * 1.6 + jump * 0.9, 0)
            group.setScalar(1 - jump * 0.7)
            setOpacity(1)
            hang()
            return
        }
        let stride = (t - HOP_END) / (1 - HOP_END) * 1.12
        let bob = runCycle(t * 26)
        group.position = T3Vec(dx * stride, bob, dz * stride)
        group.setScalar(1)
        setOpacity(t < FADE_FROM ? 1 : max(0, 1 - (t - FADE_FROM) / (1 - FADE_FROM)))
        hang()
    } }

    func idle(_ t: Double, _ phase: Double = 0) { posing {
        let s = t * 0.8 + phase
        legL.rotation = T3Vec(0, 0, 0)
        legR.rotation = T3Vec(0, 0, 0)
        armR.rotation = T3Vec(-0.5 + sin(s * 2.1) * 0.3, 0, 0.22)
        armL.rotation = T3Vec(0, 0, -0.1)
        bend(0.08 + max(0, sin(s * 0.55)) * 0.22,
             0.08 + max(0, -sin(s * 0.55)) * 0.22,
             -0.2,
             -0.7 + sin(s * 2.1) * 0.2)
        group.rotation.x = 0
        group.rotation.y = sin(s * 0.55) * 0.35
        group.position = T3Vec(0, sin(s * 1.3) * 0.03, 0)
        group.setScalar(1)
        hang()
    } }

    func flee(_ t: Double, _ dx: Double, _ dz: Double) { posing {
        let RUN_END = 0.8
        if t < RUN_END {
            group.rotation.y = atan2(dx, dz)
            let stride = t / RUN_END
            let bob = runCycle(t * 25)
            group.position = T3Vec(dx * stride, bob, dz * stride)
        } else {
            let settle = min(1, (t - RUN_END) / (1 - RUN_END))
            legL.rotation = T3Vec(0, 0, 0)
            legR.rotation = T3Vec(0, 0, 0)
            armL.rotation = T3Vec(0, 0, -0.35)
            armR.rotation = T3Vec(0, 0, 0.35)
            bend(0.12, 0.12, -0.5, -0.5)
            group.rotation.x = -0.22 * tip * (1 - settle)
            group.rotation.y = atan2(dx, dz) + Double.pi * settle
            group.position = T3Vec(dx, 0, dz)
        }
        group.setScalar(1)
        hang()
    } }

    func surrender(_ t: Double, _ dx: Double, _ dz: Double) { posing {
        legL.rotation = T3Vec(0, 0, 0)
        legR.rotation = T3Vec(0, 0, 0)
        armR.rotation = T3Vec(0, 0, 2.45 + sin(t * 13) * 0.06)
        armL.rotation = T3Vec(0, 0, -2.45 - sin(t * 11 + 1) * 0.06)
        bend(0.1, 0.1, 0, 0)
        foreR.rotation.z = 0.55
        foreL.rotation.z = -0.55
        group.rotation.x = 0
        group.rotation.y = atan2(dx, dz) + sin(t * 1.7) * 0.45
        group.position = T3Vec(0, abs(sin(t * 5)) * 0.04, 0)
        group.setScalar(1)
        setOpacity(1)
        hang()
    } }

    /// Dribbling: standing (`cadence` nil) or jogging.
    func dribble(_ bounce: Double, _ cadence: Double? = nil) { posing {
        let arm = dribblePose(bounce)
        armR.rotation = T3Vec(arm.rx, 0, arm.rz)
        if let cadence = cadence {
            let swing = sin(cadence)
            let c = cos(cadence)
            legL.rotation = T3Vec(swing * 0.6, 0, 0)
            legR.rotation = T3Vec(-swing * 0.6, 0, 0)
            armL.rotation = T3Vec(-0.3 - swing * 0.4, 0, -0.18)
            bend(0.15 + max(0, -c) * 0.7, 0.15 + max(0, c) * 0.7, -0.7, arm.elbow)
            group.rotation.x = -0.14 * tip
            group.position = T3Vec(0, abs(swing) * 0.09, 0)
        } else {
            let sink = crouch(0.05)
            legL.rotation = T3Vec(-sink, 0, 0)
            legR.rotation = T3Vec(-sink, 0, 0)
            armL.rotation = T3Vec(-0.3, 0, -0.18)
            bend(2 * sink, 2 * sink, -0.7, arm.elbow)
            group.rotation.x = -0.08 * tip
            group.position = T3Vec(0, -0.05, 0)
        }
        group.rotation.y = 0
        group.setScalar(1)
    } }

    func shoot(_ k: Double) { posing {
        let pose = shotPose(k)
        armR.rotation = T3Vec(pose.rx, 0, pose.rz)
        armL.rotation = T3Vec(pose.rx, 0, -pose.rz)
        let airborne = k > SHOT_GATHER && k < SHOT_JUMP_END
        let sink = airborne ? 0 : crouch(-min(0, pose.lift))
        let thigh = airborne ? 0.25 : -sink
        legL.rotation = T3Vec(thigh, 0, 0)
        legR.rotation = T3Vec(thigh, 0, 0)
        let knee = airborne ? 0.35 : 2 * sink
        bend(knee, knee, pose.elbow, pose.elbow)
        group.rotation.x = 0
        group.rotation.y = 0
        group.position = T3Vec(0, pose.lift, 0)
        group.setScalar(1)
    } }

    func chase(_ cadence: Double) { posing {
        group.position = T3Vec(0, runCycle(cadence), 0)
        group.rotation.y = 0
        group.setScalar(1)
    } }

    func watch(_ t: Double) { posing {
        legL.rotation = T3Vec(0, 0, 0)
        legR.rotation = T3Vec(0, 0, 0)
        armL.rotation = T3Vec(-0.15, 0, -0.12)
        armR.rotation = T3Vec(-0.15, 0, 0.12)
        bend(0.1, 0.1, -0.35, -0.35)
        group.rotation.x = 0
        group.rotation.y = 0
        group.position = T3Vec(0, abs(sin(t * 6)) * 0.03, 0)
        group.setScalar(1)
    } }

    func skate(_ drop: Double, _ grab: Double = 0, _ sway: Double = 0) { posing {
        let d = drop + grab * 0.45
        let sink = crouch(d)
        let SPREAD = 0.24
        legL.rotation = T3Vec(-sink, 0, -SPREAD)
        legR.rotation = T3Vec(-sink, 0, SPREAD)
        let out = 1.05 - 0.35 * grab
        armL.rotation = T3Vec(-0.25 + sway * 0.3, 0, -out - sway * 0.25)
        armR.rotation = T3Vec(-0.25 - sway * 0.3 - 0.9 * grab, 0, out - sway * 0.25 - 0.85 * grab)
        bend(2 * sink, 2 * sink, -0.45, -0.45 + 0.3 * grab)
        group.rotation = T3Vec(0.12 + 0.25 * grab, 0, sway * 0.08)
        group.position = T3Vec(0, (-d - LEG_LEN * (1 - cos(SPREAD))) * PERSON_SCALE, 0)
        group.setScalar(1)
    } }

    /// On a skateboard, side-on: each leg crouched to its own depth, folded at the waist.
    func ride(_ p: PersonRide = PersonRide()) { posing {
        let SPREAD = 0.24
        let FOOT_X = 0.26 + LEG_LEN * sin(SPREAD)
        let d = p.drop + p.grab * 0.45 + p.tuck * 0.35
        let k = FOOT_X * sin(p.lean)
        let sinkL = crouch(max(0.01, d - k))
        let sinkR = crouch(d + k)
        legL.rotation = T3Vec(-sinkL, 0, -SPREAD)
        legR.rotation = T3Vec(-sinkR, 0, SPREAD)
        let fold = p.waist ? p.hinge + 0.3 * p.grab + 0.2 * p.tuck : 0
        chest.rotation = T3Vec(fold, p.waist ? 0.7 * p.twist : 0, 0)
        let out = p.spread * (1 - 0.33 * p.grab)
        armL.rotation = T3Vec(-0.25 - 0.8 * fold + p.swing * 0.5, 0, -out - p.lean * 0.9)
        armR.rotation = T3Vec(-0.25 - 0.8 * fold - p.swing * 0.5 - 0.9 * p.grab, 0, out - p.lean * 0.9 - 0.85 * p.grab)
        bend(2 * sinkL, 2 * sinkR, -p.elbow - 0.25 * p.tuck, -p.elbow + 0.3 * p.grab)
        group.rotation = T3Vec(p.waist ? p.bow : p.bow + 0.25 * p.grab + 0.15 * p.tuck, p.waist ? 0.3 * p.twist : p.twist, -p.lean)
        group.position = T3Vec(0, (-d - LEG_LEN * (1 - cos(SPREAD))) * PERSON_SCALE, 0)
        group.setScalar(1)
    } }

    func iceSkate(_ phase: Double, _ lean: Double = 0) { posing {
        let s = sin(phase)
        let pushL = max(0, s)
        let pushR = max(0, -s)
        let drop = 0.22
        let sink = crouch(drop)
        legL.rotation = T3Vec(-sink * (1 - pushL) + 0.35 * pushL, 0, -0.06 - 0.5 * pushL)
        legR.rotation = T3Vec(-sink * (1 - pushR) + 0.35 * pushR, 0, 0.06 + 0.5 * pushR)
        bend(2 * sink * (1 - pushL), 2 * sink * (1 - pushR), -0.35, -0.35)
        armL.rotation = T3Vec(0.4 * s, 0, -0.25)
        armR.rotation = T3Vec(-0.4 * s, 0, 0.25)
        chest.rotation = T3Vec(0.28, 0.15 * s, 0)
        group.rotation = T3Vec(0.06, 0, -lean)
        group.position = T3Vec(0, -drop, 0)
        group.setScalar(1)
    } }

    /// The rink's show-off (game/rink.js): `iceTrick(kind, k)`, k 0..1 how far into the move.
    /// "spiral" the arabesque glide, "spin" the scratch spin (arms overhead as k grows), "tuck" in
    /// the air on a jump. Numbers as the web's.
    func iceTrick(_ kind: String, _ k: Double = 1) { posing {
        let e = max(0, min(1, k))
        if kind == "spiral" {
            legL.rotation = T3Vec(0, 0, -0.04)
            legR.rotation = T3Vec(1.35 * e, 0, 0.08 + 0.1 * e)
            bend(0.12, 0.1 * (1 - e), -0.15, -0.15)
            armL.rotation = T3Vec(0.15 * e, 0, -0.5 - 1.0 * e)
            armR.rotation = T3Vec(0.15 * e, 0, 0.5 + 1.0 * e)
            chest.rotation = T3Vec(0.28 + 0.6 * e, 0, 0)
            group.rotation = T3Vec(0.06 * (1 - e), 0, 0)
            group.position = T3Vec(0, -0.06, 0)
        } else if kind == "spin" {
            legL.rotation = T3Vec(0, 0, -0.02)
            legR.rotation = T3Vec(-0.55, 0, -0.32)
            bend(0, 1.2, -0.2 - 0.3 * (1 - e), -0.2 - 0.3 * (1 - e))
            armL.rotation = T3Vec(-0.15 * e, 0, -1.4 - 1.5 * e)
            armR.rotation = T3Vec(-0.15 * e, 0, 1.4 + 1.5 * e)
            chest.rotation = T3Vec(0.05, 0, 0)
            group.rotation = T3Vec(0, 0, 0)
            group.position = T3Vec(0, 0, 0)
        } else {
            legL.rotation = T3Vec(-0.15, 0, -0.03)
            legR.rotation = T3Vec(-0.05, 0, 0.1)
            bend(0.5, 0.3, -1.8, -1.8)
            armL.rotation = T3Vec(-0.9, 0, 0.55)
            armR.rotation = T3Vec(-0.9, 0, -0.55)
            chest.rotation = T3Vec(0.05, 0, 0)
            group.rotation = T3Vec(0, 0, 0)
            group.position = T3Vec(0, 0, 0)
        }
        group.setScalar(1)
    } }

    /// Where the left foot is, in the frame `group` stands in.
    func footAt() -> T3Vec {
        group.updateMatrix()
        legL.updateMatrix()
        shinL.updateMatrix()
        rig.updateMatrix()
        var out = T3Vec(0, -SHIN_LEN, 0)
        out = t3Apply(out, shinL.matrix)
        out = t3Apply(out, legL.matrix)
        out = t3Apply(out, rig.matrix)
        return t3Apply(out, group.matrix)
    }

    /// Two-bone IK: the left leg, its foot put at `target` (in the frame `group` stands in).
    func plantFoot(_ target: T3Vec) {
        group.updateMatrix()
        rig.updateMatrix()
        let local = t3Apply(target, (group.matrix * rig.matrix).inverted())
        var ik = T3Vec(local.x - legL.position.x, local.y - legL.position.y, local.z - legL.position.z)
        let reach = (THIGH_LEN + SHIN_LEN) * 0.999
        let L = max(0.2, min(reach, t3Length(ik)))
        ik = t3SetLength(ik, L)
        let knee = 2 * acos(L / (THIGH_LEN + SHIN_LEN))
        let p = THIGH_LEN + SHIN_LEN * cos(knee)
        let q = SHIN_LEN * sin(knee)
        let R = max(1e-6, t3Hypot(ik.y, ik.z))
        let x = -acos(max(-1, min(1, -q / R))) - atan2(ik.y, ik.z)
        let tx = ik.x / p
        let ty = (ik.y - q * sin(x)) / p
        let tz = (ik.z + q * cos(x)) / p
        let z = asin(max(-1, min(1, tx / t3Hypot(tx, ty, tz))))
        legL.rotation = T3Vec(x, 0, z)
        shinL.rotation = T3Vec(knee, 0, 0)
        if let body { body.levelFoot(body.L) }
    }

    @discardableResult
    func walk(_ cadence: Double, _ carry: Double = 0, _ side: Double = 1) -> Double { bobbing {
        let s = sin(cadence)
        let c = cos(cadence)
        legL.rotation = T3Vec(0.5 * s, 0, 0)
        legR.rotation = T3Vec(-0.5 * s, 0, 0)
        armL.rotation = T3Vec(-0.35 * s, 0, -0.06)
        armR.rotation = T3Vec(0.35 * s, 0, 0.06)
        let hold = side > 0 ? armR : armL
        hold.rotation = T3Vec(hold.rotation.x * (1 - carry) - 0.1 * carry, 0, side * (0.06 + 0.22 * carry))
        bend(0.1 + max(0, -c) * 0.55,
             0.1 + max(0, c) * 0.55,
             -0.25 + (side < 0 ? 0.2 * carry : 0),
             -0.25 + (side > 0 ? 0.2 * carry : 0))
        chest.rotation = T3Vec(0, 0, 0)
        group.rotation = T3Vec(-0.05 * tip, 0, 0)
        group.position = T3Vec(0, 0, 0)
        group.setScalar(1)
        return abs(s) * 0.06
    } }

    func stand(_ t: Double, _ o: PersonStand = PersonStand()) { posing {
        let s = t * 0.9 + o.phase
        let shift = sin(s * 0.6)
        let side = o.side
        legL.rotation = T3Vec(0, 0, -0.06)
        legR.rotation = T3Vec(0, 0, 0.06)
        let hk = 1 - o.hands
        let free = side > 0 ? armL : armR
        let held = side > 0 ? armR : armL
        free.rotation = T3Vec(0.08 * sin(s * 1.1) * hk, 0, -side * 0.08)
        held.rotation = T3Vec(-0.15 * o.hold, 0, side * (0.08 + 0.3 * o.hold))
        if o.cheer > 0 { free.rotation = T3Vec(-2.7 * o.cheer, 0, -side * (0.08 + 0.25 * o.cheer)) }
        if o.hands > 0 {
            armL.rotation = T3Vec(-2.5 * o.hands, 0, -0.55 * o.hands)
            armR.rotation = T3Vec(-2.5 * o.hands, 0, 0.55 * o.hands)
        }
        bend(0.06 + max(0, shift) * 0.2,
             0.06 + max(0, -shift) * 0.2,
             -0.15 - 1.9 * o.hands - (side < 0 ? 0.35 * o.hold : 0) - (side < 0 ? 0.3 * o.cheer : 0),
             -0.15 - 1.9 * o.hands - (side > 0 ? 0.35 * o.hold : 0) - (side > 0 ? 0.3 * o.cheer : 0))
        chest.rotation = T3Vec(0.04 * o.hands, 0, 0)
        group.rotation = T3Vec(0, 0, 0.03 * shift)
        group.position = T3Vec(0, -0.02 * abs(shift), 0)
        group.setScalar(1)
    } }

    func tumble(_ t: Double, _ limp: Double = 0) { posing(loose: true) {
        let live = 1 - limp
        let mill = sin(t * 15)
        let pedal = sin(t * 17)
        let pump = cos(t * 17)
        legL.rotation = T3Vec(1.1 * pedal * live, 0, -0.35 - 0.25 * limp)
        legR.rotation = T3Vec(-1.1 * pedal * live, 0, 0.35 + 0.25 * limp)
        armL.rotation = T3Vec(2.6 * mill * live, 0, -0.5 - 2.3 * limp)
        armR.rotation = T3Vec(-2.6 * mill * live, 0, 0.5 + 2.3 * limp)
        bend((0.75 + 0.6 * pump) * live + 0.15 * limp,
             (0.75 - 0.6 * pump) * live + 0.15 * limp,
             -0.6 * live,
             -0.6 * live)
        group.rotation = T3Vec(0, 0, 0)
        group.position = T3Vec(0, 0, 0)
        group.setScalar(1)
    } }

    /// The dive out of the taxi's way (game/scatter.js): "fly", "down", then "rise".
    /// Dancing on the spot, for the mirror ball going past (Disco.swift): two beats a second, one arm
    /// thrown up across the body and then the other, the hips going the other way, and a spin every
    /// eighth beat.
    func dance(_ t: Double) { posing {
        let beat = t * 2
        let bar = beat.rounded(.down)
        let k = beat - bar
        let hit = sin(min(1, k * 2.4) * Double.pi / 2)
        let s: Double = bar.truncatingRemainder(dividingBy: 2) != 0 ? 1 : -1
        armL.rotation = T3Vec(s < 0 ? -2.75 * hit : -0.35, 0, -0.35 - (s < 0 ? 0.3 : 0.55))
        armR.rotation = T3Vec(s > 0 ? -2.75 * hit : -0.35, 0, 0.35 + (s > 0 ? 0.3 : 0.55))
        let dip = sin(k * Double.pi)
        legL.rotation = T3Vec(-0.35 * dip, 0, -0.16 - 0.1 * s)
        legR.rotation = T3Vec(-0.35 * dip, 0, 0.16 - 0.1 * s)
        bend(0.65 * dip, 0.65 * dip, -0.2, -0.2)
        chest.rotation = T3Vec(0, 0.35 * s * hit, 0.2 * s * hit)
        let spin = bar.truncatingRemainder(dividingBy: 8) == 7 ? k * k * (3 - 2 * k) * Double.pi * 2 : 0
        group.rotation = T3Vec(0, 0.3 * s * hit + spin, 0)
        group.position = T3Vec(0.09 * s * hit, 0.12 * abs(sin(k * Double.pi)), 0)
        group.setScalar(1)
        hang()
    } }

    func dive(_ phase: String, _ k: Double = 0) { posing(loose: true) {
        let e = { (t: Double) in t * t * (3 - 2 * t) }
        var pitch: Double, arms: Double, thighs: Double, lift: Double
        var knees = 0.15
        var shift = 0.0
        if phase == "fly" {
            let ek = e(min(1, k))
            pitch = DIVE_PITCH * ek
            arms = -2.9 * min(1, k * 2.2)
            thighs = 0.35 * ek
            lift = DIVE_HOP * sin(Double.pi * min(1, k)) + DIVE_LIE_Y * ek
        } else if phase == "down" {
            pitch = DIVE_PITCH
            arms = -2.9
            thighs = 0.35 + 0.25 * sin(k * 14) * max(0, 1 - k * 2.5)
            lift = DIVE_LIE_Y
        } else {
            let ek = e(min(1, k))
            pitch = DIVE_PITCH * (1 - ek)
            arms = -2.9 + 1.5 * min(1, k * 3) + 1.4 * ek
            thighs = 0.35 * (1 - ek) - 0.9 * sin(Double.pi * ek)
            knees = 0.15 + 1.6 * sin(Double.pi * ek)
            lift = DIVE_LIE_Y * (1 - ek)
            shift = DIVE_HIP * (sin(DIVE_PITCH) - sin(pitch))
        }
        legL.rotation = T3Vec(thighs, 0, -0.08)
        legR.rotation = T3Vec(thighs, 0, 0.08)
        armL.rotation = T3Vec(arms, 0, -0.18)
        armR.rotation = T3Vec(arms, 0, 0.18)
        bend(knees, knees, -0.1, -0.1)
        chest.rotation = T3Vec(0, 0, 0)
        group.rotation = T3Vec(pitch, 0, 0)
        group.position = T3Vec(0, lift, shift)
        group.setScalar(1)
        hang()
    } }
}
