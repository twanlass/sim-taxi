import Foundation
import simd

// game/boats.js: traffic on the river, and the thing that asks the drawbridge to lift. Barges slide
// under every bridge; a tug is too tall for the lifting span, so it asks for the leaf with enough
// river left for the cycle to run, holds off the span until the leaf is up, and lets it go once it is
// through. One direction at a time: a boat launched while others are on the river goes their way.
//
// The meshes are the kit's: `boat-specimens` holds one tug, one trash barge (with its gulls) and one
// crate barge, hidden, and each launch is a clone of one under `boats`. The web builds a fresh,
// freshly jittered mesh per launch off this module's rng (Game/Boat.swift takes the same draws).
// The gulls riding a trash barge are game/gulls.js, not ported here: they have a stream of their own
// (seeded by one draw from this one, which is taken), so nothing below depends on them.
//
// Default path only: `?barge=classic` (every barge a trash barge) is not ported, nor is `settle`'s
// `load` override (shot mode's `barge-cargo`).

enum BoatsK {
    /// Where a boat is put on the river and where it is taken off: far enough past the coast to be in the fade.
    static func OFF_MAP(_ sign: Double = -1) -> Double { endFor(sign) + 26 }
    /// Where the river leaves the picture on x's side: the coast, or past the bend, whose land runs on beyond it.
    static func endFor(_ x: Double) -> Double { max(River.coastFor(x), x < 0 ? Sandbar.bendReach() : 0) }
    static let BARGE_SPEED = 2.6
    static let TUG_SPEED = 3.4
    static let TUG_WAIT = [30.0, 50.0]
    static let BARGE_WAIT = [16.0, 34.0]
    static let ASK_SLACK = 4.0
    /// A tug asks for the leaf this far out: the cycle's length plus slack, at its own speed.
    static let ASK_AHEAD = (OPEN_SECONDS + ASK_SLACK) * TUG_SPEED
    static let RELEASE_PAST = BoatK.TUG_LEN + 4
    static let FOLLOW_GAP = 5.0
    static let LAUNCH_GAP = 30.0
    static let BOAT_LANE = 0.0
    static let LANE_WANDER = 0.2
    /// How far short of the span a tug waits for the leaf.
    static let HOLD_OFF = 9.0
    // game/gulls.js, the three numbers the boats' side of the flock reads.
    static let LIFT_RAMP = 6.0
    static let MOVE_SECONDS = 1.7
    static let MOVE_REACH = 2.0
}
private typealias K = BoatsK

/// The boats take turns: trash, then crates.
func bargeLoad(_ n: Int) -> String { n % 2 == 0 ? "trash" : "crates" }

final class Boat {
    let kind: String            // "tug" | "barge"
    let load: String?           // a barge's: "trash" | "crates"
    var dir: Double
    var x: Double
    var z: Double
    let speed: Double
    var asked = false
    let len: Double
    let beam: Double
    /// Where it was before this step's move, for the wake.
    var before: Double?
    /// The wake's bookkeeping (game/wake.js hangs it on the boat).
    var foam = (carry: 0.0, count: 0)
    /// Where a gull can stand, on a trash barge (`geo.userData.perches`).
    var perches: [BoatPerch] = []
    /// The seed of its flock's own stream (game/gulls.js), or nil with no gulls aboard.
    var gullSeed: Int?
    /// Its flock (game/gulls.js), made on its first step from `gullSeed`.
    var gulls: GullFlock?

    // The pose: what the web writes to `boat.mesh`.
    var y: Double
    /// `mesh.rotation.y`: the hulls are built along +Z, the river runs along X.
    var yaw: Double
    /// `mesh.position.z`: `z` and the swing round the sandbar's south channel (`Sandbar.boatSwing`).
    var drawnZ: Double
    /// `mesh.material.opacity` (the hull's and the wheelhouse's), fading the boat out past the coast.
    var opacity = 1.0
    /// The clone of its specimen, once posed.
    fileprivate(set) var node: KitNode?

    fileprivate init(kind: String, load: String?, dir: Double, x: Double, z: Double) {
        self.kind = kind; self.load = load; self.dir = dir; self.x = x; self.z = z
        speed = kind == "tug" ? K.TUG_SPEED : K.BARGE_SPEED
        len = kind == "tug" ? BoatK.TUG_LEN : BoatK.BARGE_LEN
        beam = kind == "tug" ? BoatK.TUG_BEAM : BoatK.BARGE_BEAM
        y = River.waterHeightAt(x)
        yaw = 0
        drawnZ = z
        steer()
    }
    /// Round the sandbar, the hull pointing the way it is going.
    fileprivate func steer() {
        drawnZ = z + Sandbar.boatSwing(x)
        let bend = Sandbar.boatSlope(x)
        yaw = dir * .pi / 2 - atan(bend != 0 ? bend : (Sandbar.boatSwing(x + 1) - Sandbar.boatSwing(x - 1)) / 2)
    }
    /// Which of the kit's three specimens it is a copy of.
    var specimen: Int { kind == "tug" ? 0 : load == "crates" ? 2 : 1 }
}

struct BoatsState {
    var bargeIn: Double
    var tugIn: Double
    var tugs = 0
    var barges = 0
    var wanting = false
}

final class Boats {
    private let rng: Rng
    private let drawbridge: Drawbridge?
    private let edges: (z0: Double, z1: Double)
    private let drawSpan: BridgeSpan?
    private let midZ: Double
    /// Every bridge's reach along the river: [west edge, east edge].
    private let spans: [(Double, Double)]
    let wake: Wake
    private(set) var boats: [Boat] = []
    var state: BoatsState
    /// Boats taken off the river since the last pose: their clones go back in the pool.
    private var retired: [Boat] = []

    /// Out past the coast the boat fades as the ground does.
    static func fadeAt(_ x: Double) -> Double {
        let out = abs(x) - K.endFor(x)
        if out <= 0 { return 1 }
        let t = min(1, out / EDGE_FADE)
        return 1 - t * t * (3 - 2 * t)
    }

    /// `createBoats`: nil on a city with no river.
    init?(rng: Rng, drawbridge: Drawbridge?) {
        guard let edges = River.waterEdges() else { return nil }
        self.rng = rng; self.drawbridge = drawbridge; self.edges = edges
        drawSpan = River.drawbridgeLine().flatMap { River.bridgeSpan($0) }
        midZ = (edges.z0 + edges.z1) / 2
        spans = River.bridgeLines().compactMap { River.bridgeSpan($0) }.map { ($0.cx - $0.outer, $0.cx + $0.outer) }
        wake = Wake(rng: Rng(rng.int(0, 2147483647)), fade: Boats.fadeAt)
        // A short first wait, so a run does not open on an empty river for long.
        let bargeIn = rng.range(K.BARGE_WAIT[0], K.BARGE_WAIT[1]) * 0.4
        let tugIn = rng.range(K.TUG_WAIT[0], K.TUG_WAIT[1]) * 0.5
        state = BoatsState(bargeIn: bargeIn, tugIn: tugIn)
    }

    /// Whether a boat's gulls may take off: no bridge over any of the hull within MOVE_SECONDS of travel.
    func gullsClear(_ boat: Boat) -> Bool {
        let half = boat.len / 2 + K.MOVE_REACH
        let ahead = boat.x + boat.dir * boat.speed * K.MOVE_SECONDS
        let lo = min(boat.x, ahead) - half
        let hi = max(boat.x, ahead) + half
        return spans.allSatisfy { hi < $0.0 || lo > $0.1 }
    }
    /// How far a gull at hull-z `z` has to duck for a bridge: 1 under one, 0 a ramp's length clear.
    func gullLift(_ boat: Boat, _ z: Double) -> Double {
        let wx = boat.x + boat.dir * z
        var d = Double.infinity
        for (a, b) in spans { d = min(d, max(0, a - wx, wx - b)) }
        let t = min(1, max(0, (d - 1) / K.LIFT_RAMP))
        return 1 - t * t * (3 - 2 * t)
    }

    private func laneZ(_ dir: Double) -> Double { midZ + dir * K.BOAT_LANE + rng.jitter(K.LANE_WANDER) }
    private func riverDir() -> Double? { boats.first?.dir }
    private func roomToLaunch() -> Bool {
        boats.allSatisfy { b in
            let fromSpawn = (b.x - (b.dir > 0 ? -K.OFF_MAP(-1) : K.OFF_MAP(1))) * b.dir
            return fromSpawn - b.len / 2 >= K.LAUNCH_GAP
        }
    }

    @discardableResult
    private func launch(_ kind: String) -> Boat {
        let load: String? = kind == "barge" ? bargeLoad(state.barges) : nil
        var perches: [BoatPerch] = []
        if kind == "tug" { createTugMeshDraws(rng) } else { perches = createBargeMeshDraws(rng, load: load!) }
        let drawn: Double = rng.chance(0.5) ? 1 : -1
        let dir = riverDir() ?? drawn
        let x = dir > 0 ? -K.OFF_MAP(-1) : K.OFF_MAP(1)
        let boat = Boat(kind: kind, load: load, dir: dir, x: x, z: laneZ(dir))
        boat.perches = perches
        if load == "trash" { boat.gullSeed = rng.int(0, 2147483647) }
        boats.append(boat)
        if kind == "tug" { state.tugs += 1 } else { state.barges += 1 }
        return boat
    }

    private func spanX() -> Double? { drawSpan?.cx }
    /// False keeps the span down: a tug waits short of it and no bridge opens under a round of Fare Thieves.
    var mayAsk = true

    func update(_ dt: Double) {
        state.bargeIn -= dt
        state.tugIn -= dt
        if state.tugIn <= 0 && roomToLaunch() {
            launch("tug")
            state.tugIn = rng.range(K.TUG_WAIT[0], K.TUG_WAIT[1])
        }
        if state.bargeIn <= 0 && state.tugIn > 0 && roomToLaunch() {
            launch("barge")
            state.bargeIn = rng.range(K.BARGE_WAIT[0], K.BARGE_WAIT[1])
        }

        let gate = spanX()
        // Front to back, so each boat is held behind the one ahead of it after that one has moved.
        // (`Array.sort` is stable: an insertion sort on the web's own comparator.)
        var order = boats
        var i = 1
        while i < order.count {
            let b = order[i]
            var j = i - 1
            while j >= 0 && (b.x - order[j].x) * b.dir > 0 { order[j + 1] = order[j]; j -= 1 }
            order[j + 1] = b
            i += 1
        }
        for k in 0..<order.count {
            let boat = order[k]
            boat.before = boat.x
            // Its speed is along the river, which round the bend is mostly not along x.
            boat.x += (boat.dir * boat.speed * dt) / jsHypot(1, Sandbar.boatSlope(boat.x))
            if boat.kind == "tug", let gate, let drawbridge {
                let toGate = (gate - boat.x) * boat.dir
                if !boat.asked && toGate <= K.ASK_AHEAD && toGate > 0 { boat.asked = true }
                // Held off the span until the leaf is all but up: a tug does not nose in under a rising deck.
                if boat.asked && toGate > 0 && toGate <= K.HOLD_OFF && drawbridge.state.lift < 0.98 {
                    boat.x = gate - boat.dir * K.HOLD_OFF
                }
            }
            if k > 0 {
                let ahead = order[k - 1]
                let limit = ahead.x - boat.dir * (ahead.len / 2 + K.FOLLOW_GAP + boat.len / 2)
                if (boat.x - limit) * boat.dir > 0 { boat.x = limit }
            }
        }

        if let gate, let drawbridge {
            let wanting = boats.contains { b in
                b.kind == "tug" && b.asked && (gate - b.x) * b.dir >= -K.RELEASE_PAST && abs(b.x) <= K.OFF_MAP(b.x)
            }
            if wanting && mayAsk { drawbridge.request() } else if state.wanting { drawbridge.release() }
            state.wanting = wanting
        }

        var k = boats.count - 1
        while k >= 0 {
            let boat = boats[k]
            let before = boat.before ?? boat.x
            boat.steer()
            boat.y = River.waterHeightAt(boat.x)
            boat.opacity = Boats.fadeAt(boat.x)
            // boats.js L398: `boat.gulls.update(dt, gullsClear(boat), boat.gullLift)`.
            if boat.gulls == nil, let seed = boat.gullSeed { boat.gulls = GullFlock(rng: Rng(seed), perches: boat.perches) }
            boat.gulls?.update(dt, clear: gullsClear(boat), liftAt: { self.gullLift(boat, $0) })
            wake.follow(boat, abs(boat.x - before) * jsHypot(1, Sandbar.boatSlope(boat.x)))
            if abs(boat.x) > K.OFF_MAP(boat.x) {
                boats.remove(at: k)
                retired.append(boat)
            }
            k -= 1
        }
        wake.update(dt)
    }

    // --- The pose ---------------------------------------------------------------------------------

    private var pool: [[KitNode]] = [[], [], []]
    private var specimens: [KitNode]?

    /// Each boat is a clone of its specimen under `boats`, placed where the web puts `boat.mesh`.
    /// The wake's instances are `wake.matrices` / `wake.alphas`, for the renderer to upload to
    /// `boat-wake` (the kit has no per-instance API of its own: Sim/Vehicles.swift does the same).
    func pose(kit: Kit) {
        guard let group = kit.node("boats") else { return }
        if specimens == nil, let root = kit.node("boat-specimens") {
            let list = kit.children(of: root)
            if list.count >= 3 { specimens = Array(list.prefix(3)) }
        }
        guard let specimens else { return }
        for boat in retired {
            if let node = boat.node { node.visible = false; pool[boat.specimen].append(node); boat.node = nil }
        }
        retired.removeAll()
        // The pool's own mesh: the web skips its draw while it is empty (`skipWhenEmpty`).
        kit.node("boat-wake", under: group)?.visible = wake.live() > 0
        for boat in boats {
            if boat.node == nil {
                boat.node = pool[boat.specimen].popLast() ?? kit.clone(specimens[boat.specimen], under: group)
            }
            guard let node = boat.node else { continue }
            node.visible = true
            node.setPosition(boat.x, boat.y, boat.drawnZ)
            node.setEuler(0, boat.yaw, 0)
            // The web fades the hull's material and the wheelhouse's; the kit's opacity is per mesh, and
            // the renderer blends an opaque one below 1.
            node.opacity = Float(boat.opacity)
            for child in kit.descendants(of: node) where child.draw != nil { child.opacity = Float(boat.opacity) }
            // The hull and the wheelhouse cast (boats.js `castShadow`), though their materials are
            // transparent for the fade: three's shadow map draws them whatever their opacity.
            for child in [node] + kit.descendants(of: node) where child.name.hasPrefix("boat-specimen-") || child.name == "boat-house" {
                child.castShadow = true
            }
            if let gulls = boat.gulls, let g = kit.node("gulls", under: node) { gulls.pose(kit: kit, group: g) }
        }
    }
}
