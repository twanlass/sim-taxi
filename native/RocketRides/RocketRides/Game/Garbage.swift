import Foundation
import simd

// game/garbage.js: bags piled on the kerb, and the garbage truck that drives round collecting them.
// The truck is a guest in the traffic (a car the model drives, drawn here through `wearSkin`): it
// routes onto each pile's lane, stops beside it with the lane closed behind it, lifts its lid, takes
// the bags one at a time and moves on; an emptied pile grows back when the taxi is not looking.
//
// The default path only: `?garbage=classic` (no piles, no truck) and `?truckpuff=classic` (no
// diesel puffs) are not ported, nor is `stage` (shot mode's parked still), nor `warmWreckOf` (a web
// shader warm-up) and `markOccluder` (the AO prepass list), which have no state.
//
// Where the piles stand is the city's (`planTrashPiles` reads the sightline field, the lamps, the
// street props and the riders' corners): baked into Data/street.json by tools/streetstate.mjs,
// section `garbage`, with the truck's own numbers from geometry/garbage.js.

// --- The diesel puffs -----------------------------------------------------------------------------
private let PUFF_GAP = (2.4, 5.5)
private let PUFF_SIZE = 0.7
private let PUFF_SPREAD = 0.04
private let PUFF_DRIFT = 0.3
// Pulling away from a stop coughs: three quick ones, each a little smaller.
private let CHUFF_FROM = 0.6
private let CHUFF_COUNT = 3
private let CHUFF_GAP = 0.13
private let CHUFF_SIZE = 1.0
private let PUFF_OPACITY = 1.35
/// `color('dieselSmoke')` (palette.js `#4E4A46`): the tint every puff is handed to the dust pool with.
let GARBAGE_PUFF_TINT = 0x4E4A46

// --- The piles ------------------------------------------------------------------------------------
private let KEEP_R = 6.0
// Where the truck stops along the pile's lane, and where the pile is beside it (the hopper's mouth).
private let STOP_S = TRUCK_LEN / 2 + 1.7
private let BAGS = (4, 6)
private let MAX_BAGS = 6
private struct GarbageSlot { let x: Double, z: Double, y: Double, s: Double, yaw: Double, tilt: Double }
private let SLOTS: [GarbageSlot] = [
    GarbageSlot(x: -0.04, z: -0.55, y: 0, s: 1.05, yaw: 0.3, tilt: 0),
    GarbageSlot(x: 0.04, z: 0.25, y: 0, s: 1.1, yaw: 2.1, tilt: 0.12),
    GarbageSlot(x: -0.06, z: 1, y: 0, s: 0.9, yaw: 4, tilt: -0.1),
    GarbageSlot(x: 0.12, z: -1.3, y: 0, s: 0.85, yaw: 1.2, tilt: 0.45),
    GarbageSlot(x: 0.14, z: 1.65, y: 0, s: 0.78, yaw: 5.2, tilt: -0.4),
    GarbageSlot(x: -0.04, z: -0.15, y: 0.5, s: 0.88, yaw: 2.8, tilt: 0.25),
]

// --- The round ------------------------------------------------------------------------------------
private let SPAWN_WAIT = (8.0, 16.0)
private let SOON_WAIT = 1.0
private let RESPAWN_WAIT = 30.0
private let GARBAGE_FADE_TIME = 0.8
private let GIVE_UP = 70.0
private let WANDER_RETRY = 3.0
private let LID_UP = 0.45
private let TOSS_GAP = 0.3
private let FLIGHT = 0.55
private let LID_SLAM = 0.16
private let SETTLE = 0.35
private let BEACON_HZ = 2.5
private let ARC = 1.2
private let JOLT_Y = 0.09
private let JOLT_W = 24.0
private let JOLT_DECAY = 7.0
private let REFILL = (35.0, 70.0)
private let REFILL_CLEAR = 26.0
private let PLOP = 0.35
private let PLOP_GAP = 0.22

private func smoothstep(_ t: Double) -> Double {
    let c = min(1, max(0, t))
    return c * c * (3 - 2 * c)
}
private func easeOutBack(_ t: Double) -> Double {
    let b = min(1, max(0, t)) - 1
    return 1 + 2.4 * b * b * b + 1.4 * b * b
}

// three's math, where this file needs more than Game/StreetMath.swift has.
/// Matrix4.determinant.
private func garbageDeterminant(_ te: M4) -> Double {
    let n11 = te[0], n12 = te[4], n13 = te[8], n14 = te[12]
    let n21 = te[1], n22 = te[5], n23 = te[9], n24 = te[13]
    let n31 = te[2], n32 = te[6], n33 = te[10], n34 = te[14]
    let n41 = te[3], n42 = te[7], n43 = te[11], n44 = te[15]
    let a = n41 * (n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34)
    let b = n42 * (n11 * n23 * n34 - n11 * n24 * n33 + n14 * n21 * n33 - n13 * n21 * n34 + n13 * n24 * n31 - n14 * n23 * n31)
    let c = n43 * (n11 * n24 * n32 - n11 * n22 * n34 - n14 * n21 * n32 + n12 * n21 * n34 + n14 * n22 * n31 - n12 * n24 * n31)
    let d = n44 * (-n13 * n22 * n31 - n11 * n23 * n32 + n11 * n22 * n33 + n13 * n21 * n32 - n12 * n21 * n33 + n12 * n23 * n31)
    return a + b + c + d
}
/// Quaternion.setFromRotationMatrix.
private func garbageQuat(rotation te: M4) -> SIMD4<Double> {
    let m11 = te[0], m12 = te[4], m13 = te[8]
    let m21 = te[1], m22 = te[5], m23 = te[9]
    let m31 = te[2], m32 = te[6], m33 = te[10]
    let trace = m11 + m22 + m33
    if trace > 0 {
        let s = 0.5 / (trace + 1.0).squareRoot()
        return SIMD4((m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s)
    } else if m11 > m22 && m11 > m33 {
        let s = 2.0 * (1.0 + m11 - m22 - m33).squareRoot()
        return SIMD4(0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s)
    } else if m22 > m33 {
        let s = 2.0 * (1.0 + m22 - m11 - m33).squareRoot()
        return SIMD4((m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s)
    }
    let s = 2.0 * (1.0 + m33 - m11 - m22).squareRoot()
    return SIMD4((m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s)
}
/// Matrix4.decompose.
private func garbageDecompose(_ te: M4) -> (position: SIMD3<Double>, quaternion: SIMD4<Double>, scale: SIMD3<Double>) {
    var sx = (te[0] * te[0] + te[1] * te[1] + te[2] * te[2]).squareRoot()
    let sy = (te[4] * te[4] + te[5] * te[5] + te[6] * te[6]).squareRoot()
    let sz = (te[8] * te[8] + te[9] * te[9] + te[10] * te[10]).squareRoot()
    if garbageDeterminant(te) < 0 { sx = -sx }
    var m1 = te
    let invSX = 1 / sx, invSY = 1 / sy, invSZ = 1 / sz
    m1[0] *= invSX; m1[1] *= invSX; m1[2] *= invSX
    m1[4] *= invSY; m1[5] *= invSY; m1[6] *= invSY
    m1[8] *= invSZ; m1[9] *= invSZ; m1[10] *= invSZ
    return (SIMD3(te[12], te[13], te[14]), garbageQuat(rotation: m1), SIMD3(sx, sy, sz))
}
/// Vector3.applyMatrix4 (what `localToWorld` does with the world matrix).
private func garbageApply(_ v: SIMD3<Double>, _ e: M4) -> SIMD3<Double> {
    let w = 1 / (e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15])
    return SIMD3((e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12]) * w,
                 (e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13]) * w,
                 (e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14]) * w)
}

/// One planned pile (Data/street.json `garbage.plan`).
struct GarbagePlan {
    var x: Double, z: Double
    /// The lane the truck collects it from, how far along it the pile is, and where the truck stops.
    var lane: String, s: Double, stopS: Double
    /// That lane as the router names it: the direction it runs and the junction it runs into.
    var laneKey: (d: Int, i: Int, j: Int)

    static func load(_ street: [String: Any]) -> [GarbagePlan] {
        typealias J = StreetJSON
        return J.a(J.o(street["garbage"])["plan"]).map { v in
            let p = J.o(v), k = J.o(p["laneKey"])
            return GarbagePlan(x: J.d(p["x"]), z: J.d(p["z"]), lane: J.s(p["lane"]), s: J.d(p["s"]), stopS: J.d(p["stopS"]),
                               laneKey: (J.i(k["d"]), J.i(k["i"]), J.i(k["j"])))
        }
    }
}

/// geometry/garbage.js's numbers (Data/street.json `garbage.constants`), and the two this module exports.
struct GarbageRig {
    /// The middle of the hopper's opening and the top of the exhaust stack, in the truck's frame.
    var HOPPER_MOUTH = SIMD3<Double>(-2.15, 2.25, 0)
    var STACK_MOUTH = SIMD3<Double>(1.4749999999999999, 3.45, -0.78)
    var LID_OPEN = 1.2
    var BAG_R = 0.42
    var BAG_CENTRE_Y = 0.252
    /// The sheen pool's material opacity (unlit white, transparent, depthWrite off): the kit bakes it.
    var STREAK_OPACITY = 0.35

    static func load(_ street: [String: Any]) -> GarbageRig {
        typealias J = StreetJSON
        let c = J.o(J.o(street["garbage"])["constants"])
        func v3(_ v: Any?) -> SIMD3<Double> { let a = J.a(v); return SIMD3(J.d(a[0]), J.d(a[1]), J.d(a[2])) }
        return GarbageRig(HOPPER_MOUTH: v3(c["HOPPER_MOUTH"]), STACK_MOUTH: v3(c["STACK_MOUTH"]), LID_OPEN: J.d(c["LID_OPEN"]),
                          BAG_R: J.d(c["BAG_R"]), BAG_CENTRE_Y: J.d(c["BAG_CENTRE_Y"]), STREAK_OPACITY: J.d(c["STREAK_OPACITY"]))
    }
    /// `PILE_R`: how far a pile reaches from its anchor (the roadworks and the fares keep off it).
    var PILE_R: Double { 1.6 + BAG_R }
}
/// `PROP_KEEP_OUT`: how far a pile keeps from a street prop (main.js hands it to `planTrashPiles`).
let GARBAGE_PROP_KEEP_OUT = KEEP_R

/// The router, as this module asks it (game/route.js, ported with the fare loop): every plan is
/// from `planOrigin(truck)` under `serviceLaneCost`, and the hazard source is "garbage".
struct GarbageRouting {
    /// `findRoute(planOrigin(truck), { i, j }, serviceLaneCost)`.
    var findRoute: (Car, (i: Int, j: Int)) -> [Int]?
    /// `findRouteOnto(planOrigin(truck), { i, j }, d, serviceLaneCost)`.
    var findRouteOnto: (Car, (i: Int, j: Int), Int) -> [Int]?
    /// `setHazardLanes(ids, 'garbage')`.
    var setHazardLanes: ([String]) -> Void
}

struct GarbageBag {
    fileprivate let slot: GarbageSlot
    var yaw: Double
    var scale: Double
    /// rest | flying | gone | plop
    var state = "rest"
    var t = 0.0
    // A flight, in the pile's own frame: from its slot to the hopper's mouth.
    var from = SIMD3<Double>(0, 0, 0)
    var to = SIMD3<Double>(0, 0, 0)
    var spin = SIMD3<Double>(0, 0, 0)
}

final class GarbagePile {
    let plan: GarbagePlan
    var x: Double { plan.x }
    var z: Double { plan.z }
    /// Its first instance in the two pools.
    let first: Int
    var bags: [GarbageBag]
    /// full | taking | empty | refilling
    var state = "full"
    var refillAt = 0.0
    /// The entrance wave's handle (`entry` on the web): the anchor is what it scales, and every bag
    /// is drawn through the anchor's matrix. The integrator's city entry writes these two.
    var anchorPosition: SIMD3<Double>
    var anchorScale = SIMD3<Double>(1, 1, 1)
    let entryRand: Double
    var anchor: KitNode?
    fileprivate init(_ p: GarbagePlan, first: Int, bags: [GarbageBag]) {
        plan = p; self.first = first; self.bags = bags
        anchorPosition = SIMD3(p.x, KERB_H + 0.01, p.z)
        entryRand = streetHash01(p.x, p.z)
    }
}

/// What `guestWreck` hands the crash: where the shell stood when it was wrecked. The web clones the
/// shell (the lit beacon hidden, the dissolve off, opacity 1) and hides the live one.
/// The app draws it with the live group (Game/GuestWreck.swift), the beacon dark.
final class GarbageWreck: GuestWreck {
    init(_ p: SIMD3<Double>, _ q: SIMD4<Double>) { super.init(position: p, quaternion: q) }
}

final class Garbage: TapedGuest {
    struct State {
        /// off | driving | stopping | collecting
        var phase = "off"
        /// Seconds in the current phase.
        var t = 0.0
        var wait = 0.0
        var truck: Car? = nil
        var target: GarbagePile? = nil
        /// 0 shut .. 1 open.
        var lid = 0.0
        /// When the lid comes down on this stop's bags.
        var slamAt = -Double.infinity
        var joltAt = -Double.infinity
        var clock = 0.0
        /// The truck's dissolve, 0..1: the opacity of its four alphaHash materials (body, stack,
        /// wheels, lid), which the web writes every frame (`material.opacity = state.fade`).
        var fade = 0.0
        var fading = 0.0
        var tossed = 0
        var landed = 0
        /// Piles cleared this run.
        var collected = 0
        var bagsIn = 0
    }
    private struct Puffs { var next: Double; var chuff = 0; var chuffIn = 0.0; var lastV = 0.0 }

    let piles: [GarbagePile]
    private(set) var state = State()
    let rig: GarbageRig
    var blocked: () -> Bool
    /// `exhaust.dust.add(x, z, yaw, size, spread, color('dieselSmoke'), y, drift, opacity)`: the
    /// arguments in that order without the tint.
    var exhaust: ((Double, Double, Double, Double, Double, Double, Double, Double) -> Void)?

    private let rng: Rng
    private let exhaustRng: Rng?
    private let traffic: Traffic
    private let routing: GarbageRouting
    private var taxi: Car { traffic.taxi }
    private var puffs: Puffs?
    private var bagPool = InstanceSet()
    private var streakPool = InstanceSet()

    // The truck's rig: the group the skin poses, and what moves inside it.
    private(set) var rigPosition = SIMD3<Double>(0, 0, 0)
    private(set) var rigQuaternion = identityQ
    private(set) var shellVisible = false
    private(set) var wheelAngle = 0.0
    private(set) var hingeZ = 0.0
    private(set) var beaconVisible = false
    private let group: KitNode?
    private let truckGroup: KitNode?
    private let shell: KitNode?
    private let wheels: [KitNode]
    private let hinge: KitNode?
    private let beacon: KitNode?
    private let faders: [KitNode]
    private let kit: Kit?

    /// `createGarbage({ rng, scene, traffic, plan, blocked, soon, exhaust })`. `kit` holds the
    /// `garbage` group (anchors `trash-pile-anchor-<n>`, pools `trash-pile` and `trash-pile-sheen`)
    /// and the `garbage-truck` group (`garbage-truck-shell` holding `-body`, `-stack`, `-wheel-0/1`,
    /// `-hinge` with `-lid` under it, `-beacon`). With an empty plan there is nothing: `piles` is
    /// empty and `update` does nothing.
    init(kit: Kit?, rng: Rng, traffic: Traffic, plan: [GarbagePlan], rig: GarbageRig = GarbageRig(), routing: GarbageRouting,
         blocked: @escaping () -> Bool = { false }, soon: Bool = false,
         exhaust: ((Double, Double, Double, Double, Double, Double, Double, Double) -> Void)? = nil, exhaustRng: Rng? = nil) {
        self.rng = rng; self.traffic = traffic; self.rig = rig; self.routing = routing; self.blocked = blocked
        self.exhaust = exhaust; self.exhaustRng = exhaustRng
        self.kit = kit
        group = kit?.node("garbage")
        let truckNode = kit?.node("garbage-truck")
        truckGroup = truckNode
        func part(_ name: String) -> KitNode? { truckNode.flatMap { kit?.node(name, under: $0) } }
        shell = part("garbage-truck-shell")
        wheels = (0..<2).compactMap { part("garbage-truck-wheel-\($0)") }
        hinge = part("garbage-truck-hinge")
        beacon = part("garbage-truck-beacon")
        faders = ["garbage-truck-body", "garbage-truck-stack", "garbage-truck-wheel-0", "garbage-truck-wheel-1", "garbage-truck-lid"].compactMap(part)
        if plan.isEmpty {
            piles = []
            return
        }
        var built: [GarbagePile] = []
        for (n, p) in plan.enumerated() {
            let count = rng.int(BAGS.0, BAGS.1)
            // The sixth bag sits on top of the others; a pile of five has none up there.
            let slots = Array(SLOTS.prefix(min(count, 5))) + (count >= 6 ? [SLOTS[5]] : [])
            let bags = slots.map { slot -> GarbageBag in
                let yaw = slot.yaw + rng.jitter(0.4)
                let scale = slot.s * rng.range(0.92, 1.08)
                return GarbageBag(slot: slot, yaw: yaw, scale: scale)
            }
            let pile = GarbagePile(p, first: n * MAX_BAGS, bags: bags)
            if let kit, let group { pile.anchor = kit.node("trash-pile-anchor-\(n)", under: group) }
            built.append(pile)
        }
        piles = built
        bagPool.count = plan.count * MAX_BAGS
        streakPool.count = plan.count * MAX_BAGS
        for pile in piles { drawPile(pile) }
        state.wait = soon ? SOON_WAIT : rng.range(SPAWN_WAIT.0, SPAWN_WAIT.1)
        if exhaust != nil, let exhaustRng { puffs = Puffs(next: exhaustRng.range(PUFF_GAP.0, PUFF_GAP.1)) }
        pose()
    }

    // --- Drawing a pile: every bag through its anchor's matrix -------------------------------------
    private struct Local { var position: SIMD3<Double>, quaternion: SIMD4<Double>, scale: SIMD3<Double>; var matrix: M4 { compose(position, quaternion, scale) } }

    private func restQuat(_ bag: GarbageBag) -> SIMD4<Double> { streetQuat(bag.slot.tilt, bag.yaw, bag.slot.tilt * 0.5) }
    private func restMatrix(_ bag: GarbageBag) -> M4 {
        compose(SIMD3(bag.slot.x, bag.slot.y, bag.slot.z), restQuat(bag), SIMD3(repeating: bag.scale))
    }

    private func drawPile(_ pile: GarbagePile) {
        let anchor = compose(pile.anchorPosition, identityQ, pile.anchorScale)
        func put(_ pool: inout InstanceSet, _ k: Int, _ matrix: M4?) {
            pool.put(pile.first + k, matrix.map { multiply(anchor, $0) } ?? streetZeroMatrix)
        }
        // The sheen: a white streak that keeps the bag's place and size but never its turn, so the
        // highlight stays where the light is. Lifted by how far the bag's own centre has swung.
        func streak(_ k: Int, _ matrix: M4?) {
            guard let matrix else { put(&streakPool, k, nil); return }
            let (v, q, sc) = garbageDecompose(matrix)
            let centre = SIMD3(0, rig.BAG_CENTRE_Y, 0) * sc
            let lifted = applyQuaternion(centre, q) - centre
            put(&streakPool, k, compose(v + lifted, identityQ, sc))
        }
        if pile.bags.count < MAX_BAGS {
            for k in pile.bags.count..<MAX_BAGS {
                put(&bagPool, k, nil)
                put(&streakPool, k, nil)
            }
        }
        for (k, bag) in pile.bags.enumerated() {
            if bag.state == "gone" {
                put(&bagPool, k, nil)
                streak(k, nil)
            } else if bag.state == "rest" {
                let m = restMatrix(bag)
                put(&bagPool, k, m)
                streak(k, m)
            } else if bag.state == "plop" {
                // Growing back: dropped onto the kerb from a little way up, with a squash as it lands.
                let u = min(1, bag.t / PLOP)
                let fall = (1 - smoothstep(u * 1.6)) * 0.8
                let squash = u < 1 ? 1 + 0.25 * sin(u * Double.pi) : 1
                let m = compose(SIMD3(bag.slot.x, bag.slot.y + fall, bag.slot.z), restQuat(bag),
                                SIMD3(bag.scale * easeOutBack(u * 1.4), bag.scale / squash, bag.scale * easeOutBack(u * 1.4)))
                put(&bagPool, k, bag.t <= 0 ? nil : m)
                streak(k, bag.t <= 0 ? nil : m)
            } else {
                // Flying: an arc from the slot to the hopper's mouth, tumbling, shrinking a little.
                let u = min(1, bag.t / FLIGHT)
                let rise = abs(bag.to.y - bag.from.y) / 2 + ARC
                let y = bag.from.y + (bag.to.y - bag.from.y) * u + 4 * rise * u * (1 - u)
                let q = streetQuat(bag.spin.x * u, bag.yaw + bag.spin.y * u, bag.spin.z * u)
                let m = compose(SIMD3(bag.from.x + (bag.to.x - bag.from.x) * u, y, bag.from.z + (bag.to.z - bag.from.z) * u), q,
                                SIMD3(repeating: bag.scale * (1 - 0.25 * u)))
                put(&bagPool, k, m)
                streak(k, m)
            }
        }
    }

    // --- The truck ---------------------------------------------------------------------------------
    /// The traffic's render pass hands the guest's pose here in place of an instance.
    private func skin(_ pos: SIMD3<Double>, _ quat: SIMD4<Double>, _ car: Car) {
        rigPosition = pos
        rigQuaternion = quat
        wheelAngle = car.wheelAngle
    }

    /// `guestWreck`: the shell where it stands, for the crash to keep; the live one hides.
    private func wreck() -> GarbageWreck {
        // `rig.group.matrixWorld.decompose(...)`: the group's pose as the traffic last gave it.
        let (p, q, _) = garbageDecompose(compose(rigPosition, rigQuaternion, SIMD3(1, 1, 1)))
        let shellWreck = GarbageWreck(p, q)
        shellVisible = false
        shell?.visible = false
        lastWreck = shellWreck
        return shellWreck
    }

    /// The full pile nearest the truck, leaning towards ones near the taxi (so the player sees it work).
    private func choose(_ truck: Car, _ not: GarbagePile? = nil) -> GarbagePile? {
        let full = piles.filter { $0.state == "full" && $0 !== not && !isLaneClosed($0.plan.lane) }
        if full.isEmpty { return nil }
        func score(_ p: GarbagePile) -> Double { hypot(p.x - truck.x, p.z - truck.z) + 0.6 * hypot(p.x - taxi.x, p.z - taxi.z) }
        var best = full[0]
        for b in full.dropFirst() where score(b) < score(best) { best = b }
        return best
    }

    @discardableResult private func spawn() -> Bool {
        let first = choose(taxi) ?? piles[0]
        let stop = traffic.net.laneById[first.plan.lane]!.path.at(first.plan.stopS)
        guard let truck = traffic.enterGuest(near: XZ(x: stop.x, z: stop.z)) else { return false }
        traffic.wearSkin(truck, { [unowned self] p, q, c in self.skin(p, q, c) }, tapeRoot)
        truck.guestWreck = { [unowned self] in self.wreck() }
        lastWreck = nil         // one group: a new truck takes it back from a wreck still lying (a crush)
        truck.route = []
        state.truck = truck
        rigPosition = SIMD3(truck.x, 0, truck.z)
        shellVisible = true
        state.fade = 0
        state.fading = 1
        head(first)
        return true
    }

    private func head(_ pile: GarbagePile?) {
        state.target = pile
        state.phase = "driving"
        state.t = 0
        if let truck = state.truck {
            truck.route = []
            truck.routeConsumed = false
        }
    }

    private func steer(_ truck: Car) {
        if !truck.route.isEmpty { return }
        guard let pile = state.target else {
            // Nothing full: wander to a junction somewhere until one grows back.
            let far = rng.pick(traffic.net.nodes.filter { $0.gi >= 0 })   // `n.gi != null`: RoadNet loads a null as -1
            if let route = routing.findRoute(truck, (far.gi, far.gj)), !route.isEmpty {
                truck.route = route
                truck.routeConsumed = false
            }
            return
        }
        // Already on its lane and short of the stop: nothing to plan.
        if truck.lane.id == pile.plan.lane && truck.state == "drive" && truck.s < pile.plan.stopS + 0.5 { return }
        let k = pile.plan.laneKey
        if let route = routing.findRouteOnto(truck, (k.i, k.j), k.d), !route.isEmpty {
            truck.route = route
            truck.routeConsumed = false
        } else {
            head(choose(truck, pile))
        }
    }

    private func tryStop(_ truck: Car) -> Bool {
        guard let pile = state.target, truck.lane.id == pile.plan.lane, truck.state == "drive" else { return false }
        if truck.s + stopDistance(truck.v) < pile.plan.stopS { return false }
        if truck.s > pile.plan.stopS + 0.5 { return false }
        truck.roadblock = .infinity
        return true
    }

    private func park() {
        let pile = state.target!
        state.phase = "collecting"
        state.t = 0
        state.tossed = 0
        state.landed = 0
        pile.state = "taking"
        // Nothing queues behind it or routes down the lane while it works.
        setClosedLanes([pile.plan.lane], "garbage")
        routing.setHazardLanes([pile.plan.lane])
    }

    private func release() {
        setClosedLanes([], "garbage")
        routing.setHazardLanes([])
    }

    private func drive(_ truck: Car) {
        truck.roadblock = 0
        truck.braking = false
        let pile = state.target
        if let pile {
            pile.state = "empty"
            pile.refillAt = state.clock + rng.range(REFILL.0, REFILL.1)
            state.collected += 1
        }
        release()
        head(choose(truck, pile))
    }

    /// The top bag first, then the ones nearest the road.
    private func toss(_ pile: GarbagePile) -> Bool {
        // JS's sort is stable: ties keep their order.
        let order = pile.bags.indices.sorted { a, b in
            let c = pile.bags[b].slot.y - pile.bags[a].slot.y
            let key = c != 0 ? c : pile.bags[b].slot.x - pile.bags[a].slot.x
            return key != 0 ? key < 0 : a < b
        }
        guard let k = order.first(where: { pile.bags[$0].state == "rest" }) else { return false }
        var bag = pile.bags[k]
        bag.state = "flying"
        bag.t = 0
        bag.from = SIMD3(bag.slot.x, bag.slot.y + 0.1, bag.slot.z)
        var mouth = rig.HOPPER_MOUTH
        mouth.x += rng.range(-0.3, 0.3)
        mouth = garbageApply(mouth, compose(rigPosition, rigQuaternion, SIMD3(1, 1, 1)))
        bag.to = SIMD3(mouth.x - pile.anchorPosition.x, mouth.y - pile.anchorPosition.y, mouth.z - pile.anchorPosition.z)
        let sx = rng.range(-4, 4), sy = rng.range(-3, 3), sz = rng.range(-4, 4)
        bag.spin = SIMD3(sx, sy, sz)
        pile.bags[k] = bag
        return true
    }

    private func stepCollect(_ dt: Double, _ truck: Car) {
        let pile = state.target!
        if state.t >= LID_UP {
            let due = Int(((state.t - LID_UP) / TOSS_GAP).rounded(.down)) + 1
            while state.tossed < due && toss(pile) { state.tossed += 1 }
        }
        for k in pile.bags.indices where pile.bags[k].state == "flying" {
            pile.bags[k].t += dt
            if pile.bags[k].t >= FLIGHT {
                pile.bags[k].state = "gone"
                state.bagsIn += 1
                state.landed += 1
            }
        }
        if !pile.bags.allSatisfy({ $0.state == "gone" }) { return }
        if state.slamAt == -.infinity { state.slamAt = state.clock + 0.2 }
        if state.clock > state.slamAt + LID_SLAM + SETTLE {
            state.slamAt = -.infinity
            drive(truck)
        }
    }

    /// An emptied pile grows back, one bag after another, once the taxi is far enough not to see it.
    private func refill(_ dt: Double) {
        for pile in piles {
            if pile.state == "empty" && state.clock >= pile.refillAt && hypot(taxi.x - pile.x, taxi.z - pile.z) > REFILL_CLEAR {
                pile.state = "refilling"
                for k in pile.bags.indices {
                    pile.bags[k].state = "plop"
                    pile.bags[k].t = -Double(k) * PLOP_GAP
                }
            }
            if pile.state == "refilling" {
                var done = true
                for k in pile.bags.indices {
                    pile.bags[k].t += dt
                    if pile.bags[k].t < PLOP { done = false }
                }
                if done {
                    for k in pile.bags.indices { pile.bags[k].state = "rest" }
                    pile.state = "full"
                }
            }
        }
    }

    /// The lid up while it takes the bags and slammed after, and the jolt the slam gives the truck.
    private func lidAndJolt(_ dt: Double, _ truck: Car?) {
        let want = state.phase == "collecting" && (state.slamAt == -.infinity || state.clock < state.slamAt)
        let rate = want ? dt / LID_UP : dt / LID_SLAM
        let before = state.lid
        state.lid = max(0, min(1, state.lid + (want ? rate : -rate)))
        if before > 0 && state.lid == 0 && !want { state.joltAt = state.clock }
        hingeZ = -rig.LID_OPEN * smoothstep(state.lid)
        if let truck {
            let age = state.clock - state.joltAt
            truck.jolt = age < 1 ? -JOLT_Y * exp(-JOLT_DECAY * age) * sin(JOLT_W * age) : 0
        }
    }

    private func puff(_ truck: Car, _ size: Double) {
        // The shell sits on the group's origin, so the group's matrix is its world matrix.
        let at = garbageApply(rig.STACK_MOUTH, compose(rigPosition, rigQuaternion, SIMD3(1, 1, 1)))
        exhaust?(at.x, at.z, truck.yaw, size, PUFF_SPREAD, at.y, PUFF_DRIFT, PUFF_OPACITY)
    }

    private func smoke(_ dt: Double, _ truck: Car?) {
        guard var p = puffs, let exhaustRng else { return }
        defer { puffs = p }
        guard let truck, state.fade >= 1 else {
            p.lastV = truck?.v ?? 0
            p.chuff = 0
            return
        }
        if p.lastV < CHUFF_FROM && truck.v >= CHUFF_FROM {
            p.chuff = CHUFF_COUNT
            p.chuffIn = 0
        }
        p.lastV = truck.v
        if p.chuff > 0 {
            p.chuffIn -= dt
            if p.chuffIn <= 0 {
                puff(truck, CHUFF_SIZE * (1 - 0.15 * Double(CHUFF_COUNT - p.chuff)))
                p.chuff -= 1
                p.chuffIn = CHUFF_GAP
                p.next = exhaustRng.range(PUFF_GAP.0, PUFF_GAP.1)
            }
            return
        }
        p.next -= dt
        if p.next <= 0 {
            puff(truck, PUFF_SIZE)
            p.next = exhaustRng.range(PUFF_GAP.0, PUFF_GAP.1)
        }
    }

    /// The amber lamp flashes while it works.
    private func beaconStep() {
        let working = state.truck != nil && (state.phase == "stopping" || state.phase == "collecting")
        beaconVisible = working && Int((state.clock * BEACON_HZ * 2).rounded(.down)) % 2 == 0
    }

    /// After `traffic.update` (main.js L9708).
    func update(_ dt: Double) {
        if piles.isEmpty { return }
        state.clock += dt
        state.t += dt
        if let truck = state.truck, truck.crashed {
            // Wrecked: the pile it was taking keeps what is left, and another truck comes later.
            if state.phase == "collecting", let target = state.target {
                target.state = "full"
                for k in target.bags.indices where target.bags[k].state == "flying" { target.bags[k].state = "gone" }
            }
            release()
            state.truck = nil
            state.target = nil
            state.phase = "off"
            state.wait = RESPAWN_WAIT
        }
        if state.phase == "off" {
            if !blocked() {
                state.wait -= dt
                if state.wait <= 0 && !spawn() { state.wait = 1 }
            }
        } else if let tr = state.truck {
            if state.phase == "driving" {
                if let target = state.target, target.state != "full" || state.t > GIVE_UP { head(choose(tr, target)) }
                if state.target != nil && tryStop(tr) { state.phase = "stopping" }
                else if state.target == nil && state.t > WANDER_RETRY { head(choose(tr)) }
                else { steer(tr) }
            } else if state.phase == "stopping" {
                if tr.v < 0.05 { park() }
            } else if state.phase == "collecting" {
                stepCollect(dt, tr)
            }
        }
        refill(dt)
        for pile in piles { drawPile(pile) }
        if state.fading != 0 {
            state.fade = min(1, max(0, state.fade + state.fading * dt / GARBAGE_FADE_TIME))
            if state.fade == 1 { state.fading = 0 }
        }
        if state.truck == nil && state.phase == "off" { shellVisible = false }
        lidAndJolt(dt, state.truck)
        smoke(dt, state.truck)
        beaconStep()
        pose()
    }

    /// Bring the truck on now (the web's `spawn`, for `__taxi`). Answers whether it came.
    @discardableResult func spawnNow() -> Bool { piles.isEmpty ? false : state.truck != nil ? true : spawn() }

    /// The bags that are on the kerb right now.
    func bagsOnKerb() -> Int { piles.reduce(0) { $0 + $1.bags.filter { $0.state == "rest" }.count } }

    /// The beacon's lamp: main.js puts it in the bloom at the siren's strength (`markEmissive`).
    var emissiveNodes: [KitNode] { beacon.map { [$0] } ?? [] }

    /// What the web writes to its objects each frame.
    func pose() {
        for pile in piles {
            pile.anchor?.streetSet(position: pile.anchorPosition)
            pile.anchor?.streetSet(scale: pile.anchorScale)
        }
        truckGroup?.streetSet(position: rigPosition)
        truckGroup?.streetSet(quaternion: rigQuaternion)
        shell?.visible = shellVisible
        for wheel in wheels { wheel.setEuler(0, wheelAngle, 0) }
        hinge?.setEuler(0, 0, hingeZ)
        beacon?.visible = beaconVisible
        // alphaHash on the web (a dissolve, not a blend): the node's opacity, dissolved.
        for part in faders { part.dissolve = true; part.opacity = Float(state.fade) }
        painter?.pose(lastWreck)
    }

    /// The last shell handed to the crash (`guestWreck`): its clone is drawn by the live group
    /// (Game/GuestWreck.swift), the beacon dark, as `wreck()` leaves the web's.
    private(set) var lastWreck: GarbageWreck? = nil
    private lazy var painter = GuestWreckPainter(kit: kit, group: truckGroup, shell: shell, hidden: beacon.map { [$0] } ?? [])

    /// The replay's tape over the truck's group: the group, the shell, the wheels' steer, the lid's
    /// hinge and the beacon (Game/GuestWreck.swift).
    var tapeRoot: AnyObject { truckGroup ?? self }
    private(set) lazy var tapeParts: [GuestTapePart] = [
        .pose({ [unowned self] in rigPosition }, { [unowned self] in rigPosition = $0 },
              { [unowned self] in rigQuaternion }, { [unowned self] in rigQuaternion = $0 }),
        .shown({ [unowned self] in shellVisible }, { [unowned self] in shellVisible = $0 }),
        .turn(1, { [unowned self] in wheelAngle }, { [unowned self] in wheelAngle = $0 }),
        .turn(2, { [unowned self] in hingeZ }, { [unowned self] in hingeZ = $0 }),
        .shown({ [unowned self] in beaconVisible }, { [unowned self] in beaconVisible = $0 }),
    ]

    /// The instanced pools, by their names in the scene. Both are always full: an empty slot is a
    /// scale-0 instance. `trash-pile-sheen` is unlit white at STREAK_OPACITY, depthWrite off, as baked.
    func instances() -> [String: InstanceSet] {
        ["trash-pile": bagPool, "trash-pile-sheen": streakPool]
    }
}
