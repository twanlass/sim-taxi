import Foundation
import simd

// Where the shop's bolt-on parts stand on the taxi and how they move on it: geometry/taxi.js
// `buildUpgrades` (the glove, the magnet, the ejector seat, the rocket engine, the goose, the mirror ball, the hats) and the
// numbers it reads off geometry/{boxingglove,magnet,ejectorseat,jetengine,rooftoys,flex}.js. The meshes are the
// kit's; this is the pose alone, with no kit in it, so tools/partstrace builds it and traces it against
// the web's. `PartsMesh.swift` copies it onto the nodes. Car-local throughout, before TAXI_SCALE.
// The ram bar, the hot rod's motor, the chrome wheels and the paint are TaxiParts.swift's.

/// geometry/boxingglove.js `GLOVE`.
enum GLOVE {
    static let mountX = 1.76, y = 1.34, rest = 0.42, pastBar = 0.2, reach = 3.05, drop = 0.3, depth = 1.32
    static let cocked = (x: 0.02, y: 0.72, tilt: 0.55)
    static let cockedAtBar = (x: 0.58, y: 0.5, tilt: 0.75)
}
/// `LEAVE`: the way the coil leaves the plate, radians up.
let GLOVE_LEAVE = -0.32
private let COIL_TURNS = 6.0, COIL_WIRE_R = 0.045
/// `coilSqueeze`: how flat the wire has to go for the turns to fit in `length` of coil.
func coilSqueeze(_ length: Double) -> Double { min(1, length / (COIL_TURNS * COIL_WIRE_R * 2)) }

/// geometry/magnet.js `MAGNET`, `MAGNET_FOOT`, `MAGNET_TIP`, `ZAP_SHAPES`.
enum MAGNET {
    static let x = -1.36, y = 1.96, lift = 0.7, length = 1.32, half = 0.5
    static let foot = V3(x, y, 0)
    static let tip = V3(x - cos(lift) * length, y + sin(lift) * length, 0)
    static let zapShapes = 8
}
/// geometry/ejectorseat.js `SEAT`, `SEAT_COIL`.
enum SEAT { static let x = -1.46, y = 1.535, rest = 0.3, hipX = 0.02, hipY = 0.42, top = 1.08, coilFrom = 0.07 }
/// geometry/jetengine.js `JET`: the engine's own origin, and how far back the nozzle ends.
enum JET { static let x = -1.3, y = 1.72, tail = 0.96 }
private let SEAT_TURNS = 5.0, SEAT_WIRE_R = 0.045
/// `seatSqueeze`: how flat the wire has to go for the turns to fit in `length` of coil.
func seatSqueeze(_ length: Double) -> Double { min(1, length / (SEAT_TURNS * SEAT_WIRE_R * 2)) }
/// geometry/oilcan.js `OIL`, `OIL_HINGE` and `OIL_TIP`: the edge the can on the back bumper tips over, how far it goes,
/// and where the oil leaves its cap once it is over.
enum OIL {
    static let x = -1.99, y = 0.51, open = 1.95
    private static let size = 0.24, deep = (1.15 + 0.18) * size, up = (2.5 / 2 + 0.34 / 2) * 2 * size + 0.42 * size
    static let hinge = V3(x - deep, y, 0)
    static let tip = V3(hinge.x + deep / 2 * cos(open) - up * sin(open), y + deep / 2 * sin(open) + up * cos(open), 0.56 * size)
}
/// geometry/rooftoys.js `GOOSE`, `DISCO`, `DISCO_R`, and the two spots on the roof.
enum GOOSE { static let size = 1.25, neckX = 0.2, neckY = 0.5, rest = 0.68, leave = 0.5, head = 0.15, jawX = 0.13, jawY = -0.055 }
let DISCO_R = 0.46
enum DISCO { static let x = -0.56, tilt = 0.5, up = 0.2 + DISCO_R }
let ROOF_BACK = -0.42, ROOF_FRONT = 0.2
/// Where they stand with the ejector seat's back at the edge of the roof.
enum BY_SEAT { static let goose = -0.12, disco = -0.22, tilt = 0.0 }
/// geometry/taxi.js `TAXI_ROOF_Y`, `BODY_TOP` and `damage.hoodX`, on the street taxi (streettaxi.js).
let TAXI_ROOF_Y = 2.122
private let HOOD_TOP = 1.5, HOOD_X = 0.86

/// geometry/flex.js: a cubic to lay a round thing along, and the thing itself.
struct FlexCurve {
    var a = V3(0, 0, 0), b = V3(0, 0, 0), c = V3(0, 0, 0), d = V3(0, 0, 0)
    /// Which way a flat thing's width lies, where the curve may cross the car's z.
    var across: V3? = nil
}
/// `flexible(geometry, along, mid)` and `flexTo`. `u` is how far along the curve each vertex belongs, `off`
/// where it is about the axis there.
struct Flexible {
    let u: [Double], off: [V3], facing: [V3]
    init(positions: [Float], normals: [Float], along: (Int) -> Double, mid: (Double) -> Double) {
        let n = positions.count / 3
        u = (0..<n).map(along)
        let us = u
        off = (0..<n).map { V3(Double(positions[$0 * 3]) - mid(us[$0]), Double(positions[$0 * 3 + 1]), Double(positions[$0 * 3 + 2])) }
        facing = normals.count == positions.count
            ? (0..<n).map { V3(Double(normals[$0 * 3]), Double(normals[$0 * 3 + 1]), Double(normals[$0 * 3 + 2])) } : []
    }
    /// Lay it along `curve`. `wide(u)` is how thick it is there, times its own; `deep` squeezes it along the curve.
    func laid(_ curve: FlexCurve, wide: ((Double) -> Double)? = nil, deep: Double = 1) -> (positions: [Float], normals: [Float]) {
        var positions = [Float](repeating: 0, count: u.count * 3)
        var normals = [Float](repeating: 0, count: facing.isEmpty ? 0 : u.count * 3)
        var last = -1.0, k = 1.0
        var P = V3(0, 0, 0), T = V3(1, 0, 0), N = V3(0, 1, 0), B = V3(0, 0, 1)
        let (a, b, c, d) = (curve.a, curve.b, curve.c, curve.d)
        for i in 0..<u.count {
            if u[i] != last {
                last = u[i]
                let t = last, s = 1 - t
                P = a * (s * s * s) + b * (3 * s * s * t)
                P += c * (3 * s * t * t) + d * (t * t * t)
                T = a * (-s * s) + b * (s * s - 2 * s * t)
                T += c * (2 * s * t - t * t) + d * (t * t)
                T = v3Normalize(T)
                if let across = curve.across {
                    let lean = T.x * across.x + T.y * across.y + T.z * across.z
                    N = v3Normalize(across - T * lean)
                    B = v3Cross(T, N)
                } else {
                    // Sideways is measured off the car's own z, which none of them ever points along.
                    B = v3Normalize(V3(0, 0, 1) - T * T.z)
                    N = v3Cross(B, T)
                }
                k = wide?(t) ?? 1
            }
            let o = off[i]
            let p = P + T * (o.x * deep) + N * (o.y * k) + B * (o.z * k)
            positions[i * 3] = Float(p.x); positions[i * 3 + 1] = Float(p.y); positions[i * 3 + 2] = Float(p.z)
            if facing.isEmpty { continue }
            let f = facing[i]
            let n = T * f.x + N * f.y + B * f.z
            normals[i * 3] = Float(n.x); normals[i * 3 + 1] = Float(n.y); normals[i * 3 + 2] = Float(n.z)
        }
        return (positions, normals)
    }
}

/// The glove's coil, straight as geometry/boxingglove.js builds it: which ring of the tube each corner of
/// its triangles came from (84 rings of 6 sides).
func gloveCoil(_ positions: [Float], _ normals: [Float]) -> Flexible {
    Flexible(positions: positions, normals: normals,
             along: { Double($0 / 36 + ([0, 2, 5].contains($0 % 6) ? 0 : 1)) / 84 }, mid: { $0 * GLOVE.rest })
}
/// The seat's coil, straight as geometry/ejectorseat.js builds it (80 rings of 6 sides).
func seatCoil(_ positions: [Float], _ normals: [Float]) -> Flexible {
    Flexible(positions: positions, normals: normals,
             along: { Double($0 / 36 + ([0, 2, 5].contains($0 % 6) ? 0 : 1)) / 80 }, mid: { $0 })
}
/// The goose's neck, straight as geometry/rooftoys.js builds it. The body is in the same skin, first, and
/// stays where it is.
func gooseNeckTube(_ positions: [Float], _ normals: [Float]) -> Flexible {
    Flexible(positions: positions, normals: normals,
             along: { $0 < 6 * 22 * 14 ? 0 : max(0, Double(positions[$0 * 3]) / GOOSE.rest) }, mid: { $0 * GOOSE.rest })
}

/// How the glove hangs off its spring this frame (`glove.hang()`).
struct GloveHang { var sway = 0.0, nod = 0.0, push = 0.0, aim = 0.0, cock = 0.0 }
/// `poseGoose({ yaw, pitch, neck, jaw, level, head })`.
struct GoosePose { var yaw = 0.0, pitch = 1.25, neck = GOOSE.rest, jaw = 0.0, level = 1.0, head = 1.0 }
/// The rocket engine this frame (Jet.swift): radians back on its bolts, units up off its place, and its fire.
struct JetPose: Equatable { var lean = 0.0, lift = 0.0, flame = JetFlame() }

/// `poseOil({ tip, pour, t })`: the can over and the stream down, 0 to 1 each.
struct OilPose { var tip = 0.0, pour = 0.0, t = 0.0 }

final class PartsRig {
    /// The parts on the taxi, a level each.
    var fitted: [String: Int] = [:] {
        didSet {
            // `set(parts)` ends by placing the glove and standing the goose easy.
            if !oldValue.keys.contains("goose"), has("goose") { goose = GoosePose() }
            if !has("oil") { oil = OilPose() }
        }
    }
    func has(_ id: String) -> Bool { (fitted[id] ?? 0) > 0 }
    /// How the trunk lid has what is bolted to it, in the car's own space (`TaxiDamageRig.trunkLoad`): swung up
    /// with a sprung lid, or thrown. `shown` false once a thrown one is gone.
    var load: () -> (position: V3, quaternion: Q4, scale: Double, shown: Bool) = { (V3(0, 0, 0), identityQ, 1, true) }
    /// The last thing a hit took off the trunk (PartLoss.swift). It works no more, so `fitted` is without it,
    /// and is drawn until it has landed; and again by the replay, whose tape has the load.
    var torn: String? = nil
    func drawn(_ id: String) -> Bool { has(id) || (torn == id && load().shown) }
    private func onLid(_ v: V3) -> V3 { let l = load(); return applyQuaternion(v * l.scale, l.quaternion) + l.position }
    /// The drawn taxi's transform (`taxiGroup.position` / `.quaternion`; its scale is TAXI_SCALE).
    let pose: () -> (position: V3, quaternion: Q4)

    init(pose: @escaping () -> (position: V3, quaternion: Q4)) { self.pose = pose }

    var world: M4 { let p = pose(); return compose(p.position, p.quaternion, V3(repeating: TAXI_SCALE)) }
    func toWorld(_ v: V3) -> V3 { v3ApplyMatrix4(v, world) }

    // --- The boxing glove ---
    var gloveOut = 0.0
    var hang = GloveHang()
    /// The sprung hood's angle: the plate is the hood's, so it goes up with it (`damage.onHood`).
    var hood = 0.0
    /// Out and showing: put away (a stretch under -0.5) while a cut scene has the car, all but its plate.
    var gloveShown: Bool { has("glove") && gloveOut > -0.5 }
    /// The seat's own place off the glove's mount, and the plate's off the seat.
    static let gloveSeat = V3(HOOD_X - GLOVE.mountX, HOOD_TOP - GLOVE.y, 0)
    static let glovePlate = V3(-HOOD_X, -HOOD_TOP, 0)
    /// `placeGlove`: the coil's curve and squeeze, and where the fist is, all off the glove's mount.
    func placeGlove() -> (coil: FlexCurve, deep: Double, fist: V3, turn: Q4) {
        let cock = hang.cock
        let bar = has("bar")
        let out = max(0, gloveOut)
        let rest = GLOVE.rest + (bar ? GLOVE.pastBar : 0)
        let len = max(0.12, rest + hang.push + (GLOVE.reach - rest) * gloveOut)
        // Where the coil starts, and which way: the collar's, wherever the hood has taken it.
        let seat = PartsRig.gloveSeat
        let a = applyQuaternion(V3(0.05, -0.01, 0) - seat, quatEuler(0, 0, hood)) + seat
        let leave = GLOVE_LEAVE + hood
        // The fist, loose on the end: turned to what it is punching, swung and nodded by the drive.
        let back = bar ? GLOVE.cockedAtBar : GLOVE.cocked
        let swing = hang.sway * 1.25 - hang.aim * min(1, out * 3)
        let dip = hang.nod * 1.25 - 0.1 * out + back.tilt * cock
        let turn = quatEuler(0, swing, dip, "YZX")
        let ahead = applyQuaternion(V3(1, 0, 0), turn)
        var d = ahead * len
        d.y -= (bar ? 0.08 : 0.05) + (GLOVE.drop - 0.1) * out
        // Cocked, it is hauled up and back; and with the hood up, it is dragged half way after it.
        d.x += (back.x - d.x) * cock + a.x * 0.5
        d.y += (back.y - d.y) * cock + a.y * 0.5
        d.z -= d.z * cock
        let far = v3Length(d - a)
        let first = max(0.36 * far, bar ? 0.3 : 0, 0.55 * min(1, cock * 2))
        let b = V3(cos(leave), sin(leave), 0) * first + a
        let c = ahead * -max(0.1, 0.36 * far) + d
        return (FlexCurve(a: a, b: b, c: c, d: d), coilSqueeze(far), d, turn)
    }

    // --- The rider magnet, rocking on its bolts ---
    private(set) var magnetTurn = identityQ
    private(set) var magnetScale = V3(1, 1, 1)
    /// `rockMagnet(tilt, sway, squash)`: radians back and to the right, and how squashed along its prongs.
    func rockMagnet(_ tilt: Double, _ sway: Double, _ squash: Double = 1) {
        magnetTurn = quatEuler(sway, 0, tilt)
        magnetScale = V3(1 + (1 - squash) * 0.5, squash, 1 + (1 - squash) * 0.5)
    }
    /// A point in the magnet's frame (car-local at rest) to the world, and the frame's turn there.
    func magnetToWorld(_ v: V3) -> V3 {
        toWorld(onLid(applyQuaternion((v - MAGNET.foot) * magnetScale, magnetTurn) + MAGNET.foot))
    }
    var magnetQuaternion: Q4 { multiplyQuaternions(multiplyQuaternions(pose().quaternion, load().quaternion), magnetTurn) }
    /// The magnet's frame on the drawn taxi, and its mount's.
    func placeMagnet() -> (position: V3, turn: Q4, scale: V3) {
        let l = load()
        return (onLid(MAGNET.foot), multiplyQuaternions(l.quaternion, magnetTurn), magnetScale * l.scale)
    }

    // --- The ejector seat on its spring ---
    /// `setSeat`: units up off its rest, radians back and to the right, and 0..1 of a rider under the hat.
    var seat = (up: 0.0, lean: 0.0, sway: 0.0, hat: 0.0)
    static let seatRoot = V3(SEAT.x, SEAT.y, 0)
    /// It faces off the back of the car, so its whole frame is turned round.
    static let seatRound = quatEuler(0, Double.pi, 0)
    /// `placeSeat`: the seat off its plate and how it is turned, and the coil's curve and squeeze.
    func placeSeat() -> (position: V3, turn: Q4, coil: FlexCurve, deep: Double) {
        let h = SEAT.rest + seat.up
        let d = V3(-sin(seat.lean) * h * 0.6, h, sin(seat.sway) * h * 0.6)
        let turn = quatEuler(seat.sway, 0, seat.lean)
        let a = V3(0, SEAT.coilFrom, 0)
        let far = v3Length(d - a)
        let c = applyQuaternion(V3(0, -far * 0.4, 0), turn) + d
        return (d, turn, FlexCurve(a: a, b: V3(0, SEAT.coilFrom + far * 0.4, 0), c: c, d: d), seatSqueeze(far))
    }
    /// A point in the seat's frame to the world, and the frame's turn there.
    func seatToWorld(_ v: V3) -> (at: V3, turn: Q4) {
        let s = placeSeat()
        let at = applyQuaternion(applyQuaternion(v, s.turn) + s.position, PartsRig.seatRound) + PartsRig.seatRoot
        let lid = multiplyQuaternions(pose().quaternion, load().quaternion)
        return (toWorld(onLid(at)), multiplyQuaternions(multiplyQuaternions(lid, PartsRig.seatRound), s.turn))
    }
    /// The lid's turn and lift, inside the seat's own root, for the things that hang there: the root itself is
    /// the garage's to drop onto the car (GarageRoom.swift).
    func onSeatRoot(_ v: V3, _ turn: Q4 = identityQ) -> (position: V3, turn: Q4) {
        let round = PartsRig.seatRound, back = Q4(-round.x, -round.y, -round.z, round.w)
        let at = onLid(applyQuaternion(v, round) + PartsRig.seatRoot) - PartsRig.seatRoot
        return (applyQuaternion(at, back),
                multiplyQuaternions(multiplyQuaternions(multiplyQuaternions(back, load().quaternion), round), turn))
    }
    /// A shop hat in the seat's frame: hung on the headrest, or on the head of whoever is sitting there.
    var seatHat: V3 { V3(-0.3 + 0.32 * seat.hat, SEAT.top - 0.12 + 0.6 * seat.hat, 0) }

    // --- The dog ---
    var dog = dogIdle(0)
    /// `placeDog`: the ears' curves off their own roots, left and right. On the ejector seat the hat faces off
    /// the back of the car, so its left ear is the car's right.
    func dogEars() -> [FlexCurve] {
        let round = has("eject") && !has("goose") && !has("disco")
        return [0, 1].map { n in earCurve(n == 1 ? 1 : -1, dog.ears[round ? 1 - n : n], way: round ? -1 : 1) }
    }
    /// The tongue's, or nil while it is in: the glove is bolted to the same lip.
    func dogTongue() -> FlexCurve? {
        if !has("dog") || has("glove") || dog.tongue.out <= 0.02 { return nil }
        return tongueCurve(dog.tongue, bar: has("bar"), engine: has("engine") && !has("jet"), hood: hood)
    }

    // --- The rocket engine ---
    var jet = JetPose()
    /// What its fire burns in, outermost first: the Loco plume's colors, which go up a drift chain. The tape has the plume's.
    var fireInk: () -> [V3]? = { nil }
    /// The frame it shakes in, on the drawn taxi.
    func placeJet() -> (position: V3, turn: Q4, scale: Double) {
        let l = load()
        return (onLid(V3(JET.x, JET.y + jet.lift, 0)), multiplyQuaternions(l.quaternion, quatEuler(0, 0, jet.lean)), l.scale)
    }

    // --- The oil slick, over the back bumper ---
    var oil = OilPose()
    /// `poseOil`: the can's turn about its hinge, and the stream's scale (nil: none).
    func placeOil() -> (can: Double, stream: V3?) {
        // Glugs, and trails back as it falls.
        let fat = 1 + 0.28 * sin(oil.t * 34)
        return (OIL.open * oil.tip + 0.05 * oil.pour * sin(oil.t * 41),
                has("oil") && oil.pour > 0 ? V3(fat, OIL.tip.y * oil.pour, fat) : nil)
    }

    // --- The mohawk ---
    var crest = crestIdle(0)
    /// On the ejector seat the hat faces off the back of the car, and the wind comes from behind it.
    var crestWay: Double { has("eject") && !has("goose") && !has("disco") ? -1 : 1 }

    // --- The fez's tassel ---
    var tassel = fezIdle(0)
    // --- The sombrero's balls ---
    var bobbles = BOBBLES_STILL

    // --- The goose ---
    var goose = GoosePose()
    var gooseRoot: V3 { V3(has("eject") ? BY_SEAT.goose : ROOF_BACK, TAXI_ROOF_Y, 0) }
    /// Its head: where it is off the neck's root, and how it is turned.
    func gooseHead() -> (position: V3, look: Double, scale: Double) {
        (V3(cos(goose.pitch) * goose.neck, sin(goose.pitch) * goose.neck, 0), (1 - goose.level) * goose.pitch, goose.head)
    }
    /// The neck's curve, and what it swells by along it.
    func gooseNeck() -> (curve: FlexCurve, wide: (Double) -> Double) {
        // An S standing easy, forward out of the chest and up into the back of the head; straight, at full reach.
        let (at, look, head) = gooseHead()
        let into = look + 1.75 * goose.level
        let b = V3(cos(GOOSE.leave), sin(GOOSE.leave), 0) * min(0.32, goose.neck * 0.42)
        let chin = V3(cos(look - 0.6 * goose.level), sin(look - 0.6 * goose.level), 0)
        let d = at + chin * (-0.05 * head)
        let c = V3(cos(into), sin(into), 0) * (-goose.neck * 0.4) + d
        // The end of it swells with the head.
        return (FlexCurve(a: V3(0, 0, 0), b: b, c: c, d: d), { u in 1 + (head - 1) * 0.85 * u * u * u })
    }
    /// The bill in the world and the way it points (main.js `updateSquawk`).
    func gooseBill() -> (at: V3, way: V3) {
        let (at, look, scale) = gooseHead()
        let bird = quatEuler(0, goose.yaw, 0)
        let q = multiplyQuaternions(bird, quatEuler(0, 0, look))
        let root = gooseRoot
        let neck = V3(GOOSE.neckX, GOOSE.neckY, 0)
        let tip = applyQuaternion(V3(0.5, -0.05, 0) * scale, quatEuler(0, 0, look)) + at + neck
        let p = pose()
        return (toWorld(applyQuaternion(tip * GOOSE.size, bird) + root),
                applyQuaternion(V3(1, 0, 0), multiplyQuaternions(p.quaternion, q)))
    }

    // --- The fake siren ---
    /// 0 out to 1 lit, and the beams: how far round they are, and how long.
    var beacon = (lamp: 0.0, turn: 0.0, level: 0.0)
    /// How high each hat stands over its brim in the middle (geometry/taxi.js `crownOf`), where the light goes.
    static let CROWN: [String: Double] = ["sombrero": 0.97, "beanie": 1.4113, "cowboy": 0.7795, "dog": 0.6932, "fez": 0.955, "burger": 1.0265]
    /// The hat it stands on: the one on the bare roof. On a passenger's head it is out of the light's way.
    var beaconHat: String? { has("siren") && !has("eject") && !beaconBeside ? HAT_IDS.first { has($0) } : nil }
    /// What a hat on the roof stands on: the roof, or the clamps of the ski rack (geometry/skirack.js `SKIS.over`).
    var hatFloor: Double { has("skis") ? 0.35 : 0.02 }
    /// With a goose or a mirror ball on the roof it is a smaller light over the driver's door (geometry/roofsiren.js `BEACON_BESIDE`).
    /// So it is with the ski rack, on the far side from the skis, until a hat covers the roof.
    var beaconBeside: Bool { has("siren") && (has("goose") || has("disco") || (has("skis") && (has("eject") || !HAT_IDS.contains { has($0) }))) }
    var beaconSize: Double { beaconBeside ? 0.68 : beaconHat == "mohawk" ? 0.62 : 1 }
    var beaconRoot: V3 {
        if beaconBeside { return V3(-0.1, TAXI_ROOF_Y, has("skis") ? 0.56 : -0.56) }
        // On the shaved side of the head, clear of the hair (`BEACON_ON_MOHAWK`).
        if beaconHat == "mohawk" { return V3((ROOF_FRONT + ROOF_BACK) / 2, TAXI_ROOF_Y + hatFloor - 0.02 + 0.52, -0.36) }
        if let hat = beaconHat { return V3((ROOF_FRONT + ROOF_BACK) / 2, TAXI_ROOF_Y + (PartsRig.CROWN[hat] ?? 0.5) + hatFloor - 0.05, 0) }
        return V3(has("eject") ? BY_SEAT.goose : ROOF_BACK, TAXI_ROOF_Y, 0)
    }

    /// main.js `updateSlobber`: where the dog's slobber comes from, or nil with no tongue out.
    func drool(_ taxi: Car, _ push: Dog.Push) -> Slobber.From? {
        guard !taxi.staged, !taxi.crashed, let tongue = dogTongue() else { return nil }
        let at = toWorld(tongue.d)
        return Slobber.From(at: at, right: V3(sin(taxi.yaw), 0, cos(taxi.yaw)),
                            carry: V3(cos(taxi.yaw) * taxi.v, 0, -sin(taxi.yaw) * taxi.v),
                            floor: ROAD_Y + deckHeightAt(at.x, at.z).y, push: push)
    }

    // --- The mirror ball ---
    var discoSpin = 0.0
    var discoRoot: V3 { V3(has("eject") ? BY_SEAT.disco : DISCO.x, TAXI_ROOF_Y, 0) }
    var discoTurn: Q4 { quatEuler(0, 0, has("eject") ? BY_SEAT.tilt : DISCO.tilt) }
    func discoBall() -> V3 {
        toWorld(applyQuaternion(V3(0, DISCO.up, 0), discoTurn) + discoRoot)
    }
}
