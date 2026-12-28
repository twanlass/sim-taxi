import Foundation
import simd

// The garage's four bolt-on parts as the street draws them: geometry/taxi.js `buildUpgrades`, and
// the paint of geometry/taxiparts.js `createChameleon`. What they do to the driving is
// Game/Upgrades.swift's.
//
// The kit holds the meshes, hidden, with their fitted geometry (tools/kit.mjs fits them once before
// the dump): `taxi-part-bar`, `taxi-part-motor`, the four `taxi-part-wheel-*` and the hood with a
// hole for the motor (`taxi-bonnet-cut`). Two things the web does to a geometry are done here by
// rewriting the kit's own copy of it (`TaxiPatch`, handed to the renderer as the depot's door curtain
// is): the stock wheels the garage's replace are folded down to a point, where the web cuts the draw
// range short, and the chameleon paint rewrites the yellow vertices' colours. The kit writes a
// geometry once however many meshes share it, so the outline's mask and a clip's stand-in (a clone
// of the taxi) change with it.

/// Which parts are on (the web's `setParts({ bar, engine, tyres, cham })`; each is there or not).
struct TaxiFit: Equatable {
    var bar = false, engine = false, jet = false, tyres = false, monster = false, cham = false
    /// What is fitted, by its id.
    init(_ has: (String) -> Bool = { _ in false }) {
        bar = has("bar"); engine = has("engine"); jet = has("jet"); tyres = has("tyres"); monster = has("monster"); cham = has("cham")
    }
    /// The hot rod motor is up through the hood: with the rocket on the trunk the hood is shut, and red.
    var motor: Bool { engine && !jet }
    /// How far the monster wheels stand the car up, in its own units (geometry/taxi.js `rideHeight`).
    var ride: Double { monster ? MONSTER.lift : 0 }
    /// The garage's own wheels are on, and the stock ones put away.
    var wheels: Bool { tyres || monster }
}

/// A baked mesh's own vertices, three floats each (`Renderer.bakedMesh`).
struct BakedMesh {
    var positions: [Float], normals: [Float], colors: [Float]
}

/// A baked mesh of the taxi's whose positions, normals or colours are rewritten: nil leaves them be.
struct TaxiPatch {
    let name: String
    var positions: [Float]? = nil
    var normals: [Float]? = nil
    var colors: [Float]? = nil
    var version = 0
}

/// geometry/taxiparts.js `createChameleon`: paint that changes colour with the car's heading.
final class Chameleon {
    /// The sets it comes in, a new one every shift (`setCoat`). Four stops each, all well off the taxi's yellow.
    private static let COATS: [[SIMD3<Double>]] = [
        [0x12C79A, 0x2B7BFF, 0x8A3DFF, 0xFF2F9E],
        [0xFF2F9E, 0xFF6A00, 0xD5281F, 0x8A3DFF],
        [0x12C79A, 0x5CF08B, 0x2B7BFF, 0x4FC3FF],
        [0x8A3DFF, 0xFF5FC4, 0x2B7BFF, 0xFF2F9E],
        [0xD5281F, 0xFF2F9E, 0xFF6A00, 0xFFC94A],
    ].map { $0.map { CM.color($0) } }
    private var wearing = 0
    private static let ALONG = 0.13, UP = 0.12
    private static let TURN = 1 / Double.pi
    private static let STEP = 0.06

    /// The vertices of one mesh that wear the body's yellow, each with its place in the blend.
    struct Coat { let at: [(index: Int, u: Double)] }
    private(set) var on = false
    private var shown = Double.infinity
    private var heading = 0.0
    /// Moves whenever the colours do.
    private(set) var version = 0

    /// `x`, `y`: where the mesh hangs in the car (a lid's hinge).
    static func coat(_ m: BakedMesh, x: Double = 0, y: Double = 0) -> Coat {
        let body = CrashPalette.taxiBody
        var at: [(Int, Double)] = []
        for i in 0..<(m.colors.count / 3) {
            let r = Double(m.colors[i * 3]), g = Double(m.colors[i * 3 + 1]), b = Double(m.colors[i * 3 + 2])
            if abs(r - body.x) + abs(g - body.y) + abs(b - body.z) < 0.02 {
                // Up-facing panels sit part of a turn round from the flanks, the way a real flip paint splits.
                at.append((i, (Double(m.positions[i * 3]) + x) * ALONG + (Double(m.positions[i * 3 + 1]) + y) * UP
                           + max(0, Double(m.normals[i * 3 + 1])) * 0.16))
            }
        }
        return Coat(at: at)
    }

    func set(_ want: Bool) {
        if want == on { return }
        on = want
        shown = .infinity
        if on { update(heading) } else { version += 1 }
    }

    /// Every frame, with the car's heading. The colours only move once it has turned STEP.
    func update(_ yaw: Double) {
        heading = yaw
        guard on else { return }
        if shown != .infinity, abs(atan2(sin(yaw - shown), cos(yaw - shown))) < Chameleon.STEP { return }
        shown = yaw
        version += 1
    }

    func setCoat(_ n: Int) {
        let count = Chameleon.COATS.count, next = ((n % count) + count) % count
        if next == wearing { return }
        wearing = next
        shown = .infinity
        update(heading)
    }

    /// The paint `u` of the way along the blend at the heading last shown.
    func color(_ u: Double) -> SIMD3<Double> {
        guard on, shown != .infinity else { return CrashPalette.taxiBody }
        func wrap(_ t: Double) -> Double { let m = t.truncatingRemainder(dividingBy: 1); return m < 0 ? m + 1 : m }
        // A half turn is once round the loop, so opposite headings match and there is no seam.
        let stops = Chameleon.COATS[wearing]
        let t = wrap(wrap(shown * Chameleon.TURN) + u) * Double(stops.count)
        let k = Int(t.rounded(.down)) % stops.count
        let a = stops[k], b = stops[(k + 1) % stops.count]
        return a + (b - a) * (t - t.rounded(.down))
    }

    func paint(_ coat: Coat, over colors: [Float]) -> [Float] {
        var out = colors
        for (i, u) in coat.at {
            let c = color(u)
            out[i * 3] = Float(c.x); out[i * 3 + 1] = Float(c.y); out[i * 3 + 2] = Float(c.z)
        }
        return out
    }
}

/// `buildUpgrades` for the player's taxi: the parts shown and hidden on its nodes, the garage's wheels
/// rolling, and the patches for the renderer. A clip's stand-in is only `dress`ed: it shares the
/// geometry, so it has to wear what the player's taxi wears.
final class TaxiPartsRig {
    /// geometry/streettaxi.js: the garage's wheels stand on a bigger radius than the stock ones.
    static let WHEEL_R = 0.6176
    /// No further a frame than just under half a spoke's spacing, or the wheels seem to run backward.
    private static let ROLL_MAX = 0.4 * (Double.pi * 2 / 5)
    private(set) var fit = TaxiFit()
    let paint = Chameleon()

    private let bar: KitNode?, motor: KitNode?
    private let wheels: [KitNode]
    /// The monster wheels, the front pair first, and the axles and coils they show under the car.
    private let monster: [KitNode], monsterFrame: KitNode?
    /// A second set, hidden, for when they burst (Game/TireWear.swift): straight under the taxi, in `monster`'s order.
    private let loose: [KitNode]
    private var roll = 0.0, rearRoll = 0.0
    /// The shell's vertices ahead of its stock rear wheels (`bodyCount`); nil from an older kit.
    private let bodyVertices: Int?

    init(kit: Kit, taxi: KitNode) {
        bar = kit.node("taxi-part-bar", under: taxi)
        motor = kit.node("taxi-part-motor", under: taxi)
        wheels = ["front-left", "front-right", "rear-left", "rear-right"].compactMap { kit.node("taxi-part-wheel-\($0)", under: taxi) }
        // Grafted into the kit at its top (tools/kitgraft.mjs), so hung here on what the web hangs them on:
        // the front pair on the stock wheels, to steer with them. A clone of the taxi carries its own.
        func hang(_ name: String, on parent: KitNode) -> KitNode? {
            kit.node(name, under: taxi) ?? kit.node(name).map { kit.clone($0, under: parent) }
        }
        let corners = ["front-left", "front-right", "rear-left", "rear-right"]
        let fitted: [KitNode] = corners.compactMap { at in
            let steered = at == "front-left" ? "taxi-wheel-left" : at == "front-right" ? "taxi-wheel-right" : nil
            return hang("taxi-part-monster-\(at)", on: steered.flatMap { kit.node($0, under: taxi) } ?? taxi)
        }
        monster = fitted
        loose = fitted.count < 4 ? [] : corners.indices.map { k in
            let name = "taxi-part-monster-loose-\(corners[k])"
            let n = kit.node(name, under: taxi) ?? kit.clone(fitted[k], under: taxi, named: name)
            n.visible = false
            return n
        }
        monsterFrame = hang("taxi-part-monster-frame", on: taxi)
        if monster.count != 4 || monsterFrame == nil { print("[native] taxi: the kit lacks the monster wheels: graft them") }
        bodyVertices = kit.node("taxi-shell", under: taxi)?.bodyVertices
        if bar == nil || motor == nil || wheels.count != 4 || bodyVertices == nil {
            print("[native] taxi: the kit lacks the garage's parts: re-bake it")
        }
    }

    /// `upgrades.set(parts)`. The bumper that gives way to the bar and the hood the motor comes through
    /// are the damage rig's (`TaxiDamageRig.fit`), which writes both every frame.
    func set(_ parts: TaxiFit) {
        func show(_ n: KitNode?, _ on: Bool) { n?.visible = on; n?.scale = SIMD3(repeating: on ? 1 : 0) }
        show(bar, parts.bar)
        show(motor, parts.motor)
        for w in wheels { show(w, parts.tyres) }
        for w in monster { show(w, parts.monster) }
        show(monsterFrame, parts.monster)
        fit = parts
        stockWheels()
        paint.set(parts.cham)
    }

    /// The stock wheels, unless the garage's are showing. Read off the nodes, because the reel calls it too: a
    /// clip from before the wheels were bought has the garage's hidden, and wants the old ones back.
    func stockWheels() {
        let gone = (wheels + monster).contains { $0.visible }
        if gone != stockGone { stockGone = gone; wheelsVersion += 1 }
    }

    /// About each wheel's own axle, inside whatever steering its parent is doing. The stock wheels are
    /// left alone: they are the same all the way round, so a roll would not show.
    /// `rear` is the back pair's own distance, for a burnout.
    func roll(_ dist: Double, rear: Double? = nil) {
        guard fit.wheels else { return }
        let r = fit.monster ? MONSTER.r : TaxiPartsRig.WHEEL_R
        func step(_ d: Double) -> Double { max(-TaxiPartsRig.ROLL_MAX, min(TaxiPartsRig.ROLL_MAX, d / (r * TAXI_SCALE))) }
        roll -= step(dist)
        rearRoll -= step(rear ?? dist)
        // Front pair first (`init`).
        for (n, w) in (fit.monster ? monster : wheels).enumerated() { w.setEuler(0, 0, n < 2 ? roll : rearRoll) }
    }

    /// What Game/TireWear.swift moves: the fitted set bent on its hubs, and the loose one in the air. `taxi`: the
    /// node they are all under.
    func tires(kit: Kit) -> TireWear.Wheels {
        func at(_ front: Bool, _ side: Double) -> Int { (front ? 0 : 2) + (side < 0 ? 0 : 1) }
        return TireWear.Wheels(
            shown: { [unowned self] in monster.contains { $0.visible } },
            turn: { [unowned self] front in front ? roll : rearRoll },
            bend: { [unowned self] front, side, x, y, wide in
                guard !monster.isEmpty else { return }
                let w = monster[at(front, side)]
                w.setEuler(x, y, front ? roll : rearRoll)
                w.scale = SIMD3(1, 1, Float(wide))
            },
            pose: { [unowned self] front, side in
                guard !monster.isEmpty else { return (V3(0, 0, 0), Q4(0, 0, 0, 1)) }
                let w = monster[at(front, side)]
                var p = w.position, q = w.quaternion
                // The front pair hang on the stock wheels, which steer.
                if front {
                    let hub = kit.nodes[w.parent]
                    p = hub.position + hub.quaternion.act(p)
                    q = hub.quaternion * q
                }
                let v = q.vector
                return (V3(Double(p.x), Double(p.y), Double(p.z)), Q4(Double(v.x), Double(v.y), Double(v.z), Double(v.w)))
            },
            fly: { [unowned self] front, side, pose in
                guard !loose.isEmpty else { return }
                let w = loose[at(front, side)]
                w.visible = pose != nil
                guard let p = pose else { return }
                w.position = SIMD3(Float(p.at.x), Float(p.at.y), Float(p.at.z))
                w.quaternion = simd_quatf(ix: Float(p.turn.x), iy: Float(p.turn.y), iz: Float(p.turn.z), r: Float(p.turn.w))
                w.scale = SIMD3(repeating: Float(p.scale))
            })
    }

    // MARK: The patches

    private var wheelsVersion = 0, stockGone = false
    private struct Coated { let name: String; let baked: BakedMesh; let coat: Chameleon.Coat }
    private var coated: [Coated]? = nil
    private var stock: [String: [Float]] = [:]
    /// Everything wearing the body's yellow, and where each hangs in the car.
    static let PAINTED: [(name: String, x: Double, y: Double)] = [
        ("taxi-shell", 0, 0), ("taxi-mirror-right", 0, 0), ("taxi-mirror-left", 0, 0),
        ("taxi-boot-lid", TAXI_BOOT_HINGE_X, DMG_BODY_TOP), ("taxi-hood-lid", TAXI_HOOD_HINGE_X, DMG_BODY_TOP),
        ("taxi-bonnet-chequer", 0, 0), ("taxi-bonnet-cut", 0, 0), ("taxi-boot-chequer", 0, 0),
        ("taxi-door-left", 0, 0), ("taxi-door-right", 0, 0),
    ]

    /// The meshes to rewrite, for the renderer, which writes each when its version moves. Nothing until
    /// a part that needs it has been on.
    func patches(bake: (String) -> BakedMesh?) -> [TaxiPatch] {
        var out: [TaxiPatch] = []
        if wheelsVersion > 0 {
            for name in ["taxi-shell", "taxi-wheel-left", "taxi-wheel-right"] {
                if stock[name] == nil { stock[name] = bake(name)?.positions ?? [] }
                guard var p = stock[name], !p.isEmpty else { continue }
                if stockGone {
                    // The shell keeps its body; a stock front wheel goes whole. Folded to its axle's
                    // height inside the bigger tire, where a triangle of no size draws nothing.
                    let from = name == "taxi-shell" ? (bodyVertices ?? p.count / 3) * 3 : 0
                    for i in from..<p.count { p[i] = 0 }
                }
                out.append(TaxiPatch(name: name, positions: p, version: wheelsVersion))
            }
        }
        if paint.version > 0 {
            if coated == nil {
                coated = TaxiPartsRig.PAINTED.compactMap { m in
                    bake(m.name).map { Coated(name: m.name, baked: $0, coat: Chameleon.coat($0, x: m.x, y: m.y)) }
                }
            }
            for c in coated! where !c.coat.at.isEmpty {
                out.append(TaxiPatch(name: c.name, colors: paint.paint(c.coat, over: c.baked.colors), version: paint.version))
            }
        }
        return out
    }
}
